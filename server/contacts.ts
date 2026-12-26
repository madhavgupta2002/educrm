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
/** Ten or more digits, however they are spaced: 98765/43210, 0091 98765 43210, two numbers in a row, foreign numbers. */
const PHONE = /\+?(?:\d[\s\-./()_|]{0,3}){9,}\d/g;
/** Real dates are kept out of the phone check, so "visit on 28-12-2026 10:30" is not mistaken for a number. */
const DATE = /((?<!\d)(?:(?:0?[1-9]|[12]\d|3[01])[-./](?:0?[1-9]|1[0-2])[-./](?:20\d{2}|\d{2})|20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))(?!\d))/;
const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
const EMAIL_IN_WORDS = /[\w.\-]+\s*(?:\(at\)|\[at\]|\sat\s)\s*[\w\-]+\s*(?:\(dot\)|\[dot\]|\sdot\s)\s*[a-z]{2,}/gi;
const UPI = /[\w.\-]{2,}@[a-z]{2,}\b/gi;
const NUMBER_IN_WORDS = /\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple)[\s,.\-]*){7,}/gi;

function replaceContacts(text: string, mark: string) {
  let found = 0;
  const hit = () => { found++; return mark; };
  const words = toAsciiDigits(text).replace(EMAIL, hit).replace(EMAIL_IN_WORDS, hit).replace(UPI, hit).replace(NUMBER_IN_WORDS, () => `${hit()} `);
  // split() with a capture keeps the dates at the odd places.
  const out = words.split(DATE).map((part, n) => (n % 2 ? part : part.replace(PHONE, hit))).join('');
  return { text: out, found };
}
/** Students often type their number into a chat. The counsellor sees a bar in its place. */
export const redactContacts = (text: string) => replaceContacts(text, '[contact hidden]');
/** Used on what counsellors write, so nobody moves a student to a private number. */
export const hasContacts = (text: string) => replaceContacts(text, '').found > 0;
