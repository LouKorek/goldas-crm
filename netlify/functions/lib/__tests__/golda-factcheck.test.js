// The fact check before an answer goes out (lib/golda-factcheck.js): what it
// skips, what it corrects, that it never touches buttons or links, that it
// fails open, and that it runs inside the real agent loop with its cost and its
// counters. The model is scripted; no network.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.FIREBASE_SERVICE_ACCOUNT_KEY = '{}';
delete process.env.ANTHROPIC_API_KEY;
const { fakeDb, stubFirestore } = require('./fake-firestore.js');

let DB;
stubFirestore(() => DB);
const fc = require('../golda-factcheck.js');
const { runAgent } = require('../wa-agent.js');
const cost = require('../golda-cost.js');
const { israelDate } = require('@goldas/domain');

const OPUS = 'claude-opus-5-5';
const TOOL_LOG = [{ name: 'get', output: JSON.stringify({ collection: 'players', id: 'dana', fullName: 'דנה כהן', contractEnd: '2027-06-30', currentClub: 'מכבי כפר סבא' }) }];
const USAGE = { input_tokens: 1000, output_tokens: 100 };

/** A client whose create() answers with these corrections (or throws), and remembers what it was asked. */
function checker(answer, { usage = USAGE, stop = 'end_turn' } = {}) {
  const asked = [];
  return {
    asked,
    beta: { messages: { create: async (req, opts) => {
      asked.push({ req, opts });
      if (answer instanceof Error) throw answer;
      return { model: OPUS, stop_reason: stop, usage, content: [{ type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }] };
    } } },
  };
}

test('nothing to check: no tool data, or a draft with no date, number, sum or name, is passed through without a call', async () => {
  DB = fakeDb();
  const c = checker({ corrections: [] });
  for (const [draft, log] of [['החוזה של דנה נגמר ב-30.6.2027', []], ['בשמחה, תמיד כאן בשבילך', TOOL_LOG], ['', TOOL_LOG]]) {
    const r = await fc.checkDraft({ client: c, draft, toolLog: log, db: DB });
    assert.equal(r.outcome, 'skipped');
    assert.equal(r.text, draft);
  }
  assert.equal(c.asked.length, 0);
  assert.equal(DB.all('golda_cost').length, 0, 'a skipped check costs nothing');
  const day = DB.read('app_meta', 'goldaFactCheck').days[israelDate(new Date())];
  assert.deepEqual(day, { drafts: 3, checked: 0, skipped: 3, changed: 0, failed: 0 });
});

test('a name the tools returned is a fact worth checking even with no digit in the draft', () => {
  const { hasFacts, namesIn } = fc._internal;
  const names = namesIn(TOOL_LOG);
  assert.ok(names.includes('דנה כהן') && names.includes('מכבי כפר סבא'));
  assert.equal(hasFacts('דנה משחקת במכבי כפר סבא', names), true);
  assert.equal(hasFacts('היא משחקת שם כבר שנים', names), false);
  assert.equal(hasFacts('החוזה שלה נגמר ביוני', []), true, 'a month in words is a date');
  assert.equal(hasFacts('המשכורת שבעה אלף יורו', []), true, 'a sum in words is money');
});

test('a wrong date is corrected once, as an exact replacement, from the draft and the tool data only', async () => {
  DB = fakeDb();
  const c = checker({ corrections: [{ wrong: '31.6.2027', right: '30.6.2027' }] });
  const draft = 'החוזה של דנה כהן במכבי כפר סבא נגמר ב-31.6.2027.';
  const r = await fc.checkDraft({ client: c, draft, toolLog: TOOL_LOG, db: DB });
  assert.equal(r.outcome, 'changed');
  assert.equal(r.text, 'החוזה של דנה כהן במכבי כפר סבא נגמר ב-30.6.2027.');
  assert.equal(c.asked.length, 1, 'one call, no second round');
  const { req, opts } = c.asked[0];
  assert.equal(req.model, OPUS);
  assert.equal(req.output_config.effort, 'low');
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal(req.messages.length, 1, 'it sees one message: the draft and the data');
  const prompt = req.messages[0].content;
  assert.ok(prompt.includes(draft) && prompt.includes('2027-06-30'));
  assert.ok(!req.system && !req.tools, 'no system prompt, no tools: a lean call');
  assert.deepEqual([opts.maxRetries, opts.timeout <= 20000], [0, true], 'it never holds an answer up for long');
  const [day] = DB.all('golda_cost');
  assert.deepEqual(day.byKind, { factcheck: { usd: 0.006, calls: 1 } });
  assert.equal(day.backgroundUsd, 0, 'it is part of the conversation, never under the ceiling');
  assert.equal(DB.read('app_meta', 'goldaFactCheck').days[israelDate(new Date())].changed, 1);
});

test('buttons and links are never touched, made-up text is never inserted, and at most a few corrections apply', () => {
  const { applyCorrections, MAX_CORRECTIONS } = fc._internal;
  const draft = 'המשחק ב-20:00 ביום שני.\nhttps://goldas-crm.netlify.app/players/20\n[[כפתורים: 20:00 | לא]]';
  const r = applyCorrections(draft, [{ wrong: '20:00', right: '19:30' }, { wrong: 'players/20', right: 'players/21' }, { wrong: 'לא]]', right: 'כן]]' }, { wrong: 'אין כזה', right: 'x' }]);
  assert.equal(r.text, 'המשחק ב-19:30 ביום שני.\nhttps://goldas-crm.netlify.app/players/20\n[[כפתורים: 20:00 | לא]]');
  assert.equal(r.applied, 1);
  const many = Array.from({ length: 12 }, (_, i) => ({ wrong: `#${i}#`, right: `!${i}!` }));
  assert.equal(applyCorrections(many.map((m) => m.wrong).join(' '), many).applied, MAX_CORRECTIONS);
  assert.equal(applyCorrections('א 5 ב', [{ wrong: '5', right: 'x'.repeat(200) }]).applied, 0, 'a correction that would add a paragraph is not a correction');
});

test('it fails open: an error, a timeout, a refusal or an answer of the wrong shape leaves the draft as it was', async () => {
  const draft = 'החוזה של דנה נגמר ב-31.6.2027.';
  for (const answer of [new Error('timeout'), 'not json', { nothing: true }]) {
    DB = fakeDb();
    const r = await fc.checkDraft({ client: checker(answer), draft, toolLog: TOOL_LOG, db: DB });
    assert.deepEqual([r.outcome, r.text], ['failed', draft]);
    assert.equal(DB.read('app_meta', 'goldaFactCheck').days[israelDate(new Date())].failed, 1);
  }
  DB = fakeDb();
  const refused = await fc.checkDraft({ client: checker({ corrections: [{ wrong: '31.6', right: '30.6' }] }, { stop: 'refusal' }), draft, toolLog: TOOL_LOG, db: DB });
  assert.deepEqual([refused.outcome, refused.text], ['failed', draft]);
  // A call that threw is still counted in the ledger, as an estimate.
  DB = fakeDb();
  await fc.checkDraft({ client: checker(new Error('529')), draft, toolLog: TOOL_LOG, db: DB });
  const [day] = DB.all('golda_cost');
  assert.equal(day.byKind.factcheck.calls, 1);
  assert.equal(day.estimatedCalls, 1);
});

test('a factcheck is never stopped by the ceiling, and the ledger knows the new kinds', async () => {
  assert.ok(cost.KINDS.includes('factcheck') && cost.KINDS.includes('eval'));
  assert.equal(cost.isBackground('factcheck'), false);
  assert.equal(cost.isBackground('eval'), true, 'the nightly test is background work');
  DB = fakeDb({ app_meta: { goldaCost: { capUsd: 0 } } });
  assert.equal((await cost.gate(DB, 'factcheck')).ok, true);
  assert.equal((await cost.gate(DB, 'eval')).ok, false);
});

test('inside the real agent loop: the answer goes out corrected, the chat and the check are recorded apart, the counters move', async () => {
  DB = fakeDb({ players: { dana: { fullName: 'דנה כהן', stage: 'represented', gender: 'Women', contractStatus: 'Under Contract', currentClub: 'מכבי כפר סבא', contractEnd: '2027-06-30' } } });
  let step = 0;
  const checks = [];
  const client = {
    beta: { messages: {
      stream: () => ({ finalMessage: async () => (step++ === 0
        ? { stop_reason: 'tool_use', usage: USAGE, content: [{ type: 'tool_use', id: 'u1', name: 'get', input: { collection: 'players', id: 'dana' } }] }
        : { stop_reason: 'end_turn', usage: USAGE, content: [{ type: 'text', text: 'החוזה של דנה כהן נגמר ב-31.6.2027.\n[[כפתורים: לעדכן | לא]]' }] }) }),
      create: async (req) => { checks.push(req); return { model: OPUS, stop_reason: 'end_turn', usage: USAGE, content: [{ type: 'text', text: JSON.stringify({ corrections: [{ wrong: '31.6.2027', right: '30.6.2027' }] }) }] }; },
    } },
  };
  const out = await runAgent({ db: DB, admin: { firestore: { FieldValue: {} } }, identity: { name: 'לו קורק', role: 'admin', email: 'lou.korek@gmail.com' }, assistantName: 'גולדה', memories: [],
    text: 'מתי נגמר החוזה של דנה?', session: { history: [] }, client });
  assert.equal(out.reply, 'החוזה של דנה כהן נגמר ב-30.6.2027.\n[[כפתורים: לעדכן | לא]]');
  assert.equal(out.usage.factCheck, 'changed');
  assert.equal(checks.length, 1);
  assert.ok(checks[0].messages[0].content.includes('"contractEnd":"2027-06-30"'), 'the check reads what the tool returned this turn');
  const [day] = DB.all('golda_cost');
  assert.deepEqual(Object.keys(day.byKind).sort(), ['chat', 'factcheck']);
  assert.equal(day.backgroundUsd, 0);
  assert.equal(DB.read('app_meta', 'goldaFactCheck').days[israelDate(new Date())].changed, 1);
});

test('a refusal, or factCheck: false, makes no check', async () => {
  DB = fakeDb();
  let calls = 0;
  const client = (stop, text) => ({ beta: { messages: {
    stream: () => ({ finalMessage: async () => ({ stop_reason: stop, usage: USAGE, content: [{ type: 'text', text }] }) }),
    create: async () => { calls++; return { stop_reason: 'end_turn', usage: USAGE, content: [{ type: 'text', text: '{"corrections":[]}' }] }; },
  } } });
  const base = { db: DB, admin: { firestore: { FieldValue: {} } }, identity: { name: 'לו', role: 'admin', email: 'lou.korek@gmail.com' }, assistantName: 'גולדה', memories: [], session: { history: [] } };
  await runAgent({ ...base, text: 'x', client: client('refusal', '') });
  await runAgent({ ...base, text: 'מה השעה?', client: client('end_turn', 'השעה 20:00'), factCheck: false });
  assert.equal(calls, 0);
});

test('the counters keep fourteen days and add up for the System screen', async () => {
  const days = {};
  for (let i = 1; i <= 20; i++) days[`2026-10-${String(i).padStart(2, '0')}`] = { drafts: 2, checked: 1, skipped: 1, changed: 1, failed: 0 };
  DB = fakeDb({ app_meta: { goldaFactCheck: { days } } });
  await fc.checkDraft({ client: checker({ corrections: [] }), draft: 'שלום', toolLog: [], db: DB, now: Date.parse('2026-11-25T10:00:00Z') });
  const kept = Object.keys(DB.read('app_meta', 'goldaFactCheck').days);
  assert.equal(kept.length, 14);
  assert.ok(kept.includes('2026-11-25'));
  const s = await fc.statsOf(DB, Date.parse('2026-11-25T10:00:00Z'));
  assert.deepEqual(s.today, { drafts: 1, checked: 0, skipped: 1, changed: 0, failed: 0 });
  assert.equal(s.period.changed, 13);
  assert.equal(s.days, 14);
});
