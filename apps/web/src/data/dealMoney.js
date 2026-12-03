// A deal's money in the browser: deal_money/{dealId} (payments, commissionTerms,
// commission, transferFee, salary). This file is the only one that names the
// collection, and nothing imports it statically: a screen loads it with
// import('data/dealMoney') only when can(role, 'money') (lib/useDealMoney.js),
// and every function here checks the role again, so a manager's or a viewer's
// browser never subscribes to it (data/__tests__/dealMoneyBoundary.test.js).
// The keys and the merge are the domain's (packages/domain/src/dealMoney.ts);
// the server side is netlify/functions/lib/deal-money.js.
//
// Every change writes one audit row with field names only (collection
// 'deal_money', moneyRedacted), readable by every role, and the values in
// deal_money_audit/{auditId}, read only by an admin's undo.
import {
  collection, doc, onSnapshot, getDoc, deleteDoc, writeBatch, setDoc, updateDoc, deleteField, serverTimestamp,
} from 'firebase/firestore';
import { db } from 'lib/firebase';
import { currentUserMeta, canEditNow, PATHS } from 'lib/db';
import { can, cleanPayment, paymentsOf, israelDate, pickDealMoney, splitDealMoney, isDealMoneyKey } from '@goldas/domain';

const DEAL_MONEY = 'deal_money';
const DEAL_MONEY_AUDIT = 'deal_money_audit';

const mayMoney = () => can(currentUserMeta().role, 'money');
const assertMoney = () => {
  if (!mayMoney()) throw new Error("Only an admin can see or change a deal's money.");
  if (!canEditNow()) throw new Error('View-only access: you do not have permission to make changes.');
};
// Firestore values (Timestamps) as plain JSON, for the audit sidecar.
const plain = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v, (k, x) => (x && typeof x === 'object' && typeof x.toDate === 'function' ? x.toDate().toISOString() : x))));

/**
 * Every deal_money document, as a Map dealId → money, for a role with 'money'.
 * For anyone else the callback gets null once and nothing is subscribed.
 */
export const listenDealMoney = (callback) => {
  if (!mayMoney()) { callback(null); return () => {}; }
  return onSnapshot(collection(db, DEAL_MONEY),
    (snap) => callback(new Map(snap.docs.map((d) => [d.id, d.data()]))),
    (err) => { console.error('Firestore error:', DEAL_MONEY, err); callback(new Map()); });
};

/**
 * Changes the money of one deal. `change(current)` gets the deal's money as it
 * is stored now (deal_money/{id}, falling back to money still on the deal) and
 * returns the keys to set. Money still on deals/{id} moves over in the same
 * batch and is deleted from the deal.
 */
const writeMoney = async (dealId, change, { name = '' } = {}) => {
  assertMoney();
  const id = String(dealId);
  const { email, name: byName } = currentUserMeta();
  const moneyRef = doc(db, DEAL_MONEY, id);
  const dealRef = doc(db, PATHS.DEALS, id);
  const [mSnap, dSnap] = await Promise.all([getDoc(moneyRef), getDoc(dealRef)]);
  const stored = pickDealMoney(mSnap.exists() ? mSnap.data() : {});
  const legacy = pickDealMoney(dSnap.exists() ? dSnap.data() : {});
  const current = { ...legacy, ...stored };
  const { money: patch } = splitDealMoney(change(current) || {});
  if (!Object.keys(patch).length) return null;
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, current[k] === undefined ? null : plain(current[k])]));
  const write = { dealId: id, ...patch, updatedAt: serverTimestamp(), lastEditedBy: email, lastEditedByName: byName };
  for (const [k, v] of Object.entries(legacy)) if (!(k in patch) && !(k in stored)) write[k] = v;
  const batch = writeBatch(db);
  batch.set(moneyRef, write, { merge: true });
  if (Object.keys(legacy).length) batch.update(dealRef, Object.fromEntries(Object.keys(legacy).map((k) => [k, deleteField()])));
  const auditRef = doc(collection(db, 'audit'));
  const dealName = name || (dSnap.exists() ? [dSnap.data().playerName, dSnap.data().clubName].filter(Boolean).join(' ↔ ') : '');
  batch.set(auditRef, {
    action: 'update', collection: DEAL_MONEY, docId: id, name: dealName, fields: Object.keys(patch), moneyRedacted: true,
    before: null, after: null, by: email, byName, via: 'web', at: serverTimestamp(),
  });
  batch.set(doc(db, DEAL_MONEY_AUDIT, auditRef.id), {
    auditId: auditRef.id, dealId: id, collection: DEAL_MONEY, before, after: plain(patch), at: serverTimestamp(),
  });
  await batch.commit();
  return { before, after: patch, auditId: auditRef.id };
};

/** A new deal's transfer fee and salary, copied from its player (data/deals.js openDeal, admins only). */
export const openDealMoney = (dealId, { transferFee = '', salary = '' } = {}, name = '') =>
  writeMoney(dealId, () => ({ transferFee, salary }), { name });

// ── Payments (components/finance/PaymentBits.jsx, through data/deals.js) ──

const cleanOrThrow = (raw, by) => {
  const r = cleanPayment(raw, { by });
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.payment;
};
const label = (deal) => [deal && deal.playerName, deal && deal.clubName].filter(Boolean).join(' ↔ ');

export const addPayment = (deal, raw) => {
  const { email } = currentUserMeta();
  const p = cleanOrThrow({ ...raw, id: '' }, email);
  return writeMoney(deal.id, (cur) => ({ payments: [...paymentsOf(cur), p] }), { name: label(deal) });
};

export const updatePayment = (deal, id, patch) => writeMoney(deal.id, (cur) => {
  const list = paymentsOf(cur);
  const was = list.find((p) => p.id === id);
  if (!was) throw new Error('payment not found');
  const next = cleanOrThrow({ ...was, ...patch, id }, was.createdBy);
  return { payments: list.map((p) => (p.id === id ? next : p)) };
}, { name: label(deal) });

export const deletePayment = (deal, id) =>
  writeMoney(deal.id, (cur) => ({ payments: paymentsOf(cur).filter((p) => p.id !== id) }), { name: label(deal) });

/** Mark a payment paid on `paidAt` (default today, Israel). An amount below the total makes it partial. */
export const markPaid = (deal, id, { paidAt, amount } = {}) =>
  updatePayment(deal, id, { paidAt: paidAt || israelDate(new Date()), paidAmount: amount ?? null });

// ── Undo of an audit row that changed money (data/golda.js undoGoldaAction) ──

/** Puts money values back on deal_money/{dealId} (null: the key is removed) and clears them from the deal. */
const restoreMoney = async (dealId, values) => {
  const keys = Object.keys(values || {}).filter((k) => isDealMoneyKey(k) && !k.includes('.'));
  if (!keys.length) return 0;
  const id = String(dealId);
  const { email, name } = currentUserMeta();
  const write = { dealId: id, updatedAt: serverTimestamp(), lastEditedBy: email, lastEditedByName: name };
  for (const k of keys) write[k] = values[k] === null || values[k] === undefined ? deleteField() : values[k];
  await setDoc(doc(db, DEAL_MONEY, id), write, { merge: true });
  const dSnap = await getDoc(doc(db, PATHS.DEALS, id));
  const legacy = Object.keys(pickDealMoney(dSnap.exists() ? dSnap.data() : {})).filter((k) => keys.includes(k));
  if (legacy.length) await updateDoc(doc(db, PATHS.DEALS, id), Object.fromEntries(legacy.map((k) => [k, deleteField()])));
  return keys.length;
};

/**
 * Undoes the money part of an audit row, as Golda's own undo does (lib/wa-agent.js reverse):
 * a 'deal_money' row puts its sidecar's before back; a row of 'deals' puts back the money keys
 * that it changed (in both before and after), from the sidecar when migration 011 redacted it.
 * Returns the row with only what is left to undo on the deal itself (before without money).
 */
export const undoMoneyChange = async (entry) => {
  assertMoney();
  const redacted = entry.collection === DEAL_MONEY || entry.moneyRedacted;
  let side = null;
  if (redacted) {
    const s = await getDoc(doc(db, DEAL_MONEY_AUDIT, entry.id));
    if (!s.exists()) throw new Error('The money values of this change are missing; nothing was undone.');
    side = s.data();
  }
  if (entry.collection === DEAL_MONEY) {
    await restoreMoney(entry.docId || side.dealId, side.before || {});
    return { ...entry, before: {} };
  }
  if (entry.action === 'update') {
    const before = side ? (side.before || {}) : splitDealMoney(entry.before || {}).money;
    const after = side ? (side.after || {}) : splitDealMoney(entry.after || {}).money;
    const changed = Object.keys(before).filter((k) => k in after);
    if (changed.length) await restoreMoney(entry.docId, Object.fromEntries(changed.map((k) => [k, before[k]])));
  }
  return { ...entry, before: splitDealMoney(entry.before || {}).rest };
};

/** Deletes a purged deal's money document (data/recycle.js purgeItem; the nightly sweep is the safety net). */
export const purgeDealMoney = async (dealId) => {
  if (!mayMoney()) throw new Error('Only an admin can delete permanently.');
  await deleteDoc(doc(db, DEAL_MONEY, String(dealId)));
};
