// A deal's money lives in its own document, deal_money/{dealId}, and never on
// deals/{id}. The deal board, the alerts and every screen read deals for every
// role; the money document is read only by a role with 'money' (the web's
// data/dealMoney.js, the functions' lib/deal-money.js). These helpers are the
// one place that knows which keys move and how the two are put back together.
//
//   deal_money/{dealId}        { dealId, payments, commissionTerms, commission, transferFee, salary,
//                                updatedAt, lastEditedBy, lastEditedByName }
//   deal_money_audit/{auditId} the before / after values of an audit row that changed money
//                              (the row itself, readable by every role, carries field names only)
import { DEAL_MONEY_FIELDS } from './permissions.js';

export const DEAL_MONEY_COLLECTION = 'deal_money';
export const DEAL_MONEY_AUDIT_COLLECTION = 'deal_money_audit';

type Rec = Record<string, unknown>;

/** Whether a key of a deal (or of a patch to one) is money. A dotted key ("payments.0") counts by its first part. */
export const isDealMoneyKey = (key: unknown): boolean =>
  (DEAL_MONEY_FIELDS as readonly string[]).includes(String(key ?? '').split('.')[0]);

/**
 * Splits a deal, or a patch to one, into what stays on deals/{id} (rest) and
 * what goes to deal_money/{id} (money). Keys are kept as given, dotted ones included.
 */
export function splitDealMoney<T extends Rec>(patch: T | null | undefined): { rest: Rec; money: Rec } {
  const entries = Object.entries(patch || {});
  return {
    rest: Object.fromEntries(entries.filter(([k]) => !isDealMoneyKey(k))),
    money: Object.fromEntries(entries.filter(([k]) => isDealMoneyKey(k))),
  };
}

/** The money keys of a record that are set (undefined is not set; null is). */
export function pickDealMoney(doc: Rec | null | undefined): Rec {
  if (!doc || typeof doc !== 'object') return {};
  return Object.fromEntries(DEAL_MONEY_FIELDS.filter((k) => doc[k] !== undefined).map((k) => [k, doc[k]]));
}

/** Whether a record still carries any money key. */
export const hasDealMoney = (doc: Rec | null | undefined): boolean => Object.keys(pickDealMoney(doc)).length > 0;

/** A deal without its money keys (a copy; dotted keys included). */
export function stripDealMoney<T extends Rec>(deal: T): T {
  if (!deal || typeof deal !== 'object') return deal;
  if (!Object.keys(deal).some(isDealMoneyKey)) return deal;
  return splitDealMoney(deal).rest as T;
}

type MoneyIndex = Map<string, Rec> | Record<string, Rec> | null | undefined;
const moneyFor = (byId: MoneyIndex, id: unknown): Rec | null => {
  if (!byId || id === undefined || id === null) return null;
  const v = byId instanceof Map ? byId.get(String(id)) : (byId as Record<string, Rec>)[String(id)];
  return v && typeof v === 'object' ? v : null;
};

/**
 * One deal with its money: each money key of deal_money/{id} wins; a key the
 * money document does not have falls back to the deal's own (a deal written
 * before migration 011 moved it). A null on the money document is a value.
 */
export function mergeOneDealMoney<T extends Rec>(deal: T, money: Rec | null | undefined): T {
  if (!deal || !money) return deal;
  const own = pickDealMoney(money);
  return Object.keys(own).length ? { ...deal, ...own } : deal;
}

/**
 * The deals with their money, from an index of deal_money documents by deal id
 * (a Map or a plain object). With no index (null: the reader has no 'money',
 * or it has not loaded yet) the deals come back as they are.
 */
export function mergeDealMoney<T extends Rec>(deals: T[] | null | undefined, byId: MoneyIndex): T[] | null | undefined {
  if (!deals || !byId) return deals;
  return deals.map((d) => mergeOneDealMoney(d, moneyFor(byId, d && d.id)));
}
