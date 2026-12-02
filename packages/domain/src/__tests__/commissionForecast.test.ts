import { describe, it, expect } from 'vitest';
import {
  forecastCommission, forecastLater, filterForecast, forecastSheets, forecastWindow, clampMonths, quarterOf,
  cleanCommissionTerms, commissionDisplay, commissionDisplayHe, emptyForecast,
  STAGE_SCENARIO, STAGE_DAYS, FORECAST_LIMITS,
  type ForecastReaders, type ForecastResult, type ForecastWords, type ScenarioSums,
} from '../engines/commissionForecast';

// ── Fake readers: the shapes lib/golda-deal.js readFigure / readCommission return ──
// (the real readers are server code; their outputs here are copied from them).

const TODAY = '2026-12-02';
const SALARY_MONTH = 5000;
const SALARY_ILS = 20000;
const FEE_EUR = 1000000;
const FEE_USD = 2000000;
const FIXED = 15000;
const TEN = 10;
const ON_SALARY = 6000;            // 10% of 5,000 × 12
const ON_SALARY_ILS = 24000;       // 10% of 20,000 × 12
const ON_FEE = 100000;             // 10% of 1,000,000
const ON_FEE_USD = 200000;         // 10% of 2,000,000
const ON_BOTH = 106000;            // 6,000 + 100,000
const PAY_A = 20000;
const PAY_B = 10000;
const PAY_B_PAID = 4000;
const PAY_B_OWED = 6000;
const THREE_YEARS = 3;
const TWO_YEARS = 2;
const LATER_TWO = 12000;
const SIX = 6;
const TWENTY_FOUR = 24;
const OVER_MAX = 99;
const OVER_PERCENT = 60;
const OVER_YEARS = 6;
const LONG_NOTE = 201;
const THREE_SHEETS = 3;
const MONTHS = 12;
const NEGOTIATION_DAYS = 45;
const LAST_TWO = -2;

const FIG: Record<string, unknown> = {
  'S5000': { amount: SALARY_MONTH, currency: 'EUR', assumed: [], period: 'month', perMonth: SALARY_MONTH, text: 'S5000' },
  'S60000Y': { amount: SALARY_MONTH * MONTHS, currency: 'EUR', assumed: ['currency'], period: 'year', perMonth: SALARY_MONTH, text: 'S60000Y' },
  'SILS': { amount: SALARY_ILS, currency: 'ILS', assumed: [], period: 'month', perMonth: SALARY_ILS, text: 'SILS' },
  'F1M': { amount: FEE_EUR, currency: 'EUR', assumed: [], text: 'F1M' },
  'FUSD': { amount: FEE_USD, currency: 'USD', assumed: [], text: 'FUSD' },
  'FOG': { unclear: true, text: 'FOG' },
};
const COM: Record<string, unknown> = {
  '10%': { percent: TEN, text: '10%' },
  '€15,000': { amount: FIXED, currency: 'EUR', assumed: [], text: '€15,000' },
  '15000': { amount: FIXED, currency: 'EUR', assumed: ['currency'], text: '15000' },
  'tbd?': { unclear: true, text: 'tbd?' },
};
const readers: ForecastReaders = {
  figure: (t) => FIG[String(t ?? '')] ?? null,
  commission: (t) => COM[String(t ?? '')] ?? null,
};

const run = (deals: Array<Record<string, unknown>>, months?: number) => forecastCommission(deals, { today: TODAY, months, readers });
const pct = (base: string, extra: Record<string, unknown> = {}) => ({ kind: 'percent', percent: TEN, base, currency: 'EUR', years: 1, note: '', expectedClose: '2027-02-10', ...extra });
const deal = (id: string, stage: string, extra: Record<string, unknown> = {}) => ({ id, stage, playerName: `Player ${id}`, clubName: `Club ${id}`, ...extra });
const sumOf = (list: Array<{ currency: string } & ScenarioSums>, currency: string) => list.filter((x) => x.currency === currency)
  .reduce((n, x) => ({ signed: n.signed + x.signed, likely: n.likely + x.likely, possible: n.possible + x.possible }), { signed: 0, likely: 0, possible: 0 });

describe('rule order', () => {
  it('payments win over terms, terms over text', () => {
    const r = run([
      deal('a', 'Contract Signed', {
        payments: [
          { amount: PAY_A, currency: 'EUR', dueDate: '2027-01-15', label: 'first' },
          { amount: PAY_B, currency: 'EUR', dueDate: '2027-03-10', paidAt: '2026-11-01', paidAmount: PAY_B_PAID },
        ],
        commissionTerms: { kind: 'fixed', amount: FEE_EUR, currency: 'EUR', years: 1, note: '' },
        commission: '€15,000',
      }),
      deal('b', 'Negotiation', { commissionTerms: pct('salary'), salary: 'S5000', commission: '€15,000' }),
      deal('c', 'Negotiation', { commission: '€15,000' }),
    ]);
    const a = r.rows.filter((x) => x.dealId === 'a');
    expect(a.map((x) => [x.basis, x.month, x.amount])).toEqual([['payment', '2027-01', PAY_A], ['payment', '2027-03', PAY_B_OWED]]);
    expect(a[1].why.en).toContain('still owed');
    expect(r.rows.filter((x) => x.dealId === 'b').map((x) => [x.basis, x.amount])).toEqual([['terms', ON_SALARY]]);
    expect(r.rows.filter((x) => x.dealId === 'c').map((x) => [x.basis, x.amount])).toEqual([['legacy', FIXED]]);
    expect(r.noFigure).toEqual([]);
  });

  it('a deal whose payments are all paid has nothing to come and is not read again from its terms', () => {
    const r = run([deal('a', 'Contract Signed', {
      payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2026-10-01', paidAt: '2026-10-02' }],
      commissionTerms: { kind: 'fixed', amount: FIXED, currency: 'EUR', years: 1, note: '' },
    })]);
    expect(r.rows).toEqual([]);
    expect(r.noFigure).toEqual([]);
  });

  it('a deal with nothing set is listed with no figure, never given an amount', () => {
    const r = run([deal('x', 'Negotiation')]);
    expect(r.rows).toEqual([]);
    expect(r.noFigure).toEqual([{ dealId: 'x', player: 'Player x', club: 'Club x', stage: 'Negotiation', reason: 'no_terms' }]);
  });
});

describe('percent terms', () => {
  it('on one contract year of salary', () => {
    const [row] = run([deal('s', 'Negotiation', { commissionTerms: pct('salary'), salary: 'S5000' })]).rows;
    expect(row).toMatchObject({ amount: ON_SALARY, currency: 'EUR', month: '2027-02', quarter: '2027-Q1', scenario: 'likely', basis: 'terms', dateAssumed: false });
    expect(row.why.en).toContain('10% of salary of €5,000 a month × 12');
  });

  it('on the transfer fee', () => {
    const [row] = run([deal('f', 'Negotiation', { commissionTerms: pct('fee'), transferFee: 'F1M' })]).rows;
    expect(row).toMatchObject({ amount: ON_FEE, currency: 'EUR' });
  });

  it('on both, in one currency: one sum', () => {
    const r = run([deal('b', 'Negotiation', { commissionTerms: pct('salary_and_fee'), salary: 'S5000', transferFee: 'F1M' })]);
    expect(r.rows.map((x) => [x.amount, x.currency])).toEqual([[ON_BOTH, 'EUR']]);
  });

  it('on both, in two currencies: two rows, never added together', () => {
    const r = run([deal('b', 'Negotiation', { commissionTerms: pct('salary_and_fee'), salary: 'S5000', transferFee: 'FUSD' })]);
    expect(r.rows.map((x) => [x.amount, x.currency])).toEqual([[ON_SALARY, 'EUR'], [ON_FEE_USD, 'USD']]);
    expect(r.totals).toEqual([
      { currency: 'EUR', signed: 0, likely: ON_SALARY, possible: 0 },
      { currency: 'USD', signed: 0, likely: ON_FEE_USD, possible: 0 },
    ]);
  });

  it('a salary written with no currency takes the currency of the terms', () => {
    const [row] = run([deal('s', 'Negotiation', { commissionTerms: pct('salary', { currency: 'ILS' }), salary: 'S60000Y' })]).rows;
    expect(row).toMatchObject({ amount: ON_SALARY, currency: 'ILS' });
  });

  it('years > 1 on a salary give one row a year, a year apart; the fee counts once', () => {
    const r = run([
      deal('y', 'Negotiation', { commissionTerms: pct('salary', { years: THREE_YEARS }), salary: 'S5000' }),
      deal('f', 'Negotiation', { commissionTerms: pct('fee', { years: THREE_YEARS }), transferFee: 'F1M' }),
    ]);
    expect(r.rows.filter((x) => x.dealId === 'y').map((x) => [x.month, x.amount])).toEqual([['2027-02', ON_SALARY], ['2028-02', ON_SALARY], ['2029-02', ON_SALARY]]);
    expect(r.rows.filter((x) => x.dealId === 'f')).toHaveLength(1);
    // Only the first year is inside 12 months; the other two are the "later" line.
    expect(sumOf(r.totals, 'EUR').likely).toBe(ON_SALARY + ON_FEE);
    expect(forecastLater(r, TODAY, MONTHS)).toEqual({ count: TWO_YEARS, totals: [{ currency: 'EUR', signed: 0, likely: LATER_TWO, possible: 0 }] });
    const wide = run([deal('y', 'Negotiation', { commissionTerms: pct('salary', { years: THREE_YEARS }), salary: 'S5000' })], TWENTY_FOUR);
    expect(sumOf(wide.totals, 'EUR').likely).toBe(ON_SALARY * TWO_YEARS);
  });

  it('missing salary → no_salary; missing fee → no_fee; an unclear salary counts as missing', () => {
    const r = run([
      deal('s', 'Negotiation', { commissionTerms: pct('salary') }),
      deal('t', 'Negotiation', { commissionTerms: pct('salary'), salary: 'FOG' }),
      deal('f', 'Negotiation', { commissionTerms: pct('fee') }),
      deal('b', 'Negotiation', { commissionTerms: pct('salary_and_fee'), salary: 'S5000' }),
    ]);
    expect(r.rows).toEqual([]);
    expect(Object.fromEntries(r.noFigure.map((n) => [n.dealId, n.reason]))).toEqual({ s: 'no_salary', t: 'no_salary', f: 'no_fee', b: 'no_fee' });
  });
});

describe('legacy text', () => {
  it('unclear text → unclear_text; no text → no_terms', () => {
    const r = run([deal('u', 'Negotiation', { commission: 'tbd?' }), deal('n', 'Negotiation', { commission: '' })]);
    expect(Object.fromEntries(r.noFigure.map((n) => [n.dealId, n.reason]))).toEqual({ u: 'unclear_text', n: 'no_terms' });
  });

  it('a bare percent is a percent of one salary year', () => {
    const [row] = run([deal('p', 'Negotiation', { commission: '10%', salary: 'SILS' })]).rows;
    expect(row).toMatchObject({ amount: ON_SALARY_ILS, currency: 'ILS', basis: 'legacy' });
    expect(run([deal('p', 'Negotiation', { commission: '10%' })]).noFigure[0].reason).toBe('no_salary');
  });

  it('a sum with no currency written is read as euros, and the row says so', () => {
    const [row] = run([deal('e', 'Negotiation', { commission: '15000' })]).rows;
    expect(row).toMatchObject({ amount: FIXED, currency: 'EUR' });
    expect(row.why.en).toContain('no currency written');
  });
});

describe('stages and scenarios', () => {
  it('maps every stage to its scenario and leaves the others out', () => {
    const stages = Object.keys(STAGE_SCENARIO);
    const r = run([...stages.map((s, i) => deal(`d${i}`, s, { commission: '€15,000' })), deal('lost', 'Closed Lost', { commission: '€15,000' }), deal('lead', 'Lead', { commission: '€15,000' }), deal('gone', 'Negotiation', { commission: '€15,000', deletedAt: '2026-11-01' })]);
    expect(r.rows).toHaveLength(stages.length);
    expect(Object.fromEntries(r.rows.map((x) => [x.stage, x.scenario]))).toEqual(STAGE_SCENARIO);
    expect(r.noFigure).toEqual([]);
  });

  it('fills names from the players and clubs when the deal has none', () => {
    const r = forecastCommission([{ id: 'n', stage: 'Negotiation', playerId: 'p1', clubId: 'c1', commission: '€15,000' }], {
      today: TODAY, readers, players: [{ id: 'p1', firstName: 'Avi', lastName: 'Testman' }], clubs: [{ id: 'c1', name: 'FC Example' }],
    });
    expect(r.rows[0]).toMatchObject({ player: 'Avi Testman', club: 'FC Example' });
  });
});

describe('dates', () => {
  it('no date set: today plus the days of the stage, marked assumed', () => {
    const r = run([deal('n', 'Negotiation', { commission: '€15,000' }), deal('t', 'Initial Talks', { commission: '€15,000' }), deal('d', 'Draft Signed', { commission: '€15,000' })]);
    const by = Object.fromEntries(r.rows.map((x) => [x.dealId, x]));
    expect(STAGE_DAYS.Negotiation).toBe(NEGOTIATION_DAYS);
    expect(by.n).toMatchObject({ month: '2027-01', dateAssumed: true });
    expect(by.t).toMatchObject({ month: '2027-04', dateAssumed: true });
    expect(by.d).toMatchObject({ month: '2026-12', dateAssumed: true });
    expect(by.n.why.en).toContain('45 days from today');
  });

  it('signed: the day it entered the stage, from the deal or its history; a past day of this month counts this month', () => {
    const r = run([
      deal('a', 'Contract Signed', { commission: '€15,000', enteredStageAt: '2026-12-01' }),
      deal('b', 'Contract Signed', { commission: '€15,000', history: [{ stage: 'Negotiation', at: '2026-01-01' }, { stage: 'Contract Signed', at: '2027-01-05' }] }),
      deal('c', 'Contract Signed', { commission: '€15,000' }),
    ]);
    const by = Object.fromEntries(r.rows.map((x) => [x.dealId, x]));
    expect(by.a).toMatchObject({ month: '2026-12', dateAssumed: false, scenario: 'signed' });
    expect(by.a.why.en).toContain('counted this month');
    expect(by.b).toMatchObject({ month: '2027-01', dateAssumed: false });
    expect(by.c).toMatchObject({ month: '2026-12', dateAssumed: true });
    expect(r.noFigure).toEqual([]);
  });

  it('signed before this month, with no payments: not counted, listed as past (an old signing never lands in this month)', () => {
    const r = run([
      deal('old', 'Contract Signed', { commission: '€15,000', enteredStageAt: '2024-03-10' }),
      deal('nov', 'Contract Signed', { commissionTerms: { kind: 'fixed', amount: FIXED, currency: 'EUR', years: 1, note: '' }, enteredStageAt: '2026-11-20' }),
      deal('neg', 'Negotiation', { commissionTerms: { kind: 'fixed', amount: FIXED, currency: 'EUR', years: 1, note: '', expectedClose: '2026-10-01' } }),
    ]);
    expect(r.rows.map((x) => x.dealId)).toEqual(['neg']);
    expect(r.rows[0]).toMatchObject({ month: '2026-12', scenario: 'likely' });
    expect(r.totals).toEqual([{ currency: 'EUR', signed: 0, likely: FIXED, possible: 0 }]);
    expect(r.noFigure).toEqual([
      { dealId: 'nov', player: 'Player nov', club: 'Club nov', stage: 'Contract Signed', reason: 'past' },
      { dealId: 'old', player: 'Player old', club: 'Club old', stage: 'Contract Signed', reason: 'past' },
    ]);
  });

  it('signed with contract years: past years are not counted (past), the years still to come are', () => {
    const r = run([deal('y', 'Contract Signed', { commissionTerms: pct('salary', { years: THREE_YEARS, expectedClose: undefined }), salary: 'S5000', enteredStageAt: '2025-06-15' })]);
    expect(r.rows.map((x) => [x.month, x.amount])).toEqual([['2027-06', ON_SALARY]]);
    expect(r.rows[0].why.en).toContain('contract year 3 of 3');
    expect(r.noFigure.map((n) => [n.dealId, n.reason])).toEqual([['y', 'past']]);
    expect(sumOf(r.totals, 'EUR').signed).toBe(ON_SALARY);
  });

  it('expectedClose wins over the stage default', () => {
    const [row] = run([deal('e', 'Initial Talks', { commissionTerms: { kind: 'fixed', amount: FIXED, currency: 'EUR', years: 1, note: '', expectedClose: '2027-06-30' } })]).rows;
    expect(row).toMatchObject({ month: '2027-06', quarter: '2027-Q2', dateAssumed: false, scenario: 'possible' });
  });

  it('a late payment counts this month, however old (payments are the record of what is owed); one with no due date is undated', () => {
    const old = run([deal('o', 'Contract Signed', { enteredStageAt: '2024-01-01', payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2024-06-01' }] })]);
    expect(old.rows.map((x) => [x.month, x.amount, x.basis])).toEqual([['2026-12', PAY_A, 'payment']]);
    expect(old.noFigure).toEqual([]);

    const r = run([deal('l', 'Contract Signed', { payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2026-10-01' }, { amount: PAY_B, currency: 'ILS' }] })]);
    expect(r.rows.map((x) => [x.month, x.amount])).toEqual([['2026-12', PAY_A]]);
    expect(r.rows[0].why.en).toContain('late since 1.10.2026');
    expect(r.undated.map((x) => [x.amount, x.currency, x.month])).toEqual([[PAY_B, 'ILS', '']]);
    expect(r.totals).toEqual([{ currency: 'EUR', signed: PAY_A, likely: 0, possible: 0 }]);
  });
});

describe('the window', () => {
  it('is whole months: this month and the next months - 1', () => {
    expect(forecastWindow(TODAY, MONTHS)).toMatchObject({ first: '2026-12', last: '2027-11', months: MONTHS });
    expect(forecastWindow(TODAY, SIX).last).toBe('2027-05');
    expect(clampMonths(OVER_MAX)).toBe(FORECAST_LIMITS.monthsMax);
    expect(clampMonths('x')).toBe(FORECAST_LIMITS.monthsDefault);
    expect(clampMonths(0)).toBe(FORECAST_LIMITS.monthsDefault);
    expect(quarterOf('2027-11')).toBe('2027-Q4');
  });

  it('a payment on the last day is in; the next day is later', () => {
    const r = run([deal('w', 'Contract Signed', { payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2027-11-30' }, { amount: PAY_B, currency: 'EUR', dueDate: '2027-12-01' }] })]);
    expect(r.byMonth.map((x) => x.month)).toEqual(['2027-11']);
    expect(r.totals).toEqual([{ currency: 'EUR', signed: PAY_A, likely: 0, possible: 0 }]);
    expect(forecastLater(r, TODAY, MONTHS)).toEqual({ count: 1, totals: [{ currency: 'EUR', signed: PAY_B, likely: 0, possible: 0 }] });
    expect(run([deal('w', 'Contract Signed', { payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2027-11-30' }] })], SIX).totals).toEqual([]);
  });
});

describe('sums', () => {
  const mixed = () => run([
    deal('a', 'Contract Signed', { payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2027-01-15' }, { amount: PAY_B, currency: 'ILS', dueDate: '2027-04-15' }] }),
    deal('b', 'Negotiation', { commissionTerms: pct('salary'), salary: 'S5000' }),
    deal('c', 'Offered to Club', { commissionTerms: pct('salary', { currency: 'ILS', expectedClose: '2027-02-01' }), salary: 'SILS' }),
    deal('d', 'Initial Talks', { commission: '€15,000' }),
  ]);

  it('are per currency and scenario, full sums, never mixed', () => {
    const r = mixed();
    expect(r.totals).toEqual([
      { currency: 'EUR', signed: PAY_A, likely: ON_SALARY, possible: FIXED },
      { currency: 'ILS', signed: PAY_B, likely: 0, possible: ON_SALARY_ILS },
    ]);
  });

  it('by month and by quarter agree with the rows and the totals', () => {
    const r = mixed();
    ['EUR', 'ILS'].forEach((c) => {
      const fromRows = r.rows.filter((x) => x.currency === c).reduce((n, x) => ({ ...n, [x.scenario]: n[x.scenario] + x.amount }), { signed: 0, likely: 0, possible: 0 });
      const total = r.totals.find((t) => t.currency === c);
      expect(fromRows).toEqual({ signed: total?.signed, likely: total?.likely, possible: total?.possible });
      expect(sumOf(r.byMonth, c)).toEqual(fromRows);
      expect(sumOf(r.byQuarter, c)).toEqual(fromRows);
    });
    expect(r.byQuarter.map((x) => `${x.quarter} ${x.currency}`)).toEqual(['2027-Q1 EUR', '2027-Q1 ILS', '2027-Q2 EUR', '2027-Q2 ILS']);
  });

  it('filters by scenario and by deal, the sums rebuilt', () => {
    const r = mixed();
    const likely = filterForecast(r, { scenario: 'likely' }, TODAY, MONTHS);
    expect(likely.totals).toEqual([{ currency: 'EUR', signed: 0, likely: ON_SALARY, possible: 0 }]);
    const one = filterForecast(r, { dealId: 'a' }, TODAY, MONTHS);
    expect(one.rows.every((x) => x.dealId === 'a')).toBe(true);
    expect(one.totals.map((t) => t.currency)).toEqual(['EUR', 'ILS']);
  });

  it('an empty list is an empty forecast', () => {
    expect(run([])).toEqual(emptyForecast());
  });
});

describe('commission terms', () => {
  it('accepts a percent and drops what a percent does not have', () => {
    const c = cleanCommissionTerms({ kind: 'percent', percent: TEN, base: 'salary', currency: 'eur', amount: FIXED, years: '3', note: '  as  agreed\n with the club ' });
    expect(c).toEqual({ ok: true, terms: { kind: 'percent', percent: TEN, base: 'salary', currency: 'EUR', years: THREE_YEARS, note: 'as agreed with the club' } });
  });

  it('accepts a fixed sum without a percent or base', () => {
    const c = cleanCommissionTerms({ kind: 'fixed', amount: FIXED, currency: 'USD', percent: TEN, base: 'fee', expectedClose: '2027-03-01' });
    expect(c).toEqual({ ok: true, terms: { kind: 'fixed', amount: FIXED, currency: 'USD', years: 1, note: '', expectedClose: '2027-03-01' } });
  });

  it('rejects what is out of range', () => {
    const bad = (raw: Record<string, unknown>) => { const c = cleanCommissionTerms(raw); return c.ok ? [] : c.errors; };
    expect(bad({ kind: 'percent', percent: TEN, base: 'salary', currency: 'BTC' })[0]).toContain('currency');
    expect(bad({ kind: 'percent', percent: OVER_PERCENT, base: 'salary', currency: 'EUR' })[0]).toContain('percent');
    expect(bad({ kind: 'percent', percent: TEN, base: 'bonus', currency: 'EUR' })[0]).toContain('base');
    expect(bad({ kind: 'percent', percent: TEN, base: 'salary', currency: 'EUR', years: OVER_YEARS })[0]).toContain('years');
    expect(bad({ kind: 'percent', percent: TEN, base: 'salary', currency: 'EUR', expectedClose: '2027-02-30' })[0]).toContain('expectedClose');
    expect(bad({ kind: 'fixed', amount: 0, currency: 'EUR' })[0]).toContain('amount');
    expect(bad({ kind: 'percent', percent: TEN, base: 'salary', currency: 'EUR', note: 'x'.repeat(LONG_NOTE) })[0]).toContain('note');
    expect(bad({ kind: 'share' })[0]).toContain('kind');
    expect(cleanCommissionTerms(null).ok).toBe(false);
  });

  it('has a display form for the old text field, in English and Hebrew', () => {
    // A percent of the salary is written as the deal room reads it: the bare percent (its years stay in the terms).
    expect(commissionDisplay({ kind: 'percent', percent: TEN, base: 'salary', currency: 'EUR', years: 1 })).toBe('10%');
    expect(commissionDisplay({ kind: 'percent', percent: TEN, base: 'salary', currency: 'EUR', years: THREE_YEARS })).toBe('10%');
    expect(commissionDisplay({ kind: 'percent', percent: TEN, base: 'salary_and_fee', currency: 'EUR', years: THREE_YEARS })).toBe('10% of salary and transfer fee, 3 years');
    expect(commissionDisplay({ kind: 'percent', percent: TEN, base: 'fee', currency: 'EUR', years: THREE_YEARS })).toBe('10% of the transfer fee');
    expect(commissionDisplay({ kind: 'fixed', amount: FIXED, currency: 'EUR', years: 1 })).toBe('€15,000');
    expect(commissionDisplay(null)).toBe('');
    expect(commissionDisplayHe({ kind: 'percent', percent: TEN, base: 'salary_and_fee', currency: 'EUR', years: 1 })).toBe('10% מהשכר ודמי ההעברה');
  });

  it('a display form read back by the legacy reader gives the same sum', () => {
    const text = commissionDisplay({ kind: 'fixed', amount: FIXED, currency: 'EUR', years: 1 });
    const [row] = run([deal('r', 'Negotiation', { commission: text })]).rows;
    expect(row.amount).toBe(FIXED);
    const pctText = commissionDisplay({ kind: 'percent', percent: TEN, base: 'salary', currency: 'EUR', years: THREE_YEARS });
    const [onSalary] = run([deal('p', 'Negotiation', { commission: pctText, salary: 'S5000' })]).rows;
    expect(onSalary).toMatchObject({ amount: ON_SALARY, basis: 'legacy' });
  });
});

const WORDS: ForecastWords = {
  byMonth: 'By month', byQuarter: 'By quarter', byDeal: 'By deal', period: 'Period', currency: 'Currency',
  signed: 'Signed', likely: 'Likely', possible: 'Possible', player: 'Player', club: 'Club', stage: 'Stage', scenario: 'Scenario',
  amount: 'Amount', basis: 'Basis', assumed: 'Assumed date', note: 'Note', payment: 'Scheduled payment', terms: 'Commission terms',
  legacy: 'Commission text', no_terms: 'No commission set', unclear_text: 'Commission text unclear', no_salary: 'No salary on the deal',
  no_fee: 'No transfer fee on the deal', past: 'Signed before this month: not counted (unknown if paid)', later: 'After the period', undated: 'No due date', totalOf: 'Total {c}',
};

describe('the workbook sheets', () => {
  const sheetsOf = (r: ForecastResult) => forecastSheets(r, { words: WORDS, today: TODAY, months: MONTHS, monthLabel: (m) => `M ${m}` });

  it('one currency: three sheets, the builder sums the period sheets', () => {
    const r = run([deal('a', 'Contract Signed', { payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2027-01-15' }] })]);
    const s = sheetsOf(r);
    expect(s.map((x) => x.name)).toEqual(['By month', 'By quarter', 'By deal']);
    expect(s).toHaveLength(THREE_SHEETS);
    expect(s[0].totals).toEqual(['signed', 'likely', 'possible']);
    expect(s[0].rows[0]).toMatchObject({ period: 'M 2027-01', currency: 'EUR', signed: { amount: PAY_A, currency: 'EUR' } });
  });

  it('several currencies: one total row per currency, no builder totals', () => {
    const r = run([
      deal('a', 'Contract Signed', { payments: [{ amount: PAY_A, currency: 'EUR', dueDate: '2027-01-15' }, { amount: PAY_B, currency: 'ILS', dueDate: '2027-01-20' }] }),
    ]);
    const [byMonth, byQuarter] = sheetsOf(r);
    expect(byMonth.totals).toBeUndefined();
    expect(byMonth.rows.slice(LAST_TWO).map((x) => x.period)).toEqual(['Total EUR', 'Total ILS']);
    expect(byQuarter.rows.slice(LAST_TWO).map((x) => x.signed)).toEqual([{ amount: PAY_A, currency: 'EUR' }, { amount: PAY_B, currency: 'ILS' }]);
  });

  it('the deal sheet lists the rows, then later, undated and no-figure deals, with assumed dates marked', () => {
    const r = run([
      deal('a', 'Negotiation', { commission: '€15,000' }),
      deal('y', 'Negotiation', { commissionTerms: pct('salary', { years: TWO_YEARS }), salary: 'S5000' }),
      deal('u', 'Contract Signed', { payments: [{ amount: PAY_B, currency: 'ILS' }] }),
      deal('n', 'Initial Talks'),
      deal('p', 'Contract Signed', { commission: '€15,000', enteredStageAt: '2025-01-10' }),
    ]);
    const deals = sheetsOf(r)[2];
    const notes = deals.rows.map((x) => [x.player, x.note, x.assumed]);
    expect(notes).toEqual([
      ['Player a', '', '✓'],
      ['Player y', '', ''],
      ['Player y', 'After the period', ''],
      ['Player u', 'No due date', ''],
      ['Player n', 'No commission set', ''],
      ['Player p', 'Signed before this month: not counted (unknown if paid)', ''],
    ]);
    expect(deals.rows[0]).toMatchObject({ scenario: 'Likely', basis: 'Commission text', amount: { amount: FIXED, currency: 'EUR' } });
  });
});
