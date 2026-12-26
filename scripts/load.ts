import { Pc, startServer } from '../test/client.ts';

/** 50 counsellors on 50 registered PCs, all clicking at once for 15 seconds. Run: node scripts/load.ts */
const SEATS = 50, SECONDS = 15, people = ['priya', 'arjun', 'sana', 'dev', 'lakshmi', 'harpreet', 'nikhil'];
const s = await startServer();
const pcs = await Promise.all(Array.from({ length: SEATS }, (_, i) => Pc.ready(s.url, people[i % people.length])));
const times: number[] = []; let failed = 0; const end = Date.now() + SECONDS * 1000;
await Promise.all(pcs.map(async (pc) => {
  const mine = (await pc.get('/api/today')).data.items.filter((x: any) => !x.blocked).slice(0, 5);
  for (let n = 0; Date.now() < end; n++) {
    const id = mine[n % mine.length].id, t = performance.now();
    const r = n % 4 === 0 ? await pc.get('/api/today') : n % 4 === 1 ? await pc.get(`/api/students/${id}`) : n % 4 === 2 ? await pc.post(`/api/students/${id}/notes`, { text: 'Load test note' }) : await pc.get('/api/pipeline');
    times.push(performance.now() - t); if (r.status !== 200) failed++;
  }
}));
times.sort((a, b) => a - b);
const at = (q: number) => times[Math.floor(times.length * q)].toFixed(0);
console.log(`${SEATS} seats, ${times.length} requests in ${SECONDS} s (${Math.round(times.length / SECONDS)} a second), ${failed} failed. Typical ${at(0.5)} ms, slowest 5% over ${at(0.95)} ms.`);
s.stop();
