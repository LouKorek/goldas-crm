// Wave 3's scaffold in the worker and the background beat (plan 3.1, 3.3): the
// shared pending bag is saved on the session after a turn and handed to the
// next one; a call recording that lib/golda-recording.js takes reaches the
// agent as its transcript only and is never written to the inbox; the queue
// cron wakes the briefing worker with { task: 'projects' } when a project's
// web pass waits, and that worker hands it to lib/golda-project-run.js.
// People, clubs and files are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb } = require('./fake-firestore.js');

let currentDb = null;
const fsPath = require.resolve('../firestore.js');
const admin = { firestore: {
  FieldValue: { serverTimestamp: () => 'now', delete: () => undefined, increment: (n) => n },
  Timestamp: { fromMillis: (ms) => ms, now: () => Date.now() },
} };
require.cache[fsPath] = { id: fsPath, filename: fsPath, loaded: true, exports: { admin, getDb: () => currentDb, OWNER_EMAIL: 'lou@x.com', isLive: (d) => !(d && d.deletedAt) } };
const waPath = require.resolve('../wa-api.js');
require.cache[waPath] = { id: waPath, filename: waPath, loaded: true, exports: {
  sendText: async () => ['wamid.T'], sendButtons: async () => ['wamid.B'], sendList: async () => ['wamid.L'], markRead: async () => {},
} };
const authPath = require.resolve('../auth.js');
const kicks = [];
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
  withAuth: (_opts, handler) => (event, context) => handler(event, { ...context, auth: { user: { email: 'lou@x.com', role: 'admin' } } }),
  json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }),
  internalHeaders: async (purpose) => ({ 'x-internal-nonce': `nonce-${purpose}` }),
} };
// The agent is not called: the fake keeps what it was handed and answers with the bag it is told to.
const agentCalls = [];
let nextPending;
const agentPath = require.resolve('../wa-agent.js');
const realAgent = require('../wa-agent.js');
require.cache[agentPath].exports = { ...realAgent, runAgent: async (args) => {
  agentCalls.push(args);
  return { reply: 'OK.', pendingDeletes: [], changed: false, userText: (args.text || '').trim() || '(sent a file without text)', usage: null, files: [],
    ...(nextPending === undefined ? {} : { pending: nextPending }) };
} };
const { processMessage, pendingWrite } = require('../golda-worker.js');
const recording = require('../golda-recording.js');

const PDF = Buffer.from('%PDF-1.4 invented');
function world() {
  const dataUrl = `data:application/pdf;base64,${PDF.toString('base64')}`;
  return fakeDb({
    app_users: { 'lou@x.com': { name: 'Lou Test', role: 'admin' } },
    files: { '1764000000_rec0001': { name: 'call.pdf', originalName: 'call.pdf', type: 'application/pdf', size: PDF.length, parts: 1, uploadedBy: 'lou@x.com' } },
    'files/1764000000_rec0001/chunks': { 0: { data: dataUrl } },
  });
}
const queue = async (id, extra = {}) => {
  await currentDb.collection('wa_inbox').doc(id).set({ id, channel: 'app', email: 'lou@x.com', name: 'Lou Test', role: 'admin', type: 'text', text: 'hi', state: 'queued', ...extra });
  await processMessage(id);
};
const session = () => currentDb.read('wa_sessions', 'u_lou_x_com');

test('pendingWrite: only when the agent ran and the bag changed', () => {
  assert.equal(pendingWrite({}, undefined), null, 'the agent did not run');
  assert.equal(pendingWrite(undefined, {}), null, 'nothing before, nothing now');
  assert.equal(pendingWrite({ call: { at: 1 } }, { call: { at: 1 } }), null);
  assert.deepEqual(pendingWrite({ call: { at: 1 } }, {}), {}, 'a saved draft is gone');
  assert.deepEqual(pendingWrite(undefined, { project: { at: 2 } }), { project: { at: 2 } });
  assert.equal(pendingWrite({}, []), null);
});

test('the pending bag is saved after the turn, handed to the next one, and emptied when the draft is saved', async () => {
  currentDb = world(); agentCalls.length = 0;
  const draft = { call: { draft: { summary: 'a trial in March (fictional)' }, armedInTurn: 1, at: 1764000000000 } };
  nextPending = draft;
  await queue('app_p1');
  assert.deepEqual(session().pending, draft);
  assert.equal(session().turn, 1);

  // The next message: the agent gets the bag; the draft is saved, so the bag comes back empty.
  nextPending = {};
  await queue('app_p2');
  assert.deepEqual(agentCalls[1].session.pending, draft);
  assert.equal(agentCalls[1].session.turn, 2);
  assert.deepEqual(session().pending, {}, 'written whole: the saved draft does not linger');

  // A reply with no agent (the menu) and an agent with no bag leave it as it was.
  nextPending = { project: { draft: { title: 'x' }, armedInTurn: 3, at: 1 } };
  await queue('app_p3');
  nextPending = undefined;
  await queue('app_p4', { text: 'תפריט' });
  await queue('app_p5');
  assert.deepEqual(session().pending, { project: { draft: { title: 'x' }, armedInTurn: 3, at: 1 } });
  assert.equal(agentCalls.length, 4, 'the menu needed no agent');
});

test('with the stub, a file is a file: intake answers null and the agent gets the file', async () => {
  currentDb = world(); agentCalls.length = 0; nextPending = undefined;
  await queue('app_f1', { type: 'document', text: 'what is this?', fileId: '1764000000_rec0001' });
  assert.ok(agentCalls[0].media.buffer.equals(PDF));
  assert.equal(agentCalls[0].text, 'what is this?');
});

test('a recording that intake takes reaches the agent as its transcript only, and the inbox never holds it', async () => {
  currentDb = world(); agentCalls.length = 0; nextPending = undefined;
  const seen = [];
  const real = recording.intake;
  recording.intake = async (args) => {
    seen.push(args);
    return { note: '🎙 Call recording (12 min)', transcript: 'Dana Invented from FC Imaginary offered a trial in March.', meta: { minutes: 12, engine: 'test' } };
  };
  try {
    await queue('app_r1', { type: 'document', text: '', fileId: '1764000000_rec0001' });
  } finally { recording.intake = real; }
  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0]).sort(), ['channel', 'db', 'identity', 'media', 'msg']);
  assert.equal(seen[0].channel, 'app');
  assert.ok(seen[0].media.buffer.equals(PDF), 'intake gets the file itself');
  const { media, text } = agentCalls[0];
  assert.deepEqual(media, { transcript: 'Dana Invented from FC Imaginary offered a trial in March.', recording: { minutes: 12, engine: 'test' } });
  assert.equal(text, '🎙 Call recording (12 min)');
  const inbox = currentDb.read('wa_inbox', 'app_r1');
  assert.equal(inbox.state, 'done');
  assert.ok(!('transcript' in inbox), 'no transcript on the inbox row');
  const everything = JSON.stringify([currentDb.all('wa_inbox'), currentDb.all('wa_sessions'), currentDb.all('wa_sessions/u_lou_x_com/threads')]);
  assert.doesNotMatch(everything, /FC Imaginary/, 'the words are nowhere in what is stored');
});

// ── the background beat ──

const cron = require('../../golda-queue-cron.js');
const background = require('../../golda-briefing-background.js');
const projectRun = require('../golda-project-run.js');

function projectsDb(rows) {
  const asked = [];
  return { asked, collection: (name) => ({ where: (f, op, v) => ({ limit: (n) => ({ get: async () => {
    asked.push([name, f, op, v, n]);
    return { docs: rows.filter((r) => op === '==' && r.web && r.web.state === v) };
  } }) }) }) };
}

test('the queue cron wakes the briefing worker with { task: "projects" } when a web pass is queued, and reads nothing when switched off', async () => {
  const realFetch = global.fetch;
  global.fetch = async (url, init) => { kicks.push({ url, init }); return { ok: true, status: 202 }; };
  try {
    kicks.length = 0;
    const off = { collection: () => { throw new Error('read while switched off'); } };
    assert.equal(await cron._internal.kickProjects(off, 'https://crm.test', { ready: false }), 0, 'switched off: nothing is read');
    assert.equal(kicks.length, 0);
    // On by default since the merge (WORK_READY): a queued pass is read and woken without the option.
    const live = projectsDb([{ web: { state: 'queued' } }]);
    assert.equal(await cron._internal.kickProjects(live, 'https://crm.test'), 1, 'WORK_READY is true');
    assert.equal(kicks.length, 1);
    kicks.length = 0;

    const idle = projectsDb([{ web: { state: 'done' } }]);
    assert.equal(await cron._internal.kickProjects(idle, 'https://crm.test', { ready: true }), 0);
    assert.deepEqual(idle.asked, [['golda_projects', 'web.state', '==', 'queued', 1]]);
    assert.equal(kicks.length, 0, 'nothing queued: no wake-up');

    const due = projectsDb([{ web: { state: 'queued' } }]);
    assert.equal(await cron._internal.kickProjects(due, 'https://crm.test', { ready: true }), 1);
    assert.equal(kicks.length, 1);
    assert.equal(kicks[0].url, 'https://crm.test/.netlify/functions/golda-briefing-background');
    assert.equal(kicks[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(kicks[0].init.body), { task: 'projects' });
    assert.equal(kicks[0].init.headers['x-internal-nonce'], 'nonce-golda-projects');

    const broken = { collection: () => { throw new Error('quota'); } };
    assert.equal(await cron._internal.kickProjects(broken, 'https://crm.test', { ready: true }), 0, 'a failed check never fails the queue');
  } finally { global.fetch = realFetch; }
});

test('the briefing worker hands { task: "projects" } to runDue; the stub has nothing to run', async () => {
  currentDb = fakeDb();
  const res = await background.handler({ body: JSON.stringify({ task: 'projects' }) }, {});
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), []);
  const real = projectRun.runDue;
  const got = [];
  projectRun.runDue = async (args) => { got.push(args); return [{ id: 'g1', web: 'done' }]; };
  try {
    const r = await background.handler({ body: JSON.stringify({ task: 'projects' }) }, {});
    assert.deepEqual(JSON.parse(r.body), [{ id: 'g1', web: 'done' }]);
  } finally { projectRun.runDue = real; }
  assert.equal(got.length, 1);
  assert.equal(got[0].db, currentDb);
  assert.ok(got[0].now instanceof Date);
});
