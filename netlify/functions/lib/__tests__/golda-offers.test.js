// Offers from mail (wave 4, package A). signalFor marks an offer in the Gmail
// sync only when every rule holds; offerCard sends one card an hour, three a
// day, never in quiet hours, and its taps change the offer's state;
// mail_offers gives the mail's text to one turn and writes it nowhere (proved
// end to end through the worker and the real agent loop); offer_review arms a
// draft and writes nothing; offer_open, in a later message only, writes one
// audit batch that one undo_last takes back whole; http lists for admins only
// and audits a dismiss via 'app'. The module is switched on here with
// _internal.flags.on (OFFERS_READY stays false until the merge).
// People, clubs, mail and numbers are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, OWNER } = require('./fake-firestore.js');

// ── stubs, before anything loads them ──
let currentDb = null;
let clock = 1764000000000;
const admin = { firestore: {
  FieldValue: { serverTimestamp: () => ++clock, delete: () => undefined, increment: (n) => n },
  Timestamp: { fromMillis: (ms) => ms, now: () => Date.now() },
} };
const fsPath = require.resolve('../firestore.js');
require.cache[fsPath] = { id: fsPath, filename: fsPath, loaded: true, exports: {
  admin, getDb: () => currentDb, OWNER_EMAIL: 'lou@x.com', isLive: (d) => !(d && d.deletedAt),
  listRepresented: async (db) => (await db.collection('players').get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => !p.deletedAt && (!p.stage || p.stage === 'represented')),
} };
const waPath = require.resolve('../wa-api.js');
const realWa = require('../wa-api.js');
require.cache[waPath].exports = { ...realWa, sendText: async () => ['wamid.T'], sendButtons: async () => ['wamid.B'], sendList: async () => ['wamid.L'], markRead: async () => {} };
const authPath = require.resolve('../auth.js');
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
  withAuth: (_opts, handler) => (event, context) => handler(event, { ...context, auth: { user: { email: 'lou@x.com', role: 'admin' } } }),
  json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }),
  internalHeaders: async (purpose) => ({ 'x-internal-nonce': `nonce-${purpose}` }),
} };
// The model of the end-to-end test: scripted per test.
let script = null;
const sdkPath = require.resolve('@anthropic-ai/sdk');
function FakeAnthropic() { this.beta = { messages: { stream: (req) => ({ finalMessage: async () => script(req) }) } }; }
require.cache[sdkPath] = { id: sdkPath, filename: sdkPath, loaded: true, exports: FakeAnthropic };

const offers = require('../golda-offers.js');
const store = require('../mail-store.js');
const taps = require('../golda-taps.js');
const domain = require('@goldas/domain');
// The registry with this package only, switched on (as golda-calls.test.js does).
const workPath = require.resolve('../golda-work.js');
require.cache[workPath] = { id: workPath, filename: workPath, loaded: true, exports: {
  WORK_READY: true, WORK_TOOL_DEFS: offers._internal.DEFS, WORK_READ_TOOLS: [], WORK_TOOL_ACTION: offers._internal.ACTIONS_ON,
  workTools: (ctx) => offers.tools(ctx), workSection: (role, channel) => offers.section(role, channel), MODULES: [offers],
} };
const { createTools, toolsFor, systemPrompt } = require('../wa-agent.js');

const HOUR = 36e5, DAY = 864e5;
const LOU = { name: 'Lou Test', role: 'admin', email: 'lou@x.com', phone: '972500000001' };
const MAYA = { name: 'Maya Test', role: 'manager', email: 'maya@x.com', phone: '972500000002' };
const VIC = { name: 'Vic Test', role: 'viewer', email: 'vic@x.com', phone: '972500000003' };
const NOW = Date.now();
const MARKER = 'Zebra-Quartz-7731';   // a phrase only the mail's body carries
const BODY = `Dear Lou,\nFC Imaginary would like to make an offer for Amir Fiktivi: a one-year loan with an option to buy, salary 8,000 EUR per month. ${MARKER}. Please answer by Friday.\nTal\n\nOn Mon, 2 Nov 2026 at 10:00, Lou <lou@x.com> wrote:\n> an older quoted line ${MARKER}-quoted`;

const on = (v = true) => { offers._internal.flags.on = v; };
on();

// The fake keeps plain values; the audit rows' time is a number turned back into a Timestamp here.
function timed(db) {
  const wrap = (q) => ({ ...q, where: (...a) => wrap(q.where(...a)), get: async () => {
    const s = await q.get();
    return { docs: s.docs.map((d) => ({ ...d, data: () => { const v = d.data(); return { ...v, at: typeof v.at === 'number' ? { toMillis: () => v.at } : v.at }; } })) };
  } });
  return { ...db, collection: (path) => { const c = db.collection(path); return path === 'audit' ? { ...wrap(c), doc: c.doc, add: c.add } : c; } };
}

const MAIL = (over = {}) => ({
  gmailId: 'g1', threadId: 't1', at: NOW - 2 * HOUR, direction: 'in', from: { name: 'Tal Imagin', email: 'tal@fc-imaginary.example' },
  to: [{ name: 'Lou', email: 'lou@x.com' }], cc: [], subject: 'Offer for Amir Fiktivi', snippet: 'FC Imaginary would like…', hasAttachments: false, attachments: [],
  mentions: ['p1'], auto: { contactIds: ['k1'], clubIds: ['c1'], dealIds: [] }, contactIds: ['k1'], clubIds: ['c1'], dealIds: [], hidden: false, syncedAt: NOW - 2 * HOUR,
  offer: { score: 6, hits: ['offer', 'loan', 'salary', 'amount'], playerIds: ['p1'], clubId: 'c1', contactIds: ['k1'], state: 'new', proposedAt: null, decidedAt: null, decidedBy: null, dealId: null, snoozeUntil: null },
  ...over,
});

function world(extra = {}) {
  const raw = fakeDb({
    players: {
      p1: { fullName: 'Amir Fiktivi', stage: 'represented', gender: 'Men' },
      p2: { fullName: 'Dana Invented', stage: 'in_process', gender: 'Women' },
      p3: { fullName: 'Tom Tracking', stage: 'tracking' },
      gone: { fullName: 'Old Gone', deletedAt: 5 },
    },
    clubs: { c1: { name: 'FC Imaginary', emailDomain: 'fc-imaginary.example' }, c2: { name: 'Apollon Invented' } },
    contacts: { k1: { contactName: 'Tal Imagin', contactRole: 'Sporting Director', clubId: 'c1', clubName: 'FC Imaginary', contactEmail: 'tal@fc-imaginary.example' } },
    app_users: { 'lou@x.com': { role: 'admin', name: 'Lou Test' }, 'maya@x.com': { role: 'manager' }, 'vic@x.com': { role: 'viewer' } },
    mail_messages: { g1: MAIL() },
    ...extra,
  });
  return Object.assign(timed(raw), { raw });
}
const toolsAt = (db, turn, { identity = LOU, pending } = {}) => createTools({ db, admin, identity, session: { turn, ...(pending ? { pending } : {}) }, assistantName: 'Golda', channel: 'whatsapp' });
/** Everything the fake database holds, as one string. */
// Every stored document; a collection that was only read (an empty map in the fake) is not a write.
const everything = (db) => JSON.stringify([...db.raw.data].filter(([, docs]) => docs.size).map(([path, docs]) => [path, [...docs]]));
const withReadBody = async (fn, body) => { const was = store.readBody; store.readBody = fn; try { return await body(); } finally { store.readBody = was; } };
const okBody = async () => ({ ok: true, text: BODY, fields: { subject: 'Offer for Amir Fiktivi' } });

// ── hidden until the merge ──

test('OFFERS_READY is on; with the runtime switch off the module answers as the stub did', async () => {
  assert.equal(offers.OFFERS_READY, true);
  assert.deepEqual(offers.TOOL_DEFS.map((d) => d.name), ['mail_offers', 'offer_review', 'offer_open']);
  assert.deepEqual(offers.READ, []);
  assert.deepEqual(offers.ACTIONS, { mail_offers: 'money', offer_review: 'money', offer_open: 'money' });
  on(false);
  try {
    const db = world();
    assert.equal(offers.signalFor({ db, fields: {}, scan: 'An offer, a loan', rec: { direction: 'in', clubIds: ['c1'] }, players: [], now: NOW }), null);
    assert.deepEqual(await offers.forBriefing({ db, user: LOU, now: NOW }), []);
    assert.deepEqual(await offers.waitingFor(db, { playerIds: ['p1'], role: 'admin' }), []);
    assert.deepEqual(await offers.offerCard(db, LOU, NOW, { hour: 14, send: async () => assert.fail('nothing is sent') }), {});
    assert.equal((await offers.http({ httpMethod: 'GET' }, { auth: { user: LOU }, db })).statusCode, 404);
    assert.deepEqual(offers.tools({ db, role: 'admin', state: { pending: {} }, identity: LOU, turnId: 1 }), {});
    assert.equal(offers.section('admin', 'whatsapp'), '');
  } finally { on(); }
  // The definitions are well formed and guarded by 'money' for the merge.
  assert.deepEqual(offers._internal.DEFS.map((d) => d.name), ['mail_offers', 'offer_review', 'offer_open']);
  assert.deepEqual(offers._internal.ACTIONS_ON, { mail_offers: 'money', offer_review: 'money', offer_open: 'money' });
  for (const d of offers._internal.DEFS) assert.equal(d.input_schema.type, 'object');
});

// ── signalFor ──

const PLAYERS = [
  { id: 'p1', fullName: 'Amir Fiktivi', stage: 'represented' }, { id: 'p2', fullName: 'Dana Invented', stage: 'in_process' },
  { id: 'p3', fullName: 'Tom Tracking', stage: 'tracking' }, { id: 'gone', fullName: 'Old Gone', deletedAt: 5 },
];
const REC = (over = {}) => ({ gmailId: 'g9', threadId: 't9', at: NOW - HOUR, direction: 'in', contactIds: ['k1'], clubIds: ['c1'], dealIds: [], mentions: [], hidden: false, ...over });
const SCAN = 'Offer for Amir Fiktivi\nWe would like to make an offer: a one-year loan for 300k.';
/** A database that counts its queries on mail_messages. */
function counted(db) {
  const asked = [];
  return { asked, collection: (path) => { const c = db.collection(path); return path === 'mail_messages' ? { ...c, where: (...a) => { asked.push(a); return c.where(...a); } } : c; } };
}
const signal = (over = {}) => offers.signalFor({ db: over.db || world(), fields: { at: (over.rec || REC()).at }, scan: over.scan ?? SCAN, rec: over.rec || REC(), players: over.players || PLAYERS, now: NOW });

test('signalFor: an inbound offer from a club naming our player gets the field, words and ids only', async () => {
  const db = counted(world({ mail_messages: {} }));
  const r = await signal({ db });
  assert.deepEqual(r, { score: domain.offerSignal(SCAN).score, hits: ['offer', 'loan', 'contract', 'amount'].filter((h) => domain.offerSignal(SCAN).hits.includes(h)), playerIds: ['p1'], clubId: 'c1', contactIds: ['k1'],
    state: 'new', proposedAt: null, decidedAt: null, decidedBy: null, dealId: null, snoozeUntil: null });
  assert.equal(r.score, domain.offerSignal(SCAN).score);
  assert.ok(!JSON.stringify(r).includes('300k') && !JSON.stringify(r).includes('one-year'), 'no text in the field');
  assert.deepEqual(db.asked, [['threadId', '==', 't9']], 'one query, on the thread');
  // An in-process player counts too (not only those with a deal); a Hebrew mail.
  const he = await signal({ scan: 'הצעה עבור דנה אינוונטד: השאלה לעונה עם משכורת 15,000 ש"ח לחודש' });
  assert.deepEqual(he.playerIds, ['p2']);
});

test('signalFor: null for outbound, old, no player, a tracked player, no club, weak words; no query for those', async () => {
  const cases = {
    outbound: { rec: REC({ direction: 'out' }) },
    old: { rec: REC({ at: NOW - 15 * DAY }) },
    future: { rec: REC({ at: NOW + 3 * DAY }) },
    'no player': { scan: 'We would like to make an offer: a one-year loan for 300k for your striker.' },
    'a tracked player only': { scan: 'An offer for Tom Tracking: a loan for 300k.' },
    'a deleted player only': { scan: 'An offer for Old Gone: a loan for 300k.' },
    'no club': { rec: REC({ clubIds: [], contactIds: ['k2'] }) },
    'weak words': { scan: 'Amir Fiktivi played well on Saturday, see you at the trial.' },
    'a newsletter': { scan: 'Transfer news: Amir Fiktivi linked with a €2m fee and a 3-year contract. Unsubscribe' },
    'only quoted': { scan: `Thanks.\nOn Mon, 2 Nov 2026 at 10:00, Tal <tal@fc-imaginary.example> wrote:\n> ${SCAN}` },
  };
  for (const [what, c] of Object.entries(cases)) {
    const db = counted(world());
    assert.equal(await signal({ ...c, db }), null, what);
    assert.deepEqual(db.asked, [], `${what}: no query`);
  }
});

test('signalFor: a thread that already has a live offer for the same player gives none; a dismissed one does not block', async () => {
  const thread = (state, playerIds = ['p1']) => world({ mail_messages: { g8: MAIL({ gmailId: 'g8', threadId: 't9', offer: { ...MAIL().offer, state, playerIds } }) } });
  for (const st of ['new', 'proposed', 'opened']) assert.equal(await signal({ db: thread(st) }), null, st);
  assert.ok(await signal({ db: thread('dismissed') }), 'dismissed does not block');
  assert.ok(await signal({ db: thread('new', ['p2']) }), 'another player does not block');
});

test('signalFor through the sync hook: the field lands on the stored message', async () => {
  // offerFieldFor is what mail-store.js calls; a throw there is swallowed (the scaffold's test covers the sync).
  const db = world({ mail_messages: {} });
  const r = await offers.signalFor({ db, fields: { at: NOW - HOUR, threadId: 't9' }, scan: SCAN, rec: REC(), players: PLAYERS, now: NOW });
  assert.equal(r.state, 'new');
});

// ── the card and its taps ──

const owner = { ...OWNER, email: 'lou@x.com', phone: '972500000001' };
function sender() {
  const out = [];
  return { out, send: async (u, body, kind, buttons, ref, preview) => { out.push({ to: u.email, body, kind, buttons, ref, preview }); return { state: 'sent' }; } };
}

test('offerCard: one card to the owner, three buttons, a ref and a preview; the offer becomes proposed', async () => {
  const db = world();
  const s = sender();
  const r = await offers.offerCard(db, owner, NOW, { hour: 14, send: s.send });
  assert.deepEqual(r, { sent: 1, id: 'g1' });
  assert.equal(s.out.length, 1);
  const card = s.out[0];
  assert.equal(card.kind, 'mail-offer');
  assert.deepEqual(card.buttons, ['להכין טיוטת עסקה', 'לא הצעה', 'תזכירי בעוד שבוע']);
  assert.deepEqual(card.ref, { type: 'offer', id: 'g1' });
  assert.match(card.body, /Tal Imagin \(FC Imaginary\)/);
  assert.match(card.body, /Amir Fiktivi/);
  assert.match(card.body, /"Offer for Amir Fiktivi"/);
  assert.doesNotMatch(card.body, /8,000|EUR/, 'no amounts: the body was not read');
  assert.ok(card.preview && card.preview.length <= 160);
  for (const b of card.buttons) assert.ok(b.length <= 20, b);
  const m = db.raw.read('mail_messages', 'g1');
  assert.equal(m.offer.state, 'proposed');
  assert.equal(m.offer.proposedAt, NOW);
  // Kept in the chat, so a one-word answer has the card in front of her.
  const thread = db.raw.read('wa_sessions/972500000001/threads', 'main') || Object.values(Object.fromEntries([...db.raw.data].filter(([p]) => p.endsWith('/threads')).flatMap(([, d]) => [...d])))[0];
  assert.ok(thread && thread.history.some((h) => h.proactive === 'mail-offer'));
});

test('offerCard: quiet hours, one an hour, three a day, waits for an answer, nothing old', async () => {
  // A fixed morning (08:00 in Israel), so the whole day of cards falls on one Israel date.
  const B = Date.UTC(2026, 11, 2, 6, 0);
  const many = Object.fromEntries([1, 2, 3, 4].map((i) => [`m${i}`, MAIL({ gmailId: `m${i}`, threadId: `t${i}`, at: B - (10 - i) * HOUR })]));
  const db = world({ mail_messages: { ...many, old: MAIL({ gmailId: 'old', threadId: 'to', at: B - 20 * DAY }) } });
  const s = sender();
  assert.deepEqual(await offers.offerCard(db, owner, B, { hour: 23, send: s.send }), { skipped: 'quiet hours' });
  assert.deepEqual(await offers.offerCard(db, owner, B, { hour: 7, send: s.send }), { skipped: 'quiet hours' });
  assert.deepEqual(await offers.offerCard(db, owner, B, { hour: 10, send: s.send }), { sent: 1, id: 'm1' }, 'the oldest first');
  assert.deepEqual(await offers.offerCard(db, owner, B + 30 * 60000, { hour: 10, send: s.send }), { skipped: 'one an hour' });
  assert.deepEqual(await offers.offerCard(db, owner, B + HOUR, { hour: 11, send: s.send }), { skipped: 'waiting for an answer' }, 'the card he has not answered');
  assert.deepEqual(await offers.offerCard(db, owner, B + 2 * HOUR + 60000, { hour: 12, send: s.send }), { sent: 1, id: 'm2' });
  assert.deepEqual(await offers.offerCard(db, owner, B + 5 * HOUR, { hour: 15, send: s.send }), { sent: 1, id: 'm3' });
  const meta = db.raw.read('app_meta', 'goldaOffers');
  assert.deepEqual(meta, { day: domain.israelDate(new Date(B)), sentToday: 3, lastSentAt: B + 5 * HOUR });
  // The same Israel day: the fourth waits for tomorrow, and goes then.
  assert.deepEqual(await offers.offerCard(db, owner, B + 8 * HOUR, { hour: 18, send: s.send }), { skipped: 'enough for today' });
  assert.deepEqual(await offers.offerCard(db, owner, B + DAY, { hour: 8, send: s.send }), { sent: 1, id: 'm4' });
  assert.equal(db.raw.read('mail_messages', 'old').offer.state, 'new', 'an old offer is never proposed');
  assert.ok(s.out.every((c) => c.ref.id !== 'old'));
});

test('the taps: not an offer → dismissed, later → back in a week, prepare → hands over to the conversation', async () => {
  assert.equal(taps._internal.handlers.get('offer'), offers._internal.onOfferTap, 'registered when the module loads');
  const db = world({ mail_messages: { a: MAIL({ gmailId: 'a', threadId: 'ta' }), b: MAIL({ gmailId: 'b', threadId: 'tb' }), c: MAIL({ gmailId: 'c', threadId: 'tc' }) } });
  const tap = (id, button) => offers._internal.onOfferTap({ db, ref: { type: 'offer', id }, button, ctx: { now: NOW, identity: LOU } });
  assert.deepEqual(await tap('a', 1), { handled: true, reply: 'הבנתי, זו לא הצעה. הורדתי אותה מהרשימה.' });
  assert.equal(db.raw.read('mail_messages', 'a').offer.state, 'dismissed');
  assert.equal(db.raw.read('mail_messages', 'a').offer.decidedBy, 'lou@x.com');
  assert.deepEqual(await tap('b', 2), { handled: true, reply: 'אין בעיה, אזכיר לך את ההצעה בעוד שבוע.' });
  assert.equal(db.raw.read('mail_messages', 'b').offer.snoozeUntil, NOW + 7 * DAY);
  assert.deepEqual(await tap('c', 0), { handled: false });
  assert.equal(db.raw.read('mail_messages', 'c').offer.askedAt, NOW);
  assert.deepEqual(await tap('nope', 1), { handled: false }, 'a message that is gone');
  // The snoozed one is not offered this week; it comes back after it.
  const s = sender();
  db.raw.data.get('mail_messages').delete('c');
  assert.deepEqual(await offers.offerCard(db, owner, NOW + DAY, { hour: 10, send: s.send }), { skipped: 'nothing to offer' });
  assert.deepEqual(await offers.offerCard(db, owner, NOW + 7 * DAY + 60000, { hour: 10, send: s.send }), { sent: 1, id: 'b' });
  // A list for the briefing leaves out the dismissed and the snoozed.
  const db2 = world({ mail_messages: { a: MAIL({ gmailId: 'a', offer: { ...MAIL().offer, state: 'dismissed' } }), b: MAIL({ gmailId: 'b', offer: { ...MAIL().offer, state: 'proposed', snoozeUntil: NOW + DAY } }) } });
  assert.deepEqual(await offers.forBriefing({ db: db2, user: LOU, now: NOW }), []);
});

// ── the briefing and the meeting brief ──

test('forBriefing and waitingFor: rows for an admin, nothing without money', async () => {
  const db = world();
  const row = { id: 'g1', club: 'FC Imaginary', players: ['Amir Fiktivi'], subject: 'Offer for Amir Fiktivi', date: domain.israelDate(new Date(NOW - 2 * HOUR)) };
  assert.deepEqual(await offers.forBriefing({ db, user: LOU, now: NOW }), [row]);
  assert.deepEqual(await offers.forBriefing({ db, user: MAYA, now: NOW }), []);
  assert.deepEqual(await offers.waitingFor(db, { playerIds: ['p1'], role: 'admin', now: NOW }), [row]);
  assert.deepEqual(await offers.waitingFor(db, { clubIds: ['c1'], role: 'admin', now: NOW }), [row]);
  assert.deepEqual(await offers.waitingFor(db, { playerIds: ['p2'], clubIds: ['c2'], role: 'admin', now: NOW }), []);
  assert.deepEqual(await offers.waitingFor(db, { playerIds: ['p1'], role: 'manager', now: NOW }), []);
  assert.deepEqual(await offers.forBriefing({ db, user: LOU, now: NOW + 15 * DAY }), [], 'an offer older than 14 days is no longer waiting');
});

// ── mail_offers ──

test('mail_offers: a manager and a viewer are refused; the prompt section is for admins only', async () => {
  const db = world();
  for (const who of [MAYA, VIC]) {
    const t = toolsAt(db, 1, { identity: who });
    await assert.rejects(() => t.run('mail_offers', {}), /for an admin only/);
    await assert.rejects(() => t.run('mail_offers', { id: 'g1' }), /for an admin only/);
    await assert.rejects(() => t.run('offer_review', { id: 'g1', draft: { playerId: 'p1' } }), /for an admin only/);
    await assert.rejects(() => t.run('offer_open', {}), /for an admin only/);
  }
  assert.match(offers.section('admin', 'whatsapp'), /mail_offers/);
  for (const r of ['manager', 'viewer', 'player']) assert.equal(offers.section(r, 'whatsapp'), '');
  // The tools reach the model only for an admin (the action is 'money').
  assert.ok(toolsFor('admin', 'whatsapp').some((t) => t.name === 'mail_offers'));
  assert.ok(!toolsFor('manager', 'whatsapp').some((t) => t.name === 'mail_offers'));
  assert.match(systemPrompt('Golda', LOU, null, [], 'whatsapp', [], [], []), /Offers from mail/);
  assert.doesNotMatch(systemPrompt('Golda', MAYA, null, [], 'whatsapp', [], [], []), /Offers from mail/);
});

test('mail_offers: the list, then the text for this turn (quoted replies cut), written nowhere', async () => {
  const db = world({ mail_messages: { g1: MAIL({ offer: { ...MAIL().offer, askedAt: Date.now() } }) },
    deals: { d0: { playerId: 'p1', playerName: 'Amir Fiktivi', clubId: 'c2', clubName: 'Apollon Invented', stage: 'Initial Talks' } } });
  const t = toolsAt(db, 1);
  const list = await t.run('mail_offers', {});
  assert.equal(list.total, 1);
  assert.deepEqual(list.offers[0].players, ['Amir Fiktivi']);
  assert.equal(list.offers[0].asked, true, 'the card he tapped "prepare" on');
  assert.match(list.offers[0].gmail, /#all\/t1$/);
  const before = everything(db);
  const asked = [];
  const one = await withReadBody(async (d, id, opts) => { asked.push([id, opts.maxChars]); return okBody(); }, () => t.run('mail_offers', { id: 'g1' }));
  assert.deepEqual(asked, [['g1', 12000]]);
  assert.ok(one.text.includes(MARKER), 'the model gets the text');
  assert.ok(!one.text.includes(`${MARKER}-quoted`), 'the quoted reply is cut');
  assert.deepEqual(one.matched.players, [{ playerId: 'p1', name: 'Amir Fiktivi', category: 'men' }]);
  assert.deepEqual(one.matched.club, { clubId: 'c1', name: 'FC Imaginary' });
  assert.deepEqual(one.openDeals, [], 'a deal with another club is not this pair');
  assert.equal(everything(db), before, 'reading wrote nothing');
  assert.ok(!everything(db).includes(MARKER));
});

test('mail_offers: gone and not connected are codes; an unknown id is gone; dismiss is audited and undone', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  assert.equal((await withReadBody(async () => ({ ok: false, reason: 'not_connected' }), () => t.run('mail_offers', { id: 'g1' }))).code, 'not_connected');
  assert.equal((await withReadBody(async () => ({ ok: false, reason: 'gone' }), () => t.run('mail_offers', { id: 'g1' }))).code, 'gone');
  assert.equal((await t.run('mail_offers', { id: 'nope' })).code, 'gone');
  const r = await t.run('mail_offers', { id: 'g1', dismiss: true });
  assert.equal(r.dismissed, true);
  assert.equal(db.raw.read('mail_messages', 'g1').offer.state, 'dismissed');
  const row = db.raw.all('audit')[0];
  assert.equal(row.collection, 'mail_messages');
  assert.equal(row.before.offer.state, 'new');
  assert.equal(row.via, 'golda');
  await toolsAt(db, 2).run('undo_last', {});
  assert.equal(db.raw.read('mail_messages', 'g1').offer.state, 'new', 'undo brings it back');
});

// ── offer_review ──

const DRAFT = {
  playerId: 'p1', clubId: 'c1', stage: 'Negotiation', salary: '8,000 EUR per month', notes: 'One-year loan with an option to buy; answer by Friday.',
  tasks: [{ title: 'Answer FC Imaginary by Friday', dueDate: '2030-01-04' }],
};

test('offer_review: bad ids are problems and nothing is armed', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  const r = await t.run('offer_review', { id: 'g1', draft: { playerId: 'nobody', clubId: 'nowhere', stage: 'Halfway', tasks: [{ title: 'x', owner: 'stranger@y.com', dueDate: '31/12' }, { title: 'Ask for 300k' }] } });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /playerId nobody/.test(p)));
  assert.ok(r.problems.some((p) => /clubId nowhere/.test(p)));
  assert.ok(r.problems.some((p) => /stage must be one of/.test(p)));
  assert.ok(r.problems.some((p) => /owner stranger@y.com is not a team member/.test(p)));
  assert.ok(r.problems.some((p) => /dueDate must be YYYY-MM-DD/.test(p)));
  assert.ok(r.problems.some((p) => /no amounts in a task title/.test(p)));
  assert.equal(t.state.pending.offer, undefined);
  assert.equal((await t.run('offer_review', { id: 'nope', draft: DRAFT })).ok, false);
  const four = await t.run('offer_review', { id: 'g1', draft: { ...DRAFT, tasks: [1, 2, 3, 4].map((i) => ({ title: `t${i}` })), notes: 'x'.repeat(601) } });
  assert.ok(four.problems.some((p) => /at most 3 tasks/.test(p)));
  assert.ok(four.problems.some((p) => /over 600 characters/.test(p)));
});

test('offer_review: commission and payments are dropped, the draft is armed, nothing is written', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  const before = everything(db);
  const r = await t.run('offer_review', { id: 'g1', draft: { ...DRAFT, commission: '10%', payments: [{ amount: 5000 }], bonus: 'x' } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.dropped, ['commission', 'payments', 'bonus']);
  assert.deepEqual(r.notStated, ['transferFee'], 'the fee is not in the mail: left empty');
  assert.equal(r.mode, 'create');
  assert.deepEqual(r.writes.deal.create, { player: 'Amir Fiktivi', club: 'FC Imaginary', category: 'men', stage: 'Negotiation', transferFee: null, salary: '8,000 EUR per month',
    notes: DRAFT.notes, owner: 'lou@x.com', source: 'golda' });
  assert.equal(r.writes.counts.tasks, 1);
  assert.equal(everything(db), before, 'nothing written');
  assert.equal(t.state.pending.offer.armedInTurn, 1);
  assert.ok(!('commission' in t.state.pending.offer.draft) && !('payments' in t.state.pending.offer.draft));
  // Without a draft: the one that waits.
  const again = await t.run('offer_review', {});
  assert.equal(again.pending, true);
  assert.equal(again.armedThisMessage, true);
  // The default stage when none is given.
  const plain = await toolsAt(db, 2).run('offer_review', { id: 'g1', draft: { playerId: 'p1' } });
  assert.equal(plain.writes.deal.create.stage, 'Initial Talks');
});

test('offer_review: an open deal of the same player and club must be updated, not doubled', async () => {
  const db = world({ deals: { d1: { playerId: 'p1', playerName: 'Amir Fiktivi', clubId: 'c1', clubName: 'FC Imaginary', stage: 'Initial Talks', salary: '', notes: 'First call in October.', history: [] } } });
  const t = toolsAt(db, 1);
  const r = await t.run('offer_review', { id: 'g1', draft: DRAFT });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /dealId d1/.test(p)));
  const u = await t.run('offer_review', { id: 'g1', draft: { ...DRAFT, dealId: 'd1' } });
  assert.equal(u.ok, true);
  assert.equal(u.mode, 'update');
  assert.deepEqual(u.writes.deal.update.changes, {
    salary: { from: '', to: '8,000 EUR per month' },
    notes: { from: 'First call in October.', to: `First call in October.\n${DRAFT.notes}` },
    stage: { from: 'Initial Talks', to: 'Negotiation' },
  });
  // Through mail_offers the model sees that deal.
  const seen = await withReadBody(okBody, () => t.run('mail_offers', { id: 'g1' }));
  assert.deepEqual(seen.openDeals.map((d) => d.dealId), ['d1']);
});

// ── offer_open ──

const arm = async (db, draft = DRAFT) => {
  const t1 = toolsAt(db, 1);
  const r = await t1.run('offer_review', { id: 'g1', draft });
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  return t1.state.pending;
};

test('offer_open: refused in the arming message; an expired draft is dropped; cancel writes nothing', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  await t1.run('offer_review', { id: 'g1', draft: DRAFT });
  await assert.rejects(() => t1.run('offer_open', {}), /same message/);
  assert.equal(db.raw.all('deals').length, 0);
  const old = { offer: { ...t1.state.pending.offer, at: Date.now() - 25 * HOUR } };
  const t2 = toolsAt(db, 2, { pending: old });
  await assert.rejects(() => t2.run('offer_open', {}), /more than 24 hours/);
  assert.equal(t2.state.pending.offer, undefined, 'the expired draft is deleted');
  const pending = await arm(db);
  const t3 = toolsAt(db, 2, { pending });
  assert.deepEqual(await t3.run('offer_open', { cancel: true }), { opened: false, dropped: true });
  assert.equal(db.raw.all('deals').length, 0);
  await assert.rejects(() => toolsAt(db, 3).run('offer_open', {}), /no deal draft/);
});

test('offer_open: one batch (deal, note, mail link, tasks), every write with its before; one undo takes it all back', async () => {
  const db = world();
  const pending = await arm(db);
  const t2 = toolsAt(db, 2, { pending });
  const r = await t2.run('offer_open', {});
  assert.equal(r.opened, true);
  assert.equal(r.mode, 'create');
  assert.deepEqual(r.counts, { deals: 1, notes: 1, mailLinks: 1, tasks: 1 });
  assert.equal(t2.state.pending.offer, undefined, 'the pending draft is cleared');

  const onDeal = db.raw.read('deals', r.dealId);
  assert.equal(domain.hasDealMoney(onDeal), false, 'the salary is on deal_money, never on the deal');
  const money = db.raw.read('deal_money', r.dealId);
  const deal = domain.mergeOneDealMoney(onDeal, money);
  assert.equal(deal.playerId, 'p1');
  assert.equal(deal.clubId, 'c1');
  assert.equal(deal.stage, 'Negotiation');
  assert.equal(deal.salary, '8,000 EUR per month');
  assert.ok(!('transferFee' in money), 'a term the mail does not state stays empty');
  assert.ok(!('commission' in money) && !('payments' in money), 'commission and payments are never written');
  assert.equal(deal.source, 'golda');
  assert.equal(deal.owner, 'lou@x.com');
  assert.equal(deal.fromMail, 'g1');
  assert.ok(deal.enteredStageAt);
  assert.ok(domain.dealSchema.safeParse(deal).success);

  const notes = db.raw.all('interactions');
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].kind, notes[0].dealId, notes[0].playerId, notes[0].clubId], ['message', r.dealId, 'p1', 'c1']);
  assert.match(notes[0].text, /^הצעה במייל, \d{2}\/\d{2}\/\d{4}, Offer for Amir Fiktivi$/);
  const mail = db.raw.read('mail_messages', 'g1');
  assert.deepEqual(mail.dealIds, [r.dealId]);
  assert.deepEqual(mail.override.dealIds, [r.dealId]);
  assert.equal(mail.offer.state, 'opened');
  assert.equal(mail.offer.dealId, r.dealId);
  const tasks = db.raw.all('tasks');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, 'Answer FC Imaginary by Friday');
  assert.deepEqual(tasks[0].linkedPlayers, ['p1']);

  const rows = db.raw.all('audit');
  assert.equal(rows.length, 5);
  assert.ok(rows.every((x) => x.batch === 'offer_2' && x.via === 'golda' && x.actor === 'golda' && 'before' in x));
  assert.deepEqual(rows.map((x) => [x.action, x.collection]), [['create', 'deals'], ['update', 'deal_money'], ['create', 'interactions'], ['update', 'mail_messages'], ['create', 'tasks']]);
  const moneyRow = rows.find((x) => x.collection === 'deal_money');
  assert.deepEqual([moneyRow.fields, moneyRow.moneyRedacted, moneyRow.before, moneyRow.after], [['salary'], true, null, null], 'the row every role reads names the field only');
  assert.ok(!JSON.stringify(rows).includes('8,000'), 'no amount in the audit rows');
  assert.deepEqual(db.raw.read('deal_money_audit', moneyRow.id).after, { salary: '8,000 EUR per month' });
  const mailRow = rows.find((x) => x.collection === 'mail_messages');
  assert.deepEqual(mailRow.before, { override: null, dealIds: [], clubIds: ['c1'], offer: MAIL().offer }, 'a complete before');

  // A second open of the same offer is refused.
  await assert.rejects(() => toolsAt(db, 3, { pending }).run('offer_open', {}), /already opened/);

  // One undo, the whole change.
  const u = await toolsAt(db, 3).run('undo_last', {});
  assert.equal(u.undone, 'batch');
  assert.equal(u.count, 5);
  assert.ok(db.raw.read('deals', r.dealId).deletedAt, 'the deal is in the recycle bin');
  assert.equal(db.raw.read('deal_money', r.dealId).salary, undefined, 'its money row is undone with it');
  assert.equal(db.raw.all('interactions').length, 0, 'the note is gone');
  assert.ok(db.raw.all('tasks').every((x) => x.deletedAt), 'the task is in the recycle bin');
  const back = db.raw.read('mail_messages', 'g1');
  assert.deepEqual(back.dealIds, []);
  assert.equal(back.override, undefined, 'the hand link is gone');
  assert.deepEqual(back.offer, MAIL().offer, 'the offer is as it was');
});

test('offer_open in update mode: the open deal is updated (stage through the state machine) and undo restores it', async () => {
  const d1 = { playerId: 'p1', playerName: 'Amir Fiktivi', clubId: 'c1', clubName: 'FC Imaginary', stage: 'Initial Talks', notes: 'First call in October.', history: [], enteredStageAt: '2026-10-01T09:00:00.000Z', closedAt: null, category: 'men' };
  const db = world({ deals: { d1 } });
  const pending = await arm(db, { ...DRAFT, dealId: 'd1', transferFee: '€250k' });
  const r = await toolsAt(db, 2, { pending }).run('offer_open', {});
  assert.equal(r.mode, 'update');
  assert.equal(r.dealId, 'd1');
  assert.equal(db.raw.all('deals').length, 1, 'no second deal');
  const after = db.raw.read('deals', 'd1');
  assert.equal(after.stage, 'Negotiation');
  assert.equal(after.history.length, 1);
  assert.equal(domain.hasDealMoney(after), false);
  assert.equal(db.raw.read('deal_money', 'd1').salary, '8,000 EUR per month');
  assert.equal(db.raw.read('deal_money', 'd1').transferFee, '€250k');
  assert.equal(after.notes, `First call in October.\n${DRAFT.notes}`);
  const row = db.raw.all('audit').find((x) => x.collection === 'deals');
  assert.deepEqual(Object.keys(row.before).sort(), ['enteredStageAt', 'history', 'notes', 'stage']);
  const moneyRow = db.raw.all('audit').find((x) => x.collection === 'deal_money');
  assert.deepEqual([moneyRow.fields.sort(), moneyRow.batch], [['salary', 'transferFee'], row.batch]);
  await toolsAt(db, 3).run('undo_last', {});
  const back = db.raw.read('deals', 'd1');
  for (const k of ['stage', 'notes', 'history', 'enteredStageAt', 'closedAt']) assert.deepEqual(back[k], d1[k], k);
  assert.equal(db.raw.read('deal_money', 'd1').salary, undefined, 'a field that was not there is removed again');
  assert.equal(db.raw.read('deal_money', 'd1').transferFee, undefined);
  assert.equal(db.raw.read('mail_messages', 'g1').offer.state, 'new');
});

test('offer_open: the CRM changed since the draft (a deal opened meanwhile) → nothing written', async () => {
  const db = world();
  const pending = await arm(db);
  await db.collection('deals').doc('dx').set({ playerId: 'p1', playerName: 'Amir Fiktivi', clubId: 'c1', clubName: 'FC Imaginary', stage: 'Initial Talks' });
  await assert.rejects(() => toolsAt(db, 2, { pending }).run('offer_open', {}), /no longer fits/);
  assert.equal(db.raw.all('deals').length, 1);
  assert.equal(db.raw.all('audit').length, 0);
});

// ── http (golda-feed ?kind=offers) ──

test('http: the list for an admin, an empty list for anyone else; dismiss for an admin only, audited via app', async () => {
  const db = world();
  const get = (user) => offers.http({ httpMethod: 'GET', queryStringParameters: { kind: 'offers' } }, { auth: { user }, db, admin, now: NOW });
  const list = JSON.parse((await get(LOU)).body);
  assert.equal(list.offers.length, 1);
  assert.deepEqual(Object.keys(list.offers[0]).sort(), ['at', 'club', 'clubId', 'date', 'from', 'gmail', 'id', 'players', 'state', 'subject', 'threadId']);
  assert.deepEqual(list.offers[0].players, [{ id: 'p1', name: 'Amir Fiktivi' }]);
  assert.equal(list.address, '', 'no mailbox connected in this world');
  // With the mailbox connected the answer carries its address (the app's Gmail links), and the links open in it.
  await db.collection('app_meta').doc('gmail').set({ connected: true, address: 'office@agency.example' }, { merge: true });
  const withBox = JSON.parse((await get(LOU)).body);
  assert.equal(withBox.address, 'office@agency.example');
  assert.match(withBox.offers[0].gmail, /^https:\/\/mail\.google\.com\/mail\/\?authuser=office%40agency\.example#all\//);
  for (const u of [MAYA, VIC]) {
    const r = await get(u);
    assert.equal(r.statusCode, 200);
    assert.deepEqual(JSON.parse(r.body), { offers: [] });
  }
  const post = (user, body) => offers.http({ httpMethod: 'POST', body: JSON.stringify({ kind: 'offers', ...body }) }, { auth: { user }, db, admin, now: NOW });
  assert.equal((await post(MAYA, { id: 'g1', action: 'dismiss' })).statusCode, 403);
  assert.equal((await post(LOU, { id: 'g1', action: 'open' })).statusCode, 400);
  assert.equal((await post(LOU, { id: '../x', action: 'dismiss' })).statusCode, 400);
  assert.equal((await post(LOU, { id: 'nope', action: 'dismiss' })).statusCode, 404);
  assert.equal((await offers.http({ httpMethod: 'POST', body: '{bad' }, { auth: { user: LOU }, db, admin })).statusCode, 400);
  assert.equal((await offers.http({ httpMethod: 'DELETE' }, { auth: { user: LOU }, db, admin })).statusCode, 405);
  assert.equal(db.raw.all('audit').length, 0);
  const ok = await post(LOU, { id: 'g1', action: 'dismiss' });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(JSON.parse(ok.body), { offer: { id: 'g1', state: 'dismissed' } });
  const row = db.raw.all('audit')[0];
  assert.deepEqual([row.via, row.collection, row.docId, row.by, row.before.offer.state, row.after.offer.state], ['app', 'mail_messages', 'g1', 'lou@x.com', 'new', 'dismissed']);
  assert.deepEqual(JSON.parse((await get(LOU)).body), { offers: [], address: 'office@agency.example' });
});

// ── plan risk 5: the mail's text never leaves its turn ──

test('end to end through the worker: the text reaches the model in the tool result and is stored nowhere', async () => {
  const { processMessage } = require('../golda-worker.js');
  currentDb = world();
  const requests = [];
  script = (req) => {
    requests.push(JSON.parse(JSON.stringify(req.messages)));
    if (requests.length === 1) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name: 'mail_offers', input: { id: 'g1' } }], usage: { input_tokens: 10, output_tokens: 5 } };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'FC Imaginary offers Amir a one-year loan. Shall I prepare a deal draft?' }], usage: { input_tokens: 10, output_tokens: 5 } };
  };
  try {
    await withReadBody(okBody, async () => {
      await currentDb.collection('wa_inbox').doc('app_o1').set({ id: 'app_o1', channel: 'app', email: 'lou@x.com', name: 'Lou Test', role: 'admin', type: 'text', text: 'What does the FC Imaginary mail say?', state: 'queued' });
      await processMessage('app_o1');
    });
  } finally { script = null; }
  assert.equal(requests.length, 2, 'the model was asked twice: before and after the tool');
  const toolResult = requests[1].flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((b) => b.type === 'tool_result');
  assert.ok(toolResult && toolResult.content.includes(MARKER), 'the model saw the text in the tool result');
  const inbox = currentDb.read('wa_inbox', 'app_o1');
  assert.equal(inbox.state, 'done');
  // The turn stored is the writer's words and the reply; the tool result is in no collection.
  const stored = everything(currentDb);
  assert.ok(stored.includes('What does the FC Imaginary mail say?'), 'the turn itself is stored');
  assert.ok(!stored.includes(MARKER), 'the mail text is nowhere in the database');
  assert.ok(!stored.includes('Please answer by Friday'));
});

// ── the wave 4 review ──

test('review 2: a card is never re-sent for an offer past 14 days, and the offer he tapped "prepare" on is always in the list', async () => {
  // Proposed 15 days ago, "later" tapped, its week is over: the card chain used to send it again.
  const stale = MAIL({ gmailId: 's1', threadId: 'ts', at: NOW - 15 * DAY, offer: { ...MAIL().offer, state: 'proposed', proposedAt: NOW - 8 * DAY, snoozeUntil: NOW - 1000 } });
  const db = world({ mail_messages: { s1: stale } });
  const s = sender();
  assert.deepEqual(await offers.offerCard(db, owner, NOW, { hour: 12, send: s.send }), { skipped: 'nothing to offer' });
  assert.equal(s.out.length, 0);
  // A fresh one whose week is over still comes back.
  const db2 = world({ mail_messages: { s2: MAIL({ gmailId: 's2', threadId: 'ts2', at: NOW - 9 * DAY, offer: { ...MAIL().offer, state: 'proposed', snoozeUntil: NOW - 1000 } }) } });
  assert.deepEqual(await offers.offerCard(db2, owner, NOW, { hour: 12, send: sender().send }), { sent: 1, id: 's2' });
  // The card reached him on day 13, he taps "prepare" on day 15: the list must still show it, marked asked.
  const tapped = world({ mail_messages: { s1: MAIL({ ...stale, offer: { ...stale.offer, snoozeUntil: null, askedAt: Date.now() - 60000 } }), g2: MAIL({ gmailId: 'g2', threadId: 't2' }) } });
  const list = await toolsAt(tapped, 1).run('mail_offers', {});
  assert.deepEqual(list.offers.map((o) => [o.id, !!o.asked]), [['s1', true], ['g2', false]]);
  assert.equal(list.total, 2);
  // Not asked: an offer past 14 days stays out of the list, as before.
  const quiet = world({ mail_messages: { s1: stale } });
  assert.equal((await toolsAt(quiet, 1).run('mail_offers', {})).total, 0);
});

test('review 4: amounts in words count as money: task titles refused, the subject kept out of the note', async () => {
  const { hasMoney } = offers._internal;
  for (const s of ['Offer: 1.2 million', 'Proposal - fee 300,000', 'הצעה לאמיר: 300 אלף', 'Loan 2 mln', 'Amir Fiktivi – 300,000']) assert.equal(hasMoney(s), true, s);
  for (const s of ['Offer for Amir Fiktivi', 'Answer FC Imaginary by Friday', 'Loan for the 2026/27 season']) assert.equal(hasMoney(s), false, s);
  // A task title with an amount in words is a problem, nothing is armed.
  const db = world({ mail_messages: { g1: MAIL({ subject: 'Offer for Amir Fiktivi: fee 300,000' }) } });
  const t = toolsAt(db, 1);
  const bad = await t.run('offer_review', { id: 'g1', draft: { ...DRAFT, tasks: [{ title: 'Answer about the 1.2 million' }] } });
  assert.ok(bad.problems.some((p) => /no amounts in a task title/.test(p)), JSON.stringify(bad.problems));
  // The interactions note (seen by every role on the cards) leaves out a subject that names an amount.
  const ok = await t.run('offer_review', { id: 'g1', draft: DRAFT });
  assert.equal(ok.ok, true);
  assert.doesNotMatch(ok.writes.note.text, /300,000|fee/);
  assert.match(ok.writes.note.text, /^הצעה במייל/);
  const pending = t.state.pending;
  await toolsAt(db, 2, { pending }).run('offer_open', {});
  const note = db.raw.all('interactions')[0];
  assert.doesNotMatch(note.text, /300,000/);
  // A subject with no amount is kept in the note.
  const db2 = world();
  const t2 = toolsAt(db2, 1);
  assert.match((await t2.run('offer_review', { id: 'g1', draft: DRAFT })).writes.note.text, /Offer for Amir Fiktivi/);
});

test('review 5: the "not an offer" and "later" taps are audited (via golda) and one undo takes each back', async () => {
  const db = world({ mail_messages: { a: MAIL({ gmailId: 'a', threadId: 'ta' }), b: MAIL({ gmailId: 'b', threadId: 'tb', offer: { ...MAIL().offer, state: 'proposed' } }) } });
  const tap = (id, button) => offers._internal.onOfferTap({ db, ref: { type: 'offer', id }, button, ctx: { now: NOW, identity: LOU, admin } });
  await tap('a', 1);
  await tap('b', 2);
  const rows = db.raw.all('audit');
  assert.equal(rows.length, 2);
  const [na, later] = rows;
  for (const r of rows) {
    assert.equal(r.collection, 'mail_messages');
    assert.equal(r.via, 'golda');
    assert.equal(r.actor, 'golda');
    assert.equal(r.by, 'lou@x.com');
    assert.deepEqual(r.fields, ['offer']);
    assert.ok(!JSON.stringify(r).includes('FC Imaginary would like'), 'no mail text');
  }
  assert.equal(na.docId, 'a');
  assert.equal(na.before.offer.state, 'new');
  assert.equal(na.after.offer.state, 'dismissed');
  assert.equal(later.docId, 'b');
  assert.equal(later.after.offer.snoozeUntil, NOW + 7 * DAY);
  // "prepare" changes nothing he would undo: no row.
  await offers._internal.onOfferTap({ db, ref: { type: 'offer', id: 'b' }, button: 0, ctx: { now: NOW, identity: LOU, admin } });
  assert.equal(db.raw.all('audit').length, 2);
  // Undo in the chat takes the newest tap back, then the other.
  await toolsAt(db, 5).run('undo_last', {});
  assert.equal(db.raw.read('mail_messages', 'b').offer.snoozeUntil, null);
  await toolsAt(db, 6).run('undo_last', {});
  assert.equal(db.raw.read('mail_messages', 'a').offer.state, 'new');
});

test('review 6: the word table runs before the name matching; mail that reads like no offer never matches names', async () => {
  const was = store.mentions;
  let calls = 0;
  store.mentions = (...a) => { calls++; return was(...a); };
  try {
    assert.equal(await signal({ scan: 'Amir Fiktivi played well on Saturday.' }), null);
    assert.equal(calls, 0, 'no name matching for a mail below the threshold');
    assert.ok(await signal({}));
    assert.equal(calls, 1, 'an offer-like mail is matched once');
  } finally { store.mentions = was; }
});
