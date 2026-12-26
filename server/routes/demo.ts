import { all, get } from '../db.ts';
import { config } from '../config.ts';
import { cookieKey, hmac, newId, unwrapStudentKey, open } from '../crypto.ts';
import { cookie, createEnrolCode, demoPlace } from '../guard.ts';
import { Deny, HANDLED, Router, rateLimit, text } from '../http.ts';
import { publish, subscribe } from '../live.ts';
import { openTexts } from '../students.ts';
import { DEMO_PASSWORD, PERSONAS, reseed } from '../seed.ts';
import { ringingCall } from '../gateway/rooms.ts';
import { acceptWebhook } from './public.ts';

/**
 * Demo mode only. This stands in for what a laptop cannot have: an office network, a phone company and a
 * student with a phone. What the "student" does is packed in the provider's real format, signed, and sent
 * through the same webhook door as a live message.
 */
export const demoRoutes = new Router();

demoRoutes.on('GET', '/demo/info', (c) => ({
  personas: PERSONAS.map((p) => ({ ...p, ...get('SELECT name, email FROM users WHERE id = ?', p.id) })), password: DEMO_PASSWORD, place: demoPlace(c),
}));
demoRoutes.on('POST', '/demo/place', (c) => {
  c.res.setHeader('Set-Cookie', c.body.place === 'home' ? cookie('demo_place', `home.${hmac(cookieKey, 'home')}`, 86400) : cookie('demo_place', '', 0));
});
demoRoutes.on('POST', '/demo/code', (c) => { rateLimit(`code:${c.ip}`, 60, 3600_000); return { code: createEnrolCode(`Front office PC ${10 + Math.floor(Math.random() * 90)}`, null) }; });
demoRoutes.on('POST', '/demo/reset', (c) => { rateLimit('reset', 20, 3600_000); reseed(); for (const role of ['counsellor', 'lead', 'manager']) publish({ role }, 'changed', {}); });

const student = (id: string) => { const s = get('SELECT * FROM students WHERE id = ? AND erased_at IS NULL', id); if (!s) throw new Deny(404, 'no_student', 'No such demo student.'); return s; };
const contact = (s: any, kind: 'phone' | 'email') => {
  if (!s[`${kind}_enc`]) throw new Deny(409, 'no_contact', `This student has no ${kind}.`);
  return open(unwrapStudentKey(s.student_key, s.id), s[`${kind}_enc`], `${s.id}:${kind}`).toString('utf8');
};
function whatsapp(from: string, name: string, body: string) {
  const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    contacts: [{ wa_id: from.slice(1), profile: { name } }], messages: [{ from: from.slice(1), id: newId('wamid'), timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }] } }] }] }));
  return acceptWebhook('whatsapp', raw, { 'x-hub-signature-256': `sha256=${hmac(config.whatsapp.appSecret, raw)}` });
}
function own(provider: string, data: object) {
  const raw = Buffer.from(JSON.stringify({ id: newId('sim'), at: Date.now(), ...data }));
  return acceptWebhook(provider, raw, { 'x-educrm-signature': hmac(config.webhookSecret, raw) });
}

demoRoutes.on('GET', '/demo/phones', () => ({ items: all(`SELECT id, name, program FROM students WHERE erased_at IS NULL AND owner_id = 'priya' AND phone_mask IS NOT NULL AND stage NOT IN ('enrolled','lost') ORDER BY COALESCE(last_in_at, created_at) DESC LIMIT 12`) }));
demoRoutes.on('POST', '/demo/phones/new', (c) => {
  const name = text(c.body.name, 60, 'a name'), body = text(c.body.text, 1000, 'a message');
  const [r] = whatsapp(`+9110${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, name, body);
  return { id: r.studentId };
});
demoRoutes.on('GET', '/demo/phone/:id', (c) => {
  const s = student(c.params.id);
  const rows = all(`SELECT id, channel, direction, body_enc, outcome, duration_s AS durationS, at, party FROM events WHERE student_id = ? AND direction != 'note' ORDER BY at DESC, rowid DESC LIMIT 60`, s.id).reverse();
  return { id: s.id, name: s.name, hasEmail: !!s.email_mask, items: openTexts(s, rows) };
});
demoRoutes.on('GET', '/demo/phone/:id/stream', (c) => { const s = student(c.params.id); subscribe(c.res, { topic: `phone:${s.id}` }); const r = ringingCall(s.id); if (r) publish({ topic: `phone:${s.id}` }, 'ring', { token: r.token }); return HANDLED; });
demoRoutes.on('POST', '/demo/phone/:id/say', (c) => {
  const s = student(c.params.id), body = text(c.body.text, 1000, 'a message');
  if (c.body.channel === 'sms') own('sms', { from: contact(s, 'phone'), text: body });
  else if (c.body.channel === 'email') own('email', { from: `${s.name} <${contact(s, 'email')}>`, subject: 'Re: Your admission enquiry', text: body });
  else whatsapp(contact(s, 'phone'), s.name, body);
});
demoRoutes.on('POST', '/demo/phone/:id/call', (c) => {
  const [r] = own('voice', { event: 'ring', from: contact(student(c.params.id), 'phone') });
  return { token: r.room.token };
});
