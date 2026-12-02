import { describe, it, expect } from 'vitest';
import {
  effectivePeriod, periodStatus, matchPeriod, associationFor, plausibility, windowUrgency, periodId, windowRuleSources,
  type AssocWindows, type WindowPeriod, type WindowClaim,
} from '../engines/registrationPeriods';

// The worked examples' expected numbers, named so each assertion says what it checks.
const TWO_CLAIMS = 2;
const DAYS_TO_OPEN_ISR_WINTER = 40;      // 2026-12-02 -> 2027-01-11
const DAYS_LEFT_ON_1_FEB = 9;            // 2027-02-01 -> 2027-02-10 (cautious closing day)
const DAYS_LEFT_AMATEUR = 53;            // 2026-12-02 -> 2027-01-24
const URGENCY_CASES = [15, 14, 4, 3, 0, null];
const LONG_PERIOD_DAYS = 108;            // 2026-06-15 to 2026-09-30, inclusive
const WINTER_DAYS = 59;                  // 2027-01-01 to 2027-02-28, inclusive
const PERIOD_LIMIT = 84;
const SEASON_LIMIT = 112;
const has = (list: string[], ...parts: string[]) => list.some((n) => parts.every((p) => n.includes(p)));

const FIFA = 'https://inside.fifa.com/transfer-system/player-transfers';
const fifa = (opens: string, closes: string, readOn = '2026-12-02'): WindowClaim => ({ source: 'fifa_tool', opens, closes, readOn, by: 'import:csv', url: FIFA });
const unofficial = (opens: string, closes: string, closesAt = ''): WindowClaim => ({ source: 'unofficial', opens, closes, closesAt, readOn: '2026-12-02', by: 'seed', note: 'a non-official site citing IFA publication no. 630; the publication itself was not read' });

// Plan 6.4, the worked example: Israel, men, winter 2027, as on 2026-12-02.
const israelWinter: WindowPeriod = { id: 'men-2027-01', category: 'men', claims: [fifa('2027-01-11', '2027-02-10'), unofficial('2027-01-10', '2027-02-11')], resolved: null };
const israel: AssocWindows = {
  code: 'ISR', name: 'Israel', confederation: 'UEFA', countries: ['Israel'],
  season: { from: '2026-07-01', to: '2027-06-30' },
  periods: [
    { id: 'men-2026-06', category: 'men', claims: [fifa('2026-06-29', '2026-09-16')] },
    israelWinter,
    { id: 'amateur-2026-07', category: 'amateur', claims: [fifa('2026-07-01', '2027-01-24')] },
    { id: 'amateur-2027-01', category: 'amateur', claims: [fifa('2027-01-25', '2027-03-01')] },
  ],
};
const england: AssocWindows = {
  code: 'ENG', name: 'England', confederation: 'UEFA', countries: ['England'],
  periods: [{ id: 'men-2027-01', category: 'men', claims: [fifa('2027-01-01', '2027-02-01'), unofficial('2027-01-01', '2027-02-01', '23:00')] }],
};
const ALL = [israel, england];

describe('effectivePeriod (plan 6.4)', () => {
  it('Israel winter 2027: FIFA\'s dates are displayed, the sources disagree, the countdown uses the cautious dates', () => {
    const e = effectivePeriod(israelWinter);
    expect(e.opens).toBe('2027-01-11');
    expect(e.closes).toBe('2027-02-10');
    expect(e.used?.source).toBe('fifa_tool');
    expect(e.conflict).toBe(true);
    expect(e.countdown).toEqual({ opens: '2027-01-11', closes: '2027-02-10' });
    expect(e.claims).toHaveLength(TWO_CLAIMS);
    expect(e.closesAt).toBe('');
  });

  it('the cautious dates are the latest opening and the earliest closing, whatever source gives them', () => {
    const e = effectivePeriod({ id: 'x', category: 'men', claims: [fifa('2027-01-10', '2027-02-12'), { ...unofficial('2027-01-12', '2027-02-11'), source: 'association' }] });
    expect(e.used?.source).toBe('fifa_tool');
    expect(e.countdown).toEqual({ opens: '2027-01-12', closes: '2027-02-11' });
  });

  it('an hour comes only from a non-FIFA claim on the same closing day', () => {
    const e = effectivePeriod(england.periods[0]);
    expect(e.conflict).toBe(false);
    expect(e.closesAt).toBe('23:00');
    expect(e.closesAtFrom).toBe('unofficial');
    expect(e.used?.source).toBe('fifa_tool');
  });

  it('without FIFA: the association, then the unofficial claim, marked as not officially verified', () => {
    const assocClaim: WindowClaim = { source: 'association', opens: '2027-01-10', closes: '2027-02-11', closesAt: '23:59', readOn: '2026-12-05', by: 'lou', url: 'https://www.football.org.il' };
    const e = effectivePeriod({ id: 'x', category: 'men', claims: [unofficial('2027-01-09', '2027-02-11'), assocClaim] });
    expect(e.used?.source).toBe('association');
    expect(e.closesAt).toBe('23:59');
    expect(e.unofficialOnly).toBe(false);
    const u = effectivePeriod({ id: 'y', category: 'men', claims: [unofficial('2027-01-09', '2027-02-11')] });
    expect(u.used?.source).toBe('unofficial');
    expect(u.unofficialOnly).toBe(true);
    expect(u.conflict).toBe(false);
  });

  it('an older claim of the same source is history, not a disagreement; the newest one is used', () => {
    const e = effectivePeriod({ id: 'x', category: 'men', claims: [fifa('2027-01-01', '2027-02-01', '2026-10-01'), fifa('2027-01-02', '2027-02-02', '2026-12-01')] });
    expect(e.conflict).toBe(false);
    expect(e.opens).toBe('2027-01-02');
  });

  it('an admin\'s choice is used for the dates and the countdown, and the others are still shown', () => {
    const e = effectivePeriod({ ...israelWinter, resolved: { use: 'unofficial', by: 'lou', at: '2026-12-10', note: 'IFA publication 630 read' } });
    expect(e.used?.source).toBe('unofficial');
    expect(e.countdown).toEqual({ opens: '2027-01-10', closes: '2027-02-11' });
    expect(e.resolved).toBe(true);
    expect(e.conflict).toBe(true);
    expect(e.claims).toHaveLength(TWO_CLAIMS);
  });

  it('a period with no claims has no dates', () => {
    const e = effectivePeriod({ id: 'x', category: 'men', claims: [] });
    expect(e.used).toBeNull();
    expect(e.countdown).toBeUndefined();
  });
});

describe('periodStatus (plan 6.5)', () => {
  it('on 2026-12-02 Israel\'s men\'s window is closed and opens in 40 days; RSTP art. 6 of the edition in force is cited', () => {
    const s = periodStatus(ALL, { association: 'ISR', category: 'men', today: '2026-12-02' });
    expect(s.state).toBe('closed');
    expect(s.daysToOpen).toBe(DAYS_TO_OPEN_ISR_WINTER);
    expect(s.daysLeft).toBeNull();
    expect(s.effective?.conflict).toBe(true);
    expect(s.countdown).toEqual({ opens: '2027-01-11', closes: '2027-02-10' });
    expect(s.previous?.period.id).toBe('men-2026-06');
    expect(s.sources[0]).toMatchObject({ edition: 'July 2025', article: 'art. 6 (p. 21)', status: 'verified' });
    expect(s.sources.some((x) => x.status === 'unverified' && x.document.includes('1936'))).toBe(true);
    expect(has(s.notes, 'Sources disagree', '2027-02-10')).toBe(true);
    expect(has(s.notes, 'art. 6(3)')).toBe(true);
  });

  it('inside the window it counts the days left to the cautious closing day, with the colour thresholds', () => {
    const s = periodStatus(ALL, { country: 'Israel', category: 'men', today: '2027-02-01' });
    expect(s.state).toBe('open');
    expect(s.daysLeft).toBe(DAYS_LEFT_ON_1_FEB);
    expect(s.urgency).toBe('warning');
    expect(periodStatus(ALL, { country: 'israel', category: 'men', today: '2027-02-10' }).daysLeft).toBe(0);
    expect(periodStatus(ALL, { country: 'Israel', category: 'men', today: '2027-02-10' }).urgency).toBe('critical');
    expect(periodStatus(ALL, { country: 'Israel', category: 'men', today: '2027-01-11' }).urgency).toBe('neutral');
    expect(s.sources[0].edition).toBe('January 2027');
  });

  it('after the last window on record: "after", with the pointer to art. 6(3)', () => {
    const s = periodStatus(ALL, { association: 'Israel', category: 'men', today: '2027-02-11' });
    expect(s.state).toBe('after');
    expect(s.daysToOpen).toBeNull();
    expect(has(s.notes, 'art. 6(3)')).toBe(true);
  });

  it('a country with no association on record is unknown, never a guess', () => {
    const s = periodStatus(ALL, { country: 'Narnia', category: 'men', today: '2026-12-02' });
    expect(s.state).toBe('unknown');
    expect(s.association).toBeNull();
    expect(has(s.notes, 'Narnia')).toBe(true);
    expect(periodStatus(ALL, { association: 'ISR', category: 'women', today: '2026-12-02' }).state).toBe('unknown');
  });

  it('amateur periods carry the art. 6(8) note', () => {
    const s = periodStatus(ALL, { association: 'ISR', category: 'amateur', today: '2026-12-02' });
    expect(s.state).toBe('open');
    expect(s.daysLeft).toBe(DAYS_LEFT_AMATEUR);
    expect(has(s.notes, 'art. 6(8)')).toBe(true);
  });
});

describe('helpers', () => {
  it('a claim joins the period it overlaps even when the dates differ by days', () => {
    expect(matchPeriod(israel.periods, 'men', '2027-01-10', '2027-02-11')?.id).toBe('men-2027-01');
    expect(matchPeriod(israel.periods, 'women', '2027-01-10', '2027-02-11')).toBeNull();
    expect(matchPeriod(israel.periods, 'men', '2027-06-29', '2027-09-16')).toBeNull();
    expect(periodId('men', '2027-06-29')).toBe('men-2027-06');
  });

  it('associations are found by code, name or club country, with accents folded', () => {
    const tur: AssocWindows = { code: 'TUR', name: 'Türkiye', confederation: 'UEFA', countries: ['Turkey', 'Türkiye'], periods: [] };
    expect(associationFor([tur], { association: 'turkiye' })?.code).toBe('TUR');
    expect(associationFor([tur], { country: 'Turkey' })?.code).toBe('TUR');
    expect(associationFor([tur], { country: 'Greece' })).toBeNull();
  });

  it('urgency: more than 14 days neutral, 14 to 4 warning, 3 to 0 critical', () => {
    expect(URGENCY_CASES.map(windowUrgency)).toEqual(['neutral', 'warning', 'warning', 'critical', 'critical', 'neutral']);
  });

  it('the edition of the day comes first', () => {
    expect(windowRuleSources('2026-12-31')[0].edition).toBe('July 2025');
    expect(windowRuleSources('2027-01-01')[0].edition).toBe('January 2027');
  });
});

describe('plausibility against art. 6(2): a finding, never a conclusion', () => {
  it('Israel 2026/27 is within the limits (80 + 31 days)', () => {
    expect(plausibility(israel)).toEqual([]);
  });

  it('a professional period over 12 weeks and two periods over 16 weeks are flagged; amateur is not checked', () => {
    const odd: AssocWindows = {
      code: 'XXX', name: 'Test', confederation: 'UEFA', countries: [], season: { from: '2026-07-01', to: '2027-06-30' },
      periods: [
        { id: 'men-2026-06', category: 'men', claims: [fifa('2026-06-15', '2026-09-30')] },
        { id: 'men-2027-01', category: 'men', claims: [fifa('2027-01-01', '2027-02-28')] },
        { id: 'amateur-2026-07', category: 'amateur', claims: [fifa('2026-07-01', '2027-06-30')] },
      ],
    };
    const issues = plausibility(odd);
    expect(issues.find((i) => i.kind === 'long')).toMatchObject({ category: 'men', periodIds: ['men-2026-06'], days: LONG_PERIOD_DAYS, limitDays: PERIOD_LIMIT });
    expect(issues.find((i) => i.kind === 'total')).toMatchObject({ days: LONG_PERIOD_DAYS + WINTER_DAYS, limitDays: SEASON_LIMIT });
    expect(issues.every((i) => i.category !== 'amateur')).toBe(true);
  });
});
