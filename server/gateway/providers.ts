import { config } from '../config.ts';
import { hmac, safeEqual } from '../crypto.ts';
import { Deny } from '../http.ts';

/**
 * One file knows how each outside provider talks. Everything else in EduCRM sees the same two shapes:
 * Inbound (something a student did) and Outbound (something we send).
 */
export type Channel = 'whatsapp' | 'sms' | 'email' | 'webchat' | 'call' | 'video' | 'walkin';
export type Inbound =
  | { kind: 'message'; channel: Channel; externalId: string; phone?: string; email?: string; name?: string; text: string; at: number }
  | { kind: 'call'; externalId: string; phone: string; at: number }
  | { kind: 'call-state'; room: string; state: 'live' | 'ended' }
  | { kind: 'status'; channel: Channel; externalId: string; status: string };
/** `template` is set when WhatsApp only accepts a pre-approved message. `values` follow the order of its blanks. */
export type Outbound = { to: string; text: string; template?: { name: string; lang: string; values: string[] }; subject?: string; room?: string; extension?: string | null };
export type Sent = { externalId: string | null };
export type Provider = {
  label: string; costPaise: number; ready: () => boolean;
  verify: (raw: Buffer, headers: Record<string, any>) => boolean;
  parse: (body: any) => Inbound[];
  send: (o: Outbound) => Promise<Sent>;
};

async function post(url: string, headers: Record<string, string>, body?: unknown): Promise<any> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Deny(502, 'provider', `The provider refused this (${res.status}). Nothing was sent.`, 'gateway.failed');
  return res.json().catch(() => ({}));
}
const signed = (secret: () => string, header: string, prefix = '') => (raw: Buffer, h: Record<string, any>) =>
  !!secret() && safeEqual(String(h[header] || ''), prefix + hmac(secret(), raw));
const own = signed(() => config.webhookSecret, 'x-educrm-signature');
const digits = (p: string) => p.replace('+', '');
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export const whatsappMessage = (o: Outbound) => ({
  messaging_product: 'whatsapp', to: digits(o.to),
  ...(o.template
    ? { type: 'template', template: { name: o.template.name, language: { code: o.template.lang }, components: [{ type: 'body', parameters: o.template.values.map((text) => ({ type: 'text', text })) }] } }
    : { type: 'text', text: { body: o.text } }),
});

export const providers: Record<'whatsapp' | 'sms' | 'email' | 'voice', Provider> = {
  /** Meta WhatsApp Cloud API, called directly so there is no reseller fee. */
  whatsapp: {
    label: 'WhatsApp', costPaise: 11.5,
    ready: () => !!(config.whatsapp.token && config.whatsapp.phoneId && config.whatsapp.appSecret),
    verify: signed(() => config.whatsapp.appSecret, 'x-hub-signature-256', 'sha256='),
    parse: (b) => (b.entry ?? []).flatMap((e: any) => (e.changes ?? []).flatMap((ch: any) => {
      const v = ch.value ?? {};
      const messages: Inbound[] = (v.messages ?? []).map((m: any) => ({
        kind: 'message', channel: 'whatsapp', externalId: str(m.id), phone: `+${m.from}`, name: v.contacts?.[0]?.profile?.name,
        text: m.text?.body ?? m.button?.text ?? `[${m.type} received]`, at: Number(m.timestamp) * 1000 + 999, // Meta sends whole seconds; round up so a reply never sorts before what it answers
      }));
      const statuses: Inbound[] = (v.statuses ?? []).map((s: any) => ({ kind: 'status', channel: 'whatsapp', externalId: str(s.id), status: str(s.status) }));
      return [...messages, ...statuses];
    })),
    send: async (o) => {
      const r = await post(`https://graph.facebook.com/v23.0/${config.whatsapp.phoneId}/messages`, { Authorization: `Bearer ${config.whatsapp.token}` },
        whatsappMessage(o));
      return { externalId: r.messages?.[0]?.id ?? null };
    },
  },
  /** MSG91 flow API. Indian SMS needs a DLT-registered template, so the text is passed as its variable. */
  sms: {
    label: 'SMS', costPaise: 18,
    ready: () => !!(config.sms.authKey && config.sms.dltTemplateId),
    verify: own,
    parse: (b) => [{ kind: 'message', channel: 'sms', externalId: str(b.id), phone: str(b.from), text: str(b.text), at: Number(b.at) || Date.now() }],
    send: async (o) => {
      const r = await post('https://control.msg91.com/api/v5/flow', { authkey: config.sms.authKey },
        { template_id: config.sms.dltTemplateId, sender: config.sms.senderId, recipients: [{ mobiles: digits(o.to), text: o.text }] });
      return { externalId: r.request_id ?? r.message ?? null };
    },
  },
  /** Any HTTP mail service that accepts {from, to, subject, text}. */
  email: {
    label: 'Email', costPaise: 0,
    ready: () => !!(config.email.apiUrl && config.email.from),
    verify: own,
    parse: (b) => {
      const m = /^\s*(?:"?([^"<]*)"?\s*)?<?([^<>\s]+@[^<>\s]+)>?\s*$/.exec(str(b.from));
      const body = str(b.text).split(/\n(?:On .+ wrote:|>)/)[0].trim();
      return [{ kind: 'message', channel: 'email', externalId: str(b.id), email: m?.[2] ?? '', name: m?.[1]?.trim(), text: b.subject ? `${str(b.subject)}\n\n${body}` : body, at: Number(b.at) || Date.now() }];
    },
    send: async (o) => {
      const r = await post(config.email.apiUrl, { Authorization: `Bearer ${config.email.apiKey}` }, { from: config.email.from, to: [o.to], subject: o.subject, text: o.text });
      return { externalId: r.id ?? null };
    },
  },
  /** Asterisk on the same box: rings the counsellor's desk phone, then bridges the student. The number never reaches a screen. */
  voice: {
    label: 'Phone', costPaise: 38,
    ready: () => !!(config.voice.url && config.voice.user),
    verify: own,
    parse: (b) => (b.event === 'ring' ? [{ kind: 'call', externalId: str(b.id), phone: str(b.from), at: Number(b.at) || Date.now() }]
      : [{ kind: 'call-state', room: str(b.room), state: b.event === 'answered' ? 'live' : 'ended' }]),
    send: async (o) => {
      if (!o.extension) throw new Deny(409, 'no_extension', 'Your account has no desk phone. Ask your manager to add one.');
      const q = new URLSearchParams({ endpoint: `PJSIP/${o.extension}`, extension: digits(o.to), context: 'educrm-outbound', priority: '1', callerId: 'EduCRM' });
      const auth = Buffer.from(`${config.voice.user}:${config.voice.password}`).toString('base64');
      const r = await post(`${config.voice.url}/ari/channels?${q}`, { Authorization: `Basic ${auth}` }, { variables: { EDUCRM_ROOM: o.room } });
      return { externalId: r.id ?? null };
    },
  },
};
