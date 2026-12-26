import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asTemplate, fill, TEMPLATES } from '../server/templates.ts';

process.env.DATA_DIR = '/tmp/educrm-unit'; process.env.MASTER_KEY = Buffer.alloc(32, 1).toString('base64');
const { whatsappMessage } = await import('../server/gateway/providers.ts');
const v = { name: 'Aarav Sharma', program: 'BBA', me: 'Priya Nair' };

test('a WhatsApp template carries exactly the blanks its text has, in order', () => {
  for (const t of TEMPLATES) for (const lang of ['en', 'hi'] as const) {
    const a = asTemplate(t.id, lang, v); let i = 0;
    assert.equal(t[lang].replace(/\{\w+\}/g, () => a.values[i++]), fill(t.id, lang, v)); assert.equal(i, a.values.length);
  }
  const m: any = whatsappMessage({ to: '+911012345678', text: '', template: asTemplate('fees', 'hi', v) });
  assert.equal(m.to, '911012345678'); assert.equal(m.template.name, 'educrm_fees'); assert.equal(m.template.components[0].parameters[0].text, 'Aarav');
});
