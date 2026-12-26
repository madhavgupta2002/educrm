import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Footprints, Globe, Mail, MessageCircle, MessageSquareText, Phone, PhoneIncoming, PhoneMissed, StickyNote, Video, ArrowRightLeft, X } from 'lucide-react';

export const CHANNEL: Record<string, { name: string; icon: typeof Phone }> = {
  whatsapp: { name: 'WhatsApp', icon: MessageCircle }, sms: { name: 'SMS', icon: MessageSquareText }, email: { name: 'Email', icon: Mail }, webchat: { name: 'Web chat', icon: Globe },
  call: { name: 'Calls', icon: Phone }, video: { name: 'Video', icon: Video }, walkin: { name: 'Walk-ins', icon: Footprints }, note: { name: 'Notes', icon: StickyNote }, system: { name: 'Changes', icon: ArrowRightLeft },
};
export const callIcon = (e: any) => (e.channel !== 'call' ? CHANNEL[e.channel].icon : e.durationS === 0 ? PhoneMissed : e.direction === 'in' ? PhoneIncoming : Phone);
export const STAGE: Record<string, string> = { new: 'New', contacted: 'Contacted', counselled: 'Counselled', applied: 'Applied', offered: 'Offered', enrolled: 'Enrolled', lost: 'Lost' };
export type Me = { id: string; name: string; role: 'counsellor' | 'lead' | 'manager'; team: string | null; device: string; ip: string; stun: string[]; templates: { id: string; label: string }[]; programs: string[]; stages: string[]; idleMins: number };

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'dialog wide' : 'dialog'} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label={title}>
      <header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Close"><X size={20} /></button></header>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
let push: (t: { text: string; bad?: boolean }) => void = () => {};
export const toast = (text: string, bad = false) => push({ text, bad });
export const oops = (e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t work. Try again.', true);
export function Toasts() {
  const [items, set] = useState<{ id: number; text: string; bad?: boolean }[]>([]);
  useEffect(() => { push = (t) => { const id = Math.random(); set((s) => [...s.slice(-2), { ...t, id }]); setTimeout(() => set((s) => s.filter((x) => x.id !== id)), t.bad ? 7000 : 3500); }; }, []);
  return <div className="toasts" role="status">{items.map((t) => <p key={t.id} className={t.bad ? 'bad' : ''}>{t.text}</p>)}</div>;
}
/** Contacts are shown as an inked-out bar with only the last digits. There is nothing underneath to reveal. */
export const Masked = ({ value, label }: { value: string | null; label: string }) =>
  value ? <span className="masked" aria-label={`${label}, hidden`}>{value}</span> : <span className="muted">None on record</span>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}</div>;
export const Loading = () => <div className="loading" aria-label="Loading"><i /><i /><i /></div>;
