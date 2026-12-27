import { createServer as http, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http';
import { createServer as https } from 'node:https';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { config } from './config.ts';
import { get, getMeta } from './db.ts';
import { clientIp, Deny, fail, parseJson, readBody, type Ctx, type Router } from './http.ts';
import { guardStaff, requireOffice } from './guard.ts';
import { doorRoutes, staff } from './routes/staff.ts';
import { publicRoutes } from './routes/public.ts';

/* Static files are read once at start, so no request can ever name a path on disk. */
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const dist = join(import.meta.dirname, '../web/dist');
type Asset = { body: Buffer; gz: Buffer | null; type: string; immutable: boolean };
const files = new Map<string, Asset>();
if (existsSync(dist)) for (const f of readdirSync(dist, { recursive: true }) as string[]) {
  const full = join(dist, f);
  if (!statSync(full).isFile()) continue;
  const body = readFileSync(full), type = TYPES[extname(f)] ?? 'application/octet-stream';
  files.set(`/${relative(dist, full).replaceAll('\\', '/')}`, { body, gz: /text|svg/.test(type) ? gzipSync(body) : null, type, immutable: f.includes('assets') });
}
const PAGES: Record<string, string> = { '/': '/index.html', '/apply': '/site.html', '/join': '/join.html', '/consent': '/join.html' };
if (config.demo) PAGES['/phone'] = '/phone.html';
const PUBLIC_PAGES = new Set(['/apply', '/join', '/consent']);

function headers(res: ServerResponse, framable: boolean) {
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-src ${config.demo ? `'self'` : `'none'`}; form-action 'none'; base-uri 'none'; frame-ancestors ${framable ? `'self'` : `'none'`}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), display-capture=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (config.tlsCert || config.trustedProxies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
// Link checkers and uptime monitors ask with HEAD. Node leaves the body out of the answer by itself.
const reads = (c: Ctx) => c.method === 'GET' || c.method === 'HEAD';
function serve(c: Ctx, allow: (path: string) => boolean): boolean {
  const path = c.url.pathname;
  if (!reads(c) || !allow(path)) return false;
  const a = files.get(PAGES[path] ?? path);
  if (!a || (path.endsWith('.html'))) return false;
  const gz = a.gz && /\bgzip\b/.test(String(c.req.headers['accept-encoding']));
  c.res.writeHead(200, { 'Content-Type': a.type, 'Cache-Control': a.immutable ? 'public, max-age=31536000, immutable' : 'no-cache', ...(gz && { 'Content-Encoding': 'gzip' }) });
  c.res.end(gz ? a.gz : a.body);
  return true;
}

type Side = { routers: { prefix: string; router: Router }[]; pages: (path: string) => boolean; before?: (c: Ctx) => void; closed?: (c: Ctx) => void };
const listener = (side: Side): RequestListener => async (req: IncomingMessage, res: ServerResponse) => {
  let url: URL;
  try { url = new URL(req.url || '/', 'http://educrm'); } catch { res.writeHead(400).end(); return; }
  const c = { req, res, url, method: req.method || 'GET', params: {}, raw: Buffer.alloc(0), body: {}, ip: clientIp(req), user: undefined, deviceId: null, sessionHash: null } as unknown as Ctx;
  headers(res, config.demo && ['/phone', '/join', '/consent'].includes(url.pathname));
  try {
    side.before?.(c);
    if (reads(c) && url.pathname === '/healthz') { res.end('ok'); return; }
    if (serve(c, side.pages)) return;
    if (c.method !== 'GET') { c.raw = await readBody(req); if (!url.pathname.startsWith('/gw/in/')) c.body = parseJson(c.raw); }
    for (const { prefix, router } of side.routers) if (url.pathname.startsWith(prefix) && (await router.handle(c))) return;
    // Unknown staff addresses still go through every gate, so probing is recorded and learns nothing.
    if (url.pathname.startsWith('/api/')) side.closed?.(c);
    throw new Deny(404, 'not_found', 'There is nothing at this address.');
  } catch (e) { fail(c, e); }
};

const office: Side = {
  before: config.demo ? undefined : requireOffice, closed: guardStaff,
  routers: [{ prefix: '/api/', router: doorRoutes }, { prefix: '/api/', router: staff }],
  pages: (p) => p === '/' || p.startsWith('/assets/') || p === '/icon.svg',
};
const gateway: Side = {
  routers: [{ prefix: '/gw/', router: publicRoutes }],
  pages: (p) => PUBLIC_PAGES.has(p) || p === '/icon.svg' || (p.startsWith('/assets/') && !p.startsWith('/assets/staff')),
};

const bracket = (h: string) => (h.includes(':') ? `[${h}]` : h);
if (config.demo) {
  if (get('SELECT 1 FROM users') && getMeta('synthetic') !== '1') throw new Error('DEMO_MODE refuses to open a database that was not created by the demo seed');
  const { seed, reseed, DEMO_PASSWORD } = await import('./seed.ts');
  const { demoRoutes } = await import('./routes/demo.ts');
  // The story in the demo data is relative to now, so refresh it when it is old and nobody is looking.
  const stale = () => Date.now() - Number(getMeta('seeded_at')) > 6 * 3600_000 && !get('SELECT 1 FROM sessions WHERE seen_at > ?', Date.now() - 20 * 60_000);
  if (!get('SELECT 1 FROM users')) seed(); else if (stale()) reseed();
  setInterval(() => { if (stale()) reseed(); }, 10 * 60_000).unref();
  const all: Side = { ...office, routers: [...office.routers, ...gateway.routers, { prefix: '/demo/', router: demoRoutes }], pages: () => true };
  http(listener(all)).listen(config.port, config.host, () => console.log(`EduCRM demo, synthetic data only: http://${bracket(config.host)}:${config.port}\nDemo password for every account: ${DEMO_PASSWORD}`));
} else {
  if (!get('SELECT 1 FROM users')) { console.error('No accounts yet. Run: npm run setup'); process.exit(1); }
  if (!config.tlsCert || !config.tlsKey) { console.error('Set TLS_CERT and TLS_KEY. Browsers only create device keys on a secure address. See docs/INSTALL.md.'); process.exit(1); }
  https({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey), minVersion: 'TLSv1.2' }, listener(office))
    .listen(config.port, config.host, () => console.log(`Office side: https://${bracket(config.host)}:${config.port}  (only from ${config.officeCidrs.join(', ')})`));
  http(listener(gateway)).listen(config.gatewayPort, config.gatewayHost, () => console.log(`Gateway side: http://${bracket(config.gatewayHost)}:${config.gatewayPort}  (put the tunnel in front of this one only)`));
}
