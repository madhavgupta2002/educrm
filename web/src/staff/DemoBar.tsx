import { useState } from 'react';
import { ExternalLink, RotateCcw, Smartphone } from 'lucide-react';
import { emit, open, setUnregistered } from '../lib/api.ts';
import { demoSignIn } from './Door.tsx';
import { oops, toast, type Me } from './ui.tsx';

export type Demo = { personas: { id: string; title: string; name: string; email: string }[]; password: string; place: 'office' | 'home' };
/** Shown only when the server runs in demo mode. Each choice changes what the server sees, not just this page. */
export function DemoBar({ demo, setDemo, me, enter, phone, setPhone, unregistered }: { demo: Demo; setDemo: (d: Demo) => void; me: Me | null; enter: () => Promise<void>; phone: boolean; setPhone: (v: boolean) => void; unregistered: boolean }) {
  const [busy, setBusy] = useState(false);
  const at = demo.place === 'home' ? 'home' : unregistered ? 'phone' : 'office';
  const act = (fn: () => Promise<unknown>) => async () => { setBusy(true); try { await fn(); } catch (e) { oops(e); } setBusy(false); };
  const move = (to: 'office' | 'home' | 'phone') => act(async () => {
    const place = to === 'home' ? 'home' : 'office';
    await open('POST', '/demo/place', { place }); setUnregistered(to === 'phone'); setDemo({ ...demo, place }); await enter();
  });
  const opt = (on: boolean, label: string, fn: () => void, dis = false) => <button key={label} aria-pressed={on} disabled={busy || dis} onClick={fn}>{label}</button>;
  return (
    <footer className="demo" aria-label="Demo controls">
      <strong>Demo</strong>
      <div className="seg" role="group" aria-label="Where you are"><span>I’m at</span>{opt(at === 'office', 'Office PC', move('office'))}{opt(at === 'home', 'Home laptop', move('home'))}{opt(at === 'phone', 'My own phone', move('phone'))}</div>
      <div className="seg" role="group" aria-label="Who you are"><span>as</span>{demo.personas.map((p) => opt(me?.id === p.id, p.title, act(async () => { await demoSignIn(demo, p.id); setPhone(false); await enter(); location.hash = '/'; }), at !== 'office'))}</div>
      <span className="gap" />
      {me && <button className="demo-btn" aria-pressed={phone} onClick={() => setPhone(!phone)}><Smartphone size={16} />Student’s phone</button>}
      <a className="demo-btn" href="/apply" target="_blank" rel="noreferrer"><ExternalLink size={15} />College website</a>
      <button className="demo-btn" disabled={busy} onClick={act(async () => { await open('POST', '/demo/reset'); location.hash = '/'; emit('changed', {}); toast('Demo data is back to the start'); })}><RotateCcw size={15} />Reset</button>
    </footer>
  );
}
