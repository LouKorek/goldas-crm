// Training compensation (RSTP Annexe 4) and solidarity (Annexe 5): the worked
// examples of the FIFA wave plan (sections 4.6 and 5.4), each number checked
// by hand against the articles quoted in the engine.
import { describe, it, expect } from 'vitest';
import {
  trainingCompensation, solidarityContribution, rewardsText, TR_TEXT, TR_NOTES, TR_ASSUMPTIONS, TR_CLOSING,
  type TcInput, type SolInput, type CareerRow,
} from '../engines/trainingRewards.js';
import { TRAINING_COSTS, ASSOCIATION_CATEGORIES, EU_EEA, associationOfCountry, associationName } from '../trainingCosts.js';

// Expected figures, by worked example (amounts in the currency of the table).
const UEFA_ROW = { currency: 'EUR', I: 90000, II: 60000, III: 30000, IV: 10000 };
const CONMEBOL_I = 50000;
const ASSOCIATIONS = 211;
const ISRAEL_PAGE = 8;
const EU_EEA_COUNT = 30;
const UEFA_IV = UEFA_ROW.IV;
const UEFA_II = UEFA_ROW.II;
const UEFA_III = UEFA_ROW.III;
const LEAP = 366;
const COMMON = 365;
const T1_LAST_DAYS = 182;
const T1_LAST_AMOUNT = 29836.07;
const T1_TOTAL = 189836.07;
const T1_YEARS = [
  [2018, UEFA_IV, UEFA_IV], [2019, UEFA_IV, UEFA_IV], [2020, UEFA_IV, UEFA_IV], [2021, UEFA_IV, UEFA_IV],
  [2022, UEFA_II, UEFA_II], [2023, UEFA_II, UEFA_II], [2024, UEFA_II, T1_LAST_AMOUNT],
];
const T1_LAST_INDEX = T1_YEARS.length - 1;
const T2_BASE = 75000;
const T2_FIRST_DAYS = 184;
const T2_FIRST_AMOUNT = 37704.92;
const T2_YEARS = [[2024, T2_FIRST_DAYS, T2_FIRST_AMOUNT], [2025, COMMON, T2_BASE]];
const T2_TOTAL = 112704.92;
const T4_FIRST_AMOUNT = 15123.29;
const T4_YEARS = [
  [2022, T2_FIRST_DAYS, UEFA_III, T4_FIRST_AMOUNT], [2023, COMMON, UEFA_III, UEFA_III],
  [2024, LEAP, UEFA_III, UEFA_III], [2025, COMMON, UEFA_III, UEFA_III],
];
const T4_TOTAL = 105123.29;
const T10_AMOUNT = 16.44;
const T11_EARLIER = 20000;
const EARLY_LAST_YEAR = 2022;
const EARLY_TOTAL = 100000;
const GAP_YEAR = 2018;
const GAP_DAYS = 181;
const MIN_SOURCES = 3;
const S1_FEE = 1000000;
const S1_RECEIVED = 950000;
const S1_POT = 50000;
const S1_AMOUNTS = { A: 10000, B: 12479.45, C: 17520.55, D: 10000 };
const S1_B_SHARE = 0.249589;
const SHARE_DIGITS = 6;
const S3_UNALLOCATED = 10000;
const S4_UNALLOCATED = 5000;
const S5_INSTALMENTS = [400000, 300000, 300000];
const S5_FIRST = { A: 4000, B: 4991.78, C: 7008.22, D: 4000 };
const S7_BIRTH_YEARS = [1996, 1997, 1998, 1999, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009, 2010];
const S7_TOLERANCE = 1.000001;
const NO_FEE = 0;

const row = (club: string, association: string, from: string, to: string, extra: Partial<CareerRow> = {}): CareerRow => ({ club, association, from, to, status: 'amateur', ...extra });

// T1: born 2006-03-15, Israeli club 2017-09-01 to 2024-06-30, first professional
// registration with a German category II club on 2024-07-01.
const T1: TcInput = {
  dateOfBirth: '2006-03-15',
  career: [row('Hapoel Example', 'ISR', '2017-09-01', '2024-06-30')],
  move: { type: 'first_professional', registrationDate: '2024-07-01', newClub: { name: 'Club GER', association: 'GER', category: 'II' } },
};
// T2: the same player, professional at German club B (II) 2024-07-01 to 2025-12-31, to a Belgian category I club on 2026-01-01.
const T2: TcInput = {
  dateOfBirth: '2006-03-15',
  career: [row('Hapoel Example', 'ISR', '2017-09-01', '2024-06-30'), row('Club B', 'GER', '2024-07-01', '2025-12-31', { status: 'professional', category: 'II' })],
  move: { type: 'international_transfer', registrationDate: '2026-01-01', newClub: { name: 'Club BEL', association: 'BEL', category: 'I' }, contractOffer: 'unknown' },
};
// T4: born 2004-08-20, Belgian category I club 2022-07-01 to 2026-06-30, to an Israeli category III club on 2026-07-01.
const T4: TcInput = {
  dateOfBirth: '2004-08-20',
  career: [row('Club BEL', 'BEL', '2022-07-01', '2026-06-30', { status: 'professional', category: 'I' })],
  move: { type: 'international_transfer', registrationDate: '2026-07-01', newClub: { name: 'Club ISR', association: 'ISR', category: 'III' } },
};

describe('the data of the 2026 costs document', () => {
  it('has the amounts of page 1 and all 211 associations', () => {
    const t = TRAINING_COSTS[0];
    expect(t.status).toBe('verified');
    expect(t.perYear.UEFA).toEqual(UEFA_ROW);
    expect(t.perYear.CONMEBOL.I).toBe(CONMEBOL_I);
    expect(t.perYear.AFC.I).toBeNull();
    expect(Object.keys(ASSOCIATION_CATEGORIES)).toHaveLength(ASSOCIATIONS);
    expect(ASSOCIATION_CATEGORIES.ISR).toMatchObject({ confederation: 'UEFA', categories: ['III', 'IV'], status: 'verified', page: ISRAEL_PAGE });
    expect(ASSOCIATION_CATEGORIES.NED.categories).toEqual(['I', 'II', 'III', 'IV']);
    expect(ASSOCIATION_CATEGORIES.VIN.categories).toEqual(['IV']);
    expect(EU_EEA).toHaveLength(EU_EEA_COUNT);
    expect(EU_EEA).not.toContain('ISR');
    expect(EU_EEA).not.toContain('ENG');
  });
  it('maps the CRM country names to association codes', () => {
    expect(associationOfCountry('Israel')).toBe('ISR');
    expect(associationOfCountry('Ivory Coast')).toBe('CIV');
    expect(associationOfCountry('Ireland')).toBe('IRL');
    expect(associationOfCountry('Turkey')).toBe('TUR');
    expect(associationOfCountry('United Kingdom')).toBeNull();
    expect(associationName('KOR')).toBe('South Korea');
  });
});

describe('training compensation (Annexe 4)', () => {
  it('T1: first professional registration, Israel to a German category II club', () => {
    const r = trainingCompensation(T1);
    expect(r.errors).toEqual([]);
    expect(r.due).toBe(true);
    expect(r.currency).toBe('EUR');
    expect(r.lines).toHaveLength(1);
    const years = r.lines[0].years;
    expect(years.map((y) => [y.year, y.rate, y.amount])).toEqual(T1_YEARS);
    expect(years[T1_LAST_INDEX]).toMatchObject({ days: T1_LAST_DAYS, daysIn: LEAP });
    expect(r.total).toBe(T1_TOTAL);
    expect(r.payBy).toBe('2024-07-31');
    expect(r.euEea).toBe(false);
  });

  it('T2: EU/EEA, from German category II to Belgian category I: the average, and a warning on the offer', () => {
    const r = trainingCompensation(T2);
    expect(r.baseRate).toBe(T2_BASE);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].club).toBe('Club B');
    expect(r.lines[0].years.map((y) => [y.year, y.days, y.amount])).toEqual(T2_YEARS);
    expect(r.total).toBe(T2_TOTAL);
    expect(r.notes).toContain(TR_NOTES.offerUnknown);
    expect(r.sources.some((s) => s.article.startsWith('Annexe 4 art. 6(1)(a)') && s.edition === 'July 2025')).toBe(true);
    expect(r.assumptions).toContain(TR_ASSUMPTIONS.A5);
  });

  it('T2: no offer from the former club: its line is zero', () => {
    const r = trainingCompensation({ ...T2, move: { ...T2.move, contractOffer: 'not_offered' } });
    expect(r.total).toBe(0);
    expect(r.due).toBe(false);
    expect(r.lines[0].note).toBe(TR_NOTES.offerNot);
  });

  it('T3: from Belgian category I to German category II: the lower club\'s costs', () => {
    const r = trainingCompensation({
      ...T2,
      career: [row('Club BEL', 'BEL', '2024-07-01', '2025-12-31', { status: 'professional', category: 'I' })],
      move: { ...T2.move, newClub: { name: 'Club GER', association: 'GER', category: 'II' }, contractOffer: 'offered' },
    });
    expect(r.baseRate).toBe(UEFA_II);
    expect(r.sources.some((s) => s.article.startsWith('Annexe 4 art. 6(1)(b)'))).toBe(true);
    expect(r.notes).not.toContain(TR_NOTES.offerUnknown);
  });

  it('T4: Belgium to Israel category III: the year of the 22nd birthday is not counted', () => {
    const r = trainingCompensation(T4);
    expect(r.euEea).toBe(false);
    expect(r.lines[0].years.map((y) => [y.year, y.days, y.rate, y.amount])).toEqual(T4_YEARS);
    expect(r.total).toBe(T4_TOTAL);
  });

  it('T5: the same to an Israeli category IV club: not due', () => {
    const r = trainingCompensation({ ...T4, move: { ...T4.move, newClub: { ...T4.move.newClub, category: 'IV' } } });
    expect(r.due).toBe(false);
    expect(r.reason).toBe('category_iv');
    expect(r.sources.some((s) => s.article.startsWith('Annexe 4 art. 2(2)(b)'))).toBe(true);
  });

  it('an Israeli club of unknown category: both III and IV are shown', () => {
    const r = trainingCompensation({ ...T4, move: { ...T4.move, newClub: { ...T4.move.newClub, category: null } } });
    expect(r.errors).toEqual([]);
    expect(r.byCategory?.map((b) => [b.category, b.result.total, b.result.reason])).toEqual([['III', T4_TOTAL, null], ['IV', null, 'category_iv']]);
    expect(r.total).toBeNull();
    expect(r.notes).toContain(TR_NOTES.bothCategories);
  });

  it('T6: born 2003, registered on 31 December 2026 (due) and on 1 January 2027 (not due)', () => {
    const base: TcInput = {
      dateOfBirth: '2003-06-01',
      career: [row('Club FRA', 'FRA', '2019-07-01', '2026-06-30', { status: 'professional', category: 'II' })],
      move: { type: 'international_transfer', registrationDate: '2026-12-31', newClub: { name: 'Club ISR', association: 'ISR', category: 'III' } },
    };
    expect(trainingCompensation(base).due).toBe(true);
    const late = trainingCompensation({ ...base, move: { ...base.move, registrationDate: '2027-01-01' } });
    expect(late.due).toBe(false);
    expect(late.reason).toBe('after_age_23');
    expect(late.sources[0]).toMatchObject({ edition: 'January 2027', article: 'art. 20, p. 51', status: 'verified' });
  });

  it('T7: a female player: not applicable', () => {
    const r = trainingCompensation({ ...T1, gender: 'female' });
    expect(r.applicable).toBe(false);
    expect(r.reason).toBe('women');
  });

  it('T8: a professional moving between two Israeli clubs: outside the annexe', () => {
    const r = trainingCompensation({
      dateOfBirth: '2005-01-01',
      career: [row('Club A', 'ISR', '2017-01-01', '2025-06-30', { status: 'professional' })],
      move: { type: 'international_transfer', registrationDate: '2025-07-01', newClub: { name: 'Club B', association: 'ISR', category: 'III' } },
    });
    expect(r.applicable).toBe(false);
    expect(r.reason).toBe('outside_annexe');
    expect(r.sources.some((s) => s.article.startsWith('art. 1(2)'))).toBe(true);
  });

  it('T9: a first professional registration in Israel after a career only in Israel: national rules', () => {
    const r = trainingCompensation({
      dateOfBirth: '2006-03-15',
      career: [row('Club A', 'ISR', '2018-01-01', '2021-12-31'), row('Club B', 'ISR', '2022-01-01', '2024-06-30')],
      move: { type: 'first_professional', registrationDate: '2024-07-01', newClub: { name: 'Club C', association: 'ISR', category: 'III' } },
    });
    expect(r.lines.every((l) => l.nationalRules)).toBe(true);
    expect(r.total).toBeNull();
    expect(r.reason).toBe('national_rules_only');
    expect(r.sources.some((s) => s.status === 'guidance')).toBe(true);
  });

  it('T10: three days at the CAF category IV rate (2,000 x 3/365): under EUR 100', () => {
    const r = trainingCompensation({
      dateOfBirth: '2008-01-01',
      career: [row('Club X', 'GHA', '2021-01-01', '2021-01-03'), row('Club Y', 'NGA', '2021-01-04', '2026-06-30')],
      move: { type: 'first_professional', registrationDate: '2026-07-01', newClub: { name: 'Club Z', association: 'EGY', category: 'II' } },
    });
    const x = r.lines.find((l) => l.club === 'Club X');
    expect(x?.amount).toBe(T10_AMOUNT);
    expect(x?.underClearingHouseMinimum).toBe(true);
    expect(r.currency).toBe('USD');
    expect(r.notes).toContain(TR_NOTES.under100);
  });

  it('T11: the former club terminated without just cause: its line is zero, earlier clubs unchanged', () => {
    const input: TcInput = {
      dateOfBirth: '2006-03-15',
      career: [row('Club A', 'ISR', '2018-01-01', '2019-12-31'), row('Club B', 'CYP', '2020-01-01', '2021-12-31'), row('Club C', 'GRE', '2022-01-01', '2024-06-30', { category: 'III' })],
      move: { type: 'first_professional', registrationDate: '2024-07-01', newClub: { name: 'Club D', association: 'GER', category: 'II' }, terminatedWithoutJustCause: true, contractOffer: 'offered' },
    };
    const r = trainingCompensation(input);
    const plain = trainingCompensation({ ...input, move: { ...input.move, terminatedWithoutJustCause: false } });
    expect(r.lines.find((l) => l.club === 'Club C')?.amount).toBe(0);
    expect(r.lines.find((l) => l.club === 'Club A')?.amount).toBe(plain.lines.find((l) => l.club === 'Club A')?.amount);
    expect(r.lines.find((l) => l.club === 'Club B')?.amount).toBe(T11_EARLIER);
    expect(r.notes).toContain(TR_NOTES.terminated);
  });

  it('T12: typed errors and no number', () => {
    const overlap = trainingCompensation({ ...T1, career: [row('A', 'ISR', '2017-01-01', '2020-12-31'), row('B', 'ISR', '2020-06-01', '2024-06-30')] });
    expect(overlap.errors).toEqual(['overlap']);
    expect(overlap.total).toBeNull();
    expect(trainingCompensation({ ...T1, dateOfBirth: '' }).errors).toContain('missing_date_of_birth');
    expect(trainingCompensation({ ...T1, move: { ...T1.move, newClub: { ...T1.move.newClub, category: null } } }).errors).toEqual(['unknown_category']);
    expect(trainingCompensation({ ...T1, move: { ...T1.move, newClub: { ...T1.move.newClub, association: 'XYZ' } } }).errors).toContain('unknown_association');
    expect(trainingCompensation({ ...T1, move: { ...T1.move, newClub: { ...T1.move.newClub, association: 'ISR', category: 'I' } } }).errors).toEqual(['category_not_available']);
    const noFormerCat = trainingCompensation({ ...T2, career: [row('Club B', 'GER', '2024-07-01', '2025-12-31')] });
    expect(noFormerCat.errors).toEqual(['unknown_former_category']);
    ['overlap', 'missing_date_of_birth', 'unknown_category', 'unknown_association', 'category_not_available', 'unknown_former_category'].forEach((e) => expect(TR_TEXT[e]).toBeTruthy());
  });

  it('T13: every result cites document, edition, article and link, and lists the assumptions used', () => {
    [trainingCompensation(T1), trainingCompensation(T2), trainingCompensation(T4)].forEach((r) => {
      expect(r.sources.length).toBeGreaterThan(MIN_SOURCES);
      r.sources.forEach((s) => {
        expect(s.document).toBeTruthy();
        expect(s.edition).toBeTruthy();
        expect(s.url.startsWith('https://')).toBe(true);
        expect(['verified', 'guidance']).toContain(s.status);
        expect(s.status !== 'verified' || !!s.article).toBe(true);
      });
      expect(r.assumptions).toContain(TR_ASSUMPTIONS.A1);
      expect(r.assumptions).toContain(TR_ASSUMPTIONS.A2);
    });
    expect(trainingCompensation(T2).assumptions).toContain(TR_ASSUMPTIONS.A3);
    expect(trainingCompensation(T2).assumptions).toContain(TR_ASSUMPTIONS.A6);
  });

  it('reacquiring amateur status, a stated end of training, leap years and gaps', () => {
    expect(trainingCompensation({ ...T2, move: { ...T2.move, reacquiresAmateur: true } }).reason).toBe('reacquires_amateur');
    const early = trainingCompensation({ ...T1, move: { ...T1.move, trainingCompletedOn: '2022-05-01' } });
    expect(early.lines[0].years.at(-1)?.year).toBe(EARLY_LAST_YEAR);
    expect(early.total).toBe(EARLY_TOTAL);
    expect(early.notes).toContain(TR_NOTES.completedEarly);
    // A gap in the career: nobody is paid for those days.
    const gap = trainingCompensation({ ...T1, career: [row('A', 'ISR', '2018-01-01', '2018-06-30'), row('B', 'ISR', '2019-01-01', '2024-06-30')] });
    expect(gap.lines[0].years[0]).toMatchObject({ year: GAP_YEAR, days: GAP_DAYS, daysIn: COMMON });
  });
});

// S1: born 2000-05-10, EUR 1,000,000 agreed; A (ISR) 2012-2015, B (ISR) 2016 to 2018-06-30,
// C (BEL) 2018-07-01 to 2021, D (GER) 2022-2023; international transfer in 2024.
const S1: SolInput = {
  dateOfBirth: '2000-05-10',
  career: [
    row('A', 'ISR', '2012-01-01', '2015-12-31'), row('B', 'ISR', '2016-01-01', '2018-06-30'),
    row('C', 'BEL', '2018-07-01', '2021-12-31', { status: 'professional' }), row('D', 'GER', '2022-01-01', '2023-12-31', { status: 'professional' }),
  ],
  transfer: { fromAssociation: 'GER', toAssociation: 'ESP', date: '2024-01-15' },
  compensation: { mode: 'agreed', amount: S1_FEE, currency: 'EUR' },
};
const amounts = (r: { lines: { club: string; amount: number }[] }) => Object.fromEntries(r.lines.map((l) => [l.club, l.amount]));

describe('solidarity contribution (Annexe 5)', () => {
  it('S1: the split of the 5% by calendar year', () => {
    const r = solidarityContribution(S1);
    expect(r.errors).toEqual([]);
    expect(r.pot).toBe(S1_POT);
    expect(amounts(r)).toEqual(S1_AMOUNTS);
    expect(r.lines.find((l) => l.club === 'B')?.share).toBeCloseTo(S1_B_SHARE, SHARE_DIGITS);
    expect(r.unallocated).toBe(0);
    expect(r.instalments).toEqual([expect.objectContaining({ amount: S1_FEE, dueBy: '2024-02-14' })]);
  });

  it('S2: the amount received is the compensation with the 5% withheld', () => {
    const r = solidarityContribution({ ...S1, compensation: { mode: 'received', amount: S1_RECEIVED, currency: 'EUR' } });
    expect(r.base).toBe(S1_FEE);
    expect(amounts(r)).toEqual(amounts(solidarityContribution(S1)));
    expect(r.notes).toContain(TR_NOTES.received);
  });

  it('S3: a transfer between two German clubs: only clubs of other associations', () => {
    const r = solidarityContribution({ ...S1, transfer: { ...S1.transfer, toAssociation: 'GER' } });
    expect(r.lines.filter((l) => l.entitled).map((l) => l.club)).toEqual(['A', 'B', 'C']);
    expect(r.lines.find((l) => l.club === 'D')).toMatchObject({ entitled: false, amount: 0 });
    expect(r.unallocated).toBe(S3_UNALLOCATED);
  });

  it('S4: a career that starts in the year of the 14th birthday: 10% of the pot unallocated', () => {
    const r = solidarityContribution({ ...S1, career: [row('A', 'ISR', '2014-01-01', '2015-12-31'), ...S1.career.slice(1)] });
    expect(r.unallocated).toBe(S4_UNALLOCATED);
    expect(r.notes).toContain(TR_NOTES.unallocated);
  });

  it('S5: three instalments, each split by the same shares with its own date', () => {
    const r = solidarityContribution({ ...S1, compensation: { ...S1.compensation, instalments: S5_INSTALMENTS.map((amount, i) => ({ amount, paidOn: ['2024-02-01', '2025-02-01', '2026-02-01'][i] })) } });
    expect(r.instalments.map((i) => i.dueBy)).toEqual(['2024-03-02', '2025-03-03', '2026-03-03']);
    expect(amounts(r.instalments[0])).toEqual(S5_FIRST);
    expect(r.notes).not.toContain(TR_NOTES.instalments);
  });

  it('S6: a free transfer: nothing to distribute', () => {
    const r = solidarityContribution({ ...S1, compensation: { mode: 'agreed', amount: NO_FEE, currency: 'EUR' } });
    expect(r.reason).toBe('no_compensation');
    expect(r.pot).toBe(NO_FEE);
    expect(r.sources[0].article).toBe('art. 21, p. 46');
  });

  it('S7: shares never exceed 100%; years after the 23rd birthday add nothing', () => {
    const late = solidarityContribution({ ...S1, career: [...S1.career, row('E', 'FRA', '2024-01-01', '2026-06-30')], transfer: { ...S1.transfer, date: '2026-07-01' } });
    expect(late.lines.find((l) => l.club === 'E')).toBeUndefined();
    S7_BIRTH_YEARS.forEach((born) => {
      const r = solidarityContribution({ ...S1, dateOfBirth: `${born}-03-01`, career: [row('X', 'ISR', '2000-01-01', '2035-12-31')], transfer: { ...S1.transfer, date: '2036-01-01' } });
      const total = r.lines.reduce((n, l) => n + l.share, 0);
      expect(total).toBeLessThanOrEqual(S7_TOLERANCE);
      expect(r.unallocated).toBeGreaterThanOrEqual(NO_FEE);
    });
  });

  it('from 2027 the note on art. 21bis, and a female player is "not checked"', () => {
    const r = solidarityContribution({ ...S1, gender: 'female', transfer: { ...S1.transfer, date: '2027-02-01' } });
    expect(r.notes).toContain(TR_NOTES.art21bis);
    expect(r.notes).toContain(TR_NOTES.womenSolidarity);
    expect(r.sources.some((s) => s.article === 'art. 21bis, p. 53')).toBe(true);
  });
});

describe('the text Golda sends and the screen copies', () => {
  it('has the lines, the sources and the closing line', () => {
    const text = rewardsText('tc', trainingCompensation(T1));
    expect(text).toContain('Hapoel Example (ISR): €189,836.07');
    expect(text).toContain('Pay by 2024-07-31 outside the Clearing House.');
    expect(text).toContain('Annexe 4 art. 5(1)-(3), pp. 86-87');
    expect(text.trim().endsWith(TR_CLOSING)).toBe(true);
    const sol = rewardsText('sol', solidarityContribution(S1));
    expect(sol).toContain('Solidarity contribution (5%): €50,000');
    expect(sol).toContain('B (ISR): €12,479.45');
  });
});
