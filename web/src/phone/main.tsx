import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Mail, MessageCircle, MessageSquareText, Phone, PhoneOff, SendHorizontal, UserPlus } from 'lucide-react';
import '../lib/base.css';
import './phone.css';
import { open, stream } from '../lib/api.ts';
import { clock, dayName } from '../lib/time.ts';
import { Link } from '../lib/rtc.ts';

const APPS = [['whatsapp', 'WhatsApp', MessageCircle], ['sms', 'Messages', MessageSquareText], ['email', 'Mail', Mail]] as const;
type Call = { token: string; state: 'ringing' | 'calling' | 'live'; since?: number };
const room = (c: Call, m: string, p: string, b?: unknown) => open(m, p, b, { 'x-room-token': c.token });

function App() {
  const [id, setId] = useState(location.hash.slice(1)), [phones, setPhones] = useState<any[]>([]), [d, setD] = useState<any>(null);
  const [app, setApp] = useState<string>('whatsapp'), [text, setText] = useState(''), [err, setErr] = useState(''), [call, setCall] = useState<Call | null>(null), [fresh, setFresh] = useState(false), [who, setWho] = useState<'student' | 'parent'>('student'), [seen, setSeen] = useState<Record<string, number>>({});
  const list = useRef<HTMLDivElement>(null), link = useRef<Link | null>(null), audio = useRef<HTMLAudioElement>(null), ref = useRef<Call | null>(null); ref.current = call;
  const docked = window !== window.top;
  const load = useCallback(async () => { if (id) setD(await open('GET', `/demo/phone/${id}`).catch(() => null)); }, [id]);
  useEffect(() => { void open('GET', '/demo/phones').then((r) => { setPhones(r.items); if (!id && r.items[0]) setId(r.items[0].id); }); }, []);
  useEffect(() => { setD(null); void load(); if (!id) return; return stream(`/demo/phone/${id}/stream`, (t, x) => { if (t === 'changed') void load(); if (t === 'ring') setCall({ token: x.token, state: 'ringing' }); }); }, [id, load]);
  const mine = (d?.items ?? []).filter((m: any) => m.party === who), hasParent = (d?.items ?? []).some((m: any) => m.party === 'parent');
  const items = mine.filter((m: any) => m.channel === app);
  // Open the app the newest message arrived in, the way a phone notification would.
  const newest = [...(d?.items ?? [])].reverse().find((m: any) => APPS.some(([a]) => a === m.channel));
  useEffect(() => { if (newest) { setApp(newest.channel); setWho(newest.party); } else setWho('student'); }, [newest?.id]);
  useEffect(() => { const last = items.at(-1); if (last) setSeen((s) => ({ ...s, [app]: last.at })); }, [app, items.length]);
  useLayoutEffect(() => { list.current?.scrollTo({ top: 1e9 }); }, [items.length, app]);
  useEffect(() => { if (!call) { link.current?.close(); link.current = null; return; }
    return stream('/gw/room/stream', async (t, x) => {
      if (t === 'room-live') { setCall((c) => c && { ...c, state: 'live', since: Date.now() }); if (ref.current?.state === 'calling') await join(); }
      if (t === 'signal') await link.current?.receive(x.data);
      if (t === 'room-ended') setCall(null);
    }, () => ({ 'x-room-token': call.token }));
  }, [call?.token]);
  async function join() {
    const c = ref.current!; const { stun } = await room(c, 'GET', '/gw/room'); const l = new Link(stun, (data) => void room(c, 'POST', '/gw/room/signal', { data }).catch(() => {}), (s) => { if (audio.current) { audio.current.srcObject = s; void audio.current.play().catch(() => {}); } });
    link.current = l; await l.media(false, d.name); await room(c, 'POST', '/gw/room/join').catch(() => setCall(null));
  }
  const say = async () => { if (!text.trim()) return; setErr(''); try { await open('POST', `/demo/phone/${id}/say`, { channel: app, text }); setText(''); } catch (e) { setErr((e as Error).message); } };
  const hang = async () => { const c = call!; setCall(null); await room(c, 'POST', '/gw/room/leave').catch(() => {}); };
  const body = (t: string | null) => (t ?? '').split(/(https?:\/\/\S+)/).map((x, i) => { if (!/^https?:/.test(x)) return x; const u = new URL(x); return ['/join', '/consent'].includes(u.pathname) && u.host === location.host ? <a key={i} href={u.pathname + u.hash} {...(docked ? {} : { target: '_blank', rel: 'noreferrer' })}>{u.pathname === '/join' ? 'Join the video call' : 'Open the consent page'}</a> : <span key={i}>{x}</span>; });
  return (
    <div className={docked ? 'wrap docked' : 'wrap alone'}>
      {!docked && <p className="demo-label"><strong>DEMO VIEW</strong> Student’s phone</p>}
      <div className="pick"><label><span>Demo: you are now</span><select value={fresh ? '' : id} onChange={(e) => { setFresh(false); setId(e.target.value); }}>{fresh && <option value="">Someone new</option>}{d && !phones.some((p) => p.id === id) && <option value={id}>{d.name}</option>}{phones.map((p) => <option key={p.id} value={p.id}>{p.name}, {p.program}</option>)}</select></label>
        <button onClick={() => setFresh(!fresh)} title="Write from a number EduCRM has never seen"><UserPlus size={17} /><span className="sr">New number</span></button></div>
      {hasParent && !fresh && <div className="whose" role="group" aria-label="Whose phone">{(['student', 'parent'] as const).map((w) => <button key={w} aria-pressed={who === w} onClick={() => setWho(w)}>{w === 'student' ? `${d.name.split(' ')[0]}’s phone` : 'Parent’s phone'}</button>)}</div>}
      <div className="handset"><div className="screen">
        {fresh ? <form className="fresh" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); try { const r = await open('POST', '/demo/phones/new', { name: f.get('name'), text: f.get('text') }); setFresh(false); setApp('whatsapp'); setId(r.id); } catch (x) { setErr((x as Error).message); } }}>
          <h1>New WhatsApp message</h1><label className="field"><span>Name</span><input name="name" defaultValue="Zoya Khan" /></label><label className="field"><span>Message</span><textarea name="text" rows={3} defaultValue="Hi, is admission open for MBA?" /></label>{err && <p className="error">{err}</p>}<button className="btn main">Send on WhatsApp</button></form> : <>
        <header><div><strong>IIM Bangalore</strong><span>{app === 'email' ? 'admissions@iimb.example' : 'Admissions office'}</span></div><button aria-label="Call the admissions office" disabled={!d || !!call || who === 'parent'} onClick={async () => { setErr(''); try { setCall({ token: (await open('POST', `/demo/phone/${id}/call`)).token, state: 'calling' }); } catch (e) { setErr((e as Error).message); } }}><Phone size={20} /></button></header>
        <div className={`thread ${app}`} ref={list}>{items.map((m: any, i: number) => { const dd = dayName(m.at); return <div key={m.id}>{(!i || dayName(items[i - 1].at) !== dd) && <p className="dd">{dd}</p>}<p className={m.direction === 'in' ? 'me' : 'them'}>{body(m.text)}<time>{clock(m.at)}</time></p></div>; })}{d && !items.length && <p className="none">Nothing here yet</p>}</div>
        {err && <p className="error pad">{err}</p>}
        <form className="say" onSubmit={(e) => { e.preventDefault(); void say(); }}><input value={text} onChange={(e) => setText(e.target.value)} placeholder={app === 'email' ? 'Reply by email' : 'Message'} aria-label="Message" disabled={who === 'parent' || (app === 'email' && d && !d.hasEmail)} /><button aria-label="Send"><SendHorizontal size={19} /></button></form>
        <nav>{APPS.map(([a, n, I]) => { const last = [...mine].reverse().find((m: any) => m.channel === a && m.direction === 'out'); return <button key={a} aria-pressed={app === a} onClick={() => setApp(a)}><I size={20} />{n}{last && app !== a && last.at > (seen[a] ?? Date.now() - 60_000) && <i aria-label="New" />}</button>; })}</nav></>}
        {call && <div className="incall"><p>{call.state === 'ringing' ? 'Incoming call' : call.state === 'calling' ? 'Calling' : 'Connected'}</p><strong>IIM Bangalore</strong><div>{call.state === 'ringing' && <button className="go" aria-label="Answer" onClick={join}><Phone size={26} /></button>}<button className="no" aria-label="Hang up" onClick={hang}><PhoneOff size={26} /></button></div></div>}
        <audio ref={audio} autoPlay muted={docked} />
      </div></div>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
