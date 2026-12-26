import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const env = process.env;

/** Demo mode simulates locations and phone networks. It must be asked for by its exact name. */
export const DEMO = env.DEMO_MODE === '1';

export const config = {
  demo: DEMO,
  host: env.HOST || '127.0.0.1',
  port: Number(env.PORT || (DEMO ? 8080 : 8443)),
  gatewayHost: env.GATEWAY_HOST || '127.0.0.1',
  gatewayPort: Number(env.GATEWAY_PORT || 8081),
  publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''),
  /** Number of reverse proxies in front of us that we control. 0 = trust only the socket address. */
  trustedProxies: Number(env.TRUSTED_PROXIES || 0),
  officeCidrs: (env.OFFICE_CIDRS || '127.0.0.1/32').split(',').map((s) => s.trim()).filter(Boolean),
  tlsCert: env.TLS_CERT || '',
  tlsKey: env.TLS_KEY || '',
  dataDir: env.DATA_DIR || (DEMO ? 'data/demo' : 'data'),
  stunUrls: (env.STUN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean),

  session: { idleMs: 15 * 60_000, maxMs: 10 * 3600_000 },
  /** Different students one person may open in an hour before the session locks. */
  viewBudget: { counsellor: 40, lead: 80, manager: 80 } as Record<string, number>,
  pageSize: 25,
  /** Minutes a new enquiry may wait for a first reply. */
  firstReplyMins: 15,

  whatsapp: {
    token: env.WHATSAPP_TOKEN || '', phoneId: env.WHATSAPP_PHONE_ID || '',
    appSecret: env.WHATSAPP_APP_SECRET || '', verifyToken: env.WHATSAPP_VERIFY_TOKEN || '',
  },
  sms: { authKey: env.SMS_AUTH_KEY || '', senderId: env.SMS_SENDER_ID || '', dltTemplateId: env.SMS_DLT_TEMPLATE_ID || '' },
  email: { apiUrl: env.EMAIL_API_URL || '', apiKey: env.EMAIL_API_KEY || '', from: env.EMAIL_FROM || '' },
  voice: { url: env.ASTERISK_URL || '', user: env.ASTERISK_USER || '', password: env.ASTERISK_PASSWORD || '' },
  webhookSecret: env.WEBHOOK_SECRET || '',
};

if (DEMO) {
  // Demo webhooks are signed with throwaway secrets so they take the same verified path as real ones.
  config.whatsapp.appSecret ||= randomBytes(24).toString('hex');
  config.webhookSecret ||= randomBytes(24).toString('hex');
}

export function loadMasterKey(): Buffer {
  if (env.MASTER_KEY) {
    const key = Buffer.from(env.MASTER_KEY, 'base64');
    if (key.length !== 32) throw new Error('MASTER_KEY must be 32 bytes, base64 encoded');
    return key;
  }
  mkdirSync(config.dataDir, { recursive: true });
  const file = join(config.dataDir, 'master.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 });
  return Buffer.from(readFileSync(file, 'utf8'), 'base64');
}
