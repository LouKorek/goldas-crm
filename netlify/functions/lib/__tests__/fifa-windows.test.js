// Transfer windows as sourced claims (FIFA wave, package B): FIFA's CSV, the
// seed, manual claims, the weekly check and Golda's two tools.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore, recorder } = require('./fake-firestore.js');
stubFirestore();

const fw = require('../fifa-windows.js');
const tw = require('../transfer-windows.js');
const { DISCLAIMER } = require('../regulations.js');
const { periodStatus } = require('@goldas/domain');

// The header and rows exactly as in FIFA's CSV of 2026-12-02 (';' between fields).
const HEADER = 'Member associations;Category;Season;Season Start;Season end;Registration period 1 start;Registration period 1 end;Registration period 2 start;Registration period 2 end';
const CSV = [
  HEADER,
  'Israel;Women\'s professional;2026/2027;2026-07-01;2027-06-30;2026-06-29;2026-09-16;2027-01-11;2027-02-10',
  'Israel;Men\'s professional;2026/2027;2026-07-01;2027-06-30;2026-06-29;2026-09-16;2027-01-11;2027-02-10',
  'Israel;Amateur;2026/2027;2026-07-01;2027-06-30;2026-07-01;2027-01-24;2027-01-25;2027-03-01',
  'England;Amateur;2026/2027;2026-07-01;2027-06-30;2026-07-01;2027-06-30;;',
  'Türkiye;Men\'s professional;2026/2027;2026-07-01;2027-06-30;2026-06-22;2026-09-04;2027-01-01;2027-02-05',
].join('\r\n');
const NOW = new Date('2026-12-02T09:00:00Z');

test('FIFA\'s CSV: the real header, both periods, an empty second period, BOM and CRLF', () => {
  const { rows, skipped } = fw.parseFifaCsv(`﻿${CSV}`);
  assert.equal(rows.length, 5);
  assert.deepEqual(skipped, []);
  const men = rows.find((r) => r.name === 'Israel' && r.category === 'men');
  assert.deepEqual(men.periods, [{ opens: '2026-06-29', closes: '2026-09-16' }, { opens: '2027-01-11', closes: '2027-02-10' }]);
  assert.equal(men.season, '2026/2027');
  assert.equal(rows.find((r) => r.name === 'England').periods.length, 1);
});

test('a file whose header is not FIFA\'s is refused; unreadable rows are listed, not guessed', () => {
  assert.throws(() => fw.parseFifaCsv('Association,From,To\nIsrael,2027-01-11,2027-02-10'), /missing column/);
  assert.throws(() => fw.parseFifaCsv(''), /empty/);
  const { rows, skipped } = fw.parseFifaCsv([HEADER, 'Israel;Youth;2026;;;2027-01-01;2027-02-01;;', 'Israel;Amateur;2026;;;2027-02-01;2027-01-01;;'].join('\n'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].periods.length, 0);
  assert.equal(skipped.length, 2);
});

test('applying the CSV: FIFA codes from the directory, a repeat confirms, a change is added beside the old claim', () => {
  const { rows } = fw.parseFifaCsv(CSV);
  const first = fw.applyCsv([], rows, { readOn: '2026-12-02' });
  const isr = first.associations.find((a) => a.code === 'ISR');
  assert.ok(isr);
  assert.equal(first.associations.find((a) => a.name === 'Türkiye').code, 'TUR');
  assert.ok(first.associations.find((a) => a.code === 'TUR').countries.includes('Turkey'));
  assert.equal(isr.periods.filter((p) => p.category === 'men').length, 2);
  assert.equal(first.diff.added.length, 9);
  assert.deepEqual(first.diff.unknown, []);

  const again = fw.applyCsv(first.associations, rows, { readOn: '2027-01-02' });
  assert.equal(again.diff.added.length + again.diff.changed.length, 0);
  assert.equal(again.diff.confirmed, 9);
  const w = again.associations.find((a) => a.code === 'ISR').periods.find((p) => p.id === 'men-2027-01');
  assert.equal(w.claims.length, 1);
  assert.equal(w.claims[0].readOn, '2027-01-02');
  assert.equal(w.claims[0].firstReadOn, '2026-12-02');

  const moved = fw.parseFifaCsv([HEADER, 'Israel;Men\'s professional;2026/2027;2026-07-01;2027-06-30;2026-06-29;2026-09-16;2027-01-11;2027-02-12', 'New Land;Amateur;2026;2026-01-01;2026-12-31;2026-01-01;2026-12-31;;'].join('\n')).rows;
  const third = fw.applyCsv(first.associations, moved, { readOn: '2026-12-20' });
  assert.equal(third.diff.changed.length, 1);
  assert.deepEqual(third.diff.changed[0].was, { opens: '2027-01-11', closes: '2027-02-10' });
  assert.equal(third.associations.find((a) => a.code === 'ISR').periods.find((p) => p.id === 'men-2027-01').claims.length, 2);
  assert.deepEqual(third.diff.unknown, ['New Land']);
  assert.ok(third.associations.some((a) => a.code === 'NEW_LAND'));
});

test('the seed is FIFA\'s CSV of 2026-12-02 (190 associations) plus the unofficial claims; the plan\'s Israel example', async () => {
  const db = fakeDb();
  const all = await fw.loadWindows(db);
  assert.equal(all.length, 190);
  assert.equal(await fw.storeIsEmpty(db), true);
  const s = periodStatus(all, { country: 'Israel', category: 'men', today: '2026-12-02' });
  assert.equal(s.state, 'closed');
  assert.equal(s.daysToOpen, 40);
  assert.equal(s.effective.opens, '2027-01-11');
  assert.equal(s.effective.closes, '2027-02-10');
  assert.equal(s.effective.conflict, true);
  assert.deepEqual(s.countdown, { opens: '2027-01-11', closes: '2027-02-10' });
  // The old league table's hours ride on FIFA's dates when the closing day is the same.
  const eng = periodStatus(all, { association: 'ENG', category: 'men', today: '2027-01-20' });
  assert.equal(eng.state, 'open');
  assert.equal(eng.effective.closesAt, '23:00');
  assert.equal(eng.effective.conflict, false);
  // Three periods still to come where the sources disagree.
  assert.deepEqual(fw.conflictsIn(all, '2026-12-02').map((c) => c.code).sort(), ['ESP', 'ISR', 'ITA']);
});

test('preview then commit: nothing is written before the confirmation; the seed is written first', async () => {
  const db = fakeDb();
  const p = await fw.previewCsv(db, CSV, 'lou.korek@gmail.com', NOW);
  assert.equal(p.summary.rows, 5);
  assert.equal(p.summary.confirmed, 9);
  assert.equal(await fw.storeIsEmpty(db), true);
  assert.equal(db.read('fifa_window_imports', p.importId).state, 'pending');
  const c = await fw.commitCsv(db, p.importId, 'lou.korek@gmail.com', new Date('2026-12-09T09:00:00Z'));
  assert.equal(c.summary.confirmed, 9);
  assert.equal(db.all('fifa_windows').length, 190);
  const isr = db.read('fifa_windows', 'ISR');
  assert.equal(isr.periods.find((x) => x.id === 'men-2027-01').claims.find((x) => x.source === 'fifa_tool').readOn, '2026-12-09');
  assert.equal(db.read('fifa_window_imports', p.importId).state, 'done');
  await assert.rejects(fw.commitCsv(db, p.importId, 'x', NOW), /already done/);
  assert.ok(db.all('fifa_window_imports').some((x) => x.kind === 'seed'));
});

test('a manual claim needs its source; the IFA\'s own dates join the period, and an admin may resolve', async () => {
  const db = fakeDb();
  const ifa = { association: 'Israel', category: 'men', source: 'association', opens: '2027-01-10', closes: '2027-02-11', closesAt: '23:59', url: 'https://www.football.org.il/', document: 'IFA official publication no. 630' };
  await assert.rejects(fw.addClaim(db, { ...ifa, document: '' }, 'dani@x.com', NOW), /name of the publication/);
  await assert.rejects(fw.addClaim(db, { ...ifa, url: '' }, 'dani@x.com', NOW), /https link/);
  await assert.rejects(fw.addClaim(db, { ...ifa, opens: '10.01.2027' }, 'dani@x.com', NOW), /YYYY-MM-DD/);
  await assert.rejects(fw.addClaim(db, { ...ifa, source: 'fifa_tool', closesAt: '23:59' }, 'dani@x.com', NOW), /dates only/);
  await assert.rejects(fw.addClaim(db, { ...ifa, association: 'Narnia' }, 'dani@x.com', NOW), /no association/);
  const r = await fw.addClaim(db, ifa, 'dani@x.com', NOW);
  assert.equal(r.periodId, 'men-2027-01');
  assert.equal(r.effective.used.source, 'fifa_tool');
  assert.equal(r.effective.conflict, true);
  assert.equal(r.effective.claims.length, 3);
  const res = await fw.resolvePeriod(db, { association: 'ISR', periodId: 'men-2027-01', use: 'association', note: 'publication 630 read' }, 'lou.korek@gmail.com', NOW);
  assert.equal(res.effective.used.source, 'association');
  assert.equal(res.effective.closesAt, '23:59');
  assert.deepEqual(res.effective.countdown, { opens: '2027-01-10', closes: '2027-02-11' });
  await assert.rejects(fw.resolvePeriod(db, { association: 'ISR', periodId: 'men-2027-01', use: 'nothing' }, 'x', NOW), /source/);
  const kinds = (await fw.recentImports(db)).map((x) => x.kind);
  assert.ok(kinds.includes('claim') && kinds.includes('resolve'));
});

const people = [{ id: 'lou.korek@gmail.com', email: 'lou.korek@gmail.com', role: 'admin', whatsapp: '972501111111', channels: ['whatsapp'] },
  { id: 'dani@x.com', email: 'dani@x.com', role: 'manager', whatsapp: '972502222222', channels: ['whatsapp'] }];

test('the weekly check: conflicts, stale FIFA dates for associations with open deals, one update to the admins, once', async () => {
  const db = fakeDb({
    clubs: { c1: { name: 'Hapoel Test', country: 'Israel' } },
    deals: { d1: { playerName: 'Noam Levi', clubId: 'c1', clubName: 'Hapoel Test', stage: 'Negotiation' } },
  });
  const notes = [];
  const job = { note: (s) => notes.push(s) };
  const { out, send } = recorder();
  // 2027-01-05: FIFA's Israeli dates were read 34 days ago and the window opens in 6 days.
  const now = new Date('2027-01-05T04:00:00Z');
  const r = await fw.runWindowsCheck(db, now, job, { send, users: people });
  const keys = db.all('fifa_findings').map((f) => f.key);
  assert.ok(keys.some((k) => k.startsWith('windows:ISR:men-2027-01:stale:2026-12-02')));
  assert.ok(keys.some((k) => k.startsWith('windows:ISR:men-2027-01:conflict')));
  assert.ok(keys.some((k) => k.startsWith('windows:ESP:men-2027-01:conflict')));
  assert.equal(r.inPlay, 1);
  assert.equal(out.length, 1);
  assert.equal(out[0].to, 'lou.korek@gmail.com');
  assert.equal(out[0].kind, 'update');
  assert.match(out[0].body, /1 עסקאות פתוחות/);
  assert.ok(notes.every((n) => !/972/.test(n)));
  const again = await fw.runWindowsCheck(db, now, job, { send, users: people });
  assert.equal(again.findings, 0);
  assert.equal(out.length, 1);
});

test('Golda: transfer_windows answers from the store with every claim and the closing line', async () => {
  const db = fakeDb({ clubs: { c1: { name: 'Hapoel Test', country: 'Israel' } }, deals: { d1: { clubId: 'c1', clubName: 'Hapoel Test', stage: 'Negotiation' } } });
  const a = await tw.transferWindowsAnswer(db, { association: 'Israel' }, NOW);
  assert.equal(a.state, 'closed');
  assert.equal(a.daysToOpen, 40);
  assert.equal(a.conflict, true);
  assert.equal(a.shownFrom, 'fifa_tool');
  assert.deepEqual(a.claims.map((c) => c.source), ['fifa_tool', 'unofficial']);
  assert.equal(a.disclaimer, DISCLAIMER);
  assert.match(a.rule, /disclaimer/);
  assert.equal(a.sources[0].status, 'verified');
  const viaDeal = await tw.transferWindowsAnswer(db, { dealId: 'd1' }, NOW);
  assert.equal(viaDeal.association.code, 'ISR');
  const none = await tw.transferWindowsAnswer(db, { country: 'Narnia' }, NOW);
  assert.equal(none.state, 'unknown');
  const overview = await tw.transferWindowsAnswer(db, {}, new Date('2026-12-20T08:00:00Z'));
  assert.ok(overview.opening.some((w) => w.code === 'ISR' && w.daysToOpen === 22));
  assert.ok(overview.opening.some((w) => w.code === 'ENG' && w.closesAt === '23:00'));
});

test('Golda: transfer_windows_set adds a claim for an editor; the CSV and resolving are for admins', async () => {
  const db = fakeDb();
  const can = (role, action) => (action === 'manage_settings' ? role === 'admin' : role !== 'viewer');
  const mgr = fw.tools({ db, identity: { email: 'dani@x.com' }, role: 'manager', can, state: {} });
  await assert.rejects(mgr.transfer_windows_set({ action: 'import_preview', csvText: CSV }), /only an admin/);
  const saved = await mgr.transfer_windows_set({ association: 'ISR', category: 'men', source: 'unofficial', opens: '2027-01-10', closes: '2027-02-11', note: 'sport5.co.il' });
  assert.equal(saved.saved, true);
  assert.equal(saved.disclaimer, DISCLAIMER);
  const admin = fw.tools({ db, identity: { email: 'lou.korek@gmail.com' }, role: 'admin', can, state: {}, media: { mimeType: 'text/csv', filename: 'transfer windows.csv', buffer: Buffer.from(CSV) } });
  const p = await admin.transfer_windows_set({ action: 'import_preview' });
  assert.equal(p.summary.rows, 5);
  const c = await admin.transfer_windows_set({ action: 'import_confirm', importId: p.importId });
  assert.equal(c.summary.confirmed, 9);
  assert.match(fw.section('admin'), /transfer_windows_set/);
});

test('the briefing\'s marks read the store: 14 days before Israel\'s cautious closing day', async () => {
  const db = fakeDb();
  const { rows, meta } = await tw.loadWindowRows(db, { deals: [], players: [] });
  assert.ok(rows.some((r) => r.code === 'ISR' && r.closes === '2027-02-10' && r.conflict));
  const marks = tw.windowMarks(new Date('2027-01-27T08:00:00Z'), rows);
  assert.ok(marks.some((m) => m.kind === 'closes' && m.days === 14 && m.leagues.includes('Israel')));
  const st = tw.windowStatus(new Date('2026-12-20T08:00:00Z'), rows, meta);
  assert.match(st.source, /FIFA transfer windows page/);
});

test('WhatsApp: the file sent with the message reaches the CSV import, and transfer_windows answers from the store', async () => {
  const { createTools } = require('../wa-agent.js');
  const db = fakeDb();
  const admin = { firestore: { FieldValue: { serverTimestamp: () => new Date(), arrayUnion: (...a) => a, delete: () => undefined, increment: (n) => n } } };
  const media = { mimeType: 'text/csv', filename: 'transfer windows.csv', buffer: Buffer.from(CSV) };
  const tools = createTools({ db, admin, identity: { email: 'lou.korek@gmail.com', name: 'לו', role: 'admin' }, media, session: {}, assistantName: 'גולדה', channel: 'whatsapp' });
  const parse = (r) => (typeof r === 'string' ? JSON.parse(r) : r.output ? JSON.parse(r.output) : r);
  const p = parse(await tools.run('transfer_windows_set', { action: 'import_preview' }));
  assert.equal(p.summary.rows, 5);
  const a = parse(await tools.run('transfer_windows', { association: 'Israel' }));
  assert.equal(a.association.code, 'ISR');
  assert.equal(a.disclaimer, DISCLAIMER);
});

test('the window message names the deals of a closing association with open checklist items', async () => {
  const db = fakeDb({
    clubs: { c1: { name: 'Hapoel Test', country: 'Israel' } },
    players: { p1: { name: 'Noam Levi', stage: 'represented', dob: '2000-01-01' } },
    deals: { d1: { playerId: 'p1', playerName: 'Noam Levi', clubId: 'c1', clubName: 'Hapoel Test', stage: 'Negotiation', transferChecklist: { moveType: 'permanent', association: 'ISR' } } },
  });
  const data = { deals: db.all('deals'), players: db.all('players') };
  const { rows } = await tw.loadWindowRows(db, data);
  const marks = tw.windowMarks(new Date('2027-01-27T08:00:00Z'), rows);
  const isr = marks.find((m) => m.kind === 'closes' && m.codes.includes('ISR'));
  assert.ok(isr);
  const dealsOf = await tw.checklistDealsOf(db, data, '2027-01-27');
  const msg = tw.buildWindowMessage('לו', [isr], dealsOf);
  assert.match(msg, /נסגר בעוד 14 ימים/);
  assert.match(msg, /Noam Levi → Hapoel Test: \d+ פריטים פתוחים מתוך \d+ ברשימת ההעברה/);
  assert.match(msg, /d1/);
  assert.doesNotMatch(tw.buildWindowMessage('לו', [isr]), /Noam Levi/, 'without the deals: the old message');
  // An opening mark one day ahead reads "tomorrow", not "in 1 days".
  assert.match(tw.buildWindowMessage('לו', [{ kind: 'opens', days: 1, leagues: ['X'], codes: [] }]), /נפתח מחר/);
});

test('the briefing reads the windows store once a day: the cache of the day, dropped when the store is saved or the clubs in play change', async () => {
  const db = fakeDb();
  const data = { deals: [], players: [] };
  const first = await tw.windowRowsForDay(db, data, '2027-01-27');
  assert.equal(first.cached, false);
  const again = await tw.windowRowsForDay(db, data, '2027-01-27');
  assert.equal(again.cached, true);
  assert.deepEqual(again.rows, first.rows);
  assert.equal((await tw.windowRowsForDay(db, data, '2027-01-28')).cached, false, 'a new day reads again');
  assert.equal((await tw.windowRowsForDay(db, { deals: [{ id: 'd9', clubId: 'c9', stage: 'Negotiation' }], players: [] }, '2027-01-28')).cached, false, 'a new club in play reads again');
  const mgr = fw.tools({ db, identity: { email: 'dani@x.com' }, role: 'manager', can: () => true, state: {} });
  await tw.windowRowsForDay(db, data, '2027-01-28');
  await mgr.transfer_windows_set({ association: 'ISR', category: 'men', source: 'unofficial', opens: '2027-01-10', closes: '2027-02-12', note: 'sport5.co.il' });
  const after = await tw.windowRowsForDay(db, data, '2027-01-28');
  assert.equal(after.cached, false, 'a saved claim drops the cache');
});
