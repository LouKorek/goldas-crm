// Documents Golda attaches to an answer: stored like CRM files, sent after the
// text on WhatsApp, read back for a reply that goes out later.
const test = require('node:test');
const assert = require('node:assert/strict');

const store = {};
const db = {
  collection: (c) => ({
    doc: (id) => ({
      async set(v) { store[`${c}/${id}`] = v; },
      async get() { const v = store[`${c}/${id}`]; return { exists: v !== undefined, data: () => v }; },
      collection: (sub) => ({ doc: (i) => ({
        async set(v) { store[`${c}/${id}/${sub}/${i}`] = v; },
        async get() { const v = store[`${c}/${id}/${sub}/${i}`]; return { exists: v !== undefined, data: () => v }; },
      }) }),
    }),
  }),
};
// getDb() hands out the db of the test that runs: this simple store, or a fake Firestore (fake-firestore.js) for a whole message.
let currentDb = db;
const fsPath = require.resolve('../firestore.js');
const admin = { firestore: {
  FieldValue: { serverTimestamp: () => 'now', delete: () => undefined, increment: (n) => n },
  Timestamp: { fromMillis: (ms) => ms, now: () => Date.now() },
} };
require.cache[fsPath] = { id: fsPath, filename: fsPath, loaded: true, exports: { admin, getDb: () => currentDb } };
const sent = [];
const waPath = require.resolve('../wa-api.js');
require.cache[waPath] = { id: waPath, filename: waPath, loaded: true, exports: {
  sendText: async (to, text) => { sent.push(['text', text]); return ['wamid.T']; },
  sendButtons: async () => ['wamid.B'], sendList: async () => ['wamid.L'],
  sendDocument: async (to, f) => { if (f.filename === 'bad.pdf') throw new Error('refused'); sent.push(['doc', f.filename]); return ['wamid.D']; },
  sendImage: async (to, f) => { if (f.filename === 'refused.jpg') throw new Error('image refused'); sent.push(f.caption ? ['image', f.filename, f.caption] : ['image', f.filename]); return ['wamid.I']; },
} };
// The agent itself is not called: the fake keeps what it was handed and answers in one line.
const agentCalls = [];
const agentPath = require.resolve('../wa-agent.js');
const realAgent = require('../wa-agent.js');
require.cache[agentPath].exports = { ...realAgent, runAgent: async (args) => { agentCalls.push(args); return { reply: 'קראתי את החוזה.', pendingDeletes: [], changed: false, userText: (args.text || '').trim() || '(sent a file without text)', usage: null, files: [] }; } };
// The app's door, with the signed-in user its token would give.
let caller = { email: 'lou@x.com', name: 'Lou Test', role: 'admin' };
const authPath = require.resolve('../auth.js');
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
  withAuth: (_opts, handler) => (event, context) => handler(event, { ...context, auth: { user: caller } }),
  json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }),
} };
const { deliver, docNotSent, storeOutFile, loadOutFile, processMessage, appAttachment } = require('../golda-worker.js');
const { fakeDb } = require('./fake-firestore.js');

const big = Buffer.alloc(700 * 1024, 7);    // more than one chunk once base64'd
const file = { buffer: big, filename: 'Assaf Cohen - Gold A&S.pdf', mimeType: 'application/pdf' };

test('a stored document comes back byte for byte, across chunks', async () => {
  const ref = await storeOutFile(db, file, { email: 'lou@x.com' });
  assert.match(ref.fileId, /^golda_/);
  assert.equal(store[`files/${ref.fileId}`].madeBy, 'golda');
  assert.ok(store[`files/${ref.fileId}`].parts > 1);
  const back = await loadOutFile(db, ref);
  assert.ok(back.buffer.equals(big));
  assert.equal(back.filename, file.filename);
});

test('on WhatsApp the text goes first, then each document; a refused document does not fail the reply', async () => {
  sent.length = 0;
  const ids = await deliver({ channel: 'whatsapp', from: '972500000001' }, 'הנה הדף', { files: [file, { ...file, filename: 'bad.pdf' }] });
  // The refused one is named in one line after the files, so "attached" never stands alone.
  assert.deepEqual(sent, [['text', 'הנה הדף'], ['doc', 'Assaf Cohen - Gold A&S.pdf'], ['text', docNotSent(['bad.pdf'])]]);
  assert.deepEqual(ids, ['wamid.T', 'wamid.D', 'wamid.T']);
  assert.match(docNotSent(['bad.pdf']), /"bad\.pdf" לא עבר בוואטסאפ/);
});

test('in the app nothing is sent; the inbox document carries the files', async () => {
  sent.length = 0;
  assert.deepEqual(await deliver({ channel: 'app' }, 'x', { files: [file] }), []);
  assert.deepEqual(sent, []);
});

// An Instagram graphic (lib/golda-instagram.js): the picture as an image first,
// then its caption as a message of its own (to copy), then her words, then documents.
// The picture itself carries no caption (the fake records one if it gets one), so the caption shows once.
const graphic = { buffer: Buffer.from('JPEG'), filename: 'Noam - signing - post.jpg', mimeType: 'image/jpeg', graphic: true, caption: 'ברכות לנועם!\n#GoldAS' };

test('on WhatsApp a graphic goes as an image, then its caption, then the reply, then documents', async () => {
  sent.length = 0;
  const ids = await deliver({ channel: 'whatsapp', from: '972500000001' }, 'הנה הגרפיקה', { files: [file, graphic] });
  assert.deepEqual(sent, [['image', 'Noam - signing - post.jpg'], ['text', 'ברכות לנועם!\n#GoldAS'], ['text', 'הנה הגרפיקה'], ['doc', 'Assaf Cohen - Gold A&S.pdf']]);
  assert.deepEqual(ids, ['wamid.I', 'wamid.T', 'wamid.T', 'wamid.D']);
});

test('an image WhatsApp refuses goes as a document instead', async () => {
  sent.length = 0;
  await deliver({ channel: 'whatsapp', from: '972500000001' }, 'x', { files: [{ ...graphic, filename: 'refused.jpg' }] });
  assert.deepEqual(sent.map((x) => x[0]), ['doc', 'text', 'text']);
});

test('a stored graphic keeps its caption, so the app shows it and a later reply can resend it', async () => {
  const ref = await storeOutFile(db, graphic, { email: 'lou@x.com' });
  assert.deepEqual([ref.graphic, ref.caption, ref.type], [true, 'ברכות לנועם!\n#GoldAS', 'image/jpeg']);
  assert.ok(!JSON.stringify(ref).includes(graphic.buffer.toString('base64')), 'the reference carries no picture');
  const back = await loadOutFile(db, ref);
  assert.deepEqual([back.graphic, back.caption], [true, 'ברכות לנועם!\n#GoldAS']);
  assert.ok(back.buffer.equals(graphic.buffer));
  // an ordinary document stays as it was
  const doc = await storeOutFile(db, file, { email: 'lou@x.com' });
  assert.equal(doc.graphic, undefined);
});

// A visual answer (lib/golda-visual.js): the picture of a schedule or a table goes as an image before her words, with no caption message.
test('a picture of a schedule goes as an image, then the reply; no caption message, and stored it comes back as an image', async () => {
  sent.length = 0;
  const board = { buffer: Buffer.from('JPEG2'), filename: 'schedule-2026-11-29.jpg', mimeType: 'image/jpeg', graphic: true, visual: true };
  await deliver({ channel: 'whatsapp', from: '972500000001' }, 'הלוח של השבוע', { files: [board] });
  assert.deepEqual(sent, [['image', 'schedule-2026-11-29.jpg'], ['text', 'הלוח של השבוע']]);
  const back = await loadOutFile(db, await storeOutFile(db, board, { email: 'lou@x.com' }));
  assert.deepEqual([back.graphic, back.caption, back.mimeType], [true, '', 'image/jpeg']);
});

// ── A file attached in the app's chat (package D) ────────────────────
// The screen saves the file through the ordinary files path, then sends its id
// with the text; the worker hands it to the agent as the message's media.
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(500 * 1024, 3)]);   // two chunks once base64'd
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
function seedFile(store, id, buffer, meta) {
  const dataUrl = `data:${meta.type};base64,${buffer.toString('base64')}`;
  const parts = [];
  for (let i = 0; i < dataUrl.length; i += 600 * 1024) parts.push(dataUrl.slice(i, i + 600 * 1024));
  store.files[id] = { name: meta.name, originalName: meta.name, size: buffer.length, parts: parts.length, uploadedAt: new Date().toISOString(), ...meta };
  store[`files/${id}/chunks`] = Object.fromEntries(parts.map((data, i) => [String(i), { data }]));
}
function appWorld() {
  const seed = { files: {}, app_users: { 'lou@x.com': { name: 'Lou Test', role: 'admin' } } };
  seedFile(seed, '1764000000_abc1234', PDF, { name: 'Contract - Noam Barzilai (fictional).pdf', type: 'application/pdf', uploadedBy: 'lou@x.com' });
  seedFile(seed, '1764000001_other99', PDF, { name: 'Passport.pdf', type: 'application/pdf', uploadedBy: 'dani@x.com' });
  seedFile(seed, '1764000002_sheet01', Buffer.from('PK'), { name: 'list.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', uploadedBy: 'lou@x.com' });
  seedFile(seed, '1764000003_word001', Buffer.from('PK word'), { name: 'Offer.docx', type: '', uploadedBy: 'Lou@X.com' });
  const w = fakeDb(seed);
  // The door writes the inbox row with create(), which the shared fake does not have: added here.
  const collection = w.collection;
  w.collection = (path) => {
    const c = collection(path);
    return { ...c, doc: (id) => { const d = c.doc(id); return { ...d, create: async (v) => { if ((await d.get()).exists) throw Object.assign(new Error('already exists'), { code: 6 }); await d.set(v); } }; } };
  };
  return w;
}
const door = require('../../golda-chat-background.js');
const post = (body) => door.handler({ httpMethod: 'POST', body: JSON.stringify(body), headers: {} }, {});

test('app message with a file reaches the agent as media', async () => {
  currentDb = appWorld(); agentCalls.length = 0; caller = { email: 'lou@x.com', name: 'Lou Test', role: 'admin' };
  const res = await post({ text: 'go over this contract', clientId: 'app_file_1', fileId: '1764000000_abc1234' });
  assert.equal(res.statusCode, 200);
  assert.equal(agentCalls.length, 1);
  const { media, text, channel } = agentCalls[0];
  assert.equal(channel, 'app');
  assert.equal(text, 'go over this contract');
  assert.equal(media.mimeType, 'application/pdf');
  assert.equal(media.filename, 'Contract - Noam Barzilai (fictional).pdf');
  assert.ok(media.buffer.equals(PDF), 'the bytes come back whole, across chunks');
  assert.equal(media.fileId, '1764000000_abc1234', 'the id rides along, so contract_review can name "the file sent with this message"');
  const inbox = currentDb.read('wa_inbox', 'app_file_1');
  assert.equal(inbox.state, 'done');
  assert.equal(inbox.type, 'document');
  assert.deepEqual(inbox.file, { fileId: '1764000000_abc1234', name: 'Contract - Noam Barzilai (fictional).pdf', type: 'application/pdf', size: PDF.length });
  // The writer's line in the conversation carries the file, so the chat shows what was sent.
  const [mine, hers] = currentDb.read('wa_sessions/u_lou_x_com/threads', 'main').history;
  assert.deepEqual([mine.role, mine.text, mine.files[0].name], ['user', 'go over this contract', 'Contract - Noam Barzilai (fictional).pdf']);
  assert.equal(hers.text, 'קראתי את החוזה.');
});

test('a contract attached in the app reaches contract_review by its id, for a manager too', async () => {
  // The invented sample contract of package C (lib/__tests__/fixtures): a manager uploads it in the chat and asks.
  const contract = require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'sample-contract-en.pdf'));
  currentDb = appWorld(); agentCalls.length = 0; caller = { email: 'dani@x.com', name: 'Dani Test', role: 'manager' };
  const store = currentDb;
  await store.collection('files').doc('1764000009_contr01').set({ name: 'Sorek contract.pdf', originalName: 'Sorek contract.pdf', type: 'application/pdf', size: contract.length, parts: 1, uploadedBy: 'dani@x.com' });
  await store.collection('files').doc('1764000009_contr01').collection('chunks').doc('0').set({ data: `data:application/pdf;base64,${contract.toString('base64')}` });
  const res = await post({ text: 'go over this contract', clientId: 'app_file_9', fileId: '1764000009_contr01' });
  assert.equal(res.statusCode, 200);
  const { media } = agentCalls[0];
  assert.equal(media.fileId, '1764000009_contr01');
  const cr = require('../golda-contract-review.js');
  const ctx = { db: store, identity: { email: 'dani@x.com', role: 'manager' }, role: 'manager', can: () => false, channel: 'app', state: { outFiles: [] }, media, lang: 'en' };
  const clause = { kind: 'term', summary: 'Three seasons', page: 3, quote: 'This Contract shall enter into force on 1 July 2026 and shall expire on 30 June 2029', from: '2026-07-01', until: '2029-06-30' };
  for (const input of [{ fileId: media.fileId, clauses: [clause] }, { clauses: [clause] }]) {
    const r = await cr.tools(ctx).contract_review(input);
    assert.equal(r.document.origin, 'attached');
    assert.deepEqual(r.clauses.map((c) => c.check), ['confirmed']);
  }
  caller = { email: 'lou@x.com', name: 'Lou Test', role: 'admin' };
});

test('a file sent without words: the agent still gets it, and the line keeps no placeholder text', async () => {
  currentDb = appWorld(); agentCalls.length = 0;
  const res = await post({ text: '', clientId: 'app_file_2', fileId: '1764000003_word001' });
  assert.equal(res.statusCode, 200);
  assert.equal(agentCalls[0].media.mimeType, DOCX, 'a .docx stored without a type is known by its name');
  const [mine] = currentDb.read('wa_sessions/u_lou_x_com/threads', 'main').history;
  assert.equal(mine.text, '');
  assert.equal(mine.files[0].name, 'Offer.docx');
});

test('the door refuses a file that is not the sender\'s, a kind Golda cannot read, or an empty message', async () => {
  currentDb = appWorld(); agentCalls.length = 0;
  assert.deepEqual(JSON.parse((await post({ text: 'x', fileId: '1764000001_other99' })).body), { error: 'not your file' });
  assert.deepEqual(JSON.parse((await post({ text: 'x', fileId: '1764000002_sheet01' })).body), { error: 'type not supported' });
  assert.deepEqual(JSON.parse((await post({ text: 'x', fileId: 'nope' })).body), { error: 'file not found' });
  assert.deepEqual(JSON.parse((await post({ text: 'x', fileId: '../files/x' })).body), { error: 'bad file id' });
  assert.equal((await post({ text: '  ' })).statusCode, 400);
  assert.equal(agentCalls.length, 0, 'nothing reached the agent');
  assert.deepEqual(currentDb.all('wa_inbox'), [], 'nothing was queued');
});

test('a file over the CRM limit is refused; the check is case-blind on the sender', async () => {
  const w = appWorld();
  const meta = w.data.get('files').get('1764000000_abc1234');
  meta.size = 16 * 1024 * 1024;
  assert.deepEqual(await appAttachment(w, '1764000000_abc1234', 'lou@x.com'), { error: 'file too large' });
  const ok = await appAttachment(w, '1764000003_word001', 'lou@x.com');
  assert.deepEqual([ok.kind, ok.type], ['document', DOCX]);
});

test('an inbox row that names someone else\'s file gives the agent no media (checked again in the worker)', async () => {
  currentDb = appWorld(); agentCalls.length = 0;
  await currentDb.collection('wa_inbox').doc('app_file_3').set({ id: 'app_file_3', channel: 'app', email: 'lou@x.com', name: 'Lou Test', role: 'admin', type: 'document', text: 'what is this?', fileId: '1764000001_other99', state: 'queued' });
  await processMessage('app_file_3');
  assert.equal(agentCalls[0].media, null);
  const [mine] = currentDb.read('wa_sessions/u_lou_x_com/threads', 'main').history;
  assert.equal(mine.files, undefined);
});
