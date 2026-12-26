import { BlockList, isIPv6 } from 'node:net';
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { all, get, run } from './db.ts';
import { audit } from './audit.ts';
import { config } from './config.ts';
import { cookieKey, hmac, newId, newToken, safeEqual, sha256 } from './crypto.ts';
import { Deny, type Ctx, type User } from './http.ts';
import { dropSessions } from './live.ts';

/* Gate 1: the office network */
const office = new BlockList();
for (const cidr of config.officeCidrs) {
  const [addr, bits] = cidr.split('/');
  office.addSubnet(addr, Number(bits ?? (isIPv6(addr) ? 128 : 32)), isIPv6(addr) ? 'ipv6' : 'ipv4');
}
export type Place = 'office' | 'home';
export function cookies(c: { req: { headers: any } }): Record<string, string> {
  return Object.fromEntries(String(c.req.headers.cookie || '').split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2));
}
/** Demo only: where the visitor is pretending to sit. The cookie is signed and ignored outside demo mode. */
export function demoPlace(c: Ctx): Place {
  const [place, sig] = (cookies(c).demo_place || '').split('.');
  return place === 'home' && sig && safeEqual(sig, hmac(cookieKey, 'home')) ? 'home' : 'office';
}
export function requireOffice(c: Ctx) {
  if (config.demo) {
    const n = parseInt(sha256(c.ip + (c.req.headers['user-agent'] || '')).slice(0, 4), 16);
    const place = demoPlace(c);
    c.ip = place === 'office' ? `192.168.1.${20 + (n % 200)}` : `49.36.${n % 250}.${(n >> 4) % 250}`;
    if (place === 'office') return;
  } else if (office.check(c.ip, isIPv6(c.ip) ? 'ipv6' : 'ipv4')) return;
  throw new Deny(403, 'outside_office', 'EduCRM only opens on the office network.', 'network.blocked');
}

/* Gate 2: a registered device. The private key was created inside that browser and cannot be exported. */
const bootAt = Date.now();
const seen = new Map<string, number>();
const keys = new Map<string, KeyObject>();
const SKEW = 60_000;

export function verifySignature(publicKey: string, c: Ctx, deviceId: string) {
  const h = c.req.headers;
  const ts = Number(h['x-device-time']), nonce = String(h['x-device-nonce'] || ''), sig = String(h['x-device-signature'] || '');
  const now = Date.now();
  if (!ts || Math.abs(now - ts) > SKEW || ts < bootAt - 2000) throw new Deny(401, 'stale_request', 'This request is too old. Check the clock on this PC and try again.', 'device.stale');
  if (!/^[\w-]{16,64}$/.test(nonce)) throw new Deny(401, 'device_unknown', 'This device is not registered.', 'device.blocked');
  const message = [c.method, c.url.pathname + c.url.search, ts, nonce, sha256(c.raw)].join('\n');
  let key = keys.get(publicKey);
  if (!key) keys.set(publicKey, (key = createPublicKey({ key: JSON.parse(publicKey), format: 'jwk' })));
  if (!verify('sha256', Buffer.from(message), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')))
    throw new Deny(401, 'bad_signature', 'This request was changed on the way or came from another device.', 'device.forged');
  const id = `${deviceId}:${nonce}`;
  if (seen.has(id)) throw new Deny(401, 'replayed', 'This request was already used once.', 'device.replayed');
  seen.set(id, now + 2 * SKEW);
}
setInterval(() => { const now = Date.now(); for (const [k, t] of seen) if (t < now) seen.delete(k); }, 30_000).unref();

export function requireDevice(c: Ctx) {
  const id = String(c.req.headers['x-device-id'] || '');
  const d = id && get('SELECT * FROM devices WHERE id = ?', id);
  if (!d) throw new Deny(401, 'device_unknown', 'This device is not registered. Ask your manager for a registration code.', 'device.blocked');
  c.deviceId = d.id;
  if (d.status !== 'active') throw new Deny(401, 'device_removed', 'This device was removed. Ask your manager for a new code.', 'device.blocked');
  verifySignature(d.public_key, c, d.id);
  if (!d.last_seen_at || Date.now() - d.last_seen_at > 60_000) run('UPDATE devices SET last_seen_at = ? WHERE id = ?', Date.now(), d.id);
}

/* Gate 3: a signed-in person, on the same device they signed in from */
export function requireUser(c: Ctx) {
  const token = cookies(c).session || '';
  const hash = token && sha256(token);
  const s = hash && get('SELECT * FROM sessions WHERE token_hash = ?', hash);
  const now = Date.now();
  if (!s) throw new Deny(401, 'signed_out', 'Sign in to continue.');
  if (s.device_id !== c.deviceId) throw new Deny(401, 'signed_out', 'This sign-in belongs to another device.', 'session.moved');
  if (now - s.seen_at > config.session.idleMs || now - s.created_at > config.session.maxMs) {
    endSessions('token_hash = ?', s.token_hash);
    throw new Deny(401, 'signed_out', 'You were signed out after a quiet spell. Sign in again.');
  }
  if (now - s.seen_at > 30_000) run('UPDATE sessions SET seen_at = ? WHERE token_hash = ?', now, s.token_hash);
  c.sessionHash = s.token_hash;
  c.user = get<User>('SELECT id, name, email, role, team_id, extension FROM users WHERE id = ?', s.user_id)!;
}

export function guardStaff(c: Ctx) { requireOffice(c); requireDevice(c); requireUser(c); }

export function requireRole(c: Ctx, ...roles: User['role'][]) {
  if (!roles.includes(c.user.role)) throw new Deny(403, 'not_your_role', 'Your role cannot open this.', 'role.blocked');
}

/* Gate 4: only the students this person is responsible for */
export function scope(u: User): { sql: string; args: string[] } {
  if (u.role === 'counsellor') return { sql: 's.owner_id = ?', args: [u.id] };
  if (u.role === 'lead') return { sql: 's.team_id = ?', args: [u.team_id ?? ''] };
  return { sql: '1 = 1', args: [] };
}
export function studentFor(c: Ctx, id: string): any {
  const s = get('SELECT * FROM students WHERE id = ?', id);
  const mine = s && (c.user.role === 'manager' || (c.user.role === 'lead' ? s.team_id === c.user.team_id : s.owner_id === c.user.id));
  if (!mine) throw new Deny(404, 'not_yours', 'This student is not in your list.', s ? 'student.blocked' : undefined, s?.id);
  return s;
}

/* Gate 5: a ceiling on how many students one person can open in an hour */
export function spendView(c: Ctx, studentId: string) {
  const hour = Date.now() - 3600_000;
  // In the public demo many visitors share one account, so there the count is per device.
  const device = config.demo ? c.deviceId! : '';
  const opened = all<{ student_id: string }>(
    `SELECT DISTINCT student_id FROM audit WHERE user_id = ? AND (? = '' OR device_id = ?) AND action = 'student.open' AND ok = 1 AND at > ?`, c.user.id, device, device, hour);
  if (opened.length < config.viewBudget[c.user.role] || opened.some((o) => o.student_id === studentId)) return;
  if (config.demo) endSessions('device_id = ?', device); else endSessions('user_id = ?', c.user.id);
  throw new Deny(429, 'view_limit', 'You opened too many students in one hour, so EduCRM signed you out. Your manager can see this.', 'views.exceeded', studentId);
}

export function endSessions(where: 'token_hash = ?' | 'user_id = ?' | 'device_id = ?', value: string) {
  const gone = all<{ token_hash: string }>(`SELECT token_hash FROM sessions WHERE ${where}`, value);
  run(`DELETE FROM sessions WHERE ${where}`, value);
  dropSessions(gone.map((g) => g.token_hash));
}
export function startSession(c: Ctx, userId: string) {
  const token = newToken(), now = Date.now();
  run('INSERT INTO sessions VALUES (?,?,?,?,?)', sha256(token), userId, c.deviceId, now, now);
  c.res.setHeader('Set-Cookie', cookie('session', token, config.session.maxMs / 1000));
}
export const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.tlsCert || config.trustedProxies ? '; Secure' : ''}`;

export function createEnrolCode(label: string, by: string | null, ttlMs = 15 * 60_000): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
  const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => alphabet[b % alphabet.length]).join('');
  run('INSERT INTO enrol_codes VALUES (?,?,?,?,NULL)', sha256(code), label, by, Date.now() + ttlMs);
  return code;
}
/** One code registers one device. The device proves it holds the private key before we store the public one. */
export function enrolDevice(c: Ctx): { deviceId: string; label: string } {
  const code = String(c.body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const row = get('SELECT * FROM enrol_codes WHERE code_hash = ?', sha256(code));
  if (!row || row.used_at || row.expires_at < Date.now()) throw new Deny(403, 'bad_code', 'That code is wrong or has expired. Ask your manager for a new one.', 'device.badcode');
  const k = c.body.publicKey;
  if (k?.kty !== 'EC' || k?.crv !== 'P-256' || typeof k.x !== 'string' || typeof k.y !== 'string') throw new Deny(400, 'bad_key', 'This browser could not create a device key.');
  const jwk = JSON.stringify({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y });
  verifySignature(jwk, c, 'new');
  const id = newId('dev');
  run('UPDATE enrol_codes SET used_at = ? WHERE code_hash = ?', Date.now(), row.code_hash);
  run('INSERT INTO devices (id, label, public_key, enrolled_at) VALUES (?,?,?,?)', id, row.label, jwk, Date.now());
  audit({ action: 'device.registered', deviceId: id, ip: c.ip, detail: row.label });
  return { deviceId: id, label: row.label };
}
