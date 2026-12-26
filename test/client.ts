import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID, webcrypto } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Starts a throwaway server on a free port with its own empty database. */
export async function startServer(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'educrm-test-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child: ChildProcess = spawn(process.execPath, ['server/index.ts'], {
    cwd: join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'],
    env: { PATH: process.env.PATH, DEMO_MODE: '1', DATA_DIR: dir, PORT: String(port), DEMO_PASSWORD: 'demo-test', WHATSAPP_APP_SECRET: 'wa-secret', WEBHOOK_SECRET: 'hook-secret', ...env },
  });
  await new Promise<void>((ok, bad) => { child.stdout!.on('data', (d) => /EduCRM demo/.test(String(d)) && ok()); child.on('exit', (code) => bad(new Error(`server exited ${code}`))); });
  return { url: `http://127.0.0.1:${port}`, dir, stop: () => { child.removeAllListeners('exit'); child.kill(); rmSync(dir, { recursive: true, force: true }); } };
}

type Opts = { body?: unknown; sign?: boolean; replayOf?: Record<string, string>; tamper?: unknown; cookie?: string };
/** A browser on an office PC: holds a device key, signs every request and keeps cookies. */
export class Pc {
  url: string; deviceId = ''; jar: Record<string, string> = {}; key!: webcrypto.CryptoKeyPair; lastHeaders: Record<string, string> = {};
  constructor(url: string) { this.url = url; }
  async call(method: string, path: string, o: Opts = {}) {
    const raw = o.body === undefined ? '' : JSON.stringify(o.body);
    let headers: Record<string, string> = { cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), 'content-type': 'application/json' };
    if (o.replayOf) headers = { ...headers, ...o.replayOf };
    else if (o.sign !== false && this.key) {
      const time = String(Date.now()), nonce = randomUUID();
      const msg = [method, path, time, nonce, createHash('sha256').update(raw).digest('hex')].join('\n');
      const sig = Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.key.privateKey, Buffer.from(msg))).toString('base64url');
      this.lastHeaders = { 'x-device-id': this.deviceId, 'x-device-time': time, 'x-device-nonce': nonce, 'x-device-signature': sig };
      headers = { ...headers, ...this.lastHeaders };
    }
    const res = await fetch(this.url + path, { method, headers, body: method === 'GET' ? undefined : o.tamper ? JSON.stringify(o.tamper) : raw });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) this.jar[k] = v; else delete this.jar[k]; }
    return { status: res.status, data: await res.json().catch(() => null) as any };
  }
  get = (p: string, o?: Opts) => this.call('GET', p, o);
  post = (p: string, body: unknown = {}, o?: Opts) => this.call('POST', p, { body, ...o });
  async register() {
    this.key = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as webcrypto.CryptoKeyPair;
    const { code } = (await this.post('/demo/code')).data;
    const r = await this.post('/api/devices/enrol', { code, publicKey: await webcrypto.subtle.exportKey('jwk', this.key.publicKey) });
    this.deviceId = r.data.deviceId; return { ...r, code };
  }
  login = (who: string, password = 'demo-test') => this.post('/api/login', { email: `${who}@meridian.example`, password });
  static async ready(url: string, who: string) { const pc = new Pc(url); await pc.register(); await pc.login(who); return pc; }
}
