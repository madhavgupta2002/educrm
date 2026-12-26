import { randomBytes } from 'node:crypto';
import { db, get, getMeta, run, setMeta, tx } from './db.ts';
import { audit } from './audit.ts';
import { config } from './config.ts';
import { hashPassword } from './crypto.ts';
import { assign, captureLead, UNKNOWN_PROGRAM } from './students.ts';
import { record, type NewEvent } from './gateway/index.ts';

/**
 * Synthetic data only. Phone numbers start with +91 10, a range India has never assigned to mobiles or
 * landlines, and addresses use example.com, so nothing here can reach a real person.
 */
let state = 20261228;
const rnd = () => { let t = (state += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const between = (a: number, b: number) => a + rnd() * (b - a);
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || getMeta('demo_password') || `demo-${randomBytes(4).toString('hex')}`;

const TEAMS = [
  { id: 'ug', name: 'Undergraduate', programs: ['BBA', 'BCA', 'B.Com', 'B.Tech CSE'] },
  { id: 'pg', name: 'Postgraduate', programs: ['MBA', 'MCA', 'M.Sc Data Science'] },
];
const PEOPLE = [
  ['priya', 'Priya Nair', 'counsellor', 'ug', 'English|Hindi|Malayalam'], ['arjun', 'Arjun Mehta', 'counsellor', 'ug', 'English|Hindi|Gujarati'],
  ['sana', 'Sana Qureshi', 'counsellor', 'ug', 'English|Hindi|Urdu'], ['dev', 'Dev Banerjee', 'counsellor', 'ug', 'English|Bengali|Hindi'],
  ['lakshmi', 'Lakshmi Iyer', 'counsellor', 'pg', 'English|Tamil|Telugu'], ['harpreet', 'Harpreet Gill', 'counsellor', 'pg', 'English|Punjabi|Hindi'],
  ['nikhil', 'Nikhil Joshi', 'counsellor', 'pg', 'English|Marathi|Hindi'],
  ['meera', 'Meera Kapoor', 'lead', 'ug', 'English|Hindi'], ['thomas', 'Thomas Kurian', 'lead', 'pg', 'English|Malayalam'],
  ['vikram', 'Vikram Rao', 'manager', null, 'English|Hindi|Kannada'],
] as const;
export const PERSONAS = [
  { id: 'priya', title: 'Counsellor', does: 'Answers their own students' }, { id: 'meera', title: 'Team lead', does: 'Shares out enquiries' }, { id: 'vikram', title: 'Manager', does: 'Sees results and security' },
];
const FIRST = 'Aditi Akash Ananya Aniket Anjali Ayaan Bhavna Chirag Deepika Devansh Divya Farhan Gauri Harsh Isha Jatin Kabir Karan Kiran Komal Kunal Lavanya Manav Manish Megha Mohit Naina Neel Neha Nisha Omkar Pallavi Parth Pooja Pranav Rahul Rhea Ritika Riya Rohit Sahil Sakshi Samar Shreya Siddharth Simran Sneha Sohail Tanvi Tara Uday Varun Vidya Yash Zoya'.split(' ');
const LAST = 'Agarwal Ansari Bhat Bose Chauhan Chopra Das Desai Dutta Fernandes Ghosh Goyal Gupta Iyer Jain Jha Kaur Khan Kulkarni Kumar Malhotra Menon Mishra Nair Pandey Patel Patil Pillai Rao Rathore Reddy Saxena Sen Shah Singh Sinha Thakur Tiwari Varma Yadav'.split(' ');
const CITIES: [string, string][] = [['Delhi', 'Hindi'], ['Gurugram', 'Hindi'], ['Lucknow', 'Hindi'], ['Jaipur', 'Hindi'], ['Patna', 'Hindi'], ['Kolkata', 'Bengali'], ['Chennai', 'Tamil'], ['Hyderabad', 'Telugu'], ['Kochi', 'Malayalam'], ['Pune', 'Marathi'], ['Nagpur', 'Marathi'], ['Surat', 'Gujarati'], ['Ludhiana', 'Punjabi'], ['Bengaluru', 'English'], ['Indore', 'Hindi']];
const SOURCES = ['Website', 'Website', 'Website', 'WhatsApp', 'WhatsApp', 'Education fair', 'Education fair', 'Partner portal', 'Partner portal', 'Walk-in', 'Referral', 'Phone call'];
const LOST = ['Joined another college', 'Fees too high', 'Stopped replying', 'Wants a different city'];

type Talk = [NewEvent['channel'], 'in' | 'out', string, Partial<NewEvent>?];
const TALKS: Talk[][] = [
  [['whatsapp', 'in', 'Hi, what is the total fee for the course?'], ['whatsapp', 'out', 'Hello! It can be paid in four parts. Shall I share the scholarship slabs too?'], ['whatsapp', 'in', 'Yes please, I got 86% in 12th'], ['call', 'out', '', { outcome: 'Interested', durationS: 312 }]],
  [['email', 'in', 'Question about eligibility\n\nI have a gap year after Class 12. Can I still apply?'], ['email', 'out', 'Yes, one gap year is fine. Please keep a short written reason ready for the interview.'], ['sms', 'out', 'Your counselling slot is confirmed for tomorrow, 11 am.']],
  [['call', 'in', '', { outcome: 'Talked', durationS: 188 }], ['whatsapp', 'out', 'Good talking to you. Here are the documents to keep ready: marksheets, photo ID and one passport photo.'], ['whatsapp', 'in', 'Thank you, will arrange by Friday']],
  [['webchat', 'in', 'Do you have hostel for girls?'], ['webchat', 'out', 'Yes, two hostels on campus with 24-hour security. Would you like to see the rooms on a video call?'], ['video', 'out', '', { outcome: 'Talked', durationS: 640 }]],
  [['call', 'out', '', { outcome: 'No answer', durationS: 0 }], ['sms', 'out', 'We tried calling about your admission enquiry. When is a good time to talk?'], ['sms', 'in', 'after 5pm']],
  [['walkin', 'in', 'Came with both parents, toured the labs and library'], ['whatsapp', 'out', 'It was lovely meeting your family today. Shall I start your application?'], ['whatsapp', 'in', 'Papa is asking about placements last year']],
];
const NOTES = ['Parents want to see the hostel before deciding.', 'Comparing with one college in Pune. Placement data matters most.', 'Scholarship is the deciding factor.', 'Prefers a call after 5 pm.', 'Strong in maths, asked about the analytics elective.'];
const COST: Record<string, number> = { whatsapp: 11.5, sms: 18 };

export function seed() {
  state = 20261228;
  const now = Date.now();
  const jobs: { at: number; go: () => void }[] = [];
  const later = (at: number, go: () => void) => { if (at < now - MIN) jobs.push({ at, go }); };
  const row = (id: string) => get('SELECT * FROM students WHERE id = ?', id);
  let serial = 41_000_000;
  const phone = () => `10${String((serial += 7919 + Math.floor(rnd() * 90))).padStart(8, '0')}`;
  const move = (id: string, stage: string, at: number, extra = '') => later(at, () => {
    const s = row(id); if (s.stage === stage) return;
    run('UPDATE students SET stage = ?, stage_at = ?, lost_reason = ? WHERE id = ?', stage, at, extra || null, id);
    record(s, { channel: 'system', direction: 'note', text: `Moved from ${s.stage} to ${stage}${extra ? `: ${extra}` : ''}`, userId: s.owner_id, at });
  });
  const say = (id: string, [channel, direction, text, more]: Talk, at: number) => later(at, () => {
    const s = row(id), talked = more?.durationS ?? 0;
    record(s, { channel, direction, text: text || undefined, at, userId: direction === 'out' || channel === 'call' ? s.owner_id : null, costPaise: direction === 'in' ? 0 : COST[channel] ?? (channel === 'call' ? Math.ceil(talked / 30) * 19 : 0), ...more });
    if (channel === 'call' && direction === 'in') run('UPDATE students SET unread = 0, first_reply_at = COALESCE(first_reply_at, ?) WHERE id = ?', at, id);
  });
  const opened = (id: string, at: number) => later(at, () => audit({ action: 'student.open', userId: row(id).owner_id, ip: `192.168.1.${20 + (id.charCodeAt(5) % 60)}`, studentId: id, at }));

  tx(() => {
    for (const t of TEAMS) run('INSERT INTO teams VALUES (?,?,?)', t.id, t.name, t.programs.join('|'));
    const hash = hashPassword(DEMO_PASSWORD);
    PEOPLE.forEach(([id, name, role, team, langs], i) =>
      run('INSERT INTO users (id, name, email, role, team_id, pass_hash, languages, extension) VALUES (?,?,?,?,?,?,?,?)', id, name, `${id}@meridian.example`, role, team, hash, langs, String(201 + i)));

    for (let i = 0; i < 168; i++) {
      const age = i < 6 ? between(0.014, 0.09) : i < 12 ? between(0.15, 0.9) : between(1, 44), born = now - age * DAY;
      const [city, language] = pick(CITIES), name = `${pick(FIRST)} ${pick(LAST)}`, source = pick(SOURCES);
      const program = rnd() < 0.05 ? UNKNOWN_PROGRAM : pick(pick(TEAMS).programs);
      const number = phone(), mail = rnd() < 0.7 ? `${name.toLowerCase().replace(' ', '.')}${i}@example.com` : null;
      later(born, () => {
        const { id } = captureLead({ name, phone: number, email: mail, city, language: rnd() < 0.6 ? language : 'English', program, source, isMinor: i % 23 === 7, at: born, consent: { what: 'Admission guidance', by: 'Student', via: source === 'Walk-in' ? 'Front desk' : `${source} form` } });
        if (i % 23 === 7 && rnd() < 0.6) run('UPDATE students SET guardian_ok_at = ? WHERE id = ?', born + HOUR, id);
        born0.push({ id, born, age });
      });
    }
    // Two passes: create everyone first, so conversations can refer to real owners.
    const born0: { id: string; born: number; age: number }[] = [];
    const heroes: Record<string, string> = {};
    const hero = (key: string, daysAgo: number, l: { name: string; program: string; city: string; language: string; source: string; isMinor?: boolean }) => {
      const at = now - daysAgo * DAY, number = phone();
      later(at, () => {
        const { id } = captureLead({ ...l, phone: number, email: `${key}@example.com`, at, consent: { what: 'Admission guidance', by: 'Student', via: `${l.source} form` } });
        const s = row(id);
        if (s.owner_id !== 'priya') assign(s, get(`SELECT * FROM users WHERE id = 'priya'`), 'Undergraduate desk, asked for by name', at);
        heroes[key] = id;
      });
    };
    hero('aarav.sharma', 9, { name: 'Aarav Sharma', program: 'BBA', city: 'Gurugram', language: 'Hindi', source: 'Website' });
    hero('fatima.sheikh', 3, { name: 'Fatima Sheikh', program: 'BCA', city: 'Lucknow', language: 'Hindi', source: 'WhatsApp' });
    hero('kavya.reddy', 14, { name: 'Kavya Reddy', program: 'B.Tech CSE', city: 'Hyderabad', language: 'English', source: 'Referral' });
    hero('ishita.verma', 0.03, { name: 'Ishita Verma', program: 'BBA', city: 'Jaipur', language: 'Hindi', source: 'Education fair', isMinor: true });
    hero('rohan.das', 0.006, { name: 'Rohan Das', program: 'B.Com', city: 'Kolkata', language: 'English', source: 'Website' });
    jobs.sort((a, b) => a.at - b.at).forEach((j) => j.go());
    jobs.length = 0;

    for (const { id, born, age } of born0) {
      const s = row(id);
      if (!s.owner_id || (s.is_minor && !s.guardian_ok_at)) continue;
      if (age < 0.1) continue; // still waiting for a first reply
      let at = born + (rnd() < 0.78 ? between(2, 14) : between(18, 150)) * MIN;
      opened(id, at - MIN);
      const talk = pick(TALKS);
      if (talk[0][1] === 'in') { say(id, [talk[0][0], 'in', talk[0][2], talk[0][3]], born + MIN); }
      say(id, talk[0][1] === 'in' ? talk[1] : talk[0], at);
      for (const t of talk.slice(talk[0][1] === 'in' ? 2 : 1)) { at += between(0.1, 1.6) * DAY; opened(id, at - 2 * MIN); say(id, t, at); }
      const depth = rnd() * Math.min(1, age / 16);
      const path = ['counselled', 'applied', 'offered', 'enrolled'].slice(0, depth > 0.7 ? 4 : depth > 0.52 ? 3 : depth > 0.36 ? 2 : depth > 0.18 ? 1 : 0);
      for (const stage of path) { at += between(0.4, 3) * DAY; move(id, stage, at); }
      if (rnd() < 0.35) { const note = pick(NOTES), t = at; later(t, () => record(row(id), { channel: 'note', direction: 'note', text: note, userId: row(id).owner_id, at: t })); }
      if (path.length < 3 && age > 8 && rnd() < 0.24) move(id, 'lost', at + DAY, pick(LOST));
      else if (rnd() < 0.3) { const due = now + between(-0.4, 5) * DAY; later(now - 2 * MIN, () => run('UPDATE students SET next_at = ?, next_what = ? WHERE id = ?', due, pick(['Call about fees', 'Send hostel photos', 'Check documents', 'Talk to parents']), id)); }
    }
    // Most replies were read; only the newest stay marked as waiting.
    later(now - 3 * HOUR, () => run(`UPDATE students SET unread = 0 WHERE last_in_at < ? AND id NOT IN (SELECT id FROM students WHERE last_in_at > ?)`, now - 20 * HOUR, now - 20 * HOUR));

    const a = heroes['aarav.sharma'];
    say(a, ['webchat', 'in', 'Hi, I saw BBA on your website. Is there an entrance test?'], now - 9 * DAY + 2 * MIN);
    say(a, ['webchat', 'out', 'Hi Aarav, no separate test. We look at your Class 12 marks and a short interview.'], now - 9 * DAY + 7 * MIN);
    say(a, ['email', 'in', 'Marksheet and scholarship\n\nI scored 91% in Class 12. Do I qualify for the merit scholarship?'], now - 8 * DAY);
    say(a, ['email', 'out', 'That is a strong score. You qualify for the 30% slab. I have noted it on your file.'], now - 8 * DAY + 40 * MIN);
    say(a, ['call', 'out', '', { outcome: 'Interested', durationS: 426 }], now - 6 * DAY);
    later(now - 6 * DAY + 9 * MIN, () => record(row(a), { channel: 'note', direction: 'note', text: 'Father runs a business and prefers BBA over B.Com. Wants to see the campus before paying.', userId: 'priya', at: now - 6 * DAY + 9 * MIN }));
    move(a, 'counselled', now - 6 * DAY + 10 * MIN);
    say(a, ['sms', 'out', 'Your campus visit is confirmed for Saturday, 11 am, Gate 2.'], now - 5 * DAY);
    say(a, ['walkin', 'in', 'Came with both parents. Saw the library, hostel and incubation centre.'], now - 3 * DAY);
    say(a, ['video', 'out', '', { outcome: 'Talked', durationS: 745 }], now - 2 * DAY);
    say(a, ['whatsapp', 'out', 'Hi Aarav, your seat can be held for 7 days once the form is in. Shall I open it for you?'], now - 26 * HOUR);
    say(a, ['whatsapp', 'in', 'Yes please. Papa is asking if the fee can be paid in two parts?'], now - 11 * MIN);

    const f = heroes['fatima.sheikh'];
    say(f, ['whatsapp', 'in', 'Hello, is BCA with data science available?'], now - 3 * DAY + MIN);
    say(f, ['whatsapp', 'out', 'Hello Fatima, yes. Data science starts in the second year. Would you like the syllabus?'], now - 3 * DAY + 6 * MIN);
    say(f, ['whatsapp', 'in', 'Yes. Please call my mother also, her number is 10410 88321'], now - 34 * MIN);

    const k = heroes['kavya.reddy'];
    say(k, ['call', 'in', '', { outcome: 'Talked', durationS: 254 }], now - 14 * DAY + 3 * MIN);
    move(k, 'counselled', now - 12 * DAY);
    say(k, ['email', 'in', 'Application submitted\n\nI have filled the form. Please confirm you received it.'], now - 7 * DAY);
    say(k, ['email', 'out', 'Received, Kavya. Your interview is on Monday at 10 am.'], now - 7 * DAY + 20 * MIN);
    move(k, 'applied', now - 7 * DAY + 21 * MIN);
    later(now - 2 * MIN, () => run(`UPDATE students SET next_at = ?, next_what = 'Call about interview result' WHERE id = ?`, now + 90 * MIN, k));

    for (let i = 0; i < 9; i++) {
      const at = now - between(1, 40) * HOUR;
      const [action, detail, who] = pick([['network.blocked', 'EduCRM only opens on the office network.', null], ['device.blocked', 'This device is not registered. Ask your manager for a registration code.', null], ['export.blocked', 'EduCRM has no export. This attempt was recorded.', 'arjun'], ['copy.blocked', 'Copying student data is blocked and was recorded.', 'dev'], ['login.failed', 'That email and password don’t match.', null]] as const);
      later(at, () => audit({ action, ok: false, detail, userId: who, ip: action === 'network.blocked' ? `49.36.${80 + i}.17` : `192.168.1.${40 + i}`, at }));
    }
    jobs.sort((x, y) => x.at - y.at).forEach((j) => j.go());
    run(`UPDATE students SET unread = 0 WHERE unread > 0 AND last_in_at < ?`, now - 30 * HOUR);
    setMeta('synthetic', '1');
    setMeta('demo_password', DEMO_PASSWORD);
    setMeta('seeded_at', String(now));
  });
}

/** Demo only: put everything back. Registered browsers and sign-ins survive. */
export function reseed() {
  if (!config.demo || getMeta('synthetic') !== '1') throw new Error('Only a synthetic demo database can be reset');
  db.exec('PRAGMA foreign_keys = OFF; DROP TRIGGER audit_no_update; DROP TRIGGER audit_no_delete;');
  try {
    const sessions = db.prepare('SELECT * FROM sessions').all() as any[];
    db.exec(`DELETE FROM audit; DELETE FROM events; DELETE FROM consents; DELETE FROM students; DELETE FROM sessions; DELETE FROM users; DELETE FROM teams; DELETE FROM meta WHERE key LIKE 'guardian:%';`);
    seed();
    for (const s of sessions) run('INSERT INTO sessions VALUES (?,?,?,?,?)', s.token_hash, s.user_id, s.device_id, s.created_at, s.seen_at);
  } finally {
    db.exec(`PRAGMA foreign_keys = ON;
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'the access log cannot be changed'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'the access log cannot be changed'); END;`);
  }
}

if (process.argv[1]?.endsWith('seed.ts')) {
  if (get('SELECT 1 FROM users')) reseed(); else seed();
  console.log(`Seeded ${get('SELECT COUNT(*) AS n FROM students')!.n} synthetic students. Demo password: ${DEMO_PASSWORD}`);
}
