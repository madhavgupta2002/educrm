import { useState } from 'react';
import { api, useApi } from '../lib/api.ts';
import { ago } from '../lib/time.ts';
import { Empty, Loading, oops, STAGE, toast, type Me } from './ui.tsx';

export function Pipeline({ me }: { me: Me }) {
  const { data, error, reload } = useApi('/api/pipeline', (t) => t === 'changed');
  const [drag, setDrag] = useState<any>(null), [over, setOver] = useState('');
  if (error && !data) return <Empty title={error.message} />;
  if (!data) return <Loading />;
  const move = async (s: any, stage: string) => { if (s.stage === stage) return; try { await api('PATCH', `/api/students/${s.id}`, { stage }); toast(`${s.name} moved to ${STAGE[stage]}`); reload(); } catch (e) { oops(e); } };
  return (
    <div className="board-wrap">
      <header className="title"><h1>{me.role === 'counsellor' ? 'My pipeline' : me.role === 'lead' ? `${me.team} pipeline` : 'Pipeline'}</h1><p className="muted">Drag a card to move it, or open it and pick a stage. {data.lost} lost so far.</p></header>
      <div className="board">{data.columns.map((c: any) => (
        <section key={c.stage} className={over === c.stage ? 'over' : ''} onDragOver={(e) => { e.preventDefault(); setOver(c.stage); }} onDragLeave={() => setOver('')} onDrop={() => { setOver(''); if (drag) void move(drag, c.stage); setDrag(null); }}>
          <h2>{STAGE[c.stage]}<span>{c.count}</span></h2>
          <ul>{c.items.map((s: any) => <li key={s.id} data-drag draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', 'student'); setDrag(s); }}><a href={`#/student/${s.id}`} draggable={false}><strong>{s.name}</strong><span>{s.program}</span><span className="foot">{s.unread ? <b>Waiting for reply</b> : me.role === 'counsellor' ? s.stage === 'new' ? `Came ${ago(s.stageAt)}` : `Moved ${ago(s.stageAt)}` : s.owner ?? 'Unassigned'}<i title="Readiness out of 100">{s.score.score}</i></span></a></li>)}</ul>
          {c.count > c.items.length && <a className="more" href="#/students">{c.count - c.items.length} more in the list</a>}
        </section>))}</div>
    </div>
  );
}
