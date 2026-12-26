import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { loadMasterKey } from './config.ts';

const master = loadMasterKey();
const derive = (label: string) => Buffer.from(hkdfSync('sha256', master, 'educrm', label, 32));
const wrapKey = derive('student-key-wrap');
const indexKey = derive('contact-index');
export const auditKey = derive('audit-chain');
export const cookieKey = derive('demo-cookie');
export const backupKey = derive('backup');

export const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString('base64url')}`;
export const newToken = () => randomBytes(24).toString('base64url');
export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const hmac = (key: string | Buffer, data: string | Buffer) => createHmac('sha256', key).update(data).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** AES-256-GCM. `context` ties a ciphertext to its row, so it cannot be moved to another student. */
export function seal(key: Buffer, plain: string | Buffer, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function open(key: Buffer, sealed: string, context: string): Buffer {
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)).setAAD(Buffer.from(context));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

/** Every student has their own key. Destroying it makes their contacts and messages unreadable here. Backups made earlier still hold the key. */
export function newStudentKey(studentId: string) {
  const key = randomBytes(32);
  return { key, wrapped: seal(wrapKey, key, studentId) };
}
export const unwrapStudentKey = (wrapped: string, studentId: string) => open(wrapKey, wrapped, studentId);

/** Keyed hash used to find a student by number or address without decrypting anything. */
export const contactIndex = (kind: 'phone' | 'email', value: string) => hmac(indexKey, `${kind}:${value}`);

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${scryptSync(password, salt, 32, SCRYPT).toString('base64')}`;
}
export function checkPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split('.');
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'base64'), 32, SCRYPT), Buffer.from(hash, 'base64'));
}
