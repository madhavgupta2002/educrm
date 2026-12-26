import { all, get, run } from '../db.ts';
import { audit } from '../audit.ts';
import { config } from '../config.ts';
import { cookieKey, hmac, safeEqual } from '../crypto.ts';
import { Deny, HANDLED, Router, rateLimit, text, type Ctx } from '../http.ts';
import { hasTopic, publish, subscribe } from '../live.ts';
import { captureLead, NOTICE, openTexts, recordConsent } from '../students.ts';
import { noteOtherName, receive, record } from '../gateway/index.ts';
import { providers } from '../gateway/providers.ts';
import { byToken, endRoom, goLive, guestTopic, relay } from '../gateway/rooms.ts';

/**
 * The public side. It runs on its own port and can only take things in: webhooks, enquiries, a visitor's
 * own chat and a guest's own call. No route here can read a student record.
 */
export const publicRoutes = new Router();

export function acceptWebhook(name: string, raw: Buffer, headers: Record<string, any>, ip = '') {
  const p = Object.hasOwn(providers, name) ? providers[name as keyof typeof providers] : null;
  if (!p) throw new Deny(404, 'no_provider', 'Unknown provider.');
  if (!p.verify(raw, headers)) { audit({ action: 'webhook.forged', ok: false, ip, detail: `${p.label} message with a wrong signature` }); throw new Deny(401, 'bad_signature', 'Signature does not match'); }
  let body: any;
  try { body = JSON.parse(raw.toString('utf8')); } catch { throw new Deny(400, 'bad_json', 'That request could not be read.'); }
  return p.parse(body).map(receive);
}
publicRoutes.on('POST', '/gw/in/:provider', (c) => {
  rateLimit(`webhook:${c.ip}`, 1200, 60_000);
  acceptWebhook(c.params.provider, c.raw, c.req.headers, c.ip);
  return { ok: true };
});
publicRoutes.on('GET', '/gw/in/whatsapp', (c) => {
  const q = c.url.searchParams, want = config.whatsapp.verifyToken;
  if (!want || !safeEqual(q.get('hub.verify_token') || '', want)) throw new Deny(403, 'bad_token', 'Verification failed.');
  c.res.writeHead(200, { 'Content-Type': 'text/plain' }); c.res.end((q.get('hub.challenge') || '').replace(/\W/g, '')); return HANDLED;
});

function enquiry(c: Ctx, source: string, via: string) {
  const b = c.body;
  if (b.consent !== true) throw new Deny(400, 'no_consent', 'Tick the box so we may contact you.');
  const lead = captureLead({
    name: text(b.name, 80, 'your name'), phone: text(b.phone, 20, 'your phone number', false), email: text(b.email, 254, 'your email', false),
    city: text(b.city, 60, 'your city', false) || undefined, program: text(b.program, 60, 'a programme', false) || undefined,
    language: text(b.language, 30, 'a language', false) || undefined, isMinor: b.isMinor === true, source, consent: { what: 'Admission guidance', by: 'Student', via },
  });  noteOtherName(lead.id, lead.otherName);
  return lead;

}
/** The most asked-for courses come first on the website. */
const rank = (p: string) => { const i = ['MBA', 'BBA', 'B.Com'].indexOf(p); return i < 0 ? 9 : i; };
publicRoutes.on('GET', '/gw/site', () => ({ notice: NOTICE.slice(4), programs: all('SELECT programs FROM teams').flatMap((t) => t.programs.split('|')).sort((a, b) => rank(a) - rank(b)) }));
publicRoutes.on('POST', '/gw/enquiry', (c) => {
  rateLimit(`enquiry:${c.ip}`, 20, 3600_000);
  const { id } = enquiry(c, 'Website', 'Website form');
  const question = text(c.body.question, 1000, 'your question', false);
  if (question) record(get('SELECT * FROM students WHERE id = ?', id), { channel: 'webchat', direction: 'in', text: question });
  return { ok: true }; // Never says whether the number was already known.
});
/** Partner portals and lead ads post here, signed. */
publicRoutes.on('POST', '/gw/partner-lead', (c) => {
  if (!config.webhookSecret || !safeEqual(String(c.req.headers['x-educrm-signature'] || ''), hmac(config.webhookSecret, c.raw))) throw new Deny(401, 'bad_signature', 'Signature does not match', 'webhook.forged');
  enquiry(c, text(c.body.source, 40, 'a source', false) || 'Partner portal', 'Partner form');
});

/* Web chat: the token opens only what was said since this chat began, even if the number was already known */
const chatToken = (studentId: string, since: number) => `${studentId}.${since}.${hmac(cookieKey, `chat:${studentId}:${since}`).slice(0, 40)}`;
function chatFrom(c: Ctx) {
  const [id, since, sig] = String(c.req.headers['x-chat-token'] || '').split('.');
  if (!sig || !safeEqual(sig, hmac(cookieKey, `chat:${id}:${since}`).slice(0, 40)) || Number(since) < Date.now() - 7 * 86400_000) throw new Deny(401, 'chat_over', 'This chat has ended. Start a new one.');
  const s = get('SELECT * FROM students WHERE id = ? AND erased_at IS NULL', id);
  if (!s) throw new Deny(401, 'chat_over', 'This chat has ended. Start a new one.');
  return { s, since: Number(since) };
}
publicRoutes.on('POST', '/gw/chat/start', (c) => {
  rateLimit(`chat:${c.ip}`, 20, 3600_000);
  const since = Date.now(), { id } = enquiry(c, 'Web chat', 'Website chat');
  record(get('SELECT * FROM students WHERE id = ?', id), { channel: 'webchat', direction: 'in', text: text(c.body.text, 1000, 'a message') });
  return { token: chatToken(id, since) };
});
publicRoutes.on('GET', '/gw/chat', (c) => {
  const { s, since } = chatFrom(c);
  const rows = all(`SELECT id, direction, body_enc, at FROM events WHERE student_id = ? AND channel = 'webchat' AND at >= ? ORDER BY at LIMIT 200`, s.id, since);
  return { messages: openTexts(s, rows) };
});
publicRoutes.on('POST', '/gw/chat', (c) => {
  const { s } = chatFrom(c); rateLimit(`chatsay:${s.id}`, 30, 60_000);
  record(s, { channel: 'webchat', direction: 'in', text: text(c.body.text, 1000, 'a message') });
});
publicRoutes.on('GET', '/gw/chat/stream', (c) => { subscribe(c.res, { topic: `student:${chatFrom(c).s.id}` }); return HANDLED; });

/* A guest in a call or video room */
function guest(c: Ctx) {
  const r = byToken(String(c.req.headers['x-room-token'] || ''));
  if (!r || r.state === 'ended') throw new Deny(404, 'room_over', 'This call has ended. Ask your counsellor for a new link.');
  return r;
}
publicRoutes.on('GET', '/gw/room', (c) => { const r = guest(c); return { kind: r.kind, state: r.state, direction: r.direction, stun: config.stunUrls }; });
publicRoutes.on('GET', '/gw/room/stream', (c) => {
  const r = guest(c);
  // A closed tab or lost connection ends the call after a short grace period for reconnecting.
  subscribe(c.res, { topic: guestTopic(r) }, () => setTimeout(() => { if (!hasTopic(guestTopic(r)) && r.liveAt) endRoom(r); }, 5000).unref());
  return HANDLED;
});
publicRoutes.on('POST', '/gw/room/join', (c) => { const r = guest(c); if (r.direction === 'out') goLive(r); if (r.userId) publish({ userId: r.userId }, 'guest-ready', { room: r.id }); });
publicRoutes.on('POST', '/gw/room/signal', (c) => relay(guest(c), 'guest', c.body.data) ?? {});
publicRoutes.on('POST', '/gw/room/leave', (c) => { const r = guest(c); endRoom(r, r.liveAt ? undefined : r.direction === 'out' ? 'Declined' : 'Hung up'); });

/* A parent agreeing for a student under 18 */
function guardianLink(c: Ctx) {
  const key = `guardian:${String(c.req.headers['x-consent-token'] || '')}`;
  const v = get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  const link = v && JSON.parse(v.value);
  const s = link && link.until > Date.now() && get('SELECT * FROM students WHERE id = ? AND erased_at IS NULL', link.studentId);
  if (!s) throw new Deny(404, 'link_over', 'This link has been used or has expired. Ask the counsellor for a new one.');
  return { key, s };
}
publicRoutes.on('GET', '/gw/consent', (c) => { const { s } = guardianLink(c); return { firstName: s.name.split(' ')[0], notice: NOTICE.slice(4) }; });
publicRoutes.on('POST', '/gw/consent', (c) => {
  rateLimit(`consent:${c.ip}`, 20, 3600_000);
  const { key, s } = guardianLink(c);
  const name = text(c.body.name, 80, 'your full name');
  if (c.body.adult !== true || c.body.agree !== true) throw new Deny(400, 'tick', 'Tick both boxes to agree.');
  run('UPDATE students SET guardian_ok_at = ? WHERE id = ?', Date.now(), s.id);
  run('DELETE FROM meta WHERE key = ?', key);
  recordConsent(s.id, { what: 'Contact about admission', by: `Parent: ${name}`, via: 'Consent link' });
  record(s, { channel: 'system', direction: 'note', text: 'A parent agreed. You can contact this student now.' });
  audit({ action: 'consent.parent', studentId: s.id });
});
