// Wave 3's scaffold (plan 3.1), switched on by the merge: the registry of the
// long work (lib/golda-work.js) is checked on load and offers its six tools by
// role; the four packages are live; a call recording reaches the model as its
// transcript for one turn only (cut like a text file) and never as a file
// attach_file could keep; the two new cost kinds; the briefing's projects
// section is there only when there are projects. All people are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const work = require('../golda-work.js');
const recording = require('../golda-recording.js');
const projectRun = require('../golda-project-run.js');
const projects = require('../golda-projects.js');
const calls = require('../golda-calls.js');
const cost = require('../golda-cost.js');
const { toolsFor, TOOLS, createTools, runAgent, systemPrompt, _internal } = require('../wa-agent.js');
const { buildBriefing } = require('../golda-briefing.js');
const ai = require('../golda-briefing-ai.js');

const LOU = { name: 'Lou Test', role: 'admin', email: 'lou@x.com' };
const admin = { firestore: { FieldValue: { serverTimestamp: () => 'now', delete: () => undefined } } };
// An invented call: names and clubs made up for the test.
const TRANSCRIPT = 'Noam Barzilai (fictional) spoke with the sports director of FC Imaginary about a trial in March.';

// ── the registry and the stubs ──

test('the registry is checked on load and switched on: the twenty-one tools, their permissions, implementations and prompt lines', () => {
  assert.equal(work.WORK_READY, true);
  // Wave 4's three modules are registered and switched on by their own flags (lib/__tests__/golda-wave4.test.js);
  // wave 5's four likewise (lib/__tests__/golda-wave5.test.js), all switched on by the wave 5 merge.
  assert.deepEqual(work.MODULES, [projects, calls, require('../golda-offers.js'), require('../golda-meeting-brief.js'), require('../golda-media.js'),
    require('../golda-devplan.js'), require('../golda-injuries.js'), require('../golda-prospects.js'), require('../golda-forecast.js')]);
  for (const m of work.MODULES) {
    assert.ok(Array.isArray(m.TOOL_DEFS) && Array.isArray(m.READ) && m.ACTIONS && typeof m.tools === 'function' && typeof m.section === 'function');
  }
  const SIX = ['project_plan', 'project_open', 'project_status', 'project_update', 'call_review', 'call_save'];
  const OFFERS = ['mail_offers', 'offer_review', 'offer_open'];
  const WAVE4_READ = ['meeting_brief', 'player_media'];
  const PLAN = ['devplan_get', 'devplan_review', 'devplan_save'];
  const INJURY = ['injury_list', 'injury_review', 'injury_save'];
  const RANK = ['prospect_rank'];
  const FORECAST = ['commission_forecast', 'commission_review', 'commission_save'];
  const ALL = [...SIX, ...OFFERS, ...WAVE4_READ, ...PLAN, ...INJURY, ...RANK, ...FORECAST];
  assert.equal(ALL.length, 21);
  assert.deepEqual(work.WORK_TOOL_DEFS.map((t) => t.name).sort(), [...ALL].sort());
  assert.deepEqual(work.WORK_READ_TOOLS, ['project_status', 'meeting_brief', 'player_media', 'devplan_get', 'injury_list', 'prospect_rank'],
    'reading a project, a meeting brief, the media, a plan, the injuries and the ranking is open to every role');
  assert.deepEqual(work.WORK_TOOL_ACTION, { project_plan: 'edit', project_open: 'edit', project_update: 'edit', call_review: 'edit', call_save: 'edit',
    mail_offers: 'money', offer_review: 'money', offer_open: 'money',
    devplan_review: 'edit', devplan_save: 'edit', injury_review: 'edit', injury_save: 'edit',
    commission_forecast: 'money', commission_review: 'money', commission_save: 'money' });
  assert.deepEqual(Object.keys(work.workTools({ db: fakeDb(), role: 'admin', state: { pending: {} }, identity: LOU, turnId: 1 })).sort(), [...ALL].sort());
  // What each role is offered: a viewer reads only; a manager edits but gets no money tools; an admin gets all twenty-one.
  const MONEY = [...OFFERS, ...FORECAST];
  const mine = (role) => toolsFor(role).map((t) => t.name).filter((n) => ALL.includes(n)).sort();
  assert.deepEqual(mine('viewer'), ['devplan_get', 'injury_list', 'meeting_brief', 'player_media', 'project_status', 'prospect_rank']);
  assert.deepEqual(mine('manager'), ALL.filter((n) => !MONEY.includes(n)).sort());
  assert.deepEqual(mine('admin'), [...ALL].sort());
  for (const n of ALL) assert.ok(TOOLS.some((t) => t.name === n), n);
  // The prompt: the writers' rules for an editor, reading only for a viewer, the money tools for an admin only.
  for (const channel of ['whatsapp', 'app']) {
    assert.match(work.workSection('manager', channel), /project_plan[\s\S]*call_review/);
    assert.doesNotMatch(work.workSection('viewer', channel), /project_plan|call_review|call_save/);
    assert.match(work.workSection('viewer', channel), /project_status/);
    for (const role of ['viewer', 'manager', 'admin']) assert.match(work.workSection(role, channel), /meeting_brief[\s\S]*player_media/);
    for (const role of ['viewer', 'manager', 'admin']) assert.match(work.workSection(role, channel), /devplan_get[\s\S]*injury_list[\s\S]*prospect_rank/);
    assert.match(work.workSection('manager', channel), /devplan_review[\s\S]*injury_review/);
    assert.match(work.workSection('admin', channel), /mail_offers[\s\S]*offer_review[\s\S]*offer_open/);
    assert.match(work.workSection('admin', channel), /commission_forecast[\s\S]*commission_review[\s\S]*commission_save/);
    for (const role of ['viewer', 'manager']) assert.doesNotMatch(work.workSection(role, channel), /mail_offers|offer_review|offer_open|commission_review|commission_save/);
  }
  assert.match(systemPrompt('גולדה', LOU, null, [], 'whatsapp'), /project_plan/);
  assert.match(systemPrompt('גולדה', LOU, null, [], 'whatsapp'), /call_review/);
  assert.match(systemPrompt('גולדה', LOU, null, [], 'whatsapp'), /mail_offers/);
  assert.match(systemPrompt('גולדה', LOU, null, [], 'whatsapp'), /commission_forecast/);
});

test('the packages are live: audio types taken, a recording recognised, nothing due on an empty db', async () => {
  assert.equal(recording.CALLS_READY, true);
  assert.deepEqual(recording.AUDIO_TYPES, recording._internal.APP_AUDIO_TYPES);
  assert.ok(recording.AUDIO_TYPES.length > 0);
  assert.deepEqual(recording.LIMITS, { bytes: 14 * 1024 * 1024, minutes: 90, perWriterPerDay: 6, timeoutMs: 8 * 60 * 1000 });
  assert.equal(recording.isRecording({ type: 'audio' }, { buffer: Buffer.from('x'), mimeType: 'audio/mpeg' }), true, 'an audio file that is not a voice note is a recording');
  assert.equal(recording.isRecording({ type: 'audio', voice: true }, { buffer: Buffer.from('x'), mimeType: 'audio/ogg' }), false, 'a short voice note stays a voice note');
  // A voice note goes on as today: intake lets it through without calling the engine.
  let called = 0;
  const engine = async () => { called += 1; return { ok: false, reason: 'error' }; };
  assert.equal(await recording.intake({ db: fakeDb(), msg: { type: 'audio', voice: true }, media: { buffer: Buffer.from('x'), mimeType: 'audio/ogg' }, channel: 'whatsapp', identity: LOU, transcribe: engine }), null);
  assert.equal(called, 0);
  // With no service account the engine says so before any call.
  assert.equal((await recording.transcribeLong(Buffer.from('x'), 'audio/ogg', { langs: ['he', 'en', 'ar'], svc: {} })).reason, 'no_credentials');
  assert.deepEqual(await projectRun.runDue({ db: fakeDb() }), []);
  assert.deepEqual(await projectRun.forBriefing({ db: fakeDb(), user: { email: 'lou@x.com' }, now: new Date() }), []);
  assert.deepEqual(await projects.listFor(fakeDb(), { role: 'admin', email: 'lou@x.com' }), []);
  // The app takes the call recording types besides its six file kinds.
  const { APP_FILE_TYPES } = require('../golda-worker.js');
  assert.deepEqual(Object.keys(APP_FILE_TYPES).filter((k) => APP_FILE_TYPES[k] === 'audio').sort(), [...recording.AUDIO_TYPES].sort());
  assert.equal(Object.keys(APP_FILE_TYPES).length, 6 + recording.AUDIO_TYPES.length);
});

// ── the two cost kinds ──

test('cost: a project\'s web pass is background work under the ceiling; a transcription is never blocked', async () => {
  assert.ok(cost.KINDS.includes('project') && cost.KINDS.includes('transcribe'));
  assert.equal(cost.KINDS[cost.KINDS.length - 1], 'other', 'other stays last');
  const db = fakeDb({ app_meta: { goldaCost: { capUsd: 0 } } });
  assert.equal((await cost.gate(db, 'project')).ok, false, 'a ceiling of 0 stops a web pass');
  assert.deepEqual(await cost.gate(db, 'transcribe'), { ok: true, reason: 'never capped', spentUsd: 0, capUsd: 0 });
  await cost.record(db, { kind: 'project', model: 'claude-opus-5-5', usage: { output_tokens: 50000 } });
  await cost.record(db, { kind: 'transcribe', model: 'claude-opus-5-5', usage: { output_tokens: 50000 } });
  const [day] = db.all('golda_cost');
  assert.deepEqual(day.byKind, { project: { usd: 1, calls: 1 }, transcribe: { usd: 1, calls: 1 } });
  assert.equal(day.backgroundUsd, 1, 'only the project counts against the ceiling');
});

// ── a recording's transcript, for this turn only ──

test('the transcript is one text block with its heading, cut at 200,000 characters', () => {
  const blocks = _internal.mediaBlocks({ transcript: TRANSCRIPT, recording: { minutes: 12, engine: 'test' } });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'text');
  assert.equal(blocks[0].text, `Call recording transcript — for this turn only, not saved:\n${TRANSCRIPT}`);
  const long = 'א'.repeat(250000);
  const [cut] = _internal.mediaBlocks({ transcript: long, recording: {} });
  assert.ok(cut.text.startsWith(_internal.TRANSCRIPT_HEAD));
  assert.match(cut.text.split('\n')[0], /cut at 200000 characters/);
  assert.equal(cut.text.slice(cut.text.indexOf('\n') + 1).length, 200000);
  assert.equal(_internal.mediaBlocks({ transcript: '  ', recording: {} }), null, 'an empty transcript shows nothing');
  assert.equal(_internal.mediaBlocks(null), null);
  // A file still goes through fileBlocks, as before.
  const photo = _internal.mediaBlocks({ buffer: Buffer.from('jpeg'), mimeType: 'image/jpeg', filename: 'p.jpg' });
  assert.deepEqual(photo.map((b) => b.type), ['text', 'image']);
});

test('runAgent: the model sees the transcript; the stored turn, the reply and the pending bag never carry it', async () => {
  const seen = [];
  const client = { beta: { messages: { stream: (req) => ({ finalMessage: async () => {
    seen.push(JSON.parse(JSON.stringify(req.messages)));
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Got it.' }], usage: {} };
  } }) } } };
  const db = { collection: () => { throw new Error('no db in this test'); } };
  const pending = { call: { draft: { summary: 'a trial in March' }, armedInTurn: 3, at: 1764000000000 } };
  const out = await runAgent({ db, admin, identity: LOU, text: '🎙 a call recording', media: { transcript: TRANSCRIPT, recording: { minutes: 12, engine: 'test' } },
    session: { turn: 4, history: [], pending }, assistantName: 'Golda', client, channel: 'app', memories: [], factCheck: false });
  const last = seen[0][seen[0].length - 1];
  assert.ok(Array.isArray(last.content));
  assert.ok(last.content.some((b) => b.type === 'text' && b.text.includes(TRANSCRIPT)), 'the model sees the words');
  assert.ok(!last.content.some((b) => b.type === 'image' || b.type === 'document'), 'no file block');
  assert.doesNotMatch(out.userText, /FC Imaginary/, 'the stored line holds no transcript');
  assert.match(out.userText, /Call recording \(12 min\)/);
  assert.doesNotMatch(JSON.stringify(out), /FC Imaginary/, 'nothing returned carries it');
  assert.deepEqual(out.pending, pending, 'the pending bag comes back as it was');
  // A session with no bag gives an empty one.
  const plain = await runAgent({ db, admin, identity: LOU, text: 'thanks', session: { turn: 1, history: [] }, assistantName: 'Golda', client, channel: 'app', memories: [], factCheck: false });
  assert.deepEqual(plain.pending, {});
});

test('attach_file refuses a call recording: it is never kept, and nothing is written', async () => {
  const db = fakeDb({ players: { p1: { fullName: 'Noam Barzilai (fictional)', contractFiles: [] } } });
  const tools = createTools({ db, admin, identity: LOU, media: { transcript: TRANSCRIPT, recording: { minutes: 12 } }, session: { turn: 1 }, assistantName: 'Golda' });
  await assert.rejects(tools.run('attach_file', { playerId: 'p1', field: 'contractFiles' }), /call recording: it is never kept/);
  assert.deepEqual(db.read('players', 'p1').contractFiles, []);
  assert.deepEqual(db.all('files'), []);
  assert.deepEqual(db.all('audit'), []);
  // Without a file the old answer stands.
  const none = createTools({ db, admin, identity: LOU, media: null, session: { turn: 1 }, assistantName: 'Golda' });
  await assert.rejects(none.run('attach_file', { playerId: 'p1', field: 'contractFiles' }), /no file was sent/);
});

// ── the morning briefing ──

const PROJECT = { id: 'g1', title: 'Club search: Noam Barzilai (fictional), Cyprus', moved: ['FC Imaginary: contacted'], waiting: ['AEK Invented: draft waits to be sent'], quiet: false };

test('the template briefing: no projects section when the list is empty, one when a project has something', () => {
  const now = new Date('2026-12-02T05:00:00Z');
  const base = { name: 'לו', alerts: [], games: [], goldaActions: 2, now };
  assert.equal(buildBriefing({ ...base, projects: [] }), buildBriefing(base));
  assert.doesNotMatch(buildBriefing({ ...base, projects: [] }), /פרויקטים/);
  const text = buildBriefing({ ...base, projects: [PROJECT, { id: 'g2', title: 'Quiet one', moved: [], waiting: [], quiet: true }, { id: 'g3', title: 'Nothing', moved: [], waiting: [], quiet: false }] });
  assert.match(text, /\*פרויקטים:\*\n_Club search: Noam Barzilai \(fictional\), Cyprus_\n• FC Imaginary: contacted\n• AEK Invented: draft waits to be sent\n_Quiet one_\n• שבוע בלי תזוזה/);
  assert.doesNotMatch(text, /Nothing/, 'a project with nothing to say is left out');
});

test('the written briefing: the prompt and the facts are as before when there are no projects; a numbered section when there are', async () => {
  const reqs = [];
  const client = { beta: { messages: { stream: (req) => { reqs.push(req); return { finalMessage: async () => ({ content: [{ type: 'text', text: 'בוקר טוב\n*היום:*\n• כלום' }], usage: {} }) }; } } } };
  const opts = { name: 'לו', today: '2026-12-02', games: [], alerts: [], fallbackText: 'תדריך', client };
  await ai.writeBriefing({ ...opts, projects: [] });
  await ai.writeBriefing(opts);
  await ai.writeBriefing({ ...opts, projects: [PROJECT] });
  const facts = (r) => JSON.parse(r.messages[0].content.split('Facts:\n')[1]);
  for (const r of reqs.slice(0, 2)) {
    assert.equal(r.system, ai.SYSTEM, 'the prompt is the one of before');
    assert.ok(!('projects' in facts(r)), 'no projects key in the facts');
    assert.doesNotMatch(r.system, /פרויקטים/);
  }
  const withProjects = reqs[2];
  assert.match(withProjects.system, /^10\. \*פרויקטים:\*/m);
  assert.match(withProjects.system, /^11\. The last line: הכל בבית:/m);
  assert.deepEqual(facts(withProjects).projects, [{ title: PROJECT.title, moved: PROJECT.moved, waiting: PROJECT.waiting, quiet: false }]);
});
