import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';

mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(join(config.dataDir, 'educrm.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, programs TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('counsellor','lead','manager')),
  team_id TEXT REFERENCES teams(id), pass_hash TEXT NOT NULL,
  languages TEXT NOT NULL DEFAULT 'English', capacity INTEGER NOT NULL DEFAULT 40,
  extension TEXT, on_shift INTEGER NOT NULL DEFAULT 1, last_assigned_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, public_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', enrolled_at INTEGER NOT NULL, last_seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS enrol_codes (
  code_hash TEXT PRIMARY KEY, label TEXT NOT NULL, created_by TEXT, expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT NOT NULL REFERENCES devices(id),
  created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT, language TEXT NOT NULL DEFAULT 'English',
  program TEXT NOT NULL, source TEXT NOT NULL, is_minor INTEGER NOT NULL DEFAULT 0, guardian_ok_at INTEGER,
  guardian_enc TEXT, guardian_mask TEXT, guardian_idx TEXT,
  stage TEXT NOT NULL DEFAULT 'new', stage_at INTEGER NOT NULL, lost_reason TEXT,
  owner_id TEXT REFERENCES users(id), team_id TEXT REFERENCES teams(id), assigned_why TEXT, assigned_at INTEGER,
  student_key TEXT, phone_enc TEXT, phone_mask TEXT, phone_idx TEXT UNIQUE,
  email_enc TEXT, email_mask TEXT, email_idx TEXT UNIQUE,
  created_at INTEGER NOT NULL, first_reply_at INTEGER, last_in_at INTEGER, last_out_at INTEGER,
  wa_in_at INTEGER, unread INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER, next_what TEXT, opted_out_at INTEGER, erased_at INTEGER
);
CREATE INDEX IF NOT EXISTS students_owner ON students(owner_id, stage);
CREATE INDEX IF NOT EXISTS students_team ON students(team_id, stage);
CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id), what TEXT NOT NULL,
  given_by TEXT NOT NULL, notice TEXT NOT NULL, via TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id), channel TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in','out','note')), body_enc TEXT, outcome TEXT, duration_s INTEGER,
  status TEXT NOT NULL DEFAULT 'delivered', user_id TEXT REFERENCES users(id),
  external_id TEXT, cost_paise REAL NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
  party TEXT NOT NULL DEFAULT 'student' CHECK (party IN ('student','parent'))
);
CREATE INDEX IF NOT EXISTS events_student ON events(student_id, at);
CREATE INDEX IF NOT EXISTS events_at ON events(at);
CREATE UNIQUE INDEX IF NOT EXISTS events_external ON events(channel, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, action TEXT NOT NULL, ok INTEGER NOT NULL,
  user_id TEXT, device_id TEXT, ip TEXT, student_id TEXT, detail TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_student ON audit(student_id, seq);
CREATE INDEX IF NOT EXISTS audit_ok ON audit(ok, seq);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'the access log cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'the access log cannot be changed'); END;
`);

// Databases made before these columns existed get them here.
for (const [table, column, type] of [['students', 'guardian_enc', 'TEXT'], ['students', 'guardian_mask', 'TEXT'], ['students', 'guardian_idx', 'TEXT'], ['events', 'party', `TEXT NOT NULL DEFAULT 'student'`]])
  if (!(db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);

const cache = new Map<string, StatementSync>();
const prep = (sql: string) => {
  let s = cache.get(sql);
  if (!s) cache.set(sql, (s = db.prepare(sql)));
  return s;
};
type Arg = string | number | null;
export const get = <T = any>(sql: string, ...args: Arg[]) => prep(sql).get(...args) as T | undefined;
export const all = <T = any>(sql: string, ...args: Arg[]) => prep(sql).all(...args) as T[];
export const run = (sql: string, ...args: Arg[]) => prep(sql).run(...args);

let depth = 0;
export function tx<T>(fn: () => T): T {
  if (depth) return fn();
  db.exec('BEGIN IMMEDIATE'); depth++;
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
  finally { depth--; }
}
export const getMeta = (key: string) => get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value;
export const setMeta = (key: string, value: string) =>
  run('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
