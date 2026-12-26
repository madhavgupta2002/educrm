import { createInterface } from 'node:readline/promises';
import { get, run } from './db.ts';
import { audit } from './audit.ts';
import { hashPassword, newId } from './crypto.ts';
import { createEnrolCode } from './guard.ts';

/** First run, or adding staff: creates an account and a one-time code that registers one PC. */
const io = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q: string, check: (v: string) => boolean, why: string): Promise<string> => {
  for (;;) { const v = (await io.question(`${q}: `)).trim(); if (check(v)) return v; console.log(`  ${why}`); }
};
const first = !get('SELECT 1 FROM users');
if (first) {
  console.log('No accounts yet. The first account is the manager.\n');
  if (!get('SELECT 1 FROM teams')) {
    run('INSERT INTO teams VALUES (?,?,?)', 'ug', 'Undergraduate', 'BBA|BCA|B.Com|B.Tech CSE');
    run('INSERT INTO teams VALUES (?,?,?)', 'pg', 'Postgraduate', 'MBA|MCA|M.Sc Data Science');
  }
}
const role = first ? 'manager' : await ask('Role (counsellor, lead or manager)', (v) => ['counsellor', 'lead', 'manager'].includes(v), 'Type one of the three.');
const name = await ask('Full name', (v) => v.length > 1, 'Add a name.');
const email = (await ask('Work email', (v) => /^\S+@\S+\.\S+$/.test(v) && !get('SELECT 1 FROM users WHERE email = ?', v.toLowerCase()), 'Use a new, valid address.')).toLowerCase();
const team = role === 'manager' ? null : await ask('Team id (ug or pg)', (v) => !!get('SELECT 1 FROM teams WHERE id = ?', v), 'No such team.');
const extension = role === 'counsellor' ? await ask('Desk phone extension', (v) => /^\d{2,6}$/.test(v), 'Digits only.') : null;
const password = await ask('Password, 12 or more characters', (v) => v.length >= 12, 'Too short.');
const id = newId('usr');
run('INSERT INTO users (id, name, email, role, team_id, pass_hash, extension) VALUES (?,?,?,?,?,?,?)', id, name, email, role, team, hashPassword(password), extension);
audit({ action: 'user.added', detail: `${name}, ${role}` });
if (first || (await io.question('Register a PC for them now? (y/n): ')).trim() === 'y') {
  const label = await ask('Name for the PC, e.g. Front office PC 1', (v) => v.length > 1 && v.length <= 40, 'Up to 40 characters.');
  const code = createEnrolCode(label, id);
  console.log(`\nOpen EduCRM on that PC within 15 minutes and enter: ${code.slice(0, 5)}-${code.slice(5)}`);
}
io.close();
