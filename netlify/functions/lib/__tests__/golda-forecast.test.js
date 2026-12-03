// Commission forecast (wave 5, package D). Admin only: the three tools refuse
// every other role with no figure; commission_forecast gives the scenarios
// apart per currency and makes one print-ready workbook of three sheets (RTL
// for Hebrew); commission_review arms and writes nothing; commission_save, in
// a later message only, writes the terms and the legacy text in one audited
// write that undo_last takes back; http answers 403 without 'money' and audits
// a POST via 'app'. The module is switched on here with _internal.flags.on
// (FORECAST_READY stays false until the merge). Deals, people and numbers are
// invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { fakeDb } = require('./fake-firestore.js');

// ── stubs, before anything loads them ──
let clock = 1764000000000;
const admin = { firestore: {
  FieldValue: { serverTimestamp: () => ++clock, delete: () => undefined, increment: (n) => n },
  Timestamp: { fromMillis: (ms) => ms, now: () => Date.now() },
} };
let currentDb = null;
const fsPath = require.resolve('../firestore.js');
require.cache[fsPath] = { id: fsPath, filename: fsPath, loaded: true, exports: {
  admin, getDb: () => currentDb, OWNER_EMAIL: 'lou@x.com', isLive: (d) => !(d && d.deletedAt),
} };
const waPath = require.resolve('../wa-api.js');
const realWa = require('../wa-api.js');
require.cache[waPath].exports = { ...realWa, sendText: async () => ['wamid.T'], sendButtons: async () => ['wamid.B'], sendList: async () => ['wamid.L'], markRead: async () => {} };

const forecast = require('../golda-forecast.js');
const domain = require('@goldas/domain');
// The registry with this package only, switched on (as golda-offers.test.js does).
const workPath = require.resolve('../golda-work.js');
require.cache[workPath] = { id: workPath, filename: workPath, loaded: true, exports: {
  WORK_READY: true, WORK_TOOL_DEFS: forecast._internal.DEFS, WORK_READ_TOOLS: [], WORK_TOOL_ACTION: forecast._internal.ACTIONS_ON,
  workTools: (ctx) => forecast.tools(ctx), workSection: (role, channel) => forecast.section(role, channel), MODULES: [forecast],
} };
const { createTools, toolsFor, systemPrompt } = require('../wa-agent.js');

const LOU = { name: 'Lou Test', role: 'admin', email: 'lou@x.com', phone: '972500000001' };
const MAYA = { name: 'Maya Test', role: 'manager', email: 'maya@x.com', phone: '972500000002' };
const VIC = { name: 'Vic Test', role: 'viewer', email: 'vic@x.com', phone: '972500000003' };
// 2 December 2026, noon in Israel: the window of 12 months is 2026-12 … 2027-11.
const NOW = Date.parse('2026-12-02T10:00:00Z');

const on = (v = true) => { forecast._internal.flags.on = v; };

// The fake keeps plain values; the audit rows' time is a number turned back into a Timestamp here.
function timed(db) {
  const wrap = (q) => ({ ...q, where: (...a) => wrap(q.where(...a)), get: async () => {
    const s = await q.get();
    return { docs: s.docs.map((d) => ({ ...d, data: () => { const v = d.data(); return { ...v, at: typeof v.at === 'number' ? { toMillis: () => v.at } : v.at }; } })) };
  } });
  return { ...db, collection: (path) => { const c = db.collection(path); return path === 'audit' ? { ...wrap(c), doc: c.doc, add: c.add } : c; } };
}

const DEALS = () => ({
  // Signed, two unpaid payments in euros.
  d1: { playerId: 'p1', playerName: 'Amir Fiktivi', category: 'men', clubName: 'FC Imaginary', stage: 'Contract Signed', commission: '',
    payments: [
      { id: 'a', label: 'first', amount: 20000, currency: 'EUR', dueDate: '2027-01-15', payer: { kind: 'club', name: 'FC Imaginary' } },
      { id: 'b', label: 'second', amount: 10000, currency: 'EUR', dueDate: '2027-02-15', payer: { kind: 'club', name: 'FC Imaginary' } },
    ] },
  // Likely: 10% of a salary of 60,000 a year, closing in February.
  d2: { playerId: 'p2', playerName: 'Dana Invented', category: 'women', clubName: 'Apollon Invented', stage: 'Negotiation', salary: '60000 per year',
    commissionTerms: { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', years: 1, note: '', expectedClose: '2027-02-10', by: 'lou@x.com', at: '2026-11-20' }, commission: '10%' },
  // Possible: a fixed sum in shekels, no date (75 days from today → February, assumed).
  d3: { playerId: 'p3', playerName: 'Tom Tracking', category: 'men', clubName: 'Hapoel Example', stage: 'Offered to Club',
    commissionTerms: { kind: 'fixed', amount: 30000, currency: 'ILS', years: 1, note: '', by: 'lou@x.com', at: '2026-11-20' }, commission: 'about 30K shekels' },
  // Negotiation with nothing set: no figure.
  d4: { playerId: 'p4', playerName: 'Noa Example', category: 'women', clubName: 'FC Nowhere', stage: 'Negotiation' },
  // Left out: not a forecast stage, and a deleted deal.
  d5: { playerId: 'p5', playerName: 'Ido Example', category: 'men', clubName: 'FC Lost', stage: 'Not Relevant', commission: '€99,999' },
  d6: { playerId: 'p6', playerName: 'Gone Example', category: 'men', clubName: 'FC Gone', stage: 'Negotiation', commission: '€88,888', deletedAt: 5 },
});
const AMOUNTS = ['20000', '20,000', '10000', '30000', '30,000', '6000', '6,000', '60000', 'Amir', 'Dana', 'Tom', 'Noa'];
// The money of d1-d3 is on deal_money/{id} (migration 011); d5 and d6 keep theirs on the deal, as legacy.
const MOVED = ['d1', 'd2', 'd3'];
function world() {
  const all = DEALS();
  const raw = fakeDb({
    deals: Object.fromEntries(Object.entries(all).map(([id, d]) => [id, MOVED.includes(id) ? domain.splitDealMoney(d).rest : d])),
    deal_money: Object.fromEntries(MOVED.map((id) => [id, { dealId: id, ...domain.splitDealMoney(all[id]).money }])),
    app_users: { 'lou@x.com': { role: 'admin', name: 'Lou Test' }, 'maya@x.com': { role: 'manager' }, 'vic@x.com': { role: 'viewer' } },
  });
  return Object.assign(timed(raw), { raw });
}
const ctxOf = (db, identity, { turnId = 1, state = { pending: {}, outFiles: [] }, lang = 'he' } = {}) => ({
  db, admin, identity, role: identity.role, can: domain.can, channel: 'whatsapp', session: {}, state, lang, turnId, now: NOW,
  audit: (entry, batch) => db.collection('audit').add({ ...entry, batch, via: 'golda', actor: 'golda', onBehalfOf: identity.email, at: ++clock, undone: false }),
});
const toolsAt = (db, turn, { identity = LOU, pending } = {}) => createTools({ db, admin, identity, session: { turn, ...(pending ? { pending } : {}) }, assistantName: 'Golda', channel: 'whatsapp' });
const everything = (db) => JSON.stringify([...db.raw.data].filter(([, docs]) => docs.size).map(([path, docs]) => [path, [...docs]]));
const TERMS = { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR' };
const M = (db, id) => db.raw.read('deal_money', id) || {};
const sideOf = (db, row) => db.raw.read('deal_money_audit', row.id) || {};
const noMoneyOnDeal = (db, id) => assert.equal(domain.hasDealMoney(db.raw.read('deals', id)), false, `no money on deals/${id}`);

// ── hidden until the merge ──

test('FORECAST_READY is on (three money tools); with the runtime switch off the module answers as the stub did', async () => {
  assert.equal(forecast.FORECAST_READY, true);
  assert.deepEqual(forecast.TOOL_DEFS.map((d) => d.name), ['commission_forecast', 'commission_review', 'commission_save']);
  assert.deepEqual(forecast.READ, []);
  assert.deepEqual(forecast.ACTIONS, { commission_forecast: 'money', commission_review: 'money', commission_save: 'money' });
  on(false);
  try {
    const db = world();
    assert.deepEqual(forecast.tools(ctxOf(db, LOU)), {});
    assert.equal(forecast.section('admin', 'whatsapp'), '');
    assert.deepEqual(await forecast.forecastFor(db, { months: 12, now: NOW }), domain.emptyForecast());
    assert.equal((await forecast.http({ httpMethod: 'GET', queryStringParameters: { kind: 'forecast' } }, {})).statusCode, 404);
  } finally { on(); }
  assert.deepEqual(forecast._internal.DEFS.map((d) => d.name), ['commission_forecast', 'commission_review', 'commission_save']);
  assert.deepEqual(forecast._internal.ACTIONS_ON, { commission_forecast: 'money', commission_review: 'money', commission_save: 'money' });
});

// ── admin only ──

test('all three tools refuse a manager and a viewer, with no amount, deal or count in the answer', async () => {
  on();
  const db = world();
  const before = everything(db);
  for (const who of [MAYA, VIC, { ...LOU, role: 'player' }]) {
    const t = forecast.tools(ctxOf(db, who));
    for (const [name, input] of [['commission_forecast', { file: true }], ['commission_review', { draft: { dealId: 'd2', terms: TERMS } }], ['commission_save', {}]]) {
      const r = await t[name](input);
      assert.equal(r.refused, true, `${who.role} ${name}`);
      assert.equal(r.code, 'ADMIN_ONLY');
      const text = JSON.stringify(r);
      for (const a of AMOUNTS) assert.ok(!text.includes(a), `${who.role} ${name} leaks ${a}`);
    }
  }
  assert.equal(everything(db), before, 'nothing written');
  // The tools reach the model only for an admin; the prompt says so in one line to anyone else.
  assert.ok(toolsFor('admin', 'whatsapp').some((t) => t.name === 'commission_forecast'));
  for (const r of ['manager', 'viewer']) assert.ok(!toolsFor(r, 'whatsapp').some((t) => /^commission_/.test(t.name)), r);
  assert.match(forecast.section('admin', 'whatsapp'), /commission_forecast/);
  assert.match(forecast.section('manager', 'whatsapp'), /admin only/);
  assert.doesNotMatch(forecast.section('manager', 'whatsapp'), /commission_review/);
  assert.equal(forecast.section('player', 'whatsapp'), '');
  assert.match(systemPrompt('Golda', LOU, null, [], 'whatsapp', [], [], []), /three scenarios apart/);
});

// ── the forecast ──

test('commission_forecast: scenarios apart per currency, sources and assumed dates, no figure listed', async () => {
  on();
  const db = world();
  const t = forecast.tools(ctxOf(db, LOU, { lang: 'en' }));
  const r = await t.commission_forecast({ months: 12, by: 'quarter' });
  assert.deepEqual(r.period, { months: 12, from: '2026-12', to: '2027-11', by: 'quarter' });
  assert.deepEqual(r.totals.map(({ text, ...s }) => s), [
    { currency: 'EUR', signed: 30000, likely: 6000, possible: 0 },
    { currency: 'ILS', signed: 0, likely: 0, possible: 30000 },
  ]);
  assert.equal(r.totals[0].text.signed, '€30,000');
  assert.deepEqual(r.table.map((x) => `${x.quarter} ${x.currency}`), ['2027-Q1 EUR', '2027-Q1 ILS']);
  const by = (id) => r.deals.filter((d) => d.dealId === id);
  assert.deepEqual(by('d1').map((d) => [d.month, d.amount, d.basis]), [['2027-01', 20000, 'payment'], ['2027-02', 10000, 'payment']]);
  assert.deepEqual(by('d2').map((d) => [d.month, d.amount, d.basis, d.dateAssumed]), [['2027-02', 6000, 'terms', false]]);
  assert.deepEqual(by('d3').map((d) => [d.month, d.currency, d.dateAssumed]), [['2027-02', 'ILS', true]]);
  assert.match(by('d3')[0].why, /date assumed: 75 days/);
  assert.deepEqual(r.noFigure, [{ dealId: 'd4', player: 'Noa Example', club: 'FC Nowhere', stage: 'Negotiation', reason: 'no_terms' }]);
  assert.ok(!JSON.stringify(r).includes('99,999') && !JSON.stringify(r).includes('88,888'), 'other stages and deleted deals are left out');
  assert.match(r.note, /never add currencies/);

  const month = await t.commission_forecast({ months: 3, by: 'month' });
  assert.deepEqual(month.table.map((x) => x.month), ['2027-01', '2027-02', '2027-02']);
  const likely = await t.commission_forecast({ scenario: 'likely' });
  assert.deepEqual(likely.totals.map(({ text, ...s }) => s), [{ currency: 'EUR', signed: 0, likely: 6000, possible: 0 }]);
  const one = await t.commission_forecast({ dealId: 'd1' });
  assert.ok(one.deals.every((d) => d.dealId === 'd1'));
  // The Hebrew writer gets the reasons in Hebrew.
  const heb = await forecast.tools(ctxOf(db, LOU)).commission_forecast({});
  assert.match(heb.deals.find((d) => d.dealId === 'd3').why, /תאריך משוער/);
});

const sheetsOf = async (buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb.worksheets;
};

test('file: one print-ready workbook of three sheets, RTL in Hebrew, never more than three files', async () => {
  on();
  const db = world();
  const state = { pending: {}, outFiles: [] };
  const r = await forecast.tools(ctxOf(db, LOU, { state })).commission_forecast({ file: true });
  assert.equal(r.file.made, true);
  assert.equal(state.outFiles.length, 1);
  const f = state.outFiles[0];
  assert.equal(f.mimeType, domain.XLSX_MIME);
  assert.match(f.filename, /\.xlsx$/);
  const he = await sheetsOf(f.buffer);
  assert.deepEqual(he.map((s) => s.name), ['לפי חודש', 'לפי רבעון', 'לפי עסקה']);
  assert.ok(he.every((s) => s.views[0].rightToLeft === true), 'RTL in Hebrew');
  assert.ok(he.every((s) => s.pageSetup.printTitlesRow), 'the header row repeats on every printed page');
  const text = (s) => s.getSheetValues().flat().map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''))).join(' | ');
  assert.match(text(he[2]), /לא הוגדרה עמלה/, 'the no-figure deal is listed with its reason');
  assert.match(text(he[2]), /Noa Example/);
  assert.match(text(he[1]), /סה"כ EUR/, 'one total row per currency');
  assert.match(text(he[1]), /רבעון 1 2027/);

  const en = { pending: {}, outFiles: [] };
  await forecast.tools(ctxOf(db, LOU, { state: en, lang: 'en' })).commission_forecast({ file: true });
  const ens = await sheetsOf(en.outFiles[0].buffer);
  assert.deepEqual(ens.map((s) => s.name), ['By month', 'By quarter', 'By deal']);
  assert.ok(ens.every((s) => !s.views[0].rightToLeft));

  const full = { pending: {}, outFiles: [1, 2, 3].map((i) => ({ filename: `f${i}` })) };
  const no = await forecast.tools(ctxOf(db, LOU, { state: full })).commission_forecast({ file: true });
  assert.equal(no.file.made, false);
  assert.equal(full.outFiles.length, 3);
  assert.ok(no.totals.length, 'the answer still comes');
});

// ── terms: review, then save in a later message ──

test('commission_review arms the draft and writes nothing; a bad draft arms nothing', async () => {
  on();
  const db = world();
  const before = everything(db);
  const state = { pending: {}, outFiles: [] };
  const t = forecast.tools(ctxOf(db, LOU, { state, lang: 'en' }));
  const bad = await t.commission_review({ draft: { dealId: 'd4', terms: { ...TERMS, percent: 60, currency: 'BTC' } } });
  assert.equal(bad.armed, false);
  assert.ok(bad.problems.some((p) => /percent/.test(p)) && bad.problems.some((p) => /currency/.test(p)));
  assert.equal(state.pending.commission, undefined);
  const missing = await t.commission_review({ draft: { dealId: 'nope', terms: TERMS } });
  assert.match(missing.problems[0], /no such deal/);

  const r = await t.commission_review({ draft: { dealId: 'd4', terms: { ...TERMS, expectedClose: '2027-03-01' } } });
  assert.equal(r.armed, true);
  assert.equal(r.display, '10%', 'a percent of the salary is mirrored as the deal room reads it');
  assert.deepEqual(r.noFigure, ['no_salary'], 'no salary on the deal yet: it says so');
  assert.deepEqual(state.pending.commission.draft, { dealId: 'd4', terms: { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', years: 1, note: '', expectedClose: '2027-03-01' } });
  assert.equal(state.pending.commission.armedInTurn, 1);
  assert.equal(everything(db), before, 'nothing written');
  const waiting = await t.commission_review({});
  assert.equal(waiting.pending, true);
  assert.equal(waiting.armedThisMessage, true);

  const pay = await t.commission_review({ draft: { dealId: 'd1', terms: { kind: 'fixed', amount: 5000, currency: 'EUR' } } });
  assert.match(pay.paymentsWin, /scheduled payments/);
});

test('commission_save: refused in the arming message; one write with the legacy text; undo takes it back', async () => {
  on();
  const db = world();
  const t1 = toolsAt(db, 1);
  const r = await t1.run('commission_review', { draft: { dealId: 'd4', terms: TERMS } });
  assert.equal(r.armed, true);
  await assert.rejects(() => t1.run('commission_save', {}), /same message/);
  assert.equal(M(db, 'd4').commissionTerms, undefined);
  const pending = t1.state.pending;

  const t2 = toolsAt(db, 2, { pending });
  const s = await t2.run('commission_save', {});
  assert.equal(s.saved, true);
  assert.equal(t2.state.pending.commission, undefined);
  noMoneyOnDeal(db, 'd4');
  const deal = domain.mergeOneDealMoney(db.raw.read('deals', 'd4'), M(db, 'd4'));
  assert.equal(deal.commissionTerms.percent, 10);
  assert.equal(deal.commissionTerms.base, 'salary');
  assert.equal(deal.commissionTerms.by, 'lou@x.com');
  assert.equal(deal.commission, '10%');
  assert.deepEqual(deal.payments, undefined, 'payments are never written');
  assert.ok(domain.dealSchema.safeParse(deal).success);
  const rows = db.raw.all('audit');
  assert.equal(rows.length, 1);
  // The row names the fields; the values are in its sidecar, read by an admin only.
  assert.deepEqual([rows[0].collection, rows[0].moneyRedacted, rows[0].before, rows[0].after], ['deal_money', true, null, null]);
  assert.deepEqual(rows[0].fields.sort(), ['commission', 'commissionTerms']);
  assert.deepEqual(sideOf(db, rows[0]).before, { commissionTerms: null, commission: null });
  assert.equal(rows[0].via, 'golda');
  assert.equal(rows[0].batch, 'commission_2');

  // A manager reading the deal gets no terms.
  const got = await toolsAt(db, 3, { identity: MAYA }).run('get', { collection: 'deals', id: 'd4' });
  assert.equal(got.commissionTerms, undefined);
  assert.ok((await toolsAt(db, 3).run('get', { collection: 'deals', id: 'd4' })).commissionTerms);

  const u = await toolsAt(db, 3).run('undo_last', {});
  assert.equal(u.undone, 'batch');
  const back = M(db, 'd4');
  assert.equal(back.commissionTerms, undefined);
  assert.equal(back.commission, undefined);
  noMoneyOnDeal(db, 'd4');
});

test('commission_save: an expired draft is dropped; cancel writes nothing; changed terms keep the old ones in before', async () => {
  on();
  const db = world();
  const old = { draft: { dealId: 'd2', terms: { ...TERMS, percent: 8, years: 1, note: '' } }, armedInTurn: 1, at: NOW - 25 * 36e5 };
  const state = { pending: { commission: old }, outFiles: [] };
  const exp = await forecast.tools(ctxOf(db, LOU, { state, turnId: 2 })).commission_save({});
  assert.equal(exp.expired, true);
  assert.equal(state.pending.commission, undefined);

  const st = { pending: { commission: { ...old, at: NOW } }, outFiles: [] };
  const c = await forecast.tools(ctxOf(db, LOU, { state: st, turnId: 2 })).commission_save({ cancel: true });
  assert.equal(c.dropped, true);
  assert.equal(M(db, 'd2').commissionTerms.percent, 10);

  const st2 = { pending: { commission: { ...old, at: NOW } }, outFiles: [] };
  const ok = await forecast.tools(ctxOf(db, LOU, { state: st2, turnId: 2 })).commission_save({});
  assert.equal(ok.saved, true);
  assert.equal(M(db, 'd2').commission, '8%');
  noMoneyOnDeal(db, 'd2');
  const row = sideOf(db, db.raw.all('audit')[0]);
  assert.equal(row.before.commission, '10%');
  assert.equal(row.before.commissionTerms.percent, 10);
  assert.deepEqual(ok.forecastRows.map((x) => x.amount), [4800], '8% of 60,000');
});

test('the mirrored commission text is read by the deal room (readCommission) as the terms say: percent and fixed, en and he', async () => {
  const { readCommission } = require('../golda-deal.js');
  for (const years of [1, 3]) {
    const terms = { kind: 'percent', percent: 7.5, base: 'salary', currency: 'EUR', years, note: '' };
    for (const text of [domain.commissionDisplay(terms), domain.commissionDisplayHe(terms)]) {
      assert.deepEqual([readCommission(text).percent, readCommission(text).unclear], [7.5, undefined], text);
    }
  }
  for (const currency of ['EUR', 'USD', 'ILS', 'GBP']) {
    const terms = { kind: 'fixed', amount: 15000, currency, years: 1, note: '' };
    for (const text of [domain.commissionDisplay(terms), domain.commissionDisplayHe(terms)]) {
      const f = readCommission(text);
      assert.deepEqual([f.amount, f.currency, f.assumed], [15000, currency, []], text);
    }
  }
  // A percent of the fee is not a percent of the salary: the deal room says it is unclear rather than misread it.
  for (const base of ['fee', 'salary_and_fee']) {
    assert.equal(readCommission(domain.commissionDisplay({ kind: 'percent', percent: 10, base, currency: 'EUR', years: 2 })).unclear, true, base);
  }
  for (const text of ['8%-10%', '10% + bonus', '10% of salary, 9 years']) assert.equal(readCommission(text).unclear, true, text);

  // End to end: saved through Golda, the deal room then reads a clear 10% (it showed "unclear" before).
  on();
  const db = world();
  const t1 = toolsAt(db, 1);
  await t1.run('commission_review', { draft: { dealId: 'd4', terms: { ...TERMS, years: 3 } } });
  await toolsAt(db, 2, { pending: t1.state.pending }).run('commission_save', {});
  const saved = M(db, 'd4');
  assert.equal(saved.commissionTerms.years, 3, 'the years stay in the terms');
  assert.deepEqual(readCommission(saved.commission), { percent: 10, text: '10%' });
});

// ── the app ──

test('http: GET and POST need money; GET gives the forecast; POST validates, writes and audits via app; null clears', async () => {
  on();
  const db = world();
  const as = (role) => ({ db, admin, now: NOW, auth: { user: { email: `${role}@x.com`, name: role, role } } });
  for (const role of ['manager', 'viewer']) {
    assert.equal((await forecast.http({ httpMethod: 'GET', queryStringParameters: { kind: 'forecast' } }, as(role))).statusCode, 403);
    assert.equal((await forecast.http({ httpMethod: 'POST', body: JSON.stringify({ kind: 'forecast', dealId: 'd4', terms: TERMS }) }, as(role))).statusCode, 403);
  }
  const g = await forecast.http({ httpMethod: 'GET', queryStringParameters: { kind: 'forecast', months: '6' } }, as('admin'));
  assert.equal(g.statusCode, 200);
  const body = JSON.parse(g.body);
  assert.deepEqual(body.window, { first: '2026-12', last: '2027-05', months: 6 });
  assert.equal(body.today, '2026-12-02');
  assert.deepEqual(body.totals.map((x) => x.currency), ['EUR', 'ILS']);
  assert.equal(body.later.count, 0);
  const one = JSON.parse((await forecast.http({ httpMethod: 'GET', queryStringParameters: { kind: 'forecast', dealId: 'd2' } }, as('admin'))).body);
  assert.ok(one.rows.length && one.rows.every((r) => r.dealId === 'd2'));

  const bad = await forecast.http({ httpMethod: 'POST', body: JSON.stringify({ kind: 'forecast', dealId: 'd4', terms: { ...TERMS, percent: 60 } }) }, as('admin'));
  assert.equal(bad.statusCode, 400);
  assert.match(JSON.parse(bad.body).errors[0], /percent/);
  assert.equal((await forecast.http({ httpMethod: 'POST', body: JSON.stringify({ dealId: 'nope', terms: TERMS }) }, as('admin'))).statusCode, 404);
  assert.equal(db.raw.all('audit').length, 0);

  const p = await forecast.http({ httpMethod: 'POST', body: JSON.stringify({ kind: 'forecast', dealId: 'd4', terms: { kind: 'fixed', amount: 12000, currency: 'USD', expectedClose: '2027-04-01' } }) }, as('admin'));
  assert.equal(p.statusCode, 200);
  const saved = JSON.parse(p.body);
  assert.equal(saved.deal.commission, '$12,000');
  assert.deepEqual(saved.rows.map((r) => [r.month, r.amount, r.currency]), [['2027-04', 12000, 'USD']]);
  assert.equal(M(db, 'd4').commissionTerms.amount, 12000);
  noMoneyOnDeal(db, 'd4');
  const a = db.raw.all('audit');
  assert.equal(a.length, 1);
  assert.deepEqual([a[0].via, a[0].by, a[0].collection, a[0].docId, a[0].undone, a[0].moneyRedacted, a[0].before], ['app', 'admin@x.com', 'deal_money', 'd4', false, true, null]);
  assert.deepEqual(sideOf(db, a[0]).before, { commissionTerms: null, commission: null });

  const c = await forecast.http({ httpMethod: 'POST', body: JSON.stringify({ kind: 'forecast', dealId: 'd4', terms: null }) }, as('admin'));
  assert.equal(c.statusCode, 200);
  const cleared = M(db, 'd4');
  assert.equal(cleared.commissionTerms, null);
  assert.equal(cleared.commission, '', 'the text that was their display form goes with them');
  assert.equal(db.raw.all('audit').length, 2);
  // A text Lou wrote himself stays when the terms are cleared.
  await forecast.http({ httpMethod: 'POST', body: JSON.stringify({ dealId: 'd3', terms: null }) }, as('admin'));
  assert.equal(M(db, 'd3').commission, 'about 30K shekels');
  assert.equal((await forecast.http({ httpMethod: 'PUT' }, as('admin'))).statusCode, 405);
});
