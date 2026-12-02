// The FIFA wave's wiring (lib/golda-fifa.js, lib/fifa-findings.js): the final
// tool names reach Golda with the permissions of plan 3.5, and a finding is
// written once per key.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const { FIFA_TOOL_DEFS, FIFA_READ_TOOLS, FIFA_TOOL_ACTION, fifaTools, fifaSection } = require('../golda-fifa.js');
const { toolsFor } = require('../wa-agent.js');
const { addFinding, listFindings, markFinding } = require('../fifa-findings.js');

const NAMES = ['training_compensation', 'solidarity_contribution', 'transfer_windows_set', 'fifa_library', 'fifa_document', 'eligibility_check', 'deal_simulate', 'transfer_checklist'];

test('the registry holds the final tool names, each with an implementation', () => {
  assert.deepEqual(FIFA_TOOL_DEFS.map((t) => t.name).sort(), [...NAMES].sort());
  const impl = fifaTools({ db: fakeDb(), identity: { role: 'viewer' }, role: 'viewer', can: () => false, channel: 'app', state: {} });
  for (const n of NAMES) assert.equal(typeof impl[n], 'function', n);
  assert.equal(typeof fifaSection('admin'), 'string');
});

test('reading is open to every role; adding a window claim is an edit', () => {
  assert.deepEqual(FIFA_TOOL_ACTION, { transfer_windows_set: 'edit' });
  assert.ok(!FIFA_READ_TOOLS.includes('transfer_windows_set'));
  const names = (role) => toolsFor(role).map((t) => t.name);
  for (const n of FIFA_READ_TOOLS) for (const role of ['viewer', 'manager', 'admin']) assert.ok(names(role).includes(n), `${role} ${n}`);
  assert.ok(!names('viewer').includes('transfer_windows_set'));
  assert.ok(names('manager').includes('transfer_windows_set'));
});

test('a finding is written once per key and can be marked', async () => {
  const db = fakeDb();
  const now = new Date('2026-12-07T04:00:00Z');
  const first = await addFinding(db, { key: 'windows:ISR:men-2027-01:conflict', source: 'fifa-windows', title: 'Sources disagree', severity: 'warning' }, now);
  const again = await addFinding(db, { key: 'windows:ISR:men-2027-01:conflict', source: 'fifa-windows', title: 'Sources disagree' }, now);
  assert.equal(first.added, true);
  assert.equal(again.added, false);
  assert.equal(again.id, first.id);
  const open = await listFindings(db);
  assert.equal(open.length, 1);
  assert.equal(open[0].severity, 'warning');
  await markFinding(db, first.id, 'done', 'lou.korek@gmail.com', now);
  assert.equal((await listFindings(db)).length, 0);
  assert.equal((await listFindings(db, { state: 'done' })).length, 1);
  await assert.rejects(addFinding(db, { title: 'no key' }));
  await assert.rejects(markFinding(db, first.id, 'gone'));
});
