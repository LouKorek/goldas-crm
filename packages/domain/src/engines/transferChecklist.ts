// The international transfer checklist: the documents and steps a move needs,
// each with its source and status, like the rows of lib/regulations.js.
//
// SCAFFOLD (FIFA wave, plan 3.1 and 3.3): the signature and types are final;
// package D writes the rows and the body (plan 9.1).
import type { RuleSource, RuleStatus } from '../constants.js';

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
}

export interface ChecklistItem {
  id: string;
  /** English text; the screen shows it through t(). */
  label: string;
  /** Who or what the item is for (every professional move, international, minor...). */
  appliesTo: string;
  /** Null for agency practice, which cites no regulation. */
  source: RuleSource | null;
  status: RuleStatus | 'practice';
}

/** The items a move needs, in order. */
export function checklistFor(input: ChecklistInput): ChecklistItem[] {
  void input;
  throw new Error('checklistFor is not built yet (FIFA wave, package D)');
}
