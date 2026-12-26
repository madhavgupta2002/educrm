import { useState } from 'react';
import { useApi } from '../lib/api.ts';
import { day, rupees } from '../lib/time.ts';
import { CHANNEL, Empty, Loading, STAGE } from './ui.tsx';

export function Overview() {
  const { data: d, error } = useApi('/api/overview', (t) => t === 'changed');
  if (error && !d) return <Empty title={error.message} />;
  if (!d) return <Loading />;
  const spend = d.channels.reduce((t: number, c: any) => t + c.rupees, 0), top = d.funnel[0].n || 1;
  const enrolled = d.funnel[5].n, maxSource = Math.max(...d.sources.map((s: any) => s.n), 1);
  return (
    <div className="sheet overview">
      <header className="title"><h1>Overview</h1><p className="muted">All desks. Usage and replies cover the last 30 days.</p></header>
      <dl className="tiles">
        <div><dt>Enrolled</dt><dd>{enrolled}<small>of {top} enquiries, {Math.round((enrolled / top) * 100)}%</small></dd></div>
        <div><dt>Typical first reply</dt><dd>{d.medianReply ?? '–'} min<small>{d.onTime}% within 15 minutes</small></dd></div>
        <div><dt>Calls and messages</dt><dd>{rupees(spend)}<small>{rupees(spend / d.seats, 2)} a counsellor in 30 days</small></dd></div>
      </dl>
      <div className="grid2">
        <section className="panel"><h2>From enquiry to enrolment</h2>
          <ol className="funnel">{d.funnel.map((f: any, i: number) => <li key={f.stage} title={`${f.n} students reached ${STAGE[f.stage]}${i ? `, ${Math.round((f.n / (d.funnel[i - 1].n || 1)) * 100)}% of ${STAGE[d.funnel[i - 1].stage]}` : ''}`}><span>{i ? STAGE[f.stage] : 'Enquired'}</span><span className="track"><i style={{ width: `${(f.n / top) * 100}%` }} /><b>{f.n}</b></span></li>)}</ol>
          <p className="hint">Open students and enrolments. {d.lost} more were lost along the way.</p></section>
        <section className="panel"><h2>New enquiries a day</h2><Daily days={d.daily} /></section>
        <section className="panel"><h2>Where students come from</h2>
          <table className="tight"><thead><tr><th>Source</th><th>Enquiries</th><th className="n">Enrolled</th><th className="n">Rate</th></tr></thead><tbody>{d.sources.map((s: any) => <tr key={s.source}><td>{s.source}</td><td><span className="bar"><i style={{ width: `${(s.n / maxSource) * 100}%` }} /></span>{s.n}</td><td className="n">{s.enrolled}</td><td className="n">{Math.round((s.enrolled / s.n) * 100)}%</td></tr>)}</tbody></table></section>
        <section className="panel"><h2>What each channel costs</h2>
          <table className="tight"><thead><tr><th>Channel</th><th className="n">Used</th><th className="n">Cost</th></tr></thead><tbody>{d.channels.map((c: any) => { const I = CHANNEL[c.channel].icon; return <tr key={c.channel}><td><I size={16} className="lead" />{c.name}</td><td className="n">{c.n}</td><td className="n">{c.rupees ? rupees(c.rupees, 2) : 'Free'}</td></tr>; })}</tbody></table></section>
      </div>
      <section className="panel"><h2>Counsellors</h2><div className="scroll"><table><thead><tr><th>Name</th><th>Desk</th><th className="n">Open</th><th className="n">Messages and calls</th><th className="n">Enrolled</th><th className="n">Of their students</th></tr></thead><tbody>{d.people.map((p: any) => <tr key={p.name}><td><strong>{p.name}</strong></td><td>{p.team}</td><td className="n">{p.open}</td><td className="n">{p.touches}</td><td className="n">{p.enrolled}</td><td className="n">{p.total ? Math.round((p.enrolled / p.total) * 100) : 0}%</td></tr>)}</tbody></table></div></section>
    </div>
  );
}
function Daily({ days }: { days: { at: number; n: number }[] }) {
  const [on, set] = useState<number | null>(null);
  const W = 460, H = 165, L = 26, B = 24, T = 12, max = Math.max(4, Math.ceil(Math.max(...days.map((d) => d.n)) / 2) * 2);
  const slotW = (W - L) / days.length, bw = Math.min(20, slotW - 6), y = (n: number) => T + (H - B - T) * (1 - n / max);
  return (
    <figure className="daily">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`New enquiries a day for 14 days, highest ${Math.max(...days.map((d) => d.n))}`} onMouseLeave={() => set(null)}>
        {[0, max / 2, max].map((n) => <g key={n}><line x1={L} x2={W} y1={y(n)} y2={y(n)} className="gridline" /><text x={L - 7} y={y(n) + 4} textAnchor="end">{n}</text></g>)}
        {days.map((d, i) => { const x = L + i * slotW + (slotW - bw) / 2, h = y(0) - y(d.n), r = Math.min(4, h); return <g key={d.at} onMouseEnter={() => set(i)}>
          <rect x={L + i * slotW} y={T} width={slotW} height={H - T} fill="transparent" />
          {d.n > 0 && <path d={`M${x},${y(0)} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z`} className={on === null || on === i ? 'col' : 'col dim'} />}
          {(i === 0 || i === days.length - 1 || i === 7) && <text x={L + i * slotW + slotW / 2} y={H - 6} textAnchor={i === days.length - 1 ? 'end' : i ? 'middle' : 'start'} dx={i === days.length - 1 ? slotW / 2 : i ? 0 : -slotW / 2}>{i === days.length - 1 ? 'Today' : day(d.at)}</text>}</g>; })}
      </svg>
      <figcaption>{on === null ? `${days.reduce((t, d) => t + d.n, 0)} in the last 14 days` : `${day(days[on].at)}: ${days[on].n} ${days[on].n === 1 ? 'enquiry' : 'enquiries'}`}</figcaption>
    </figure>
  );
}
