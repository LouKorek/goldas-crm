// Golda's deal desk (package D of the FIFA wave): deal_simulate and
// transfer_checklist, the closing-window list and the findings at 7, 3 and 1
// days. Packages A and B are injected as fakes (their engines arrive at the
// merge); every expected figure is arithmetic on the fakes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const desk = require('../golda-deal-desk.js');
const { DISCLAIMER } = require('../regulations.js');
const { can } = require('@goldas/domain');

const DAY_MS = 86400000;
const day = (s) => Date.parse(`${s}T00:00:00Z`) / DAY_MS;

// Israel, winter 2027 (plan 6.4): FIFA 11.01 to 10.02, a non-official site 10.01 to 11.02; the countdown uses 10.02.
const ISR = {
  code: 'ISR', name: 'Israel', confederation: 'UEFA', countries: ['Israel'],
  periods: [{ id: 'men-2027-01', category: 'men', claims: [
    { source: 'fifa_tool', opens: '2027-01-11', closes: '2027-02-10', readOn: '2026-12-02', by: 'seed' },
    { source: 'unofficial', opens: '2027-01-10', closes: '2027-02-11', readOn: '2026-12-02', by: 'seed' },
  ] }],
};
const fakeStatus = (associations, q) => {
  const a = associations.find((x) => x.code === q.association);
  const base = { sources: [], notes: [], assumptions: [], association: q.association || null, category: q.category };
  if (!a) return { ...base, state: 'unknown', period: null, effective: null, daysLeft: null, daysToOpen: null, countdown: null };
  const p = a.periods[0];
  const effective = { opens: '2027-01-11', closes: '2027-02-10', closesAt: '', conflict: true, used: p.claims[0], claims: p.claims };
  const countdown = { opens: '2027-01-11', closes: '2027-02-10' };
  if (q.today >= countdown.opens && q.today <= countdown.closes) return { ...base, state: 'open', period: p, effective, daysLeft: day(countdown.closes) - day(q.today), daysToOpen: null, countdown };
  if (q.today < countdown.opens) return { ...base, state: 'closed', period: p, effective, daysLeft: null, daysToOpen: day(countdown.opens) - day(q.today), countdown };
  return { ...base, state: 'after', period: p, effective, daysLeft: null, daysToOpen: null, countdown };
};
const TC = { II: 189836.07, III: 40000, IV: 0 };
const fakeTc = (input) => {
  const cat = input.move.newClub.category;
  const due = cat !== 'IV';
  return { applicable: true, due, reason: due ? null : 'Annexe 4 art. 2(2)(b)', currency: 'EUR', lines: [], total: due ? TC[cat] : null, payBy: null, errors: [], sources: [], notes: [], assumptions: [] };
};
const fakeSol = (input) => ({
  applicable: true, reason: null, currency: input.compensation.currency, base: input.compensation.amount, pot: input.compensation.amount * 0.05,
  lines: [], unallocated: 0, instalments: [], errors: [], sources: [], notes: [], assumptions: [],
});
const DEPS = { periodStatus: fakeStatus, trainingCompensation: fakeTc, solidarityContribution: fakeSol };

const seed = () => fakeDb({
  fifa_windows: { ISR: { name: ISR.name, confederation: ISR.confederation, countries: ISR.countries, periods: ISR.periods } },
  players: {
    p1: { name: 'Noam Levi', dob: '2006-03-15', gender: 'Men', leagueCountry: 'Germany' },
    p2: { name: 'Young One', dob: '2010-05-01', gender: 'Men', leagueCountry: 'Germany' },
  },
  clubs: { c1: { name: 'Maccabi', country: 'Israel' } },
  deals: {
    d1: { playerId: 'p1', playerName: 'Noam Levi', clubId: 'c1', clubName: 'Maccabi', stage: 'Negotiation' },
    d2: { playerId: 'p2', playerName: 'Young One', clubId: 'c1', clubName: 'Maccabi', stage: 'Negotiation', transferChecklist: { moveType: 'permanent', association: 'ISR' } },
    d3: { playerId: 'p1', playerName: 'Noam Levi', clubId: 'c1', clubName: 'Maccabi', stage: 'Closed Won', closedAt: '2026-11-01', transferChecklist: { association: 'ISR' } },
  },
});
const ctxFor = (db, role, now = '2026-12-02T08:00:00Z') => ({
  db, identity: { email: `${role}@x.com`, name: role }, role, can, channel: 'app', state: {}, deps: DEPS, now,
});
const CAREER = [
  { club: 'Club A', association: 'ISR', from: '2017-09-01', to: '2024-06-30', status: 'amateur' },
  { club: 'Club B', association: 'GER', from: '2024-07-01', status: 'professional', category: 'II' },
];
const SCENARIO = { dealId: 'd1', association: 'ISR', moveType: 'permanent', fee: 1000000, currency: 'EUR', expectedRegistration: '2027-01-20', career: CAREER, commissionPercent: 10, contractMonths: 24, salary: 10000, salaryCurrency: 'EUR' };

test('the module has the registry shape and adds no action guard (reading for every role)', () => {
  assert.deepEqual(desk.TOOL_DEFS.map((t) => t.name), ['deal_simulate', 'transfer_checklist']);
  assert.deepEqual(desk.READ, ['deal_simulate', 'transfer_checklist']);
  assert.deepEqual(desk.ACTIONS, {});
  assert.match(desk.section('admin'), /deal_simulate/);
  assert.match(desk.section('manager'), /admins only/);
});

test('deal_simulate: an Israeli club with no category runs III and IV, and the totals are the sum of the cards', async () => {
  const r = await desk.tools(ctxFor(seed(), 'admin')).deal_simulate(SCENARIO);
  assert.equal(r.saved, false);
  const card = (part) => r.cards.find((c) => c.part === part);
  assert.deepEqual(r.cards.map((c) => c.part), ['window', 'training', 'solidarity', 'totals', 'documents', 'regulations', 'commission']);
  const training = card('training').data;
  assert.equal(training.bothCategories, true);
  assert.deepEqual(training.runs.map((x) => x.category), ['III', 'IV']);
  const totals = card('totals').data;
  assert.equal(totals.buyer[0].total, 1000000 + 40000);
  assert.equal(totals.seller.total, 1000000 - 50000);
  const w = card('window').data;
  assert.equal(w.onExpected.state, 'open');
  assert.equal(w.today.state, 'closed');
  assert.equal(w.today.conflict, true);
  assert.equal(w.today.closes, '2027-02-10');
  assert.ok(r.text.endsWith(DISCLAIMER));
  assert.ok(r.text.includes('הערכה'));
});

test('deal_simulate: the commission card is for admins only', async () => {
  const db = seed();
  const admin = await desk.tools(ctxFor(db, 'admin')).deal_simulate(SCENARIO);
  const manager = await desk.tools(ctxFor(db, 'manager')).deal_simulate(SCENARIO);
  const viewer = await desk.tools(ctxFor(db, 'viewer')).deal_simulate(SCENARIO);
  assert.ok(admin.cards.some((c) => c.part === 'commission'));
  for (const r of [manager, viewer]) {
    assert.ok(!r.cards.some((c) => c.part === 'commission'));
    assert.equal(r.scenario.commission, null);
    assert.ok(r.commission.includes('admins only'));
  }
});

test('deal_simulate: a missing fact is named, never filled', async () => {
  const r = await desk.tools(ctxFor(seed(), 'admin')).deal_simulate({ dealId: 'd1', association: 'ISR' });
  const training = r.cards.find((c) => c.part === 'training');
  assert.equal(training.ready, false);
  assert.ok(training.missing.includes('career'));
  assert.ok(r.text.includes('היסטוריית הרישום'));
  await assert.rejects(desk.tools(ctxFor(seed(), 'admin')).deal_simulate({ dealId: 'nope' }), /deal not found/);
});

test('transfer_checklist: everyone reads; ticking is an edit with an audit line', async () => {
  const db = seed();
  const shown = await desk.tools(ctxFor(db, 'viewer')).transfer_checklist({ dealId: 'd1' });
  assert.equal(shown.saved, false);
  assert.equal(shown.move.international, true);   // Germany to Israel
  assert.equal(shown.association, 'ISR');          // from the club's country, through the windows store
  assert.ok(shown.items.some((i) => i.id === 'itc_request'));
  assert.equal(shown.countdown.state, 'closed');
  assert.equal(shown.countdown.daysToOpen, day('2027-01-11') - day('2026-12-02'));
  assert.ok(shown.text.endsWith(DISCLAIMER));

  await assert.rejects(desk.tools(ctxFor(db, 'viewer')).transfer_checklist({ dealId: 'd1', action: 'tick', item: 'identity' }), /may not change/);
  await assert.rejects(desk.tools(ctxFor(db, 'manager')).transfer_checklist({ dealId: 'd1', action: 'tick', item: 'no_such_item' }), /item is one of/);

  const ticked = await desk.tools(ctxFor(db, 'manager')).transfer_checklist({ dealId: 'd1', action: 'tick', item: 'identity', note: 'passport copy in the file' });
  assert.equal(ticked.saved, true);
  assert.equal(ticked.progress.done, 1);
  const saved = db.read('deals', 'd1').transferChecklist;
  assert.equal(saved.items.identity.done, true);
  assert.equal(saved.items.identity.by, 'manager@x.com');
  const audit = db.all('audit');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].docId, 'd1');
  assert.deepEqual(audit[0].fields, ['transferChecklist']);
  assert.equal(audit[0].via, 'golda');

  await desk.tools(ctxFor(db, 'manager')).transfer_checklist({ dealId: 'd1', action: 'setup', moveType: 'loan', expectedRegistration: '2027-01-20' });
  const after = db.read('deals', 'd1').transferChecklist;
  assert.equal(after.moveType, 'loan');
  assert.equal(after.items.identity.done, true);   // setting up keeps the ticks
  await assert.rejects(desk.tools(ctxFor(db, 'manager')).transfer_checklist({ dealId: 'd1', action: 'setup', expectedRegistration: '20.1.2027' }), /YYYY-MM-DD/);
});

test('transfer_checklist: a player under 18 gets the minor items (RSTP art. 19)', async () => {
  const r = await desk.tools(ctxFor(seed(), 'viewer')).transfer_checklist({ dealId: 'd2' });
  assert.ok(r.items.some((i) => i.id === 'minor_application'));
  assert.equal(r.items.find((i) => i.id === 'minor_application').source.status, 'verified');
});

test('openChecklistDeals lists the open deals of one association that still have open items', () => {
  const db = seed();
  const data = { deals: db.all('deals'), players: db.all('players'), clubs: db.all('clubs'), associations: [ISR], today: '2027-02-03' };
  const list = desk.openChecklistDeals(data, 'ISR');
  assert.deepEqual(list.map((x) => x.dealId), ['d2']);   // d1 has no checklist saved; d3 is closed
  assert.ok(list[0].open > 0);
  assert.deepEqual(desk.openChecklistDeals(data, 'GER'), []);
});

test('checklistFindings: a finding at 7, 3 and 1 days before closing, once per deal and mark', async () => {
  const db = seed();
  const at = (d) => new Date(`${d}T05:00:00Z`);
  assert.deepEqual(await desk.checklistFindings(db, at('2027-02-02'), DEPS), { checked: 1, added: 0 });   // 8 days: no mark
  assert.deepEqual(await desk.checklistFindings(db, at('2027-02-03'), DEPS), { checked: 1, added: 1 });   // 7 days
  assert.deepEqual(await desk.checklistFindings(db, at('2027-02-03'), DEPS), { checked: 1, added: 0 });   // the same day again
  assert.deepEqual(await desk.checklistFindings(db, at('2027-02-07'), DEPS), { checked: 1, added: 1 });   // 3 days
  assert.deepEqual(await desk.checklistFindings(db, at('2027-02-09'), DEPS), { checked: 1, added: 1 });   // 1 day
  const findings = db.all('fifa_findings');
  assert.equal(findings.length, 3);
  assert.deepEqual(findings.map((f) => f.severity).sort(), ['critical', 'warning', 'warning']);
  assert.ok(findings.every((f) => f.detail.includes('cautious date')));
});
