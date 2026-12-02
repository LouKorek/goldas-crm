// The development plan (wave 5, package A): devplan_review checks a plan
// draft, arms it and writes nothing (a candidate and an amount of money are
// refused); devplan_save, in a later message only, writes devPlan on the player
// once, audited with its before, and one undo_last takes it back; an old draft
// expires; a plan changed by someone else since the draft is not overwritten;
// a viewer reads and changes nothing; devplan_get lists what is due and gives
// one plan with the match record a review goes over.
// The tools run through lib/wa-agent.js with the registry holding only this
// module, switched on with _internal.flags.on (PLAN_READY stays false until
// the merge). People and clubs are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const devplan = require('../golda-devplan.js');
const domain = require('@goldas/domain');
const workPath = require.resolve('../golda-work.js');
require.cache[workPath] = { id: workPath, filename: workPath, loaded: true, exports: {
  WORK_READY: true, WORK_TOOL_DEFS: devplan._internal.DEFS, WORK_READ_TOOLS: devplan._internal.READ_ON, WORK_TOOL_ACTION: devplan._internal.ACTIONS_ON,
  workTools: (ctx) => devplan.tools(ctx), workSection: (role, channel) => devplan.section(role, channel, { ready: true }), MODULES: [devplan],
} };
const { createTools, toolsFor } = require('../wa-agent.js');

const on = (v = true) => { devplan._internal.flags.on = v; };
on();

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
const MAYA = { name: 'Maya Test', role: 'manager', email: 'maya@x.com', phone: '972500000002' };
const VIC = { name: 'Vic Test', role: 'viewer', email: 'vic@x.com', phone: '972500000003' };
const DAY = 864e5;
const day = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(Date.now() + n * DAY));

/** A stored plan whose review was due three days ago. */
const DUE_PLAN = () => ({
  status: 'active', reviewEveryDays: 30, nextReview: day(-3), lastReviewAt: day(-33),
  goals: [{ id: 'g1', area: 'technical', title: 'Left foot', measure: 'Crosses with the left in matches', targetDate: '2030-03-31', status: 'open', progress: 25, doneAt: null }],
  notes: [{ id: 'n1', at: `${day(-33)}T09:00:00.000Z`, by: 'golda', text: 'Started with the coach', review: true }],
  createdAt: `${day(-63)}T09:00:00.000Z`, createdBy: 'golda', updatedAt: `${day(-33)}T09:00:00.000Z`, updatedBy: 'golda',
});

const world = () => {
  const raw = fakeDb({
    players: {
      p1: { fullName: 'Yossi Fictional', stage: 'represented', gender: 'Men' },
      p2: { fullName: 'Eli Invented', stage: 'represented', gender: 'Men', devPlan: DUE_PLAN() },
      c1: { fullName: 'Tom Candidate', stage: 'tracking', status: 'Initial Talks' },
      gone: { fullName: 'Old One', stage: 'represented', deletedAt: 5, devPlan: DUE_PLAN() },
    },
    matches: {
      m1: { date: day(-20), homeTeam: 'FC Imaginary', awayTeam: 'Invented United', linkedPlayers: ['p2'], playerStats: { p2: { minutes: 90, goals: 1 } } },
      m2: { date: day(-10), homeTeam: 'FC Imaginary', awayTeam: 'Made-Up City', linkedPlayers: ['p2'], playerStats: { p2: { minutes: 64 } } },
      m3: { date: day(-50), homeTeam: 'FC Imaginary', awayTeam: 'Old Rovers', linkedPlayers: ['p2'], playerStats: { p2: { minutes: 90 } } },
    },
    app_users: { 'lou@x.com': { role: 'admin' }, 'maya@x.com': { role: 'manager' }, 'vic@x.com': { role: 'viewer' } },
  });
  return Object.assign(timed(raw), { raw });
};
const toolsAt = (db, turn, { identity = LOU, pending } = {}) => createTools({ db, admin, identity, session: { turn, ...(pending ? { pending } : {}) }, assistantName: 'Golda', channel: 'whatsapp' });

// "build a development plan for Yossi: left foot, and 8 full matches by March"
const DRAFT = { playerId: 'p1', addGoals: [
  { area: 'technical', title: 'Left foot', measure: 'Crosses and passes with the left in matches', targetDate: '2030-03-31' },
  { area: 'physical', title: '8 full matches', measure: '90 minutes in 8 league matches', targetDate: '2030-03-31' },
] };
const auditRows = (db) => db.raw.all('audit');

// ── hidden until the merge ──

test('PLAN_READY is on: the module shows its three tools; the runtime switch still hides them', () => {
  assert.equal(devplan.PLAN_READY, true);
  assert.deepEqual(devplan.TOOL_DEFS.map((d) => d.name), ['devplan_get', 'devplan_review', 'devplan_save']);
  assert.deepEqual(devplan.READ, ['devplan_get']);
  assert.deepEqual(devplan.ACTIONS, { devplan_review: 'edit', devplan_save: 'edit' });
  assert.deepEqual(devplan._internal.DEFS.map((d) => d.name), ['devplan_get', 'devplan_review', 'devplan_save']);
  assert.deepEqual(devplan._internal.READ_ON, ['devplan_get']);
  assert.deepEqual(devplan._internal.ACTIONS_ON, { devplan_review: 'edit', devplan_save: 'edit' });
  on(false);
  try {
    assert.deepEqual(devplan.tools({ db: world(), role: 'admin', state: { pending: {} }, identity: LOU, turnId: 1 }), {});
    for (const ch of ['whatsapp', 'app']) assert.equal(devplan.section('admin', ch), '');
  } finally { on(); }
});

test('every definition is one the model can take', () => {
  for (const d of devplan._internal.DEFS) {
    assert.match(d.name, /^devplan_[a-z]+$/);
    assert.equal(d.input_schema.type, 'object');
    assert.ok(d.description.length > 40);
  }
});

// ── devplan_review ──

test('devplan_review: builds the plan, arms it, returns the exact changes, and writes nothing', async () => {
  const db = world();
  const before = db.raw.read('players', 'p1');
  const t = toolsAt(db, 4, { identity: MAYA });
  const out = await t.run('devplan_review', { draft: DRAFT });
  assert.equal(out.ok, true);
  assert.equal(out.creates, true);
  assert.deepEqual(out.player, { id: 'p1', name: 'Yossi Fictional' });
  assert.equal(out.plan.status, 'active');
  assert.equal(out.plan.reviewEveryDays, 30);
  assert.equal(out.plan.nextReview, day(30));
  assert.deepEqual(out.plan.goals.map((g) => [g.id, g.area, g.targetDate, g.status, g.progress]), [['g1', 'technical', '2030-03-31', 'open', 0], ['g2', 'physical', '2030-03-31', 'open', 0]]);
  assert.equal(out.changes.length, 3);
  assert.ok(out.changes[0].startsWith('plan created'));
  // Armed on the conversation, for a later message.
  const p = t.state.pending.devplan;
  assert.equal(p.armedInTurn, 4);
  assert.deepEqual(p.draft, DRAFT);
  assert.equal(p.base, null);
  // Nothing written.
  assert.deepEqual(db.raw.read('players', 'p1'), before);
  assert.equal(auditRows(db).length, 0);
  // Without a draft: the one that is waiting.
  const again = await t.run('devplan_review', {});
  assert.equal(again.pending, true);
  assert.equal(again.armedThisMessage, true);
  assert.equal(again.plan.goals.length, 2);
});

test('devplan_review: a candidate is refused with the reason; an unknown player is not found', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  const out = await t.run('devplan_review', { draft: { ...DRAFT, playerId: 'c1' } });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'not_represented');
  assert.equal(out.stage, 'in_process');
  assert.equal(t.state.pending.devplan, undefined, 'nothing armed');
  assert.equal((await t.run('devplan_review', { draft: { ...DRAFT, playerId: 'nobody' } })).code, 'not_found');
  assert.equal((await t.run('devplan_review', { draft: { ...DRAFT, playerId: 'gone' } })).code, 'not_found', 'a deleted player');
  assert.equal(db.raw.read('players', 'c1').devPlan, undefined);
});

test('devplan_review: an amount of money is refused and nothing is armed or written', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  const out = await t.run('devplan_review', { draft: { playerId: 'p1', addGoals: [{ area: 'career', title: 'A contract of 20,000 euro a month' }] } });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'money');
  assert.equal(out.field, 'title');
  assert.match(out.instruction, /without the sum/);
  assert.equal(t.state.pending.devplan, undefined);
  const note = await t.run('devplan_review', { draft: { playerId: 'p2', note: { text: 'ביקש 50 אלף שקל בעונה' } } });
  assert.equal(note.code, 'money');
  assert.equal(db.raw.read('players', 'p1').devPlan, undefined);
  assert.equal(auditRows(db).length, 0);
});

test('devplan_review: an 11th goal and a past date are refused with their codes', async () => {
  const db = world();
  const t = toolsAt(db, 1);
  const many = Array.from({ length: 11 }, (_, i) => ({ area: 'tactical', title: `Goal ${i + 1}` }));
  assert.equal((await t.run('devplan_review', { draft: { playerId: 'p1', addGoals: many } })).code, 'too_many_goals');
  assert.equal((await t.run('devplan_review', { draft: { playerId: 'p1', addGoals: [{ area: 'mental', title: 'Calm', targetDate: '2020-01-01' }] } })).code, 'past_date');
  assert.equal((await t.run('devplan_review', { draft: { playerId: 'p2', updateGoals: [{ id: 'g9', progress: 50 }] } })).code, 'unknown_goal');
  assert.equal(t.state.pending.devplan, undefined);
});

test('devplan_review keeps only the parts of a draft it knows', () => {
  assert.deepEqual(devplan._internal.pickDraft({ playerId: 'p1', addGoals: [], markReviewed: false, junk: 'x', note: null }), { playerId: 'p1', addGoals: [] });
});

// ── devplan_save ──

async function arm(db, draft = DRAFT, identity = LOU) {
  const t1 = toolsAt(db, 1, { identity });
  const r = await t1.run('devplan_review', { draft });
  assert.equal(r.ok, true, JSON.stringify(r));
  return t1.state.pending;
}

test('devplan_save: refused in the arming message; in a later one it writes devPlan once, audited, and clears the draft', async () => {
  const db = world();
  const t1 = toolsAt(db, 1);
  await t1.run('devplan_review', { draft: DRAFT });
  await assert.rejects(() => t1.run('devplan_save', {}), /same message/);
  assert.equal(db.raw.read('players', 'p1').devPlan, undefined);

  const t2 = toolsAt(db, 2, { pending: t1.state.pending });
  const out = await t2.run('devplan_save', {});
  assert.equal(out.saved, true);
  assert.equal(out.nextReview, day(30));
  assert.equal(t2.state.pending.devplan, undefined, 'the pending draft is cleared');
  const plan = db.raw.read('players', 'p1').devPlan;
  assert.equal(plan.goals.length, 2);
  assert.equal(plan.nextReview, day(30));
  assert.equal(plan.createdBy, 'golda');
  assert.ok(domain.devPlanSchema.safeParse(plan).success, 'the stored plan fits the schema');
  assert.equal(db.raw.read('players', 'p1').lastEditedBy, 'lou@x.com');
  const rows = auditRows(db);
  assert.equal(rows.length, 1, 'one audited write');
  assert.deepEqual(rows[0].before, { devPlan: null });
  assert.deepEqual(rows[0].after.devPlan.goals.map((g) => g.title), ['Left foot', '8 full matches']);
  assert.equal(rows[0].collection, 'players');
  assert.equal(rows[0].via, 'golda');
  // A second save finds nothing waiting.
  await assert.rejects(() => toolsAt(db, 3).run('devplan_save', {}), /no development plan draft/);
});

test('undo_last after devplan_save takes the plan back (a new plan is removed, an old one restored)', async () => {
  const db = world();
  const pending = await arm(db);
  await toolsAt(db, 2, { pending }).run('devplan_save', {});
  const u = await toolsAt(db, 3).run('undo_last', {});
  assert.equal(u.undone, 'batch');
  assert.equal(db.raw.read('players', 'p1').devPlan, undefined, 'the new plan is gone');

  const was = db.raw.read('players', 'p2').devPlan;
  const p2 = await arm(db, { playerId: 'p2', updateGoals: [{ id: 'g1', progress: 50, status: 'on_track' }], note: { text: 'Two full matches this month' }, markReviewed: true });
  const saved = await toolsAt(db, 5, { pending: p2 }).run('devplan_save', {});
  assert.equal(saved.saved, true);
  assert.equal(db.raw.read('players', 'p2').devPlan.lastReviewAt, day(0));
  assert.equal(db.raw.read('players', 'p2').devPlan.nextReview, day(30));
  await toolsAt(db, 6).run('undo_last', {});
  assert.deepEqual(db.raw.read('players', 'p2').devPlan, was, 'the old plan is back as it was');
});

test('devplan_save: an expired draft is dropped and nothing is written; cancel drops it too', async () => {
  const db = world();
  const pending = await arm(db);
  const old = { devplan: { ...pending.devplan, at: Date.now() - 25 * 36e5 } };
  const t = toolsAt(db, 2, { pending: old });
  await assert.rejects(() => t.run('devplan_save', {}), /24 hours/);
  assert.equal(t.state.pending.devplan, undefined, 'the expired draft is deleted');
  assert.equal(db.raw.read('players', 'p1').devPlan, undefined);

  const again = await arm(db);
  const tc = toolsAt(db, 2, { pending: again });
  assert.deepEqual(await tc.run('devplan_save', { cancel: true }), { saved: false, dropped: true });
  assert.equal(tc.state.pending.devplan, undefined);
  assert.equal(auditRows(db).length, 0);
});

test('devplan_save: a plan someone changed since the draft is not overwritten', async () => {
  const db = world();
  const pending = await arm(db, { playerId: 'p2', note: { text: 'A good week' } });
  // The plan card saved something in between.
  const p = db.raw.read('players', 'p2').devPlan;
  await db.collection('players').doc('p2').update({ devPlan: { ...p, updatedAt: new Date().toISOString(), notes: [{ id: 'n2', at: new Date().toISOString(), by: 'maya@x.com', text: 'From the app' }, ...p.notes] } });
  const t = toolsAt(db, 2, { pending });
  await assert.rejects(() => t.run('devplan_save', {}), /changed by someone else/);
  assert.equal(t.state.pending.devplan, undefined);
  assert.equal(db.raw.read('players', 'p2').devPlan.notes[0].text, 'From the app');
  assert.equal(auditRows(db).length, 0);
});

// ── roles ──

test('a viewer reads plans and changes nothing; the player\'s own role gets nothing', async () => {
  const db = world();
  const v = toolsAt(db, 1, { identity: VIC });
  const got = await v.run('devplan_get', { playerId: 'p2' });
  assert.equal(got.plan.goals.length, 1);
  await assert.rejects(() => v.run('devplan_review', { draft: DRAFT }), /viewer/);
  assert.equal(v.state.pending.devplan, undefined);
  const pending = await arm(db);
  await assert.rejects(() => toolsAt(db, 2, { identity: VIC, pending }).run('devplan_save', {}), /viewer/);
  assert.equal(db.raw.read('players', 'p1').devPlan, undefined);
  assert.equal(auditRows(db).length, 0);
  // The definitions the model gets for each role.
  const names = (role) => toolsFor(role).map((d) => d.name).filter((n) => n.startsWith('devplan_'));
  assert.deepEqual(names('viewer'), ['devplan_get']);
  assert.deepEqual(names('manager'), ['devplan_get', 'devplan_review', 'devplan_save']);
  // A player's identity is refused even if a tool were reached.
  const asPlayer = devplan.tools({ db, admin, role: 'viewer', identity: { role: 'player', name: 'Yossi' }, state: { pending: {} }, turnId: 1, audit: async () => {} });
  await assert.rejects(() => asPlayer.devplan_get({ playerId: 'p2' }), /team only/);
});

// ── devplan_get ──

test('devplan_get: the plans that need a review, and one plan with the record since the last review', async () => {
  const db = world();
  const t = toolsAt(db, 1, { identity: VIC });
  const due = await t.run('devplan_get', { due: true });
  assert.equal(due.count, 1);
  assert.equal(due.plans[0].playerId, 'p2');
  assert.equal(due.plans[0].name, 'Eli Invented');
  assert.equal(due.plans[0].reviewDue, true);
  assert.equal(due.plans[0].daysToReview, -3);
  assert.ok(!due.plans.some((r) => r.playerId === 'gone'), 'a deleted player is not listed');

  const one = await t.run('devplan_get', { playerId: 'p2' });
  assert.equal(one.summary.reviewDue, true);
  assert.equal(one.notes.length, 1);
  assert.equal(one.link, 'https://goldas-crm.netlify.app/players/p2');
  // Since the last review (33 days ago): two matches, one of them full; the older one is out.
  assert.deepEqual(one.matchesSinceReview, { since: day(-33), apps: 2, minutes: 154, fullMatches: 1, goals: 1, assists: 0 });

  const none = await t.run('devplan_get', { playerId: 'p1' });
  assert.equal(none.plan, null);
  assert.equal(none.represented, true);
  assert.equal((await t.run('devplan_get', { playerId: 'c1' })).represented, false);

  // Saved and reviewed: nothing is due any more.
  const pending = await arm(db, { playerId: 'p2', markReviewed: true, note: { text: 'Reviewed' } });
  await toolsAt(db, 2, { pending }).run('devplan_save', {});
  const after = await toolsAt(db, 3).run('devplan_get', { due: true });
  assert.equal(after.count, 0);
  assert.ok(after.note);
});

// ── the prompt ──

test('section: the editor rules for who may edit, the read-only line for a viewer, nothing for a player', () => {
  const admin = devplan.section('admin', 'whatsapp', { ready: true });
  for (const k of ['devplan_review', 'devplan_save', 'LATER', 'markReviewed', 'No money in a plan', 'undo_last']) assert.ok(admin.includes(k), k);
  assert.equal(devplan.section('manager', 'app', { ready: true }).includes('here in the app'), true);
  const viewer = devplan.section('viewer', 'whatsapp', { ready: true });
  assert.ok(viewer.includes('devplan_get'));
  assert.ok(viewer.includes('a viewer cannot change one'));
  assert.ok(!viewer.includes('devplan_review'));
  assert.equal(devplan.section('player', 'whatsapp', { ready: true }), '');
  assert.equal(devplan.section('admin', 'whatsapp', { ready: false }), '');
});
