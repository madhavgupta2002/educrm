import { all, db, get, run } from '../db.ts';
import { audit, readAudit, verifyAudit } from '../audit.ts';
import { config } from '../config.ts';
import { checkPassword, hashPassword, newToken } from '../crypto.ts';
import { contactIndex } from '../crypto.ts';
import { hasContacts, normalisePhone } from '../contacts.ts';
import { cookie, createEnrolCode, endSessions, enrolDevice, guardStaff, requireDevice, requireOffice, requireRole, scope, spendView, startSession, studentFor } from '../guard.ts';
import { Deny, HANDLED, Router, clearLimit, rateLimit, text, type Ctx } from '../http.ts';
import { subscribe } from '../live.ts';
import { allocate, assign, captureLead, card, CARD_SQL, changed, erase, markMinor, openTexts, saveGuardianPhone, STAGES } from '../students.ts';
import { channelReady, CHANNEL_NAMES, noteOtherName, record, send, whatsappOpen, WHATSAPP_WINDOW } from '../gateway/index.ts';
import { providers } from '../gateway/providers.ts';
import { endRoom, forStaff, goLive, placeCall, relay, staffRoom, startVideo } from '../gateway/rooms.ts';
import { asTemplate, fill, TEMPLATES } from '../templates.ts';

const DAY = 86400_000;
const IST = 5.5 * 3600_000;
const startOfToday = () => Math.floor((Date.now() + IST) / DAY) * DAY - IST;

/** Log a screen before its data leaves. Live refreshes of the same screen within a minute share one line. */
const lastSeen = new Map<string, number>();
function logView(c: Ctx, action: string, detail: string, studentId?: string) {
  const key = `${c.user.id}:${c.deviceId}:${action}:${studentId ?? ''}`, now = Date.now();
  if (now - (lastSeen.get(key) ?? 0) < 60_000) return;
  audit({ action, userId: c.user.id, deviceId: c.deviceId, ip: c.ip, studentId, detail });
  lastSeen.set(key, now);
}
const log = (c: Ctx, action: string, studentId?: string, detail?: string) =>
  audit({ action, userId: c.user.id, deviceId: c.deviceId, ip: c.ip, studentId, detail });

/* Routes that run before sign-in. The office network is always checked; sign-in also needs a registered device. */
export const doorRoutes = new Router(requireOffice);
doorRoutes.on('POST', '/api/devices/enrol', (c) => { rateLimit(`enrol:${c.ip}`, 10, 10 * 60_000); return enrolDevice(c); });
const DUMMY_HASH = hashPassword(newToken());
doorRoutes.on('POST', '/api/login', (c) => {
  requireDevice(c);
  const email = text(c.body.email, 254, 'your work email').toLowerCase();
  // Only failures add up: a correct password clears the count.
  rateLimit(`login:${email}`, 8, 10 * 60_000);
  const u = get('SELECT * FROM users WHERE email = ?', email);
  // Always do the slow check, so timing does not reveal which emails exist.
  if (!checkPassword(String(c.body.password ?? '').slice(0, 200), u?.pass_hash ?? DUMMY_HASH) || !u) throw new Deny(401, 'bad_login', 'That email and password don’t match.', 'login.failed');
  clearLimit(`login:${email}`);
  startSession(c, u.id);
  audit({ action: 'login', userId: u.id, deviceId: c.deviceId, ip: c.ip });
  return { role: u.role };
});

export const staff = new Router(guardStaff);

staff.on('GET', '/api/me', (c) => {
  const device = get('SELECT label FROM devices WHERE id = ?', c.deviceId);
  const team = c.user.team_id ? get('SELECT name FROM teams WHERE id = ?', c.user.team_id)?.name : null;
  const { id, name, role } = c.user;
  return {
    id, name, role, team, device: device.label, ip: c.ip, stun: config.stunUrls, templates: TEMPLATES.map(({ id, label }) => ({ id, label })),
    programs: all('SELECT programs FROM teams').flatMap((t) => t.programs.split('|')), stages: STAGES, idleMins: config.session.idleMs / 60_000,
  };
});
staff.on('POST', '/api/logout', (c) => { log(c, 'logout'); endSessions('token_hash = ?', c.sessionHash!); c.res.setHeader('Set-Cookie', cookie('session', '', 0)); });
staff.on('GET', '/api/stream', (c) => { subscribe(c.res, { userId: c.user.id, teamId: c.user.team_id, role: c.user.role, sessionHash: c.sessionHash! }); return HANDLED; });

/* Work queue */
staff.on('GET', '/api/today', (c) => {
  const { sql, args } = scope(c.user), now = Date.now(), endOfDay = startOfToday() + DAY;
  const rows = all(`${CARD_SQL} WHERE ${sql} AND s.erased_at IS NULL AND s.stage NOT IN ('enrolled','lost') AND s.opted_out_at IS NULL
    AND (s.unread > 0 OR (s.stage = 'new' AND s.first_reply_at IS NULL) OR s.next_at < ? OR COALESCE(s.last_out_at, s.created_at) < ?)
    ORDER BY (s.unread > 0) DESC, (s.stage = 'new' AND s.first_reply_at IS NULL) DESC, (COALESCE(s.next_at, 9e15) < ?) DESC, COALESCE(s.next_at, s.last_in_at, s.created_at)
    LIMIT ?`, ...args, endOfDay, now - 5 * DAY, endOfDay, config.pageSize);
  const items = rows.map((s) => ({ ...card(s), group: s.unread ? 'waiting' : s.stage === 'new' && !s.first_reply_at ? 'first' : s.next_at && s.next_at < endOfDay ? 'follow' : 'quiet' }));
  logView(c, 'list.open', `Today, ${items.length} students`);
  const done = get(`SELECT COUNT(DISTINCT student_id) AS n FROM events WHERE user_id = ? AND direction = 'out' AND at > ?`, c.user.id, startOfToday())!.n;
  return { items, doneToday: done };
});

/* Lists are small on purpose: 25 rows, masked, no total dump */
staff.on('GET', '/api/students', (c) => {
  const q = c.url.searchParams;
  if (Number(q.get('limit') || 0) > config.pageSize) throw new Deny(403, 'bulk_blocked', `Limit is ${config.pageSize} a page`, 'bulk.blocked');
  const page = Math.max(0, Math.min(40, Number(q.get('page')) || 0));
  const { sql, args } = scope(c.user);
  const where = [sql], vals: any[] = [...args];
  const search = (q.get('q') || '').trim().slice(0, 80);
  const phone = normalisePhone(search);
  if (phone) { where.push('s.phone_idx = ?'); vals.push(contactIndex('phone', phone)); }
  else if (search) { where.push(`(s.name LIKE ? ESCAPE '\\' OR s.program LIKE ? ESCAPE '\\' OR s.city LIKE ? ESCAPE '\\')`); const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`; vals.push(like, like, like); }
  const stage = q.get('stage');
  if (stage && STAGES.includes(stage as any)) { where.push('s.stage = ?'); vals.push(stage); }
  if (q.get('owner') === 'none') where.push('s.owner_id IS NULL AND s.erased_at IS NULL');
  const total = get(`SELECT COUNT(*) AS n FROM students s WHERE ${where.join(' AND ')}`, ...vals)!.n;
  const items = all(`${CARD_SQL} WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC LIMIT ? OFFSET ?`, ...vals, config.pageSize, page * config.pageSize).map(card);
  log(c, search ? 'list.search' : 'list.open', undefined, `Students, ${items.length} rows`);
  return { items, total, page, pageSize: config.pageSize };
});
const stageCards = (c: Ctx, stage: string, page = 0) => {
  const { sql, args } = scope(c.user);
  return all(`${CARD_SQL} WHERE ${sql} AND s.stage = ? AND s.erased_at IS NULL ORDER BY s.unread DESC, s.stage_at DESC, s.id LIMIT ? OFFSET ?`, ...args, stage, COLUMN_PAGE, page * COLUMN_PAGE).map(card);
};
const COLUMN_PAGE = 10;
/** The next cards in one column, asked for as the person scrolls. */
staff.on('GET', '/api/pipeline/:stage', (c) => {
  if (!STAGES.includes(c.params.stage as any)) throw new Deny(404, 'bad_stage', 'No such stage');
  const page = Math.max(1, Math.min(100, Math.floor(Number(c.url.searchParams.get('page'))) || 1));
  log(c, 'list.open', undefined, `Pipeline, ${c.params.stage}, page ${page + 1}`);
  return { items: stageCards(c, c.params.stage, page) };
});
staff.on('GET', '/api/pipeline', (c) => {
  const { sql, args } = scope(c.user);
  const counts = Object.fromEntries(all(`SELECT s.stage, COUNT(*) AS n FROM students s WHERE ${sql} AND s.erased_at IS NULL GROUP BY s.stage`, ...args).map((r) => [r.stage, r.n]));
  const columns = STAGES.filter((s) => s !== 'lost').map((stage) => ({
    stage, count: counts[stage] ?? 0,
    items: stageCards(c, stage),
  }));
  logView(c, 'list.open', 'Pipeline board');
  return { columns, lost: counts.lost ?? 0 };
});

/* These two addresses exist only to catch and record attempts */
staff.on('GET', '/api/export', () => { throw new Deny(403, 'export_blocked', 'Export blocked', 'export.blocked'); });
staff.on('GET', '/api/students/:id/contact', (c) => { throw new Deny(403, 'contact_hidden', 'Contact hidden', 'contact.blocked', studentFor(c, c.params.id).id); });

/* One student, one timeline */
staff.on('GET', '/api/students/:id', (c) => {
  const s = studentFor(c, c.params.id);
  spendView(c, s.id);
  logView(c, 'student.open', '', s.id);
  const before = Number(c.url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
  const rows = all(`SELECT e.id, e.channel, e.direction, e.body_enc, e.outcome, e.duration_s AS durationS, e.status, e.hidden, e.at, e.party, u.name AS who
    FROM events e LEFT JOIN users u ON u.id = e.user_id WHERE e.student_id = ? AND e.at < ? ORDER BY e.at DESC, e.rowid DESC LIMIT 60`, s.id, before).reverse();
  const channel = (ch: 'whatsapp' | 'sms' | 'email' | 'webchat') => {
    const has = ch === 'email' ? !!s.email_mask : ch === 'webchat' ? !!get(`SELECT 1 FROM events WHERE student_id = ? AND channel = 'webchat' AND direction = 'in'`, s.id) : !!s.phone_mask;
    return { id: ch, name: CHANNEL_NAMES[ch], ready: has && channelReady(ch), why: !has ? (ch === 'webchat' ? 'Not on web chat' : ch === 'email' ? 'No email on record' : 'No phone on record') : channelReady(ch) ? null : 'Not connected', cost: ch === 'webchat' ? 0 : providers[ch].costPaise / 100 };
  };
  const full = get(`${CARD_SQL} WHERE s.id = ?`, s.id);
  return {
    ...card(full), assignedWhy: s.assigned_why, windowEndsAt: whatsappOpen(s) ? s.wa_in_at + WHATSAPP_WINDOW : null,
    channels: (['whatsapp', 'sms', 'email', 'webchat'] as const).map(channel), callReady: !!s.phone_mask && channelReady('call'),
    consents: all('SELECT what, given_by AS by, via, at FROM consents WHERE student_id = ? ORDER BY at DESC LIMIT 5', s.id),
    views: c.user.role === 'counsellor' ? [] : readAudit({ studentId: s.id, limit: 8 }),
    timeline: openTexts(s, rows), more: rows.length === 60,
  };
});
staff.on('POST', '/api/students/:id/read', (c) => { const s = studentFor(c, c.params.id); run('UPDATE students SET unread = 0 WHERE id = ?', s.id); changed(s); });
staff.on('GET', '/api/students/:id/template/:tid', (c) => {
  const s = studentFor(c, c.params.id);
  const body = fill(c.params.tid, c.url.searchParams.get('lang') || 'en', { name: s.name, program: s.program, me: c.user.name });
  if (!body) throw new Deny(404, 'no_template', 'That saved reply no longer exists.');
  return { text: body };
});
staff.on('POST', '/api/students/:id/messages', async (c) => {
  const s = studentFor(c, c.params.id);
  const saved = String(c.body.templateId ?? ''), values = { name: s.name, program: s.program, me: c.user.name };
  const exact = saved ? fill(saved, c.body.lang, values) : null;
  let body = text(c.body.text, 2000, 'a message', !exact);
  // Only an untouched saved reply counts as approved by WhatsApp.
  const template = exact && (!body || body === exact) ? asTemplate(saved, c.body.lang, values) : undefined;
  if (template) body = exact!;
  const id = await send(s, { channel: c.body.channel, text: body, user: c.user, template });
  log(c, 'message.sent', s.id, CHANNEL_NAMES[c.body.channel as 'sms']);
  return { id };
});
staff.on('POST', '/api/students/:id/notes', (c) => {
  const s = studentFor(c, c.params.id), body = text(c.body.text, 2000, 'a note');
  if (hasContacts(body)) throw new Deny(422, 'private_contact', 'Remove the phone number, email or UPI ID', 'message.blocked', s.id);
  record(s, { channel: 'note', direction: 'note', text: body, userId: c.user.id });
});
staff.on('PATCH', '/api/students/:id', (c) => {
  const s = studentFor(c, c.params.id), b = c.body;
  if (b.stage !== undefined && b.stage !== s.stage) {
    if (!STAGES.includes(b.stage)) throw new Deny(400, 'bad_stage', 'Pick a stage from the list.');
    const reason = b.stage === 'lost' ? text(b.lostReason, 120, 'why they dropped out') : null;
    run('UPDATE students SET stage = ?, stage_at = ?, lost_reason = ? WHERE id = ?', b.stage, Date.now(), reason, s.id);
    record(s, { channel: 'system', direction: 'note', text: `Moved from ${s.stage} to ${b.stage}${reason ? `: ${reason}` : ''}`, userId: c.user.id });
    log(c, 'student.moved', s.id, `${s.stage} to ${b.stage}`);
  }
  if (b.nextAt !== undefined) {
    const at = b.nextAt === null ? null : Number(b.nextAt);
    if (at !== null && !(at > Date.now() - DAY && at < Date.now() + 400 * DAY)) throw new Deny(400, 'bad_date', 'Pick a follow-up date in the next year.');
    run('UPDATE students SET next_at = ?, next_what = ? WHERE id = ?', at, at && text(b.nextWhat ?? 'Follow up', 120, 'what to do'), s.id);
  }
  if (b.isMinor === true && !s.is_minor) markMinor(s.id);
  if (b.program !== undefined) run('UPDATE students SET program = ? WHERE id = ?', text(b.program, 60, 'a programme'), s.id);
  changed(s);
});

/* Calls and video */
staff.on('POST', '/api/students/:id/call', async (c) => { const s = studentFor(c, c.params.id); const r = await placeCall(s, c.user); log(c, 'call.started', s.id); return forStaff(r); });
staff.on('POST', '/api/students/:id/video', async (c) => {
  const s = studentFor(c, c.params.id), room = startVideo(s, c.user);
  const base = config.publicUrl || (config.demo ? `${config.trustedProxies ? 'https' : 'http'}://${c.req.headers.host}` : '');
  if (!base) { endRoom(room, 'Cancelled'); throw new Deny(503, 'no_public_url', 'Video links need the college’s public address. Ask your manager to set it.'); }
  const channel = c.body.channel ?? (whatsappOpen(s) ? 'whatsapp' : s.phone_mask ? 'sms' : 'email');
  try { await send(s, { channel, text: `Your counsellor is ready for a video chat. Join here: ${base}/join#${room.token}`, user: null }); }
  catch (e) { endRoom(room, 'Cancelled'); throw e; }
  log(c, 'video.started', s.id, `Link sent by ${CHANNEL_NAMES[channel as 'sms']}`);
  return forStaff(room);
});
staff.on('POST', '/api/rooms/:id/accept', (c) => { const r = staffRoom(c.params.id, c.user); r.userId ??= c.user.id; goLive(r); log(c, 'call.answered', r.studentId); return forStaff(r); });
staff.on('POST', '/api/rooms/:id/signal', (c) => relay(staffRoom(c.params.id, c.user), 'staff', c.body.data) ?? {});
staff.on('POST', '/api/rooms/:id/end', (c) => { const r = staffRoom(c.params.id, c.user); endRoom(r, r.liveAt ? undefined : r.direction === 'in' ? 'Declined' : 'Cancelled'); });
staff.on('POST', '/api/events/:id/outcome', (c) => {
  const e = get(`SELECT * FROM events WHERE id = ? AND channel IN ('call','video')`, c.params.id);
  if (!e) throw new Deny(404, 'no_call', 'That call is not on record.');
  const s = studentFor(c, e.student_id);
  run('UPDATE events SET outcome = ? WHERE id = ?', text(c.body.outcome, 60, 'an outcome'), e.id);
  changed(s);
});

/* Front desk */
staff.on('POST', '/api/walkins', (c) => {
  const b = c.body;
  if (b.consent !== true) throw new Deny(400, 'no_consent', 'Read the notice to the visitor and tick the box once they agree.');
  const name = text(b.name, 80, 'the visitor’s name');
  const { id, existing, otherName } = captureLead({
    name, phone: b.phone, email: b.email, city: text(b.city, 60, 'a city', false) || undefined, language: text(b.language, 30, 'a language', false) || undefined,
    program: text(b.program, 60, 'a programme', false) || undefined, source: 'Walk-in', isMinor: b.isMinor === true, consent: { what: 'Admission guidance', by: 'Student', via: 'Front desk' },
  });
  const s = get(`${CARD_SQL} WHERE s.id = ?`, id);
  noteOtherName(id, otherName);
  record(s, { channel: 'walkin', direction: 'in', text: text(b.note, 500, 'a note', false) || 'Visited the admissions office', userId: c.user.id });
  log(c, 'student.walkin', id);
  const canOpen = c.user.role === 'manager' || (c.user.role === 'lead' ? s.team_id === c.user.team_id : s.owner_id === c.user.id);
  return { id: canOpen ? id : null, existing, owner: s.owner_name, why: existing ? 'Already known, so the visit was added to their timeline' : s.assigned_why };
});
staff.on('POST', '/api/students/:id/guardian', async (c) => {
  const s = studentFor(c, c.params.id);
  if (!s.is_minor || s.guardian_ok_at) throw new Deny(409, 'not_needed', 'This student doesn’t need a parent’s consent.');
  saveGuardianPhone(s, text(c.body.phone, 20, 'the parent’s phone number'));
  const base = config.publicUrl || (config.demo ? `${config.trustedProxies ? 'https' : 'http'}://${c.req.headers.host}` : '');
  if (!base) throw new Deny(503, 'no_public_url', 'Consent links need the college’s public address. Ask your manager to set it.');
  const token = newToken();
  run('INSERT INTO meta VALUES (?, ?)', `guardian:${token}`, JSON.stringify({ studentId: s.id, until: Date.now() + 3 * DAY }));
  await send(get('SELECT * FROM students WHERE id = ?', s.id), { channel: 'sms', toGuardian: true, user: null, text: `For the parent or guardian of ${s.name.split(' ')[0]}: please confirm we may contact your child about admission. ${base}/consent#${token}` });
  log(c, 'consent.asked', s.id);
});

/* Team lead */
staff.on('POST', '/api/students/:id/assign', (c) => {
  requireRole(c, 'lead', 'manager');
  const s = studentFor(c, c.params.id);
  const to = get(`SELECT * FROM users WHERE id = ? AND role = 'counsellor'`, String(c.body.userId));
  if (!to || (c.user.role === 'lead' && to.team_id !== c.user.team_id)) throw new Deny(400, 'bad_user', 'Pick a counsellor from your team.');
  assign(s, to, `Given by ${c.user.name}`);
});
staff.on('GET', '/api/team', (c) => {
  requireRole(c, 'lead', 'manager');
  const team = c.user.role === 'lead' ? c.user.team_id : c.url.searchParams.get('team') || '';
  const today = startOfToday(), lateBefore = Date.now() - config.firstReplyMins * 60_000;
  const people = all(`SELECT u.id, u.name, u.languages, u.capacity, u.on_shift AS onShift,
      (SELECT COUNT(*) FROM students s WHERE s.owner_id = u.id AND s.stage NOT IN ('enrolled','lost') AND s.erased_at IS NULL) AS open,
      (SELECT COUNT(*) FROM students s WHERE s.owner_id = u.id AND s.unread > 0) AS waiting,
      (SELECT COUNT(*) FROM students s WHERE s.owner_id = u.id AND s.stage = 'new' AND s.first_reply_at IS NULL AND (s.is_minor = 0 OR s.guardian_ok_at IS NOT NULL) AND s.assigned_at < ?) AS late,
      (SELECT COUNT(DISTINCT student_id) FROM events e WHERE e.user_id = u.id AND e.at > ? AND e.direction = 'out') AS reachedToday,
      (SELECT COUNT(*) FROM students s WHERE s.owner_id = u.id AND s.stage = 'enrolled') AS enrolled
    FROM users u WHERE u.role = 'counsellor' AND (? = '' OR u.team_id = ?) ORDER BY late DESC, waiting DESC, open DESC`, lateBefore, today, team, team);
  const late = all(`${CARD_SQL} WHERE (? = '' OR s.team_id = ?) AND s.erased_at IS NULL AND s.stage = 'new' AND s.first_reply_at IS NULL AND (s.is_minor = 0 OR s.guardian_ok_at IS NOT NULL) AND (s.owner_id IS NULL OR s.assigned_at < ?) ORDER BY s.created_at LIMIT 12`, team, team, lateBefore).map(card);
  logView(c, 'list.open', 'Team board');
  return { people: people.map((p) => ({ ...p, languages: p.languages.split('|') })), late, firstReplyMins: config.firstReplyMins };
});
staff.on('POST', '/api/team/rescue', (c) => {
  requireRole(c, 'lead');
  const late = all(`SELECT * FROM students WHERE team_id = ? AND erased_at IS NULL AND stage = 'new' AND first_reply_at IS NULL AND (is_minor = 0 OR guardian_ok_at IS NOT NULL) AND (owner_id IS NULL OR assigned_at < ?)`, c.user.team_id, Date.now() - config.firstReplyMins * 60_000);
  let moved = 0;
  for (const s of late) if (allocate(s.id, { notUser: s.owner_id ?? '', because: 'Waited too long' })) moved++;
  log(c, 'team.rescue', undefined, `${moved} late enquiries shared out again`);
  return { moved };
});
staff.on('POST', '/api/users/:id/shift', (c) => {
  requireRole(c, 'lead', 'manager');
  const u = get(`SELECT * FROM users WHERE id = ? AND role = 'counsellor'`, c.params.id);
  if (!u || (c.user.role === 'lead' && u.team_id !== c.user.team_id)) throw new Deny(404, 'no_user', 'That person is not in your team.');
  run('UPDATE users SET on_shift = ? WHERE id = ?', c.body.on ? 1 : 0, u.id);
  log(c, 'team.shift', undefined, `${u.name} ${c.body.on ? 'on' : 'off'} shift`);
});

/* Manager */
staff.on('GET', '/api/overview', (c) => {
  requireRole(c, 'manager');
  const month = Date.now() - 30 * DAY, live = 'erased_at IS NULL';
  const order = STAGES.slice(0, 6);
  const counts = Object.fromEntries(all(`SELECT stage, COUNT(*) AS n FROM students WHERE ${live} GROUP BY stage`).map((r) => [r.stage, r.n]));
  const funnel = order.map((stage, i) => ({ stage, n: order.slice(i).reduce((t, x) => t + (counts[x] ?? 0), 0) }));
  const today = startOfToday();
  const perDay = Object.fromEntries(all(`SELECT CAST((created_at + ${IST}) / ${DAY} AS INTEGER) AS d, COUNT(*) AS n FROM students WHERE created_at > ? GROUP BY d`, today - 13 * DAY).map((r) => [r.d, r.n]));
  const day0 = Math.round((today + IST) / DAY);
  const replies = all<{ m: number }>(`SELECT (first_reply_at - created_at) / 60000.0 AS m FROM students WHERE first_reply_at IS NOT NULL AND created_at > ? ORDER BY m`, month);
  const seats = get(`SELECT COUNT(*) AS n FROM users WHERE role = 'counsellor'`)!.n;
  const costs = all(`SELECT channel, COUNT(*) AS n, SUM(cost_paise) / 100.0 AS rupees FROM events WHERE at > ? AND channel NOT IN ('note','system') GROUP BY channel ORDER BY n DESC`, month);
  logView(c, 'list.open', 'Overview');
  return {
    funnel, lost: counts.lost ?? 0, seats, channels: costs.map((r) => ({ ...r, name: CHANNEL_NAMES[r.channel as 'sms'] })),
    daily: Array.from({ length: 14 }, (_, i) => ({ at: today - (13 - i) * DAY, n: perDay[day0 - 13 + i] ?? 0 })),
    sources: all(`SELECT source, COUNT(*) AS n, SUM(stage = 'enrolled') AS enrolled FROM students WHERE ${live} GROUP BY source ORDER BY n DESC LIMIT 8`),
    medianReply: replies.length ? Math.round(replies[Math.floor(replies.length / 2)].m) : null,
    onTime: replies.length ? Math.round((replies.filter((r) => r.m <= config.firstReplyMins).length / replies.length) * 100) : null,
    people: all(`SELECT u.name, t.name AS team, (SELECT COUNT(*) FROM students WHERE owner_id = u.id AND stage NOT IN ('enrolled','lost')) AS open,
      (SELECT COUNT(*) FROM students WHERE owner_id = u.id AND stage = 'enrolled') AS enrolled, (SELECT COUNT(*) FROM students WHERE owner_id = u.id) AS total,
      (SELECT COUNT(*) FROM events WHERE user_id = u.id AND direction = 'out' AND at > ?) AS touches
      FROM users u JOIN teams t ON t.id = u.team_id WHERE u.role = 'counsellor' ORDER BY enrolled DESC, open DESC`, month),
  };
});
staff.on('POST', '/api/students/:id/erase', (c) => {
  requireRole(c, 'manager');
  const s = studentFor(c, c.params.id);
  if (c.body.confirm !== s.name) throw new Deny(400, 'confirm', 'Type the student’s name to confirm.');
  erase(s); log(c, 'student.erased', s.id, 'Key destroyed at the student’s request'); changed(s);
});

/* Security desk */
staff.on('GET', '/api/security', (c) => {
  requireRole(c, 'manager');
  const day = Date.now() - DAY;
  return {
    blockedToday: get('SELECT COUNT(*) AS n FROM audit WHERE ok = 0 AND at > ?', day)!.n,
    opensToday: get(`SELECT COUNT(*) AS n FROM audit WHERE action = 'student.open' AND at > ?`, day)!.n,
    lines: get('SELECT COALESCE(MAX(seq), 0) AS n FROM audit')!.n,
    viewLimit: config.viewBudget.counsellor, network: config.demo ? '192.168.1.0/24' : config.officeCidrs.join(', '),
    devices: all(`SELECT d.id, d.label, d.status, d.enrolled_at AS enrolledAt, d.last_seen_at AS seenAt, (SELECT u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.device_id = d.id ORDER BY s.seen_at DESC LIMIT 1) AS user
      FROM devices d ORDER BY d.status, COALESCE(d.last_seen_at, 0) DESC LIMIT 30`).map((d) => ({ ...d, current: d.id === c.deviceId })),
  };
});
staff.on('GET', '/api/security/log', (c) => {
  requireRole(c, 'manager');
  const q = c.url.searchParams;
  return { items: readAudit({ before: Number(q.get('before')) || undefined, blockedOnly: q.get('blocked') === '1' }) };
});
staff.on('POST', '/api/security/verify', (c) => { requireRole(c, 'manager'); const r = verifyAudit(); log(c, 'log.checked', undefined, r.ok ? `${r.count} lines intact` : `Broken at line ${r.brokenAt}`); return r; });
/** Security drill: really try to rewrite the log, and report what the database says. Always rolled back. */
staff.on('POST', '/api/security/try-edit-log', (c) => {
  let refused = '';
  db.exec('SAVEPOINT drill');
  try { db.exec(`UPDATE audit SET detail = 'nothing happened' WHERE seq = 1`); } catch (e) { refused = (e as Error).message; }
  db.exec('ROLLBACK TO drill'); db.exec('RELEASE drill');
  if (!refused) throw new Error('audit triggers are missing');
  throw new Deny(403, 'log_locked', `Log is locked`, 'log.tamper');
});
staff.on('POST', '/api/devices/codes', (c) => {
  requireRole(c, 'manager');
  const label = text(c.body.label, 40, 'a name for the device');
  const code = createEnrolCode(label, c.user.id);
  log(c, 'device.code', undefined, label);
  return { code: `${code.slice(0, 5)}-${code.slice(5)}`, minutes: 15 };
});
staff.on('POST', '/api/devices/:id/remove', (c) => {
  requireRole(c, 'manager');
  const d = get('SELECT * FROM devices WHERE id = ?', c.params.id);
  if (!d) throw new Deny(404, 'no_device', 'That device is not on the list.');
  run(`UPDATE devices SET status = 'removed' WHERE id = ?`, d.id);
  log(c, 'device.removed', undefined, d.label);
  endSessions('device_id = ?', d.id);
});
/** The browser reports copy and print attempts. It is a deterrent, so it only ever adds log lines. */
staff.on('POST', '/api/attempt', (c) => {
  rateLimit(`attempt:${c.user.id}`, 60, 60_000);
  const what = c.body.what === 'print' ? 'print' : 'copy';
  throw new Deny(403, `${what}_blocked`, what === 'print' ? 'Printing blocked' : 'Copying blocked', `${what}.blocked`);
});
