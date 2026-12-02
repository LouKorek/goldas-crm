// The prospect ranking tool (wave 5, package C): prospect_rank reads the
// pipeline, the open requests, this season's matches, the touches and the
// saved weights; filters and the n cap hold; one-off weights are never saved;
// represented players are never listed; no budget, fee or salary reaches a
// row, for any role; nothing is written. Every person, club and requirement
// here is invented. The tool is called through _internal, so these tests hold
// while RANK_READY is off (the merge step flips it).
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore, OWNER, MANAGER } = require('./fake-firestore.js');
stubFirestore();

const prospects = require('../golda-prospects.js');
const { DEFS, rankTools, rankSection } = prospects._internal;
const { DEFAULT_RANK_WEIGHTS, RANK_FACTORS } = require('@goldas/domain');

// Wednesday 2/12/2026, 12:00 in Israel.
const NOW = new Date('2026-12-02T10:00:00Z');
const VIEWER = { email: 'viewer@test.example', name: 'Viewer', role: 'viewer' };

const cand = (id, extra = {}) => ({ playerName: `Fiktiv ${id}`, name: `Fiktiv ${id}`, stage: 'tracking', category: 'men', status: 'Not Contacted', gender: 'Men', ...extra });

function seed(extra = {}) {
  return fakeDb({
    players: {
      lb1: cand('lb1', { name: 'Left Back One', primaryPosition: 'LB', dob: '2007-03-01', leagueTier: '1st', nationalities: ['Portugal'], status: 'Negotiation', stage: 'in_process', salary: '9000', transferFee: '250000' }),
      lb2: cand('lb2', { name: 'Left Back Two', primaryPosition: 'LB', dob: '2003-03-01', leagueTier: '3rd', nationalities: ['Nigeria'] }),
      lb3: cand('lb3', { name: 'Left Back Three', primaryPosition: 'CB', secondaryPositions: ['LB'], dob: '1997-03-01', leagueTier: '4th' }),
      st1: cand('st1', { name: 'Striker Woman', primaryPosition: 'ST', gender: 'Women', category: 'women', dob: '2005-01-01', leagueTier: '2nd' }),
      st2: cand('st2', { name: 'Striker Man', primaryPosition: 'ST', dob: '2004-05-01', leagueTier: '2nd', nationalities: ['Israel'], contractEnd: '2027-04-30' }),
      st3: cand('st3', { name: 'Striker Older', primaryPosition: 'ST', dob: '1995-05-01', leagueTier: '3rd' }),
      thin: cand('thin', { name: 'Only Name', primaryPosition: 'LB' }),
      rep: { name: 'Represented Star', fullName: 'Represented Star', stage: 'represented', category: 'men', primaryPosition: 'LB', dob: '2008-01-01', leagueTier: '1st' },
      gone: cand('gone', { name: 'Deleted One', primaryPosition: 'LB', deletedAt: '2026-11-01' }),
      nr: cand('nr', { name: 'Not Relevant', primaryPosition: 'LB', status: 'Not Relevant' }),
    },
    club_requirements: {
      r1: { clubName: 'Hapoel Fiktiv', requiredPosition: 'ST', gender: 'Men', status: 'open', ageMin: '20', ageMax: '24', salary: '7000', transferFee: '200000' },
      r2: { clubName: 'Maccabi Dummy', requiredPosition: 'LB', gender: 'Men', status: 'closed' },
    },
    matches: {
      m1: { date: '2026-09-10', homeTeam: 'FC Fiktiv', awayTeam: 'SC Dummy', playerStats: { lb2: { minutes: 90 }, st2: { minutes: 60 } } },
      m0: { date: '2026-04-10', homeTeam: 'FC Fiktiv', awayTeam: 'SC Dummy', playerStats: { lb3: { minutes: 90 } } },
    },
    contacts: {
      c1: { contactName: 'Scout Fiktiv', clubName: 'FC Fiktiv', touches: [{ id: 't1', at: '2026-11-25T09:00:00Z', channel: 'call', playerId: 'lb2' }] },
    },
    interactions: {
      i1: { kind: 'call', playerId: 'lb3', text: 'Spoke with the father', at: '2026-11-28T09:00:00Z' },
      i2: { kind: 'stage_change', playerId: 'thin', text: 'x', at: '2026-11-29T09:00:00Z' },
    },
    ...extra,
  });
}

const toolsFor = (db, identity = OWNER, lang = 'en') => rankTools({ db, role: identity.role, identity, lang, now: NOW, state: { pending: {} }, turnId: 1 });
const run = (db, input, identity, lang) => toolsFor(db, identity, lang).prospect_rank(input);

test('the definition is one read tool, hidden while RANK_READY is off', () => {
  assert.deepEqual(DEFS.map((d) => d.name), ['prospect_rank']);
  assert.equal(DEFS[0].input_schema.type, 'object');
  assert.deepEqual(Object.keys(DEFS[0].input_schema.properties.weights.properties), [...RANK_FACTORS]);
  if (!prospects.RANK_READY) {
    assert.deepEqual(prospects.TOOL_DEFS, []);
    assert.deepEqual(prospects.READ, []);
    assert.deepEqual(prospects.tools({ db: fakeDb(), role: 'admin' }), {});
    assert.equal(prospects.section('admin'), '');
  } else {
    assert.deepEqual(prospects.READ, ['prospect_rank']);
    assert.deepEqual(prospects.ACTIONS, {});
  }
});

test('ranks the pipeline only: never represented, deleted or not-relevant players', async () => {
  const r = await run(seed(), { n: 25 });
  assert.equal(r.ok, true);
  const ids = r.rows.map((x) => x.id);
  assert.deepEqual([...ids].sort(), ['lb1', 'lb2', 'lb3', 'st1', 'st2', 'st3', 'thin']);
  assert.ok(!ids.includes('rep') && !ids.includes('gone') && !ids.includes('nr'));
  assert.deepEqual(r.rows.map((x) => x.rank), ids.map((_, i) => i + 1));
  // The engine's order: scores never go up down the list.
  r.rows.slice(1).forEach((row, i) => assert.ok(row.score <= r.rows[i].score, `${row.id} after ${r.rows[i].id}`));
  assert.equal(r.weightsFrom, 'default');
  assert.deepEqual(r.weights, DEFAULT_RANK_WEIGHTS);
});

test('filters by position (primary or secondary), pipeline and max age', async () => {
  const db = seed();
  const lb = await run(db, { position: 'lb' });
  assert.deepEqual(lb.rows.map((x) => x.id).sort(), ['lb1', 'lb2', 'lb3', 'thin']);
  assert.equal(lb.filter.position, 'LB');
  const women = await run(db, { pipeline: 'women' });
  assert.deepEqual(women.rows.map((x) => x.id), ['st1']);
  const young = await run(db, { maxAge: 21 });
  assert.deepEqual(young.rows.map((x) => x.id).sort(), ['lb1', 'st1']);
  assert.equal((await run(db, { position: 'XX' })).code, 'bad_position');
  assert.equal((await run(db, { pipeline: 'veterans' })).code, 'bad_pipeline');
  assert.equal((await run(db, { maxAge: 99 })).code, 'bad_max_age');
});

test('n defaults to 10 and is capped at 25', async () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`x${i}`, cand(`x${i}`, { dob: '2005-01-01' })]));
  const db = fakeDb({ players: many });
  assert.equal((await run(db, {})).shown, 10);
  const capped = await run(db, { n: 100 });
  assert.equal(capped.shown, 25);
  assert.equal(capped.ranked, 30);
  assert.equal((await run(db, { n: 3 })).rows.length, 3);
});

test('saved weights are used; one-off weights change one answer and are never saved', async () => {
  const saved = { weights: { ...DEFAULT_RANK_WEIGHTS, age: 50 }, updatedAt: '2026-11-01T10:00:00Z', updatedBy: 'lou.korek@gmail.com' };
  const db = seed({ settings: { prospectRank: saved } });
  const before = db.read('settings', 'prospectRank');
  const plain = await run(db, {});
  assert.equal(plain.weightsFrom, 'saved');
  assert.equal(plain.weights.age, 50);
  const oneOff = await run(db, { weights: { level: 80, talent: 99 } });
  assert.equal(oneOff.weightsFrom, 'this_answer');
  assert.equal(oneOff.weights.level, 80);
  assert.equal(oneOff.weights.age, 50, 'the others keep the saved ones');
  assert.deepEqual(oneOff.ignoredWeights, ['talent']);
  assert.ok(oneOff.rows[0].factors.find((f) => f.factor === 'level').weight === 80);
  assert.deepEqual(db.read('settings', 'prospectRank'), before, 'nothing saved');
  const zero = await run(db, { weights: Object.fromEntries(RANK_FACTORS.map((f) => [f, 0])) });
  assert.equal(zero.weightsFrom, 'default_all_zero_refused');
  assert.deepEqual(zero.weights, DEFAULT_RANK_WEIGHTS);
  assert.deepEqual(db.all('audit'), []);
  assert.equal((await run(db, { weights: [1, 2] })).code, 'bad_weights');
});

test('a named requirement: only the players it takes, in its position, named by club and position only', async () => {
  const db = seed();
  const r = await run(db, { requirementId: 'r1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.requirement, { id: 'r1', club: 'Hapoel Fiktiv', position: 'ST', open: true });
  assert.deepEqual(r.rows.map((x) => x.id).sort(), ['st2', 'st3'], 'the women\'s striker is not taken by a men\'s request');
  assert.equal(r.rows[0].id, 'st2', 'the best fit (age in range) first');
  assert.equal((await run(db, { requirementId: 'nope' })).code, 'requirement_not_found');
  assert.equal((await run(db, { requirementId: 'a/b' })).code, 'bad_requirement_id');
  const club = await run(db, { club: 'hapoel fiktiv' });
  assert.equal(club.clubOpenRequests, 1);
  const none = await run(db, { club: 'Maccabi Dummy' });
  assert.equal(none.code, 'no_open_request_for_this_club', 'its only request is closed');
});

test('no budget, fee or salary reaches a row, for a manager or an admin', async () => {
  for (const who of [MANAGER, VIEWER, OWNER]) {
    const db = seed();
    const text = JSON.stringify([await run(db, { n: 25 }, who), await run(db, { requirementId: 'r1' }, who), await run(db, { club: 'Hapoel Fiktiv' }, who)]);
    for (const amount of ['7000', '9000', '200000', '250000']) assert.ok(!text.includes(amount), `${who.role}: ${amount}`);
    assert.ok(!/budget|salary|transferFee|תקציב/i.test(text), who.role);
  }
});

test('reads touches from contacts and the timeline; matches from this season only', async () => {
  const r = await run(seed(), { n: 25 });
  const f = (id, factor) => r.rows.find((x) => x.id === id).factors.find((x) => x.factor === factor);
  assert.equal(f('lb2', 'progress').value, 0.6, 'a contact touch 7 days ago');
  assert.equal(f('lb3', 'progress').value, 0.6, 'a call on the timeline 4 days ago');
  assert.equal(f('thin', 'progress').value, 0.3, 'a stage change is not a touch');
  assert.equal(f('lb1', 'progress').value, 1, 'in process');
  assert.equal(f('lb2', 'minutes').value, 1);
  assert.equal(f('lb3', 'minutes').value, null, 'last season\'s match does not count');
});

test('a timeline touch stored with a Timestamp counts as one stored as a string (wave 5); each row once; an old one never', async () => {
  const { loadData } = prospects._internal;
  const db = seed({ interactions: {
    i1: { kind: 'call', playerId: 'lb3', text: 'Spoke with the father', at: '2026-11-28T09:00:00Z' },
    i3: { kind: 'call', playerId: 'st3', text: 'Called the agent', at: new Date('2026-11-27T09:00:00Z') },
    i4: { kind: 'call', playerId: 'lb2', text: 'Long ago', at: new Date('2025-01-01T09:00:00Z') },
  } });
  const data = await loadData(db, '2026-12-02');
  const timeline = data.touches.filter((t) => ['lb3', 'st3', 'lb2'].includes(t.playerId) && !(typeof t.at === 'string' && t.at.startsWith('2026-11-25')));
  assert.deepEqual(timeline.map((t) => t.playerId).sort(), ['lb3', 'st3'], 'both types read, each once, the old one left out');
  const r = await run(db, { n: 25 });
  const f = (id) => r.rows.find((x) => x.id === id).factors.find((x) => x.factor === 'progress').value;
  assert.equal(f('st3'), f('lb3'), 'the Timestamp touch scores as the string one');
  assert.equal(f('st3'), 0.6);
});

test('a low-data row says so and names its missing fields; reasons follow the writer\'s language', async () => {
  const en = await run(seed(), { position: 'LB' });
  const thin = en.rows.find((x) => x.id === 'thin');
  assert.equal(thin.lowData, true);
  assert.ok(thin.coverage < 50);
  for (const field of ['dob', 'leagueTier', 'nationalities', 'videoLink']) assert.ok(thin.missing.includes(field), field);
  assert.match(en.rows.find((x) => x.id === 'lb1').factors[0].why, /^Age 19$/);
  const he = await run(seed(), { position: 'LB' }, OWNER, 'he');
  assert.equal(he.rows.find((x) => x.id === 'lb1').factors[0].why, 'גיל 19');
});

test('the player\'s own Golda never ranks', async () => {
  await assert.rejects(() => run(seed(), {}, { role: 'player', email: 'p@test.example' }), /agency team only/);
  assert.equal(rankSection('player'), '');
});

test('the prompt says the ranking is a sum she shows, never her opinion', () => {
  const s = rankSection('manager');
  assert.match(s, /prospect_rank/);
  assert.match(s, /never your opinion/);
  assert.match(s, /low on data/);
  assert.match(s, /admin on the ranking screen/);
});
