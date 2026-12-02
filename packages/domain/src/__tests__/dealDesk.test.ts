import { describe, it, expect } from 'vitest';
import {
  checklistFor, checklistProgress, dealChecklistInput, checklistAssociationOf, checklistCountdown, checklistMark, itcFact, TRANSFER_CHECKLIST_ROWS, CHECKLIST_BUFFER_DAYS,
  type ChecklistInput,
} from '../engines/transferChecklist';
import { simulateDeal, simulationCard, type SimulationDeps, type SimulationInput, type TotalsCardData, type TrainingCardData, type WindowCardData, type DocumentsCardData, type RegulationsCardData, type CommissionCardData, type SolidarityCardData } from '../engines/dealSimulator';
import type { PeriodStatus, AssocWindows, PeriodQuery, WindowPeriod } from '../engines/registrationPeriods';
import type { TcInput, TcResult, SolInput, SolResult } from '../engines/trainingRewards';

// ── Fakes for packages A and B (the real engines arrive at the merge) ────────

const SOURCE_A = { document: 'RSTP', edition: 'July 2025', article: 'Annexe 4 art. 5', url: 'https://example.test/rstp', readOn: '2026-12-02', status: 'unverified' as const };
const SOURCE_B = { document: 'FIFA transfer windows', edition: '', article: 'art. 6', url: 'https://inside.fifa.com/transfer-system/player-transfers', readOn: '2026-12-02', status: 'verified' as const };

// Fixed amounts the fakes return, so every expected figure below is arithmetic.
const TC_II = 189836.07;
const TC_III = 40000;
const TC_BY_CATEGORY: Record<string, number> = { II: TC_II, III: TC_III, IV: 0 };
const FEE = 1000000;
const SOLIDARITY_SHARE = 0.05;
const POT = 50000;
const FEE_PLUS_TC_II = 1189836.07;
const DAY_MS = 86400000;
const PERCENT = 10;
const COUNT = 2;
const EVERY = 6;
const MONTHS = 24;
const SALARY = 10000;
const ON_FEE = 100000;
const ON_SALARY = 24000;
const COMMISSION_TOTAL = 124000;
const HALF_ON_FEE = 50000;
const DAYS_LEFT = 10;
const DAYS_TO_OPEN = 40;
const WEEK = 7;
const BUFFER = 3;
const LAST = 1;
const ALL_CARDS = 7;
const NO_MONEY_CARDS = 6;

const fakeTc = (input: TcInput): TcResult => {
  const cat = input.move.newClub.category as string;
  const due = cat !== 'IV';
  return {
    applicable: true, due, reason: due ? null : 'Annexe 4 art. 2(2)(b)', currency: 'EUR',
    lines: [], total: due ? TC_BY_CATEGORY[cat] : null, payBy: null, errors: [],
    sources: [SOURCE_A], notes: ['A note'], assumptions: ['A1'],
  };
};
const fakeSol = (input: SolInput): SolResult => ({
  applicable: true, reason: null, currency: input.compensation.currency, base: input.compensation.amount, pot: input.compensation.amount * SOLIDARITY_SHARE,
  lines: [], unallocated: 0, instalments: [], errors: [], sources: [SOURCE_A], notes: [], assumptions: [],
});

/** Israel, winter 2027: FIFA's tool 11.01 to 10.02, a non-official site 10.01 to 11.02 (plan 6.4). */
const ISR_WINTER: WindowPeriod = {
  id: 'men-2027-01', category: 'men',
  claims: [
    { source: 'fifa_tool', opens: '2027-01-11', closes: '2027-02-10', readOn: '2026-12-02', by: 'seed' },
    { source: 'unofficial', opens: '2027-01-10', closes: '2027-02-11', readOn: '2026-12-02', by: 'seed' },
  ],
};
const ASSOCS: AssocWindows[] = [{ code: 'ISR', name: 'Israel', confederation: 'UEFA', countries: ['Israel'], periods: [ISR_WINTER] }];

/** A periodStatus fake with plan 6.4/6.5 behaviour for the one period above. */
const fakeStatus = (associations: AssocWindows[], q: PeriodQuery): PeriodStatus => {
  const a = associations.find((x) => x.code === q.association);
  const base = { sources: [SOURCE_B], notes: [], assumptions: [], association: q.association || null, category: q.category };
  if (!a) return { ...base, state: 'unknown', period: null, effective: null, daysLeft: null, daysToOpen: null, countdown: null };
  const p = a.periods[0];
  const effective = { opens: '2027-01-11', closes: '2027-02-10', closesAt: '', conflict: true, used: p.claims[0], claims: p.claims };
  const countdown = { opens: '2027-01-11', closes: '2027-02-10' };
  const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / DAY_MS;
  if (q.today >= countdown.opens && q.today <= countdown.closes) return { ...base, state: 'open', period: p, effective, daysLeft: day(countdown.closes) - day(q.today), daysToOpen: null, countdown };
  if (q.today < countdown.opens) return { ...base, state: 'closed', period: p, effective, daysLeft: null, daysToOpen: day(countdown.opens) - day(q.today), countdown };
  return { ...base, state: 'after', period: p, effective, daysLeft: null, daysToOpen: null, countdown };
};

const deps: SimulationDeps = { trainingCompensation: fakeTc, solidarityContribution: fakeSol, periodStatus: fakeStatus, checklistFor, associations: ASSOCS };

const CAREER = [
  { club: 'Club A', association: 'ISR', from: '2017-09-01', to: '2024-06-30', status: 'amateur' as const },
  { club: 'Club B', association: 'GER', from: '2024-07-01', to: '', status: 'professional' as const, category: 'II' as const },
];
const base = (over: Partial<SimulationInput> = {}): SimulationInput => ({
  player: { name: 'Test Player', dateOfBirth: '2006-03-15', gender: 'male' },
  destination: { club: 'Maccabi', association: 'ISR', category: null },
  moveType: 'permanent',
  fee: { amount: FEE, currency: 'EUR' },
  expectedRegistration: '2027-01-20',
  career: CAREER,
  today: '2026-12-02',
  money: true,
  commission: { percent: PERCENT, count: COUNT, everyMonths: EVERY },
  contract: { months: MONTHS, salary: SALARY, currency: 'EUR', salaryPeriod: 'month' },
  ...over,
});

// ── The checklist ────────────────────────────────────────────────────────────

const move = (over: Partial<ChecklistInput> = {}): ChecklistInput => ({
  moveType: 'permanent', international: true, minor: false, playerStatus: 'professional', association: 'GER', today: '2026-12-02', ...over,
});
const ids = (input: ChecklistInput) => checklistFor(input).map((i) => i.id);

describe('checklistFor', () => {
  it('a permanent international move needs the transfer agreement, the ITC and proof of payment', () => {
    const got = ids(move());
    expect(got).toEqual(expect.arrayContaining(['identity', 'employment_contract', 'transfer_agreement', 'tpo', 'itc_request', 'itc_answer', 'proof_of_payment', 'pdf_documents', 'medical', 'work_permit', 'national_registration']));
    expect(got).not.toContain('loan_agreement');
    expect(got).not.toContain('minor_application');
    expect(got).not.toContain('domestic');
  });
  it('a loan needs the loan agreement and the club-trained proof, no transfer agreement', () => {
    const got = ids(move({ moveType: 'loan' }));
    expect(got).toContain('loan_agreement');
    expect(got).toContain('loan_club_trained');
    expect(got).not.toContain('transfer_agreement');
    expect(got).not.toContain('proof_of_payment');
    expect(ids(move({ moveType: 'loan', withPayment: true }))).toContain('proof_of_payment');
  });
  it('a free move of a player out of contract asks for proof of the last contract; an amateur does not', () => {
    expect(ids(move({ moveType: 'free', playerStatus: 'out_of_contract' }))).toContain('last_contract_end');
    expect(ids(move({ moveType: 'free', playerStatus: 'amateur' }))).not.toContain('last_contract_end');
    expect(ids(move({ moveType: 'free' }))).not.toContain('proof_of_payment');
  });
  it('a minor moving internationally gets the art. 19 item and the contract-length item', () => {
    const got = ids(move({ minor: true }));
    expect(got).toContain('minor_application');
    expect(got).toContain('minor_contract');
    expect(ids(move({ minor: true, international: false }))).toEqual(expect.arrayContaining(['minor_contract', 'domestic']));
    expect(ids(move({ minor: true, international: false }))).not.toContain('minor_application');
  });
  it('a move inside one association states no FIFA document rule: national rules, not read', () => {
    const got = checklistFor(move({ international: false }));
    expect(got.map((i) => i.id)).toEqual(['domestic', 'medical', 'national_registration']);
    expect(got.every((i) => i.status === 'practice' && i.source === null)).toBe(true);
  });
  it('every item cites document, edition, article and link, or is agency practice', () => {
    checklistFor(move({ minor: true, moveType: 'loan', withPayment: true })).forEach((i) => {
      if (i.status === 'practice') { expect(i.source).toBeNull(); return; }
      expect(i.source?.document).toBeTruthy();
      expect(i.source?.edition).toBeTruthy();
      expect(i.source?.url.startsWith('https://')).toBe(true);
      expect(i.status).toBe(i.source?.status);
      if (i.status === 'verified') expect(i.source?.article).toBeTruthy();
    });
    expect(new Set(TRANSFER_CHECKLIST_ROWS.map((r) => r.id)).size).toBe(TRANSFER_CHECKLIST_ROWS.length);
  });
  it('the ITC answer time follows the edition in force: 72 hours in July 2025, five calendar days from 2027', () => {
    const before = checklistFor(move()).find((i) => i.id === 'itc_answer');
    expect(before?.note).toContain('72 hours');
    expect(before?.source?.edition).toBe('July 2025');
    const after = checklistFor(move({ expectedRegistration: '2027-01-15' })).find((i) => i.id === 'itc_answer');
    expect(after?.note).toContain('five calendar days');
    expect(after?.source?.edition).toBe('January 2027');
    expect(after?.source?.article).toBe('Annexe 3 art. 11 pars 3 and 6');
  });
  it('proof of payment: FCHR January 2026 art. 11 par. 1, 30 days, verified', () => {
    const p = checklistFor(move()).find((i) => i.id === 'proof_of_payment');
    expect(p?.status).toBe('verified');
    expect(p?.source?.edition).toBe('January 2026');
    expect(p?.note).toContain('30 days');
  });
});

describe('checklistProgress', () => {
  it('counts ticks only on items the move needs', () => {
    const items = checklistFor(move());
    const p = checklistProgress(items, { items: { identity: { done: true }, loan_agreement: { done: true }, medical: { done: false } } });
    expect(p.done).toBe(1);
    expect(p.total).toBe(items.length);
    expect(p.open).not.toContain('identity');
    expect(p.open).toContain('medical');
    expect(checklistProgress(items, null).done).toBe(0);
  });
});

describe('checklistCountdown (Israel, winter 2027: sources disagree)', () => {
  it('counts down to the cautious date and keeps the displayed one', () => {
    const today = '2027-01-31';
    const cd = checklistCountdown(fakeStatus(ASSOCS, { association: 'ISR', category: 'men', today }), today, '2027-02-05');
    expect(cd.state).toBe('open');
    expect(cd.closes).toBe('2027-02-10');
    expect(cd.daysLeft).toBe(DAYS_LEFT);
    expect(cd.conflict).toBe(true);
    expect(cd.target).toBe('2027-02-07');
    expect(CHECKLIST_BUFFER_DAYS).toBe(BUFFER);
    expect(cd.expectedInside).toBe(true);
    expect(cd.itc.note).toContain('five calendar days');
  });
  it('before it opens, days to open; with no association on record, unknown and no guess', () => {
    const cd = checklistCountdown(fakeStatus(ASSOCS, { association: 'ISR', category: 'men', today: '2026-12-02' }), '2026-12-02', null);
    expect(cd.state).toBe('closed');
    expect(cd.daysToOpen).toBe(DAYS_TO_OPEN);
    expect(cd.itc.note).toContain('72 hours');
    const none = checklistCountdown(null, '2026-12-02');
    expect(none.state).toBe('unknown');
    expect(none.closes).toBeNull();
    expect(none.daysLeft).toBeNull();
  });
  it('reaches the marks 7, 3 and 1 days before closing, and no other day', () => {
    const at = (today: string) => checklistMark(checklistCountdown(fakeStatus(ASSOCS, { association: 'ISR', category: 'men', today }), today));
    expect(at('2027-02-03')).toBe(WEEK);
    expect(at('2027-02-07')).toBe(BUFFER);
    expect(at('2027-02-09')).toBe(LAST);
    expect(at('2027-02-05')).toBeNull();
    expect(at('2026-12-02')).toBeNull();
  });
  it('the ITC fact for a day', () => {
    expect(itcFact(move({ today: '2027-03-01' })).source.edition).toBe('January 2027');
  });
});

// ── The simulator ────────────────────────────────────────────────────────────

describe('simulateDeal', () => {
  it('a full run with fakes for A and B: every card ready, the window from the cautious date', () => {
    const sim = simulateDeal(base(), deps);
    expect(sim.cards.map((c) => c.part)).toEqual(['window', 'training', 'solidarity', 'totals', 'documents', 'regulations', 'commission']);
    expect(sim.cards.filter((c) => !c.ready || c.error)).toEqual([]);
    expect(sim.cards).toHaveLength(ALL_CARDS);
    const w = simulationCard(sim, 'window')?.data as WindowCardData;
    expect(w.onExpected.state).toBe('open');
    expect(w.today.state).toBe('closed');
    expect(w.today.conflict).toBe(true);
    expect(sim.sources.length).toBeGreaterThan(0);
    expect(sim.notes[0]).toContain('Estimate only');
  });

  it('an Israeli club with no category on record: training compensation for both III and IV', () => {
    const sim = simulateDeal(base(), deps);
    const t = simulationCard(sim, 'training')?.data as TrainingCardData;
    expect(t.bothCategories).toBe(true);
    expect(t.runs.map((r) => r.category)).toEqual(['III', 'IV']);
    expect(sim.notes.some((n) => n.includes('III or IV'))).toBe(true);
    const one = simulateDeal(base({ destination: { club: 'Maccabi', association: 'ISR', category: 'III' } }), deps);
    expect((simulationCard(one, 'training')?.data as TrainingCardData).runs.map((r) => r.category)).toEqual(['III']);
  });

  it('totals equal the sum of the parts', () => {
    const sim = simulateDeal(base(), deps);
    const t = simulationCard(sim, 'totals')?.data as TotalsCardData;
    expect(t.buyer).toEqual([
      { category: 'III', fee: FEE, training: TC_BY_CATEGORY.III, trainingCurrency: 'EUR', total: FEE + TC_BY_CATEGORY.III },
      { category: 'IV', fee: FEE, training: 0, trainingCurrency: 'EUR', total: FEE },
    ]);
    expect(t.seller).toEqual({ fee: FEE, solidarity: POT, total: FEE - POT });
    const g = simulateDeal(base({ destination: { club: 'Hertha', association: 'GER', category: 'II' } }), deps);
    const gt = simulationCard(g, 'totals')?.data as TotalsCardData;
    expect(gt.buyer[0].total).toBe(FEE_PLUS_TC_II);
  });

  it('never adds two currencies: a fee in USD and training compensation in EUR have no total', () => {
    const sim = simulateDeal(base({ fee: { amount: FEE, currency: 'USD' } }), deps);
    const t = simulationCard(sim, 'totals')?.data as TotalsCardData;
    expect(t.buyer[0].training).toBe(TC_BY_CATEGORY.III);
    expect(t.buyer[0].total).toBeNull();
  });

  it('the money card is absent for a manager', () => {
    const sim = simulateDeal(base({ money: false }), deps);
    expect(simulationCard(sim, 'commission')).toBeUndefined();
    expect(sim.cards).toHaveLength(NO_MONEY_CARDS);
  });

  it('the commission card: percent on the fee and on the salary, the fee split in instalments', () => {
    const sim = simulateDeal(base(), deps);
    const c = simulationCard(sim, 'commission')?.data as CommissionCardData;
    expect(c.results).toHaveLength(1);
    const r = c.results[0];
    expect(r.ok && r.onFee).toBe(ON_FEE);
    expect(r.ok && r.onSalary).toBe(ON_SALARY);
    expect(r.ok && r.total).toBe(COMMISSION_TOTAL);
    expect(c.schedule && c.schedule.ok && c.schedule.payments.map((p) => [p.amount, p.dueDate])).toEqual([[HALF_ON_FEE, '2027-01-20'], [HALF_ON_FEE, '2027-07-20']]);
    const two = simulateDeal(base({ fee: { amount: FEE, currency: 'USD' } }), deps);
    expect((simulationCard(two, 'commission')?.data as CommissionCardData).results).toHaveLength(COUNT);
  });

  it('a missing input gives a card that says what is missing, never a number', () => {
    const sim = simulateDeal(base({ player: { name: 'X' }, career: [], expectedRegistration: null, fee: null, commission: null }), deps);
    const by = (p: string) => simulationCard(sim, p as never);
    expect(by('window')).toMatchObject({ ready: false, missing: ['expectedRegistration'], data: null });
    expect(by('training')?.missing).toEqual(['player.dateOfBirth', 'career', 'expectedRegistration']);
    expect(by('solidarity')?.missing).toEqual(['fee', 'player.dateOfBirth', 'career', 'expectedRegistration', 'formerAssociation']);
    expect(by('totals')).toMatchObject({ ready: false, missing: ['fee'], data: null });
    expect(by('documents')?.missing).toEqual(['formerAssociation', 'player.dateOfBirth']);
    expect(by('commission')?.missing).toEqual(['commission.percent']);
    const g = simulateDeal(base({ destination: { club: 'Hertha', association: 'GER', category: null } }), deps);
    expect(simulationCard(g, 'training')?.missing).toEqual(['destination.category']);
  });

  it('a free move has no compensation: nothing to distribute, and the buyer pays training compensation only', () => {
    const sim = simulateDeal(base({ moveType: 'free', fee: null }), deps);
    expect((simulationCard(sim, 'solidarity')?.data as SolidarityCardData).noCompensation).toBe(true);
    const t = simulationCard(sim, 'totals')?.data as TotalsCardData;
    expect(t.buyer[0]).toMatchObject({ fee: 0, training: TC_BY_CATEGORY.III, total: TC_BY_CATEGORY.III });
    expect(t.seller).toEqual({ fee: 0, solidarity: 0, total: 0 });
  });

  it('an engine that is not built yet gives its card an error, not a number', () => {
    const broken = { ...deps, trainingCompensation: () => { throw new Error('not built yet'); } };
    const sim = simulateDeal(base(), broken);
    expect(simulationCard(sim, 'training')).toMatchObject({ ready: false, error: 'not built yet', data: null });
    const t = simulationCard(sim, 'totals')?.data as TotalsCardData;
    expect(t.buyer).toEqual([{ category: null, fee: FEE, training: null, trainingCurrency: null, total: null }]);
  });

  it('documents: international from the career, minor from the age on the registration day', () => {
    const sim = simulateDeal(base({ player: { dateOfBirth: '2009-06-01' } }), deps);
    const d = simulationCard(sim, 'documents')?.data as DocumentsCardData;
    expect(d.international).toBe(true);
    expect(d.minor).toBe(true);
    expect(d.items.map((i) => i.id)).toContain('minor_application');
    const r = simulationCard(sim, 'regulations')?.data as RegulationsCardData;
    expect(r.pointers.map((p) => p.id)).toEqual(['minor_international', 'minor_contract', 'player_share_21bis']);
    expect(r.server).toBeNull();
  });

  it('regulation pointers: art. 21bis only from 2027, the server flags when given', () => {
    const early = simulateDeal(base({ expectedRegistration: '2026-12-20' }), { ...deps, regulationFlags: () => ({ flags: [{ id: 'f', text: 'flag' }], notVerified: [], missing: [] }) });
    const r = simulationCard(early, 'regulations')?.data as RegulationsCardData;
    expect(r.pointers).toEqual([]);
    expect(r.server?.flags).toHaveLength(1);
  });
});

describe('dealChecklistInput (the screen and Golda read a deal the same way)', () => {
  const MINOR_DOB = '2010-05-01';
  it('takes what is saved first', () => {
    const r = dealChecklistInput({ saved: { moveType: 'loan', association: 'GER', international: false, expectedRegistration: '2027-01-20' }, playerCountry: 'Israel', clubCountry: 'Germany', associations: ASSOCS, today: '2026-12-02' });
    expect(r.input.moveType).toBe('loan');
    expect(r.input.international).toBe(false);
    expect(r.association).toBe('GER');
    expect(r.assumed).toEqual([]);
  });
  it('reads the records when nothing is saved, and says what it assumed', () => {
    const r = dealChecklistInput({ saved: null, dob: MINOR_DOB, playerCountry: 'Germany', clubCountry: 'Israel', associations: ASSOCS, today: '2026-12-02' });
    expect(r.input.international).toBe(true);
    expect(r.association).toBe('ISR');
    expect(r.input.minor).toBe(true);
    expect(r.assumed).toEqual(['moveType', 'association']);
  });
  it('with no countries, the move is taken as international and that is stated', () => {
    const r = dealChecklistInput({ today: '2026-12-02' });
    expect(r.input.international).toBe(true);
    expect(r.association).toBeNull();
    expect(r.assumed).toEqual(['moveType', 'international']);
  });
  it('a country no association lists maps to none (never a guess)', () => {
    expect(checklistAssociationOf(ASSOCS, 'Narnia')).toBeNull();
    expect(checklistAssociationOf(ASSOCS, 'israel')).toBe('ISR');
  });
});
