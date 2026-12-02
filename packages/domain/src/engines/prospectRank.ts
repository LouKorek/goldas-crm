// Prospect ranking (wave 5, idea 9, package C). Pure, no I/O, no model.
//
// The scaffold's stub: the types and constants of plan 3.3 with an empty
// answer, so the ranking screen and lib/golda-prospects.js can call it before
// the package lands. Package C fills rankProspects.
//
// Score = 100 × Σ(weight × value) ÷ Σ(weight of the known factors), one decimal.
// coverage = Σ(weight known) ÷ Σ(all weights); lowData when coverage < RANK_LIMITS.lowData.
// Prospects are the pipeline players (stage tracking or in_process). Free-text notes never count.
// Weights live in settings/prospectRank ({ weights, updatedAt, updatedBy }); a missing doc = the defaults.

export const RANK_FACTORS = ['age', 'level', 'minutes', 'need', 'contract', 'progress', 'passport', 'profile'] as const;
export type RankFactor = typeof RANK_FACTORS[number];
export type RankWeights = Record<RankFactor, number>;

const W_AGE = 20;
const W_LEVEL = 20;
const W_MINUTES = 15;
const W_NEED = 20;
const W_CONTRACT = 10;
const W_PROGRESS = 5;
const W_PASSPORT = 5;
const W_PROFILE = 5;
export const DEFAULT_RANK_WEIGHTS: RankWeights = {
  age: W_AGE, level: W_LEVEL, minutes: W_MINUTES, need: W_NEED,
  contract: W_CONTRACT, progress: W_PROGRESS, passport: W_PASSPORT, profile: W_PROFILE,
};

/** Each weight is 0..100. */
export const RANK_WEIGHT_MAX = 100;

const LOW_DATA = 0.5;
const MAX_ROWS = 50;
export const RANK_LIMITS = { lowData: LOW_DATA, max: MAX_ROWS } as const;

export interface RankFactorRow {
  factor: RankFactor;
  value: number | null;      // 0..1, null when unknown
  weight: number;
  points: number;
  why: { he: string; en: string };
}

export interface RankRow {
  id: string;
  name: string;
  score: number;             // 0..100, one decimal
  coverage: number;          // 0..1
  lowData: boolean;
  factors: RankFactorRow[];
  missing: string[];
}

export interface RankFilter {
  position?: string;
  pipeline?: 'men' | 'women' | 'youth' | 'jewish';
  maxAge?: number;
  club?: string;
  requirementId?: string;
}

export interface RankOptions {
  weights?: Partial<RankWeights> | null;
  requirements?: Array<Record<string, unknown>>;
  matchRows?: Array<Record<string, unknown>>;
  today: string;
  filter?: RankFilter;
}

/** The pipeline players ranked by the weighted sum (stub: none). */
export function rankProspects(players: Array<Record<string, unknown>>, opts: RankOptions): RankRow[] {
  return [];
}
