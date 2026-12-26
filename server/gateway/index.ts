import { config } from '../config.ts';
import { get, run, tx } from '../db.ts';
import { audit } from '../audit.ts';
import { newId } from '../crypto.ts';
import { hasContacts, normaliseEmail, normalisePhone, redactContacts } from '../contacts.ts';
import { Deny, type User } from '../http.ts';
import { canMessage, captureLead, changed, contactForSending, findByContact, sealText } from '../students.ts';
import { incomingCall, setRoomState } from './rooms.ts';
import { providers, type Channel, type Inbound, type Outbound } from './providers.ts';

/** Every channel ends up here, in both directions. This is the only module that writes to a student's timeline. */
export const CHANNEL_NAMES: Record<Channel, string> = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', webchat: 'Web chat', call: 'Phone call', video: 'Video', walkin: 'Walk-in' };
export const WHATSAPP_WINDOW = 24 * 3600_000;

export type NewEvent = {
  channel: Channel | 'note' | 'system'; direction: 'in' | 'out' | 'note'; text?: string; outcome?: string; durationS?: number;
  status?: string; userId?: string | null; externalId?: string | null; costPaise?: number; at?: number; party?: 'student' | 'parent';
};
export function record(s: any, e: NewEvent): string {
  const id = newId('evt'), at = e.at ?? Date.now();
  const clean = e.text === undefined ? null : redactContacts(e.text);
  tx(() => {
    run(`INSERT INTO events (id, student_id, channel, direction, body_enc, outcome, duration_s, status, user_id, external_id, cost_paise, hidden, at, party)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, s.id, e.channel, e.direction, clean && sealText(s, id, clean.text), e.outcome ?? null, e.durationS ?? null,
      e.status ?? 'delivered', e.userId ?? null, e.externalId ?? null, e.costPaise ?? 0, clean?.found ?? 0, at, e.party ?? 'student');
    if (e.party === 'parent') return; // Writing to a parent is not a reply to the student.
    if (e.direction === 'in') {
      run('UPDATE students SET last_in_at = ?, unread = unread + ?, wa_in_at = CASE WHEN ? THEN ? ELSE wa_in_at END WHERE id = ?', at, e.channel === 'walkin' ? 0 : 1, e.channel === 'whatsapp' ? 1 : 0, at, s.id);
    } else if (e.direction === 'out' && e.status !== 'failed') {
      run(`UPDATE students SET last_out_at = ?, unread = 0, first_reply_at = COALESCE(first_reply_at, ?),
           stage_at = CASE WHEN stage = 'new' THEN ? ELSE stage_at END, stage = CASE WHEN stage = 'new' THEN 'contacted' ELSE stage END WHERE id = ?`, at, at, at, s.id);
    }
  });
  changed(s);
  return id;
}

/** Two people can share one number. The counsellor sees the second name and can ask who is who. */
export function noteOtherName(id: string, name?: string) {
  const s = name && get('SELECT * FROM students WHERE id = ?', id);
  if (s) record(s, { channel: 'system', direction: 'note', text: `Same phone or email, different name: ${name}. This may be another person.` });
}

const STOP = /^\s*(stop|unsubscribe|band karo|बंद करो|रोकें)\s*[.!]?\s*$/i;

export function receive(m: Inbound): { studentId?: string; duplicate?: boolean; room?: any } {
  if (m.kind === 'status') {
    if (['sent', 'delivered', 'read', 'failed'].includes(m.status)) run('UPDATE events SET status = ? WHERE channel = ? AND external_id = ?', m.status, m.channel, m.externalId);
    return {};
  }
  if (m.kind === 'call-state') { setRoomState(m.room, m.state); return {}; }
  if (!m.externalId) throw new Deny(400, 'no_id', 'The provider sent no message id.');
  const channel: Channel = m.kind === 'call' ? 'call' : m.channel;
  // Providers retry. The same message twice must not appear twice.
  if (get('SELECT 1 FROM events WHERE channel = ? AND external_id = ?', channel, m.externalId)) return { duplicate: true };

  const phone = normalisePhone(m.phone), email = m.kind === 'message' ? normaliseEmail(m.email) : null;
  let s = findByContact(phone, email);
  if (!s) {
    const name = (m.kind === 'message' && m.name?.trim().slice(0, 80)) || `New ${channel === 'call' ? 'caller' : 'enquiry'} ${phone ? phone.slice(-3) : ''}`.trim();
    const { id } = captureLead({ name, phone, email, source: CHANNEL_NAMES[channel], consent: { what: 'They contacted us first', by: 'Student', via: CHANNEL_NAMES[channel], notice: 'No notice shown yet: the student wrote to us first' } });
    s = get('SELECT * FROM students WHERE id = ?', id);
  }
  if (m.kind === 'call') return { studentId: s.id, room: incomingCall(s, m.externalId) };
  record(s, { channel, direction: 'in', text: m.text.slice(0, 4000), externalId: m.externalId, at: Math.min(m.at, Date.now()) });
  if (STOP.test(m.text)) {
    run('UPDATE students SET opted_out_at = ? WHERE id = ?', Date.now(), s.id);
    audit({ action: 'consent.withdrawn', studentId: s.id, detail: `By ${CHANNEL_NAMES[channel]}` });
    record(s, { channel: 'system', direction: 'note', text: 'Student asked us to stop. All outreach is now blocked.' });
  }
  return { studentId: s.id };
}

export const whatsappOpen = (s: any) => !!s.wa_in_at && Date.now() - s.wa_in_at < WHATSAPP_WINDOW;
export const channelReady = (ch: Channel) => config.demo || ch === 'webchat' || ch === 'video' ||
  (ch === 'call' ? providers.voice.ready() : ch !== 'walkin' && providers[ch as 'sms'].ready());

export type SendOptions = { channel: Channel; text: string; user: User | null; template?: Outbound['template']; toGuardian?: boolean };
/** Consent, private-number and WhatsApp-window checks happen once, here, for every channel. */
export async function send(s: any, o: SendOptions): Promise<string> {
  const blocked = canMessage(s);
  if (blocked && !(o.toGuardian && !s.opted_out_at && !s.erased_at)) throw new Deny(409, 'no_consent', blocked, 'outreach.blocked', s.id);
  if (o.user && hasContacts(o.text)) throw new Deny(422, 'private_contact', 'Remove the phone number, email or UPI ID', 'message.blocked', s.id);
  if (o.channel === 'webchat') return record(s, { channel: 'webchat', direction: 'out', text: o.text, userId: o.user?.id });
  if (o.channel !== 'whatsapp' && o.channel !== 'sms' && o.channel !== 'email') throw new Deny(400, 'bad_channel', 'Pick a channel.');
  if (o.channel === 'whatsapp' && !o.template && !whatsappOpen(s)) throw new Deny(409, 'window_closed', '24-hour window closed. Pick a saved reply.');
  const p = providers[o.channel];
  const to = contactForSending(s, o.toGuardian ? 'guardian' : o.channel === 'email' ? 'email' : 'phone');
  if (!channelReady(o.channel)) throw new Deny(503, 'not_connected', `${p.label} is not connected yet. Ask your manager to add its keys.`);
  const { externalId } = config.demo ? { externalId: newId('demo') } : await p.send({ to, text: o.text, template: whatsappOpen(s) ? undefined : o.template, subject: 'Your admission enquiry' });
  return record(s, { channel: o.channel, direction: 'out', text: o.text, userId: o.user?.id, externalId, status: config.demo ? 'delivered' : 'sent', costPaise: p.costPaise, party: o.toGuardian ? 'parent' : 'student' });
}
