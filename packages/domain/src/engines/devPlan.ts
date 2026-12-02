// Player development plan (wave 5, idea 6, package A). Pure, no I/O.
//
// The scaffold's stub: the types and constants of plan 3.3 with empty answers,
// so the alerts engine, the schemas, the app and lib/golda-devplan.js can call
// them before the package lands. Package A fills the functions.
//
// Stored on the player: players/{id}.devPlan (one plan per represented player).
//   cleanPlan(raw)                          → DevPlan | null   every field trimmed and bounded
//   applyPlanChange(plan, change, { today, by })
//                                           → { plan, wrote }  a plan draft applied, and what changed
//   planSummary(plan, today)                → PlanSummary
//   planAlerts(players, today)              → Alert[]          type 'plan_review' (record.reason 'review' | 'goal');
//                                                               represented players with an 'active' plan only
// No amount of money in a plan's text (engines/offerSignal.ts mentionsAmount).
import type { Alert } from './alerts.js';

export const PLAN_AREAS = ['physical', 'technical', 'tactical', 'mental', 'career'] as const;
export type PlanArea = typeof PLAN_AREAS[number];

export const GOAL_STATUSES = ['open', 'on_track', 'at_risk', 'done', 'dropped'] as const;
export type GoalStatus = typeof GOAL_STATUSES[number];

/** The plan's own status. */
export const PLAN_STATUSES = ['active', 'paused', 'done'] as const;
export type PlanStatus = typeof PLAN_STATUSES[number];

/** A goal's progress moves in steps of 25%. */
const QUARTER = 25;
const HALF = 50;
const THREE_QUARTERS = 75;
const FULL = 100;
export const GOAL_PROGRESS = [0, QUARTER, HALF, THREE_QUARTERS, FULL] as const;
export type GoalProgress = typeof GOAL_PROGRESS[number];

const MAX_GOALS = 10;
const MAX_NOTES = 40;
const MIN_REVIEW_DAYS = 14;
const MAX_REVIEW_DAYS = 180;
const DEFAULT_REVIEW_DAYS = 30;
export const PLAN_LIMITS = { goals: MAX_GOALS, notes: MAX_NOTES, minReviewDays: MIN_REVIEW_DAYS, maxReviewDays: MAX_REVIEW_DAYS, defaultReviewDays: DEFAULT_REVIEW_DAYS } as const;

/** The longest texts a plan keeps (plan 3.3). */
const TITLE_CHARS = 120;
const MEASURE_CHARS = 160;
const NOTE_CHARS = 300;
export const PLAN_TEXT = { title: TITLE_CHARS, measure: MEASURE_CHARS, note: NOTE_CHARS } as const;

export interface PlanGoal {
  id: string;
  area: PlanArea;
  title: string;            // ≤ 120
  measure: string;          // ≤ 160
  targetDate: string;       // YYYY-MM-DD or ''
  status: GoalStatus;
  progress: GoalProgress;
  doneAt?: string | null;   // YYYY-MM-DD
}

export interface PlanNote {
  id: string;
  at: string;               // ISO time
  by: string;               // who wrote it (email, or 'golda')
  goalId?: string;
  text: string;             // ≤ 300
  review?: true;            // written by "mark reviewed"
}

export interface DevPlan {
  status: PlanStatus;
  reviewEveryDays: number;  // 14..180, default 30
  nextReview: string;       // YYYY-MM-DD
  lastReviewAt: string | null;
  goals: PlanGoal[];        // ≤ 10
  notes: PlanNote[];        // ≤ 40, newest first
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

/** A plan draft (plan 3.3): what devplan_review shows and the card saves. */
export interface PlanChange {
  playerId: string;
  set?: { status?: PlanStatus; reviewEveryDays?: number; nextReview?: string };
  addGoals?: Array<{ area: PlanArea; title: string; measure?: string; targetDate?: string }>;
  updateGoals?: Array<{ id: string; title?: string; measure?: string; targetDate?: string; status?: GoalStatus; progress?: GoalProgress }>;
  removeGoals?: string[];
  note?: { text: string; goalId?: string };
  /** lastReviewAt = today, nextReview = today + reviewEveryDays. */
  markReviewed?: true;
}

export interface PlanSummary {
  goals: number;
  done: number;
  atRisk: number;
  overdueGoals: PlanGoal[];
  reviewDue: boolean;
  daysToReview: number | null;
}

/** A plan as stored, cleaned and bounded; null when there is none (stub: none). */
export function cleanPlan(raw: unknown): DevPlan | null {
  return null;
}

/** A plan draft applied to a plan (stub: the plan as it was, nothing written). */
export function applyPlanChange(plan: DevPlan | null, change: PlanChange, opts: { today: string; by: string }): { plan: DevPlan | null; wrote: string[] } {
  return { plan, wrote: [] };
}

/** The plan's state on a day (stub: empty). */
export function planSummary(plan: DevPlan | null, today: string): PlanSummary {
  return { goals: 0, done: 0, atRisk: 0, overdueGoals: [], reviewDue: false, daysToReview: null };
}

/** The 'plan_review' alerts of these players on a day (stub: none). */
export function planAlerts(players: Array<Record<string, unknown>>, today: string): Alert[] {
  return [];
}
