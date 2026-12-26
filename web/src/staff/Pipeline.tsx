import { useEffect, useRef, useState } from 'react';
import { List } from 'lucide-react';
import { api, useApi } from '../lib/api.ts';
import { ago } from '../lib/time.ts';
import { openStage } from './Students.tsx';
import { Empty, Loading, oops, STAGE, toast, type Me } from './ui.tsx';

export function Pipeline({ me }: { me: Me }) {
  const { data, error, reload } = useApi('/api/pipeline', (t) => t === 'changed');
  const [drag, setDrag] = useState<any>(null);
  if (error && !data) return <Empty title={error.message} />;
  if (!data) return <Loading />;
  const move = async (s: any, stage: string) => { if (s.stage === stage) return; try { await api('PATCH', `/api/students/${s.id}`, { stage }); toast(`${s.name} moved to ${STAGE[stage]}`); reload(); } catch (e) { oops(e); } };
  return (
    <div className="board-wrap">
      <header className="title"><h1>{me.role === 'counsellor' ? 'My pipeline' : me.role === 'lead' ? `${me.team} pipeline` : 'Pipeline'}</h1><p className="muted">Lost: {data.lost}</p></header>
      <div className="board">{data.columns.map((c: any) => <Column key={c.stage} c={c} me={me} setDrag={setDrag} onDrop={() => { if (drag) void move(drag, c.stage); setDrag(null); }} />)}</div>
    </div>
  );
}

function Column({ c, me, setDrag, onDrop }: { c: any; me: Me; setDrag: (s: any) => void; onDrop: () => void }) {
  const [over, setOver] = useState(false), [more, setMore] = useState<{ base: any; items: any[]; page: number; end: boolean }>({ base: c, items: [], page: 0, end: false });
  const busy = useRef(false), list = useRef<HTMLUListElement>(null);
  // When the board refreshes, the later pages are out of date, so start again from the first.
  const rest = more.base === c ? more : { base: c, items: [], page: 0, end: false };
  const seen = new Set<string>(), items = [...c.items, ...rest.items].filter((s: any) => !seen.has(s.id) && seen.add(s.id));
  const next = async () => {
    if (busy.current || rest.end || items.length >= c.count) return;
    busy.current = true;
    try { const page = rest.page + 1, r = await api('GET', `/api/pipeline/${c.stage}?page=${page}`); setMore({ base: c, items: [...rest.items, ...r.items], page, end: !r.items.length }); } catch (e) { oops(e); }
    busy.current = false;
  };
  // On a tall screen the first cards may not fill the column, so there would be nothing to scroll.
  useEffect(() => { const el = list.current; if (el && el.scrollHeight <= el.clientHeight + 40) void next(); }, [items.length, c]);
  return (
    <section className={over ? 'over' : ''} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={() => { setOver(false); onDrop(); }}>
      <h2>{STAGE[c.stage]}<span>{c.count}</span></h2>
      <ul ref={list} tabIndex={0} aria-label={`${STAGE[c.stage]} students`} onScroll={(e) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 240) void next(); }}>
        {items.map((s: any) => <li key={s.id} data-drag draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', 'student'); setDrag(s); }}><a href={`#/student/${s.id}`} draggable={false}><strong>{s.name}</strong><span>{s.program}</span><span className="foot">{s.unread ? <b>Waiting for reply</b> : me.role === 'counsellor' ? (s.stage === 'new' ? `Came ${ago(s.createdAt)}` : `Moved ${ago(s.stageAt)}`) : s.owner ?? 'Unassigned'}<i title="Readiness out of 100">Score {s.score.score}</i></span></a></li>)}
      </ul>
      <button className="btn small" onClick={() => openStage(c.stage)}><List size={16} />Detailed list</button>
    </section>
  );
}
