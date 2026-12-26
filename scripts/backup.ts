import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { db } from '../server/db.ts';
import { audit } from '../server/audit.ts';
import { backupKey, open, seal } from '../server/crypto.ts';

/** Nightly backup: a consistent copy, encrypted, written to a second disk in the same office.
 *  node scripts/backup.ts /mnt/backup          writes educrm-<date>.enc
 *  node scripts/backup.ts --restore file.enc out.db */
const [a, b, c] = process.argv.slice(2);
if (a === '--restore') {
  if (!b || !c) throw new Error('Usage: backup.ts --restore file.enc out.db');
  writeFileSync(c, open(backupKey, readFileSync(b, 'utf8'), 'educrm-backup'), { mode: 0o600, flag: 'wx' });
  console.log(`Restored to ${resolve(c)}`);
} else {
  const dir = a || 'data/backups'; mkdirSync(dir, { recursive: true });
  const plain = join(dir, `.tmp-${process.pid}.db`), out = join(dir, `educrm-${new Date().toISOString().slice(0, 10)}.enc`);
  try { db.prepare('VACUUM INTO ?').run(plain); writeFileSync(out, seal(backupKey, readFileSync(plain), 'educrm-backup'), { mode: 0o600 }); }
  finally { rmSync(plain, { force: true }); }
  audit({ action: 'backup.made', detail: out });
  console.log(`Encrypted backup: ${resolve(out)}`);
}
