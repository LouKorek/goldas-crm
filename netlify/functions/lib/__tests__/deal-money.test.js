// A deal's money on its own document, deal_money/{id} (lib/deal-money.js, migration 011):
// the migration (dry run, the move, conflicts, the audit sidecars, idempotence, the way
// back), the helpers (writeDealMoney, withMoney, sweep, the backup rows), and Golda for a
// manager (never reads deal_money) and for an admin (reads it, writes it, undoes it).
const test = require('node:test');
const assert = require('node:assert/strict');
delete process.env.SCRAPER_API_KEY;
const { fakeDb, stubFirestore } = require('./fake-firestore.js');

const admin = stubFirestore(() => null);
const { memoryStore } = require('../migrations/store.js');
const migrations = require('../migrations/index.js');
const m011 = require('../migrations/011-deal-money.js');
const dm = require('../deal-money.js');
const { createTools } = require('../wa-agent.js');
const { hasDealMoney, pickDealMoney, DEAL_MONEY_FIELDS } = require('@goldas/domain');

const ADMIN = { email: 'owner@example.com', name: 'Owner', role: 'admin', phone: '972500000101' };
const MANAGER = { email: 'manager@example.com', name: 'Manager', role: 'manager', phone: '972500000102' };
const tools = (db, identity = ADMIN, turn = 1) => createTools({ db, admin, identity, media: null, session: { turn }, assistantName: 'Golda', channel: 'whatsapp' });

const PAY = { id: 'p1', label: 'commission', amount: 5000, currency: 'EUR', dueDate: '2027-01-31', payer: { kind: 'club', name: 'FC Example' }, paidAt: null, paidAmount: null, note: '' };
const TERMS = { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', years: 1, note: '' };

/** What production holds before migration 011: every money field on deals, one conflict, audit rows with money. */
const before011 = () => ({
  deals: {
    a: { playerName: 'Avi', clubName: 'FC One', stage: 'Contract Signed', payments: [PAY], commissionTerms: TERMS, commission: '10%', transferFee: '€1M', salary: '€9,000 a month' },
    b: { playerName: 'Ben', clubName: 'FC Two', stage: 'Negotiation', salary: '€4,000', commission: '8%' },
    c: { playerName: 'Chen', clubName: 'FC Three', stage: 'Initial Talks' },
    gone: { playerName: 'Dor', clubName: 'FC Bin', stage: 'Negotiation', transferFee: '€200k', deletedAt: '2026-11-01T00:00:00Z' },
    nul: { playerName: 'Eli', clubName: 'FC Null', stage: 'Negotiation', commissionTerms: null },
  },
  // b was already written by the new code: its commission differs (a conflict), its salary is the same.
  deal_money: {
    b: { dealId: 'b', commission: '12%', salary: '€4,000' },
    orphan: { dealId: 'orphan', salary: '€1' },
  },
  audit: {
    u1: { action: 'update', collection: 'deals', docId: 'a', by: 'owner@example.com', at: '2026-11-02T10:00:00Z', fields: ['notes', 'salary'],
      before: { notes: 'old', salary: '€8,000 a month' }, after: { notes: 'new', salary: '€9,000 a month' } },
    d1: { action: 'delete', collection: 'deals', docId: 'gone', at: '2026-11-01T00:00:00Z', before: { playerName: 'Dor', stage: 'Negotiation', transferFee: '€200k' }, after: null },
    c1: { action: 'create', collection: 'deals', docId: 'b', at: '2026-10-01T00:00:00Z', before: null, after: { playerName: 'Ben', commission: '8%' } },
    n1: { action: 'update', collection: 'deals', docId: 'c', at: '2026-11-03T00:00:00Z', before: { stage: 'Offered to Club' }, after: { stage: 'Initial Talks' } },
    pl: { action: 'update', collection: 'players', docId: 'x', at: '2026-11-03T00:00:00Z', before: { salary: 1 }, after: { salary: 2 } },
  },
});

// ── migration 011 ────────────────────────────────────────────────────

test('011 dry run: the report counts every field, the conflict and the audit rows, and nothing is written', async () => {
  const store = memoryStore(before011());
  const snap = JSON.stringify(store.db);
  const rows = await migrations.dryRun(store);
  const row = rows.find((r) => r.id === m011.id);
  assert.equal(row.status, 'pending');
  const { counts, notes } = row.report;
  assert.deepEqual([counts.dealsWithMoney, counts.conflicts, counts.auditRows, counts.sidecars, counts.orphanMoney], [4, 1, 3, 3, 1]);
  assert.deepEqual(counts.byField, { payments: 1, commissionTerms: 2, commission: 2, transferFee: 2, salary: 2 });
  assert.ok(notes.some((n) => /Ben ↔ FC Two: commission/.test(n)), notes.join(' | '));
  assert.equal(JSON.stringify(store.db), snap, 'a dry run writes nothing');
});

test('011 moves every money field off the deals; the money document wins a conflict; audit values go to the sidecar', async () => {
  const store = memoryStore(before011());
  const { ran } = await migrations.run(store, { only: [m011.id] });
  assert.equal(ran.length, 1);
  const db = store.db;
  for (const [id, d] of Object.entries(db.deals)) assert.equal(hasDealMoney(d), false, `no money left on deals/${id}`);
  assert.deepEqual(pickDealMoney(db.deal_money.a), pickDealMoney(before011().deals.a));
  assert.equal(db.deal_money.b.commission, '12%', 'the money document wins');
  assert.equal(db.deal_money.b.salary, '€4,000');
  assert.equal(db.deal_money.gone.transferFee, '€200k', 'a deal in the recycle bin moves too');
  assert.deepEqual(pickDealMoney(db.deal_money.nul), { commissionTerms: null }, 'null is a value and moves');
  assert.equal(db.deal_money.c, undefined, 'a deal without money gets no money document');
  assert.equal(db.deals.a.stage, 'Contract Signed', 'the rest of the deal stays');
  // The audit rows keep their field names and the rest of their values; the money is in the sidecar.
  const u1 = db.audit.u1;
  assert.deepEqual([u1.before, u1.after, u1.moneyRedacted, u1.moneyFields, u1.fields], [{ notes: 'old' }, { notes: 'new' }, true, ['salary'], ['notes', 'salary']]);
  assert.deepEqual([db.deal_money_audit.u1.before, db.deal_money_audit.u1.after], [{ salary: '€8,000 a month' }, { salary: '€9,000 a month' }]);
  assert.deepEqual(db.audit.d1.before, { playerName: 'Dor', stage: 'Negotiation' });
  assert.deepEqual(db.deal_money_audit.d1.before, { transferFee: '€200k' });
  assert.deepEqual([db.audit.c1.after, db.deal_money_audit.c1.after], [{ playerName: 'Ben' }, { commission: '8%' }]);
  assert.equal(db.audit.n1.moneyRedacted, undefined, 'a row without money is left alone');
  assert.deepEqual(db.audit.pl.before, { salary: 1 }, 'a player\'s own salary is not deal money');
  assert.ok(!JSON.stringify(db.audit).includes('€'), 'no amount left in any audit row');
});

test('011 a second time plans no writes and changes nothing', async () => {
  const store = memoryStore(before011());
  await migrations.run(store, { only: [m011.id] });
  const snap = JSON.stringify(store.db);
  const again = await m011.plan(store);
  assert.equal(again.writes.length, 0);
  assert.equal(again.report.counts.dealsWithMoney, 0);
  const r = await migrations.run(store, { only: [m011.id] });
  assert.equal(r.ran.length, 0, 'recorded done: not run again');
  assert.equal(JSON.stringify(store.db), snap);
});

test('011 reverse puts the money back on the deals and the values back in the audit rows', async () => {
  const original = before011();
  const store = memoryStore(original);
  await migrations.run(store, { only: [m011.id] });
  const { writes, report } = await m011.reverse(store);
  assert.deepEqual(report.counts, { dealsBack: 4, rowsBack: 3 });
  for (const [col, id, data, merge] of writes) store.set(col, id, data, merge);
  await store.flush();
  const db = store.db;
  for (const id of ['a', 'gone', 'nul']) assert.deepEqual(pickDealMoney(db.deals[id]), pickDealMoney(original.deals[id]), id);
  assert.deepEqual(pickDealMoney(db.deals.b), { commission: '12%', salary: '€4,000' }, 'the value the app showed after the move');
  for (const id of ['u1', 'd1', 'c1']) {
    assert.deepEqual([db.audit[id].before, db.audit[id].after], [original.audit[id].before, original.audit[id].after], id);
    assert.equal(db.audit[id].moneyRedacted, undefined);
  }
  // And the migration can run again on the way forward.
  const again = await m011.plan(store);
  assert.equal(again.report.counts.dealsWithMoney, 4);
});

// ── lib/deal-money.js ────────────────────────────────────────────────

/** A fakeDb that records every collection it is asked for. */
function spied(seed) {
  const db = fakeDb(seed);
  const seen = [];
  const collection = db.collection;
  db.collection = (name) => { seen.push(name); return collection(name); };
  return { db, seen };
}

test('writeDealMoney: money to deal_money only, legacy money moves with it, the audit row names fields and the sidecar keeps values', async () => {
  const db = fakeDb({ deals: { d: { stage: 'Negotiation', salary: '€5,000', commission: '8%' } } });
  const rows = [];
  const audit = async (entry, batch) => { rows.push({ ...entry, batch }); return { id: `row${rows.length}` }; };
  const r = await dm.writeDealMoney(db, 'd', { stage: 'ignored', transferFee: '€300k', 'payments.0': PAY }, { admin, by: 'owner@example.com', audit, batch: 'b1', name: 'Avi' });
  assert.equal(hasDealMoney(db.read('deals', 'd')), false);
  assert.equal(db.read('deals', 'd').stage, 'Negotiation', 'a key that is not money is not written');
  const m = db.read('deal_money', 'd');
  assert.deepEqual([m.transferFee, m.salary, m.commission, m.payments], ['€300k', '€5,000', '8%', [PAY]], '"payments.0" with no payments makes a list');
  assert.deepEqual(r.before, { transferFee: null, payments: null });
  assert.deepEqual([rows[0].collection, rows[0].fields.sort(), rows[0].before, rows[0].after, rows[0].moneyRedacted, rows[0].batch, rows[0].name], ['deal_money', ['payments', 'transferFee'], null, null, true, 'b1', 'Avi']);
  assert.deepEqual(db.read('deal_money_audit', 'row1').after.transferFee, '€300k');
  // Nothing that is money: nothing written.
  assert.equal(await dm.writeDealMoney(db, 'd', { stage: 'x' }, { admin }), null);
  // Undo from the sidecar: the values before go back, on deal_money only.
  const n = await dm.reverseMoneyAudit(db, { action: 'update', collection: 'deal_money', docId: 'd' }, 'row1', { admin });
  assert.equal(n, 2);
  assert.equal(pickDealMoney(db.read('deal_money', 'd')).transferFee, undefined);
  await assert.rejects(dm.reverseMoneyAudit(db, { action: 'update', collection: 'deal_money', docId: 'd' }, 'missing', { admin }), /money values of this change are missing/);
});

test('withMoney: a manager never reads deal_money; an admin gets the money document over the legacy field', async () => {
  const seed = { deals: { d: { stage: 'Negotiation', salary: 'legacy', commission: 'legacy' } }, deal_money: { d: { dealId: 'd', salary: 'stored' } } };
  const a = spied(seed);
  const forManager = await dm.withMoney(a.db, [{ id: 'd', ...seed.deals.d }], 'manager');
  assert.deepEqual(forManager, [{ id: 'd', stage: 'Negotiation' }]);
  assert.ok(!a.seen.includes('deal_money'));
  const one = await dm.withMoney(a.db, { id: 'd', ...seed.deals.d }, 'viewer');
  assert.equal(hasDealMoney(one), false);
  assert.ok(!a.seen.includes('deal_money'));
  const [forAdmin] = await dm.withMoney(a.db, [{ id: 'd', ...seed.deals.d }], 'admin');
  assert.deepEqual([forAdmin.salary, forAdmin.commission], ['stored', 'legacy']);
  assert.ok(a.seen.includes('deal_money'));
});

test('sweep: money left on a deal moves (no times: the money document wins, the deal\'s value is kept); the money of a deal that is gone is deleted', async () => {
  const db = fakeDb({
    deals: { d: { stage: 'x', salary: 'legacy', commission: '5%' }, e: { stage: 'y' } },
    deal_money: { d: { dealId: 'd', salary: 'stored' }, gone: { dealId: 'gone', salary: '1' } },
  });
  assert.deepEqual(await dm.sweep(db, { admin }), { moved: 1, orphans: 1, conflicts: 1 });
  assert.equal(hasDealMoney(db.read('deals', 'd')), false);
  assert.deepEqual(pickDealMoney(db.read('deal_money', 'd')), { salary: 'stored', commission: '5%' });
  assert.equal(db.read('deal_money', 'gone'), undefined);
  const kept = db.all('deal_money_audit').filter((r) => r.kind === 'conflict');
  assert.deepEqual(kept.map((r) => [r.dealId, r.key, r.value, r.source, r.kept]), [['d', 'salary', 'legacy', 'deals', 'deal_money']]);
  assert.ok(kept[0].at, 'the conflict record says when');
  assert.deepEqual(await dm.sweep(db, { admin }), { moved: 0, orphans: 0, conflicts: 0 }, 'nothing left the second night');
});

test('backup rows: a deal row\'s money goes to its deal_money row, whose own key wins', () => {
  const out = dm.splitBackupRows([
    { p: 'deals/a', d: { stage: 'x', salary: 'old', commission: '5%' } },
    { p: 'deal_money/a', d: { dealId: 'a', salary: 'new' } },
    { p: 'deals/b', d: { transferFee: '€1M' } },
    { p: 'deals/b/notes/n', d: { salary: 'a note, not money' } },
    { p: 'players/p', d: { salary: 1 } },
  ]);
  const at = (p) => out.find((r) => r.p === p).d;
  assert.deepEqual(at('deals/a'), { stage: 'x' });
  assert.deepEqual(at('deal_money/a'), { dealId: 'a', salary: 'new', commission: '5%' });
  assert.deepEqual(at('deal_money/b'), { dealId: 'b', transferFee: '€1M' });
  assert.deepEqual(at('deals/b/notes/n'), { salary: 'a note, not money' });
  assert.deepEqual(at('players/p'), { salary: 1 });
  assert.deepEqual(dm.backupMoneyWrites(new Map([['a', { salary: 'x' }]]), new Map([['a', new Set(['salary'])]])), []);
});

// ── Golda: a manager never touches deal_money; an admin reads, writes and undoes it ──

const golda = () => ({
  deals: { d: { playerId: 'p', playerName: 'Avi Example', clubName: 'FC Example', stage: 'Contract Signed', notes: 'n' } },
  deal_money: { d: { dealId: 'd', payments: [{ ...PAY, dueDate: '2020-01-01' }], salary: '€9,000', commission: '10%' } },
  players: { p: { fullName: 'Avi Example', stage: 'represented' } },
});

test('a manager\'s get, list, search and alerts never read deal_money; an admin\'s do', async () => {
  const m = spied(golda());
  const t = tools(m.db, MANAGER);
  const g = await t.run('get', { collection: 'deals', id: 'd' });
  assert.equal(hasDealMoney(g), false);
  const l = await t.run('list', { collection: 'deals', fields: ['*'] });
  assert.ok(l.rows.every((r) => !hasDealMoney(r)));
  await t.run('search', { query: 'Avi', collection: 'deals' });
  const al = await t.run('alerts_today', {});
  assert.ok(!al.alerts.some((x) => x.type.startsWith('payment')));
  assert.ok(!m.seen.includes('deal_money'), `a manager read: ${[...new Set(m.seen)].join(', ')}`);
  assert.ok(!m.seen.includes('deal_money_audit'));

  const a = spied(golda());
  const ta = tools(a.db);
  const ga = await ta.run('get', { collection: 'deals', id: 'd' });
  assert.deepEqual([ga.salary, ga.commission, ga.payments.length], ['€9,000', '10%', 1]);
  const la = await ta.run('list', { collection: 'deals', fields: ['*'] });
  assert.equal(la.rows[0].salary, '€9,000');
  const ala = await ta.run('alerts_today', {});
  assert.ok(ala.alerts.some((x) => x.type === 'payment_late'), 'the admin hears about the late payment');
  assert.ok(a.seen.includes('deal_money'));
});

test('an admin\'s new deal with money: the deal without it, the money on deal_money, one undo takes both back', async () => {
  const db = fakeDb({ players: { p: { fullName: 'Avi Example', stage: 'represented' } } });
  const t = tools(db);
  const c = await t.run('create', { collection: 'deals', data: { playerId: 'p', playerName: 'Avi Example', clubName: 'FC New', transferFee: '€2M', salary: '€10,000' } });
  assert.equal(c.created, true);
  assert.equal(hasDealMoney(db.read('deals', c.id)), false);
  assert.deepEqual(pickDealMoney(db.read('deal_money', c.id)), { transferFee: '€2M', salary: '€10,000' });
  const rows = db.all('audit');
  assert.deepEqual(rows.map((r) => r.collection).sort(), ['deal_money', 'deals']);
  assert.equal(new Set(rows.map((r) => r.batch)).size, 1, 'one batch');
  assert.ok(!JSON.stringify(rows).includes('€'), 'no amount in the audit rows');
  const u = await tools(db, ADMIN, 2).run('undo_last', {});
  assert.equal(u.undone, 'batch');
  assert.ok(db.read('deals', c.id).deletedAt, 'the deal is in the recycle bin');
  assert.equal(hasDealMoney(db.read('deal_money', c.id)), false, 'its money is undone with it');

  // An update of both: the deal row and the money row, one batch; undo restores each in its place.
  const db2 = fakeDb(golda());
  const up = await tools(db2).run('update', { collection: 'deals', id: 'd', data: { notes: 'changed', salary: '€11,000' } });
  assert.equal(up.notSaved, undefined);
  assert.equal(db2.read('deals', 'd').notes, 'changed');
  assert.equal(hasDealMoney(db2.read('deals', 'd')), false);
  assert.equal(db2.read('deal_money', 'd').salary, '€11,000');
  await tools(db2, ADMIN, 2).run('undo_last', {});
  assert.equal(db2.read('deals', 'd').notes, 'n');
  assert.equal(db2.read('deal_money', 'd').salary, '€9,000');
  assert.equal(hasDealMoney(db2.read('deals', 'd')), false, 'undo never puts money back on the deal');
});

test('a manager cannot undo a change of money, and nothing is undone', async () => {
  const db = fakeDb({
    ...golda(),
    audit: { r: { action: 'update', collection: 'deal_money', docId: 'd', fields: ['salary'], moneyRedacted: true, before: null, after: null,
      actor: 'golda', onBehalfOf: MANAGER.email, via: 'golda', at: '2026-11-01T00:00:00Z' } },
    deal_money_audit: { r: { auditId: 'r', dealId: 'd', before: { salary: '€1' }, after: { salary: '€9,000' } } },
  });
  await assert.rejects(tools(db, MANAGER).run('undo_last', {}), /only an admin can undo it/);
  assert.equal(db.read('deal_money', 'd').salary, '€9,000');
  assert.equal(db.read('audit', 'r').undone, undefined);
});

test('every money field is in DEAL_MONEY_FIELDS, the one list the split, the migration and the sweep use', () => {
  assert.deepEqual([...DEAL_MONEY_FIELDS].sort(), ['commission', 'commissionTerms', 'payments', 'salary', 'transferFee']);
});

// ── review fixes: stale tabs, the night's checks, the way back and forward again ──

/** firestoreStore's flush on a fakeDb: batches that merge maps key by key, as Firestore does (undefined is the stub's delete). */
function withBatches(db) {
  const commits = [];
  const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const merge = (base, patch) => {
    const out = isMap(base) ? { ...base } : {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (v === undefined) delete out[k];
      else if (isMap(v)) out[k] = merge(out[k], v);
      else out[k] = v;
    }
    return out;
  };
  db.batch = () => {
    const ops = [];
    return {
      set: (ref, data, o) => { ops.push([ref, data, o]); },
      commit: async () => {
        commits.push(ops.length);
        for (const [ref, data, o] of ops) {
          const cur = (await ref.get()).data();
          await ref.set(o && o.merge ? merge(cur, data) : data);
        }
      },
    };
  };
  return commits;
}

const OLD = '2026-12-01T00:00:00.000Z';
const NEW = '2026-12-03T10:00:00.000Z';

test('msOf and newerSide: the side written last wins; an unknown time keeps deal_money', () => {
  assert.equal(dm.msOf(NEW), Date.parse(NEW));
  assert.equal(dm.msOf({ toMillis: () => 5 }), 5);
  assert.equal(dm.msOf({ _seconds: 2, _nanoseconds: 3e6 }), 2003);
  assert.equal(dm.msOf('now'), null);
  assert.equal(dm.newerSide({ updatedAt: NEW }, { updatedAt: OLD }), 'deals');
  assert.equal(dm.newerSide({ updatedAt: OLD }, { updatedAt: NEW }), 'deal_money');
  assert.equal(dm.newerSide({ updatedAt: NEW }, { updatedAt: 'now' }), 'deal_money', 'a time that cannot be read: deal_money');
  assert.equal(dm.newerSide({}, { updatedAt: OLD }), 'deal_money');
});

test('applyKey: a dotted key under a missing list makes a list, under a missing map a map', () => {
  assert.deepEqual(dm.applyKey({}, 'payments.0', PAY), ['payments', [PAY]]);
  assert.deepEqual(dm.applyKey({}, 'payments.0.paidAt', 'x'), ['payments', [{ paidAt: 'x' }]]);
  assert.deepEqual(dm.applyKey({ payments: [PAY] }, 'payments.1', PAY), ['payments', [PAY, PAY]]);
  assert.deepEqual(dm.applyKey({}, 'commissionTerms.percent', 12), ['commissionTerms', { percent: 12 }]);
  const [, list] = dm.applyKey({ payments: [PAY] }, 'payments.0.paidAt', '2027-01-01');
  assert.equal(list[0].paidAt, '2027-01-01');
  assert.equal(list[0].amount, 5000, 'the rest of the entry stays');
  assert.ok(Array.isArray(list));
});

test('sweep after a stale tab wrote payments on the deal: the newer deal wins, the older money is kept as a conflict record', async () => {
  const late = { ...PAY, paidAt: '2026-12-02', paidAmount: 5000 };
  const db = fakeDb({
    deals: {
      newer: { stage: 'x', updatedAt: NEW, payments: [late] },
      older: { stage: 'y', updatedAt: OLD, salary: 'deal salary' },
    },
    deal_money: {
      newer: { dealId: 'newer', updatedAt: OLD, payments: [PAY], salary: 's' },
      older: { dealId: 'older', updatedAt: NEW, salary: 'money salary' },
    },
  });
  assert.deepEqual(await dm.sweep(db, { admin }), { moved: 2, orphans: 0, conflicts: 2 });
  assert.deepEqual(db.read('deal_money', 'newer').payments, [late], 'the payment marked paid in the old tab is not lost');
  assert.equal(db.read('deal_money', 'newer').salary, 's');
  assert.equal(db.read('deal_money', 'older').salary, 'money salary', 'deal_money written last wins');
  assert.equal(hasDealMoney(db.read('deals', 'newer')), false);
  assert.equal(hasDealMoney(db.read('deals', 'older')), false);
  const kept = Object.fromEntries(db.all('deal_money_audit').map((r) => [r.dealId, r]));
  assert.deepEqual([kept.newer.key, kept.newer.value, kept.newer.source], ['payments', [PAY], 'deal_money']);
  assert.deepEqual([kept.older.key, kept.older.value, kept.older.source], ['salary', 'deal salary', 'deals']);
  await dm.sweep(db, { admin });
  assert.equal(db.all('deal_money_audit').length, 2, 'the same lost value keeps one record');
});

test('writeDealMoney after a stale tab: the newer deal payments are the base of the change, the older list is kept, in one transaction', async () => {
  const late = { ...PAY, paidAt: '2026-12-02', paidAmount: 5000 };
  const db = fakeDb({
    deals: { d: { stage: 'x', updatedAt: NEW, payments: [late], commission: '9%' } },
    deal_money: { d: { dealId: 'd', updatedAt: OLD, payments: [PAY], commission: '9%' } },
  });
  let tx = 0;
  const run = db.runTransaction;
  db.runTransaction = (fn) => { tx += 1; return run(fn); };
  const second = { ...PAY, id: 'p2', amount: 1000 };
  const r = await dm.writeDealMoney(db, 'd', { 'payments.1': second }, { admin, by: 'owner@example.com' });
  assert.equal(tx, 1, 'read, merge and write in one transaction');
  assert.deepEqual(db.read('deal_money', 'd').payments, [late, second]);
  assert.deepEqual(r.before.payments, [late]);
  assert.equal(r.conflicts, 1);
  assert.equal(hasDealMoney(db.read('deals', 'd')), false);
  const [kept] = db.all('deal_money_audit');
  assert.deepEqual([kept.kind, kept.key, kept.value, kept.source, kept.by], ['conflict', 'payments', [PAY], 'deal_money', 'owner@example.com']);

  // The deal written before its money document: deal_money's list is the base, the deal's is kept.
  const db2 = fakeDb({
    deals: { d: { stage: 'x', updatedAt: OLD, payments: [late] } },
    deal_money: { d: { dealId: 'd', updatedAt: NEW, payments: [PAY] } },
  });
  delete db2.runTransaction;   // a db without transactions: the same writes, one after the other
  await dm.writeDealMoney(db2, 'd', { 'payments.1': second }, { admin });
  assert.deepEqual(db2.read('deal_money', 'd').payments, [PAY, second]);
  assert.deepEqual(db2.all('deal_money_audit').map((x) => [x.value, x.source]), [[[late], 'deals']]);
});

/** Production after 011 and a deploy: a stale admin tab wrote money on a deal and an audit row with values; a manager opened a deal. */
const afterDeploy = (status) => ({
  migrations: status ? { '011-deal-money': { id: '011-deal-money', status } } : {},
  players: { p: { fullName: 'Avi Example', transferFee: '€500k', salary: '€6,000' }, q: { fullName: 'Ben Example' } },
  deals: {
    stale: { playerId: 'p', playerName: 'Avi Example', clubName: 'FC One', stage: 'Negotiation', source: 'manual', updatedAt: NEW, salary: '€7,000', transferFee: '€1M' },
    byManager: { playerId: 'p', playerName: 'Avi Example', clubName: 'FC Two', stage: 'Initial Talks', source: 'manual', updatedAt: NEW },
    noPlayerMoney: { playerId: 'q', playerName: 'Ben Example', clubName: 'FC Three', stage: 'Initial Talks', source: 'manual' },
    byGolda: { playerId: 'p', playerName: 'Avi Example', clubName: 'FC Four', stage: 'Initial Talks', source: 'golda' },
    binned: { playerId: 'p', playerName: 'Avi Example', clubName: 'FC Five', stage: 'Initial Talks', source: 'manual', deletedAt: OLD },
  },
  deal_money: { stale: { dealId: 'stale', updatedAt: OLD, salary: '€6,500', transferFee: '€1M' } },
  audit: {
    s1: { action: 'update', collection: 'deals', docId: 'stale', at: NEW, fields: ['notes', 'salary'], before: { notes: 'a', salary: '€6,500' }, after: { notes: 'b', salary: '€7,000' } },
  },
});

test('the night, before 011 is done (missing, failed, reverted): nothing of the money step runs', async () => {
  const { runMoneySweep } = require('../../nightly-engines.js')._internal;
  for (const status of [null, 'error', 'reverted', 'running']) {
    const db = fakeDb(afterDeploy(status));
    withBatches(db);
    const dump = () => JSON.stringify([...db.data].filter(([, v]) => v.size).map(([k, v]) => [k, [...v]]));
    const snap = dump();
    const notes = [];
    const r = await runMoneySweep(db, { note: (s) => notes.push(s) });
    assert.deepEqual(r, { skipped: status || 'missing' });
    assert.ok(/skipped/.test(notes[0]));
    assert.equal(dump(), snap, `status ${status}: nothing written`);
  }
});

test('the night, once 011 is done: the stale write is resolved, its audit row redacted, and a manager-opened deal gets its player\'s fee and salary', async () => {
  const { runMoneySweep } = require('../../nightly-engines.js')._internal;
  const db = fakeDb(afterDeploy('done'));
  withBatches(db);
  const r = await runMoneySweep(db, { note: () => {} });
  assert.deepEqual([r.moved, r.conflicts, r.redacted, r.filled], [1, 1, 1, 2]);

  // The stale write: the deal (written last) wins; the replaced value is kept.
  assert.equal(hasDealMoney(db.read('deals', 'stale')), false);
  assert.equal(db.read('deal_money', 'stale').salary, '€7,000');
  const conflict = db.all('deal_money_audit').find((x) => x.kind === 'conflict');
  assert.deepEqual([conflict.dealId, conflict.key, conflict.value, conflict.source], ['stale', 'salary', '€6,500', 'deal_money']);

  // Its audit row: field names only, the values in the sidecar.
  const s1 = db.read('audit', 's1');
  assert.deepEqual([s1.before, s1.after, s1.moneyRedacted, s1.moneyFields], [{ notes: 'a' }, { notes: 'b' }, true, ['salary']]);
  assert.deepEqual([db.read('deal_money_audit', 's1').before, db.read('deal_money_audit', 's1').after], [{ salary: '€6,500' }, { salary: '€7,000' }]);

  // The deal a manager opened (no money anywhere): the player's fee and salary, as openDeal on main copied them.
  assert.deepEqual(pickDealMoney(db.read('deal_money', 'byManager')), { transferFee: '€500k', salary: '€6,000' });
  assert.equal(hasDealMoney(db.read('deals', 'byManager')), false);
  assert.deepEqual(pickDealMoney(db.read('deal_money', 'noPlayerMoney')), { transferFee: '', salary: '' }, 'the empty string, as openDeal wrote it');
  assert.equal(db.read('deal_money', 'byGolda'), undefined, 'a deal Golda opened was never filled from the player');
  assert.equal(db.read('deal_money', 'binned'), undefined, 'a deal in the recycle bin is left alone');
  const rows = db.all('audit').filter((x) => x.collection === 'deal_money');
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.moneyRedacted && x.before === null && x.after === null && x.via === 'nightly-engines'));
  assert.ok(!JSON.stringify(db.all('audit')).includes('€'), 'no amount in any audit row');
  const side = db.read('deal_money_audit', rows.find((x) => x.docId === 'byManager').id);
  assert.deepEqual(side.after, { transferFee: '€500k', salary: '€6,000' });

  // The next night: nothing to do.
  const again = await runMoneySweep(db, { note: () => {} });
  assert.deepEqual([again.moved, again.conflicts, again.redacted, again.filled], [0, 0, 0, 0]);
});

test('011 reverse, an edit under the old code, then 011 again: the edit is kept, the old deal_money value is saved', async () => {
  const store = memoryStore(before011());
  await migrations.run(store, { only: [m011.id] });
  // The way back, as scripts/reverse-deal-money.mjs does it.
  const back = await m011.reverse(store);
  for (const [col, docId, data, merge] of back.writes) store.set(col, docId, data, merge);
  store.set('migrations', m011.id, { status: 'reverted', reverted: true, revertedAt: store.now(), error: null });
  await store.flush();
  // The old code runs: it edits the money on the deal, and removes a key.
  store.db.deals.a.salary = '€9,500 a month';
  delete store.db.deals.a.commission;
  store.db.deals.c.transferFee = '€50k';
  // The old code's audit row of that edit, with values.
  store.db.audit.r2 = { action: 'update', collection: 'deals', docId: 'a', at: '2026-12-01T00:00:00Z', before: { salary: '€9,000 a month' }, after: { salary: '€9,500 a month' } };

  const dry = await migrations.dryRun(store);
  const planned = dry.find((r) => r.id === m011.id).report;
  assert.equal(planned.counts.reverted, true);
  assert.equal(planned.counts.conflicts, 2);

  const { ran } = await migrations.run(store, { only: [m011.id] });
  assert.equal(ran.length, 1);
  const db = store.db;
  assert.equal(db.deal_money.a.salary, '€9,500 a month', 'the edit made during the rollback wins');
  assert.equal('commission' in db.deal_money.a, false, 'a key removed during the rollback leaves deal_money too');
  assert.equal(db.deal_money.a.transferFee, '€1M', 'an unchanged key stays');
  assert.equal(db.deal_money.c.transferFee, '€50k', 'money added during the rollback moves');
  for (const [id, d] of Object.entries(db.deals)) assert.equal(hasDealMoney(d), false, `no money left on deals/${id}`);
  const kept = Object.values(db.deal_money_audit).filter((x) => x.kind === 'conflict');
  assert.deepEqual(kept.map((x) => [x.dealId, x.key, x.value, x.source]).sort(), [
    ['a', 'commission', '10%', 'deal_money'], ['a', 'salary', '€9,000 a month', 'deal_money'],
    ['b', 'commission', '8%', 'deals'],   // from the first run: deal_money won then, the deal's value was kept
  ]);
  assert.deepEqual([db.audit.r2.moneyRedacted, db.deal_money_audit.r2.after], [true, { salary: '€9,500 a month' }]);
  assert.equal(db.migrations[m011.id].status, 'done');
  assert.equal('reverted' in db.migrations[m011.id], false, 'the flag is cleared: the way forward is taken again');
  assert.equal((await m011.plan(store)).writes.length, 0, 'and a further plan writes nothing');
});

test('011 with its record \'reverted\' (planned directly) prefers the deal; without it deal_money wins and the deal\'s value is kept', async () => {
  const seed = { deals: { a: { playerName: 'A', salary: 'deal' } }, deal_money: { a: { dealId: 'a', salary: 'money' } } };
  const forward = await m011.plan(memoryStore(seed));
  assert.ok(!forward.writes.some((w) => w[0] === 'deal_money' && w[1] === 'a' && 'salary' in w[2]), 'deal_money keeps its value');
  assert.deepEqual(forward.writes.filter((w) => w[0] === 'deal_money_audit').map((w) => [w[2].value, w[2].source]), [['deal', 'deals']]);
  const back = await m011.plan(memoryStore({ ...seed, migrations: { [m011.id]: { status: 'reverted' } } }));
  assert.equal(back.writes.find((w) => w[0] === 'deal_money' && w[1] === 'a')[2].salary, 'deal');
  assert.deepEqual(back.writes.filter((w) => w[0] === 'deal_money_audit').map((w) => [w[2].value, w[2].source]), [['money', 'deal_money']]);
});

test('a migration whose record is \'running\' and fresh is not started again; a stale one is taken over', async () => {
  const fresh = memoryStore({ ...before011(), migrations: { [m011.id]: { id: m011.id, status: 'running', startedAt: '2026-10-12T11:50:00.000Z' } } });
  const snap = JSON.stringify(fresh.db);
  await assert.rejects(migrations.run(fresh, { only: [m011.id] }), /already running/);
  assert.equal(JSON.stringify(fresh.db), snap, 'nothing written, the record untouched');
  const updated = memoryStore({ ...before011(), migrations: { [m011.id]: { id: m011.id, status: 'running', startedAt: '2026-10-12T10:00:00.000Z', updatedAt: '2026-10-12T11:58:00.000Z' } } });
  await assert.rejects(migrations.run(updated, { only: [m011.id] }), /already running/);
  const stale = memoryStore({ ...before011(), migrations: { [m011.id]: { id: m011.id, status: 'running', startedAt: '2026-10-12T11:00:00.000Z' } } });
  const { ran } = await migrations.run(stale, { only: [m011.id] });
  assert.equal(ran.length, 1);
  assert.equal(stale.db.migrations[m011.id].status, 'done');
});

test('firestoreStore flushes more than 400 writes in batches of 400', async () => {
  const { firestoreStore, BATCH } = require('../migrations/store.js');
  const db = fakeDb({});
  const commits = withBatches(db);
  const store = firestoreStore(db, null);
  for (let i = 0; i < 950; i++) store.set('things', `t${i}`, { i }, false);
  assert.equal(store.pending(), 950);
  assert.equal(await store.flush(), 950);
  assert.equal(BATCH, 400);
  assert.deepEqual(commits, [400, 400, 150]);
  assert.equal(db.all('things').length, 950);
  assert.equal(store.pending(), 0);
});
