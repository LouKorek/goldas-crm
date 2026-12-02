// The FIFA library (lib/fifa-library.js and the fifa-library function): the
// first documents and their states by date, a PDF's text read page by page,
// adding a file, Golda's two tools, comparing editions, what a change
// touches (plan 7.5), and who may do what on the screen's server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');

let db = null;
stubFirestore(() => db);

const lib = require('../fifa-library.js');
const { DISCLAIMER } = require('../regulations.js');
const { addFinding } = require('../fifa-findings.js');
const fn = require('../../fifa-library.js');

const { jsPDF } = require('jspdf');
/** A small PDF with one line per entry, a page per array. */
const pdfOf = (pages, { compress = true } = {}) => {
  const doc = new jsPDF({ compress });
  pages.forEach((lines, i) => {
    if (i) doc.addPage();
    lines.forEach((l, k) => doc.text(l, 20, 20 + k * 10));
  });
  return Buffer.from(doc.output('arraybuffer'));
};
const ART20 = 'Training compensation shall be paid to a player\'s training club(s).';
const RSTP_PAGES = [
  ['Regulations on the Status and Transfer of Players', '20. Training compensation', ART20],
  ['21. Solidarity mechanism', 'Any club that has contributed to his education and training shall receive a proportion.'],
  ['22. Competence of FIFA', 'Without prejudice to the right of any player or club to seek redress.'],
];
/** Stores a file the way the browser's uploadFile does. */
async function storeFile(store, fileId, buffer, type = 'application/pdf') {
  const dataUrl = `data:${type};base64,${buffer.toString('base64')}`;
  const size = 600000;
  const parts = [];
  for (let i = 0; i < dataUrl.length; i += size) parts.push(dataUrl.slice(i, i + size));
  await Promise.all(parts.map((data, i) => store.collection('files').doc(fileId).collection('chunks').doc(String(i)).set({ data })));
  await store.collection('files').doc(fileId).set({ name: `${fileId}.pdf`, type, size: buffer.length, parts: parts.length });
  return { fileId, name: `${fileId}.pdf`, size: buffer.length, type };
}
const NOW = new Date('2026-12-02T08:00:00Z');

test('the text of a PDF, page by page, compressed or not; what is not a PDF answers null', () => {
  for (const compress of [true, false]) {
    const r = lib.pdfText(pdfOf(RSTP_PAGES, { compress }));
    assert.equal(r.pages.length, 3);
    assert.match(r.pages[0], /20\. Training compensation\nTraining compensation shall be paid/);
    assert.deepEqual(lib.articleIndex(r.pages).map((x) => [x.ref, x.page]), [['art. 20', 1], ['art. 21', 2], ['art. 22', 3]]);
  }
  assert.equal(lib.pdfText(Buffer.from('hello')), null);
});

test('the first documents: editions by date, current, upcoming and superseded', async () => {
  db = fakeDb();
  const before = await lib.listDocuments(db, { today: '2026-12-02' });
  const of = (rows, id) => rows.find((r) => r.id === id);
  assert.equal(of(before, 'rstp-2025-07').state, 'current');
  assert.equal(of(before, 'rstp-2027-01').state, 'upcoming');
  assert.equal(of(before, 'circular-1936').state, 'superseded');   // its 2025 costs gave way to the 2026 document
  assert.equal(of(before, 'training-costs-2026').state, 'current');
  const after = await lib.listDocuments(db, { today: '2027-01-01' });
  assert.equal(of(after, 'rstp-2027-01').state, 'current');
  assert.equal(of(after, 'rstp-2025-07').state, 'superseded');
  // Grouped by document, the current edition first.
  const rstp = after.filter((r) => r.docKey === 'rstp').map((r) => r.id);
  assert.deepEqual(rstp, ['rstp-2027-01', 'rstp-2025-07']);
  for (const r of lib.SEED) {
    assert.ok(r.title && r.docKey && r.edition && lib.KINDS.includes(r.kind) && lib.READS.includes(r.read), r.id);
    assert.ok(r.pdfUrl === null || /^https:\/\/digitalhub\.fifa\.com\//.test(r.pdfUrl), r.id);
    assert.ok(r.topics.every((t) => lib.TOPICS.includes(t)), r.id);
  }
});

test('the fingerprints of the first documents are those of the official PDFs (when the files are at hand)', (t) => {
  const dir = '/mnt/project-files/fifa-docs/pdfs';
  if (!fs.existsSync(dir)) { t.skip('the official PDFs are not in this environment'); return; }
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.pdf'));
  const bySha = new Map(files.map((f) => [crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex'), f]));
  for (const r of lib.SEED.filter((x) => x.sha256)) {
    const f = bySha.get(r.sha256);
    assert.ok(f, `${r.id}: a PDF with this fingerprint`);
    const text = lib.pdfText(fs.readFileSync(path.join(dir, f)));
    assert.equal(text.pages.length, r.pages, `${r.id}: pages`);
  }
});

test('editions and titles: the day an edition names, a title without its edition, topics from words', () => {
  assert.equal(lib.editionDay('January 2027'), '2027-01-01');
  assert.equal(lib.editionDay('16 July 2025'), '2025-07-16');
  assert.equal(lib.editionDay('as of 2026'), '2026-01-01');
  assert.equal(lib.editionDay('no date'), '');
  assert.equal(lib.titleKey('Regulations on the Status and Transfer of Players – January 2027 edition'), lib.titleKey('Regulations on the Status and Transfer of Players'));
  assert.deepEqual(lib.topicsOfTitle('Guide to Submitting a Minor Application'), ['minors']);
  assert.deepEqual(lib.topicsOfTitle('Training costs and categorisation of clubs as of 2027'), ['training']);
  assert.deepEqual(lib.topicsOfTitle('Something else entirely'), []);
});

test('adding a file to a first document: its text is kept, Golda quotes an article with its page', async () => {
  db = fakeDb();
  const file = await storeFile(db, 'f1', pdfOf(RSTP_PAGES));
  const row = await lib.addDocument(db, { id: 'rstp-2025-07', file, read: 'full' }, { by: 'lou.korek@gmail.com', now: NOW });
  assert.equal(row.hasText, true);
  assert.equal(row.pages, 3);
  assert.equal(row.state, 'current');
  assert.equal(row.read, 'full');
  assert.equal(row.readOn, '2026-12-02');
  const stored = db.read('fifa_documents', 'rstp-2025-07');
  assert.equal(stored.sameAsChecked, false, 'not the official file whose fingerprint the seed row carries');
  assert.equal(stored.file.fileId, 'f1');
  assert.equal(db.all('fifa_documents/rstp-2025-07/chunks').length, 1);

  const tools = lib.tools({ db, role: 'viewer' });
  const art = await tools.fifa_document({ documentId: 'rstp-2025-07', article: '20' });
  assert.equal(art.passages[0].page, 1);
  assert.ok(art.passages[0].text.includes(ART20));
  assert.equal(art.disclaimer, DISCLAIMER);
  const phrase = await tools.fifa_document({ documentId: 'rstp-2025-07', query: 'education and training' });
  assert.deepEqual(phrase.passages.map((p) => p.page), [2]);
  const listed = await tools.fifa_library({ query: 'status transfer' });
  assert.deepEqual(listed.documents.map((d) => d.id).sort(), ['rstp-2025-07', 'rstp-2027-01']);
  assert.equal(listed.textHits[0].documentId, 'rstp-2025-07');
  assert.equal(listed.disclaimer, DISCLAIMER);
  const byTopic = await tools.fifa_library({ topic: 'eligibility' });
  assert.ok(byTopic.documents.every((d) => d.topics.includes('eligibility')));
  assert.ok(byTopic.documents.some((d) => d.id === 'statutes-2024-05'));
});

test('a document with no file is not quoted; one with no text layer comes back as the PDF itself', async () => {
  db = fakeDb();
  const tools = lib.tools({ db, role: 'viewer' });
  const none = await tools.fifa_document({ documentId: 'eligibility-guide-2026-09' });
  assert.equal(none.notStored, true);
  assert.match(none.note, /not read/);
  // A scan: a page with a drawing and no text.
  const doc = new jsPDF();
  doc.rect(10, 10, 50, 50);
  const scan = await storeFile(db, 'f2', Buffer.from(doc.output('arraybuffer')));
  const row = await lib.addDocument(db, { title: 'Israel FA Registration Regulations', edition: 'November 2026', kind: 'regulation', topics: ['national'], file: scan }, { by: 'x', now: NOW });
  assert.equal(row.hasText, false);
  assert.deepEqual(row.topics, ['national']);
  const out = await tools.fifa_document({ documentId: row.id });
  assert.equal(out.__content[1].type, 'document');
  assert.equal(out.__content[1].source.media_type, 'application/pdf');
  await assert.rejects(tools.fifa_document({ documentId: 'nope' }), /document not found/);
});

test('a new edition is grouped with its document; marking read, deleting, and what is refused', async () => {
  db = fakeDb();
  const row = await lib.addDocument(db, { title: 'Training costs and categorisation of clubs', edition: 'as of 2027', inForceFrom: '2027-01-01', kind: 'costs' }, { by: 'x', now: NOW });
  assert.equal(row.docKey, 'training-costs');
  assert.deepEqual(row.topics, ['training']);
  assert.equal(row.state, 'upcoming');
  await assert.rejects(lib.addDocument(db, { title: 'Training costs and categorisation of clubs', edition: 'as of 2027' }, { now: NOW }), /already in the library/);
  await assert.rejects(lib.addDocument(db, { edition: 'x' }, { now: NOW }), /needs a title/);
  await assert.rejects(lib.addDocument(db, { id: 'rstp-2025-07', file: { fileId: 'missing' } }, { now: NOW }), /not found/);
  await lib.markRead(db, 'minor-guide-2026-02', { read: 'part', readNote: 'Chapter 1' }, { by: 'x', now: NOW });
  const rows = await lib.listDocuments(db, { today: '2026-12-02' });
  assert.equal(rows.find((r) => r.id === 'minor-guide-2026-02').read, 'part');
  await assert.rejects(lib.markRead(db, 'minor-guide-2026-02', { read: 'maybe' }), /full, part or no/);
  await lib.deleteDocument(db, 'ethics-2023', { by: 'x', now: NOW });
  assert.ok(!(await lib.listDocuments(db, { today: '2026-12-02' })).some((r) => r.id === 'ethics-2023'));
});

test('comparing editions: same text, text differs (both shown), could not compare', () => {
  const v1 = RSTP_PAGES.map((p) => p.map((l) => l));
  const v2 = v1.map((p) => [...p]);
  v2[1][1] = 'Any club that has contributed to his education and training shall receive a larger proportion.';
  const out = lib.compareEditions(lib.pdfText(pdfOf(v1)).pages, lib.pdfText(pdfOf(v2)).pages);
  const of = (ref) => out.find((x) => x.ref === ref);
  assert.equal(of('art. 20').result, 'same');
  assert.equal(of('art. 21').result, 'differs');
  assert.match(of('art. 21').after, /larger proportion/);
  assert.match(of('art. 21').before, /shall receive a proportion/);
  assert.equal(of('Annexe 4').result, 'cannot');
});

test('comparing the July 2025 and January 2027 RSTP (when the official files are at hand)', (t) => {
  const dir = '/mnt/project-files/fifa-docs/pdfs';
  const a = path.join(dir, 'fifa-Regulations-on-the-Status-and-Transfer-of-Players-July-2025-edition.pdf');
  const b = path.join(dir, 'fifa-Regulations-on-the-Status-and-Transfer-of-Players_January-2027.pdf');
  if (!fs.existsSync(a) || !fs.existsSync(b)) { t.skip('the official PDFs are not in this environment'); return; }
  const out = lib.compareEditions(lib.pdfText(fs.readFileSync(a)).pages, lib.pdfText(fs.readFileSync(b)).pages);
  const of = (ref) => out.find((x) => x.ref === ref).result;
  // The research catalog's word-level comparison: no change to arts 6, 20, 21 or Annexes 4 and 5; art. 18(2) gained the five-year exception.
  for (const ref of ['art. 6', 'art. 20', 'art. 21', 'Annexe 4', 'Annexe 5']) assert.equal(of(ref), 'same', ref);
  assert.equal(of('art. 18'), 'differs');
});

test('what a change touches (plan 7.5)', () => {
  const players = [
    { id: 'p1', name: 'נועם', dob: '2010-03-01', nationalities: ['Israel'] },
    { id: 'p2', name: 'דנה', dob: '2004-05-01', nationalities: ['Israel', 'France'], reprEnd: '2027-06-30' },
    { id: 'p3', name: 'יוסי', dob: '1995-01-01', nationalities: ['Israel'], reprEnd: '2029-01-01' },
  ];
  const deals = [
    { id: 'd1', playerId: 'p1', clubName: 'FC Köln', leagueCountry: 'Germany', stage: 'Negotiation' },
    { id: 'd2', playerId: 'p2', clubName: 'Lyon', leagueCountry: 'France', stage: 'Negotiation' },
    { id: 'd3', playerId: 'p3', clubName: 'Maccabi', leagueCountry: 'Israel', stage: 'Negotiation' },
    { id: 'd4', playerId: 'p3', clubName: 'Old', leagueCountry: 'Spain', stage: 'Contract Signed' },
  ];
  const data = { players, deals, today: '2026-12-02' };
  const ids = (list) => list.map((x) => x.id).sort();
  const tr = lib.touchedBy(['training'], data);
  assert.deepEqual(ids(tr.deals), ['d1', 'd2']);   // abroad, up to the calendar year of the 23rd birthday
  assert.deepEqual(tr.screens, ['/fifa/calculator']);
  const mi = lib.touchedBy(['minors'], data);
  assert.deepEqual(ids(mi.players), ['p1']);
  assert.deepEqual(ids(mi.deals), ['d1']);
  assert.deepEqual(ids(lib.touchedBy(['transfers'], data).deals), ['d1', 'd2', 'd3']);   // closed deals are out
  const ag = lib.touchedBy(['agents'], data);
  assert.deepEqual(ids(ag.players), ['p2']);   // representation ending within 12 months
  assert.deepEqual(ids(ag.deals), ['d1', 'd2', 'd3']);
  const el = lib.touchedBy(['eligibility'], data);
  assert.deepEqual(ids(el.players), ['p2']);
  assert.deepEqual(el.screens, ['/fifa/eligibility']);
  assert.deepEqual(ids(lib.touchedBy(['windows'], { ...data, association: 'France' }).deals), ['d2']);
  const both = lib.touchedBy(['training', 'transfers'], data);
  assert.deepEqual(both.deals.find((d) => d.id === 'd1').why, ['training', 'transfers']);
  assert.equal(both.deals.find((d) => d.id === 'd1').player, 'נועם');
  assert.deepEqual(lib.touchedBy([], data), { players: [], deals: [], screens: [] });
});

test('the screen\'s server: reading for all, adding for editors, deleting for admins', async () => {
  db = fakeDb();
  await addFinding(db, { key: 'new:x', source: 'fifa-watch', title: 'New on FIFA\'s list: Circular no. 1980' }, NOW);
  await addFinding(db, { key: 'windows:y', source: 'fifa-windows', title: 'Not ours' }, NOW);
  const as = (role) => ({ auth: { user: { email: `${role}@x.com`, role } } });
  const call = (role, body) => fn._internal.handle({ httpMethod: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : '' }, as(role), { db, now: NOW });
  const got = JSON.parse((await call('viewer')).body);
  assert.ok(got.documents.length >= lib.SEED.length);
  assert.deepEqual(got.findings.map((f) => f.title), ['New on FIFA\'s list: Circular no. 1980']);
  assert.equal((await call('viewer', { action: 'markRead', id: 'ethics-2023', read: 'full' })).statusCode, 403);
  assert.equal((await call('manager', { action: 'markRead', id: 'ethics-2023', read: 'full' })).statusCode, 200);
  assert.equal((await call('manager', { action: 'delete', id: 'ethics-2023' })).statusCode, 403);
  assert.equal((await call('admin', { action: 'delete', id: 'ethics-2023' })).statusCode, 200);
  assert.equal((await call('viewer', { action: 'compare', id: 'rstp-2027-01' })).statusCode, 200);
  assert.equal((await call('manager', { action: 'finding', id: got.findings[0].id, state: 'done' })).statusCode, 200);
  assert.equal(JSON.parse((await call('viewer')).body).findings.length, 0);
  assert.equal((await call('admin', { action: 'nope' })).statusCode, 400);
  assert.equal((await call('admin', { action: 'markRead', id: 'missing', read: 'full' })).statusCode, 400);
});

test('Golda\'s tools are read tools with a prompt line', () => {
  assert.deepEqual(lib.TOOL_DEFS.map((t) => t.name), ['fifa_library', 'fifa_document']);
  assert.deepEqual(lib.READ, ['fifa_library', 'fifa_document']);
  assert.deepEqual(lib.ACTIONS, {});
  assert.match(lib.section('viewer'), /fifa_document/);
});
