import { useState } from 'react';
import { Check, X, Minus } from 'lucide-react';
import { api, ApiError, forgetDevice, isUnregistered, loadDevice, registerDevice, open, setUnregistered } from '../lib/api.ts';
import type { Demo } from './DemoBar.tsx';

const GATES = [
  ['On the office network', ['outside_office']],
  ['A registered office PC', ['device_unknown', 'device_removed', 'bad_signature', 'stale_request']],
  ['A signed-in person', ['signed_out', 'view_limit']],
] as const;

/** Signs in on this browser, registering it first in the demo. */
export async function demoSignIn(demo: Demo, id: string) {
  const p = demo.personas.find((x) => x.id === id)!;
  const login = () => api('POST', '/api/login', { email: p.email, password: demo.password });
  if (!(await loadDevice())) await registerDevice((await open('POST', '/demo/code')).code);
  try { await login(); } catch (e) {
    if (!(e instanceof ApiError) || !['device_unknown', 'device_removed'].includes(e.code) || isUnregistered()) throw e;
    await forgetDevice(); await registerDevice((await open('POST', '/demo/code')).code); await login();
  }
}

export function Door({ reason, demo, setDemo, enter }: { reason: ApiError | null; demo: Demo | null; setDemo: (d: Demo) => void; enter: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const code = reason?.code ?? 'signed_out';
  const failed = GATES.findIndex(([, codes]) => (codes as readonly string[]).includes(code));
  const outside = failed === 0, unknown = failed === 1, sealed = outside || (unknown && isUnregistered());
  const attempt = (fn: () => Promise<unknown>) => async () => { setBusy(true); setError(''); try { await fn(); enter(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  return (
    <div className="door">
      <section className="door-left">
        <p className="brand"><img src="/icon.svg" alt="" width="30" height="30" />EduCRM</p>
        <h1>{outside ? 'You’re not in the office.' : sealed ? 'This device isn’t registered.' : code === 'view_limit' ? 'You’ve been signed out.' : 'Student data opens here, and nowhere else.'}</h1>
        <p className="door-why">{outside ? 'Student data can’t be opened from here, even with the right password. Nothing was sent to this screen.' : sealed ? 'Being on the office Wi-Fi isn’t enough. Student data opens only on PCs your manager registered.' : code === 'view_limit' ? reason!.message : 'EduCRM checks three things before it shows a single name.'}</p>
        <ol className="gates">{GATES.map(([name], i) => {
          const state = failed === -1 ? 'wait' : i < failed ? 'yes' : i === failed ? 'no' : 'wait';
          return <li key={name} className={state}>{state === 'yes' ? <Check size={18} aria-label="Passed" /> : state === 'no' && sealed ? <X size={18} aria-label="Failed" /> : <Minus size={18} aria-label="Not yet" />}{name}</li>;
        })}</ol>
        {sealed && <p className="door-log">This attempt is in the manager’s access log.</p>}
      </section>
      <section className="door-right">
        {sealed ? <div className="card"><h2>What the server sent back</h2><p className="answer-box"><b>{reason!.status}</b> {reason!.code}<br />{reason!.message}</p><p className="muted">That is the whole answer. No names, no numbers, nothing to copy.</p>{demo && <button className="btn main" disabled={busy} onClick={attempt(async () => { await open('POST', '/demo/place', { place: 'office' }); setUnregistered(false); setDemo({ ...demo, place: 'office' }); })}>Go back to the office PC</button>}</div>
          : demo ? <div className="card">
              <h2>Try EduCRM as</h2>
              {demo.personas.map((p) => <button key={p.id} className="persona" disabled={busy} onClick={attempt(() => demoSignIn(demo, p.id))}><strong>{p.title}</strong><span>{p.name}. {p.does}</span></button>)}
              <p className="muted small-print">Synthetic data only. Your first click also registers this browser as an office PC, the way a manager’s one-time code would.</p>
              {error && <p className="error" role="alert">{error}</p>}
            </div>
          : unknown ? <form className="card" onSubmit={(e) => { e.preventDefault(); const c = String(new FormData(e.currentTarget).get('code')); void attempt(async () => { await forgetDevice(); await registerDevice(c); })(); }}>
              <h2>Register this PC</h2><p className="muted">Ask your manager for a code. It works once, for 15 minutes.</p>
              <label className="field"><span>Registration code</span><input name="code" autoComplete="off" autoFocus required placeholder="ABCDE-12345" /></label>
              {error && <p className="error" role="alert">{error}</p>}<button className="btn main" disabled={busy}>Register this PC</button>
            </form>
          : <form className="card" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void attempt(() => api('POST', '/api/login', { email: f.get('email'), password: f.get('password') }))(); }}>
              <h2>Sign in</h2>
              <label className="field"><span>Work email</span><input name="email" type="email" autoComplete="username" autoFocus required /></label>
              <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required /></label>
              {error && <p className="error" role="alert">{error}</p>}<button className="btn main" disabled={busy}>Sign in</button>
            </form>}
      </section>
    </div>
  );
}
