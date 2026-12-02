// Prospect ranking (wave 5, idea 9, package C). Pure, no I/O, no model.
//
// The pipeline players (stage tracking or in_process, as stageOfPlayer reads
// it) ranked by a plain weighted sum of eight factors, each read from stored
// fields and each either a value 0..1 or unknown:
//
//   score    = 100 × Σ(weight × value) ÷ Σ(weight of the known factors), one decimal
//   coverage = Σ(weight known) ÷ Σ(all weights); lowData when coverage < RANK_LIMITS.lowData
//
// An unknown factor is left out and the weights of the known ones are rescaled,
// so a row is the average of what is known about the player, and its coverage
// says how much that is. Low-data rows sort after the others at an equal score
// and are never hidden. Every factor gives its value, its points (its share of
// the score: the points of a row add up to its score) and a one-line reason in
// Hebrew and English built from the fields, plus the same facts as data
// (`facts`) for a screen in another language. Free text (notes) is never read,
// and no requirement's budget ever reaches a reason: the `need` factor uses
// the matching engine's score only as a number.
//
// Weights live in settings/prospectRank ({ weights, updatedAt, updatedBy });
// a missing document means the defaults; all weights at zero is refused and
// the defaults are used (cleanRankWeights).
import { isEuropean, natTeamStatusOf } from '../constants.js';
import { stageOfPlayer, playerName, categoryFromPlayer, CATEGORIES } from '../stages.js';
import { clubKey } from '../clubs.js';
import { toDateStr, daysBetween } from './dates.js';
import { scoreRequirement } from './matching.js';
import { playerMatchRows, seasonOf, hasStat, type MatchLike, type PlayerMatchStat } from './matchStats.js';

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

// ── The value tables (plan 6). Each is the whole rule of its factor. ──

/** Age in whole years → value: up to 19 → 1, 20-21 → 0.85, 22-23 → 0.65, 24-25 → 0.45, 26-27 → 0.25, 28+ → 0.1. */
const AGE_TEEN = 19;
const AGE_21 = 21;
const AGE_23 = 23;
const AGE_25 = 25;
const AGE_27 = 27;
const V_AGE_21 = 0.85;
const V_AGE_23 = 0.65;
const V_AGE_25 = 0.45;
const V_AGE_27 = 0.25;
export const RANK_AGE_TABLE: ReadonlyArray<readonly [number, number]> = [
  [AGE_TEEN, 1], [AGE_21, V_AGE_21], [AGE_23, V_AGE_23], [AGE_25, V_AGE_25], [AGE_27, V_AGE_27],
];
const AGE_OLDER = 0.1;

/**
 * The `level` factor, read from the values the app really stores (read on
 * wave5/base, not inferred):
 *   leagueTier: the Players, Pipeline and Requirements forms and Golda
 *     (wa-agent inList LEAGUE_TIERS) write '1st' | '2nd' | '3rd' | '4th' | '5th+';
 *     older records, the dev fixtures and LEAGUE_TIER_VALUES carry 'Tier 1' … 'Tier 5+';
 *     a TM Watch find carries a number (1..6). The first digit is the tier, as
 *     engines/matching.ts reads it. With leagueMode 'manual' the league is free
 *     text (leagueManual) and any leftover leagueTier is not shown, so it is not read.
 *   natTeamStatus: 'Current Senior' | 'Former Senior' | 'Current Youth' | 'Former Youth'
 *     (NAT_TEAM_STATUS); '' and the legacy 'None' mean no national team (natTeamStatusOf).
 * value = tier value + national-team bonus, at most 1. With no tier but a
 * national team the value comes from the national team alone (RANK_LEVEL_NAT_ONLY).
 */
const TIER_1 = 1;
const TIER_2 = 2;
const TIER_3 = 3;
const V_TIER_2 = 0.7;
const V_TIER_3 = 0.45;
export const RANK_LEVEL_TIERS: Readonly<Record<number, number>> = { [TIER_1]: 1, [TIER_2]: V_TIER_2, [TIER_3]: V_TIER_3 };
const TIER_LOWER = 0.25;
const BONUS_SENIOR = 0.2;
const BONUS_FORMER_SENIOR = 0.15;
const BONUS_YOUTH = 0.1;
const BONUS_FORMER_YOUTH = 0.05;
export const RANK_LEVEL_NAT_BONUS: Readonly<Record<string, number>> = {
  'Current Senior': BONUS_SENIOR, 'Former Senior': BONUS_FORMER_SENIOR, 'Current Youth': BONUS_YOUTH, 'Former Youth': BONUS_FORMER_YOUTH,
};
const ONLY_SENIOR = 0.9;
const ONLY_FORMER_SENIOR = 0.7;
const ONLY_YOUTH = 0.6;
const ONLY_FORMER_YOUTH = 0.45;
export const RANK_LEVEL_NAT_ONLY: Readonly<Record<string, number>> = {
  'Current Senior': ONLY_SENIOR, 'Former Senior': ONLY_FORMER_SENIOR, 'Current Youth': ONLY_YOUTH, 'Former Youth': ONLY_FORMER_YOUTH,
};
const NAT_HE: Readonly<Record<string, string>> = {
  'Current Senior': 'נבחרת בוגרת', 'Former Senior': 'נבחרת בוגרת בעבר', 'Current Youth': 'נבחרת נוער', 'Former Youth': 'נבחרת נוער בעבר',
};
const NAT_EN: Readonly<Record<string, string>> = {
  'Current Senior': 'senior national team', 'Former Senior': 'former senior national team',
  'Current Youth': 'youth national team', 'Former Youth': 'former youth national team',
};

/** A full match, for minutes ÷ (matches × 90). */
const MATCH_MINUTES = 90;

/** contractEnd in days from today → value: within 6 months → 1, 12 → 0.7, 24 → 0.4, later → 0.2. An end already past or a free agent → 1. */
const DAYS_6M = 183;
const DAYS_12M = 365;
const DAYS_24M = 730;
const V_12M = 0.7;
const V_24M = 0.4;
export const RANK_CONTRACT_TABLE: ReadonlyArray<readonly [number, number]> = [[DAYS_6M, 1], [DAYS_12M, V_12M], [DAYS_24M, V_24M]];
const CONTRACT_LATER = 0.2;
const DAYS_PER_MONTH = 30.44;

/** Stage in process → 1; tracking with a touch in the last 30 days → 0.6; else 0.3. */
const PROGRESS_IN_PROCESS = 1;
const PROGRESS_TOUCHED = 0.6;
const PROGRESS_IDLE = 0.3;
export const RANK_TOUCH_DAYS = 30;

/** An EU nationality, Israeli, or a Jewish-abroad candidate (eligible for Israeli citizenship) → 1; else 0.3. */
const PASSPORT_YES = 1;
const PASSPORT_NO = 0.3;
const ISRAEL = 'Israel';

/** The profile fields whose share present is the `profile` value. */
export const RANK_PROFILE_FIELDS = ['videoLink', 'profileLink', 'primaryPosition', 'height', 'foot'] as const;

/** Every stored field whose absence the ranking lists in `missing` (in this order). */
export const RANK_MISSING_FIELDS = ['dob', 'leagueTier', 'matches', 'contractEnd', 'nationalities', ...RANK_PROFILE_FIELDS] as const;

const PERCENT = 100;
const ONE_DECIMAL = 10;
const COVERAGE_PLACES = 1000;
const NOON_UTC = 'T12:00:00Z';

export interface RankFactorRow {
  factor: RankFactor;
  value: number | null;      // 0..1, null when unknown
  weight: number;
  points: number;
  why: { he: string; en: string };
  /** The facts the reason is built from, for a screen in another language. */
  facts?: Record<string, string | number | boolean>;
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
  /** Match documents (with playerStats, as lib and the Matches page read them) or flat rows { playerId, date, stat }. */
  matchRows?: Array<Record<string, unknown>>;
  today: string;
  filter?: RankFilter;
  /**
   * When the agency last reached about a player: contact touches and timeline
   * entries that name him ({ playerId, at }). Only the `progress` factor reads
   * them (a touch in the last RANK_TOUCH_DAYS days). Optional: without them a
   * candidate in tracking counts as not touched, unless one of his linked clubs
   * was linked in those days.
   */
  touches?: Array<{ playerId?: unknown; at?: unknown }>;
}

type Rec = Record<string, unknown>;
const str = (v: unknown): string => (v == null ? '' : String(v).trim());
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const round1 = (n: number): number => Math.round(n * ONE_DECIMAL) / ONE_DECIMAL;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The weights to rank with: each 0..100 (whole numbers), a missing or unreadable
 * one takes its default. All at zero is refused: the defaults are used and
 * `usedDefaults` says so.
 */
export function cleanRankWeights(raw: unknown): { weights: RankWeights; usedDefaults: boolean } {
  const src = raw && typeof raw === 'object' ? raw as Rec : {};
  const read = (f: RankFactor): number => {
    const v = src[f];
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return isNum(n) ? Math.round(Math.min(RANK_WEIGHT_MAX, Math.max(0, n))) : DEFAULT_RANK_WEIGHTS[f];
  };
  const out = Object.fromEntries(RANK_FACTORS.map((f) => [f, read(f)])) as RankWeights;
  if (RANK_FACTORS.every((f) => out[f] === 0)) return { weights: { ...DEFAULT_RANK_WEIGHTS }, usedDefaults: true };
  return { weights: out, usedDefaults: false };
}

/** Whole years from `dob` to `today` ('YYYY-MM-DD'); null when unreadable or not in the past. */
export function rankAge(dob: unknown, today: string): number | null {
  const b = toDateStr(dob);
  if (!b || b >= today) return null;
  const [by, bm, bd] = b.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const age = ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
  return age >= 0 ? age : null;
}

/** True for a pipeline player the ranking lists: tracking or in process, not in the recycle bin. */
export const isProspect = (p: Rec): boolean => {
  if (!p || p.deletedAt) return false;
  const st = stageOfPlayer(p as { stage?: unknown; status?: unknown });
  return st === 'tracking' || st === 'in_process';
};

/** The tier number of a stored leagueTier ('1st', 'Tier 2', '5th+', 3), or null. */
export function leagueTierOf(p: Rec): { tier: number; label: string } | null {
  if (str(p.leagueMode) === 'manual') return null;
  const raw = p.leagueTier;
  if (isNum(raw)) return raw >= 1 ? { tier: Math.floor(raw), label: String(Math.floor(raw)) } : null;
  const s = str(raw);
  // The first run of digits: matches '2' in '2nd' and '5' in 'Tier 5+'; rejects 'Tier' and '' (no digit).
  // Try it: https://regex101.com/?regex=%5Cd%2B&testString=2nd%0ATier%205%2B%0ATier
  const m = /\d+/.exec(s);
  if (!m || Number(m[0]) < 1) return null;
  const tier = Number(m[0]);
  // A plus sign anywhere ('5th+', 'Tier 5+') keeps "5+" as the label; '5th' does not.
  return { tier, label: s.includes('+') ? `${tier}+` : String(tier) };
}

const positionsOf = (p: Rec): string[] => [str(p.primaryPosition), ...arr(p.secondaryPositions).map(str)].filter(Boolean);

/** Open: not deleted, status open (or none), and not past its validUntil. */
export const isOpenRequirement = (r: Rec, today: string): boolean =>
  !!r && !r.deletedAt && (str(r.status) || 'open') === 'open' && !(str(r.validUntil) && str(r.validUntil) < today);

/** The player's rows of this season: from match documents (playerStats) or flat rows. */
function seasonRows(matchRows: Rec[], playerId: string, season: string): PlayerMatchStat[] {
  const docs = matchRows.filter((m) => m && typeof m.playerStats === 'object' && m.playerStats !== null);
  const fromDocs = playerMatchRows(docs as MatchLike[], playerId).filter((r) => r.season === season).map((r) => r.stat);
  const flat = matchRows
    .filter((m) => m && !m.playerStats && str(m.playerId) === playerId && !m.deletedAt)
    .filter((m) => seasonOf(m.date) === season && hasStat(m.stat as PlayerMatchStat))
    .map((m) => m.stat as PlayerMatchStat);
  return [...fromDocs, ...flat];
}

interface NeedHit { score: number; club: string; position: string; requirementId: string }

type FactorOut = { value: number | null; why: { he: string; en: string }; facts: Record<string, string | number | boolean>; missing?: string[] };

function ageFactor(p: Rec, today: string): FactorOut {
  const age = rankAge(p.dob, today);
  if (age === null) return { value: null, why: { he: 'אין תאריך לידה', en: 'No date of birth' }, facts: {}, missing: ['dob'] };
  const hit = RANK_AGE_TABLE.find(([max]) => age <= max);
  return { value: hit ? hit[1] : AGE_OLDER, why: { he: `גיל ${age}`, en: `Age ${age}` }, facts: { age } };
}

function levelFactor(p: Rec): FactorOut {
  const t = leagueTierOf(p);
  const nat = natTeamStatusOf(p.natTeamStatus);
  const known = nat in RANK_LEVEL_NAT_BONUS ? nat : '';
  const natHe = known ? `, ${NAT_HE[known]}` : '';
  const natEn = known ? `, ${NAT_EN[known]}` : '';
  if (t) {
    const base = RANK_LEVEL_TIERS[t.tier] ?? TIER_LOWER;
    const value = Math.min(1, base + (known ? RANK_LEVEL_NAT_BONUS[known] : 0));
    return { value, why: { he: `ליגה בדרג ${t.label}${natHe}`, en: `League tier ${t.label}${natEn}` }, facts: { tier: t.label, ...(known ? { nat: known } : {}) } };
  }
  if (known) {
    return { value: RANK_LEVEL_NAT_ONLY[known], why: { he: `דרג הליגה לא ידוע${natHe}`, en: `League tier unknown${natEn}` }, facts: { nat: known }, missing: ['leagueTier'] };
  }
  return { value: null, why: { he: 'אין דרג ליגה ואין נבחרת', en: 'No league tier and no national team' }, facts: {}, missing: ['leagueTier'] };
}

function minutesFactor(stats: PlayerMatchStat[]): FactorOut {
  if (!stats.length) return { value: null, why: { he: 'אין משחקים העונה', en: 'No matches this season' }, facts: {}, missing: ['matches'] };
  const minutes = stats.reduce((s, x) => s + (isNum(x.minutes) && x.minutes > 0 ? x.minutes : 0), 0);
  const n = stats.length;
  const value = Math.min(1, minutes / (n * MATCH_MINUTES));
  return { value, why: { he: `${minutes} דקות ב-${n} משחקים העונה`, en: `${minutes} minutes in ${n} matches this season` }, facts: { minutes, matches: n } };
}

function needFactor(hit: NeedHit | null | undefined, anyOpen: boolean): FactorOut {
  if (!anyOpen) return { value: null, why: { he: 'אין דרישה פתוחה', en: 'No open request' }, facts: {} };
  if (!hit) return { value: 0, why: { he: 'לא מתאים לאף דרישה פתוחה', en: 'Fits no open request' }, facts: { fit: false } };
  const posHe = hit.position || 'כל עמדה';
  const posEn = hit.position || 'any position';
  const club = hit.club || '—';
  return {
    value: hit.score / PERCENT,
    why: { he: `התאמה ${hit.score} לדרישה של ${club} (${posHe})`, en: `Fit ${hit.score} for ${club}'s request (${posEn})` },
    facts: { fit: true, score: hit.score, club, position: hit.position, requirementId: hit.requirementId },
  };
}

function contractFactor(p: Rec, today: string): FactorOut {
  const end = toDateStr(p.contractEnd);
  if (end) {
    const days = daysBetween(today, end);
    if (days < 0) return { value: 1, why: { he: 'החוזה הסתיים', en: 'Contract ended' }, facts: { ended: true, end } };
    const hit = RANK_CONTRACT_TABLE.find(([max]) => days <= max);
    const months = Math.max(0, Math.round(days / DAYS_PER_MONTH));
    return { value: hit ? hit[1] : CONTRACT_LATER, why: { he: `החוזה מסתיים בעוד ${months} חודשים`, en: `Contract ends in ${months} months` }, facts: { months, end } };
  }
  if (str(p.contractStatus) === 'Free') return { value: 1, why: { he: 'שחקן חופשי', en: 'Free agent' }, facts: { free: true } };
  return { value: null, why: { he: 'אין תאריך סיום חוזה', en: 'No contract end date' }, facts: {}, missing: ['contractEnd'] };
}

function progressFactor(p: Rec, lastTouch: string | null, today: string): FactorOut {
  const st = stageOfPlayer(p as { stage?: unknown; status?: unknown });
  const status = str(p.status);
  if (st === 'in_process') {
    return { value: PROGRESS_IN_PROCESS, why: { he: status ? `בתהליך (${status})` : 'בתהליך', en: status ? `In process (${status})` : 'In process' }, facts: { stage: st, status } };
  }
  const days = lastTouch ? daysBetween(lastTouch, today) : null;
  if (days !== null && days >= 0 && days <= RANK_TOUCH_DAYS) {
    return { value: PROGRESS_TOUCHED, why: { he: `במעקב, קשר לפני ${days} ימים`, en: `Tracking, contact ${days} days ago` }, facts: { stage: st, touchDays: days } };
  }
  return { value: PROGRESS_IDLE, why: { he: `במעקב, בלי קשר ב-${RANK_TOUCH_DAYS} הימים האחרונים`, en: `Tracking, no contact in the last ${RANK_TOUCH_DAYS} days` }, facts: { stage: st } };
}

function passportFactor(p: Rec): FactorOut {
  const nats = arr(p.nationalities).map(str).filter(Boolean);
  const eu = nats.find((n) => isEuropean([n]));
  if (eu) return { value: PASSPORT_YES, why: { he: `דרכון אירופי (${eu})`, en: `EU passport (${eu})` }, facts: { kind: 'eu', country: eu } };
  if (nats.includes(ISRAEL)) return { value: PASSPORT_YES, why: { he: 'ישראלי', en: 'Israeli' }, facts: { kind: 'israel' } };
  if (categoryFromPlayer(p) === 'jewish') {
    return { value: PASSPORT_YES, why: { he: 'זכאי לאזרחות ישראלית (יהודי בחו"ל)', en: 'Eligible for Israeli citizenship (Jewish abroad)' }, facts: { kind: 'jewish' } };
  }
  if (!nats.length) return { value: null, why: { he: 'אין אזרחות', en: 'No nationality' }, facts: {}, missing: ['nationalities'] };
  const list = nats.join(', ');
  return { value: PASSPORT_NO, why: { he: `${list}: בלי דרכון אירופי או ישראלי`, en: `${list}: no EU or Israeli passport` }, facts: { kind: 'other', countries: list } };
}

function profileFactor(p: Rec): FactorOut {
  const has = (f: string): boolean => {
    const v = p[f];
    return isNum(v) ? v > 0 : !!str(v);
  };
  const absent = RANK_PROFILE_FIELDS.filter((f) => !has(f));
  const present = RANK_PROFILE_FIELDS.length - absent.length;
  const of = RANK_PROFILE_FIELDS.length;
  return {
    value: present / of,
    why: { he: `${present} מתוך ${of} פרטי פרופיל`, en: `${present} of ${of} profile fields` },
    facts: { present, of },
    missing: absent,
  };
}

/** The latest touch day per player, from opts.touches and the player's linked clubs. */
function lastTouches(players: Rec[], touches: RankOptions['touches']): Map<string, string> {
  const fromTouches = (touches || []).filter(Boolean).map((t) => [str(t.playerId), toDateStr(t.at)] as const);
  const fromClubs = players.flatMap((p) => arr(p.linkedClubs).map((c) => [str(p.id), toDateStr((c as Rec)?.linkedAt)] as const));
  return [...fromTouches, ...fromClubs]
    .filter((x): x is readonly [string, string] => !!x[0] && !!x[1])
    .reduce((out, [id, d]) => (!out.has(id) || (out.get(id) as string) < d ? out.set(id, d) : out), new Map<string, string>());
}

/** The requirements the `need` factor scores against, after the club / requirement filter. */
function needScope(requirements: Rec[], today: string, filter: RankFilter): Rec[] {
  if (filter.requirementId) return requirements.filter((r) => r && !r.deletedAt && str(r.id) === filter.requirementId);
  const open = requirements.filter((r) => isOpenRequirement(r, today));
  const k = clubKey(filter.club);
  if (!filter.club) return open;
  return open.filter((r) => (k && clubKey(r.clubName) === k) || (str(r.clubId) && str(r.clubId) === str(filter.club)));
}

/** The pipeline players ranked by the weighted sum, at most RANK_LIMITS.max rows. */
export function rankProspects(players: Array<Record<string, unknown>>, opts: RankOptions): RankRow[] {
  const today = toDateStr(opts && opts.today) as string;
  if (!today) return [];
  const filter: RankFilter = (opts && opts.filter) || {};
  const { weights } = cleanRankWeights(opts.weights || {});
  const now = new Date(`${today}${NOON_UTC}`);
  const season = seasonOf(today) as string;
  const matchRows = arr(opts.matchRows) as Rec[];
  const requirements = arr(opts.requirements) as Rec[];

  let pool: Array<Rec & { id: string }> = arr(players)
    .filter((p): p is Rec => !!p && typeof p === 'object' && isProspect(p as Rec))
    .map((p) => ({ ...p, id: str(p.id) }));
  const pos = str(filter.position).toUpperCase();
  const pipeline = (CATEGORIES as readonly string[]).includes(str(filter.pipeline)) ? str(filter.pipeline) : '';
  if (pipeline) pool = pool.filter((p) => categoryFromPlayer(p as Rec) === pipeline);
  if (isNum(filter.maxAge)) pool = pool.filter((p) => { const a = rankAge(p.dob, today); return a !== null && a <= (filter.maxAge as number); });

  // The need factor: the best fit per player over the requirements in scope.
  const scope = needScope(requirements, today, filter);
  const best = scope
    .flatMap((r) => scoreRequirement(r, pool, now).map((m) => ({ playerId: m.playerId, hit: { score: m.score, club: str(r.clubName), position: str(r.requiredPosition), requirementId: str(r.id) } })))
    .reduce((acc, { playerId, hit }) => {
      const prev = acc.get(playerId);
      return !prev || hit.score > prev.score ? acc.set(playerId, hit) : acc;
    }, new Map<string, NeedHit>());
  // One named requirement: the players it rules out (gender) are not listed, and
  // with no position asked its position is the position looked at.
  const named = filter.requirementId ? scope[0] : null;
  if (named) pool = pool.filter((p) => best.has(p.id));
  const wantPos = pos || (named ? str(named.requiredPosition).toUpperCase() : '');
  if (wantPos) pool = pool.filter((p) => positionsOf(p).map((x) => x.toUpperCase()).includes(wantPos));

  const touched = lastTouches(pool, opts.touches);
  const totalWeight = RANK_FACTORS.reduce((s, f) => s + weights[f], 0);

  const rows: RankRow[] = pool.map((p) => {
    const outs: Record<RankFactor, FactorOut> = {
      age: ageFactor(p, today),
      level: levelFactor(p),
      minutes: minutesFactor(seasonRows(matchRows, p.id, season)),
      need: needFactor(best.get(p.id), scope.length > 0),
      contract: contractFactor(p, today),
      progress: progressFactor(p, touched.get(p.id) || null, today),
      passport: passportFactor(p),
      profile: profileFactor(p),
    };
    const known = RANK_FACTORS.filter((f) => outs[f].value !== null);
    const knownWeight = known.reduce((s, f) => s + weights[f], 0);
    const sum = known.reduce((s, f) => s + weights[f] * (outs[f].value as number), 0);
    const score = knownWeight > 0 ? round1((PERCENT * sum) / knownWeight) : 0;
    const coverage = totalWeight > 0 ? Math.round((knownWeight / totalWeight) * COVERAGE_PLACES) / COVERAGE_PLACES : 0;
    const factors: RankFactorRow[] = RANK_FACTORS.map((f) => {
      const o = outs[f];
      const value = o.value === null ? null : Math.round(o.value * COVERAGE_PLACES) / COVERAGE_PLACES;
      const points = o.value === null || knownWeight <= 0 ? 0 : round1((PERCENT * weights[f] * o.value) / knownWeight);
      return { factor: f, value, weight: weights[f], points, why: o.why, facts: o.facts };
    });
    const missingSet = new Set(RANK_FACTORS.flatMap((f) => outs[f].missing || []));
    const missing = RANK_MISSING_FIELDS.filter((f) => missingSet.has(f));
    return { id: p.id, name: playerName(p as Rec), score, coverage, lowData: coverage < RANK_LIMITS.lowData, factors, missing };
  });

  rows.sort((a, b) => b.score - a.score
    || Number(a.lowData) - Number(b.lowData)
    || b.coverage - a.coverage
    || a.name.localeCompare(b.name)
    || a.id.localeCompare(b.id));
  return rows.slice(0, RANK_LIMITS.max);
}
