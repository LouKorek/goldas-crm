// Wave 4 end to end, with the three packages switched on: a club's mail comes
// in through the real Gmail sync and gets its offer field, our player is in the
// media, a meeting with the club's director is an hour away. Then the morning
// briefing, the meeting brief (the automatic one and the tool), the owner's
// hourly card and the app's golda-feed all read the real libs, and the money
// rule holds everywhere: an admin sees the offer and the deal's mail, a manager
// and a viewer never do. All people, clubs, mail and pages are invented.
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

const work = require('../golda-work.js');
const offers = require('../golda-offers.js');
const media = require('../golda-media.js');
const brief = require('../golda-meeting-brief.js');
const store = require('../mail-store.js');
const gmailAuth = require('../gmail-auth.js');
const feed = require('../../golda-feed.js');
const { run: hourlyRun } = require(path.join(__dirname, '..', '..', 'golda-briefing.js'))._internal;

// Wednesday 25/11/2026; Israel is UTC+2 in November.
const TODAY = '2026-11-25';
const at = (hhmm) => new Date(`${TODAY}T${String(Number(hhmm.slice(0, 2)) - 2).padStart(2, '0')}:${hhmm.slice(3)}:00Z`);
const VIEWER = { email: 'shani@x.com', name: 'שני', role: 'viewer' };
const OWN = 'office@agency.example';
const SUBJECT = 'Offer for Amir Fiktivi';
const BODY = 'Dear Lou, FC Imaginary would like to make an official offer for Amir Fiktivi: a permanent transfer, transfer fee €300,000, salary €8,000 a month. Best, Tal Imagin';

// ── the invented agency ──

const ENV = { YT_CLIENT_ID: '123-abc.apps.googleusercontent.com', YT_CLIENT_SECRET: 'client-secret-value', URL: 'https://goldas-crm.netlify.app' };
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
function gmsg(id, { from, subject, body, when }) {
  return { id, threadId: `t-${id}`, internalDate: String(when.getTime()), snippet: body.slice(0, 40),
    payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: from }, { name: 'To', value: OWN }, { name: 'Subject', value: subject }],
      parts: [{ mimeType: 'text/plain', filename: '', body: { data: b64(body) } }] } };
}
const MAILBOX = [
  gmsg('g1', { from: 'Tal Imagin <tal@fc-imaginary.example>', subject: SUBJECT, body: BODY, when: at('07:00') }),
  gmsg('g2', { from: 'Tal Imagin <tal@fc-imaginary.example>', subject: 'Training ground directions', body: 'Hi Lou, the training ground is behind the main stand. Tal', when: at('06:00') }),
];
function fakeGoogle(mailbox) {
  return async (url) => {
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
    if (one) { const m = mailbox.find((x) => x.id === decodeURIComponent(one[1])); return m ? res(200, m) : res(404, {}); }
    return res(404, {});
  };
}

const PLAYER = { fullName: 'Amir Fiktivi', stage: 'represented', gender: 'Men', currentClub: 'Hapoel Imaginary', contractStatus: 'Under Contract', contractEnd: '2028-06-30', reprEnd: '2028-06-30',
  passportExpiry: '2031-01-01', primaryPosition: 'ST', secondaryPositions: [], dob: '2001-04-02', foot: 'Right', nationalities: ['Israel'] };
const row = (playerId, url, more) => [media._internal.mediaKey(playerId, url), { key: media._internal.mediaKey(playerId, url), playerId, playerName: 'Amir Fiktivi', url,
  host: new URL(url).hostname, lang: 'he', summary: '', hidden: false, hiddenBy: null, hiddenAt: null, ...more }];
const MENTIONS = Object.fromEntries([
  row('p1', 'https://news.example/fiktivi-double', { title: 'פיקטיבי כבש צמד בניצחון על מכבי דמיונית', date: '2026-11-24', kind: 'match', tone: 'good', foundAt: at('05:00').getTime() }),
  row('p1', 'https://gossip.example/fiktivi-cyprus', { title: 'קבוצה מקפריסין מתעניינת בפיקטיבי', date: '2026-11-24', kind: 'rumour', tone: 'neutral', foundAt: at('05:10').getTime() }),
  row('p1', 'https://namesake.example/x', { title: 'Other Amir signs abroad', date: '2026-11-24', kind: 'transfer', tone: 'neutral', foundAt: at('05:20').getTime(), hidden: true, hiddenBy: 'dani@x.com' }),
]);

function world() {
  return fakeDb({
    app_users: { a: OWNER, b: MANAGER, c: VIEWER },
    players: { p1: PLAYER },
    clubs: { fci: { name: 'FC Imaginary', key: 'fc imaginary', emailDomain: 'fc-imaginary.example' }, hi: { name: 'Hapoel Imaginary', key: 'hapoel imaginary' } },
    contacts: { k1: { contactName: 'Tal Imagin', contactRole: 'Sporting Director', clubName: 'FC Imaginary', clubId: 'fci', contactEmail: 'tal@fc-imaginary.example', touches: [] } },
    deals: { d1: { playerId: 'p1', playerName: 'Amir Fiktivi', clubName: 'FC Imaginary', clubId: 'fci', stage: 'Negotiation', transferFee: '€250,000', commission: '10%',
      enteredStageAt: '2026-11-23T10:00:00Z', history: [] } },
    meetings: { m1: { title: 'FC Imaginary – Tal', date: TODAY, time: '11:00', endTime: '12:00', guests: ['tal@fc-imaginary.example'], linkedPlayers: ['p1'], owner: OWNER.email } },
    player_media: MENTIONS,
    backups: { b1: { status: 'ok', verified: true, startedAt: at('03:30').getTime() } },
    app_meta: {
      whatsapp: { templates: { golda_digest: { accounts: { 1: { status: 'APPROVED' } } }, golda_update: { accounts: { 1: { status: 'APPROVED' } } } } },
      goldaSent: { briefings: {}, eventsAt: at('05:00').getTime() },
      goldaMedia: { lastRunDay: TODAY, lastRunAt: at('05:20').getTime(), scanned: { p1: at('05:20').getTime() }, lockUntil: 0 },
      gmail: { connected: true, address: OWN },
    },
    app_secrets: { gmail: { refreshToken: require('../seal.js').seal('refresh-1') } },
  });
}

const template = Object.assign(async ({ fallbackText }) => ({ text: fallbackText, ai: false, reason: 'test' }), { recap: async ({ fallbackText }) => ({ text: fallbackText, ai: false, reason: 'test' }) });
async function hour(when, { write = template } = {}) {
  const out = [];
  const notes = [];
  const send = async (u, body, kind, buttons = [], ref = null, preview = '', opts = {}) => { out.push({ to: u.email, kind, body, buttons, ref, expiresAt: opts.expiresAt }); return { state: 'sent' }; };
  const r = await hourlyRun({ note: (s) => notes.push(s) }, at(when), { send, write, site: fakeSite() });
  return { out, notes, r };
}
const MONEY = /€|\d{3},\d{3}|10%|transferFee|commission|salary/;

test('wave 4 end to end: the sync, the briefing, the meeting brief, the owner card and the app, with the money rule', async (t) => {
  DB = world();
  const db = DB;

  // 1. The real Gmail sync keeps the club's mail and the real signalFor marks the offer: words and ids, never the text.
  gmailAuth._resetCacheForTests();
  await store.syncMailbox(db, { fetchImpl: fakeGoogle(MAILBOX), now: at('07:10').getTime(), env: ENV });
  const g1 = db.read('mail_messages', 'g1');
  assert.deepEqual(g1.dealIds, ['d1'], 'the offer mail sits on the open deal');
  assert.deepEqual([g1.offer.state, g1.offer.playerIds, g1.offer.clubId, g1.offer.contactIds], ['new', ['p1'], 'fci', ['k1']]);
  assert.ok(g1.offer.score >= 3);
  assert.equal(JSON.stringify(db.all('mail_messages')).includes('€300,000'), false, 'the body is never kept');
  const g2 = db.read('mail_messages', 'g2');
  assert.deepEqual([g2.dealIds, g2.offer], [[], undefined], 'the other mail is not an offer and on no deal');

  // 2. The morning briefing (07:30): every recipient hears the media (bad news and rumours first, the hidden page never);
  //    only the admin hears of the offer.
  const seen = [];
  const write = Object.assign(async (opts) => { seen.push(opts); return { text: opts.fallbackText, ai: false, reason: 'test' }; }, { recap: template.recap });
  await hour('07:30', { write });
  const byName = Object.fromEntries(seen.map((o) => [o.name, o]));
  const lou = byName[OWNER.name.split(' ')[0]];
  const dani = byName[MANAGER.name.split(' ')[0]];
  assert.ok(lou && dani, 'the owner and the manager are briefed');
  assert.deepEqual(lou.offers, [{ id: 'g1', club: 'FC Imaginary', players: ['Amir Fiktivi'], subject: SUBJECT, date: TODAY }]);
  assert.match(lou.fallbackText, /\*הצעות ממייל שמחכות לך:\*\n• FC Imaginary · Amir Fiktivi · Offer for Amir Fiktivi · 25\/11/);
  assert.deepEqual(dani.offers, [], 'a manager is never given the offers');
  assert.ok(!dani.fallbackText.includes(SUBJECT) && !/הצעות ממייל/.test(dani.fallbackText));
  for (const o of [lou, dani]) {
    assert.deepEqual(o.media.map((m) => m.kind), ['rumour', 'match'], 'the rumour first');
    assert.match(o.fallbackText, /\*בתקשורת:\*\n• Amir Fiktivi: שמועה: קבוצה מקפריסין מתעניינת בפיקטיבי \(gossip\.example\) https:\/\/gossip\.example\/fiktivi-cyprus/);
    assert.ok(!o.fallbackText.includes('namesake.example'), 'a hidden page is never told');
    assert.doesNotMatch(o.fallbackText, MONEY);
  }

  // 3. The automatic meeting brief (10:00, the meeting at 11:00) goes to the owner, an admin: the guest, the deal's mail, the offer, the media.
  const briefs = [];
  const sendBrief = async (u, body, kind, buttons, ref, preview, opts = {}) => { briefs.push({ to: u.email, body, kind, expiresAt: opts.expiresAt }); return { state: 'sent' }; };
  const ran = await brief.runMeetingBriefs(db, at('10:00'), { send: sendBrief, job: { note() {} } });
  assert.equal(ran.sent, 1);
  assert.equal(briefs[0].to, OWNER.email);
  assert.equal(briefs[0].expiresAt, at('11:00').getTime(), 'never after the meeting starts');
  assert.match(briefs[0].body, /\*עם מי:\*\n• Tal Imagin/);
  assert.match(briefs[0].body, /\*הצעות ממייל שמחכות לך:\*\n• FC Imaginary · Amir Fiktivi · "Offer for Amir Fiktivi"/);
  assert.match(briefs[0].body, /\*בתקשורת:\*[\s\S]*שמועה: קבוצה מקפריסין/);
  assert.ok(!briefs[0].body.includes('namesake.example'));

  // The same brief on request, through the registry, for each role.
  const ask = async (who) => {
    const tools = work.workTools({ db, admin: fsAdmin, role: who.role, identity: who, state: { pending: {} }, turnId: 1, now: at('10:00').getTime() });
    return tools.meeting_brief({ about: 'Tal' });
  };
  const forLou = await ask(OWNER);
  assert.equal(forLou.found, true);
  assert.deepEqual(forLou.offers.map((o) => o.subject), [SUBJECT]);
  assert.equal(forLou.contacts[0].lastMail.subject, SUBJECT, 'an admin sees the deal\'s mail');
  assert.deepEqual(forLou.media.map((m) => [m.kind, m.rumour]).sort(), [['match', false], ['rumour', true]]);
  assert.ok(forLou.media.every((m) => !m.url.includes('namesake')));
  const forDani = await ask(MANAGER);
  assert.equal(forDani.found, true);
  assert.equal('offers' in forDani, false, 'no offers for a manager');
  assert.ok(forDani.missing.includes('deal_mail_and_offers_admin_only'));
  assert.equal(forDani.contacts[0].lastMail.subject, 'Training ground directions', 'the manager sees only mail on no deal');
  assert.ok(!JSON.stringify(forDani).includes(SUBJECT));
  assert.doesNotMatch(JSON.stringify(forDani), MONEY);
  assert.equal(forDani.media.length, 2, 'the media is for everyone on the team');
  const forShani = await ask(VIEWER);
  assert.equal(forShani.found, true);
  assert.ok(forShani.missing.includes('no_mail_for_this_role'));
  assert.ok(!JSON.stringify(forShani).includes(SUBJECT) && !JSON.stringify(forShani).includes('Training ground'), 'a viewer gets no mail at all');
  assert.equal('offers' in forShani, false);
  // The offer tools themselves: offered to the admin only, and refused to anyone else even if called.
  const managerTools = work.workTools({ db, admin: fsAdmin, role: 'manager', identity: MANAGER, state: { pending: {} }, turnId: 1 });
  await assert.rejects(() => managerTools.mail_offers({}), /admin only/);

  // 4. The owner's hourly chain (14:30): the offer card goes out first and alone, with its three buttons and no amount.
  const h = await hour('14:30');
  const card = h.out.filter((m) => m.to === OWNER.email);
  assert.deepEqual(card.map((m) => m.kind), ['mail-offer'], 'the offer first, nothing else that hour');
  assert.deepEqual(card[0].buttons, ['להכין טיוטת עסקה', 'לא הצעה', 'תזכירי בעוד שבוע']);
  assert.deepEqual(card[0].ref, { type: 'offer', id: 'g1' });
  assert.equal(card[0].expiresAt, at('14:30').getTime() + 48 * 3600000);
  assert.match(card[0].body, /Tal Imagin \(FC Imaginary\)[\s\S]*Amir Fiktivi[\s\S]*"Offer for Amir Fiktivi"/);
  assert.doesNotMatch(card[0].body, MONEY);
  assert.ok(!h.out.some((m) => m.to !== OWNER.email && m.kind === 'mail-offer'), 'never to the team');
  assert.equal(db.read('mail_messages', 'g1').offer.state, 'proposed');
  assert.equal(db.read('app_meta', 'goldaOffers').sentToday, 1);

  // 5. The app, through golda-feed: the offers strip for the admin only; the media card for everyone, the hidden page never.
  // The feed reads the clock (Date.now): hold it on the test's day, so the offer is still waiting whatever day the suite runs.
  const realNow = Date.now;
  Date.now = () => at('14:40').getTime();
  t.after(() => { Date.now = realNow; });
  const get = (user, q) => feed._handle({ httpMethod: 'GET', queryStringParameters: q }, { auth: { user } });
  const forAdmin = JSON.parse((await get(OWNER, { kind: 'offers' })).body);
  assert.equal(forAdmin.address, OWN);
  assert.deepEqual(forAdmin.offers.map((o) => [o.id, o.club, o.subject, o.state, o.players[0].name]), [['g1', 'FC Imaginary', SUBJECT, 'proposed', 'Amir Fiktivi']]);
  assert.match(forAdmin.offers[0].gmail, /authuser=office%40agency\.example#all\/t-g1$/);
  for (const who of [MANAGER, VIEWER]) {
    assert.deepEqual(JSON.parse((await get(who, { kind: 'offers' })).body), { offers: [] }, who.role);
    const m = JSON.parse((await get(who, { kind: 'media', playerId: 'p1' })).body);
    assert.deepEqual(m.mentions.map((x) => x.host).sort(), ['gossip.example', 'news.example']);
    assert.ok(!m.mentions.some((x) => x.url.includes('namesake')));
    assert.deepEqual([m.lastRunDay, m.canEdit], [TODAY, who.role === 'manager']);
  }
  const post = (user, body) => feed._handle({ httpMethod: 'POST', body: JSON.stringify(body) }, { auth: { user } });
  assert.equal((await post(MANAGER, { kind: 'offers', id: 'g1', action: 'dismiss' })).statusCode, 403, 'a manager cannot touch an offer');
  const hideId = media._internal.mediaKey('p1', 'https://news.example/fiktivi-double');
  assert.equal((await post(VIEWER, { kind: 'media', id: hideId, action: 'hide' })).statusCode, 403, 'a viewer cannot hide');
  assert.equal((await post(MANAGER, { kind: 'media', id: hideId, action: 'hide' })).statusCode, 200, 'a manager can');
  assert.equal(JSON.parse((await get(VIEWER, { kind: 'media', playerId: 'p1' })).body).mentions.length, 1);
  assert.equal((await post(OWNER, { kind: 'offers', id: 'g1', action: 'dismiss' })).statusCode, 200);
  assert.deepEqual(JSON.parse((await get(OWNER, { kind: 'offers' })).body).offers, []);
  assert.deepEqual(db.all('audit').map((a) => [a.collection, a.via, a.by]), [['player_media', 'app', MANAGER.email], ['mail_messages', 'app', OWNER.email]]);
  DB = null;
});
