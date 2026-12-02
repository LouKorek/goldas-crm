// The FIFA wave put together: the deal simulator and the checklist of package D
// with the real engines of packages A (training compensation, solidarity) and B
// (registration periods), not fakes. With the data present every card computes:
// no "not computed" where the inputs are there, and the worked examples of A
// come out with the same numbers through the simulator.
import { describe, it, expect } from 'vitest';
import { simulateDeal, type SimulationDeps, type SimulationInput, type TrainingCardData, type SolidarityCardData, type TotalsCardData, type WindowCardData, type DocumentsCardData } from '../engines/dealSimulator';
import { checklistFor, checklistCountdown } from '../engines/transferChecklist';
import { trainingCompensation, solidarityContribution, type CareerRow } from '../engines/trainingRewards';
import { periodStatus, type AssocWindows } from '../engines/registrationPeriods';
import { computeAlerts, alertPath } from '../engines/alerts';

const row = (club: string, association: string, from: string, to: string, extra: Partial<CareerRow> = {}): CareerRow => ({ club, association, from, to, status: 'amateur', ...extra });
const claim = (opens: string, closes: string, closesAt = '') => ({ source: 'fifa_tool' as const, opens, closes, closesAt, readOn: '2026-12-02', by: 'seed' });

// FIFA's dates for the two associations of the examples (men).
const ASSOCIATIONS: AssocWindows[] = [
  { code: 'GER', name: 'Germany', countries: ['Germany'], periods: [
    { id: 'men-2024-07', category: 'men', claims: [claim('2024-07-01', '2024-09-02', '20:00')], resolved: null },
    { id: 'men-2025-01', category: 'men', claims: [claim('2025-01-01', '2025-02-03', '20:00')], resolved: null },
  ] },
  { code: 'ESP', name: 'Spain', countries: ['Spain'], periods: [
    { id: 'men-2024-01', category: 'men', claims: [claim('2024-01-02', '2024-02-01')], resolved: null },
  ] },
] as AssocWindows[];

const REAL: SimulationDeps = { trainingCompensation, solidarityContribution, periodStatus, checklistFor, associations: ASSOCIATIONS };

// T1 of plan 4.6: born 2006-03-15, Israeli club 2017-09-01 to 2024-06-30, first
// professional registration with a German category II club on 2024-07-01.
const T1_TOTAL = 189836.07;
const T1: SimulationInput = {
  player: { name: 'T1', dateOfBirth: '2006-03-15', gender: 'male' },
  destination: { club: 'Club GER', association: 'GER', category: 'II' },
  moveType: 'first_professional',
  expectedRegistration: '2024-07-01',
  career: [row('Hapoel Example', 'ISR', '2017-09-01', '2024-06-30')],
  today: '2024-06-20',
  money: false,
};

// S1 of plan 5.4: EUR 1,000,000 agreed, A and B (ISR), C (BEL), D (GER), to Spain on 2024-01-15.
const S1_FEE = 1000000;
const S1_POT = 50000;
const S1_A = 10000;
const S1_B = 12479.45;
const S1_C = 17520.55;
const S1_D = 10000;
const S1_AMOUNTS = { A: S1_A, B: S1_B, C: S1_C, D: S1_D };
// T1's registration (1.7.2024) is 11 days after its "today"; a week before Germany's summer closing.
const T1_DAYS_TO_OPEN = 11;
const WEEK = 7;
const S1: SimulationInput = {
  player: { name: 'S1', dateOfBirth: '2000-05-10', gender: 'male' },
  destination: { club: 'Club ESP', association: 'ESP', category: 'I' },
  moveType: 'permanent',
  fee: { amount: S1_FEE, currency: 'EUR' },
  expectedRegistration: '2024-01-15',
  career: [
    row('A', 'ISR', '2012-01-01', '2015-12-31'), row('B', 'ISR', '2016-01-01', '2018-06-30'),
    row('C', 'BEL', '2018-07-01', '2021-12-31', { status: 'professional' }), row('D', 'GER', '2022-01-01', '2023-12-31', { status: 'professional' }),
  ],
  today: '2024-01-05',
  money: false,
};

const cardOf = (sim: ReturnType<typeof simulateDeal>, part: string) => sim.cards.find((c) => c.part === part)!;

describe('the deal simulator with the real engines of A and B', () => {
  it('T1 through the simulator: the window, training compensation of the calculator, the documents; every card computes', () => {
    const sim = simulateDeal(T1, REAL);
    expect(sim.cards.filter((c) => c.error || !c.ready).map((c) => `${c.part}: ${c.error || c.missing.join(', ')}`)).toEqual([]);
    const w = cardOf(sim, 'window').data as WindowCardData;
    expect(w.onExpected.association).toBe('GER');
    expect(w.onExpected.state).toBe('open');
    expect(w.today.state).toBe('closed');
    expect(w.today.daysToOpen).toBe(T1_DAYS_TO_OPEN);
    const t = cardOf(sim, 'training').data as TrainingCardData;
    expect(t.runs).toHaveLength(1);
    expect(t.runs[0].result.due).toBe(true);
    expect(t.runs[0].result.total).toBe(T1_TOTAL);
    expect(t.runs[0].result.total).toBe(trainingCompensation({ dateOfBirth: '2006-03-15', gender: 'male', career: T1.career!, move: { type: 'first_professional', registrationDate: '2024-07-01', newClub: { name: 'Club GER', association: 'GER', category: 'II' }, formerClubCategory: null } }).total);
    expect((cardOf(sim, 'solidarity').data as SolidarityCardData).noCompensation).toBe(true);
    const totals = cardOf(sim, 'totals').data as TotalsCardData;
    expect(totals.buyer[0]).toMatchObject({ category: 'II', training: T1_TOTAL, total: T1_TOTAL });
    const docs = cardOf(sim, 'documents').data as DocumentsCardData;
    expect(docs.international).toBe(true);
    expect(docs.minor).toBe(false);
    expect(docs.items.length).toBeGreaterThan(0);
  });

  it('S1 through the simulator: the solidarity split of the calculator, and the seller\'s total', () => {
    const sim = simulateDeal(S1, REAL);
    const sol = cardOf(sim, 'solidarity');
    expect(sol.ready).toBe(true);
    const r = (sol.data as SolidarityCardData).result!;
    expect(r.pot).toBe(S1_POT);
    expect(Object.fromEntries(r.lines.map((l) => [l.club, l.amount]))).toEqual(S1_AMOUNTS);
    const totals = cardOf(sim, 'totals').data as TotalsCardData;
    expect(totals.seller).toEqual({ fee: S1_FEE, solidarity: S1_POT, total: S1_FEE - S1_POT });
    // Over 23 on the registration day: no training compensation is due, and the totals say 0, not "not computed".
    const t = cardOf(sim, 'training').data as TrainingCardData;
    expect(t.runs[0].result.due).toBe(false);
    expect(totals.buyer[0].total).toBe(S1_FEE);
    expect((cardOf(sim, 'window').data as WindowCardData).onExpected.state).toBe('open');
  });

  it('an Israeli club with no category on record: both III and IV are run by the real engine', () => {
    const sim = simulateDeal({ ...S1, destination: { club: 'Club ISR', association: 'ISR', category: null }, moveType: 'permanent', player: { ...S1.player, dateOfBirth: '2004-08-20' }, career: [row('Club BEL', 'BEL', '2022-07-01', '2026-06-30', { status: 'professional', category: 'I' })], expectedRegistration: '2026-07-01', today: '2026-06-01' }, REAL);
    const t = cardOf(sim, 'training');
    expect(t.ready).toBe(true);
    const runs = (t.data as TrainingCardData).runs;
    expect(runs.map((x) => x.category)).toEqual(['III', 'IV']);
    expect(runs.every((x) => x.result.errors.length === 0)).toBe(true);
    // No window on record for Israel in this store: the card computes and says "unknown", it does not fail.
    expect((cardOf(sim, 'window').data as WindowCardData).onExpected.state).toBe('unknown');
  });
});

describe('the checklist countdown with the real registration periods', () => {
  it('reads B\'s status: days left and the cautious closing day', () => {
    const status = periodStatus(ASSOCIATIONS, { association: 'GER', category: 'men', today: '2024-08-26' });
    const c = checklistCountdown(status, '2024-08-26', null);
    expect(c.state).toBe('open');
    expect(c.closes).toBe('2024-09-02');
    expect(c.daysLeft).toBe(WEEK);
  });
});

describe('the bell: open FIFA findings as fifa_update alerts', () => {
  const NOW = new Date('2027-02-03T08:00:00Z');
  const RECENT = '2027-02-01T04:00:00.000Z';
  const OLD = '2027-01-01T04:00:00.000Z';
  const findings = [
    { id: 'f1', source: 'fifa-watch', title: 'New edition: RSTP', severity: 'warning', state: 'open', createdAt: RECENT },
    { id: 'f2', source: 'deal-desk', title: 'Noam ↔ Maccabi: 3 open checklist items', severity: 'critical', state: 'open', createdAt: RECENT, dealId: 'd1' },
    { id: 'f3', source: 'fifa-windows', title: 'ISR: sources disagree', severity: 'info', state: 'open', createdAt: RECENT },
    { id: 'f4', source: 'fifa-windows', title: 'Done already', severity: 'warning', state: 'done', createdAt: RECENT },
    { id: 'f5', source: 'fifa-windows', title: 'Too old for the bell', severity: 'warning', state: 'open', createdAt: OLD },
  ];
  const r = computeAlerts({ findings, now: NOW });

  it('lists the recent open ones, counted, each with its text in Hebrew and English', () => {
    expect(r.byType.fifa_update.map((a) => a.subject.id).sort()).toEqual(['f1', 'f2', 'f3']);
    expect(r.total).toBe(r.byType.fifa_update.length);
    expect(r.byType.fifa_update.find((a) => a.subject.id === 'f1')!.proof).toEqual({ he: 'עדכון FIFA: New edition: RSTP', en: 'FIFA update: New edition: RSTP' });
    expect(r.byType.fifa_update.find((a) => a.subject.id === 'f2')!.severity).toBe('critical');
  });

  it('opens the library for a library finding, the deal for a checklist finding, the windows otherwise', () => {
    const path = (id: string) => alertPath(r.byType.fifa_update.find((a) => a.subject.id === id)!);
    expect(path('f1')).toBe('/fifa/library');
    expect(path('f2')).toBe('/market/deals?deal=d1');
    expect(path('f3')).toBe('/fifa/windows');
  });
});
