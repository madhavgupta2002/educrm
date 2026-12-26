import { useEffect, useState } from 'react';
import { emit, useApi, useLive } from '../lib/api.ts';
import { ago } from '../lib/time.ts';
import { Empty, Loading, Masked, STAGE, type Me } from './ui.tsx';

// Kept in memory, not in the address bar, so a typed phone number never lands in browser history.
let wanted = '', wantedStage = '';
export const openStage = (stage: string) => { wantedStage = stage; location.hash = '/students'; };
export const search = (q: string) => { wanted = q; emit('search', q); };
export function Students({ me }: { me: Me }) {
  const [q, setQ] = useState(wanted), [stage, setStage] = useState(wantedStage), [page, setPage] = useState(0);
  useLive((t, d) => { if (t === 'search') { setQ(d); setPage(0); } });
  useEffect(() => () => { wanted = ''; wantedStage = ''; }, []);
  const { data, error } = useApi(`/api/students?${new URLSearchParams({ q, stage, page: String(page) })}`, (t) => t === 'assigned');
  return (
    <div className="sheet">
      <header className="title"><h1>{q ? `Results for “${q}”` : me.role === 'counsellor' ? 'My students' : 'Students'}</h1>
        <div className="row">{q && <button className="btn text small" onClick={() => { setQ(''); setPage(0); }}>Clear search</button>}
          <label><span className="sr">Stage</span><select className="input" value={stage} onChange={(e) => { setStage(e.target.value); setPage(0); }}><option value="">All stages</option>{me.stages.map((s) => <option key={s} value={s}>{STAGE[s]}</option>)}</select></label></div></header>
      {error && !data ? <Empty title={error.message} /> : !data ? <Loading /> : !data.items.length ? <Empty title="Nobody matches" /> : <>
        <div className="scroll"><table><thead><tr><th>Student</th><th>Programme</th><th>City</th><th>Phone</th><th>Stage</th>{me.role !== 'counsellor' && <th>Counsellor</th>}<th>Came from</th><th>Added</th></tr></thead>
          <tbody>{data.items.map((s: any) => <tr key={s.id} onClick={() => (location.hash = `/student/${s.id}`)}><td><a href={`#/student/${s.id}`}>{s.name}</a></td><td>{s.program}</td><td>{s.city}</td><td><Masked value={s.phone} label="Phone" /></td><td>{STAGE[s.stage]}</td>{me.role !== 'counsellor' && <td>{s.owner ?? 'Nobody'}</td>}<td>{s.source}</td><td>{ago(s.createdAt)}</td></tr>)}</tbody></table></div>
        <footer className="pager"><span className="muted">{data.page * data.pageSize + 1} to {data.page * data.pageSize + data.items.length} of {data.total}</span><button className="btn small" disabled={!page} onClick={() => setPage(page - 1)}>Newer</button><button className="btn small" disabled={(page + 1) * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Older</button></footer></>}
    </div>
  );
}
