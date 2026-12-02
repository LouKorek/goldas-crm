// The deal simulator: no rule of its own. It composes the windows (package B),
// training compensation and solidarity (package A), the checklist and, for
// those who may see money, the agency's commission (engines/finance).
//
// SCAFFOLD (FIFA wave, plan 3.1 and 3.3): the signature and types are final;
// package D writes the body (plan 9.2). Its tests inject fakes for A and B
// through `deps`; at the merge step the real engines sit under the same names.
import type { RuleOutcome } from '../constants.js';
import type { ClubCategory } from '../trainingCosts.js';
import type { CareerRow, trainingCompensation, solidarityContribution } from './trainingRewards.js';
import type { AssocWindows, WindowCategory, periodStatus } from './registrationPeriods.js';
import type { ChecklistMoveType, checklistFor } from './transferChecklist.js';

export interface SimulationInput {
  player: { id?: string; name?: string; dateOfBirth?: string; gender?: 'male' | 'female'; category?: WindowCategory };
  destination: { club: string; association: string; category: ClubCategory | null };
  moveType: ChecklistMoveType;
  fee?: { amount: number; currency: string; instalments?: { amount: number; dueOn?: string }[] } | null;
  expectedRegistration?: string | null;
  contract?: { months?: number; salary?: number; currency?: string } | null;
  career?: CareerRow[];
  /** YYYY-MM-DD in Israel time. */
  today: string;
  /** Whether the commission card may be shown (can(role, 'money')). */
  money: boolean;
}

export interface SimulationDeps {
  trainingCompensation: typeof trainingCompensation;
  solidarityContribution: typeof solidarityContribution;
  periodStatus: typeof periodStatus;
  checklistFor: typeof checklistFor;
  associations: AssocWindows[];
}

export type SimulationPart = 'window' | 'training' | 'solidarity' | 'totals' | 'documents' | 'regulations' | 'commission';

export interface SimulationCard {
  part: SimulationPart;
  /** False when an input is missing: the card says what, never a number. */
  ready: boolean;
  missing: string[];
  data: unknown;
}

export interface Simulation extends RuleOutcome {
  cards: SimulationCard[];
}

/** One scenario of a deal, card by card. */
export function simulateDeal(input: SimulationInput, deps: SimulationDeps): Simulation {
  void input; void deps;
  throw new Error('simulateDeal is not built yet (FIFA wave, package D)');
}
