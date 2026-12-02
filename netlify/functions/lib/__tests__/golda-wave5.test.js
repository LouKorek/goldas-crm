// Wave 5's scaffold (plan 3.1): the shared contracts the four packages fill
// (development plan, injuries, prospect ranking, commission forecast).
// The four modules are registered and hidden by their own flags; the stubs
// answer empty and write nothing; golda-feed routes the two new kinds; the
// owner's hourly chain asks for one injury-hint card right after the mail-offer
// card; the generic Golda tools never write the new fields and never show the
// commission terms to a role without 'money'; the three new alert types have
// their labels, order and once-per-event keys; the schemas know the new shapes.
// The checks that depend on a flag have an off branch (the scaffold) and an on
// branch (the merge, which switched all four on). All people, clubs and deals are invented.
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
const devplan = require('../golda-devplan.js');
const injuries = require('../golda-injuries.js');
const prospects = require('../golda-prospects.js');
const forecast = require('../golda-forecast.js');
const offers = require('../golda-offers.js');
const { createTools } = require('../wa-agent.js');
const { dedupeKey } = require('../alert-keys.js');
const { buildBriefing } = require('../golda-briefing.js');
const feed = require('../../golda-feed.js');
const { run: hourlyRun } = require(path.join(__dirname, '..', '..', 'golda-briefing.js'))._internal;

const WRITER = { name: 'Test Writer', role: 'admin', email: 'writer@test.example' };
const MODS = [
  [devplan, 'PLAN_READY', []],
  [injuries, 'INJURIES_READY', ['hintsFor', 'hintCard', 'http']],
  [prospects, 'RANK_READY', []],
  [forecast, 'FORECAST_READY', ['forecastFor', 'http']],
];

// ── the registry and the stubs ──

test('the four wave 5 modules are registered with the registry shape and their own flags', () => {
  for (const [m, flag, extra] of MODS) {
    assert.ok(work.MODULES.includes(m), flag);
    assert.equal(typeof m[flag], 'boolean', flag);
    for (const k of ['TOOL_DEFS', 'READ', 'ACTIONS', 'tools', 'section', ...extra]) assert.ok(k in m, `${flag}: ${k}`);
    if (m[flag]) {
      // Switched on by the merge: the tools reach the model, each with an implementation; a player's own Golda never hears of them.
      const names = m.TOOL_DEFS.map((d) => d.name);
      assert.ok(names.length > 0, `${flag} on: its tools reach the model`);
      assert.deepEqual(Object.keys(m.tools({ db: fakeDb(), role: 'admin', state: { pending: {} }, identity: WRITER, turnId: 1 })).sort(), [...names].sort(), flag);
      for (const n of m.READ) assert.ok(names.includes(n), `${flag}: ${n}`);
      for (const n of Object.keys(m.ACTIONS)) assert.ok(names.includes(n), `${flag}: ${n}`);
      for (const ch of ['whatsapp', 'app']) {
        assert.notEqual(m.section('admin', ch), '', `${flag}: an admin hears of it`);
        assert.equal(m.section('player', ch), '', `${flag}: a player never does`);
      }
      continue;
    }
    assert.deepEqual(m.TOOL_DEFS, [], `${flag} off: no definition reaches the model`);
    assert.deepEqual(m.READ, []);
    assert.deepEqual(m.ACTIONS, {});
    assert.deepEqual(m.tools({ db: fakeDb(), role: 'admin', state: { pending: {} }, identity: WRITER, turnId: 1 }), {});
    for (const ch of ['whatsapp', 'app']) assert.equal(m.section('admin', ch), '');
  }
});

test('the stubs (off) and the packages (on) answer empty on an empty world and write or send nothing', async () => {
  const db = fakeDb({ players: { p1: { fullName: 'Amir Fiktivi', stage: 'represented' } } });
  const send = async () => assert.fail('nothing is sent');
  if (!injuries.INJURIES_READY) {
    assert.deepEqual(await injuries.hintCard(db, OWNER, new Date(), { hour: 14, send, job: { note() {} } }), {});
    assert.deepEqual(await injuries.hintsFor(db, { now: new Date() }), []);
    assert.equal((await injuries.http({ httpMethod: 'GET', queryStringParameters: { kind: 'injuries' } }, {})).statusCode, 404);
  }
  if (!forecast.FORECAST_READY) {
    assert.deepEqual(await forecast.forecastFor(db, { months: 12, now: new Date() }), { rows: [], byMonth: [], byQuarter: [], totals: [], undated: [], noFigure: [] });
    assert.equal((await forecast.http({ httpMethod: 'GET', queryStringParameters: { kind: 'forecast' } }, {})).statusCode, 404);
  }
  if (injuries.INJURIES_READY) {
    // Switched on: no media and no matches give no hint and no card; the feed reads for any signed-in role.
    assert.deepEqual(await injuries.hintsFor(db, { now: new Date() }), []);
    const card = await injuries.hintCard(db, OWNER, new Date('2026-11-25T12:30:00Z'), { hour: 14, send, job: { note() {} } });
    assert.ok(!card.sent && !card.failed, 'nothing to propose: the hour stays free');
    for (const role of ['admin', 'manager', 'viewer']) {
      const r = await injuries.http({ httpMethod: 'GET', queryStringParameters: { kind: 'injuries' } }, { auth: { user: { email: `${role}@test.example`, role } }, db });
      assert.equal(r.statusCode, 200, role);
      assert.deepEqual(JSON.parse(r.body), { hints: [], canEdit: role !== 'viewer' }, role);
    }
    assert.equal((await injuries.http({ httpMethod: 'GET' }, { auth: { user: { email: 'p@test.example', role: 'player' } }, db })).statusCode, 403, 'never a player');
  }
  if (forecast.FORECAST_READY) {
    // Switched on: money only; no deals give an empty forecast.
    for (const role of ['manager', 'viewer', 'player']) {
      assert.equal((await forecast.http({ httpMethod: 'GET', queryStringParameters: { kind: 'forecast' } }, { auth: { user: { email: `${role}@test.example`, role } }, db })).statusCode, 403, role);
    }
    const r = await forecast.http({ httpMethod: 'GET', queryStringParameters: { kind: 'forecast', months: '12' } }, { auth: { user: { email: 'admin@test.example', role: 'admin' } }, db });
    assert.equal(r.statusCode, 200);
    const body = JSON.parse(r.body);
    for (const k of ['rows', 'byMonth', 'byQuarter', 'totals', 'undated', 'noFigure']) assert.deepEqual(body[k], [], k);
  }
  assert.deepEqual(db.all('app_meta'), [], 'no hint state is written');
  assert.deepEqual(db.all('audit'), []);
});

test('golda-feed routes the two new kinds to their libs; an unknown kind is 400', async () => {
  const seen = [];
  const libs = {
    injuries: { http: async (e) => { seen.push(['injuries', e.httpMethod]); return { statusCode: 200, body: '{}' }; } },
    forecast: { http: async (e) => { seen.push(['forecast', e.httpMethod]); return { statusCode: 200, body: '{}' }; } },
  };
  await feed._handle({ httpMethod: 'GET', queryStringParameters: { kind: 'injuries', playerId: 'p1' } }, {}, libs);
  await feed._handle({ httpMethod: 'POST', queryStringParameters: {}, body: JSON.stringify({ kind: 'forecast', dealId: 'd1', terms: null }) }, {}, libs);
  assert.deepEqual(seen, [['injuries', 'GET'], ['forecast', 'POST']]);
  assert.equal((await feed._handle({ httpMethod: 'GET', queryStringParameters: { kind: 'nope' } }, {}, libs)).statusCode, 400);
  // The real router knows both kinds (they answer 404 while their package is a stub).
  for (const kind of ['injuries', 'forecast']) {
    const r = await feed._handle({ httpMethod: 'GET', queryStringParameters: { kind } }, {});
    assert.notEqual(r.statusCode, 400, kind);
  }
});

// ── the generic tools: the new fields have their own tools ──

const clock = { n: 1764000000000 };
const admin = { firestore: { FieldValue: { serverTimestamp: () => ++clock.n, delete: () => undefined, arrayUnion: (...a) => a, increment: (n) => n } } };
const TERMS = { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', years: 1, note: '', by: 'writer@test.example', at: '2026-11-20' };
const world = () => fakeDb({
  players: { p1: { fullName: 'Amir Fiktivi', name: 'Amir Fiktivi', gender: 'Men', stage: 'represented', category: 'men' } },
  deals: { d1: { playerId: 'p1', playerName: 'Amir Fiktivi', category: 'men', clubName: 'FC Imaginary', stage: 'Negotiation', commission: '10% of salary', commissionTerms: TERMS, payments: [] } },
});
const toolsAs = (db, role) => createTools({ db, admin, identity: { email: `${role}@test.example`, name: role, role }, media: null, session: {}, assistantName: 'גולדה', channel: 'whatsapp' });

test('the generic update refuses devPlan, injuries and commissionTerms and names the right tool', async () => {
  const db = world();
  const t = toolsAs(db, 'admin');
  await assert.rejects(t.run('update', { collection: 'players', id: 'p1', data: { devPlan: { status: 'active', goals: [] } } }), /devplan_review/);
  await assert.rejects(t.run('update', { collection: 'players', id: 'p1', data: { 'injuries.0': { status: 'returned' } } }), /injury_review/);
  await assert.rejects(t.run('update', { collection: 'deals', id: 'd1', data: { commissionTerms: { ...TERMS, percent: 12 } } }), /commission_review/);
  assert.equal(db.read('players', 'p1').devPlan, undefined);
  assert.equal(db.read('deals', 'd1').commissionTerms.percent, 10, 'nothing written');
});

test('the generic create drops the three fields', async () => {
  const db = world();
  const t = toolsAs(db, 'admin');
  const out = await t.run('create', { collection: 'players', data: { fullName: 'Noam Barzilai', gender: 'Men', devPlan: { status: 'active' }, injuries: [{ id: 'i1' }], commissionTerms: TERMS } });
  const p = db.read('players', out.id);
  assert.equal(p.fullName, 'Noam Barzilai');
  for (const f of ['devPlan', 'injuries', 'commissionTerms']) assert.equal(p[f], undefined, f);
});

test('a deal read by a role without money comes without its commission terms', async () => {
  const db = world();
  for (const role of ['manager', 'viewer']) {
    const t = toolsAs(db, role);
    const one = await t.run('get', { collection: 'deals', id: 'd1' });
    assert.equal(one.commissionTerms, undefined, role);
    assert.equal(one.payments, undefined, role);
    const out = await t.run('list', { collection: 'deals', fields: ['*'] });
    assert.ok(out.rows.length && out.rows.every((r) => r.commissionTerms === undefined && r.payments === undefined), role);
  }
  const mine = await toolsAs(db, 'admin').run('get', { collection: 'deals', id: 'd1' });
  assert.deepEqual(mine.commissionTerms, TERMS, 'an admin sees them');
});

// ── the alerts: three new types ──

const ALERT = (type, record, dueDate) => ({ type, severity: 'warning', days: -3, dueDate, overdue: true, subject: { kind: 'player', id: 'p1', name: 'Amir Fiktivi' }, proof: { he: 'עובדה', en: 'fact' }, record });

test('the engine lists the three new types; the stubs add no alert', () => {
  const r = domain.computeAlerts({ players: [{ id: 'p1', fullName: 'Amir Fiktivi', stage: 'represented' }], now: new Date('2026-11-25T10:00:00Z') });
  for (const k of ['injury_return', 'injury_repeat', 'plan_review']) assert.ok(Array.isArray(r.byType[k]), k);
  assert.equal(domain.alertPath(ALERT('injury_return', {}, '2026-11-20')), '/players/p1');
});

test('each new alert is mailed once per event', () => {
  const s = domain.mergeSettings();
  const today = '2026-11-25';
  assert.equal(dedupeKey(ALERT('injury_return', { injuryId: 'i1' }, '2026-11-20'), s, today), 'injury_return|p1|i1|2026-11-20');
  assert.notEqual(dedupeKey(ALERT('injury_return', { injuryId: 'i1' }, '2026-12-01'), s, today), dedupeKey(ALERT('injury_return', { injuryId: 'i1' }, '2026-11-20'), s, today), 'a new expected date starts over');
  assert.equal(dedupeKey(ALERT('injury_repeat', { injuryId: 'i2' }, null), s, today), 'injury_repeat|p1|i2');
  assert.equal(dedupeKey(ALERT('plan_review', { reason: 'review' }, '2026-11-22'), s, today), 'plan_review|p1|review||2026-11-22');
  assert.equal(dedupeKey(ALERT('plan_review', { reason: 'goal', goalId: 'g1' }, '2026-11-01'), s, today), 'plan_review|p1|goal|g1|2026-11-01');
  assert.equal(dedupeKey(ALERT('plan_review', { reason: 'review' }, '2026-11-22'), s, '2026-11-26'), 'plan_review|p1|review||2026-11-22', 'the same event the next day');
});

test('the briefing has a section for each new type, in its order', () => {
  const text = buildBriefing({ name: 'לו', alerts: [ALERT('plan_review', { reason: 'review' }, '2026-11-22'), ALERT('injury_repeat', { injuryId: 'i2' }, null), ALERT('injury_return', { injuryId: 'i1' }, '2026-11-20')], now: new Date('2026-11-25T08:00:00Z') });
  assert.match(text, /דורש פעולה \(3\)/);
  assert.match(text, /_פציעות: מועד החזרה עבר_[\s\S]*_פציעות חוזרות_[\s\S]*_תוכניות פיתוח לסקירה_/);
});

// ── the schemas ──

test('the schemas take the new shapes and refuse a bad value', () => {
  const base = { name: 'X', stage: 'represented', category: 'men' };
  const plan = { status: 'active', reviewEveryDays: 30, nextReview: '2026-12-25', goals: [{ id: 'g1', area: 'technical', title: 'Left foot', targetDate: '2027-03-01', status: 'open', progress: 25 }], notes: [] };
  assert.ok(domain.playerSchema.safeParse({ ...base, devPlan: plan }).success);
  assert.ok(!domain.playerSchema.safeParse({ ...base, devPlan: { ...plan, goals: [{ ...plan.goals[0], area: 'luck' }] } }).success);
  assert.ok(!domain.playerSchema.safeParse({ ...base, devPlan: { ...plan, goals: [{ ...plan.goals[0], progress: 30 }] } }).success);
  const inj = { id: 'i1', type: 'muscle', bodyPart: 'hamstring', date: '2026-11-20', status: 'out', source: 'team', note: '' };
  assert.ok(domain.playerSchema.safeParse({ ...base, injuries: [inj] }).success);
  assert.ok(!domain.playerSchema.safeParse({ ...base, injuries: [{ ...inj, bodyPart: 'elbow' }] }).success);
  const deal = { playerId: 'p', playerName: 'X', category: 'men', clubName: 'C', stage: 'Negotiation' };
  assert.ok(domain.dealSchema.safeParse({ ...deal, commissionTerms: TERMS }).success);
  assert.ok(domain.dealSchema.safeParse({ ...deal, commissionTerms: null }).success, 'null clears');
  assert.ok(!domain.dealSchema.safeParse({ ...deal, commissionTerms: { ...TERMS, currency: 'BTC' } }).success);
  assert.ok(!domain.dealSchema.safeParse({ ...deal, commissionTerms: { ...TERMS, percent: 60 } }).success);
});

// ── the owner's hourly chain (golda-briefing.js), as in golda-wave4.test.js ──

const approved = { templates: { golda_digest: { accounts: { 1: { status: 'APPROVED' } } }, golda_update: { accounts: { 1: { status: 'APPROVED' } } } } };
const TODAY = '2026-11-25';
const at = (hhmm) => new Date(`${TODAY}T${String(Number(hhmm.slice(0, 2)) - 2).padStart(2, '0')}:${hhmm.slice(3)}:00Z`);   // Israel is UTC+2 in November
const PLAYER = { fullName: 'Amir Fiktivi', gender: 'Men', currentClub: 'FC Imaginary', contractStatus: 'Under Contract', contractEnd: '2028-06-30', reprEnd: '2028-06-30', passportExpiry: '2031-01-01',
  primaryPosition: 'CM', secondaryPositions: [], dob: '2004-05-01', foot: '', nationalities: ['Israel'] };
const seed = () => fakeDb({
  app_users: { a: OWNER, b: MANAGER }, players: { p1: PLAYER },
  backups: { b1: { status: 'ok', verified: true, startedAt: at('03:30').getTime() } },
  app_meta: { whatsapp: approved, goldaSent: { briefings: { [OWNER.email]: TODAY, [MANAGER.email]: TODAY }, eventsAt: at('13:30').getTime() } },
});
const template = Object.assign(async ({ fallbackText }) => ({ text: fallbackText, ai: false, reason: 'test' }), { recap: async ({ fallbackText }) => ({ text: fallbackText, ai: false, reason: 'test' }) });
async function hour(when) {
  const out = [];
  const notes = [];
  const send = async (u, body, kind, buttons = []) => { out.push({ to: u.email, kind, body, buttons }); return { state: 'sent' }; };
  const r = await hourlyRun({ note: (s) => notes.push(s) }, at(when), { send, write: template, site: fakeSite() });
  return { out, notes, r };
}
const patch = async (obj, values, body) => {
  const was = Object.fromEntries(Object.keys(values).map((k) => [k, obj[k]]));
  Object.assign(obj, values);
  try { return await body(); } finally { Object.assign(obj, was); }
};

test('the owner chain: the injury hint comes right after the mail-offer card and takes the hour when it speaks', async () => {
  DB = seed();
  const plain = await hour('14:30');
  assert.deepEqual(plain.out.filter((m) => m.to === OWNER.email).map((m) => m.kind), ['question'], 'with the stubs, as before: the daily question');

  DB = seed();
  const order = [];
  await patch(offers, { offerCard: async () => { order.push('offer'); return {}; } },
    () => patch(injuries, { hintCard: async () => { order.push('hint'); return {}; } }, () => hour('14:30')));
  assert.deepEqual(order, ['offer', 'hint']);

  DB = seed();
  const sent = await patch(injuries, { hintCard: async (db, owner, now, { send }) => { await send(owner, 'card', 'injury-hint'); return { sent: 1 }; } }, () => hour('14:30'));
  assert.deepEqual(sent.out.map((m) => m.kind), ['injury-hint'], 'the hint, nothing else that hour');
  assert.equal(sent.r.sent, 1);

  // Only a real send takes the hour: the card saves its state before it sends, so a throw (or a failed send)
  // never silences the rest of the owner's chain.
  DB = seed();
  const broken = await patch(injuries, { hintCard: async () => { throw Object.assign(new Error('x'), { code: 'boom' }); } }, () => hour('14:30'));
  assert.deepEqual(broken.out.filter((m) => m.to === OWNER.email).map((m) => m.kind), ['question'], 'a throw is noted, and the rest of the chain goes on');
  assert.ok(broken.notes.includes('injury hint failed (boom)'));
  DB = seed();
  const failed = await patch(injuries, { hintCard: async () => ({ failed: true }) }, () => hour('14:30'));
  assert.deepEqual(failed.out.filter((m) => m.to === OWNER.email).map((m) => m.kind), ['question'], 'a failed send is not a send');

  DB = seed();
  let asked = false;
  await patch(offers, { offerCard: async (db, owner, now, { send }) => { await send(owner, 'card', 'mail-offer'); return { sent: 1 }; } },
    () => patch(injuries, { hintCard: async () => { asked = true; return {}; } }, () => hour('14:30')));
  assert.equal(asked, false, 'after a mail-offer card the hint waits for another hour');
});
