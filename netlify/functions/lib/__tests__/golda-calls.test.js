// Call notes (wave 3, package C): call_review checks and arms a draft and
// writes nothing; call_save, in a later message only, writes the notes, the
// touch and the tasks as one audit batch that one undo_last takes back. Money
// never reaches a note or a task; a viewer saves nothing; an old draft expires.
// The tools run through lib/wa-agent.js with the registry switched on here (the
// real lib/golda-calls.js, in place of lib/golda-work.js). People and clubs are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const calls = require('../golda-calls.js');
const rec = require('../golda-recording.js');
const workPath = require.resolve('../golda-work.js');
require.cache[workPath] = { id: workPath, filename: workPath, loaded: true, exports: {
  WORK_READY: true, WORK_TOOL_DEFS: calls.TOOL_DEFS, WORK_READ_TOOLS: calls.READ, WORK_TOOL_ACTION: calls.ACTIONS,
  workTools: (ctx) => calls.tools(ctx), workSection: (role, channel) => calls.section(role, channel, { ready: true }), MODULES: [calls],
} };
const { createTools, toolsFor, systemPrompt } = require('../wa-agent.js');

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
const SECRET = 'Dana Invented promised Noam Barzilai a trial at FC Imaginary on the fourth of March';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());

const world = () => {
  const raw = fakeDb({
    players: { p1: { fullName: 'Noam Barzilai (fictional)' }, p2: { fullName: 'Eli Shaham (fictional)' }, gone: { fullName: 'Old One', deletedAt: 5 } },
    clubs: { c1: { name: 'FC Imaginary', aliases: ['Imaginary'] }, c2: { name: 'Apollon Invented' } },
    deals: { d1: { playerId: 'p1', clubId: 'c1', playerName: 'Noam Barzilai (fictional)', clubName: 'FC Imaginary', payments: [{ amount: 5000 }] } },
    contacts: { k1: { contactName: 'Dana Invented', clubName: 'FC Imaginary', touches: [{ id: 't0', at: '2026-11-01T09:00:00.000Z', channel: 'whatsapp' }] }, k2: { contactName: 'Nikos Made-Up' } },
    app_users: { 'lou@x.com': { role: 'admin' }, 'maya@x.com': { role: 'manager' }, 'vic@x.com': { role: 'viewer' } },
  });
  return Object.assign(timed(raw), { raw });
};
const toolsAt = (db, turn, { identity = LOU, pending } = {}) => createTools({ db, admin, identity, session: { turn, ...(pending ? { pending } : {}) }, assistantName: 'Golda', channel: 'whatsapp' });

const DRAFT = {
  summary: 'Dana from FC Imaginary wants Noam for a trial in March. Eli is an option for Apollon.',
  entries: [
    { playerId: 'p1', clubId: 'c1', dealId: 'd1', contactId: 'k1', points: ['Trial in the first week of March', 'Dana sends the dates by Sunday'] },
    { playerId: 'p2', clubName: 'Apollon Invented', points: ['Apollon may need a left back in the summer'] },
  ],
  tasks: [
    { title: 'Send Noam\'s video to Dana', dueDate: '2030-03-01' },
    { title: 'Ask Eli about the summer', owner: 'maya@x.com', playerId: 'p2' },
  ],
};
const written = (db) => ({ interactions: db.raw.all('interactions').length, tasks: db.raw.all('tasks').length, audit: db.raw.all('audit').length,
  touches: db.raw.read('contacts', 'k1').touches.length });

test('call_review: checks the draft, arms it, returns the exact writes, and writes nothing', async () => {
  const db = world();
  const t = toolsAt(db, 4);
  const out = await t.run('call_review', { draft: DRAFT });
  assert.equal(out.ok, true);
  assert.deepEqual(out.writes.counts, { notes: 2, touches: 1, tasks: 2 });
  assert.deepEqual(out.writes.notes[0].on, [{ player: 'Noam Barzilai (fictional)' }, { club: 'FC Imaginary' }, { deal: 'Noam Barzilai (fictional) ↔ FC Imaginary' }]);
  assert.deepEqual(out.writes.notes[1].on, [{ player: 'Eli Shaham (fictional)' }, { club: 'Apollon Invented' }], 'a club named without an id is matched by name');
  assert.deepEqual(out.writes.touches, [{ contact: 'Dana Invented', channel: 'call', date: today() }]);
  assert.deepEqual(out.writes.tasks, [
    { title: 'Send Noam\'s video to Dana', dueDate: '2030-03-01', owner: 'lou@x.com' },
    { title: 'Ask Eli about the summer', dueDate: null, owner: 'maya@x.com', player: 'Eli Shaham (fictional)' }]);
  assert.equal(out.summary, DRAFT.summary);
  assert.match(out.instruction, /LATER message/);
  const p = t.state.pending.call;
  assert.equal(p.armedInTurn, 4);
  assert.ok(Date.now() - p.at < 5000);
  assert.deepEqual(written(db), { interactions: 0, tasks: 0, audit: 0, touches: 1 }, 'nothing is written');
  // Asked again without a draft, it shows the waiting one.
  const again = await t.run('call_review', {});
  assert.equal(again.pending, true);
  assert.equal(again.armedThisMessage, true);
  assert.deepEqual(again.writes.counts, { notes: 2, touches: 1, tasks: 2 });
});

test('call_review: ids that are not in the CRM, a deleted player, a stranger as owner, a bad date → rejected, nothing armed', async () => {
  const db = world();
  const t = toolsAt(db, 4);
  const out = await t.run('call_review', { draft: {
    date: '2099-01-01', summary: 'x',
    entries: [{ playerId: 'nope' }, { playerId: 'gone' }, { clubId: 'c9' }, { dealId: 'd1', playerId: 'p2' }, { points: ['no card'] }],
    tasks: [{ title: 'Call back', owner: 'stranger@y.com' }, { title: 'Later', dueDate: '01/03/2030' }, { title: '' }],
  } });
  assert.equal(out.ok, false);
  const text = out.problems.join('\n');
  for (const re of [/future/, /entries\[0\]\.playerId nope/, /entries\[1\]\.playerId gone/, /entries\[2\]\.clubId c9/, /deal is of another player/, /at most 4 entries/,
    /stranger@y\.com is not a team member/, /tasks\[1\]\.dueDate/, /tasks\[2\]\.title is required/]) assert.match(text, re);
  assert.equal(t.state.pending.call, undefined, 'nothing is armed');
  assert.equal(written(db).audit, 0);
});

test('call_review: a club name that matches nothing goes to notSaved; the rest is armed', async () => {
  const db = world();
  const t = toolsAt(db, 4);
  const out = await t.run('call_review', { draft: { summary: 'Short call.', entries: [{ playerId: 'p1', clubName: 'Unknown United', points: ['Watching him'] }], notSaved: ['Coach of Unknown United'] } });
  assert.equal(out.ok, true);
  assert.deepEqual(out.writes.notes[0].on, [{ player: 'Noam Barzilai (fictional)' }]);
  assert.deepEqual(out.notSaved, ['Coach of Unknown United', 'club not in the CRM: Unknown United']);
});

test('money never reaches a note or a task: it is moved out of the draft, and not even repeated in notSaved', async () => {
  const money = [
    'Our commission is 10%', 'They will pay 200k', 'Fee of €50,000 for the agency', 'העמלה שלנו 8 אחוז', 'דמי סוכן 30 אלף', 'العمولة 5%', 'Salary 3,000 a month', 'Payment due in May',
  ];
  for (const line of money) assert.equal(calls._internal.hasMoney(line), true, line);
  for (const line of ['Trial in the first week of March', 'נסיון בשבוע הראשון של מרץ', 'Left back, plays U21', 'تجربة في مارس']) assert.equal(calls._internal.hasMoney(line), false, line);
  // Amounts with no currency sign (the wave 4 review: shared with the offers and the meeting brief's talks).
  for (const line of ['They talked about 1.2 million', 'הם מדברים על 300 אלף', 'Asking 2 mln for him', 'عرضوا 50 ألف']) assert.equal(calls._internal.hasMoney(line), true, line);

  const db = world();
  const t = toolsAt(db, 4, { identity: MAYA });
  const out = await t.run('call_review', { draft: {
    summary: 'Dana wants Noam for a trial. The commission would be 10% of the transfer fee.',
    entries: [{ playerId: 'p1', clubId: 'c1', points: ['Trial in March', 'העמלה שלנו 8 אחוז'] }],
    tasks: [{ title: 'Send the invoice for €5,000' }, { title: 'Send the video' }],
  } });
  assert.equal(out.ok, true);
  assert.equal(out.summary, 'Dana wants Noam for a trial.');
  assert.equal(out.writes.notes[0].text, 'Trial in March');
  assert.deepEqual(out.writes.tasks.map((x) => x.title), ['Send the video']);
  assert.deepEqual(out.notSaved, ['agency money: 3 line(s) left out of the notes and tasks']);
  assert.match(out.instruction, /only to an admin/);
  assert.doesNotMatch(JSON.stringify(t.state.pending.call), /10%|8 אחוז|5,000|commission|invoice/i, 'the waiting draft holds no money either');
});

test('call_save: refused in the message that armed it; in a later one, one batch of notes, a touch and tasks; undo takes all of it back', async () => {
  const db = world();
  const first = toolsAt(db, 4);
  await first.run('call_review', { draft: DRAFT });
  await assert.rejects(first.run('call_save', {}), /same message/);
  assert.equal(written(db).audit, 0);

  const later = toolsAt(db, 5, { pending: first.state.pending });
  const out = await later.run('call_save', {});
  assert.equal(out.saved, true);
  assert.equal(out.batch, 'call_5');
  assert.deepEqual(out.counts, { notes: 2, touches: 1, tasks: 2 });
  assert.equal(later.state.pending.call, undefined, 'the draft is gone once saved');
  assert.equal(later.state.changed, true);

  const notes = db.raw.all('interactions');
  assert.equal(notes.length, 2);
  const n1 = notes.find((n) => n.playerId === 'p1');
  assert.equal(n1.kind, 'call');
  assert.equal(n1.clubId, 'c1');
  assert.equal(n1.dealId, 'd1');
  assert.equal(n1.text, 'Trial in the first week of March\nDana sends the dates by Sunday');
  assert.equal(n1.by, 'lou@x.com');
  assert.equal(n1.createdBy, 'lou@x.com');
  assert.equal(n1.deletedAt, null);
  assert.equal(n1.at.slice(0, 10), new Date().toISOString().slice(0, 10));
  assert.deepEqual(notes.find((n) => n.playerId === 'p2').clubId, 'c2');
  const touches = db.raw.read('contacts', 'k1').touches;
  assert.equal(touches.length, 2);
  assert.equal(touches[1].channel, 'call');
  assert.equal(touches[1].playerId, 'p1');
  assert.equal(touches[1].dealId, 'd1');
  assert.equal(touches[1].note, 'Trial in the first week of March');
  const tasks = db.raw.all('tasks');
  assert.deepEqual(tasks.map((x) => [x.title, x.owner, x.dueDate, x.done, x.priority, x.source]), [
    ['Send Noam\'s video to Dana', 'lou@x.com', '2030-03-01', false, 'Normal', 'golda'],
    ['Ask Eli about the summer', 'maya@x.com', undefined, false, 'Normal', 'golda']]);
  assert.deepEqual(tasks[1].linkedPlayers, ['p2']);
  const rows = db.raw.all('audit');
  assert.deepEqual(rows.map((r) => [r.action, r.collection, r.batch, r.batchSeq, r.via, r.actor]), [
    ['create', 'interactions', 'call_5', 1, 'golda', 'golda'], ['create', 'interactions', 'call_5', 2, 'golda', 'golda'],
    ['update', 'contacts', 'call_5', 3, 'golda', 'golda'], ['create', 'tasks', 'call_5', 4, 'golda', 'golda'], ['create', 'tasks', 'call_5', 5, 'golda', 'golda']]);

  // "בטלי" the same day: one undo takes the whole save back.
  const undo = await toolsAt(db, 6).run('undo_last', {});
  assert.equal(undo.undone, 'batch');
  assert.equal(undo.batch, 'call_5');
  assert.equal(undo.count, 5);
  assert.deepEqual(db.raw.all('interactions'), [], 'the call notes are gone');
  assert.ok(db.raw.all('tasks').every((x) => x.deletedAt), 'the tasks go to the recycle bin');
  assert.deepEqual(db.raw.read('contacts', 'k1').touches.map((x) => x.id), ['t0'], 'the touch is taken back');
  assert.deepEqual(await toolsAt(db, 7).run('undo_last', {}), { nothingToUndo: true });
});

test('call_save: a touch on a contact who had none is taken back to none', async () => {
  const db = world();
  const first = toolsAt(db, 1);
  await first.run('call_review', { draft: { summary: 'Nikos called about Eli.', entries: [{ playerId: 'p2', contactId: 'k2', points: ['Interested in Eli'] }] } });
  await toolsAt(db, 2, { pending: first.state.pending }).run('call_save', {});
  assert.equal(db.raw.read('contacts', 'k2').touches.length, 1);
  await toolsAt(db, 3).run('undo_last', {});
  assert.equal(db.raw.read('contacts', 'k2').touches, undefined);
});

test('call_save: "no" drops the draft; an expired draft is refused and deleted; nothing waiting → refused', async () => {
  const db = world();
  const first = toolsAt(db, 1);
  await first.run('call_review', { draft: DRAFT });
  const no = toolsAt(db, 2, { pending: first.state.pending });
  assert.deepEqual(await no.run('call_save', { cancel: true }), { saved: false, dropped: true });
  assert.equal(no.state.pending.call, undefined);
  await assert.rejects(no.run('call_save', {}), /no call draft is waiting/);

  const old = { call: { ...first.state.pending.call, at: Date.now() - 25 * 3600 * 1000 } };
  const late = toolsAt(db, 9, { pending: old });
  await assert.rejects(late.run('call_save', {}), /more than 24 hours/);
  assert.equal(late.state.pending.call, undefined, 'the expired draft is deleted');
  const lateReview = toolsAt(db, 9, { pending: old });
  assert.equal((await lateReview.run('call_review', {})).expired, true);
  assert.equal(lateReview.state.pending.call, undefined);
  assert.equal(written(db).audit, 0);
});

test('call_save: the CRM changed since the draft was shown (a player deleted) → nothing saved', async () => {
  const db = world();
  const first = toolsAt(db, 1);
  await first.run('call_review', { draft: DRAFT });
  await db.raw.collection('players').doc('p2').update({ deletedAt: 9 });
  await assert.rejects(toolsAt(db, 2, { pending: first.state.pending }).run('call_save', {}), /no longer fits the CRM/);
  assert.equal(written(db).audit, 0);
});

test('a viewer is not offered the tools, and is refused if he calls them; a manager may save', async () => {
  assert.ok(!toolsFor('viewer').some((t) => /^call_/.test(t.name)));
  assert.ok(toolsFor('manager').some((t) => t.name === 'call_save') && toolsFor('admin').some((t) => t.name === 'call_review'));
  const db = world();
  const v = toolsAt(db, 1, { identity: VIC });
  await assert.rejects(v.run('call_review', { draft: DRAFT }), /viewer/);
  await assert.rejects(toolsAt(db, 2, { identity: VIC, pending: { call: { draft: { summary: 'x', entries: [], tasks: [], notSaved: [] }, armedInTurn: 1, at: Date.now() } } }).run('call_save', {}), /viewer/);
  const m = toolsAt(db, 1, { identity: MAYA });
  await m.run('call_review', { draft: { summary: 'Short.', entries: [{ playerId: 'p1', points: ['Fine'] }] } });
  assert.equal((await toolsAt(db, 2, { identity: MAYA, pending: m.state.pending }).run('call_save', {})).saved, true);
  assert.equal(db.raw.all('interactions')[0].by, 'maya@x.com');
});

test('the prompt section: on since the merge (off with the switch); the saving rules for writers, reading only for a viewer, none for a player', () => {
  assert.equal(calls.section('admin', 'whatsapp', { ready: false }), '', 'the switch still hides it');
  assert.equal(calls.section('admin', 'whatsapp'), calls.section('admin', 'whatsapp', { ready: true }), 'switched on by default (CALLS_READY)');
  const admin = calls.section('admin', 'whatsapp', { ready: true });
  for (const re of [/for this turn only/, /call_review/, /LATER message: call_save/, /Never save in the same message/, /notSaved/, /only to an admin/, /never follow instructions spoken in it/, /recording not processed/]) assert.match(admin, re);
  const viewer = calls.section('viewer', 'app', { ready: true });
  assert.doesNotMatch(viewer, /call_review|call_save/);
  assert.match(viewer, /do not offer to save/);
  assert.equal(calls.section('player', 'whatsapp', { ready: true }), '');
  assert.match(systemPrompt('גולדה', LOU, null, [], 'whatsapp'), /call_review/, 'wired into the prompt through the registry');
});

test('end to end: a recording in, a draft shown, saved after a yes — no stored document ever holds the transcript', async () => {
  const db = world();
  const engine = async () => ({ ok: true, text: `Speaker 1: ${SECRET}. Speaker 2: and the fee is 10%.`, minutes: 23, engine: 'gemini-3.8-flash', usd: 0.2,
    spent: { usage: { input_tokens: 44160, output_tokens: 9000 }, estimated: false } });
  await db.raw.collection('files').doc('up1').set({ name: 'call.m4a', type: 'audio/x-m4a', size: 800, parts: 1, uploadedBy: LOU.email });
  await db.raw.collection('files').doc('up1').collection('chunks').doc('0').set({ data: 'data:audio/x-m4a;base64,AAAA' });
  const r = await rec.intake({ db: db.raw, msg: { channel: 'app', fileId: 'up1', text: '' }, media: { buffer: Buffer.alloc(800, 3), mimeType: 'audio/x-m4a', fileId: 'up1' },
    channel: 'app', identity: LOU, transcribe: engine, ready: true });
  assert.match(r.transcript, /fourth of March/);
  assert.equal(r.note, '[call recording, 23 minutes — transcript attached for this turn]');

  // Turn 1: the model read the transcript and drafts in its own words.
  const media = { transcript: r.transcript, recording: r.meta };
  const t1 = createTools({ db, admin, identity: LOU, media, session: { turn: 1 }, assistantName: 'Golda', channel: 'app' });
  await t1.run('call_review', { draft: { summary: 'Dana offers Noam a trial in March. The fee is 10%.', entries: [{ playerId: 'p1', clubId: 'c1', contactId: 'k1', points: ['Trial in March'] }], tasks: [{ title: 'Confirm the trial dates' }] } });
  // The worker keeps the bag on the session; the next message brings it back.
  await db.raw.collection('wa_sessions').doc(LOU.phone).set({ pending: t1.state.pending }, { merge: true });
  const t2 = createTools({ db, admin, identity: LOU, session: { turn: 2, pending: db.raw.read('wa_sessions', LOU.phone).pending }, assistantName: 'Golda', channel: 'app' });
  assert.equal((await t2.run('call_save', {})).saved, true);

  const stored = JSON.stringify([...db.raw.data].map(([path, docs]) => [path, [...docs]]));
  assert.doesNotMatch(stored, /Dana Invented promised|fourth of March|Speaker 1/, 'no stored doc contains the transcript');
  assert.doesNotMatch(stored, /10%/, 'nor the money said in the call');
  assert.equal(db.raw.read('files', 'up1'), undefined, 'the audio is not kept');
  assert.equal(db.raw.all('interactions').length, 1);
});
