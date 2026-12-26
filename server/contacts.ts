/** Everything that decides how a phone number or address is stored, shown and kept inside the office. */

export function normalisePhone(raw: string | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[1-9]\d{9}$/.test(d) ? `+91${d}` : null;
}
export function normaliseEmail(raw: string | undefined): string | null {
  const e = (raw || '').trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254 ? e : null;
}
export const maskPhone = (p: string) => `••••• ••${p.slice(-3)}`;
export const maskEmail = (e: string) => `${e[0]}••••@${e.split('@')[1]}`;

const DEVANAGARI_ZERO = 0x0966;
const toAsciiDigits = (s: string) => s.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - DEVANAGARI_ZERO));
const PHONE = /(?:\+?\d[\s\-.()]{0,2}){9,14}\d/g;
const DATE = /\d{1,2}[-./]\d{1,2}[-./]\d{2,4}|\d{4}-\d{2}-\d{2}/;
const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
const UPI = /\b[\w.\-]{2,}@(?:ok\w+|ybl|ibl|axl|upi|paytm|apl)\b/gi;

function replaceContacts(text: string, mark: string) {
  let found = 0;
  const hit = () => { found++; return mark; };
  const out = toAsciiDigits(text)
    .replace(EMAIL, hit)
    .replace(UPI, hit)
    .replace(PHONE, (m) => (!DATE.test(m) && normalisePhone(m) ? hit() : m));
  return { text: out, found };
}
/** Students often type their number into a chat. The counsellor sees a bar in its place. */
export const redactContacts = (text: string) => replaceContacts(text, '[contact hidden]');
/** Used on what counsellors write, so nobody moves a student to a private number. */
export const hasContacts = (text: string) => replaceContacts(text, '').found > 0;
