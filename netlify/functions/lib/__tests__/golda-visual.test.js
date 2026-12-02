// Visual answers (lib/golda-visual.js): the week board and the agenda of games
// and trainings, the table, how they read right to left, how a busy range is
// cut into pictures, who may ask for one, and the rule in Golda's prompt.
const test = require('node:test');
const assert = require('node:assert/strict');
const jpeg = require('jpeg-js');
const v = require('../golda-visual.js');
const { fakeDb } = require('./fake-firestore.js');
const { toolsFor, systemPrompt } = require('../wa-agent.js');
const gp = require('../golda-player.js');
const { roughMeasure } = require('../youtube-thumb.js');

// Wednesday 2 December 2026, Israel time; its week is Sunday 29.11 to Saturday 5.12.
const NOW = new Date('2026-12-02T10:00:00Z');
const TODAY = '2026-12-02';
const PLAYERS = {
  p1: { fullName: 'Noam Barzilai', currentClub: 'Maccabi Netanya', stage: 'represented' },
  p2: { fullName: 'Yair Shemesh', currentClub: 'Ironi Karmiel', stage: 'represented' },
  p3: { fullName: 'Gone Player', currentClub: 'X', deletedAt: 1 },
};
const rows = (o) => Object.entries(o).map(([id, x]) => ({ id, ...x }));
const DATA = {
  players: rows(PLAYERS),
  matches: rows({
    m1: { date: '2026-12-05', time: '19:30', homeTeam: 'Maccabi Netanya', awayTeam: 'Hapoel Tel Aviv', stadiumName: 'Netanya Stadium', linkedPlayers: ['p1'] },
    m2: { date: '2026-12-04', time: '14:00', homeTeam: 'Hapoel Haifa', awayTeam: 'Ironi Karmiel', linkedPlayers: ['p2'] },
    m3: { date: '2026-12-06', time: '20:00', homeTeam: 'Maccabi Netanya', awayTeam: 'Beitar', linkedPlayers: ['p1'] },       // next week
    m4: { date: '2026-12-03', homeTeam: 'A', awayTeam: 'B', linkedPlayers: ['p1'], deletedAt: 5 },                             // in the bin
  }),
  trainings: rows({
    // Sunday, Tuesday, Thursday; Tuesday's cancelled, Thursday's moved to Friday 09:00.
    t1: { title: 'אימון קבוצה', time: '17:30', place: 'נתניה', linkedPlayers: ['p1'], rule: { freq: 'weekly', byWeekday: [0, 2, 4], start: '2026-09-01' },
      exceptions: [{ date: '2026-12-01', cancelled: true }, { date: '2026-12-03', date2: '2026-12-04', time: '09:00' }] },
    t2: { title: 'כושר', time: '08:00', linkedPlayers: ['p2'], date: '2026-12-02' },
  }),
};

// ── dates ───────────────────────────────────────────────────────────────────

test('weeks start on Sunday (Israel); this week, next week, and a checked range', () => {
  assert.deepEqual(v.weekOf(TODAY), { from: '2026-11-29', to: '2026-12-05' });
  assert.deepEqual(v.weekOf('2026-11-29'), { from: '2026-11-29', to: '2026-12-05' });
  assert.deepEqual(v.weekOf('2026-12-05'), { from: '2026-11-29', to: '2026-12-05' });
  assert.deepEqual(v.rangeOf({ week: 'next' }, TODAY), { from: '2026-12-06', to: '2026-12-12' });
  assert.deepEqual(v.rangeOf({ from: '2026-12-01', until: '2026-12-10' }, TODAY), { from: '2026-12-01', to: '2026-12-10' });
  assert.throws(() => v.rangeOf({ from: '2026-12-10', until: '2026-12-01' }, TODAY), /before/);
  assert.throws(() => v.rangeOf({ from: '2026-12-01', until: '2027-02-01' }, TODAY), /at most 31 days/);
  assert.throws(() => v.rangeOf({ from: '1.12.2026' }, TODAY), /YYYY-MM-DD/);
  assert.equal(v.rangeText('2026-11-29', '2026-12-05', 'he'), '29 בנובמבר – 5 בדצמבר 2026');
  assert.equal(v.rangeText('2026-12-06', '2026-12-12', 'en'), '6–12 Dec 2026');
});

// ── the data: the Calendar's rules ──────────────────────────────────────────

test('a player\'s week: his games and the trainings his rule makes, cancelled left out, moved on its new day, nothing from the bin', () => {
  const items = v.scheduleItems(DATA, { from: '2026-11-29', to: '2026-12-05', playerIds: ['p1'] });
  assert.deepEqual(items.map((i) => [i.date, i.time, i.kind]), [
    ['2026-11-29', '17:30', 'training'],
    ['2026-12-04', '09:00', 'training'],
    ['2026-12-05', '19:30', 'game'],
  ]);
  const game = items[2];
  assert.equal(game.title, 'נגד Hapoel Tel Aviv');            // his club is at home: the opponent
  assert.deepEqual(game.details, ['בית', 'Netanya Stadium']);  // one player asked: no names on the items
  assert.deepEqual(game.names, []);
});

test('the whole agency: every player named; a club: its games and our players there', () => {
  const all = v.scheduleItems(DATA, { from: '2026-11-29', to: '2026-12-05' });
  assert.equal(all.length, 5);
  assert.deepEqual(all.find((i) => i.time === '14:00').names, ['Yair Shemesh']);
  assert.equal(all.find((i) => i.time === '14:00').title, 'נגד Hapoel Haifa');
  const club = v.scheduleItems(DATA, { from: '2026-11-29', to: '2026-12-05', club: 'Ironi Karmiel' });
  assert.deepEqual(club.map((i) => i.time), ['08:00', '14:00']);
  const games = v.scheduleItems(DATA, { from: '2026-11-29', to: '2026-12-05', what: 'games' });
  assert.ok(games.every((i) => i.kind === 'game'));
});

// ── direction ───────────────────────────────────────────────────────────────

/** The x of each <text> in an SVG piece, with its words. */
const texts = (svg) => [...svg.matchAll(/<text x="([\d.-]+)"[^>]*>([^<]*)<\/text>/g)].map((m) => ({ x: Number(m[1]), t: m[2] }));

test('a Hebrew board reads right to left: the day on the right, the time next to it, the words to its left; English is the mirror', () => {
  const items = v.scheduleItems(DATA, { from: '2026-11-29', to: '2026-12-05', playerIds: ['p1'] });
  const he = v.layoutSchedule({ items, from: '2026-11-29', to: '2026-12-05', today: TODAY, lang: 'he', who: 'Noam Barzilai' });
  const t = texts(he.pages[0].over.join(''));
  const day = t.find((x) => x.t === 'ראשון'), time = t.find((x) => x.t === '17:30'), title = t.find((x) => x.t === 'אימון קבוצה');
  assert.ok(day.x > time.x && time.x > title.x, 'day > time > title from the right');
  assert.ok(day.x > v.W / 2);
  const en = v.layoutSchedule({ items, from: '2026-11-29', to: '2026-12-05', today: TODAY, lang: 'en', who: 'Noam Barzilai' });
  const e = texts(en.pages[0].over.join(''));
  assert.ok(e.find((x) => x.t === 'Sunday').x < e.find((x) => x.t === '17:30').x);
});

test('pieces of a Hebrew line keep their order: an English name never swaps places with the Hebrew next to it', () => {
  const line = v.fitParts(['בית', 'Netanya Stadium', 'Noam Barzilai'], { size: 28, maxWidth: 900, measure: roughMeasure, weight: 400 });
  const words = line.runs.filter((r) => r.dir !== 'S' && r.dir !== 'N').map((r) => r.t);
  assert.deepEqual(words, ['בית', 'Netanya Stadium', 'Noam Barzilai']);   // reading order = placed right to left
  assert.equal(line.base, 'R');
  // a number inside a Hebrew line stays one left-to-right run
  const date = v.fitText('סיום חוזה 30.6.2027', { size: 30, maxWidth: 900, measure: roughMeasure });
  assert.ok(date.runs.some((r) => r.t === '30.6.2027' && r.dir === 'L'));
});

test('a text too long for its place shrinks, then ends with "…" on a word, never wider than its place', () => {
  const long = 'Alexandros Konstantinopoulos-Papadimitriou Junior of Somewhere';
  const l = v.fitText(long, { size: 32, min: 22, maxWidth: 300, measure: roughMeasure });
  assert.ok(l.width <= 300);
  assert.equal(l.size, 22);
  assert.ok(l.runs.some((r) => r.t === '…'));
  assert.ok(!l.runs.some((r) => /,\s*$/.test(String(r.t))));
  const short = v.fitText('Noam', { size: 32, maxWidth: 300, measure: roughMeasure });
  assert.equal(short.size, 32);
  assert.ok(!short.runs.some((r) => r.t === '…'));
});

// ── empty, busy, too busy ───────────────────────────────────────────────────

test('an empty week is still seven days, each said free, on one picture; an empty agenda has one line', () => {
  const r = v.layoutSchedule({ items: [], from: '2026-11-29', to: '2026-12-05', today: TODAY, lang: 'he' });
  assert.equal(r.pages.length, 1);
  assert.equal(r.board, true);
  const svg = r.pages[0].over.join('');
  assert.equal((svg.match(/יום פנוי/g) || []).length, 7);
  assert.match(svg, /היום/);                                  // today is still marked
  const agenda = v.layoutSchedule({ items: [], from: '2026-12-01', to: '2026-12-10', today: TODAY, lang: 'he' });
  assert.equal(agenda.board, false);
  assert.equal(agenda.pages.length, 1);
});

function busy(n, days = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ date: days[i % days.length], time: `${String(8 + (i % 12)).padStart(2, '0')}:00`, kind: i % 3 ? 'training' : 'game', title: `אימון ${i}`, details: ['מגרש', 'Noam Barzilai'], sub: 'מגרש · Noam Barzilai' });
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

test('a busy week is cut between days into pictures no taller than the limit, every item drawn once', () => {
  const items = busy(24);
  const r = v.layoutSchedule({ items, from: '2026-11-29', to: '2026-12-05', today: TODAY, lang: 'he' });
  assert.ok(r.pages.length >= 2 && r.pages.length <= v.MAX_PAGES);
  for (const p of r.pages) assert.ok(p.height <= v.MAX_H, `page of ${p.height}`);
  const all = r.pages.map((p) => p.over.join('')).join('');
  // a Hebrew title with a number is two runs: the word, then the number to its left
  for (let i = 0; i < 24; i++) assert.equal(all.split(new RegExp(`>אימון</text><text[^>]*>${i}</text>`)).length - 1, 1, `item ${i}`);
  assert.match(r.pages[0].over.join(''), /1\/\d/);           // "1/2" in the header
});

test('a day longer than a picture goes on in a block marked "cont."; past two pictures items go one line each; too many is refused', () => {
  const oneDay = busy(30, ['2026-12-02']);
  const r = v.layoutSchedule({ items: oneDay, from: '2026-12-02', to: '2026-12-02', today: TODAY, lang: 'he', compact: false });
  assert.ok(r.pages.length >= 2);
  assert.match(r.pages[1].over.join(''), /המשך/);
  const lots = v.layoutSchedule({ items: busy(60), from: '2026-11-29', to: '2026-12-05', today: TODAY, lang: 'he' });
  assert.equal(lots.compact, true);
  assert.ok(lots.pages.length <= v.MAX_PAGES);
  assert.throws(() => v.layoutSchedule({ items: busy(400), from: '2026-11-29', to: '2026-12-05', today: TODAY, lang: 'he' }), /too many items/);
});

// ── the table ───────────────────────────────────────────────────────────────

test('a table is checked: 2 to 6 columns, a title, at most 30 rows, short rows filled', () => {
  assert.throws(() => v.tableSpec({ title: 'x', columns: ['a'], rows: [['1']] }), /2 to 6 columns/);
  assert.throws(() => v.tableSpec({ columns: ['a', 'b'], rows: [['1', '2']] }), /title/);
  assert.throws(() => v.tableSpec({ title: 'x', columns: ['a', 'b'], rows: Array.from({ length: 31 }, () => ['1', '2']) }), /at most 30 rows/);
  assert.deepEqual(v.tableSpec({ title: 'x', columns: ['a', 'b', 'c'], rows: [['1']] }).rows, [['1', '', '']]);
});

test('a game result in a table says who won; a bare score next to a team is sent back to be reworded', () => {
  const t = (cell, col = 'הערה') => () => v.tableSpec({ title: 'x', columns: ['שחקן', col], rows: [['נועם', cell]] });
  assert.throws(t('נגד Hapoel 2-1'), /who won/);
  assert.throws(t('2:1', 'תוצאה'), /who won/);
  for (const ok of ['ניצחון 2-1 על Hapoel', 'הפסד 1-2 ל-Hapoel', 'Won 2-1 vs Hapoel', '30.6.2027', '18:30 נגד Hapoel', 'גילאי 16-18']) assert.doesNotThrow(t(ok), ok);
});

test('table: 15 rows a picture, the first column on the right in Hebrew, dates and numbers centred, widths fill the table', () => {
  const spec = v.tableSpec({ title: 'חוזים שמסתיימים ב-2027', columns: ['שחקן', 'מועדון', 'סיום חוזה'],
    rows: Array.from({ length: 20 }, (_, i) => [`Player ${i}`, 'Maccabi Netanya', `30.6.2027`]) });
  const r = v.layoutTable({ spec, today: TODAY, lang: 'he' });
  assert.equal(r.pages.length, 2);
  assert.deepEqual(r.numeric, [false, false, true]);
  assert.ok(Math.abs(r.widths.reduce((a, b) => a + b, 0) - (v.W - 112)) < 1);
  const t = texts(r.pages[0].over.join(''));
  assert.ok(t.find((x) => x.t === 'Player 0').x > t.find((x) => x.t === '30.6.2027').x, 'first column right of the last');
  assert.deepEqual(v.columnWidths([100, 1000, 100], 600), [100, 400, 100]);
});

// ── real pictures ───────────────────────────────────────────────────────────

test('the real pictures: JPEGs 1080 wide, no taller than the limit, well under WhatsApp\'s 5 MB', async () => {
  const items = v.scheduleItems(DATA, { from: '2026-11-29', to: '2026-12-05' });
  const s = await v.renderVisual({ kind: 'schedule', items, from: '2026-11-29', to: '2026-12-05', today: TODAY, who: 'כל הסוכנות' });
  const t = await v.renderVisual({ kind: 'table', spec: v.tableSpec({ title: 'השוואה', columns: ['', 'נועם', 'יאיר'], rows: [['גיל', '19', '21'], ['מועדון', 'Maccabi Netanya', 'Ironi Karmiel']] }), today: TODAY });
  for (const img of [...s.images, ...t.images]) {
    const d = jpeg.decode(img.bytes, { useTArray: true });
    assert.equal(d.width, 1080);
    assert.ok(d.height <= v.MAX_H && d.height >= 900);
    assert.ok(img.bytes.length < 4.5 * 1024 * 1024);
  }
});

// ── the tool ────────────────────────────────────────────────────────────────

const seed = () => ({
  players: PLAYERS,
  matches: Object.fromEntries(DATA.matches.map(({ id, ...x }) => [id, x])),
  trainings: Object.fromEntries(DATA.trainings.map(({ id, ...x }) => [id, x])),
});
const stubRender = () => { const calls = []; return { calls, render: async (a) => { calls.push(a); return { images: [{ bytes: Buffer.from('JPG'), width: 1080, height: 1200 }], layout: { board: true, counts: { games: 1, trainings: 2 } } }; } }; };

test('the tool reads the CRM itself and puts the picture in the answer\'s files, for the writer only', async () => {
  const state = { outFiles: [] };
  const r0 = stubRender();
  const { visual } = v.visualTools({ db: fakeDb(seed()), state, now: () => NOW, render: r0.render });
  const out = await visual({ kind: 'schedule', playerIds: ['p1'] });
  assert.equal(out.made, true);
  assert.deepEqual(out.range, { from: '2026-11-29', to: '2026-12-05' });
  assert.equal(out.who, 'Noam Barzilai');
  assert.equal(r0.calls[0].items.length, 3);
  assert.equal(state.outFiles.length, 1);
  assert.deepEqual([state.outFiles[0].graphic, state.outFiles[0].visual, state.outFiles[0].mimeType, state.outFiles[0].caption], [true, true, 'image/jpeg', undefined]);
  assert.ok(out.days.length && out.days[0].items[0].startsWith('17:30'));
  // nothing in the range: no picture, an answer in text
  const empty = await visual({ kind: 'schedule', playerIds: ['p2'], week: 'next' });
  assert.equal(empty.made, false);
  assert.equal(state.outFiles.length, 1);
  await assert.rejects(visual({ kind: 'schedule', playerIds: ['nobody'] }), /find them with search/);
  await assert.rejects(visual({ kind: 'schedule', playerIds: ['p3'] }), /find them with search/);   // in the recycle bin
});

test('a table goes as Golda passed it; an answer carries at most three files', async () => {
  const state = { outFiles: [{ filename: 'a.pdf' }, { filename: 'b.pdf' }] };
  const r0 = stubRender();
  const { visual } = v.visualTools({ db: fakeDb(seed()), state, now: () => NOW, render: r0.render });
  const out = await visual({ kind: 'table', title: 'חוזים', columns: ['שחקן', 'סיום'], rows: [['Noam Barzilai', '30.6.2027']] });
  assert.equal(out.made, true);
  assert.deepEqual(r0.calls[0].spec.rows, [['Noam Barzilai', '30.6.2027']]);
  await assert.rejects(visual({ kind: 'table', title: 'x', columns: ['a', 'b'], rows: [['1', '2']] }), /three files/);
  await assert.rejects(visual({ kind: 'chart' }), /kind must be/);
});

test('an Instagram graphic is not refused because of a visual picture in the same answer', async () => {
  const { instagramTools } = require('../golda-instagram.js');
  const state = { outFiles: [{ graphic: true, visual: true }, { graphic: true, visual: true }] };
  const t = instagramTools({ db: fakeDb({ players: { p1: { fullName: 'Noam Barzilai', currentClub: 'Maccabi Netanya' } } }), role: 'admin', state, now: () => NOW,
    render: async () => ({ bytes: Buffer.from('x'), width: 1080, height: 1350, texts: { kicker: '', name: '', details: [] }, photoUsed: false }) });
  const out = await t.instagram_graphic({ playerId: 'p1', kind: 'signing', photo: 'none' });
  assert.equal(out.made, true);
});

// ── who may, and the prompt ─────────────────────────────────────────────────

test('every role may ask for a picture, like the other reading tools; a player\'s own Golda has only my_week', () => {
  for (const role of ['admin', 'manager', 'viewer']) assert.ok(toolsFor(role).some((t) => t.name === 'visual'), role);
  assert.ok(toolsFor('viewer', 'app').some((t) => t.name === 'visual'));
  assert.deepEqual(gp.TOOLS.map((t) => t.name).sort(), ['my_cv', 'my_week', 'tell_agent']);
});

test('a player\'s week picture is drawn only from his own games and trainings, with nobody else\'s name', async () => {
  // This stand-in returns every row whatever is asked: the tool must still keep only his.
  const seedAll = {
    players: { p1: { fullName: 'Noam Barzilai', currentClub: 'Maccabi Netanya', stage: 'represented', goldaAccess: true } },
    matches: { m1: DATA.matches[0], mx: { date: '2026-12-03', time: '18:00', homeTeam: 'Other', awayTeam: 'Club', linkedPlayers: ['p2'] }, my: { date: '2026-12-03', time: '12:00', homeTeam: 'Maccabi Netanya', awayTeam: 'Bnei Sakhnin', linkedPlayers: ['p1', 'p2'] } },
    trainings: { t1: DATA.trainings[0], t2: DATA.trainings[1] },
  };
  const db = {
    collection: (name) => ({
      doc: (id) => ({ get: async () => ({ exists: !!seedAll[name]?.[id], id, data: () => seedAll[name][id] }) }),
      where: () => ({ get: async () => ({ docs: Object.entries(seedAll[name] || {}).map(([id, x]) => ({ id, data: () => x })) }) }),
      add: async () => ({ id: 'n1' }),
    }),
  };
  let call = 0;
  const client = { beta: { messages: { stream: () => ({ finalMessage: async () => {
    call++;
    if (call === 1) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'my_week', input: {} }] };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'הנה השבוע שלך.' }] };
  } }) } } };
  const seen = [];
  const render = async (a) => { seen.push(a); return { images: [{ bytes: Buffer.from('JPG'), width: 1080, height: 1200 }] }; };
  const admin = { firestore: { FieldValue: { serverTimestamp: () => 'TS' } } };
  const out = await gp.runPlayerAgent({ db, admin, identity: { role: 'player', playerId: 'p1', name: 'Noam Barzilai' }, text: 'מה יש לי השבוע?', client, now: NOW, render });
  assert.equal(out.files.length, 1);
  assert.equal(out.files[0].visual, true);
  const items = seen[0].items;
  assert.deepEqual(items.map((i) => i.time), ['17:30', '12:00', '09:00', '19:30']);
  assert.ok(items.every((i) => !i.names.length && !JSON.stringify(i).includes('Yair')));
  assert.ok(!items.some((i) => i.title.includes('Other')));
});

test('the prompt: pictures by her own judgement, a single fact stays text, "no pictures" is kept and remembered', () => {
  const p = systemPrompt('גולדה', { name: 'לו', role: 'admin', email: 'lou@x.com' });
  assert.match(p, /visual kind=schedule/);
  assert.match(p, /visual kind=table with exactly those values/);
  assert.match(p, /A single fact .* stays text only/);
  assert.match(p, /"בלי תמונות" \/ "רק טקסט"/);
  assert.match(p, /save it with remember \(shared=false\)/);
  assert.match(p, /only to the writer/);
  assert.doesNotMatch(p, /In this app chat it shows as an attachment/);
  assert.match(systemPrompt('גולדה', { name: 'לו', role: 'viewer' }, null, [], 'app'), /In this app chat it shows as an attachment/);
  const view = { profile: { name: 'Noam Barzilai' }, schedule: [], today: TODAY, sends: {} };
  assert.match(gp.systemPrompt(view, 'Noam'), /call my_week/);
});

test('a long cell goes on two lines broken after the score, not cut; a short one stays one line', () => {
  const txt = (l) => l.runs.map((r) => (r.dir === 'S' ? ' ' : r.t)).join('');
  const two = v.cellLines('הפסד 1-2 ל-Hapoel Tel Aviv', { maxWidth: 240, weight: 400 });
  assert.equal(two.length, 2);
  assert.ok(!two.some((l) => l.cut), 'nothing cut');
  assert.match(txt(two[0]), /הפסד 1-2$/);
  assert.equal(v.cellLines('30.6.2027', { maxWidth: 240, weight: 400 }).length, 1);
  assert.equal(v.cellLines('תיקו 1-1 מול מכבי חיפה', { maxWidth: 260, weight: 400, wrap: false }).length, 1);
});

test('Golda answers in the language the writer wrote in, buttons stay as written', () => {
  const p = systemPrompt('גולדה', { name: 'לו', role: 'admin', email: 'lou@x.com' });
  assert.match(p, /answer in the language the writer wrote their latest message in, whatever language it is/);
  assert.match(p, /one of the 25 the tools take \(he, en, ar, ru, uk, fr, es, pt, de, it, nl, ro, tr, el, am, pl, cs, sr, hr, hu, fa, hi, zh, ja, ko/);
  assert.match(p, /in any other language make it in English and say so in one short line/);
  assert.match(p, /in Hebrew, Arabic and Persian it reads right to left, so our goals stand on the right/);
  assert.match(p, /Button labels .* stay exactly as written/);
  assert.doesNotMatch(p, /always in Hebrew/);
});
