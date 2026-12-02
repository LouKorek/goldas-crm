// Golda's projects (wave 3, package A): a plan over days for one player
// (plan 3.3). buildPlan makes the draft project_plan shows, validateDraft
// checks it before anything is written, applyUpdate moves an open project
// when the writer says something changed. Pure, no I/O: the server
// (lib/golda-projects.js) reads the CRM and writes, the daily follow-up
// (engines/projectProgress, package B) derives what moved on its own.
//
// Times are ISO strings (createdAt, expiresAt, lastChangeAt, a stage's doneAt,
// a log line's at), so both engines compare them without Firestore types.
// No money is kept in a project: a text that carries an amount, a currency,
// a commission, a fee or a salary is refused (hasMoney).
import {
  CLUB_SEARCH_STAGES, PROJECT_CLUB_STATUSES, PROJECT_STAGE_STATUSES, PROJECT_STATUSES, PROJECT_KINDS,
  type Project, type ProjectDraft, type ProjectClub, type ProjectStage, type ProjectLogEntry,
  type ClubStatusChange, type StageChange, type NoteChange, type StatusChange,
} from '../schemas.js';
import { clubKey } from '../clubs.js';

// The plan's defaults (plan 10), one name each.
const ACTIVE_PER_WRITER = 3;
const ACTIVE_AGENCY = 6;
const CLUBS_MAX = 12;
const CUSTOM_STAGES_MIN = 2;
const CUSTOM_STAGES_MAX = 6;
const LIFETIME_DAYS = 45;
const MODEL_CALLS_MAX = 3;
const USD_MAX = 1.5;
const FOLLOW_TASKS_PER_DAY = 3;
const FOLLOW_AFTER_DAYS = 4;
const QUIET_NOTE_DAYS = 7;

export const PROJECT_LIMITS = {
  activePerWriter: ACTIVE_PER_WRITER, activeAgency: ACTIVE_AGENCY, clubs: CLUBS_MAX,
  customStages: [CUSTOM_STAGES_MIN, CUSTOM_STAGES_MAX] as [number, number], lifetimeDays: LIFETIME_DAYS,
  modelCalls: MODEL_CALLS_MAX, usd: USD_MAX, followTasksPerDay: FOLLOW_TASKS_PER_DAY,
  followAfterDays: FOLLOW_AFTER_DAYS, quietNoteDays: QUIET_NOTE_DAYS,
};
/** A club search asks for the overnight web pass only when the CRM gives fewer clubs than this. */
export const WEB_PASS_BELOW = 5;
/** "continue" on a paused project adds this many days (plan 10). */
export const EXTEND_DAYS = 30;

const LOG_MAX = 50;
const TITLE_MAX = 120;
const TEXT_MAX = 500;
const ID_MAX = 80;
const WHY_MAX = 200;
const URL_MAX = 300;
const DAY_MS = 86_400_000;

type ClubStatus = typeof PROJECT_CLUB_STATUSES[number];
type StageStatus = typeof PROJECT_STAGE_STATUSES[number];
type ProjectStatus = typeof PROJECT_STATUSES[number];
type StageKey = typeof CLUB_SEARCH_STAGES[number];

/**
 * The English fallback titles of a club search's stages. Labels, not prose:
 * the app shows its own translated label by key, Golda says them in the writer's language.
 */
export const CLUB_SEARCH_STAGE_TITLES: Record<StageKey, string> = {
  clubs: 'Suitable clubs', contacts: 'Contacts', outreach: 'Outreach drafts', followup: 'Follow-up and reminders',
};

/**
 * The club statuses that have passed each club-search stage. A declined club
 * gave its answer, so it has passed them all; a dropped club is off the list.
 */
const ANSWERED: readonly ClubStatus[] = ['replied', 'interested', 'declined', 'dropped'];
const PASSED: Record<StageKey, readonly ClubStatus[]> = {
  clubs: ['contact_found', 'drafted', 'contacted', ...ANSWERED],
  contacts: ['contact_found', 'drafted', 'contacted', ...ANSWERED],
  outreach: ['contacted', ...ANSWERED],
  followup: ANSWERED,
};
/** The order a club moves in; the answers share the last step. */
const LADDER: readonly (readonly ClubStatus[])[] = [['candidate'], ['contact_found'], ['drafted'], ['contacted'], ['replied'], ['interested', 'declined', 'dropped']];
const stepOf = (s: ClubStatus): number => LADDER.findIndex((step) => step.includes(s));
const CLOSED_CLUB: readonly ClubStatus[] = ['declined', 'dropped'];
const CLOSED_PROJECT: readonly ProjectStatus[] = ['done', 'cancelled'];

/** A refused change, with a code the server returns and the model phrases. */
export class ProjectError extends Error {
  code: string;
  constructor(code: string, message?: string) { super(message || code); this.code = code; this.name = 'ProjectError'; }
}

// Money in a text, in English or Hebrew. JS \b is ASCII-only, so the Hebrew words go without it.
// A currency sign next to a number: matches "€300k" and "300₪", rejects "trial in March".
// https://regex101.com/?flavor=javascript&regex=%5B%E2%82%AA%E2%82%AC%24%C2%A3%5D%5Cs%3F%5Cd%7C%5Cd%5Cs%3F%5B%E2%82%AA%E2%82%AC%24%C2%A3%5D&testString=%E2%82%AC300k%0A300%E2%82%AA%0Atrial%20in%20March
const MONEY_SIGN = /[₪€$£]\s?\d|\d\s?[₪€$£]/;
// A number with a currency word: matches "300k euros", "50 אלף שקל", "2000 usd"; rejects "3 clubs in Europe".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5Cd%5B%5Cd%2C.%5D*%5Cs%3F(%3F%3Ak%7Cm%7C%D7%90%D7%9C%D7%A3%7C%D7%9E%D7%99%D7%9C%D7%99%D7%95%D7%9F)%3F%5Cs%3F(%3F%3Aeur%7Ceuros%3F%7Cusd%7Cdollars%3F%7Cils%7Cnis%7Cshekels%3F%7C%D7%A9%D7%A7%D7%9C%7C%D7%A9%D7%A7%D7%9C%D7%99%D7%9D%7C%D7%99%D7%95%D7%A8%D7%95%7C%D7%93%D7%95%D7%9C%D7%A8)(%3F!%5Ba-z%5D)&testString=300k%20euros%0A2000%20usd%0A3%20clubs%20in%20Europe
const MONEY_WORD = /\d[\d,.]*\s?(?:k|m|אלף|מיליון)?\s?(?:eur|euros?|usd|dollars?|ils|nis|shekels?|ש"ח|ש״ח|שח|שקל|שקלים|יורו|דולר|דולרים)(?![a-z])/i;
// The agency's money by name: matches "commission", "agent fee", "salary", "עמלה", "משכורת"; rejects "feedback" and "contact".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5Cbcommission%7C%5Cbfees%3F%5Cb%7C%5Csalar(%3F%3Ay%7Cies)%5Cb%7C%D7%A2%D7%9E%D7%9C%D7%94%7C%D7%A2%D7%9E%D7%9C%D7%AA%7C%D7%9E%D7%A9%D7%9B%D7%95%D7%A8%D7%AA&testString=commission%0Aagent%20fee%0Afeedback
const MONEY_NAME = /\bcommission|\bfees?\b|\bsalar(?:y|ies)\b|עמלה|עמלת|משכורת/i;
const MONEY = [MONEY_SIGN, MONEY_WORD, MONEY_NAME];

/** True when a text speaks of money (an amount, a currency, a commission, a fee or a salary). */
export function hasMoney(text: unknown): boolean {
  const s = String(text ?? '');
  return MONEY.some((re) => re.test(s));
}

// Runs of white space: matches "a  \n b" (folded to "a b"), rejects nothing a single space would not be.
// https://regex101.com/?flavor=javascript&flags=g&regex=%5Cs%2B&testString=a%20%20%0A%20b
const SPACES = /\s+/g;
const clean = (v: unknown, max = TEXT_MAX) => String(v ?? '').replace(SPACES, ' ').trim().slice(0, max);
const sameClub = (a: { name?: string; clubId?: string }, b: { name?: string; clubId?: string }) =>
  (!!a.clubId && !!b.clubId && a.clubId === b.clubId) || (!!clubKey(a.name) && clubKey(a.name) === clubKey(b.name));
const iso = (now: Date | string | number) => new Date(now).toISOString();
/** Is this time (ISO text as projects keep it, or a Date) at or before now? Unreadable or empty: no. */
const isPast = (when: unknown, now: Date | string | number): boolean => {
  const ms = when instanceof Date ? when.getTime() : typeof when === 'string' && when ? Date.parse(when) : NaN;
  return Number.isFinite(ms) && ms <= new Date(now).getTime();
};
const addDays = (now: Date | string | number, days: number) => new Date(new Date(now).getTime() + days * DAY_MS).toISOString();

export interface PlanClubInput {
  name: string; clubId?: string; country?: string; why?: string; contactId?: string;
  source?: 'crm' | 'web'; sourceUrl?: string;
}
export interface PlanInput {
  kind: typeof PROJECT_KINDS[number];
  player?: { id?: string; name?: string } | null;
  target?: { country?: string; league?: string; notes?: string };
  crmClubs?: PlanClubInput[];
  customStages?: string[];
  owner?: string;
  title?: string;
}

/** A project's stage list: the four of a club search, or the writer's own 2-6. */
function stagesFor(kind: PlanInput['kind'], customStages: string[] = []): ProjectStage[] {
  const status = (i: number): StageStatus => (i === 0 ? 'doing' : 'todo');
  if (kind === 'club_search') return CLUB_SEARCH_STAGES.map((key, i) => ({ key, title: CLUB_SEARCH_STAGE_TITLES[key], status: status(i), doneAt: null }));
  return customStages.map((t, i) => ({ key: `s${i + 1}`, title: clean(t, TITLE_MAX), status: status(i), doneAt: null }));
}

/** One club of a plan, as kept on the project. */
const planClub = (c: PlanClubInput, country: string): ProjectClub => ({
  name: clean(c.name, TITLE_MAX), clubId: clean(c.clubId, ID_MAX), country: clean(c.country || country, ID_MAX),
  source: c.source || 'crm', sourceUrl: clean(c.sourceUrl, URL_MAX), why: clean(c.why, WHY_MAX),
  status: c.contactId ? 'contact_found' : 'candidate', contactId: clean(c.contactId, ID_MAX), lastTouchAt: null, taskId: '',
});

/**
 * The draft of a new project. CRM clubs come first (in the order given, which
 * the server sets: open requirements, then clubs with a contact), web clubs
 * after them; a club named twice is kept once; at most PROJECT_LIMITS.clubs.
 * A club whose contact is already known starts at contact_found.
 */
export function buildPlan(input: PlanInput, now: Date | string | number = new Date()): ProjectDraft {
  const kind = input.kind;
  const player = input.player || {};
  const target = { country: clean(input.target?.country, ID_MAX), league: clean(input.target?.league, ID_MAX), notes: clean(input.target?.notes) };
  const given = (input.crmClubs || []).filter((c) => c && clean(c.name));
  const ordered = [...given.filter((c) => (c.source || 'crm') === 'crm'), ...given.filter((c) => c.source === 'web')];
  const clubs = ordered
    .map((c) => planClub(c, target.country))
    .reduce<ProjectClub[]>((kept, c) => (kept.some((x) => sameClub(x, c)) ? kept : [...kept, c]), [])
    .slice(0, CLUBS_MAX);
  const name = clean(player.name, ID_MAX);
  const owner = clean(input.owner, WHY_MAX);
  const title = clean(input.title, TITLE_MAX) || [name, target.country].filter(Boolean).join(' · ') || 'Project';
  return {
    kind, title, owner, status: 'active',
    playerId: clean(player.id, ID_MAX), playerName: name, target,
    stages: stagesFor(kind, input.customStages),
    clubs: kind === 'club_search' ? clubs : [],
    log: [{ at: iso(now), by: owner, text: 'planned' }],
    budget: { modelCalls: 0, usd: 0, webPasses: 0 },
    web: { state: 'none', attempts: 0 },
  } as ProjectDraft;
}

/** True when a club search should ask for the overnight web pass. */
export const needsWebPass = (draft: { kind?: string; clubs?: unknown[] }): boolean =>
  draft.kind === 'club_search' && (draft.clubs || []).length < WEB_PASS_BELOW;

/** The problems of a club search's own fields. */
function clubSearchProblems(d: Partial<ProjectDraft>, stages: ProjectStage[]): string[] {
  return [
    !clean(d.playerId) && 'player',
    !clean(d.target?.country) && 'country',
    stages.map((s) => s.key).join() !== CLUB_SEARCH_STAGES.join() && 'stages',
  ].filter((x): x is string => Boolean(x));
}

/** The problems of a custom project's own fields. */
function customProblems(stages: ProjectStage[], clubs: ProjectClub[]): string[] {
  return [
    (stages.length < CUSTOM_STAGES_MIN || stages.length > CUSTOM_STAGES_MAX) && 'stage_count',
    stages.some((s) => !clean(s.title)) && 'stage_title',
    clubs.length > 0 && 'clubs',
  ].filter((x): x is string => Boolean(x));
}

/** The checks before a draft is shown or written; problems are codes. */
export function validateDraft(draft: Partial<ProjectDraft> | null | undefined): { ok: true } | { ok: false; problems: string[] } {
  const d = (draft || {}) as Partial<ProjectDraft>;
  const stages = Array.isArray(d.stages) ? d.stages : [];
  const clubs = Array.isArray(d.clubs) ? d.clubs : [];
  const keys = stages.map((s) => s.key);
  const texts = [d.title, d.target?.notes, d.target?.league, ...stages.map((s) => s.title), ...clubs.map((c) => c.why), ...(d.log || []).map((l) => l.text)];
  const problems = [
    !PROJECT_KINDS.includes(d.kind as typeof PROJECT_KINDS[number]) && 'kind',
    !clean(d.title) && 'title',
    !clean(d.owner) && 'owner',
    !PROJECT_STATUSES.includes(d.status as ProjectStatus) && 'status',
    ...(d.kind === 'club_search' ? clubSearchProblems(d, stages) : []),
    ...(d.kind === 'custom' ? customProblems(stages, clubs) : []),
    keys.some((k, i) => !k || keys.indexOf(k) !== i) && 'stage_keys',
    clubs.length > CLUBS_MAX && 'club_cap',
    clubs.some((c, i) => clubs.findIndex((x) => sameClub(x, c)) !== i) && 'club_twice',
    clubs.some((c) => !PROJECT_CLUB_STATUSES.includes(c.status)) && 'club_status',
    texts.some(hasMoney) && 'money',
  ].filter((x): x is string => Boolean(x));
  return problems.length ? { ok: false, problems: [...new Set(problems)] } : { ok: true };
}

/** The fields of a project as opened from its draft (project_open). */
export function openProject(draft: ProjectDraft, { createdBy, now = new Date() }: { createdBy: string; now?: Date | string | number }): Project {
  const at = iso(now);
  return {
    ...draft, status: 'active', createdAt: at, createdBy, lastChangeAt: at, lastQuietNoteAt: null,
    expiresAt: addDays(now, LIFETIME_DAYS), reported: null, deletedAt: null,
    log: [...(draft.log || []), { at, by: createdBy, text: 'opened' }].slice(-LOG_MAX),
    web: needsWebPass(draft) ? { state: 'queued', attempts: 0, queuedAt: at } : { state: 'none', attempts: 0 },
  } as Project;
}

/** May a club move from one status to another? Back, or out of an answer, only with reopen. */
export function canMoveClub(from: ClubStatus, to: ClubStatus, reopen = false): boolean {
  if (from === to || reopen) return true;
  if (CLOSED_CLUB.includes(from)) return false;
  return stepOf(to) >= stepOf(from);
}

/** May a project's status change? A done or cancelled project reopens only with reopen. */
export function canMoveProject(from: ProjectStatus, to: ProjectStatus, reopen = false): boolean {
  return from === to || reopen || !CLOSED_PROJECT.includes(from);
}

/**
 * Has a club-search stage been passed by the clubs, on their own? The one rule
 * for both engines: the writer's update here (applyUpdate) and the daily
 * follow-up (engines/projectProgress). A stage is passed once every club still
 * on the list (dropped ones aside) has reached a status that passed it; an
 * answer (replied, interested, declined) passes every stage, the follow-up
 * included. No club on the list passes nothing; a custom stage moves by its task.
 */
export function stagePassedByClubs(key: string, clubs: readonly { status?: string }[] | null | undefined): boolean {
  const passing = PASSED[key as StageKey];
  if (!passing) return false;
  const live = (clubs || []).filter((c) => c && c.status !== 'dropped');
  return live.length > 0 && live.every((c) => passing.includes(c.status as ClubStatus));
}

/** The first stage not done is 'doing', the rest wait; done stages stay done. */
function markDoing(stages: ProjectStage[]): ProjectStage[] {
  const first = stages.findIndex((s) => s.status !== 'done');
  return stages.map((s, i) => {
    if (s.status === 'done') return s;
    if (i === first) return { ...s, status: 'doing' as StageStatus };
    return s.status === 'doing' ? { ...s, status: 'todo' as StageStatus } : s;
  });
}

/**
 * Club-search stages done by themselves: a stage is done once every club still
 * on the list (dropped ones aside) has passed it. A done stage stays done; the
 * first stage not done is 'doing'. Custom stages move by their tasks (package B).
 */
export function advanceStages(project: Pick<Project, 'kind' | 'stages' | 'clubs'>, now: Date | string | number = new Date()): ProjectStage[] {
  const passed = (key: string) => project.kind === 'club_search' && stagePassedByClubs(key, project.clubs);
  const stages = (project.stages || []).map((s) => (s.status !== 'done' && passed(s.key) ? { ...s, status: 'done' as StageStatus, doneAt: iso(now) } : { ...s }));
  return markDoing(stages);
}

/** A club change from the writer; reopen lets a club go back, the other fields describe a new club. */
export type ClubChange = ClubStatusChange & { reopen?: boolean; clubId?: string; country?: string; source?: 'crm' | 'web'; sourceUrl?: string; why?: string };
/**
 * A status change; extendDays gives a paused project more days when it goes on.
 * A project the daily follow-up paused at the end of its life (pausedReason
 * 'expired', or expiresAt already past) gets EXTEND_DAYS when it goes on even
 * without extendDays, so "continue" never wakes a project that pauses again the next morning.
 */
export type ProjectStatusChange = StatusChange & { reopen?: boolean; extendDays?: number };
export type ProjectUpdate = ClubChange | StageChange | NoteChange | ProjectStatusChange;

const logLine = (project: Project, at: string, by: string | undefined, text: string): ProjectLogEntry[] =>
  [...(project.log || []), { at, by: clean(by, WHY_MAX), text: clean(text) }].slice(-LOG_MAX);

function noteChange(project: Project, c: NoteChange, at: string): Partial<Project> {
  const text = clean(c.text);
  if (!text) throw new ProjectError('empty');
  if (hasMoney(text)) throw new ProjectError('money');
  return { log: logLine(project, at, c.by, text) };
}

function clubChange(project: Project, c: ClubChange, now: Date | string | number, at: string): Partial<Project> {
  if (!PROJECT_CLUB_STATUSES.includes(c.status)) throw new ProjectError('bad_status');
  if (hasMoney(c.note) || hasMoney(c.why)) throw new ProjectError('money');
  if (project.kind !== 'club_search') throw new ProjectError('not_club_search');
  const name = clean(c.club, TITLE_MAX);
  if (!name) throw new ProjectError('empty');
  const clubs = project.clubs || [];
  const found = clubs.find((x) => sameClub(x, { name, clubId: c.clubId }));
  if (!found && clubs.length >= CLUBS_MAX) throw new ProjectError('club_cap');
  const was: ProjectClub = found || planClub({ name, clubId: c.clubId, country: c.country, source: c.source, sourceUrl: c.sourceUrl, why: c.why }, project.target?.country || '');
  const from = found ? was.status : 'candidate';
  if (!canMoveClub(from, c.status, c.reopen)) throw new ProjectError('backwards', `${was.name}: ${from} → ${c.status}`);
  const row: ProjectClub = {
    ...was, status: c.status,
    contactId: c.contactId ? clean(c.contactId, ID_MAX) : was.contactId,
    taskId: c.taskId ? clean(c.taskId, ID_MAX) : was.taskId,
    lastTouchAt: c.status === 'contacted' && from !== 'contacted' ? at : was.lastTouchAt,
  };
  const next = found ? clubs.map((x) => (x === found ? row : x)) : [...clubs, row];
  const moved = from === c.status ? c.status : `${from} → ${c.status}`;
  return {
    clubs: next,
    stages: advanceStages({ ...project, clubs: next }, now),
    log: logLine(project, at, c.by, `club ${row.name}: ${moved}${c.note ? ` · ${clean(c.note, URL_MAX)}` : ''}`),
  };
}

function stageChange(project: Project, c: StageChange, now: Date | string | number, at: string): Partial<Project> {
  if (!PROJECT_STAGE_STATUSES.includes(c.status)) throw new ProjectError('bad_status');
  const stages = project.stages || [];
  if (!stages.some((s) => s.key === c.key)) throw new ProjectError('not_found', `stage ${c.key}`);
  const set = stages.map((s) => {
    if (s.key === c.key) return { ...s, status: c.status, doneAt: c.status === 'done' ? (s.doneAt || at) : null };
    return c.status === 'doing' && s.status === 'doing' ? { ...s, status: 'todo' as StageStatus } : s;
  });
  return {
    stages: c.status === 'doing' ? set : advanceStages({ ...project, stages: set }, now),
    log: logLine(project, at, c.by, `stage ${c.key}: ${c.status}`),
  };
}

function statusChange(project: Project, c: ProjectStatusChange, now: Date | string | number, at: string): Partial<Project> {
  if (!PROJECT_STATUSES.includes(c.status)) throw new ProjectError('bad_status');
  if (!canMoveProject(project.status, c.status, c.reopen)) throw new ProjectError('closed');
  // Going on after a pause: the plan's "continue" adds up to 30 days from today;
  // after the lifetime ran out it always does, and the pause's reason is cleared.
  const goesOn = c.status === 'active' && project.status !== 'active';
  const extra = project as Project & { pausedReason?: unknown };
  const ran = extra.pausedReason === 'expired' || isPast(project.expiresAt, now);
  const days = c.status === 'active' && c.extendDays ? Math.min(c.extendDays, EXTEND_DAYS) : goesOn && ran ? EXTEND_DAYS : 0;
  const extend = days ? { expiresAt: addDays(now, days) } : {};
  const cleared = goesOn ? { pausedReason: null, pausedAt: null } : {};
  return { status: c.status, ...extend, ...cleared, log: logLine(project, at, c.by, `status: ${project.status} → ${c.status}`) } as Partial<Project>;
}

/**
 * One change to an open project, returned as a new project (the input is not
 * touched). A club not on the list is added (up to the cap); a stage or a
 * status moves as asked; every change leaves a log line. Refusals throw a
 * ProjectError: empty, not_found, club_cap, backwards, closed, money, bad_status,
 * not_club_search, bad_change.
 */
export function applyUpdate(project: Project, change: ProjectUpdate, now: Date | string | number = new Date()): Project {
  const at = iso(now);
  const byType: Record<string, () => Partial<Project>> = {
    note: () => noteChange(project, change as NoteChange, at),
    club: () => clubChange(project, change as ClubChange, now, at),
    stage: () => stageChange(project, change as StageChange, now, at),
    status: () => statusChange(project, change as ProjectStatusChange, now, at),
  };
  const run = byType[change && change.type];
  if (!run) throw new ProjectError('bad_change');
  return { ...project, ...run(), lastChangeAt: at };
}
