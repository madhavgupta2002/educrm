import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The real thing: demo mode off, TLS on, two separate ports. */
const root = join(import.meta.dirname, '..'), dir = mkdtempSync(join(tmpdir(), 'educrm-prod-'));
const port = 41000 + Math.floor(Math.random() * 4000), gw = port + 5000;
const env = { PATH: process.env.PATH, DATA_DIR: dir, PORT: String(port), GATEWAY_PORT: String(gw), TLS_CERT: join(dir, 'c.pem'), TLS_KEY: join(dir, 'k.pem') };
let kids: ChildProcess[] = [];
const start = (extra: Record<string, string>) => new Promise<ChildProcess>((ok, bad) => {
  const p = spawn(process.execPath, ['server/index.ts'], { cwd: root, env: { ...env, ...extra } as any, stdio: ['ignore', 'pipe', 'pipe'] }); kids.push(p);
  let err = ''; p.stderr!.on('data', (d) => (err += d)); p.stdout!.on('data', (d) => /Gateway side/.test(String(d)) && ok(p)); p.on('exit', () => bad(new Error(err)));
});
const get = (path: string) => new Promise<{ status: number; body: string }>((ok, bad) => request({ port, path, host: '127.0.0.1', rejectUnauthorized: false }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => ok({ status: r.statusCode!, body: b })); }).on('error', bad).end());
before(async () => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=educrm.test', '-keyout', env.TLS_KEY, '-out', env.TLS_CERT], { stdio: 'ignore' });
});
after(() => { for (const k of kids) { k.removeAllListeners('exit'); k.kill(); } rmSync(dir, { recursive: true, force: true }); });

test('refuses to start with no accounts', async () => { await assert.rejects(start({}), /npm run setup/); });
test('outside the office range even the page itself is refused; demo routes do not exist', async () => {
  const code = `const {run}=await import('${root}/server/db.ts');const {hashPassword}=await import('${root}/server/crypto.ts');run("INSERT INTO users (id,name,email,role,pass_hash) VALUES ('m','M','m@x.in','manager',?)",hashPassword('x'.repeat(12)));`;
  execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: env as any, cwd: root });
  const away = await start({ OFFICE_CIDRS: '10.1.0.0/16' });
  for (const p of ['/', '/api/me', '/demo/info', '/gw/site']) assert.match((await get(p)).body, /outside_office/, p);
  away.removeAllListeners('exit'); away.kill(); await new Promise((r) => away.once('close', r));

  await start({ OFFICE_CIDRS: '127.0.0.0/8' });
  assert.match((await get('/api/me')).body, /device_unknown/);
  for (const p of ['/demo/info', '/phone', '/gw/site']) assert.equal((await get(p)).status, 404, p);
  const pub = `http://127.0.0.1:${gw}`;
  assert.equal((await fetch(`${pub}/gw/site`)).status, 200);
  assert.equal((await fetch(`${pub}/healthz`, { method: 'HEAD' })).status, 200);
  for (const p of ['/', '/api/students']) assert.equal((await fetch(pub + p, { method: 'HEAD' })).status, 404, `gateway HEAD ${p}`);
  for (const p of ['/', '/api/me', '/api/students', '/demo/info']) assert.equal((await fetch(pub + p)).status, 404, `gateway ${p}`);
  assert.equal((await fetch(`${pub}/gw/in/whatsapp`, { method: 'POST', body: '{}' })).status, 401, 'no secret configured means refuse, not allow');
});
test('demo mode refuses a real database', async () => { await assert.rejects(start({ DEMO_MODE: '1' }), /refuses to open/); });
test('backups are encrypted and restore', () => {
  const out = join(dir, 'bk'); execFileSync(process.execPath, ['scripts/backup.ts', out], { cwd: root, env: env as any });
  const file = execFileSync('ls', [out]).toString().trim();
  assert.ok(!readFileSync(join(out, file), 'latin1').includes('SQLite format'));
  execFileSync(process.execPath, ['scripts/backup.ts', '--restore', join(out, file), join(dir, 'r.db')], { cwd: root, env: env as any });
  assert.equal((new DatabaseSync(join(dir, 'r.db')).prepare('SELECT COUNT(*) AS n FROM users').get() as any).n, 1);
});
