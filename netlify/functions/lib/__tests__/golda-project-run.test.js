// The daily follow-up of Golda's projects and their web pass for clubs
// (lib/golda-project-run.js): follow-up tasks with their daily cap, one run a
// day changes nothing a second time, silence when nothing moved, a pause at the
// end of a project's life, and a web pass that respects the day's ceiling, the
// project's budget and its tries, keeps only clubs with a page the search
// returned, and is put back when its run died. A fake Firestore and a fake model
// client: no network. Invented people and clubs only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');

let DB;
stubFirestore(() => DB);
const run = require('../golda-project-run.js');
const { runDue, forBriefing } = run;

const NOW = Date.parse('2026-12-02T08:00:00Z');   // 10:00 in Israel
const TODAY = '2026-12-02';
const DAY = 86400000;
const MIN = 60000;
const ago = (n) => new Date(NOW - n * DAY).toISOString();
const WRITER = { email: 'writer@example.test', name: 'Noa Writer', role: 'manager' };
const OTHER = 'other@example.test';

/**
 * fake-firestore compares a field by its name only; the module asks for nested
 * fields ('web.state') as Firestore allows. This wrapper reads dotted paths.
 */
function withPaths(db) {
  const read = (o, p) => p.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o);
  const query = (path, filters) => ({
    where: (f, op, v) => query(path, [...filters, [f, op, v]]),
    limit: () => query(path, filters),
    orderBy: () => query(path, filters),
    get: async () => {
      const snap = await db.collection(path).get();
      return { docs: snap.docs.filter((d) => filters.every(([f, op, v]) => (op === '==' ? read(d.data(), f) === v : true))) };
    },
  });
  return { ...db, collection: (path) => ({ ...db.collection(path), where: (f, op, v) => query(path, [[f, op, v]]) }) };
}

const club = (name, over = {}) => ({ name, clubId: '', country: 'Cyprus', source: 'crm', sourceUrl: '', why: '', status: 'candidate', contactId: '', lastTouchAt: null, taskId: '', ...over });
const project = (over = {}) => ({
  kind: 'club_search', title: 'Dani Testman: a club in Cyprus', owner: WRITER.email, status: 'active',
  playerId: 'p1', playerName: 'Dani Testman', target: { country: 'Cyprus', league: '', notes: '' },
  stages: [
    { key: 'clubs', title: 'Suitable clubs', status: 'done', doneAt: ago(10) },
    { key: 'contacts', title: 'Contacts', status: 'doing', doneAt: null },
    { key: 'outreach', title: 'Outreach drafts', status: 'todo', doneAt: null },
    { key: 'followup', title: 'Follow-up', status: 'todo', doneAt: null },
  ],
  clubs: [club('Apollon Testa', { clubId: 'c-apo' }), club('Omonia Exempla', { clubId: 'c-omo' })],
  log: [], budget: { modelCalls: 0, usd: 0, webPasses: 0 }, web: { state: 'none', attempts: 0 },
  reported: null, createdAt: ago(12), createdBy: WRITER.email, expiresAt: new Date(NOW + 33 * DAY).toISOString(), deletedAt: null,
  ...over,
});
const tasksOf = (db) => db.all('tasks');
const auditOf = (db) => db.all('audit');

// ── forBriefing ─────────────────────────────────────────────────────────────

test('forBriefing: follow-up tasks for clubs waiting 4+ days, at most 3 a project a day, actor golda-auto', async () => {
  const names = ['A Club', 'B Club', 'C Club', 'D Club', 'E Club'];
  DB = fakeDb({ golda_projects: { prj1: project({ clubs: names.map((n, i) => club(n, { status: 'contacted', lastTouchAt: ago(5 + i) })) }) } });
  const out = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  const tasks = tasksOf(DB);
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks.map((t) => t.projectClub).sort(), ['C Club', 'D Club', 'E Club']);
  for (const t of tasks) {
    assert.equal(t.projectId, 'prj1');
    assert.equal(t.auto, 'project_followup');
    assert.equal(t.dueDate, TODAY);
    assert.equal(t.followDay, TODAY);
    assert.equal(t.owner, WRITER.email);
    assert.deepEqual(t.linkedPlayers, ['p1']);
    assert.equal(t.done, false);
    assert.ok(!('commission' in t) && !('payments' in t));
  }
  const audits = auditOf(DB).filter((a) => a.collection === 'tasks');
  assert.equal(audits.length, 3);
  assert.ok(audits.every((a) => a.actor === 'golda-auto' && a.via === 'golda' && a.action === 'create'));
  // The project points at its tasks and remembers what it reported.
  const p = DB.read('golda_projects', 'prj1');
  const withTask = p.clubs.filter((c) => c.taskId);
  assert.equal(withTask.length, 3);
  assert.ok(withTask.every((c) => tasks.some((t) => t.id === c.taskId)));
  assert.ok(p.reported && p.reported.hash && p.reported.snap);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'prj1');
  assert.equal(out[0].title, 'Dani Testman: a club in Cyprus');
  assert.equal(out[0].waiting.filter((l) => l.includes('follow-up task opened')).length, 3);
  assert.equal(out[0].quiet, false);
});

test('forBriefing: a second run the same day opens nothing more and says nothing', async () => {
  DB = fakeDb({ golda_projects: { prj1: project({ clubs: [club('Apollon Testa', { status: 'contacted', lastTouchAt: ago(6) })] }) } });
  const first = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  assert.equal(first.length, 1);
  const again = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW + 2 * 3600000) });
  assert.deepEqual(again, []);
  assert.equal(tasksOf(DB).length, 1);
});

test('forBriefing: the cap counts what the project opened earlier today, and the task id is one per club and day', async () => {
  DB = fakeDb({
    golda_projects: { prj1: project({ clubs: [club('Apollon Testa', { status: 'contacted', lastTouchAt: ago(6) }), club('Omonia Exempla', { status: 'contacted', lastTouchAt: ago(7) })] }) },
    tasks: {
      t1: { projectId: 'prj1', auto: 'project_followup', followDay: TODAY, projectClub: 'X Club', done: true },
      t2: { projectId: 'prj1', auto: 'project_followup', followDay: TODAY, projectClub: 'Y Club', done: false, deletedAt: 'gone' },
    },
  });
  await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  const mine = tasksOf(DB).filter((t) => !['t1', 't2'].includes(t.id));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].projectClub, 'Omonia Exempla');
  assert.equal(mine[0].id, run._internal.followTaskId('prj1', 'Omonia Exempla', TODAY));
});

test('forBriefing: nothing when nothing changed and no weekly note is due', async () => {
  DB = fakeDb({ golda_projects: { prj1: project() } });
  const first = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  assert.equal(first.length, 1);                      // the first report names the clubs it starts with
  const before = DB.read('golda_projects', 'prj1');
  const next = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW + DAY) });
  assert.deepEqual(next, []);
  assert.deepEqual(DB.read('golda_projects', 'prj1'), before);    // and nothing written
});

test('forBriefing: what the CRM shows moves the project, and the briefing gets facts', async () => {
  DB = fakeDb({ golda_projects: { prj1: project() } });
  await forBriefing({ db: DB, user: WRITER, now: new Date(NOW - DAY) });           // the first report: the starting clubs
  // Since then: a contact at each club, and a touch for this player on one of them.
  for (const [id, c] of Object.entries({
    k1: { contactName: 'Marios Exemplou', clubId: 'c-apo', clubName: 'Apollon Testa', touches: [{ id: 'x', at: new Date(NOW - 3600000).toISOString(), channel: 'whatsapp', playerId: 'p1', by: WRITER.email }] },
    k2: { contactName: 'Eleni Fictou', clubName: 'Omonia Exempla FC', touches: [] },
    k3: { contactName: 'Gone Person', clubId: 'c-omo', deletedAt: 'gone', touches: [] },
  })) await DB.collection('contacts').doc(id).set(c);
  const out = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  const p = DB.read('golda_projects', 'prj1');
  assert.equal(p.clubs[0].status, 'contacted');
  assert.equal(p.clubs[0].contactId, 'k1');
  assert.equal(p.clubs[1].status, 'contact_found');
  assert.equal(p.clubs[1].contactId, 'k2');
  assert.equal(out.length, 1);
  assert.ok(out[0].moved.includes('Apollon Testa: candidate → contacted'));
  assert.ok(out[0].moved.includes('Omonia Exempla: candidate → contact_found'));
  assert.ok(out[0].waiting.includes('Omonia Exempla: contact found, no outreach draft yet'));
  // The same facts as data, for the template briefing to put in the writer's language.
  assert.ok(out[0].facts.moved.some((f) => f.k === 'club_moved' && f.club === 'Apollon Testa' && f.to === 'contacted'));
  assert.ok(out[0].facts.waiting.some((f) => f.k === 'contact_found' && f.club === 'Omonia Exempla'));
  const upd = auditOf(DB).filter((a) => a.collection === 'golda_projects' && a.action === 'update');
  assert.ok(upd.length >= 1 && upd.every((a) => a.actor === 'golda-auto'));
});

test('forBriefing: past its life a project is paused once, with the "continue" line', async () => {
  DB = fakeDb({ golda_projects: { prj1: project({ createdAt: ago(45), expiresAt: ago(0) }) } });
  const out = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  const p = DB.read('golda_projects', 'prj1');
  assert.equal(p.status, 'paused');
  assert.equal(p.pausedReason, 'expired');
  assert.equal(out[0].waiting[0], 'project paused after 45 days; "continue" extends it 30 days');
  assert.deepEqual(await forBriefing({ db: DB, user: WRITER, now: new Date(NOW + DAY) }), []);
});

test("forBriefing: only the person's own active projects", async () => {
  DB = fakeDb({ golda_projects: {
    mine: project(),
    paused: project({ status: 'paused' }),
    gone: project({ deletedAt: ago(1) }),
    theirs: project({ owner: OTHER }),
  } });
  const out = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  assert.deepEqual(out.map((x) => x.id), ['mine']);
  assert.deepEqual(await forBriefing({ db: DB, user: {}, now: new Date(NOW) }), []);
});

test('forBriefing: a weekly note when nothing moved for 7 days, then quiet again', async () => {
  const p = project();
  DB = fakeDb({ golda_projects: { prj1: p } });
  await forBriefing({ db: DB, user: WRITER, now: new Date(NOW - 8 * DAY) });       // reported 8 days ago
  DB.data.get('golda_projects').get('prj1').lastChangeAt = ago(8);
  const out = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  assert.equal(out.length, 1);
  assert.equal(out[0].quiet, true);
  assert.deepEqual(out[0].moved, []);
  assert.deepEqual(await forBriefing({ db: DB, user: WRITER, now: new Date(NOW + 3 * DAY) }), []);
});

test('forBriefing: a web pass that died while running goes back to the queue, or fails after 2 tries', async () => {
  DB = withPaths(fakeDb({ golda_projects: {
    a: project({ web: { state: 'running', attempts: 1, startedAt: new Date(NOW - 30 * MIN).toISOString() } }),
    b: project({ web: { state: 'running', attempts: 2, startedAt: new Date(NOW - 30 * MIN).toISOString() } }),
    c: project({ web: { state: 'running', attempts: 1, startedAt: new Date(NOW - 5 * MIN).toISOString() } }),
  } }));
  await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  assert.equal(DB.read('golda_projects', 'a').web.state, 'queued');
  assert.equal(DB.read('golda_projects', 'b').web.state, 'failed');
  assert.equal(DB.read('golda_projects', 'b').web.reason, 'gave_up');
  assert.equal(DB.read('golda_projects', 'c').web.state, 'running');
});

// ── runDue ──────────────────────────────────────────────────────────────────

const page = (p) => `https://example.test/${p}`;
/** A model answer: the pages its searches returned, then its JSON. */
const answer = (clubs, { pages = clubs.map((c) => c.source).filter(Boolean), stop = 'end_turn' } = {}) => ({
  model: 'claude-opus-5-5', stop_reason: stop,
  usage: { input_tokens: 20000, output_tokens: 2000, server_tool_use: { web_search_requests: 3 } },
  content: [
    { type: 'web_search_tool_result', content: pages.map((url) => ({ type: 'web_search_result', url, title: 't' })) },
    { type: 'text', text: JSON.stringify({ clubs }) },
  ],
});
function fakeClient(answers) {
  const calls = [];
  const client = { beta: { messages: { stream: (req) => {
    calls.push(req);
    const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    return { finalMessage: async () => { if (a instanceof Error) throw a; return a; }, abort: () => {} };
  } } } };
  return { client, calls };
}
const queuedProject = (over = {}) => project({ web: { state: 'queued', attempts: 0, queuedAt: ago(0) }, ...over });
const ledger = (db) => db.read('golda_cost', TODAY);

test('runDue: nothing queued → returns at once, no model call', async () => {
  DB = withPaths(fakeDb({ golda_projects: { prj1: project() } }));
  const { client, calls } = fakeClient([answer([])]);
  const r = await runDue({ db: DB, now: new Date(NOW), client });
  assert.deepEqual(r, []);
  assert.equal(calls.length, 0);
  assert.equal(ledger(DB), undefined);
});

test("runDue: the day's background ceiling reached → no call, the pass waits", async () => {
  DB = withPaths(fakeDb({ golda_projects: { prj1: queuedProject() }, golda_cost: { [TODAY]: { backgroundUsd: 5, totalUsd: 5 } } }));
  const { client, calls } = fakeClient([answer([])]);
  const r = await runDue({ db: DB, now: new Date(NOW), client });
  assert.deepEqual(r, [{ id: 'prj1', status: 'waiting', reason: 'cap' }]);
  assert.equal(calls.length, 0);
  assert.equal(DB.read('golda_projects', 'prj1').web.state, 'queued');
});

test("runDue: the project's own budget, its tries and its status refuse for good", async () => {
  DB = withPaths(fakeDb({ golda_projects: {
    calls: queuedProject({ budget: { modelCalls: 3, usd: 0.4, webPasses: 1 } }),
    usd: queuedProject({ budget: { modelCalls: 1, usd: 1.5, webPasses: 1 } }),
    tries: queuedProject({ web: { state: 'queued', attempts: 2, queuedAt: ago(1) } }),
    paused: queuedProject({ status: 'paused' }),
  } }));
  const { client, calls } = fakeClient([answer([])]);
  await runDue({ db: DB, now: new Date(NOW), client });
  assert.equal(calls.length, 0);
  assert.deepEqual(['calls', 'usd', 'tries', 'paused'].map((id) => [DB.read('golda_projects', id).web.state, DB.read('golda_projects', id).web.reason]),
    [['failed', 'budget'], ['failed', 'budget'], ['failed', 'gave_up'], ['failed', 'inactive']]);
});

test('runDue: keeps only clubs with a page the search returned, never a CRM club or one already there; records the cost as project', async () => {
  DB = withPaths(fakeDb({
    golda_projects: { prj1: queuedProject() },
    players: { p1: { name: 'Dani Testman', primaryPosition: 'CM', dob: '2003-05-01', foot: 'Right', leagueCountry: 'Israel', leagueTier: '2' } },
    clubs: { c1: { name: 'Pafos Imaginary', key: 'pafos imaginary', country: 'Cyprus' } },
  }));
  const found = [
    { name: 'Ethnikos Inventa', country: 'Cyprus', league: 'Second Division', why: 'Needs a central midfielder', source: page('ethnikos') },
    { name: 'Karmiotissa Ficta FC', country: 'Cyprus', why: 'Plays young midfielders', source: page('karmiotissa') },
    { name: 'No Source Club', why: 'x', source: '' },
    { name: 'Made Up Address', why: 'x', source: page('not-returned') },
    { name: 'Pafos Imaginary', why: 'in the CRM', source: page('pafos') },
    { name: 'Apollon Testa', why: 'already in the project', source: page('apollon') },
  ];
  const { client, calls } = fakeClient([answer(found, { pages: [page('ethnikos'), page('karmiotissa'), page('pafos'), page('apollon')] })]);
  const r = await runDue({ db: DB, now: new Date(NOW), client });
  assert.equal(calls.length, 1);
  assert.deepEqual(r.map((x) => [x.id, x.status, x.added]), [['prj1', 'done', 2]]);
  const p = DB.read('golda_projects', 'prj1');
  const web = p.clubs.filter((c) => c.source === 'web');
  assert.deepEqual(web.map((c) => c.name), ['Ethnikos Inventa', 'Karmiotissa Ficta FC']);
  assert.ok(web.every((c) => c.status === 'candidate' && c.sourceUrl.startsWith('https://example.test/')));
  assert.equal(p.web.state, 'done');
  assert.equal(p.web.found, 2);
  assert.equal(p.budget.modelCalls, 1);
  assert.equal(p.budget.webPasses, 1);
  assert.ok(p.budget.usd > 0);
  assert.equal(ledger(DB).byKind.project.calls, 1);
  assert.ok(ledger(DB).backgroundUsd > 0);
  // The search sees what the player is, never who he is, and the clubs to leave out.
  const sent = JSON.parse(calls[0].messages[0].content);
  assert.equal(sent.player.position, 'CM');
  assert.ok(!JSON.stringify(sent).includes('Dani'));
  assert.deepEqual(sent.exclude, ['Apollon Testa', 'Omonia Exempla']);
  assert.ok(calls[0].tools.some((t) => t.name === 'web_search'));
  assert.ok(auditOf(DB).some((a) => a.collection === 'golda_projects' && a.actor === 'golda-auto'));
});

test('runDue: the project never goes past 12 clubs', async () => {
  const many = Array.from({ length: 11 }, (_, i) => club(`Crm Club ${i}`));
  DB = withPaths(fakeDb({ golda_projects: { prj1: queuedProject({ clubs: many }) } }));
  const found = ['One', 'Two', 'Three'].map((n) => ({ name: `${n} Fictional`, why: 'fit', source: page(n) }));
  const { client } = fakeClient([answer(found)]);
  await runDue({ db: DB, now: new Date(NOW), client });
  assert.equal(DB.read('golda_projects', 'prj1').clubs.length, 12);
});

test('runDue: a paused search is sent back only while the budget allows', async () => {
  DB = withPaths(fakeDb({ golda_projects: { prj1: queuedProject({ budget: { modelCalls: 2, usd: 0.2, webPasses: 0 } }) } }));
  const paused = { ...answer([], { stop: 'pause_turn', pages: [] }), content: [] };   // a search still going: no answer yet
  const { client, calls } = fakeClient([paused, answer([])]);
  await runDue({ db: DB, now: new Date(NOW), client });
  assert.equal(calls.length, 1);                                         // one call left of three
  const p = DB.read('golda_projects', 'prj1');
  assert.equal(p.budget.modelCalls, 3);
  assert.equal(p.web.state, 'failed');
  assert.equal(p.web.reason, 'unfinished');
});

test('runDue: a call that breaks is retried once (queued again), then failed; its cost is estimated', async () => {
  DB = withPaths(fakeDb({ golda_projects: { prj1: queuedProject() } }));
  const { client, calls } = fakeClient([new Error('network down')]);
  await runDue({ db: DB, now: new Date(NOW), client });
  let p = DB.read('golda_projects', 'prj1');
  assert.equal(p.web.state, 'queued');
  assert.equal(p.web.attempts, 1);
  assert.equal(p.web.reason, 'call_failed');
  assert.equal(ledger(DB).estimatedCalls, 1);
  await runDue({ db: DB, now: new Date(NOW + 10 * MIN), client });
  p = DB.read('golda_projects', 'prj1');
  assert.equal(p.web.state, 'failed');
  assert.equal(p.web.attempts, 2);
  assert.equal(calls.length, 2);
  // Nothing runs a third time.
  await runDue({ db: DB, now: new Date(NOW + 20 * MIN), client });
  assert.equal(calls.length, 2);
});

test('runDue: a pass that died while running is put back and run; a fresh request starts its tries again', async () => {
  DB = withPaths(fakeDb({ golda_projects: {
    stuck: project({ web: { state: 'running', attempts: 1, startedAt: new Date(NOW - 25 * MIN).toISOString() } }),
    again: project({ web: { state: 'queued', attempts: 2, queuedAt: ago(0), finishedAt: ago(3) }, budget: { modelCalls: 1, usd: 0.3, webPasses: 1 } }),
  } }));
  const { client, calls } = fakeClient([answer([])]);
  const r = await runDue({ db: DB, now: new Date(NOW), client });
  assert.deepEqual(r.find((x) => x.id === 'stuck' && x.reason === 'stuck'), { id: 'stuck', status: 'queued', reason: 'stuck' });
  assert.equal(calls.length, 2);
  assert.equal(DB.read('golda_projects', 'stuck').web.state, 'done');
  assert.equal(DB.read('golda_projects', 'again').web.state, 'done');
  assert.equal(DB.read('golda_projects', 'again').web.attempts, 1);
});

test('runDue: a pass starts only when it can end inside the background limit', async () => {
  DB = withPaths(fakeDb({ golda_projects: { a: queuedProject(), b: queuedProject() } }));
  let t = 0;
  const clock = () => t;
  const { client, calls } = fakeClient([answer([])]);
  const slow = { beta: { messages: { stream: (req) => { const s = client.beta.messages.stream(req); return { ...s, finalMessage: async () => { t += 6 * MIN; return s.finalMessage(); } }; } } } };
  const r = await runDue({ db: DB, now: new Date(NOW), client: slow, clock });
  assert.equal(calls.length, 1);
  assert.deepEqual(r.map((x) => [x.id, x.status, x.reason]), [['a', 'done', null], ['b', 'waiting', 'time']]);
  assert.ok(run.PASS_MS + 6 * MIN > run.RUN_MS);
  assert.equal(DB.read('golda_projects', 'b').web.state, 'queued');      // the next wake-up takes it
});

test('runDue: no model key → the queue is cleared as failed, so the cron stops waking it', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    DB = withPaths(fakeDb({ golda_projects: { prj1: queuedProject() } }));
    const r = await runDue({ db: DB, now: new Date(NOW) });
    assert.deepEqual(r, [{ id: 'prj1', status: 'failed', reason: 'no_key' }]);
    assert.equal(DB.read('golda_projects', 'prj1').web.state, 'failed');
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('the web pass budget is the projects\' own limit (PROJECT_LIMITS), one source for both packages', () => {
  const { PROJECT_LIMITS } = require('@goldas/domain');
  assert.equal(run.BUDGET_CALLS, PROJECT_LIMITS.modelCalls);
  assert.equal(run.BUDGET_USD, PROJECT_LIMITS.usd);
});

test('template briefing: the project facts in the writer\'s language, not in English', async () => {
  const { buildBriefing } = require('../golda-briefing.js');
  DB = fakeDb({ golda_projects: { prj1: project({ createdAt: ago(45), expiresAt: ago(0) }) } });
  const projects = await forBriefing({ db: DB, user: WRITER, now: new Date(NOW) });
  const he = buildBriefing({ name: 'Dana', projects, now: new Date(NOW) });
  assert.match(he, /\*פרויקטים:\*/);
  assert.match(he, /• הפרויקט הושהה אחרי 45 ימים; "המשך" מאריך אותו ב-30 ימים/);
  assert.doesNotMatch(he, /project paused|without a known contact|continue/);
  const en = buildBriefing({ name: 'Dana', projects, now: new Date(NOW), lang: 'en' });
  assert.match(en, /• project paused after 45 days; "continue" extends it 30 days/);
  const ar = buildBriefing({ name: 'Dana', projects, now: new Date(NOW), lang: 'ar' });
  assert.match(ar, /توقف المشروع مؤقتًا بعد 45 يومًا/);
  // Another language without its own words: English. A project without facts: its lines as they are.
  assert.match(buildBriefing({ name: 'Dana', projects, now: new Date(NOW), lang: 'el' }), /project paused after 45 days/);
  const bare = buildBriefing({ name: 'Dana', projects: [{ id: 'x', title: 'Old', moved: ['a line'], waiting: [], quiet: false }], now: new Date(NOW) });
  assert.match(bare, /• a line/);
  const quiet = buildBriefing({ name: 'Dana', projects: [{ id: 'q', title: 'Quiet', moved: [], waiting: [], quiet: true, facts: { moved: [], waiting: [] } }], now: new Date(NOW), lang: 'ar' });
  assert.match(quiet, /• أسبوع بلا تقدم/);
});
