const TZ = 'Asia/Kolkata';
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: TZ, ...o });
const T = fmt({ hour: 'numeric', minute: '2-digit', hour12: true }), D = fmt({ day: 'numeric', month: 'short' }), W = fmt({ weekday: 'short', day: 'numeric', month: 'short' }), K = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
export const clock = (t: number) => T.format(t).replace(' ', '\u00a0');
export const day = (t: number) => D.format(t);
const dayNo = (t: number) => Math.round(Date.parse(K.format(t)) / 86400_000);
export const daysAway = (t: number) => dayNo(t) - dayNo(Date.now());
export function dayName(t: number) { const n = daysAway(t); return n === 0 ? 'Today' : n === -1 ? 'Yesterday' : n === 1 ? 'Tomorrow' : W.format(t); }
export const when = (t: number) => `${dayName(t)}, ${clock(t)}`;
export function ago(t: number) {
  const m = Math.floor((Date.now() - t) / 60_000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.floor(m / 60)} h ago`;
  const d = -daysAway(t); return d <= 1 ? 'yesterday' : `${d} days ago`;
}
export const length = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ''}`.trim() : `${s} s`);
/** A follow-up time in the office's own time zone. */
export function slot(daysFromNow: number, hour: number) {
  const [y, m, d] = K.format(Date.now() + daysFromNow * 86400_000).split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour - 5, -30);
}
export const rupees = (n: number, digits = 0) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
