// Golda's training compensation and solidarity tools (lib/golda-training-rewards.js):
// the worked examples of the plan give the same numbers as the screen's
// engine, with the sources, the closing line, and the missing facts asked for
// instead of guessed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const { TOOL_DEFS, READ, ACTIONS, tools, section } = require('../golda-training-rewards.js');
const { DISCLAIMER } = require('../regulations.js');

const T1_TOTAL = 189836.07;
const T4_TOTAL = 105123.29;
const S1_POT = 50000;
const S1_B = 12479.45;
const S1_FEE = 1000000;

const db = fakeDb({
  players: {
    p1: { name: 'Example Player', dob: '2006-03-15', gender: 'Men' },
    p2: { name: 'Example Woman', dob: '2006-03-15', gender: 'Women' },
    p4: { name: 'Older Player', dob: '2004-08-20', gender: 'Men' },
  },
  clubs: {
    ger: { name: 'Club GER', country: 'Germany', trainingCategory: 'II' },
    isr: { name: 'Club ISR', country: 'Israel' },
    isr3: { name: 'Club ISR III', country: 'Israel', trainingCategory: 'III' },
  },
});
const run = tools({ db, identity: { role: 'viewer' }, role: 'viewer', can: () => false, channel: 'app', state: {} });

const T1 = {
  playerId: 'p1',
  career: [{ club: 'Hapoel Example', country: 'Israel', from: '2017-09-01', to: '2024-06-30', status: 'amateur' }],
  move: { type: 'first_professional', registrationDate: '2024-07-01', newClubId: 'ger' },
};
const T4 = {
  playerId: 'p4',
  career: [{ club: 'Club BEL', country: 'Belgium', from: '2022-07-01', to: '2026-06-30', status: 'professional', category: 'I' }],
  move: { type: 'international_transfer', registrationDate: '2026-07-01', newClubId: 'isr' },
};
const S1 = {
  dateOfBirth: '2000-05-10',
  career: [
    { club: 'A', country: 'ISR', from: '2012-01-01', to: '2015-12-31', status: 'amateur' },
    { club: 'B', country: 'Israel', from: '2016-01-01', to: '2018-06-30', status: 'amateur' },
    { club: 'C', country: 'Belgium', from: '2018-07-01', to: '2021-12-31', status: 'professional' },
    { club: 'D', country: 'Germany', from: '2022-01-01', to: '2023-12-31', status: 'professional' },
  ],
  transfer: { toCountry: 'Spain', date: '2024-01-15' },
  compensation: { mode: 'agreed', amount: S1_FEE, currency: 'EUR' },
};

test('two tools, open to every role, with a prompt section', () => {
  assert.deepEqual(TOOL_DEFS.map((t) => t.name), ['training_compensation', 'solidarity_contribution']);
  assert.deepEqual(READ, ['training_compensation', 'solidarity_contribution']);
  assert.deepEqual(ACTIONS, {});
  assert.match(section('viewer'), /training_compensation/);
  assert.match(section('viewer'), /solidarity_contribution/);
});

test('T1: the player and the new club come from the CRM; the total is the screen\'s', async () => {
  const r = await run.training_compensation(T1);
  assert.equal(r.about.player, 'Example Player');
  assert.equal(r.total, T1_TOTAL);
  assert.equal(r.currency, 'EUR');
  assert.equal(r.payBy, '2024-07-31');
  assert.equal(r.category, 'II');
  assert.equal(r.lines[0].club, 'Hapoel Example');
  assert.equal(r.lines[0].years.at(-1).daysInYear, 366);
  assert.equal(r.disclaimer, DISCLAIMER);
  assert.ok(r.sources.every((s) => s.url.startsWith('https://') && s.edition && s.document));
  assert.ok(r.sources.some((s) => s.article.startsWith('Annexe 4 art. 5') && s.status === 'verified'));
  assert.ok(r.text.includes('Hapoel Example (ISR): €189,836.07'));
  assert.ok(r.rule.includes('no arithmetic of your own'));
});

test('T4: an Israeli club with no category on record: both III and IV', async () => {
  const r = await run.training_compensation(T4);
  assert.equal(r.total, null);
  assert.deepEqual(r.byCategory.map((b) => [b.category, b.total, b.reason]), [['III', T4_TOTAL, null], ['IV', null, 'category_iv']]);
  const set = await run.training_compensation({ ...T4, move: { ...T4.move, newClubId: 'isr3' } });
  assert.equal(set.total, T4_TOTAL);
  assert.equal(set.byCategory, undefined);
});

test('T7: a female player from the record: not applicable, with the reason in words', async () => {
  const r = await run.training_compensation({ ...T1, playerId: 'p2' });
  assert.equal(r.applicable, false);
  assert.equal(r.reason, 'women');
  assert.match(r.reasonText, /women's football/);
});

test('missing facts are asked for, and nothing is computed', async () => {
  const r = await run.training_compensation({ move: { type: 'first_professional', newClubCountry: 'Narnia' } });
  assert.equal(r.total, undefined);
  assert.ok(r.missing.some((m) => m.startsWith('dateOfBirth')));
  assert.ok(r.missing.some((m) => m.startsWith('career')));
  assert.ok(r.missing.some((m) => m.startsWith('move.newClubCountry')));
  assert.ok(r.missing.some((m) => m.startsWith('move.registrationDate')));
  await assert.rejects(run.training_compensation({ ...T1, playerId: 'nobody' }), /player not found/);
  const typed = await run.training_compensation({ dateOfBirth: '2006-03-15', career: T1.career, move: { ...T1.move, newClubId: undefined, newClubCountry: 'GER', newClubCategory: 'II' } });
  assert.equal(typed.total, T1_TOTAL);
});

test('S1: the solidarity split, the former association from the career', async () => {
  const r = await run.solidarity_contribution(S1);
  assert.deepEqual(r.errors, []);
  assert.equal(r.pot, S1_POT);
  assert.equal(r.lines.find((l) => l.club === 'B').amount, S1_B);
  assert.equal(r.instalments[0].dueBy, '2024-02-14');
  assert.ok(r.text.includes('Solidarity contribution (5%): €50,000'));
  assert.equal(r.disclaimer, DISCLAIMER);
  const received = await run.solidarity_contribution({ ...S1, compensation: { mode: 'received', amount: 950000, currency: 'eur' } });
  assert.equal(received.base, S1_FEE);
  assert.equal(received.currency, 'EUR');
});

test('S3 and S6: a transfer inside Germany, and a free transfer', async () => {
  const domestic = await run.solidarity_contribution({ ...S1, transfer: { ...S1.transfer, fromCountry: 'Germany', toCountry: 'Germany' } });
  assert.deepEqual(domestic.lines.filter((l) => l.entitled).map((l) => l.club), ['A', 'B', 'C']);
  const free = await run.solidarity_contribution({ ...S1, compensation: { mode: 'agreed', amount: 0, currency: 'EUR' } });
  assert.equal(free.reason, 'no_compensation');
  assert.match(free.reasonText, /nothing to distribute/);
  const none = await run.solidarity_contribution({ transfer: {}, compensation: {} });
  assert.ok(none.missing.some((m) => m.startsWith('transfer.toCountry')));
  assert.ok(none.missing.some((m) => m.startsWith('compensation.amount')));
});
