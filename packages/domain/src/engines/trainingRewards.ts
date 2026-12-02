// Training compensation (RSTP art. 20 and Annexe 4) and the solidarity
// mechanism (RSTP art. 21 and Annexe 5): pure functions over a player's
// career. The calculator screen, the server and Golda call these same two
// functions, so the screen and WhatsApp give the same number.
//
// The regulations count calendar years of the player's birthdays (12th to
// 21st for training compensation, 12th to 23rd for solidarity), not seasons.
// Y(n) below is the calendar year of the n-th birthday: year of birth + n.
//
// Every rule used was checked on 2026-12-02 in FIFA's own PDFs: the RSTP of
// July 2025 and of January 2027 (arts 1(2), 3(2), 20, 21, 21bis and Annexes 4
// and 5, word for word the same in both editions), the FIFA Clearing House
// Regulations of January 2026 and "Training costs and categorisation of
// clubs as of 2026". Each result cites the article, the edition and its page.
// What comes from FIFA's Help Centre is marked 'guidance', and every choice
// the text leaves open is listed in `assumptions`.
//
// The texts in `notes`, `assumptions`, TR_TEXT and rewardsText() are fixed
// English sentences: the screen translates each one with t() (they are keys of
// the dictionaries), and Golda renders them in the language of the chat.
import type { RuleOutcome, RuleSource } from '../constants.js';
import type { ClubCategory, Confederation, CostRow, TrainingCostsTable } from '../trainingCosts.js';
import { TRAINING_COSTS, ASSOCIATION_CATEGORIES, EU_EEA, CLUB_CATEGORIES } from '../trainingCosts.js';
import { daysBetween, addDays } from './dates.js';
import { formatMoney } from './finance.js';

export type CareerStatus = 'amateur' | 'professional';

/** One registration in the player's career (the player passport). */
export interface CareerRow {
  club: string;
  /** FIFA association code of the club (ISR, GER...). */
  association: string;
  /** YYYY-MM-DD, inclusive. */
  from: string;
  /** YYYY-MM-DD, inclusive; empty while still registered. */
  to: string;
  status: CareerStatus;
  loan?: boolean;
  category?: ClubCategory;
}

export type TcMoveType = 'first_professional' | 'international_transfer' | 'domestic_transfer';
export type ContractOffer = 'offered' | 'not_offered' | 'unknown';

export interface TcInput {
  dateOfBirth: string;
  gender?: 'male' | 'female';
  career: CareerRow[];
  move: {
    type: TcMoveType;
    registrationDate: string;
    newClub: { name: string; association: string; category: ClubCategory | null };
    formerClubCategory?: ClubCategory | null;
    /** The former club terminated the contract without just cause (Annexe 4 art. 2(2)(a)). */
    terminatedWithoutJustCause?: boolean;
    /** The professional reacquires amateur status on the transfer (art. 2(2)(c)). */
    reacquiresAmateur?: boolean;
    /** EU/EEA: the former club's contract offer (art. 6(3)). */
    contractOffer?: ContractOffer;
    /** Training stated as completed earlier than the 21st birthday year (art. 1(1)). */
    trainingCompletedOn?: string;
    /** The player terminated the contract with just cause (Help Centre guidance only: a note). */
    playerTerminatedWithJustCause?: boolean;
  };
  /** Override of the EU/EEA rule of art. 6 (the list is not FIFA's). */
  euEea?: boolean | null;
}

export interface TcYear {
  year: number;
  days: number;
  daysIn: number;
  rate: number;
  amount: number;
}

export interface TcLine {
  club: string;
  association: string;
  years: TcYear[];
  amount: number;
  /** Clubs of the new club's association on a first registration: national rules, not computed. */
  nationalRules?: boolean;
  /** Under EUR 100: discarded in the Clearing House (FCHR art. 12.4). */
  underClearingHouseMinimum?: boolean;
  /** The former club: the last club before the registration. */
  former?: boolean;
  note?: string;
}

export interface TcResult extends RuleOutcome {
  /** False when Annexe 4 does not apply at all (women's football, outside the annexe). */
  applicable: boolean;
  due: boolean;
  /** The rule that decided, when nothing is due or it does not apply (a key of TR_TEXT). */
  reason: string | null;
  currency: 'USD' | 'EUR' | null;
  lines: TcLine[];
  total: number | null;
  /** Registration date + 30 days, outside the Clearing House. */
  payBy: string | null;
  /** Typed problems that stop a number (keys of TR_TEXT: overlap, missing date of birth, unknown category). */
  errors: string[];
  /** The new club's category was not given: one result per category its association may use. */
  byCategory?: { category: ClubCategory; result: TcResult }[];
  /** The new club's category the result was computed for. */
  category?: ClubCategory | null;
  /** Annexe 4 art. 6 (EU/EEA) was applied. */
  euEea?: boolean;
  /** The yearly rate from the year of the 16th birthday (art. 5(2), or art. 6(1)). */
  baseRate?: number | null;
  /** The costs table used (TRAINING_COSTS id). */
  table?: string | null;
}

export type SolMode = 'agreed' | 'received';

export interface SolInput {
  dateOfBirth: string;
  gender?: 'male' | 'female';
  career: CareerRow[];
  transfer: {
    fromAssociation: string;
    toAssociation: string;
    /** YYYY-MM-DD of the registration with the new club. */
    date: string;
  };
  compensation: {
    mode: SolMode;
    amount: number;
    currency: string;
    instalments?: { amount: number; paidOn?: string }[];
  };
}

export interface SolLine {
  club: string;
  association: string;
  /** Share of the 5%, 0 to 1. */
  share: number;
  amount: number;
  entitled: boolean;
  note?: string;
}

export interface SolResult extends RuleOutcome {
  applicable: boolean;
  reason: string | null;
  currency: string | null;
  /** The compensation the 5% is taken from (without training compensation). */
  base: number | null;
  pot: number | null;
  lines: SolLine[];
  unallocated: number | null;
  instalments: { amount: number; dueBy: string | null; lines: SolLine[] }[];
  errors: string[];
}

// ── The texts (each one a dictionary key on the screen) ─────────────────────

/** Reasons and errors, by code. */
export const TR_TEXT: Record<string, string> = {
  women: 'Training compensation does not apply to women\'s football (RSTP art. 20).',
  after_age_23: 'The registration is after the end of the calendar year of the 23rd birthday: training compensation is not due (RSTP art. 20, Annexe 4 art. 2(1)).',
  outside_annexe: 'A move between two clubs of the same association is outside Annexe 4: national rules apply and are not computed here (RSTP art. 1(2)).',
  category_iv: 'The new club is in category IV: training compensation is not due (Annexe 4 art. 2(2)(b)).',
  reacquires_amateur: 'The professional reacquires amateur status on the transfer: training compensation is not due (Annexe 4 art. 2(2)(c)).',
  no_training_years: 'No registration falls in the calendar years that count.',
  national_rules_only: 'Every training club belongs to the new club\'s association: national rules apply and are not computed here.',
  no_compensation: 'No compensation is paid for the transfer, so there is nothing to distribute (RSTP art. 21).',
  missing_date_of_birth: 'The date of birth is missing.',
  invalid_date: 'A date is missing or not valid.',
  overlap: 'Two registrations overlap. Keep one club per day (a loan counts for the club the player was loaned to).',
  unknown_association: 'An association is missing or not recognised.',
  unknown_category: 'The new club\'s category is unknown.',
  unknown_former_category: 'The former club\'s category is unknown (needed for Annexe 4 art. 6(1)).',
  category_not_available: 'That category is not available for this association in the 2026 costs document.',
  no_former_club: 'No club in the career before the registration date.',
  invalid_amount: 'The compensation amount is not valid.',
};

export const TR_NOTES = {
  national: 'Clubs of the new club\'s association are left to national rules (FIFA Help Centre guidance) and are not computed.',
  under100: 'Amounts under EUR 100 are discarded in the Clearing House (FCHR art. 12.4).',
  payBy: 'Outside the Clearing House the new club pays within 30 days of the registration (Annexe 4 art. 3(2)).',
  clearingHouse: 'In the Clearing House: the provisional passport is open for 10 days (FCHR art. 8.2), the review lasts 15 days (art. 9.2), payment is due 30 days after the Request to Pay (art. 13.2), then a 2.5% levy and 7 more days (art. 13.4).',
  disproportionate: 'The Dispute Resolution Chamber may adjust an amount that is clearly disproportionate (Annexe 4 art. 5(4)).',
  clubGone: 'If a training club no longer exists, its association may receive the amount for youth football (Annexe 4 art. 3(3), Annexe 5 art. 2(4)).',
  waiver: 'FIFA Help Centre guidance: training compensation may be waived, and is presumed included in a transfer fee unless agreed otherwise.',
  offerUnknown: 'EU/EEA: if the former club did not offer a contract in writing at least 60 days before the contract expired, nothing is payable to it unless it justifies its entitlement (Annexe 4 art. 6(3)).',
  offerNot: 'EU/EEA: the former club made no contract offer, so its line is zero unless it justifies its entitlement (Annexe 4 art. 6(3)).',
  tableYear: 'The costs table of the registration year is not on record: the amounts of the 2026 document were used.',
  completedEarly: 'Training stated as completed early: the later years are dropped. Whether it ended early is for a tribunal to decide (Annexe 4 art. 1(1)).',
  amateur30: 'Re-registering as a professional within 30 months of becoming an amateur again triggers training compensation (RSTP art. 3(2)).',
  justCause: 'FIFA Help Centre guidance: not due when the player terminated with just cause. This is not in the annexe text.',
  terminated: 'The former club terminated without just cause: its line is zero, and earlier clubs keep their rights (Annexe 4 art. 2(2)(a)).',
  bothCategories: 'The new club\'s category is not on record: the result is shown for each category its association may use.',
  // Solidarity
  received: 'The amount received is treated as the compensation with the 5% already withheld (FCHR art. 11.4).',
  unallocated: 'FIFA Help Centre guidance: what is not allocated stays with the former club as part of the fee.',
  domestic: 'In a transfer inside one association only training clubs of other associations are entitled (Annexe 5 art. 1(2)(b)).',
  womenSolidarity: 'Whether the solidarity mechanism applies in women\'s football was not checked.',
  art21bis: 'From 1 January 2027 a player may share in the transfer fee (RSTP art. 21bis). How this combines with solidarity is not stated in the regulations and is not computed.',
  payBySolidarity: 'Outside the Clearing House the new club pays within 30 days of the registration, or of each contingent payment (Annexe 5 art. 2(1)).',
  instalments: 'The instalments do not add up to the compensation entered.',
} as const;

export const TR_ASSUMPTIONS = {
  A1: 'A part year counts as the days registered divided by the days of that year.',
  A2: 'The costs table used is the one valid on the registration date.',
  A3: 'Under the EU/EEA rule the years of the 12th to 15th birthdays stay at the category IV rate.',
  A4: 'The limit of the 23rd birthday year also applies to a first professional registration.',
  A5: 'The EU/EEA list is EU and EEA membership; it is not in the FIFA regulations.',
  A6: 'On a later transfer, every period with the former club counts.',
} as const;

// ── The documents ───────────────────────────────────────────────────────────

const READ_ON = '2026-12-02';
type Edition = 'jul2025' | 'jan2027';
const NEW_EDITION: Edition = 'jan2027';
const RSTP_NEW_FROM = '2027-01-01';
const RSTP_DOC = 'Regulations on the Status and Transfer of Players (RSTP)';
const RSTP_EDITIONS: Record<Edition, { label: string; url: string; pages: Record<string, string> }> = {
  jul2025: {
    label: 'July 2025',
    url: 'https://digitalhub.fifa.com/m/4139b312ba9cfb4f/original/Regulations-on-the-Status-and-Transfer-of-Players-July-2025-edition.pdf',
    // The printed pages: this edition prints two pages on each sheet.
    pages: {
      'art. 1(2)': 'p. 13', 'art. 3(2)': 'pp. 16-17', 'art. 20': 'p. 46', 'art. 21': 'p. 46',
      'Annexe 4 art. 1(1)': 'pp. 84-85', 'Annexe 4 art. 2(1)': 'pp. 84-85', 'Annexe 4 art. 2(2)': 'pp. 86-87',
      'Annexe 4 art. 3': 'pp. 86-87', 'Annexe 4 art. 4': 'pp. 86-87', 'Annexe 4 art. 5': 'pp. 86-87',
      'Annexe 4 art. 6(1)': 'pp. 88-89', 'Annexe 4 art. 6(2)': 'pp. 88-89', 'Annexe 4 art. 6(3)': 'pp. 88-89',
      'Annexe 5 art. 1(1)': 'pp. 88-89', 'Annexe 5 art. 1(2)': 'pp. 90-91', 'Annexe 5 art. 2': 'pp. 90-91',
    },
  },
  jan2027: {
    label: 'January 2027',
    url: 'https://digitalhub.fifa.com/asset/e495d04b-ef95-4d07-ace2-ea4d7781d7de/Regulations-on-the-Status-and-Transfer-of-Players_January-2027.pdf',
    pages: {
      'art. 1(2)': 'p. 16', 'art. 3(2)': 'p. 19', 'art. 20': 'p. 51', 'art. 21': 'p. 51', 'art. 21bis': 'p. 53',
      'Annexe 4 art. 1(1)': 'p. 91', 'Annexe 4 art. 2(1)': 'p. 91', 'Annexe 4 art. 2(2)': 'p. 91',
      'Annexe 4 art. 3': 'p. 92', 'Annexe 4 art. 4': 'pp. 92-93', 'Annexe 4 art. 5': 'p. 93',
      'Annexe 4 art. 6(1)': 'p. 93', 'Annexe 4 art. 6(2)': 'p. 94', 'Annexe 4 art. 6(3)': 'p. 94',
      'Annexe 5 art. 1(1)': 'p. 95', 'Annexe 5 art. 1(2)': 'p. 96', 'Annexe 5 art. 2': 'p. 96',
    },
  },
};
const FCHR = {
  document: 'FIFA Clearing House Regulations (FCHR)', edition: 'January 2026',
  url: 'https://digitalhub.fifa.com/m/743a062f59a3a50b/original/FIFA-Clearing-House-Regulations-January-2026-edition.pdf',
};
const FCHR_PAGES: Record<string, string> = { 'art. 8.2': 'p. 15', 'art. 9.2': 'p. 16', 'art. 11.4': 'p. 18', 'art. 12.4': 'p. 20', 'art. 13.2': 'p. 21', 'art. 13.4': 'p. 21' };
const HELP = {
  tc: { document: 'FIFA Regulatory Help Centre, "Training compensation"', url: 'https://support.fifatms.com/en/support/solutions/articles/7000097496-training-compensation' },
  sol: { document: 'FIFA Regulatory Help Centre, "Solidarity mechanism"', url: 'https://support.fifatms.com/en/support/solutions/articles/7000097497-solidarity-mechanism' },
};

/** Which edition of the RSTP is in force on a day (their Annexes 4 and 5 are the same text). */
const editionOn = (day: string): Edition => (day >= RSTP_NEW_FROM ? 'jan2027' : 'jul2025');

/** A citation of the RSTP: the article with its page in that edition (the longest matching page key). */
const rstpSource = (edition: Edition, article: string): RuleSource => {
  const ed = RSTP_EDITIONS[edition];
  const key = Object.keys(ed.pages).filter((k) => article.startsWith(k)).sort((x, y) => y.length - x.length)[0];
  return {
    document: RSTP_DOC, edition: ed.label,
    article: key ? `${article}, ${ed.pages[key]}` : article,
    url: ed.url, readOn: READ_ON, status: 'verified',
  };
};
const fchrSource = (article: string): RuleSource => ({ ...FCHR, article: FCHR_PAGES[article] ? `${article}, ${FCHR_PAGES[article]}` : article, readOn: READ_ON, status: 'verified' });
const helpSource = (kind: 'tc' | 'sol'): RuleSource => ({ ...HELP[kind], edition: `web page read ${READ_ON}`, article: '', readOn: READ_ON, status: 'guidance' });
const costsSource = (table: TrainingCostsTable, pages: number[]): RuleSource => {
  const list = [...new Set(pages)].sort((x, y) => x - y);
  return {
    document: table.title,
    edition: `as of ${table.validFrom.slice(0, YEAR_CHARS)} (dated ${table.dated})`,
    article: `amounts p. 1${list.length ? `; categories of the associations p. ${list.join(', ')}` : ''}`,
    url: table.url, readOn: table.readOn, status: table.status,
  };
};

/** Collects sources, notes and assumptions without repeats, in the order used. */
class Cite {
  sources: RuleSource[] = [];
  notes: string[] = [];
  assumptions: string[] = [];
  src(s: RuleSource) { if (!this.sources.some((x) => x.document === s.document && x.edition === s.edition && x.article === s.article)) this.sources.push(s); return this; }
  note(n: string) { if (!this.notes.includes(n)) this.notes.push(n); return this; }
  assume(a: string) { if (!this.assumptions.includes(a)) this.assumptions.push(a); return this; }
  out() { return { sources: [...this.sources], notes: [...this.notes], assumptions: [...this.assumptions] }; }
}

// ── The numbers of the regulations ──────────────────────────────────────────

/** Calendar year of the 12th birthday: training starts (Annexe 4 art. 1(1), Annexe 5 art. 1(1)). */
const FIRST_AGE = 12;
/** Up to the calendar year of the 15th birthday: category IV costs (Annexe 4 art. 5(3)); 5% of the 5% (Annexe 5). */
const YOUNG_LAST_AGE = 15;
/** Training compensation counts training up to the calendar year of the 21st birthday (Annexe 4 art. 5(2)). */
const TRAINING_LAST_AGE = 21;
/** Nothing is due after the calendar year of the 23rd birthday (art. 20); solidarity counts to it (Annexe 5 art. 1(1)). */
const LAST_AGE = 23;
/** Payment within 30 days (Annexe 4 art. 3(2), Annexe 5 art. 2(1)). */
const PAY_WITHIN_DAYS = 30;
/** Entitlements under EUR 100 are discarded in the Clearing House (FCHR art. 12.4). */
const CLEARING_HOUSE_MINIMUM = 100;
/** The solidarity contribution: 5% of the compensation (Annexe 5 art. 1(1)). */
const SOLIDARITY_RATE = 0.05;
/** Of the 5%: 5% a year to the 15th birthday year, then 10% a year (Annexe 5 art. 1(1)). */
const SHARE_YOUNG = 0.05;
const SHARE_OLDER = 0.10;

const YEAR_CHARS = 4;
const CENTS = 100;
const SHARE_DIGITS = 1e6;
/** Instalments that differ from the total by less than half a cent add up. */
const HALF_CENT = 0.005;

// ── Calendar arithmetic ─────────────────────────────────────────────────────

// A calendar day written as YYYY-MM-DD. Matches "2024-07-01"; rejects "2024-7-1", "01/07/2024" (and "2024-02-30" by the date check).
// https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2024-07-01%0A2024-7-1%0A01%2F07%2F2024
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: unknown): s is string => typeof s === 'string' && DAY.test(s)
  && !isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const yearOf = (d: string): number => Number(d.slice(0, YEAR_CHARS));
/** 365 or 366. */
const daysInYear = (y: number): number => daysBetween(`${y}-01-01`, `${y + 1}-01-01`);
const minDay = (a: string, b: string): string => (a < b ? a : b);
const maxDay = (a: string, b: string): string => (a > b ? a : b);
const round2 = (n: number): number => Math.round((n + Number.EPSILON) * CENTS) / CENTS;
/** The whole years from `a` to `b`, both included. */
const yearsFrom = (a: number, b: number): number[] => (b < a ? [] : Array.from({ length: b - a + 1 }, (_, i) => a + i));
const FAR = '9999-12-31';

/** Days of calendar year `y` on which a registration [from, to] falls, before `before` (exclusive). */
const daysIn = (row: { from: string; to: string }, y: number, before: string): number => {
  const start = maxDay(row.from, `${y}-01-01`);
  const end = minDay(minDay(row.to || FAR, `${y}-12-31`), addDays(before, -1));
  return end < start ? 0 : daysBetween(start, end) + 1;
};

/** Category I is the highest: a lower rank is a higher category. */
const rankOf = (c: ClubCategory): number => CLUB_CATEGORIES.indexOf(c);

// ── Career checks shared by both mechanisms ─────────────────────────────────

const assocOf = (code: unknown): string => String(code || '').trim().toUpperCase();
const clubKeyOf = (r: CareerRow): string => `${String(r.club || '').trim().toLowerCase()}|${assocOf(r.association)}`;
const byFrom = (x: CareerRow, y: CareerRow) => x.from.localeCompare(y.from);

/** Typed problems with the date of birth and the career; [] when it can be used. */
function careerErrors(dateOfBirth: string, career: CareerRow[], days: unknown[]): string[] {
  const rows = Array.isArray(career) ? career : [];
  const badDob = !!dateOfBirth && !isDay(dateOfBirth);
  const badDays = badDob || rows.some((r) => !isDay(r.from) || (r.to && !isDay(r.to)) || (r.to && r.to < r.from)) || days.some((d) => !isDay(d));
  const sorted = badDays ? [] : [...rows].sort(byFrom);
  const overlap = sorted.some((r, i) => i > 0 && (!sorted[i - 1].to || sorted[i - 1].to >= r.from));
  return [
    ...(!dateOfBirth ? ['missing_date_of_birth'] : []),
    ...(badDays ? ['invalid_date'] : []),
    ...(rows.some((r) => !ASSOCIATION_CATEGORIES[assocOf(r.association)]) ? ['unknown_association'] : []),
    ...(overlap ? ['overlap'] : []),
  ];
}

interface ClubGroup { key: string; club: string; association: string; rows: CareerRow[] }

/** The career grouped by club, in the order of first registration. */
const groupByClub = (career: CareerRow[]): ClubGroup[] => [...career].sort(byFrom).reduce<ClubGroup[]>((out, r) => {
  const key = clubKeyOf(r);
  const g = out.find((x) => x.key === key);
  if (g) g.rows.push(r);
  else out.push({ key, club: String(r.club || '').trim(), association: assocOf(r.association), rows: [r] });
  return out;
}, []);

/** Days a club group was registered in year `y`, before `before`. */
const groupDays = (g: ClubGroup, y: number, before: string): number => g.rows.reduce((n, r) => n + daysIn(r, y, before), 0);

const confederationOf = (code: string): Confederation | null => ASSOCIATION_CATEGORIES[code]?.confederation ?? null;
const costOf = (table: TrainingCostsTable, conf: Confederation, cat: ClubCategory): number | null => (table.perYear[conf] as CostRow)[cat];

/** The costs table valid on a day (exact: its own year), else the nearest earlier one, else the first. */
function tableOn(day: string): { table: TrainingCostsTable; exact: boolean } {
  const exact = TRAINING_COSTS.find((t) => t.validFrom <= day && (!t.validTo || day <= t.validTo) && yearOf(day) === yearOf(t.validFrom));
  if (exact) return { table: exact, exact: true };
  const sorted = [...TRAINING_COSTS].sort((x, y) => x.validFrom.localeCompare(y.validFrom));
  const before = sorted.filter((t) => t.validFrom <= day).pop();
  return { table: before || sorted[0], exact: false };
}

// ── Training compensation ───────────────────────────────────────────────────

const emptyTc = (cite: Cite, extra: Partial<TcResult>): TcResult => ({
  applicable: true, due: false, reason: null, currency: null, lines: [], total: null, payBy: null, errors: [],
  ...cite.out(), ...extra,
});

/** Training compensation for one registration (RSTP art. 20, Annexe 4). */
export function trainingCompensation(input: TcInput): TcResult {
  const move = input?.move || ({} as TcInput['move']);
  const reg = move.registrationDate;
  const newAssoc = assocOf(move.newClub?.association);
  const cite = new Cite();
  const found = careerErrors(input?.dateOfBirth, input?.career, [reg, ...(move.trainingCompletedOn ? [move.trainingCompletedOn] : [])]);
  const errors = !ASSOCIATION_CATEGORIES[newAssoc] && !found.includes('unknown_association') ? [...found, 'unknown_association'] : found;
  if (errors.length) return emptyTc(cite, { errors });

  const ed = editionOn(reg);
  // 1. Women's football.
  if (input.gender === 'female') {
    cite.src(rstpSource(ed, 'art. 20'));
    return emptyTc(cite, { applicable: false, reason: 'women' });
  }
  // 2. After the calendar year of the 23rd birthday.
  const born = yearOf(input.dateOfBirth);
  const Y = (n: number) => born + n;
  if (yearOf(reg) > Y(LAST_AGE)) {
    cite.src(rstpSource(ed, 'art. 20')).src(rstpSource(ed, 'Annexe 4 art. 2(1)')).assume(TR_ASSUMPTIONS.A4);
    return emptyTc(cite, { reason: 'after_age_23' });
  }
  // 3. Inside one association: outside the annexe.
  const before = input.career.filter((r) => r.from < reg);
  const groups = groupByClub(before);
  const formerRow = [...before].sort(byFrom).pop() || null;
  const formerKey = formerRow ? clubKeyOf(formerRow) : null;
  const formerAssoc = formerRow ? assocOf(formerRow.association) : null;
  const transfer = move.type !== 'first_professional';
  if (move.type === 'domestic_transfer' || (transfer && formerAssoc === newAssoc)) {
    cite.src(rstpSource(ed, 'art. 1(2)')).src(rstpSource(ed, 'Annexe 4 art. 2(1)(b)'));
    return emptyTc(cite, { applicable: false, reason: 'outside_annexe' });
  }
  if (!formerRow) return emptyTc(cite, { errors: ['no_former_club'] });

  // The new club's category: given, or the only one its association may use,
  // or each one it may use when there are two (an Israeli club: III or IV).
  const allowed = ASSOCIATION_CATEGORIES[newAssoc].categories;
  const category = move.newClub?.category || (allowed.length === 1 ? allowed[0] : null);
  if (!category) return bothCategories(input, allowed, cite);
  if (!allowed.includes(category)) return emptyTc(cite, { errors: ['category_not_available'] });

  const { table, exact } = tableOn(reg);
  cite.src(rstpSource(ed, 'art. 20')).src(rstpSource(ed, 'Annexe 4 art. 2(1)')).assume(TR_ASSUMPTIONS.A2);
  if (!exact) cite.note(TR_NOTES.tableYear);
  const confNew = confederationOf(newAssoc) as Confederation;
  const pages = [ASSOCIATION_CATEGORIES[newAssoc].page || 0].filter(Boolean);
  // 4. Category IV: not due.
  if (category === 'IV') {
    cite.src(rstpSource(ed, 'Annexe 4 art. 2(2)(b)')).src(costsSource(table, pages));
    return emptyTc(cite, { reason: 'category_iv', category, table: table.id });
  }
  // 6. Reacquiring amateur status: not due.
  if (move.reacquiresAmateur) {
    cite.src(rstpSource(ed, 'Annexe 4 art. 2(2)(c)')).src(rstpSource(ed, 'art. 3(2)')).note(TR_NOTES.amateur30);
    return emptyTc(cite, { reason: 'reacquires_amateur', category, table: table.id });
  }

  const currency = table.perYear[confNew].currency;
  const newCost = costOf(table, confNew, category);
  const ivCost = costOf(table, confNew, 'IV');
  if (newCost === null || ivCost === null) return emptyTc(cite, { errors: ['category_not_available'] });

  // EU/EEA (art. 6): between two different associations of the EU/EEA, or as the user set it.
  const autoEu = !!formerAssoc && formerAssoc !== newAssoc && EU_EEA.includes(formerAssoc) && EU_EEA.includes(newAssoc);
  const eu = input.euEea === true || input.euEea === false ? input.euEea : autoEu;
  if (input.euEea === false && autoEu) cite.assume(TR_ASSUMPTIONS.A5);
  const euBase = eu ? euRate(table, category, newCost, move.formerClubCategory || formerRow.category || null, formerAssoc as string) : null;
  if (euBase && 'error' in euBase) return emptyTc(cite, { errors: [euBase.error] });
  const base = euBase ? euBase.base : newCost;
  if (euBase) {
    cite.src(rstpSource(ed, euBase.higher ? 'Annexe 4 art. 6(1)(a)' : 'Annexe 4 art. 6(1)(b)')).assume(TR_ASSUMPTIONS.A3).assume(TR_ASSUMPTIONS.A5);
    pages.push(ASSOCIATION_CATEGORIES[formerAssoc as string].page || 0);
  }
  cite.src(rstpSource(ed, 'Annexe 4 art. 5(1)-(3)')).src(costsSource(table, pages.filter(Boolean)));

  // Which years count: Y(12) to Y(21), or to the year training was completed.
  const lastYear = move.trainingCompletedOn ? Math.min(Y(TRAINING_LAST_AGE), yearOf(move.trainingCompletedOn)) : Y(TRAINING_LAST_AGE);
  if (move.trainingCompletedOn) {
    cite.src(rstpSource(ed, 'Annexe 4 art. 1(1)')).note(TR_NOTES.completedEarly);
    if (eu) cite.src(rstpSource(ed, 'Annexe 4 art. 6(2)'));
  }
  const rateOf = (y: number) => (y <= Y(YOUNG_LAST_AGE) ? ivCost : base);

  // Who is entitled: every club from Y(12) on a first registration; the former club alone on a transfer.
  const entitled = transfer ? groups.filter((g) => g.key === formerKey) : groups;
  if (transfer) cite.assume(TR_ASSUMPTIONS.A6);
  cite.src(rstpSource(ed, 'Annexe 4 art. 3(1)')).assume(TR_ASSUMPTIONS.A1);

  const lines = entitled.map((g) => {
    const exactYears = yearsFrom(Y(FIRST_AGE), lastYear)
      .map((y) => ({ y, days: groupDays(g, y, reg) }))
      .filter((x) => x.days > 0)
      .map(({ y, days }) => ({ year: y, days, daysIn: daysInYear(y), rate: rateOf(y), exact: rateOf(y) * days / daysInYear(y) }));
    if (!exactYears.length) return null;
    const years: TcYear[] = exactYears.map(({ exact: x, ...rest }) => ({ ...rest, amount: round2(x) }));
    const line: TcLine = { club: g.club, association: g.association, years, amount: round2(exactYears.reduce((n, x) => n + x.exact, 0)), ...(g.key === formerKey ? { former: true } : {}) };
    return adjustLine(line, { cite, ed, transfer, newAssoc, eu, former: g.key === formerKey, move });
  }).filter((l): l is TcLine => l !== null);

  const facts = { currency, category, table: table.id, baseRate: base, euEea: eu };
  if (!lines.length) return emptyTc(cite, { reason: 'no_training_years', ...facts });
  const computed = lines.filter((l) => !l.nationalRules);
  if (!computed.length) return emptyTc(cite, { reason: 'national_rules_only', lines, ...facts });
  const total = round2(computed.reduce((n, l) => n + l.amount, 0));
  const due = total > 0;
  if (move.playerTerminatedWithJustCause) cite.note(TR_NOTES.justCause).src(helpSource('tc'));
  if (due) {
    cite.src(rstpSource(ed, 'Annexe 4 art. 3(2)')).note(TR_NOTES.payBy)
      .note(TR_NOTES.clearingHouse).src(fchrSource('art. 8.2')).src(fchrSource('art. 9.2')).src(fchrSource('art. 13.2')).src(fchrSource('art. 13.4'))
      .note(TR_NOTES.disproportionate).src(rstpSource(ed, 'Annexe 4 art. 5(4)'))
      .note(TR_NOTES.clubGone).src(rstpSource(ed, 'Annexe 4 art. 3(3)'))
      .note(TR_NOTES.waiver).src(helpSource('tc'));
  }
  return {
    applicable: true, due, reason: null, lines, total,
    payBy: due ? addDays(reg, PAY_WITHIN_DAYS) : null, errors: [],
    ...facts, ...cite.out(),
  };
}

/** The new club's category is not given and its association may use two: one result for each. */
function bothCategories(input: TcInput, allowed: ClubCategory[], cite: Cite): TcResult {
  if (allowed.length > 2) return emptyTc(cite, { errors: ['unknown_category'] });
  const move = input.move;
  const byCategory = allowed.map((c) => ({ category: c, result: trainingCompensation({ ...input, move: { ...move, newClub: { ...move.newClub, category: c } } }) }));
  byCategory.forEach((b) => {
    b.result.sources.forEach((s) => cite.src(s));
    b.result.notes.forEach((n) => cite.note(n));
    b.result.assumptions.forEach((a) => cite.assume(a));
  });
  cite.note(TR_NOTES.bothCategories);
  const first = byCategory[0].result;
  const due = byCategory.some((b) => b.result.due);
  return {
    ...emptyTc(cite, {}), applicable: first.applicable, due, currency: first.currency, category: null, byCategory,
    errors: [...new Set(byCategory.flatMap((b) => b.result.errors))],
    payBy: due ? addDays(move.registrationDate, PAY_WITHIN_DAYS) : null,
  };
}

/** Annexe 4 art. 6(1): the yearly rate inside the EU/EEA, from the categories of the two clubs. */
function euRate(table: TrainingCostsTable, category: ClubCategory, newCost: number, formerCat: ClubCategory | null, formerAssoc: string): { base: number; higher: boolean } | { error: string } {
  if (!formerCat) return { error: 'unknown_former_category' };
  const formerCost = costOf(table, confederationOf(formerAssoc) as Confederation, formerCat);
  if (formerCost === null) return { error: 'category_not_available' };
  const higher = rankOf(category) < rankOf(formerCat);
  return { base: higher ? (newCost + formerCost) / 2 : newCost, higher };
}

/** The rules that change one club's line: national rules, termination, the EU/EEA offer, the EUR 100 floor. */
function adjustLine(line: TcLine, c: { cite: Cite; ed: Edition; transfer: boolean; newAssoc: string; eu: boolean; former: boolean; move: TcInput['move'] }): TcLine {
  const { cite, ed, move } = c;
  const out = { ...line };
  // National rules: on a first registration, clubs of the new club's association (Help Centre).
  if (!c.transfer && out.association === c.newAssoc) {
    out.nationalRules = true;
    out.amount = 0;
    cite.note(TR_NOTES.national).src(helpSource('tc'));
  }
  if (c.former && move.terminatedWithoutJustCause) {
    out.amount = 0;
    out.note = TR_NOTES.terminated;
    cite.src(rstpSource(ed, 'Annexe 4 art. 2(2)(a)')).note(TR_NOTES.terminated);
  }
  if (c.former && c.eu && !out.nationalRules) {
    cite.src(rstpSource(ed, 'Annexe 4 art. 6(3)'));
    if (move.contractOffer === 'not_offered') { out.amount = 0; out.note = TR_NOTES.offerNot; cite.note(TR_NOTES.offerNot); }
    else if (move.contractOffer !== 'offered') { out.note = out.note || TR_NOTES.offerUnknown; cite.note(TR_NOTES.offerUnknown); }
  }
  if (out.amount > 0 && out.amount < CLEARING_HOUSE_MINIMUM) {
    out.underClearingHouseMinimum = true;
    cite.note(TR_NOTES.under100).src(fchrSource('art. 12.4'));
  }
  return out;
}

// ── Solidarity ──────────────────────────────────────────────────────────────

const emptySol = (cite: Cite, extra: Partial<SolResult>): SolResult => ({
  applicable: true, reason: null, currency: null, base: null, pot: null, lines: [], unallocated: null, instalments: [], errors: [],
  ...cite.out(), ...extra,
});

/** The solidarity contribution of one transfer (RSTP art. 21, Annexe 5). */
export function solidarityContribution(input: SolInput): SolResult {
  const tr = input?.transfer || ({} as SolInput['transfer']);
  const comp = input?.compensation || ({} as SolInput['compensation']);
  const cite = new Cite();
  const instalments = (Array.isArray(comp.instalments) ? comp.instalments : []).filter((i) => i && i.amount !== undefined && i.amount !== null);
  const from = assocOf(tr.fromAssociation);
  const to = assocOf(tr.toAssociation);
  const amount = Number(comp.amount);
  const found = careerErrors(input?.dateOfBirth, input?.career, [tr.date, ...instalments.filter((i) => i.paidOn).map((i) => i.paidOn)]);
  const errors = [
    ...found,
    ...((!ASSOCIATION_CATEGORIES[from] || !ASSOCIATION_CATEGORIES[to]) && !found.includes('unknown_association') ? ['unknown_association'] : []),
    ...(!Number.isFinite(amount) || amount < 0 || instalments.some((i) => !Number.isFinite(Number(i.amount)) || Number(i.amount) < 0) ? ['invalid_amount'] : []),
  ];
  if (errors.length) return emptySol(cite, { errors });

  const ed = editionOn(tr.date);
  cite.src(rstpSource(ed, 'art. 21'));
  const currency = comp.currency || null;
  if (!amount) return emptySol(cite, { reason: 'no_compensation', currency, base: 0, pot: 0, unallocated: 0 });

  // C: the compensation without training compensation. A received amount had the 5% withheld (FCHR art. 11.4).
  const received = comp.mode === 'received';
  const baseOf = (x: number) => (received ? x / (1 - SOLIDARITY_RATE) : x);
  if (received) cite.note(TR_NOTES.received).src(fchrSource('art. 11.4'));
  const base = round2(baseOf(amount));
  const pot = round2(base * SOLIDARITY_RATE);
  cite.src(rstpSource(ed, 'Annexe 5 art. 1(1)')).assume(TR_ASSUMPTIONS.A1);
  if (input.gender === 'female') cite.note(TR_NOTES.womenSolidarity);

  const born = yearOf(input.dateOfBirth);
  const Y = (n: number) => born + n;
  const weight = (y: number) => (y <= Y(YOUNG_LAST_AGE) ? SHARE_YOUNG : SHARE_OLDER);
  const domestic = from === to;
  cite.src(rstpSource(ed, domestic ? 'Annexe 5 art. 1(2)(b)' : 'Annexe 5 art. 1(2)(a)'));
  if (domestic) cite.note(TR_NOTES.domestic);

  // Each club's share of the 5%, exact; rounded only for display.
  const shares = groupByClub(input.career.filter((r) => r.from < tr.date))
    .map((g) => ({
      g,
      share: yearsFrom(Y(FIRST_AGE), Y(LAST_AGE)).reduce((n, y) => n + weight(y) * groupDays(g, y, tr.date) / daysInYear(y), 0),
      entitled: !domestic || g.association !== from,
    }))
    .filter((x) => x.share > 0);

  const split = (potX: number): { lines: SolLine[]; unallocated: number } => {
    const lines = shares.map(({ g, share, entitled }) => ({
      club: g.club, association: g.association, share: Math.round(share * SHARE_DIGITS) / SHARE_DIGITS,
      amount: entitled ? round2(potX * share) : 0, entitled,
      ...(entitled ? {} : { note: TR_NOTES.domestic }),
    }));
    const given = shares.filter((s) => s.entitled).reduce((n, s) => n + s.share, 0);
    return { lines, unallocated: round2(potX * (1 - given)) };
  };
  const main = split(pot);
  if (main.lines.some((l) => l.amount > 0 && l.amount < CLEARING_HOUSE_MINIMUM)) cite.note(TR_NOTES.under100).src(fchrSource('art. 12.4'));
  if (main.unallocated > 0) cite.note(TR_NOTES.unallocated).src(helpSource('sol'));

  // Payment: 30 days after the registration, or after each contingent payment.
  const parts = instalments.length
    ? instalments.map((i) => ({ amount: Number(i.amount), dueBy: i.paidOn ? addDays(i.paidOn, PAY_WITHIN_DAYS) : null }))
    : [{ amount, dueBy: addDays(tr.date, PAY_WITHIN_DAYS) }];
  if (instalments.length && Math.abs(parts.reduce((n, p) => n + p.amount, 0) - amount) > HALF_CENT) cite.note(TR_NOTES.instalments);
  cite.src(rstpSource(ed, 'Annexe 5 art. 2')).note(TR_NOTES.payBySolidarity).note(TR_NOTES.clubGone);
  if (tr.date >= RSTP_NEW_FROM) cite.note(TR_NOTES.art21bis).src(rstpSource(NEW_EDITION, 'art. 21bis'));

  return {
    applicable: true, reason: null, currency, base, pot,
    lines: main.lines, unallocated: main.unallocated,
    instalments: parts.map((p) => ({ amount: p.amount, dueBy: p.dueBy, lines: split(round2(baseOf(p.amount) * SOLIDARITY_RATE)).lines })),
    errors: [],
    ...cite.out(),
  };
}

// ── The same text on the screen and in WhatsApp ─────────────────────────────

type Tr = (key: string, vars?: Record<string, string | number>) => string;
// A {placeholder} in a text: matches "{amount}" in "Total: {amount}"; rejects "{ amount }" and "{}".
// https://regex101.com/?regex=%5C%7B(%5Cw%2B)%5C%7D&testString=Total%3A%20%7Bamount%7D%20%7B%20amount%20%7D%20%7B%7D
const PLACEHOLDER = /\{(\w+)\}/g;
const fill: Tr = (key, vars) => key.replace(PLACEHOLDER, (all, k) => (vars && vars[k] !== undefined ? String(vars[k]) : all));

/** The closing line of every answer (the same as DISCLAIMER in the server's regulations.js, in English). */
export const TR_CLOSING = 'This points to the rule and is not a legal determination. Check with a lawyer.';

const tcLines = (x: TcResult, t: Tr, money: (n: number) => string): string[] => [
  ...(x.reason ? [t(TR_TEXT[x.reason] || x.reason)] : []),
  ...x.lines.map((l) => (l.nationalRules
    ? t('{club}: national rules, not computed', { club: `${l.club} (${l.association})` })
    : `${l.club} (${l.association}): ${money(l.amount)}`)),
  ...(x.total !== null && x.lines.length ? [t('Total: {amount}', { amount: money(x.total) })] : []),
];

const solLines = (s: SolResult, t: Tr, money: (n: number) => string, date: (d: string) => string): string[] => (s.reason ? [t(TR_TEXT[s.reason] || s.reason)] : [
  t('Solidarity contribution (5%): {amount}', { amount: money(s.pot || 0) }),
  ...s.lines.map((l) => (l.entitled
    ? `${l.club} (${l.association}): ${money(l.amount)}`
    : t('{club}: not counted', { club: `${l.club} (${l.association})` }))),
  ...(s.unallocated ? [t('Not allocated: {amount}', { amount: money(s.unallocated) })] : []),
  ...s.instalments.filter((i) => i.dueBy).map((i) => t('Pay by {date} outside the Clearing House.', { date: date(i.dueBy as string) })),
]);

/**
 * A plain-text summary of a result: the screen's "Copy as text" passes its
 * t() and date format, Golda gets it in English and says it in the chat's
 * language. Every key below is in the dictionaries.
 */
export function rewardsText(kind: 'tc' | 'sol', r: TcResult | SolResult, opts: { t?: Tr; date?: (d: string) => string } = {}): string {
  const t = opts.t || fill;
  const date = opts.date || ((d: string) => d);
  const money = (n: number) => formatMoney(n, r.currency || '');
  const tc = r as TcResult;
  const body = r.errors.length ? r.errors.map((e) => t(TR_TEXT[e] || e))
    : kind === 'sol' ? solLines(r as SolResult, t, money, date)
    : [
      ...(tc.byCategory
        ? tc.byCategory.flatMap((b) => [t('If the new club is in category {category}:', { category: b.category }), ...tcLines(b.result, t, money)])
        : tcLines(tc, t, money)),
      ...(tc.payBy ? [t('Pay by {date} outside the Clearing House.', { date: date(tc.payBy) })] : []),
    ];
  const sources = r.sources.map((s) => `${s.document}, ${s.edition}${s.article ? `, ${s.article}` : ''}${s.status === 'guidance' ? ` (${t('guidance, not the regulation')})` : ''}: ${s.url}`);
  return [
    t('Estimate only. Not a legal determination.'),
    ...body,
    ...(sources.length ? ['', t('Sources:'), ...sources] : []),
    ...(r.assumptions.length ? ['', t('Assumptions:'), ...r.assumptions.map((a) => `- ${t(a)}`)] : []),
    ...(r.notes.length ? ['', t('Notes:'), ...r.notes.map((n) => `- ${t(n)}`)] : []),
    '', t(TR_CLOSING),
  ].join('\n');
}
