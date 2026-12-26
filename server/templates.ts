/** Saved replies. On WhatsApp these are the pre-approved templates, so they also work after the 24-hour window. */
export const TEMPLATES = [
  { id: 'hello', label: 'First hello', en: 'Hi {name}, this is {me} from Meridian University admissions. You asked about {program}. What would you like to know first: fees, eligibility or placements?', hi: 'नमस्ते {name}, मैं मेरिडियन यूनिवर्सिटी एडमिशन से {me} हूँ। आपने {program} के बारे में पूछा था। पहले क्या जानना चाहेंगे: फीस, योग्यता या प्लेसमेंट?' },
  { id: 'fees', label: 'Fees and scholarships', en: 'Hi {name}, {program} fees can be paid in four parts, and there is a merit scholarship of up to 40%. Shall I check what you qualify for?', hi: 'नमस्ते {name}, {program} की फीस चार किस्तों में दी जा सकती है और 40% तक की मेरिट स्कॉलरशिप है। क्या मैं देखूँ कि आपको कितनी मिल सकती है?' },
  { id: 'documents', label: 'Documents needed', en: 'Hi {name}, to apply for {program} please keep ready: Class 10 and 12 marksheets, a photo ID and one passport photo.', hi: 'नमस्ते {name}, {program} में आवेदन के लिए ये तैयार रखें: कक्षा 10 और 12 की मार्कशीट, फोटो पहचान पत्र और एक पासपोर्ट फोटो।' },
  { id: 'visit', label: 'Invite to campus', en: 'Hi {name}, would you and your parents like to visit the campus this Saturday? I will meet you at the gate and show you the {program} department.', hi: 'नमस्ते {name}, क्या आप और आपके माता-पिता इस शनिवार कैंपस देखना चाहेंगे? मैं आपको गेट पर मिलूँगा और {program} विभाग दिखाऊँगा।' },
  { id: 'nudge', label: 'Gentle follow-up', en: 'Hi {name}, do you have any question about {program} that is still open? I am happy to help, no rush.', hi: 'नमस्ते {name}, क्या {program} के बारे में कोई सवाल बाकी है? मैं मदद के लिए यहाँ हूँ, कोई जल्दी नहीं।' },
];
/** The same saved reply in the shape WhatsApp wants. Register each one with Meta as educrm_<id>, in English and Hindi. */
export function asTemplate(id: string, lang: string, v: { name: string; program: string; me: string }) {
  const t = TEMPLATES.find((x) => x.id === id)!, text = lang === 'hi' ? t.hi : t.en;
  const values = [...text.matchAll(/\{(name|program|me)\}/g)].map((m) => clean(v)[m[1] as 'name']);
  return { name: `educrm_${id}`, lang: lang === 'hi' ? 'hi' : 'en', values };
}
type Values = { name: string; program: string; me: string };
const clean = (v: Values): Values => ({ name: v.name.split(' ')[0], program: v.program === 'Not decided yet' ? 'our programmes' : v.program, me: v.me.split(' ')[0] });
export function fill(id: string, lang: string, v: { name: string; program: string; me: string }): string | null {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  const c = clean(v);
  return (lang === 'hi' ? t.hi : t.en).replace(/\{(name|program|me)\}/g, (_, k: keyof Values) => c[k]);
}
