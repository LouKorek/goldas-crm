// Player development plan (wave 5, idea 6, package A). Pure, no I/O.
//
// One plan per represented player, stored on the player: players/{id}.devPlan.
// Up to 10 goals in five areas, each with a measure, a target date, a status and
// a progress step of 25%; dated notes, newest first (at most 40, the oldest
// dropped); a review rhythm (every 14..180 days, 30 by default). Golda writes it
// through devplan_review → yes → devplan_save (lib/golda-devplan.js), the player
// page through DevPlanCard → data/devPlan.js; both apply a plan draft here.
//
//   cleanPlan(raw)                          → DevPlan | null   every field trimmed and bounded, unknown fields dropped
//   applyPlanChange(plan, change, { today, by, now? })
//                                           → { plan, wrote }  a plan draft applied, and what changed (English lines
//                                                               for the tool and the audit; the model phrases them).
//                                                               A draft that breaks a rule throws PlanError(code).
//   planSummary(plan, today)                → PlanSummary
//   planAlerts(players, today)              → Alert[]          type 'plan_review' (record.reason 'review' | 'goal');
//                                                               represented players with an 'active' plan only
// No amount of money in a plan's text (engines/offerSignal.ts mentionsAmount):
// a career goal says "a move to a first-division club", never a salary.
import type { Alert } from './alerts.js';
import { daysBetween, toDateStr } from './dates.js';
import { mentionsAmount } from './offerSignal.js';
import { playerName, stageOfPlayer } from '../stages.js';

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

/** A review this many days late is critical (plan 4). */
const REVIEW_CRITICAL_DAYS = 14;
/** A goal's title in an alert's one line is cut to this. */
const PROOF_TITLE_CHARS = 60;
/** The longest id kept (goal and note ids are short: g1, n12). */
const ID_CHARS = 40;
/** The longest "by" kept (an e-mail, or 'golda'). */
const BY_CHARS = 120;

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

/**
 * Why a plan draft was refused. code:
 *   empty        the draft changes nothing
 *   bad_status   a plan or goal status that is not in the lists
 *   bad_area     an area that is not one of the five
 *   bad_date     a date that is not a real YYYY-MM-DD day
 *   past_date    a goal's new target date before today
 *   bad_review_days  a rhythm outside 14..180 days
 *   bad_progress a progress that is not 0, 25, 50, 75 or 100
 *   no_title     a goal without a title
 *   no_text      an empty note
 *   too_long     a title, measure or note over its limit (detail: which)
 *   too_many_goals  more than 10 goals (detail: how many there would be)
 *   unknown_goal a goal id the plan does not have (detail: the id)
 *   money        an amount of money in a title, measure or note (detail: the field)
 */
export class PlanError extends Error {
  code: string;
  detail: string;
  constructor(code: string, detail = '') { super(detail ? `${code}: ${detail}` : code); this.code = code; this.detail = detail; this.name = 'PlanError'; }
}

// ── small helpers ─────────────────────────────────────────────────────────────

// Runs of white space: matches "a  \n b" (folded to "a b"); rejects nothing a single space would not be.
// https://regex101.com/?flavor=javascript&flags=g&regex=%5Cs%2B&testString=a%20%20%0A%20b
const SPACES = /\s+/g;
// A calendar day: matches "2027-03-31"; rejects "31/03/2027" and "2027-3-1".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2027-03-31%0A31%2F03%2F2027%0A2027-3-1
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The number of an id made here: matches "g12" (12) and "n3" (3); rejects "goal-a".
// https://regex101.com/?flavor=javascript&regex=%5E%5Bgn%5D(%5Cd%2B)%24&testString=g12%0An3%0Agoal-a
const OWN_ID = /^[gn](\d+)$/;

const MS_PER_DAY = 86400000;
/** 'YYYY-MM-DD' is the first 10 characters of an ISO time. */
const DAY_CHARS = 10;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(SPACES, ' ').trim().slice(0, max) : '');
/** A real calendar day as 'YYYY-MM-DD' (no 2027-02-30), or ''. */
const realDay = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!DAY.test(s)) return '';
  const d = new Date(`${s}T12:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, DAY_CHARS) === s ? s : '';
};
/** A day plus n whole days. */
const plusDays = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * MS_PER_DAY).toISOString().slice(0, DAY_CHARS);
};
const clampDays = (n: unknown): number => {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return DEFAULT_REVIEW_DAYS;
  return Math.min(MAX_REVIEW_DAYS, Math.max(MIN_REVIEW_DAYS, v));
};
/** The nearest 25% step. */
const step = (n: unknown): GoalProgress => {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  const s = Math.round(Math.min(FULL, Math.max(0, v)) / QUARTER) * QUARTER;
  return s as GoalProgress;
};
const inList = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const quote = (s: string, n = PROOF_TITLE_CHARS) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** True when a plan text names an amount of money (the plan keeps none). */
const carriesAmount = (s: string): boolean => mentionsAmount(s);

// ── cleanPlan ─────────────────────────────────────────────────────────────────

function cleanGoal(raw: unknown): PlanGoal | null {
  if (!isObj(raw)) return null;
  const id = text(raw.id, ID_CHARS);
  const title = text(raw.title, TITLE_CHARS);
  if (!id || !title || !inList(PLAN_AREAS, raw.area)) return null;
  const status: GoalStatus = inList(GOAL_STATUSES, raw.status) ? raw.status : 'open';
  const doneAt = status === 'done' ? (realDay(raw.doneAt) || null) : null;
  return { id, area: raw.area, title, measure: text(raw.measure, MEASURE_CHARS), targetDate: realDay(raw.targetDate), status, progress: status === 'done' ? FULL : step(raw.progress), doneAt };
}

function cleanNote(raw: unknown): PlanNote | null {
  if (!isObj(raw)) return null;
  const id = text(raw.id, ID_CHARS);
  const body = text(raw.text, NOTE_CHARS);
  const at = typeof raw.at === 'string' ? raw.at.trim() : '';
  if (!id || !body || !at) return null;
  const goalId = text(raw.goalId, ID_CHARS);
  return { id, at, by: text(raw.by, BY_CHARS), ...(goalId ? { goalId } : {}), text: body, ...(raw.review === true ? { review: true as const } : {}) };
}

/** A plan as stored, cleaned and bounded; null when there is none. */
export function cleanPlan(raw: unknown): DevPlan | null {
  if (!isObj(raw)) return null;
  // The first of an id wins; at most 10 goals.
  const firstOf = <T extends { id: string }>(x: T, i: number, all: T[]) => all.findIndex((y) => y.id === x.id) === i;
  const goals = (Array.isArray(raw.goals) ? raw.goals : []).map(cleanGoal)
    .filter((g): g is PlanGoal => !!g).filter(firstOf).slice(0, MAX_GOALS);
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).map(cleanNote)
    .filter((n): n is PlanNote => !!n).filter(firstOf)
    // Newest first; the stored order breaks a tie.
    .map((n, i) => ({ n, i })).sort((a, b) => b.n.at.localeCompare(a.n.at) || a.i - b.i).map((x) => x.n)
    .slice(0, MAX_NOTES);
  const last = typeof raw.lastReviewAt === 'string' ? toDateStr(raw.lastReviewAt) : null;
  return {
    status: inList(PLAN_STATUSES, raw.status) ? raw.status : 'active',
    reviewEveryDays: raw.reviewEveryDays === undefined ? DEFAULT_REVIEW_DAYS : clampDays(raw.reviewEveryDays),
    nextReview: realDay(raw.nextReview),
    lastReviewAt: last,
    goals,
    notes,
    createdAt: text(raw.createdAt, BY_CHARS),
    createdBy: text(raw.createdBy, BY_CHARS),
    updatedAt: text(raw.updatedAt, BY_CHARS),
    updatedBy: text(raw.updatedBy, BY_CHARS),
  };
}

// ── applyPlanChange ───────────────────────────────────────────────────────────

/** The next free number of an id made here (g1, g2 … / n1, n2 …), past every id the plan already used. */
const nextNumber = (ids: string[]): number => ids.reduce((max, id) => { const m = OWN_ID.exec(id); return m ? Math.max(max, Number(m[1])) : max; }, 0) + 1;

function checkText(field: string, value: string, max: number) {
  if (value.length > max) throw new PlanError('too_long', field);
  if (carriesAmount(value)) throw new PlanError('money', field);
}
/** A text of a draft: trimmed, spaces folded, never cut (a draft over its limit is refused, not shortened). */
const draftText = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(SPACES, ' ').trim() : '');
function draftDay(v: unknown, field: string): string {
  if (v === undefined || v === null || v === '') return '';
  const d = realDay(v);
  if (!d) throw new PlanError('bad_date', field);
  return d;
}

/** One goal of a draft's updateGoals applied in place → the lines of what changed. */
function updateGoal(g: PlanGoal, u: NonNullable<PlanChange['updateGoals']>[number], today: string): string[] {
  const wrote: string[] = [];
  const name = `"${g.title}"`;
  if (u.title !== undefined) {
    const v = draftText(u.title);
    if (!v) throw new PlanError('no_title', g.id);
    checkText('title', v, TITLE_CHARS);
    if (v !== g.title) { wrote.push(`goal ${name} title → "${v}"`); g.title = v; }
  }
  if (u.measure !== undefined) {
    const v = draftText(u.measure);
    checkText('measure', v, MEASURE_CHARS);
    if (v !== g.measure) { wrote.push(`goal ${name} measure → "${v}"`); g.measure = v; }
  }
  if (u.targetDate !== undefined) {
    const v = draftDay(u.targetDate, 'targetDate');
    if (v && v < today && v !== g.targetDate) throw new PlanError('past_date', v);
    if (v !== g.targetDate) { wrote.push(`goal ${name} target date: ${g.targetDate || 'none'} → ${v || 'none'}`); g.targetDate = v; }
  }
  if (u.status !== undefined) {
    if (!inList(GOAL_STATUSES, u.status)) throw new PlanError('bad_status', g.id);
    if (u.status !== g.status) {
      wrote.push(`goal ${name} status: ${g.status} → ${u.status}`);
      g.status = u.status;
      g.doneAt = u.status === 'done' ? today : null;
    }
  }
  if (u.progress !== undefined) {
    if (!(GOAL_PROGRESS as readonly number[]).includes(Number(u.progress))) throw new PlanError('bad_progress', String(u.progress));
    const v = Number(u.progress) as GoalProgress;
    if (v !== g.progress && g.status !== 'done') { wrote.push(`goal ${name} progress: ${g.progress}% → ${v}%`); g.progress = v; }
  }
  // A goal that is done is done in full.
  if (g.status === 'done' && g.progress !== FULL) { wrote.push(`goal ${name} progress: ${g.progress}% → ${FULL}%`); g.progress = FULL; }
  return wrote;
}

/** One goal of a draft's addGoals, checked → the goal as it will be kept. */
function newGoal(a: NonNullable<PlanChange['addGoals']>[number], id: string, today: string): PlanGoal {
  if (!isObj(a)) throw new PlanError('no_title', 'new goal');
  if (!inList(PLAN_AREAS, a.area)) throw new PlanError('bad_area', String(a.area));
  const title = draftText(a.title);
  if (!title) throw new PlanError('no_title', 'new goal');
  checkText('title', title, TITLE_CHARS);
  const measure = draftText(a.measure);
  checkText('measure', measure, MEASURE_CHARS);
  const targetDate = draftDay(a.targetDate, 'targetDate');
  if (targetDate && targetDate < today) throw new PlanError('past_date', targetDate);
  return { id, area: a.area, title, measure, targetDate, status: 'open', progress: 0, doneAt: null };
}

/**
 * A plan draft applied to a plan (null: a new plan, active, reviewed every 30
 * days, the first review today + 30). The order: the plan's settings, the goals
 * removed, updated and added, the note, then "mark reviewed". Returns the plan
 * and what changed, one English line each. Throws PlanError for a draft that
 * breaks a rule; nothing is half-applied.
 */
export function applyPlanChange(plan: DevPlan | null, change: PlanChange, opts: { today: string; by: string; now?: string }): { plan: DevPlan | null; wrote: string[] } {
  const today = realDay(opts.today);
  if (!today) throw new PlanError('bad_date', 'today');
  const by = text(opts.by, BY_CHARS);
  const at = typeof opts.now === 'string' && opts.now ? opts.now : today;
  const c: PlanChange = isObj(change) ? change : ({} as PlanChange);
  const wrote: string[] = [];
  const was = cleanPlan(plan);
  const p: DevPlan = was ? { ...was, goals: was.goals.map((g) => ({ ...g })), notes: [...was.notes] } : {
    status: 'active', reviewEveryDays: DEFAULT_REVIEW_DAYS, nextReview: plusDays(today, DEFAULT_REVIEW_DAYS), lastReviewAt: null,
    goals: [], notes: [], createdAt: at, createdBy: by, updatedAt: at, updatedBy: by,
  };
  if (!was) wrote.push(`plan created: active, a review every ${p.reviewEveryDays} days, the first on ${p.nextReview}`);
  // A stored plan that lost its date gets one from its rhythm.
  if (!p.nextReview) p.nextReview = plusDays(p.lastReviewAt || today, p.reviewEveryDays);

  // 1. The plan's settings.
  const set = isObj(c.set) ? c.set : {};
  if (set.status !== undefined) {
    if (!inList(PLAN_STATUSES, set.status)) throw new PlanError('bad_status', 'plan');
    if (set.status !== p.status) { wrote.push(`plan status: ${p.status} → ${set.status}`); p.status = set.status; }
  }
  let rhythmMoved = false;
  if (set.reviewEveryDays !== undefined) {
    const n = Number(set.reviewEveryDays);
    if (!Number.isInteger(n) || n < MIN_REVIEW_DAYS || n > MAX_REVIEW_DAYS) throw new PlanError('bad_review_days', String(set.reviewEveryDays));
    if (n !== p.reviewEveryDays) { wrote.push(`review every: ${p.reviewEveryDays} → ${n} days`); p.reviewEveryDays = n; rhythmMoved = true; }
  }
  if (set.nextReview !== undefined) {
    const d = draftDay(set.nextReview, 'nextReview');
    if (!d) throw new PlanError('bad_date', 'nextReview');
    if (d !== p.nextReview) { wrote.push(`next review: ${p.nextReview} → ${d}`); p.nextReview = d; }
  } else if (rhythmMoved && !c.markReviewed) {
    // A new rhythm counts from the last review (or today when there was none).
    const d = plusDays(p.lastReviewAt || today, p.reviewEveryDays);
    if (d !== p.nextReview) { wrote.push(`next review: ${p.nextReview} → ${d}`); p.nextReview = d; }
  }

  // 2. Goals removed.
  (Array.isArray(c.removeGoals) ? c.removeGoals : []).forEach((id) => {
    const i = p.goals.findIndex((g) => g.id === id);
    if (i < 0) throw new PlanError('unknown_goal', String(id));
    wrote.push(`goal removed: ${p.goals[i].area} "${p.goals[i].title}"`);
    p.goals.splice(i, 1);
  });

  // 3. Goals updated.
  (Array.isArray(c.updateGoals) ? c.updateGoals : []).forEach((u) => {
    const g = isObj(u) ? p.goals.find((x) => x.id === u.id) : undefined;
    if (!g) throw new PlanError('unknown_goal', String(isObj(u) ? u.id : u));
    wrote.push(...updateGoal(g, u, today));
  });

  // 4. Goals added.
  const adds = Array.isArray(c.addGoals) ? c.addGoals : [];
  if (p.goals.length + adds.length > MAX_GOALS) throw new PlanError('too_many_goals', String(p.goals.length + adds.length));
  const firstNew = nextNumber([...p.goals.map((g) => g.id), ...p.notes.map((n) => n.goalId || ''), ...(was?.goals || []).map((g) => g.id)]);
  adds.map((a, i) => newGoal(a, `g${firstNew + i}`, today)).forEach((g) => {
    p.goals.push(g);
    wrote.push(`goal added: ${g.area} "${g.title}"${g.measure ? `, measured by "${g.measure}"` : ''}${g.targetDate ? `, by ${g.targetDate}` : ''}`);
  });

  // 5. The note (newest first; the oldest drops past 40).
  let note: PlanNote | null = null;
  if (c.note !== undefined && c.note !== null) {
    const body = draftText(isObj(c.note) ? c.note.text : c.note);
    if (!body) throw new PlanError('no_text', 'note');
    checkText('note', body, NOTE_CHARS);
    const goalId = isObj(c.note) && c.note.goalId ? String(c.note.goalId) : '';
    if (goalId && !p.goals.some((g) => g.id === goalId)) throw new PlanError('unknown_goal', goalId);
    note = { id: `n${nextNumber(p.notes.map((n) => n.id))}`, at, by, ...(goalId ? { goalId } : {}), text: body, ...(c.markReviewed ? { review: true as const } : {}) };
    p.notes = [note, ...p.notes].slice(0, MAX_NOTES);
    wrote.push(`note added${goalId ? ` on goal "${p.goals.find((g) => g.id === goalId)?.title}"` : ''}: "${body}"`);
  }

  // 6. Reviewed: the next review moves by the rhythm.
  if (c.markReviewed) {
    p.lastReviewAt = today;
    p.nextReview = plusDays(today, p.reviewEveryDays);
    wrote.push(`reviewed on ${today}; next review ${p.nextReview}`);
  }

  if (!wrote.length) throw new PlanError('empty');
  p.updatedAt = at;
  p.updatedBy = by;
  return { plan: cleanPlan(p), wrote };
}

// ── planSummary and planAlerts ────────────────────────────────────────────────

const OPEN_GOAL = (g: PlanGoal) => g.status !== 'done' && g.status !== 'dropped';

/** The plan's state on a day. A paused or finished plan has no review due. */
export function planSummary(plan: DevPlan | null, today: string): PlanSummary {
  const p = cleanPlan(plan);
  const day = realDay(today);
  if (!p || !day) return { goals: 0, done: 0, atRisk: 0, overdueGoals: [], reviewDue: false, daysToReview: null };
  const live = p.goals.filter((g) => g.status !== 'dropped');
  const daysToReview = p.nextReview && p.status === 'active' ? daysBetween(day, p.nextReview) : null;
  return {
    goals: live.length,
    done: live.filter((g) => g.status === 'done').length,
    atRisk: live.filter((g) => g.status === 'at_risk').length,
    overdueGoals: p.status === 'active' ? p.goals.filter((g) => OPEN_GOAL(g) && !!g.targetDate && g.targetDate < day) : [],
    reviewDue: daysToReview !== null && daysToReview <= 0,
    daysToReview,
  };
}

const lateHe = (d: number) => (d === 0 ? 'היום' : `באיחור של ${d} ימים`);
const lateEn = (d: number) => (d === 0 ? 'today' : `${d} days overdue`);

/**
 * The 'plan_review' alerts on a day: for a represented player whose plan is
 * active, one when the review date is today or past (warning; critical when
 * more than 14 days late) and one for each goal neither done nor dropped whose
 * target date has passed (warning). The record is the player plus `reason`
 * ('review' | 'goal') and, for a goal, `goalId` (lib/alert-keys.js builds the
 * once-per-event key from them). No money in a plan, so none in an alert.
 */
export function planAlerts(players: Array<Record<string, unknown>>, today: string): Alert[] {
  const day = realDay(today);
  if (!day) return [];
  return (players ?? []).flatMap((p) => {
    if (!p || p.deletedAt || stageOfPlayer(p) !== 'represented') return [];
    const plan = cleanPlan(p.devPlan);
    if (!plan || plan.status !== 'active') return [];
    const subject = { kind: 'player' as const, id: String(p.id ?? ''), name: playerName(p as { name?: unknown; fullName?: unknown; playerName?: unknown }) };
    const review: Alert[] = plan.nextReview && plan.nextReview <= day ? [(() => {
      const late = daysBetween(plan.nextReview, day);
      return {
        type: 'plan_review' as const, severity: late > REVIEW_CRITICAL_DAYS ? 'critical' as const : 'warning' as const, days: daysBetween(day, plan.nextReview), dueDate: plan.nextReview, overdue: late > 0,
        subject, record: { ...p, reason: 'review' },
        proof: { he: `סקירת תוכנית הפיתוח ${lateHe(late)}`, en: `Development plan review ${lateEn(late)}` },
      };
    })()] : [];
    const goals: Alert[] = plan.goals.filter((g) => OPEN_GOAL(g) && !!g.targetDate && g.targetDate < day).map((g) => {
      const late = daysBetween(g.targetDate, day);
      return {
        type: 'plan_review' as const, severity: 'warning' as const, days: daysBetween(day, g.targetDate), dueDate: g.targetDate, overdue: true,
        subject, record: { ...p, reason: 'goal', goalId: g.id },
        proof: { he: `היעד "${quote(g.title)}" עבר את מועדו לפני ${late} ימים`, en: `Goal "${quote(g.title)}" passed its target date ${late} days ago` },
      };
    });
    return [...review, ...goals];
  });
}
