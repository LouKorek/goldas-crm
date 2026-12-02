// Golda's eligibility_check (lib/golda-eligibility.js): what must be asked
// before a check means anything, a player from the record with the writer's
// facts, the tool's own wording and the closing line.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb } = require('./fake-firestore.js');

const elig = require('../golda-eligibility.js');
const { DISCLAIMER } = require('../regulations.js');

const seed = () => fakeDb({
  players: {
    p1: { firstName: 'Yonatan', lastName: 'Levi', dob: '2004-03-10', nationalities: ['Israel', 'France'], natTeamStatus: 'youth', natTeamCountry: 'France' },
    gone: { firstName: 'Old', lastName: 'Record', deletedAt: '2026-01-01' },
  },
});

test('without the target or how each nationality was obtained, the check is not run', async () => {
  const run = elig.tools({ db: seed() }).eligibility_check;
  const r = await run({ playerId: 'p1' });
  assert.equal(r.route, undefined);
  assert.equal(r.needs.length, 2);
  assert.match(r.needs[0], /target/);
  assert.match(r.needs[1], /Israel, France/);
  assert.equal(r.disclaimer, DISCLAIMER);
  assert.deepEqual(r.fromRecord.nationalities, ['Israel', 'France']);
  assert.equal(r.fromRecord.dob, '2004-03-10');
  // The record's nationalities with how they were obtained: only the one left open is asked.
  const one = await run({ playerId: 'p1', target: 'Israel', nationalities: [{ association: 'Israel', how: 'birth' }, 'France'] });
  assert.deepEqual(one.needs, ['how each nationality was obtained (birth, descent, naturalisation, marriage): France']);
});

test('a player born in Israel with a French passport by descent: art. 6, with the record\'s date of birth', async () => {
  const run = elig.tools({ db: seed() }).eligibility_check;
  const r = await run({
    playerId: 'p1', target: 'Israel', birthplace: 'Israel',
    nationalities: [{ association: 'Israel', how: 'birth' }, { association: 'France', how: 'descent' }],
    matches: [],
  });
  assert.equal(r.needs, undefined);
  assert.equal(r.route, 'art6');
  assert.equal(r.outcome, 'appear_met');
  assert.equal(r.wording[0], 'On the facts entered, the conditions of art. 6 appear met.');
  assert.ok(r.conditions.every((c) => c.article && c.state));
  assert.ok(r.sources.some((s) => s.edition === 'May 2024'));
  assert.equal(r.disclaimer, DISCLAIMER);
  assert.match(r.rule, /Never say he is eligible or not eligible/);
  assert.ok(!r.assumptions.some((a) => /No national-team matches were entered/.test(a)), 'matches were given (none)');
  assert.ok(!JSON.stringify(r.wording).toLowerCase().includes('eligible'));
});

test('two "A" matches for France, three years ago: the change of association route, and matches not given are an assumption', async () => {
  const run = elig.tools({ db: seed() }).eligibility_check;
  const r = await run({
    playerId: 'p1', target: 'Israel', birthplace: 'France', parentsBirthplaces: ['Israel', 'France'],
    nationalities: [{ association: 'Israel', how: 'descent' }, { association: 'France', how: 'birth' }],
    matches: [
      { association: 'France', level: 'A', official: true, date: '2023-10-01', competition: 'UEFA Nations League' },
      { association: 'France', level: 'A', official: true, date: '2023-11-01', competition: 'UEFA Nations League' },
    ],
  });
  assert.equal(r.route, 'art10(2)(c)');
  assert.ok(['appear_met', 'cannot_check', 'not_met'].includes(r.outcome));
  assert.equal(typeof r.tribunalRequest, 'boolean');

  const noMatches = await run({ target: 'Israel', dateOfBirth: '2004-03-10', birthplace: 'Israel', nationalities: [{ association: 'Israel', how: 'birth' }] });
  assert.ok(noMatches.assumptions.some((a) => /No national-team matches were entered/.test(a)));
  assert.equal(noMatches.player, undefined, 'no player: nothing from a record');
});

test('a player who is not there', async () => {
  const run = elig.tools({ db: seed() }).eligibility_check;
  await assert.rejects(() => run({ playerId: 'nope', target: 'Israel' }), /player not found/);
  await assert.rejects(() => run({ playerId: 'gone', target: 'Israel' }), /player not found/);
});

test('facts: what is typed wins over the record, and bad values are dropped', () => {
  const { facts } = elig.factsFor({ dob: '2004-03-10', nationalities: ['Israel'] }, {
    target: 'Israel', dateOfBirth: 'not a day',
    nationalities: [{ country: 'Israel', how: 'birth', since: 'soon' }],
    residence: [{ association: 'Israel', from: '2010-01-01', to: '2015-01-01' }, { association: 'X', from: 'bad', to: '2015-01-01' }],
    matches: [{ association: 'France', level: 'U21', date: '2022-01-01' }, { association: 'France' }],
    previousChanges: 1,
  }, '2026-12-02');
  assert.equal(facts.dateOfBirth, '2004-03-10');
  assert.deepEqual(facts.nationalities, [{ association: 'Israel', how: 'birth' }]);
  assert.equal(facts.residence.length, 1);
  assert.deepEqual(facts.matches, [{ association: 'France', level: 'youth', official: true, date: '2022-01-01' }]);
  assert.equal(facts.previousChanges, 1);
});

test('registry shape: a read tool with no actions and a prompt line', () => {
  assert.deepEqual(elig.TOOL_DEFS.map((d) => d.name), ['eligibility_check']);
  assert.deepEqual(elig.READ, ['eligibility_check']);
  assert.deepEqual(elig.ACTIONS, {});
  assert.match(elig.section('viewer'), /eligibility_check/);
  assert.match(elig.section('viewer'), /never say he is or is not eligible/);
});
