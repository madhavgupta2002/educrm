import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { Pc, startServer } from './client.ts';

let s: Awaited<ReturnType<typeof startServer>>, priya: Pc, vikram: Pc;
before(async () => { s = await startServer(); priya = await Pc.ready(s.url, 'priya'); vikram = await Pc.ready(s.url, 'vikram'); });
after(() => s.stop());
const sign = (key: string, raw: string) => createHmac('sha256', key).update(raw).digest('hex');
const hook = (provider: string, body: object, bad = false) => {
  const raw = JSON.stringify(body);
  const h = provider === 'whatsapp' ? { 'x-hub-signature-256': `sha256=${sign(bad ? 'x' : 'wa-secret', raw)}` } : { 'x-educrm-signature': sign(bad ? 'x' : 'hook-secret', raw) };
  return fetch(`${s.url}/gw/in/${provider}`, { method: 'POST', body: raw, headers: h as any });
};
const wa = (from: string, text: string, id = randomUUID()) => ({ entry: [{ changes: [{ value: { contacts: [{ profile: { name: 'Zubin Test' } }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }] });
const find = async (q: string) => (await vikram.get(`/api/students?q=${encodeURIComponent(q)}`)).data.items;
const hero = async (name: string) => (await find(name)).find((i: any) => i.name === name).id;

test('five channels from one person land on one timeline', async () => {
  const from = '911055500111';
  assert.equal((await hook('whatsapp', wa(from, 'Is MBA evening batch open?'))).status, 200);
  await hook('sms', { id: 's1', from: '+91 10555 00111', text: 'Also sent an SMS' });
  await fetch(`${s.url}/gw/enquiry`, { method: 'POST', body: JSON.stringify({ name: 'Zubin Test', phone: '1055500111', email: 'zubin@example.com', program: 'MBA', consent: true }) });
  await hook('email', { id: 'e1', from: 'Zubin Test <zubin@example.com>', subject: 'Hello', text: 'From email\n> old quote' });
  await fetch(`${s.url}/gw/chat/start`, { method: 'POST', body: JSON.stringify({ name: 'Zubin Test', phone: '+911055500111', consent: true, text: 'And on chat' }) });
  const list = await find('Zubin Test'); assert.equal(list.length, 1);
  const st = (await vikram.get(`/api/students/${list[0].id}`)).data;
  assert.deepEqual([...new Set(st.timeline.map((t: any) => t.channel))].sort(), ['email', 'sms', 'webchat', 'whatsapp']);
  assert.equal(st.program, 'MBA'); assert.ok(st.owner); assert.equal(st.source, 'WhatsApp');
  assert.ok(!st.timeline.some((t: any) => t.text?.includes('old quote')));
  assert.equal((await find('10555 00111'))[0].id, list[0].id, 'search by full number still works');
});
test('forged and repeated webhooks change nothing', async () => {
  assert.equal((await hook('whatsapp', wa('911055500222', 'fake'), true)).status, 401);
  assert.equal((await hook('sms', { id: 'x', from: '1055500222', text: 'fake' }, true)).status, 401);
  assert.equal((await find('10555 00222')).length, 0);
  const m = wa('911055500333', 'once'); await hook('whatsapp', m); await hook('whatsapp', m);
  const [st] = await find('10555 00333');
  assert.equal((await vikram.get(`/api/students/${st.id}`)).data.timeline.length, 1);
});
test('a number typed by a student is hidden; one typed by a counsellor is stopped', async () => {
  const id = await hero('Fatima Sheikh');
  const st = (await priya.get(`/api/students/${id}`)).data;
  const msg = st.timeline.at(-1); assert.match(msg.text, /\[contact hidden\]/); assert.equal(msg.hidden, 1);
  for (const text of ['Call me on 98765 43210', 'write to me at p.nair@gmail.com', 'मेरा नंबर ९८७६५४३२१० है', 'pay priya@okaxis'])
    assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'whatsapp', text })).data.error, 'private_contact', text);
  assert.equal((await priya.post(`/api/students/${id}/notes`, { text: 'her no is 9876543210' })).data.error, 'private_contact');
  assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'whatsapp', text: 'Visit on 28-12-2026 10:30, fee is ₹4,50,000' })).status, 200);
});
test('WhatsApp needs a saved reply after 24 hours', async () => {
  const id = await hero('Kavya Reddy');
  assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'whatsapp', text: 'hi' })).data.error, 'window_closed');
  assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'whatsapp', templateId: 'nudge' })).status, 200);
  assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'sms', text: 'hi' })).status, 200);
});
test('under 18: no contact until a parent agrees', async () => {
  const id = await hero('Ishita Verma');
  for (const p of ['call', 'video']) assert.equal((await priya.post(`/api/students/${id}/${p}`)).data.error, 'no_consent');
  assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'sms', text: 'hi' })).data.error, 'no_consent');
  assert.equal((await priya.post(`/api/students/${id}/guardian`)).status, 400, 'needs a parent’s number');
  assert.equal((await priya.post(`/api/students/${id}/guardian`, { phone: '10422 33445' })).status, 200);
  const phone = (await priya.get(`/demo/phone/${id}`)).data;
  assert.equal(phone.items.at(-1).party, 'parent');
  assert.ok(!phone.items.some((m: any) => m.party === 'student' && /consent#/.test(m.text)), 'the student never gets the link');
  const seen = (await priya.get(`/api/students/${id}`)).data; assert.equal(seen.guardian, '••••• ••445'); assert.ok(!JSON.stringify(seen).includes('1042233445'));
  const token = phone.items.at(-1).text.split('/consent#')[1];
  const agree = (b: object) => fetch(`${s.url}/gw/consent`, { method: 'POST', headers: { 'x-consent-token': token }, body: JSON.stringify(b) });
  assert.equal((await agree({ name: 'A Verma', adult: false, agree: true })).status, 400);
  assert.equal((await agree({ name: 'A Verma', adult: true, agree: true })).status, 200);
  assert.equal((await agree({ name: 'A Verma', adult: true, agree: true })).status, 404, 'link works once');
  assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'sms', text: 'hi' })).status, 200);
});
test('a parent link never goes to the student’s own number', async () => {
  await hook('whatsapp', wa('911055500666', 'hello')); const [st] = await find('10555 00666');
  assert.equal((await vikram.call('PATCH', `/api/students/${st.id}`, { body: { isMinor: true } })).status, 200);
  assert.equal((await vikram.post(`/api/students/${st.id}/messages`, { channel: 'sms', text: 'hi' })).data.error, 'no_consent');
  assert.equal((await vikram.post(`/api/students/${st.id}/guardian`, { phone: '+91 10555 00666' })).data.error, 'same_phone');
});
test('someone already known who later says they are under 18 is locked', async () => {
  await hook('whatsapp', wa('911055500777', 'hello')); const [before] = await find('10555 00777'); assert.equal(before.minor, false);
  await fetch(`${s.url}/gw/enquiry`, { method: 'POST', body: JSON.stringify({ name: 'Late Tick', phone: '1055500777', consent: true, isMinor: true }) });
  const [after] = await find('10555 00777'); assert.equal(after.minor, true); assert.match(after.blocked, /under 18/);
});
test('two people sharing a phone: the second name is noted, never lost', async () => {
  for (const name of ['Elder Sibling', 'Younger Sibling']) await vikram.post('/api/walkins', { name, phone: '1055599001', program: 'BBA', consent: true });
  const [st] = await find('1055599001'), line = (await vikram.get(`/api/students/${st.id}`)).data.timeline;
  assert.equal(st.name, 'Elder Sibling'); assert.ok(line.some((t: any) => /different name: Younger Sibling/.test(t.text ?? '')));
});
test('STOP ends all outreach on every channel', async () => {
  await hook('whatsapp', wa('911055500444', 'hello')); await hook('whatsapp', wa('911055500444', 'STOP'));
  const [st] = await find('10555 00444');
  assert.equal(st.optedOut, true);
  assert.equal((await vikram.post(`/api/students/${st.id}/messages`, { channel: 'sms', text: 'please' })).data.error, 'no_consent');
});
test('a call rings the student, connects, and lands on the timeline', async () => {
  const id = await hero('Aarav Sharma');
  const room = (await priya.post(`/api/students/${id}/call`)).data; assert.equal(room.state, 'ringing');
  assert.equal((await vikram.post(`/api/rooms/${room.id}/end`)).status, 404, 'someone else’s call');
  assert.equal((await priya.post(`/api/rooms/${room.id}/end`)).status, 200);
  const last = (await priya.get(`/api/students/${id}`)).data.timeline.at(-1);
  assert.equal(last.channel, 'call'); assert.equal(last.outcome, 'Cancelled');
  assert.equal((await priya.post(`/api/events/${last.id}/outcome`, { outcome: 'Call back later' })).status, 200);
});
test('a phone opened after the first ring still rings', async () => {
  const id = await hero('Aarav Sharma'), room = (await priya.post(`/api/students/${id}/call`)).data, stop = new AbortController();
  const res = await fetch(`${s.url}/demo/phone/${id}/stream`, { signal: stop.signal }), reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let seen = ''; while (!seen.includes('"ring"')) { const { value, done } = await reader.read(); if (done) break; seen += value; }
  assert.match(seen, /"type":"ring"/); stop.abort(); await priya.post(`/api/rooms/${room.id}/end`);
});
test('web chat shows a visitor only their own session, even for a known number', async () => {
  const start = await (await fetch(`${s.url}/gw/chat/start`, { method: 'POST', body: JSON.stringify({ name: 'Someone', phone: '1055500111', consent: true, text: 'new session' }) })).json() as any;
  const chat = await (await fetch(`${s.url}/gw/chat`, { headers: { 'x-chat-token': start.token } })).json() as any;
  assert.deepEqual(chat.messages.map((m: any) => m.text), ['new session']);
  assert.equal((await fetch(`${s.url}/gw/chat`, { headers: { 'x-chat-token': start.token.replace(/.$/, '0') + 'x' } })).status, 401);
});
test('allocation picks the desk and language, and says why', async () => {
  const r = (await vikram.post('/api/walkins', { name: 'Tamil Walkin', phone: '1055500555', program: 'MBA', language: 'Tamil', consent: true })).data;
  assert.equal(r.owner, 'Lakshmi Iyer'); assert.match(r.why, /speaks Tamil/);
  assert.equal((await vikram.post('/api/walkins', { name: 'No Consent', phone: '1055500556' })).data.error, 'no_consent');
});
test('erasing a student destroys the data but keeps the access log', async () => {
  const [st] = await find('10555 00333');
  assert.equal((await priya.post(`/api/students/${st.id}/erase`, { confirm: st.name })).status, 403);
  assert.equal((await vikram.post(`/api/students/${st.id}/erase`, { confirm: 'wrong' })).status, 400);
  assert.equal((await vikram.post(`/api/students/${st.id}/erase`, { confirm: st.name })).status, 200);
  assert.equal((await find('10555 00333')).length, 0);
  const gone = (await vikram.get(`/api/students/${st.id}`)).data;
  assert.equal(gone.name, 'Erased student'); assert.ok(gone.timeline.every((t: any) => t.text === null)); assert.ok(gone.views.length > 0);
});
test('demo reset brings everything back and keeps sign-ins', async () => {
  assert.equal((await priya.post('/demo/reset')).status, 200);
  assert.equal((await priya.get('/api/today')).status, 200);
  assert.equal((await vikram.post('/api/security/verify')).data.ok, true);
});
