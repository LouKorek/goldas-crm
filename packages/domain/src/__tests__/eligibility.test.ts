// National-team eligibility (RGAS arts 6 to 10, FIFA Statutes May 2024): the
// worked examples of plan section 8, checked against the official PDF.
import { describe, it, expect } from 'vitest';
import { eligibilityCheck, residenceYears, type EligInput } from '../engines/eligibility';

const TODAY = '2026-12-02';
const base = (over: Partial<EligInput>): EligInput => ({ today: TODAY, dateOfBirth: '2004-03-10', nationalities: [], target: 'Israel', previousChanges: 0, ...over });
// The worked examples' numbers: residence from age 12, four or five years, a year with 150 days.
const MOVED_IN_YEAR = 2016;
const FOUR_YEARS = 4;
const FIVE_YEARS = 5;
const SHORT_YEAR_DAYS = 150;
const byId = (r: ReturnType<typeof eligibilityCheck>, id: string) => r.conditions.find((c) => c.id === id);

describe('art. 6: a nationality from birth, no other association', () => {
  it('born in the territory with the nationality: no further condition', () => {
    const r = eligibilityCheck(base({ nationalities: [{ association: 'Israel', how: 'birth' }], birthplace: 'Israel' }));
    expect(r.route).toBe('art6');
    expect(r.outcome).toBe('appear_met');
    expect(r.conditions.every((c) => c.state === 'met')).toBe(true);
    expect(r.wording[0]).toBe('On the facts entered, the conditions of art. 6 appear met.');
    expect(r.tribunalRequest).toBe(false);
    expect(r.sources[0]).toMatchObject({ edition: 'May 2024', status: 'verified' });
  });
  it('no nationality of the target: 6(1) is not met, never "not eligible"', () => {
    const r = eligibilityCheck(base({ nationalities: [{ association: 'France', how: 'birth' }] }));
    expect(r.outcome).toBe('not_met');
    expect(r.wording).toEqual(['Condition 6(1) is not met on the facts entered.']);
    expect(r.wording.join(' ').toLowerCase().includes('eligible')).toBe(false);
  });
});

describe('art. 7: a nationality shared by several associations', () => {
  it('grandparent born in Scotland, British passport', () => {
    const r = eligibilityCheck(base({ target: 'Scotland', nationalities: [{ association: 'United Kingdom', how: 'birth' }], birthplace: 'England', parentsBirthplaces: ['England', 'England'], grandparentsBirthplaces: ['Scotland'] }));
    expect(r.route).toBe('art7');
    expect(byId(r, '7c')?.state).toBe('met');
    expect(r.wording[0]).toBe('On the facts entered, the conditions of art. 7(1)(c) appear met.');
    expect(r.sources.some((s) => s.status === 'guidance' && s.article.includes('para. 52'))).toBe(true);
  });
  it('missing grandparent data: cannot be checked, and the missing fact is named', () => {
    const r = eligibilityCheck(base({ target: 'Wales', nationalities: [{ association: 'England', how: 'birth' }], birthplace: 'England', parentsBirthplaces: ['England'], residence: [] }));
    expect(byId(r, '7c')).toMatchObject({ state: 'cannot_check', missing: "grandparents' places of birth" });
    expect(r.outcome).toBe('cannot_check');
    expect(r.wording).toContain("Condition 7(1)(c) cannot be checked on the facts entered: grandparents' places of birth is missing.");
  });
});

describe('art. 8: a new nationality', () => {
  const naturalised = (years: number) => base({
    dateOfBirth: '2004-03-10',
    nationalities: [{ association: 'Israel', how: 'naturalisation', since: '2023-01-01' }, { association: 'France', how: 'birth' }],
    birthplace: 'France', parentsBirthplaces: ['France', 'France'], grandparentsBirthplaces: ['France', 'Morocco'],
    residence: [{ association: 'Israel', from: '2016-04-01', to: `${MOVED_IN_YEAR + years}-03-31` }],
  });
  it('4 years lived there from age 12: 8(1)(d)(ii) is not met (5 needed)', () => {
    const r = eligibilityCheck(naturalised(FOUR_YEARS));
    expect(r.route).toBe('art8');
    expect(byId(r, '8d')).toMatchObject({ article: '8(1)(d)(ii)', state: 'not_met' });
    expect(r.outcome).toBe('not_met');
    expect(r.wording).toContain('Condition 8(1)(d)(ii) is not met on the facts entered.');
  });
  it('5 years from age 12: met, with the art. 8(2) request to the Football Tribunal', () => {
    const r = eligibilityCheck(naturalised(FIVE_YEARS));
    expect(byId(r, '8d')).toMatchObject({ article: '8(1)(d)(ii)', state: 'met' });
    expect(r.tribunalRequest).toBe(true);
    expect(byId(r, '8-2a')?.state).toBe('cannot_check');
    expect(r.notes.some((n) => n.includes('15 calendar days'))).toBe(true);
  });
  it('a year with 150 days does not count (art. 6(5))', () => {
    const input = naturalised(FOUR_YEARS);
    input.residence = [...(input.residence || []), { association: 'Israel', from: '2020-04-01', to: '2021-03-31', daysPerYear: SHORT_YEAR_DAYS }];
    expect(residenceYears(input, 'Israel')).toMatchObject({ years: FOUR_YEARS, uncounted: 1 });
    const r = eligibilityCheck(input);
    expect(byId(r, '8d')?.state).toBe('not_met');
    expect(r.notes.some((n) => n.includes('183'))).toBe(true);
  });
  it('began living there before 10: three years are enough (8(1)(d)(i))', () => {
    const r = eligibilityCheck(base({ nationalities: [{ association: 'Israel', how: 'naturalisation' }], birthplace: 'France', parentsBirthplaces: ['France'], grandparentsBirthplaces: ['France'],
      residence: [{ association: 'Israel', from: '2010-01-01', to: '2012-12-31' }] }));
    expect(byId(r, '8d')).toMatchObject({ article: '8(1)(d)(i)', state: 'met' });
    expect(r.tribunalRequest).toBe(false);
  });
});

describe('art. 10: change of association', () => {
  const youth = (date: string) => ({ association: 'France', level: 'youth' as const, official: true, date, competition: 'U19 Euro qualifying' });
  const aMatch = (date: string, official = true, finalTournament = false) => ({ association: 'France', level: 'A' as const, official, date, finalTournament });
  const dual = [{ association: 'Israel', how: 'birth' as const }, { association: 'France', how: 'descent' as const }];

  it('youth caps while holding both nationalities: 10(2)(a)', () => {
    const r = eligibilityCheck(base({ nationalities: dual, matches: [youth('2021-09-01'), youth('2022-03-01')] }));
    expect(r.route).toBe('art10(2)(a)');
    expect(r.tiedTo).toBe('France');
    expect(r.outcome).toBe('appear_met');
    expect(r.tribunalRequest).toBe(true);
  });
  it('two official "A" matches at 20, 3 years and 1 day later: 10(2)(c) conditions appear met', () => {
    const r = eligibilityCheck(base({ today: '2027-09-07', nationalities: dual, matches: [youth('2021-09-01'), aMatch('2024-06-01'), aMatch('2024-09-06')] }));
    expect(r.route).toBe('art10(2)(c)');
    expect(r.outcome).toBe('appear_met');
    expect(r.wording[0]).toBe('On the facts entered, the conditions of art. 10(2)(c) appear met.');
  });
  it('one day short of three years: 10(2)(c)(v) is not met', () => {
    const r = eligibilityCheck(base({ today: '2027-09-05', nationalities: dual, matches: [youth('2021-09-01'), aMatch('2024-06-01'), aMatch('2024-09-06')] }));
    expect(byId(r, '10c-gap')?.state).toBe('not_met');
  });
  it('four "A" matches (friendlies count): 10(2)(c)(iv) is not met', () => {
    const r = eligibilityCheck(base({ today: '2028-01-01', nationalities: dual, matches: [aMatch('2023-06-01'), aMatch('2023-09-01', false), aMatch('2023-10-01', false), aMatch('2024-01-05')] }));
    expect(byId(r, '10c-three')?.state).toBe('not_met');
    expect(r.wording).toContain('Condition 10(2)(c)(iv) is not met on the facts entered.');
  });
  it('an "A" match at a World Cup final tournament: 10(2)(c)(vi) is not met', () => {
    const r = eligibilityCheck(base({ today: '2028-01-01', nationalities: dual, matches: [aMatch('2022-11-20', true, true)] }));
    expect(byId(r, '10c-final')?.state).toBe('not_met');
    expect(r.outcome).toBe('not_met');
  });
  it('a second change: 10(1) allows it once only', () => {
    const r = eligibilityCheck(base({ nationalities: dual, previousChanges: 1, matches: [youth('2021-09-01')] }));
    expect(byId(r, '10-once')?.state).toBe('not_met');
    expect(r.outcome).toBe('not_met');
  });
  it('youth caps before the nationality was obtained: 10(2)(b), with art. 8 behind it', () => {
    const r = eligibilityCheck(base({ nationalities: [{ association: 'Israel', how: 'naturalisation', since: '2024-01-01' }, { association: 'France', how: 'birth' }],
      matches: [youth('2021-09-01')], birthplace: 'France', parentsBirthplaces: ['Israel'] }));
    expect(r.route).toBe('art10(2)(b)');
    expect(byId(r, '10b-78')?.state).toBe('met');
    expect(byId(r, '10b-21')?.state).toBe('met');
  });
  it('friendlies alone do not tie a player (art. 6(3) speaks of official competitions)', () => {
    const r = eligibilityCheck(base({ nationalities: dual, matches: [aMatch('2024-06-01', false)] }));
    expect(r.route).toBe('art6');
    expect(r.tiedTo).toBeNull();
  });
});

describe('art. 9: stateless', () => {
  it('the conditions are listed and the unknown ones named', () => {
    const r = eligibilityCheck(base({ nationalities: [], stateless: true, residence: [{ association: 'Israel', from: '2018-01-01', to: '2025-12-31' }] }));
    expect(r.route).toBe('art9');
    expect(byId(r, '9c')?.state).toBe('met');
    expect(byId(r, '9b')?.state).toBe('cannot_check');
    expect(r.outcome).toBe('cannot_check');
  });
});
