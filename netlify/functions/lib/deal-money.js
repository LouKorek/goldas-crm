// A deal's money on the server: deal_money/{dealId} (payments, commissionTerms,
// commission, transferFee, salary), never on deals/{id}, so a manager's or a
// viewer's browser, which reads deals, never downloads it. The keys and the
// merge are the domain's (packages/domain/src/dealMoney.ts). Permissions stay
// in code: a reader without can(role, 'money') never reads this collection.
//
//   loadMoney(db)                          → Map dealId → money document
//   withMoney(db, deals|deal, role)        → the deals with their money for a role with 'money'
//                                            (a deal_money key wins, a legacy key on the deal is the
//                                            fallback), the deals without money for anyone else
//                                            (and deal_money is not read at all)
//   writeDealMoney(db, id, patch, opts)    → sets the money keys of patch on deal_money/{id}, moves any
//                                            legacy money still on deals/{id} there and deletes it from
//                                            the deal; with opts.audit, one audit row with field names
//                                            only (collection 'deal_money', moneyRedacted) and the values
//                                            in deal_money_audit/{auditId}
//   restoreDealMoney(db, id, values, opts) → puts values back (null: the key is removed), for undo
//   reverseMoneyAudit(db, row, rowId, o)   → undoes one audit row from its sidecar's before
//   moneyAuditOf(db, rowId)                → the sidecar of an audit row (or null)
//   purgeDealMoney(db, id)                 → deletes deal_money/{id} (the deal was purged)
//   sweep(db, opts)                        → nightly: money left on a deal moves to deal_money (the
//                                            money document's key wins), money of a deal that no longer
//                                            exists is deleted
//   splitBackupRows(rows)                  → backup rows ({ p, d }) as they are restored now: a deal row's
//                                            money goes on its deal_money row (that row's own key wins)
//   backupMoneyWrites(legacy, stored)      → the same for a restore that streams: the deal_money writes
//                                            left once every row is written
const { can, splitDealMoney, pickDealMoney, stripDealMoney, mergeDealMoney, mergeOneDealMoney, isDealMoneyKey } = require('@goldas/domain');

const DEAL_MONEY = 'deal_money';
const DEAL_MONEY_AUDIT = 'deal_money_audit';

const fieldValue = (admin) => (admin && admin.firestore && admin.firestore.FieldValue) || require('./firestore.js').admin.firestore.FieldValue;
const stamp = (FieldValue) => (FieldValue && FieldValue.serverTimestamp ? FieldValue.serverTimestamp() : new Date().toISOString());
// Firestore values (Timestamps) as plain JSON, for an audit sidecar.
const plain = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v, (k, x) => (x && typeof x === 'object' && typeof x.toDate === 'function' ? x.toDate().toISOString() : x))));

async function loadMoney(db) {
  const snap = await db.collection(DEAL_MONEY).get();
  return new Map(snap.docs.map((d) => [d.id, d.data()]));
}

async function moneyOf(db, dealId) {
  if (!dealId) return null;
  const s = await db.collection(DEAL_MONEY).doc(String(dealId)).get();
  return s.exists ? s.data() : null;
}

/** The deals (an array, or one deal) with their money for a role with 'money'; without it, stripped and deal_money unread. */
async function withMoney(db, deals, role) {
  if (!deals) return deals;
  if (!can(role, 'money')) return Array.isArray(deals) ? deals.map(stripDealMoney) : stripDealMoney(deals);
  if (Array.isArray(deals)) return deals.length ? mergeDealMoney(deals, await loadMoney(db)) : deals;
  return mergeOneDealMoney(deals, await moneyOf(db, deals.id));
}

// "payments.0" → the whole payments list with that one entry changed: deal_money keeps whole fields.
function applyKey(current, key, value) {
  const parts = key.split('.');
  if (parts.length === 1) return [key, value];
  const top = parts[0];
  const root = current[top] && typeof current[top] === 'object' ? JSON.parse(JSON.stringify(current[top])) : {};
  let o = root;
  for (const p of parts.slice(1, -1)) o = o[p] = o[p] && typeof o[p] === 'object' ? o[p] : {};
  o[parts[parts.length - 1]] = value;
  return [top, root];
}

/**
 * Sets the money keys of `patch` on deal_money/{dealId}. Keys of patch that are not money are ignored.
 *   opts.admin     the firebase-admin the caller uses (its FieldValue)
 *   opts.by/byName who, stamped on the money document
 *   opts.audit     (entry, batch) → { id } — writes the audit row (the caller's own: Golda's, the app's)
 *   opts.batch     the batch id of a change made of several rows (undo takes them back together)
 *   opts.name      the record's name for the audit row (the Actions tab shows it without reading money)
 * Returns { before, after, auditId } (before: the values replaced, null where there was none).
 */
async function writeDealMoney(db, dealId, patch, opts = {}) {
  const { admin, by = '', byName = '', audit = null, batch = null, name = '', summary = '' } = opts;
  const FieldValue = fieldValue(admin);
  const { money } = splitDealMoney(patch);
  if (!Object.keys(money).length) return null;
  const id = String(dealId);
  const ref = db.collection(DEAL_MONEY).doc(id);
  const dealRef = db.collection('deals').doc(id);
  const [mSnap, dSnap] = await Promise.all([ref.get(), dealRef.get()]);
  const stored = pickDealMoney(mSnap.exists ? mSnap.data() : {});
  const legacy = pickDealMoney(dSnap.exists ? dSnap.data() : {});
  const current = { ...legacy, ...stored };
  const next = {};
  for (const [k, v] of Object.entries(money)) {
    const [top, value] = applyKey({ ...current, ...next }, k, v);
    next[top] = value;
  }
  const before = Object.fromEntries(Object.keys(next).map((k) => [k, current[k] === undefined ? null : plain(current[k])]));
  const write = { dealId: id, ...next, updatedAt: stamp(FieldValue), lastEditedBy: by, lastEditedByName: byName };
  // Money still on the deal (written before migration 011) moves over with this write.
  for (const [k, v] of Object.entries(legacy)) if (!(k in next) && !(k in stored)) write[k] = v;
  await ref.set(write, { merge: true });
  if (Object.keys(legacy).length) await dealRef.update(Object.fromEntries(Object.keys(legacy).map((k) => [k, FieldValue.delete()])));
  const after = plain(next);
  let auditId = null;
  if (typeof audit === 'function') {
    const row = await audit({ action: 'update', collection: DEAL_MONEY, docId: id, name, fields: Object.keys(next), moneyRedacted: true,
      before: null, after: null, ...(summary ? { summary } : {}) }, batch);
    auditId = row && row.id ? row.id : null;
    if (auditId) await db.collection(DEAL_MONEY_AUDIT).doc(auditId).set({ auditId, dealId: id, collection: DEAL_MONEY, before, after, at: stamp(FieldValue) });
  }
  return { before, after, auditId };
}

/** Puts money values back on deal_money/{dealId} (null or undefined: the key is removed) and clears them from the deal. */
async function restoreDealMoney(db, dealId, values, opts = {}) {
  const { admin, by = '', byName = '' } = opts;
  const FieldValue = fieldValue(admin);
  const keys = Object.keys(values || {}).filter((k) => isDealMoneyKey(k) && !k.includes('.'));
  if (!keys.length) return 0;
  const id = String(dealId);
  const write = { dealId: id, updatedAt: stamp(FieldValue), lastEditedBy: by, lastEditedByName: byName };
  for (const k of keys) write[k] = values[k] === null || values[k] === undefined ? FieldValue.delete() : values[k];
  await db.collection(DEAL_MONEY).doc(id).set(write, { merge: true });
  const dSnap = await db.collection('deals').doc(id).get();
  const legacy = Object.keys(pickDealMoney(dSnap.exists ? dSnap.data() : {})).filter((k) => keys.includes(k));
  if (legacy.length) await db.collection('deals').doc(id).update(Object.fromEntries(legacy.map((k) => [k, FieldValue.delete()])));
  return keys.length;
}

async function moneyAuditOf(db, rowId) {
  if (!rowId) return null;
  const s = await db.collection(DEAL_MONEY_AUDIT).doc(String(rowId)).get();
  return s.exists ? s.data() : null;
}

/**
 * Undoes the money of one audit row: its sidecar's before goes back on deal_money/{docId}.
 * A row of 'deals' that migration 011 redacted has its money in the sidecar too.
 * Returns the number of keys put back; throws when the row changed money and its values are missing.
 */
async function reverseMoneyAudit(db, row, rowId, opts = {}) {
  const side = await moneyAuditOf(db, rowId);
  if (!side) {
    if (row && (row.collection === DEAL_MONEY || row.moneyRedacted)) throw new Error('the money values of this change are missing; nothing was undone');
    return 0;
  }
  if (row && row.action !== 'update') return 0;   // a deal created or deleted: its money document was never removed
  return restoreDealMoney(db, (row && row.docId) || side.dealId, side.before || {}, opts);
}

// ── backups (lib/backup.js, scripts/restore-backup.mjs) ─────────────────────
const isDealRow = (p) => /^deals\/[^/]+$/.test(String(p || ''));
const isMoneyRow = (p) => /^deal_money\/[^/]+$/.test(String(p || ''));
const idOf = (p) => String(p).split('/')[1];

/** A backup row of deals/{id} without its money, and the money ({} when it carried none). Other rows: as they are. */
function splitBackupRow(row) {
  if (!row || !isDealRow(row.p)) return { row, money: {} };
  const { rest, money } = splitDealMoney(row.d || {});
  return Object.keys(money).length ? { row: { ...row, d: rest }, money } : { row, money: {} };
}

/**
 * The deal_money writes for money a backup still kept on its deals (taken before migration 011).
 *   legacy  Map dealId → the money that was on the deal row
 *   stored  Map dealId → the keys of the backup's own deal_money row (when it has one)
 * → [{ p, d, merge }]: with no deal_money row in the backup the document is put back as the deal had it
 * (merge false); with one, only the keys it lacks are added (its own key wins, as in the migration).
 */
function backupMoneyWrites(legacy, stored) {
  return [...legacy].map(([id, money]) => {
    const have = stored.get(id);
    if (!have) return { p: `${DEAL_MONEY}/${id}`, d: { dealId: id, ...money }, merge: false };
    const add = Object.fromEntries(Object.entries(money).filter(([k]) => !have.has(k)));
    return Object.keys(add).length ? { p: `${DEAL_MONEY}/${id}`, d: add, merge: true } : null;
  }).filter(Boolean);
}

/** Backup rows as they are restored now: no money on a deal row; it is on that deal's deal_money row. */
function splitBackupRows(rows) {
  const legacy = new Map();
  const out = (rows || []).map((r) => {
    const { row, money } = splitBackupRow(r);
    if (Object.keys(money).length) legacy.set(idOf(r.p), money);
    return row;
  });
  const stored = new Map(out.filter((r) => isMoneyRow(r.p)).map((r) => [idOf(r.p), new Set(Object.keys(r.d || {}))]));
  for (const w of backupMoneyWrites(legacy, stored)) {
    const own = w.merge ? out.find((r) => r.p === w.p) : null;
    if (own) own.d = { ...own.d, ...w.d };
    else out.push({ p: w.p, d: w.d });
  }
  return out;
}

async function purgeDealMoney(db, dealId) {
  if (!dealId) return;
  await db.collection(DEAL_MONEY).doc(String(dealId)).delete();
}

/** The night's safety net: money left on deals moves to deal_money; money of a deal that is gone is deleted. */
async function sweep(db, opts = {}) {
  const FieldValue = fieldValue(opts.admin);
  const [deals, money] = await Promise.all([db.collection('deals').get(), db.collection(DEAL_MONEY).get()]);
  const have = new Map(money.docs.map((d) => [d.id, d.data()]));
  let moved = 0;
  let orphans = 0;
  for (const d of deals.docs) {
    const legacy = pickDealMoney(d.data());
    if (!Object.keys(legacy).length) continue;
    const stored = pickDealMoney(have.get(d.id) || {});
    const add = Object.fromEntries(Object.entries(legacy).filter(([k]) => !(k in stored)));
    await db.collection(DEAL_MONEY).doc(d.id).set({ dealId: d.id, ...add, updatedAt: stamp(FieldValue) }, { merge: true });
    await db.collection('deals').doc(d.id).update(Object.fromEntries(Object.keys(legacy).map((k) => [k, FieldValue.delete()])));
    moved += 1;
  }
  const ids = new Set(deals.docs.map((d) => d.id));
  for (const d of money.docs) {
    if (ids.has(d.id)) continue;
    await db.collection(DEAL_MONEY).doc(d.id).delete();
    orphans += 1;
  }
  return { moved, orphans };
}

module.exports = {
  DEAL_MONEY, DEAL_MONEY_AUDIT, loadMoney, moneyOf, withMoney, writeDealMoney, restoreDealMoney, reverseMoneyAudit, moneyAuditOf, purgeDealMoney, sweep,
  splitBackupRow, splitBackupRows, backupMoneyWrites, isDealRow, isMoneyRow,
};
