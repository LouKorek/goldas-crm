// Registration periods (transfer windows, RSTP art. 6) as sourced claims:
// every source's dates are kept side by side, one is displayed, and the
// countdown uses the cautious date when sources disagree.
//
// SCAFFOLD (FIFA wave, plan 3.1 and 3.3): the signatures and types are final,
// so package D can build against them; package B writes the bodies (plan 6.4
// and 6.5) and may add optional fields.
import type { RuleOutcome } from '../constants.js';

export type WindowCategory = 'men' | 'women' | 'amateur';
/** fifa_tool: FIFA's page or its CSV (the TMS dates); association: its own publication; unofficial: anything else. */
export type ClaimSource = 'fifa_tool' | 'association' | 'unofficial';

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
  periods: WindowPeriod[];
  updatedBy?: string;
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
}

export type WindowState = 'open' | 'closed' | 'after' | 'unknown';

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
}

export interface PeriodQuery {
  association?: string;
  country?: string;
  category: WindowCategory;
  /** YYYY-MM-DD in Israel time. */
  today: string;
}

/** The dates to show for one period, and whether its sources disagree. */
export function effectivePeriod(period: WindowPeriod): EffectivePeriod {
  void period;
  throw new Error('effectivePeriod is not built yet (FIFA wave, package B)');
}

/** Open, closed or unknown for one association and category on a day, with days left. */
export function periodStatus(associations: AssocWindows[], q: PeriodQuery): PeriodStatus {
  void associations; void q;
  throw new Error('periodStatus is not built yet (FIFA wave, package B)');
}
