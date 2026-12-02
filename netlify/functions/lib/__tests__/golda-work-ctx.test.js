// Wave 3's scaffold (plan 3.3): the ctx lib/wa-agent.js hands the packages of
// lib/golda-work.js, the audit batch (several rows of one change, written with
// one batch id) that one undo_last takes back whole, newest first, and the
// shared pending bag that comes back from runAgent. The registry is replaced
// here by a probe package whose one tool writes the way a call note will: a
// note in interactions, a touch on the contact and a task. People and clubs are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

// The probe package, in place of lib/golda-work.js (switched on, one module).
let lastCtx = null;
const probe = {
  TOOL_DEFS: [{ name: 'probe_save', description: 'test only', input_schema: { type: 'object', properties: {}, additionalProperties: false } }],
  READ: [],
  ACTIONS: { probe_save: 'edit' },
  tools: (ctx) => ({
    async probe_save({ arm = false } = {}) {
      lastCtx = ctx;
      if (arm) { ctx.state.pending.call = { draft: { summary: 'a trial in March' }, armedInTurn: ctx.turnId, at: 1764000000000 }; return { armed: true }; }
      const batch = `call_${ctx.turnId}`;
      const { db } = ctx;
      const note = { kind: 'call', playerId: 'p1', clubId: 'c1', text: 'Trial in March (fictional)', by: ctx.identity.email, at: '2026-12-02T09:00:00.000Z' };
      const ref = db.collection('interactions').doc('i1');
      await ref.set(note);
      await ctx.audit({ action: 'create', collection: 'interactions', docId: 'i1', before: null, after: note }, batch);
      const contact = (await db.collection('contacts').doc('k1').get()).data();
      const touches = [...(contact.touches || []), { id: 't1', at: '2026-12-02T09:00:00.000Z', channel: 'call', by: ctx.identity.email, playerId: 'p1' }];
      await db.collection('contacts').doc('k1').update({ touches });
      await ctx.audit({ action: 'update', collection: 'contacts', docId: 'k1', before: { touches: contact.touches || null }, after: { touches } }, batch);
      const task = { title: 'Send the trial dates (fictional)', owner: ctx.identity.email, status: 'open' };
      await db.collection('tasks').doc('tk1').set(task);
      await ctx.audit({ action: 'create', collection: 'tasks', docId: 'tk1', before: null, after: task }, batch);
      delete ctx.state.pending.call;
      ctx.state.changed = true;
      return { saved: true };
    },
  }),
  section: () => '',
};
const workPath = require.resolve('../golda-work.js');
require.cache[workPath] = { id: workPath, filename: workPath, loaded: true, exports: {
  WORK_READY: true, WORK_TOOL_DEFS: probe.TOOL_DEFS, WORK_READ_TOOLS: probe.READ, WORK_TOOL_ACTION: probe.ACTIONS,
  workTools: (ctx) => probe.tools(ctx), workSection: () => '', MODULES: [probe],
} };
const { createTools, runAgent, toolsFor } = require('../wa-agent.js');

// The fake keeps plain values; the audit rows' time is a number turned back into a Timestamp here.
let clock = 1764000000000;
const admin = { firestore: { FieldValue: { serverTimestamp: () => ++clock, delete: () => undefined } } };
function timed(db) {
  const wrap = (q) => ({ ...q, where: (...a) => wrap(q.where(...a)), get: async () => {
    const s = await q.get();
    return { docs: s.docs.map((d) => ({ ...d, data: () => { const v = d.data(); return { ...v, at: typeof v.at === 'number' ? { toMillis: () => v.at } : v.at }; } })) };
  } });
  return { ...db, collection: (path) => { const c = db.collection(path); return path === 'audit' ? { ...wrap(c), doc: c.doc, add: c.add } : c; } };
}
const LOU = { name: 'Lou Test', role: 'admin', email: 'lou@x.com', phone: '972500000001' };
const world = () => timed(fakeDb({
  players: { p1: { fullName: 'Noam Barzilai (fictional)', notes: 'old note' } },
  contacts: { k1: { contactName: 'Dana Invented', clubName: 'FC Imaginary', touches: [{ id: 't0', at: '2026-11-01T09:00:00.000Z', channel: 'whatsapp' }] } },
}));

test('the ctx every wave 3 package gets: the plan\'s shape, with the turn and the writer\'s language', async () => {
  const db = world();
  const session = { turn: 7, pending: { project: { draft: { title: 'x' }, armedInTurn: 6, at: 1 } } };
  const media = { transcript: 'invented words', recording: { minutes: 3 } };
  const tools = createTools({ db, admin, identity: LOU, media, session, assistantName: 'Golda', channel: 'app', turnText: 'תשמרי את השיחה' });
  await tools.run('probe_save', { arm: true });
  assert.deepEqual(Object.keys(lastCtx).sort(), ['admin', 'audit', 'can', 'channel', 'db', 'identity', 'lang', 'media', 'role', 'session', 'state', 'turnId']);
  assert.equal(lastCtx.turnId, 7);
  assert.equal(lastCtx.lang, 'he');
  assert.equal(lastCtx.channel, 'app');
  assert.equal(lastCtx.role, 'admin');
  assert.equal(lastCtx.media, media, 'the recording\'s transcript reaches the package');
  assert.equal(lastCtx.can('admin', 'edit'), true);
  assert.equal(lastCtx.state, tools.state);
  assert.deepEqual(Object.keys(tools.state.pending).sort(), ['call', 'project'], 'the bag starts from the session and takes the new draft');
  assert.notEqual(tools.state.pending, session.pending, 'a copy: the session object is not changed in place');
  assert.ok(toolsFor('admin').some((t) => t.name === 'probe_save') && !toolsFor('viewer').some((t) => t.name === 'probe_save'), 'permissions from ACTIONS');
});

test('undo_last takes back a whole batch, newest first, and only that batch', async () => {
  const db = world();
  // An earlier change of the same writer, outside the batch.
  const first = createTools({ db, admin, identity: LOU, session: { turn: 1 }, assistantName: 'Golda' });
  await first.run('update', { collection: 'players', id: 'p1', data: { notes: 'new note' } });
  const tools = createTools({ db, admin, identity: LOU, session: { turn: 2 }, assistantName: 'Golda' });
  assert.deepEqual(await tools.run('probe_save', {}), { saved: true });
  const rows = db.all('audit').filter((r) => r.batch);
  assert.deepEqual(rows.map((r) => [r.collection, r.batch, r.batchSeq, r.via, r.actor]), [
    ['interactions', 'call_2', 1, 'golda', 'golda'], ['contacts', 'call_2', 2, 'golda', 'golda'], ['tasks', 'call_2', 3, 'golda', 'golda']]);
  assert.deepEqual(rows[1].fields, ['touches']);

  const later = createTools({ db, admin, identity: LOU, session: { turn: 3 }, assistantName: 'Golda' });
  const undone = await later.run('undo_last', {});
  assert.deepEqual(undone, { undone: 'batch', batch: 'call_2', count: 3, changes: [
    { undone: 'create', collection: 'tasks', id: 'tk1' },
    { undone: 'update', collection: 'contacts', id: 'k1' },
    { undone: 'create', collection: 'interactions', id: 'i1' },
  ] });
  assert.equal(db.read('interactions', 'i1'), undefined, 'the call note is gone');
  assert.ok(db.read('tasks', 'tk1').deletedAt, 'the task goes to the recycle bin, like any task');
  assert.deepEqual(db.read('contacts', 'k1').touches.map((t) => t.id), ['t0'], 'the touch is taken back');
  assert.ok(db.all('audit').filter((r) => r.batch).every((r) => r.undone === true));
  assert.equal(db.read('players', 'p1').notes, 'new note', 'the change before the batch stays');
  // The next undo reaches the change before it.
  const again = await later.run('undo_last', {});
  assert.equal(again.undone, 'update');
  assert.equal(db.read('players', 'p1').notes, 'old note');
  assert.deepEqual(await later.run('undo_last', {}), { nothingToUndo: true });
});

test('a project row in the audit is undone to the recycle bin; the generic tools never reach golda_projects or interactions', async () => {
  const db = world();
  await db.collection('golda_projects').doc('g1').set({ title: 'Club search (fictional)', status: 'active', deletedAt: null });
  await db.collection('audit').add({ action: 'create', collection: 'golda_projects', docId: 'g1', before: null, after: { title: 'x' },
    actor: 'golda', onBehalfOf: LOU.email, undone: false, at: ++clock, batch: 'project_5', batchSeq: 1 });
  const tools = createTools({ db, admin, identity: LOU, session: { turn: 6 }, assistantName: 'Golda' });
  assert.equal((await tools.run('undo_last', {})).count, 1);
  assert.ok(db.read('golda_projects', 'g1').deletedAt, 'soft-deleted, kept for the recycle bin');
  for (const collection of ['golda_projects', 'interactions']) {
    await assert.rejects(tools.run('create', { collection, data: { title: 'x' } }), /unknown collection/);
    await assert.rejects(tools.run('list', { collection }), /unknown collection/);
  }
});

test('runAgent returns the pending bag the tools left, armed in this turn', async () => {
  const db = world();
  let n = 0;
  const client = { beta: { messages: { stream: () => ({ finalMessage: async () => (n++ === 0
    ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'probe_save', input: { arm: true } }], usage: {} }
    : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Here is what I will save. Save it?' }], usage: {} }) }) } } };
  const out = await runAgent({ db, admin, identity: LOU, text: 'save the call', session: { turn: 9, history: [] }, assistantName: 'Golda', client, channel: 'whatsapp', memories: [], factCheck: false });
  assert.deepEqual(out.pending, { call: { draft: { summary: 'a trial in March' }, armedInTurn: 9, at: 1764000000000 } });
});
