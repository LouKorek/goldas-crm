// Golda never says a file is attached when no tool made one (2026-12-17: she
// wrote twice that a representation agreement PDF was attached, and nothing
// came, because no tool of hers made such a file). An answer that claims an
// attachment with no file gets one more step: make it, or say it plainly.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runAgent, _internal } = require('../wa-agent.js');

const { claimsAttachment, FILE_NUDGE } = _internal;

test('the words that say a file is attached are recognised, in Hebrew, English and Arabic', () => {
  for (const t of [
    'הכנתי אותו עכשיו מחדש, והוא מצורף להודעה הזאת: RepresentationAgreement.pdf',
    'הדף של אסף מצורף.',
    'מצרפת את הקובץ',
    'The PDF is attached.',
    'الملف مرفق',
  ]) assert.equal(claimsAttachment(t), true, t);
  for (const t of ['בסדר', 'החוזה של דנה נגמר ב-30.6.2027', 'The contract ends in June.', '']) assert.equal(claimsAttachment(t), false, t);
});

function client(replies, seen) {
  let i = 0;
  return { beta: { messages: { stream: (req) => {
    seen.push(req.messages.length);
    const text = replies[Math.min(i++, replies.length - 1)];
    return { finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: {} }) };
  } } } };
}
const db = { collection: () => { throw new Error('no db in this test'); } };
const base = { db, admin: { firestore: { FieldValue: {} } }, identity: { name: 'לו קורק', role: 'admin', email: 'lou@x.com' }, assistantName: 'גולדה', memories: [], factCheck: false, session: { history: [] } };

test('an answer that says a file is attached when no tool made one gets one more step, once', async () => {
  const seen = [];
  const out = await runAgent({ ...base, text: 'תשלחי לי את ההסכם להדפסה', client: client(['ההסכם מצורף: Agreement_Jay.pdf', 'את ההסכם להדפסה אני לא יכולה להכין כאן. הלינק לחתימה בטלפון עובד.'], seen) });
  assert.equal(seen.length, 2);
  assert.equal(out.reply, 'את ההסכם להדפסה אני לא יכולה להכין כאן. הלינק לחתימה בטלפון עובד.');
  assert.equal(out.usage.fileNudge, true);
  assert.deepEqual(out.files, []);
});

test('the extra step comes once: a second claim is sent as it is, and a plain answer costs no step', async () => {
  const seen = [];
  const out = await runAgent({ ...base, text: 'תשלחי לי את ההסכם', client: client(['מצורף.', 'מצורף.'], seen) });
  assert.equal(seen.length, 2);
  assert.equal(out.reply, 'מצורף.');
  const plain = [];
  await runAgent({ ...base, text: 'מה יש היום?', client: client(['אין משחקים היום.'], plain) });
  assert.equal(plain.length, 1);
});

test('the check tells her to make the file, or to say she cannot, and to leave a mention of the writer\'s own file alone', () => {
  assert.match(FILE_NUDGE, /call that tool now/);
  assert.match(FILE_NUDGE, /without saying a file is attached/);
  assert.match(FILE_NUDGE, /file the writer sent you/);
});
