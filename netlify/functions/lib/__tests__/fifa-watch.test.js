// The weekly watch of FIFA's index pages (lib/fifa-watch.js): what a page
// lists, the first run as a baseline, a new edition, a new circular and a
// removed document as findings, the one message to the admins, pages that
// cannot be read, in-force editions, the June reminder, and running twice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');

let db = null;
stubFirestore(() => db);

const watch = require('../fifa-watch.js');
const { listFindings } = require('../fifa-findings.js');

const SRC = [{ id: 'help-centre', name: 'Help Centre', url: 'https://support.fifatms.com/en/support/solutions/7000019224' }];
const page = (links) => `<html><body><ul>${links.map(([href, text, extra = '']) => `<li><a href="${href}">${text}</a> ${extra}</li>`).join('')}</ul><a href="/about">About FIFA</a></body></html>`;
const BASE_LINKS = [
  ['https://digitalhub.fifa.com/m/aaa/rstp-july-2025.pdf', 'Regulations on the Status and Transfer of Players – July 2025 edition'],
  ['https://digitalhub.fifa.com/m/bbb/circular-1970.pdf', 'Circular no. 1970 – Amendments to the RSTP', 'Published 01.09.2026'],
];
const seed = () => fakeDb({
  app_users: {
    'admin@x.com': { role: 'admin', whatsapp: '972500000001', channels: ['whatsapp'] },
    'mgr@x.com': { role: 'manager', whatsapp: '972500000002', channels: ['whatsapp'] },
    'quiet@x.com': { role: 'admin', whatsapp: '', channels: ['whatsapp'] },
  },
  players: { p1: { name: 'נועם', dob: '2008-03-01', nationalities: ['Israel'] } },
  deals: { d1: { playerId: 'p1', clubName: 'FC Köln', leagueCountry: 'Germany', stage: 'Negotiation' } },
});
const notes = () => { const list = []; return { list, note: (s) => list.push(s) }; };
const sender = () => { const out = []; return { out, send: async (u, body) => { out.push({ to: u.phone, body }); return { state: 'sent' }; } }; };

test('an index page: links to documents with their date and circular number', () => {
  const items = watch.parseList(page([...BASE_LINKS, ['/en/support/solutions/articles/1', 'Guide to the minor application process', '3 February 2026']]), SRC[0].url);
  assert.equal(items.length, 3);
  const c = items.find((x) => x.circularNo === 1970);
  assert.equal(c.day, '2026-09-01');
  assert.equal(items[0].edition, 'July 2025');
  assert.ok(items[2].url.startsWith('https://support.fifatms.com/en/support/solutions/articles/1'));
  assert.equal(items[2].day, '2026-02-03');
  assert.ok(!items.some((x) => /about/i.test(x.url)), 'a link that names no document is left out');
  assert.equal(watch.dayIn('in force from 1 January 2027'), '2027-01-01');
  assert.equal(watch.dayIn('nothing here'), '');
});

test('the first run records what is listed and reports nothing', async () => {
  db = seed();
  const s = sender();
  const job = notes();
  const r = await watch.runWatch(db, new Date('2026-11-10T08:00:00Z'), job, { fetchPage: async () => page(BASE_LINKS), send: s.send, sources: SRC });
  assert.equal(r.findings, 0);
  assert.equal(s.out.length, 0);
  assert.deepEqual(r.sources, [{ id: 'help-centre', ok: true, listed: 2, note: 'baseline' }]);
  const doc = db.read('fifa_watch', 'help-centre');
  assert.equal(doc.items.length, 2);
  assert.equal(doc.lastOk, true);
  assert.ok(job.list.some((x) => /first run/.test(x)));
});

test('a new edition, a new circular and a removed document: findings and one message to the admins', async () => {
  db = seed();
  const s = sender();
  const fetchFirst = async () => page(BASE_LINKS);
  await watch.runWatch(db, new Date('2026-11-10T08:00:00Z'), null, { fetchPage: fetchFirst, send: s.send, sources: SRC });
  const next = [
    BASE_LINKS[0],
    ['https://digitalhub.fifa.com/m/ccc/fifa-football-agent-regulations-march-2027.pdf', 'FIFA Football Agent Regulations – March 2027 edition'],
    ['https://digitalhub.fifa.com/m/ddd/circular-1990.pdf', 'Circular no. 1990 – Registration periods', '12.11.2026'],
  ];
  const r = await watch.runWatch(db, new Date('2026-11-17T08:00:00Z'), null, { fetchPage: async () => page(next), send: s.send, sources: SRC });
  assert.equal(r.findings, 3);
  const found = await listFindings(db, { state: 'open', source: 'fifa-watch' });
  const titles = found.map((f) => f.title).sort();
  assert.ok(titles.some((t) => t.startsWith('New edition: FIFA Football Agent Regulations')), titles.join(' | '));
  assert.ok(titles.some((t) => t.startsWith('New on FIFA\'s list: Circular no. 1990')));
  assert.ok(titles.some((t) => t.startsWith('Removed from FIFA\'s list: Circular no. 1970')));
  const edition = found.find((f) => f.title.startsWith('New edition'));
  assert.match(edition.detail, /Football Agent Regulations, January 2025/);
  // Only the admin with a WhatsApp number gets it, once.
  assert.deepEqual(s.out.map((m) => m.to), ['972500000001']);
  const body = s.out[0].body;
  assert.match(body, /ספריית FIFA: 3 שינויים השבוע/);
  assert.match(body, /מהדורה חדשה: FIFA Football Agent Regulations/);
  assert.match(body, /חוזר חדש: Circular no\. 1990/);
  assert.match(body, /נוגע ל: 1 עסקאות פתוחות \(נועם\)/);
  assert.match(body, /עוד לא קראתי/);

  // The same lists again: nothing new, nothing sent.
  const again = await watch.runWatch(db, new Date('2026-11-24T08:00:00Z'), null, { fetchPage: async () => page(next), send: s.send, sources: SRC });
  assert.equal(again.findings, 0);
  assert.equal(s.out.length, 1);
});

test('a link to a PDF the library already holds is not reported as new', async () => {
  db = seed();
  const s = sender();
  await watch.runWatch(db, new Date('2026-11-10T08:00:00Z'), null, { fetchPage: async () => page(BASE_LINKS), send: s.send, sources: SRC });
  const lib = require('../fifa-library.js');
  const known = lib.SEED.find((x) => x.pdfUrl);
  const r = await watch.runWatch(db, new Date('2026-11-17T08:00:00Z'), null, { fetchPage: async () => page([...BASE_LINKS, [known.pdfUrl, known.title]]), send: s.send, sources: SRC });
  assert.equal(r.findings, 0);
});

test('a page that cannot be read or lists nothing changes nothing and is noted', async () => {
  db = seed();
  const s = sender();
  await watch.runWatch(db, new Date('2026-11-10T08:00:00Z'), null, { fetchPage: async () => page(BASE_LINKS), send: s.send, sources: SRC });
  const job = notes();
  const r = await watch.runWatch(db, new Date('2026-11-17T08:00:00Z'), job, { fetchPage: async () => null, send: s.send, sources: SRC });
  assert.deepEqual(r.sources, [{ id: 'help-centre', ok: false, listed: 0, note: 'unreadable' }]);
  assert.equal(r.findings, 0, 'an unreadable page is not "everything was removed"');
  const doc = db.read('fifa_watch', 'help-centre');
  assert.equal(doc.items.length, 2, 'what was listed before is kept');
  assert.equal(doc.lastOk, false);
  assert.ok(job.list.some((x) => /could not read/.test(x)));
  const empty = await watch.runWatch(db, new Date('2026-11-18T08:00:00Z'), null, { fetchPage: async () => '<html><body>Maintenance</body></html>', send: s.send, sources: SRC });
  assert.equal(empty.sources[0].note, 'empty');
  assert.equal(s.out.length, 0);
});

test('an edition whose in-force day has come, and the June reminder about the Statutes', async () => {
  db = seed();
  const s = sender();
  const r = await watch.runWatch(db, new Date('2027-01-05T08:00:00Z'), null, { fetchPage: async () => null, send: s.send, sources: SRC });
  const found = await listFindings(db, { state: 'open', source: 'fifa-watch' });
  assert.ok(found.some((f) => /^Now in force: Regulations on the Status and Transfer of Players, January 2027/.test(f.title)), found.map((f) => f.title).join(' | '));
  assert.ok(r.findings >= 1);
  assert.match(s.out[0].body, /נכנס לתוקף/);
  // Two weeks later it is not reported again.
  const later = await watch.runWatch(db, new Date('2027-01-08T08:00:00Z'), null, { fetchPage: async () => null, send: s.send, sources: SRC });
  assert.equal(later.findings, 0);

  db = seed();
  const june = await watch.runWatch(db, new Date('2027-06-07T08:00:00Z'), null, { fetchPage: async () => null, send: s.send, sources: SRC });
  assert.equal(june.findings, 1);
  const [reminder] = await listFindings(db, { state: 'open', source: 'fifa-watch' });
  assert.equal(reminder.title, 'Check for a new edition of the FIFA Statutes');
  const twice = await watch.runWatch(db, new Date('2027-06-14T08:00:00Z'), null, { fetchPage: async () => null, send: s.send, sources: SRC });
  assert.equal(twice.findings, 0, 'once a year');
});

test('the message, one change', () => {
  const body = watch.messageOf([{ he: 'חוזר חדש: Circular no. 2001, X', url: 'https://digitalhub.fifa.com/x.pdf', touches: [{ kind: 'screen', path: '/fifa/windows' }], unread: true }]);
  assert.match(body, /שינוי אחד/);
  assert.match(body, /1\. חוזר חדש: Circular no\. 2001, X https:\/\/digitalhub\.fifa\.com\/x\.pdf/);
  assert.match(body, /נוגע ל: חלונות ההעברות/);
  assert.match(watch.USER_AGENT, /no PDF downloads/);
});
