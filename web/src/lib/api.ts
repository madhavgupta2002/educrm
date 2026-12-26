import { useCallback, useEffect, useRef, useState } from 'react';

/* The device key: made inside this browser, marked non-extractable, kept in IndexedDB. */
type Device = { id: string; label: string; keys: CryptoKeyPair };
let device: Device | null = null;
/** Demo only: behave like a phone that was never registered. */
let pretendUnregistered = sessionStorage.getItem('unregistered') === '1';
export const setUnregistered = (on: boolean) => { pretendUnregistered = on; on ? sessionStorage.setItem('unregistered', '1') : sessionStorage.removeItem('unregistered'); };
export const isUnregistered = () => pretendUnregistered;

const store = <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => new Promise<T>((ok, bad) => {
  const open = indexedDB.open('educrm', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('device');
  open.onerror = () => bad(open.error);
  open.onsuccess = () => { const r = fn(open.result.transaction('device', mode).objectStore('device')); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); };
});
export async function loadDevice() { device = (await store<Device | undefined>('readonly', (s) => s.get('this')).catch(() => undefined)) ?? null; return device; }
export async function forgetDevice() { device = null; await store('readwrite', (s) => s.delete('this')); }

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export async function signedHeaders(method: string, path: string, body: string, keys = device?.keys, id = device?.id ?? 'new'): Promise<Record<string, string>> {
  if (!keys) return {};
  const time = String(Date.now()), nonce = crypto.randomUUID();
  const digest = hex(await crypto.subtle.digest('SHA-256', enc.encode(body)));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, enc.encode([method, path, time, nonce, digest].join('\n')));
  return { 'x-device-id': id, 'x-device-time': time, 'x-device-nonce': nonce, 'x-device-signature': b64url(sig) };
}
export class ApiError extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; } }

/** Refusals that mean "this place or device may not see anything", as opposed to a failed action. */
const CLOSED = new Set(['outside_office', 'device_unknown', 'device_removed', 'signed_out', 'view_limit']);
type ClosedFn = (e: ApiError) => void;
let onClosed: ClosedFn = () => {};
export const whenClosed = (fn: ClosedFn) => { onClosed = fn; };

export async function rawFetch(method: string, path: string, body?: unknown, headers?: Record<string, string>, signal?: AbortSignal) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const sign = headers ?? (pretendUnregistered ? {} : await signedHeaders(method, path, raw));
  return fetch(path, { method, headers: { ...(raw && { 'content-type': 'application/json' }), ...sign }, body: raw || undefined, signal });
}
async function read(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'server', data.message ?? 'The server did not answer. Check the office network and try again.');
  return data;
}
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try { res = await rawFetch(method, path, body); } catch { throw new ApiError(0, 'offline', 'Can’t reach EduCRM. Check that this PC is on the office network.'); }
  try { return await read(res); } catch (e) { if (e instanceof ApiError && CLOSED.has(e.code)) onClosed(e); throw e; }
}
/** For public pages: no device, one token header. */
export async function open<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> { return read(await rawFetch(method, path, body, headers)); }

export async function registerDevice(code: string) {
  const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])) as CryptoKeyPair;
  const body = { code, publicKey: await crypto.subtle.exportKey('jwk', keys.publicKey) };
  const path = '/api/devices/enrol';
  const r = await read(await rawFetch('POST', path, body, await signedHeaders('POST', path, JSON.stringify(body), keys, 'new')));
  device = { id: r.deviceId, label: r.label, keys };
  await store('readwrite', (s) => s.put(device, 'this'));
  return device;
}

/** Live updates over a signed, streaming fetch. EventSource cannot carry the device signature. */
export function stream(path: string, onEvent: (type: string, data: any) => void, headers?: () => Record<string, string>): () => void {
  const stop = new AbortController();
  (async () => {
    for (let wait = 1000; !stop.signal.aborted; wait = Math.min(wait * 2, 15_000)) {
      try {
        const res = await rawFetch('GET', path, undefined, headers?.(), stop.signal);
        if (!res.ok) { if (res.status < 500 && res.status !== 429) return; throw new Error(); }
        wait = 1000;
        const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
        for (let buf = ''; ; ) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) if (buf.startsWith('data: ')) { const { type, data } = JSON.parse(buf.slice(6, i)); onEvent(type, data); }
        }
      } catch { /* reconnect below */ }
      await new Promise((r) => setTimeout(r, wait));
    }
  })();
  return () => stop.abort();
}

type Listener = (type: string, data: any) => void;
const listeners = new Set<Listener>();
export const emit = (type: string, data: any) => listeners.forEach((l) => l(type, data));
export function useLive(fn: Listener) { const ref = useRef(fn); ref.current = fn; useEffect(() => { const l: Listener = (t, d) => ref.current(t, d); listeners.add(l); return () => void listeners.delete(l); }, []); }

/** Loads a screen, keeps it fresh when something changes, and never shows one student's data under another's name. */
export function useApi<T = any>(path: string | null, refreshOn?: (type: string, data: any) => boolean) {
  const [state, set] = useState<{ path: string | null; data: T | null; error: ApiError | null }>({ path: null, data: null, error: null });
  const now = useRef(path); now.current = path;
  const load = useCallback(async () => {
    if (!path) return;
    try { const data = await api<T>('GET', path); if (now.current === path) set({ path, data, error: null }); }
    catch (e) { if (now.current === path) set((s) => ({ path, data: s.path === path ? s.data : null, error: e as ApiError })); }
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  const timer = useRef<number>(0);
  useLive((t, d) => { if (refreshOn?.(t, d)) { clearTimeout(timer.current); timer.current = window.setTimeout(load, 150); } });
  const mine = state.path === path;
  return { data: mine ? state.data : null, error: mine ? state.error : null, reload: load };
}
