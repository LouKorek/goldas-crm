// FIFA training costs per confederation and club category (RSTP Annexe 4
// art. 4), which categories each association may use, and the EU/EEA list
// that Annexe 4 art. 6 needs (that list is EU and EEA membership, not FIFA's).
//
// SCAFFOLD (FIFA wave, plan 3.1): the shapes are final; package A fills the
// tables from the official documents (plan 4.2) and marks each row's status.
// Until then every table is empty and nothing reads it.
import type { RuleStatus } from './constants.js';

export type Confederation = 'AFC' | 'CAF' | 'Concacaf' | 'CONMEBOL' | 'OFC' | 'UEFA';
/** Category I is the highest. */
export type ClubCategory = 'I' | 'II' | 'III' | 'IV';

/** The yearly amount per category in one confederation; null where the category does not exist there. */
export interface CostRow {
  currency: 'USD' | 'EUR';
  I: number | null;
  II: number | null;
  III: number | null;
  IV: number | null;
}

/** One edition of FIFA's "Training costs and categorisation of clubs". */
export interface TrainingCostsTable {
  id: string;
  title: string;
  dated: string;
  basis: string;
  url: string;
  validFrom: string;
  validTo: string | null;
  readOn: string;
  status: RuleStatus;
  perYear: Record<Confederation, CostRow>;
}

/** The categories an association's clubs may be in. */
export interface AssociationCategories {
  confederation: Confederation;
  categories: ClubCategory[];
  status: RuleStatus;
}

export const TRAINING_COSTS: TrainingCostsTable[] = [];
/** By FIFA association code (ISR, BEL...). */
export const ASSOCIATION_CATEGORIES: Record<string, AssociationCategories> = {};
/** FIFA association codes of the EU and EEA members (Annexe 4 art. 6). Not in the RSTP. */
export const EU_EEA: string[] = [];
