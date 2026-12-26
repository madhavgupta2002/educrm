import { useState } from 'react';
import { MonitorCheck, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, ApiError, open, rawFetch, signedHeaders, useApi } from '../lib/api.ts';
import { ago, clock, dayName } from '../lib/time.ts';
import { ACTIONS } from './Student.tsx';
import { Dialog, Empty, Loading, oops, toast } from './ui.tsx';

export function Security() {
  const { data: d, error, reload } = useApi('/api/security', (t) => t === 'security');
  const [adding, setAdding] = useState(false), [code, setCode] = useState<any>(null), [chain, setChain] = useState<any>(null);
  if (error && !d) return <Empty title={error.message} />;
  if (!d) return <Loading />;
  return (
    <div className="sheet security">
      <header className="title"><h1>Security</h1><p className="muted">Open only from {d.network}, on {d.devices.filter((x: any) => x.status === 'active').length} registered {d.devices.length === 1 ? 'device' : 'devices'}.</p></header>
      <dl className="tiles">
        <div><dt>Attempts stopped today</dt><dd>{d.blockedToday}</dd></div>
        <div><dt>Student files opened today</dt><dd>{d.opensToday}<small>a counsellor can open {d.viewLimit} an hour</small></dd></div>
        <div><dt>Lines in the access log</dt><dd>{d.lines.toLocaleString('en-IN')}<small>{chain ? (chain.ok ? <span className="ok">Checked just now, every seal matches</span> : <span className="error">Changed at line {chain.brokenAt}</span>) : <button className="link" onClick={async () => { try { setChain(await api('POST', '/api/security/verify')); } catch (e) { oops(e); } }}>Check nobody changed it</button>}</small></dd></div>
      </dl>
      <Drill onDone={reload} />
      <div className="grid2 log-grid">
        <Log />
        <section className="panel"><div className="panel-head"><h2>Registered devices</h2><button className="btn small" onClick={() => { setCode(null); setAdding(true); }}><MonitorCheck size={16} />Add a PC</button></div>
          <ul className="devices">{d.devices.map((x: any) => <li key={x.id} className={x.status}><div><strong>{x.label}</strong><small>{x.status === 'removed' ? 'Removed' : x.current ? 'This PC' : x.user ? `${x.user}, ${x.seenAt ? ago(x.seenAt) : ''}` : 'Nobody signed in'}</small></div>{x.status === 'active' && !x.current && <button className="btn text small danger" onClick={async () => { try { await api('POST', `/api/devices/${x.id}/remove`); toast(`${x.label} removed and signed out`); reload(); } catch (e) { oops(e); } }}>Remove</button>}</li>)}</ul></section>
      </div>
      {adding && <Dialog title="Add an office PC" onClose={() => setAdding(false)}>{code ? <div className="stack"><p>On that PC, open EduCRM and enter:</p><p className="bigcode">{code.code}</p><p className="muted">Works once, for {code.minutes} minutes, only on the office network.</p></div>
        : <form className="stack" onSubmit={async (e) => { e.preventDefault(); try { setCode(await api('POST', '/api/devices/codes', { label: new FormData(e.currentTarget).get('label') })); } catch (x) { oops(x); } }}><label className="field"><span>Name for the PC</span><input name="label" placeholder="Counselling room 3" autoFocus /></label><button className="btn main">Get a code</button></form>}</Dialog>}
    </div>
  );
}

function Log() {
  const [blocked, setBlocked] = useState(false), [before, setBefore] = useState<number | null>(null);
  const { data } = useApi(`/api/security/log?blocked=${blocked ? 1 : 0}${before ? `&before=${before}` : ''}`, (t) => t === 'security' && !before);
  return (
    <section className="panel"><div className="panel-head"><h2>Access log</h2><div className="seg light" role="group" aria-label="Show"><button aria-pressed={!blocked} onClick={() => { setBlocked(false); setBefore(null); }}>Everything</button><button aria-pressed={blocked} onClick={() => { setBlocked(true); setBefore(null); }}>Stopped only</button></div></div>
      {!data ? <Loading /> : <table className="tight logs"><tbody>{data.items.map((l: any) => <tr key={l.seq} className={l.ok ? '' : 'stopped'}><td className="n muted">{l.seq}</td><td>{l.ok ? <ShieldCheck size={16} aria-label="Allowed" /> : <ShieldAlert size={16} aria-label="Stopped" />}</td><td><strong>{l.who ?? (l.ok ? 'EduCRM' : 'Unknown')}</strong> {ACTIONS[l.action] ?? l.action}{l.student && <>: {l.student}</>}<small>{[l.device, l.ip].filter(Boolean).join(', ')}</small></td><td className="n muted">{dayName(l.at) === 'Today' ? '' : `${dayName(l.at)}, `}{clock(l.at)}</td></tr>)}</tbody></table>}
      <div className="row">{before && <button className="btn small" onClick={() => setBefore(null)}>Newest</button>}{data?.items.length === 25 && <button className="btn small" onClick={() => setBefore(data.items.at(-1).seq)}>Older</button>}</div></section>
  );
}

/** Each row really sends the attack from this browser and shows what the server answered. */
type Result = { status: number; message: string };
const answer = async (r: Response): Promise<Result> => ({ status: r.status, message: (await r.json().catch(() => ({}))).message ?? '' });
const send = async (m: string, p: string, b?: unknown): Promise<Result> => { try { await api(m, p, b); return { status: 200, message: 'It went through' }; } catch (e) { const x = e as ApiError; return { status: x.status, message: x.message }; } };
const someone = async () => (await api('GET', '/api/students')).items[0].id as string;
const ATTACKS: { name: string; run: () => Promise<Result> }[] = [
  { name: 'Export every student', run: () => send('GET', '/api/export') },
  { name: 'Ask for 10,000 students at once', run: () => send('GET', '/api/students?limit=10000') },
  { name: 'Reveal a student’s phone number', run: async () => send('GET', `/api/students/${await someone()}/contact`) },
  { name: 'Use a stolen sign-in on another laptop', run: async () => answer(await rawFetch('GET', '/api/students', undefined, {})) },
  { name: 'Record a request and send it again', run: async () => { const h = await signedHeaders('GET', '/api/me', ''); await rawFetch('GET', '/api/me', undefined, h); return answer(await rawFetch('GET', '/api/me', undefined, h)); } },
  { name: 'Change a request on the way', run: async () => answer(await rawFetch('POST', '/api/devices/codes', { label: 'Attacker’s laptop' }, await signedHeaders('POST', '/api/devices/codes', JSON.stringify({ label: 'Front office PC' })))) },
  { name: 'Slip a private number into a message', run: async () => { const s = (await api('GET', '/api/students')).items.find((x: any) => !x.blocked); return send('POST', `/api/students/${s.id}/messages`, { channel: 'sms', text: 'Call me on 98765 43210' }); } },
  { name: 'Fake a WhatsApp message from a student', run: async () => { try { await open('POST', '/gw/in/whatsapp', { entry: [] }, { 'x-hub-signature-256': 'sha256=guess' }); return { status: 200, message: 'It went through' }; } catch (e) { return { status: (e as ApiError).status, message: (e as ApiError).message }; } } },
  { name: 'Rewrite the access log', run: () => send('POST', '/api/security/try-edit-log') },
];
function Drill({ onDone }: { onDone: () => void }) {
  const [res, set] = useState<(Result | null)[]>([]), [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); set([]); for (let i = 0; i < ATTACKS.length; i++) { let r: Result; try { r = await ATTACKS[i].run(); } catch (e) { r = { status: 0, message: (e as Error).message }; } set((s) => [...s, r]); await new Promise((x) => setTimeout(x, 260)); } setBusy(false); onDone(); };
  const stopped = res.filter((r) => r && r.status >= 400).length;
  return (
    <section className="panel drill"><div className="panel-head"><div><h2>Try to steal the data</h2><p className="muted">{res.length === ATTACKS.length ? `${stopped} of ${ATTACKS.length} attacks stopped. Each one is now in the log below.` : 'Runs nine real attacks from this browser against the live server.'}</p></div><button className="btn main" disabled={busy} onClick={run}><Play size={16} />{res.length && !busy ? 'Run again' : 'Run the drill'}</button></div>
      <ol>{ATTACKS.map((a, i) => { const r = res[i], ok = r && r.status >= 400; return <li key={a.name} className={r ? (ok ? 'ok' : 'bad') : ''}><strong>{a.name}</strong><span>{r ? r.message : 'Not tried yet'}</span><b>{r ? (ok ? `Stopped, ${r.status}` : 'Not stopped') : ''}</b></li>; })}</ol></section>
  );
}
