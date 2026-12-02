// Injury tracking (wave 5, idea 7, package B). Pure, no I/O.
//
// The scaffold's stub: the types and constants of plan 3.3 with empty answers,
// so the alerts engine, the schemas, the app and lib/golda-injuries.js can call
// them before the package lands. Package B fills the functions.
//
// Stored on the player: players/{id}.injuries[] (≤ 30, newest first).
//   cleanInjury(raw)                        → Injury | null
//   openInjuries(player)                    → Injury[]   status !== 'returned'
//   injuryState(player, today)              → { open, lateReturn, daysOut }
//   repeatsOf(player, today)                → { part?, count, injuries } | null
//   missedMatches(injury, matchRows, today) → number
//   injuryAlerts(players, matches, today)   → Alert[]    'injury_return' (critical when 7+ days late, else warning),
//                                                         'injury_repeat' (warning, for 30 days after the injury that made it)
//   injuryHints({ players, media, matchRows, today }) → InjuryHint[]
// Media and match data are hints only: a hint never writes an injury.
// Health data stays inside the team (never on a public page, CV, website or the player's own Golda).
import type { Alert } from './alerts.js';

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

/** One injury as stored, cleaned and bounded; null when it is not one (stub: none). */
export function cleanInjury(raw: unknown): Injury | null {
  return null;
}

/** The player's injuries that are not marked returned (stub: none). */
export function openInjuries(player: Record<string, unknown> | null | undefined): Injury[] {
  return [];
}

/** The player's injury state on a day (stub: empty). */
export function injuryState(player: Record<string, unknown> | null | undefined, today: string): InjuryStateResult {
  return { open: [], lateReturn: [], daysOut: null };
}

/** A repeat: the same body part twice, or any three, within 365 days (stub: none). */
export function repeatsOf(player: Record<string, unknown> | null | undefined, today: string): InjuryRepeat | null {
  return null;
}

/** The matches the player missed while this injury was open (stub: 0). */
export function missedMatches(injury: Injury, matchRows: Array<Record<string, unknown>>, today: string): number {
  return 0;
}

/** The 'injury_return' and 'injury_repeat' alerts of these players on a day (stub: none). */
export function injuryAlerts(players: Array<Record<string, unknown>>, matches: Array<Record<string, unknown>>, today: string): Alert[] {
  return [];
}

/** The hints from media and matches for players with no open injury (stub: none). */
export function injuryHints(input: {
  players: Array<Record<string, unknown>>;
  media: Array<Record<string, unknown>>;
  matchRows: Array<Record<string, unknown>>;
  today: string;
}): InjuryHint[] {
  return [];
}
