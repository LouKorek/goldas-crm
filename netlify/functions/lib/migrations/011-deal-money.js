// 011 — a deal's money gets its own document. The payments, the commission
// terms and text, the transfer fee and the salary move from deals/{id} to
// deal_money/{id}, which only a role with 'money' reads (lib/deal-money.js,
// apps/web/src/data/dealMoney.js); the deal keeps everything else.
//
// Audit rows of a deal that hold money in before/after keep the field names
// only (moneyRedacted: true); the values go to deal_money_audit/{auditId}, read
// by an admin's undo only. A deleted deal (in the recycle bin) moves too.
//
// When both hold a key, the money document's wins (it was written later, by
// the new code) and the conflict is listed in the report. Idempotent: a second
// plan finds no money on the deals and no money in the audit rows, and writes
// nothing. reverse(store) is the way back (docs/runbooks.md).
const { splitDealMoney, pickDealMoney, DEAL_MONEY_FIELDS } = require('@goldas/domain');

const id = '011-deal-money';
const title = 'הכסף של כל עסקה עובר למסמך משלו (deal_money)';
const DEAL_MONEY = 'deal_money';
const DEAL_MONEY_AUDIT = 'deal_money_audit';
const NOTES_MAX = 30;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const moneyKeysOf = (o) => (o && typeof o === 'object' ? Object.keys(splitDealMoney(o).money) : []);
/** A patch that removes these keys when written with merge. */
const removing = (store, keys) => Object.fromEntries(keys.map((k) => [k, store.deleteField()]));
const label = (d) => [d.playerName, d.clubName].filter(Boolean).join(' ↔ ') || d.id;

async function plan(store) {
  const [deals, money, audit, sidecars] = await Promise.all([store.load('deals'), store.load(DEAL_MONEY), store.load('audit'), store.load(DEAL_MONEY_AUDIT)]);
  const moneyById = new Map(money.map((m) => [m.id, m]));
  const dealIds = new Set(deals.map((d) => d.id));
  const haveSidecar = new Set(sidecars.map((s) => s.id));
  const writes = [];
  const notes = [];
  const counts = { deals: deals.length, dealsWithMoney: 0, keysMoved: 0, conflicts: 0, auditRows: 0, sidecars: 0, byField: Object.fromEntries(DEAL_MONEY_FIELDS.map((k) => [k, 0])), orphanMoney: 0 };

  // 1. The deals: their money moves to deal_money/{id} and leaves the deal.
  for (const d of deals) {
    const legacy = pickDealMoney(d);
    const keys = Object.keys(legacy);
    if (!keys.length) continue;
    counts.dealsWithMoney += 1;
    const stored = pickDealMoney(moneyById.get(d.id) || {});
    const add = Object.fromEntries(keys.filter((k) => !(k in stored)).map((k) => [k, legacy[k]]));
    const clash = keys.filter((k) => k in stored && !same(stored[k], legacy[k]));
    for (const k of keys) counts.byField[k] += 1;
    counts.keysMoved += Object.keys(add).length;
    if (clash.length) {
      counts.conflicts += clash.length;
      if (notes.length < NOTES_MAX) notes.push(`${label(d)}: ${clash.join(', ')} שונה בשני המקומות — נשאר הערך של deal_money`);
    }
    if (Object.keys(add).length || !moneyById.has(d.id)) writes.push([DEAL_MONEY, d.id, { dealId: d.id, ...add, migratedAt: store.now(), migratedBy: id }, true]);
    writes.push(['deals', d.id, removing(store, keys), true]);
  }

  // 2. The audit rows of a deal: the values go to the sidecar, the row keeps the field names.
  for (const r of audit) {
    if (r.collection !== 'deals' || r.moneyRedacted) continue;
    const before = moneyKeysOf(r.before);
    const after = moneyKeysOf(r.after);
    if (!before.length && !after.length) continue;
    counts.auditRows += 1;
    if (!haveSidecar.has(r.id)) {
      counts.sidecars += 1;
      writes.push([DEAL_MONEY_AUDIT, r.id, {
        auditId: r.id, dealId: r.docId || '', collection: 'deals', action: r.action || 'update',
        before: before.length ? splitDealMoney(r.before).money : null,
        after: after.length ? splitDealMoney(r.after).money : null,
        at: r.at || null, migratedBy: id,
      }, false]);
    }
    writes.push(['audit', r.id, {
      ...(before.length ? { before: removing(store, before) } : {}),
      ...(after.length ? { after: removing(store, after) } : {}),
      moneyRedacted: true, moneyFields: [...new Set([...before, ...after])],
    }, true]);
  }

  counts.orphanMoney = money.filter((m) => !dealIds.has(m.id)).length;
  if (counts.orphanMoney) notes.push(`${counts.orphanMoney} מסמכי כסף בלי עסקה (יימחקו בניקוי הלילי)`);
  const report = {
    summary: `${counts.dealsWithMoney} עסקאות: הכסף עובר ל-deal_money (${counts.keysMoved} שדות${counts.conflicts ? `, ${counts.conflicts} סתירות — נשאר הערך של deal_money` : ''}); ${counts.auditRows} שורות ביומן מוסתרות (${counts.sidecars} ערכים נשמרים בצד).`,
    counts,
    notes,
  };
  return { report, writes };
}

/**
 * The way back (docs/runbooks.md): each deal_money document's money goes back on its deal, and each
 * audit row's values come back from its sidecar. deal_money and deal_money_audit are left as they are
 * (the code still reads deals/{id} as the fallback), so running it twice is harmless.
 * → { report, writes } like plan; run the writes with store.set and store.flush.
 */
async function reverse(store) {
  const [deals, money, audit, sidecars] = await Promise.all([store.load('deals'), store.load(DEAL_MONEY), store.load('audit'), store.load(DEAL_MONEY_AUDIT)]);
  const dealIds = new Set(deals.map((d) => d.id));
  const rows = new Map(audit.map((r) => [r.id, r]));
  const writes = [];
  let dealsBack = 0;
  let rowsBack = 0;
  for (const m of money) {
    const back = pickDealMoney(m);
    if (!dealIds.has(m.id) || !Object.keys(back).length) continue;
    writes.push(['deals', m.id, back, true]);
    dealsBack += 1;
  }
  for (const s of sidecars) {
    const r = rows.get(s.id);
    if (!r || r.collection !== 'deals' || !r.moneyRedacted) continue;
    writes.push(['audit', s.id, {
      ...(s.before ? { before: s.before } : {}), ...(s.after ? { after: s.after } : {}),
      moneyRedacted: store.deleteField(), moneyFields: store.deleteField(),
    }, true]);
    rowsBack += 1;
  }
  return { report: { summary: `${dealsBack} עסקאות מקבלות את הכסף בחזרה; ${rowsBack} שורות ביומן מקבלות את הערכים בחזרה.`, counts: { dealsBack, rowsBack }, notes: [] }, writes };
}

module.exports = { id, title, plan, reverse };
