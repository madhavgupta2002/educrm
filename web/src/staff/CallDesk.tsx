import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneIncoming, PhoneOff } from 'lucide-react';
import { api, useLive } from '../lib/api.ts';
import { Link } from '../lib/rtc.ts';
import { slot, when } from '../lib/time.ts';
import { oops, toast, type Me } from './ui.tsx';

type Room = { id: string; kind: 'call' | 'video'; direction: 'in' | 'out'; state: 'ringing' | 'live' | 'ended'; studentId: string; name: string; program?: string; media: 'browser' | 'exchange'; liveAt?: number | null; eventId?: string | null; talked?: number; outcome?: string };
/** One call panel for every page. It rings, connects, and asks for the outcome in one click. */
export function CallDesk({ me, needPhone }: { me: Me; needPhone: () => void }) {
  const [room, setRoom] = useState<Room | null>(null), [muted, setMuted] = useState(false), [, tick] = useState(0);
  const link = useRef<Link | null>(null), them = useRef<HTMLVideoElement>(null), self = useRef<HTMLVideoElement>(null), cur = useRef<Room | null>(null);
  cur.current = room;
  const drop = useCallback(() => { link.current?.close(); link.current = null; setMuted(false); }, []);
  useEffect(() => drop, [drop]);
  useEffect(() => { if (room?.state !== 'live') return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [room?.state]);
  const connect = async (r: Room) => {
    drop();
    const l = new Link(me.stun, (data) => void api('POST', `/api/rooms/${r.id}/signal`, { data }).catch(() => {}), (s) => { if (them.current) { them.current.srcObject = s; void them.current.play().catch(() => {}); } });
    link.current = l;
    const mine = await l.media(r.kind === 'video', me.name);
    if (link.current !== l) return l.close();
    if (self.current) self.current.srcObject = mine;
    await l.offer();
  };
  useLive((type, d) => {
    const r = cur.current;
    if (type === 'room') { setRoom(d); if (d.kind === 'call' && d.media === 'browser') needPhone(); if (d.kind === 'video') { needPhone(); toast('Video link sent to the student'); } }
    if (type === 'incoming-call') { if (r && r.state !== 'ended') return; setRoom(d); }
    if (!r || d?.room !== r.id) return;
    if (type === 'room-live') setRoom({ ...r, state: 'live', liveAt: d.data.liveAt });
    if (type === 'guest-ready' && r.media === 'browser') void connect(r);
    if (type === 'signal') void link.current?.receive(d.data);
    if (type === 'room-ended') { drop(); setRoom(d.data.eventId && r.state === 'live' ? { ...r, state: 'ended', ...d.data } : null); if (r.state !== 'live') toast(`${d.data.outcome}. Saved to the timeline.`); }
  });
  if (!room) return null;
  const end = () => api('POST', `/api/rooms/${room.id}/end`).catch(() => setRoom(null));
  const finish = async (outcome: string, days?: number) => {
    try {
      await api('POST', `/api/events/${room.eventId}/outcome`, { outcome });
      if (days) { const at = slot(days, 11); await api('PATCH', `/api/students/${room.studentId}`, { nextAt: at, nextWhat: 'Call back' }); toast(`Saved. Follow-up set for ${when(at)}`); } else toast('Saved to the timeline');
      setRoom(null);
    } catch (e) { oops(e); }
  };
  const secs = room.liveAt ? Math.max(0, Math.floor((Date.now() - room.liveAt) / 1000)) : 0;
  return (
    <section className={`calldesk ${room.kind} ${room.state}`} aria-label={room.kind === 'video' ? 'Video call' : 'Phone call'} role="region">
      {room.kind === 'video' && room.state !== 'ended' && <div className="screens"><video ref={them} autoPlay playsInline className="them" /><video ref={self} autoPlay playsInline muted className="self" />{room.state === 'ringing' && <p>Waiting for {room.name.split(' ')[0]} to open the link</p>}</div>}
      {room.kind === 'call' && <video ref={them} autoPlay playsInline className="sr" />}
      <div className="calldesk-row">
        <div><strong>{room.name}</strong><span role="status">{room.state === 'ended' ? `Talked for ${Math.floor((room.talked ?? 0) / 60)}:${String((room.talked ?? 0) % 60).padStart(2, '0')}. How did it go?` : room.state === 'live' ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : room.direction === 'in' ? `is calling${room.program ? ` about ${room.program}` : ''}` : room.kind === 'video' ? 'Link sent' : 'Ringing'}</span></div>
        {room.state === 'ringing' && room.direction === 'in' && <button className="btn answer" onClick={async () => { try { const r = await api('POST', `/api/rooms/${room.id}/accept`); setRoom({ ...room, ...r }); location.hash = `/student/${room.studentId}`; } catch (e) { oops(e); setRoom(null); } }}><PhoneIncoming size={17} />Answer</button>}
        {room.state === 'live' && <button className="btn dark" aria-pressed={muted} onClick={() => { link.current?.mute(!muted); setMuted(!muted); }}>{muted ? <MicOff size={17} /> : <Mic size={17} />}{muted ? 'Unmute' : 'Mute'}</button>}
        {room.state !== 'ended' && <button className="btn red" onClick={end}><PhoneOff size={17} />{room.state === 'live' ? 'End' : room.direction === 'in' ? 'Decline' : 'Cancel'}</button>}
        {room.state === 'ended' && <div className="outcomes"><button className="btn" onClick={() => finish('Interested')}>Interested</button><button className="btn" onClick={() => finish('Asked to call back', 1)}>Call back tomorrow</button><button className="btn" onClick={() => finish('Not interested')}>Not interested</button></div>}
      </div>
    </section>
  );
}
