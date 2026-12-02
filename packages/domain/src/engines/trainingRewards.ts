// Training compensation (RSTP art. 20 and Annexe 4) and the solidarity
// mechanism (RSTP art. 21 and Annexe 5): pure functions over a player's
// career. The calculator screen, the server and Golda call these same two
// functions, so the screen and WhatsApp give the same number.
//
// The regulations count calendar years of the player's birthdays (12th to
// 21st for training compensation, 12th to 23rd for solidarity), not seasons.
//
// SCAFFOLD (FIFA wave, plan 3.1 and 3.3): the signatures and types are final,
// so package D can build against them; package A writes the bodies (plan 4
// and 5) and may add optional fields.
import type { RuleOutcome } from '../constants.js';
import type { ClubCategory } from '../trainingCosts.js';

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
  note?: string;
}

export interface TcResult extends RuleOutcome {
  /** False when Annexe 4 does not apply at all (women's football, outside the annexe). */
  applicable: boolean;
  due: boolean;
  /** The rule that decided, when nothing is due or it does not apply. */
  reason: string | null;
  currency: 'USD' | 'EUR' | null;
  lines: TcLine[];
  total: number | null;
  /** Registration date + 30 days, outside the Clearing House. */
  payBy: string | null;
  /** Typed problems that stop a number (overlap, missing date of birth, unknown category). */
  errors: string[];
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

/** Training compensation for one registration (RSTP art. 20, Annexe 4). */
export function trainingCompensation(input: TcInput): TcResult {
  void input;
  throw new Error('trainingCompensation is not built yet (FIFA wave, package A)');
}

/** The solidarity contribution of one transfer (RSTP art. 21, Annexe 5). */
export function solidarityContribution(input: SolInput): SolResult {
  void input;
  throw new Error('solidarityContribution is not built yet (FIFA wave, package A)');
}
