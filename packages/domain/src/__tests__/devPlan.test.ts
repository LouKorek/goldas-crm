/* eslint-disable ts-patterns/no-magic-numbers -- test fixtures are the plan's literal limits, dates and counts */
// The player development plan (wave 5, package A): the plan cleaned and
// bounded, a plan draft applied (and refused when it breaks a rule), the
// summary of a day and the 'plan_review' alerts. Every player here is invented.
import { describe, it, expect } from 'vitest';
import {
  cleanPlan, applyPlanChange, planSummary, planAlerts, PlanError, PLAN_LIMITS, PLAN_TEXT,
  type DevPlan, type PlanChange,
} from '../engines/devPlan';
import { computeAlerts } from '../engines/alerts';
import { devPlanSchema, playerSchema } from '../schemas';

const TODAY = '2026-12-02';
const BY = 'lou@x.com';
const NOW = '2026-12-02T09:30:00.000Z';
const at = (today = TODAY) => ({ today, by: BY, now: `${today}T09:30:00.000Z` });

const codeOf = (fn: () => unknown): string => {
  try { fn(); } catch (e) { return (e as PlanError).code; }
  return 'no error';
};
const fieldOf = (fn: () => unknown): string => {
  try { fn(); } catch (e) { return (e as PlanError).detail; }
  return '';
};

/** A plan with two goals, as stored. */
const PLAN = (over: Partial<DevPlan> = {}): DevPlan => ({
  status: 'active', reviewEveryDays: 30, nextReview: '2026-12-20', lastReviewAt: '2026-11-20',
  goals: [
    { id: 'g1', area: 'technical', title: 'Left foot', measure: '10 left-foot passes a match', targetDate: '2027-03-31', status: 'open', progress: 25, doneAt: null },
    { id: 'g2', area: 'physical', title: '8 full matches', measure: '90 minutes in 8 league matches', targetDate: '2027-03-31', status: 'on_track', progress: 50, doneAt: null },
  ],
  notes: [{ id: 'n1', at: '2026-11-20T10:00:00.000Z', by: BY, text: 'Started the plan with the coach', review: true }],
  createdAt: '2026-10-21T10:00:00.000Z', createdBy: BY, updatedAt: '2026-11-20T10:00:00.000Z', updatedBy: BY,
  ...over,
});
const change = (c: Omit<PlanChange, 'playerId'>): PlanChange => ({ playerId: 'p1', ...c });

describe('PLAN_LIMITS and PLAN_TEXT', () => {
  it('hold the plan defaults', () => {
    expect(PLAN_LIMITS).toEqual({ goals: 10, notes: 40, minReviewDays: 14, maxReviewDays: 180, defaultReviewDays: 30 });
    expect(PLAN_TEXT).toEqual({ title: 120, measure: 160, note: 300 });
  });
});

describe('cleanPlan', () => {
  it('is null for nothing, and keeps a good plan as it is', () => {
    expect(cleanPlan(null)).toBeNull();
    expect(cleanPlan('a plan')).toBeNull();
    expect(cleanPlan([])).toBeNull();
    expect(cleanPlan(PLAN())).toEqual(PLAN());
  });

  it('bounds every field and drops what is not in the shape', () => {
    const goals = Array.from({ length: 13 }, (_, i) => ({ id: `g${i + 1}`, area: 'mental', title: `  Goal   ${i + 1} `, status: 'open', progress: 0 }));
    const notes = Array.from({ length: 45 }, (_, i) => ({ id: `n${i + 1}`, at: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T08:00:00.000Z`, by: BY, text: 'x'.repeat(400) }));
    const p = cleanPlan({ status: 'wild', reviewEveryDays: 999, nextReview: '2027-02-30', lastReviewAt: '2026-11-20T10:00:00.000Z', goals, notes, secret: 'drop me' })!;
    expect(p.status).toBe('active');
    expect(p.reviewEveryDays).toBe(180);
    expect(p.nextReview).toBe('');
    expect(p.lastReviewAt).toBe('2026-11-20');
    expect(p.goals).toHaveLength(10);
    expect(p.goals[0].title).toBe('Goal 1');
    expect(p.notes).toHaveLength(40);
    expect(p.notes[0].text).toHaveLength(300);
    expect('secret' in p).toBe(false);
    expect(cleanPlan({ reviewEveryDays: 3 })!.reviewEveryDays).toBe(14);
    expect(cleanPlan({})!.reviewEveryDays).toBe(30);
  });

  it('drops a goal without an id, a title or a known area, and the second of an id; snaps progress to 25%', () => {
    const p = cleanPlan({ goals: [
      { id: 'g1', area: 'technical', title: 'Weak foot', progress: 40, status: 'nonsense', targetDate: '31/03/2027', extra: 1 },
      { id: 'g1', area: 'mental', title: 'Twice' },
      { id: '', area: 'mental', title: 'No id' },
      { id: 'g3', area: 'luck', title: 'Unknown area' },
      { id: 'g4', area: 'career', title: '' },
      { id: 'g5', area: 'career', title: 'Done goal', status: 'done', progress: 25, doneAt: '2026-11-01' },
    ] })!;
    expect(p.goals.map((g) => g.id)).toEqual(['g1', 'g5']);
    expect(p.goals[0]).toEqual({ id: 'g1', area: 'technical', title: 'Weak foot', measure: '', targetDate: '', status: 'open', progress: 50, doneAt: null });
    expect(p.goals[1]).toMatchObject({ status: 'done', progress: 100, doneAt: '2026-11-01' });
  });

  it('sorts notes newest first and drops an empty one', () => {
    const p = cleanPlan({ notes: [
      { id: 'a', at: '2026-10-01T08:00:00.000Z', text: 'old' },
      { id: 'b', at: '2026-11-01T08:00:00.000Z', text: 'new', goalId: 'g1', review: true },
      { id: 'c', at: '2026-11-02T08:00:00.000Z', text: '   ' },
    ] })!;
    expect(p.notes.map((n) => n.id)).toEqual(['b', 'a']);
    expect(p.notes[0]).toEqual({ id: 'b', at: '2026-11-01T08:00:00.000Z', by: '', goalId: 'g1', text: 'new', review: true });
  });

  it('gives a plan the player schema accepts', () => {
    const p = cleanPlan(PLAN())!;
    expect(devPlanSchema.safeParse(p).success).toBe(true);
    expect(playerSchema.safeParse({ name: 'Noam Barzilai', stage: 'represented', category: 'men', devPlan: p }).success).toBe(true);
  });
});

describe('applyPlanChange', () => {
  it('creates a plan with the defaults: active, every 30 days, the first review today + 30', () => {
    const { plan, wrote } = applyPlanChange(null, change({ addGoals: [
      { area: 'technical', title: 'Left foot', measure: 'Crosses with the left in training', targetDate: '2027-03-31' },
      { area: 'physical', title: '8 full matches', measure: '90 minutes', targetDate: '2027-03-31' },
    ] }), at());
    expect(plan).toMatchObject({ status: 'active', reviewEveryDays: 30, nextReview: '2027-01-01', lastReviewAt: null, createdBy: BY, createdAt: NOW, updatedAt: NOW });
    expect(plan!.goals.map((g) => [g.id, g.area, g.status, g.progress])).toEqual([['g1', 'technical', 'open', 0], ['g2', 'physical', 'open', 0]]);
    expect(wrote[0].startsWith('plan created')).toBe(true);
    expect(wrote.filter((w) => w.startsWith('goal added'))).toHaveLength(2);
    expect(devPlanSchema.safeParse(plan).success).toBe(true);
  });

  it('adds, updates and removes goals; new ids never reuse one the plan had', () => {
    const { plan, wrote } = applyPlanChange(PLAN(), change({
      removeGoals: ['g2'],
      updateGoals: [{ id: 'g1', progress: 75, status: 'at_risk', measure: '12 left-foot passes a match' }],
      addGoals: [{ area: 'mental', title: 'Calm before matches' }],
    }), at());
    expect(plan!.goals.map((g) => g.id)).toEqual(['g1', 'g3']);
    expect(plan!.goals[0]).toMatchObject({ progress: 75, status: 'at_risk', measure: '12 left-foot passes a match' });
    expect(plan!.goals[1]).toMatchObject({ area: 'mental', title: 'Calm before matches', measure: '', targetDate: '', status: 'open', progress: 0 });
    expect(wrote).toEqual([
      'goal removed: physical "8 full matches"',
      'goal "Left foot" measure → "12 left-foot passes a match"',
      'goal "Left foot" status: open → at_risk',
      'goal "Left foot" progress: 25% → 75%',
      'goal added: mental "Calm before matches"',
    ]);
    expect(plan!.updatedBy).toBe(BY);
  });

  it('a goal set to done gets doneAt today and progress 100; reopened, it loses doneAt', () => {
    const done = applyPlanChange(PLAN(), change({ updateGoals: [{ id: 'g2', status: 'done' }] }), at()).plan!;
    expect(done.goals[1]).toMatchObject({ status: 'done', progress: 100, doneAt: TODAY });
    const again = applyPlanChange(done, change({ updateGoals: [{ id: 'g2', status: 'on_track', progress: 75 }] }), at()).plan!;
    expect(again.goals[1]).toMatchObject({ status: 'on_track', progress: 75, doneAt: null });
  });

  it('mark reviewed: lastReviewAt today, the next review moves by the rhythm, the note is a review note', () => {
    const { plan, wrote } = applyPlanChange(PLAN({ nextReview: '2026-11-29' }), change({ markReviewed: true, note: { text: 'Good month: two full matches' } }), at());
    expect(plan!.lastReviewAt).toBe(TODAY);
    expect(plan!.nextReview).toBe('2027-01-01');
    expect(plan!.notes[0]).toEqual({ id: 'n2', at: NOW, by: BY, text: 'Good month: two full matches', review: true });
    expect(wrote).toEqual(['note added: "Good month: two full matches"', 'reviewed on 2026-12-02; next review 2027-01-01']);
  });

  it('a new rhythm counts from the last review; an explicit date wins', () => {
    const p = applyPlanChange(PLAN(), change({ set: { reviewEveryDays: 60 } }), at()).plan!;
    expect(p.nextReview).toBe('2027-01-19');
    const q = applyPlanChange(PLAN(), change({ set: { reviewEveryDays: 60, nextReview: '2027-02-01' } }), at()).plan!;
    expect(q.nextReview).toBe('2027-02-01');
    const r = applyPlanChange(PLAN(), change({ set: { status: 'paused' } }), at());
    expect(r.plan!.status).toBe('paused');
    expect(r.wrote).toEqual(['plan status: active → paused']);
  });

  it('keeps at most 40 notes, dropping the oldest', () => {
    const notes = Array.from({ length: 40 }, (_, i) => ({ id: `n${i + 1}`, at: `2026-11-${String(i % 28 + 1).padStart(2, '0')}T08:00:00.000Z`, by: BY, text: `note ${i + 1}` }));
    const p = applyPlanChange(PLAN({ notes }), change({ note: { text: 'the newest', goalId: 'g1' } }), at()).plan!;
    expect(p.notes).toHaveLength(40);
    expect(p.notes[0]).toMatchObject({ id: 'n41', text: 'the newest', goalId: 'g1' });
  });

  it('refuses an 11th goal, and says how many there would be', () => {
    const ten = PLAN({ goals: Array.from({ length: 10 }, (_, i) => ({ id: `g${i + 1}`, area: 'tactical' as const, title: `Goal ${i + 1}`, measure: '', targetDate: '', status: 'open' as const, progress: 0 as const, doneAt: null })) });
    const eleventh = () => applyPlanChange(ten, change({ addGoals: [{ area: 'mental', title: 'One more' }] }), at());
    expect(codeOf(eleventh)).toBe('too_many_goals');
    expect(fieldOf(eleventh)).toBe('11');
    // Removing one in the same draft makes room.
    expect(applyPlanChange(ten, change({ removeGoals: ['g1'], addGoals: [{ area: 'mental', title: 'One more' }] }), at()).plan!.goals).toHaveLength(10);
  });

  it('refuses an amount of money in a title, a measure or a note, and names the field', () => {
    const goal = () => applyPlanChange(PLAN(), change({ addGoals: [{ area: 'career', title: 'A contract of 20,000 euro a month' }] }), at());
    expect(codeOf(goal)).toBe('money');
    expect(fieldOf(goal)).toBe('title');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ addGoals: [{ area: 'career', title: 'A move abroad', measure: 'salary of €8,000' }] }), at()))).toBe('money');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ note: { text: 'הוא רוצה 50 אלף שקל' } }), at()))).toBe('money');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ updateGoals: [{ id: 'g1', title: 'Earn $300k' }] }), at()))).toBe('money');
    // A career goal without a sum is fine.
    expect(applyPlanChange(PLAN(), change({ addGoals: [{ area: 'career', title: 'A move to a first-division club', targetDate: '2027-06-30' }] }), at()).plan!.goals).toHaveLength(3);
  });

  it('refuses what breaks the shape', () => {
    expect(codeOf(() => applyPlanChange(PLAN(), change({}), at()))).toBe('empty');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ addGoals: [{ area: 'luck' as never, title: 'x' }] }), at()))).toBe('bad_area');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ addGoals: [{ area: 'mental', title: '  ' }] }), at()))).toBe('no_title');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ addGoals: [{ area: 'mental', title: 'x'.repeat(121) }] }), at()))).toBe('too_long');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ addGoals: [{ area: 'mental', title: 'Calm', targetDate: 'March' }] }), at()))).toBe('bad_date');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ addGoals: [{ area: 'mental', title: 'Calm', targetDate: '2026-11-01' }] }), at()))).toBe('past_date');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ updateGoals: [{ id: 'g9', progress: 50 }] }), at()))).toBe('unknown_goal');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ updateGoals: [{ id: 'g1', progress: 30 as never }] }), at()))).toBe('bad_progress');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ updateGoals: [{ id: 'g1', status: 'won' as never }] }), at()))).toBe('bad_status');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ removeGoals: ['g9'] }), at()))).toBe('unknown_goal');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ set: { reviewEveryDays: 7 } }), at()))).toBe('bad_review_days');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ set: { status: 'over' as never } }), at()))).toBe('bad_status');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ note: { text: '' } }), at()))).toBe('no_text');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ note: { text: 'x', goalId: 'g9' } }), at()))).toBe('unknown_goal');
    expect(codeOf(() => applyPlanChange(PLAN(), change({ note: { text: 'x'.repeat(301) } }), at()))).toBe('too_long');
  });

  it('changes nothing in the plan it was given', () => {
    const p = PLAN();
    const copy = structuredClone(p);
    applyPlanChange(p, change({ removeGoals: ['g1'], updateGoals: [{ id: 'g2', status: 'done' }], note: { text: 'n' }, markReviewed: true }), at());
    expect(p).toEqual(copy);
  });
});

describe('planSummary', () => {
  it('counts the goals and says what is due', () => {
    const p = PLAN({ nextReview: '2026-11-30', goals: [
      ...PLAN().goals,
      { id: 'g3', area: 'mental', title: 'Calm', measure: '', targetDate: '2026-11-15', status: 'at_risk', progress: 25, doneAt: null },
      { id: 'g4', area: 'career', title: 'Old', measure: '', targetDate: '2026-10-01', status: 'done', progress: 100, doneAt: '2026-10-01' },
      { id: 'g5', area: 'career', title: 'Dropped', measure: '', targetDate: '2026-10-01', status: 'dropped', progress: 0, doneAt: null },
    ] });
    const s = planSummary(p, TODAY);
    expect(s).toMatchObject({ goals: 4, done: 1, atRisk: 1, reviewDue: true, daysToReview: -2 });
    expect(s.overdueGoals.map((g) => g.id)).toEqual(['g3']);
    expect(planSummary(PLAN(), TODAY)).toMatchObject({ reviewDue: false, daysToReview: 18, overdueGoals: [] });
  });

  it('a paused plan has nothing due; no plan gives zeros', () => {
    expect(planSummary(PLAN({ status: 'paused', nextReview: '2026-11-01' }), TODAY)).toMatchObject({ reviewDue: false, daysToReview: null });
    expect(planSummary(null, TODAY)).toEqual({ goals: 0, done: 0, atRisk: 0, overdueGoals: [], reviewDue: false, daysToReview: null });
  });
});

describe('planAlerts', () => {
  const player = (devPlan: unknown, over: Record<string, unknown> = {}) => ({ id: 'p1', fullName: 'Noam Barzilai', stage: 'represented', devPlan, ...over });

  it('a review due today is a warning with the record the dedupe key needs', () => {
    const [a, ...rest] = planAlerts([player(PLAN({ nextReview: TODAY }))], TODAY);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ type: 'plan_review', severity: 'warning', days: 0, dueDate: TODAY, overdue: false, subject: { kind: 'player', id: 'p1', name: 'Noam Barzilai' } });
    expect(a.record).toMatchObject({ id: 'p1', reason: 'review' });
    expect(a.proof).toEqual({ he: 'סקירת תוכנית הפיתוח היום', en: 'Development plan review today' });
  });

  it('a review late by more than 14 days is critical', () => {
    expect(planAlerts([player(PLAN({ nextReview: '2026-11-18' }))], TODAY)[0]).toMatchObject({ severity: 'warning', days: -14, overdue: true });
    const [late] = planAlerts([player(PLAN({ nextReview: '2026-11-17' }))], TODAY);
    expect(late).toMatchObject({ severity: 'critical', days: -15 });
    expect(late.proof.en).toBe('Development plan review 15 days overdue');
  });

  it('a goal past its date is one alert naming the goal; done and dropped goals are silent', () => {
    const p = PLAN({ goals: [
      { id: 'g1', area: 'technical', title: 'Left foot', measure: '', targetDate: '2026-11-30', status: 'open', progress: 25, doneAt: null },
      { id: 'g2', area: 'physical', title: 'Fit', measure: '', targetDate: '2026-11-01', status: 'done', progress: 100, doneAt: '2026-11-01' },
      { id: 'g3', area: 'mental', title: 'Calm', measure: '', targetDate: '2026-11-01', status: 'dropped', progress: 0, doneAt: null },
      { id: 'g4', area: 'career', title: 'Today', measure: '', targetDate: TODAY, status: 'open', progress: 0, doneAt: null },
    ] });
    const alerts = planAlerts([player(p)], TODAY);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: 'warning', dueDate: '2026-11-30', days: -2, overdue: true, record: { reason: 'goal', goalId: 'g1' } });
    expect(alerts[0].proof).toEqual({ he: 'היעד "Left foot" עבר את מועדו לפני 2 ימים', en: 'Goal "Left foot" passed its target date 2 days ago' });
  });

  it('a paused or finished plan, a candidate, a deleted player and no plan are silent', () => {
    const due = PLAN({ nextReview: '2026-11-01' });
    expect(planAlerts([
      player(PLAN({ ...due, status: 'paused' })),
      player(PLAN({ ...due, status: 'done' })),
      player(due, { stage: 'tracking', status: 'Initial Talks' }),
      player(due, { deletedAt: '2026-11-30' }),
      player(undefined),
      player('nonsense'),
    ], TODAY)).toEqual([]);
    // A record from before the stages (no stage) is represented.
    expect(planAlerts([player(due, { stage: undefined })], TODAY)).toHaveLength(1);
  });

  it('reaches the alerts engine', () => {
    const r = computeAlerts({ players: [player(PLAN({ nextReview: '2026-11-01' }))], now: new Date('2026-12-02T08:00:00Z') });
    expect(r.byType.plan_review).toHaveLength(1);
    expect(r.byType.plan_review[0].severity).toBe('critical');
  });
});
