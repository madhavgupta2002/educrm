import { useEffect, useMemo } from 'react';
import { useApi } from '../lib/api.ts';
import { ago, clock, daysAway } from '../lib/time.ts';
import { StudentPane } from './Student.tsx';
import { Empty, Loading, type Me } from './ui.tsx';

const GROUPS = [['waiting', 'Waiting for your reply'], ['first', 'New, say hello'], ['follow', 'Follow up today'], ['quiet', 'Gone quiet']] as const;
function due(s: any): { text: string; hot?: boolean } {
  if (s.group === 'waiting') return { text: `Wrote ${ago(s.lastInAt)}`, hot: true };
  if (s.group === 'first') { if (s.blocked) return { text: 'Parent must agree first' }; const m = Math.round((s.replyBy - Date.now()) / 60_000); return m >= 0 ? { text: `Reply within ${m} min` } : { text: `Late, came ${ago(s.createdAt)}`, hot: true }; }
  if (s.group === 'follow') return { text: `${s.nextWhat}, ${daysAway(s.nextAt) < 0 ? 'overdue' : clock(s.nextAt)}`, hot: s.nextAt < Date.now() };
  return { text: `Last contact ${ago(s.lastOutAt ?? s.createdAt)}` };
}
/** The counsellor's whole day on one screen: who needs you, in order, and everything about them beside it. */
export function Today({ me, open }: { me: Me; open?: string }) {
  const { data, error } = useApi('/api/today', (t) => t === 'changed' || t === 'assigned');
  const items: any[] = data?.items ?? [];
  const id = open || items[0]?.id;
  const order = useMemo(() => GROUPS.flatMap(([g]) => items.filter((i) => i.group === g)), [data]);
  useEffect(() => { if (!open && order[0]) history.replaceState(null, '', `#/today/${order[0].id}`), dispatchEvent(new HashChangeEvent('hashchange')); }, [open, order[0]?.id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      const i = order.findIndex((x) => x.id === id), to = e.key === 'j' ? order[i + 1] : e.key === 'k' ? order[i - 1] : null;
      if (to) location.hash = `/today/${to.id}`;
      if (e.key === 'r') { e.preventDefault(); document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus(); }
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [order, id]);
  if (error && !data) return <Empty title={error.message} />;
  if (!data) return <Loading />;
  return (
    <div className="today">
      <section className="queue" aria-label="Your list for today">
        <header><h1>Today</h1><p><strong>{data.doneToday}</strong> reached, <strong>{items.length}</strong> to go</p></header>
        {!items.length && <Empty title="All clear">Nobody is waiting. New enquiries will appear here on their own.</Empty>}
        {GROUPS.map(([g, title]) => { const list = items.filter((i) => i.group === g); return list.length > 0 && (
          <div key={g}><h2>{title}<span>{list.length}</span></h2>
            <ul>{list.map((s) => { const d = due(s); return <li key={s.id}><a href={`#/today/${s.id}`} aria-current={s.id === id ? 'true' : undefined} className={d.hot ? 'hot' : ''}>
              <strong>{s.name}</strong><span className="prog">{s.program}</span><span className="due">{d.text}</span></a></li>; })}</ul></div>); })}
        <p className="keys"><kbd>J</kbd><kbd>K</kbd> next, previous <kbd>R</kbd> reply</p>
      </section>
      {id ? <StudentPane id={id} me={me} key={id} /> : <Empty title="No student open" />}
    </div>
  );
}
