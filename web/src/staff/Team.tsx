import { api, useApi } from '../lib/api.ts';
import { ago } from '../lib/time.ts';
import { Empty, Loading, oops, toast, type Me } from './ui.tsx';

export function Team({ me }: { me: Me }) {
  const { data, error, reload } = useApi('/api/team', (t) => t === 'changed' || t === 'assigned');
  if (error && !data) return <Empty title={error.message} />;
  if (!data) return <Loading />;
  const act = (fn: () => Promise<string>) => async () => { try { toast(await fn()); reload(); } catch (e) { oops(e); } };
  return (
    <div className="sheet">
      <header className="title"><h1>{me.team ? `${me.team} desk` : 'All desks'}</h1></header>
      <section className="late">
        <header><div><h2>{data.late.length ? `${data.late.length} ${data.late.length === 1 ? 'enquiry has' : 'enquiries have'} waited over ${data.firstReplyMins} minutes` : 'Nobody is waiting too long'}</h2><p className="muted">{data.late.length ? 'Share them out again and EduCRM picks the next free counsellor who speaks their language.' : `Every new enquiry got a reply within ${data.firstReplyMins} minutes, or still has time.`}</p></div>
          {me.role === 'lead' && data.late.length > 0 && <button className="btn main" onClick={act(async () => { const { moved } = await api('POST', '/api/team/rescue'); return `${moved} shared out again`; })}>Share them out</button>}</header>
        {data.late.length > 0 && <ul>{data.late.map((s: any) => <li key={s.id}><a href={`#/student/${s.id}`}><strong>{s.name}</strong><span>{s.program}, {s.language}</span><span className="due">{s.owner ? `With ${s.owner}` : 'Nobody yet'}, came {ago(s.createdAt)}</span></a></li>)}</ul>}
      </section>
      <div className="scroll"><table className="people"><thead><tr><th>Counsellor</th><th>Speaks</th><th>Open students</th><th className="n">Waiting</th><th className="n">Late</th><th className="n">Reached today</th><th className="n">Enrolled</th><th>Taking new students</th></tr></thead>
        <tbody>{data.people.map((p: any) => <tr key={p.id}><td><strong>{p.name}</strong></td><td>{p.languages.join(', ')}</td><td><span className="load"><i style={{ width: `${Math.min(100, (p.open / p.capacity) * 100)}%` }} /></span>{p.open} of {p.capacity}</td><td className={`n ${p.waiting ? 'hot' : ''}`}>{p.waiting}</td><td className={`n ${p.late ? 'hot' : ''}`}>{p.late}</td><td className="n">{p.reachedToday}</td><td className="n">{p.enrolled}</td>
          <td><button className="switch" role="switch" aria-checked={!!p.onShift} aria-label={`${p.name} takes new students`} onClick={act(async () => { await api('POST', `/api/users/${p.id}/shift`, { on: !p.onShift }); return `${p.name} is ${p.onShift ? 'off' : 'on'} shift`; })}><i />{p.onShift ? 'Yes' : 'No'}</button></td></tr>)}</tbody></table></div>
    </div>
  );
}
