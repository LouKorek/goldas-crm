// Injury tracking (wave 5, package B): cleaning a stored injury, the open
// ones and the days out, repeats (same part twice, any three, only inside 365
// days, illness never), the two alerts (late return, repeat for 30 days after
// the injury that made it), matches missed, and the hints from media and
// matches (recent only, none while an injury is open, only after the last
// return). Every player, club and match here is invented; nothing here is
// medical advice or a real record.
import { describe, expect, it } from 'vitest';
import {
  cleanInjury, injuriesOf, openInjuries, injuryState, repeatsOf, missedMatches, missedMatchesOf, injuryAlerts, injuryHints, hintIdOf,
  injuryDay, INJURY_LIMITS, INJURY_NOTE_CHARS, INJURY_CRITICAL_DAYS, type Injury,
} from '../engines/injuries.js';
import { addDays } from '../engines/dates.js';
import { computeAlerts } from '../engines/alerts.js';

const TODAY = '2026-11-25';
const d = (n: number) => addDays(TODAY, n);
// Day offsets used below, named for what they stand for.
const YESTERDAY = -1;
const LAST_WEEK = -7;
const TWO_WEEKS = 14;
const MONTH = 30;
const SIX_WEEKS = 42;
const EIGHT_MONTHS = -240;
const OVER_A_YEAR = -400;
const LATE_A_LITTLE = -3;
const ID_MAX = 80;
const TWO_DAYS_AGO = -2;
const TWO = 2;
const THREE = 3;
const FULL_GAME = 90;
// The contract of plan 3.3, as it is written there.
const PER_PLAYER = 30;
const YEAR_DAYS = 365;
const CONTRACT = { perPlayer: PER_PLAYER, repeatDays: YEAR_DAYS, samePart: TWO, anyPart: THREE, repeatAlertDays: MONTH, hintDays: TWO_WEEKS, matchRun: THREE, cardsPerDay: TWO };
const CONTRACT_NOTE_CHARS = 240;
const CONTRACT_CRITICAL_DAYS = 7;
const NOT_A_STRING_DAY = 20261125;
// A late-return line ending with the matches missed: "… still marked in rehab · 2 matches missed" (not "… still marked out").
// https://regex101.com/?regex=still%20marked%20in%20rehab%20%C2%B7%202%20matches%20missed%24&testString=still%20marked%20in%20rehab%20%C2%B7%202%20matches%20missed
const REHAB_TWO_MISSED = /still marked in rehab · 2 matches missed$/;
// The Hebrew late-return line: "…היה צפוי לחזור ב-…" (not an English line).
// https://regex101.com/?regex=%D7%94%D7%99%D7%94%20%D7%A6%D7%A4%D7%95%D7%99%20%D7%9C%D7%97%D7%96%D7%95%D7%A8&testString=%D7%94%D7%99%D7%94%20%D7%A6%D7%A4%D7%95%D7%99%20%D7%9C%D7%97%D7%96%D7%95%D7%A8
const HE_LATE = /היה צפוי לחזור/;

// Raw input on purpose: cleanInjury reads unknown values (wrong kinds, extra keys) safely.
const INJ = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'i1', type: 'muscle', bodyPart: 'hamstring', date: d(LAST_WEEK), status: 'out', source: 'team', note: '', ...over,
});
const PLAYER = (injuries: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) => ({
  id: 'p1', fullName: 'Amir Fiktivi', stage: 'represented', injuries, ...over,
});
const MATCH = (id: string, date: string, minutes: number | null, pid = 'p1') => ({
  id, date, homeTeam: 'FC Imaginary', awayTeam: 'Apollon Invented', linkedPlayers: [pid],
  playerStats: minutes === null ? {} : { [pid]: { minutes } },
});

describe('the limits', () => {
  it('are the contract of plan 3.3', () => {
    expect(INJURY_LIMITS).toEqual(CONTRACT);
    expect(INJURY_NOTE_CHARS).toBe(CONTRACT_NOTE_CHARS);
    expect(INJURY_CRITICAL_DAYS).toBe(CONTRACT_CRITICAL_DAYS);
  });
});

describe('cleanInjury', () => {
  it('keeps a good injury as it is', () => {
    const i = cleanInjury(INJ({ side: 'left', expectedReturn: d(TWO_WEEKS), sourceRef: { mediaId: 'k1', url: 'https://news.example/a', extra: 'x' }, createdAt: '2026-11-18T10:00:00.000Z', createdBy: 'lou@x.com' }));
    expect(i).toMatchObject({ id: 'i1', type: 'muscle', bodyPart: 'hamstring', side: 'left', date: d(LAST_WEEK), expectedReturn: d(TWO_WEEKS), status: 'out', source: 'team' });
    expect(i?.sourceRef).toEqual({ mediaId: 'k1', url: 'https://news.example/a' });
    expect(i?.createdBy).toBe('lou@x.com');
  });
  it('is null without an id or a readable day', () => {
    expect(cleanInjury(null)).toBeNull();
    expect(cleanInjury([])).toBeNull();
    expect(cleanInjury(INJ({ id: '' }))).toBeNull();
    expect(cleanInjury(INJ({ date: '25/11/2026' }))).toBeNull();
    expect(cleanInjury(INJ({ date: '2026-02-30' }))).toBeNull();
  });
  it('reads unknown values safely and bounds the text', () => {
    const i = cleanInjury(INJ({ type: 'luck', bodyPart: 'elbow', status: 'gone', source: 'rumour', side: 'up', note: `  a\n  b ${'x'.repeat(INJURY_NOTE_CHARS)}`, id: 'y'.repeat(ID_MAX + 1) }));
    expect(i).toMatchObject({ type: 'other', bodyPart: 'other', status: 'out', source: 'team' });
    expect(i?.side).toBeUndefined();
    expect(i?.note.startsWith('a b ')).toBe(true);
    expect(i?.note.length).toBe(INJURY_NOTE_CHARS);
    expect(i?.id.length).toBe(ID_MAX);
  });
  it('drops an expected or return day before the injury itself', () => {
    const i = cleanInjury(INJ({ expectedReturn: d(LAST_WEEK - 1), returnedAt: d(LAST_WEEK - 1) }));
    expect(i?.expectedReturn).toBeUndefined();
    expect(i?.returnedAt).toBeUndefined();
  });
  it('reads a calendar day only as YYYY-MM-DD', () => {
    expect(injuryDay('2026-11-25')).toBe('2026-11-25');
    expect(injuryDay('2026-13-01')).toBe('');
    expect(injuryDay(NOT_A_STRING_DAY)).toBe('');
  });
});

describe('the open injuries and the state of the day', () => {
  const p = PLAYER([
    INJ({ id: 'old', bodyPart: 'ankle', type: 'ligament', date: d(-MONTH), status: 'returned', returnedAt: d(-TWO_WEEKS) }),
    INJ({ id: 'a', date: d(-TWO_WEEKS / TWO), expectedReturn: d(LATE_A_LITTLE), status: 'rehab' }),
    INJ({ id: 'b', bodyPart: 'calf', date: d(YESTERDAY), expectedReturn: d(TWO_WEEKS), status: 'doubt' }),
    INJ({ id: 'a', bodyPart: 'knee' }),   // a second entry with the same id is ignored
    { id: 'junk' },
  ]);
  it('lists them newest first and leaves out the returned', () => {
    expect(injuriesOf(p).map((i) => i.id)).toEqual(['b', 'a', 'old']);
    expect(openInjuries(p).map((i) => i.id)).toEqual(['b', 'a']);
    expect(openInjuries(null)).toEqual([]);
    expect(openInjuries({ ...p, deletedAt: 'x' })).toEqual([]);
  });
  it('finds the late return and counts the days out from the oldest open injury', () => {
    const s = injuryState(p, TODAY);
    expect(s.open.map((i) => i.id)).toEqual(['b', 'a']);
    expect(s.lateReturn.map((i) => i.id)).toEqual(['a']);
    expect(s.daysOut).toBe(TWO_WEEKS / TWO);
    expect(injuryState(PLAYER([]), TODAY)).toEqual({ open: [], lateReturn: [], daysOut: null });
  });
});

describe('repeatsOf', () => {
  it('the same body part twice in a year', () => {
    const r = repeatsOf(PLAYER([INJ({ id: 'a', date: d(EIGHT_MONTHS), status: 'returned' }), INJ({ id: 'b', date: d(YESTERDAY) }), INJ({ id: 'c', bodyPart: 'knee', date: d(LAST_WEEK) })]), TODAY);
    expect(r).toMatchObject({ part: 'hamstring', count: TWO });
    expect(r?.injuries.map((i) => i.id)).toEqual(['b', 'a']);
  });
  it('any three in a year', () => {
    const r = repeatsOf(PLAYER([INJ({ id: 'a', bodyPart: 'ankle', date: d(EIGHT_MONTHS) }), INJ({ id: 'b', bodyPart: 'knee', date: d(-MONTH) }), INJ({ id: 'c', bodyPart: 'calf', date: d(YESTERDAY) })]), TODAY);
    expect(r).toEqual(expect.objectContaining({ count: THREE }));
    expect(r?.part).toBeUndefined();
  });
  it('nothing outside 365 days, nothing for illness, and "other" is never the same part', () => {
    expect(repeatsOf(PLAYER([INJ({ id: 'a', date: d(OVER_A_YEAR) }), INJ({ id: 'b', date: d(YESTERDAY) })]), TODAY)).toBeNull();
    expect(repeatsOf(PLAYER([INJ({ id: 'a', type: 'illness', bodyPart: 'other', date: d(-MONTH) }), INJ({ id: 'b', type: 'illness', bodyPart: 'other', date: d(LAST_WEEK) }), INJ({ id: 'c', bodyPart: 'knee', date: d(YESTERDAY) })]), TODAY)).toBeNull();
    expect(repeatsOf(PLAYER([INJ({ id: 'a', bodyPart: 'other', date: d(-MONTH) }), INJ({ id: 'b', bodyPart: 'other', date: d(YESTERDAY) })]), TODAY)).toBeNull();
  });
});

describe('missedMatches', () => {
  const inj = cleanInjury(INJ({ date: d(-TWO_WEEKS) })) as Injury;
  const rows = [
    { matchId: 'm0', date: d(-TWO_WEEKS - 1), minutes: 0 },   // before the injury
    { matchId: 'm1', date: d(-TWO_WEEKS), minutes: MONTH },    // he played the day he was hurt
    { matchId: 'm2', date: d(-TWO_WEEKS / TWO), minutes: 0 },
    { matchId: 'm3', date: d(LAST_WEEK + TWO), minutes: 0 },
    { matchId: 'm4', date: d(1), minutes: 0 },                 // not played yet
  ];
  it('counts the matches he did not play while it was open', () => {
    expect(missedMatches(inj, rows, TODAY)).toBe(TWO);
  });
  it('stops the day before he returned', () => {
    const back = cleanInjury(INJ({ date: d(-TWO_WEEKS), status: 'returned', returnedAt: d(LAST_WEEK + TWO) })) as Injury;
    expect(missedMatches(back, rows, TODAY)).toBe(1);
  });
  it('reads the match documents for a player', () => {
    const matches = [MATCH('x1', d(-TWO_WEEKS / TWO), 0), MATCH('x2', d(LAST_WEEK + 1), 0), MATCH('x3', d(LAST_WEEK + TWO), 0, 'p2')];
    expect(missedMatchesOf({ id: 'p1' }, inj, matches, TODAY)).toBe(TWO);
  });
});

describe('injuryAlerts', () => {
  it('a late return: warning, then critical from 7 days late; the record carries the injury id', () => {
    const p = PLAYER([INJ({ id: 'late', expectedReturn: d(LATE_A_LITTLE) })]);
    const [a] = injuryAlerts([p], [], TODAY);
    expect(a).toMatchObject({ type: 'injury_return', severity: 'warning', days: LATE_A_LITTLE, dueDate: d(LATE_A_LITTLE), overdue: true, subject: { kind: 'player', id: 'p1', name: 'Amir Fiktivi' } });
    expect(a.record.injuryId).toBe('late');
    expect(a.proof.en).toBe(`Hamstring: expected back on ${d(LATE_A_LITTLE).split('-').reverse().join('/')}, still marked out`);
    expect(a.proof.he).toMatch(HE_LATE);
    const [c] = injuryAlerts([PLAYER([INJ({ expectedReturn: d(-INJURY_CRITICAL_DAYS) })])], [], TODAY);
    expect(c.severity).toBe('critical');
  });
  it('adds the matches missed when the matches are given', () => {
    const p = PLAYER([INJ({ id: 'late', expectedReturn: d(LATE_A_LITTLE), status: 'rehab' })]);
    const [a] = injuryAlerts([p], [MATCH('m1', d(LATE_A_LITTLE), 0), MATCH('m2', d(YESTERDAY), 0)], TODAY);
    expect(a.proof.en).toMatch(REHAB_TWO_MISSED);
  });
  it('is silent for a returned injury, a date not yet passed, a deleted or untracked player', () => {
    expect(injuryAlerts([PLAYER([INJ({ expectedReturn: d(LATE_A_LITTLE), status: 'returned', returnedAt: d(YESTERDAY) })])], [], TODAY)).toEqual([]);
    expect(injuryAlerts([PLAYER([INJ({ expectedReturn: TODAY })])], [], TODAY)).toEqual([]);
    expect(injuryAlerts([PLAYER([INJ({ expectedReturn: d(LATE_A_LITTLE) })], { deletedAt: 'x' })], [], TODAY)).toEqual([]);
    expect(injuryAlerts([PLAYER([INJ({ expectedReturn: d(LATE_A_LITTLE) })], { stage: 'tracking' })], [], TODAY)).toEqual([]);
  });
  it('alerts for an in-process player too', () => {
    expect(injuryAlerts([PLAYER([INJ({ expectedReturn: d(LATE_A_LITTLE) })], { stage: 'in_process', status: 'Offered' })], [], TODAY)).toHaveLength(1);
  });
  it('a repeat: for 30 days after the newest injury of it, then silent', () => {
    const two = (newest: number) => PLAYER([INJ({ id: 'a', date: d(EIGHT_MONTHS), status: 'returned' }), INJ({ id: 'b', date: d(newest), status: 'returned', returnedAt: d(newest + 1) })]);
    const [r] = injuryAlerts([two(-MONTH)], [], TODAY);
    expect(r).toMatchObject({ type: 'injury_repeat', severity: 'warning', dueDate: null, overdue: false });
    expect(r.record.injuryId).toBe('b');
    expect(r.proof.en).toBe('Repeat injury: Hamstring, 2 times in the last year');
    expect(injuryAlerts([two(-MONTH - 1)], [], TODAY)).toEqual([]);
  });
  it('the record is the player\'s id and name and the injury id only, never his whole record (wave 5)', () => {
    const p = PLAYER([INJ({ id: 'late', expectedReturn: d(LATE_A_LITTLE), note: 'Scan on Monday' }), INJ({ id: 'a', date: d(EIGHT_MONTHS), status: 'returned' })], { phone: '+972 50 000 0000', notes: 'private' });
    const all = injuryAlerts([p], [], TODAY);
    expect(all.length).toBeGreaterThan(0);
    for (const a of all) {
      expect(Object.keys(a.record).sort()).toEqual(['id', 'injuryId', 'name']);
      expect(a.record).toMatchObject({ id: 'p1', name: 'Amir Fiktivi' });
      expect(JSON.stringify(a.record)).not.toMatch(/Scan on Monday|private|972/);
    }
  });
  it('reaches the one alerts engine', () => {
    const r = computeAlerts({ players: [PLAYER([INJ({ expectedReturn: d(LATE_A_LITTLE) })])], now: new Date(`${TODAY}T10:00:00Z`) });
    expect(r.byType.injury_return).toHaveLength(1);
    expect(r.total).toBe(1);
  });
});

describe('injuryHints', () => {
  const MEDIA = (over: Record<string, unknown> = {}) => ({ key: 'k1', playerId: 'p1', kind: 'injury', date: d(TWO_DAYS_AGO), title: 'Amir Fiktivi left the pitch hurt', url: 'https://news.example/a', hidden: false, ...over });
  const hints = (players: Array<Record<string, unknown>>, media: Array<Record<string, unknown>> = [], matchRows: Array<Record<string, unknown>> = []) => injuryHints({ players, media, matchRows, today: TODAY });

  it('a media row of kind injury in the last 14 days', () => {
    expect(hints([PLAYER([])], [MEDIA()])).toEqual([{ id: 'media:k1', playerId: 'p1', kind: 'media', date: d(TWO_DAYS_AGO), mediaId: 'k1', title: 'Amir Fiktivi left the pitch hurt', url: 'https://news.example/a' }]);
  });
  it('ignores an older row, another kind, a hidden row, a candidate', () => {
    expect(hints([PLAYER([])], [MEDIA({ date: d(-TWO_WEEKS - 1) }), MEDIA({ key: 'k2', kind: 'news' }), MEDIA({ key: 'k3', hidden: true })])).toEqual([]);
    expect(hints([PLAYER([], { stage: 'tracking' })], [MEDIA()])).toEqual([]);
  });
  it('none while an injury is open', () => {
    expect(hints([PLAYER([INJ()])], [MEDIA()])).toEqual([]);
  });
  it('only what came after his last return, and never a source already logged', () => {
    const back = PLAYER([INJ({ date: d(-MONTH), status: 'returned', returnedAt: d(TWO_DAYS_AGO) })]);
    expect(hints([back], [MEDIA({ date: d(TWO_DAYS_AGO) })])).toEqual([]);
    expect(hints([back], [MEDIA({ date: d(YESTERDAY) })]).map((h) => h.id)).toEqual(['media:k1']);
    const logged = PLAYER([INJ({ date: d(-MONTH), status: 'returned', returnedAt: d(-TWO_WEEKS), source: 'media', sourceRef: { mediaId: 'k1' } })]);
    expect(hints([logged], [MEDIA()])).toEqual([]);
  });
  it('three matches in a row with 0 minutes, the newest in the last 14 days', () => {
    const run = [MATCH('m1', d(-TWO_WEEKS), 0), MATCH('m2', d(LAST_WEEK), 0), MATCH('m3', d(TWO_DAYS_AGO), 0), MATCH('m0', d(-MONTH), FULL_GAME)];
    expect(hints([PLAYER([])], [], run)).toEqual([{ id: 'match:p1:m3', playerId: 'p1', kind: 'match', date: d(TWO_DAYS_AGO), matchIds: ['m3', 'm2', 'm1'] }]);
    expect(hints([PLAYER([])], [], [...run, MATCH('m4', d(YESTERDAY), 1)]), 'he played the last one').toEqual([]);
    expect(hints([PLAYER([])], [], run.slice(1)), 'only two').toEqual([]);
    expect(hints([PLAYER([])], [], [MATCH('m1', d(-SIX_WEEKS), 0), MATCH('m2', d(-MONTH), 0), MATCH('m3', d(-TWO_WEEKS - 1), 0)]), 'old').toEqual([]);
    expect(hints([PLAYER([])], [], [MATCH('a', d(-TWO_WEEKS), null), MATCH('b', d(LAST_WEEK), null), MATCH('c', d(TWO_DAYS_AGO), null)]), 'no numbers is not 0 minutes').toEqual([]);
    expect(hints([PLAYER([INJ({ date: d(-MONTH), status: 'returned', returnedAt: d(LAST_WEEK) })])], [], run), 'the run started before he returned').toEqual([]);
  });
  it('maps a logged injury back to its hint id', () => {
    expect(hintIdOf('p1', cleanInjury(INJ({ source: 'media', sourceRef: { mediaId: 'k1' } })))).toBe('media:k1');
    expect(hintIdOf('p1', cleanInjury(INJ({ source: 'match', sourceRef: { matchId: 'm3' } })))).toBe('match:p1:m3');
    expect(hintIdOf('p1', cleanInjury(INJ()))).toBe('');
  });
});
