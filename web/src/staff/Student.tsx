import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock, Languages, Lock, Phone, Send, ShieldCheck, StickyNote, Trash2, Users, Video } from 'lucide-react';
import { api, emit, useApi } from '../lib/api.ts';
import { ago, clock, day, dayName, length, rupees, slot, when } from '../lib/time.ts';
import { callIcon, CHANNEL, Dialog, Empty, Loading, Masked, oops, STAGE, toast, type Me } from './ui.tsx';

const changedHere = (id: string) => (t: string, d: any) => t === 'changed' && (!d.studentId || d.studentId === id);
export const StudentPage = ({ id, me }: { id: string; me: Me }) => (
  <div className="solo"><button className="btn text small back" onClick={() => history.back()}><ArrowLeft size={16} />Back</button><StudentPane id={id} me={me} key={id} /></div>
);

export function StudentPane({ id, me }: { id: string; me: Me }) {
  const { data: s, error, reload } = useApi(`/api/students/${id}`, changedHere(id));
  const [only, setOnly] = useState<string | null>(null);
  const start = async (kind: 'call' | 'video') => { try { emit('room', { ...(await api('POST', `/api/students/${id}/${kind}`)), name: s.name }); } catch (e) { oops(e); } };
  if (error && !s) return <Empty title={error.message} />;
  if (!s) return <Loading />;
  if (s.erased) return <Empty title="Data erased"></Empty>;
  const found: Record<string, number> = {}; for (const e of s.timeline) found[e.channel] = (found[e.channel] ?? 0) + 1;
  return (
    <>
      <section className="talk" aria-label={`${s.name}’s timeline`}>
        <header className="talk-head">
          <div><h1>{s.name}</h1><p>{[s.program, s.city, `from ${s.source}`].filter(Boolean).join(' · ')}</p></div>
          <button className="btn" disabled={!!s.blocked || !s.callReady} onClick={() => start('call')}><Phone size={17} />Call</button>
          <button className="btn" disabled={!!s.blocked} onClick={() => start('video')}><Video size={18} />Video</button>
        </header>
        <div className="filters" role="group" aria-label="Show">
          <button aria-pressed={!only} onClick={() => setOnly(null)}>Everything</button>
          {['whatsapp', 'call', 'sms', 'email', 'webchat', 'video', 'walkin', 'note'].filter((c) => found[c]).map((c) => { const I = CHANNEL[c].icon; return <button key={c} aria-pressed={only === c} onClick={() => setOnly(only === c ? null : c)}><I size={15} />{CHANNEL[c].name}<span>{found[c]}</span></button>; })}
        </div>
        <Timeline s={s} only={only} />
        {s.blocked ? <Blocked s={s} reload={reload} /> : <Composer s={s} me={me} reload={reload} />}
      </section>
      <Side s={s} me={me} reload={reload} />
    </>
  );
}

function Timeline({ s, only }: { s: any; only: string | null }) {
  const ref = useRef<HTMLDivElement>(null), items: any[] = s.timeline.filter((e: any) => !only || e.channel === only);
  const last = items.at(-1)?.id;
  useLayoutEffect(() => { ref.current?.scrollTo({ top: ref.current.scrollHeight }); }, [last, only]);
  // Keep the newest line in view when the reply box or call strip changes height.
  useEffect(() => { const el = ref.current; if (!el) return; const o = new ResizeObserver(() => el.scrollTo({ top: el.scrollHeight })); o.observe(el); return () => o.disconnect(); }, []);
  let shown = '';
  return (
    <div className="line" ref={ref} tabIndex={0} aria-label="Timeline">
      <ol>
        <li className="start"><span className="node" />Joined from {s.source}, {when(s.createdAt)}</li>
        {items.map((e) => {
          const I = callIcon(e), d = dayName(e.at), head = d !== shown && (shown = d), live = e.channel === 'call' || e.channel === 'video';
          const who = e.direction === 'in' ? s.name.split(' ')[0] : e.who?.split(' ')[0] ?? 'EduCRM';
          return [head && <li key={`d${e.id}`} className="dayline">{d}</li>,
            <li key={e.id} className={`ev ${e.direction} ${e.channel}`}>
              <span className="node" title={CHANNEL[e.channel].name}><I size={15} aria-hidden /></span>
              {e.channel === 'system' ? <p className="sys">{(e.text ?? '').replace(/from (\w+) to (\w+)/, (_: string, a: string, b: string) => `from ${STAGE[a] ?? a} to ${STAGE[b] ?? b}`)}<time>{clock(e.at)}</time></p> : <div className="bubble">
                <p className="meta"><strong>{who}</strong>{e.channel === 'note' ? 'Note' : e.party === 'parent' ? 'SMS to parent' : { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', webchat: 'Web chat', call: e.direction === 'in' ? 'Called us' : 'Phone call', video: 'Video call', walkin: 'Walked in' }[e.channel as string]}<time>{clock(e.at)}</time></p>
                {live ? <p className="body">{e.durationS ? `${e.outcome}, ${length(e.durationS)}` : e.outcome}</p> : <p className="body">{(e.text ?? '').split(/(\[contact hidden\]|https?:\/\/\S+)/).map((x: string, i: number) => x === '[contact hidden]' ? <span key={i} className="masked inline" title="EduCRM hid a phone number, email or UPI ID here">contact hidden</span> : /^https?:/.test(x) ? <span key={i} className="muted">[private link]</span> : x)}</p>}
              </div>}
            </li>];
        })}
      </ol>
      {!items.length && <p className="muted pad">No conversation yet</p>}
    </div>
  );
}

function Composer({ s, me, reload }: { s: any; me: Me; reload: () => void }) {
  const [mode, setMode] = useState<string>(() => { const last = [...s.timeline].reverse().find((e: any) => e.direction === 'in' && s.channels.some((c: any) => c.id === e.channel && c.ready)); return last?.channel ?? s.channels.find((c: any) => c.ready)?.id ?? 'note'; });
  const [text, setText] = useState(''), [tpl, setTpl] = useState(''), [lang, setLang] = useState(s.language === 'Hindi' ? 'hi' : 'en'), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const ch = s.channels.find((c: any) => c.id === mode), note = mode === 'note';
  const shut = mode === 'whatsapp' && !s.windowEndsAt;
  const use = async (id: string, l = lang) => { setTpl(id); if (!id) return; try { setText((await api('GET', `/api/students/${s.id}/template/${id}?lang=${l}`)).text); setErr(''); } catch (e) { oops(e); } };
  const send = async () => {
    if (!text.trim() || busy) return; setBusy(true); setErr('');
    try { note ? await api('POST', `/api/students/${s.id}/notes`, { text }) : await api('POST', `/api/students/${s.id}/messages`, { channel: mode, text: text.trim(), templateId: tpl || undefined, lang }); setText(''); setTpl(''); reload(); }
    catch (e) { setErr((e as Error).message); } setBusy(false);
  };
  return (
    <form className={`composer ${note ? 'is-note' : ''}`} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <div className="via" role="group" aria-label="Send by">
        {s.channels.map((c: any) => { const I = CHANNEL[c.id].icon; return <button type="button" key={c.id} aria-pressed={mode === c.id} disabled={!c.ready} title={c.why ?? (c.cost ? `${rupees(c.cost, 2)} a message` : 'Free')} onClick={() => { setMode(c.id); setErr(''); }}><I size={16} />{c.name}</button>; })}
        <button type="button" aria-pressed={note} onClick={() => { setMode('note'); setErr(''); }}><StickyNote size={16} />Note</button>
      </div>
      <textarea rows={3} value={text} maxLength={2000} aria-label={note ? 'Private note' : 'Message'} onChange={(e) => { setText(e.target.value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }}
        placeholder={note ? 'Private note' : shut ? 'Pick a saved reply' : `Write to ${s.name.split(' ')[0]}`} />
      {err && <p className="error" role="alert">{err}</p>}
      <div className="row">
        {!note && <><select value={tpl} onChange={(e) => void use(e.target.value)} aria-label="Saved replies"><option value="">Saved replies</option>{me.templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
          <button type="button" className="btn text small" onClick={() => { const l = lang === 'hi' ? 'en' : 'hi'; setLang(l); if (tpl) void use(tpl, l); }} title="Language of saved replies"><Languages size={16} />{lang === 'hi' ? 'हिन्दी' : 'English'}</button></>}
        <span className="gap" />
        {!note && <span className="cost">{ch?.cost ? `${rupees(ch.cost, 2)} each` : 'Free'}{s.windowEndsAt && mode === 'whatsapp' ? <i>, free typing until {when(s.windowEndsAt).toLowerCase()}</i> : ''}</span>}
        <button className="btn main" disabled={busy || !text.trim()}><Send size={16} />{note ? 'Save note' : 'Send'}</button>
      </div>
    </form>
  );
}

function Blocked({ s, reload }: { s: any; reload: () => void }) {
  const [asked, setAsked] = useState(false), [err, setErr] = useState(''), minor = s.minor && !s.guardianOkAt && !s.optedOut;
  const ask = async (f: FormData) => { setErr(''); try { await api('POST', `/api/students/${s.id}/guardian`, { phone: f.get('phone') }); setAsked(true); reload(); } catch (e) { setErr((e as Error).message); } };
  return (
    <div className="stopper"><ShieldCheck size={22} /><div><strong>{s.blocked}</strong>{asked && <p>Link sent to the parent, {s.guardian}</p>}{err && <p className="error" role="alert">{err}</p>}</div>
      {minor && !asked && <form className="row" onSubmit={(e) => { e.preventDefault(); void ask(new FormData(e.currentTarget)); }}><input className="input" name="phone" inputMode="tel" autoComplete="off" aria-label="Parent’s phone number" placeholder="Parent’s phone" /><button className="btn main">Ask the parent</button></form>}
    </div>
  );
}

function Side({ s, me, reload }: { s: any; me: Me; reload: () => void }) {
  const [losing, setLosing] = useState(false), [erasing, setErasing] = useState(false);
  const patch = async (b: object, done: string) => { try { await api('PATCH', `/api/students/${s.id}`, b); reload(); toast(done); } catch (e) { oops(e); } };
  const steps = me.stages.filter((x) => x !== 'lost'), at = steps.indexOf(s.stage), next = steps[at + 1];
  const later: [string, number][] = [['Tomorrow 11 am', slot(1, 11)], ['In 3 days', slot(3, 11)], ['Next week', slot(7, 11)]];
  if (Date.now() < slot(0, 17)) later.unshift(['Today 5 pm', slot(0, 17)]);
  return (
    <aside className="side" aria-label="Student details">
      <section><h2>Contact <Lock size={14} aria-hidden /></h2>
        <dl className="facts"><dt>Phone</dt><dd><Masked value={s.phone} label="Phone" /></dd><dt>Email</dt><dd><Masked value={s.email} label="Email" /></dd><dt>Speaks</dt><dd>{s.language}</dd>{s.guardian && <><dt>Parent</dt><dd><Masked value={s.guardian} label="Parent’s phone" /></dd></>}</dl>
        {!s.minor && <button className="btn text small" onClick={() => patch({ isMinor: true }, 'Locked until a parent agrees')}>Mark as under 18</button>}</section>
      <section><h2>Stage</h2>
        <ol className="steps" aria-label={`Stage: ${STAGE[s.stage]}`}>{steps.map((x, i) => <li key={x} className={s.stage === 'lost' ? '' : i < at ? 'done' : i === at ? 'now' : ''}><button onClick={() => x !== s.stage && patch({ stage: x }, `Moved to ${STAGE[x]}`)} title={`Move to ${STAGE[x]}`}>{STAGE[x]}</button></li>)}</ol>
        {s.stage === 'lost' ? <p className="hint">Lost: {s.lostReason}</p> : <div className="row">{next && <button className="btn small" onClick={() => patch({ stage: next }, `Moved to ${STAGE[next]}`)}>Move to {STAGE[next]}</button>}{s.stage !== 'enrolled' && <button className="btn text small" onClick={() => setLosing(true)}>Mark lost</button>}</div>}</section>
      <section><h2>Next follow-up</h2>
        {s.nextAt ? <p className="next"><CalendarClock size={17} /><span><strong>{s.nextWhat}</strong><br />{when(s.nextAt)}</span><button className="btn text small" onClick={() => patch({ nextAt: null }, 'Follow-up done')}>Done</button></p>
          : <div className="chips">{later.slice(0, 3).map(([l, t]) => <button key={l} onClick={() => patch({ nextAt: t, nextWhat: 'Follow up' }, `Follow-up set for ${when(t)}`)}>{l}</button>)}</div>}</section>
      <section><h2>Readiness<span className="score">{s.score.score}<small>/100</small></span></h2>
        <div className="meter" role="img" aria-label={`${s.score.score} out of 100`}><i style={{ width: `${s.score.score}%` }} /></div>
        <ul className="why">{s.score.why.map((w: string) => <li key={w}>{w}</li>)}</ul></section>
      <section><h2>Counsellor</h2><p>{s.owner ?? 'Nobody yet'}</p><p className="hint">{s.assignedWhy}</p>{me.role !== 'counsellor' && <Give s={s} reload={reload} />}</section>
      <section><h2>Consent</h2><ul className="log">{s.consents.map((c: any) => <li key={c.at + c.what}>{c.what}<small>{c.by}, {c.via}, {day(c.at)}</small></li>)}</ul></section>
      {me.role !== 'counsellor' && <section><h2>Who looked</h2><ul className="log">{s.views.map((v: any) => <li key={v.seq}>{v.who ?? 'EduCRM'} <span className="muted">{ACTIONS[v.action] ?? v.action}</span><small>{ago(v.at)}{v.device && `, ${v.device}`}</small></li>)}</ul></section>}
      {me.role === 'manager' && <section><button className="btn text small danger" onClick={() => setErasing(true)}><Trash2 size={15} />Erase at the student’s request</button></section>}
      {losing && <Dialog title={`Why did ${s.name.split(' ')[0]} drop out?`} onClose={() => setLosing(false)}><div className="choices">{['Joined another college', 'Fees too high', 'Stopped replying', 'Wants a different city', 'Not eligible'].map((r) => <button key={r} className="btn" onClick={() => { setLosing(false); void patch({ stage: 'lost', lostReason: r }, 'Marked lost'); }}>{r}</button>)}</div></Dialog>}
      {erasing && <Dialog title={`Erase ${s.name}?`} onClose={() => setErasing(false)}><form className="stack" onSubmit={async (e) => { e.preventDefault(); try { await api('POST', `/api/students/${s.id}/erase`, { confirm: new FormData(e.currentTarget).get('name') }); setErasing(false); toast('Student erased'); reload(); } catch (x) { oops(x); } }}>
        <p>This can’t be undone.</p><label className="field"><span>Type {s.name} to confirm</span><input name="name" autoComplete="off" autoFocus /></label><button className="btn red">Erase for good</button></form></Dialog>}
    </aside>
  );
}
function Give({ s, reload }: { s: any; reload: () => void }) {
  const [people, set] = useState<any[] | null>(null);
  useEffect(() => { void api('GET', '/api/team').then((t) => set(t.people)).catch(() => set([])); }, []);
  return <label className="give"><Users size={16} aria-hidden /><span className="sr">Give to</span><select value="" onChange={async (e) => { try { await api('POST', `/api/students/${s.id}/assign`, { userId: e.target.value }); toast('Student handed over'); reload(); } catch (x) { oops(x); } }}><option value="">Give to someone else</option>{people?.filter((p) => p.id !== s.ownerId).map((p) => <option key={p.id} value={p.id}>{p.name}, {p.open} open</option>)}</select></label>;
}
export const ACTIONS: Record<string, string> = {
  'student.open': 'opened a student', 'student.added': 'added a student', 'student.assigned': 'assigned a student', 'student.moved': 'moved a stage', 'student.walkin': 'added a walk-in', 'student.erased': 'erased a student', 'student.blocked': 'tried another counsellor’s student',
  'list.open': 'opened a list', 'list.search': 'searched', 'message.sent': 'sent a message', 'message.blocked': 'tried to share a private contact', 'call.started': 'called', 'call.answered': 'answered a call', 'call.ended': 'call ended', 'video.started': 'started a video call', 'video.ended': 'video call ended',
  'consent.minor': 'marked as under 18', 'consent.asked': 'asked a parent', 'consent.parent': 'parent agreed', 'consent.withdrawn': 'student said stop', 'outreach.blocked': 'tried to contact without consent', login: 'signed in', logout: 'signed out', 'login.failed': 'wrong password', 'session.moved': 'used a copied sign-in',
  'network.blocked': 'tried from outside the office', 'device.blocked': 'used an unregistered device', 'device.registered': 'registered a device', 'device.code': 'made a device code', 'device.removed': 'removed a device', 'device.badcode': 'used a wrong device code', 'device.replayed': 'replayed a request', 'device.forged': 'sent a forged request', 'device.stale': 'sent an old request',
  'export.blocked': 'tried to export', 'bulk.blocked': 'tried a bulk read', 'contact.blocked': 'tried to reveal a number', 'views.exceeded': 'opened too many students', 'copy.blocked': 'tried to copy', 'print.blocked': 'tried to print', 'role.blocked': 'tried another role’s page', 'log.tamper': 'tried to change the log', 'log.checked': 'checked the log', 'webhook.forged': 'sent a forged message', 'limit.hit': 'hit a rate limit', 'team.rescue': 'shared out late enquiries', 'team.shift': 'changed a shift', 'gateway.failed': 'provider failed', 'user.added': 'added an account', 'backup.made': 'made a backup',
};
