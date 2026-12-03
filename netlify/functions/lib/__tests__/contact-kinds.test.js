// Migration 012: contacts become club contacts or agency contacts
// (packages/domain/src/contacts.ts). Invented people and clubs only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryStore } = require('../migrations/store.js');
const migrations = require('../migrations/index.js');
const m012 = require('../migrations/012-contact-kinds.js');

const before012 = () => ({
  contacts: {
    agent: { contactName: 'Avi Sample', clubName: 'Sample Sports Agency', clubId: 'club-x', contactRole: 'Agent', contactPhone: '+972500000001', touches: [{ id: 't1', at: '2026-11-01T10:00:00Z', channel: 'call' }] },
    lone: { contactName: 'Lone Agent', contactRole: 'Agent' },
    sd: { contactName: 'Dana Example', clubName: 'Hapoel Fictiva', clubId: 'c1', contactRole: 'Sporting Director', clubIsYouth: true, leagueCountry: 'Israel', leagueTier: '1st' },
    norole: { contactName: 'No Role', clubName: 'Beitar Fictiva' },
    binned: { contactName: 'Old Agent', clubName: 'Gone Agency', contactRole: 'Agent', deletedAt: '2026-11-20T00:00:00Z' },
    already: { kind: 'agency', contactName: 'New Agent', agencyName: 'New Agency', contactRole: 'Agency Owner', football: { men: true, women: false } },
  },
  migrations: {},
});

test('012 is registered after 011 and runs with the others', () => {
  const ids = migrations.MIGRATIONS.map((m) => m.id);
  assert.equal(ids[ids.length - 1], m012.id);
  assert.equal(ids[ids.indexOf(m012.id) - 1], '011-deal-money');
  assert.equal(typeof m012.reverse, 'function');
});

test('012 dry run reports the agents and the club contacts and writes nothing', async () => {
  const store = memoryStore(before012());
  const snap = JSON.stringify(store.db);
  const row = (await migrations.dryRun(store)).find((r) => r.id === m012.id);
  assert.equal(row.status, 'pending');
  assert.deepEqual(row.report.counts, { contacts: 6, agency: 3, club: 2, alreadyKind: 1 });
  assert.ok(row.report.notes.some((n) => n.includes('Avi Sample') && n.includes('Sample Sports Agency')), row.report.notes.join(' | '));
  assert.equal(JSON.stringify(store.db), snap, 'a dry run writes nothing');
});

test('012 moves the Agent role to the agencies: agencyName from clubName, the old club kept, the others become club contacts', async () => {
  const store = memoryStore(before012());
  const { ran } = await migrations.run(store, { only: [m012.id] });
  assert.equal(ran.length, 1);
  const c = store.db.contacts;
  assert.deepEqual(c.agent, {
    contactName: 'Avi Sample', contactRole: 'Agent', contactPhone: '+972500000001', touches: before012().contacts.agent.touches,
    kind: 'agency', agencyName: 'Sample Sports Agency', formerClubName: 'Sample Sports Agency', formerClubId: 'club-x', kindMigratedBy: m012.id,
  });
  assert.equal(c.agent.clubName, undefined, 'no club page counts the agent as club staff');
  assert.deepEqual(c.lone, { contactName: 'Lone Agent', contactRole: 'Agent', kind: 'agency', agencyName: '', kindMigratedBy: m012.id });
  assert.deepEqual(c.sd, { ...before012().contacts.sd, kind: 'club', kindMigratedBy: m012.id });
  assert.equal(c.norole.kind, 'club');
  assert.equal(c.binned.kind, 'agency', 'a contact in the recycle bin moves too');
  assert.equal(c.binned.deletedAt, '2026-11-20T00:00:00Z');
  assert.deepEqual(c.already, before012().contacts.already, 'a contact that already has a kind is not touched');
  assert.equal(c.sd.football, undefined, 'football is never guessed');
  assert.equal(store.db.migrations[m012.id].status, 'done');
});

test('012 a second time plans no writes and changes nothing', async () => {
  const store = memoryStore(before012());
  await migrations.run(store, { only: [m012.id] });
  const snap = JSON.stringify(store.db);
  const again = await m012.plan(store);
  assert.equal(again.writes.length, 0);
  assert.deepEqual(again.report.counts, { contacts: 6, agency: 0, club: 0, alreadyKind: 6 });
  const r = await migrations.run(store, { only: [m012.id] });
  assert.equal(r.ran.length, 0, 'recorded done: not run again');
  assert.equal(JSON.stringify(store.db), snap);
});

test('012 reverse brings every contact back as it was', async () => {
  const original = before012();
  const store = memoryStore(original);
  await migrations.run(store, { only: [m012.id] });
  const { writes, report } = await m012.reverse(store);
  assert.deepEqual(report.counts, { agents: 3, clubs: 2 });
  for (const [col, id, data, merge] of writes) store.set(col, id, data, merge);
  await store.flush();
  assert.deepEqual(store.db.contacts, original.contacts);
  // Twice is harmless.
  const twice = await m012.reverse(store);
  assert.equal(twice.writes.length, 0);
});

test('012 reverse keeps an agency name typed after the move, and a re-run after the reverse moves the agents again', async () => {
  const store = memoryStore(before012());
  await migrations.run(store, { only: [m012.id] });
  store.set('contacts', 'agent', { agencyName: 'Renamed Agency' });
  await store.flush();
  const { writes } = await m012.reverse(store);
  for (const [col, id, data, merge] of writes) store.set(col, id, data, merge);
  store.set('migrations', m012.id, { status: 'reverted' });
  await store.flush();
  assert.equal(store.db.contacts.agent.clubName, 'Sample Sports Agency');
  assert.equal(store.db.contacts.agent.agencyName, 'Renamed Agency');
  await migrations.run(store, { only: [m012.id] });
  assert.equal(store.db.contacts.agent.kind, 'agency');
  assert.equal(store.db.contacts.agent.agencyName, 'Renamed Agency');
  assert.equal(store.db.contacts.agent.formerClubName, 'Sample Sports Agency');
});
