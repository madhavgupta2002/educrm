import { useState } from 'react';
import { api } from '../lib/api.ts';
import { Dialog, type Me } from './ui.tsx';
import { go } from './App.tsx';

export function WalkIn({ me, onClose }: { me: Me; onClose: () => void }) {
  const [error, setError] = useState(''), [done, setDone] = useState<any>(null);
  return (
    <Dialog title={done ? 'Visitor added' : 'Someone walked in'} onClose={onClose}>
      {done ? <div className="stack"><p><strong>{done.owner ?? 'The team lead'}</strong> will look after them.</p><p className="muted">{done.why}.</p><div className="row">{done.id && <button className="btn main" onClick={() => { onClose(); go(`/student/${done.id}`); }}>Open their timeline</button>}<button className="btn" onClick={onClose}>Close</button></div></div> :
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); setError(''); try { setDone(await api('POST', '/api/walkins', { ...Object.fromEntries(f), consent: f.has('consent'), isMinor: f.has('isMinor') })); } catch (x) { setError((x as Error).message); } }}>
        <label className="field"><span>Name</span><input name="name" autoFocus autoComplete="off" /></label>
        <div className="two"><label className="field"><span>Phone</span><input name="phone" inputMode="tel" autoComplete="off" /></label><label className="field"><span>Email (optional)</span><input name="email" inputMode="email" autoComplete="off" /></label></div>
        <div className="two"><label className="field"><span>Programme</span><select name="program"><option value="">Not decided yet</option>{me.programs.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="field"><span>Prefers to speak</span><select name="language">{['English', 'Hindi', 'Bengali', 'Gujarati', 'Kannada', 'Malayalam', 'Marathi', 'Punjabi', 'Tamil', 'Telugu', 'Urdu'].map((l) => <option key={l}>{l}</option>)}</select></label></div>
        <label className="field"><span>What they asked about (optional)</span><input name="note" autoComplete="off" /></label>
        <label className="tick"><input type="checkbox" name="isMinor" />They are under 18</label>
        <label className="tick"><input type="checkbox" name="consent" />I told them we use their details only for admission questions and that they can ask us to stop. They agreed.</label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn main">Add and assign</button>
      </form>}
    </Dialog>
  );
}
