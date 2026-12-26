import { config } from '../config.ts';
import { get, run } from '../db.ts';
import { audit } from '../audit.ts';
import { newId, newToken } from '../crypto.ts';
import { Deny, type User } from '../http.ts';
import { publish } from '../live.ts';
import { canMessage, contactForSending } from '../students.ts';
import { providers } from './providers.ts';
import { channelReady, record } from './index.ts';

/**
 * A live conversation: phone call or video. Audio and video travel directly between the two browsers
 * (or through the office phone exchange), so nothing is stored and there is no per-minute video bill.
 */
export type Room = {
  id: string; token: string; kind: 'call' | 'video'; direction: 'in' | 'out'; studentId: string; userId: string | null;
  media: 'browser' | 'exchange'; state: 'ringing' | 'live' | 'ended'; startedAt: number; liveAt?: number; endedAt?: number; externalId?: string; timer?: NodeJS.Timeout;
};
const rooms = new Map<string, Room>();
export const byToken = (token: string) => [...rooms.values()].find((r) => r.token === token);
/** A call already ringing for this student, for a phone that opens after the first ring. */
export const ringingCall = (studentId: string) => [...rooms.values()].find((r) => r.studentId === studentId && r.kind === 'call' && r.direction === 'out' && r.state === 'ringing');
const topic = (r: Room) => `room:${r.token}`;
const tell = (r: Room, type: string, data: unknown = {}) => {
  if (r.userId) publish({ userId: r.userId }, type, { room: r.id, data });
  publish({ topic: topic(r) }, type, { data });
};
export const forStaff = (r: Room) => ({ id: r.id, kind: r.kind, direction: r.direction, state: r.state, studentId: r.studentId, media: r.media, liveAt: r.liveAt ?? null });

function openRoom(r: Pick<Room, 'kind' | 'direction' | 'studentId' | 'userId' | 'media'> & { externalId?: string }, ringMs: number): Room {
  const room: Room = { ...r, id: newId('room'), token: newToken(), state: 'ringing', startedAt: Date.now() };
  rooms.set(room.id, room);
  room.timer = setTimeout(() => room.state === 'ringing' && endRoom(room, 'No answer'), ringMs);
  room.timer.unref();
  return room;
}

export async function placeCall(s: any, user: User): Promise<Room> {
  const blocked = canMessage(s);
  if (blocked) throw new Deny(409, 'no_consent', blocked, 'outreach.blocked', s.id);
  if (!channelReady('call')) throw new Deny(503, 'not_connected', 'The office phone line is not connected yet. Ask your manager to add it.');
  const to = contactForSending(s, 'phone');
  const room = openRoom({ kind: 'call', direction: 'out', studentId: s.id, userId: user.id, media: config.demo ? 'browser' : 'exchange' }, 40_000);
  if (config.demo) publish({ topic: `phone:${s.id}` }, 'ring', { token: room.token, from: 'Meridian University' });
  else {
    try { await providers.voice.send({ to, text: '', room: room.id, extension: user.extension }); }
    catch (e) { rooms.delete(room.id); throw e; }
  }
  return room;
}

export function startVideo(s: any, user: User): Room {
  const blocked = canMessage(s);
  if (blocked) throw new Deny(409, 'no_consent', blocked, 'outreach.blocked', s.id);
  return openRoom({ kind: 'video', direction: 'out', studentId: s.id, userId: user.id, media: 'browser' }, 30 * 60_000);
}

export function incomingCall(s: any, externalId: string): Room {
  const room = openRoom({ kind: 'call', direction: 'in', studentId: s.id, userId: s.owner_id, media: config.demo ? 'browser' : 'exchange', externalId }, 40_000);
  const call = { ...forStaff(room), name: s.name, program: s.program };
  if (s.owner_id) publish({ userId: s.owner_id }, 'incoming-call', call);
  else publish({ role: 'lead', teamId: s.team_id }, 'incoming-call', call);
  return room;
}

export function staffRoom(id: string, user: User): Room {
  const r = rooms.get(id);
  if (!r || (r.userId && r.userId !== user.id)) throw new Deny(404, 'no_room', 'That call has ended.');
  return r;
}
export function goLive(r: Room) {
  if (r.state !== 'ringing') return;
  r.state = 'live'; r.liveAt = Date.now(); clearTimeout(r.timer);
  tell(r, 'room-live', { liveAt: r.liveAt });
}
export function setRoomState(id: string, state: 'live' | 'ended') {
  const r = rooms.get(id);
  if (!r) return;
  if (state === 'live') goLive(r); else endRoom(r, r.liveAt ? undefined : 'No answer');
}

/** Ending a room writes one line on the timeline. The counsellor adds the outcome afterwards. */
export function endRoom(r: Room, outcome?: string): void {
  if (r.state === 'ended') return;
  const talked = r.liveAt ? Math.round((Date.now() - r.liveAt) / 1000) : 0;
  r.state = 'ended'; r.endedAt = Date.now(); clearTimeout(r.timer);
  const s = get('SELECT * FROM students WHERE id = ?', r.studentId);
  const result = outcome ?? (talked ? 'Talked' : 'No answer');
  const eventId = s?.student_key ? record(s, {
    channel: r.kind, direction: r.direction, outcome: result, durationS: talked, userId: r.userId, externalId: r.externalId,
    costPaise: r.kind === 'call' && talked ? Math.ceil(talked / 30) * (providers.voice.costPaise / 2) : 0,
  }) : null;
  // Answering a student's own call counts as a first reply.
  if (s && r.direction === 'in' && talked) run(`UPDATE students SET unread = 0, first_reply_at = COALESCE(first_reply_at, ?), stage = CASE WHEN stage = 'new' THEN 'contacted' ELSE stage END WHERE id = ?`, Date.now(), s.id);
  if (r.kind === 'call' || talked) audit({ action: `${r.kind}.ended`, userId: r.userId, studentId: r.studentId, detail: `${result}, ${talked} seconds` });
  tell(r, 'room-ended', { eventId, talked, outcome: result });
  setTimeout(() => rooms.delete(r.id), 60_000).unref();
}
export const relay = (r: Room, from: 'staff' | 'guest', data: unknown) => {
  if (from === 'guest') { if (r.userId) publish({ userId: r.userId }, 'signal', { room: r.id, data }); }
  else publish({ topic: topic(r) }, 'signal', { data });
};
export const guestTopic = topic;
