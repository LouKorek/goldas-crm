// The deal simulator: no rule of its own. It composes the windows (package B),
// training compensation and solidarity (package A), the checklist and, for
// those who may see money, the agency's commission (engines/finance).
//
// One scenario in, one card per part out. A card whose inputs are missing says
// which (`missing`) and carries no number. The totals card is plain arithmetic
// on the numbers of the other cards, each line labelled; amounts in two
// currencies are never added and never converted. Nothing is saved.
//
// The engines of A and B come in through `deps`, so the tests inject fakes and
// the screen and the server pass the real ones. An engine that throws (not
// built yet, or a bad input) gives its card an `error`, never a number.
import type { RuleOutcome, RuleSource } from '../constants.js';
import type { ClubCategory } from '../trainingCosts.js';
import type { CareerRow, TcInput, TcMoveType, TcResult, SolResult, trainingCompensation, solidarityContribution } from './trainingRewards.js';
import type { AssocWindows, PeriodStatus, WindowCategory, periodStatus } from './registrationPeriods.js';
import { checklistCountdown, RSTP_2027_FROM, type ChecklistCountdown, type ChecklistItem, type ChecklistMoveType, type PlayerContractStatus, type checklistFor } from './transferChecklist.js';
import { ageOn } from './agreement.js';
import { commissionWhatIf, installments, type CommissionResult, type InstallmentsResult, type SalaryPeriod } from './finance.js';

export interface SimulationInput {
  player: { id?: string; name?: string; dateOfBirth?: string; gender?: 'male' | 'female'; category?: WindowCategory };
  destination: { club: string; association: string; category: ClubCategory | null };
  moveType: ChecklistMoveType;
  fee?: { amount: number; currency: string; instalments?: { amount: number; dueOn?: string }[] } | null;
  expectedRegistration?: string | null;
  contract?: { months?: number; salary?: number; currency?: string; salaryPeriod?: SalaryPeriod } | null;
  career?: CareerRow[];
  /** YYYY-MM-DD in Israel time. */
  today: string;
  /** Whether the commission card may be shown (can(role, 'money')). */
  money: boolean;
  /** The former club's association; the last career row's when not given. */
  formerAssociation?: string | null;
  /** The player's status before the move (the checklist); professional when not given. */
  playerStatus?: PlayerContractStatus | null;
  /** The agency's percent, and how the commission on the fee is paid (count, every N months, from the registration). */
  commission?: { percent?: number; count?: number; everyMonths?: number } | null;
}

/** What the server adds that the screen does not have (lib/regulations.js). */
export interface RegulationPointers {
  flags: { id: string; text: string }[];
  notVerified: string[];
  missing: string[];
}

export interface SimulationDeps {
  trainingCompensation: typeof trainingCompensation;
  solidarityContribution: typeof solidarityContribution;
  periodStatus: typeof periodStatus;
  checklistFor: typeof checklistFor;
  associations: AssocWindows[];
  /** Optional: the server's regulationFlags for a hypothetical deal of this scenario. */
  regulationFlags?: (input: SimulationInput) => RegulationPointers;
}

export type SimulationPart = 'window' | 'training' | 'solidarity' | 'totals' | 'documents' | 'regulations' | 'commission';

export interface SimulationCard {
  part: SimulationPart;
  /** False when an input is missing: the card says what, never a number. */
  ready: boolean;
  missing: string[];
  data: unknown;
  /** An engine failed: no number, the reason. */
  error?: string;
}

export interface Simulation extends RuleOutcome {
  cards: SimulationCard[];
}

// ── The data of each card ───────────────────────────────────────────────────

export interface WindowCardData {
  category: WindowCategory;
  /** The window on the expected registration day: inside an open window or not. */
  onExpected: PeriodStatus;
  /** The countdown from today. */
  today: ChecklistCountdown;
}
export interface TrainingCardData { runs: { category: ClubCategory; result: TcResult }[]; bothCategories: boolean }
export interface SolidarityCardData { result: SolResult | null; noCompensation: boolean }
export interface TotalsLine { category: ClubCategory | null; fee: number; training: number | null; trainingCurrency: string | null; total: number | null }
export interface TotalsCardData {
  currency: string;
  fee: number;
  /** What the buying club pays: fee + training compensation estimate, per category run. */
  buyer: TotalsLine[];
  /** What the selling club receives: fee - the solidarity pot (null when solidarity was not computed). */
  seller: { fee: number; solidarity: number | null; total: number | null };
}
export interface DocumentsCardData { items: ChecklistItem[]; international: boolean; minor: boolean }
export interface RegulationsCardData { pointers: { id: string; source: RuleSource }[]; server: RegulationPointers | null }
export interface CommissionCardData { results: CommissionResult[]; schedule: InstallmentsResult | null }

// ── Pointers of the regulations card (sources read in the PDFs on 2026-12-02) ─

const READ_ON = '2026-12-02';
const RSTP = 'FIFA Regulations on the Status and Transfer of Players (RSTP)';
const RSTP_2025_URL = 'https://digitalhub.fifa.com/m/4139b312ba9cfb4f/original/Regulations-on-the-Status-and-Transfer-of-Players-July-2025-edition.pdf';
const RSTP_2027_URL = 'https://digitalhub.fifa.com/asset/e495d04b-ef95-4d07-ace2-ea4d7781d7de/Regulations-on-the-Status-and-Transfer-of-Players_January-2027.pdf';
const rstpOn = (day: string, article: string): RuleSource => (day >= RSTP_2027_FROM
  ? { document: RSTP, edition: 'January 2027', article, url: RSTP_2027_URL, readOn: READ_ON, status: 'verified' }
  : { document: RSTP, edition: 'July 2025', article, url: RSTP_2025_URL, readOn: READ_ON, status: 'verified' });
/** Art. 21bis applies only to contracts concluded from 1.1.2027 (art. 26 par. 1 b) of that edition). */
const SRC_21BIS: RuleSource = { document: RSTP, edition: 'January 2027', article: 'art. 21bis; art. 26 par. 1 b)', url: RSTP_2027_URL, readOn: READ_ON, status: 'verified' };

const ADULT_AGE = 18;
const ISRAEL = 'ISR';
/** Israeli clubs may be in category III or IV only; with none on record, both are shown. */
const ISRAEL_CATEGORIES: ClubCategory[] = ['III', 'IV'];
const CENTS = 100;
const round2 = (n: number): number => Math.round(n * CENTS) / CENTS;
// A calendar day written as YYYY-MM-DD. Matches "2027-01-31"; rejects "31/01/2027".
// https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: unknown): s is string => typeof s === 'string' && DAY.test(s);

const NOTE_BOTH = 'The club\'s training category is not on record: Israeli clubs may be in category III or IV, so both are shown.';
const NOTE_WINDOW_CATEGORY = 'The window category is the player\'s (men or women).';
const NOTE_NO_CONVERT = 'Amounts in different currencies are shown apart, never added or converted.';
const NOTE_ESTIMATE = 'Estimate only. Not a legal determination.';

/** The former association: as given, else the last career row's. */
const formerOf = (input: SimulationInput): string | null => {
  if (input.formerAssociation) return input.formerAssociation;
  const rows = (input.career || []).filter((r) => r && r.association);
  if (!rows.length) return null;
  const last = [...rows].sort((a, b) => String(a.from).localeCompare(String(b.from)))[rows.length - 1];
  return last.association;
};
const lastRow = (input: SimulationInput): CareerRow | null => {
  const rows = [...(input.career || [])].sort((a, b) => String(a.from).localeCompare(String(b.from)));
  return rows.length ? rows[rows.length - 1] : null;
};
const windowCategory = (input: SimulationInput): WindowCategory =>
  input.player.category || (input.player.gender === 'female' ? 'women' : 'men');
const tcMoveType = (input: SimulationInput, former: string | null): TcMoveType => {
  if (input.moveType === 'first_professional') return 'first_professional';
  return former && former !== input.destination.association ? 'international_transfer' : 'domestic_transfer';
};
const hasFee = (input: SimulationInput): boolean => !!input.fee && Number.isFinite(input.fee.amount) && input.fee.amount > 0 && !!input.fee.currency;
/** No compensation moves between the clubs: a free move or a first professional registration without a fee. */
const noCompensation = (input: SimulationInput): boolean => input.moveType === 'free' || (input.moveType === 'first_professional' && !hasFee(input));

const errorOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const card = (part: SimulationPart, missing: string[], make: () => unknown): SimulationCard => {
  if (missing.length) return { part, ready: false, missing, data: null };
  try { return { part, ready: true, missing: [], data: make() }; } catch (e) { return { part, ready: false, missing: [], data: null, error: errorOf(e) }; }
};

function windowCard(input: SimulationInput, deps: SimulationDeps): SimulationCard {
  const association = input.destination.association;
  const missing = [association ? '' : 'destination.association', isDay(input.expectedRegistration) ? '' : 'expectedRegistration'].filter(Boolean);
  return card('window', missing, (): WindowCardData => {
    const category = windowCategory(input);
    const onExpected = deps.periodStatus(deps.associations, { association, category, today: input.expectedRegistration as string });
    const now = deps.periodStatus(deps.associations, { association, category, today: input.today });
    return { category, onExpected, today: checklistCountdown(now, input.today, input.expectedRegistration) };
  });
}

function trainingCard(input: SimulationInput, deps: SimulationDeps): SimulationCard {
  const { association, category } = input.destination;
  const both = !category && association === ISRAEL;
  const missing = [
    isDay(input.player.dateOfBirth) ? '' : 'player.dateOfBirth',
    (input.career || []).length ? '' : 'career',
    isDay(input.expectedRegistration) ? '' : 'expectedRegistration',
    association ? '' : 'destination.association',
    category || both || !association ? '' : 'destination.category',
  ].filter(Boolean);
  return card('training', missing, (): TrainingCardData => {
    const former = formerOf(input);
    const last = lastRow(input);
    const categories = category ? [category] : ISRAEL_CATEGORIES;
    const runs = categories.map((c) => {
      const tc: TcInput = {
        dateOfBirth: input.player.dateOfBirth as string,
        ...(input.player.gender ? { gender: input.player.gender } : {}),
        career: input.career || [],
        move: {
          type: tcMoveType(input, former),
          registrationDate: input.expectedRegistration as string,
          newClub: { name: input.destination.club, association, category: c },
          formerClubCategory: (last && last.category) || null,
        },
      };
      return { category: c, result: deps.trainingCompensation(tc) };
    });
    return { runs, bothCategories: both };
  });
}

function solidarityCard(input: SimulationInput, deps: SimulationDeps): SimulationCard {
  if (noCompensation(input)) return { part: 'solidarity', ready: true, missing: [], data: { result: null, noCompensation: true } as SolidarityCardData };
  const former = formerOf(input);
  const missing = [
    hasFee(input) ? '' : 'fee',
    isDay(input.player.dateOfBirth) ? '' : 'player.dateOfBirth',
    (input.career || []).length ? '' : 'career',
    isDay(input.expectedRegistration) ? '' : 'expectedRegistration',
    input.destination.association ? '' : 'destination.association',
    former ? '' : 'formerAssociation',
  ].filter(Boolean);
  return card('solidarity', missing, (): SolidarityCardData => {
    const fee = input.fee as NonNullable<SimulationInput['fee']>;
    const result = deps.solidarityContribution({
      dateOfBirth: input.player.dateOfBirth as string,
      ...(input.player.gender ? { gender: input.player.gender } : {}),
      career: input.career || [],
      transfer: { fromAssociation: former as string, toAssociation: input.destination.association, date: input.expectedRegistration as string },
      compensation: { mode: 'agreed', amount: fee.amount, currency: fee.currency, ...(fee.instalments && fee.instalments.length ? { instalments: fee.instalments.map((x) => ({ amount: x.amount, ...(x.dueOn ? { paidOn: x.dueOn } : {}) })) } : {}) },
    });
    return { result, noCompensation: false };
  });
}

/** Plain arithmetic on the other cards: never a rule of its own. */
function totalsCard(input: SimulationInput, training: SimulationCard, solidarity: SimulationCard): SimulationCard {
  const free = noCompensation(input);
  const missing = free || hasFee(input) ? [] : ['fee'];
  return card('totals', missing, (): TotalsCardData => {
    const currency = free ? ((input.fee && input.fee.currency) || '') : (input.fee as NonNullable<SimulationInput['fee']>).currency;
    const fee = free ? 0 : (input.fee as NonNullable<SimulationInput['fee']>).amount;
    const runs = training.ready ? (training.data as TrainingCardData).runs : [];
    // Training compensation of a run: its total when due and computed; 0 when nothing is due; null when due but not computed.
    const tcOf = (result: TcResult): number | null => {
      if (!result.applicable || !result.due) return 0;
      return result.total;
    };
    const buyer: TotalsLine[] = runs.length ? runs.map(({ category, result }) => {
      const tc = tcOf(result);
      const sameCurrency = !result.currency || !currency || result.currency === currency;
      return {
        category, fee, training: tc, trainingCurrency: result.currency,
        total: tc === null || !sameCurrency ? null : round2(fee + tc),
      };
    }) : [{ category: null, fee, training: null, trainingCurrency: null, total: null }];
    const sol = solidarity.ready ? (solidarity.data as SolidarityCardData) : null;
    const potOf = (x: SolidarityCardData | null): number | null => {
      if (!x) return null;
      if (x.noCompensation) return 0;
      return x.result ? x.result.pot : null;
    };
    const pot = potOf(sol);
    return { currency, fee, buyer, seller: { fee, solidarity: pot, total: pot === null ? null : round2(fee - pot) } };
  });
}

function documentsCard(input: SimulationInput, deps: SimulationDeps): SimulationCard {
  const former = formerOf(input);
  const day = isDay(input.expectedRegistration) ? input.expectedRegistration : input.today;
  const age = ageOn(input.player.dateOfBirth, day);
  const missing = [
    former ? '' : 'formerAssociation',
    input.destination.association ? '' : 'destination.association',
    age === null ? 'player.dateOfBirth' : '',
  ].filter(Boolean);
  return card('documents', missing, (): DocumentsCardData => {
    const international = former !== input.destination.association;
    const minor = (age as number) < ADULT_AGE;
    const items = deps.checklistFor({
      moveType: input.moveType, international, minor, playerStatus: input.playerStatus || 'professional',
      association: input.destination.association, today: input.today, expectedRegistration: input.expectedRegistration || null,
      withPayment: hasFee(input),
    });
    return { items, international, minor };
  });
}

function regulationsCard(input: SimulationInput, deps: SimulationDeps): SimulationCard {
  const day = isDay(input.expectedRegistration) ? input.expectedRegistration : input.today;
  const age = ageOn(input.player.dateOfBirth, day);
  return card('regulations', [], (): RegulationsCardData => {
    const pointers: { id: string; source: RuleSource }[] = [];
    if (age !== null && age < ADULT_AGE) {
      pointers.push({ id: 'minor_international', source: rstpOn(day, 'art. 19') });
      pointers.push({ id: 'minor_contract', source: rstpOn(day, 'art. 18 par. 2') });
    }
    if (age === null) pointers.push({ id: 'minor_unknown', source: rstpOn(day, 'art. 19') });
    if (day >= RSTP_2027_FROM && !noCompensation(input)) pointers.push({ id: 'player_share_21bis', source: SRC_21BIS });
    return { pointers, server: deps.regulationFlags ? deps.regulationFlags(input) : null };
  });
}

function commissionCard(input: SimulationInput): SimulationCard {
  const c = input.commission || {};
  const contract = input.contract || {};
  const withSalary = !!(contract.salary && contract.salary > 0);
  const missing = [
    c.percent && c.percent > 0 ? '' : 'commission.percent',
    withSalary || hasFee(input) ? '' : 'fee or contract.salary',
    withSalary && !contract.currency ? 'contract.currency' : '',
    withSalary && !contract.months ? 'contract.months' : '',
  ].filter(Boolean);
  return card('commission', missing, (): CommissionCardData => {
    const fee = hasFee(input) ? (input.fee as NonNullable<SimulationInput['fee']>) : null;
    const salary = withSalary ? { salary: contract.salary, salaryPeriod: contract.salaryPeriod || 'month', months: contract.months } : {};
    // One calculation is one currency: a fee in another currency than the salary is its own line.
    const results = fee && withSalary && fee.currency !== contract.currency
      ? [commissionWhatIf({ percent: c.percent, currency: contract.currency, ...salary }), commissionWhatIf({ percent: c.percent, currency: fee.currency, fee: fee.amount })]
      : [commissionWhatIf({ percent: c.percent, currency: withSalary ? contract.currency : fee && fee.currency, ...salary, ...(fee ? { fee: fee.amount } : {}) })];
    const onFee = results.map((r) => (r.ok ? r.onFee : null)).find((x) => x !== null && x !== undefined) ?? null;
    const schedule = onFee !== null && fee && c.count && isDay(input.expectedRegistration)
      ? installments({ total: onFee, currency: fee.currency, count: c.count, everyMonths: c.everyMonths || 1, firstDue: input.expectedRegistration, label: 'commission' })
      : null;
    return { results, schedule };
  });
}

const keyOf = (s: RuleSource): string => `${s.document}|${s.edition}|${s.article}`;
const uniqBy = <T>(list: T[], key: (x: T) => string): T[] => {
  const seen = new Set<string>();
  return list.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; });
};
const outcomesOf = (cards: SimulationCard[]): RuleOutcome[] => cards.flatMap((c): RuleOutcome[] => {
  if (!c.ready || !c.data) return [];
  if (c.part === 'window') return [(c.data as WindowCardData).onExpected];
  if (c.part === 'training') return (c.data as TrainingCardData).runs.map((r) => r.result);
  if (c.part === 'solidarity') return (c.data as SolidarityCardData).result ? [(c.data as SolidarityCardData).result as SolResult] : [];
  if (c.part === 'documents') return [{ sources: (c.data as DocumentsCardData).items.map((i) => i.source).filter((s): s is RuleSource => !!s), notes: [], assumptions: [] }];
  if (c.part === 'regulations') return [{ sources: (c.data as RegulationsCardData).pointers.map((p) => p.source), notes: [], assumptions: [] }];
  return [];
});

/** One scenario of a deal, card by card. */
export function simulateDeal(input: SimulationInput, deps: SimulationDeps): Simulation {
  const window = windowCard(input, deps);
  const training = trainingCard(input, deps);
  const solidarity = solidarityCard(input, deps);
  const cards = [window, training, solidarity, totalsCard(input, training, solidarity), documentsCard(input, deps), regulationsCard(input, deps)];
  // The agency's commission exists only for those who may see money: absent, not empty, for the others.
  if (input.money) cards.push(commissionCard(input));
  const outcomes = outcomesOf(cards);
  const both = training.ready && (training.data as TrainingCardData).bothCategories;
  return {
    cards,
    sources: uniqBy(outcomes.flatMap((o) => o.sources || []), keyOf),
    notes: uniqBy([NOTE_ESTIMATE, ...(both ? [NOTE_BOTH] : []), NOTE_NO_CONVERT, ...outcomes.flatMap((o) => o.notes || [])], (x) => x),
    assumptions: uniqBy([NOTE_WINDOW_CATEGORY, ...outcomes.flatMap((o) => o.assumptions || [])], (x) => x),
  };
}

/** The card of one part, or undefined (the commission card for someone without money). */
export const simulationCard = (sim: Simulation, part: SimulationPart): SimulationCard | undefined => sim.cards.find((c) => c.part === part);
