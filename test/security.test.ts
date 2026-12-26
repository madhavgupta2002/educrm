import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pc, startServer } from './client.ts';

let s: Awaited<ReturnType<typeof startServer>>, priya: Pc, vikram: Pc;
before(async () => { s = await startServer(); priya = await Pc.ready(s.url, 'priya'); vikram = await Pc.ready(s.url, 'vikram'); });
after(() => s.stop());
const blocked = async () => (await vikram.get('/api/security/log?blocked=1')).data.items.map((i: any) => i.action);

test('an unregistered browser gets nothing, even with a valid sign-in cookie', async () => {
  const stolen = new Pc(s.url); stolen.jar = { ...priya.jar };
  const r = await stolen.get('/api/today');
  assert.equal(r.status, 401); assert.equal(r.data.error, 'device_unknown');
  const other = new Pc(s.url); await other.register(); other.jar = { ...priya.jar };
  assert.equal((await other.get('/api/today')).data.error, 'signed_out');
});
test('outside the office every staff address is refused, and it is logged', async () => {
  await priya.post('/demo/place', { place: 'home' });
  for (const p of ['/api/me', '/api/today', '/api/students', '/api/nothing-here']) assert.equal((await priya.get(p)).data.error, 'outside_office');
  assert.equal((await priya.login('priya')).data.error, 'outside_office');
  await priya.post('/demo/place', { place: 'office' });
  assert.equal((await priya.get('/api/me')).status, 200);
  assert.ok((await blocked()).includes('network.blocked'));
});
test('a request cannot be replayed, changed or signed by another key', async () => {
  await priya.get('/api/me');
  assert.equal((await priya.get('/api/me', { replayOf: priya.lastHeaders })).data.error, 'replayed');
  const id = (await priya.get('/api/students')).data.items[0].id;
  assert.equal((await priya.post(`/api/students/${id}/notes`, { text: 'hello' }, { tamper: { text: 'changed' } })).data.error, 'bad_signature');
  assert.equal((await priya.get('/api/today', { replayOf: { ...priya.lastHeaders, 'x-device-time': String(Date.now() - 3600_000) } })).data.error, 'stale_request');
});
test('a registration code works once', async () => {
  const pc = new Pc(s.url); const { code } = await pc.register();
  const again = await pc.post('/api/devices/enrol', { code, publicKey: {} });
  assert.equal(again.data.error, 'bad_code');
});
test('no response to any role contains a full phone number or email', async () => {
  const meera = await Pc.ready(s.url, 'meera');
  for (const pc of [priya, meera, vikram]) {
    const list = await pc.get('/api/students');
    const bodies = [list, await pc.get('/api/today'), await pc.get('/api/pipeline'), ...(await Promise.all(list.data.items.slice(0, 12).map((i: any) => pc.get(`/api/students/${i.id}`))))];
    if (pc === vikram) bodies.push(await pc.get('/api/overview'), await pc.get('/api/security'), await pc.get('/api/security/log'));
    const all = JSON.stringify(bodies.map((b) => b.data));
    assert.doesNotMatch(all, /10\d{8}/); assert.doesNotMatch(all, /[a-z0-9.]{2,}@example\.com/);
    assert.match(all, /••••• ••\d{3}/);
  }
});
test('export, number reveal and oversized lists are refused and logged', async () => {
  const id = (await vikram.get('/api/students')).data.items[0].id;
  assert.equal((await vikram.get('/api/export')).status, 403);
  assert.equal((await vikram.get(`/api/students/${id}/contact`)).status, 403);
  assert.equal((await vikram.get('/api/students?limit=10000')).status, 403);
  const log = await blocked();
  for (const a of ['export.blocked', 'contact.blocked', 'bulk.blocked']) assert.ok(log.includes(a), a);
});
test('a counsellor cannot open another counsellor’s student; role pages stay closed', async () => {
  const theirs = (await vikram.get('/api/students')).data.items.find((i: any) => i.ownerId !== 'priya').id;
  assert.equal((await priya.get(`/api/students/${theirs}`)).status, 404);
  for (const p of ['/api/overview', '/api/security', '/api/security/log', '/api/team']) assert.equal((await priya.get(p)).status, 403);
  assert.equal((await priya.post(`/api/students/${theirs}/assign`, { userId: 'priya' })).status, 403);
  assert.ok((await blocked()).includes('student.blocked'));
});
test('pipeline columns page through every student once, and only their own', async () => {
  const col = (await priya.get('/api/pipeline')).data.columns.find((c: any) => c.count > 10) ?? (await priya.get('/api/pipeline')).data.columns[1];
  const all = (await vikram.get('/api/pipeline')).data.columns.find((c: any) => c.count > 20), ids = all.items.map((i: any) => i.id);
  for (let page = 1; ; page++) { const { items } = (await vikram.get(`/api/pipeline/${all.stage}?page=${page}`)).data; if (!items.length) break; assert.ok(items.length <= 10); ids.push(...items.map((i: any) => i.id)); }
  assert.equal(ids.length, all.count); assert.equal(new Set(ids).size, all.count);
  assert.ok((await priya.get(`/api/pipeline/${col.stage}?page=1`)).data.items.every((i: any) => i.ownerId === 'priya'));
});
test('every open is logged with who, where and which device', async () => {
  const st = (await priya.get('/api/students')).data.items[20];
  await priya.get(`/api/students/${st.id}`);
  const line = (await vikram.get('/api/security/log')).data.items.find((i: any) => i.action === 'student.open' && i.student === st.name);
  assert.equal(line.who, 'Priya Nair'); assert.match(line.ip, /^192\.168\.1\./); assert.ok(line.device);
});
test('the log refuses edits, and an edit made behind its back is found', async () => {
  assert.equal((await vikram.post('/api/security/try-edit-log')).data.error, 'log_locked');
  assert.equal((await vikram.post('/api/security/verify')).data.ok, true);
  const db = new DatabaseSync(join(s.dir, 'educrm.db'));
  assert.throws(() => db.exec(`UPDATE audit SET detail = 'x' WHERE seq = 5`), /cannot be changed/);
  assert.throws(() => db.exec('DELETE FROM audit WHERE seq = 5'), /cannot be changed/);
  const before = db.prepare('SELECT detail FROM audit WHERE seq = 5').get() as any;
  db.exec(`DROP TRIGGER audit_no_update; UPDATE audit SET detail = 'x' WHERE seq = 5`);
  assert.deepEqual((await vikram.post('/api/security/verify')).data.brokenAt, 5);
  db.prepare('UPDATE audit SET detail = ? WHERE seq = 5').run(before.detail);
  assert.equal((await vikram.post('/api/security/verify')).data.ok, true); db.close();
});
test('contacts and messages are unreadable in the database file', async () => {
  const files = ['educrm.db', 'educrm.db-wal'].map((f) => readFileSync(join(s.dir, f), 'latin1')).join('');
  assert.doesNotMatch(files, /\+9110\d{8}/); assert.doesNotMatch(files, /@example\.com.{0,3}\+91/); assert.ok(!files.includes('Papa is asking if the fee'));
});
test('removing a device ends its session at once', async () => {
  const pc = await Pc.ready(s.url, 'sana');
  assert.equal((await pc.get('/api/me')).status, 200);
  await vikram.post(`/api/devices/${pc.deviceId}/remove`);
  assert.equal((await pc.get('/api/me')).data.error, 'device_removed');
});
test('opening too many students in an hour signs the person out', async () => {
  const pc = await Pc.ready(s.url, 'vikram'); let last: any, opened = 0;
  outer: for (let page = 0; page < 5; page++) for (const i of (await pc.get(`/api/students?page=${page}`)).data?.items ?? []) { last = await pc.get(`/api/students/${i.id}`); if (last.status !== 200) break outer; opened++; }
  assert.equal(last.data.error, 'view_limit'); assert.ok(opened <= 80);
  assert.equal((await pc.get('/api/me')).data.error, 'signed_out');
  assert.ok((await blocked()).includes('views.exceeded'));
});
test('guessing passwords is slowed down', async () => {
  const pc = new Pc(s.url); await pc.register(); let r: any;
  for (let i = 0; i < 81; i++) r = await pc.login('dev', 'wrong'); // the demo allows ten times the real limit of 8
  assert.equal(r.status, 429);
});
