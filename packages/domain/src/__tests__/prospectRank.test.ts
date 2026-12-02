// Prospect ranking (wave 5, package C): each factor's table and its unknown
// case, the rescaling when factors are unknown, coverage and low data, ties,
// filters, custom weights and all-zero weights. Every player, club and
// requirement here is invented.
import { describe, expect, it } from 'vitest';
import {
  rankProspects, cleanRankWeights, rankAge, leagueTierOf, isProspect,
  DEFAULT_RANK_WEIGHTS, RANK_FACTORS, RANK_LIMITS, type RankRow, type RankFactor,
} from '../engines/prospectRank.js';

const TODAY = '2026-12-02';

// The contract of plan 3.3, as it writes it.
const W_AGE = 20;
const W_LEVEL = 20;
const W_MINUTES = 15;
const W_NEED = 20;
const W_CONTRACT = 10;
const W_SMALL = 5;
const MAX_ROWS = 50;
const LOW_DATA = 0.5;

// The values of the factor tables (plan 6).
const V_085 = 0.85;
const V_065 = 0.65;
const V_045 = 0.45;
const V_025 = 0.25;
const V_01 = 0.1;
const V_07 = 0.7;
const V_09 = 0.9;
const V_055 = 0.55;
const V_03 = 0.3;
const V_06 = 0.6;
const V_075 = 0.75;
const V_05 = 0.5;
const V_04 = 0.4;
const V_02 = 0.2;

// Ages, minutes and counts used below.
const AGE_ON_BIRTHDAY = 22;
const AGE_DAY_BEFORE = 21;
const TM_TIER = 6;
const TIER_FIVE = 5;
const FULL = 90;
const HALF = 45;
const MINUTES_SUM = 135;
const TWO = 2;
const HEIGHT_CM = 178;
const PERFECT = 100;
const EXTRA_ROWS = 7;
const MAX_AGE = 22;
const LOW_AGE_WEIGHT = 5;
const HIGH_LEVEL_WEIGHT = 60;
const OVER_MAX = 150;
const BELOW_MIN = -3;
const WEIGHT_TEXT = 40;
const ROUNDING = 0.3;
const PRECISION = 10;
const SMALL_KNOWN = 3;

type P = Record<string, unknown>;
type Opts = Partial<Parameters<typeof rankProspects>[1]>;
const cand = (id: string, extra: P = {}): P => ({ id, name: `Fiktiv ${id}`, stage: 'tracking', category: 'men', ...extra });
const rank = (players: P[], opts: Opts = {}): RankRow[] => rankProspects(players, { today: TODAY, ...opts });
const one = (p: P, opts: Opts = {}): RankRow => {
  const rows = rank([p], opts);
  expect(rows).toHaveLength(1);
  return rows[0];
};
const factor = (row: RankRow, f: RankFactor) => row.factors.find((x) => x.factor === f)!;
const valueOf = (p: P, f: RankFactor, opts: Opts = {}) => factor(one(p, opts), f).value;

describe('the contract', () => {
  it('keeps the factor list, the default weights and the limits of plan 3.3', () => {
    expect(RANK_FACTORS).toEqual(['age', 'level', 'minutes', 'need', 'contract', 'progress', 'passport', 'profile']);
    expect(DEFAULT_RANK_WEIGHTS).toEqual({
      age: W_AGE, level: W_LEVEL, minutes: W_MINUTES, need: W_NEED, contract: W_CONTRACT, progress: W_SMALL, passport: W_SMALL, profile: W_SMALL,
    });
    expect(RANK_LIMITS).toEqual({ lowData: LOW_DATA, max: MAX_ROWS });
  });
  it('gives every row its eight factors in order, with a reason in Hebrew and English', () => {
    const row = one(cand('a', { dob: '2006-01-01' }));
    expect(row.factors.map((f) => f.factor)).toEqual([...RANK_FACTORS]);
    expect(row.factors.filter((f) => !f.why.he || !f.why.en)).toEqual([]);
  });
});

describe('age', () => {
  it.each([
    ['2008-01-01', 1], ['2007-12-02', 1], ['2007-12-03', 1], ['2005-06-01', V_085], ['2004-12-03', V_085],
    ['2003-06-01', V_065], ['2001-06-01', V_045], ['1999-06-01', V_025], ['1998-06-01', V_01], ['1990-01-01', V_01],
  ])('born %s → %s', (dob, v) => {
    expect(valueOf(cand('a', { dob }), 'age')).toBe(v);
  });
  it('counts a birthday only once it has come', () => {
    expect(rankAge('2004-12-02', TODAY)).toBe(AGE_ON_BIRTHDAY);
    expect(rankAge('2004-12-03', TODAY)).toBe(AGE_DAY_BEFORE);
    expect(rankAge('2030-01-01', TODAY)).toBeNull();
  });
  it('is unknown with no date of birth, and lists dob as missing', () => {
    const row = one(cand('a'));
    expect(factor(row, 'age').value).toBeNull();
    expect(factor(row, 'age').points).toBe(0);
    expect(row.missing).toContain('dob');
  });
});

describe('level (the values the app stores)', () => {
  it.each([
    ['1st', 1], ['2nd', V_07], ['Tier 2', V_07], ['3rd', V_045], ['4th', V_025], ['5th+', V_025], ['Tier 5+', V_025], [TM_TIER, V_025],
  ])('leagueTier %s → %s', (leagueTier, v) => {
    expect(valueOf(cand('a', { leagueTier }), 'level')).toBe(v);
  });
  it('labels the tier as the app shows it', () => {
    expect(leagueTierOf({ leagueTier: '5th+' })).toEqual({ tier: TIER_FIVE, label: '5+' });
    expect(leagueTierOf({ leagueTier: 'Tier 1' })).toEqual({ tier: 1, label: '1' });
  });
  it.each([
    ['2nd', 'Current Senior', V_09], ['2nd', 'Former Senior', V_085], ['3rd', 'Current Youth', V_055],
    ['4th', 'Former Youth', V_03], ['1st', 'Current Senior', 1],
  ])('tier %s with %s → %s (bonus, capped at 1)', (leagueTier, natTeamStatus, v) => {
    expect(valueOf(cand('a', { leagueTier, natTeamStatus }), 'level')).toBeCloseTo(v as number, PRECISION);
  });
  it('with no tier, takes the national team alone and still lists the tier as missing', () => {
    const row = one(cand('a', { natTeamStatus: 'Current Youth' }));
    expect(factor(row, 'level').value).toBe(V_06);
    expect(row.missing).toContain('leagueTier');
  });
  it('ignores a leftover tier in manual league mode, and the legacy "None"', () => {
    expect(valueOf(cand('a', { leagueMode: 'manual', leagueManual: 'Ligat Fiktiv', leagueTier: '1st' }), 'level')).toBeNull();
    expect(valueOf(cand('a', { natTeamStatus: 'None' }), 'level')).toBeNull();
    expect(valueOf(cand('a'), 'level')).toBeNull();
  });
});

describe('minutes', () => {
  const match = (id: string, date: string, stats: Record<string, P>): P => ({ id, date, homeTeam: 'FC Fiktiv', awayTeam: 'SC Dummy', playerStats: stats });
  it('is this season\'s minutes over matches × 90, from match documents', () => {
    const matchRows = [
      match('m1', '2026-09-01', { a: { minutes: FULL } }),
      match('m2', '2026-10-01', { a: { minutes: HALF } }),
      match('m0', '2026-03-01', { a: { minutes: 0 } }),      // last season: not counted
      match('m3', '2026-11-01', { b: { minutes: FULL } }),   // someone else
    ];
    const row = one(cand('a'), { matchRows });
    expect(factor(row, 'minutes').value).toBe(V_075);
    expect(factor(row, 'minutes').facts).toEqual({ minutes: MINUTES_SUM, matches: TWO });
  });
  it('reads flat rows too, and counts a match without minutes as 0', () => {
    const matchRows = [{ playerId: 'a', date: '2026-08-20', stat: { minutes: FULL } }, { playerId: 'a', date: '2026-08-27', stat: { minutes: 0 } }];
    expect(valueOf(cand('a'), 'minutes', { matchRows })).toBe(V_05);
  });
  it('is unknown with no match this season', () => {
    const row = one(cand('a'), { matchRows: [match('m0', '2026-03-01', { a: { minutes: FULL } })] });
    expect(factor(row, 'minutes').value).toBeNull();
    expect(row.missing).toContain('matches');
  });
});

describe('need (fit to the open requests)', () => {
  const req = (id: string, extra: P = {}): P => ({ id, clubName: 'Hapoel Fiktiv', requiredPosition: 'ST', gender: 'Men', status: 'open', ...extra });
  const st = cand('s', { primaryPosition: 'ST', gender: 'Men', dob: '2005-01-01' });
  const lb = cand('l', { primaryPosition: 'LB', gender: 'Men', dob: '2005-01-01' });
  it('is the best matching score ÷ 100 over the open requests', () => {
    const requirements = [req('r1'), req('r2', { requiredPosition: 'LB', clubName: 'Maccabi Dummy' })];
    const rows = rank([st, lb], { requirements });
    const need = (id: string) => factor(rows.find((r) => r.id === id)!, 'need');
    expect(need('s').value).toBeGreaterThan(V_05);
    expect(need('s').facts).toMatchObject({ club: 'Hapoel Fiktiv', position: 'ST' });
    expect(need('l').facts).toMatchObject({ club: 'Maccabi Dummy', position: 'LB' });
  });
  it('is unknown with no open request (closed and expired ones do not count)', () => {
    const requirements = [req('r1', { status: 'closed' }), req('r2', { validUntil: '2026-11-30' }), req('r3', { deletedAt: 'x' })];
    expect(valueOf(st, 'need', { requirements })).toBeNull();
    expect(valueOf(st, 'need')).toBeNull();
  });
  it('is 0 when no open request takes the player (a women\'s request for a man)', () => {
    expect(valueOf(st, 'need', { requirements: [req('r1', { gender: 'Women' })] })).toBe(0);
  });
  it('narrows to one club\'s requests with filter.club', () => {
    const requirements = [req('r1'), req('r2', { clubName: 'Beitar Dummy', requiredPosition: 'GK' })];
    const row = one(st, { requirements, filter: { club: 'beitar dummy' } });
    expect(factor(row, 'need').facts).toMatchObject({ club: 'Beitar Dummy', position: 'GK' });
  });
  it('with one named request: its position is looked at and the players it rules out are not listed', () => {
    const woman = cand('w', { primaryPosition: 'ST', gender: 'Women', category: 'women' });
    const rows = rank([st, lb, woman], { requirements: [req('r1')], filter: { requirementId: 'r1' } });
    expect(rows.map((r) => r.id)).toEqual(['s']);
  });
  it('never puts a budget or an asking price in a reason', () => {
    const asks = cand('s', { primaryPosition: 'ST', gender: 'Men', salary: '9000', transferFee: '250000' });
    const requirements = [req('r1', { salary: '7000', transferFee: '200000' })];
    const text = JSON.stringify(rank([asks], { requirements }));
    const banned = ['7000', '9000', '200000', '250000', 'budget', 'תקציב'];
    expect(banned.filter((w) => text.toLowerCase().includes(w))).toEqual([]);
  });
});

describe('contract', () => {
  it.each([
    ['2027-03-01', 1], ['2027-06-02', 1], ['2027-10-01', V_07], ['2028-06-01', V_04], ['2029-12-01', V_02], ['2026-06-30', 1],
  ])('ends %s → %s', (contractEnd, v) => {
    expect(valueOf(cand('a', { contractEnd }), 'contract')).toBe(v);
  });
  it('counts a free agent as 1 and is unknown with nothing stored', () => {
    expect(valueOf(cand('a', { contractStatus: 'Free' }), 'contract')).toBe(1);
    const row = one(cand('a'));
    expect(factor(row, 'contract').value).toBeNull();
    expect(row.missing).toContain('contractEnd');
  });
});

describe('progress', () => {
  it('is 1 in process, 0.6 tracking with a touch in 30 days, else 0.3; never unknown', () => {
    expect(valueOf(cand('a', { stage: 'in_process', status: 'Initial Talks' }), 'progress')).toBe(1);
    expect(valueOf(cand('a', { status: 'Mandate Received' }), 'progress')).toBe(1);   // the status decides the stage
    expect(valueOf(cand('a'), 'progress', { touches: [{ playerId: 'a', at: '2026-11-22T10:00:00Z' }] })).toBe(V_06);
    expect(valueOf(cand('a'), 'progress', { touches: [{ playerId: 'a', at: '2026-10-01T10:00:00Z' }] })).toBe(V_03);
    expect(valueOf(cand('a'), 'progress', { touches: [{ playerId: 'b', at: '2026-12-01T10:00:00Z' }] })).toBe(V_03);
    expect(valueOf(cand('a', { linkedClubs: [{ clubName: 'FC Fiktiv', linkedAt: '2026-11-30T09:00:00Z' }] }), 'progress')).toBe(V_06);
    expect(valueOf(cand('a'), 'progress')).toBe(V_03);
  });
});

describe('passport', () => {
  it('is 1 for an EU nationality, an Israeli, or a Jewish-abroad candidate; 0.3 otherwise; unknown with none', () => {
    expect(valueOf(cand('a', { nationalities: ['Brazil', 'Portugal'] }), 'passport')).toBe(1);
    expect(valueOf(cand('a', { nationalities: ['Israel'] }), 'passport')).toBe(1);
    expect(valueOf(cand('a', { category: 'jewish', nationalities: ['Argentina'] }), 'passport')).toBe(1);
    expect(valueOf(cand('a', { nationalities: ['Nigeria'] }), 'passport')).toBe(V_03);
    const row = one(cand('a'));
    expect(factor(row, 'passport').value).toBeNull();
    expect(row.missing).toContain('nationalities');
  });
});

describe('profile', () => {
  it('is the share present of video, profile link, position, height and foot; never unknown', () => {
    expect(valueOf(cand('a'), 'profile')).toBe(0);
    const full = { videoLink: 'https://video.example/x', profileLink: 'https://profile.example/x', primaryPosition: 'CM', height: '181', foot: 'Left' };
    expect(valueOf(cand('a', full), 'profile')).toBe(1);
    const row = one(cand('a', { primaryPosition: 'CM', height: HEIGHT_CM }));
    expect(factor(row, 'profile').value).toBe(V_04);
    expect(row.missing).toEqual(expect.arrayContaining(['videoLink', 'profileLink', 'foot']));
    expect(row.missing).not.toContain('height');
  });
});

describe('the sum', () => {
  it('rescales over the known factors and the points add up to the score', () => {
    // Known: age 1, level 0.7, contract 1 (free), progress 0.3, passport 1, profile 0.2.
    // Unknown: minutes and need, so the known weight is 65 of 100.
    const p = cand('a', { dob: '2008-03-01', leagueTier: '2nd', contractStatus: 'Free', nationalities: ['Israel'], primaryPosition: 'CM' });
    const row = one(p);
    const known = W_AGE + W_LEVEL + W_CONTRACT + W_SMALL * SMALL_KNOWN;
    const sum = W_AGE * 1 + W_LEVEL * V_07 + W_CONTRACT * 1 + W_SMALL * V_03 + W_SMALL * 1 + W_SMALL * V_02;
    expect(row.score).toBeCloseTo((PERFECT * sum) / known, 1);
    expect(row.coverage).toBe(known / PERFECT);
    expect(row.lowData).toBe(false);
    const points = row.factors.reduce((s, f) => s + f.points, 0);
    expect(Math.abs(points - row.score)).toBeLessThanOrEqual(ROUNDING);
    expect(factor(row, 'minutes').points).toBe(0);
  });
  it('marks a row low on data under 50% coverage', () => {
    const row = one(cand('a', { primaryPosition: 'LB' }));   // only progress and profile known: 10 of 100
    expect(row.coverage).toBe(V_01);
    expect(row.lowData).toBe(true);
    expect(row.missing).toEqual(expect.arrayContaining(['dob', 'leagueTier', 'contractEnd', 'nationalities']));
  });
  it('sorts low-data rows after the others at an equal score, and ties by name', () => {
    const profile = { videoLink: 'v', profileLink: 'p', primaryPosition: 'CM', height: '180', foot: 'Right' };
    const full = cand('full', {
      name: 'Zed Fiktiv', stage: 'in_process', status: 'Negotiation', dob: '2008-01-01', leagueTier: '1st', contractStatus: 'Free', nationalities: ['Israel'], ...profile,
    });
    const thin = cand('thin', { name: 'Adam Fiktiv', stage: 'in_process', status: 'Negotiation', dob: '2008-01-01', ...profile });
    const rows = rank([thin, full]);
    expect(rows.map((r) => r.score)).toEqual([PERFECT, PERFECT]);
    expect(rows.map((r) => r.id)).toEqual(['full', 'thin']);
    const a = cand('a', { name: 'Bet Fiktiv', dob: '2008-01-01' });
    const b = cand('b', { name: 'Alef Fiktiv', dob: '2008-01-01' });
    expect(rank([a, b]).map((r) => r.id)).toEqual(['b', 'a']);
  });
  it('never reads free-text notes', () => {
    const base = { dob: '2005-01-01', leagueTier: '2nd', name: 'Same Fiktiv' };
    const [x, y] = rank([cand('x', base), cand('y', { ...base, notes: 'great talent, top potential, sign him now' })]);
    expect(x.score).toBe(y.score);
  });
});

describe('who is ranked', () => {
  it('lists only tracking and in-process players, never represented, not relevant or deleted ones', () => {
    const players = [
      cand('t'), cand('i', { stage: 'in_process' }), cand('r', { stage: 'represented' }), { id: 'old', fullName: 'Legacy Represented' },
      cand('n', { stage: 'not_relevant' }), cand('nr', { status: 'Not Relevant' }), cand('d', { deletedAt: '2026-11-01' }),
    ];
    expect(rank(players).map((r) => r.id).sort()).toEqual(['i', 't']);
    expect(isProspect({ stage: 'represented' })).toBe(false);
  });
  it('returns at most RANK_LIMITS.max rows', () => {
    const players = Array.from({ length: MAX_ROWS + EXTRA_ROWS }, (_, i) => cand(`p${i}`));
    expect(rank(players)).toHaveLength(MAX_ROWS);
  });
  it('answers empty without a readable day', () => {
    expect(rankProspects([cand('a')], { today: '' })).toEqual([]);
  });
});

describe('filters', () => {
  const players = [
    cand('lb1', { primaryPosition: 'LB', dob: '2006-01-01' }),
    cand('lb2', { primaryPosition: 'CB', secondaryPositions: ['LB'], dob: '2000-01-01', category: 'youth' }),
    cand('st', { primaryPosition: 'ST', dob: '2004-01-01', category: 'women' }),
    cand('noage', { primaryPosition: 'LB' }),
  ];
  it('by position (primary or secondary)', () => {
    expect(rank(players, { filter: { position: 'lb' } }).map((r) => r.id).sort()).toEqual(['lb1', 'lb2', 'noage']);
  });
  it('by pipeline', () => {
    expect(rank(players, { filter: { pipeline: 'women' } }).map((r) => r.id)).toEqual(['st']);
  });
  it('by maximum age (an unknown age is left out)', () => {
    expect(rank(players, { filter: { maxAge: MAX_AGE } }).map((r) => r.id).sort()).toEqual(['lb1', 'st']);
  });
});

describe('weights', () => {
  const young = cand('young', { name: 'Young Fiktiv', dob: '2008-01-01', leagueTier: '4th' });
  const level = cand('level', { name: 'Level Fiktiv', dob: '1997-01-01', leagueTier: '1st' });
  it('a custom set changes the order', () => {
    expect(rank([young, level])[0].id).toBe('young');      // equal age and level weights: 1 + 0.25 against 0.1 + 1
    expect(rank([young, level], { weights: { age: LOW_AGE_WEIGHT, level: HIGH_LEVEL_WEIGHT } })[0].id).toBe('level');
    expect(factor(rank([young], { weights: { age: LOW_AGE_WEIGHT } })[0], 'age').weight).toBe(LOW_AGE_WEIGHT);
  });
  it('fills a missing weight with its default and keeps each one 0..100', () => {
    expect(cleanRankWeights({ age: OVER_MAX, level: BELOW_MIN, minutes: String(WEIGHT_TEXT), need: 'x' })).toEqual({
      weights: { ...DEFAULT_RANK_WEIGHTS, age: PERFECT, level: 0, minutes: WEIGHT_TEXT }, usedDefaults: false,
    });
    expect(cleanRankWeights(null)).toEqual({ weights: DEFAULT_RANK_WEIGHTS, usedDefaults: false });
  });
  it('all zero is refused and the defaults are used', () => {
    const zero = Object.fromEntries(RANK_FACTORS.map((f) => [f, 0]));
    expect(cleanRankWeights(zero)).toEqual({ weights: DEFAULT_RANK_WEIGHTS, usedDefaults: true });
    expect(rank([young, level], { weights: zero })).toEqual(rank([young, level]));
  });
});
