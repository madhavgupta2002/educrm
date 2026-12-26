import { useCallback, useEffect, useState } from 'react';
import { Footprints, LogOut, Search } from 'lucide-react';
import { api, ApiError, emit, isUnregistered, loadDevice, open, stream, whenClosed } from '../lib/api.ts';
import { clock } from '../lib/time.ts';
import { CallDesk } from './CallDesk.tsx';
import { DemoBar, type Demo } from './DemoBar.tsx';
import { Door } from './Door.tsx';
import { Overview } from './Overview.tsx';
import { Pipeline } from './Pipeline.tsx';
import { Security } from './Security.tsx';
import { search, Students } from './Students.tsx';
import { StudentPage } from './Student.tsx';
import { Team } from './Team.tsx';
import { Today } from './Today.tsx';
import { Toasts, toast, type Me } from './ui.tsx';
import { WalkIn } from './WalkIn.tsx';

const TABS = {
  counsellor: [['today', 'Today'], ['pipeline', 'Pipeline'], ['students', 'My students']],
  lead: [['team', 'Team'], ['today', 'Today'], ['pipeline', 'Pipeline'], ['students', 'Students']],
  manager: [['overview', 'Overview'], ['team', 'Team'], ['pipeline', 'Pipeline'], ['students', 'Students'], ['security', 'Security']],
} as const;

export const go = (path: string) => { location.hash = path; };
function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/');
  const [r, set] = useState(read);
  useEffect(() => { const f = () => set(read()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [closed, setClosed] = useState<ApiError | null>(null);
  const [demo, setDemo] = useState<Demo | null>(null);
  const [ready, setReady] = useState(false);
  const [phone, setPhone] = useState(false);
  const [phoneFor, setPhoneFor] = useState<string | null>(null);
  const [tab = '', id] = useRoute();

  const enter = useCallback(async () => {
    try { const m = await api<Me>('GET', '/api/me'); setMe(m); setClosed(null); } catch (e) { setMe(null); setClosed(e as ApiError); }
    setReady(true);
  }, []);
  // The moment the server closes a gate, everything on screen is thrown away.
  useEffect(() => { whenClosed((e) => { setMe(null); setClosed(e); }); }, []);
  useEffect(() => { (async () => { await loadDevice(); setDemo(await open('GET', '/demo/info').catch(() => null)); await enter(); })(); }, [enter]);
  useEffect(() => { if (!me) return; return stream('/api/stream', (type, data) => {
    if (type === 'signed-out') void enter();
    if (type === 'assigned') toast(`New student for you: ${data.name}, ${data.program}`);
    emit(type, data);
  }); }, [me?.id, enter]);
  useEffect(() => { document.title = me ? `EduCRM, ${me.name}` : 'EduCRM'; }, [me]);
  useEffect(() => { if (id && (tab === 'today' || tab === 'student')) setPhoneFor(id); }, [tab, id]);

  if (!ready) return null;
  const bar = demo && <DemoBar demo={demo} setDemo={setDemo} me={me} enter={enter} phone={phone} setPhone={setPhone} unregistered={isUnregistered()} />;
  const door = <Door reason={closed} demo={demo} setDemo={setDemo} enter={enter} />;
  // On "My own phone" the same refusal is shown the way a counsellor would see it, on a phone.
  if (!me) return <div className="shell">{demo && isUnregistered() ? <div className="own-phone"><div className="own-phone-frame"><p className="demo-tag"><strong>DEMO VIEW</strong> Counsellor’s own phone</p><div className="handset">{door}</div></div></div> : door}{bar}<Toasts /></div>;

  const tabs = TABS[me.role], current = tab === 'student' ? 'students' : tabs.some(([t]) => t === tab) ? tab : tabs[0][0];
  return (
    <div className="shell">
      <Guarded me={me} />
      <Top me={me} tabs={tabs} current={current} enter={enter} />
      <CallDesk me={me} needPhone={() => setPhone(true)} />
      <div className="stage">
        <main className="page" key={me.id}>
          {tab === 'student' && id ? <StudentPage id={id} me={me} />
            : current === 'today' ? <Today me={me} open={id} />
            : current === 'pipeline' ? <Pipeline me={me} />
            : current === 'team' ? <Team me={me} />
            : current === 'overview' ? <Overview />
            : current === 'security' ? <Security />
            : <Students me={me} />}
        </main>
        {demo && phone && <aside className="dock" aria-label="Demo view: the student’s phone"><p className="demo-tag"><strong>DEMO VIEW</strong> Student and parent phones</p><iframe title="The student’s phone" src={`/phone#${phoneFor ?? ''}`} key={phoneFor} allow="camera; microphone" /></aside>}
      </div>
      {bar}<Toasts />
    </div>
  );
}

function Top({ me, tabs, current, enter }: { me: Me; tabs: readonly (readonly [string, string])[]; current: string; enter: () => void }) {
  const [walkin, setWalkin] = useState(false);
  return (
    <header className="top">
      <a className="brand" href="#/"><img src="/icon.svg" alt="" width="26" height="26" />EduCRM</a>
      <nav aria-label="Main">{tabs.map(([t, name]) => <a key={t} href={`#/${t}`} aria-current={current === t ? 'page' : undefined}>{name}</a>)}</nav>
      <form className="find" role="search" onSubmit={(e) => { e.preventDefault(); search(String(new FormData(e.currentTarget).get('q') ?? '')); go('/students'); }}>
        <Search size={17} aria-hidden /><input name="q" placeholder="Name, city or full phone number" aria-label="Find a student" autoComplete="off" />
      </form>
      <button className="btn small" onClick={() => setWalkin(true)}><Footprints size={16} />Walk-in</button>
      <div className="who"><strong>{me.name}</strong><span>{me.role === 'counsellor' ? 'Counsellor' : me.role === 'lead' ? 'Team lead' : 'Manager'}{me.team && `, ${me.team}`}</span></div>
      <button className="icon" aria-label="Sign out" title="Sign out" onClick={async () => { await api('POST', '/api/logout').catch(() => {}); enter(); }}><LogOut size={19} /></button>
      {walkin && <WalkIn me={me} onClose={() => setWalkin(false)} />}
    </header>
  );
}

/** Watermark, copy and print. A camera can still take a photo, so every screen carries the name of who is looking. */
function Guarded({ me }: { me: Me }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const report = (what: 'copy' | 'print') => api('POST', '/api/attempt', { what }).catch((e) => toast(e.message, true));
    const copy = (e: ClipboardEvent) => { if ((e.target as HTMLElement).closest?.('input, textarea')) return; if (!getSelection()?.toString()) return; e.preventDefault(); void report('copy'); };
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); void report('print'); } };
    const print = () => void report('print'), menu = (e: Event) => { if (!(e.target as HTMLElement).closest?.('input, textarea, [data-drag]')) e.preventDefault(); };
    document.addEventListener('copy', copy); document.addEventListener('cut', copy); addEventListener('keydown', key); addEventListener('beforeprint', print); document.addEventListener('contextmenu', menu); document.addEventListener('dragstart', menu);
    return () => { document.removeEventListener('copy', copy); document.removeEventListener('cut', copy); removeEventListener('keydown', key); removeEventListener('beforeprint', print); document.removeEventListener('contextmenu', menu); document.removeEventListener('dragstart', menu); };
  }, [me.id]);
  const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="190"><text x="10" y="120" transform="rotate(-18 210 95)" font-family="sans-serif" font-size="14" fill="#16213e">${esc(`${me.name} · ${me.device} · ${me.ip} · ${clock(now)}`)}</text></svg>`;
  return <div className="watermark" aria-hidden style={{ backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` }} />;
}

