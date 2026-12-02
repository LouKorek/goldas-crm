// Golda's projects (wave 3, package A): the four tools through the real agent
// tools (lib/wa-agent.js createTools, its ctx, its audit and its undo_last),
// with the long-work registry switched on for this file only; listFor and
// setStatus; and the app's golda-projects function. Every player, club,
// contact and person here is invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const projects = require('../golda-projects.js');
const { hasMoney, PROJECT_LIMITS } = require('@goldas/domain');

// A registry with this package only, so these tests do not depend on the calls module (the real lib/golda-work.js is on since the wave 3 merge).
const registry = {
  WORK_READY: true, WORK_TOOL_DEFS: projects.TOOL_DEFS, WORK_READ_TOOLS: projects.READ, WORK_TOOL_ACTION: projects.ACTIONS,
  workTools: (ctx) => projects.tools(ctx), workSection: (role, channel) => projects.section(role, channel), MODULES: [projects],
};
const workPath = require.resolve('../golda-work.js');
require.cache[workPath] = { id: workPath, filename: workPath, loaded: true, exports: registry };
const { createTools, toolsFor, systemPrompt } = require('../wa-agent.js');
const fn = require('../../golda-projects.js');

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
const DANI = { name: 'Dani Test', role: 'manager', email: 'dani@x.com', phone: '972500000002' };
const VERA = { name: 'Vera Test', role: 'viewer', email: 'vera@x.com', phone: '972500000003' };

const world = (extra = {}) => timed(fakeDb({
  players: {
    p1: { fullName: 'Noam Barzilai', name: 'Noam Barzilai', stage: 'represented', primaryPosition: 'CM', dob: '2003-05-01', gender: 'Men', currentClub: 'Hapoel Imaginary' },
    p2: { fullName: 'Eitan Fictional', name: 'Eitan Fictional', stage: 'represented', primaryPosition: 'ST', gender: 'Men' },
  },
  clubs: {
    c1: { name: 'Imaginary FC', country: 'Cyprus' },
    c2: { name: 'Invented United', country: 'Cyprus' },
    c3: { name: 'Pretend Athletic', country: 'Cyprus' },
    c4: { name: 'Elsewhere FC', country: 'Greece' },
    c5: { name: 'Removed FC', country: 'Cyprus', deletedAt: '2026-01-01' },
  },
  club_requirements: {
    r1: { clubName: 'Pretend Athletic', clubId: 'c3', leagueCountry: 'Cyprus', requiredPosition: 'CM', status: 'open', gender: 'Men' },
    r2: { clubName: 'Closed Club', leagueCountry: 'Cyprus', requiredPosition: 'CM', status: 'closed' },
  },
  contacts: { k1: { contactName: 'Andreas Madeup', clubId: 'c2', clubName: 'Invented United', contactPhone: '+35799000000' } },
  ...extra,
}));
const tools = (db, identity, turn, pending, channel = 'whatsapp') => createTools({ db, admin, identity, media: null, session: { turn, pending }, assistantName: 'Golda', channel });
const PLAN = { kind: 'club_search', playerId: 'p1', country: 'Cyprus', notes: 'first team, CM' };

async function openOne(db, identity = LOU, input = PLAN) {
  const t1 = tools(db, identity, 1);
  const planned = await t1.run('project_plan', input);
  assert.equal(planned.ok, true, JSON.stringify(planned));
  const t2 = tools(db, identity, 2, t1.state.pending);
  const opened = await t2.run('project_open', {});
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return { opened, t2 };
}

// ── the tools offered and the prompt ──

test('the four tools are offered by role: a viewer reads, an editor plans, opens and updates', () => {
  const names = (role) => toolsFor(role).map((t) => t.name).filter((n) => n.startsWith('project_'));
  assert.deepEqual(names('viewer'), ['project_status']);
  assert.deepEqual(names('manager'), ['project_plan', 'project_open', 'project_status', 'project_update']);
  assert.deepEqual(names('admin'), names('manager'));
  assert.deepEqual(projects.READ, ['project_status']);
  assert.deepEqual(projects.ACTIONS, { project_plan: 'edit', project_open: 'edit', project_update: 'edit' });
});

test('section: off while the long work is off; for an editor the plan, the later yes, the drafts and the briefing; a viewer only reads', () => {
  registry.WORK_READY = false;
  try {
    for (const role of ['viewer', 'manager', 'admin']) assert.equal(projects.section(role, 'whatsapp'), '');
  } finally { registry.WORK_READY = true; }
  const wa = projects.section('manager', 'whatsapp');
  assert.match(wa, /project_plan/);
  assert.match(wa, /LATER message: project_open/);
  assert.match(wa, /never contact a club/);
  assert.match(wa, /outreach_prepare, outreach_link/);
  assert.match(wa, /outreach_log and then project_update/);
  assert.match(wa, /morning briefing/);
  assert.match(wa, /\[\[כפתורים: כן, לפתוח \| לא\]\]/);
  assert.doesNotMatch(projects.section('admin', 'app'), /כפתורים/, 'no WhatsApp buttons in the app');
  const viewer = projects.section('viewer', 'whatsapp');
  assert.match(viewer, /project_status/);
  assert.doesNotMatch(viewer, /project_plan|project_open|project_update/);
  assert.match(systemPrompt('גולדה', LOU, null, [], 'whatsapp'), /project_plan/);
});

// ── project_plan ──

test('project_plan arms the draft and writes nothing: requirement clubs first, the contact known, the web pass asked for', async () => {
  const db = world();
  const dump = () => JSON.stringify([...db.data].filter(([, m]) => m.size).map(([k, m]) => [k, [...m]]));
  const before = dump();
  const t = tools(db, LOU, 1);
  const out = await t.run('project_plan', PLAN);
  assert.equal(out.ok, true);
  assert.equal(out.wrote, false);
  assert.deepEqual(out.plan.stages.map((s) => s.key), ['clubs', 'contacts', 'outreach', 'followup']);
  assert.deepEqual(out.plan.clubs.map((c) => c.name), ['Pretend Athletic', 'Invented United', 'Imaginary FC']);
  assert.match(out.plan.clubs[0].why, /open requirement CM/);
  assert.equal(out.plan.clubs[1].contactKnown, true);
  assert.equal(out.plan.webPass, true, 'fewer than 5 CRM clubs');
  assert.equal(out.plan.lifetimeDays, 45);
  assert.equal(out.rules.goldaContactsClubs, false);
  assert.equal(dump(), before, 'nothing written');
  assert.deepEqual(db.all('golda_projects'), []);
  assert.deepEqual(db.all('audit'), []);
  const armed = t.state.pending.project;
  assert.equal(armed.armedInTurn, 1);
  assert.equal(armed.draft.owner, 'lou@x.com');
  assert.equal(armed.draft.playerName, 'Noam Barzilai');
  assert.ok(Date.now() - armed.at < 5000);
});

test('project_plan refuses money, a missing player or country, and a custom project without steps', async () => {
  const db = world();
  const t = tools(db, LOU, 1);
  assert.equal((await t.run('project_plan', { ...PLAN, notes: 'salary up to 4000 euros' })).code, 'money');
  assert.equal((await t.run('project_plan', { kind: 'club_search', country: 'Cyprus' })).code, 'player_needed');
  assert.equal((await t.run('project_plan', { kind: 'club_search', playerId: 'p1' })).code, 'country_needed');
  assert.equal((await t.run('project_plan', { kind: 'club_search', playerId: 'nobody', country: 'Cyprus' })).code, 'player_not_found');
  assert.equal((await t.run('project_plan', { kind: 'custom', playerId: 'p1', title: 'Move', stages: ['only one'] })).code, 'invalid');
  assert.equal((await t.run('project_plan', { kind: 'custom', playerId: 'p1', stages: ['a', 'b'] })).code, 'title_needed');
  assert.equal(t.state.pending.project, undefined, 'nothing armed');
});

// ── project_open ──

test('project_open is refused in the arming turn, then writes one project and one audit row after the yes', async () => {
  const db = world();
  const t1 = tools(db, LOU, 1);
  await t1.run('project_plan', PLAN);
  const same = await t1.run('project_open', {});
  assert.equal(same.code, 'same_turn');
  assert.deepEqual(db.all('golda_projects'), []);
  assert.deepEqual(db.all('audit'), []);
  assert.ok(t1.state.pending.project, 'the plan still waits');

  const t2 = tools(db, LOU, 2, t1.state.pending);
  const out = await t2.run('project_open', {});
  assert.equal(out.ok, true);
  assert.equal(out.webPass, true);
  assert.equal(out.link, 'https://goldas-crm.netlify.app/players/p1');
  const [p] = db.all('golda_projects');
  assert.equal(p.id, out.id);
  assert.equal(p.status, 'active');
  assert.equal(p.owner, 'lou@x.com');
  assert.equal(p.createdBy, 'lou@x.com');
  assert.equal(p.deletedAt, null);
  assert.deepEqual(p.web, { state: 'queued', attempts: 0, queuedAt: p.createdAt });
  assert.equal(Date.parse(p.expiresAt) - Date.parse(p.createdAt), 45 * 86400000);
  assert.equal(p.clubs.length, 3);
  const rows = db.all('audit');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].action, 'create');
  assert.equal(rows[0].collection, 'golda_projects');
  assert.equal(rows[0].docId, out.id);
  assert.equal(rows[0].batch, 'project_2');
  assert.equal(rows[0].via, 'golda');
  assert.equal(rows[0].actor, 'golda');
  assert.equal(t2.state.pending.project, undefined, 'the pending is cleared');
  assert.equal(t2.state.changed, true);
  assert.deepEqual(db.all('tasks'), [], 'a club search opens no task');
  // A second yes finds nothing armed.
  assert.equal((await tools(db, LOU, 3, t2.state.pending).run('project_open', {})).code, 'nothing_armed');
});

test('a session without a turn number never opens: the yes must be a later, numbered message', async () => {
  const db = world();
  const t1 = tools(db, LOU, undefined);
  await t1.run('project_plan', PLAN);
  assert.equal((await tools(db, LOU, undefined, t1.state.pending).run('project_open', {})).code, 'same_turn');
  assert.deepEqual(db.all('golda_projects'), []);
});

test('an armed plan expires after 24 hours: the tool that finds it drops it', async () => {
  const db = world();
  const t1 = tools(db, LOU, 1);
  await t1.run('project_plan', PLAN);
  const stale = { project: { ...t1.state.pending.project, at: Date.now() - 25 * 3600 * 1000 } };
  const t2 = tools(db, LOU, 2, stale);
  assert.equal((await t2.run('project_open', {})).code, 'expired');
  assert.equal(t2.state.pending.project, undefined);
  assert.deepEqual(db.all('golda_projects'), []);
  // project_status drops it too.
  const t3 = tools(db, LOU, 3, { project: { ...stale.project } });
  const st = await t3.run('project_status', {});
  assert.equal(st.planWaiting, undefined);
  assert.equal(t3.state.pending.project, undefined);
});

test('a custom project opens with one task per stage, all in one batch; one undo_last takes it all back', async () => {
  const db = world();
  const { opened, t2 } = await openOne(db, LOU, { kind: 'custom', playerId: 'p2', title: 'Move to Portugal (fictional)', stages: ['Medical file', 'Visa papers', 'Flights'] });
  assert.equal(opened.tasks, 3);
  assert.equal(opened.webPass, false);
  const tasks = db.all('tasks');
  assert.equal(tasks.length, 3);
  for (const t of tasks) {
    assert.equal(t.projectId, opened.id);
    assert.equal(t.source, 'golda');
    assert.equal(t.owner, 'lou@x.com');
    assert.deepEqual(t.linkedPlayers, ['p2']);
    assert.equal(t.done, false);
    assert.equal(t.priority, 'Normal');
    assert.equal(t.deletedAt, null);
  }
  assert.deepEqual(tasks.map((t) => t.stageKey).sort(), ['s1', 's2', 's3']);
  const [p] = db.all('golda_projects');
  assert.deepEqual(p.stages.map((s) => s.taskId).sort(), tasks.map((t) => t.id).sort(), 'each stage knows its task');
  assert.deepEqual(db.all('audit').map((r) => [r.collection, r.batch]), [['golda_projects', 'project_2'], ['tasks', 'project_2'], ['tasks', 'project_2'], ['tasks', 'project_2']]);

  const undo = await t2.run('undo_last', {});
  assert.equal(undo.undone, 'batch');
  assert.equal(undo.count, 4);
  assert.deepEqual(undo.changes.map((c) => c.collection), ['tasks', 'tasks', 'tasks', 'golda_projects'], 'newest first');
  assert.ok(db.read('golda_projects', opened.id).deletedAt, 'the project goes to the recycle bin');
  for (const t of db.all('tasks')) assert.ok(t.deletedAt, 'and its tasks');
  assert.deepEqual((await tools(db, LOU, 3).run('project_status', {})).projects, []);
});

// ── limits and permissions ──

test('limits: the 4th active project of a writer, the 7th of the agency and a second search for the same player and country are refused with a code', async () => {
  const active = (owner, i, extra = {}) => ({ kind: 'custom', title: `P${i}`, owner, status: 'active', playerId: `x${i}`, target: {}, stages: [], clubs: [], log: [], deletedAt: null, ...extra });
  const three = Object.fromEntries([0, 1, 2].map((i) => [`g${i}`, active('lou@x.com', i)]));
  let r = await tools(world({ golda_projects: three }), LOU, 1).run('project_plan', PLAN);
  assert.deepEqual([r.ok, r.code, r.limit], [false, 'limit_writer', PROJECT_LIMITS.activePerWriter]);
  // Paused, cancelled and deleted ones do not count.
  r = await tools(world({ golda_projects: { ...three, g0: active('lou@x.com', 0, { status: 'paused' }), g1: active('lou@x.com', 1, { deletedAt: 'x' }) } }), LOU, 1).run('project_plan', PLAN);
  assert.equal(r.ok, true);
  const six = Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`g${i}`, active(`other${i % 3}@x.com`, i)]));
  r = await tools(world({ golda_projects: six }), DANI, 1).run('project_plan', PLAN);
  assert.equal(r.code, 'limit_agency');
  const same = { g9: active('dani@x.com', 9, { kind: 'club_search', playerId: 'p1', target: { country: 'cyprus' } }) };
  r = await tools(world({ golda_projects: same }), LOU, 1).run('project_plan', PLAN);
  assert.deepEqual([r.code, r.id], ['duplicate', 'g9']);
  // The limit is checked again at the yes.
  const db = world();
  const t1 = tools(db, LOU, 1);
  await t1.run('project_plan', PLAN);
  for (const [id, p] of Object.entries(three)) await db.collection('golda_projects').doc(id).set(p);
  const t2 = tools(db, LOU, 2, t1.state.pending);
  assert.equal((await t2.run('project_open', {})).code, 'limit_writer');
  assert.equal(t2.state.pending.project, undefined);
  assert.equal(db.all('golda_projects').length, 3);
});

test('a viewer reads projects and cannot plan, open or update one', async () => {
  const db = world();
  const { opened } = await openOne(db);
  const v = tools(db, VERA, 5, { project: { draft: { title: 'x' }, armedInTurn: 1, at: Date.now() } });
  assert.equal((await v.run('project_plan', PLAN)).code, 'not_allowed');
  assert.equal((await v.run('project_open', {})).code, 'not_allowed');
  assert.equal((await v.run('project_update', { id: opened.id, note: 'hello' })).code, 'not_allowed');
  const st = await v.run('project_status', { playerId: 'p1' });
  assert.equal(st.projects.length, 1);
  assert.equal(st.projects[0].id, opened.id);
  assert.equal(st.projects[0].budget.usd, undefined, 'Golda\'s cost is for who may see money');
  assert.equal(db.all('golda_projects').length, 1);
});

// ── project_update and project_status ──

test('project_update: a club answered, a club added, a stage moves by itself; audited in the turn\'s batch; refusals come back as codes', async () => {
  const db = world();
  const { opened } = await openOne(db);
  const t = tools(db, DANI, 3);
  let r = await t.run('project_update', { id: opened.id, club: { name: 'invented united', status: 'contacted' } });
  assert.equal(r.ok, true);
  r = await t.run('project_update', { id: opened.id, club: { name: 'Invented United', status: 'declined', note: 'not interested' } });
  const p1 = db.read('golda_projects', opened.id);
  assert.equal(p1.clubs.find((c) => c.name === 'Invented United').status, 'declined');
  assert.equal(p1.log.at(-1).text, 'club Invented United: contacted → declined · not interested');
  assert.equal(p1.log.at(-1).by, 'dani@x.com');
  assert.equal((await t.run('project_update', { id: opened.id, club: { name: 'Invented United', status: 'contacted' } })).code, 'backwards');
  r = await t.run('project_update', { id: opened.id, club: { name: 'Omonia Fictional' } });
  assert.equal(r.ok, true);
  const added = db.read('golda_projects', opened.id).clubs.at(-1);
  assert.deepEqual([added.name, added.status, added.source, added.why], ['Omonia Fictional', 'candidate', 'web', 'named by the writer']);
  r = await t.run('project_update', { id: opened.id, club: { name: 'Elsewhere FC', status: 'candidate' } });
  assert.equal(db.read('golda_projects', opened.id).clubs.at(-1).clubId, 'c4', 'a CRM club keeps its id');
  // Back from declined on the writer's clear words; then every club still on the list was contacted:
  // the first three stages are done by themselves.
  await t.run('project_update', { id: opened.id, club: { name: 'Invented United', status: 'contacted' }, reopen: true });
  for (const name of ['Pretend Athletic', 'Imaginary FC', 'Omonia Fictional', 'Elsewhere FC']) await t.run('project_update', { id: opened.id, club: { name, status: 'dropped' } });
  assert.deepEqual(db.read('golda_projects', opened.id).stages.map((s) => s.status), ['done', 'done', 'done', 'doing']);
  assert.equal((await t.run('project_update', { id: opened.id, note: 'they offer 300k euros' })).code, 'money');
  assert.equal((await t.run('project_update', { id: 'nope', note: 'x' })).code, 'not_found');
  assert.equal((await t.run('project_update', { id: opened.id })).code, 'nothing_to_change');
  const rows = db.all('audit').filter((a) => a.action === 'update');
  assert.ok(rows.length >= 8);
  assert.ok(rows.every((a) => a.batch === 'project_3' && a.collection === 'golda_projects'));
  assert.ok(rows.every((a) => a.before && a.after && 'clubs' in a.before && 'log' in a.after));
});

test('project_update: pause, resume within the limit with 30 more days, and a custom stage done closes its task', async () => {
  const db = world();
  const { opened } = await openOne(db, LOU, { kind: 'custom', playerId: 'p2', title: 'Visa (fictional)', stages: ['Papers', 'Embassy'] });
  const t = tools(db, LOU, 3);
  await t.run('project_update', { id: opened.id, status: 'paused' });
  assert.equal(db.read('golda_projects', opened.id).status, 'paused');
  const r = await t.run('project_update', { id: opened.id, status: 'active', extend: true });
  assert.equal(r.ok, true);
  const p = db.read('golda_projects', opened.id);
  assert.ok(Math.abs(Date.parse(p.expiresAt) - (Date.now() + 30 * 86400000)) < 60000);
  await t.run('project_update', { id: opened.id, stage: { key: 's1', status: 'done' } });
  const task = db.all('tasks').find((x) => x.stageKey === 's1');
  assert.equal(task.done, true);
  assert.deepEqual(db.read('golda_projects', opened.id).stages.map((s) => s.status), ['done', 'doing']);
  await t.run('project_update', { id: opened.id, status: 'cancelled' });
  assert.equal((await t.run('project_update', { id: opened.id, status: 'active' })).code, 'closed');
});

test('project_status: one in full, the writer\'s own open list, a player\'s projects; a waiting plan is mentioned', async () => {
  const db = world();
  const { opened } = await openOne(db);
  const t = tools(db, LOU, 3);
  const one = await t.run('project_status', { id: opened.id });
  assert.equal(one.project.title, 'Noam Barzilai · Cyprus');
  assert.equal(one.project.clubs.length, 3);
  assert.equal(one.project.web.state, 'queued');
  assert.equal(one.project.budget.usd, 0, 'an admin sees Golda\'s cost');
  assert.deepEqual((await t.run('project_status', {})).projects.map((p) => p.id), [opened.id]);
  assert.deepEqual((await tools(db, DANI, 3).run('project_status', {})).projects, [], 'Dani owns none');
  assert.equal((await tools(db, DANI, 3).run('project_status', { playerId: 'p1' })).projects.length, 1);
  assert.equal((await t.run('project_status', { id: 'nope' })).code, 'not_found');
  const waiting = tools(db, LOU, 4);
  await waiting.run('project_plan', { kind: 'club_search', playerId: 'p2', country: 'Greece' });
  assert.equal((await waiting.run('project_status', {})).planWaiting.kind, 'club_search');
});

test('no money in a project: no money field, no amount in any text', async () => {
  const db = world();
  const { opened } = await openOne(db);
  await tools(db, LOU, 3).run('project_update', { id: opened.id, note: 'call the coach on Sunday' });
  const p = db.read('golda_projects', opened.id);
  const keys = JSON.stringify(p).match(/"([A-Za-z]+)":/g).map((k) => k.slice(1, -2));
  for (const k of ['payments', 'commission', 'fee', 'salary', 'amount', 'transferFee']) assert.ok(!keys.includes(k), k);
  assert.equal(hasMoney(JSON.stringify({ ...p, budget: null })), false);
  assert.deepEqual(Object.keys(p.budget).sort(), ['modelCalls', 'usd', 'webPasses'], 'only Golda\'s own cost counter (plan 3.3)');
});

// ── listFor and setStatus (the app) ──

test('listFor: a player\'s projects for anyone, all for an admin, his own for anyone else', async () => {
  const db = world({ golda_projects: {
    g1: { kind: 'club_search', title: 'A', owner: 'lou@x.com', status: 'active', playerId: 'p1', lastChangeAt: '2026-12-01T00:00:00.000Z', budget: { usd: 0.4 } },
    g2: { kind: 'custom', title: 'B', owner: 'dani@x.com', status: 'paused', playerId: 'p2', lastChangeAt: '2026-12-02T00:00:00.000Z' },
    g3: { kind: 'custom', title: 'C', owner: 'dani@x.com', status: 'active', playerId: 'p1', deletedAt: '2026-12-01' },
  } });
  assert.deepEqual((await projects.listFor(db, { role: 'admin', email: 'lou@x.com' })).map((p) => p.id), ['g1', 'g2']);
  assert.deepEqual((await projects.listFor(db, { role: 'manager', email: 'dani@x.com' })).map((p) => p.id), ['g2']);
  assert.deepEqual((await projects.listFor(db, { role: 'viewer', email: 'vera@x.com', playerId: 'p1' })).map((p) => p.id), ['g1']);
  assert.equal((await projects.listFor(db, { role: 'admin', email: 'lou@x.com' }))[0].budget.usd, 0.4);
  assert.equal((await projects.listFor(db, { role: 'manager', email: 'dani@x.com', playerId: 'p1' }))[0].budget.usd, undefined);
});

test('setStatus: audited, refuses a viewer, a bad status, a closed project and a resume over the limit', async () => {
  const db = world({ golda_projects: { g1: { kind: 'custom', title: 'A', owner: 'dani@x.com', status: 'active', playerId: 'p1', log: [], stages: [], clubs: [] } } });
  const audited = [];
  const audit = async (e) => { audited.push(e); };
  assert.equal((await projects.setStatus(db, { id: 'g1', status: 'paused', who: VERA, audit })).code, 'not_allowed');
  assert.equal((await projects.setStatus(db, { id: 'g1', status: 'done', who: DANI, audit })).code, 'bad_status');
  assert.equal(await projects.setStatus(db, { id: 'nope', status: 'paused', who: DANI, audit }), null);
  const out = await projects.setStatus(db, { id: 'g1', status: 'paused', who: DANI, audit });
  assert.equal(out.ok, true);
  assert.equal(out.project.status, 'paused');
  assert.equal(db.read('golda_projects', 'g1').status, 'paused');
  assert.deepEqual(audited.map((e) => [e.action, e.collection, e.docId, e.before.status, e.after.status]), [['update', 'golda_projects', 'g1', 'active', 'paused']]);
  // Three others of Dani's are active now: resuming would be a fourth.
  for (const i of [1, 2, 3]) await db.collection('golda_projects').doc(`o${i}`).set({ kind: 'custom', title: `O${i}`, owner: 'dani@x.com', status: 'active', playerId: `q${i}` });
  assert.equal((await projects.setStatus(db, { id: 'g1', status: 'active', who: DANI, audit })).code, 'limit_writer');
  await projects.setStatus(db, { id: 'o1', status: 'cancelled', who: DANI, audit });
  assert.equal((await projects.setStatus(db, { id: 'o1', status: 'active', who: DANI, audit })).code, 'closed');
});

test('"continue" on a project the follow-up paused at the end of its life: 30 more days, from the app and from Golda', async () => {
  // Paused by lib/golda-project-run.js (engines/projectProgress): status paused, pausedReason expired.
  const ran = { kind: 'custom', title: 'A', owner: 'dani@x.com', status: 'paused', pausedReason: 'expired', pausedAt: '2026-12-01T05:00:00.000Z',
    playerId: 'p1', log: [], stages: [], clubs: [], expiresAt: '2026-12-01T05:00:00.000Z' };
  const now = new Date('2026-12-02T08:00:00.000Z');
  const in30 = '2027-01-01T08:00:00.000Z';
  const db = world({ golda_projects: { g1: { ...ran }, g2: { ...ran } } });
  const audited = [];
  const out = await projects.setStatus(db, { id: 'g1', status: 'active', who: DANI, audit: async (e) => { audited.push(e); }, now });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(db.read('golda_projects', 'g1').expiresAt, in30, 'the app\'s Continue gives 30 more days');
  assert.equal(db.read('golda_projects', 'g1').pausedReason, null);
  assert.equal(out.project.expiresAt, in30);
  assert.equal(audited[0].before.expiresAt, ran.expiresAt, 'the old date is kept for undo');
  // Golda's project_update with status active and no extend: the same 30 days.
  const t = tools(db, DANI, 5);
  const r = await t.run('project_update', { id: 'g2', status: 'active' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(Date.parse(db.read('golda_projects', 'g2').expiresAt) > Date.now() + 29 * 86400000, 'past the next morning\'s check');
  assert.equal(db.read('golda_projects', 'g2').pausedReason, null);
});

// ── the golda-projects function ──

const call = (user, method, { query = {}, body } = {}, db) => fn._handle(
  { httpMethod: method, queryStringParameters: query, body: body === undefined ? undefined : JSON.stringify(body) },
  { auth: { user } }, { db, admin },
);

test('golda-projects: GET lists, POST pauses and is audited via the app; a viewer, a bad body and an unknown id are refused', async () => {
  const db = world({ golda_projects: { g1: { kind: 'club_search', title: 'Noam · Cyprus', owner: 'lou@x.com', status: 'active', playerId: 'p1', log: [], stages: [], clubs: [] } } });
  let r = await call(VERA, 'GET', { query: { playerId: 'p1' } }, db);
  assert.equal(r.statusCode, 200);
  const body = JSON.parse(r.body);
  assert.deepEqual(body.projects.map((p) => p.id), ['g1']);
  assert.equal(body.canEdit, false);
  assert.equal((await call(VERA, 'GET', { query: { playerId: '../x' } }, db)).statusCode, 400);
  assert.equal((await call(VERA, 'POST', { body: { id: 'g1', status: 'paused' } }, db)).statusCode, 403);
  assert.equal((await call(DANI, 'POST', { body: { id: 'g1', status: 'done' } }, db)).statusCode, 400);
  assert.equal((await call(DANI, 'POST', { body: { id: 'nope', status: 'paused' } }, db)).statusCode, 404);
  assert.equal((await call(DANI, 'DELETE', {}, db)).statusCode, 405);
  r = await call(DANI, 'POST', { body: { id: 'g1', status: 'paused' } }, db);
  assert.equal(r.statusCode, 200);
  assert.equal(JSON.parse(r.body).project.status, 'paused');
  const [row] = db.all('audit');
  assert.deepEqual([row.action, row.collection, row.docId, row.via, row.by, row.before.status, row.after.status], ['update', 'golda_projects', 'g1', 'app', 'dani@x.com', 'active', 'paused']);
  await call(DANI, 'POST', { body: { id: 'g1', status: 'cancelled' } }, db);
  r = await call(DANI, 'POST', { body: { id: 'g1', status: 'active' } }, db);
  assert.equal(r.statusCode, 409);
  assert.equal(JSON.parse(r.body).error, 'closed');
});
