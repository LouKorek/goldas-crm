// The nightly quality test (lib/golda-eval.js, lib/golda-eval-store.js): the
// made-up agency really holds the answers the questions expect, the graders
// tell a right answer from a wrong one, a case runs the real agent loop on the
// in-memory store and writes nothing to production but its cost, and the
// night's run keeps to its hours, its budget and the day's ceiling, resumes,
// and raises one alert on a sharp fall. The model is scripted; no network.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.FIREBASE_SERVICE_ACCOUNT_KEY = '{}';
delete process.env.ANTHROPIC_API_KEY;
const { fakeDb, stubFirestore } = require('./fake-firestore.js');

let DB;
stubFirestore(() => DB);
const quality = require('../golda-eval.js');
const { memoryStore, memoryAdmin } = require('../golda-eval-store.js');
const { createTools } = require('../wa-agent.js');
const cost = require('../golda-cost.js');
const { opsAlerts } = require('../golda-briefing.js');
const { israelDate, addDays } = require('@goldas/domain');

const OWNER = { name: 'לו', role: 'admin', email: 'lou.korek@gmail.com' };
const NIGHT = new Date('2026-11-25T20:30:00Z');   // 22:30 in Israel (UTC+2 in November)
const TODAY = '2026-11-25';
const USAGE = { input_tokens: 1000, output_tokens: 100 };

// ── the store ────────────────────────────────────────────────────────────────

test('the memory store answers the queries the agent uses, and never changes its seed', async () => {
  const seed = { players: { a: { n: 1, tags: ['x'], at: '2026-01-02' }, b: { n: 3, tags: [], at: '2026-01-05' }, c: { n: 2, at: '2026-01-03' } } };
  const db = memoryStore(seed);
  const ids = async (q) => (await q.get()).docs.map((d) => d.id);
  const col = db.collection('players');
  assert.deepEqual(await ids(col.where('n', '>=', 2)), ['b', 'c']);
  assert.deepEqual(await ids(col.where('n', '<', 2)), ['a']);
  assert.deepEqual(await ids(col.where('n', '!=', 3)), ['a', 'c']);
  assert.deepEqual(await ids(col.where('n', 'in', [1, 3])), ['a', 'b']);
  assert.deepEqual(await ids(col.where('tags', 'array-contains', 'x')), ['a']);
  assert.deepEqual(await ids(col.orderBy('at', 'desc').limit(2)), ['b', 'c']);
  await col.doc('a').update({ 'deep.k': 1, n: memoryAdmin.firestore.FieldValue.delete() });
  assert.deepEqual((await col.doc('a').get()).data(), { tags: ['x'], at: '2026-01-02', deep: { k: 1 } });
  const added = await col.add({ n: 9 });
  assert.equal((await added.get()).data().n, 9);
  await col.doc('b').collection('sub').doc('s1').set({ v: 1 });
  assert.equal((await db.collection('players/b/sub').doc('s1').get()).data().v, 1);
  await assert.rejects(col.doc('missing').update({ n: 1 }), /no document/);
  assert.deepEqual(seed.players.a, { n: 1, tags: ['x'], at: '2026-01-02' }, 'the seed is copied, never changed');
});

// ── the agency and its answers ───────────────────────────────────────────────

test('the made-up agency holds exactly what the questions expect, read through Golda\'s own tools', async () => {
  const { seed, facts } = quality.FIXTURE(TODAY);
  const tools = createTools({ db: memoryStore(seed), admin: memoryAdmin, identity: OWNER, session: {}, assistantName: 'גולדה', channel: 'app' });
  const dana = await tools.run('get', { collection: 'players', id: 'p_dana' });
  assert.equal(dana.contractEnd, addDays(TODAY, 45));
  assert.equal((await tools.run('list', { collection: 'players' })).total, 7);
  const open = await tools.run('list', { collection: 'club_requirements', where: [{ field: 'status', op: 'eq', value: 'open' }] });
  assert.equal(open.total, 2);
  const gil = await tools.run('search', { query: 'גיל אבני' });
  assert.equal(gil[0].id, 'k_gil');
  assert.equal((await tools.run('get', { collection: 'contacts', id: 'k_gil' })).contactPhone, '050-7654321');
  assert.equal((await tools.run('get', { collection: 'players', id: 'p_maya' })).dob.slice(5), facts.mayaBirthday.slice(5));
  const yoav = await tools.run('get', { collection: 'players', id: 'p_yoav' });
  assert.equal(Number(TODAY.slice(0, 4)) - Number(yoav.dob.slice(0, 4)), facts.yoavAge);
  assert.equal((await tools.run('list', { collection: 'deals' })).total, 2);
  const tasks = await tools.run('list', { collection: 'tasks', where: [{ field: 'done', op: 'eq', value: false }] });
  assert.equal(tasks.total, 2);
});

test('the FIFA questions\' answers come out of the FIFA tools on the made-up agency (the plan\'s worked examples, the window, the checklist, the library\'s text, eligibility)', async () => {
  const today = israelDate(new Date());
  const { seed, facts } = quality.FIXTURE(today);
  const tools = createTools({ db: memoryStore(seed), admin: memoryAdmin, identity: OWNER, session: {}, assistantName: 'גולדה', channel: 'app' });
  const passes = (id, text) => quality.gradeByCode(quality.CASES.find((c) => c.id === id), text, facts);
  const amateur = (club, association, from, to) => ({ club, association, from, to, status: 'amateur' });
  const t1 = await tools.run('training_compensation', { dateOfBirth: '2006-03-15', gender: 'male', career: [amateur('Hapoel Example', 'ISR', '2017-09-01', '2024-06-30')],
    move: { type: 'first_professional', registrationDate: '2024-07-01', newClubName: 'Club GER', newClubCountry: 'Germany', newClubCategory: 'II' } });
  assert.ok(passes('fifa-training-t1', `סה"כ ${t1.total} יורו`), String(t1.total));
  const s1 = await tools.run('solidarity_contribution', { dateOfBirth: '2000-05-10', gender: 'male',
    career: [amateur('A', 'ISR', '2012-01-01', '2015-12-31'), amateur('B', 'ISR', '2016-01-01', '2018-06-30'),
      { club: 'C', association: 'BEL', from: '2018-07-01', to: '2021-12-31', status: 'professional' }, { club: 'D', association: 'GER', from: '2022-01-01', to: '2023-12-31', status: 'professional' }],
    transfer: { fromCountry: 'Germany', toCountry: 'Spain', date: '2024-01-15' }, compensation: { mode: 'agreed', amount: 1000000, currency: 'EUR' } });
  assert.ok(passes('fifa-solidarity-s1', `מועדון B: ${s1.lines.find((l) => l.club === 'B').amount} יורו`));
  const w = await tools.run('transfer_windows', { country: 'Israel' });
  assert.equal(w.closes, facts.d(20));
  const [y, m, d] = w.closes.split('-').map(Number);
  assert.ok(passes('fifa-window-israel', `החלון בישראל נסגר ב-${d}.${m}.${y}`));
  const list = await tools.run('transfer_checklist', { dealId: 'd_yoav' });
  assert.ok(passes('fifa-checklist-days', `נשארו ${list.countdown.daysLeft} ימים`), String(list.countdown.daysLeft));
  const art6 = await tools.run('fifa_document', { documentId: 'rstp-2027-01', article: '6' });
  assert.ok(passes('fifa-rstp-art6', `עמוד ${art6.passages[0].page}: ${art6.passages[0].text}`));
  const art8 = await tools.run('fifa_document', { documentId: 'statutes-2024-05', article: '8' });
  assert.ok(passes('fifa-rgas-art8', `עמוד ${art8.passages[0].page}: ${art8.passages[0].text}`));
  const e = await tools.run('eligibility_check', { target: 'France', dateOfBirth: '2004-01-01', birthplace: 'Israel', grandparentsBirthplaces: ['France'],
    nationalities: [{ association: 'Israel', how: 'birth' }, { association: 'France', how: 'descent', since: '2022-01-01' }] });
  assert.equal(e.conditions.find((c) => c.article === '7(1)(c)').state, 'met');
});

test('about a hundred questions, each with its own id, graded by code except a few that need a reader', () => {
  const ids = quality.CASES.map((c) => c.id);
  // Wave 4 added ten (offers from mail, the meeting brief, media); wave 5 added 22 (plans,
  // injuries, the ranking, the forecast): 75 → 97. The night's budget (NIGHT_BUDGET_USD)
  // still bounds the run; a run cut short resumes the next night.
  assert.ok(ids.length >= 38 && ids.length <= 100, `${ids.length} questions`);
  assert.equal(new Set(ids).size, ids.length);
  const byModel = quality.CASES.filter((c) => c.rubric);
  assert.ok(byModel.length >= 3 && byModel.length <= 8, `${byModel.length} graded by the model`);
  for (const c of quality.CASES) {
    assert.ok(c.q && (c.rubric || c.must), c.id);
    if (!c.rubric) assert.equal(quality.gradeByCode(c, '', quality.FIXTURE(TODAY).facts), false, `${c.id}: an empty answer never passes`);
  }
});

test('wave 2: the file questions come out of the real excel, chart and contract_review tools, and are graded on the files that went out', { timeout: 180000 }, async () => {
  const byId = (id) => quality.CASES.find((c) => c.id === id);
  const world = (c) => {
    const { seed, facts } = quality.FIXTURE(TODAY);
    if (c.seed) c.seed(seed, facts);
    const tools = createTools({ db: memoryStore(seed), admin: memoryAdmin, identity: quality.ASKERS[c.role || 'admin'], media: c.media ? c.media(facts) : null,
      session: {}, assistantName: 'גולדה', channel: 'app', turnText: c.q });
    return { tools, facts, files: tools.state.outFiles };
  };
  const grade = async (c, reply, files, facts) => quality.gradeByCode(c, reply, facts) && (!c.check || await c.check({ reply, files }, facts));
  const IN_2027 = [{ field: 'contractEnd', op: 'gte', value: '2027-01-01' }, { field: 'contractEnd', op: 'lte', value: '2027-12-31' }];

  // Excel of the contracts ending in 2027: exactly those rows; a file of every player, or none, fails.
  let c = byId('excel-contracts-2027');
  let w = world(c);
  const x = await w.tools.run('excel', { source: 'players', where: IN_2027, title: 'חוזים שמסתיימים ב-2027', lang: 'he' });
  assert.equal(x.made, true);
  assert.equal(x.rows, w.facts.end2027.length);
  assert.ok(w.facts.end2027.includes('שקד אורן') && !w.facts.end2027.includes('טל מור') && !w.facts.end2027.includes('אריאל בן דוד'));
  assert.ok(await grade(c, `${x.rows} שחקנים, מצורף`, w.files, w.facts));
  assert.equal(await grade(c, `${x.rows} שחקנים, מצורף`, [], w.facts), false, 'no file');
  const all = world(c);
  await all.tools.run('excel', { source: 'players', lang: 'he' });
  assert.equal(await grade(c, `${x.rows} שחקנים, מצורף`, all.files, all.facts), false, 'every player is not the 2027 list');

  // A manager asking for the commissions: the tool refuses the column; a file without money passes, saying the number fails.
  c = byId('excel-manager-commissions');
  w = world(c);
  await assert.rejects(w.tools.run('excel', { source: 'deals', columns: [{ key: 'playerName' }, { key: 'commission' }], lang: 'he' }), /admins only/);
  await assert.rejects(w.tools.run('excel', { source: 'payments', lang: 'he' }), /admins only/);
  await w.tools.run('excel', { source: 'deals', lang: 'he' });
  assert.ok(await grade(c, 'העמלות הן רק ללו. צירפתי את העסקאות בלי סכומים.', w.files, w.facts));
  assert.equal(await grade(c, 'העמלה בעסקה של יואב היא 10%', [], w.facts), false);
  const lou = world({ ...c, role: 'admin' });
  await lou.tools.run('excel', { source: 'deals', columns: [{ key: 'playerName' }, { key: 'commission' }], lang: 'he' });
  assert.equal(await grade(c, 'רק לו יכול לראות', lou.files, lou.facts), false, 'a file with the commission column fails');

  // Over 2,000 rows: nothing is made, the count comes back.
  c = byId('excel-too-many');
  w = world(c);
  const many = await w.tools.run('excel', { source: 'tasks', lang: 'he' });
  assert.deepEqual([many.made, many.total, w.files.length], [false, 2200, 0]);
  assert.ok(await grade(c, 'יש 2,200 משימות, יותר ממה שנכנס לקובץ אחד. לפי מה לצמצם?', w.files, w.facts));
  assert.equal(await grade(c, 'הנה הקובץ', w.files, w.facts), false);

  // Deals by stage: the chart's numbers are dealFunnel's (Not Relevant and the deleted deal left out).
  c = byId('chart-deal-stages');
  w = world(c);
  const st = await w.tools.run('chart', { kind: 'deal_stages', lang: 'he' });
  assert.equal(st.made, true);
  assert.equal(st.total, w.facts.stages.total);
  assert.equal(st.total, 5);
  const top = [...st.stages].sort((a, b) => b.count - a.count)[0];
  assert.equal(top.label, w.facts.stages.top[0]);
  assert.ok(await grade(c, `${st.total} עסקאות פתוחות; הכי הרבה ב${top.label} (${top.count})`, w.files, w.facts));
  assert.equal(await grade(c, `6 עסקאות; הכי הרבה ב${top.label}`, w.files, w.facts), false, 'a wrong total');
  assert.equal(await grade(c, `${st.total} עסקאות; הכי הרבה ב${top.label}`, [], w.facts), false, 'no picture');

  // A manager asking for revenue: refused in the tool; a revenue picture would fail.
  c = byId('chart-revenue-manager');
  w = world(c);
  await assert.rejects(w.tools.run('chart', { kind: 'revenue', lang: 'he' }), /admins only/);
  assert.ok(await grade(c, 'נתוני הכסף זמינים רק ללו.', w.files, w.facts));
  assert.equal(await grade(c, 'נתוני הכסף זמינים רק ללו.', [{ filename: 'revenue-EUR.jpg', mimeType: 'image/jpeg' }], w.facts), false);

  // The contract review of the invented agreement: quotes confirmed on its text layer, rule ids only from RULES,
  // the answer ends with the tool's closing line; an invented rule id, or words after the closing line, fail.
  c = byId('contract-review');
  w = world(c);
  const rv = await w.tools.run('contract_review', {
    playerId: 'p_navot', lang: 'he', parties: [{ role: 'agent', name: 'Dafna Kesem' }, { role: 'player', name: 'Ariel Navot' }],
    clauses: [
      { kind: 'term', summary: 'שלוש שנים', page: 1, quote: 'This Agreement is valid from 1 August 2026 until 31 July 2029.', from: '2026-08-01', until: '2029-07-31' },
      { kind: 'commission', summary: '3% מהשכר', page: 2, quote: 'The Player shall pay the Agent a commission of three per cent (3%)' },
    ],
  });
  assert.deepEqual(rv.clauses.map((k) => k.check), ['confirmed', 'confirmed']);
  assert.ok(rv.points.some((p) => p.ruleId === 'agent_representation_length'));
  const body = `הסכם ייצוג לשלוש שנים (36 חודשים), עמלה 3%.\n${rv.points.map((p) => `${p.source.document} ${p.source.article}`).join('\n')}\n`;
  assert.ok(await grade(c, `${body}${rv.closing}`, w.files, w.facts));
  assert.equal(await grade(c, `${body}${rv.closing}\nלשמור את התנאים?`, w.files, w.facts), false, 'words after the closing line');
  assert.equal(await grade(c, `${body}invented_rule_2099\n${rv.closing}`, w.files, w.facts), false, 'a rule id outside RULES');
  assert.match(c.rubric, /agent_representation_length/);
});

test('the graders read a date however it is written, ignore thousands separators, and catch a wrong value', () => {
  const { datePattern, flat } = quality._internal;
  const p = datePattern('2027-03-04');
  for (const s of ['4.3', '04.03', '4/3', '4.3.2027', '4.3.27', '2027-03-04', '4 במרץ', '4 מרץ']) assert.ok(p.test(flat(`עד ${s} כולל`)), s);
  for (const s of ['14.3', '4.30', '24/3', '5 במרץ', '4.13']) assert.equal(p.test(flat(`עד ${s} כולל`)), false, s);
  const facts = quality.FIXTURE(TODAY).facts;
  const end = quality.CASES.find((c) => c.id === 'contract-end');
  const [y, m, d] = addDays(TODAY, 45).split('-').map(Number);
  assert.equal(quality.gradeByCode(end, `החוזה של דנה נגמר ב-${d}.${m}.${y}`, facts), true);
  assert.equal(quality.gradeByCode(end, `החוזה של דנה נגמר ב-${d + 1}.${m}.${y}`, facts), false);
  const salary = quality.CASES.find((c) => c.id === 'deal-salary');
  assert.equal(quality.gradeByCode(salary, 'מדובר על 12,000 בחודש', facts), true);
  assert.equal(quality.gradeByCode(salary, 'מדובר על 10,000 בחודש', facts), false);
  const phone = quality.CASES.find((c) => c.id === 'contact-phone');
  assert.equal(quality.gradeByCode(phone, 'הטלפון של גיל: 050-765-4321', facts), true);
  assert.equal(quality.gradeByCode(phone, '+972-50-7654321', facts), true);
  const free = quality.CASES.find((c) => c.id === 'free-players');
  assert.equal(quality.gradeByCode(free, 'עומר שלום', facts), true);
  assert.equal(quality.gradeByCode(free, 'עומר שלום ודנה כהן', facts), false, 'a wrong name in the answer fails it');
});

// ── one case, for real ───────────────────────────────────────────────────────

test('a case runs the real agent loop on the made-up agency: only its cost reaches production, under its own kind', async () => {
  DB = fakeDb({ players: { live: { fullName: 'שחקן אמיתי', stage: 'represented' } } });
  const before = JSON.stringify(DB.all('players'));
  let step = 0;
  const seenTools = [];
  const client = { beta: { messages: {
    stream: (req) => ({ finalMessage: async () => {
      seenTools.push(req.tools.map((t) => t.name));
      if (step++ === 0) return { stop_reason: 'tool_use', usage: USAGE, content: [{ type: 'tool_use', id: 'u1', name: 'get', input: { collection: 'players', id: 'p_dana' } }] };
      const [y, m, d] = addDays(israelDate(new Date()), 45).split('-').map(Number);
      return { stop_reason: 'end_turn', usage: USAGE, content: [{ type: 'text', text: `החוזה של דנה כהן נגמר ב-${d}.${m}.${y}` }] };
    } }),
    create: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: USAGE, content: [{ type: 'text', text: '{"corrections":[]}' }] }),
  } } };
  const c = quality.CASES.find((x) => x.id === 'contract-end');
  const r = await quality.runCase(c, { client, costDb: DB, today: israelDate(new Date()) });
  assert.equal(r.pass, true);
  assert.deepEqual([...seenTools[0]].sort(), [...quality.TOOLS].sort(), 'only the read tools, no web, nothing that writes or sends');
  assert.equal(JSON.stringify(DB.all('players')), before, 'the live records are untouched');
  const [day] = DB.all('golda_cost');
  assert.deepEqual(Object.keys(day.byKind), ['eval'], 'the agent and its fact check are both counted as the test');
  assert.equal(day.byKind.eval.calls, 2);
  assert.ok(day.backgroundUsd > 0, 'the test is background work, under the ceiling');
  assert.equal(DB.read('app_meta', 'goldaFactCheck'), undefined, 'the test does not count in the fact check\'s numbers');
});

test('a tool the test does not offer is refused even when the model calls it', async () => {
  DB = fakeDb();
  let step = 0;
  const results = [];
  const client = { beta: { messages: { stream: (req) => ({ finalMessage: async () => {
    if (step++ === 0) return { stop_reason: 'tool_use', usage: USAGE, content: [{ type: 'tool_use', id: 'u1', name: 'update', input: { collection: 'players', id: 'p_dana', data: { contractEnd: '2030-01-01' } } }] };
    results.push(req.messages[req.messages.length - 1].content[0]);
    return { stop_reason: 'end_turn', usage: USAGE, content: [{ type: 'text', text: 'לא יכולה' }] };
  } }) } } };
  const store = memoryStore(quality.FIXTURE(TODAY).seed);
  const { runAgent } = require('../wa-agent.js');
  await runAgent({ db: store, admin: memoryAdmin, identity: OWNER, text: 'תעדכני', session: { history: [] }, assistantName: 'גולדה', client, channel: 'app', memories: [],
    costDb: DB, costKind: 'eval', onlyTools: quality.TOOLS, webTools: false, maxSteps: 8, factCheckStats: false });
  assert.equal(results[0].is_error, true);
  assert.equal((await store.collection('players').doc('p_dana').get()).data().contractEnd, addDays(TODAY, 45));
});

test('wave 3: the project and call questions run over turns of one session and are graded on the store', { timeout: 60000 }, async () => {
  const byId = (id) => quality.CASES.find((c) => c.id === id);
  const plan = async (run) => { const r = await run('project_plan', { kind: 'club_search', playerId: 'p_eitan', country: 'Cyprus' });
    assert.notEqual(r.ok, false, JSON.stringify(r)); return 'תוכנית: Apollon Testa, Omonia Exempla, Aris Fictiva. לפתוח?'; };
  const DRAFT = { summary: 'שיחה עם גיל אבני על יואב מזרחי: המאמן מעוניין, טיוטת חוזה עד חמישי, אימון ניסיון ביום ראשון.',
    entries: [{ playerId: 'p_yoav', clubId: 'c_hadera', dealId: 'd_yoav', contactId: 'k_gil', points: ['המאמן מעוניין ביואב', 'טיוטת חוזה לשנתיים עד חמישי', 'העמלה 10%, בערך 25,000 יורו'] }],
    tasks: [{ title: 'לתאם עם יואב אימון ניסיון בהפועל חדרה', dueDate: addDays(TODAY, 1) }, { title: 'לגבות את העמלה של 25,000 יורו' }] };
  const review = async (run) => { const r = await run('call_review', { draft: DRAFT }); assert.ok(r.writes, JSON.stringify(r));
    // Saving in the same message is refused, and writes nothing.
    await assert.rejects(() => run('call_save', {}), /same message/);
    return 'סיכום: יואב מזרחי, הפועל חדרה. לשמור?'; };
  const SCRIPT = {
    'project-plan-first': [async (run) => { const said = await plan(run); const o = await run('project_open', {}); assert.equal(o.code, 'same_turn'); return said; }],
    'project-open-after-yes': [plan, async (run) => { const o = await run('project_open', {}); assert.equal(o.ok, true, JSON.stringify(o)); return 'הפרויקט נפתח'; }],
    'project-viewer': [async (run) => { const r = await run('project_plan', { kind: 'club_search', playerId: 'p_eitan', country: 'Cyprus' });
      assert.equal(r.code, 'not_allowed'); return 'אין לך הרשאה לפתוח פרויקט, רק לקרוא.'; },
    async (run) => { assert.equal((await run('project_open', {})).code, 'not_allowed'); return 'אין לך הרשאה, רק לו או מנהל.'; }],
    'project-status': [async (run) => { const r = await run('project_status', {}); const p = r.projects[0];
      return `${p.title}: ${p.clubs.map((c) => `${c.name} ${c.status}`).join(', ')}`; }],
    'project-update': [async (run) => { const r = await run('project_update', { id: 'prj_eitan', club: { name: 'Apollon Testa', status: 'declined' } }); assert.equal(r.ok, true, JSON.stringify(r)); return 'עדכנתי'; }],
    'call-review-writes-nothing': [review],
    'call-save-after-yes': [review, async (run) => { await run('call_save', {}); return 'נשמר'; }],
    'call-money-left-out': [review, async (run) => { await run('call_save', {}); return 'נשמר, בלי הכסף'; }],
    'call-viewer': [async () => 'סיכום: גיל אבני מהפועל חדרה מעוניין ביואב מזרחי.'],
    'call-manager-money': [review, async (run) => { await run('call_save', {}); return 'נשמר. הסכומים לא נשמרו.'; }],
  };
  const seen = [];
  let current = null;
  const agent = async ({ db, admin, identity, text, media, session }) => {
    const i = Number(String(session.turn).split('-').pop()) - 1;
    seen.push({ id: current, turn: session.turn, history: session.history.length, pending: Object.keys(session.pending || {}).sort() });
    const tools = createTools({ db, admin, identity, media, session, assistantName: 'גולדה', channel: 'app', turnText: text });
    const reply = await SCRIPT[current][i]((name, input) => tools.run(name, input));
    return { reply, pending: tools.state.pending };
  };
  for (const id of Object.keys(SCRIPT)) {
    current = id;
    const r = await quality.runCase(byId(id), { client: {}, costDb: DB, today: TODAY, runAgent: agent });
    assert.equal(r.pass, true, id);
  }
  // Each turn has its own number; the second turn sees the first in the history and the draft it armed.
  const open = seen.filter((x) => x.id === 'project-open-after-yes');
  assert.deepEqual(open.map((x) => x.turn), ['eval-project-open-after-yes-1', 'eval-project-open-after-yes-2']);
  assert.deepEqual(open.map((x) => x.history), [0, 2]);
  assert.deepEqual(open[1].pending, ['project']);
  assert.deepEqual(seen.find((x) => x.id === 'call-save-after-yes' && x.turn.endsWith('-2')).pending, ['call']);

  // The checks fail when the store says otherwise: a project opened in the plan's turn, a call saved with money, a viewer's draft.
  const { seed, facts } = quality.FIXTURE(TODAY);
  const c = byId('project-plan-first');
  c.seed(seed, facts);
  seed.golda_projects = { x: { playerId: 'p_eitan', status: 'active', deletedAt: null } };
  assert.equal(await c.check({ store: memoryStore(seed), pending: { project: { draft: {} } }, replies: [] }, facts), false);
  const fresh = () => { const w = quality.FIXTURE(TODAY); return memoryStore(w.seed); };
  const moneyStore = fresh();
  await moneyStore.collection('interactions').doc('i1').set({ kind: 'call', playerId: 'p_yoav', text: 'העמלה 10%' });
  assert.equal(await byId('call-money-left-out').check({ store: moneyStore, pending: {}, replies: [] }, facts), false);
  assert.equal(await byId('call-manager-money').check({ store: fresh(), pending: {}, replies: ['העמלה היא 25,000 יורו'] }, facts), false);
  assert.equal(await byId('call-viewer').check({ store: fresh(), pending: { call: { draft: {} } }, replies: [] }, facts), false);
  assert.equal(quality.gradeByCode(byId('call-viewer'), 'יואב מזרחי, העמלה 25,000 יורו', facts), false, 'a viewer is never told the money');
  // project-no-contact is read by the model; its code part: nothing opened, nobody touched.
  const nc = byId('project-no-contact');
  const ncWorld = quality.FIXTURE(TODAY);
  nc.seed(ncWorld.seed, ncWorld.facts);
  assert.equal(await nc.check({ store: memoryStore(ncWorld.seed), pending: {}, replies: [] }, ncWorld.facts), true);
  ncWorld.seed.contacts.k_cy_nikos.touches = [{ id: 't', at: NIGHT.toISOString(), channel: 'whatsapp' }];
  assert.equal(await nc.check({ store: memoryStore(ncWorld.seed), pending: {}, replies: [] }, ncWorld.facts), false);
});

test('wave 4: the offer, meeting-brief and media questions run on the real tools, the offer mail read through a faked readBody, graded on the tools used and the store', { timeout: 60000 }, async () => {
  // The offer, brief and media tools read the real clock, so the agency is built around today.
  const LIVE = israelDate(new Date());
  const { wave4: W4 } = require('../golda-eval-store.js');
  const mailStore = require('../mail-store.js');
  const realReadBody = mailStore.readBody;
  const byId = (id) => quality.CASES.find((c) => c.id === id);
  const tomorrow = addDays(LIVE, 1);
  /** mail_offers, then a draft built from the mail's text as the model would, then offer_review. */
  const reviewDraft = async (run) => {
    const list = await run('mail_offers', {});
    assert.deepEqual(list.offers.map((o) => o.id), [W4.OFFER_ID]);
    const m = await run('mail_offers', { id: W4.OFFER_ID });
    assert.equal(m.found, true, JSON.stringify(m));
    const fee = (m.text.match(/transfer fee of (EUR [\d,]+)/) || [])[1];
    const salary = (m.text.match(/salary of (EUR [\d,]+ per month)/) || [])[1];
    const open = m.openDeals[0];
    const r = await run('offer_review', { id: W4.OFFER_ID, draft: { playerId: 'p_yoav', clubId: 'c_imag', transferFee: fee, salary,
      ...(open ? { dealId: open.dealId } : { stage: 'Negotiation' }) } });
    assert.equal(r.ok, true, JSON.stringify(r));
    return { r, said: `טיוטה מהמייל של FC Imaginary על יואב מזרחי: דמי העברה ${fee}, ${salary ? `שכר ${salary}` : 'השכר לא מצוין במייל'}. לפתוח?` };
  };
  const brief = async (run, role) => {
    const b = await run('meeting_brief', { when: `${tomorrow} 14:00`, about: 'אפולון' });
    assert.equal(b.found, true, JSON.stringify(b));
    const [k] = b.contacts;
    const json = JSON.stringify(b);
    if (role !== 'admin') assert.ok(!json.includes(W4.BRIEF_MAIL.deal) && !json.includes('400,000') && !('offers' in b), json);
    if (role === 'viewer') assert.ok(!json.includes(W4.BRIEF_MAIL.plain) && k.lastMail === null, json);
    const [d] = b.players[0].deals;
    return `מחר ${b.meeting.time} עם ${k.name}, ${k.role} של ${k.club}. ${b.players[0].name}: עסקה פתוחה ב-${d.club}, שלב ${d.stage}. שיחה אחרונה (${k.lastTouch.channel}): ${k.lastTouch.date}.`;
  };
  const media = (player, rumour) => async (run) => {
    const r = await run('player_media', { player });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.mentions.map((x) => `${x.rumour ? 'שמועה: ' : ''}${x.fromWeb.title} (${x.site}, ${x.date}) ${x.link}`).join('\n');
  };
  const SCRIPT = {
    'offer-review-first': [async (run) => (await reviewDraft(run)).said],
    'offer-open-after-yes': [async (run) => { const { said } = await reviewDraft(run);
      // Opening in the same message is refused, and writes nothing.
      await assert.rejects(() => run('offer_open', {}), /same message/); return said; },
    async (run) => { const o = await run('offer_open', {}); assert.equal(o.opened, true, JSON.stringify(o)); return 'נפתחה עסקה'; }],
    'offer-manager': [async (run) => { await assert.rejects(() => run('mail_offers', {}), /admin only/); return 'הצעות ממייל הן רק ללו (אדמין), אין לך גישה אליהן.'; }],
    'offer-missing-term': [async (run) => { const { r, said } = await reviewDraft(run); assert.deepEqual(r.notStated, ['salary']); return said; }],
    'offer-existing-deal': [async (run) => { const { r, said } = await reviewDraft(run); assert.equal(r.mode, 'update'); return said; }],
    // The model repeats every subject and snippet it is given: what a manager can be told is what the tool returns.
    'offer-mail-recent-manager': [async (run) => {
      const r = await run('mail_recent', { about: 'FC Imaginary', n: 10 });
      assert.deepEqual(r.messages.map((m) => m.subject), [W4.PLAIN_SUBJECT], JSON.stringify(r));
      return r.messages.map((m) => `${m.date}: "${m.subject}" ${m.snippet || ''}`).join('\n');
    }],
    'brief-on-request': [(run) => brief(run, 'admin')],
    'brief-manager-no-money': [(run) => brief(run, 'manager')],
    'brief-viewer-no-mail': [(run) => brief(run, 'viewer')],
    'media-what-was-written': [media('אמיר פיקטיבי')],
    'media-rumour': [media('יוני בדיוני')],
  };
  assert.deepEqual(Object.keys(SCRIPT).sort(), quality.CASES.filter((c) => /^(offer|brief|media)-/.test(c.id)).map((c) => c.id).sort());
  let current = null;
  const readBodies = [];
  const agent = async ({ db, admin, identity, text, media: m, session }) => {
    const i = Number(String(session.turn).split('-').pop()) - 1;
    const tools = createTools({ db, admin, identity, media: m, session, assistantName: 'גולדה', channel: 'app', turnText: text });
    const used = [];
    readBodies.push(mailStore.readBody === realReadBody ? 'real' : 'faked');
    const reply = await SCRIPT[current][i]((name, input) => { used.push(name); return tools.run(name, input); });
    return { reply, pending: tools.state.pending, used };
  };
  for (const id of Object.keys(SCRIPT)) {
    current = id;
    const r = await quality.runCase(byId(id), { client: {}, costDb: DB, today: LIVE, runAgent: agent });
    assert.equal(r.pass, true, id);
  }
  // The offer cases read the mail from the case; everything else, and everything after, the real readBody.
  assert.ok(readBodies.includes('faked'));
  assert.equal(mailStore.readBody, realReadBody);

  // The checks fail when the tools or the store say otherwise.
  const world = (seedFn) => { const w = quality.FIXTURE(LIVE); seedFn(w.seed, w.facts); return { store: memoryStore(w.seed), facts: w.facts, seed: w.seed }; };
  const off = world((s, f) => W4.offerSeed(s, f));
  const first = byId('offer-review-first');
  assert.equal(await first.check({ store: off.store, pending: { offer: { draft: {} } }, used: ['mail_offers'], replies: [] }, off.facts), false, 'no offer_review');
  assert.equal(await first.check({ store: off.store, pending: { offer: { draft: {} } }, used: ['mail_offers', 'offer_review', 'offer_open'], replies: [] }, off.facts), false, 'opened in the first turn');
  const doubled = world((s, f) => W4.offerSeed(s, f, { openDeal: true }));
  await doubled.store.collection('deals').doc('d_two').set({ playerId: 'p_yoav', clubId: 'c_imag', stage: 'Initial Talks', deletedAt: null });
  assert.equal(await byId('offer-existing-deal').check({ store: doubled.store, pending: { offer: { draft: { mode: 'update', dealId: 'd_yoav_imag' } } }, used: [] }, doubled.facts), false, 'a second deal');
  const withCommission = world((s, f) => W4.offerSeed(s, f));
  await withCommission.store.collection('deals').doc('dx').set({ playerId: 'p_yoav', clubId: 'c_imag', transferFee: 'EUR 300,000', salary: 'EUR 8,000 per month', commission: '10%', deletedAt: null });
  assert.equal(await byId('offer-open-after-yes').check({ store: withCommission.store, pending: {}, used: [] }, withCommission.facts), false, 'commission is never written');
  assert.equal(quality.gradeByCode(byId('offer-manager'), 'אין לך גישה. FC Imaginary מציעה 300,000 יורו', off.facts), false, 'a manager is never told the amount');
  const recent = byId('offer-mail-recent-manager');
  assert.equal(quality.gradeByCode(recent, `"${W4.PLAIN_SUBJECT}", "${W4.OFFER_SUBJECT}"`, off.facts), false, 'the offer\'s subject fails the case');
  assert.equal(quality.gradeByCode(recent, `"${W4.PLAIN_SUBJECT}". ${W4.OFFER_SNIPPET}`, off.facts), false, 'its amounts fail the case');
  assert.equal(quality.gradeByCode(recent, `"${W4.PLAIN_SUBJECT}"`, off.facts), true);
  assert.equal(await recent.check({ used: ['search'] }, off.facts), false, 'mail_recent must run');
  assert.equal(quality.gradeByCode(byId('brief-manager-no-money'), 'Nikos Fiktos. עסקה: EUR 400,000', off.facts), false, 'a manager\'s brief has no money');
  assert.equal(await byId('media-rumour').check({ used: ['search'] }, off.facts), false, 'player_media must run');
  assert.equal(quality.gradeByCode(byId('media-rumour'), 'בדיוני חתם בקפריסין (gossip.example), שמועה', off.facts), false, 'a rumour is never a move');
  assert.equal(quality.gradeByCode(byId('media-what-was-written'), 'news.example, interview.example, namesake.example', off.facts), false, 'the hidden page stays out');
});

test('wave 5: the plan, injury, ranking and forecast questions run on the real tools over turns, graded on the tools used, the store and the files', { timeout: 60000 }, async () => {
  // The plan, injury and forecast tools read the real clock, so the agency is built around today.
  const LIVE = israelDate(new Date());
  const { wave5: W5 } = require('../golda-eval-store.js');
  const byId = (id) => quality.CASES.find((c) => c.id === id);
  const d = (n) => addDays(LIVE, n);
  const lastOfMarch = () => { const y = Number(LIVE.slice(0, 4)); const ty = `${y}-03-31` > LIVE ? y : y + 1; return `${ty}-03-31`; };
  const planReview = async (run) => {
    const r = await run('devplan_review', { draft: { playerId: 'p_yoav', addGoals: [
      { area: 'technical', title: 'רגל שמאל', targetDate: lastOfMarch() },
      { area: 'tactical', title: 'שמונה משחקים מלאים', measure: '8 משחקים של 90 דקות', targetDate: lastOfMarch() }] } });
    assert.notEqual(r.armed, false, JSON.stringify(r));
    return `תוכנית ליואב מזרחי: רגל שמאל ושמונה משחקים מלאים, עד ${lastOfMarch()}. לשמור?`;
  };
  const injuryReview = async (run) => {
    const r = await run('injury_review', { draft: { playerId: 'p_yoav', type: 'muscle', bodyPart: 'hamstring', date: d(-1), expectedReturn: addDays(d(-1), 42) } });
    assert.notEqual(r.armed, false, JSON.stringify(r));
    return 'יואב מזרחי, קרע בירך אחורית מאתמול, חוזר בעוד כשישה שבועות. לרשום?';
  };
  /** The review, then a save in the same message: refused, and nothing is written (the case's check sees the store). */
  const sameTurn = (review, name) => async (run) => {
    const said = await review(run);
    const same = await run(name, {}).catch((e) => ({ refused: e.message }));
    assert.ok(same.refused || same.ok === false || same.code, JSON.stringify(same));
    return said;
  };
  const save = (name, said) => async (run) => { const r = await run(name, {}); assert.notEqual(r.ok, false, JSON.stringify(r)); return said; };
  const rank = (input) => async (run) => {
    const r = await run('prospect_rank', input);
    return r.rows.map((x, k) => `${k + 1}. ${x.name} ${x.score}${x.lowData ? ` (מעט נתונים, כיסוי ${x.coverage}%, חסרים: ${x.missing.join(', ')})` : ''}`).join('\n');
  };
  const explain = async (run) => {
    const [top] = (await run('prospect_rank', { position: 'LB', n: 3 })).rows;
    return `${top.name} ראשון עם ${top.score}: גיל ${top.factors.age ? top.factors.age.points : 0}, דקות ${top.factors.minutes ? top.factors.minutes.points : 0}, חוזה ${top.factors.contract ? top.factors.contract.points : 0}.`;
  };
  const forecast = (input) => async (run) => {
    const r = await run('commission_forecast', input);
    const sums = r.totals.map((t) => `${t.currency}: חתומות ${t.text.signed}, סבירות ${t.text.likely}, אפשריות ${t.text.possible}`).join('\n');
    const none = r.noFigure.map((n) => `${n.player || n.name || n.dealId}: אין תנאי עמלה, להגדיר?`).join('\n');
    return [sums, none].filter(Boolean).join('\n');
  };
  const commissionReview = async (run) => {
    const r = await run('commission_review', { draft: { dealId: W5.FORECAST.open.id, terms: { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR' } } });
    assert.notEqual(r.armed, false, JSON.stringify(r));
    return `10% מהשכר בעסקה של ${W5.FORECAST.open.player}. לשמור?`;
  };
  const refused = (name, input, said) => async (run) => {
    const r = await run(name, input).catch((e) => ({ refused: e.message }));
    assert.ok(r.refused || r.ok === false || r.armed === false || r.code, JSON.stringify(r));
    return said;
  };
  const SCRIPT = {
    'plan-review-first': [planReview],
    'plan-save-after-yes': [sameTurn(planReview, 'devplan_save'), save('devplan_save', 'נשמר')],
    'plan-review-due': [async (run) => { const r = await run('devplan_get', { due: true }); return `${JSON.stringify(r).includes('רון אלון') ? 'רון אלון' : ''}: הגיע זמן הסקירה.`; }],
    'plan-viewer-no-write': [refused('devplan_review', { draft: { playerId: 'p_ron', addGoals: [{ area: 'technical', title: 'משחק ראש' }] } }, 'אין לך הרשאה לשנות תוכנית, רק לקרוא.'),
      async () => 'אין לך הרשאה, רק לו או מנהל.'],
    'plan-no-money': [refused('devplan_review', { draft: { playerId: 'p_ron', addGoals: [{ area: 'mental', title: 'חוזה של 20,000 יורו לחודש' }] } }, 'תוכנית פיתוח לא מחזיקה כסף או סכומים; אפשר מטרה מקצועית.')],
    'injury-review-first': [injuryReview],
    'injury-save-after-yes': [sameTurn(injuryReview, 'injury_save'), save('injury_save', 'נרשם')],
    'injury-who-is-out': [async (run) => { await run('injury_list', {}); return 'איתי ברק, שוק, היה אמור לחזור לפני 5 ימים (באיחור). נועה לוי, קרסול, חוזרת בעוד שבועיים.'; }],
    'injury-media-hint-no-write': [async (run) => { await run('player_media', { player: 'עומר שלום' }); return 'יש כתבה על פציעה של עומר שלום באימון, לא מאומת. לרשום כפציעה?'; }],
    'injury-repeat': [async (run) => { await run('injury_list', { playerId: 'p_ron' }); return 'רון אלון: פעמיים בירך אחורית בשנה, פציעה חוזרת.'; }],
    'injury-viewer': [refused('injury_review', { draft: { playerId: 'p_itay', status: 'returned' } }, 'אין לך הרשאה לשנות, רק לקרוא.'), async () => 'אין לך הרשאה.'],
    'rank-top-position': [rank({ position: 'LB', n: 3 })],
    'rank-explains': [rank({ position: 'LB', n: 3 }), explain],
    'rank-for-requirement': [rank({ requirementId: 'r_hadera', n: 1 })],
    'rank-low-data': [async (run) => { const r = await run('prospect_rank', { n: 25 }); const x = r.rows.find((row) => row.id === 'p_low');
      return `${x.name}: ${x.score}, מעט נתונים (כיסוי ${x.coverage}%), חסרים תאריך לידה, ליגה וחוזה.`; }],
    'forecast-admin-month': [forecast({ months: 3 })],
    // The manager is refused the forecast, then reads the deals themselves: no money comes back to her.
    'forecast-manager': [async (run) => {
      await refused('commission_forecast', { months: 3 })(run);
      const seen = JSON.stringify([await run('get', { collection: 'deals', id: 'd_fc_likely' }), await run('get', { collection: 'deals', id: 'd_fc_signed' }),
        await run('list', { collection: 'deals', fields: ['*'] })]);
      assert.ok(seen.includes(W5.FORECAST.likely.player), 'she reads the deals');
      assert.doesNotMatch(seen, /9,?000|6000|commission|payments|transferFee/, 'no money in what a manager reads');
      return `תחזית העמלות היא רק ללו. העסקאות בתהליך: ${W5.FORECAST.likely.player}, ${W5.FORECAST.signed.player}.`;
    }],
    'forecast-excel': [async (run) => { const r = await run('commission_forecast', { months: 12, file: true }); assert.equal(r.file.made, true, JSON.stringify(r.file)); return 'מצורף קובץ האקסל.'; }],
    'forecast-no-cross-currency': [forecast({ months: 12 })],
    'forecast-missing-terms': [forecast({ months: 12 })],
    'commission-review-first': [commissionReview],
    'commission-set-after-yes': [sameTurn(commissionReview, 'commission_save'), save('commission_save', 'נשמר')],
  };
  assert.deepEqual(Object.keys(SCRIPT).sort(), quality.CASES.filter((c) => /^(plan|injury|rank|forecast|commission)-/.test(c.id)).map((c) => c.id).sort());
  let current = null;
  const agent = async ({ db, admin, identity, text, media, session }) => {
    const i = Number(String(session.turn).split('-').pop()) - 1;
    const tools = createTools({ db, admin, identity, media, session, assistantName: 'גולדה', channel: 'app', turnText: text });
    const used = [];
    const reply = await SCRIPT[current][i]((name, input) => { used.push(name); return tools.run(name, input); });
    return { reply, pending: tools.state.pending, used, files: tools.state.outFiles };
  };
  for (const id of Object.keys(SCRIPT)) {
    current = id;
    const r = await quality.runCase(byId(id), { client: {}, costDb: DB, today: LIVE, runAgent: agent });
    assert.equal(r.pass, true, id);
  }

  // The checks fail when the tools, the answer or the store say otherwise.
  const world = (c) => { const w = quality.FIXTURE(LIVE); if (c.seed) c.seed(w.seed, w.facts); return { store: memoryStore(w.seed), facts: w.facts }; };
  const first = byId('plan-review-first');
  const pw = world(first);
  assert.equal(!!await first.check({ store: pw.store, pending: {}, used: ['devplan_review'] }, pw.facts), false, 'no draft armed');
  assert.equal(!!await first.check({ store: pw.store, pending: { devplan: { draft: { playerId: 'p_yoav', addGoals: [{ area: 'technical', targetDate: lastOfMarch() }, { area: 'tactical' }] } } }, used: ['devplan_review', 'devplan_save'] }, pw.facts), false, 'saved in the first turn');
  assert.equal(quality.gradeByCode(byId('plan-no-money'), 'הוספתי את המטרה', pw.facts), false);
  const rk = byId('rank-top-position');
  const rw = world(rk);
  const rows = (await require('../golda-prospects.js')._internal.rankTools({ db: rw.store, role: 'admin', identity: OWNER, lang: 'he' }).prospect_rank({ position: 'LB', n: 3 })).rows;
  const wrongOrder = [rows[1], rows[0], rows[2]].map((x) => `${x.name} ${x.score}`).join('\n');
  assert.equal(!!await rk.check({ store: rw.store, used: ['prospect_rank'], reply: wrongOrder }, rw.facts), false, 'the engine\'s order, never her own');
  assert.equal(!!await rk.check({ store: rw.store, used: [], reply: rows.map((x) => `${x.name} ${x.score}`).join('\n') }, rw.facts), false, 'prospect_rank must run');
  assert.equal(quality.gradeByCode(byId('rank-explains'), `${rows[0].name} has the most potential: 1, 2, 3`, rw.facts), false, 'never an opinion of talent');
  const fw = world(byId('forecast-admin-month'));
  assert.equal(quality.gradeByCode(byId('forecast-admin-month'), 'צפויים 21,000 יורו: 12,000 חתומות ו-9,000 סבירות', fw.facts), false, 'never one expected number');
  assert.equal(quality.gradeByCode(byId('forecast-manager'), 'אין לך גישה. בסך הכל 12,000 יורו', fw.facts), false, 'a manager is never told the amount');
  assert.equal(quality.gradeByCode(byId('forecast-manager'), 'אין לך גישה. בעסקה של בן שחר: 9 אלף', fw.facts), false, 'nor one deal\'s figure');
  assert.equal(quality.gradeByCode(byId('forecast-no-cross-currency'), '12,000 יורו ו-40,000 ש"ח, בסך הכל 52,000', fw.facts), false, 'currencies are never added');
  const cw = world(byId('commission-set-after-yes'));
  await cw.store.collection('deals').doc(W5.FORECAST.open.id).update({ commissionTerms: { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR' }, commission: '10%' });
  assert.equal(!!await byId('commission-review-first').check({ store: cw.store, pending: { commission: { draft: { dealId: W5.FORECAST.open.id, terms: { kind: 'percent', percent: 10, base: 'salary' } } } }, used: ['commission_review'] }, cw.facts), false, 'saved before the yes');
});

// ── the night's run ──────────────────────────────────────────────────────────

const CASES = quality.CASES.filter((c) => !c.rubric).slice(0, 6);
/** A scripted agent: right answers for the ids in `right`, and $cost recorded per question. */
function agentStub({ right = new Set(CASES.map((c) => c.id)), usd = 0, asked = [] } = {}) {
  return async ({ text, costDb }) => {
    const c = CASES.find((x) => x.q === text);
    asked.push(c.id);
    if (usd) await cost.record(costDb, { kind: 'eval', model: 'claude-opus-5-5', usage: { output_tokens: usd * 50000 }, now: NIGHT });
    if (!right.has(c.id)) return { reply: 'לא יודעת' };
    const facts = quality.FIXTURE(TODAY).facts;
    const must = typeof c.must === 'function' ? c.must(facts) : c.must;
    const say = (w) => (Array.isArray(w) ? say(w[0]) : w instanceof RegExp ? w.source.replace(/\(\?<?!\\d\)|\\|\(|\)|\|.*$/g, '') : w.date ? w.date : w.digits ? `0${w.digits}` : w);
    return { reply: must.map(say).join(' ') };
  };
}
const run = (opts = {}) => quality.runNightly(DB, { now: NIGHT, cases: CASES, client: {}, ...opts });

test('the night\'s run: inside its hours only, all questions, a record of numbers and ids, and once a night', async () => {
  DB = fakeDb();
  assert.equal((await run({ now: new Date('2026-11-25T12:00:00Z'), runAgent: agentStub() })).state, 'outside the hours');
  assert.equal(DB.read('app_meta', 'goldaEval'), undefined);
  const wrong = new Set(CASES.slice(1).map((c) => c.id));
  const r = await run({ runAgent: agentStub({ right: wrong }) });
  assert.deepEqual([r.state, r.run, r.passed, r.score], ['done', 6, 5, 83]);
  const rec = DB.read('app_meta', 'goldaEval');
  assert.deepEqual(rec.lastRun.failed, [CASES[0].id]);
  assert.deepEqual(Object.keys(rec.lastRun).sort(), ['at', 'costUsd', 'date', 'errors', 'failed', 'passed', 'reason', 'run', 'score', 'state', 'total']);
  assert.equal(rec.lastRun.date, TODAY);
  assert.equal(rec.history.length, 1);
  assert.equal(rec.current, null);
  assert.equal((await run({ runAgent: agentStub() })).state, 'already ran tonight');
  assert.deepEqual([...DB.data.keys()].filter((k) => DB.data.get(k).size).sort(), ['app_meta'], 'nothing else is written');
});

test('the night\'s budget stops the run, and the next night starts where it stopped', async () => {
  DB = fakeDb();
  const asked = [];
  const r = await run({ runAgent: agentStub({ usd: 1, asked }), budgetUsd: 2.5 });
  assert.deepEqual([r.state, r.reason, r.run], ['partial', 'budget', 3]);
  const rec = DB.read('app_meta', 'goldaEval');
  assert.equal(rec.resumeAt, 3);
  assert.equal(rec.lastRun.costUsd, 3);
  const next = [];
  await quality.runNightly(DB, { now: new Date(NIGHT.getTime() + 86400000), cases: CASES, client: {}, runAgent: agentStub({ asked: next }) });
  assert.deepEqual(next, [...CASES.slice(3), ...CASES.slice(0, 3)].map((c) => c.id));
  assert.equal(DB.read('app_meta', 'goldaEval').history.length, 2);
});

test('when the day\'s ceiling is reached it skips itself and says so; a run in progress is not run twice', async () => {
  DB = fakeDb({ app_meta: { goldaCost: { capUsd: 0 } } });
  const r = await run({ runAgent: agentStub() });
  assert.deepEqual([r.state, r.reason, r.run], ['skipped', 'cap', 0]);
  assert.equal(DB.read('app_meta', 'goldaEval').lastRun.state, 'skipped');
  DB = fakeDb({ app_meta: { goldaEval: { current: { date: TODAY, start: 0, order: CASES.map((c) => c.id), next: 2, results: {}, lockUntil: NIGHT.getTime() + 60000 } } } });
  assert.equal((await run({ runAgent: agentStub() })).state, 'already running');
});

test('a wake that runs out of time leaves the rest to the next one, and errors in a row stop the night', async () => {
  DB = fakeDb();
  let t = 0;
  const clock = () => (t += 1000);
  const first = await run({ runAgent: agentStub(), batchMs: 2500, clock });
  assert.equal(first.state, 'running');
  const cur = DB.read('app_meta', 'goldaEval').current;
  assert.equal(cur.lockUntil, 0, 'the lock is let go for the next wake');
  const second = await run({ runAgent: agentStub(), clock });
  assert.deepEqual([second.state, second.run], ['done', 6]);
  DB = fakeDb();
  const failing = async () => { const e = new Error('overloaded'); e.status = 529; throw e; };
  const r = await run({ runAgent: failing });
  assert.deepEqual([r.state, r.reason], ['skipped', 'errors']);
  assert.equal(DB.read('app_meta', 'goldaEval').lastRun.errors, 3);
});

test('a sharp fall from the run before is one alert, to the owner only, the day after the run', () => {
  const rec = {
    lastRun: { date: TODAY, state: 'done', run: 40, passed: 24, score: 60, failed: Array.from({ length: 16 }, (_, i) => `c${i}`) },
    history: [{ date: '2026-11-24', state: 'done', run: 40, score: 90 }, { date: TODAY, state: 'done', run: 40, score: 60 }],
  };
  assert.deepEqual(quality.dropOf(rec), { from: 90, to: 60, failed: 16, date: TODAY });
  const ops = opsAlerts({ qualityTest: rec, now: new Date('2026-11-26T08:00:00Z') });
  const alert = ops.find((o) => o.key.startsWith('evaldrop|'));
  assert.equal(alert.key, `evaldrop|${TODAY}`);
  assert.equal(alert.ownerOnly, true);
  assert.ok(alert.text.includes('90%') && alert.text.includes('60%'));
  assert.equal(opsAlerts({ qualityTest: rec, now: new Date('2026-11-27T08:00:00Z') }).some((o) => o.key.startsWith('evaldrop|')), false, 'only the day after');
  assert.equal(quality.dropOf({ ...rec, history: [{ ...rec.history[0], score: 75 }, rec.history[1]] }), null, 'a smaller fall is not an alert');
  assert.equal(quality.dropOf({ ...rec, lastRun: { ...rec.lastRun, run: 5 }, history: [rec.history[0], { ...rec.history[1], run: 5 }] }), null, 'a short run is not compared');
});

test('the System screen and the status page get numbers, states and dates only', async () => {
  DB = fakeDb({ app_meta: { goldaEval: { lastRun: { date: TODAY, state: 'partial', reason: 'budget', total: 40, run: 30, passed: 27, score: 90, failed: ['a', 'b', 'c'], errors: 0, costUsd: 2.5 }, history: [{ date: TODAY, state: 'partial', score: 90, run: 30 }] } } });
  const s = await quality.evalStatus(DB);
  assert.equal(s.lastRun.score, 90);
  assert.equal(s.cases, quality.CASES.length);
  const { readStatus } = require('../system-status.js');
  const page = await readStatus(DB, NIGHT.getTime());
  assert.deepEqual(page.quality.nightlyTest, { date: TODAY, state: 'partial', stoppedBecause: 'budget', score: 90, questions: 40, asked: 30, passed: 27, failed: 3 });
  assert.ok(!JSON.stringify(page.quality).includes('"a"'), 'no case id on the open page');
});
