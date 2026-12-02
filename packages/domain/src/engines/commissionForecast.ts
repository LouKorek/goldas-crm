// Commission forecast (wave 5, idea 10, package D). Admin only (action 'money').
// Pure, no I/O; the text readers are injected (lib/golda-deal.js readFigure,
// readCommission), as the deal simulator's are.
//
// Rule order per deal whose stage is in STAGE_SCENARIO:
//   1. its scheduled payments (deal.payments): every unpaid or part-paid one
//      is a row with what is still owed, by its due month   basis 'payment'
//      (a deal with payments on record is forecast from them only: when all
//      are paid there is nothing left to come, and nothing is read from the
//      terms or the text, so a sum is never counted twice)
//   2. else deals/{id}.commissionTerms                     basis 'terms'
//   3. else the legacy `commission` text (readers.commission)  basis 'legacy'
//   else the deal goes to noFigure with its reason.
// Sums are per currency and per scenario as they are: never multiplied by a
// probability, never added across currencies, never converted.
//
// Dates. A payment has its due date; one already past and still owed is money
// due now, so it counts in the current month (its row says since when). Rules
// 2 and 3: the terms' expectedClose; else, for Contract Signed, the day the
// deal entered that stage; else today + STAGE_DAYS[stage], marked
// dateAssumed. A date before today counts today, except a signed deal's: a
// Contract Signed row from the terms or the text dated before this month (an
// old signing, a past contract year) may well be paid already and nothing on
// record says it is not, so it is not counted and the deal is listed in
// noFigure as 'past' (scheduled payments are the record of what is owed:
// a late one still counts this month). The window is whole months:
// this month and the next `months - 1`. Rows after it stay in `rows` but out of
// byMonth, byQuarter and totals (forecastLater sums them per currency); a
// payment without a due date goes to `undated`.
import { CURRENCIES, toAmount, toCurrency, formatMoney, cleanPayment, outstandingOf, type Currency } from './finance.js';
import { addDays, addMonths, toDateStr } from './dates.js';
import type { WorkbookColumn, WorkbookSheet } from '../workbook.js';

export type Scenario = 'signed' | 'likely' | 'possible';
export const SCENARIOS: readonly Scenario[] = ['signed', 'likely', 'possible'];

/** Deal stage → scenario; other stages are left out of the forecast. */
export const STAGE_SCENARIO: Readonly<Record<string, Scenario>> = {
  'Contract Signed': 'signed',
  'Draft Signed': 'likely',
  'Negotiation': 'likely',
  'Offered to Club': 'possible',
  'Mandate Received': 'possible',
  'Initial Talks': 'possible',
};

const DAYS_DRAFT = 14;
const DAYS_NEGOTIATION = 45;
const DAYS_OFFERED = 75;
const DAYS_MANDATE = 90;
const DAYS_TALKS = 120;
/** Days from today assumed for a deal with no date, by stage (dateAssumed: true). */
export const STAGE_DAYS: Readonly<Record<string, number>> = {
  'Draft Signed': DAYS_DRAFT,
  'Negotiation': DAYS_NEGOTIATION,
  'Offered to Club': DAYS_OFFERED,
  'Mandate Received': DAYS_MANDATE,
  'Initial Talks': DAYS_TALKS,
};

const MONTHS_DEFAULT = 12;
const MONTHS_MAX = 24;
const PERCENT_MIN = 0.1;
const PERCENT_MAX = 50;
const YEARS_MIN = 1;
const YEARS_MAX = 5;
const NOTE_CHARS = 200;
export const FORECAST_LIMITS = {
  monthsDefault: MONTHS_DEFAULT, monthsMax: MONTHS_MAX, percentMin: PERCENT_MIN, percentMax: PERCENT_MAX,
  yearsMin: YEARS_MIN, yearsMax: YEARS_MAX, yearsDefault: YEARS_MIN, noteChars: NOTE_CHARS,
} as const;

export const COMMISSION_KINDS = ['percent', 'fixed'] as const;
export type CommissionKind = typeof COMMISSION_KINDS[number];
export const COMMISSION_BASES = ['salary', 'fee', 'salary_and_fee'] as const;
export type CommissionBase = typeof COMMISSION_BASES[number];
export const COMMISSION_CURRENCIES = CURRENCIES;

/** deals/{id}.commissionTerms (admin only). On save the legacy `commission` text gets the display form. */
export interface CommissionTerms {
  kind: CommissionKind;
  percent?: number;              // 0.1..50
  base?: CommissionBase;
  amount?: number;
  currency: Currency;
  years: number;                 // 1..5, default 1
  expectedClose?: string;        // YYYY-MM-DD
  note: string;                  // ≤ 200
  by: string;
  at: string;
}

/** A commission draft (plan 3.3). */
export interface CommissionDraft {
  dealId: string;
  terms: Omit<CommissionTerms, 'by' | 'at'>;
}

export type ForecastBasis = 'payment' | 'terms' | 'legacy';
/** Why a deal has no figure; 'past': a signed deal's commission dated before this month (not counted, unknown if paid). */
export type NoFigureReason = 'no_terms' | 'unclear_text' | 'no_salary' | 'no_fee' | 'past';
export const NO_FIGURE_REASONS: readonly NoFigureReason[] = ['no_terms', 'unclear_text', 'no_salary', 'no_fee', 'past'];
export const FORECAST_BASES: readonly ForecastBasis[] = ['payment', 'terms', 'legacy'];

export interface ForecastRow {
  dealId: string;
  player: string;
  club: string;
  stage: string;
  scenario: Scenario;
  month: string;                 // YYYY-MM
  quarter: string;               // YYYY-Qn
  amount: number;
  currency: string;
  basis: ForecastBasis;
  dateAssumed: boolean;
  why: { he: string; en: string };
}

export interface ScenarioSums { signed: number; likely: number; possible: number }

export interface ForecastResult {
  rows: ForecastRow[];
  byMonth: Array<{ month: string; currency: string } & ScenarioSums>;
  byQuarter: Array<{ quarter: string; currency: string } & ScenarioSums>;
  totals: Array<{ currency: string } & ScenarioSums>;
  undated: ForecastRow[];
  noFigure: Array<{ dealId: string; player: string; club: string; stage: string; reason: NoFigureReason }>;
}

/** The text readers of lib/golda-deal.js, injected. */
export interface ForecastReaders {
  figure: (text: unknown, opts?: Record<string, unknown>) => unknown;
  commission: (text: unknown) => unknown;
}

export interface ForecastOptions {
  today: string;
  months?: number;               // default 12, max 24
  readers: ForecastReaders;
  players?: Array<Record<string, unknown>>;
  clubs?: Array<Record<string, unknown>>;
}

/** An empty forecast. */
export const emptyForecast = (): ForecastResult => ({ rows: [], byMonth: [], byQuarter: [], totals: [], undated: [], noFigure: [] });

// ── small helpers ───────────────────────────────────────────────────────────

const CENTS = 100;
const MONTHS_PER_YEAR = 12;
const MONTHS_PER_QUARTER = 3;
const PERCENT = 100;
const MONTH_LEN = 7;
/** How much of a deal's commission text a row's explanation quotes. */
const QUOTE_CHARS = 40;
const round2 = (n: number): number => Math.round(n * CENTS) / CENTS;
const str = (v: unknown): string => (v == null ? '' : String(v));
type Rec = Record<string, unknown>;

// A calendar day written as YYYY-MM-DD that exists. Matches "2027-01-31"; rejects "2027-02-30", "31/01/2027".
// https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: unknown): s is string => typeof s === 'string' && DAY.test(s)
  && !isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** 'YYYY-MM-DD' → '15.3.2027', as the agency writes a day. */
const dmy = (d: string): string => { const [y, m, dd] = d.split('-'); return `${Number(dd)}.${Number(m)}.${y}`; };

/** 'YYYY-MM' → 'YYYY-Qn'. */
export const quarterOf = (month: string): string => {
  const [y, m] = month.split('-');
  return `${y}-Q${Math.ceil(Number(m) / MONTHS_PER_QUARTER)}`;
};

/** The months a forecast of `months` months from `today` covers: this month and the next months - 1. */
export function forecastWindow(today: string, months: unknown = MONTHS_DEFAULT): { first: string; last: string; months: number; list: string[] } {
  const n = clampMonths(months);
  const first = today.slice(0, MONTH_LEN);
  const list = Array.from({ length: n }, (_, i) => addMonths(first, i));
  return { first, last: list[list.length - 1], months: n, list };
}

/** 1..24 whole months; anything unreadable is the default 12. */
export function clampMonths(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return MONTHS_DEFAULT;
  return Math.min(MONTHS_MAX, n);
}

/** 'YYYY-MM' plus whole years of a day: '2027-03-15' + 1 → '2028-03-15' (29 Feb → 28 Feb). */
const LAST_FEB_DAY = '28';
const addYears = (d: string, n: number): string => {
  const [y, m, dd] = d.split('-');
  const out = `${Number(y) + n}-${m}-${dd}`;
  return isDay(out) ? out : `${Number(y) + n}-${m}-${LAST_FEB_DAY}`;
};

const nameOf = (rec: Rec | undefined): string =>
  str(rec && (rec.fullName || rec.name || [rec.firstName, rec.lastName].filter(Boolean).join(' ')));

// ── commission terms: validation and display ───────────────────────────────

export type TermsCheck = { ok: true; terms: Omit<CommissionTerms, 'by' | 'at'> } | { ok: false; errors: string[] };

/**
 * Validates the terms an admin gives (Golda's commission_review, the app's
 * deal block through golda-feed): the same rules everywhere. Fields that do
 * not belong to the kind are dropped (a fixed sum has no percent or base).
 * Errors are short English codes-with-words for the tool and the server.
 */
export function cleanCommissionTerms(raw: unknown): TermsCheck {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Rec;
  const errors: string[] = [];
  const kind = (COMMISSION_KINDS as readonly string[]).includes(str(r.kind)) ? r.kind as CommissionKind : null;
  if (!kind) errors.push(`kind must be one of ${COMMISSION_KINDS.join(', ')}`);
  const currency = toCurrency(r.currency);
  if (!currency) errors.push(`currency must be one of ${CURRENCIES.join(', ')}`);
  let years: number = YEARS_MIN;
  if (r.years !== undefined && r.years !== null && r.years !== '') {
    const y = Number(r.years);
    if (!Number.isInteger(y) || y < YEARS_MIN || y > YEARS_MAX) errors.push(`years must be a whole number from ${YEARS_MIN} to ${YEARS_MAX}`);
    else years = y;
  }
  let expectedClose: string | undefined;
  if (r.expectedClose !== undefined && r.expectedClose !== null && r.expectedClose !== '') {
    if (!isDay(r.expectedClose)) errors.push('expectedClose must be a day written YYYY-MM-DD');
    else expectedClose = r.expectedClose;
  }
  // Runs of white space, folded to one space. Matches "  " and "\n\t"; leaves "a b" as it is.
  // https://regex101.com/?regex=%5Cs%2B&testString=a%20%20b%0Ac
  const note = str(r.note).replace(/\s+/g, ' ').trim();
  if (note.length > NOTE_CHARS) errors.push(`note is over ${NOTE_CHARS} characters`);
  const out: Omit<CommissionTerms, 'by' | 'at'> = { kind: kind ?? 'percent', currency: currency ?? 'EUR', years, note: note.slice(0, NOTE_CHARS) };
  if (expectedClose) out.expectedClose = expectedClose;
  if (kind === 'percent') {
    const p = toAmount(r.percent);
    if (p === null || p < PERCENT_MIN || p > PERCENT_MAX) errors.push(`percent must be a number from ${PERCENT_MIN} to ${PERCENT_MAX}`);
    else out.percent = p;
    const base = (COMMISSION_BASES as readonly string[]).includes(str(r.base)) ? r.base as CommissionBase : null;
    if (!base) errors.push(`base must be one of ${COMMISSION_BASES.join(', ')} for a percent`);
    else out.base = base;
  } else if (kind === 'fixed') {
    const a = toAmount(r.amount);
    if (a === null || a <= 0) errors.push('amount must be a number above 0 for a fixed sum');
    else out.amount = a;
  }
  return errors.length ? { ok: false, errors } : { ok: true, terms: out };
}

const BASE_EN: Record<CommissionBase, string> = { salary: 'salary', fee: 'the transfer fee', salary_and_fee: 'salary and transfer fee' };
const BASE_HE: Record<CommissionBase, string> = { salary: 'השכר', fee: 'דמי ההעברה', salary_and_fee: 'השכר ודמי ההעברה' };

/**
 * The display form of the terms, written to the legacy `commission` text on
 * save so older screens and readers keep working, in the form those readers
 * take (lib/golda-deal.js readCommission): a percent of the salary is the bare
 * percent, as the deal room has always read "10%" (a percent of one contract
 * year of the salary), so "10%" and its years stay in commissionTerms only; a
 * fixed sum is the sum, "€15,000". A percent of the transfer fee says so in
 * words ("10% of the transfer fee"), which the deal room reads as unclear
 * rather than as a percent of the salary.
 */
export function commissionDisplay(terms: Partial<CommissionTerms> | null | undefined): string {
  if (!terms || !terms.kind) return '';
  if (terms.kind === 'fixed') return typeof terms.amount === 'number' && terms.currency ? formatMoney(terms.amount, terms.currency) : '';
  if (typeof terms.percent !== 'number' || !terms.base) return '';
  if (terms.base === 'salary') return `${terms.percent}%`;
  const years = Number(terms.years) > 1 && terms.base !== 'fee' ? `, ${terms.years} years` : '';
  return `${terms.percent}% of ${BASE_EN[terms.base]}${years}`;
}

/** The same in Hebrew, for Golda's answers and the review. */
export function commissionDisplayHe(terms: Partial<CommissionTerms> | null | undefined): string {
  if (!terms || !terms.kind) return '';
  if (terms.kind === 'fixed') return typeof terms.amount === 'number' && terms.currency ? `סכום קבוע: ${formatMoney(terms.amount, terms.currency)}` : '';
  if (typeof terms.percent !== 'number' || !terms.base) return '';
  const years = Number(terms.years) > 1 && terms.base !== 'fee' ? `, ${terms.years} שנים` : '';
  return `${terms.percent}% מ${BASE_HE[terms.base]}${years}`;
}

// ── the forecast ────────────────────────────────────────────────────────────

interface Figure { amount: number; currency: string; perMonth?: number; assumed?: string[]; unclear?: boolean; percent?: number; text?: string }
const asFigure = (v: unknown): Figure | null => (v && typeof v === 'object' ? v as Figure : null);
/** A figure that carries a number: not missing, not unclear. */
const clear = (f: Figure | null): Figure | null => (f && !f.unclear && Number(f.amount) > 0 ? f : null);

interface DealCtx { deal: Rec; id: string; player: string; club: string; stage: string; scenario: Scenario; today: string }
type Draft = Omit<ForecastRow, 'month' | 'quarter'> & { date: string | null };
type Outcome = { rows: Draft[] } | { reason: NoFigureReason };

/** When rules 2 and 3 put the deal's money: { date, assumed, why }. */
function dealDate(c: DealCtx, expectedClose: string | undefined): { date: string; assumed: boolean; why: { he: string; en: string } } {
  if (expectedClose && isDay(expectedClose)) {
    return { date: expectedClose, assumed: false, why: { he: `סגירה צפויה ב-${dmy(expectedClose)}`, en: `expected to close on ${dmy(expectedClose)}` } };
  }
  if (c.stage === 'Contract Signed') {
    const hist = Array.isArray(c.deal.history) ? c.deal.history as Rec[] : [];
    const entry = [...hist].reverse().find((h) => h && h.stage === 'Contract Signed');
    const signed = toDateStr(c.deal.enteredStageAt) ?? toDateStr(entry && entry.at);
    if (signed) return { date: signed, assumed: false, why: { he: `החוזה נחתם ב-${dmy(signed)}`, en: `the contract was signed on ${dmy(signed)}` } };
    return { date: c.today, assumed: true, why: { he: 'החוזה נחתם, היום לא רשום: נספר היום', en: 'signed, with no day on record: counted today' } };
  }
  const days = STAGE_DAYS[c.stage] ?? 0;
  return { date: addDays(c.today, days), assumed: true,
    why: { he: `תאריך משוער: ${days} ימים מהיום לפי השלב`, en: `date assumed: ${days} days from today by the stage` } };
}

const join = (a: { he: string; en: string }, b: { he: string; en: string }) => ({ he: `${a.he} · ${b.he}`, en: `${a.en} · ${b.en}` });

/**
 * One payment on record: { counts: false } when it cannot be read (no amount
 * or currency), else { counts: true, row } with the row of what is still owed
 * (none when it is paid). A payment with no due date is owed with no month.
 */
function paymentDraft(c: DealCtx, raw: Rec): { counts: boolean; row?: Draft } {
  const clean = cleanPayment(raw, { id: () => 'p' });
  const head = { dealId: c.id, player: c.player, club: c.club, stage: c.stage, scenario: c.scenario, basis: 'payment' as const, dateAssumed: false };
  const label = str(raw.label).trim();
  if (clean.ok) {
    const p = clean.payment;
    const owed = outstandingOf(p);
    if (owed <= 0) return { counts: true };
    const part = owed < p.amount ? { he: `נותרו ${formatMoney(owed, p.currency)} מתוך ${formatMoney(p.amount, p.currency)}`, en: `${formatMoney(owed, p.currency)} of ${formatMoney(p.amount, p.currency)} still owed` } : null;
    const what = { he: `תשלום מתוכנן${label ? ` (${label})` : ''}`, en: `scheduled payment${label ? ` (${label})` : ''}` };
    const late = p.dueDate < c.today;
    const when = late
      ? { he: `באיחור מ-${dmy(p.dueDate)}, נספר החודש`, en: `late since ${dmy(p.dueDate)}, counted this month` }
      : { he: `לתשלום ב-${dmy(p.dueDate)}`, en: `due on ${dmy(p.dueDate)}` };
    return { counts: true, row: { ...head, amount: owed, currency: p.currency, date: late ? c.today : p.dueDate, why: part ? join(join(what, when), part) : join(what, when) } };
  }
  const amount = toAmount(raw.amount);
  const currency = toCurrency(raw.currency);
  if (amount === null || amount <= 0 || !currency || isDay(toDateStr(raw.dueDate))) return { counts: false };
  const paid = raw.paidAt ? (toAmount(raw.paidAmount) ?? amount) : 0;
  const owed = round2(Math.max(0, amount - paid));
  if (owed <= 0) return { counts: true };
  return { counts: true, row: { ...head, amount: owed, currency, date: null,
    why: { he: `תשלום${label ? ` (${label})` : ''} בלי תאריך לתשלום`, en: `payment${label ? ` (${label})` : ''} with no due date` } } };
}

/** Rule 1: the scheduled payments of a deal; null when it has none on record. */
function fromPayments(c: DealCtx): Draft[] | null {
  const raws = Array.isArray(c.deal.payments) ? (c.deal.payments as unknown[]).filter((p): p is Rec => !!p && typeof p === 'object') : [];
  const each = raws.map((raw) => paymentDraft(c, raw));
  return each.some((x) => x.counts) ? each.flatMap((x) => (x.row ? [x.row] : [])) : null;
}

/** The base a percent is taken on, per contract year: [{ amount, currency, why }] or a reason. */
function percentBase(c: DealCtx, base: CommissionBase, readers: ForecastReaders, fallbackCurrency: string):
  { salary?: { amount: number; currency: string; why: { he: string; en: string } }; fee?: { amount: number; currency: string; why: { he: string; en: string } } } | { reason: NoFigureReason } {
  const out: { salary?: { amount: number; currency: string; why: { he: string; en: string } }; fee?: { amount: number; currency: string; why: { he: string; en: string } } } = {};
  const cur = (f: Figure) => ((f.assumed ?? []).includes('currency') ? fallbackCurrency : f.currency);
  if (base === 'salary' || base === 'salary_and_fee') {
    const f = clear(asFigure(readers.figure(c.deal.salary, { salary: true })));
    if (!f || !(Number(f.perMonth) > 0)) return { reason: 'no_salary' };
    const currency = cur(f);
    const perMonth = Number(f.perMonth);
    out.salary = { amount: round2(perMonth * MONTHS_PER_YEAR), currency,
      why: { he: `שכר של ${formatMoney(perMonth, currency)} לחודש × 12`, en: `salary of ${formatMoney(perMonth, currency)} a month × 12` } };
  }
  if (base === 'fee' || base === 'salary_and_fee') {
    const f = clear(asFigure(readers.figure(c.deal.transferFee)));
    if (!f) return { reason: 'no_fee' };
    const currency = cur(f);
    out.fee = { amount: round2(Number(f.amount)), currency, why: { he: `דמי העברה של ${formatMoney(Number(f.amount), currency)}`, en: `transfer fee of ${formatMoney(Number(f.amount), currency)}` } };
  }
  return out;
}

/** A percent on salary (one row a contract year) and/or fee (once, with the first year). */
function percentRows(c: DealCtx, o: { percent: number; base: CommissionBase; years: number; currency: string; basis: ForecastBasis; label: { he: string; en: string } },
  readers: ForecastReaders, when: { date: string; assumed: boolean; why: { he: string; en: string } }): Outcome {
  const b = percentBase(c, o.base, readers, o.currency);
  if ('reason' in b) return b;
  const years = b.salary ? Math.max(1, Math.min(YEARS_MAX, o.years)) : 1;
  const head = { dealId: c.id, player: c.player, club: c.club, stage: c.stage, scenario: c.scenario, basis: o.basis };
  const rows = Array.from({ length: years }, (_, y): Draft[] => {
    const date = y === 0 ? when.date : addYears(when.date, y);
    const yearWhy = years > 1 ? [{ he: `שנת חוזה ${y + 1} מתוך ${years}`, en: `contract year ${y + 1} of ${years}` }] : [];
    const whenWhy = y === 0 ? when.why : { he: `${y === 1 ? 'שנה' : `${y} שנים`} אחרי ${dmy(when.date)}`, en: `${y === 1 ? 'a year' : `${y} years`} after ${dmy(when.date)}` };
    // Each base in its own currency: never added across currencies.
    const parts = [b.salary, y === 0 ? b.fee : undefined].filter((x): x is NonNullable<typeof x> => !!x);
    const currencies = [...new Set(parts.map((p) => p.currency))];
    return currencies.map((currency): Draft => {
      const mine = parts.filter((p) => p.currency === currency);
      const amount = round2(mine.reduce((n, p) => n + (p.amount * o.percent) / PERCENT, 0));
      const what = { he: `${o.label.he}: ${o.percent}% מ${mine.map((w) => w.why.he).join(' ועוד ')}`, en: `${o.label.en}: ${o.percent}% of ${mine.map((w) => w.why.en).join(' plus ')}` };
      return { ...head, amount, currency, date, dateAssumed: when.assumed, why: [what, whenWhy, ...yearWhy].reduce(join) };
    });
  }).flat();
  return { rows };
}

/** Rule 2: the deal's commission terms; null when it has none. */
function fromTerms(c: DealCtx, readers: ForecastReaders): Outcome | null {
  const raw = c.deal.commissionTerms;
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Rec;
  const kind = str(t.kind);
  if (!(COMMISSION_KINDS as readonly string[]).includes(kind)) return null;
  const currency = toCurrency(t.currency) ?? '';
  const when = dealDate(c, typeof t.expectedClose === 'string' ? t.expectedClose : undefined);
  const label = { he: 'תנאי העמלה', en: 'commission terms' };
  if (kind === 'fixed') {
    const amount = toAmount(t.amount);
    if (amount === null || amount <= 0 || !currency) return { reason: 'no_terms' };
    return { rows: [{ dealId: c.id, player: c.player, club: c.club, stage: c.stage, scenario: c.scenario, basis: 'terms', amount, currency,
      date: when.date, dateAssumed: when.assumed, why: join({ he: `${label.he}: סכום קבוע`, en: `${label.en}: a fixed sum` }, when.why) }] };
  }
  const percent = toAmount(t.percent);
  const base = (COMMISSION_BASES as readonly string[]).includes(str(t.base)) ? t.base as CommissionBase : null;
  if (percent === null || percent <= 0 || !base || !currency) return { reason: 'no_terms' };
  const years = Number.isInteger(Number(t.years)) && Number(t.years) >= 1 ? Number(t.years) : 1;
  return percentRows(c, { percent, base, years, currency, basis: 'terms', label }, readers, when);
}

/** Rule 3: the legacy free text, through the injected reader. */
function fromLegacy(c: DealCtx, readers: ForecastReaders): Outcome {
  const f = asFigure(readers.commission(c.deal.commission));
  if (!f) return { reason: 'no_terms' };
  if (f.unclear) return { reason: 'unclear_text' };
  const when = dealDate(c, undefined);
  const quoted = str(f.text ?? c.deal.commission).slice(0, QUOTE_CHARS);
  const label = { he: `טקסט העמלה בעסקה ("${quoted}")`, en: `the deal's commission text ("${quoted}")` };
  if (typeof f.percent === 'number' && f.percent > 0) {
    // A percent in the text is a percent of one contract year of the salary (as the deal room reads it).
    return percentRows(c, { percent: f.percent, base: 'salary', years: 1, currency: '', basis: 'legacy', label }, {
      ...readers,
      figure: (text, opts) => {
        const v = asFigure(readers.figure(text, opts));
        return v && !v.unclear ? { ...v, assumed: (v.assumed ?? []).filter((a) => a !== 'currency') } : v;
      },
    }, when);
  }
  const amount = toAmount(f.amount);
  const currency = toCurrency(f.currency);
  if (amount === null || amount <= 0 || !currency) return { reason: 'unclear_text' };
  // The reader takes a sum with no currency written as euros, as the deal room does; the row says so.
  const assumedCurrency = (f.assumed ?? []).includes('currency')
    ? [{ he: `לא נכתב מטבע: נקרא כ-${currency}`, en: `no currency written: read as ${currency}` }] : [];
  return { rows: [{ dealId: c.id, player: c.player, club: c.club, stage: c.stage, scenario: c.scenario, basis: 'legacy', amount, currency,
    date: when.date, dateAssumed: when.assumed, why: [label, ...assumedCurrency, when.why].reduce(join) }] };
}

const SCENARIO_ORDER: Record<Scenario, number> = { signed: 0, likely: 1, possible: 2 };
const zero = (): ScenarioSums => ({ signed: 0, likely: 0, possible: 0 });

function sumBy<K extends string>(rows: ForecastRow[], key: (r: ForecastRow) => string, name: K): Array<Record<K, string> & { currency: string } & ScenarioSums> {
  type Cell = Record<K, string> & { currency: string } & ScenarioSums;
  const cells = rows.reduce((map, r) => {
    const k = `${key(r)}|${r.currency}`;
    const was = map.get(k) ?? ({ [name]: key(r), currency: r.currency, ...zero() } as Cell);
    return map.set(k, { ...was, [r.scenario]: round2(was[r.scenario] + r.amount) });
  }, new Map<string, Cell>());
  return [...cells.values()].sort((a, b) => String(a[name]).localeCompare(String(b[name])) || a.currency.localeCompare(b.currency));
}

/** One deal's outcome: its rows or the reason it has no figure; null for a stage outside the forecast. */
function dealOutcome(deal: Rec, today: string, readers: ForecastReaders, players: Map<string, Rec>, clubs: Map<string, Rec>):
  { c: DealCtx; outcome: Outcome } | null {
  if (!deal || deal.deletedAt) return null;
  const stage = str(deal.stage);
  const scenario = STAGE_SCENARIO[stage];
  if (!scenario) return null;
  const c: DealCtx = {
    deal, id: str(deal.id), stage, scenario, today,
    player: str(deal.playerName) || nameOf(players.get(str(deal.playerId))),
    club: str(deal.clubName) || nameOf(clubs.get(str(deal.clubId))),
  };
  const paid = fromPayments(c);
  return { c, outcome: paid ? { rows: paid } : (fromTerms(c, readers) ?? fromLegacy(c, readers)) };
}

/**
 * A signed deal's row from its terms or its text dated before this month (`first`, 'YYYY-MM'):
 * an old signing or a past contract year, left out of the sums (the deal goes to noFigure as 'past').
 */
const isPast = (d: Draft, first: string): boolean =>
  d.scenario === 'signed' && d.basis !== 'payment' && !!d.date && d.date.slice(0, MONTH_LEN) < first;

/** A dated draft as a row of the forecast: a day before today counts in the current month. */
function placed(d: Draft & { date: string }, today: string): ForecastRow {
  const { date, ...rest } = d;
  const month = (date < today ? today : date).slice(0, MONTH_LEN);
  // A date the rules put before today (a past expected close, a contract signed earlier) is money due now.
  const why = date < today && d.basis !== 'payment'
    ? join(rest.why, { he: 'התאריך עבר: נספר החודש', en: 'the date has passed: counted this month' }) : rest.why;
  return { ...rest, why, month, quarter: quarterOf(month) };
}

const totalsOf = (rows: ForecastRow[]) => sumBy(rows, () => '', 'k').map(({ currency, signed, likely, possible }) => ({ currency, signed, likely, possible }));

/** byMonth, byQuarter and totals of the rows inside the window. */
function summed(rows: ForecastRow[], win: { first: string; last: string }): Pick<ForecastResult, 'byMonth' | 'byQuarter' | 'totals'> {
  const inWindow = rows.filter((r) => r.month >= win.first && r.month <= win.last);
  return { byMonth: sumBy(inWindow, (r) => r.month, 'month'), byQuarter: sumBy(inWindow, (r) => r.quarter, 'quarter'), totals: totalsOf(inWindow) };
}

/** The commission expected from these deals in the window. */
export function forecastCommission(deals: Array<Record<string, unknown>>, opts: ForecastOptions): ForecastResult {
  const today = toDateStr(opts.today) ?? '';
  if (!isDay(today)) throw new Error('forecastCommission: today must be YYYY-MM-DD');
  const win = forecastWindow(today, opts.months ?? MONTHS_DEFAULT);
  const players = new Map((opts.players ?? []).map((p) => [str(p.id), p]));
  const clubs = new Map((opts.clubs ?? []).map((c) => [str(c.id), c]));
  const outcomes = (deals ?? []).map((d) => dealOutcome(d, today, opts.readers, players, clubs)).filter((x): x is NonNullable<typeof x> => !!x);
  const all = outcomes.flatMap(({ outcome }) => ('rows' in outcome ? outcome.rows : []));
  const past = all.filter((d) => isPast(d, win.first));
  const drafts = all.filter((d) => !isPast(d, win.first));
  const rows = drafts.filter((d): d is Draft & { date: string } => !!d.date).map((d) => placed(d, today))
    .sort((a, b) => a.month.localeCompare(b.month) || SCENARIO_ORDER[a.scenario] - SCENARIO_ORDER[b.scenario]
      || a.player.localeCompare(b.player) || a.currency.localeCompare(b.currency));
  const undated = drafts.filter((d) => !d.date).map(({ date: _date, ...rest }): ForecastRow => ({ ...rest, month: '', quarter: '' }));
  const pastDeals = new Set(past.map((d) => d.dealId));
  const noFigure = outcomes.flatMap(({ c, outcome }): ForecastResult['noFigure'] => [
    ...('reason' in outcome ? [{ dealId: c.id, player: c.player, club: c.club, stage: c.stage, reason: outcome.reason }] : []),
    ...(pastDeals.has(c.id) ? [{ dealId: c.id, player: c.player, club: c.club, stage: c.stage, reason: 'past' as const }] : []),
  ]).sort((a, b) => a.player.localeCompare(b.player) || a.club.localeCompare(b.club));
  return { rows, ...summed(rows, win), undated, noFigure };
}

/** The rows after the window, per currency and scenario, with their count (the "later" line). */
export function forecastLater(result: ForecastResult, today: string, months: unknown = MONTHS_DEFAULT): { count: number; totals: Array<{ currency: string } & ScenarioSums> } {
  const { last } = forecastWindow(today, months);
  const later = result.rows.filter((r) => r.month > last);
  return { count: later.length, totals: totalsOf(later) };
}

/** The forecast of one scenario, or of one deal: its rows, and the sums rebuilt from them. */
export function filterForecast(result: ForecastResult, { scenario, dealId }: { scenario?: Scenario | ''; dealId?: string }, today: string, months: unknown = MONTHS_DEFAULT): ForecastResult {
  const keep = (r: ForecastRow) => (!scenario || r.scenario === scenario) && (!dealId || r.dealId === dealId);
  const rows = result.rows.filter(keep);
  return {
    rows, ...summed(rows, forecastWindow(today, months)),
    undated: result.undated.filter(keep),
    noFigure: result.noFigure.filter((n) => (!scenario || STAGE_SCENARIO[n.stage] === scenario) && (!dealId || n.dealId === dealId)),
  };
}

// ── the workbook: three sheets, the same for Golda's file and the app's export ──

/** The words of the forecast workbook, in its language. {c}, {n} and {m} are filled here. */
export interface ForecastWords {
  byMonth: string; byQuarter: string; byDeal: string;
  period: string; currency: string; signed: string; likely: string; possible: string;
  player: string; club: string; stage: string; scenario: string; amount: string; basis: string; assumed: string; note: string;
  payment: string; terms: string; legacy: string;
  no_terms: string; unclear_text: string; no_salary: string; no_fee: string;
  /** A signed deal's commission dated before this month: not counted, unknown if paid. */
  past: string;
  later: string; undated: string;
  /** "Total {c}": a currency's total row on a sheet with several currencies. */
  totalOf: string;
}

export interface ForecastSheetOptions {
  words: ForecastWords;
  today: string;
  months?: number;
  /** '2027-03' → the month in the file's language. */
  monthLabel: (month: string) => string;
  /** '2027-Q1' → the quarter in the file's language (default: as it is). */
  quarterLabel?: (quarter: string) => string;
  /** A deal stage in the file's language (default: as stored). */
  stageLabel?: (stage: string) => string;
}

// A {placeholder} in a word of the file. Matches "{c}" in "Total {c}"; rejects "{ c }" and "{}".
// https://regex101.com/?regex=%5C%7B(%5Cw%2B)%5C%7D&testString=Total%20%7Bc%7D%20%7B%20c%20%7D%20%7B%7D
const PLACEHOLDER = /\{(\w+)\}/g;
const fill = (s: string, v: Record<string, string>) => String(s).replace(PLACEHOLDER, (m, k: string) => v[k] ?? m);

/**
 * The three sheets of the forecast file: by month, by quarter, and by deal
 * (every row with its basis and an assumed date marked, then the rows after
 * the period and without a date, then the deals with no figure and why).
 * Money cells carry their own currency; a sheet in one currency gets the
 * builder's live totals row, a sheet in several gets one total row per
 * currency instead, so currencies are never added together.
 */
export function forecastSheets(result: ForecastResult, o: ForecastSheetOptions): WorkbookSheet[] {
  const W = o.words;
  const q = o.quarterLabel ?? ((x: string) => x);
  const st = o.stageLabel ?? ((x: string) => x);
  const money = (amount: number, currency: string) => ({ amount, currency });
  const sums: WorkbookColumn[] = [
    { key: 'currency', header: W.currency, type: 'text' },
    { key: 'signed', header: W.signed, type: 'money' },
    { key: 'likely', header: W.likely, type: 'money' },
    { key: 'possible', header: W.possible, type: 'money' },
  ];
  const periodSheet = <T extends { currency: string } & ScenarioSums>(name: string, list: T[], label: (x: T) => string): WorkbookSheet => {
    const line = (period: string, x: { currency: string } & ScenarioSums) => ({
      period, currency: x.currency, signed: money(x.signed, x.currency), likely: money(x.likely, x.currency), possible: money(x.possible, x.currency),
    });
    const currencies = [...new Set(list.map((x) => x.currency))];
    const rows: Array<Record<string, unknown>> = [
      ...list.map((x) => line(label(x), x)),
      ...(currencies.length > 1 ? result.totals.map((t) => line(fill(W.totalOf, { c: t.currency }), t)) : []),
    ];
    return { name, title: name, columns: [{ key: 'period', header: W.period, type: 'text' }, ...sums], rows,
      ...(currencies.length === 1 ? { totals: ['signed', 'likely', 'possible'] } : {}) };
  };
  const byMonth = periodSheet(W.byMonth, result.byMonth, (x) => o.monthLabel(x.month));
  const byQuarter = periodSheet(W.byQuarter, result.byQuarter, (x) => q(x.quarter));

  const { last } = forecastWindow(o.today, o.months ?? MONTHS_DEFAULT);
  const basisWord: Record<ForecastBasis, string> = { payment: W.payment, terms: W.terms, legacy: W.legacy };
  const scenarioWord: Record<Scenario, string> = { signed: W.signed, likely: W.likely, possible: W.possible };
  const dealRow = (r: ForecastRow, note: string) => ({
    player: r.player, club: r.club, stage: st(r.stage), scenario: scenarioWord[r.scenario], period: r.month ? o.monthLabel(r.month) : '',
    amount: money(r.amount, r.currency), basis: basisWord[r.basis], assumed: r.dateAssumed ? '✓' : '', note,
  });
  const dealRows = [
    ...result.rows.filter((r) => r.month <= last).map((r) => dealRow(r, '')),
    ...result.rows.filter((r) => r.month > last).map((r) => dealRow(r, W.later)),
    ...result.undated.map((r) => dealRow(r, W.undated)),
    ...result.noFigure.map((n) => ({ player: n.player, club: n.club, stage: st(n.stage), scenario: scenarioWord[STAGE_SCENARIO[n.stage]] ?? '', period: '', amount: '', basis: '', assumed: '', note: W[n.reason] })),
  ];
  const byDeal: WorkbookSheet = {
    name: W.byDeal, title: W.byDeal,
    columns: [
      { key: 'player', header: W.player, type: 'text' }, { key: 'club', header: W.club, type: 'text' }, { key: 'stage', header: W.stage, type: 'text' },
      { key: 'scenario', header: W.scenario, type: 'text' }, { key: 'period', header: W.period, type: 'text' }, { key: 'amount', header: W.amount, type: 'money' },
      { key: 'basis', header: W.basis, type: 'text' }, { key: 'assumed', header: W.assumed, type: 'text' }, { key: 'note', header: W.note, type: 'text' },
    ],
    rows: dealRows,
  };
  return [byMonth, byQuarter, byDeal];
}
