// National-team eligibility (Regulations Governing the Application of the
// Statutes, arts 6 to 10): which route applies and, for each of its
// conditions, met, not met or cannot be checked on the facts entered. It
// never says "eligible" or "not eligible".
//
// SCAFFOLD (FIFA wave, plan 3.1 and 3.3): the signature and types are final;
// package C writes the body (plan 8) and may add optional fields.
import type { RuleOutcome } from '../constants.js';

export type NationalityHow = 'birth' | 'descent' | 'naturalisation' | 'marriage' | 'other';
export type ConditionState = 'met' | 'not_met' | 'cannot_check';

export interface EligInput {
  dateOfBirth?: string;
  /** Each nationality held, by FIFA association code, with how it was obtained. */
  nationalities: { association: string; how: NationalityHow; since?: string }[];
  birthplace?: string;
  parentsBirthplaces?: string[];
  grandparentsBirthplaces?: string[];
  residence?: { association: string; from: string; to: string; daysPerYear?: number }[];
  matches?: { association: string; level: 'A' | 'youth'; official: boolean; date: string; competition?: string; finalTournament?: boolean }[];
  /** Changes of association already granted. */
  previousChanges?: number;
  /** The association the player would play for. */
  target: string;
}

export interface EligCondition {
  id: string;
  article: string;
  text: string;
  state: ConditionState;
  /** The fact that is missing, when it cannot be checked. */
  missing?: string;
}

export interface EligResult extends RuleOutcome {
  /** The route that applies: 'art6', 'art7', 'art8', 'art9', 'art10(2)(a)'... or null. */
  route: string | null;
  conditions: EligCondition[];
  /** Whether a request to the Football Tribunal is part of the route. */
  tribunalRequest: boolean;
  /** The neutral sentences to show, in the tool's own words. */
  wording: string[];
}

/** The eligibility route and its conditions on the facts entered. */
export function eligibilityCheck(input: EligInput): EligResult {
  void input;
  throw new Error('eligibilityCheck is not built yet (FIFA wave, package C)');
}
