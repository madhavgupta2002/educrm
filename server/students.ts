import { all, get, run, tx } from './db.ts';
import { audit } from './audit.ts';
import { config } from './config.ts';
import { contactIndex, newId, newStudentKey, open, seal, unwrapStudentKey } from './crypto.ts';
import { maskEmail, maskPhone, normaliseEmail, normalisePhone } from './contacts.ts';
import { Deny } from './http.ts';
import { publish } from './live.ts';

export const STAGES = ['new', 'contacted', 'counselled', 'applied', 'offered', 'enrolled', 'lost'] as const;
export const UNKNOWN_PROGRAM = 'Not decided yet';
export const NOTICE = 'v2: We keep your name, phone, email, city, course, language, whether you are under 18, and our messages and call records, only to guide you on admission. Reply STOP to end contact. Ask us any time to see, correct or delete your details. You can also complain to the Data Protection Board of India.';

export type NewLead = {
  name: string; phone?: string | null; email?: string | null; city?: string; language?: string; program?: string;
  source: string; isMinor?: boolean; consent: { what: string; by: string; via: string; notice?: string }; at?: number;
};
const OPEN = `stage NOT IN ('enrolled','lost') AND erased_at IS NULL`;

export function findByContact(phone?: string | null, email?: string | null): any {
  return (phone && get('SELECT * FROM students WHERE phone_idx = ?', contactIndex('phone', phone))) ||
    (email && get('SELECT * FROM students WHERE email_idx = ?', contactIndex('email', email))) || undefined;
}

/** One person, one record: a known number or address joins the existing timeline instead of making a second lead. */
export function captureLead(l: NewLead): { id: string; existing: boolean; otherName?: string } {
  const phone = normalisePhone(l.phone ?? undefined), email = normaliseEmail(l.email ?? undefined);
  if (!phone && !email) throw new Deny(400, 'no_contact', 'Add a 10-digit phone number or an email address.');
  const now = l.at ?? Date.now();
  return tx(() => {
    const known = findByContact(phone, email);
    if (known) {
      fillContacts(known, phone, email);
      if (l.program && known.program === UNKNOWN_PROGRAM) run('UPDATE students SET program = ? WHERE id = ?', l.program, known.id);
      // Saying "under 18" later still locks the record. It never unlocks one.
      if (l.isMinor && !known.is_minor) markMinor(known.id);
      recordConsent(known.id, l.consent, now);
      changed(known);
      // Families share phones. Say so on the timeline instead of losing the second name.
      const same = l.name.trim().toLowerCase() === known.name.toLowerCase();
      return { id: known.id, existing: true, otherName: same ? undefined : l.name.trim() };
    }
    const id = newId('stu'), { key, wrapped } = newStudentKey(id);
    run(`INSERT INTO students (id, name, city, language, program, source, is_minor, stage_at, student_key,
         phone_enc, phone_mask, phone_idx, email_enc, email_mask, email_idx, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, l.name, l.city ?? null, l.language ?? 'English', l.program || UNKNOWN_PROGRAM, l.source, l.isMinor ? 1 : 0, now, wrapped,
      phone && seal(key, phone, `${id}:phone`), phone && maskPhone(phone), phone && contactIndex('phone', phone),
      email && seal(key, email, `${id}:email`), email && maskEmail(email), email && contactIndex('email', email), now);
    recordConsent(id, l.consent, now);
    audit({ action: 'student.added', studentId: id, detail: `From ${l.source}`, at: now });
    allocate(id, { at: now });
    return { id, existing: false };
  });
}
function fillContacts(s: any, phone: string | null, email: string | null) {
  const key = unwrapStudentKey(s.student_key, s.id);
  if (phone && !s.phone_idx) run('UPDATE students SET phone_enc=?, phone_mask=?, phone_idx=? WHERE id=?', seal(key, phone, `${s.id}:phone`), maskPhone(phone), contactIndex('phone', phone), s.id);
  if (email && !s.email_idx && !findByContact(null, email)) run('UPDATE students SET email_enc=?, email_mask=?, email_idx=? WHERE id=?', seal(key, email, `${s.id}:email`), maskEmail(email), contactIndex('email', email), s.id);
}
/** Lock a student until a parent agrees. One way only: staff can't clear it. */
export function markMinor(id: string) {
  run('UPDATE students SET is_minor = 1, guardian_ok_at = NULL WHERE id = ?', id);
  audit({ action: 'consent.minor', studentId: id });
}
/** The parent's own number: sealed and masked like the student's, and it has to be a different one. */
export function saveGuardianPhone(s: any, raw: string) {
  const phone = normalisePhone(raw);
  if (!phone) throw new Deny(400, 'bad_phone', 'Add the parent’s 10-digit phone number.');
  const idx = contactIndex('phone', phone);
  if (idx === s.phone_idx) throw new Deny(409, 'same_phone', 'That is the student’s own number. Add the parent’s.');
  run('UPDATE students SET guardian_enc = ?, guardian_mask = ?, guardian_idx = ? WHERE id = ?', seal(unwrapStudentKey(s.student_key, s.id), phone, `${s.id}:guardian`), maskPhone(phone), idx, s.id);
}
export function recordConsent(studentId: string, c: { what: string; by: string; via: string; notice?: string }, at = Date.now()) {
  run('INSERT INTO consents VALUES (?,?,?,?,?,?,?)', newId('con'), studentId, c.what, c.by, c.notice ?? NOTICE, c.via, at);
}

/** The only function that turns a stored contact back into a number. Called by the gateway, never by a screen. */
export function contactForSending(s: any, kind: 'phone' | 'email' | 'guardian'): string {
  if (!s.student_key || !s[`${kind}_enc`]) throw new Deny(409, 'no_contact', kind === 'guardian' ? 'Add the parent’s phone number first.' : kind === 'phone' ? 'This student has no phone number on record.' : 'This student has no email address on record.');
  return open(unwrapStudentKey(s.student_key, s.id), s[`${kind}_enc`], `${s.id}:${kind}`).toString('utf8');
}
export function sealText(s: any, eventId: string, body: string) { return seal(unwrapStudentKey(s.student_key, s.id), body, eventId); }
export function openTexts<T extends { id: string; body_enc: string | null }>(s: any, rows: T[]) {
  const key = s.student_key && unwrapStudentKey(s.student_key, s.id);
  return rows.map(({ body_enc, ...r }) => ({ ...r, text: body_enc && key ? open(key, body_enc, r.id).toString('utf8') : null }));
}

/** Fair and explainable: right desk, then a shared language, then whoever has the fewest open students. */
export function allocate(studentId: string, opts: { notUser?: string; at?: number; because?: string } = {}) {
  const s = get('SELECT * FROM students WHERE id = ?', studentId);
  const teams = all<{ id: string; name: string; programs: string }>('SELECT * FROM teams');
  const team = teams.find((t) => t.programs.split('|').includes(s.program));
  const people = all(
    `SELECT u.*, (SELECT COUNT(*) FROM students WHERE owner_id = u.id AND ${OPEN}) AS load
     FROM users u WHERE u.role = 'counsellor' AND u.on_shift = 1 AND (? = '' OR u.team_id = ?) AND u.id != ?`,
    team?.id ?? '', team?.id ?? '', opts.notUser ?? '').filter((u) => u.load < u.capacity);
  const speaks = (u: any) => (s.language !== 'English' && u.languages.split('|').includes(s.language) ? 1 : 0);
  const [best] = people.sort((a, b) => speaks(b) - speaks(a) || a.load - b.load || a.last_assigned_at - b.last_assigned_at);
  const at = opts.at ?? Date.now();
  if (!best) {
    run('UPDATE students SET owner_id = NULL, team_id = ?, assigned_why = ?, assigned_at = NULL WHERE id = ?', team?.id ?? teams[0]?.id ?? null, 'Everyone on this desk is full or off shift', studentId);
    publish({ role: 'lead', teamId: team?.id }, 'changed', { studentId });
    return null;
  }
  const why = [opts.because, team && `${team.name} desk`, speaks(best) && `speaks ${s.language}`, `${best.load} open students, the fewest free`].filter(Boolean).join(', ');
  assign(s, best, why, at);
  return best;
}
export function assign(s: any, to: any, why: string, at = Date.now()) {
  tx(() => {
    run('UPDATE students SET owner_id = ?, team_id = ?, assigned_why = ?, assigned_at = ? WHERE id = ?', to.id, to.team_id, why, at, s.id);
    run('UPDATE users SET last_assigned_at = ? WHERE id = ?', at, to.id);
    audit({ action: 'student.assigned', studentId: s.id, detail: `To ${to.name}: ${why}`, at });
  });
  if (s.owner_id && s.owner_id !== to.id) publish({ userId: s.owner_id }, 'changed', { studentId: s.id });
  publish({ userId: to.id }, 'assigned', { studentId: s.id, name: s.name, program: s.program });
  publish({ role: 'lead', teamId: to.team_id }, 'changed', { studentId: s.id });
}
export function changed(s: { id: string; owner_id: string | null; team_id: string | null }) {
  if (s.owner_id) publish({ userId: s.owner_id }, 'changed', { studentId: s.id });
  publish({ role: 'lead', teamId: s.team_id }, 'changed', { studentId: s.id });
  publish({ role: 'manager' }, 'changed', { studentId: s.id });
  publish({ topic: `student:${s.id}` }, 'changed', {});
  publish({ topic: `phone:${s.id}` }, 'changed', {});
}

const SOURCE_POINTS: Record<string, number> = { 'Walk-in': 30, Referral: 25, 'Phone call': 20, WhatsApp: 20, Website: 15, 'Web chat': 15, SMS: 15, Email: 15, 'Education fair': 10, 'Partner portal': 5 };
/** How ready a student looks, with the reasons in words. No black box, nothing sent to an outside AI. */
export function readiness(s: any): { score: number; why: string[] } {
  const why: string[] = []; let score = SOURCE_POINTS[s.source] ?? 5;
  if (score >= 20) why.push(s.source === 'Walk-in' ? 'Visited the office' : s.source === 'Referral' ? 'Came through a referral' : 'Contacted us first');
  const days = s.last_in_at ? (Date.now() - s.last_in_at) / 86400_000 : Infinity;
  if (days < 1) { score += 30; why.push('Replied today'); } else if (days < 3) { score += 20; why.push('Replied in the last 3 days'); } else if (days < 7) { score += 10; why.push('Replied this week'); }
  const n = s.inbound ?? get<{ n: number }>(`SELECT COUNT(*) AS n FROM events WHERE student_id = ? AND direction = 'in'`, s.id)!.n;
  if (n >= 2) { score += Math.min(20, n * 4); why.push(`${n} messages or calls from them`); }
  if (s.program !== UNKNOWN_PROGRAM) { score += 10; why.push(`Wants ${s.program}`); }
  const step = STAGES.indexOf(s.stage); if (step >= 2 && step < 6) { score += step * 4; why.push(`Already ${s.stage}`); }
  return { score: Math.min(100, score), why };
}

export const canMessage = (s: any) =>
  s.erased_at ? 'This student’s data was erased.' : s.opted_out_at ? 'This student asked us to stop. You can’t contact them.'
  : s.is_minor && !s.guardian_ok_at ? 'This student is under 18. A parent has to agree first.' : null;

/** What a screen may see. Contacts leave the server only as masks. */
export function card(s: any) {
  const late = !s.first_reply_at && s.owner_id && s.stage === 'new' ? s.assigned_at + config.firstReplyMins * 60_000 : null;
  return {
    id: s.id, name: s.name, city: s.city, language: s.language, program: s.program, source: s.source, stage: s.stage, stageAt: s.stage_at,
    owner: s.owner_name ?? null, ownerId: s.owner_id, phone: s.phone_mask, email: s.email_mask, createdAt: s.created_at,
    lastInAt: s.last_in_at, lastOutAt: s.last_out_at, unread: s.unread, nextAt: s.next_at, nextWhat: s.next_what,
    replyBy: late, blocked: canMessage(s), minor: !!s.is_minor, guardianOkAt: s.guardian_ok_at, guardian: s.guardian_mask, optedOut: !!s.opted_out_at,
    erased: !!s.erased_at, lostReason: s.lost_reason, score: readiness(s),
  };
}
export const CARD_SQL = `SELECT s.*, u.name AS owner_name,
  (SELECT COUNT(*) FROM events e WHERE e.student_id = s.id AND e.direction = 'in') AS inbound
  FROM students s LEFT JOIN users u ON u.id = s.owner_id`;

export function erase(s: any) {
  tx(() => {
    run(`UPDATE students SET name = 'Erased student', city = NULL, student_key = NULL, phone_enc = NULL, phone_mask = NULL, phone_idx = NULL,
         email_enc = NULL, email_mask = NULL, email_idx = NULL, guardian_enc = NULL, guardian_mask = NULL, guardian_idx = NULL, next_at = NULL, next_what = NULL, unread = 0, erased_at = ? WHERE id = ?`, Date.now(), s.id);
    run('UPDATE events SET body_enc = NULL WHERE student_id = ?', s.id);
    run(`UPDATE consents SET given_by = 'Parent' WHERE student_id = ? AND given_by LIKE 'Parent:%'`, s.id);
  });
}
