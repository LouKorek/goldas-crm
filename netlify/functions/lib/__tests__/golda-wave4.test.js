// Wave 4's scaffold (plan 3.1) and its merge: the contracts the packages fill.
// The three modules are registered and switched on by their own flags (the
// merge flipped them); with empty data they answer empty; golda-feed routes by
// kind; the Gmail sync asks for an offer signal and keeps it as a field only;
// readBody reads one stored message for the caller only; the briefing is the
// same as before while the lists are empty; the media pass is kicked and wired.
// The packages working together end to end: lib/__tests__/golda-wave4-merge.test.js.
// All people, clubs, mail and pages are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
process.env.SEAL_KEY = process.env.SEAL_KEY || 'test-key-material-for-unit-tests';
delete process.env.SCRAPER_API_KEY;
const { fakeDb, stubFirestore, OWNER, MANAGER } = require('./fake-firestore.js');
const { fakeSite } = require('./fake-site.js');

let DB = null;
const fsAdmin = stubFirestore(() => DB);
fsAdmin.firestore.Timestamp = { now: () => 'ts', fromMillis: (ms) => ms };

const domain = require('@goldas/domain');
const work = require('../golda-work.js');
const offers = require('../golda-offers.js');
const media = require('../golda-media.js');
const brief = require('../golda-meeting-brief.js');
const cost = require('../golda-cost.js');
const { effortForTask } = require('../golda-effort.js');
const { _internal: agent } = require('../wa-agent.js');
const store = require('../mail-store.js');
const gmailAuth = require('../gmail-auth.js');
const { buildBriefing } = require('../golda-briefing.js');
const ai = require('../golda-briefing-ai.js');
const feed = require('../../golda-feed.js');
const background = require('../../golda-radar-background.js');
const runJobNow = require('../../admin-run-job.js');
const { run: hourlyRun } = require(path.join(__dirname, '..', '..', 'golda-briefing.js'))._internal;

const NOW = Date.parse('2026-11-20T10:00:00Z');
const WRITER = { name: 'Test Writer', role: 'admin', email: 'writer@test.example' };

// ── the registry and the stubs ──

test('the three wave 4 modules are registered and switched on by their own flags', () => {
  assert.equal(offers.OFFERS_READY, true);
  assert.equal(brief.BRIEF_TOOL_READY, true);
  assert.equal(media.MEDIA_READY, true);
  const want = new Map([
    [offers, { defs: ['mail_offers', 'offer_review', 'offer_open'], read: [], actions: { mail_offers: 'money', offer_review: 'money', offer_open: 'money' } }],
    [brief, { defs: ['meeting_brief'], read: ['meeting_brief'], actions: {} }],
    [media, { defs: ['player_media'], read: ['player_media'], actions: {} }],
  ]);
  for (const [m, w] of want) {
    assert.ok(work.MODULES.includes(m));
    assert.deepEqual(m.TOOL_DEFS.map((t) => t.name), w.defs);
    assert.deepEqual(m.READ, w.read);
    assert.deepEqual(m.ACTIONS, w.actions);
    assert.deepEqual(Object.keys(m.tools({ db: fakeDb(), role: 'admin', state: { pending: {} }, identity: WRITER, turnId: 1 })), w.defs);
    for (const ch of ['whatsapp', 'app']) {
      assert.notEqual(m.section('admin', ch), '', 'an admin hears of every package');
      assert.equal(m.section('player', ch), '', 'a player never does');
    }
  }
  // The money rule in the prompt: the offers' lines are for an admin only.
  for (const role of ['manager', 'viewer']) for (const ch of ['whatsapp', 'app']) {
    assert.equal(offers.section(role, ch), '');
    assert.notEqual(brief.section(role, ch), '');
    assert.notEqual(media.section(role, ch), '');
  }
  // The registry carries the five new tools next to wave 3's six.
  const names = work.WORK_TOOL_DEFS.map((t) => t.name);
  for (const n of ['mail_offers', 'offer_review', 'offer_open', 'meeting_brief', 'player_media']) assert.ok(names.includes(n), n);
  assert.equal(names.length, 21, "wave 3's six, wave 4's five and wave 5's ten (lib/__tests__/golda-work.test.js)");
  assert.deepEqual(['meeting_brief', 'player_media'].filter((n) => work.WORK_READ_TOOLS.includes(n)), ['meeting_brief', 'player_media']);
  for (const n of ['mail_offers', 'offer_review', 'offer_open']) assert.equal(work.WORK_TOOL_ACTION[n], 'money', n);
  // The meeting brief keeps every export it had.
  for (const k of ['dueMeetings', 'subjectsOf', 'meetingFacts', 'buildMeetingBrief', 'dueNow', 'runMeetingBriefs', 'israelMinutes']) assert.equal(typeof brief[k], 'function', k);
});

test('the offers, switched on, answer empty with no mail and keep their money rule', async () => {
  const db = fakeDb();
  // Not a club's inbound mail: no signal, whatever the words.
  assert.equal(await offers.signalFor({ db, fields: {}, scan: 'An offer for our player', rec: {}, players: [], now: NOW }), null);
  assert.deepEqual(await offers.forBriefing({ db, user: WRITER, now: new Date(NOW) }), []);
  assert.deepEqual(await offers.forBriefing({ db, user: { ...WRITER, role: 'manager' }, now: new Date(NOW) }), []);
  assert.deepEqual(await offers.waitingFor(db, { playerIds: ['p1'], clubIds: ['c1'], role: 'admin' }), []);
  assert.deepEqual(await offers.offerCard(db, WRITER, new Date(NOW), { hour: 14, send: async () => assert.fail('nothing is sent'), job: { note() {} } }), { skipped: 'nothing to offer' });
  for (const role of ['admin', 'manager', 'viewer']) {
    const r = await offers.http({ httpMethod: 'GET', queryStringParameters: { kind: 'offers' } }, { auth: { user: { ...WRITER, role } }, db });
    assert.equal(r.statusCode, 200, role);
    assert.deepEqual(JSON.parse(r.body).offers, [], role);
    if (role !== 'admin') assert.equal('address' in JSON.parse(r.body), false, 'no mailbox address without money');
  }
  const post = await offers.http({ httpMethod: 'POST', body: JSON.stringify({ id: 'g1', action: 'dismiss' }) }, { auth: { user: { ...WRITER, role: 'manager' } }, db });
  assert.equal(post.statusCode, 403);
  assert.deepEqual(db.all('mail_messages'), []);
});

test('the media, switched on, answer empty with no mentions; the pass with nobody to read writes only its day', async () => {
  const db = fakeDb();
  const r = await media.runMedia(db, new Date(NOW), { note() {} }, { force: true, client: { beta: { messages: { stream: () => assert.fail('no model call without players') } } } });
  assert.deepEqual(r, { players: 0, searches: 0, found: 0, saved: 0, pruned: 0 });
  assert.equal(db.read('app_meta', 'goldaMedia').lastRunDay, '2026-11-20');
  assert.deepEqual(await media.forBriefing({ db, user: WRITER, now: new Date(NOW) }), []);
  assert.deepEqual(await media.forPlayers(db, ['p1', 'p2'], { days: 14, n: 2, now: new Date(NOW) }), {});
  const got = await media.http({ httpMethod: 'GET', queryStringParameters: { kind: 'media', playerId: 'p1' } }, { auth: { user: WRITER }, db });
  assert.equal(got.statusCode, 200);
  assert.deepEqual(JSON.parse(got.body), { mentions: [], canEdit: true, lastRunDay: '2026-11-20', lastRunAt: NOW });
  assert.equal((await media.http({ httpMethod: 'GET', queryStringParameters: { kind: 'media', playerId: 'p1' } }, { auth: { user: { ...WRITER, role: 'player' } }, db })).statusCode, 403);
  assert.deepEqual(db.all('player_media'), []);
});

test('the domain engine finds offer wording; its limits are the contract', () => {
  assert.deepEqual(domain.offerSignal(''), { score: 0, hits: [] });
  const sig = domain.offerSignal('Offer for the player: transfer fee €250k');
  assert.ok(sig.score >= domain.OFFER_LIMITS.minScore, `score ${sig.score}`);
  assert.deepEqual(sig.hits, ['offer', 'transfer', 'fee', 'amount']);
  assert.deepEqual({ ...domain.OFFER_LIMITS }, { minScore: 3, maxAgeDays: 14, cardsPerDay: 3, bodyChars: 12000, notesChars: 600, tasks: 3 });
});

test('the shared lists: a media cost kind (background), the media_scan effort, mail_messages undone with its batch', () => {
  assert.ok(cost.KINDS.includes('media'));
  assert.equal(cost.isBackground('media'), true, 'inside the daily cap');
  assert.equal(cost.KINDS[cost.KINDS.length - 1], 'other', 'other stays last');
  assert.deepEqual(effortForTask('media_scan'), { model: 'claude-opus-5-5', effort: 'low' });
  assert.ok(agent.UNDO_ONLY.has('mail_messages'));
  assert.ok(agent.UNDO_ONLY.has('interactions') && agent.UNDO_ONLY.has('golda_projects'));
});

// ── golda-feed ──

test('golda-feed routes by kind and answers 400 to anything else', async () => {
  const ctx = { auth: { user: WRITER } };
  const seen = [];
  const libs = { media: { http: async (e) => { seen.push(['media', e.httpMethod]); return { statusCode: 200, body: 'm' }; } },
    offers: { http: async (e) => { seen.push(['offers', e.httpMethod]); return { statusCode: 200, body: 'o' }; } } };
  assert.equal((await feed._handle({ httpMethod: 'GET', queryStringParameters: { kind: 'media', playerId: 'p1' } }, ctx, libs)).body, 'm');
  assert.equal((await feed._handle({ httpMethod: 'GET', queryStringParameters: { kind: 'offers' } }, ctx, libs)).body, 'o');
  assert.equal((await feed._handle({ httpMethod: 'POST', queryStringParameters: {}, body: JSON.stringify({ kind: 'media', id: 'x', action: 'hide' }) }, ctx, libs)).body, 'm');
  assert.equal((await feed._handle({ httpMethod: 'POST', body: JSON.stringify({ kind: 'offers', id: 'x', action: 'dismiss' }) }, ctx, libs)).body, 'o');
  assert.deepEqual(seen, [['media', 'GET'], ['offers', 'GET'], ['media', 'POST'], ['offers', 'POST']]);
  for (const event of [
    { httpMethod: 'GET', queryStringParameters: {} },
    { httpMethod: 'GET' },
    { httpMethod: 'GET', queryStringParameters: { kind: 'deals' } },
    { httpMethod: 'GET', queryStringParameters: { kind: '__proto__' } },
    { httpMethod: 'GET', queryStringParameters: { kind: 'toString' } },
    { httpMethod: 'POST', body: '{not json' },
    { httpMethod: 'POST', body: JSON.stringify({ kind: 'contacts' }) },
  ]) {
    const r = await feed._handle(event, ctx, libs);
    assert.equal(r.statusCode, 400, JSON.stringify(event));
  }
  assert.equal(seen.length, 4, 'no lib was called for a bad kind');
  // With the real libs (switched on): both kinds answer from the database.
  DB = fakeDb();
  try {
    const m = await feed._handle({ httpMethod: 'GET', queryStringParameters: { kind: 'media', playerId: 'p1' } }, ctx);
    assert.equal(m.statusCode, 200);
    assert.deepEqual(JSON.parse(m.body).mentions, []);
    const o = await feed._handle({ httpMethod: 'GET', queryStringParameters: { kind: 'offers' } }, ctx);
    assert.equal(o.statusCode, 200);
    assert.deepEqual(JSON.parse(o.body).offers, []);
  } finally { DB = null; }
  assert.equal(typeof feed.handler, 'function');
});

// ── the Gmail sync and readBody ──

const ENV = { YT_CLIENT_ID: '123-abc.apps.googleusercontent.com', YT_CLIENT_SECRET: 'client-secret-value', URL: 'https://goldas-crm.netlify.app' };
const OWN = 'office@agency.example';
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const BODY = 'Dear agent, FC Imaginary would like to make an offer for Amir Fiktivi: a one-year loan. Kind regards, Tal.';
function gmsg(id, { from, to, subject, body, at = NOW - 864e5 }) {
  return { id, threadId: `t-${id}`, internalDate: String(at), snippet: body.slice(0, 40),
    payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: from }, { name: 'To', value: to }, { name: 'Subject', value: subject }],
      parts: [{ mimeType: 'text/plain', filename: '', body: { data: b64(body) } }] } };
}
const MAILBOX = [
  gmsg('g1', { from: 'Tal Imagin <tal@fc-imaginary.example>', to: OWN, subject: 'Offer for Amir Fiktivi', body: BODY }),
  gmsg('g2', { from: 'Shop <news@shop.example>', to: OWN, subject: 'Sale', body: 'Private.' }),
];
function fakeGoogle(mailbox) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith('https://oauth2.googleapis.com/token')) return res(200, { access_token: 'access-1', expires_in: 3600 });
    const p = url.replace('https://gmail.googleapis.com/gmail/v1/users/me/', '');
    if (p === 'profile') return res(200, { emailAddress: OWN, historyId: '900' });
    if (p.startsWith('history?')) return res(200, { history: [], historyId: '901' });
    if (p.startsWith('messages?')) {
      const q = new URLSearchParams(p.slice('messages?'.length)).get('q');
      const terms = [...q.matchAll(/(?:from|to|cc):(\S+?)(?=[\s}])/g)].map((m) => m[1]);
      const hits = mailbox.filter((m) => terms.some((t) => m.payload.headers.map((h) => h.value.toLowerCase()).join(' ').includes(t)));
      return res(200, { messages: hits.map((m) => ({ id: m.id, threadId: m.threadId })) });
    }
    const one = /^messages\/([^?]+)\?format=full$/.exec(p);
    if (one) { const m = mailbox.find((x) => x.id === decodeURIComponent(one[1])); return m ? res(200, m) : res(404, { error: { message: 'not found' } }); }
    return res(404, { error: { message: 'unexpected' } });
  };
  return { fetchImpl, calls };
}
function mailDb(extra = {}) {
  return fakeDb({
    clubs: { fci: { name: 'FC Imaginary', key: 'fc imaginary', emailDomain: 'fc-imaginary.example' } },
    contacts: { k1: { clubName: 'FC Imaginary', clubId: 'fci', contactName: 'Tal Imagin', contactEmail: 'tal@fc-imaginary.example' } },
    players: { p1: { fullName: 'Amir Fiktivi', stage: 'represented' } },
    deals: { d1: { playerId: 'p1', playerName: 'Amir Fiktivi', clubName: 'FC Imaginary', clubId: 'fci', stage: 'Initial Talks' } },
    app_meta: { gmail: { connected: true, address: OWN } },
    app_secrets: { gmail: { refreshToken: require('../seal.js').seal('refresh-1') } },
    ...extra,
  });
}
const sync = (db, google) => { gmailAuth._resetCacheForTests(); return store.syncMailbox(db, { fetchImpl: google.fetchImpl, now: NOW, env: ENV }); };
const withSignal = async (fn, body) => { const was = offers.signalFor; offers.signalFor = fn; try { return await body(); } finally { offers.signalFor = was; } };
const snapshot = (db) => JSON.stringify([...db.data].map(([p, m]) => [p, [...m]]));

test('the sync asks for an offer signal and keeps it as one field: words and ids, never the text', async () => {
  // Without a signal (null) the sync stores exactly what it stored before wave 4.
  const bare = mailDb();
  const outPlain = await withSignal(() => null, () => sync(bare, fakeGoogle(MAILBOX)));
  const kept = bare.read('mail_messages', 'g1');
  assert.ok(kept, 'the club mail is kept');
  assert.equal('offer' in kept, false, 'no signal, no field');
  assert.equal(bare.read('mail_messages', 'g2'), undefined);

  // The real signal (OFFERS_READY): the club's mail naming our player with offer words gets the field.
  const plain = mailDb();
  assert.deepEqual(await sync(plain, fakeGoogle(MAILBOX)), outPlain, 'the run summary does not change');
  const real = plain.read('mail_messages', 'g1');
  assert.deepEqual(real.offer, { score: 4, hits: ['offer', 'loan'], playerIds: ['p1'], clubId: 'fci', contactIds: ['k1'], state: 'new',
    proposedAt: null, decidedAt: null, decidedBy: null, dealId: null, snoozeUntil: null });
  assert.equal(JSON.stringify(real).includes('one-year loan'), false, 'the body is not kept');
  const { offer: _r, ...realRest } = real;
  assert.deepEqual(realRest, kept, 'everything else is as before');
  assert.equal(plain.read('mail_messages', 'g2'), undefined);

  // What signalFor is given, and that a signal is kept as the `offer` field.
  const seen = [];
  const signalled = mailDb();
  const outSignal = await withSignal((args) => { seen.push(args); return { score: 4, hits: ['offer', 'loan'], playerIds: ['p1'], clubId: 'fci', contactIds: ['k1'], state: 'new' }; },
    () => sync(signalled, fakeGoogle(MAILBOX)));
  assert.deepEqual(outSignal, outPlain, 'the run summary does not change');
  assert.equal(seen.length, 1, 'asked once, for the one message that is stored');
  assert.deepEqual(Object.keys(seen[0]).sort(), ['db', 'fields', 'now', 'players', 'rec', 'scan']);
  assert.equal(seen[0].fields.gmailId, 'g1');
  assert.match(seen[0].scan, /one-year loan/);
  assert.deepEqual(seen[0].rec.dealIds, ['d1']);
  assert.deepEqual(seen[0].players.map((p) => p.id), ['p1']);
  assert.equal(seen[0].now, NOW);
  const withOffer = signalled.read('mail_messages', 'g1');
  assert.deepEqual(withOffer.offer, { score: 4, hits: ['offer', 'loan'], playerIds: ['p1'], clubId: 'fci', contactIds: ['k1'], state: 'new' });
  const { offer: _o, ...rest } = withOffer;
  assert.deepEqual(rest, kept, 'everything else is as before');

  // A failure there never stops the sync: the message is stored without the field.
  const broken = mailDb();
  const outBroken = await withSignal(async () => { throw new Error('boom'); }, () => sync(broken, fakeGoogle(MAILBOX)));
  assert.deepEqual(outBroken, outPlain);
  assert.deepEqual(broken.read('mail_messages', 'g1'), kept);
});

test('readBody reads one stored message for the caller: never written, never logged', async () => {
  const db = mailDb();
  await sync(db, fakeGoogle(MAILBOX));
  const before = snapshot(db);
  const logged = [];
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((k) => { const was = console[k]; console[k] = (...a) => logged.push(a.join(' ')); return [k, was]; });
  try {
    gmailAuth._resetCacheForTests();
    const r = await store.readBody(db, 'g1', { fetchImpl: fakeGoogle(MAILBOX).fetchImpl, env: ENV, now: NOW });
    assert.equal(r.ok, true);
    assert.equal(r.text, BODY);
    assert.equal(r.fields.gmailId, 'g1');
    assert.equal(r.fields.subject, 'Offer for Amir Fiktivi');
    // A long message comes back up to maxChars (12,000 by default), longer than the sync's 6,000-char scan.
    const long = `${'x'.repeat(9000)} offer`;
    const longBox = [gmsg('g3', { from: 'tal@fc-imaginary.example', to: OWN, subject: 's', body: long })];
    await db.collection('mail_messages').doc('g3').set({ gmailId: 'g3', hidden: false });
    assert.equal((await store.readBody(db, 'g3', { fetchImpl: fakeGoogle(longBox).fetchImpl, env: ENV, now: NOW })).text, long);
    assert.equal((await store.readBody(db, 'g3', { fetchImpl: fakeGoogle(longBox).fetchImpl, env: ENV, now: NOW, maxChars: 100 })).text.length, 100);
    await db.collection('mail_messages').doc('g3').delete();
    // Never kept: the database is as it was, nothing was logged.
    assert.equal(snapshot(db), before);
    assert.deepEqual(logged, []);
  } finally {
    for (const [k, was] of spies) console[k] = was;
  }
});

test('readBody answers gone or not_connected, and reads only what the sync kept', async () => {
  const db = mailDb();
  await sync(db, fakeGoogle(MAILBOX));
  gmailAuth._resetCacheForTests();
  // A message the sync did not keep (private mail) is never read from Gmail.
  const google = fakeGoogle(MAILBOX);
  assert.deepEqual(await store.readBody(db, 'g2', { fetchImpl: google.fetchImpl, env: ENV, now: NOW }), { ok: false, reason: 'gone' });
  assert.deepEqual(await store.readBody(db, '', { fetchImpl: google.fetchImpl, env: ENV, now: NOW }), { ok: false, reason: 'gone' });
  assert.deepEqual(google.calls, [], 'Gmail was not asked');
  // Marked "not agency mail": gone.
  await store.hide(db, 'g1', { by: 'writer@test.example', now: NOW });
  assert.deepEqual(await store.readBody(db, 'g1', { fetchImpl: google.fetchImpl, env: ENV, now: NOW }), { ok: false, reason: 'gone' });
  // Deleted in Gmail: gone.
  const db2 = mailDb();
  await sync(db2, fakeGoogle(MAILBOX));
  gmailAuth._resetCacheForTests();
  assert.deepEqual(await store.readBody(db2, 'g1', { fetchImpl: fakeGoogle([]).fetchImpl, env: ENV, now: NOW }), { ok: false, reason: 'gone' });
  // The mailbox disconnected: not_connected.
  await db2.collection('app_meta').doc('gmail').set({ connected: false }, { merge: true });
  assert.deepEqual(await store.readBody(db2, 'g1', { fetchImpl: fakeGoogle(MAILBOX).fetchImpl, env: ENV, now: NOW }), { ok: false, reason: 'not_connected' });
});

// ── the briefing ──

const FACTS = { name: 'לו', today: '2026-11-20', games: [], alerts: [], changes24h: [], deals: [], requirements: [], memories: [] };
const OFFER_ROWS = [{ id: 'g1', club: 'FC Imaginary', players: ['Amir Fiktivi'], subject: 'Offer for Amir Fiktivi', date: '2026-11-19' }];
const MEDIA_ROWS = [
  { playerId: 'p1', player: 'Amir Fiktivi', title: 'Fiktivi scores twice', host: 'news.example', url: 'https://news.example/a', kind: 'match', tone: 'good', date: '2026-11-19' },
  { playerId: 'p1', player: 'Amir Fiktivi', title: 'Cyprus club watching Fiktivi', host: 'gossip.example', url: 'https://gossip.example/b', kind: 'rumour', tone: 'neutral', date: '2026-11-19' },
];

test('the briefing with empty offers and media is byte for byte what it was', () => {
  const now = new Date(NOW);
  const projects = [{ title: 'Club search for Amir', moved: ['FC Imaginary answered'], waiting: [], quiet: false }];
  for (const p of [[], projects]) {
    const base = { name: 'לו', alerts: [], games: [], goldaActions: 2, projects: p, now };
    assert.equal(buildBriefing({ ...base, offers: [], media: [] }), buildBriefing(base));
    assert.doesNotMatch(buildBriefing({ ...base, offers: [], media: [] }), /הצעות ממייל|בתקשורת/);
    const facts = ai.briefingFacts({ ...FACTS, projects: p, offers: [], media: [] });
    assert.deepEqual(facts, ai.briefingFacts({ ...FACTS, projects: p }));
    assert.ok(!('mailOffers' in facts) && !('media' in facts));
  }
  assert.equal(ai.systemFor(ai.briefingFacts({ ...FACTS, offers: [], media: [] })), ai.SYSTEM);
  // With projects only, the prompt is the wave 3 one: the projects line as 10, the last line as 11.
  const withProjects = ai.systemFor(ai.briefingFacts({ ...FACTS, projects }));
  const wave3 = ai.SYSTEM.split('\n').flatMap((l) => (l.startsWith('10. The last line')
    ? ['10. *פרויקטים:* (projects: what moved, what waits for the agent) for each project in projects, its title, then what moved and what waits for the agent, short; a project with quiet true and nothing else gets one line that nothing moved this week. Only these facts, never a step that is not in them.', l.replace(/^10\./, '11.')]
    : [l])).join('\n');
  assert.equal(withProjects, wave3);
});

test('the two new sections appear only when their list has rows, numbered before the last line', () => {
  const now = new Date(NOW);
  const text = buildBriefing({ name: 'לו', alerts: [], games: [], goldaActions: 0, projects: [], offers: OFFER_ROWS, media: MEDIA_ROWS, now });
  assert.match(text, /\*הצעות ממייל שמחכות לך:\*\n• FC Imaginary · Amir Fiktivi · Offer for Amir Fiktivi · 19\/11/);
  assert.match(text, /\*בתקשורת:\*\n• Amir Fiktivi: Fiktivi scores twice \(news\.example\) https:\/\/news\.example\/a\n• Amir Fiktivi: שמועה: Cyprus club watching Fiktivi \(gossip\.example\) https:\/\/gossip\.example\/b/);
  assert.ok(text.indexOf('הצעות ממייל') < text.indexOf('בתקשורת'));
  assert.doesNotMatch(buildBriefing({ name: 'לו', now, media: MEDIA_ROWS }), /הצעות ממייל/);
  const facts = ai.briefingFacts({ ...FACTS, offers: OFFER_ROWS, media: MEDIA_ROWS });
  assert.deepEqual(facts.mailOffers, [{ club: 'FC Imaginary', players: ['Amir Fiktivi'], subject: 'Offer for Amir Fiktivi', date: '2026-11-19' }]);
  assert.equal(facts.media.length, 2);
  assert.equal(facts.media[1].kind, 'rumour');
  const sys = ai.systemFor(facts);
  assert.match(sys, /\n10\. \*הצעות ממייל שמחכות לך:\*/);
  assert.match(sys, /\n11\. \*בתקשורת:\*/);
  assert.match(sys, /\n12\. The last line/);
  const all = ai.systemFor(ai.briefingFacts({ ...FACTS, projects: [{ title: 'x', moved: ['y'] }], offers: OFFER_ROWS, media: MEDIA_ROWS }));
  assert.match(all, /\n10\. \*פרויקטים:\*[\s\S]*\n11\. \*הצעות ממייל[\s\S]*\n12\. \*בתקשורת:\*[\s\S]*\n13\. The last line/);
  assert.match(ai.systemFor(ai.briefingFacts({ ...FACTS, media: MEDIA_ROWS })), /\n10\. \*בתקשורת:\*[\s\S]*\n11\. The last line/);
});

// The hourly run (golda-briefing.js), as in golda-owner-nudges.test.js.
const approved = { templates: { golda_digest: { accounts: { 1: { status: 'APPROVED' } } }, golda_update: { accounts: { 1: { status: 'APPROVED' } } } } };
const TODAY = '2026-11-25';
const at = (hhmm) => new Date(`${TODAY}T${String(Number(hhmm.slice(0, 2)) - 2).padStart(2, '0')}:${hhmm.slice(3)}:00Z`);   // Israel is UTC+2 in November
const PLAYER = { fullName: 'Amir Fiktivi', gender: 'Men', currentClub: 'FC Imaginary', contractStatus: 'Under Contract', contractEnd: '2028-06-30', reprEnd: '2028-06-30', passportExpiry: '2031-01-01',
  primaryPosition: 'CM', secondaryPositions: [], dob: '2004-05-01', foot: '', nationalities: ['Israel'] };
function seed({ briefed = TODAY } = {}) {
  return fakeDb({
    app_users: { a: OWNER, b: MANAGER }, players: { p1: PLAYER },
    backups: { b1: { status: 'ok', verified: true, startedAt: at('03:30').getTime() } },
    app_meta: { whatsapp: approved, goldaSent: { briefings: { [OWNER.email]: briefed, [MANAGER.email]: briefed }, eventsAt: at('13:30').getTime() } },
  });
}
const template = Object.assign(async ({ fallbackText }) => ({ text: fallbackText, ai: false, reason: 'test' }), { recap: async ({ fallbackText }) => ({ text: fallbackText, ai: false, reason: 'test' }) });
async function hour(when, { write = template } = {}) {
  const out = [];
  const notes = [];
  const send = async (u, body, kind, buttons = []) => { out.push({ to: u.email, kind, body, buttons }); return { state: 'sent' }; };
  const r = await hourlyRun({ note: (s) => notes.push(s) }, at(when), { send, write, site: fakeSite() });
  return { out, notes, r };
}
const patch = async (obj, values, body) => {
  const was = Object.fromEntries(Object.keys(values).map((k) => [k, obj[k]]));
  Object.assign(obj, values);
  try { return await body(); } finally { Object.assign(obj, was); }
};

test('the morning briefing: no new section with the stubs; offers asked only for an admin', async () => {
  DB = seed({ briefed: '' });
  const seen = [];
  const write = Object.assign(async (opts) => { seen.push(opts); return { text: opts.fallbackText, ai: false, reason: 'test' }; }, { recap: template.recap });
  await hour('07:30', { write });
  assert.equal(seen.length, 2, 'the owner and the manager');
  for (const o of seen) {
    assert.deepEqual(o.offers, []);
    assert.deepEqual(o.media, []);
    assert.doesNotMatch(o.fallbackText, /הצעות ממייל|בתקשורת/);
    assert.equal(ai.systemFor(ai.briefingFacts(o)), ai.SYSTEM);
  }
  // With rows: the admin hears both; the manager is never asked for offers and hears the media only.
  DB = seed({ briefed: '' });
  seen.length = 0;
  const askedFor = [];
  await patch(offers, { forBriefing: async ({ user }) => { askedFor.push(user.email); return OFFER_ROWS; } },
    () => patch(media, { forBriefing: async () => MEDIA_ROWS }, () => hour('07:30', { write })));
  assert.deepEqual(askedFor, [OWNER.email]);
  assert.equal(seen.length, 2);
  assert.equal(seen.filter((o) => o.offers.length).length, 1, 'only the admin gets the offers');
  assert.match(seen.find((o) => o.offers.length).fallbackText, /הצעות ממייל שמחכות לך/);
  assert.doesNotMatch(seen.find((o) => !o.offers.length).fallbackText, /הצעות ממייל/);
  for (const o of seen) assert.match(o.fallbackText, /בתקשורת/);
  // A failing lib costs only its own section.
  DB = seed({ briefed: '' });
  seen.length = 0;
  const failing = await patch(media, { forBriefing: async () => { throw new Error('down'); } }, () => hour('07:30', { write }));
  assert.equal(seen.length, 2);
  assert.ok(failing.notes.some((n) => /^media .* failed \(Error\)$/.test(n)));
});

test('the owner chain: the stub card sends nothing and changes nothing; a card that went out (or failed) takes the hour', async () => {
  DB = seed();
  const plain = await hour('14:30');
  assert.deepEqual(plain.out.filter((m) => m.to === OWNER.email).map((m) => m.kind), ['question'], 'as before: the daily question');
  DB = seed();
  const sent = await patch(offers, { offerCard: async (db, owner, now, { send }) => { await send(owner, 'card', 'mail-offer'); return { sent: 1 }; } }, () => hour('14:30'));
  assert.deepEqual(sent.out.map((m) => m.kind), ['mail-offer'], 'the offer first, nothing else that hour');
  assert.equal(sent.r.sent, 1);
  DB = seed();
  const broken = await patch(offers, { offerCard: async () => { throw Object.assign(new Error('x'), { code: 'boom' }); } }, () => hour('14:30'));
  assert.deepEqual(broken.out, [], 'a failure counts as having spoken');
  assert.ok(broken.notes.includes('mail offer failed (boom)'));
});

// ── the media pass: cron, worker and "run now" ──

test('the radar worker runs the media pass under its own lock, and only when it is due', async () => {
  const day = new Date('2026-11-25T08:00:00Z');   // 10:00 in Israel, scan hours
  const night = new Date('2026-11-25T01:00:00Z');  // 03:00 in Israel
  const runs = [];
  const run = async (name, fn, meta) => { runs.push([name, meta.trigger]); return fn({ note() {} }); };
  const db = fakeDb();
  // Were it switched off: a scheduled kick ends at once and records nothing; "run now" records the run as off.
  let got;
  const off = { ...media, MEDIA_READY: false, runMedia: async (d, n, j, opts) => { got = await media.runMedia(d, n, j, { ...opts, ready: false }); return got; } };
  assert.equal((await background._internal.mediaPass(true, day, { db, run, mediaLib: off })).body, 'media monitoring is off');
  assert.deepEqual(runs, []);
  assert.equal((await background._internal.mediaPass(false, day, { db, run, mediaLib: off })).body, 'done');
  assert.deepEqual(runs, [['golda-media', 'manual']]);
  assert.deepEqual(got, { skipped: 'off' });
  assert.equal(db.read('app_meta', 'goldaMedia').lockUntil, 0, 'the lock is let go');
  // The real lib is on: a scheduled kick in the scan hours runs it (nobody to read here: no model call) and marks the day.
  runs.length = 0;
  const realDb = fakeDb();
  assert.equal((await background._internal.mediaPass(true, day, { db: realDb, run })).body, 'done');
  assert.deepEqual(runs, [['golda-media', 'schedule']]);
  assert.equal(realDb.read('app_meta', 'goldaMedia').lastRunDay, '2026-11-25');
  assert.equal(realDb.read('app_meta', 'goldaMedia').lockUntil, 0);
  assert.equal((await background._internal.mediaPass(true, day, { db: realDb, run })).body, 'already ran today');
  // Switched on (a stand-in pass): the scan hours, the day's pass, the lock.
  runs.length = 0;
  const forced = [];
  const on = { ...media, MEDIA_READY: true, runMedia: async (d, now, job, opts) => { forced.push(opts.force); return { scanned: 0 }; } };
  assert.equal((await background._internal.mediaPass(true, night, { db, run, mediaLib: on })).body, 'outside the scan hours');
  assert.equal((await background._internal.mediaPass(true, day, { db, run, mediaLib: on })).body, 'done');
  await db.collection('app_meta').doc('goldaMedia').set({ lastRunDay: '2026-11-25' }, { merge: true });
  assert.equal((await background._internal.mediaPass(true, day, { db, run, mediaLib: on })).body, 'already ran today');
  assert.equal((await background._internal.mediaPass(false, day, { db, run, mediaLib: on })).body, 'done', '"run now" runs whatever the day');
  await db.collection('app_meta').doc('goldaMedia').set({ lockUntil: day.getTime() + 60000, lastRunDay: '2026-11-24' }, { merge: true });
  assert.equal((await background._internal.mediaPass(true, day, { db, run, mediaLib: on })).body, 'already running');
  assert.deepEqual(runs, [['golda-media', 'schedule'], ['golda-media', 'manual']]);
  assert.deepEqual(forced, [false, true]);
  // A failing pass is caught, the lock let go, and only the error's kind is said.
  await db.collection('app_meta').doc('goldaMedia').set({ lockUntil: 0 }, { merge: true });
  const err = console.error;
  const said = [];
  console.error = (...a) => said.push(a.join(' '));
  try {
    const bad = { ...on, runMedia: async () => { throw Object.assign(new Error('Amir Fiktivi page'), { code: 'HTTP_529' }); } };
    const failing = async (name, fn) => fn({ note() {} });
    assert.equal((await background._internal.mediaPass(false, day, { db, run: failing, mediaLib: bad })).body, 'done');
  } finally { console.error = err; }
  assert.deepEqual(said, ['[golda-media] failed: HTTP_529']);
  assert.equal(db.read('app_meta', 'goldaMedia').lockUntil, 0);
});

test('"run now" of golda-media goes to the radar worker with { task: "media" }; the other workers as before', () => {
  const { WORKERS, BODIES } = runJobNow._internal;
  assert.equal(WORKERS['golda-media'], 'golda-radar-background');
  assert.deepEqual(BODIES, { 'golda-media': { task: 'media' } });
  assert.equal(WORKERS['golda-radar'], 'golda-radar-background');
});

test('the radar cron kicks the scan, then the media pass', async () => {
  const realFetch = global.fetch;
  DB = fakeDb();
  const calls = [];
  global.fetch = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body), nonce: opts.headers['x-internal-nonce'] }); return { status: 202 }; };
  try {
    delete require.cache[require.resolve('../../golda-radar-cron.js')];
    const { handler } = require('../../golda-radar-cron.js');
    const r = await handler({}, {});
    assert.equal(r.statusCode, 200);
    assert.deepEqual(calls.map((c) => [c.url.replace(/^.*\/functions\//, ''), c.body]), [
      ['golda-radar-background', { reason: 'cron' }],
      ['golda-radar-background', { reason: 'cron', task: 'media' }],
    ]);
    assert.notEqual(calls[0].nonce, calls[1].nonce, 'each kick has its own single-use nonce');
    // A failed second kick does not change the first one's answer.
    let n = 0;
    global.fetch = async () => { n += 1; if (n === 2) throw new Error('down'); return { status: 202 }; };
    const err = console.error;
    console.error = () => {};
    try { assert.equal((await handler({}, {})).statusCode, 200); } finally { console.error = err; }
  } finally {
    global.fetch = realFetch;
    DB = null;
  }
});
