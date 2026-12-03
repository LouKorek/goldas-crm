// Video harness stand-in for data/agreements: the signing page, the player
// page's "Representation agreement" card and System › Agreements, over the
// demo book. The agreement text is a neutral SAMPLE written for the harness;
// it is not the agency's agreement.
//
// The signing page:  /dev/video.html?path=/sign/eden   (an adult, English)
//                    /dev/video.html?path=/sign/noam   (a minor: a parent signs, and the player too)
import { FIXTURES } from './fixtures-demo.js';

const H = 3600e3, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const now = Date.now();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (ms) => new Date(ms).toLocaleDateString('en-GB');

const SAMPLE_EN = `# Representation agreement (sample text)

This agreement is made on {{today}} between {{agency_name}} ("the Agency") and {{player_name}}, born {{player_dob}} ("the Player").
{{#minor}}
As the Player is under 18, this agreement is also signed by {{guardian_name}}, on the Player's behalf.
{{/minor}}

# Term

The agreement runs from {{start_date}} to {{end_date}} ({{period_months}} months).

# Duties

The Agency will represent the Player in negotiations with clubs, in line with the FIFA Football Agent Regulations.

The Player will tell the Agency about any approach made to him or her directly.

# Fees

The Agency's fee is agreed in writing for each transfer or contract, within the limits of the regulations.`;
const SAMPLE_HE = `# הסכם ייצוג (נוסח לדוגמה)

הסכם זה נערך ונחתם ביום {{today}} בין {{agency_name}} ("הסוכנות") לבין {{player_name}}, יליד {{player_dob}} ("השחקן").

# תקופת ההסכם

ההסכם בתוקף מיום {{start_date}} ועד יום {{end_date}} ({{period_months}} חודשים).`;

const dobOf = (id) => { const d = (FIXTURES.players.find((p) => p.id === id) || {}).dob || ''; return d ? d.split('-').reverse().join('/') : ''; };
const fill = (text, v) => text.replace(/\{\{#minor\}\}([\s\S]*?)\{\{\/minor\}\}/g, v.minor ? '$1' : '').replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? '');
const base = { today: fmt(now), agency_name: 'Gold A&S', start_date: fmt(now + 7 * D), end_date: fmt(now + 7 * D + 730 * D), period_months: 24 };
const AGREEMENTS = {
  eden: { lang: 'en', text: fill(SAMPLE_EN, { ...base, player_name: 'Eden Malka', player_dob: dobOf('p_eden') }), names: { player: 'Eden Malka' }, needs: ['player'] },
  noam: { lang: 'en', text: fill(SAMPLE_EN, { ...base, minor: true, player_name: 'Noam Barak', player_dob: dobOf('p_noam'), guardian_name: 'Ronit Barak' }), names: { player: 'Noam Barak', guardian: 'Ronit Barak' }, needs: ['guardian', 'player'] },
};
const HASH = 'c3b1f0e9a4d27b6f8e1a90d5c7f3b2e6a1d4c8f09b7e3a5d2c6f1e8b4a9d07c5';

export async function loadAgreement(token) {
  await wait(250);
  const a = AGREEMENTS[token] || AGREEMENTS.eden;
  return { agreement: { ...a, textHash: HASH, agencyName: 'Gold A&S', expiresAt: iso(now + 12 * D) } };
}
export async function signAgreement() { await wait(700); return { signed: true, copy: 'copy-demo', copyUntil: iso(now + 30 * 60e3), filed: false }; }
export const copyStatus = async () => { await wait(800); return { ready: true, until: iso(now + 29 * 60e3) }; };
export const copyUrl = () => '#copy';

// ── the CRM ────────────────────────────────────────────────────────────────
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const agreement = (id, o) => ({
  id, playerId: 'p_eden', playerName: 'Eden Malka', lang: 'en', state: 'waiting', start: day(now + 7 * D), end: day(now + 737 * D), months: 24,
  minor: false, guardianName: '', playerSigns: true, templateVersion: 3, createdAt: iso(now - 2 * D), createdByName: 'Lou Korek', agencySigned: true,
  linkExpiresAt: iso(now + 12 * D), linkDays: 14, linksIssued: 1, opens: 0, lastOpenAt: null, lastOpenDevice: null,
  signedAt: null, signedDevice: null, signers: [], filedAt: null, fileName: null, filingTries: 0,
  url: `${location.origin}/dev/video.html?path=/sign/eden`, ...o,
});
const LIST = {
  p_eden: [
    agreement('w1', { opens: 2, lastOpenAt: iso(now - 5 * H), lastOpenDevice: 'phone' }),
    agreement('agr_eden', { state: 'signed', start: day(now - 380 * D), end: day(now + 350 * D), createdAt: iso(now - 385 * D), signedAt: iso(now - 381 * D), signedDevice: 'phone', signers: [{ role: 'player', name: 'Eden Malka' }], filedAt: iso(now - 381 * D), fileName: 'Representation agreement - Eden Malka.pdf', url: null, templateVersion: 2 }),
  ],
  p_ido: [agreement('w2', { playerId: 'p_ido', playerName: 'Ido Ben-Ami', createdAt: iso(now - 1 * D), url: `${location.origin}/dev/video.html?path=/sign/eden` })],
  p_noam: [agreement('agr_noam', { playerId: 'p_noam', playerName: 'Noam Barak', state: 'signed', minor: true, guardianName: 'Ronit Barak', start: day(now - 200 * D), end: day(now + 530 * D), createdAt: iso(now - 205 * D), signedAt: iso(now - 203 * D), signedDevice: 'desktop', signers: [{ role: 'guardian', name: 'Ronit Barak' }, { role: 'player', name: 'Noam Barak' }], filedAt: iso(now - 203 * D), fileName: 'Representation agreement - Noam Barak.pdf', url: null })],
};
const versions = (n) => Array.from({ length: n }, (_, i) => ({ version: n - i, savedAt: iso(now - (6 + i * 40) * D), savedByName: 'Lou Korek' }));
const TEMPLATES = {
  he: { lang: 'he', text: SAMPLE_HE, version: 2, defaultMonths: 24, maxMonths: 24, agencyName: 'Gold A&S', updatedAt: iso(now - 46 * D), updatedByName: 'Lou Korek', versions: versions(2) },
  en: { lang: 'en', text: SAMPLE_EN, version: 3, defaultMonths: 24, maxMonths: 24, agencyName: 'Gold A&S', updatedAt: iso(now - 6 * D), updatedByName: 'Lou Korek', versions: versions(3) },
};
const brief = (t) => (t ? { version: t.version, defaultMonths: t.defaultMonths, maxMonths: t.maxMonths } : null);

export const listAgreements = async (playerId) => { await wait(150); return { agreements: LIST[playerId] || [], canCreate: true, templates: { he: brief(TEMPLATES.he), en: brief(TEMPLATES.en) } }; };
export const createAgreement = async (input) => {
  await wait(500);
  return { agreement: agreement(`n${Date.now()}`, { start: input.start, linkExpiresAt: iso(now + (input.days || 14) * D), createdAt: iso(now), opens: 0 }), summary: {}, days: input.days || 14 };
};
export const revokeAgreementLink = async (id) => { await wait(200); return { agreement: { id, state: 'revoked', url: null } }; };
export const reissueAgreementLink = async (id) => { await wait(200); return { agreement: { id, state: 'waiting', linkExpiresAt: iso(now + 14 * D), linksIssued: 2, opens: 0 } }; };
export const retryAgreementFiling = async (id) => { await wait(200); return { filed: true, agreement: { id, state: 'signed' } }; };
export const loadAgreementSettings = async () => { await wait(200); return { ...TEMPLATES, signature: { has: false, name: '', savedAt: null, png: null } }; };
export const saveAgreementTemplate = async (input) => { await wait(300); const v = (TEMPLATES[input.lang]?.version || 0) + 1; return { saved: true, version: v, template: { ...input, version: v, updatedAt: iso(Date.now()), updatedByName: 'Lou Korek', versions: [] } }; };
export const saveAgencySignature = async () => { await wait(200); return { saved: true }; };
export const clearAgencySignature = async () => { await wait(200); return { cleared: true }; };
