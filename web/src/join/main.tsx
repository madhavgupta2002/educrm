import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Mic, MicOff, PhoneOff, Video } from 'lucide-react';
import '../lib/base.css';
import './join.css';
import { open, stream } from '../lib/api.ts';
import { Link } from '../lib/rtc.ts';

const token = location.hash.slice(1), back = () => (window !== window.top ? history.back() : window.close());
const docked = window !== window.top;

function VideoRoom() {
  const [state, set] = useState<'loading' | 'ready' | 'joining' | 'live' | 'over'>('loading'), [muted, setMuted] = useState(false), [why, setWhy] = useState('');
  const link = useRef<Link | null>(null), them = useRef<HTMLVideoElement>(null), self = useRef<HTMLVideoElement>(null), stun = useRef<string[]>([]);
  const h = { 'x-room-token': token }, send = (p: string, b?: unknown) => open('POST', p, b, h);
  useEffect(() => { open('GET', '/gw/room', undefined, h).then((r) => { stun.current = r.stun; set('ready'); }).catch((e) => { setWhy(e.message); set('over'); });
    const stop = stream('/gw/room/stream', (t, d) => { if (t === 'signal') void link.current?.receive(d.data); if (t === 'room-ended') { link.current?.close(); setWhy('Thank you for talking to us. Your counsellor will follow up.'); set('over'); } }, () => h);
    return () => { stop(); link.current?.close(); }; }, []);
  const join = async () => {
    set('joining');
    const l = new Link(stun.current, (data) => void send('/gw/room/signal', { data }).catch(() => {}), (s) => { set('live'); if (them.current) { them.current.srcObject = s; void them.current.play().catch(() => {}); } });
    link.current = l; const mine = await l.media(true, 'You'); if (self.current) self.current.srcObject = mine;
    await send('/gw/room/join').catch((e) => { setWhy(e.message); set('over'); });
  };
  if (state === 'loading') return null;
  if (state === 'over') return <main className="note"><h1>The call is over</h1><p>{why}</p>{docked && <button className="btn" onClick={back}>Back to messages</button>}</main>;
  if (state === 'ready') return <main className="note"><Video size={34} /><h1>Your counsellor is waiting</h1><p>The video goes straight between you and Meridian University. It is not recorded.</p><button className="btn main" onClick={join}>Join the video call</button></main>;
  return <main className="video"><video ref={them} autoPlay playsInline muted={docked} className="them" /><video ref={self} autoPlay playsInline muted className="self" />{state === 'joining' && <p>Connecting</p>}<div className="bar"><button className="btn" aria-pressed={muted} onClick={() => { link.current?.mute(!muted); setMuted(!muted); }}>{muted ? <MicOff size={18} /> : <Mic size={18} />}{muted ? 'Unmute' : 'Mute'}</button><button className="btn red" onClick={() => void send('/gw/room/leave').catch(() => {})}><PhoneOff size={18} />Leave</button></div></main>;
}

function Consent() {
  const [d, set] = useState<any>(null), [err, setErr] = useState(''), [done, setDone] = useState(false), [gone, setGone] = useState('');
  const h = { 'x-consent-token': token };
  useEffect(() => { open('GET', '/gw/consent', undefined, h).then(set).catch((e) => setGone(e.message)); }, []);
  if (gone) return <main className="note"><h1>This link no longer works</h1><p>{gone}</p>{docked && <button className="btn" onClick={back}>Back to messages</button>}</main>;
  if (done) return <main className="note"><h1>Thank you</h1><p>We can now help {d.firstName} with admission. Reply STOP to any message to end this.</p>{docked && <button className="btn" onClick={back}>Back to messages</button>}</main>;
  if (!d) return null;
  return <main className="note left"><h1>May we talk to {d.firstName} about admission?</h1><p>{d.firstName} is under 18, so we need a parent or guardian to agree. {d.notice}</p>
    <form onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); setErr(''); try { await open('POST', '/gw/consent', { name: f.get('name'), adult: f.has('adult'), agree: f.has('agree') }, h); setDone(true); } catch (x) { setErr((x as Error).message); } }}>
      <label className="field"><span>Your full name</span><input name="name" autoComplete="name" /></label><label className="tick"><input type="checkbox" name="adult" />I am 18 or older and I am {d.firstName}’s parent or guardian</label><label className="tick"><input type="checkbox" name="agree" />I agree that Meridian University may contact {d.firstName} about admission</label>{err && <p className="error" role="alert">{err}</p>}<button className="btn main">I agree</button></form></main>;
}
createRoot(document.getElementById('root')!).render(location.pathname === '/consent' ? <Consent /> : <VideoRoom />);
