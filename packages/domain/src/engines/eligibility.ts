// National-team eligibility (Regulations Governing the Application of the
// Statutes, arts 6 to 10): which route applies and, for each of its
// conditions, met, not met or cannot be checked on the facts entered. It
// never says "eligible" or "not eligible": the wording is "on the facts
// entered, the conditions of art. … appear met" or "condition … is not met on
// the facts entered".
//
// The text was read in the official PDF of the FIFA Statutes, May 2024
// edition (RGAS part IV, PDF pages 33 and 34) on ELIGIBILITY_READ_ON. The list
// of associations that share a nationality and the 15-day deadline for
// requests come from FIFA's Commentary on the Rules Governing Eligibility
// (September 2026 edition): an explanation, not the regulation, so they carry
// status 'guidance'.
//
// Associations are compared by name, case-insensitively (the CRM keeps
// nationalities as country names: "England", "Israel"); a FIFA code works the
// same way as long as the input uses it everywhere.
import type { RuleOutcome, RuleSource } from '../constants.js';

export type NationalityHow = 'birth' | 'descent' | 'naturalisation' | 'marriage' | 'other';
export type ConditionState = 'met' | 'not_met' | 'cannot_check';

export interface EligInput {
  dateOfBirth?: string;
  /** Each nationality held, by association, with how it was obtained and since when. */
  nationalities: { association: string; how: NationalityHow; since?: string; shared?: boolean }[];
  birthplace?: string;
  parentsBirthplaces?: string[];
  grandparentsBirthplaces?: string[];
  /** Periods lived on a territory; daysPerYear is the physical presence per 12 months (art. 6(5): 183 counts as a year). */
  residence?: { association: string; from: string; to: string; daysPerYear?: number }[];
  matches?: { association: string; level: 'A' | 'youth'; official: boolean; date: string; competition?: string; finalTournament?: boolean }[];
  /** Changes of association already granted. */
  previousChanges?: number;
  /** The association the player would play for. */
  target: string;
  /** The day the check is made (YYYY-MM-DD); today when left out. */
  today?: string;
  /** The player holds no nationality (art. 9). */
  stateless?: boolean;
  /** Art. 9(1)(b): under the law of his domicile he will never be granted its nationality. */
  neverGrantedNationality?: boolean;
  /** Art. 10(2)(d): the target association was admitted to FIFA after his first official match. */
  targetAdmittedLater?: boolean;
  /** Art. 10(2)(e): he lost the nationality of his current association against his will. */
  lostNationality?: boolean;
}

export interface EligCondition {
  id: string;
  article: string;
  text: string;
  state: ConditionState;
  /** The fact that is missing, when it cannot be checked. */
  missing?: string;
}

export interface EligResult extends RuleOutcome {
  /** The route that applies: 'art6', 'art7', 'art8', 'art9', 'art10(2)(a)'... or null. */
  route: string | null;
  conditions: EligCondition[];
  /** Whether a request to the Football Tribunal is part of the route. */
  tribunalRequest: boolean;
  /** The neutral sentences to show, in the tool's own words. */
  wording: string[];
  /** The route's overall reading on the facts entered. Never "eligible". */
  outcome: 'appear_met' | 'not_met' | 'cannot_check';
  /** The association the player is tied to by an official match, if any. */
  tiedTo: string | null;
}

export const ELIGIBILITY_READ_ON = '2026-12-02';
const STATUTES_URL = 'https://digitalhub.fifa.com/m/16d1f7349fa19ade/original/FIFA-Statutes-2024.pdf';
const COMMENTARY_URL = 'https://digitalhub.fifa.com/asset/aa632bf3-811e-4378-8e9e-68854ddb00a2/Commentary-on-the-Rules-Governing-Eligibility-to-Play-for-Representative-Teams-September-2026-edition.pdf';
const RGAS = 'FIFA Statutes: Regulations Governing the Application of the Statutes (RGAS)';
const COMMENTARY = 'FIFA Commentary on the Rules Governing Eligibility to Play for Representative Teams';

// The numbers of the articles, as written in RGAS May 2024.
/** Art. 6(5): days of physical presence in 12 months that make a year "lived on the territory". */
export const DAYS_FOR_A_YEAR = 183;
/** Art. 8(1)(d): the ages that choose the residence period. */
const AGE_EARLY = 10;
const AGE_ADULT = 18;
/** Art. 8(1)(d)(i): years when he began living there before AGE_EARLY. */
const YEARS_IF_EARLY = 3;
/** Art. 7(1)(d), 8(1)(d)(ii)-(iii), 9(1)(c): years of residence. */
const YEARS_OF_RESIDENCE = 5;
/** Art. 10(2)(b)(iii) and (c)(iii): the age not yet reached at the last official match. */
const AGE_LIMIT_CHANGE = 21;
/** Art. 10(2)(c)(iv): the most "A" matches. */
const MAX_A_MATCHES = 3;
/** Art. 10(2)(c)(v): years since the last "A" match. */
const YEARS_SINCE_A = 3;
const ROUTE_PREFIX = 'art';
/** The alternative conditions of art. 7(1) and 8(1), one of which is enough. */
const ALTERNATIVE_IDS = new Set(['7a', '7b', '7c', '7d', '8a', '8b', '8c', '8d']);

const rgas = (article: string): RuleSource => ({ document: RGAS, edition: 'May 2024', article, url: STATUTES_URL, readOn: ELIGIBILITY_READ_ON, status: 'verified' });
const commentary = (article: string): RuleSource => ({ document: COMMENTARY, edition: 'September 2026', article, url: COMMENTARY_URL, readOn: ELIGIBILITY_READ_ON, status: 'guidance' });

/**
 * Associations that share a nationality in the sense of art. 7 (Commentary,
 * September 2026, para. 52, page 35), by the country names the CRM uses.
 * "United Kingdom" is how a British passport may be recorded.
 */
export const SHARED_NATIONALITIES: Record<string, readonly string[]> = {
  American: ['American Samoa', 'Guam', 'Puerto Rico', 'United States', 'US Virgin Islands'],
  British: ['Anguilla', 'Bermuda', 'British Virgin Islands', 'Cayman Islands', 'England', 'Gibraltar', 'Montserrat', 'Northern Ireland', 'Scotland', 'Turks and Caicos', 'Wales', 'United Kingdom'],
  Chinese: ['China', 'Hong Kong', 'Macau'],
  Danish: ['Denmark', 'Faroe Islands'],
  Dutch: ['Aruba', 'Curacao', 'Netherlands'],
  French: ['France', 'New Caledonia', 'Tahiti'],
  'New Zealand': ['Cook Islands', 'New Zealand'],
};

const norm = (s: unknown): string => String(s ?? '').trim().toLowerCase();
const groupOf = (a: string): string | null => {
  const n = norm(a);
  return Object.keys(SHARED_NATIONALITIES).find((g) => SHARED_NATIONALITIES[g].some((x) => norm(x) === n)) || null;
};
/** The nationality `nat` lets the player play for `assoc`: the same association, or one sharing it. */
const covers = (nat: string, assoc: string): boolean => {
  if (norm(nat) === norm(assoc)) return true;
  const g = groupOf(nat);
  return !!g && g === groupOf(assoc) && norm(assoc) !== 'united kingdom';
};
/** A place (birthplace, residence, a match) is on the association's territory: the same association, never a sharing one. */
const sameTerritory = (place: string, assoc: string): boolean => norm(place) === norm(assoc);
// A calendar day as YYYY-MM-DD: "2026-12-02" matches, "2.12.2026" and "2026-12" do not.
// https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-12-02
const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d: unknown): d is string => DAY_RX.test(String(d || ''));
const todayIso = (): string => new Date().toISOString().slice(0, 'YYYY-MM-DD'.length);
const parts = (d: string): number[] => d.split('-').map(Number);
/** Whole years from a to b (dates as YYYY-MM-DD). */
const yearsBetween = (a: string, b: string): number => {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  const before = bm < am || (bm === am && bd < ad);
  return by - ay - (before ? 1 : 0);
};
const addDays = (d: string, n: number): string => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 'YYYY-MM-DD'.length);
};
const addYears = (d: string, n: number): string => {
  const [y, m, day] = d.split('-');
  return [String(Number(y) + n), m, day].join('-');
};

type Facts = EligInput & { today: string };
const cond = (id: string, article: string, text: string, state: ConditionState, missing?: string): EligCondition =>
  (missing && state === 'cannot_check' ? { id, article, text, state, missing } : { id, article, text, state });
/** met when true, not_met when false, cannot_check when the fact is missing (undefined). */
const stateOf = (v: boolean | undefined): ConditionState => {
  if (v === undefined) return 'cannot_check';
  return v ? 'met' : 'not_met';
};

type Period = NonNullable<EligInput['residence']>[number];
/**
 * Years lived on the target's territory (art. 6(4)-(5)): the latest chain of
 * periods with no gap between them (a gap is an interruption, which resets the
 * count); a period with fewer than 183 days a year stays in the chain but
 * counts no year. Answers null when no residence was entered.
 */
export function residenceYears(input: EligInput, association: string): { years: number; startedOn: string | null; uncounted: number } | null {
  if (!Array.isArray(input.residence)) return null;
  const rows = input.residence.filter((r) => sameTerritory(r.association, association) && isDay(r.from) && isDay(r.to) && r.from <= r.to)
    .sort((a, b) => a.from.localeCompare(b.from));
  const chain = rows.reduce<Period[]>((acc, r) => {
    const last = acc[acc.length - 1];
    return last && r.from > addDays(last.to, 1) ? [r] : [...acc, r];
  }, []);
  const short = (r: Period) => typeof r.daysPerYear === 'number' && r.daysPerYear < DAYS_FOR_A_YEAR;
  const yearsOf = (r: Period) => yearsBetween(r.from, addDays(r.to, 1));
  const counted = chain.filter((r) => !short(r));
  const first = counted.find((r) => yearsOf(r) > 0);
  return {
    years: counted.reduce((n, r) => n + yearsOf(r), 0),
    startedOn: first ? first.from : null,
    uncounted: chain.filter(short).reduce((n, r) => n + Math.max(yearsOf(r), 1), 0),
  };
}

/** Art. 8(1)(d): which residence period applies, by the age he began living there. */
function residenceRule(age: number): { article: string; text: string; years: number } {
  if (age < AGE_EARLY) return { article: '8(1)(d)(i)', text: 'Began living on the territory before age 10: at least three years', years: YEARS_IF_EARLY };
  if (age < AGE_ADULT) return { article: '8(1)(d)(ii)', text: 'Began living on the territory between ages 10 and 18: at least five years', years: YEARS_OF_RESIDENCE };
  return { article: '8(1)(d)(iii)', text: 'Began living on the territory from age 18: at least five years', years: YEARS_OF_RESIDENCE };
}

/** A birthplace condition: cannot be checked when the place(s) were not entered. */
function bornCondition(id: string, article: string, text: string, places: string[] | undefined, missing: string, target: string): EligCondition {
  if (!Array.isArray(places)) return cond(id, article, text, 'cannot_check', missing);
  return cond(id, article, text, places.some((x) => sameTerritory(x, target)) ? 'met' : 'not_met');
}

/** Art. 7(1) or 8(1): the alternative conditions (born, parent, grandparent, residence). */
function alternatives(f: Facts, art: '7' | '8'): EligCondition[] {
  const t = f.target;
  const p = `${art}(1)`;
  const born = f.birthplace ? [f.birthplace] : undefined;
  const out = [
    bornCondition(`${art}a`, `${p}(a)`, 'Born on the territory of the association', born, 'place of birth', t),
    bornCondition(`${art}b`, `${p}(b)`, 'Biological mother or father born on the territory', f.parentsBirthplaces, "parents' places of birth", t),
    bornCondition(`${art}c`, `${p}(c)`, 'Grandmother or grandfather born on the territory', f.grandparentsBirthplaces, "grandparents' places of birth", t),
  ];
  const res = residenceYears(f, t);
  if (art === '7') {
    const text = 'Lived on the territory for at least five years';
    return [...out, cond('7d', '7(1)(d)', text, stateOf(res ? res.years >= YEARS_OF_RESIDENCE : undefined), 'residence periods')];
  }
  const text = 'Lived on the territory for the required years';
  if (!res) return [...out, cond('8d', '8(1)(d)', text, 'cannot_check', 'residence periods')];
  if (!res.startedOn) return [...out, cond('8d', '8(1)(d)', text, 'not_met')];
  if (!isDay(f.dateOfBirth)) return [...out, cond('8d', '8(1)(d)', text, 'cannot_check', 'date of birth')];
  const rule = residenceRule(yearsBetween(f.dateOfBirth, res.startedOn));
  return [...out, cond('8d', rule.article, rule.text, res.years >= rule.years ? 'met' : 'not_met')];
}

/** One of several alternatives is enough: met if one is met, cannot_check if none is met and one cannot be checked. */
const anyOf = (list: EligCondition[]): ConditionState => {
  if (list.some((c) => c.state === 'met')) return 'met';
  return list.some((c) => c.state === 'cannot_check') ? 'cannot_check' : 'not_met';
};
/** Every condition is needed. */
const allOf = (list: EligCondition[]): ConditionState => {
  if (list.some((c) => c.state === 'not_met')) return 'not_met';
  return list.some((c) => c.state === 'cannot_check') ? 'cannot_check' : 'met';
};

/** When the player held the target's nationality: a day, 'birth' (from birth), or null (unknown). */
function heldSince(f: Facts): string | 'birth' | null {
  const n = f.nationalities.find((x) => covers(x.association, f.target));
  if (!n) return null;
  if (isDay(n.since)) return isDay(f.dateOfBirth) && n.since <= f.dateOfBirth ? 'birth' : n.since;
  return n.how === 'birth' || n.how === 'descent' ? 'birth' : null;
}

/** Art. 10(2): whether he held the target's nationality at his first official match for the current association. */
function heldAtFirstMatch(f: Facts, firstDate: string, holds: boolean): ConditionState {
  const since = heldSince(f);
  if (since === 'birth') return 'met';
  if (since === null) return holds ? 'cannot_check' : 'not_met';
  return since <= firstDate ? 'met' : 'not_met';
}

type Match = NonNullable<EligInput['matches']>[number];
interface Route { route: string; conditions: EligCondition[]; tribunalRequest: boolean; mode: 'any' | 'all'; notes: string[]; sources: RuleSource[] }

/** Art. 10: a change of association, for a player tied to `current` by an official match. */
function changeRoute(f: Facts, matches: Match[], current: string, holds: boolean): Route {
  const forCurrent = matches.filter((m) => sameTerritory(m.association, current));
  const offCurrent = forCurrent.filter((m) => m.official);
  const first = offCurrent[0];
  const last = offCurrent[offCurrent.length - 1];
  const aMatches = forCurrent.filter((m) => m.level === 'A');
  const officialA = aMatches.filter((m) => m.official);
  const heldAtFirst = heldAtFirstMatch(f, first.date, holds);
  const under21Last = stateOf(isDay(f.dateOfBirth) ? yearsBetween(f.dateOfBirth, last.date) < AGE_LIMIT_CHANGE : undefined);
  const notes: string[] = [];
  const sevenOrEight = (): { sub: EligCondition[]; article: string } => {
    const art = groupOf(f.target) ? '7' : '8';
    return { sub: alternatives(f, art), article: `art. ${art}(1)` };
  };
  const base = [
    cond('10-once', '10(1)', 'A change of association is possible only once', (f.previousChanges || 0) >= 1 ? 'not_met' : 'met'),
    cond('10-holds', '10(1)', 'Holds the nationality of the association he wishes to represent', holds ? 'met' : 'not_met'),
  ];
  const sources = [rgas('art. 6(3), art. 10')];
  let route: string;
  let letter: EligCondition[];
  if (f.lostNationality) {
    route = 'art10(2)(e)';
    letter = [
      cond('10e-a', '10(2)(e)(i)', 'Fielded in an official "A" match for the current association', officialA.length ? 'met' : 'not_met'),
      cond('10e-lost', '10(2)(e)(ii)', 'Lost the nationality permanently, without consent or against his will, by a government decision', 'met'),
      cond('10e-holds', '10(2)(e)(iii)', 'Holds the nationality of the association he wishes to represent', holds ? 'met' : 'not_met'),
    ];
  } else if (f.targetAdmittedLater) {
    route = 'art10(2)(d)';
    const { sub, article } = sevenOrEight();
    const held = heldAtFirst === 'met' ? 'met' : 'cannot_check';
    letter = [
      cond('10d-later', '10(2)(d)(i)', 'The association he wishes to represent was admitted to FIFA after his first official match', 'met'),
      cond('10d-after', '10(2)(d)(ii)', 'No official match for the current association after that admission', 'cannot_check', 'the date the association was admitted to FIFA'),
      cond('10d-held', '10(2)(d)(iii)', 'Held the nationality at his first official match, or obtained it as soon as reasonably practicable', held, 'the date the nationality was obtained and the date the country was recognised'),
      cond('10d-78', '10(2)(d)(iv)', 'Meets one of the requirements of art. 7 or 8', anyOf(sub)),
    ];
    sources.push(rgas(article));
  } else if (officialA.length) {
    route = 'art10(2)(c)';
    const lastA = aMatches[aMatches.length - 1];
    letter = [
      cond('10c-a', '10(2)(c)(i)', 'Fielded in an official "A" match for the current association', 'met'),
      cond('10c-held', '10(2)(c)(ii)', 'Held the nationality of the association he wishes to represent at his first official match for the current association', heldAtFirst, 'the date the nationality was obtained'),
      cond('10c-21', '10(2)(c)(iii)', 'Under 21 at his last official match for the current association', under21Last, 'date of birth'),
      cond('10c-three', '10(2)(c)(iv)', 'No more than three "A" matches for the current association, official or not', aMatches.length <= MAX_A_MATCHES ? 'met' : 'not_met'),
      cond('10c-gap', '10(2)(c)(v)', 'At least three years since his last "A" match for the current association', addYears(lastA.date, YEARS_SINCE_A) <= f.today ? 'met' : 'not_met'),
      cond('10c-final', '10(2)(c)(vi)', 'Never played at "A" level in a FIFA World Cup or confederation final tournament', aMatches.some((m) => m.finalTournament) ? 'not_met' : 'met'),
    ];
  } else if (heldAtFirst === 'not_met' && holds) {
    route = 'art10(2)(b)';
    const { sub, article } = sevenOrEight();
    letter = [
      cond('10b-youth', '10(2)(b)(i)', 'Fielded in official matches below "A" level only, for the current association', 'met'),
      cond('10b-notheld', '10(2)(b)(ii)', 'Did not hold the nationality of the association he wishes to represent at his first official match', 'met'),
      cond('10b-21', '10(2)(b)(iii)', 'Under 21 at his last official match for the current association', under21Last, 'date of birth'),
      cond('10b-78', '10(2)(b)(iv)', 'Meets one of the requirements of art. 7 or 8', anyOf(sub)),
    ];
    sources.push(rgas(article));
  } else {
    route = 'art10(2)(a)';
    letter = [
      cond('10a-youth', '10(2)(a)(i)', 'Fielded in official matches below "A" level only, for the current association', 'met'),
      cond('10a-held', '10(2)(a)(ii)', 'Held the nationality of the association he wishes to represent at his first official match', heldAtFirst, 'the date the nationality was obtained'),
    ];
    if (heldAtFirst === 'cannot_check') notes.push('If he did not hold that nationality at his first official match, art. 10(2)(b) applies instead.');
  }
  notes.push('Art. 10(3): he may not play for the new association in a competition in which he already played for the current one.');
  notes.push('Art. 10(4): the request for a change of association goes to the Football Tribunal through the association.');
  notes.push('Art. 10(7): while a request is pending he may not play for any representative team.');
  return { route, conditions: [...base, ...letter], tribunalRequest: true, mode: 'all', notes, sources };
}

/** Art. 9: a player who holds no nationality. */
function statelessRoute(f: Facts, res: ReturnType<typeof residenceYears>): Route {
  return {
    route: 'art9',
    conditions: [
      cond('9a', '9(1)(a)', 'Holds no nationality', 'met'),
      cond('9b', '9(1)(b)', 'Under the law of the country of domicile, will never be granted its nationality', stateOf(f.neverGrantedNationality), 'whether the law of the domicile will ever grant its nationality'),
      cond('9c', '9(1)(c)', 'Lived on the territory for at least five years', stateOf(res ? res.years >= YEARS_OF_RESIDENCE : undefined), 'residence periods'),
      cond('9d', '9(1)(d)', 'Can show the move to the territory was not made to play for its representative teams', 'cannot_check', 'evidence of why he moved to the territory'),
    ],
    tribunalRequest: true,
    mode: 'all',
    notes: ['Art. 9 says such a player "may be declared eligible"; requests for eligibility follow the Procedural Rules Governing the Football Tribunal (RGAS part IV).'],
    sources: [rgas('art. 9')],
  };
}

/** Arts 6, 7 and 8: a player who holds the target's nationality and is not tied to another association. */
function nationalityRoute(f: Facts, holds: EligInput['nationalities'][number], tiedTarget: boolean): Route {
  const shared = !!holds.shared || (!!groupOf(holds.association) && !!groupOf(f.target));
  const acquiredLater = isDay(holds.since) && isDay(f.dateOfBirth) && holds.since > f.dateOfBirth;
  const isNew = !['birth', 'descent'].includes(holds.how) || acquiredLater;
  const base = [
    cond('6-holds', '6(1)', 'Holds a permanent nationality of the country of the association, not dependent on residence', 'met'),
    cond('6-tied', '6(3)', 'Has not played an official match for another association', 'met'),
  ];
  const notes = tiedTarget ? ['He has already played an official match for this association, so art. 6(3) ties him to it.'] : [];
  if (shared && !tiedTarget) {
    return {
      route: 'art7', conditions: [...base, ...alternatives(f, '7')], tribunalRequest: false, mode: 'any',
      notes: [...notes, "Art. 7(2): associations sharing a nationality may agree to delete or lengthen condition 7(1)(d), with the Council's approval; such an agreement is not checked here."],
      sources: [rgas('art. 6, art. 7(1)'), commentary('para. 52 (page 35): associations that share a nationality')],
    };
  }
  if (isNew && !tiedTarget) {
    const conditions = [...base, ...alternatives(f, '8')];
    const d = conditions.find((c) => c.id === '8d');
    const onlyByResidence10to18 = !!d && d.article === '8(1)(d)(ii)' && d.state === 'met'
      && !conditions.some((c) => ['8a', '8b', '8c'].includes(c.id) && c.state === 'met');
    if (!onlyByResidence10to18) return { route: 'art8', conditions, tribunalRequest: false, mode: 'any', notes, sources: [rgas('art. 6, art. 8')] };
    return {
      route: 'art8',
      conditions: [...conditions, cond('8-2a', '8(2)(a)', 'Can show the move to the territory was not made to play for its representative teams', 'cannot_check', 'evidence of why he moved to the territory')],
      tribunalRequest: true, mode: 'any',
      notes: [...notes, 'Art. 8(2)(b): the request for eligibility goes to the Football Tribunal through the association.'],
      sources: [rgas('art. 6, art. 8')],
    };
  }
  return { route: 'art6', conditions: base, tribunalRequest: false, mode: 'all', notes, sources: [rgas('art. 6(1)-(3)')] };
}

/** The overall reading: alternatives count as one condition (any of them), the rest are all needed. */
function outcomeOf(r: Route): EligResult['outcome'] {
  const alt = r.conditions.filter((c) => ALTERNATIVE_IDS.has(c.id));
  const fixed = r.conditions.filter((c) => !ALTERNATIVE_IDS.has(c.id));
  const list = alt.length ? [...fixed, cond('alt', '', '', anyOf(alt))] : fixed;
  const s = allOf(list);
  return s === 'met' ? 'appear_met' : s;
}

/** The sentences to show, in neutral words. */
function wordingOf(r: Route, outcome: EligResult['outcome']): string[] {
  const alt = r.conditions.filter((c) => ALTERNATIVE_IDS.has(c.id));
  const altState = alt.length ? anyOf(alt) : 'met';
  const tail = r.tribunalRequest ? ['This route includes a request to the FIFA Football Tribunal, submitted through the association.'] : [];
  if (outcome === 'appear_met') {
    const metAlt = alt.find((c) => c.state === 'met');
    return [`On the facts entered, the conditions of art. ${metAlt ? metAlt.article : r.route.slice(ROUTE_PREFIX.length)} appear met.`, ...tail];
  }
  // When an alternative is met, the others need not be listed; when none is, each is.
  const shown = altState === 'met' ? r.conditions.filter((c) => !ALTERNATIVE_IDS.has(c.id)) : r.conditions;
  const lines = shown.flatMap((c) => {
    if (c.state === 'not_met') return [`Condition ${c.article} is not met on the facts entered.`];
    if (c.state === 'cannot_check') return [`Condition ${c.article} cannot be checked on the facts entered: ${c.missing || 'a fact'} is missing.`];
    return [];
  });
  return [...lines, ...tail];
}

/** The route and its conditions on the facts entered. */
export function eligibilityCheck(input: EligInput): EligResult {
  const f: Facts = { ...input, nationalities: Array.isArray(input.nationalities) ? input.nationalities : [], today: isDay(input.today) ? input.today : todayIso() };
  const target = String(f.target || '').trim();
  const assumptions: string[] = [];
  const matches = (Array.isArray(f.matches) ? f.matches : []).filter((m) => m && isDay(m.date)).sort((a, b) => a.date.localeCompare(b.date));
  const official = matches.filter((m) => m.official);
  const lastOfficial = official[official.length - 1];
  const holds = f.nationalities.find((n) => covers(n.association, target));
  const res = residenceYears(f, target);
  if (f.previousChanges === undefined) assumptions.push('No earlier change of association was entered: none is assumed.');
  if (matches.some((m) => m.finalTournament === undefined && m.level === 'A')) assumptions.push('An "A" match not marked as a final tournament is taken as not played in a FIFA World Cup or confederation final tournament.');
  if (f.nationalities.some((n) => n.how === 'descent' && !isDay(n.since))) assumptions.push('A nationality by descent with no date is taken as held from birth.');
  if ((f.residence || []).some((r) => typeof r.daysPerYear !== 'number')) assumptions.push('A residence period with no days per year is taken as physical presence of at least 183 days in each 12 months (art. 6(5)).');
  if (f.lostNationality) assumptions.push('The loss of nationality is as entered; its circumstances are not checked here.');

  const tiedTo = lastOfficial && !sameTerritory(lastOfficial.association, target) ? lastOfficial.association : null;
  let r: Route;
  if (tiedTo) r = changeRoute(f, matches, tiedTo, !!holds);
  else if (!f.nationalities.length && f.stateless) r = statelessRoute(f, res);
  else if (holds) r = nationalityRoute(f, holds, official.length > 0);
  else {
    r = { route: 'art6', conditions: [cond('6-holds', '6(1)', 'Holds a permanent nationality of the country of the association, not dependent on residence', 'not_met')],
      tribunalRequest: false, mode: 'all', notes: [], sources: [rgas('art. 6(1)-(2)')] };
  }
  const notes = [...r.notes];
  const sources = [...r.sources];
  if (res && res.uncounted) notes.push(`${res.uncounted} year(s) with fewer than 183 days on the territory do not count as years lived there (art. 6(5)).`);
  if (res) sources.push(rgas('art. 6(4)-(5)'));
  if (r.tribunalRequest) {
    notes.push('A request for eligibility or a change of association is submitted through the FIFA Legal Portal at least 15 calendar days before the first day of the international window (Commentary, para. 41).');
    sources.push(commentary('para. 41 (page 29): the 15-day deadline'));
  }
  const outcome = outcomeOf(r);
  return { route: r.route, conditions: r.conditions, tribunalRequest: r.tribunalRequest, wording: wordingOf(r, outcome), outcome, tiedTo, sources, notes, assumptions };
}
