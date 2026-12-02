// The weekly data cleanup (lib/golda-cleanup.js): what each check finds and
// what it leaves alone, the weekly scan at night, the card's limits (one a
// day, five a week, never at night, never on top of an unanswered question,
// never a muted kind), and the three taps: a fix is checked again, written
// through Golda's own update tool with its audit row, and "בטל" takes it back;
// nothing is ever deleted; only the owner's tap counts. In-memory Firestore,
// no network.
const test = require('node:test');
const assert = require('node:assert/strict');
delete process.env.ANTHROPIC_API_KEY;
globalThis.fetch = async () => { throw new Error('a test may not call the network'); };
const { fakeDb, stubFirestore, OWNER, MANAGER } = require('./fake-firestore.js');

let DB = null;
const admin = stubFirestore(() => DB);
const cleanup = require('../golda-cleanup.js');
const taps = require('../golda-taps.js');
const { createTools } = require('../wa-agent.js');

const { scanCleanup, runCleanupScan, offerCleanup, buildCleanupCard, weekOf } = cleanup;
const { FIX, KEEP, MUTE } = cleanup._internal;
const H = 3600000, DAY = 24 * H;
const TODAY = '2026-12-02';                              // a Wednesday
const NOW = new Date('2026-12-02T09:00:00Z');            // 11:00 in Israel
const SUNDAY_NIGHT = new Date('2026-11-29T01:00:00Z');   // 03:00 in Israel, the week's first night
const owner = { ...OWNER, phone: OWNER.whatsapp };
const THREAD = `wa_sessions/${OWNER.whatsapp}/threads`;
const LOU = { email: OWNER.email, name: OWNER.name, role: 'admin', phone: OWNER.whatsapp };
const DANI = { email: MANAGER.email, name: MANAGER.name, role: 'manager', phone: MANAGER.whatsapp };

const byId = (list) => Object.fromEntries(list.map(({ id, ...rest }) => [id, rest]));
// One of every kind, plus records that look close but are fine.
const DATA = () => ({
  players: [
    { id: 'ended', fullName: 'דנה כהן', gender: 'Women', stage: 'represented', contractStatus: 'Under Contract', currentClub: 'מכבי כפר סבא', contractEnd: '2026-06-30' },
    { id: 'noclub', fullName: 'יואב לוי', stage: 'represented', contractStatus: 'Loan', currentClub: '' },
    { id: 'freeclub', fullName: 'עומר דוד', stage: 'represented', contractStatus: 'Free', currentClub: 'הפועל חדרה' },
    { id: 'future', fullName: 'נועה בר', gender: 'Women', stage: 'represented', contractStatus: 'Free', dob: '2030-01-01' },
    { id: 'order', fullName: 'רון גל', stage: 'represented', contractStatus: 'Under Contract', currentClub: 'בני יהודה', contractStart: '2027-07-01', contractEnd: '2027-06-30' },
    { id: 'repr', fullName: 'איתי שם', stage: 'represented', contractStatus: 'Under Contract', currentClub: 'הפועל עפולה', contractEnd: '2028-06-30', reprEnd: '2026-01-31' },
    { id: 'twinA', fullName: 'מאיה רז', gender: 'Women', stage: 'represented', contractStatus: 'Free', dob: '2004-03-03' },
    { id: 'twinB', fullName: 'מאיה  רז', gender: 'Women', stage: 'represented', contractStatus: 'Free', dob: '2004-03-03' },
    { id: 'fine', fullName: 'שחקן תקין', stage: 'represented', contractStatus: 'Under Contract', currentClub: 'מכבי נתניה', contractEnd: '2027-06-30', dob: '2001-01-01' },
    { id: 'tracked', fullName: 'שחקן במעקב', stage: 'tracking', contractStatus: 'Under Contract', currentClub: '', contractEnd: '2020-01-01' },
    { id: 'deleted', fullName: 'שחקן שנמחק', stage: 'represented', contractStatus: 'Under Contract', currentClub: '', deletedAt: '2026-01-01' },
  ],
  requirements: [
    { id: 'rold', clubName: 'הפועל חדרה', requiredPosition: 'ST', status: 'open', validUntil: '2026-11-01' },
    { id: 'rfilled', clubName: 'מכבי נתניה', status: 'filled', validUntil: '2026-01-01' },
    { id: 'rnew', clubName: 'בני יהודה', status: 'open', validUntil: '2027-01-01' },
  ],
  matches: [
    { id: 'mhalf', homeTeam: 'מכבי נתניה', awayTeam: 'בני יהודה', date: '2026-12-05', linkedPlayers: ['fine', 'deleted'] },
    { id: 'mnone', homeTeam: 'הפועל חדרה', awayTeam: 'מכבי יפו', date: '2026-12-06', linkedPlayers: ['ghost'] },
    { id: 'mok', homeTeam: 'א', awayTeam: 'ב', linkedPlayers: ['fine'] },
  ],
  contacts: [
    { id: 'gil1', contactName: 'גיל שמש', contactPhone: '050-7654321', clubName: 'הפועל חדרה', createdAt: 1000 },
    { id: 'gil2', contactName: 'גיל שמש', contactPhone: '+972 50 765 4321', createdAt: 2000 },
    { id: 'shir1', contactName: 'שירן', contactEmail: 'Shiran@club.co.il', createdAt: 5000 },
    { id: 'shir2', contactName: 'שירן', contactEmail: 'shiran@club.co.il ', createdAt: 3000 },
    { id: 'other', contactName: 'גיל שמש', contactPhone: '052-1111111', createdAt: 4000 },
    { id: 'linked', contactName: 'גיל שמש', contactPhone: '050-7654321', duplicateOf: 'gil1', createdAt: 6000 },
  ],
  deals: [
    { id: 'dgone', playerId: 'ghost', playerName: 'רוח', clubName: 'מכבי חיפה', stage: 'Negotiation' },
    { id: 'dsigned', playerId: 'ghost', playerName: 'רוח', clubName: 'מכבי חיפה', stage: 'Contract Signed' },
    { id: 'dok', playerId: 'fine', playerName: 'שחקן תקין', clubName: 'מכבי חיפה', stage: 'Initial Talks' },
  ],
});
const crmDb = (extra = {}) => {
  const d = DATA();
  return fakeDb({ players: byId(d.players), club_requirements: byId(d.requirements), matches: byId(d.matches), contacts: byId(d.contacts), deals: byId(d.deals), ...extra });
};
const sender = () => { const out = []; return { out, send: async (u, body, kind, buttons = [], ref = null) => { out.push({ to: u.email, body, kind, buttons, ref }); return { state: 'sent' }; } }; };
const ids = (found) => Object.fromEntries(found.map((f) => [f.id, f.kind]));
/** Every document of the CRM collections, to prove a step deleted nothing. */
const counts = (db) => Object.fromEntries(['players', 'club_requirements', 'matches', 'contacts', 'deals'].map((c) => [c, db.all(c).length]));

// ── what each check finds ─────────────────────────────────────────────────────

test('each check finds its case, on live represented records only, and leaves the fine ones alone', () => {
  const found = scanCleanup(DATA(), TODAY);
  assert.deepEqual(ids(found), {
    'contractEnded-ended': 'contractEnded', 'noClub-noclub': 'noClub', 'freeWithClub-freeclub': 'freeWithClub',
    'dobFuture-future': 'dobFuture', 'contractOrder-order': 'contractOrder', 'reprEnded-repr': 'reprEnded',
    'dupPlayer-twinA-twinB': 'dupPlayer', 'reqExpired-rold': 'reqExpired', 'matchOrphan-mhalf': 'matchOrphan', 'matchOrphan-mnone': 'matchOrphan',
    'dupContact-gil1-gil2': 'dupContact', 'dupContact-shir2-shir1': 'dupContact', 'dealOrphan-dgone': 'dealOrphan',
  });
  const f = Object.fromEntries(found.map((x) => [x.id, x]));
  // The fixes are field changes, never a delete, and only where a fix is safe.
  assert.deepEqual(f['contractEnded-ended'].fix, { collection: 'players', id: 'ended', data: { contractStatus: 'Free' } });
  assert.deepEqual(f['noClub-noclub'].fix, { collection: 'players', id: 'noclub', data: { contractStatus: 'Free' } });
  assert.deepEqual(f['freeWithClub-freeclub'].fix, { collection: 'players', id: 'freeclub', data: { currentClub: '' } });
  assert.deepEqual(f['reqExpired-rold'].fix, { collection: 'club_requirements', id: 'rold', data: { status: 'closed' } });
  assert.deepEqual(f['matchOrphan-mhalf'].fix, { collection: 'matches', id: 'mhalf', data: { linkedPlayers: ['fine'] } });
  assert.equal(f['matchOrphan-mnone'].fix, null, 'no player would be left: a report, never an empty match');
  assert.deepEqual(f['dupContact-gil1-gil2'].fix, { collection: 'contacts', id: 'gil2', data: { duplicateOf: 'gil1' } }, 'the newer is linked to the older');
  assert.deepEqual(f['dupContact-shir2-shir1'].fix, { collection: 'contacts', id: 'shir1', data: { duplicateOf: 'shir2' } }, 'older by createdAt, whatever the order');
  for (const k of ['dupPlayer-twinA-twinB', 'dobFuture-future', 'contractOrder-order', 'reprEnded-repr', 'dealOrphan-dgone']) assert.equal(f[k].fix, null, `${k} is a report`);
  // The text speaks Hebrew to the record's gender and writes dates the Israeli way.
  assert.match(f['contractEnded-ended'].text, /דנה כהן במכבי כפר סבא הסתיים ב-30\.6\.2026, והיא עדיין רשומה בחוזה/);
  assert.match(f['contractEnded-ended'].fixText, /אותה כשחקנית חופשית/);
  assert.match(f['noClub-noclub'].text, /יואב לוי רשום בהשאלה, אבל בלי קבוצה/);
  // Pure: the same data gives the same findings, ids and hashes.
  assert.deepEqual(scanCleanup(DATA(), TODAY), found);
  assert.deepEqual(scanCleanup({}, TODAY), []);
});

test('a finding\'s hash follows its data: the same facts keep it, a changed record makes a new one', () => {
  const base = scanCleanup(DATA(), TODAY).find((x) => x.id === 'contractEnded-ended');
  const d = DATA();
  d.players[0].contractEnd = '2026-05-31';
  const changed = scanCleanup(d, TODAY).find((x) => x.id === 'contractEnded-ended');
  assert.equal(changed.id, base.id);
  assert.notEqual(changed.hash, base.hash);
  d.players[0].notes = 'שדה אחר';
  assert.equal(scanCleanup(d, TODAY).find((x) => x.id === 'contractEnded-ended').hash, changed.hash, 'a field the check does not read changes nothing');
});

test('the card: the finding, what the fix would do, and buttons; a report has no fix button', () => {
  const [fixable, report] = ['reqExpired-rold', 'dealOrphan-dgone'].map((id) => scanCleanup(DATA(), TODAY).find((x) => x.id === id));
  const a = buildCleanupCard(fixable);
  assert.deepEqual(a.buttons, [FIX, KEEP, MUTE]);
  assert.match(a.text, /הדרישה של הפועל חדרה \(ST\) פתוחה, אבל התוקף שלה פג ב-1\.11\.2026/);
  assert.match(a.text, /ההצעה שלי: לסגור את הדרישה\./);
  assert.match(a.text, /רק בלחיצה על "לתקן"/);
  const b = buildCleanupCard(report);
  assert.deepEqual(b.buttons, [KEEP, MUTE]);
  assert.ok(!/ההצעה שלי/.test(b.text));
  assert.equal(weekOf('2026-12-02'), '2026-11-29');
  assert.equal(weekOf('2026-11-29'), '2026-11-29');
});

// ── the weekly scan ───────────────────────────────────────────────────────────

test('the scan runs once a week, at night only, saves findings and sends nothing', async () => {
  DB = crmDb();
  const before = counts(DB);
  assert.deepEqual(await runCleanupScan(DB, NOW), { skipped: 'not now' }, 'in the day: nothing');
  assert.deepEqual(await runCleanupScan(DB, SUNDAY_NIGHT, { hour: 1 }), { skipped: 'not now' }, 'before two at night: nothing');
  const r = await runCleanupScan(DB, SUNDAY_NIGHT);
  assert.deepEqual(r, { scanned: true, found: 13, fresh: 13 });
  const row = DB.read('golda_cleanup', 'reqExpired-rold');
  assert.deepEqual([row.state, row.kind, row.seenWeek, row.sentAt], ['open', 'reqExpired', '2026-11-29', null]);
  assert.deepEqual(DB.read('app_meta', 'goldaCleanup').scannedWeek, '2026-11-29');
  assert.equal(DB.all('wa_outbox').length, 0, 'the scan sends nothing');
  assert.deepEqual(counts(DB), before, 'and changes no record');
  // The same week again: nothing.
  assert.deepEqual(await runCleanupScan(DB, new Date(SUNDAY_NIGHT.getTime() + DAY)), { skipped: 'not now' });
});

test('next week: a kept finding stays kept while its data is the same, and comes back when it changes', async () => {
  DB = crmDb();
  await runCleanupScan(DB, SUNDAY_NIGHT);
  await DB.collection('golda_cleanup').doc('reqExpired-rold').set({ state: 'kept' }, { merge: true });
  await DB.collection('golda_cleanup').doc('dealOrphan-dgone').set({ state: 'kept' }, { merge: true });
  await DB.collection('deals').doc('dgone').set({ stage: 'Negotiation', playerId: 'ghost2', playerName: 'רוח', clubName: 'מכבי חיפה' });
  const next = new Date(SUNDAY_NIGHT.getTime() + 7 * DAY);
  const r = await runCleanupScan(DB, next);
  assert.equal(r.fresh, 1);
  assert.deepEqual([DB.read('golda_cleanup', 'reqExpired-rold').state, DB.read('golda_cleanup', 'reqExpired-rold').seenWeek], ['kept', '2026-12-06']);
  assert.equal(DB.read('golda_cleanup', 'dealOrphan-dgone').state, 'open', 'its data changed: asked again');
});

// ── the card's limits ─────────────────────────────────────────────────────────

const scanned = async () => { DB = crmDb(); await runCleanupScan(DB, SUNDAY_NIGHT); return DB; };

test('one card a day, five a week, fixable first, to the owner only, with its ref and its buttons', async () => {
  const db = await scanned();
  const s = sender();
  const MON = new Date('2026-11-30T09:00:00Z');   // Monday 11:00 in Israel
  assert.deepEqual(await offerCleanup(db, owner, MON, { send: s.send, hour: 23 }), { skipped: 'quiet hours' });
  assert.deepEqual(await offerCleanup(db, owner, MON, { send: s.send, hour: 7 }), { skipped: 'quiet hours' });
  const first = await offerCleanup(db, owner, MON, { send: s.send });
  assert.equal(first.sent, 1);
  assert.equal(first.id, 'contractEnded-ended', 'a finding with a fix goes first, then by the order of the checks');
  const [card] = s.out;
  assert.deepEqual([card.to, card.kind, card.ref, card.buttons], [OWNER.email, 'cleanup', { type: 'cleanup', id: 'contractEnded-ended' }, [FIX, KEEP, MUTE]]);
  assert.match(card.body, /בדיקת סדר שבועית/);
  assert.equal(db.read('golda_cleanup', first.id).state, 'sent');
  // The card is kept in the chat so his answer has it in front of her.
  const thread = db.read(THREAD, 'main');
  assert.equal(thread.history[thread.history.length - 1].role, 'assistant');
  // The same day: no more.
  assert.deepEqual(await offerCleanup(db, owner, new Date(MON.getTime() + 3 * H), { send: s.send }), { skipped: 'enough today' });
  // He answers; the next days, one each, up to five in the week.
  const answer = async (at) => { const t = db.read(THREAD, 'main'); await db.collection(THREAD).doc('main').set({ ...t, history: [...t.history, { role: 'user', text: 'ראיתי', at }] }); };
  for (let d = 1; d <= 4; d++) {
    const at = new Date(MON.getTime() + d * DAY);
    await answer(at.getTime() - H);
    assert.equal((await offerCleanup(db, owner, at, { send: s.send })).sent, 1, `day ${d}`);
  }
  assert.equal(s.out.length, 5);
  assert.equal(new Set(s.out.map((o) => o.ref.id)).size, 5, 'five different findings');
  await answer(MON.getTime() + 5 * DAY - H);
  assert.deepEqual(await offerCleanup(db, owner, new Date(MON.getTime() + 5 * DAY), { send: s.send }), { skipped: 'enough this week' }, 'Saturday: the five are out');
  // A new week offers only what the new week's scan saw.
  assert.deepEqual(await offerCleanup(db, owner, new Date(MON.getTime() + 6 * DAY), { send: s.send }), { skipped: 'nothing to offer' });
  assert.equal(db.all('wa_outbox').length, 0, 'the stub sender was used, nothing reached the outbox');
});

test('never on top of an unanswered question, never a muted kind, nothing when nothing is open', async () => {
  const db = await scanned();
  const s = sender();
  // Golda asked something an hour ago and he has not answered.
  await db.collection(THREAD).doc('main').set({ history: [{ role: 'assistant', text: 'לעדכן את החוזה?', at: NOW.getTime() - H }] });
  assert.deepEqual(await offerCleanup(db, owner, NOW, { send: s.send }), { skipped: 'waiting for an answer' });
  // Three hours later the question is old enough.
  assert.equal((await offerCleanup(db, owner, new Date(NOW.getTime() + 3 * H), { send: s.send })).sent, 1);
  // Every kind muted: nothing to offer.
  const fresh = await scanned();
  await fresh.collection('app_meta').doc('goldaCleanup').set({ mutedKinds: cleanup.KINDS }, { merge: true });
  assert.deepEqual(await offerCleanup(fresh, owner, NOW, { send: s.send }), { skipped: 'nothing to offer' });
  DB = crmDb();
  assert.deepEqual(await offerCleanup(DB, owner, NOW, { send: s.send }), { skipped: 'nothing to offer' }, 'before any scan');
});

test('the card goes through the outbox: sent with its ref inside the 24-hour window, queued outside it', async () => {
  const wa = require('../wa-api.js');
  const real = { sendButtons: wa.sendButtons, sendTemplate: wa.sendTemplate };
  const calls = [];
  wa.sendButtons = async (to, body, buttons) => { calls.push({ kind: 'buttons', to, buttons }); return [`wamid.c${calls.length}`]; };
  wa.sendTemplate = async (to, name) => { calls.push({ kind: 'template', to, name }); return `wamid.t${calls.length}`; };
  try {
    // He wrote an hour ago: the card goes out now, and its row remembers what it is about.
    const open = await scanned();
    await open.collection('wa_contacts').doc(OWNER.whatsapp).set({ lastInbound: NOW.getTime() - H });
    const r = await offerCleanup(open, owner, NOW);
    assert.equal(r.sent, 1);
    const [row] = open.all('wa_outbox');
    assert.deepEqual([row.state, row.kind, row.ref, row.buttons, row.to], ['sent', 'cleanup', { type: 'cleanup', id: r.id }, [FIX, KEEP, MUTE], OWNER.whatsapp]);
    assert.deepEqual(calls.map((c) => c.kind), ['buttons']);
    // Three days of silence: the card waits in the outbox for the window, with an end date.
    calls.length = 0;
    const closed = await scanned();
    await closed.collection('wa_contacts').doc(OWNER.whatsapp).set({ lastInbound: NOW.getTime() - 3 * DAY });
    await offerCleanup(closed, owner, NOW);
    const [waiting] = closed.all('wa_outbox');
    assert.deepEqual([waiting.state, waiting.kind, waiting.ref.type], ['queued', 'cleanup', 'cleanup']);
    assert.ok(waiting.expiresAt > NOW.getTime(), 'a card that waits for the window expires');
    assert.ok(!calls.some((c) => c.kind === 'buttons'), 'no free-form message outside the window');
  } finally {
    Object.assign(wa, real);
  }
});

// ── the taps ──────────────────────────────────────────────────────────────────

const cardRow = (id, buttons = [FIX, KEEP, MUTE]) => ({ to: OWNER.whatsapp, body: 'card', kind: 'cleanup', buttons, ref: { type: 'cleanup', id }, messageId: `wamid.${id}`, state: 'sent' });
const tapOn = (id, title, from = OWNER.whatsapp) => ({ from, type: 'interactive', text: title, payload: `b${[FIX, KEEP, MUTE].indexOf(title)}`, contextId: `wamid.${id}` });
const onCard = async (id) => { const db = await scanned(); await db.collection('golda_cleanup').doc(id).set({ state: 'sent' }, { merge: true }); await db.collection('wa_outbox').doc(`wamid.${id}`).set(cardRow(id)); return db; };
const ctxOf = (identity = LOU, now = NOW.getTime()) => ({ identity, admin, now, first: false });

test('the cleanup registers its taps when it loads', () => {
  assert.equal(taps._internal.handlers.get('cleanup'), cleanup.onCleanupTap);
});

test('"לתקן" writes through Golda\'s update tool with an audit row, and "בטל" takes it back; nothing is deleted', async () => {
  const db = await onCard('contractEnded-ended');
  const before = counts(db);
  const r = await taps.handleTap(db, tapOn('contractEnded-ended', FIX), ctxOf());
  assert.deepEqual(r, { handled: true, reply: 'סימנתי בכרטיס שאין חוזה. אם זה לא נכון, כתוב "בטל" ואחזיר את זה.' });
  const p = db.read('players', 'ended');
  assert.equal(p.contractStatus, 'Free');
  assert.ok(!p.currentClub, 'a free player has no club (the CRM\'s own rule for Free)');
  assert.equal(db.read('golda_cleanup', 'contractEnded-ended').state, 'fixed');
  const [audit] = db.all('audit');
  assert.deepEqual([audit.actor, audit.onBehalfOf, audit.collection, audit.docId, audit.action], ['golda', OWNER.email, 'players', 'ended', 'update']);
  assert.deepEqual(counts(db), before, 'nothing deleted');
  // "בטל" in the next message: the record is as it was.
  const tools = createTools({ db, admin, identity: LOU, session: { turn: 2 }, assistantName: 'גולדה', channel: 'whatsapp' });
  const undone = await tools.run('undo_last', {});
  assert.equal(undone.undone || JSON.parse(undone.output || '{}').undone, 'update');
  const back = db.read('players', 'ended');
  assert.deepEqual([back.contractStatus, back.currentClub, back.contractEnd], ['Under Contract', 'מכבי כפר סבא', '2026-06-30']);
  // A second tap on the same card changes nothing.
  assert.deepEqual(await taps.handleTap(db, tapOn('contractEnded-ended', FIX), ctxOf()), { handled: true, reply: 'זה כבר תוקן.' });
});

test('a duplicate contact is only linked to the older one, never merged or deleted', async () => {
  const db = await onCard('dupContact-gil1-gil2');
  const r = await taps.handleTap(db, tapOn('dupContact-gil1-gil2', FIX), ctxOf());
  assert.equal(r.handled, true);
  assert.match(r.reply, /^סימנתי את הכרטיס החדש ככפול של הישן/);
  assert.equal(db.read('contacts', 'gil2').duplicateOf, 'gil1');
  assert.equal(db.read('contacts', 'gil2').contactPhone, '+972 50 765 4321', 'the record keeps all it had');
  assert.equal(db.read('contacts', 'gil1').duplicateOf, undefined);
  assert.equal(db.all('contacts').length, DATA().contacts.length);
});

test('a fix is checked again first: if the record changed since the card, nothing is written', async () => {
  const db = await onCard('reqExpired-rold');
  await db.collection('club_requirements').doc('rold').set({ validUntil: '2027-03-01' }, { merge: true });
  assert.deepEqual(await taps.handleTap(db, tapOn('reqExpired-rold', FIX), ctxOf()), { handled: true, reply: 'זה כבר השתנה בינתיים, אז לא שיניתי כלום.' });
  assert.equal(db.read('club_requirements', 'rold').status, 'open');
  assert.equal(db.read('golda_cleanup', 'reqExpired-rold').state, 'gone');
  assert.equal(db.all('audit').length, 0);
  // The same when the card's finding is no longer in the store at all.
  const other = await onCard('noClub-noclub');
  await other.collection('golda_cleanup').doc('noClub-noclub').delete();
  assert.deepEqual(await taps.handleTap(other, tapOn('noClub-noclub', FIX), ctxOf()), { handled: true, reply: 'זה כבר השתנה בינתיים, אז לא שיניתי כלום.' });
  assert.equal(other.read('players', 'noclub').contractStatus, 'Loan');
});

test('"להשאיר" keeps the record as it is; "לא שוב" stops that kind of check for good', async () => {
  const db = await onCard('freeWithClub-freeclub');
  assert.deepEqual(await taps.handleTap(db, tapOn('freeWithClub-freeclub', KEEP), ctxOf()), { handled: true, reply: 'בסדר, משאירה את זה כמו שזה. לא אעלה את זה שוב, אלא אם משהו בנתונים ישתנה.' });
  assert.equal(db.read('golda_cleanup', 'freeWithClub-freeclub').state, 'kept');
  assert.equal(db.read('players', 'freeclub').currentClub, 'הפועל חדרה');
  await db.collection('wa_outbox').doc('wamid.reqExpired-rold').set(cardRow('reqExpired-rold'));
  assert.deepEqual(await taps.handleTap(db, tapOn('reqExpired-rold', MUTE), ctxOf()), { handled: true, reply: 'הבנתי, לא אבדוק יותר דרישות שפג תוקפן.' });
  assert.deepEqual(db.read('app_meta', 'goldaCleanup').mutedKinds, ['reqExpired']);
  assert.equal(db.read('club_requirements', 'rold').status, 'open');
  assert.equal(db.all('audit').length, 0, 'neither writes a record');
});

test('only the owner\'s tap counts: a manager\'s, a typed reply, or a tap from another number goes on to the conversation', async () => {
  const db = await onCard('contractEnded-ended');
  assert.deepEqual(await taps.handleTap(db, tapOn('contractEnded-ended', FIX), ctxOf(DANI)), { handled: false });
  assert.deepEqual(await taps.handleTap(db, { ...tapOn('contractEnded-ended', FIX), payload: null, text: 'מה זה?' }, ctxOf()), { handled: false });
  assert.deepEqual(await taps.handleTap(db, tapOn('contractEnded-ended', FIX, '972500000009'), ctxOf()), { handled: false });
  assert.equal(db.read('players', 'ended').contractStatus, 'Under Contract');
  assert.equal(db.read('golda_cleanup', 'contractEnded-ended').state, 'sent');
});
