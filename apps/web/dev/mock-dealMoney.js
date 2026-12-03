// Harness stand-in for data/dealMoney: the money of the dev fixtures' deals
// (FIXTURES.deal_money), behind the same role check as the real file. It marks
// when it is loaded and when it listens, so scripts/money-harness-check.mjs can
// see that a manager's page never loads it and an admin's does.
import { can, cleanPayment, paymentsOf, israelDate, splitDealMoney } from '@goldas/domain';
import { FIXTURES } from './fixtures.js';
import { currentUserMeta, listenCollection, updateDoc_ } from 'lib/db';

const MONEY = 'deal_money';
window.__dealMoney = { loaded: true, listens: 0 };
const mayMoney = () => can(currentUserMeta().role, 'money');
const assertMoney = () => { if (!mayMoney()) throw new Error("Only an admin can see or change a deal's money."); };

export const listenDealMoney = (callback) => {
  if (!mayMoney()) { callback(null); return () => {}; }
  window.__dealMoney.listens += 1;
  return listenCollection(MONEY, (rows) => callback(new Map(rows.map((r) => [r.id, r]))));
};

const writeMoney = async (dealId, change) => {
  assertMoney();
  const id = String(dealId);
  const rows = FIXTURES[MONEY] = FIXTURES[MONEY] || [];
  if (!rows.some((r) => r.id === id)) rows.push({ id, dealId: id });
  const current = rows.find((r) => r.id === id);
  const { money } = splitDealMoney(change(current) || {});
  if (Object.keys(money).length) await updateDoc_(MONEY, id, money);
  return { after: money };
};

export const openDealMoney = (dealId, { transferFee = '', salary = '' } = {}) => writeMoney(dealId, () => ({ transferFee, salary }));

const cleanOrThrow = (raw, by) => {
  const r = cleanPayment(raw, { by });
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.payment;
};
export const addPayment = (deal, raw) => {
  const p = cleanOrThrow({ ...raw, id: '' }, currentUserMeta().email);
  return writeMoney(deal.id, (cur) => ({ payments: [...paymentsOf(cur), p] }));
};
export const updatePayment = (deal, id, patch) => writeMoney(deal.id, (cur) => {
  const list = paymentsOf(cur);
  const was = list.find((p) => p.id === id);
  if (!was) throw new Error('payment not found');
  return { payments: list.map((p) => (p.id === id ? cleanOrThrow({ ...was, ...patch, id }, was.createdBy) : p)) };
});
export const deletePayment = (deal, id) => writeMoney(deal.id, (cur) => ({ payments: paymentsOf(cur).filter((p) => p.id !== id) }));
export const markPaid = (deal, id, { paidAt, amount } = {}) => updatePayment(deal, id, { paidAt: paidAt || israelDate(new Date()), paidAmount: amount ?? null });
export const undoMoneyChange = async (entry) => { assertMoney(); return { ...entry, before: {} }; };
export const purgeDealMoney = async (dealId) => { assertMoney(); FIXTURES[MONEY] = (FIXTURES[MONEY] || []).filter((r) => r.id !== String(dealId)); };
