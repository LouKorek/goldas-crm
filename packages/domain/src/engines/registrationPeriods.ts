// Registration periods (transfer windows, RSTP art. 6) as sourced claims:
// every source's dates are kept side by side, one is displayed, and the
// countdown uses the cautious date when sources disagree (plan 6.4 and 6.5).
//
// Pure functions: the windows screen (through netlify/functions/fifa-windows),
// Golda's transfer_windows tool, the weekly check and the deal desk (package
// D) all call the same code, so the screen and WhatsApp give the same days.
import type { RuleOutcome, RuleSource } from '../constants.js';
import { daysBetween } from './dates.js';

export type WindowCategory = 'men' | 'women' | 'amateur';
export const WINDOW_CATEGORIES: readonly WindowCategory[] = ['men', 'women', 'amateur'];
/** fifa_tool: FIFA's page or its CSV (the TMS dates); association: its own publication; unofficial: anything else. */
export type ClaimSource = 'fifa_tool' | 'association' | 'unofficial';
export const CLAIM_SOURCES: readonly ClaimSource[] = ['fifa_tool', 'association', 'unofficial'];

/** One source's statement of a period's dates; never overwritten. */
export interface WindowClaim {
  source: ClaimSource;
  opens: string;
  closes: string;
  /** A closing hour, only from an association or unofficial claim. */
  closesAt?: string;
  readOn: string;
  by: string;
  url?: string;
  note?: string;
  /** When the same dates were first read (a later import that confirms them moves readOn only). */
  firstReadOn?: string;
}

/** One registration period of one association and category. */
export interface WindowPeriod {
  id: string;
  category: WindowCategory;
  claims: WindowClaim[];
  resolved?: { use: ClaimSource; by: string; at: string; note?: string } | null;
}

/** One association's document in fifa_windows. */
export interface AssocWindows {
  code: string;
  name: string;
  confederation: string;
  /** The values of clubs.country / leagueCountry that map to this association. */
  countries: string[];
  season?: { from: string; to: string };
  /** The season per category as FIFA's CSV gives it (it may differ by category). */
  seasons?: Partial<Record<WindowCategory, { label?: string; from: string; to: string }>>;
  periods: WindowPeriod[];
  updatedBy?: string;
  updatedAt?: string;
}

export interface EffectivePeriod {
  /** The displayed dates. */
  opens: string;
  closes: string;
  closesAt: string;
  conflict: boolean;
  /** The claim the displayed dates come from. */
  used: WindowClaim | null;
  claims: WindowClaim[];
  /** The source of closesAt ('' when there is no hour). */
  closesAtFrom?: ClaimSource | '';
  /** The dates the countdown uses: the latest opening and the earliest closing among the sources, unless an admin chose one. */
  countdown?: { opens: string; closes: string };
  /** An admin chose which source to use. */
  resolved?: boolean;
  /** Only an unofficial source gives these dates. */
  unofficialOnly?: boolean;
}

export type WindowState = 'open' | 'closed' | 'after' | 'unknown';
export type WindowUrgency = 'neutral' | 'warning' | 'critical';

export interface PeriodStatus extends RuleOutcome {
  association: string | null;
  category: WindowCategory;
  state: WindowState;
  period: WindowPeriod | null;
  effective: EffectivePeriod | null;
  /** Whole days in Israel time, while open. */
  daysLeft: number | null;
  /** Whole days in Israel time, while closed with a next period on record. */
  daysToOpen: number | null;
  /** The cautious dates the countdown uses when sources disagree. */
  countdown: { opens: string; closes: string } | null;
  /** The association's name, when one was found. */
  associationName?: string;
  /** More than 14 days neutral, 14 to 4 warning, 3 to 0 critical (while open). */
  urgency?: WindowUrgency;
  /** The period that closed last, when the window is not open. */
  previous?: { period: WindowPeriod; effective: EffectivePeriod } | null;
}

export interface PeriodQuery {
  association?: string;
  country?: string;
  category: WindowCategory;
  /** YYYY-MM-DD in Israel time. */
  today: string;
}

// ── Limits of RSTP art. 6(2), in days (weeks × 7, counted inclusively) ──
const DAYS_PER_WEEK = 7;
const FIRST_PERIOD_MAX_WEEKS = 12;
const BOTH_PERIODS_MAX_WEEKS = 16;
export const PERIOD_MAX_DAYS = FIRST_PERIOD_MAX_WEEKS * DAYS_PER_WEEK;      // 84
export const SEASON_MAX_DAYS = BOTH_PERIODS_MAX_WEEKS * DAYS_PER_WEEK;      // 112
/** How long before a season's first day its first period may open (art. 6(2): after the previous competition period). */
const FIRST_PERIOD_LEAD_DAYS = 120;
/** A season has a first and a second registration period. */
const PERIODS_PER_SEASON = 2;
/** The colours of the countdown: more than 14 days neutral, 14 to 4 warning, 3 to 0 critical. */
export const URGENCY_WARNING_DAYS = 14;
export const URGENCY_CRITICAL_DAYS = 3;
/** 'YYYY-MM' of an ISO date. */
const MONTH_LENGTH = 7;
/** 'YYYY-MM-DD'. */
const ISO_DATE_LENGTH = 10;

// ── Sources ──────────────────────────────────────────────────────────────
// Art. 6 was read in both official PDFs on 2026-12-02 (the text of paragraphs
// 1 to 8 is the same in both). Circular 1936 was not among the files read, so
// its sentence about TMS dates stays unverified.
export const WINDOWS_READ_ON = '2026-12-02';
export const RSTP_NEW_EDITION_FROM = '2027-01-01';
export const FIFA_WINDOWS_PAGE = 'https://inside.fifa.com/transfer-system/player-transfers';
const RSTP = 'FIFA Regulations on the Status and Transfer of Players (RSTP)';
const RSTP_2025: RuleSource = {
  document: RSTP, edition: 'July 2025', article: 'art. 6 (p. 21)',
  url: 'https://digitalhub.fifa.com/m/4139b312ba9cfb4f/original/Regulations-on-the-Status-and-Transfer-of-Players-July-2025-edition.pdf',
  readOn: WINDOWS_READ_ON, status: 'verified',
};
const RSTP_2027: RuleSource = {
  document: RSTP, edition: 'January 2027', article: 'art. 6 (p. 23)',
  url: 'https://digitalhub.fifa.com/asset/e495d04b-ef95-4d07-ace2-ea4d7781d7de/Regulations-on-the-Status-and-Transfer-of-Players_January-2027.pdf',
  readOn: WINDOWS_READ_ON, status: 'verified',
};
export const CIRCULAR_1936: RuleSource = {
  document: 'FIFA circular no. 1936: RSTP, categorisation of clubs and registration periods (16 July 2025): "Only the dates included in TMS will be recognised by FIFA."',
  edition: '16 July 2025', article: '',
  url: 'https://digitalhub.fifa.com/m/4c9ae72afc774ad8/original/Circular-1936_RSTP-categorisation-of-clubs-and-registration-periods_EN.pdf',
  readOn: WINDOWS_READ_ON, status: 'unverified',
};
export const FIFA_WINDOWS_TOOL: RuleSource = {
  document: 'FIFA transfer windows page and its CSV: the dates each member association entered in TMS. FIFA assumes no responsibility for the accuracy of the dates the associations provide.',
  edition: '', article: '', url: FIFA_WINDOWS_PAGE, readOn: WINDOWS_READ_ON, status: 'guidance',
};

/** RSTP art. 6, the edition in force on `today` first (the text is the same in both). */
export function windowRuleSources(today: string): RuleSource[] {
  return today < RSTP_NEW_EDITION_FROM ? [RSTP_2025, RSTP_2027] : [RSTP_2027, RSTP_2025];
}

// ── Claims ───────────────────────────────────────────────────────────────
const SOURCE_RANK: Record<ClaimSource, number> = { fifa_tool: 0, association: 1, unofficial: 2 };

/** The newest claim of one source (by readOn; the later in the list on a tie). */
export function newestClaim(claims: WindowClaim[], source: ClaimSource): WindowClaim | null {
  return (claims || [])
    .filter((c) => c.source === source && c.opens && c.closes)
    .reduce<WindowClaim | null>((best, c) => (!best || String(c.readOn || '') >= String(best.readOn || '') ? c : best), null);
}

/** The newest claim of each source, official first. Older claims of a source are history, not a disagreement. */
export function currentClaims(claims: WindowClaim[]): WindowClaim[] {
  return CLAIM_SOURCES.map((s) => newestClaim(claims, s)).filter((c): c is WindowClaim => !!c);
}

/** The dates to show for one period, and whether its sources disagree. */
export function effectivePeriod(period: WindowPeriod): EffectivePeriod {
  const claims = Array.isArray(period?.claims) ? period.claims : [];
  const current = currentClaims(claims);
  if (!current.length) {
    return { opens: '', closes: '', closesAt: '', conflict: false, used: null, claims, closesAtFrom: '', countdown: undefined, resolved: false, unofficialOnly: false };
  }
  const chosen = period.resolved ? newestClaim(claims, period.resolved.use) : null;
  // FIFA's dates first (circular 1936: only the TMS dates are recognised for
  // international registrations), then the association's, then anything else.
  const [first] = [...current].sort((a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source]);
  const used = chosen || first;
  const conflict = new Set(current.map((c) => `${c.opens}|${c.closes}`)).size !== 1;
  const countdown = chosen
    ? { opens: chosen.opens, closes: chosen.closes }
    : {
      opens: current.reduce((m, c) => (c.opens > m ? c.opens : m), current[0].opens),
      closes: current.reduce((m, c) => (c.closes < m ? c.closes : m), current[0].closes),
    };
  // FIFA's tool gives dates only: an hour comes from another source's claim on the same closing day.
  let closesAt = ''; let closesAtFrom: ClaimSource | '' = '';
  if (used.source !== 'fifa_tool' && used.closesAt) { closesAt = used.closesAt; closesAtFrom = used.source; }
  else {
    const withHour = current.find((c) => c.source !== 'fifa_tool' && c.closesAt && c.closes === used.closes);
    if (withHour) { closesAt = String(withHour.closesAt); closesAtFrom = withHour.source; }
  }
  return {
    opens: used.opens, closes: used.closes, closesAt, closesAtFrom, conflict, used, claims, countdown,
    resolved: !!chosen, unofficialOnly: current.every((c) => c.source === 'unofficial'),
  };
}

/** A new period's id: the category and the month it opens ('men-2027-01'). */
export const periodId = (category: WindowCategory, opens: string): string => `${category}-${String(opens).slice(0, MONTH_LENGTH)}`;

/**
 * The period of the same category whose dates overlap [opens, closes] in any
 * of its claims, so a claim from another source joins the period it speaks
 * about even when the two disagree by a few days. Null when none does.
 */
export function matchPeriod(periods: WindowPeriod[], category: WindowCategory, opens: string, closes: string): WindowPeriod | null {
  return (periods || []).find((p) => p.category === category
    && (p.claims || []).some((c) => c.opens && c.closes && c.opens <= closes && opens <= c.closes)) || null;
}

// ── Associations ─────────────────────────────────────────────────────────
// Folds accents away so "Curaçao" and "Türkiye" match "Curacao" and "Turkiye":
// the class [\u0300-\u036f] matches the combining marks NFD splits off ("ç" -> "c" + U+0327), never a base letter ("c").
const norm = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** The association for a FIFA code or name, or for a club's country (through `countries`). Never a guess. */
export function associationFor(associations: AssocWindows[], q: { association?: string; country?: string }): AssocWindows | null {
  const list = Array.isArray(associations) ? associations : [];
  const a = norm(q.association);
  if (a) {
    const hit = list.find((x) => norm(x.code) === a || norm(x.name) === a);
    if (hit) return hit;
  }
  const c = norm(q.country);
  if (c) {
    const hit = list.find((x) => norm(x.name) === c || (x.countries || []).some((k) => norm(k) === c));
    if (hit) return hit;
  }
  return null;
}

/** Inclusive length of a period in days. */
export const periodDays = (opens: string, closes: string): number => daysBetween(opens, closes) + 1;

export const windowUrgency = (daysLeft: number | null): WindowUrgency => {
  if (daysLeft == null || daysLeft > URGENCY_WARNING_DAYS) return 'neutral';
  return daysLeft > URGENCY_CRITICAL_DAYS ? 'warning' : 'critical';
};

// ── Status and countdown ─────────────────────────────────────────────────
const ASSUMPTIONS = [
  'Days are whole days on the Israeli calendar; a window closes on the association\'s own local date, and an hour is shown only when a source gives one.',
  'The dates are those each association entered in FIFA\'s system (TMS) as shown by FIFA, unless no such claim is on record.',
];
const AFTER_POINTER = 'Registration outside a registration period is possible only in the exceptional cases listed in RSTP art. 6(3); this is a pointer to the article, not an assessment.';

/** Open, closed or unknown for one association and category on a day, with days left. */
export function periodStatus(associations: AssocWindows[], q: PeriodQuery): PeriodStatus {
  const category: WindowCategory = WINDOW_CATEGORIES.includes(q.category) ? q.category : 'men';
  const today = String(q.today || '').slice(0, ISO_DATE_LENGTH);
  const base = {
    category, period: null, effective: null, daysLeft: null, daysToOpen: null, countdown: null, previous: null,
    sources: windowRuleSources(today), notes: [] as string[], assumptions: [...ASSUMPTIONS],
  };
  const assoc = associationFor(associations, q);
  if (!assoc) {
    const asked = q.association || q.country || '';
    return { ...base, association: null, state: 'unknown', urgency: 'neutral',
      notes: [asked ? `No association on record for "${asked}": no dates are given rather than a guess.` : 'No association or country was given.'] };
  }
  const rows = (assoc.periods || [])
    .filter((p) => p.category === category)
    .map((period) => ({ period, effective: effectivePeriod(period) }))
    .filter((r) => r.effective.countdown)
    .sort((a, b) => a.effective.countdown!.opens.localeCompare(b.effective.countdown!.opens));
  const out: PeriodStatus = { ...base, association: assoc.code, associationName: assoc.name, state: 'unknown', urgency: 'neutral' };
  if (category === 'amateur') out.notes.push('RSTP art. 6(8): the registration period provisions do not apply to competitions in which only amateurs participate; the association specifies those periods.');
  if (!rows.length) { out.notes.push(`No ${category} registration period of ${assoc.name} is on record.`); return out; }

  const open = rows.find((r) => r.effective.countdown!.opens <= today && today <= r.effective.countdown!.closes);
  const next = rows.find((r) => r.effective.countdown!.opens > today);
  const past = rows.filter((r) => r.effective.countdown!.closes < today);
  const last = past.length ? past[past.length - 1] : null;
  const pick = open || next || last;
  if (!pick) return out;
  out.period = pick.period; out.effective = pick.effective; out.countdown = pick.effective.countdown!;
  if (open) {
    out.state = 'open';
    out.daysLeft = daysBetween(today, open.effective.countdown!.closes);
    out.urgency = windowUrgency(out.daysLeft);
  } else {
    out.state = next ? 'closed' : 'after';
    if (next) out.daysToOpen = daysBetween(today, next.effective.countdown!.opens);
    if (last) out.previous = { period: last.period, effective: last.effective };
    if (last) out.notes.push(AFTER_POINTER);
    if (!next) out.notes.push(`No later ${category} registration period of ${assoc.name} is on record.`);
  }
  const e = pick.effective;
  if (e.conflict) {
    const parts = currentClaims(e.claims).map((c) => `${c.source}: ${c.opens} to ${c.closes}`).join('; ');
    out.notes.push(e.resolved
      ? `Sources disagree (${parts}); an admin chose ${e.used?.source}, and the countdown uses it.`
      : `Sources disagree (${parts}). The displayed dates are ${e.opens} to ${e.closes} (${e.used?.source}); the countdown uses the cautious dates ${e.countdown!.opens} to ${e.countdown!.closes}.`);
  }
  if (e.unofficialOnly) out.notes.push('These dates come only from an unofficial source: not officially verified.');
  if (e.used?.source === 'fifa_tool') out.sources.push(FIFA_WINDOWS_TOOL, CIRCULAR_1936);
  return out;
}

// ── Plausibility (RSTP art. 6(2)), a reason to check, never a conclusion ──
export interface PlausibilityIssue {
  kind: 'long' | 'total';
  category: WindowCategory;
  periodIds: string[];
  days: number;
  limitDays: number;
}

/**
 * Professional periods longer than 12 weeks (84 days, counted inclusively),
 * and a season's first and second period together above 16 weeks (112 days).
 * The season's periods are those opening between FIRST_PERIOD_LEAD_DAYS before the season
 * starts and its last day (the first period may start before the season,
 * art. 6(2)); amateur periods are not checked (art. 6(8)).
 */
export function plausibility(assoc: AssocWindows): PlausibilityIssue[] {
  return (['men', 'women'] as WindowCategory[]).flatMap((category) => {
    const rows = (assoc.periods || []).filter((p) => p.category === category)
      .map((p) => ({ p, e: effectivePeriod(p) })).filter((r) => r.e.opens && r.e.closes)
      .sort((a, b) => a.e.opens.localeCompare(b.e.opens));
    const long: PlausibilityIssue[] = rows
      .map((r) => ({ r, days: periodDays(r.e.opens, r.e.closes) }))
      .filter((x) => x.days > PERIOD_MAX_DAYS)
      .map((x) => ({ kind: 'long', category, periodIds: [x.r.p.id], days: x.days, limitDays: PERIOD_MAX_DAYS }));
    const season = assoc.seasons?.[category] || assoc.season;
    if (!season?.from || !season?.to) return long;
    const both = rows.filter((r) => daysBetween(r.e.opens, season.from) <= FIRST_PERIOD_LEAD_DAYS && r.e.opens <= season.to)
      .slice(0, PERIODS_PER_SEASON);
    if (both.length < PERIODS_PER_SEASON) return long;
    const total = both.reduce((n, r) => n + periodDays(r.e.opens, r.e.closes), 0);
    return total > SEASON_MAX_DAYS
      ? [...long, { kind: 'total', category, periodIds: both.map((r) => r.p.id), days: total, limitDays: SEASON_MAX_DAYS }]
      : long;
  });
}
