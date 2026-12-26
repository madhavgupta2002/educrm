import type { ServerResponse } from 'node:http';

/** Server-sent events: the only push channel, used by staff screens, web chat, video guests and the demo phone. */
type Target = { userId?: string; teamId?: string | null; role?: string; topic?: string };
type Client = Target & { res: ServerResponse; sessionHash?: string };
const clients = new Set<Client>();

export function subscribe(res: ServerResponse, who: Omit<Client, 'res'>, onClose?: () => void) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.write(': connected\n\n');
  const client = { ...who, res };
  clients.add(client);
  res.on('close', () => { clients.delete(client); onClose?.(); });
}
const write = (c: Client, type: string, data: unknown) => c.res.write(`data: ${JSON.stringify({ type, data })}\n\n`);

export function publish(to: Target, type: string, data: unknown) {
  for (const c of clients) {
    if ((to.topic && c.topic === to.topic) || (to.userId && c.userId === to.userId) ||
        (to.role && c.role === to.role && (!to.teamId || c.teamId === to.teamId))) write(c, type, data);
  }
}
export const hasTopic = (topic: string) => [...clients].some((c) => c.topic === topic);
/** Cut live streams the moment a session or device loses access. */
export function dropSessions(hashes: string[]) {
  for (const c of clients) if (c.sessionHash && hashes.includes(c.sessionHash)) { write(c, 'signed-out', {}); c.res.end(); }
}
setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, 20_000).unref();
