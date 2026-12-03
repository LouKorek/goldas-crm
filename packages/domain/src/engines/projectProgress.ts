// The daily follow-up of Golda's projects (wave 3, package B; plan 3.3 and 5).
// Pure, no I/O, no model: lib/golda-project-run.js loads a project and the
// records around it, runs projectProgress, writes what it returns, and hands
// reportLines' facts to the morning briefing.
//
// projectProgress(project, world, now) → { next, changes, followUps, expired, hash }
//   What the CRM already shows about the project's clubs, moved onto the
//   project, forward only (a club never goes back by itself, and a club the
//   writer declined or dropped is never touched):
//     a contact at the club (the club's contactId, the same clubId, or the
//       same club name by clubKey)                         → contact_found
//     a touch on that contact for this player, after the
//       project opened                                     → contacted (+ lastTouchAt)
//     a live deal for this player and this club (any stage
//       but "Not Contacted" and "Not Relevant")            → interested
//     the club's task done                                 → the step is done
//                                                            (taskId cleared, a new follow-up may come)
//     a project task with a stageKey done                  → that stage done
//     club search: a stage is done once every club still on the list
//       (dropped aside) passed it, by the one rule of engines/projects
//       (stagePassedByClubs): an answer (replied, interested, declined) passes
//       every stage, the follow-up included; the first stage not done becomes 'doing'
//     contacted, and nothing new for FOLLOW_LIMITS.followAfterDays days and no
//       open task for the club                             → a follow-up (at most
//       followTasksPerDay a project a day, longest waits first)
//     past expiresAt                                       → paused, expired: true
//   hash: one value for what the briefing reports on (status, web pass, clubs
//   and their state, stages), so "nothing changed" is a string comparison.
//
// reportFacts(project, changes, now) → { moved, waiting, quiet } (facts) and
// reportLines(...) (the same as short English lines)
//   Facts, not prose: short lines the briefing model puts in the writer's
//   language. moved = what changed since the last report (project.reported.snap)
//   and in this run; waiting = what needs the writer (drafts to send, answers to
//   log, follow-ups opened, a paused project). Nothing at all when nothing moved,
//   unless the weekly "nothing moved" note is due (quiet: true).
import { touchesOf, CLUB_SEARCH_STAGES, PROJECT_CLUB_STATUSES, PROJECT_STAGE_STATUSES } from '../schemas.js';
import { israelDate } from './dates.js';
import { clubKey } from '../clubs.js';
import { isClubContact } from '../contacts.js';
import { PROJECT_LIMITS, EXTEND_DAYS, stagePassedByClubs } from './projects.js';

// The numbers of PROJECT_LIMITS (engines/projects.ts) this engine needs: one
// source for the writer's tools and the daily follow-up.
const FOLLOW_TASKS_PER_DAY = PROJECT_LIMITS.followTasksPerDay;
const FOLLOW_AFTER_DAYS = PROJECT_LIMITS.followAfterDays;
const QUIET_NOTE_DAYS = PROJECT_LIMITS.quietNoteDays;
const LIFETIME_DAYS = PROJECT_LIMITS.lifetimeDays;
export const FOLLOW_LIMITS = {
  followTasksPerDay: FOLLOW_TASKS_PER_DAY,
  followAfterDays: FOLLOW_AFTER_DAYS,
  quietNoteDays: QUIET_NOTE_DAYS,
  lifetimeDays: LIFETIME_DAYS,
  extendDays: EXTEND_DAYS,
} as const;
const LINES_MAX = 8;
const LINE_MAX = 200;
const LOG_MAX = 50;
const DAY_MS = 86400000;
const MS_PER_S = 1000;
const NS_PER_MS = 1e6;
const DATE_LEN = 10;
const AUTO = 'golda-auto';
const FOLLOW_KIND = 'project_followup';

type ClubStatus = typeof PROJECT_CLUB_STATUSES[number];
type StageStatus = typeof PROJECT_STAGE_STATUSES[number];

// The records as Firestore gives them: every field optional, read defensively.
export interface ClubRec { name?: string; clubId?: string; source?: string; status?: string; contactId?: string; lastTouchAt?: string | null; taskId?: string; statusAt?: string; lastTaskDoneAt?: string; followUpAt?: string; [k: string]: unknown }
export interface StageRec { key?: string; title?: string; status?: string; doneAt?: string | null; [k: string]: unknown }
export interface LogRec { at?: string; by?: string; text?: string; [k: string]: unknown }
export interface TaskRec { id?: string; projectId?: string; projectClub?: string; stageKey?: string; done?: boolean; doneAt?: unknown; auto?: string; followDay?: string; deletedAt?: unknown; [k: string]: unknown }
export interface ContactRec { id?: string; clubId?: string; clubName?: string; touches?: unknown; deletedAt?: unknown; [k: string]: unknown }
export interface DealRec { playerId?: string; clubId?: string; clubName?: string; club?: string; stage?: string; deletedAt?: unknown; [k: string]: unknown }
/** What the last report saw (project.reported.snap): enough to say what moved since. */
export interface ProjectSnapshot { st: string; w: string; clubs: { n: string; s: string; src: string }[]; stages: { k: string; s: string }[] }
export interface ProjectRec {
  id?: string; kind?: string; status?: string; owner?: string; playerId?: string; playerName?: string;
  clubs?: ClubRec[]; stages?: StageRec[]; log?: LogRec[]; web?: { state?: string; [k: string]: unknown } | null;
  reported?: { hash?: string; at?: unknown; snap?: ProjectSnapshot; [k: string]: unknown } | null;
  createdAt?: unknown; expiresAt?: unknown; lastChangeAt?: unknown; lastQuietNoteAt?: unknown; deletedAt?: unknown;
  [k: string]: unknown;
}

export type Change =
  | { type: 'club'; club: string; from: ClubStatus; to: ClubStatus; why: 'contact' | 'touch' | 'deal' }
  | { type: 'touch'; club: string; at: string; channel: string }
  | { type: 'task_done'; club?: string; stage?: string; taskId: string }
  | { type: 'stage'; key: string; title: string; from: StageStatus; to: StageStatus }
  | { type: 'followup'; club: string; days: number }
  | { type: 'expired'; days: number };

/** A follow-up task to open (lib/golda-project-run.js writes it as a task, actor golda-auto). */
export interface FollowUp {
  projectId: string;
  owner: string;
  playerId: string;
  playerName: string;
  club: string;
  clubId: string;
  contactId: string;
  dueDate: string;           // today, Israel calendar
  days: number;              // days with nothing new
}

export interface ProgressWorld { contacts?: ContactRec[]; tasks?: TaskRec[]; deals?: DealRec[] }
export interface ProgressResult { next: ProjectRec; changes: Change[]; followUps: FollowUp[]; expired: boolean; hash: string }
export interface ReportLines { moved: string[]; waiting: string[]; quiet: boolean }

// How far a club got: its place on this ladder. Declined and dropped are off the ladder (-1).
const LADDER: readonly ClubStatus[] = ['candidate', 'contact_found', 'drafted', 'contacted', 'replied', 'interested'];
const CLOSED = new Set<string>(['declined', 'dropped']);
const RANK = Object.fromEntries(PROJECT_CLUB_STATUSES.map((s) => [s, LADDER.indexOf(s)])) as Record<ClubStatus, number>;
const NO_INTEREST_STAGES = new Set(['Not Contacted', 'Not Relevant']);

/** Milliseconds of a time as the records keep it (ISO text, Date, Firestore Timestamp, number); NaN when unreadable. */
export function toMs(v: unknown): number {
  if (v == null || v === '') return NaN;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string') return Date.parse(v);
  if (typeof v === 'object') {
    const o = v as { toMillis?: () => number; seconds?: number; _seconds?: number; nanoseconds?: number; _nanoseconds?: number };
    if (typeof o.toMillis === 'function') return Number(o.toMillis());
    const s = o.seconds ?? o._seconds;
    if (typeof s === 'number') return s * MS_PER_S + Math.floor(Number(o.nanoseconds ?? o._nanoseconds ?? 0) / NS_PER_MS);
  }
  return NaN;
}
const nowMsOf = (now: unknown): number => { const m = toMs(now); return Number.isFinite(m) ? m : Date.now(); };
const iso = (ms: number): string => new Date(ms).toISOString();
const isoOr = (v: unknown, fallback: string): string => (Number.isFinite(toMs(v)) ? iso(toMs(v)) : fallback);
const live = <T extends { deletedAt?: unknown }>(rows: T[] | undefined): T[] => (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === 'object' && !r.deletedAt);
const keyOf = (name: unknown): string => clubKey(name) || String(name || '').trim().toLowerCase();
const maxMs = (...vals: unknown[]): number => vals.map(toMs).filter(Number.isFinite).reduce((a, b) => (Number.isFinite(a) ? Math.max(a, b) : b), NaN);
// Any run of white space (line breaks included), folded into one space.
// Matches the gap in "two\n  words", nothing in "one". https://regex101.com/?regex=%5Cs%2B&testString=two%0A%20%20words
const SPACES = /\s+/g;
const line = (s: string): string => s.replace(SPACES, ' ').trim().slice(0, LINE_MAX);
const clubStatusOf = (v: unknown): ClubStatus => ((PROJECT_CLUB_STATUSES as readonly string[]).includes(String(v)) ? v as ClubStatus : 'candidate');
const stageStatusOf = (v: unknown): StageStatus => ((PROJECT_STAGE_STATUSES as readonly string[]).includes(String(v)) ? v as StageStatus : 'todo');

// cyrb53 (public domain): a small, stable 53-bit string hash, so the pure engine needs no crypto.
const H1_SEED = 0xdeadbeef;
const H2_SEED = 0x41c6ce57;
const M1 = 2654435761;
const M2 = 1597334677;
const M3 = 2246822507;
const M4 = 3266489909;
const SHIFT_A = 16;
const SHIFT_B = 13;
const HIGH_MASK = 2097151;          // the top 21 bits of h2
const TWO_POW_32 = 4294967296;
const HEX = 16;
const HASH_WIDTH = 14;
function hash53(str: string): string {
  const [a, b] = Array.from(str).reduce(([h1, h2], chr) => {
    const ch = chr.charCodeAt(0);
    return [Math.imul(h1 ^ ch, M1), Math.imul(h2 ^ ch, M2)];
  }, [H1_SEED, H2_SEED]);
  const h1 = Math.imul(a ^ (a >>> SHIFT_A), M3) ^ Math.imul(b ^ (b >>> SHIFT_B), M4);
  const h2 = Math.imul(b ^ (b >>> SHIFT_A), M3) ^ Math.imul(h1 ^ (h1 >>> SHIFT_B), M4);
  return (TWO_POW_32 * (HIGH_MASK & h2) + (h1 >>> 0)).toString(HEX).padStart(HASH_WIDTH, '0');
}

const clubsOf = (p: ProjectRec): ClubRec[] => (Array.isArray(p.clubs) ? p.clubs : []).filter(Boolean);
const stagesOf = (p: ProjectRec): StageRec[] => (Array.isArray(p.stages) ? p.stages : []).filter(Boolean);

/** The part of a project the briefing reports on, small enough to keep as project.reported.snap. */
export function projectSnapshot(project: ProjectRec): ProjectSnapshot {
  const p = project || {};
  return {
    st: String(p.status || ''),
    w: String((p.web && p.web.state) || 'none'),
    clubs: clubsOf(p).map((c) => ({ n: String(c.name || ''), s: String(c.status || ''), src: String(c.source || '') })),
    stages: stagesOf(p).map((s) => ({ k: String(s.key || ''), s: String(s.status || '') })),
  };
}

/** One value for the project's reportable state and the bookkeeping the follow-up keeps on its clubs. */
export function projectHash(project: ProjectRec): string {
  const p = project || {};
  const extra = clubsOf(p).map((c) => [String(c.lastTouchAt || ''), String(c.taskId || ''), String(c.contactId || '')]);
  return hash53(JSON.stringify([projectSnapshot(p), extra]));
}

/** The contacts that belong to a club of the project: the one picked for it, and the club's own people (never an agency contact). */
const contactsAt = (club: ClubRec, contacts: ContactRec[]): ContactRec[] => {
  const key = keyOf(club.name);
  return contacts.filter((c) => (club.contactId && c.id === club.contactId)
    || (isClubContact(c) && ((club.clubId && c.clubId && c.clubId === club.clubId)
      || (key && c.clubName && keyOf(c.clubName) === key))));
};

interface Touched { contact: ContactRec; at: number; channel: string }
/** The newest touch for this player on any of these contacts, after `sinceMs`. */
const newestTouch = (contacts: ContactRec[], playerId: string, sinceMs: number): Touched | null => (!playerId ? null
  : contacts
    .flatMap((contact) => touchesOf(contact).map((t) => ({ contact, at: toMs(t.at), channel: String(t.channel || ''), playerId: t.playerId })))
    .filter((t) => t.playerId === playerId && (!Number.isFinite(sinceMs) || t.at > sinceMs))
    .reduce<Touched | null>((best, t) => (!best || t.at > best.at ? { contact: t.contact, at: t.at, channel: t.channel } : best), null));

const hasDeal = (club: ClubRec, deals: DealRec[], playerId: string): boolean => {
  const key = keyOf(club.name);
  return Boolean(playerId) && deals.some((d) => d.playerId === playerId && !NO_INTEREST_STAGES.has(String(d.stage || ''))
    && Boolean((club.clubId && d.clubId && d.clubId === club.clubId) || (key && keyOf(d.clubName || d.club) === key)));
};

const isClubTask = (t: TaskRec, club: ClubRec): boolean => Boolean((club.taskId && t.id === club.taskId) || (t.projectClub && keyOf(t.projectClub) === keyOf(club.name)));

interface Ctx { contacts: ContactRec[]; tasks: TaskRec[]; deals: DealRec[]; playerId: string; openedMs: number; nowIso: string }
interface Step<T> { value: T; changes: Change[]; log: LogRec[] }

/** One club, moved forward by what the CRM shows. */
function advanceClub(club: ClubRec, ctx: Ctx): Step<ClubRec> {
  const task = club.taskId ? ctx.tasks.find((t) => t.id === club.taskId) : undefined;
  const taskDone = Boolean(task && task.done);
  const base: ClubRec = taskDone ? { ...club, taskId: '', lastTaskDoneAt: isoOr(task && task.doneAt, ctx.nowIso) } : { ...club };
  const doneChanges: Change[] = taskDone ? [{ type: 'task_done', club: String(club.name || ''), taskId: String(task && task.id) }] : [];
  const from = clubStatusOf(club.status);
  if (CLOSED.has(from)) return { value: base, changes: doneChanges, log: [] };

  const at = contactsAt(club, ctx.contacts);
  const touched = newestTouch(at, ctx.playerId, ctx.openedMs);
  const newTouch = Boolean(touched && !(touched.at <= toMs(club.lastTouchAt)));
  const steps: [boolean, ClubStatus, 'contact' | 'touch' | 'deal'][] = [
    [at.length > 0, 'contact_found', 'contact'],
    [Boolean(touched), 'contacted', 'touch'],
    [hasDeal(club, ctx.deals, ctx.playerId), 'interested', 'deal'],
  ];
  const { to, why } = steps.filter(([hit, s]) => hit && RANK[s] > RANK[from])
    .reduce((acc, [, s, w]) => (RANK[s] > RANK[acc.to] ? { to: s, why: w } : acc), { to: from, why: 'contact' as 'contact' | 'touch' | 'deal' });
  const contactId = base.contactId || (at.length ? String((touched ? touched.contact : at[0]).id || '') : '');
  const value: ClubRec = {
    ...base,
    ...(contactId ? { contactId } : {}),
    ...(touched && newTouch ? { lastTouchAt: iso(touched.at) } : {}),
    ...(to !== from ? { status: to, statusAt: ctx.nowIso } : {}),
  };
  const name = String(club.name || '');
  return {
    value,
    changes: [
      ...doneChanges,
      ...(touched && newTouch ? [{ type: 'touch' as const, club: name, at: iso(touched.at), channel: touched.channel }] : []),
      ...(to !== from ? [{ type: 'club' as const, club: name, from, to, why }] : []),
    ],
    log: to !== from ? [{ at: ctx.nowIso, by: AUTO, text: `${name}: ${from} → ${to}` }] : [],
  };
}

/** A stage moved to `to`, forward only; null when it does not move. */
function moveStage(s: StageRec, to: StageStatus, nowIso: string, doneAt?: string): Step<StageRec> | null {
  const from = stageStatusOf(s.status);
  if (from === to || from === 'done') return null;
  return {
    value: { ...s, status: to, ...(to === 'done' ? { doneAt: doneAt || nowIso } : {}) },
    changes: [{ type: 'stage', key: String(s.key), title: String(s.title || s.key), from, to }],
    log: to === 'done' ? [{ at: nowIso, by: AUTO, text: `stage ${s.key}: done` }] : [],
  };
}

/** The stages, moved by their own tasks and (club search) by how far the clubs got. */
function advanceStages(p: ProjectRec, clubs: ClubRec[], ctx: Ctx): Step<StageRec[]> {
  const clubSearch = p.kind === 'club_search';
  const statuses = clubs.map((c) => ({ status: clubStatusOf(c.status) }));
  const passed = (key: string): boolean => (CLUB_SEARCH_STAGES as readonly string[]).includes(key) && stagePassedByClubs(key, statuses);
  const first = stagesOf(p).map((s): Step<StageRec> => {
    const task = ctx.tasks.find((t) => t.stageKey && t.stageKey === s.key && t.done);
    const byTask = task ? moveStage(s, 'done', ctx.nowIso, isoOr(task.doneAt, ctx.nowIso)) : null;
    if (byTask && task) return { ...byTask, changes: [{ type: 'task_done', stage: String(s.key), taskId: String(task.id) }, ...byTask.changes] };
    const byClubs = clubSearch && passed(String(s.key)) ? moveStage(s, 'done', ctx.nowIso) : null;
    return byClubs || { value: s, changes: [], log: [] };
  });
  // The first stage not done is the one in work, once every stage before it is done.
  const firstOpen = first.findIndex((x) => stageStatusOf(x.value.status) !== 'done');
  const doing = firstOpen > 0 && stageStatusOf(first[firstOpen].value.status) === 'todo' ? moveStage(first[firstOpen].value, 'doing', ctx.nowIso) : null;
  const all = doing ? first.map((x, i) => (i === firstOpen ? { value: doing.value, changes: [...x.changes, ...doing.changes], log: [...x.log, ...doing.log] } : x)) : first;
  return { value: all.map((x) => x.value), changes: all.flatMap((x) => x.changes), log: all.flatMap((x) => x.log) };
}

/**
 * projectProgress(project, { contacts, tasks, deals }, now)
 * `project` carries its id (id). Records may be Firestore shapes; deleted ones are ignored.
 */
export function projectProgress(project: ProjectRec, world: ProgressWorld = {}, now: Date | number | string = new Date()): ProgressResult {
  const nowMs = nowMsOf(now);
  const nowIso = iso(nowMs);
  const today = israelDate(new Date(nowMs));
  const p = project || {};
  const id = String(p.id || '');
  const copy: ProjectRec = { ...p, clubs: clubsOf(p).map((c) => ({ ...c })), stages: stagesOf(p).map((s) => ({ ...s })) };
  if (p.status !== 'active' || p.deletedAt) return { next: copy, changes: [], followUps: [], expired: false, hash: projectHash(copy) };

  const ctx: Ctx = {
    contacts: live(world.contacts), tasks: live(world.tasks).filter((t) => !id || t.projectId === id), deals: live(world.deals),
    playerId: String(p.playerId || ''), openedMs: maxMs(p.createdAt), nowIso,
  };
  const clubSteps = clubsOf(p).map((c) => advanceClub(c, ctx));
  const movedClubs = clubSteps.map((x) => x.value);
  const stageStep = advanceStages(p, movedClubs, ctx);

  // The lifetime: past expiresAt the project pauses, and says so once.
  const expMs = toMs(p.expiresAt);
  const expired = Number.isFinite(expMs) && nowMs >= expMs;
  const days = Number.isFinite(ctx.openedMs) ? Math.round((nowMs - ctx.openedMs) / DAY_MS) : LIFETIME_DAYS;
  const expiry: Step<ProjectRec> = expired
    ? { value: { status: 'paused', pausedReason: 'expired', pausedAt: nowIso }, changes: [{ type: 'expired', days }], log: [{ at: nowIso, by: AUTO, text: 'paused: lifetime ended' }] }
    : { value: {}, changes: [], log: [] };

  // Follow-ups: every follow-up task this project opened today counts (done or deleted too).
  const openedToday = (Array.isArray(world.tasks) ? world.tasks : [])
    .filter((t) => t && t.projectId === id && t.auto === FOLLOW_KIND && t.followDay === today).length;
  const room = expired ? 0 : Math.max(0, FOLLOW_TASKS_PER_DAY - openedToday);
  const due = movedClubs
    .filter((c) => clubStatusOf(c.status) === 'contacted' && !ctx.tasks.some((t) => !t.done && isClubTask(t, c)))
    .map((c) => {
      const lastMs = maxMs(c.lastTouchAt, c.statusAt, c.lastTaskDoneAt, c.followUpAt, Number.isFinite(maxMs(c.lastTouchAt, c.statusAt)) ? null : p.createdAt);
      return { key: keyOf(c.name), c, days: Number.isFinite(lastMs) ? Math.floor((nowMs - lastMs) / DAY_MS) : -1 };
    })
    .filter((x) => x.days >= FOLLOW_AFTER_DAYS)
    .sort((a, b) => b.days - a.days || String(a.c.name).localeCompare(String(b.c.name)))
    .slice(0, room);
  const chosen = new Set(due.map((x) => x.key));
  const clubs = movedClubs.map((c) => (chosen.has(keyOf(c.name)) ? { ...c, followUpAt: nowIso } : c));
  const followUps: FollowUp[] = due.map(({ c, days: d }) => ({
    projectId: id, owner: String(p.owner || ''), playerId: ctx.playerId, playerName: String(p.playerName || ''),
    club: String(c.name || ''), clubId: String(c.clubId || ''), contactId: String(c.contactId || ''), dueDate: today, days: d,
  }));

  const changes: Change[] = [
    ...clubSteps.flatMap((x) => x.changes), ...stageStep.changes, ...expiry.changes,
    ...followUps.map((f): Change => ({ type: 'followup', club: f.club, days: f.days })),
  ];
  const log = [...clubSteps.flatMap((x) => x.log), ...stageStep.log, ...expiry.log];
  const worldChanged = changes.some((x) => x.type !== 'followup');
  const next: ProjectRec = {
    ...copy,
    clubs,
    stages: stageStep.value,
    ...expiry.value,
    ...(worldChanged ? { lastChangeAt: nowIso } : {}),
    ...(log.length ? { log: [...(Array.isArray(p.log) ? p.log : []), ...log].slice(-LOG_MAX) } : {}),
  };
  return { next, changes, followUps, expired, hash: projectHash(next) };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// The report: facts first (reportFacts), words second (factText). The briefing
// model gets the English lines (reportLines) and puts them in the writer's
// language; the template fallback has no model, so it renders the facts itself
// with factText(fact, lang): Hebrew, English and Arabic, English otherwise.

/** One fact of a project report, before it is put in words. */
export type ProjectFact =
  | { k: 'club_moved'; club: string; from: string; to: string }
  | { k: 'added_crm'; n: number }
  | { k: 'added_web'; n: number }
  | { k: 'web_failed' }
  | { k: 'web_empty' }
  | { k: 'stage_done'; key: string; title: string }
  | { k: 'project_status'; from: string; to: string }
  | { k: 'touch'; club: string; channel: string; date: string }
  | { k: 'task_done'; club: string }
  | { k: 'expired'; days: number; extend: number }
  | { k: 'followup'; club: string; days: number }
  | { k: 'replied'; club: string }
  | { k: 'drafted'; club: string }
  | { k: 'contact_found'; club: string }
  | { k: 'no_contact'; n: number };
export interface ReportFacts { moved: ProjectFact[]; waiting: ProjectFact[]; quiet: boolean }

/** What moved since the last report (project.reported.snap) and in this run. */
function movedFacts(p: ProjectRec, cur: ProjectSnapshot, prev: ProjectSnapshot | null, list: Change[]): ProjectFact[] {
  const before = new Map((prev && Array.isArray(prev.clubs) ? prev.clubs : []).map((c) => [keyOf(c.n), c.s]));
  const isNew = (c: { n: string }) => before.get(keyOf(c.n)) === undefined;
  const shifted = cur.clubs.filter((c) => !isNew(c) && before.get(keyOf(c.n)) !== c.s);
  const shiftedKeys = new Set(shifted.map((c) => keyOf(c.n)));
  const addedCrm = cur.clubs.filter((c) => isNew(c) && c.src !== 'web').length;
  const addedWeb = cur.clubs.filter((c) => isNew(c) && c.src === 'web').length;
  const stagesBefore = new Map((prev && Array.isArray(prev.stages) ? prev.stages : []).map((s) => [s.k, s.s]));
  const titles = new Map(stagesOf(p).map((s) => [String(s.key), String(s.title || s.key)]));
  const expired = list.some((x) => x.type === 'expired');
  const webChanged = Boolean(prev) && prev?.w !== cur.w;
  return [
    ...shifted.map((c): ProjectFact => ({ k: 'club_moved', club: c.n, from: String(before.get(keyOf(c.n))), to: c.s })),
    ...(addedCrm ? [{ k: 'added_crm', n: addedCrm } as ProjectFact] : []),
    ...(addedWeb ? [{ k: 'added_web', n: addedWeb } as ProjectFact] : []),
    ...(webChanged && cur.w === 'failed' ? [{ k: 'web_failed' } as ProjectFact] : []),
    ...(webChanged && cur.w === 'done' && !addedWeb ? [{ k: 'web_empty' } as ProjectFact] : []),
    ...cur.stages
      .filter((s) => s.s === 'done' && stagesBefore.get(s.k) !== 'done' && (Boolean(prev) || list.some((x) => x.type === 'stage' && x.key === s.k)))
      .map((s): ProjectFact => ({ k: 'stage_done', key: s.k, title: titles.get(s.k) || s.k })),
    ...(prev && prev.st && prev.st !== cur.st && !expired ? [{ k: 'project_status', from: prev.st, to: cur.st } as ProjectFact] : []),
    ...list.flatMap((x): ProjectFact[] => (x.type === 'touch' && !shiftedKeys.has(keyOf(x.club)) ? [{ k: 'touch', club: x.club, channel: x.channel, date: x.at.slice(0, DATE_LEN) }] : [])),
    ...list.flatMap((x): ProjectFact[] => (x.type === 'task_done' && x.club ? [{ k: 'task_done', club: x.club }] : [])),
  ];
}

/** What needs the writer: a paused project, follow-ups opened, answers to log, drafts to send, contacts to find. */
function waitingFacts(p: ProjectRec, cur: ProjectSnapshot, list: Change[]): ProjectFact[] {
  const clubs = clubsOf(p);
  const named = (status: 'replied' | 'drafted' | 'contact_found'): ProjectFact[] => clubs.filter((c) => c.status === status).map((c) => ({ k: status, club: String(c.name || '') }));
  const open = cur.st === 'active' || list.some((x) => x.type === 'expired');
  const noContact = clubs.filter((c) => c.status === 'candidate').length;
  return [
    ...list.flatMap((x): ProjectFact[] => (x.type === 'expired' ? [{ k: 'expired', days: x.days, extend: EXTEND_DAYS }] : [])),
    ...list.flatMap((x): ProjectFact[] => (x.type === 'followup' ? [{ k: 'followup', club: x.club, days: x.days }] : [])),
    ...(open ? [
      ...named('replied'),
      ...named('drafted'),
      ...named('contact_found'),
      ...(noContact ? [{ k: 'no_contact', n: noContact } as ProjectFact] : []),
    ] : []),
  ];
}

/**
 * reportFacts(project, changes, now) → { moved, waiting, quiet }
 * `project` is the project after projectProgress (next), still carrying the
 * last report's reported.snap; `changes` are that run's changes.
 */
export function reportFacts(project: ProjectRec, changes: Change[] = [], now: Date | number | string = new Date()): ReportFacts {
  const nowMs = nowMsOf(now);
  const p = project || {};
  const list = Array.isArray(changes) ? changes : [];
  const cur = projectSnapshot(p);
  const snap = p.reported && p.reported.snap;
  const prev: ProjectSnapshot | null = snap && typeof snap === 'object' ? snap : null;
  const moved = movedFacts(p, cur, prev, list);
  const waiting = waitingFacts(p, cur, list);
  const out = (quiet: boolean, m: ProjectFact[], w: ProjectFact[]): ReportFacts => ({ moved: m.slice(0, LINES_MAX), waiting: w.slice(0, LINES_MAX), quiet });
  if (moved.length || list.some((x) => x.type === 'followup' || x.type === 'expired')) return out(false, moved, waiting);
  // Nothing moved: one note a week at most, and only after a week without a change.
  const lastChange = maxMs(p.lastChangeAt, p.reported && p.reported.at, p.createdAt);
  const lastNote = toMs(p.lastQuietNoteAt);
  const week = QUIET_NOTE_DAYS * DAY_MS;
  const quietDue = p.status === 'active' && Number.isFinite(lastChange) && nowMs - lastChange >= week && !(nowMs - lastNote < week);
  return quietDue ? out(true, [], waiting) : out(false, [], []);
}

/**
 * reportLines(project, changes, now) → { moved, waiting, quiet }
 * The facts of reportFacts as short English lines: what the briefing model
 * gets, to put in the writer's language.
 */
export function reportLines(project: ProjectRec, changes: Change[] = [], now: Date | number | string = new Date()): ReportLines {
  const f = reportFacts(project, changes, now);
  return { moved: f.moved.map((x) => factText(x, 'en')), waiting: f.waiting.map((x) => factText(x, 'en')), quiet: f.quiet };
}

// The words of the facts. English is the fallback for every language without its own.
type Lang = 'en' | 'he' | 'ar';
const FACT_LANGS: readonly Lang[] = ['en', 'he', 'ar'];
/** The writer's language as factText reads it: he, en or ar; anything else is English. */
export function factLang(lang: unknown): Lang {
  const code = String(lang || '').trim().toLowerCase().slice(0, 2);
  const two = code === 'iw' ? 'he' : code;
  return (FACT_LANGS as readonly string[]).includes(two) ? two as Lang : 'en';
}
const CLUB_STATUS_WORDS: Record<Exclude<Lang, 'en'>, Record<ClubStatus, string>> = {
  he: { candidate: 'מועמד', contact_found: 'נמצא איש קשר', drafted: 'טיוטה מוכנה', contacted: 'נוצר קשר', replied: 'ענו', interested: 'מעוניינים', declined: 'סירבו', dropped: 'ירד מהרשימה' },
  ar: { candidate: 'مرشح', contact_found: 'تم العثور على جهة اتصال', drafted: 'المسودة جاهزة', contacted: 'تم التواصل', replied: 'ردّوا', interested: 'مهتمون', declined: 'رفضوا', dropped: 'استُبعد' },
};
const PROJECT_STATUS_WORDS: Record<Exclude<Lang, 'en'>, Record<string, string>> = {
  he: { active: 'פעיל', paused: 'מושהה', done: 'הושלם', cancelled: 'בוטל' },
  ar: { active: 'نشط', paused: 'متوقف مؤقتًا', done: 'منتهٍ', cancelled: 'ملغى' },
};
const STAGE_WORDS: Record<Exclude<Lang, 'en'>, Record<typeof CLUB_SEARCH_STAGES[number], string>> = {
  he: { clubs: 'מועדונים מתאימים', contacts: 'אנשי קשר', outreach: 'טיוטות פנייה', followup: 'מעקב ותזכורות' },
  ar: { clubs: 'أندية مناسبة', contacts: 'جهات الاتصال', outreach: 'مسودات التواصل', followup: 'المتابعة والتذكيرات' },
};
const CHANNEL_WORDS: Record<Exclude<Lang, 'en'>, Record<string, string>> = {
  he: { whatsapp: 'וואטסאפ', call: 'שיחה', meeting: 'פגישה', email: 'מייל', other: 'אחר' },
  ar: { whatsapp: 'واتساب', call: 'مكالمة', meeting: 'اجتماع', email: 'بريد إلكتروني', other: 'أخرى' },
};
const QUIET_WORDS: Record<Lang, string> = { en: 'a week without movement', he: 'שבוע בלי תזוזה', ar: 'أسبوع بلا تقدم' };
/** The weekly "nothing moved" note, in the writer's language. */
export function quietText(lang?: unknown): string { return QUIET_WORDS[factLang(lang)]; }

const word = (table: Record<string, string>, v: string): string => table[v] || v;
/** D.M.YYYY from YYYY-MM-DD, as the Hebrew and Arabic briefings write dates. */
const dmy = (d: string): string => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : d; };

function englishText(f: ProjectFact): string {
  switch (f.k) {
    case 'club_moved': return `${f.club}: ${f.from} → ${f.to}`;
    case 'added_crm': return `clubs added: ${f.n} from the CRM`;
    case 'added_web': return `clubs added: ${f.n} from the web search, each with a source in the project`;
    case 'web_failed': return 'web search for clubs: failed';
    case 'web_empty': return 'web search for clubs: done, no new club with a source';
    case 'stage_done': return `stage ${f.title}: done`;
    case 'project_status': return `project: ${f.from} → ${f.to}`;
    case 'touch': return `${f.club}: new contact ${f.channel ? `(${f.channel}) ` : ''}on ${f.date}`;
    case 'task_done': return `${f.club}: task done`;
    case 'expired': return `project paused after ${f.days} days; "continue" extends it ${f.extend} days`;
    case 'followup': return `${f.club}: no answer for ${f.days} days, follow-up task opened for today`;
    case 'replied': return `${f.club}: replied, the answer is not logged yet`;
    case 'drafted': return `${f.club}: outreach draft waits to be sent`;
    case 'contact_found': return `${f.club}: contact found, no outreach draft yet`;
    case 'no_contact': return `${plural(f.n, 'club', 'clubs')} without a known contact`;
  }
}

function hebrewText(f: ProjectFact): string {
  const st = (v: string) => word(CLUB_STATUS_WORDS.he, v);
  const stage = (key: string, title: string) => (STAGE_WORDS.he as Record<string, string>)[key] || title;
  switch (f.k) {
    case 'club_moved': return `${f.club}: עבר מ"${st(f.from)}" ל"${st(f.to)}"`;
    case 'added_crm': return f.n === 1 ? 'נוסף מועדון אחד מה-CRM' : `נוספו ${f.n} מועדונים מה-CRM`;
    case 'added_web': return f.n === 1 ? 'נוסף מועדון אחד מחיפוש ברשת, עם מקור בפרויקט' : `נוספו ${f.n} מועדונים מחיפוש ברשת, לכל אחד מקור בפרויקט`;
    case 'web_failed': return 'החיפוש ברשת אחר מועדונים נכשל';
    case 'web_empty': return 'החיפוש ברשת הסתיים, בלי מועדון חדש עם מקור';
    case 'stage_done': return `השלב "${stage(f.key, f.title)}" הושלם`;
    case 'project_status': return `הפרויקט עבר מ"${word(PROJECT_STATUS_WORDS.he, f.from)}" ל"${word(PROJECT_STATUS_WORDS.he, f.to)}"`;
    case 'touch': return `${f.club}: קשר חדש${f.channel ? ` (${word(CHANNEL_WORDS.he, f.channel)})` : ''} ב-${dmy(f.date)}`;
    case 'task_done': return `${f.club}: המשימה בוצעה`;
    case 'expired': return `הפרויקט הושהה אחרי ${f.days} ימים; "המשך" מאריך אותו ב-${f.extend} ימים`;
    case 'followup': return `${f.club}: אין תשובה ${f.days} ימים, נפתחה משימת מעקב להיום`;
    case 'replied': return `${f.club}: ענו, התשובה עוד לא נרשמה`;
    case 'drafted': return `${f.club}: טיוטת פנייה מחכה לשליחה`;
    case 'contact_found': return `${f.club}: נמצא איש קשר, אין עדיין טיוטת פנייה`;
    case 'no_contact': return f.n === 1 ? 'מועדון אחד בלי איש קשר ידוע' : `${f.n} מועדונים בלי איש קשר ידוע`;
  }
}

function arabicText(f: ProjectFact): string {
  const st = (v: string) => word(CLUB_STATUS_WORDS.ar, v);
  const stage = (key: string, title: string) => (STAGE_WORDS.ar as Record<string, string>)[key] || title;
  switch (f.k) {
    case 'club_moved': return `${f.club}: انتقل من "${st(f.from)}" إلى "${st(f.to)}"`;
    case 'added_crm': return f.n === 1 ? 'أُضيف نادٍ واحد من CRM' : `أُضيفت ${f.n} أندية من CRM`;
    case 'added_web': return f.n === 1 ? 'أُضيف نادٍ واحد من البحث على الويب، مع مصدر في المشروع' : `أُضيفت ${f.n} أندية من البحث على الويب، لكل منها مصدر في المشروع`;
    case 'web_failed': return 'فشل البحث عن أندية على الويب';
    case 'web_empty': return 'انتهى البحث على الويب، دون نادٍ جديد له مصدر';
    case 'stage_done': return `اكتملت مرحلة "${stage(f.key, f.title)}"`;
    case 'project_status': return `المشروع انتقل من "${word(PROJECT_STATUS_WORDS.ar, f.from)}" إلى "${word(PROJECT_STATUS_WORDS.ar, f.to)}"`;
    case 'touch': return `${f.club}: تواصل جديد${f.channel ? ` (${word(CHANNEL_WORDS.ar, f.channel)})` : ''} في ${dmy(f.date)}`;
    case 'task_done': return `${f.club}: أُنجزت المهمة`;
    case 'expired': return `توقف المشروع مؤقتًا بعد ${f.days} يومًا؛ "متابعة" تمدده ${f.extend} يومًا`;
    case 'followup': return `${f.club}: لا رد منذ ${f.days} يومًا، فُتحت مهمة متابعة لليوم`;
    case 'replied': return `${f.club}: ردّوا، ولم يُسجَّل الرد بعد`;
    case 'drafted': return `${f.club}: مسودة التواصل بانتظار الإرسال`;
    case 'contact_found': return `${f.club}: تم العثور على جهة اتصال، ولا توجد مسودة تواصل بعد`;
    case 'no_contact': return f.n === 1 ? 'نادٍ واحد بلا جهة اتصال معروفة' : `${f.n} أندية بلا جهة اتصال معروفة`;
  }
}

/** One fact in words, in the writer's language (he, en, ar; English for any other). */
export function factText(fact: ProjectFact, lang?: unknown): string {
  const l = factLang(lang);
  const text = l === 'he' ? hebrewText(fact) : l === 'ar' ? arabicText(fact) : englishText(fact);
  return line(String(text || ''));
}
