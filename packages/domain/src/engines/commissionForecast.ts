// Commission forecast (wave 5, idea 10, package D). Admin only (action 'money').
// Pure, no I/O; the text readers are injected (lib/golda-deal.js readFigure,
// readCommission), as the deal simulator's are.
//
// The scaffold's stub: the types and constants of plan 3.3 with an empty
// answer, so the forecast screen, the deal's commission block and
// lib/golda-forecast.js can call it before the package lands. Package D fills it.
//
// Rule order per deal whose stage is in STAGE_SCENARIO:
//   1. unpaid scheduled commission payments, by their due month   basis 'payment'
//   2. else deals/{id}.commissionTerms                            basis 'terms'
//   3. else the legacy `commission` text (readers.commission)     basis 'legacy'
//   else the deal goes to noFigure with its reason.
// Sums are per currency and per scenario as they are: never multiplied by a
// probability, never added across currencies.
import { CURRENCIES, type Currency } from './finance.js';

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
export type NoFigureReason = 'no_terms' | 'unclear_text' | 'no_salary' | 'no_fee';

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

/** The commission expected from these deals in the window (stub: empty). */
export function forecastCommission(deals: Array<Record<string, unknown>>, opts: ForecastOptions): ForecastResult {
  return emptyForecast();
}
