// The international transfer checklist: the documents and steps a move needs,
// each with its source and status, like the rows of lib/regulations.js. The
// rows are data; the code only decides which rows a move needs, and how a
// deal's saved ticks and a window's countdown read against them.
//
// Status of a row (RuleStatus in constants):
//   verified    read in the regulator's own PDF on readOn: the RSTP (July 2025
//               and January 2027 editions, Annexe 3 and art. 19) and the FIFA
//               Clearing House Regulations (January 2026). The rule of the
//               edition in force on the day that decides (the expected
//               registration, else today) is the one cited.
//   guidance    FIFA's Regulatory Help Centre: FIFA's explanation, not the
//               regulation itself. Shown as "FIFA Help Centre guidance".
//   practice    agency practice: no regulation is cited.
//
// The international items come from RSTP Annexe 3 (the transfer matching
// system), which governs international transfers. A move inside one
// association follows that association's rules, which were not read: it gets
// one item that says so, and nothing more is stated.
//
// Found while checking: the time the former association has to deliver the
// ITC is 72 hours in the July 2025 edition and five calendar days in the
// January 2027 edition (Annexe 3 art. 11 pars 3 and 6).
// The labels are English; the screen shows them through t() and Golda in the
// language of the conversation. Nothing here is a legal determination.
import type { RuleSource, RuleStatus } from '../constants.js';
import { addDays, daysBetween } from './dates.js';
import type { AssocWindows, PeriodStatus } from './registrationPeriods.js';
import { ageOn } from './agreement.js';

export type ChecklistMoveType = 'permanent' | 'loan' | 'free' | 'first_professional';
export type PlayerContractStatus = 'amateur' | 'professional' | 'out_of_contract';

export interface ChecklistInput {
  moveType: ChecklistMoveType;
  international: boolean;
  minor: boolean;
  playerStatus: PlayerContractStatus;
  /** FIFA code of the new club's association. */
  association?: string | null;
  /** YYYY-MM-DD in Israel time. */
  today: string;
  expectedRegistration?: string | null;
  /**
   * The move is against payment (a transfer or loan fee). Unset: a permanent
   * move is taken as against payment, the others not.
   */
  withPayment?: boolean | null;
}

/** Who an item is for, as the screen labels it. */
export type ChecklistAppliesTo =
  | 'professional' | 'permanent' | 'loan' | 'out_of_contract' | 'tpo'
  | 'payment' | 'international' | 'all' | 'minor_international' | 'minor' | 'domestic';

export interface ChecklistItem {
  id: string;
  /** English text; the screen shows it through t(). */
  label: string;
  /** Who or what the item is for (every professional move, international, minor...). */
  appliesTo: string;
  /** Null for agency practice, which cites no regulation. */
  source: RuleSource | null;
  status: RuleStatus | 'practice';
  /** A time limit the source states, with its own status (see the header). English, through t(). */
  note?: string;
}

const READ_ON = '2026-12-02';

const HELP_DOCS = 'https://support.fifatms.com/en/support/solutions/articles/7000025379-transfer-documents-in-tms-mandatory-documents-upload-rules-and-evidence';
const FCHR_URL = 'https://digitalhub.fifa.com/m/743a062f59a3a50b/original/FIFA-Clearing-House-Regulations-January-2026-edition.pdf';
const RSTP_2025_URL = 'https://digitalhub.fifa.com/m/4139b312ba9cfb4f/original/Regulations-on-the-Status-and-Transfer-of-Players-July-2025-edition.pdf';
const RSTP_2027_URL = 'https://digitalhub.fifa.com/asset/e495d04b-ef95-4d07-ace2-ea4d7781d7de/Regulations-on-the-Status-and-Transfer-of-Players_January-2027.pdf';
/** The January 2027 RSTP is in force from this day. */
export const RSTP_2027_FROM = '2027-01-01';
const RSTP = 'FIFA Regulations on the Status and Transfer of Players (RSTP)';

/** The day whose edition decides: the expected registration, else today. */
const dayOf = (i: ChecklistInput): string => i.expectedRegistration || i.today;
const isNewRstp = (i: ChecklistInput): boolean => dayOf(i) >= RSTP_2027_FROM;
/** An RSTP article as read in the edition in force on the day that decides. */
const rstp = (article: string) => (i: ChecklistInput): RuleSource => (isNewRstp(i)
  ? { document: RSTP, edition: 'January 2027', article, url: RSTP_2027_URL, readOn: READ_ON, status: 'verified' }
  : { document: RSTP, edition: 'July 2025', article, url: RSTP_2025_URL, readOn: READ_ON, status: 'verified' });
const SRC_PAYMENT: RuleSource = {
  document: 'FIFA Clearing House Regulations (FCHR)', edition: 'January 2026', article: 'art. 11 par. 1',
  url: FCHR_URL, readOn: READ_ON, status: 'verified',
};
const SRC_HELP_DOCS: RuleSource = {
  document: 'FIFA Regulatory Help Centre, "Transfer documents in TMS: mandatory documents, upload rules and evidence"',
  edition: 'Help Centre article', article: '', url: HELP_DOCS, readOn: READ_ON, status: 'guidance',
};

interface Row {
  id: string;
  label: string;
  appliesTo: ChecklistAppliesTo;
  source: RuleSource | null | ((input: ChecklistInput) => RuleSource);
  note?: string | ((input: ChecklistInput) => string);
  when: (input: ChecklistInput, payment: boolean) => boolean;
}

const intl = (i: ChecklistInput): boolean => i.international;
const outOfContract = (i: ChecklistInput): boolean => i.playerStatus === 'out_of_contract' || i.moveType === 'free';

/** The rows, in the order the screen shows them. */
export const TRANSFER_CHECKLIST_ROWS: readonly Row[] = [
  { id: 'domestic', label: 'A move inside one association: its own national rules apply (not read here)', appliesTo: 'domestic', source: null, when: (i) => !i.international },
  { id: 'identity', label: 'Proof of the player\'s identity (passport or national identity card)', appliesTo: 'international', source: rstp('Annexe 3 art. 10 par. 6 a) i'), when: intl },
  { id: 'employment_contract', label: 'The player\'s employment contract with the new club', appliesTo: 'international', source: rstp('Annexe 3 art. 10 par. 6 a) iii'), when: intl },
  { id: 'transfer_agreement', label: 'Transfer agreement between the new club and the former club', appliesTo: 'permanent', source: rstp('Annexe 3 art. 10 par. 6 a) iv'), when: (i) => intl(i) && i.moveType === 'permanent' },
  { id: 'loan_agreement', label: 'Loan agreement between the new club and the former club', appliesTo: 'loan', source: rstp('Annexe 3 art. 10 par. 6 a) iv'), when: (i) => intl(i) && i.moveType === 'loan' },
  { id: 'loan_club_trained', label: 'For a loan: proof that the professional is a club-trained player (former club)', appliesTo: 'loan', source: rstp('Annexe 3 art. 10 par. 6 b) ii'), when: (i) => intl(i) && i.moveType === 'loan' },
  { id: 'last_contract_end', label: 'Proof of the end date of the player\'s last employment contract and the reason it ended', appliesTo: 'out_of_contract', source: rstp('Annexe 3 art. 10 par. 6 a) ii'), when: (i) => intl(i) && outOfContract(i) && i.playerStatus !== 'amateur' },
  { id: 'tpo', label: 'Third-party ownership agreement, where the former club declared it (former club)', appliesTo: 'tpo', source: rstp('Annexe 3 art. 10 par. 6 b) i'), when: (i) => intl(i) && (i.moveType === 'permanent' || i.moveType === 'loan') },
  { id: 'representation_agreement', label: 'Copy of the representation agreement with the football agent, where there is one', appliesTo: 'international', source: rstp('Annexe 3 art. 10 par. 6 a) v'), note: 'Within 14 days of occurrence', when: intl },
  { id: 'proof_of_payment', label: 'Proof of each payment uploaded in TMS', appliesTo: 'payment', source: SRC_PAYMENT, note: 'Within 30 days of each payment', when: (i, payment) => intl(i) && payment },
  { id: 'itc_request', label: 'ITC requested by the new association in TMS, at the latest on the last day of its registration period', appliesTo: 'international', source: rstp('Annexe 3 art. 11 par. 1 b) and c)'), note: 'Exceptions: RSTP art. 6', when: intl },
  { id: 'itc_answer', label: 'ITC delivered by the former association', appliesTo: 'international', source: rstp('Annexe 3 art. 11 pars 3 and 6'),
    note: (i) => (isNewRstp(i) ? 'The former association has five calendar days to deliver it' : 'The former association has 72 hours to deliver it'), when: intl },
  { id: 'pdf_documents', label: 'Documents uploaded as PDF; a translation into English, French or Spanish if FIFA asks for one', appliesTo: 'international', source: rstp('Annexe 3 art. 6 par. 2 m) and n)'), when: intl },
  { id: 'file_size', label: 'Each PDF up to 10 MB (FIFA Help Centre guidance)', appliesTo: 'international', source: SRC_HELP_DOCS, when: intl },
  { id: 'minor_application', label: 'Player under 18: the ITC may be requested only after the Football Tribunal approves the minor application, or under a valid limited minor exemption', appliesTo: 'minor_international', source: rstp('art. 19; Annexe 3 art. 11 par. 1 d)'), when: (i) => i.minor && i.international },
  { id: 'minor_contract', label: 'Contract length for a player under 18', appliesTo: 'minor', source: rstp('art. 18 par. 2'), when: (i) => i.minor },
  { id: 'medical', label: 'Medical examination', appliesTo: 'all', source: null, when: () => true },
  { id: 'work_permit', label: 'Work permit or visa', appliesTo: 'international', source: null, when: intl },
  { id: 'national_registration', label: 'Registration with the new association', appliesTo: 'all', source: null, when: () => true },
];

/** Whether the move is against payment: as given, else a permanent move is. */
const againstPayment = (input: ChecklistInput): boolean =>
  (input.withPayment === true || input.withPayment === false ? input.withPayment : input.moveType === 'permanent');

/** The items a move needs, in order. */
export function checklistFor(input: ChecklistInput): ChecklistItem[] {
  const payment = againstPayment(input);
  return TRANSFER_CHECKLIST_ROWS.filter((r) => r.when(input, payment)).map((r) => {
    const source = typeof r.source === 'function' ? r.source(input) : r.source;
    const note = typeof r.note === 'function' ? r.note(input) : r.note;
    return {
      id: r.id, label: r.label, appliesTo: r.appliesTo, source,
      status: source ? source.status : 'practice',
      ...(note ? { note } : {}),
    };
  });
}

// ── A deal's saved checklist ────────────────────────────────────────────────

/** One item as saved on a deal (deal.transferChecklist.items[id]). */
export interface ChecklistTick {
  done?: boolean;
  by?: string;
  at?: string;
  note?: string;
  /** A file of the deal's `files` field, by its id. */
  fileId?: string;
}

/** deal.transferChecklist: what the screen and Golda save on the deal itself. */
export interface SavedChecklist {
  moveType?: ChecklistMoveType;
  association?: string;
  expectedRegistration?: string;
  playerStatus?: PlayerContractStatus;
  international?: boolean;
  withPayment?: boolean | null;
  items?: Record<string, ChecklistTick>;
}

export interface ChecklistProgress {
  done: number;
  total: number;
  /** The ids still open, in order. */
  open: string[];
}

/** How many of the items are ticked. A tick on an item the move no longer needs is not counted. */
export function checklistProgress(items: ChecklistItem[], saved?: SavedChecklist | null): ChecklistProgress {
  const ticks = (saved && saved.items) || {};
  const open = items.filter((i) => !(ticks[i.id] && ticks[i.id].done)).map((i) => i.id);
  return { done: items.length - open.length, total: items.length, open };
}

// ── A deal's move, as the screen and Golda read it ──────────────────────────

const MOVE_TYPES: ChecklistMoveType[] = ['permanent', 'loan', 'free', 'first_professional'];
const PLAYER_STATUSES: PlayerContractStatus[] = ['amateur', 'professional', 'out_of_contract'];
const ADULT_AGE = 18;

/** The association (FIFA code) whose `countries` hold a country; null when none does (never a guess). */
export function checklistAssociationOf(associations: AssocWindows[] | null | undefined, country: unknown): string | null {
  const c = String(country || '').trim().toLowerCase();
  if (!c) return null;
  const hit = (associations || []).find((a) => (a.countries || []).some((n) => String(n).toLowerCase() === c) || String(a.name || '').toLowerCase() === c);
  return hit ? hit.code : null;
}

export interface DealMoveFacts {
  saved?: SavedChecklist | null;
  /** The player's date of birth (players.dob). */
  dob?: unknown;
  /** The country the player plays in now (players.leagueCountry). */
  playerCountry?: unknown;
  /** The new club's country (clubs.country). */
  clubCountry?: unknown;
  associations?: AssocWindows[] | null;
  today: string;
}

export interface DealMove {
  input: ChecklistInput;
  association: string | null;
  age: number | null;
  /** What was not saved on the deal and was taken by default: moveType, international, association. */
  assumed: string[];
}

/**
 * The checklist input of a deal: what is saved on it, else what the records
 * suggest (international when the player's country and the club's differ;
 * the association from the club's country), else a stated default.
 */
export function dealChecklistInput(facts: DealMoveFacts): DealMove {
  const saved = facts.saved || {};
  const fromClub = checklistAssociationOf(facts.associations, facts.clubCountry);
  const association = saved.association || fromClub || null;
  const playerCountry = String(facts.playerCountry || '').trim().toLowerCase();
  const clubCountry = String(facts.clubCountry || '').trim().toLowerCase();
  const inferred = playerCountry && clubCountry ? playerCountry !== clubCountry : null;
  const savedIntl = typeof saved.international === 'boolean' ? saved.international : null;
  const international = savedIntl ?? inferred ?? true;
  const day = saved.expectedRegistration || facts.today;
  const age = facts.dob ? ageOn(facts.dob, day) : null;
  const input: ChecklistInput = {
    moveType: saved.moveType && MOVE_TYPES.includes(saved.moveType) ? saved.moveType : 'permanent',
    international,
    minor: age !== null && age < ADULT_AGE,
    playerStatus: saved.playerStatus && PLAYER_STATUSES.includes(saved.playerStatus) ? saved.playerStatus : 'professional',
    association,
    today: facts.today,
    expectedRegistration: saved.expectedRegistration || null,
    ...(typeof saved.withPayment === 'boolean' ? { withPayment: saved.withPayment } : {}),
  };
  const assumed = [
    ...(saved.moveType ? [] : ['moveType']),
    ...(savedIntl !== null || inferred !== null ? [] : ['international']),
    ...(saved.association || !association ? [] : ['association']),
  ];
  return { input, association, age, assumed };
}

// ── The countdown on the checklist ──────────────────────────────────────────

/** The agency's own buffer before a window closes: a suggestion, not a rule. */
export const CHECKLIST_BUFFER_DAYS = 3;
/** The marks at which a deal with open items becomes a finding. */
const WEEK_DAYS = 7;
const LAST_DAY = 1;
export const CHECKLIST_MARKS: readonly number[] = [WEEK_DAYS, CHECKLIST_BUFFER_DAYS, LAST_DAY];

export interface ChecklistCountdown {
  state: PeriodStatus['state'];
  /** The day the countdown uses (the cautious day when sources disagree). */
  closes: string | null;
  opens: string | null;
  daysLeft: number | null;
  daysToOpen: number | null;
  /** Sources disagree: the screen shows both and says the countdown uses the cautious date. */
  conflict: boolean;
  /** The displayed closing day of the window (FIFA's tool first), when it differs from the cautious one. */
  displayedCloses: string | null;
  /** CHECKLIST_BUFFER_DAYS before the closing day, when that is still ahead: the agency's suggestion. */
  target: string | null;
  /** The expected registration day falls inside the window on record: true, false, or null when unknown. */
  expectedInside: boolean | null;
  /** The time the former association has to deliver the ITC, in the edition of the day, with its source. */
  itc: { note: string; source: RuleSource };
}

/**
 * The countdown the checklist header shows, from package B's periodStatus for
 * the new club's association and the player's category. Null status (no
 * association, nothing on record): state 'unknown', never a guess.
 */
export function checklistCountdown(status: PeriodStatus | null, today: string, expectedRegistration?: string | null): ChecklistCountdown {
  const eff = status && status.effective;
  const cd = status && status.countdown;
  const closes = (cd && cd.closes) || (eff && eff.closes) || null;
  const opens = (cd && cd.opens) || (eff && eff.opens) || null;
  const state = status ? status.state : 'unknown';
  const daysLeft = state === 'open' && closes ? daysBetween(today, closes) : null;
  const daysToOpen = state === 'closed' && opens ? daysBetween(today, opens) : null;
  const target = state === 'open' && closes && addDays(closes, -CHECKLIST_BUFFER_DAYS) >= today ? addDays(closes, -CHECKLIST_BUFFER_DAYS) : null;
  const expectedInside = expectedRegistration && opens && closes ? expectedRegistration >= opens && expectedRegistration <= closes : null;
  return {
    state, closes, opens, daysLeft, daysToOpen,
    conflict: !!(eff && eff.conflict),
    displayedCloses: eff && eff.closes && eff.closes !== closes ? eff.closes : null,
    target, expectedInside, itc: itcFact({ moveType: 'permanent', international: true, minor: false, playerStatus: 'professional', today, expectedRegistration }),
  };
}

/** The ITC answer item's note and source for a day (the edition in force then). */
export function itcFact(input: ChecklistInput): { note: string; source: RuleSource } {
  const row = TRANSFER_CHECKLIST_ROWS.find((r) => r.id === 'itc_answer') as Row;
  return { note: (row.note as (i: ChecklistInput) => string)(input), source: (row.source as (i: ChecklistInput) => RuleSource)(input) };
}

/** The mark a deal has reached today (7, 3 or 1 days to closing), or null. */
export function checklistMark(countdown: ChecklistCountdown): number | null {
  if (countdown.state !== 'open' || countdown.daysLeft === null) return null;
  return CHECKLIST_MARKS.includes(countdown.daysLeft) ? countdown.daysLeft : null;
}
