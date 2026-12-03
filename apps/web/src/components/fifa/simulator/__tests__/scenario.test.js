// The simulator's prefill from a deal (?deal=<id>): the deal's transfer fee is
// its money (isDealMoneyField), so only a role with 'money' gets it in the
// form; the player, the club and the move come for everyone. Run: npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { can } from '@goldas/domain';
import { scenarioFromDeal, toSimulationInput } from '../scenario.js';

const today = '2026-12-03';
const players = [{ id: 'p1', name: 'Avi Cohen', dob: '2004-03-01', gender: 'Men', leagueCountry: 'Israel' }];
const clubs = [{ id: 'c1', name: 'Maccabi Haifa', country: 'Israel', trainingCategory: 'II' }];
const deal = { id: 'd1', playerId: 'p1', playerName: 'Avi Cohen', clubId: 'c1', clubName: 'Maccabi Haifa', stage: 'Negotiation', transferFee: '1,000,000', salary: '20000', commission: '10%' };
const prefill = (role) => scenarioFromDeal(deal, { players, clubs, associations: [], today, money: can(role, 'money') });

test('an admin gets the deal\'s transfer fee in the form and the simulation', () => {
  const s = prefill('admin');
  assert.equal(s.fee, '1000000');
  assert.equal(toSimulationInput(s, { players, today, money: true }).fee.amount, 1000000);
});

for (const role of ['manager', 'viewer']) {
  test(`a ${role} gets the deal without its money`, () => {
    const s = prefill(role);
    assert.equal(s.fee, '');
    assert.equal(s.salary, '');
    assert.equal(s.commissionPercent, '');
    assert.doesNotMatch(JSON.stringify(s), /1,?000,?000|20000|10%/);
    // The rest of the prefill is the same for everyone.
    assert.equal(s.playerId, 'p1');
    assert.equal(s.club, 'Maccabi Haifa');
    assert.equal(s.category, 'II');
    assert.equal(toSimulationInput(s, { players, today, money: false }).fee, null);
  });
}

test('without a role the fee is not prefilled', () => {
  assert.equal(scenarioFromDeal(deal, { players, clubs, associations: [], today }).fee, '');
});
