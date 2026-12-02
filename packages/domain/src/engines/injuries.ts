// Injury tracking (wave 5, idea 7, package B). Pure, no I/O.
//
// Stored on the player: players/{id}.injuries[] (≤ 30, newest first).
//   cleanInjury(raw)                        → Injury | null
//   injuriesOf(player)                      → Injury[]   every readable injury, newest first
//   openInjuries(player)                    → Injury[]   status !== 'returned'
//   injuryState(player, today)              → { open, lateReturn, daysOut }
//   repeatsOf(player, today)                → { part?, count, injuries } | null
//   missedMatches(injury, matchRows, today) → number
//   injuryAlerts(players, matches, today)   → Alert[]    'injury_return' (critical when 7+ days late, else warning),
//                                                         'injury_repeat' (warning, for 30 days after the injury that made it)
//   injuryHints({ players, media, matchRows, today }) → InjuryHint[]
//
// The rules, as plan 5 and the defaults write them:
//   - An injury is open until it is marked returned.
//   - injury_return: an open injury whose expected return is before today; one
//     alert per injury, critical from 7 days late. Represented and in-process players.
//   - injury_repeat: the same body part twice, or any three injuries, within 365
//     days; shown for 30 days after the newest injury of the repeat. An illness
//     is not an injury of the body and never makes a repeat; a body part 'other'
//     is never "the same part" (it only counts towards three).
//   - Missed matches: the player's match rows from the injury's date up to the
//     day before he returned (or today while it is open) in which he did not play.
//   - Hints (represented players with no open injury): a player_media row of kind
//     'injury' dated in the last 14 days and after his last return; or his last
//     three matches with a row all with 0 minutes, the newest in the last 14 days
//     and all after his last return. A hint is shown, never saved: an injury is
//     written only by a person, or by Golda after a person's yes.
// Health data stays inside the team (never on a public page, CV, website or the player's own Golda),
// and no amount of money is ever part of an injury.
import type { Alert } from './alerts.js';
import { addDays, daysBetween, toDateStr } from './dates.js';
import { playerMatchRows, playedIn, type MatchLike, type PlayerMatchStat } from './matchStats.js';
import { playerName, stageOfPlayer } from '../stages.js';

export const INJURY_TYPES = ['muscle', 'ligament', 'fracture', 'tendon', 'concussion', 'illness', 'surgery', 'knock', 'other'] as const;
export type InjuryType = typeof INJURY_TYPES[number];

export const BODY_PARTS = ['hamstring', 'quad', 'calf', 'groin', 'knee', 'ankle', 'foot', 'hip', 'back', 'shoulder', 'arm', 'hand', 'head', 'other'] as const;
export type BodyPart = typeof BODY_PARTS[number];

export const INJURY_SIDES = ['left', 'right'] as const;
export type InjurySide = typeof INJURY_SIDES[number];

export const INJURY_STATUSES = ['out', 'rehab', 'doubt', 'returned'] as const;
export type InjuryStatus = typeof INJURY_STATUSES[number];

export const INJURY_SOURCES = ['team', 'player', 'club', 'media', 'match', 'other'] as const;
export type InjurySource = typeof INJURY_SOURCES[number];

const PER_PLAYER = 30;
const REPEAT_DAYS = 365;
const SAME_PART = 2;
const ANY_PART = 3;
const REPEAT_ALERT_DAYS = 30;
const HINT_DAYS = 14;
const MATCH_RUN = 3;
const CARDS_PER_DAY = 2;
export const INJURY_LIMITS = {
  perPlayer: PER_PLAYER, repeatDays: REPEAT_DAYS, samePart: SAME_PART, anyPart: ANY_PART,
  repeatAlertDays: REPEAT_ALERT_DAYS, hintDays: HINT_DAYS, matchRun: MATCH_RUN, cardsPerDay: CARDS_PER_DAY,
} as const;

/** The longest note an injury keeps (plan 3.3). */
export const INJURY_NOTE_CHARS = 240;
/** An injury_return alert is critical from this many days past the expected return. */
export const INJURY_CRITICAL_DAYS = 7;

export interface Injury {
  id: string;
  type: InjuryType;
  bodyPart: BodyPart;
  side?: InjurySide;
  date: string;                 // YYYY-MM-DD
  expectedReturn?: string;      // YYYY-MM-DD
  status: InjuryStatus;
  returnedAt?: string;          // YYYY-MM-DD
  source: InjurySource;
  sourceRef?: { mediaId?: string; matchId?: string; url?: string };
  note: string;                 // ≤ 240
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

/** An injury draft (plan 3.3): an update when injuryId is given. */
export interface InjuryDraft {
  playerId: string;
  injuryId?: string;
  type?: InjuryType;
  bodyPart?: BodyPart;
  side?: InjurySide;
  date?: string;
  expectedReturn?: string;
  status?: InjuryStatus;
  returnedAt?: string;
  source?: InjurySource;
  sourceRef?: { mediaId?: string; matchId?: string; url?: string };
  note?: string;
  hintId?: string;
}

/** A hint from media or matches: shown, never saved. id = 'media:<mediaKey>' or 'match:<playerId>:<last matchId>'. */
export interface InjuryHint {
  id: string;
  playerId: string;
  kind: 'media' | 'match';
  date: string;
  title?: string;
  url?: string;
  /** media: the player_media key (sourceRef.mediaId of an injury logged from it). */
  mediaId?: string;
  /** match: the three matches without minutes, newest first (the first is sourceRef.matchId). */
  matchIds?: string[];
}

/** app_meta/goldaInjuries: the state of each hint and the day's card count. */
export interface InjuryHintState {
  hints: Record<string, { state: 'proposed' | 'dismissed' | 'logged'; at: number | string; by: string }>;
  cardDay?: string;
  cardsToday?: number;
  lastCardAt?: number;
}

export interface InjuryStateResult {
  open: Injury[];
  lateReturn: Injury[];
  daysOut: number | null;
}

export interface InjuryRepeat {
  part?: string;
  count: number;
  injuries: Injury[];
}

type Rec = Record<string, unknown>;

// A calendar day as stored: matches "2026-11-25" (a real day), rejects "2026-02-30" and "25/11/2026".
// https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-11-25%0A25%2F11%2F2026
const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DAY_LEN = 10;
/** 'YYYY-MM-DD' when the value is a real calendar day written that way, else ''. */
export const injuryDay = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!DAY_RX.test(s)) return '';
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, ISO_DAY_LEN) === s ? s : '';
};

const ID_MAX = 80;
const REF_MAX = 300;
const STAMP_MAX = 120;
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  (list as readonly string[]).includes(String(v)) ? (v as T) : undefined;
// Any run of whitespace, newlines included, becomes one space: "a \n  b" → "a b"; "ab" is left alone.
// https://regex101.com/?regex=%5Cs%2B&flags=g&testString=a%20%0A%20%20b%0Aab
const SPACES = /\s+/g;
const text = (v: unknown, n: number): string => (v == null ? '' : String(v).replace(SPACES, ' ').trim().slice(0, n));
const stamp = (v: unknown): string => {
  if (v == null || v === '') return '';
  if (typeof v === 'string') return v.slice(0, STAMP_MAX);
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v).toISOString();
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
  if (typeof v === 'object' && typeof (v as { toDate?: unknown }).toDate === 'function') return stamp((v as { toDate: () => Date }).toDate());
  return '';
};

/**
 * One injury as stored, cleaned and bounded; null when it is not one (no id,
 * or no readable day). An unknown type or body part reads as 'other', an
 * unknown status as 'out' (still open: an unreadable status never hides an
 * injury), an unknown source as 'team'. A return or expected date before the
 * injury's own day is dropped.
 */
export function cleanInjury(raw: unknown): Injury | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Rec;
  const id = text(r.id, ID_MAX);
  const date = injuryDay(r.date);
  if (!id || !date) return null;
  const out: Injury = {
    id,
    type: oneOf(INJURY_TYPES, r.type) ?? 'other',
    bodyPart: oneOf(BODY_PARTS, r.bodyPart) ?? 'other',
    date,
    status: oneOf(INJURY_STATUSES, r.status) ?? 'out',
    source: oneOf(INJURY_SOURCES, r.source) ?? 'team',
    note: text(r.note, INJURY_NOTE_CHARS),
    createdAt: stamp(r.createdAt), createdBy: text(r.createdBy, STAMP_MAX),
    updatedAt: stamp(r.updatedAt), updatedBy: text(r.updatedBy, STAMP_MAX),
  };
  const side = oneOf(INJURY_SIDES, r.side);
  if (side) out.side = side;
  const back = injuryDay(r.expectedReturn);
  if (back && back >= date) out.expectedReturn = back;
  const returned = injuryDay(r.returnedAt);
  if (returned && returned >= date) out.returnedAt = returned;
  if (r.sourceRef && typeof r.sourceRef === 'object') {
    const s = r.sourceRef as Rec;
    const ref = Object.fromEntries((['mediaId', 'matchId', 'url'] as const).map((k) => [k, text(s[k], REF_MAX)]).filter(([, v]) => v));
    if (Object.keys(ref).length) out.sourceRef = ref;
  }
  return out;
}

/** Newest first: the later day, then the later write, then the id (a stable order). */
const newestFirst = (a: Injury, b: Injury): number =>
  b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '') || a.id.localeCompare(b.id);

/** Every readable injury of the player, newest first (a deleted player has none). */
export function injuriesOf(player: Rec | null | undefined): Injury[] {
  if (!player || player.deletedAt || !Array.isArray(player.injuries)) return [];
  const clean = player.injuries.map(cleanInjury).filter((i): i is Injury => !!i);
  // One entry per id: the first one stored wins.
  return clean.filter((i, n) => clean.findIndex((x) => x.id === i.id) === n).sort(newestFirst);
}

/** The player's injuries that are not marked returned, newest first. */
export function openInjuries(player: Rec | null | undefined): Injury[] {
  return injuriesOf(player).filter((i) => i.status !== 'returned');
}

/** Days from the injury's day to today (0 on the day). */
const daysSince = (day: string, today: string): number => daysBetween(day, today);

/**
 * The player's injury state on a day: the open injuries, those of them whose
 * expected return has passed, and how many days he has been out (since the
 * oldest open injury; null when none is open).
 */
export function injuryState(player: Rec | null | undefined, today: string): InjuryStateResult {
  const open = openInjuries(player);
  const lateReturn = open.filter((i) => !!i.expectedReturn && i.expectedReturn < today);
  const oldest = open.reduce<string>((m, i) => (!m || i.date < m ? i.date : m), '');
  return { open, lateReturn, daysOut: oldest ? Math.max(0, daysSince(oldest, today)) : null };
}

/**
 * A repeat: the same body part twice, or any three injuries, within the 365
 * days up to today. Illnesses never count; 'other' is never "the same part".
 * The same part wins when both hold (it says more). Null when there is none.
 */
export function repeatsOf(player: Rec | null | undefined, today: string): InjuryRepeat | null {
  const recent = injuriesOf(player).filter((i) => {
    if (i.type === 'illness') return false;
    const d = daysSince(i.date, today);
    return d >= 0 && d <= REPEAT_DAYS;
  });
  const parts = [...new Set(recent.map((i) => i.bodyPart).filter((b) => b !== 'other'))];
  // The most injuries first; on a tie, the part hurt most recently (recent is newest first).
  const best = parts
    .map((part): InjuryRepeat => { const list = recent.filter((i) => i.bodyPart === part); return { part, count: list.length, injuries: list }; })
    .filter((r) => r.count >= SAME_PART)
    .sort((a, b) => b.count - a.count || b.injuries[0].date.localeCompare(a.injuries[0].date))[0];
  if (best) return best;
  return recent.length >= ANY_PART ? { count: recent.length, injuries: recent } : null;
}

/** One match row of one player, as missedMatches and injuryHints read it. */
interface Row { matchId: string; date: string; stat: PlayerMatchStat | null }
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * The rows of one player out of what the caller has: match documents (with
 * playerStats, as stored: the player's rows are read with playerMatchRows),
 * or rows already made (PlayerMatchRow, or { playerId?, matchId, date, minutes }).
 * Newest first; rows without a readable day are left out.
 */
const statOf = (r: Rec): PlayerMatchStat | null => {
  if (r.stat && typeof r.stat === 'object') return r.stat as PlayerMatchStat;
  const minutes = num(r.minutes);
  return minutes === null ? null : { minutes };
};
const rowOf = (r: Rec, playerId: string): Row[] => {
  if (!r || typeof r !== 'object') return [];
  if (r.playerStats && typeof r.playerStats === 'object') {
    return playerMatchRows([r as MatchLike], playerId).map((x) => ({ matchId: x.matchId, date: x.date, stat: x.stat }));
  }
  if (r.playerId !== undefined && String(r.playerId) !== playerId) return [];
  const date = toDateStr(r.date);
  return date ? [{ matchId: String(r.matchId ?? r.id ?? ''), date, stat: statOf(r) }] : [];
};
function rowsOf(matchRows: ReadonlyArray<Rec> | null | undefined, playerId: string): Row[] {
  return (matchRows || []).flatMap((r) => rowOf(r, playerId))
    .sort((a, b) => b.date.localeCompare(a.date) || a.matchId.localeCompare(b.matchId));
}

/** How many of the rows fall in the injury's time out without the player playing. */
function missedIn(injury: Injury, rows: Row[], today: string): number {
  const end = injury.status === 'returned' && injury.returnedAt ? addDays(injury.returnedAt, -1) : today;
  return rows.filter((r) => r.date >= injury.date && r.date <= end && r.date <= today && !playedIn(r.stat)).length;
}

/**
 * The matches the player missed while this injury was open: his match rows
 * from the injury's day up to the day before he returned (today while it is
 * open) in which he did not play. `matchRows` are that player's rows
 * (playerMatchRows) or rows of { date, minutes }; a match he played in is not missed.
 */
export function missedMatches(injury: Injury, matchRows: Array<Record<string, unknown>>, today: string): number {
  const i = cleanInjury(injury);
  if (!i) return 0;
  return missedIn(i, rowsOf(matchRows, ''), today);
}

/** The same count for a player out of the match documents (or rows of many players with playerId). */
export function missedMatchesOf(player: Rec, injury: Injury, matches: Array<Record<string, unknown>>, today: string): number {
  const i = cleanInjury(injury);
  if (!i) return 0;
  return missedIn(i, rowsOf(matches, String(player.id ?? '')), today);
}

// ── alerts ─────────────────────────────────────────────────────────────────────

const PART_HE: Record<BodyPart, string> = {
  hamstring: 'שריר אחורי', quad: 'שריר ארבע ראשי', calf: 'שוק', groin: 'מפשעה', knee: 'ברך', ankle: 'קרסול', foot: 'כף רגל',
  hip: 'ירך', back: 'גב', shoulder: 'כתף', arm: 'יד', hand: 'כף יד', head: 'ראש', other: 'אחר',
};
const PART_EN: Record<BodyPart, string> = {
  hamstring: 'Hamstring', quad: 'Quad', calf: 'Calf', groin: 'Groin', knee: 'Knee', ankle: 'Ankle', foot: 'Foot',
  hip: 'Hip', back: 'Back', shoulder: 'Shoulder', arm: 'Arm', hand: 'Hand', head: 'Head', other: 'Other',
};
const STATUS_HE: Record<InjuryStatus, string> = { out: 'בחוץ', rehab: 'בשיקום', doubt: 'בספק', returned: 'חזר' };
const STATUS_EN: Record<InjuryStatus, string> = { out: 'out', rehab: 'in rehab', doubt: 'doubtful', returned: 'returned' };
/** The labels the alerts write, for the server's texts (Hebrew and English). */
export const INJURY_WORDS = { partHe: PART_HE, partEn: PART_EN, statusHe: STATUS_HE, statusEn: STATUS_EN } as const;

const YEAR_END = 4, MONTH_FROM = 5, MONTH_END = 7, DAY_FROM = 8;
/** 'YYYY-MM-DD' as 'DD/MM/YYYY'. */
const shown = (day: string): string => `${day.slice(DAY_FROM, ISO_DAY_LEN)}/${day.slice(MONTH_FROM, MONTH_END)}/${day.slice(0, YEAR_END)}`;
const isTracked = (p: Rec): boolean => {
  if (!p || p.deletedAt) return false;
  const st = stageOfPlayer(p as { stage?: unknown; status?: unknown });
  return st === 'represented' || st === 'in_process';
};

/**
 * The 'injury_return' and 'injury_repeat' alerts of these players on a day
 * (represented and in-process players). The record is the player's id and
 * name plus `injuryId` (recordOf); dueDate is the expected return (null for a repeat). `matches`
 * (the match documents) only add the matches missed to the late-return line.
 */
export function injuryAlerts(players: Array<Record<string, unknown>>, matches: Array<Record<string, unknown>>, today: string): Alert[] {
  return (players || []).filter(isTracked).flatMap((p) => [...lateAlerts(p, matches, today), ...repeatAlerts(p, today)]);
}

const subjectOf = (p: Rec) => ({ kind: 'player' as const, id: String(p.id ?? ''), name: playerName(p as { name?: unknown; fullName?: unknown; playerName?: unknown }) });
/**
 * The alert's record: the player's id and name and the injury it is about, never the whole player (his
 * injuries and notes are health data, and the alert is kept and sent on: alert-keys, send-alerts, the
 * nightly snapshot). Everything that reads an injury alert needs only these.
 */
const recordOf = (p: Rec, injuryId: unknown) => ({ id: String(p.id ?? ''), name: subjectOf(p).name, injuryId });

/** One 'injury_return' alert per open injury whose expected return has passed. */
function lateAlerts(p: Rec, matches: Array<Record<string, unknown>>, today: string): Alert[] {
  return injuryState(p, today).lateReturn.map((i): Alert => {
    const back = i.expectedReturn as string;
    const late = daysBetween(back, today);
    const missed = matches && matches.length ? missedMatchesOf(p, i, matches, today) : 0;
    return {
      type: 'injury_return', severity: late >= INJURY_CRITICAL_DAYS ? 'critical' : 'warning', days: -late, dueDate: back, overdue: true,
      subject: subjectOf(p), record: recordOf(p, i.id),
      proof: {
        he: `${PART_HE[i.bodyPart]}: היה צפוי לחזור ב-${shown(back)}, ועדיין מסומן ${STATUS_HE[i.status]}${missed ? ` · ${missed} משחקים בחוץ` : ''}`,
        en: `${PART_EN[i.bodyPart]}: expected back on ${shown(back)}, still marked ${STATUS_EN[i.status]}${missed ? ` · ${missed} matches missed` : ''}`,
      },
    };
  });
}

/** The 'injury_repeat' alert, for 30 days after the newest injury of the repeat. */
function repeatAlerts(p: Rec, today: string): Alert[] {
  const rep = repeatsOf(p, today);
  if (!rep) return [];
  const newest = rep.injuries[0];
  const ago = daysSince(newest.date, today);
  if (ago < 0 || ago > REPEAT_ALERT_DAYS) return [];
  const part = rep.part as BodyPart | undefined;
  const proof = part
    ? { he: `פציעה חוזרת: ${PART_HE[part]}, ${rep.count} פעמים בשנה האחרונה`, en: `Repeat injury: ${PART_EN[part]}, ${rep.count} times in the last year` }
    : { he: `פציעה חוזרת: ${rep.count} פציעות בשנה האחרונה`, en: `Repeat injury: ${rep.count} injuries in the last year` };
  return [{ type: 'injury_repeat', severity: 'warning', days: -ago, dueDate: null, overdue: false, subject: subjectOf(p), record: recordOf(p, newest.id), proof }];
}

// ── hints ──────────────────────────────────────────────────────────────────────

/** The day after which a new hint may come: his last return (or the day of a returned injury that has none). */
function lastBack(injuries: Injury[]): string {
  return injuries.filter((i) => i.status === 'returned').reduce<string>((m, i) => {
    const d = i.returnedAt || i.date;
    return d > m ? d : m;
  }, '');
}

const TITLE_MAX = 200;

/**
 * The hints from media and matches for represented players with no open
 * injury, newest first (see the header). `media` are player_media rows
 * ({ key | id, playerId, kind, date, title, url, hidden }); `matchRows` the
 * match documents (or rows with playerId). A source an injury was already
 * logged from (its sourceRef) gives no hint again.
 */
export function injuryHints(input: {
  players: Array<Record<string, unknown>>;
  media: Array<Record<string, unknown>>;
  matchRows: Array<Record<string, unknown>>;
  today: string;
}): InjuryHint[] {
  const { players = [], media = [], matchRows = [], today } = input || ({} as typeof input);
  return players
    .filter((p) => p && !p.deletedAt && String(p.id ?? '') && stageOfPlayer(p as { stage?: unknown; status?: unknown }) === 'represented')
    .flatMap((p) => hintsOfPlayer(p, media, matchRows, today))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

/** One player's hints: none while an injury is open. */
function hintsOfPlayer(p: Rec, media: Array<Record<string, unknown>>, matchRows: Array<Record<string, unknown>>, today: string): InjuryHint[] {
  const pid = String(p.id ?? '');
  const all = injuriesOf(p);
  if (all.some((i) => i.status !== 'returned')) return [];
  const after = lastBack(all);
  const fresh = (day: string) => { const d = daysSince(day, today); return d >= 0 && d <= HINT_DAYS; };
  const usedMedia = new Set(all.map((i) => i.sourceRef?.mediaId).filter(Boolean));
  const usedMatch = new Set(all.map((i) => i.sourceRef?.matchId).filter(Boolean));

  const fromMedia = media.flatMap((m): InjuryHint[] => {
    if (!m || String(m.playerId ?? '') !== pid || m.kind !== 'injury' || m.hidden) return [];
    const key = text(m.key ?? m.id, REF_MAX);
    const date = toDateStr(m.date);
    if (!key || !date || !fresh(date) || (after && date <= after) || usedMedia.has(key)) return [];
    return [{ id: `media:${key}`, playerId: pid, kind: 'media', date, mediaId: key,
      ...(m.title ? { title: text(m.title, TITLE_MAX) } : {}), ...(typeof m.url === 'string' && m.url ? { url: m.url } : {}) }];
  });

  const run = rowsOf(matchRows, pid).filter((r) => r.date <= today).slice(0, MATCH_RUN);
  const benched = run.length === MATCH_RUN && run.every((r) => num(r.stat?.minutes) === 0);
  const newest = run[0];
  const oldest = run[run.length - 1];
  const fromMatches: InjuryHint[] = benched && fresh(newest.date) && !(after && oldest.date <= after) && !usedMatch.has(newest.matchId)
    ? [{ id: `match:${pid}:${newest.matchId}`, playerId: pid, kind: 'match', date: newest.date, matchIds: run.map((r) => r.matchId) }]
    : [];
  return [...fromMedia, ...fromMatches];
}

/** The hint id an injury was logged from (its source and sourceRef), or '' (for the hint state). */
export function hintIdOf(playerId: string, injury: Injury | null | undefined): string {
  if (!injury || !injury.sourceRef) return '';
  if (injury.source === 'media' && injury.sourceRef.mediaId) return `media:${injury.sourceRef.mediaId}`;
  if (injury.source === 'match' && injury.sourceRef.matchId) return `match:${playerId}:${injury.sourceRef.matchId}`;
  return '';
}
