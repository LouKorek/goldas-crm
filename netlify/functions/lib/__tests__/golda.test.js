// Golda 2.0: who she acts for, what each role may do, the morning briefing,
// the queue's retry rules and the audit migration.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.FIREBASE_SERVICE_ACCOUNT_KEY = '{}';
process.env.OWNER_EMAIL = 'lou.korek@gmail.com';

const { matchSender, sessionKey, whatsappRecipients } = require('../golda-identity.js');
const { toolsFor, TOOLS, _internal: { armDeletes, armedFor, normalizePending, cancelDeletes, pendingNote } } = require('../wa-agent.js');
const { buildBriefing, urgentAlerts, phoneOnlyAlerts, buildUrgent } = require('../golda-briefing.js');
const { pickRetries, topicCommand, nextUsage } = require('../golda-worker.js');
const { computeAlerts, mergeSettings } = require('@goldas/domain');
const { memoryStore } = require('../migrations/store.js');
const golda = require('../migrations/004-golda-audit.js');
const numbers = require('../migrations/005-golda-numbers.js');

const users = [
  { id: 'lou.korek@gmail.com', email: 'lou.korek@gmail.com', name: 'לו', role: 'admin', whatsapp: '972500000001', channels: ['whatsapp', 'email'], briefingHour: 7 },
  { id: 'yuval@x.com', email: 'yuval@x.com', name: 'יובל', role: 'manager', whatsapp: '0520000002', channels: ['email'] },
  { id: 'eye@x.com', email: 'eye@x.com', name: 'עין', role: 'viewer', whatsapp: '972530000003', channels: ['whatsapp'] },
  { id: 'gone@x.com', email: 'gone@x.com', name: 'דני', role: 'manager', whatsapp: '972540000004', active: false },
];

test('a sender is recognised by the number on their record, with their own role', () => {
  const y = matchSender('+972 52-000-0002', users, '');
  assert.equal(y.email, 'yuval@x.com');
  assert.equal(y.role, 'manager');
  assert.equal(y.source, 'app_users');
  assert.equal(matchSender('972530000003', users, '').role, 'viewer');
  assert.equal(matchSender('972540000004', users, ''), null, 'a disabled user is not a sender');
  assert.equal(matchSender('972599999999', users, ''), null, 'unknown numbers are dropped');
});

test('the legacy allow list still works: owner, a known name, an unknown name', () => {
  const env = '972500000009,972510000010:יובל,972520000011:אורח';
  const lou = matchSender('972500000009', users, env);
  assert.equal(lou.email, 'lou.korek@gmail.com'); assert.equal(lou.role, 'admin'); assert.equal(lou.source, 'env');
  const y = matchSender('972510000010', users, env);
  assert.equal(y.email, 'yuval@x.com'); assert.equal(y.role, 'manager');
  const g = matchSender('972520000011', users, env);
  assert.equal(g.email, ''); assert.equal(g.name, 'אורח'); assert.equal(g.role, 'manager');
  assert.equal(sessionKey(g), '972520000011');
  assert.equal(sessionKey({ email: 'a.b@x.com', phone: '' }), 'u_a_b_x_com');
});

test('WhatsApp recipients are active users with a number who chose the channel', () => {
  const r = whatsappRecipients(users).map((u) => u.email);
  assert.deepEqual(r, ['lou.korek@gmail.com', 'eye@x.com']);
});

test('a viewer gets read tools only; a manager edits; only roles with run_sync get the sync', () => {
  const names = (role) => toolsFor(role).map((t) => t.name);
  // The FIFA wave's reading tools (lib/golda-fifa.js), wave 2's file tools (lib/golda-files.js),
  // wave 3's project_status and wave 4's meeting_brief and player_media (lib/golda-work.js) are open to every role.
  assert.deepEqual(names('viewer').sort(), ['agreement_list', 'alerts_today', 'changes', 'chart', 'check_schedule', 'club_brief', 'contract_review', 'deal_simulate', 'devplan_get', 'eligibility_check', 'excel', 'fifa_document', 'fifa_library', 'forget', 'get', 'injury_list', 'list', 'live_page_list', 'meeting_brief', 'network_cold', 'network_path', 'opportunities', 'outreach_link', 'outreach_prepare', 'overview', 'player_brief', 'player_checklist', 'player_media', 'player_pdf', 'project_status', 'prospect_rank', 'read_file', 'regulation_check', 'remember', 'search', 'solidarity_contribution', 'suggest_matches', 'training_compensation', 'transfer_checklist', 'transfer_windows', 'visual', 'voice_reply', 'writing_style', 'youtube_style']);
  assert.ok(!names('viewer').includes('youtube_upload'), 'a viewer reads the style but never uploads');
  for (const w of ['project_plan', 'project_open', 'project_update', 'call_review', 'call_save']) {
    assert.ok(!names('viewer').includes(w), `a viewer never gets ${w}`);
    assert.ok(names('manager').includes(w), `a manager gets ${w}`);
  }
  assert.ok(names('manager').includes('update') && names('manager').includes('delete') && names('manager').includes('sync_fixtures'));
  // Wave 4's offers from mail are money: an admin only, never a manager or a viewer.
  for (const w of ['mail_offers', 'offer_review', 'offer_open']) {
    assert.ok(!names('viewer').includes(w) && !names('manager').includes(w), `only an admin gets ${w}`);
    assert.ok(names('admin').includes(w), `an admin gets ${w}`);
  }
  // Wave 5: plans and injuries are edited by a manager, read by a viewer; the commission forecast is money.
  for (const w of ['devplan_review', 'devplan_save', 'injury_review', 'injury_save']) {
    assert.ok(!names('viewer').includes(w), `a viewer never gets ${w}`);
    assert.ok(names('manager').includes(w), `a manager gets ${w}`);
  }
  for (const w of ['commission_forecast', 'commission_review', 'commission_save']) {
    assert.ok(!names('viewer').includes(w) && !names('manager').includes(w), `only an admin gets ${w}`);
    assert.ok(names('admin').includes(w), `an admin gets ${w}`);
  }
  assert.equal(names('admin').length, TOOLS.length);
});

test('the briefing lists today, what needs action and what Golda did, in Hebrew', () => {
  const now = new Date('2026-10-12T05:00:00Z');
  const r = computeAlerts({
    players: [{ id: 'a', fullName: 'אבי כהן', contractEnd: '2026-10-20', contractStatus: 'Under Contract', currentClub: 'מכבי' }],
    deals: [{ id: 'd', playerName: 'דן', clubName: 'הפועל', stage: 'Negotiation', enteredStageAt: '2026-09-01T10:00:00Z' }],
    settings: mergeSettings({}), now,
  });
  const text = buildBriefing({ name: 'לו', alerts: r.alerts, games: [{ date: '2026-10-12', time: '20:00', title: 'מכבי – הפועל', sub: 'בלומפילד' }], goldaActions: 2, now });
  assert.match(text, /בוקר טוב, לו/);
  assert.match(text, /20:00 · מכבי – הפועל/);
  assert.match(text, /אבי כהן/);
  assert.match(text, /חוזים שמסתיימים/);
  assert.match(text, /עסקאות שמחכות/);
  assert.match(text, /2 שינויים/);
  const quiet = buildBriefing({ name: 'יובל', alerts: [], games: [], goldaActions: 0, now });
  assert.match(quiet, /אין משחקים או אימונים/);
  assert.match(quiet, /יום שקט/);
});

test('urgent alerts: a contract within a week and a failed job, not a 30-day warning', () => {
  const now = new Date('2026-10-12T05:00:00Z');
  const r = computeAlerts({
    players: [
      { id: 'a', fullName: 'A', contractEnd: '2026-10-15', contractStatus: 'Under Contract' },
      { id: 'b', fullName: 'B', contractEnd: '2026-11-05', contractStatus: 'Under Contract' },
    ],
    jobs: [{ id: 'j', name: 'tm-watch', status: 'error', error: 'boom', startedAt: new Date('2026-10-12T02:00:00Z') }],
    settings: mergeSettings({}), now,
  });
  const u = urgentAlerts(r.alerts);
  assert.deepEqual(u.map((a) => `${a.type}:${a.subject.id}`).sort(), ['contract:a', 'job_failed:j']);
});

test('Golda carries what the phone shows, to the task\'s owner only', () => {
  const now = new Date('2026-10-12T09:00:00Z');
  const r = computeAlerts({
    players: [{ id: 'a', fullName: 'A', contractEnd: '2026-10-15', contractStatus: 'Under Contract' }],
    tasks: [
      { id: 't1', title: 'mine, late', dueDate: '2026-10-10', owner: 'me@example.com' },
      { id: 't2', title: 'someone else, late', dueDate: '2026-10-10', owner: 'other@example.com' },
      { id: 't3', title: 'mine, today', dueDate: '2026-10-12', owner: 'me@example.com' },
    ],
    settings: mergeSettings({}), now,
  });
  const mine = phoneOnlyAlerts(r.alerts, 'Me@Example.com', 'owner@example.com');
  assert.deepEqual(mine.map((a) => `${a.type}:${a.subject.id}`), ['task_overdue:t1']);   // the late one, its owner's only; never what urgentAlerts already tells
  assert.equal(phoneOnlyAlerts(r.alerts, 'nobody@example.com', 'owner@example.com').length, 0);
  // A task with no owner is the agency owner's.
  const loose = computeAlerts({ tasks: [{ id: 't4', title: 'x', dueDate: '2026-10-01' }], settings: mergeSettings({}), now });
  assert.equal(phoneOnlyAlerts(loose.alerts, 'owner@example.com', 'owner@example.com').length, 1);
  assert.equal(phoneOnlyAlerts(loose.alerts, 'me@example.com', 'owner@example.com').length, 0);
});

test('a long urgent message is cut to a few lines and says how many more', () => {
  const alerts = Array.from({ length: 11 }, (_, i) => ({ type: 'task_overdue', subject: { name: `T${i}` }, proof: { he: 'באיחור' }, dueDate: '2026-10-10' }));
  const text = buildUrgent('לו', alerts);
  assert.equal(text.split('\n').filter((l) => l.startsWith('• ')).length, 8);
  assert.match(text, /…ועוד 3/);
  assert.match(text, /11 דברים/);
});

test('the queue retries what fell through and leaves the rest alone', () => {
  const now = Date.now();
  const rows = [
    { id: 'fresh', state: 'queued', receivedAt: now - 10000 },
    { id: 'stuckQueued', state: 'queued', receivedAt: now - 300000, attempts: 0 },
    { id: 'tooMany', state: 'queued', receivedAt: now - 300000, attempts: 3 },
    { id: 'running', state: 'processing', startedAt: now - 60000, attempts: 1 },
    { id: 'died', state: 'processing', startedAt: now - 20 * 60000, attempts: 1 },
    { id: 'unsent', state: 'reply_pending', attempts: 1 },
    { id: 'transient', state: 'error', error: 'WhatsApp API 503: overloaded', attempts: 1 },
    { id: 'permanent', state: 'error', error: 'player not found', attempts: 1 },
    { id: 'done', state: 'done' },
  ];
  assert.deepEqual(pickRetries(rows, now).map((r) => r.id), ['stuckQueued', 'died', 'unsent', 'transient']);
});

test('topic commands and daily usage', () => {
  assert.deepEqual(topicCommand('גולדה, חזרה למערכת'), { kind: 'main' });
  assert.equal(topicCommand('גולדה, נושא חדש: טיול לרומא. לתכנן 3 ימים').name, 'טיול לרומא');
  assert.equal(topicCommand('מה שלומך?'), null);
  assert.deepEqual(nextUsage({}, '2026-10-12'), { date: '2026-10-12', count: 1, inputTokens: 0, outputTokens: 0 });
  assert.equal(nextUsage({ usage: { date: '2026-10-12', count: 4, inputTokens: 9, outputTokens: 1 } }, '2026-10-12').count, 5);
  assert.equal(nextUsage({ usage: { date: '2026-10-11', count: 4 } }, '2026-10-12').count, 1);
});

test('004 copies wa_audit lines into audit once, marked via golda', async () => {
  const store = memoryStore({
    wa_audit: { x1: { action: 'update', collection: 'players', docId: 'p1', before: { dob: null }, after: { dob: '2008-01-01' }, sender: 'יובל', phone: '972', at: 't' }, x2: { action: 'create', collection: 'tasks', docId: 't1', before: null, after: { title: 'a' } } },
    audit: { wa_x2: { legacy: true } },
  });
  const { report, writes } = await golda.plan(store);
  assert.equal(writes.length, 1);
  assert.equal(report.counts.skipped, 1);
  const [col, id, data] = writes[0];
  assert.equal(col, 'audit'); assert.equal(id, 'wa_x1');
  assert.equal(data.via, 'golda'); assert.equal(data.actor, 'golda'); assert.equal(data.sender, 'יובל'); assert.equal(data.onBehalfOf, '');
  assert.deepEqual(data.fields, ['dob']);
});

test('005 moves the legacy numbers onto the users, owner gets WhatsApp as a channel', async () => {
  const store = memoryStore({ app_users: {
    'lou.korek@gmail.com': { email: 'lou.korek@gmail.com', name: 'לו', role: 'admin' },
    'yuval@x.com': { email: 'yuval@x.com', name: 'יובל', role: 'manager', whatsapp: '972520000002' },
    'dana@x.com': { email: 'dana@x.com', name: 'דנה', role: 'viewer', channels: ['email'] },
  } });
  const { report, writes } = await numbers.plan(store, '972500000001,972510000010:יובל,972530000003:דנה,972540000004:אורח');
  assert.equal(report.counts.unmatched, 1);
  const lou = writes.find((w) => w[1] === 'lou.korek@gmail.com')[2];
  assert.equal(lou.whatsapp, '972500000001'); assert.deepEqual(lou.channels, ['email', 'whatsapp']); assert.equal(lou.briefingHour, 7);
  assert.ok(!writes.some((w) => w[1] === 'yuval@x.com'), 'a saved number is kept');
  const dana = writes.find((w) => w[1] === 'dana@x.com')[2];
  assert.equal(dana.whatsapp, '972530000003'); assert.equal(dana.channels, undefined);
});

test('several deletions are armed together and confirmed with one yes, never in the same turn', () => {
  let pending = normalizePending({ pendingDelete: { collection: 'matches', id: 'old', armedInTurn: 1 } });
  assert.equal(pending.length, 1, 'the old single pending delete still counts');
  pending = armDeletes(pending, [{ collection: 'matches', id: 'a' }, { collection: 'tasks', id: 'b' }], 2);
  pending = armDeletes(pending, [{ collection: 'matches', id: 'a' }], 2);
  assert.equal(pending.length, 3, 'arming twice does not duplicate');
  assert.deepEqual(armedFor(pending, [], 2).map((p) => p.id), ['old'], 'the yes must come in a later turn');
  assert.deepEqual(armedFor(pending, [], 3).map((p) => p.id), ['old', 'a', 'b'], 'one confirmed call takes everything armed');
  assert.deepEqual(armedFor(pending, [{ collection: 'tasks', id: 'b' }], 3).map((p) => p.id), ['b']);
  assert.deepEqual(normalizePending({}), []);
});

test('a no cancels armed deletions, and an unanswered one expires after a day', () => {
  const now = 1_800_000_000_000;
  let pending = armDeletes([], [{ collection: 'players', id: 'charles', label: 'Charles' }, { collection: 'tasks', id: 't' }], 4, now);
  assert.equal(pending[0].label, 'Charles');
  assert.match(pendingNote(pending), /Charles \(players\/charles\).*cancel=true/);
  assert.equal(pendingNote([]), '');
  const some = cancelDeletes(pending, [{ collection: 'tasks', id: 't' }]);
  assert.deepEqual(some.kept.map((p) => p.id), ['charles']);
  assert.deepEqual(some.cancelled.map((p) => p.id), ['t']);
  const all = cancelDeletes(pending, []);
  assert.deepEqual(all.kept, [], 'cancel with no items drops everything armed');
  assert.equal(all.cancelled.length, 2);
  assert.equal(normalizePending({ pendingDeletes: pending }, now + 23 * 3600e3).length, 2);
  assert.equal(normalizePending({ pendingDeletes: pending }, now + 25 * 3600e3).length, 0, 'a day later it has expired');
  const legacy = normalizePending({ pendingDeletes: [{ collection: 'players', id: 'x', armedInTurn: 1 }] }, now);
  assert.equal(legacy[0].armedAt, now, 'one saved before armedAt counts from now');
});

test('the delete tool offers cancel, and the prompt says to use it after a no', () => {
  const del = TOOLS.find((t) => t.name === 'delete');
  assert.equal(del.input_schema.properties.cancel.type, 'boolean');
  assert.match(del.description, /cancel=true/);
});
