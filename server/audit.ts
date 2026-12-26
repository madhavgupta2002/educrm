import { all, db, get, run, tx } from './db.ts';
import { auditKey, hmac } from './crypto.ts';
import { publish } from './live.ts';

export type AuditEntry = {
  action: string; ok?: boolean; userId?: string | null; deviceId?: string | null;
  ip?: string | null; studentId?: string | null; detail?: string; at?: number;
};
const GENESIS = '0'.repeat(64);
const line = (r: any) => JSON.stringify([r.seq, r.at, r.action, r.ok, r.user_id, r.device_id, r.ip, r.student_id, r.detail, r.prev]);

/**
 * Append one line to the access log. Each line is sealed with a key that is not in the database and
 * includes the seal of the line before it, so an edit, a gap or a reorder shows up in verifyAudit().
 */
export function audit(e: AuditEntry): number {
  return tx(() => {
    const last = get<{ seq: number; hash: string }>('SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1');
    const row = {
      seq: (last?.seq ?? 0) + 1, at: e.at ?? Date.now(), action: e.action, ok: e.ok === false ? 0 : 1,
      user_id: e.userId ?? null, device_id: e.deviceId ?? null, ip: e.ip ?? null, student_id: e.studentId ?? null,
      detail: e.detail ?? '', prev: last?.hash ?? GENESIS,
    };
    run('INSERT INTO audit VALUES (?,?,?,?,?,?,?,?,?,?,?)', row.seq, row.at, row.action, row.ok, row.user_id, row.device_id,
      row.ip, row.student_id, row.detail, row.prev, hmac(auditKey, line(row)));
    if (!row.ok) publish({ role: 'manager' }, 'security', { seq: row.seq, action: row.action });
    return row.seq;
  });
}

export function verifyAudit(): { ok: boolean; count: number; brokenAt?: number } {
  let prev = GENESIS, count = 0;
  for (const r of db.prepare('SELECT * FROM audit ORDER BY seq').iterate() as Iterable<any>) {
    count++;
    if (r.seq !== count || r.prev !== prev || r.hash !== hmac(auditKey, line(r))) return { ok: false, count, brokenAt: r.seq };
    prev = r.hash;
  }
  return { ok: true, count };
}

export function readAudit(opts: { before?: number; blockedOnly?: boolean; studentId?: string; limit?: number }) {
  return all(
    `SELECT a.seq, a.at, a.action, a.ok, a.ip, a.detail, u.name AS who, d.label AS device, s.name AS student
     FROM audit a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN devices d ON d.id = a.device_id
     LEFT JOIN students s ON s.id = a.student_id
     WHERE a.seq < ? AND (? = 0 OR a.ok = 0) AND (? = '' OR a.student_id = ?) ORDER BY a.seq DESC LIMIT ?`,
    opts.before ?? Number.MAX_SAFE_INTEGER, opts.blockedOnly ? 1 : 0, opts.studentId ?? '', opts.studentId ?? '', Math.min(opts.limit ?? 25, 50));
}
