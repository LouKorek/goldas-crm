import { describe, it, expect } from 'vitest';
import {
  DEAL_MONEY_COLLECTION, DEAL_MONEY_AUDIT_COLLECTION, splitDealMoney, mergeDealMoney, mergeOneDealMoney, stripDealMoney,
  pickDealMoney, hasDealMoney, isDealMoneyKey,
} from '../dealMoney';
import { isDealMoneyField, DEAL_MONEY_FIELDS } from '../permissions';
import { paymentRows, financeTotals } from '../engines/finance';
import { computeAlerts } from '../engines/alerts';
import { forecastCommission, type ForecastReaders } from '../engines/commissionForecast';

// Money moved out of deals/{id} into deal_money/{id} (migration 011): the
// helpers that split a deal and put it back, and the engines that must give
// the same answers on merge(split(deal)) as they gave on the deal itself.

const NOON = new Date('2026-11-25T10:00:00Z');
const TODAY = '2026-11-25';
const AMOUNT = 5000;
const SECOND = 3000;
const PAID_PART = 1000;
const FEE = 1000000;
const PERCENT = 10;
const FIXED = 15000;
const MONTHS = 12;

const pay = (id: string, dueDate: string, extra: Record<string, unknown> = {}) => ({
  id, label: 'עמלה', amount: AMOUNT, currency: 'EUR', dueDate, payer: { kind: 'club', name: 'מכבי חיפה' }, paidAt: null, paidAmount: null, note: '',
  createdBy: 'lou@example.com', createdAt: '2026-09-01T09:00:00Z', ...extra,
});
const DEALS = [
  {
    id: 'a', playerName: 'Player a', clubName: 'Club a', stage: 'Contract Signed', enteredStageAt: '2026-09-01',
    payments: [pay('late', '2026-11-20'), pay('soon', '2026-11-28', { amount: SECOND }), pay('part', '2026-11-10', { paidAt: '2026-11-10', paidAmount: PAID_PART })],
    commissionTerms: { kind: 'percent', percent: PERCENT, base: 'fee', currency: 'EUR', years: 1, note: '', expectedClose: '2027-01-15' },
    commission: '10% of the fee', transferFee: 'F1M', salary: '',
  },
  {
    id: 'b', playerName: 'Player b', clubName: 'Club b', stage: 'Negotiation', enteredStageAt: '2026-11-01',
    commissionTerms: { kind: 'fixed', amount: AMOUNT, currency: 'USD', years: 1, note: '', expectedClose: '2027-02-10' }, commission: '$5,000',
  },
  { id: 'c', playerName: 'Player c', clubName: 'Club c', stage: 'Initial Talks', enteredStageAt: '2026-10-01', commission: '€15,000' },
  { id: 'd', playerName: 'Player d', clubName: 'Club d', stage: 'Offered to Club', enteredStageAt: '2026-10-01' },
];
const readers: ForecastReaders = {
  figure: (t) => (t === 'F1M' ? { amount: FEE, currency: 'EUR', assumed: [], text: 'F1M' } : null),
  commission: (t) => (t === '€15,000' ? { amount: FIXED, currency: 'EUR', assumed: [], text: '€15,000' } : null),
};

/** What migration 011 does to the data: deals keep the rest, deal_money/{id} the money. */
const migrate = (deals: Array<Record<string, unknown>>) => {
  const rest = deals.map((d) => splitDealMoney(d).rest);
  const byId = new Map(deals.map((d) => [String(d.id), { dealId: d.id, ...splitDealMoney(d).money }]));
  return { rest, byId };
};

describe('splitDealMoney / stripDealMoney / pickDealMoney', () => {
  it('names the two collections', () => {
    expect(DEAL_MONEY_COLLECTION).toBe('deal_money');
    expect(DEAL_MONEY_AUDIT_COLLECTION).toBe('deal_money_audit');
  });

  it('moves every money key, and a dotted key by its first part', () => {
    const { rest, money } = splitDealMoney({
      stage: 'Negotiation', payments: [], 'payments.0': { id: 'x' }, commissionTerms: null, 'commissionTerms.percent': PERCENT,
      commission: '8%', transferFee: '1M', salary: '20K', commissionNote: 'not money', notes: 'n',
    });
    expect(Object.keys(money).sort()).toEqual(['commission', 'commissionTerms', 'commissionTerms.percent', 'payments', 'payments.0', 'salary', 'transferFee']);
    expect(rest).toEqual({ stage: 'Negotiation', commissionNote: 'not money', notes: 'n' });
    expect(isDealMoneyKey('payments.3.amount')).toBe(true);
    expect(isDealMoneyKey('paymentsNote')).toBe(false);
  });

  it('splits nothing out of an empty or missing patch', () => {
    expect(splitDealMoney(null)).toEqual({ rest: {}, money: {} });
    expect(splitDealMoney({})).toEqual({ rest: {}, money: {} });
  });

  it('strips a deal without touching the original, and returns a deal with no money as it is', () => {
    const deal = { id: 'a', stage: 'Negotiation', payments: [pay('p', '2026-12-01')], salary: '' };
    const out = stripDealMoney(deal);
    expect(out).toEqual({ id: 'a', stage: 'Negotiation' });
    expect(deal.payments).toHaveLength(1);
    const plain = { id: 'z', stage: 'Negotiation' };
    expect(stripDealMoney(plain)).toBe(plain);
  });

  it('picks the money keys that are set; null is a value, undefined is not', () => {
    expect(pickDealMoney({ id: 'a', commission: null, salary: undefined, payments: [] })).toEqual({ commission: null, payments: [] });
    expect(pickDealMoney(null)).toEqual({});
    expect(hasDealMoney({ id: 'a', stage: 'x' })).toBe(false);
    expect(hasDealMoney({ id: 'a', transferFee: '' })).toBe(true);
  });
});

describe('mergeDealMoney', () => {
  it('puts the money back on each deal, from a Map or a plain object', () => {
    const { rest, byId } = migrate(DEALS);
    expect(mergeDealMoney(rest, byId)).toEqual(DEALS);
    expect(mergeDealMoney(rest, Object.fromEntries(byId))).toEqual(DEALS);
  });

  it('the money document wins over a legacy field on the deal; a key it lacks falls back to the deal', () => {
    const legacy = { id: 'a', stage: 'Negotiation', commission: 'old text', salary: '€20K' };
    const merged = mergeOneDealMoney(legacy, { dealId: 'a', commission: 'new text', commissionTerms: null, updatedAt: 'x', lastEditedBy: 'y' });
    expect(merged).toEqual({ id: 'a', stage: 'Negotiation', commission: 'new text', commissionTerms: null, salary: '€20K' });
  });

  it('with no index (no money, or not loaded yet) the deals come back as they are', () => {
    const { rest } = migrate(DEALS);
    expect(mergeDealMoney(rest, null)).toBe(rest);
    expect(mergeDealMoney(null, new Map())).toBe(null);
    const one = rest[0];
    expect(mergeOneDealMoney(one, null)).toBe(one);
  });
});

describe('isDealMoneyField', () => {
  it('every key of deal_money and of its audit sidecar is money', () => {
    const keys = ['payments', 'dealId', 'updatedAt', 'anything'];
    expect(keys.every((k) => isDealMoneyField('deal_money', k) && isDealMoneyField('deal_money_audit', k))).toBe(true);
    expect(DEAL_MONEY_FIELDS.every((k) => isDealMoneyField('deals', k))).toBe(true);
    expect(isDealMoneyField('deals', 'stage')).toBe(false);
    expect(isDealMoneyField('players', 'salary')).toBe(false);
  });
});

describe('the engines give the same answers on merge(split(deal))', () => {
  const { rest, byId } = migrate(DEALS);
  const merged = mergeDealMoney(rest, byId) as Array<Record<string, unknown>>;

  it('paymentRows and the totals', () => {
    expect(paymentRows(merged, NOON)).toEqual(paymentRows(DEALS, NOON));
    expect(financeTotals(paymentRows(merged, NOON), NOON)).toEqual(financeTotals(paymentRows(DEALS, NOON), NOON));
    expect(paymentRows(merged, NOON).length).toBe(DEALS[0].payments!.length);
    // Without the money document there is nothing to count.
    expect(paymentRows(rest, NOON)).toEqual([]);
  });

  it('computeAlerts payment_late and payment_due', () => {
    const on = computeAlerts({ deals: merged, now: NOON, money: true });
    const before = computeAlerts({ deals: DEALS, now: NOON, money: true });
    expect(on.byType.payment_late).toEqual(before.byType.payment_late);
    expect(on.byType.payment_due).toEqual(before.byType.payment_due);
    expect(on.byType.payment_late.map((a) => a.payment?.id).sort()).toEqual(['late', 'part']);
    expect(computeAlerts({ deals: rest, now: NOON, money: true }).byType.payment_late).toEqual([]);
  });

  it('forecastCommission', () => {
    const opts = { today: TODAY, months: MONTHS, readers };
    expect(forecastCommission(merged, opts)).toEqual(forecastCommission(DEALS, opts));
    expect(forecastCommission(merged, opts).rows.length).toBeGreaterThan(0);
  });
});
