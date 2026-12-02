// Player development plan (wave 5, idea 6, package A): one plan per represented
// player (players/{id}.devPlan, @goldas/domain engines/devPlan.ts): up to 10
// goals in five areas with a measure, a target date, a status and a progress
// step; dated notes; a review rhythm. Wired through lib/golda-work.js.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), PLAN_READY }   (lib/golda-work.js)
//
// Tools:
//   devplan_get     (read, every team role) one player's plan with its summary, the last
//                   5 notes and his match minutes since the last review (the record a
//                   review goes over); without a player, the players with a plan and their
//                   summary line; due=true only those with a review due or a goal past its date.
//   devplan_review  (edit) checks a plan draft (plan 3.3) against the player and the rules
//                   (represented players only; areas, dates, lengths, 10 goals, no amount
//                   of money) and arms it: state.pending.devplan = { draft, armedInTurn, at,
//                   base }. It writes nothing; it returns the plan as it will be and the
//                   exact list of changes. A player without a plan gets one (active, a
//                   review every 30 days, the first today + 30).
//   devplan_save    (edit) in a LATER message, after the writer's yes: the draft applied
//                   again to the plan as it is now (refused when the plan changed since the
//                   review), one audited write of devPlan on the player (before / after),
//                   which one undo_last takes back. cancel=true drops the draft.
// The generic create / update refuse the field (lib/wa-agent.js); the app saves
// through DevPlanCard → data/devPlan.js (the same engine, updatePlayer, audited).
// None of these tools is given to the player's own Golda, and a plan never
// leaves the team (no public page, CV, website or outbound call reads it).
// Tools return codes and facts; the model says them in the writer's language.
//
// PLAN_READY hides the package: lib/golda-work.js is switched on (WORK_READY),
// so this module hides its own tools. While it is false TOOL_DEFS, READ and
// ACTIONS are empty, tools() gives none and section() adds no prompt line.
// The merge step flips it. The tests switch the runtime part on with
// _internal.flags.on, as golda-offers.test.js does.
const {
  can, cleanPlan, applyPlanChange, planSummary, PlanError, PLAN_AREAS, GOAL_STATUSES, PLAN_STATUSES, GOAL_PROGRESS, PLAN_LIMITS, PLAN_TEXT,
  stageOfPlayer, playerName, israelDate, playerMatchRows, summarizeStats,
} = require('@goldas/domain');

const PLAN_READY = false;
const flags = { on: PLAN_READY };
const on = () => flags.on === true;

const APP = 'https://goldas-crm.netlify.app';
const HOUR = 36e5;
const TTL_MS = 24 * HOUR;          // a draft waits a day for its yes
const LAST_NOTES = 5;
const LIST_MAX = 60;
const FULL_MATCH_MINUTES = 90;
const RECORD_DAYS = 90;            // the record of a plan never reviewed: its last 90 days at most
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const BY = 'golda';                // a note Golda writes says so; the audit row names the writer

const live = (d) => d && !d.deletedAt;
const msOf = (now) => (now instanceof Date ? now.getTime() : Number(now) || Date.now());
const link = (id) => `${APP}/players/${id}`;
const fail = (code, extra = {}) => ({ ok: false, code, ...extra });

// ── the definitions ──────────────────────────────────────────────────────────

const GOAL_DATE = 'YYYY-MM-DD; a month the writer named ("by March") is its last day.';
const DRAFT_SCHEMA = {
  type: 'object',
  description: 'A plan draft: what changes in the player\'s plan. Only the parts that change.',
  properties: {
    playerId: { type: 'string', description: 'The player (players id); represented players only.' },
    set: { type: 'object', properties: {
      status: { type: 'string', enum: [...PLAN_STATUSES] },
      reviewEveryDays: { type: 'integer', minimum: PLAN_LIMITS.minReviewDays, maximum: PLAN_LIMITS.maxReviewDays },
      nextReview: { type: 'string', description: 'YYYY-MM-DD' },
    }, additionalProperties: false },
    addGoals: { type: 'array', maxItems: PLAN_LIMITS.goals, items: { type: 'object', properties: {
      area: { type: 'string', enum: [...PLAN_AREAS] },
      title: { type: 'string', description: `Short, in the writer's language, at most ${PLAN_TEXT.title} characters. Never an amount of money.` },
      measure: { type: 'string', description: `How it is measured, at most ${PLAN_TEXT.measure} characters.` },
      targetDate: { type: 'string', description: GOAL_DATE },
    }, required: ['area', 'title'], additionalProperties: false } },
    updateGoals: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string', description: 'The goal id from devplan_get.' },
      title: { type: 'string' }, measure: { type: 'string' }, targetDate: { type: 'string', description: GOAL_DATE },
      status: { type: 'string', enum: [...GOAL_STATUSES] },
      progress: { type: 'integer', enum: [...GOAL_PROGRESS] },
    }, required: ['id'], additionalProperties: false } },
    removeGoals: { type: 'array', items: { type: 'string' }, description: 'Goal ids to delete (a goal given up is better set to status dropped).' },
    note: { type: 'object', properties: {
      text: { type: 'string', description: `At most ${PLAN_TEXT.note} characters, in the writer's language. Never an amount of money.` },
      goalId: { type: 'string' },
    }, required: ['text'], additionalProperties: false },
    markReviewed: { type: 'boolean', description: 'The review is done: the next review moves by the plan\'s rhythm.' },
  },
  required: ['playerId'],
  additionalProperties: false,
};

const DEFS = [
  { name: 'devplan_get', description: 'Read development plans (represented players). With playerId: the plan (goals with id, area, title, measure, target date, status, progress), its summary (review due, goals past their date), the last notes and the player\'s match minutes since the last review. Without: the players that have a plan with a one-line summary each; due=true → only those with a review due or a goal past its target date. Read-only.',
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, due: { type: 'boolean' } }, additionalProperties: false } },
  { name: 'devplan_review', description: 'Check a development plan draft and arm it for a yes; writes NOTHING. Creates the plan when the player has none (active, a review every 30 days). Returns the plan as it will be and the exact list of changes, or a refusal code (not_represented, money, too_many_goals, past_date, bad_date, unknown_goal, too_long, …). Without a draft: the draft that is waiting. Show it and ask; the yes must come in a LATER message, then devplan_save.',
    input_schema: { type: 'object', properties: { draft: DRAFT_SCHEMA }, additionalProperties: false } },
  { name: 'devplan_save', description: 'After the writer said yes in a LATER message to the plan draft devplan_review showed: saves it as one change that undo_last takes back. cancel=true drops the draft without writing. Refused for a draft armed in this same message.',
    input_schema: { type: 'object', properties: { cancel: { type: 'boolean' } }, additionalProperties: false } },
];
const TOOL_DEFS = PLAN_READY ? DEFS : [];
const READ_ON = ['devplan_get'];
const ACTIONS_ON = { devplan_review: 'edit', devplan_save: 'edit' };
const READ = PLAN_READY ? READ_ON : [];
const ACTIONS = PLAN_READY ? ACTIONS_ON : {};

// ── what the tools show ──────────────────────────────────────────────────────

/** The plan as the model sees it (no bookkeeping fields). */
function viewOf(plan) {
  if (!plan) return null;
  return {
    status: plan.status, reviewEveryDays: plan.reviewEveryDays, nextReview: plan.nextReview, lastReviewAt: plan.lastReviewAt,
    goals: plan.goals.map((g) => ({ id: g.id, area: g.area, title: g.title, measure: g.measure, targetDate: g.targetDate, status: g.status, progress: g.progress, ...(g.doneAt ? { doneAt: g.doneAt } : {}) })),
  };
}
const notesOf = (plan, n = LAST_NOTES) => (plan ? plan.notes.slice(0, n).map((x) => ({ at: x.at, text: x.text, ...(x.goalId ? { goalId: x.goalId } : {}), ...(x.review ? { review: true } : {}) })) : []);
const summaryOf = (plan, today) => {
  const s = planSummary(plan, today);
  return { goals: s.goals, done: s.done, atRisk: s.atRisk, reviewDue: s.reviewDue, daysToReview: s.daysToReview, overdueGoals: s.overdueGoals.map((g) => ({ id: g.id, title: g.title, targetDate: g.targetDate })) };
};
/** Only the known parts of a draft, so the pending bag keeps nothing else. */
function pickDraft(d) {
  const o = d && typeof d === 'object' ? d : {};
  const keep = {};
  for (const k of ['playerId', 'set', 'addGoals', 'updateGoals', 'removeGoals', 'note', 'markReviewed']) if (o[k] !== undefined && o[k] !== null) keep[k] = o[k];
  if (keep.markReviewed !== true) delete keep.markReviewed;
  return JSON.parse(JSON.stringify(keep));
}
// What the model is told for each refusal of the engine.
const REFUSAL = {
  money: 'A plan keeps no amount of money. Offer the same goal or note without the sum (for example "a move to a first-division club") and nothing else.',
  too_many_goals: `A plan has at most ${PLAN_LIMITS.goals} goals: ask which goal to drop or remove first.`,
  past_date: 'A target date cannot be in the past: ask for a later date.',
  bad_date: 'A date must be a real day as YYYY-MM-DD.',
  unknown_goal: 'Use a goal id from devplan_get.',
  too_long: `Shorten it: a title ${PLAN_TEXT.title}, a measure ${PLAN_TEXT.measure}, a note ${PLAN_TEXT.note} characters at most.`,
  empty: 'The draft changes nothing.',
};

// ── the tools ────────────────────────────────────────────────────────────────

/** The tool implementations ({} while hidden). */
function tools(ctx) {
  if (!on()) return {};
  const { db, admin, identity = {}, role, state, turnId } = ctx;
  const FieldValue = admin && admin.firestore && admin.firestore.FieldValue;
  const stamp = () => (FieldValue && FieldValue.serverTimestamp ? FieldValue.serverTimestamp() : new Date().toISOString());
  const me = String(identity.email || '').toLowerCase();
  const byName = `${identity.name || 'לו'} (גולדה)`;
  // ctx.now (tests and the eval): a time, or a function giving one; the real clock otherwise.
  const nowMs = () => (ctx.now ? msOf(typeof ctx.now === 'function' ? ctx.now() : ctx.now) : Date.now());
  const today = () => israelDate(new Date(nowMs()));
  if (!state.pending) state.pending = {};
  const team = () => { if (identity.role === 'player') throw new Error('development plans are for the agency team only'); };
  const need = () => {
    team();
    if (!can(role, 'edit')) throw new Error(`${identity.name || 'the writer'} is a ${role || 'guest'} and may not change a development plan; a viewer can only read it`);
  };

  const readPlayer = async (id) => {
    if (!id || !ID.test(String(id))) return null;
    const s = await db.collection('players').doc(String(id)).get();
    return s.exists && live(s.data()) ? { id: s.id, ...s.data() } : null;
  };
  /** The match record since a day: apps, minutes, full matches, goals, assists. */
  const recordSince = async (playerId, since) => {
    const snap = await db.collection('matches').where('linkedPlayers', 'array-contains', playerId).get();
    const rows = playerMatchRows(snap.docs.map((d) => ({ id: d.id, ...d.data() })), playerId).filter((r) => r.date >= since && r.date <= today());
    const s = summarizeStats(rows);
    return { since, apps: s.apps, minutes: s.minutes, fullMatches: rows.filter((r) => Number(r.stat.minutes) >= FULL_MATCH_MINUTES).length, goals: s.goals, assists: s.assists };
  };

  /** The pending plan draft, or null; an expired one is deleted. */
  function pendingPlan() {
    const p = state.pending.devplan;
    if (!p) return null;
    if (!(nowMs() - (Number(p.at) || 0) < TTL_MS)) { delete state.pending.devplan; return { expired: true }; }
    return p;
  }

  /** A draft applied to the player's plan as it is now → { player, was, plan, wrote } or a refusal. */
  async function check(draft) {
    const player = await readPlayer(draft.playerId);
    if (!player) return fail('not_found', { instruction: 'No such player: find him with search and use his id.' });
    const stage = stageOfPlayer(player);
    if (stage !== 'represented') {
      return fail('not_represented', { player: { id: player.id, name: playerName(player) }, stage,
        instruction: 'A development plan is only for a player the agency represents; this one is a candidate in the pipeline. Say so in one line.' });
    }
    const was = cleanPlan(player.devPlan);
    try {
      const r = applyPlanChange(was, draft, { today: today(), by: BY, now: new Date(nowMs()).toISOString() });
      return { ok: true, player, was, plan: r.plan, wrote: r.wrote };
    } catch (e) {
      if (!(e instanceof PlanError) && e.name !== 'PlanError') throw e;
      return fail(e.code, { field: e.detail || undefined, instruction: `Nothing is armed. ${REFUSAL[e.code] || 'Fix the draft and call devplan_review again with the whole draft.'}` });
    }
  }

  async function get({ playerId, due = false } = {}) {
    team();
    const day = today();
    if (playerId) {
      const p = await readPlayer(playerId);
      if (!p) return fail('not_found');
      const plan = cleanPlan(p.devPlan);
      const represented = stageOfPlayer(p) === 'represented';
      if (!plan) return { player: { id: p.id, name: playerName(p) }, represented, plan: null, link: link(p.id),
        note: represented ? 'He has no development plan yet. One is made with devplan_review.' : 'Development plans are for represented players only.' };
      const fromDay = plan.lastReviewAt || israelDate(new Date(Math.max(Date.parse(plan.createdAt) || 0, nowMs() - RECORD_DAYS * 24 * HOUR)));
      return { player: { id: p.id, name: playerName(p) }, represented, plan: viewOf(plan), summary: summaryOf(plan, day), notes: notesOf(plan),
        matchesSinceReview: await recordSince(p.id, fromDay), link: link(p.id) };
    }
    const snap = await db.collection('players').get();
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => live(p) && stageOfPlayer(p) === 'represented' && cleanPlan(p.devPlan))
      .map((p) => {
        const plan = cleanPlan(p.devPlan);
        const s = summaryOf(plan, day);
        return { playerId: p.id, name: playerName(p), status: plan.status, nextReview: plan.nextReview, ...s, link: link(p.id) };
      })
      .filter((r) => !due || r.reviewDue || r.overdueGoals.length > 0)
      .sort((a, b) => (a.daysToReview ?? Infinity) - (b.daysToReview ?? Infinity) || a.name.localeCompare(b.name));
    return { today: day, count: rows.length, plans: rows.slice(0, LIST_MAX), ...(due && !rows.length ? { note: 'No plan needs a review today.' } : {}) };
  }

  async function review({ draft } = {}) {
    need();
    if (!draft) {
      const p = pendingPlan();
      if (!p) return { pending: false };
      if (p.expired) return { pending: false, expired: true };
      const r = await check(p.draft);
      return { pending: true, armedThisMessage: p.armedInTurn === turnId, ...(r.ok ? { plan: viewOf(r.plan), changes: r.wrote } : { code: r.code }) };
    }
    const d = pickDraft(draft);
    const r = await check(d);
    if (!r.ok) return r;
    state.pending.devplan = { draft: d, armedInTurn: turnId, at: nowMs(), base: (r.was && r.was.updatedAt) || null };
    return {
      ok: true, armed: true, player: { id: r.player.id, name: playerName(r.player) }, creates: !r.was,
      plan: viewOf(r.plan), changes: r.wrote, summary: summaryOf(r.plan, today()),
      instruction: 'Show the plan briefly in the writer\'s language: each goal with its area, measure and date, the review rhythm, and what changes; say where a goal came from when it is not his own words. Then ask. Only after his yes in a LATER message: devplan_save. A change → devplan_review again with the whole draft; "no" → devplan_save cancel=true.',
    };
  }

  async function save({ cancel = false } = {}) {
    need();
    const p = pendingPlan();
    if (!p) throw new Error('no development plan draft is waiting');
    if (p.expired) throw new Error('the development plan draft waited more than 24 hours and was dropped; nothing was written');
    if (p.armedInTurn === turnId) throw new Error('the development plan draft was made in this same message: show it and save it only after the writer says yes in a later message');
    if (cancel === true) { delete state.pending.devplan; return { saved: false, dropped: true }; }
    const r = await check(p.draft);
    if (!r.ok) throw new Error(`the draft no longer fits (${r.code}). Nothing was written; show it again with devplan_review.`);
    if (((r.was && r.was.updatedAt) || null) !== (p.base || null)) {
      delete state.pending.devplan;
      throw new Error('the plan was changed by someone else since the draft was shown. Nothing was written; read it again with devplan_get and show a new draft with devplan_review.');
    }
    const ref = db.collection('players').doc(r.player.id);
    const s = stamp();
    await ref.update({ devPlan: r.plan, updatedAt: s, lastEditedAt: s, lastEditedBy: me, lastEditedByName: byName });
    await ctx.audit({ action: 'update', collection: 'players', docId: r.player.id, before: { devPlan: r.player.devPlan === undefined ? null : r.player.devPlan }, after: { devPlan: r.plan } }, `devplan_${turnId}`);
    delete state.pending.devplan;
    state.changed = true;
    return { saved: true, player: { id: r.player.id, name: playerName(r.player) }, changes: r.wrote, nextReview: r.plan.nextReview, summary: summaryOf(r.plan, today()), link: link(r.player.id),
      instruction: 'Say in one line what was saved and that it is on the player\'s page. "Undo"/"בטלי" takes it back with undo_last.' };
  }

  return { devplan_get: get, devplan_review: review, devplan_save: save };
}

// ── the prompt ───────────────────────────────────────────────────────────────

/** The prompt lines of this package ('' while hidden, and for the player's own Golda). */
function section(role, channel = 'whatsapp', { ready = on() } = {}) {
  if (!ready || role === 'player') return '';
  const where = channel === 'app' ? 'on the player\'s page here in the app' : 'on the player\'s page in the app';
  const read = `- Development plans: a represented player may have one plan (up to ${PLAN_LIMITS.goals} goals in five areas: physical, technical, tactical, mental, career; each with a measure, a target date, a status and progress in steps of 25%; dated notes; a review every ${PLAN_LIMITS.defaultReviewDays} days unless set otherwise). It shows ${where}. "Which plans need a review?" → devplan_get due=true; one player's plan → devplan_get with his id. A candidate in the pipeline has no plan.`;
  if (!can(role, 'edit')) return `${read}\n- You read plans only: a viewer cannot change one. Say so in one line when asked to change a plan, and change nothing.`;
  return [
    read,
    '- Building or changing a plan: goals come only from what the writer said or from records you can cite (his monthly reports, his match minutes from devplan_get, call notes), and you say which. Each goal has an area, a measure and a target date when the writer gave them; when one is missing, ask once, then go on without it. Build the whole draft and call devplan_review: it writes nothing. Show the plan as it will be and ask; only after his yes in a LATER message call devplan_save. A change → devplan_review again with the whole draft; "no" → devplan_save cancel=true; "undo" → undo_last.',
    '- A review ("let\'s review Yossi"): devplan_get with his id, go over each goal with the record since the last review (minutes, full matches), propose the status and progress of each, one short note, and markReviewed=true, in ONE draft; then the same yes rule.',
    '- No money in a plan: never an amount in a goal, a measure or a note (a career goal says "a move to a first-division club", not a salary). A refusal code is said plainly in one line, and you offer the goal without the sum.',
  ].join('\n');
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, PLAN_READY,
  _internal: { flags, DEFS, READ_ON, ACTIONS_ON, TTL_MS, pickDraft, viewOf } };
