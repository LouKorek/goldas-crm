// Injury tracking (wave 5, package B). injury_list reads for the team only;
// injury_review checks a draft and arms it, writing nothing; injury_save, in a
// later message only, writes one audited batch that one undo_last takes back
// (and a hint logged from it comes back with it); the hint card goes to the
// owner once an hour, twice a day, never in quiet hours, and its taps change
// the hint's state only, never the player; http lists the hints for any team
// member and lets an editor dismiss one. The module is switched on here with
// _internal.flags.on (INJURIES_READY stays false until the merge).
// Players, clubs, media and matches are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, OWNER } = require('./fake-firestore.js');

// ── stubs, before anything loads them ──
let clock = 1764000000000;
const admin = { firestore: {
  FieldValue: { serverTimestamp: () => ++clock, delete: () => null, increment: (n) => n },
  Timestamp: { fromMillis: (ms) => ms, now: () => Date.now() },
} };
const fsPath = require.resolve('../firestore.js');
require.cache[fsPath] = { id: fsPath, filename: fsPath, loaded: true, exports: {
  admin, getDb: () => null, OWNER_EMAIL: 'lou@x.com', isLive: (d) => !(d && d.deletedAt),
  listRepresented: async (db) => (await db.collection('players').get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => !p.deletedAt && (!p.stage || p.stage === 'represented')),
} };
const waPath = require.resolve('../wa-api.js');
const realWa = require('../wa-api.js');
require.cache[waPath].exports = { ...realWa, sendText: async () => ['wamid.T'], sendButtons: async () => ['wamid.B'], sendList: async () => ['wamid.L'], markRead: async () => {} };

const injuries = require('../golda-injuries.js');
const taps = require('../golda-taps.js');
const domain = require('@goldas/domain');
const workPath = require.resolve('../golda-work.js');
require.cache[workPath] = { id: workPath, filename: workPath, loaded: true, exports: {
  WORK_READY: true, WORK_TOOL_DEFS: injuries._internal.DEFS, WORK_READ_TOOLS: injuries._internal.READ_ON, WORK_TOOL_ACTION: injuries._internal.ACTIONS_ON,
  workTools: (ctx) => injuries.tools(ctx), workSection: (role, channel) => injuries.section(role, channel), MODULES: [injuries],
} };
const { createTools, toolsFor } = require('../wa-agent.js');

const HOUR = 36e5, DAY = 864e5;
const LOU = { name: 'Lou Test', role: 'admin', email: 'lou@x.com', phone: '972500000001' };
const MAYA = { name: 'Maya Test', role: 'manager', email: 'maya@x.com', phone: '972500000002' };
const VIC = { name: 'Vic Test', role: 'viewer', email: 'vic@x.com', phone: '972500000003' };
const PAZ = { name: 'Paz Player', role: 'player', email: 'paz@x.com', phone: '972500000004' };
const NOW = Date.now();
const TODAY = domain.israelDate(new Date(NOW));
const ago = (n) => domain.addDays(TODAY, -n);

const on = (v = true) => { injuries._internal.flags.on = v; };
on();

// The fake keeps plain values; the audit rows' time is a number turned back into a Timestamp here.
function timed(db) {
  const wrap = (q) => ({ ...q, where: (...a) => wrap(q.where(...a)), get: async () => {
    const s = await q.get();
    return { docs: s.docs.map((d) => ({ ...d, data: () => { const v = d.data(); return { ...v, at: typeof v.at === 'number' ? { toMillis: () => v.at } : v.at }; } })) };
  } });
  return { ...db, collection: (path) => { const c = db.collection(path); return path === 'audit' ? { ...wrap(c), doc: c.doc, add: c.add } : c; } };
}

const HAMSTRING = { id: 'i1', type: 'muscle', bodyPart: 'hamstring', side: 'left', date: ago(20), expectedReturn: ago(5), status: 'out', source: 'team', note: 'Felt it in training.' };
const OLD_HAMSTRING = { id: 'i0', type: 'muscle', bodyPart: 'hamstring', date: ago(200), status: 'returned', returnedAt: ago(170), source: 'club', note: '' };
const MATCH = (id, date, pid, minutes) => ({ date, homeTeam: 'FC Imaginary', awayTeam: 'Apollon Invented', linkedPlayers: [pid], playerStats: { [pid]: { minutes } } });

function world(extra = {}) {
  const raw = fakeDb({
    players: {
      p1: { fullName: 'Amir Fiktivi', stage: 'represented', injuries: [HAMSTRING, OLD_HAMSTRING] },
      p2: { fullName: 'Dana Invented', stage: 'represented' },
      p3: { fullName: 'Noa Madeup', stage: 'represented' },
      p4: { fullName: 'Tom Tracking', stage: 'tracking' },
      gone: { fullName: 'Old Gone', stage: 'represented', deletedAt: 5, injuries: [{ ...HAMSTRING, id: 'ig' }] },
    },
    player_media: {
      k1: { key: 'k1', playerId: 'p2', playerName: 'Dana Invented', kind: 'injury', title: 'Dana Invented out with a knee problem', url: 'https://news.example/dana-knee', date: ago(2), hidden: false },
      k2: { key: 'k2', playerId: 'p4', playerName: 'Tom Tracking', kind: 'injury', title: 'Tom hurt', url: 'https://news.example/tom', date: ago(1), hidden: false },
      k3: { key: 'k3', playerId: 'p2', playerName: 'Dana Invented', kind: 'transfer', title: 'Dana linked with a move', url: 'https://news.example/move', date: ago(1), hidden: false },
    },
    matches: {
      m1: MATCH('m1', ago(9), 'p3', 0), m2: MATCH('m2', ago(6), 'p3', 0), m3: MATCH('m3', ago(2), 'p3', 0),
      m4: MATCH('m4', ago(10), 'p1', 0), m5: MATCH('m5', ago(25), 'p1', 90),
    },
    app_users: { 'lou@x.com': { role: 'admin', name: 'Lou Test' }, 'maya@x.com': { role: 'manager' }, 'vic@x.com': { role: 'viewer' } },
    ...extra,
  });
  return Object.assign(timed(raw), { raw });
}
const toolsAt = (db, turn, { identity = LOU, pending } = {}) => createTools({ db, admin, identity, session: { turn, ...(pending ? { pending } : {}) }, assistantName: 'Golda', channel: 'whatsapp' });
/** Everything the fake database holds, as one string (a collection only read is an empty map: not a write). */
const everything = (db) => JSON.stringify([...db.raw.data].filter(([, docs]) => docs.size).map(([path, docs]) => [path, [...docs]]));
const NEW_KNEE = { playerId: 'p2', type: 'ligament', bodyPart: 'knee', side: 'right', date: ago(1), expectedReturn: domain.addDays(TODAY, 40), note: 'The club doctor says about six weeks.' };

// ── hidden until the merge ──

test('INJURIES_READY is on: three tools, one read; with the runtime switch off it answers as the stub did', async () => {
  assert.equal(injuries.INJURIES_READY, true);
  assert.deepEqual(injuries.TOOL_DEFS.map((d) => d.name), ['injury_list', 'injury_review', 'injury_save']);
  assert.deepEqual(injuries.READ, ['injury_list']);
  assert.deepEqual(injuries.ACTIONS, { injury_review: 'edit', injury_save: 'edit' });
  on(false);
  try {
    const db = world();
    assert.deepEqual(await injuries.hintsFor(db, { now: NOW }), []);
    assert.deepEqual(await injuries.hintCard(db, OWNER, NOW, { hour: 14, send: async () => assert.fail('nothing is sent') }), {});
    assert.equal((await injuries.http({ httpMethod: 'GET' }, { auth: { user: LOU }, db })).statusCode, 404);
    assert.deepEqual(injuries.tools({ db, role: 'admin', state: { pending: {} }, identity: LOU, turnId: 1 }), {});
    assert.equal(injuries.section('admin', 'whatsapp'), '');
  } finally { on(); }
  // The definitions for the merge: names the generic update points to, edit for the writes.
  assert.deepEqual(injuries._internal.DEFS.map((d) => d.name), ['injury_list', 'injury_review', 'injury_save']);
  assert.deepEqual(injuries._internal.READ_ON, ['injury_list']);
  assert.deepEqual(injuries._internal.ACTIONS_ON, { injury_review: 'edit', injury_save: 'edit' });
  for (const d of injuries._internal.DEFS) assert.equal(d.input_schema.type, 'object');
});

// ── injury_list ──

test('injury_list without a player: the open injuries of the agency\'s players, days late, the repeats; nothing else', async () => {
  const db = world();
  const r = await toolsAt(db, 1).run('injury_list', {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.players.map((x) => x.playerId), ['p1'], 'the deleted player and the healthy ones are not listed');
  const [i] = r.players[0].injuries;
  assert.equal(i.injuryId, 'i1');
  assert.equal(i.daysOut, 20);
  assert.equal(i.daysLate, 5);
  assert.deepEqual(r.repeats, [{ playerId: 'p1', player: 'Amir Fiktivi', bodyPart: 'hamstring', count: 2 }]);
  assert.equal(r.hints, undefined, 'hints only when asked');
  // open=false: the injuries of the last year, the returned one too.
  const all = await toolsAt(db, 1).run('injury_list', { open: false });
  assert.deepEqual(all.players[0].injuries.map((x) => x.injuryId), ['i1', 'i0']);
});

test('injury_list with a player: his record with matches missed and the repeat; a viewer reads it too', async () => {
  const db = world();
  const r = await toolsAt(db, 1, { identity: VIC }).run('injury_list', { playerId: 'Amir' });
  assert.equal(r.playerId, 'p1');
  assert.equal(r.count, 2);
  assert.equal(r.injuries[0].matchesMissed, 1, 'm4 without minutes after the injury; m5 before it');
  assert.equal(r.injuries[0].side, 'left');
  assert.equal(r.injuries[1].matchesMissed, 0);
  assert.deepEqual(r.now, { open: 1, pastExpectedReturn: ['i1'], daysOut: 20 });
  assert.deepEqual(r.repeat, { bodyPart: 'hamstring', count: 2, injuryIds: ['i1', 'i0'], withinDays: 365 });
  assert.match(r.link, /\/players\/p1$/);
  const none = await toolsAt(db, 1).run('injury_list', { playerId: 'p2' });
  assert.equal(none.count, 0);
  assert.match(none.note, /No injury/);
  assert.equal((await toolsAt(db, 1).run('injury_list', { playerId: 'Nobody Here' })).code, 'player_not_found');
});

test('injury_list hints=true: media and matches as hints, each not confirmed; no hint for a tracked player or a non-injury row', async () => {
  const db = world();
  const r = await toolsAt(db, 1).run('injury_list', { hints: true });
  assert.deepEqual(r.hints.map((h) => h.hintId).sort(), ['match:p3:m3', 'media:k1']);
  for (const h of r.hints) assert.equal(h.notConfirmed, true);
  const media = r.hints.find((h) => h.kind === 'media');
  assert.equal(media.site, 'news.example');
  assert.equal(media.link, 'https://news.example/dana-knee');
  assert.deepEqual(r.hints.find((h) => h.kind === 'match').matchIds, ['m3', 'm2', 'm1']);
  assert.match(r.hintNote, /NOT confirmed/);
  const one = await toolsAt(db, 1).run('injury_list', { playerId: 'p3', hints: true });
  assert.deepEqual(one.hints.map((h) => h.hintId), ['match:p3:m3']);
});

test('the player\'s own Golda gets none of it; the section is for the team, and says when a writer may only read', async () => {
  const db = world();
  for (const name of ['injury_list', 'injury_review', 'injury_save']) {
    await assert.rejects(() => toolsAt(db, 1, { identity: PAZ }).run(name, {}), /agency team only/);
  }
  assert.equal(injuries.section('player', 'whatsapp'), '');
  assert.match(injuries.section('admin', 'whatsapp'), /injury_list/);
  assert.match(injuries.section('admin', 'whatsapp'), /HINT, never a fact/);
  assert.doesNotMatch(injuries.section('manager', 'whatsapp'), /may read injuries but not change them/);
  assert.match(injuries.section('viewer', 'whatsapp'), /may read injuries but not change them/);
  // The writes reach the model only for an editor ('edit'), the list for every reader.
  assert.ok(toolsFor('viewer', 'whatsapp').some((t) => t.name === 'injury_list'));
  assert.ok(!toolsFor('viewer', 'whatsapp').some((t) => t.name === 'injury_review'));
  assert.ok(toolsFor('manager', 'whatsapp').some((t) => t.name === 'injury_save'));
});

// ── injury_review ──

test('injury_review: a viewer is refused; an admin or a manager can', async () => {
  const db = world();
  await assert.rejects(() => toolsAt(db, 1, { identity: VIC }).run('injury_review', { draft: NEW_KNEE }), /may not change injuries; an admin or a manager can|may not edit/);
  await assert.rejects(() => toolsAt(db, 2, { identity: VIC }).run('injury_save', {}), /may not change injuries; an admin or a manager can|may not edit/);
  assert.equal((await toolsAt(db, 1, { identity: MAYA }).run('injury_review', { draft: NEW_KNEE })).ok, true);
});

test('injury_review: problems are listed, nothing is armed and nothing written', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  const before = everything(db);
  const bad = await t.run('injury_review', { draft: { playerId: 'p2', type: 'broken', bodyPart: 'elbow', side: 'middle', status: 'gone', source: 'media', date: '31/12', note: 'Club pays €20k for the rehab' } });
  assert.equal(bad.ok, false);
  for (const re of [/type must be one of/, /bodyPart must be one of/, /side must be one of/, /status must be one of/, /source media \/ match comes only from a hint/, /date must be a date YYYY-MM-DD/, /no amounts of money/]) {
    assert.ok(bad.problems.some((p) => re.test(p)), String(re));
  }
  const future = await t.run('injury_review', { draft: { ...NEW_KNEE, date: domain.addDays(TODAY, 2) } });
  assert.ok(future.problems.some((p) => /in the future/.test(p)));
  const order = await t.run('injury_review', { draft: { ...NEW_KNEE, expectedReturn: ago(3) } });
  assert.ok(order.problems.some((p) => /expectedReturn is before/.test(p)));
  const missing = await t.run('injury_review', { draft: { playerId: 'p2' } });
  assert.ok(missing.problems.some((p) => /type is required/.test(p)));
  assert.ok(missing.problems.some((p) => /bodyPart is required/.test(p)));
  const back = await t.run('injury_review', { draft: { ...NEW_KNEE, returnedAt: TODAY, status: 'out' } });
  assert.ok(back.problems.some((p) => /returnedAt goes with status returned/.test(p)));
  const long = await t.run('injury_review', { draft: { ...NEW_KNEE, note: 'x'.repeat(241) } });
  assert.ok(long.problems.some((p) => /over 240 characters/.test(p)));
  const twice = await t.run('injury_review', { draft: { playerId: 'p1', type: 'muscle', bodyPart: 'hamstring', date: HAMSTRING.date } });
  assert.ok(twice.problems.some((p) => /already logged \(injuryId i1\)/.test(p)));
  const link = await t.run('injury_review', { draft: { ...NEW_KNEE, sourceUrl: 'javascript:alert(1)' } });
  assert.ok(link.problems.some((p) => /sourceUrl must be a web address/.test(p)));
  const who = await t.run('injury_review', { draft: { ...NEW_KNEE, playerId: 'Nobody Here' } });
  assert.ok(who.problems.some((p) => /not one player/.test(p)));
  const stale = await t.run('injury_review', { draft: { playerId: 'p1', injuryId: 'i9', status: 'returned' } });
  assert.ok(stale.problems.some((p) => /injuryId i9 is not an injury/.test(p)));
  const same = await t.run('injury_review', { draft: { playerId: 'p1', injuryId: 'i1', status: 'out' } });
  assert.ok(same.problems.some((p) => /nothing changes/.test(p)));
  assert.equal(t.state.pending.injury, undefined);
  assert.equal(everything(db), before);
});

test('injury_review: the exact record is armed and nothing is written; the date defaults to today and says so', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  const before = everything(db);
  const r = await t.run('injury_review', { draft: NEW_KNEE });
  assert.equal(r.ok, true);
  assert.deepEqual(r.writes, { player: 'Dana Invented', playerId: 'p2', mode: 'add', injury: {
    injuryId: '', type: 'ligament', bodyPart: 'knee', side: 'right', date: ago(1), expectedReturn: domain.addDays(TODAY, 40), status: 'out', source: 'team', note: NEW_KNEE.note } });
  assert.deepEqual(r.assumed, []);
  assert.match(r.instruction, /LATER message/);
  assert.equal(everything(db), before, 'nothing written');
  assert.equal(t.state.pending.injury.armedInTurn, 1);
  assert.equal(t.state.pending.injury.draft.playerId, 'p2');
  const plain = await toolsAt(db, 2).run('injury_review', { draft: { playerId: 'Dana', type: 'other', bodyPart: 'other', note: 'Not sure what it is' } });
  assert.equal(plain.writes.injury.date, TODAY);
  assert.deepEqual(plain.assumed, ['date: today']);
  // Without a draft: the one that waits.
  const again = await t.run('injury_review', {});
  assert.equal(again.pending, true);
  assert.equal(again.armedThisMessage, true);
  assert.deepEqual(await toolsAt(db, 3).run('injury_review', {}), { none: true });
});

// ── injury_save ──

test('injury_save: refused in the same message; in a later one, one audited write that one undo_last takes back', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  await t1.run('injury_review', { draft: NEW_KNEE });
  await assert.rejects(() => t1.run('injury_save', {}), /same message/);
  assert.equal(db.raw.read('players', 'p2').injuries, undefined, 'nothing written');
  const t2 = toolsAt(db, 2, { pending: t1.state.pending });
  const r = await t2.run('injury_save', {});
  assert.equal(r.saved, true);
  assert.equal(r.mode, 'add');
  assert.equal(r.batch, 'injury_2');
  const p = db.raw.read('players', 'p2');
  assert.equal(p.injuries.length, 1);
  const [i] = p.injuries;
  assert.equal(i.id, r.injuryId);
  assert.match(i.id, /^inj_/);
  assert.equal(i.bodyPart, 'knee');
  assert.equal(i.source, 'team');
  assert.equal(i.createdBy, 'lou@x.com');
  assert.equal(p.lastEditedBy, 'lou@x.com');
  assert.ok(domain.injurySchema.safeParse(i).success, 'the record fits the schema');
  assert.equal(t2.state.pending.injury, undefined);
  const rows = db.raw.all('audit');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].collection, 'players');
  assert.deepEqual(rows[0].before, { injuries: null });
  assert.equal(rows[0].batch, 'injury_2');
  assert.equal(rows[0].via, 'golda');
  const u = await toolsAt(db, 3).run('undo_last', {});
  assert.equal(u.undone, 'batch');
  assert.ok(!(db.raw.read('players', 'p2').injuries || []).length, 'undo takes it back');
});

test('injury_save: an update (he is back), cancel, an expired draft, nothing waiting', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  const r = await t1.run('injury_review', { draft: { playerId: 'p1', injuryId: 'i1', status: 'returned' } });
  assert.equal(r.writes.mode, 'update');
  assert.deepEqual(r.writes.changes, { status: { from: 'out', to: 'returned' }, returnedAt: { from: null, to: TODAY } });
  assert.deepEqual(r.assumed, ['returnedAt: today']);
  await toolsAt(db, 2, { pending: t1.state.pending }).run('injury_save', {});
  const p = db.raw.read('players', 'p1');
  assert.equal(p.injuries.length, 2, 'updated in place, not doubled');
  assert.equal(p.injuries[0].id, 'i1');
  assert.equal(p.injuries[0].status, 'returned');
  assert.equal(p.injuries[0].returnedAt, TODAY);
  assert.equal(p.injuries[0].note, HAMSTRING.note, 'the rest is kept');
  assert.deepEqual(p.injuries[1], OLD_HAMSTRING, 'the other injury untouched');
  await toolsAt(db, 3).run('undo_last', {});
  assert.deepEqual(db.raw.read('players', 'p1').injuries, [HAMSTRING, OLD_HAMSTRING]);

  // Cancel.
  const c1 = toolsAt(db, 4);
  await c1.run('injury_review', { draft: NEW_KNEE });
  const c2 = toolsAt(db, 5, { pending: c1.state.pending });
  assert.deepEqual(await c2.run('injury_save', { cancel: true }), { saved: false, dropped: true });
  assert.equal(c2.state.pending.injury, undefined);
  assert.equal(db.raw.read('players', 'p2').injuries, undefined);
  // Expired: a draft older than a day is dropped.
  const old = { injury: { ...c1.state.pending.injury, at: NOW - 25 * HOUR } };
  await assert.rejects(() => toolsAt(db, 6, { pending: old }).run('injury_save', {}), /more than 24 hours/);
  await assert.rejects(() => toolsAt(db, 7).run('injury_save', {}), /no injury draft is waiting/);
  assert.equal(db.raw.read('players', 'p2').injuries, undefined);
});

test('injury_save checks again: a draft that no longer fits writes nothing', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  await t1.run('injury_review', { draft: NEW_KNEE });
  // Someone logged the same injury in the app meanwhile.
  await db.raw.collection('players').doc('p2').update({ injuries: [{ id: 'iA', type: 'ligament', bodyPart: 'knee', date: NEW_KNEE.date, status: 'out', source: 'team', note: '' }] });
  await assert.rejects(() => toolsAt(db, 2, { pending: t1.state.pending }).run('injury_save', {}), /no longer fits.*already logged/);
  assert.equal(db.raw.read('players', 'p2').injuries.length, 1);
  assert.equal(db.raw.all('audit').length, 0);
});

test('injury_save (wave 5): the player\'s injuries changed by someone else after the draft was shown: nothing written, the draft dropped', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  await t1.run('injury_review', { draft: { playerId: 'p1', injuryId: 'i1', status: 'returned' } });
  assert.ok(t1.state.pending.injury.base, 'the draft keeps what it was shown on');
  // Meanwhile someone edits the old injury's note in the app: the draft still fits, but the list is not the one he saw.
  const now = db.raw.read('players', 'p1').injuries;
  await db.raw.collection('players').doc('p1').update({ injuries: now.map((i) => (i.id === 'i0' ? { ...i, note: 'Edited in the app.' } : i)) });
  const t2 = toolsAt(db, 2, { pending: t1.state.pending });
  await assert.rejects(() => t2.run('injury_save', {}), /changed by someone else since the draft was shown/);
  assert.equal(t2.state.pending.injury, undefined, 'the draft is dropped');
  assert.equal(db.raw.read('players', 'p1').injuries.find((i) => i.id === 'i1').status, 'out', 'nothing written');
  assert.equal(db.raw.all('audit').length, 0);
  // The same keys in another order are the same list: a draft shown on it saves.
  const db2 = world();
  const a = toolsAt(db2, 1);
  await a.run('injury_review', { draft: { playerId: 'p1', injuryId: 'i1', status: 'returned' } });
  const flipped = db2.raw.read('players', 'p1').injuries.map((i) => Object.fromEntries(Object.entries(i).reverse()));
  await db2.raw.collection('players').doc('p1').update({ injuries: flipped });
  assert.equal((await toolsAt(db2, 2, { pending: a.state.pending }).run('injury_save', {})).saved, true);
});

test('a hint confirmed: the source comes from the hint, the hint is logged, undo brings the hint back', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  const r = await t1.run('injury_review', { draft: { ...NEW_KNEE, hintId: 'media:k1', source: 'team' } });
  assert.equal(r.ok, true);
  assert.equal(r.writes.injury.source, 'media');
  assert.equal(r.writes.injury.link, 'https://news.example/dana-knee');
  assert.equal(r.writes.hint, 'media:k1 → logged');
  assert.match(r.instruction, /not confirmed until he says so/);
  // A hint for another player, or one that is not there, is refused.
  assert.ok((await t1.run('injury_review', { draft: { ...NEW_KNEE, playerId: 'p3', hintId: 'media:k1' } })).problems.some((p) => /not a hint waiting/.test(p)));
  assert.ok((await t1.run('injury_review', { draft: { ...NEW_KNEE, hintId: 'media:../x' } })).problems.some((p) => /not a hint waiting/.test(p)));
  const t1b = toolsAt(db, 1);
  await t1b.run('injury_review', { draft: { ...NEW_KNEE, hintId: 'media:k1' } });
  const s = await toolsAt(db, 2, { pending: t1b.state.pending }).run('injury_save', {});
  const [i] = db.raw.read('players', 'p2').injuries;
  assert.equal(i.source, 'media');
  assert.deepEqual(i.sourceRef, { mediaId: 'k1', url: 'https://news.example/dana-knee' });
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['media:k1'].state, 'logged');
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['media:k1'].injuryId, s.injuryId);
  assert.ok(!(await injuries.hintsFor(db, { now: NOW })).some((h) => h.id === 'media:k1'), 'no longer waiting');
  const rows = db.raw.all('audit');
  assert.deepEqual(rows.map((x) => x.collection), ['players', 'app_meta']);
  assert.ok(rows.every((x) => x.batch === 'injury_2'));
  assert.equal(rows[1].before, undefined, 'the hint row is a record only');
  await toolsAt(db, 3).run('undo_last', {});
  assert.ok(!(db.raw.read('players', 'p2').injuries || []).length);
  const back = (await injuries.hintsFor(db, { now: NOW })).find((h) => h.id === 'media:k1');
  assert.equal(back.state, 'proposed', 'the hint is back, as proposed');
  // ... and is never carded again.
  db.raw.data.get('matches').clear();
  const card = await injuries.hintCard(db, { ...OWNER, email: 'lou@x.com', phone: '972500000001' }, NOW, { hour: 12, send: async () => assert.fail('nothing is sent') });
  assert.deepEqual(card, { skipped: 'nothing to propose' });
});

test('a match hint confirmed keeps the newest match as its reference', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  const r = await t1.run('injury_review', { draft: { playerId: 'p3', type: 'other', bodyPart: 'other', date: ago(9), hintId: 'match:p3:m3' } });
  assert.equal(r.ok, true);
  await toolsAt(db, 2, { pending: t1.state.pending }).run('injury_save', {});
  const [i] = db.raw.read('players', 'p3').injuries;
  assert.equal(i.source, 'match');
  assert.deepEqual(i.sourceRef, { matchId: 'm3' });
  assert.equal(domain.hintIdOf('p3', i), 'match:p3:m3');
});

// ── the card and its taps ──

const owner = { ...OWNER, email: 'lou@x.com', phone: '972500000001' };
function sender() {
  const out = [];
  return { out, send: async (u, body, kind, buttons, ref, preview) => { out.push({ to: u.email, body, kind, buttons, ref, preview }); return { state: 'sent' }; } };
}

test('hintCard: one card to the owner, three buttons, "not confirmed", a ref and a preview; nothing on the player', async () => {
  const db = world();
  const before = JSON.stringify(db.raw.all('players'));
  const s = sender();
  const r = await injuries.hintCard(db, owner, NOW, { hour: 12, send: s.send });
  assert.deepEqual(r, { sent: 1, id: 'match:p3:m3' }, 'the oldest hint first');
  const [card] = s.out;
  assert.equal(card.to, 'lou@x.com');
  assert.equal(card.kind, 'injury-hint');
  assert.deepEqual(card.buttons, ['לרשום פציעה', 'לא פצוע', 'אחר כך']);
  for (const b of card.buttons) assert.ok(b.length <= 20, b);
  assert.deepEqual(card.ref, { type: 'injury_hint', id: 'match:p3:m3' });
  assert.match(card.body, /Noa Madeup/);
  assert.match(card.body, /לא מאושר/);
  assert.ok(card.preview && card.preview.length <= 160);
  assert.equal(JSON.stringify(db.raw.all('players')), before, 'the player is not touched');
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['match:p3:m3'].state, 'proposed');
  // Kept in the chat, so a one-word answer has the card in front of her.
  const threads = [...db.raw.data].filter(([path]) => path.endsWith('/threads')).flatMap(([, d]) => [...d.values()]);
  assert.ok(threads.some((th) => (th.history || []).some((h) => h.proactive === 'injury-hint')));
  // The media card names the site and the link.
  const second = await injuries.hintCard(db, owner, NOW + 3 * HOUR, { hour: 15, send: s.send });
  assert.deepEqual(second, { sent: 1, id: 'media:k1' });
  assert.match(s.out[1].body, /news\.example/);
  assert.match(s.out[1].body, /https:\/\/news\.example\/dana-knee/);
});

test('hintCard: quiet hours, one an hour, two a day, waits for an answer', async () => {
  const B = Date.UTC(2026, 11, 2, 6, 0);
  const day = domain.israelDate(new Date(B));
  const d = (n) => domain.addDays(day, -n);
  const extraMedia = Object.fromEntries([1, 2, 3].map((i) => [`x${i}`, { key: `x${i}`, playerId: 'p2', kind: 'injury', title: `Report ${i}`, url: `https://news.example/${i}`, date: d(i), hidden: false }]));
  const db = world({ player_media: extraMedia, matches: {} });
  const s = sender();
  assert.deepEqual(await injuries.hintCard(db, owner, B, { hour: 22, send: s.send }), { skipped: 'quiet hours' });
  assert.deepEqual(await injuries.hintCard(db, owner, B, { hour: 7, send: s.send }), { skipped: 'quiet hours' });
  assert.deepEqual(await injuries.hintCard(db, owner, B, { hour: 8, send: s.send }), { sent: 1, id: 'media:x3' });
  assert.deepEqual(await injuries.hintCard(db, owner, B + 30 * 60000, { hour: 8, send: s.send }), { skipped: 'one an hour' });
  assert.deepEqual(await injuries.hintCard(db, owner, B + HOUR, { hour: 9, send: s.send }), { skipped: 'waiting for an answer' });
  assert.deepEqual(await injuries.hintCard(db, owner, B + 2 * HOUR + 60000, { hour: 10, send: s.send }), { sent: 1, id: 'media:x2' });
  const meta = db.raw.read('app_meta', 'goldaInjuries');
  assert.equal(meta.cardDay, day);
  assert.equal(meta.cardsToday, 2);
  assert.deepEqual(await injuries.hintCard(db, owner, B + 6 * HOUR, { hour: 14, send: s.send }), { skipped: 'enough for today' });
  assert.equal(s.out.length, 2);
  // A new day: the third goes.
  assert.deepEqual(await injuries.hintCard(db, owner, B + DAY, { hour: 8, send: s.send }), { sent: 1, id: 'media:x1' });
  assert.deepEqual(await injuries.hintCard(db, owner, B + DAY + 5 * HOUR, { hour: 13, send: s.send }), { skipped: 'nothing to propose' }, 'a proposed hint is not carded twice');
});

test('hintCard (wave 5): the hint state is written before the card goes; a failed send is not "spoke", is noted by kind only, and waits a day', async () => {
  const db = world({ matches: {} });                                   // one hint: media:k1
  const notes = [];
  const job = { note: (s) => notes.push(s) };
  let seen = null;
  const r = await injuries.hintCard(db, owner, NOW, { hour: 12, job, send: async () => {
    seen = db.raw.read('app_meta', 'goldaInjuries');
    return { state: 'sent' };
  } });
  assert.deepEqual(r, { sent: 1, id: 'media:k1' });
  assert.equal(seen.hints['media:k1'].state, 'proposed', 'the hint is proposed before the send');
  assert.equal(seen.cardsToday, 1, 'and the day is counted');
  assert.equal(seen.lastCardAt, NOW);

  const db2 = world({ matches: {} });
  const notes2 = [];
  const boom = async () => { const e = new Error('972500000001 Lou Test'); e.status = 503; throw e; };
  const f = await injuries.hintCard(db2, owner, NOW, { hour: 12, job: { note: (s) => notes2.push(s) }, send: boom });
  assert.deepEqual(f, { failed: true }, 'a throw is a failure, not a card sent');
  assert.ok(notes2.includes('injury hint card failed (503)'), notes2.join(' | '));
  assert.ok(!notes2.join(' ').includes('9725') && !notes2.join(' ').includes('Lou'), 'the note holds the kind only');
  const meta = db2.raw.read('app_meta', 'goldaInjuries');
  assert.equal(meta.hints['media:k1'].state, 'proposed');
  assert.equal(meta.hints['media:k1'].snoozeUntil, NOW + DAY, 'tried again in a day');
  const s = sender();
  assert.deepEqual(await injuries.hintCard(db2, owner, NOW + 3 * HOUR, { hour: 15, send: s.send }), { skipped: 'nothing to propose' }, 'not again the same day');
  assert.deepEqual(await injuries.hintCard(db2, owner, NOW + DAY + HOUR, { hour: 12, send: s.send }), { sent: 1, id: 'media:k1' }, 'the next day it goes');
  assert.equal(s.out.length, 1);
});

test('putHint (wave 5) writes one hint by its dotted path: two hints written at the same moment both stay', async () => {
  const db = world();
  await injuries._internal.putHint(db, 'media:k1', { state: 'proposed', at: 1 });   // makes the document
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['media:k1'].state, 'proposed');
  await Promise.all([
    injuries._internal.putHint(db, 'match:p3:m3', { state: 'dismissed', at: 2 }),
    injuries._internal.putHint(db, 'media:k1', { state: 'logged', at: 3 }),
  ]);
  const hints = db.raw.read('app_meta', 'goldaInjuries').hints;
  assert.deepEqual(Object.keys(hints).sort(), ['match:p3:m3', 'media:k1']);
  assert.equal(hints['match:p3:m3'].state, 'dismissed');
  assert.equal(hints['media:k1'].state, 'logged');
});

test('the taps: not injured → dismissed, later → back in a week, log → hands over; the player is never touched', async () => {
  assert.equal(taps._internal.handlers.get('injury_hint'), injuries._internal.onHintTap, 'registered when the module loads');
  const db = world();
  const s = sender();
  await injuries.hintCard(db, owner, NOW, { hour: 12, send: s.send });                 // match:p3:m3
  await injuries.hintCard(db, owner, NOW + 3 * HOUR, { hour: 15, send: s.send });      // media:k1
  const players = JSON.stringify(db.raw.all('players'));
  const tap = (id, button, at = NOW) => injuries._internal.onHintTap({ db, ref: { type: 'injury_hint', id }, button, ctx: { now: at, identity: LOU, admin } });
  assert.deepEqual(await tap('match:p3:m3', 1), { handled: true, reply: 'הבנתי, לא פצוע. לא אציע את זה שוב.' });
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['match:p3:m3'].state, 'dismissed');
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['match:p3:m3'].by, 'lou@x.com');
  assert.ok(!(await injuries.hintsFor(db, { now: NOW })).some((h) => h.id === 'match:p3:m3'), 'a dismissed hint is gone');
  assert.deepEqual(await tap('media:k1', 2), { handled: true, reply: 'אין בעיה, אחזור לזה בעוד שבוע.' });
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['media:k1'].snoozeUntil, NOW + 7 * DAY);
  assert.deepEqual(await tap('media:k1', 0, NOW + HOUR), { handled: false });
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['media:k1'].askedAt, NOW + HOUR);
  assert.deepEqual(await tap('media:nope', 1), { handled: false }, 'a hint never carded');
  assert.deepEqual(await tap('../x', 1), { handled: false });
  assert.equal(JSON.stringify(db.raw.all('players')), players, 'taps never write on the player');
  // The audit rows of the taps are records only (no before): undo_last does not reach them.
  const rows = db.raw.all('audit');
  assert.equal(rows.length, 2);
  for (const r of rows) { assert.equal(r.collection, 'app_meta'); assert.equal(r.before, undefined); assert.equal(r.via, 'golda'); }
  // The asked hint shows as asked in the conversation's list.
  const list = await toolsAt(db, 1).run('injury_list', { hints: true });
  assert.equal(list.hints.find((h) => h.hintId === 'media:k1').asked, true);
  // The snoozed one comes back after its week, not before (the card needs a hint whose week passed).
  const db2 = world({ matches: {} });
  const s2 = sender();
  await injuries.hintCard(db2, owner, NOW, { hour: 12, send: s2.send });
  await injuries._internal.onHintTap({ db: db2, ref: { type: 'injury_hint', id: 'media:k1' }, button: 2, ctx: { now: NOW, identity: LOU, admin } });
  assert.deepEqual(await injuries.hintCard(db2, owner, NOW + 3 * HOUR, { hour: 15, send: s2.send }), { skipped: 'nothing to propose' });
});

// ── the app ──

test('http: GET lists the hints (newest first) and canEdit; a player is refused; a bad id is a 400', async () => {
  const db = world();
  const get = (user, q = {}) => injuries.http({ httpMethod: 'GET', queryStringParameters: { kind: 'injuries', ...q } }, { auth: { user }, db, now: NOW });
  const a = await get(LOU);
  assert.equal(a.statusCode, 200);
  const body = JSON.parse(a.body);
  assert.deepEqual(body.hints.map((h) => h.id), ['media:k1', 'match:p3:m3']);
  assert.equal(body.canEdit, true);
  assert.equal(body.hints[0].host, 'news.example');
  assert.equal(JSON.parse((await get(VIC)).body).canEdit, false);
  assert.deepEqual(JSON.parse((await get(MAYA, { playerId: 'p3' })).body).hints.map((h) => h.id), ['match:p3:m3']);
  assert.equal((await get(PAZ)).statusCode, 403);
  assert.equal((await injuries.http({ httpMethod: 'GET' }, { db })).statusCode, 403, 'no user');
  assert.equal((await get(LOU, { playerId: '../x' })).statusCode, 400);
  assert.equal((await injuries.http({ httpMethod: 'PUT' }, { auth: { user: LOU }, db })).statusCode, 405);
});

test('http: dismiss needs edit, is audited via app, and the hint is gone; 400 and 404 cases', async () => {
  const db = world();
  const post = (user, body) => injuries.http({ httpMethod: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }, { auth: { user }, db, now: NOW, admin });
  assert.equal((await post(VIC, { id: 'media:k1', action: 'dismiss' })).statusCode, 403);
  assert.equal((await post(LOU, '{nope')).statusCode, 400);
  assert.equal((await post(LOU, { id: 'media:k1', action: 'log' })).statusCode, 400);
  assert.equal((await post(LOU, { id: 'bad id', action: 'dismiss' })).statusCode, 400);
  assert.equal((await post(LOU, { id: 'media:zz', action: 'dismiss' })).statusCode, 404);
  const r = await post(MAYA, { id: 'media:k1', action: 'dismiss' });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(JSON.parse(r.body), { hint: { id: 'media:k1', state: 'dismissed' } });
  assert.equal(db.raw.read('app_meta', 'goldaInjuries').hints['media:k1'].by, 'maya@x.com');
  const [row] = db.raw.all('audit');
  assert.equal(row.via, 'app');
  assert.equal(row.by, 'maya@x.com');
  assert.equal(row.collection, 'app_meta');
  assert.ok(!JSON.parse((await injuries.http({ httpMethod: 'GET', queryStringParameters: {} }, { auth: { user: LOU }, db, now: NOW })).body).hints.some((h) => h.id === 'media:k1'));
  assert.equal((await post(LOU, { id: 'media:k1', action: 'dismiss' })).statusCode, 404, 'twice: already gone');
});

test('the note never takes an amount; the money check lets plain injury words through', () => {
  const { hasMoney } = injuries._internal;
  for (const s of ['€200k', '300,000', '8000 shekels', '15,000 ש"ח', '2m fee']) assert.equal(hasMoney(s), true, s);
  for (const s of ['out 3 weeks', 'grade 2 tear', 'back on 12/01', 'ACL, six months']) assert.equal(hasMoney(s), false, s);
});
