import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageCircle, SendHorizontal, X } from 'lucide-react';
import '../lib/base.css';
import './site.css';
import { open, stream } from '../lib/api.ts';
import { clock } from '../lib/time.ts';

type Site = { programs: string[]; notice: string };
const send = (f: FormData) => ({ ...Object.fromEntries(f), consent: f.has('consent'), isMinor: f.has('isMinor') });
const Agree = ({ notice }: { notice: string }) => <><label className="tick"><input type="checkbox" name="isMinor" />I am under 18</label><label className="tick"><input type="checkbox" name="consent" />You may contact me about admission. {notice}</label></>;

function Page() {
  const [site, set] = useState<Site>({ programs: [], notice: '' }), [done, setDone] = useState(false), [err, setErr] = useState('');
  useEffect(() => { void open('GET', '/gw/site').then(set); }, []);
  return (
    <>
      <header className="bar"><strong>Meridian University</strong><span>Gurugram, Haryana</span></header>
      <main>
        <section className="hero"><h1>Admissions for 2027 are open.</h1><p>Seven programmes, small classes and a counsellor who stays with you from first question to first day.</p>
          <ul>{site.programs.map((p) => <li key={p}>{p}</li>)}</ul></section>
        <section className="enquire">{done ? <div className="thanks"><h2>Thank you. A counsellor will write to you soon.</h2><p>Most students hear back within 15 minutes during office hours.</p><button className="btn" onClick={() => setDone(false)}>Ask something else</button></div> :
          <form onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); setErr(''); try { await open('POST', '/gw/enquiry', send(f)); setDone(true); } catch (x) { setErr((x as Error).message); } }}>
            <h2>Ask us anything</h2>
            <label className="field"><span>Name</span><input name="name" autoComplete="name" /></label>
            <div className="two"><label className="field"><span>Phone</span><input name="phone" inputMode="tel" autoComplete="tel" /></label><label className="field"><span>Email (optional)</span><input name="email" inputMode="email" autoComplete="email" /></label></div>
            <div className="two"><label className="field"><span>Programme</span><select name="program"><option value="">Not decided yet</option>{site.programs.map((p) => <option key={p}>{p}</option>)}</select></label><label className="field"><span>City</span><input name="city" autoComplete="address-level2" /></label></div>
            <label className="field"><span>Your question (optional)</span><textarea name="question" rows={3} /></label>
            <Agree notice={site.notice} />{err && <p className="error" role="alert">{err}</p>}<button className="btn main">Send my question</button></form>}</section>
      </main>
      <footer>Meridian University is a made-up college for the EduCRM demo. Please don’t enter real details.</footer>
      <Chat site={site} />
    </>
  );
}
function Chat({ site }: { site: Site }) {
  const [shown, show] = useState(false), [token, setToken] = useState(sessionStorage.getItem('chat') ?? ''), [msgs, setMsgs] = useState<any[]>([]), [err, setErr] = useState('');
  const list = useRef<HTMLDivElement>(null), h = { 'x-chat-token': token };
  const load = useCallback(async () => { if (!token) return; try { setMsgs((await open('GET', '/gw/chat', undefined, { 'x-chat-token': token })).messages); } catch { sessionStorage.removeItem('chat'); setToken(''); setMsgs([]); } }, [token]);
  useEffect(() => { void load(); if (token) return stream('/gw/chat/stream', () => void load(), () => ({ 'x-chat-token': token })); }, [token, load]);
  useLayoutEffect(() => { list.current?.scrollTo({ top: 1e9 }); }, [msgs.length, shown]);
  if (!shown) return <button className="chat-btn" onClick={() => show(true)}><MessageCircle size={21} />Chat with admissions</button>;
  return (
    <section className="chat" aria-label="Chat with admissions"><header><strong>Chat with admissions</strong><button aria-label="Close chat" onClick={() => show(false)}><X size={20} /></button></header>
      {token ? <><div className="msgs" ref={list} role="log">{msgs.map((m) => <p key={m.id} className={m.direction === 'in' ? 'me' : 'them'}>{m.text}<time>{clock(m.at)}</time></p>)}{!msgs.some((m) => m.direction === 'out') && <small>A counsellor has your message and will reply here.</small>}</div>
        <form className="say" onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget, text = String(new FormData(f).get('text')); if (!text.trim()) return; f.reset(); try { await open('POST', '/gw/chat', { text }, h); await load(); } catch (x) { setErr((x as Error).message); } }}><input name="text" placeholder="Write a message" aria-label="Message" autoComplete="off" autoFocus /><button aria-label="Send"><SendHorizontal size={19} /></button></form></> :
        <form className="begin" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { const r = await open('POST', '/gw/chat/start', send(new FormData(e.currentTarget))); sessionStorage.setItem('chat', r.token); setToken(r.token); } catch (x) { setErr((x as Error).message); } }}>
          <label className="field"><span>Name</span><input name="name" autoComplete="name" autoFocus /></label><label className="field"><span>Phone</span><input name="phone" inputMode="tel" autoComplete="tel" /></label><label className="field"><span>Your question</span><textarea name="text" rows={2} /></label><Agree notice={site.notice} />{err && <p className="error" role="alert">{err}</p>}<button className="btn main">Start chat</button></form>}
    </section>
  );
}
createRoot(document.getElementById('root')!).render(<Page />);
