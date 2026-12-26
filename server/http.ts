import type { IncomingMessage, ServerResponse } from 'node:http';
import { audit } from './audit.ts';
import { config } from './config.ts';

export type User = { id: string; name: string; email: string; role: 'counsellor' | 'lead' | 'manager'; team_id: string | null; extension: string | null };
export type Ctx = {
  req: IncomingMessage; res: ServerResponse; url: URL; method: string; params: Record<string, string>;
  raw: Buffer; body: any; ip: string; user: User; deviceId: string | null; sessionHash: string | null;
};
/** A refusal the person should understand. `log` puts it in the access log as a blocked attempt. */
export class Deny extends Error {
  status: number; code: string; log?: string; studentId?: string;
  constructor(status: number, code: string, message: string, log?: string, studentId?: string) {
    super(message); this.status = status; this.code = code; this.log = log; this.studentId = studentId;
  }
}
type Handler = (c: Ctx) => unknown | Promise<unknown>;
type Route = { method: string; re: RegExp; keys: string[]; handler: Handler };
export const HANDLED = Symbol('response already sent');

export class Router {
  routes: Route[] = [];
  guard?: (c: Ctx) => void;
  constructor(guard?: (c: Ctx) => void) { this.guard = guard; }
  on(method: string, path: string, handler: Handler) {
    const keys: string[] = [];
    const re = new RegExp(`^${path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([\\w.-]{1,80})'; })}$`);
    this.routes.push({ method, re, keys, handler });
    return this;
  }
  /** Returns false when no route matches, so callers can fall through. */
  async handle(c: Ctx): Promise<boolean> {
    for (const r of this.routes) {
      const m = r.method === c.method && r.re.exec(c.url.pathname);
      if (!m) continue;
      c.params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      this.guard?.(c);
      const out = await r.handler(c);
      if (out !== HANDLED) json(c.res, 200, out ?? { ok: true });
      return true;
    }
    return false;
  }
}

export function json(res: ServerResponse, status: number, data: unknown) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

export function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []; let size = 0;
    req.on('data', (d: Buffer) => {
      size += d.length;
      if (size > limit) { reject(new Deny(413, 'too_large', 'That request is too large.')); req.destroy(); } else parts.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

export function parseJson(raw: Buffer): any {
  if (!raw.length) return {};
  try { const v = JSON.parse(raw.toString('utf8')); return v && typeof v === 'object' ? v : {}; }
  catch { throw new Deny(400, 'bad_json', 'That request could not be read.'); }
}

/** The socket address, or the address our own proxy saw. Extra X-Forwarded-For hops are ignored. */
export function clientIp(req: IncomingMessage): string {
  const socket = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!config.trustedProxies) return socket;
  const hops = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - config.trustedProxies] || socket;
}

export function fail(c: Ctx, e: unknown) {
  if (e instanceof Deny) {
    // Someone hammering the door must not fill the disk: at most 60 refusals per address are written each minute.
    if (e.log && countDenied(c.ip) <= 60) audit({ action: e.log, ok: false, userId: c.user?.id, deviceId: c.deviceId, ip: c.ip, studentId: e.studentId, detail: e.message });
    return json(c.res, e.status, { error: e.code, message: e.message });
  }
  console.error(`${c.method} ${c.url.pathname}`, e);
  json(c.res, 500, { error: 'server', message: 'Something went wrong on the server. Nothing was changed.' });
}

/** Trimmed text with a hard length cap. */
export function text(v: unknown, max: number, field: string, required = true): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw new Deny(400, 'missing', `Add ${field}.`);
  if (s.length > max) throw new Deny(400, 'too_long', `Keep ${field} under ${max} characters.`);
  return s;
}

const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, max: number, windowMs: number) {
  // A public demo puts many reviewers behind one address and one account.
  if (config.demo) max *= 10;
  const now = Date.now();
  if (buckets.size > 10_000) for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return; }
  if (++b.n > max) throw new Deny(429, 'slow_down', 'Too many attempts. Wait a few minutes and try again.', 'limit.hit');
}

export const clearLimit = (key: string) => buckets.delete(key);

let denied = new Map<string, number>(), deniedReset = 0;
function countDenied(ip: string): number {
  if (Date.now() > deniedReset) { denied = new Map(); deniedReset = Date.now() + 60_000; }
  const n = (denied.get(ip) ?? 0) + 1;
  denied.set(ip, n);
  return n;
}
