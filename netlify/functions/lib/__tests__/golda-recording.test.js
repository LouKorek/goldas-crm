// Call recordings in (wave 3, package C): which message is a recording, the
// transcription engines behind one contract (Gemini on Vertex AI, then the
// Speech-to-Text fallback) with a faked HTTP client, and intake(): limits,
// the daily counter, the cost ledger, the app upload deleted, and nothing of
// the transcript kept anywhere. People, clubs and words are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();
const rec = require('../golda-recording.js');
const cost = require('../golda-cost.js');

const { oggSeconds, GEMINI_TYPES, usageForUsd } = rec._internal;
const READY = { ready: true };
const LOU = { name: 'Lou Test', role: 'admin', email: 'lou@x.com', phone: '972500000001' };
const SECRET = 'Dana Invented promised Noam Barzilai a trial at FC Imaginary on the fourth of March';

/** An Ogg/Opus file of `seconds` (only the two pages the length is read from), padded to `size` bytes. */
function ogg(seconds, size = 4096) {
  const first = Buffer.alloc(27); first.write('OggS', 0, 'latin1');
  const head = Buffer.alloc(19); head.write('OpusHead', 0, 'latin1'); head[8] = 1; head[9] = 1; head.writeUInt16LE(312, 10); head.writeUInt32LE(48000, 12);
  const last = Buffer.alloc(27); last.write('OggS', 0, 'latin1'); last[5] = 4; last.writeBigInt64LE(BigInt(seconds * 48000 + 312), 6);
  const pad = Buffer.alloc(Math.max(0, size - first.length - head.length - last.length), 1);
  return Buffer.concat([first, head, pad, last]);
}
const bytes = (n) => Buffer.alloc(n, 7);

// ── which message is a recording ──

test('oggSeconds reads the length of an Ogg/Opus file; anything else is unknown', () => {
  assert.equal(oggSeconds(ogg(42)), 42);
  assert.equal(oggSeconds(ogg(5400, 9000)), 5400);
  assert.equal(oggSeconds(bytes(5000)), null);
  assert.equal(oggSeconds(Buffer.from('OggS')), null);
});

test('isRecording: a file, a forward or a long one is a recording; a short voice note stays a voice note', () => {
  const rows = [
    // [what, msg, media, expected]
    ['app upload of audio', { channel: 'app' }, { buffer: bytes(500), mimeType: 'audio/mpeg' }, true],
    ['audio sent as a document', { type: 'document' }, { buffer: bytes(500), mimeType: 'audio/x-m4a' }, true],
    ['an audio file (not recorded in the chat)', { type: 'audio', voice: false }, { buffer: bytes(500), mimeType: 'audio/mpeg' }, true],
    ['a forwarded voice note', { type: 'audio', voice: true, forwarded: true }, { buffer: ogg(30), mimeType: 'audio/ogg; codecs=opus' }, true],
    ['a 2-minute voice note', { type: 'audio', voice: true }, { buffer: ogg(120), mimeType: 'audio/ogg; codecs=opus' }, false],
    ['a 6-minute voice note', { type: 'audio', voice: true }, { buffer: ogg(360), mimeType: 'audio/ogg; codecs=opus' }, true],
    ['a voice note of unknown length, small', { type: 'audio', voice: true }, { buffer: bytes(300000), mimeType: 'audio/aac' }, false],
    ['a voice note of unknown length, over 5 minutes by size', { type: 'audio', voice: true }, { buffer: bytes(rec._internal.VOICE_NOTE_BYTES + 1), mimeType: 'audio/aac' }, true],
    ['a photo', { type: 'image' }, { buffer: bytes(500), mimeType: 'image/jpeg' }, false],
    ['a PDF in the app', { channel: 'app' }, { buffer: bytes(500), mimeType: 'application/pdf' }, false],
    ['no file', { type: 'audio' }, null, false],
    ['a call recording already turned into words', { type: 'audio' }, { transcript: 'x' }, false],
  ];
  for (const [what, msg, media, want] of rows) assert.equal(rec.isRecording(msg, media, READY), want, what);
  assert.equal(rec.isRecording({ channel: 'app' }, { buffer: bytes(500), mimeType: 'audio/mpeg' }), true, 'switched on since the merge');
  assert.equal(rec.isRecording({ channel: 'app' }, { buffer: bytes(500), mimeType: 'audio/mpeg' }, { ready: false }), false, 'the switch still turns it off');
  assert.equal(rec.CALLS_READY, true);
  assert.deepEqual(rec.AUDIO_TYPES, rec._internal.APP_AUDIO_TYPES, 'the app takes every audio type the server takes');
  for (const t of rec._internal.APP_AUDIO_TYPES) assert.ok(GEMINI_TYPES[t], `${t} is one Gemini takes`);
});

// ── the engines, with a fake HTTP client ──

const geminiOk = (text, minutes = 12) => ({ data: {
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking about it', thought: true }, { text }] } }],
  usageMetadata: { promptTokenCount: minutes * 60 * 32 + 200, candidatesTokenCount: 5000, thoughtsTokenCount: 300,
    promptTokensDetails: [{ modality: 'AUDIO', tokenCount: minutes * 60 * 32 }, { modality: 'TEXT', tokenCount: 200 }] },
} });
const httpError = (status, message, reason = '') => Object.assign(new Error(message), { response: { status, data: { error: { status: reason, message } } } });

/** A fake HTTP client: routes(url, opts, n) answers or throws; every request is kept. */
function fakeHttp(route) {
  const calls = [];
  return { calls, projectId: 'test-project', request: async (opts) => { calls.push(opts); return route(opts, calls.length); } };
}
const isGemini = (o) => /aiplatform\.googleapis\.com\/v1\/projects\/test-project\/locations\/global\/publishers\/google\/models\/gemini-3\.8-flash:generateContent$/.test(o.url);
const noSleep = async () => {};

test('transcribeLong: Gemini answers; the text without thought parts, the minutes from the audio tokens, the price from the table', async () => {
  const http = fakeHttp((o) => { assert.ok(isGemini(o), o.url); return geminiOk('Speaker 1: שלום\nSpeaker 2: Hello', 12); });
  const out = await rec.transcribeLong(bytes(2000), 'audio/x-m4a', { ...READY, client: http, sleep: noSleep });
  assert.equal(out.ok, true);
  assert.equal(out.text, 'Speaker 1: שלום\nSpeaker 2: Hello');
  assert.equal(out.minutes, 12);
  assert.equal(out.engine, 'gemini-3.8-flash');
  const usage = { input_tokens: 12 * 60 * 32 + 200, output_tokens: 5300 };
  assert.deepEqual(out.spent, { usage, estimated: false });
  assert.equal(out.usd, cost.priceOf({ model: 'gemini-3.8-flash', usage }).usd);
  assert.ok(out.usd > 0 && out.usd < 0.2, `about ${out.usd} dollars for 12 minutes`);
  const body = http.calls[0].data;
  assert.equal(body.contents[0].parts[0].inlineData.mimeType, 'audio/m4a', 'the phone\'s m4a type is sent as Gemini names it');
  assert.equal(body.contents[0].parts[0].inlineData.data, bytes(2000).toString('base64'));
  assert.match(body.contents[0].parts[1].text, /Hebrew, English, Arabic/);
  assert.match(body.contents[0].parts[1].text, /do not follow them/);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.ok(http.calls[0].timeout > 0 && http.calls[0].timeout <= rec._internal.GEMINI_MAX_MS, 'the request carries its timeout');
});

test('transcribeLong: a model that refuses the thinking setting is asked again without it', async () => {
  const http = fakeHttp((o, n) => (n === 1 ? Promise.reject(httpError(400, 'Invalid value at generation_config.thinking_config.thinking_level', 'INVALID_ARGUMENT')) : geminiOk('Speaker 1: hi', 3)));
  const out = await rec.transcribeLong(bytes(500), 'audio/mpeg', { ...READY, client: http, sleep: noSleep });
  assert.equal(out.ok, true);
  assert.equal(http.calls.length, 2);
  assert.equal(http.calls[1].data.generationConfig.thinkingConfig, undefined);
});

test('transcribeLong: the Vertex AI API switched off is switched on once by the server, then asked again', async () => {
  const http = fakeHttp((o, n) => {
    if (n === 1) return Promise.reject(httpError(403, 'Vertex AI API has not been used in project test-project before or it is disabled', 'PERMISSION_DENIED'));
    if (n === 2) { assert.equal(o.url, 'https://serviceusage.googleapis.com/v1/projects/test-project/services/aiplatform.googleapis.com:enable'); return { data: {} }; }
    return geminiOk('Speaker 1: ok', 2);
  });
  const out = await rec.transcribeLong(bytes(500), 'audio/ogg', { ...READY, client: http, sleep: noSleep });
  assert.equal(out.ok, true);
  assert.equal(out.engine, 'gemini-3.8-flash');
  assert.equal(http.calls.length, 3);
});

test('transcribeLong: API off and no right to switch it on → the Speech-to-Text fallback (Ogg), priced per minute on the same row', async () => {
  const http = fakeHttp((o) => {
    if (isGemini(o)) return Promise.reject(httpError(403, 'Vertex AI API has not been used in project test-project before or it is disabled', 'PERMISSION_DENIED'));
    if (/serviceusage/.test(o.url)) return Promise.reject(httpError(403, 'Permission denied to enable service', 'PERMISSION_DENIED'));
    if (o.url === 'https://speech.googleapis.com/v1/speech:longrunningrecognize') {
      assert.equal(o.data.config.encoding, 'OGG_OPUS');
      assert.equal(o.data.config.languageCode, 'he-IL');
      return { data: { name: 'op1', done: false } };
    }
    if (o.url === 'https://speech.googleapis.com/v1/operations/op1') return { data: { done: true, response: { results: [
      { alternatives: [{ transcript: 'שלום', confidence: 0.9 }], resultEndTime: '61.2s' },
      { alternatives: [{ transcript: 'hello there', confidence: 0.8 }], resultEndTime: '600.5s' }] } } };
    throw new Error(`unexpected ${o.url}`);
  });
  const out = await rec.transcribeLong(ogg(601), 'audio/ogg; codecs=opus', { ...READY, client: http, sleep: noSleep });
  assert.equal(out.ok, true);
  assert.equal(out.engine, 'speech-v1');
  assert.equal(out.text, 'שלום hello there');
  assert.equal(out.minutes, 10);
  assert.equal(out.usd, Math.round(601 / 60 * 0.024 * 1e6) / 1e6);
  assert.ok(Math.abs(cost.priceOf({ model: 'gemini-3.8-flash', usage: out.spent.usage }).usd - out.usd) < 0.00001, 'the ledger gets the fallback\'s dollars');
  assert.deepEqual(usageForUsd(1.5), { input_tokens: 1000000, output_tokens: 0 });
});

test('transcribeLong: no permission and a type the fallback cannot read → { ok: false, reason }', async () => {
  const http = fakeHttp(() => Promise.reject(httpError(403, "Permission 'aiplatform.endpoints.predict' denied", 'PERMISSION_DENIED')));
  const out = await rec.transcribeLong(bytes(500), 'audio/mp4', { ...READY, client: http, sleep: noSleep });
  assert.deepEqual(out, { ok: false, reason: 'needs_permission' });
  assert.equal(http.calls.length, 1, 'm4a has no fallback: nothing else is tried');
});

test('transcribeLong: a timeout gives up inside the budget, and its possible cost is kept as an estimate', async () => {
  const http = fakeHttp(() => new Promise(() => {}));   // never answers
  const t0 = Date.now();
  const out = await rec.transcribeLong(bytes(4000), 'audio/aac', { ...READY, client: http, sleep: noSleep, timeoutMs: 80 });
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'timeout');
  assert.equal(out.spent.estimated, true);
  assert.ok(out.spent.usage.input_tokens > 0);
  assert.ok(http.calls[0].timeout <= 80);
});

test('transcribeLong: no time left for the fallback → not tried', async () => {
  let t = 0;
  const now = () => t;
  const http = fakeHttp((o) => { if (isGemini(o)) { t += 7.5 * 60 * 1000; return Promise.reject(httpError(503, 'unavailable')); } throw new Error('the fallback was tried'); });
  const out = await rec.transcribeLong(ogg(600), 'audio/ogg', { ...READY, client: http, sleep: noSleep, now });
  assert.deepEqual(out, { ok: false, reason: 'error' });
});

test('transcribeLong: refusals before any call, and no speech', async () => {
  const never = fakeHttp(() => { throw new Error('no call expected'); });
  assert.deepEqual(await rec.transcribeLong(bytes(500), 'audio/ogg', { ready: false }), { ok: false, reason: 'not_ready' }, 'switched off');
  assert.deepEqual(await rec.transcribeLong(bytes(rec.LIMITS.bytes + 1), 'audio/ogg', { ...READY, client: never }), { ok: false, reason: 'too_big' });
  assert.deepEqual(await rec.transcribeLong(bytes(500), 'audio/amr', { ...READY, client: never }), { ok: false, reason: 'type' });
  assert.deepEqual(await rec.transcribeLong(bytes(500), 'audio/ogg', { ...READY, svc: {} }), { ok: false, reason: 'no_credentials' });
  const silent = fakeHttp(() => geminiOk('[no speech]', 1));
  const out = await rec.transcribeLong(bytes(500), 'audio/mpeg', { ...READY, client: silent, sleep: noSleep });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'empty');
  assert.equal(out.spent.estimated, false, 'the call was made and is paid for');
  const blocked = fakeHttp(() => ({ data: { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] } }));
  assert.equal((await rec.transcribeLong(bytes(500), 'audio/mpeg', { ...READY, client: blocked, sleep: noSleep })).reason, 'blocked');
});

// ── intake ──

/** A db that records what is written, and the fake transcription engine. */
const world = (extra = {}) => fakeDb({ wa_inbox: { m1: { text: '', type: 'audio' } }, ...extra });
const fakeEngine = (out) => { const seen = []; const fn = async (buffer, type, opts) => { seen.push({ size: buffer.length, type, opts }); return out; }; fn.seen = seen; return fn; };
const okEngine = () => fakeEngine({ ok: true, text: SECRET, minutes: 41, engine: 'gemini-3.8-flash', usd: 0.4, spent: { usage: { input_tokens: 78720, output_tokens: 20000 }, estimated: false } });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());

/** Every value stored anywhere in the fake db, as one string. */
const everything = (db) => JSON.stringify([...db.data].map(([path, docs]) => [path, [...docs]]));

test('intake: switched off, or not a recording → null, and nothing happens', async () => {
  const db = world();
  const engine = okEngine();
  assert.equal(await rec.intake({ db, msg: { type: 'audio', voice: false }, media: { buffer: bytes(500), mimeType: 'audio/mpeg' }, channel: 'whatsapp', identity: LOU, transcribe: engine, ready: false }), null, 'the switch still turns it off');
  assert.equal(await rec.intake({ db, msg: { type: 'audio', voice: true }, media: { buffer: ogg(40), mimeType: 'audio/ogg' }, channel: 'whatsapp', identity: LOU, transcribe: engine, ...READY }), null, 'a voice note goes on as today');
  assert.equal(engine.seen.length, 0);
});

test('intake: a recording → the note, the transcript for this turn, the cost; nothing of it in the inbox or anywhere else, nothing logged', async () => {
  const db = world();
  const engine = okEngine();
  const logged = [];
  const keep = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(keep)) console[k] = (...a) => logged.push(a.map(String).join(' '));
  let out;
  try {
    out = await rec.intake({ db, msg: { type: 'audio', voice: false, text: 'the call with Dana' }, media: { buffer: bytes(9000), mimeType: 'audio/mpeg' }, channel: 'whatsapp', identity: LOU, transcribe: engine, ...READY });
  } finally { Object.assign(console, keep); }
  assert.deepEqual(out, { note: '[call recording, 41 minutes — transcript attached for this turn]\nthe call with Dana', transcript: SECRET, meta: { minutes: 41, engine: 'gemini-3.8-flash' } });
  assert.deepEqual(engine.seen, [{ size: 9000, type: 'audio/mpeg', opts: { langs: ['he', 'en', 'ar'], timeoutMs: 8 * 60 * 1000, ready: true } }]);
  const [day] = db.all('golda_cost');
  assert.equal(day.byKind.transcribe.calls, 1);
  assert.equal(day.byKind.transcribe.usd, cost.priceOf({ model: 'gemini-3.8-flash', usage: { input_tokens: 78720, output_tokens: 20000 } }).usd);
  assert.deepEqual(db.read('wa_sessions', LOU.phone), { recordings: { day: today(), n: 1 } });
  assert.deepEqual(db.read('wa_inbox', 'm1'), { text: '', type: 'audio' }, 'the inbox row is untouched');
  assert.doesNotMatch(everything(db), /Dana Invented|fourth of March/, 'no stored doc holds the transcript');
  assert.ok(!logged.some((l) => /Dana Invented|fourth of March/.test(l)), 'the transcript is never logged');
});

test('intake: too big, a type no engine reads, too long → refused before any transcription, with the reason for the model', async () => {
  const db = world();
  const engine = okEngine();
  const run = (media, msg = { type: 'document', text: '' }) => rec.intake({ db, msg, media, channel: 'whatsapp', identity: LOU, transcribe: engine, ...READY });
  assert.deepEqual(await run({ buffer: bytes(rec.LIMITS.bytes + 1), mimeType: 'audio/mpeg' }), { note: '[recording not processed: too_big]', transcript: '', meta: { minutes: null, engine: null, reason: 'too_big' } });
  assert.equal((await run({ buffer: bytes(500), mimeType: 'audio/amr' })).meta.reason, 'type');
  assert.equal((await run({ buffer: ogg(91 * 60), mimeType: 'audio/ogg' })).meta.reason, 'too_long');
  assert.equal(engine.seen.length, 0);
  assert.equal(db.read('wa_sessions', LOU.phone), undefined, 'a refusal does not use up one of the day\'s six');
});

test('intake: six recordings a day per writer; the seventh is refused; a new day starts again', async () => {
  const db = world({ wa_sessions: { [LOU.phone]: { turn: 3, recordings: { day: today(), n: 5 } } } });
  const engine = okEngine();
  const run = () => rec.intake({ db, msg: { type: 'audio', voice: false }, media: { buffer: bytes(500), mimeType: 'audio/mpeg' }, channel: 'whatsapp', identity: LOU, transcribe: engine, ...READY });
  assert.equal((await run()).meta.engine, 'gemini-3.8-flash');
  assert.equal(db.read('wa_sessions', LOU.phone).recordings.n, 6);
  assert.equal(db.read('wa_sessions', LOU.phone).turn, 3, 'the rest of the session is kept');
  assert.deepEqual(await run(), { note: '[recording not processed: daily_limit]', transcript: '', meta: { minutes: null, engine: null, reason: 'daily_limit' } });
  assert.equal(engine.seen.length, 1);
  await db.collection('wa_sessions').doc(LOU.phone).set({ recordings: { day: '2020-01-01', n: 6 } }, { merge: true });
  assert.equal((await run()).meta.engine, 'gemini-3.8-flash');
  assert.deepEqual(db.read('wa_sessions', LOU.phone).recordings, { day: today(), n: 1 });
});

test('intake: an engine failure is a note with its reason and an empty transcript; a paid failure is still in the ledger', async () => {
  const db = world();
  const engine = fakeEngine({ ok: false, reason: 'timeout', spent: { usage: { input_tokens: 50000, output_tokens: 0 }, estimated: true } });
  const out = await rec.intake({ db, msg: { type: 'audio', voice: false }, media: { buffer: bytes(500), mimeType: 'audio/mpeg' }, channel: 'whatsapp', identity: LOU, transcribe: engine, ...READY });
  assert.deepEqual(out, { note: '[recording not processed: timeout]', transcript: '', meta: { minutes: null, engine: null, reason: 'timeout' } });
  const [day] = db.all('golda_cost');
  assert.equal(day.estimatedCalls, 1);
  assert.equal(day.byKind.transcribe.calls, 1);
});

test('intake: an app upload is deleted (file and chunks) once read, whatever happened; other files stay', async () => {
  const seed = () => ({
    files: { up1: { name: 'call.mp3', type: 'audio/mpeg', size: 900, parts: 2, uploadedBy: LOU.email }, keep: { name: 'cv.pdf', type: 'application/pdf', parts: 1 } },
    'files/up1/chunks': { 0: { data: 'data:audio/mpeg;base64,AAAA' }, 1: { data: 'BBBB' } },
    'files/keep/chunks': { 0: { data: 'data:application/pdf;base64,CCCC' } },
  });
  const media = (size = 900) => ({ buffer: bytes(size), mimeType: 'audio/mpeg', filename: 'call.mp3', fileId: 'up1' });
  const msg = { channel: 'app', fileId: 'up1', text: '' };

  const db = world(seed());
  const out = await rec.intake({ db, msg, media: media(), channel: 'app', identity: LOU, transcribe: okEngine(), ...READY });
  assert.equal(out.transcript, SECRET);
  assert.equal(db.read('files', 'up1'), undefined);
  assert.deepEqual(db.all('files/up1/chunks'), []);
  assert.ok(db.read('files', 'keep') && db.all('files/keep/chunks').length === 1, 'another file is not touched');

  const refused = world(seed());
  assert.equal((await rec.intake({ db: refused, msg, media: media(rec.LIMITS.bytes + 1), channel: 'app', identity: LOU, transcribe: okEngine(), ...READY })).meta.reason, 'too_big');
  assert.equal(refused.read('files', 'up1'), undefined, 'a refused recording is not kept either');
  assert.deepEqual(refused.all('files/up1/chunks'), []);

  const failed = world(seed());
  await assert.rejects(rec.intake({ db: failed, msg, media: media(), channel: 'app', identity: LOU, transcribe: async () => { throw new Error('boom'); }, ...READY }), /boom/);
  assert.equal(failed.read('files', 'up1'), undefined, 'deleted even when the engine throws');
});

test('one list of audio types: the app offers exactly what the server takes, and the engine reads every one', () => {
  const { GOLDA_AUDIO_TYPES, GOLDA_AUDIO_EXT } = require('@goldas/domain');
  const { APP_FILE_TYPES } = require('../golda-worker.js');
  assert.deepEqual(rec._internal.APP_AUDIO_TYPES, [...GOLDA_AUDIO_TYPES], 'the server takes the domain list');
  assert.deepEqual(rec.AUDIO_TYPES, [...GOLDA_AUDIO_TYPES]);
  assert.deepEqual(Object.keys(APP_FILE_TYPES).filter((t) => APP_FILE_TYPES[t] === 'audio').sort(), [...GOLDA_AUDIO_TYPES].sort(), 'the worker\'s check too');
  for (const t of GOLDA_AUDIO_TYPES) assert.ok(GEMINI_TYPES[t], `${t} is one the engine reads`);
  for (const [ext, t] of Object.entries(GOLDA_AUDIO_EXT)) assert.ok(GOLDA_AUDIO_TYPES.includes(t), `.${ext} names a type on the list`);
  assert.ok(!GOLDA_AUDIO_TYPES.includes('audio/amr') && !GOLDA_AUDIO_TYPES.includes('audio/3gpp'), 'AMR is refused by the engine, so the app does not offer it');
  // The app's attach input reads the same list from the domain and keeps no audio type of its own.
  const web = require('fs').readFileSync(require('path').join(__dirname, '../../../../apps/web/src/data/golda.js'), 'utf8');
  assert.match(web, /import \{[^}]*\bGOLDA_AUDIO_TYPES\b[^}]*\} from '@goldas\/domain'/);
  assert.match(web, /import \{[^}]*\bGOLDA_AUDIO_EXT\b[^}]*\} from '@goldas\/domain'/);
  assert.doesNotMatch(web, /'audio\/[a-z0-9.+-]+'/, 'no audio type written in the app\'s own list');
});
