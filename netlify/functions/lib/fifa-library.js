// The FIFA document library (package C of the FIFA wave): one document per
// edition in fifa_documents (the PDF itself in files/{fileId}/chunks, its
// text page by page in fifa_documents/{id}/chunks for searching), what a new
// edition touches in the agency's work, and Golda's tools to list the library
// and open a document.
//
// The first documents are a table in this file (SEED, from the research
// catalog of 2 December 2026, checked against the official PDFs where the
// PDF was at hand: sha256 and page count). A stored document with the same id
// adds to its seed row (the uploaded file, "read", a note); deleting a seed
// row stores a tombstone. A row may have no file: Golda then knows the title,
// edition and link and says the text was not read.
//
// Registered through lib/golda-fifa.js. The weekly watch of FIFA's lists is
// lib/fifa-watch.js; the screen's server is fifa-library.js.
const crypto = require('crypto');
const zlib = require('zlib');
const { israelDate, isClosedStage, ageOn, playerName } = require('@goldas/domain');
const { listFindings } = require('./fifa-findings.js');

const DOCS = 'fifa_documents';
const PARTS = 'chunks';
const READ_ON = '2026-12-02';
// A part of a document's text stays well under Firestore's 1 MB per document.
const PART_CHARS = 500000;
// The browser's uploadFile takes 15 MB; a file over this many parts is not read back.
const MAX_FILE_PARTS = 40;
// What Golda may open as a PDF herself (the model's document limits).
const READ_MAX_BYTES = 20 * 1024 * 1024;
const READ_MAX_PAGES = 100;
const QUOTE_CHARS = 6000;
const SNIPPET_CHARS = 700;
const MAX_HITS = 6;
const TOPICS = ['transfers', 'training', 'minors', 'agents', 'eligibility', 'windows', 'disciplinary', 'procedure', 'governance', 'national'];
const KINDS = ['regulation', 'circular', 'costs', 'guide', 'commentary'];
const READS = ['full', 'part', 'no'];

const documentsCol = (db) => db.collection(DOCS);

// ── The first documents ─────────────────────────────────────────────────────
const HELP_CENTRE = 'https://support.fifatms.com/en/support/solutions/7000019224';
const CLEARING_HOUSE = 'https://inside.fifa.com/transfer-system/clearing-house/regulations-and-explanatory-notes';
const AGENTS = 'https://inside.fifa.com/transfer-system/agents';
const ELIGIBILITY_NEWS = 'https://inside.fifa.com/legal/news/updated-documentation-guidance-player-eligibility-change-association';
const TRIBUNAL = 'https://inside.fifa.com/legal/football-tribunal';
const LEGAL_DOCS = 'https://inside.fifa.com/legal/documents';
const DH = 'https://digitalhub.fifa.com';
const SEED = [
  { id: 'rstp-2025-07', docKey: 'rstp', title: 'Regulations on the Status and Transfer of Players', kind: 'regulation', edition: 'July 2025', issuedOn: '2025-06-30', inForceFrom: '2025-07-01', topics: ['transfers', 'training', 'minors', 'windows'], pageUrl: HELP_CENTRE, pdfUrl: `${DH}/m/4139b312ba9cfb4f/original/Regulations-on-the-Status-and-Transfer-of-Players-July-2025-edition.pdf`, read: 'full', sha256: '3638f534058f1a86c53caf6364122e5e00c8aa0e3d30120a5cde987f6dfd35a0', pages: 51 },
  { id: 'rstp-2027-01', docKey: 'rstp', title: 'Regulations on the Status and Transfer of Players', kind: 'regulation', edition: 'January 2027', issuedOn: '2026-06-10', inForceFrom: '2027-01-01', topics: ['transfers', 'training', 'minors', 'windows'], pageUrl: 'https://inside.fifa.com/transfer-system/news/bureau-council-new-regulatory-framework-global-football-transfer-system-2027', pdfUrl: `${DH}/asset/e495d04b-ef95-4d07-ace2-ea4d7781d7de/Regulations-on-the-Status-and-Transfer-of-Players_January-2027.pdf`, read: 'full', sha256: '9b0588bbdbc2107f07365d6b38ea62f9c535ceb3cdf76f079745658fa423d2db', pages: 107 },
  { id: 'circular-1970', docKey: 'circular-1970', title: 'Circular no. 1970: Amendments to the RSTP, FDC, Procedural Rules and FGR', kind: 'circular', circularNo: 1970, edition: '1 September 2026', issuedOn: '2026-09-01', topics: ['transfers', 'disciplinary', 'procedure', 'governance'], pageUrl: HELP_CENTRE, pdfUrl: `${DH}/asset/c973c145-4a64-4f72-a136-6201740462cc/Circular-1970_Amendments-to-the-RSTP-Procedural-Rules-FDC-and-FGR.pdf`, read: 'full' },
  { id: 'training-costs-2026', docKey: 'training-costs', title: 'Training costs and categorisation of clubs', kind: 'costs', edition: 'as of 2026', issuedOn: '2026-09-01', inForceFrom: '2026-01-01', topics: ['training'], pageUrl: CLEARING_HOUSE, pdfUrl: `${DH}/asset/f294c3c8-16bb-4410-b41c-b2df1e06df54/Training-costs-and-categorisation-of-clubs-as-of-2026.pdf`, read: 'full', sha256: '9c931d2b55d47c448a87020ad854e07a1617095f0bc077f5aec02ec9f6fa813d', pages: 9 },
  { id: 'circular-1936', docKey: 'training-costs', title: 'Circular no. 1936: RSTP – categorisation of clubs and registration periods', kind: 'circular', circularNo: 1936, edition: '16 July 2025', issuedOn: '2025-07-16', inForceFrom: '2025-07-16', topics: ['training', 'windows'], pageUrl: 'https://support.fifatms.com/en/support/solutions/articles/7000038878-circular-letters', pdfUrl: `${DH}/m/4c9ae72afc774ad8/original/Circular-1936_RSTP-categorisation-of-clubs-and-registration-periods_EN.pdf`, read: 'full' },
  { id: 'fchr-2026-01', docKey: 'fchr', title: 'FIFA Clearing House Regulations', kind: 'regulation', edition: 'January 2026', issuedOn: '2025-12-17', inForceFrom: '2026-01-01', topics: ['training'], pageUrl: CLEARING_HOUSE, pdfUrl: `${DH}/m/743a062f59a3a50b/original/FIFA-Clearing-House-Regulations-January-2026-edition.pdf`, read: 'full', sha256: '9ed3cae37d16844e1e3980b903c7fce8b2e663c876f6b2fa2470b95720cd9a43', pages: 34 },
  { id: 'circular-1955', docKey: 'circular-1955', title: 'Circular no. 1955: Amendments to the FIFA Clearing House Regulations and the Procedural Rules Governing the Football Tribunal', kind: 'circular', circularNo: 1955, edition: '16 January 2026', issuedOn: '2026-01-16', topics: ['training', 'procedure', 'eligibility'], pageUrl: HELP_CENTRE, pdfUrl: `${DH}/m/5985b4d1244a6dfc/original/Circular-1955_Amendments-to-the-FIFA-Clearing-House-Regulations-and-the-Procedural-Rules-Governing-the-Football-Tribunal.pdf`, read: 'full' },
  { id: 'circular-1973', docKey: 'circular-1973', title: 'Circular no. 1973: Key compliance obligations related to the FIFA Clearing House and the RSTP', kind: 'circular', circularNo: 1973, edition: '15 September 2026', issuedOn: '2026-09-15', topics: ['training', 'transfers'], pageUrl: HELP_CENTRE, pdfUrl: `${DH}/asset/6554c094-2d6a-41b9-9e13-2a5a41e0ab51/Circular-1973_Key-compliance-obligations-related-to-the-FCH-and-the-RSTP.pdf`, read: 'part', readNote: 'Sections 1 to 3 and the start of 4.' },
  { id: 'ffar-2025-01', docKey: 'ffar', title: 'FIFA Football Agent Regulations', kind: 'regulation', edition: 'January 2025', issuedOn: '2024-12-10', inForceFrom: '2025-01-01', topics: ['agents'], pageUrl: AGENTS, pdfUrl: `${DH}/m/1e7b741fa0fae779/original/FIFA-Football-Agent-Regulations.pdf`, read: 'full', readOn: '2026-11-27' },
  { id: 'circular-1873', docKey: 'circular-1873', title: 'Circular no. 1873: FIFA Football Agent Regulations – update on implementation', kind: 'circular', circularNo: 1873, edition: '30 December 2023', issuedOn: '2023-12-30', topics: ['agents'], pageUrl: HELP_CENTRE, pdfUrl: `${DH}/m/76b4cdc63e42e03f/original/1873_FIFA-Football-Agent-Regulations-update-on-implementation.pdf`, read: 'full' },
  { id: 'minor-guide-2026-02', docKey: 'minor-guide', title: 'Guide to Submitting a Minor Application', kind: 'guide', edition: 'February 2026', issuedOn: '2026-02-19', topics: ['minors'], pageUrl: 'https://inside.fifa.com/legal/news/new-edition-guide-submitting-minor-application', pdfUrl: `${DH}/m/52250e060f0a7a2a/original/New-Guide-to-Submitting-a-Minor-Application.pdf`, read: 'no', sha256: '21e061c865d86d0dc921ff115561fdd29dada9ebae5230349305691dff4310ac', pages: 41, readNote: 'The PDF is over 15 MB: too large for the library upload.' },
  { id: 'statutes-2024-05', docKey: 'statutes', title: 'FIFA Statutes, with the Regulations Governing the Application of the Statutes', kind: 'regulation', edition: 'May 2024', issuedOn: '2024-05-17', inForceFrom: '2024-05-17', topics: ['eligibility', 'governance'], pageUrl: LEGAL_DOCS, pdfUrl: `${DH}/m/16d1f7349fa19ade/original/FIFA-Statutes-2024.pdf`, read: 'part', readNote: 'Regulations Governing the Application of the Statutes, arts 6 to 10 (eligibility).', sha256: '36731722b6c4014d230d8468c93569bd7266be03470299f524f53055421f39b2', pages: 41 },
  { id: 'eligibility-commentary-2026-09', docKey: 'eligibility-commentary', title: 'Commentary on the Rules Governing Eligibility to Play for Representative Teams', kind: 'commentary', edition: 'September 2026', issuedOn: '2026-09-10', topics: ['eligibility'], pageUrl: ELIGIBILITY_NEWS, pdfUrl: `${DH}/asset/aa632bf3-811e-4378-8e9e-68854ddb00a2/Commentary-on-the-Rules-Governing-Eligibility-to-Play-for-Representative-Teams-September-2026-edition.pdf`, read: 'part', readNote: 'Paras 41 and 52 (shared nationalities, the 15 days before a window).', sha256: 'b5fdb30adcc9babde28e00ab363c67f529151ee3b509146b1c8f609a4acb959f', pages: 68 },
  { id: 'eligibility-guide-2026-09', docKey: 'eligibility-guide', title: 'Guide to Submitting a Request for Eligibility or a Change of Association', kind: 'guide', edition: 'September 2026', issuedOn: '2026-09-10', topics: ['eligibility'], pageUrl: ELIGIBILITY_NEWS, pdfUrl: `${DH}/asset/f29d0503-eebd-474a-89b1-332a13186b08/Guide-to-submitting-a-request-for-eligibility-or-a-change-of-Association-September-2026-edition.pdf`, read: 'no' },
  { id: 'fdc-2026-05', docKey: 'fdc', title: 'FIFA Disciplinary Code', kind: 'regulation', edition: 'May 2026', issuedOn: '2026-04-28', inForceFrom: '2026-05-01', topics: ['disciplinary'], pageUrl: LEGAL_DOCS, pdfUrl: `${DH}/asset/5bd452de-0dd6-4342-93d4-53122ccb75b9/FIFA-Disciplinary-Code-2026.pdf`, read: 'no' },
  { id: 'fdc-2027-01', docKey: 'fdc', title: 'FIFA Disciplinary Code', kind: 'regulation', edition: 'January 2027', issuedOn: '2026-06-10', inForceFrom: '2027-01-01', topics: ['disciplinary'], pageUrl: HELP_CENTRE, pdfUrl: null, read: 'no', readNote: 'An enclosure to circular no. 1970; no official standalone address was found.' },
  { id: 'procedural-2026-01', docKey: 'procedural-rules', title: 'Procedural Rules Governing the Football Tribunal', kind: 'regulation', edition: 'January 2026', inForceFrom: '2026-01-01', topics: ['procedure'], pageUrl: TRIBUNAL, pdfUrl: `${DH}/m/659b9e0d8711d553/original/Procedural-Rules-Governing-the-Football-Tribunal-January-2026-edition.pdf`, read: 'no' },
  { id: 'procedural-2027-01', docKey: 'procedural-rules', title: 'Procedural Rules Governing the Football Tribunal', kind: 'regulation', edition: 'January 2027', issuedOn: '2026-06-10', inForceFrom: '2027-01-01', topics: ['procedure'], pageUrl: TRIBUNAL, pdfUrl: `${DH}/asset/84d7bf76-dc4a-48b1-8985-e1eb72d6f6ef/Procedural-Rules-Governing-the-Football-Tribunal_January-2027-edition.pdf`, read: 'part', readNote: 'Cover and table of contents only.' },
  { id: 'governance-2026-07', docKey: 'governance-regulations', title: 'FIFA Governance Regulations', kind: 'regulation', edition: 'July 2026', inForceFrom: '2026-07-01', topics: ['governance'], pageUrl: HELP_CENTRE, pdfUrl: `${DH}/asset/e6706afd-1e4b-4403-855f-177e60918a10/FIFA-Governance-Regulations_July-2026.pdf`, read: 'no' },
  { id: 'ethics-2023', docKey: 'ethics', title: 'FIFA Code of Ethics', kind: 'regulation', edition: '2023', issuedOn: '2022-12-16', inForceFrom: '2023-02-01', topics: ['governance'], pageUrl: 'https://inside.fifa.com/legal/media-releases/new-editions-of-fifa-disciplinary-code-and-code-of-ethics', pdfUrl: `${DH}/m/4f048486c1f7293c/original/FIFA-Code-of-Ethics-2023.pdf`, read: 'part', readNote: 'Table of contents and final provisions.' },
].map((r) => ({ circularNo: null, issuedOn: null, inForceFrom: null, readOn: READ_ON, readNote: '', sha256: null, pages: null, file: null, textParts: 0, seed: true, ...r }));

// ── Titles, editions and topics ─────────────────────────────────────────────
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// "January 2027", "as of 2026", "16 July 2025": the first day it names (YYYY-MM-DD), or ''.
function editionDay(edition) {
  const words = String(edition || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const year = words.find((w) => /^(19|20)\d{2}$/.test(w));
  if (!year) return '';
  const m = words.findIndex((w) => MONTHS.includes(w));
  const month = m < 0 ? 1 : MONTHS.indexOf(words[m]) + 1;
  const dayWord = m > 0 ? words[m - 1] : '';
  const day = /^\d{1,2}$/.test(dayWord) ? Number(dayWord) : 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
/** The day an edition counts from: in force, or issued, or the day its edition names. */
const effectiveDay = (r) => r.inForceFrom || r.issuedOn || editionDay(r.edition);
const STOP = new Set(['edition', 'as', 'of', 'the', 'en', 'pdf', 'new', ...MONTHS]);
/** A title without its edition, for matching an item on FIFA's list to a library document. */
const titleKey = (title) => String(title || '').toLowerCase().replace(/circular\s*(no\.?)?\s*\d+\s*[:–-]?/g, ' ')
  .split(/[^a-z]+/).filter((w) => w && !STOP.has(w)).join(' ');
// Topic of a new document from words of its title; '' = not classified.
const TOPIC_WORDS = [
  ['minors', ['minor']],
  ['training', ['training', 'categorisation', 'categorization', 'clearing house', 'solidarity']],
  ['agents', ['agent']],
  ['eligibility', ['eligibility', 'change of association', 'representative team', 'statutes']],
  ['windows', ['registration period', 'transfer window']],
  ['transfers', ['status and transfer', 'rstp', 'transfer']],
  ['disciplinary', ['disciplinary']],
  ['procedure', ['procedural', 'tribunal']],
  ['governance', ['governance', 'ethics']],
];
const topicsOfTitle = (title) => {
  const t = String(title || '').toLowerCase();
  return TOPIC_WORDS.filter(([, words]) => words.some((w) => t.includes(w))).map(([topic]) => topic);
};
const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

// ── The library ─────────────────────────────────────────────────────────────
/** current | upcoming | superseded for each row, by date within its docKey. */
function withStates(rows, today) {
  const byKey = new Map();
  rows.forEach((r) => byKey.set(r.docKey, [...(byKey.get(r.docKey) || []), r]));
  const state = new Map();
  for (const list of byKey.values()) {
    const live = list.filter((r) => !effectiveDay(r) || effectiveDay(r) <= today)
      .sort((a, b) => effectiveDay(b).localeCompare(effectiveDay(a)));
    list.forEach((r) => {
      if (effectiveDay(r) && effectiveDay(r) > today) state.set(r, 'upcoming');
      else state.set(r, r === live[0] ? 'current' : 'superseded');
    });
  }
  return rows.map((r) => ({ ...r, state: state.get(r) }));
}

const ORDER = { current: 0, upcoming: 1, superseded: 2 };
/**
 * Every library row that is not deleted: the first documents (SEED) merged
 * with what is stored, each with its state of the day. Sorted by docKey, then
 * current, upcoming, superseded.
 */
async function listDocuments(db, { today = israelDate(new Date()), withDeleted = false } = {}) {
  const snap = await documentsCol(db).get();
  const stored = new Map(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const merged = [
    ...SEED.map((s) => (stored.has(s.id) ? { ...s, ...stored.get(s.id), seed: true } : s)),
    ...[...stored.values()].filter((d) => !SEED.some((s) => s.id === d.id)).map((d) => ({ seed: false, file: null, textParts: 0, ...d })),
  ].filter((r) => r.docKey && r.title);
  const live = merged.filter((r) => withDeleted || !r.deletedAt);
  return withStates(live.filter((r) => !r.deletedAt), today).concat(withDeleted ? live.filter((r) => r.deletedAt).map((r) => ({ ...r, state: 'deleted' })) : [])
    .sort((a, b) => a.docKey.localeCompare(b.docKey) || ORDER[a.state] - ORDER[b.state] || effectiveDay(b).localeCompare(effectiveDay(a)));
}

/** A row as the screen and Golda see it (no internal fields). */
const viewOf = (r) => ({
  id: r.id, docKey: r.docKey, title: r.title, kind: r.kind, edition: r.edition || '', circularNo: r.circularNo || null,
  issuedOn: r.issuedOn || null, inForceFrom: r.inForceFrom || null, state: r.state, topics: r.topics || [],
  pageUrl: r.pageUrl || '', pdfUrl: r.pdfUrl || '', file: r.file ? { fileId: r.file.fileId, name: r.file.name, size: r.file.size, type: r.file.type, uploadedAt: r.file.uploadedAt || '' } : null,
  read: r.read || 'no', readOn: r.readOn || '', readNote: r.readNote || '', sha256: r.sha256 || null, pages: r.pages || null,
  textParts: r.textParts || 0, hasText: (r.textParts || 0) > 0, seed: !!r.seed,
});

// ── The text of a PDF, page by page ─────────────────────────────────────────
// A small reader for the PDFs FIFA publishes (no dependency): it inflates the
// Flate streams, reads object streams, walks the page tree in order, and turns
// the text operators of each page into text through each font's ToUnicode map
// or its encoding. Good enough to search and quote; not a renderer. A PDF it
// cannot read (encrypted, another filter, no text layer) answers null, and the
// library keeps the document as "file only".
const PDF_WS = new Set([0, 9, 10, 12, 13, 32]);
const PDF_DELIM = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)));
// cp1252 for 0x80-0x9F (WinAnsiEncoding); the rest of the byte range is Latin-1.
const CP1252 = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ' };
// Glyph names a /Differences array may use, beyond single letters and uniXXXX.
const GLYPHS = { space: ' ', quoteright: '’', quoteleft: '‘', quotedblleft: '“', quotedblright: '”', quotesingle: "'", quotedbl: '"', endash: '–', emdash: '—', hyphen: '-', bullet: '•', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', period: '.', comma: ',', colon: ':', semicolon: ';', parenleft: '(', parenright: ')', bracketleft: '[', bracketright: ']', slash: '/', ampersand: '&', percent: '%', question: '?', exclam: '!', at: '@', numbersign: '#', dollar: '$', euro: '€', sterling: '£', section: '§', ellipsis: '…', trademark: '™', registered: '®', copyright: '©', degree: '°', plus: '+', equal: '=', less: '<', greater: '>', underscore: '_', asterisk: '*', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', nbspace: ' ', uni00A0: ' ' };
const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };

/** A tokenizer over a latin1 string: numbers, names, strings, brackets and keywords. */
function lexer(s) {
  let i = 0;
  const skip = () => {
    while (i < s.length) {
      const c = s.charCodeAt(i);
      if (PDF_WS.has(c)) { i++; continue; }
      if (c === 37) { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
      break;
    }
  };
  const literal = () => {
    let depth = 1; let out = '';
    i++;
    while (i < s.length && depth > 0) {
      const ch = s[i];
      if (ch === '\\') {
        const n = s[i + 1];
        if (n in ESCAPES) { out += ESCAPES[n]; i += 2; continue; }
        if (n === '\r' || n === '\n') { i += n === '\r' && s[i + 2] === '\n' ? 3 : 2; continue; }
        const oct = /^[0-7]{1,3}/.exec(s.slice(i + 1, i + 4));
        if (oct) { out += String.fromCharCode(parseInt(oct[0], 8) & 255); i += 1 + oct[0].length; continue; }
        i++; continue;
      }
      if (ch === '(') depth++;
      if (ch === ')') { depth--; if (!depth) { i++; break; } }
      out += ch; i++;
    }
    return { k: 'str', v: out };
  };
  const next = () => {
    skip();
    if (i >= s.length) return null;
    const ch = s[i];
    if (ch === '(') return literal();
    if (ch === '<') {
      if (s[i + 1] === '<') { i += 2; return { k: '<<' }; }
      const end = s.indexOf('>', i);
      const hex = s.slice(i + 1, end < 0 ? s.length : end).replace(/[^0-9a-fA-F]/g, '');
      i = end < 0 ? s.length : end + 1;
      return { k: 'str', v: Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex').toString('latin1') };
    }
    if (ch === '>' && s[i + 1] === '>') { i += 2; return { k: '>>' }; }
    if ('[]{}'.includes(ch)) { i++; return { k: ch }; }
    if (ch === '/') {
      let j = i + 1;
      while (j < s.length && !PDF_WS.has(s.charCodeAt(j)) && !PDF_DELIM.has(s.charCodeAt(j))) j++;
      const name = s.slice(i + 1, j).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      i = j;
      return { k: 'name', v: name };
    }
    let j = i;
    while (j < s.length && !PDF_WS.has(s.charCodeAt(j)) && !PDF_DELIM.has(s.charCodeAt(j))) j++;
    if (j === i) { i++; return { k: 'kw', v: ch }; }
    const word = s.slice(i, j);
    i = j;
    return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(word) ? { k: 'num', v: Number(word) } : { k: 'kw', v: word };
  };
  return { next, get pos() { return i; }, set pos(p) { i = p; }, src: s };
}

/** One PDF object from the lexer: numbers, names ({name}), strings ({str}), arrays, dicts (plain objects), refs ({ref}). */
function parseValue(lx, tok = lx.next()) {
  if (!tok) return null;
  if (tok.k === 'num') {
    const save = lx.pos;
    const t2 = lx.next(); const t3 = t2 && t2.k === 'num' ? lx.next() : null;
    if (t2 && t2.k === 'num' && t3 && t3.k === 'kw' && t3.v === 'R') return { ref: tok.v };
    lx.pos = save;
    return tok.v;
  }
  if (tok.k === 'name') return { name: tok.v };
  if (tok.k === 'str') return { str: tok.v };
  if (tok.k === '[') {
    const arr = [];
    for (let t = lx.next(); t && t.k !== ']'; t = lx.next()) arr.push(parseValue(lx, t));
    return arr;
  }
  if (tok.k === '<<') {
    const d = {};
    for (let t = lx.next(); t && t.k !== '>>'; t = lx.next()) if (t.k === 'name') d[t.v] = parseValue(lx);
    return d;
  }
  if (tok.k === 'kw' && tok.v === 'true') return true;
  if (tok.k === 'kw' && tok.v === 'false') return false;
  return null;
}

const nameOf = (v) => (v && typeof v === 'object' && 'name' in v ? v.name : null);

/** A ToUnicode CMap: code → text. Keeps font.two only when its codes are two bytes. */
function parseCMap(s, font) {
  const map = new Map();
  const utf16 = (hex) => Buffer.from(hex.length % 4 ? hex.padStart(hex.length + 4 - (hex.length % 4), '0') : hex, 'hex').swap16().toString('utf16le');
  const cs = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(s);
  if (cs && font.two) font.two = cs[1].length >= 4;
  for (const block of s.split('beginbfchar').slice(1)) {
    for (const m of block.split('endbfchar')[0].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(m[1], 16), utf16(m[2]));
  }
  for (const block of s.split('beginbfrange').slice(1)) {
    for (const m of block.split('endbfrange')[0].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16); const hi = Math.min(parseInt(m[2], 16), lo + 65535);
      if (m[3].startsWith('[')) {
        [...m[3].matchAll(/<([0-9a-fA-F]+)>/g)].forEach((x, k) => { if (lo + k <= hi) map.set(lo + k, utf16(x[1])); });
      } else {
        const base = m[3].slice(1, -1);
        const start = parseInt(base.slice(-4), 16);
        const prefix = utf16(base.slice(0, -4) || '');
        for (let c = lo; c <= hi; c++) map.set(c, prefix + String.fromCharCode(start + (c - lo)));
      }
    }
  }
  return map;
}

/** The text of a PDF: { pages: [string] }, or null when it cannot be read. */
function pdfText(buf, { maxPages = 500 } = {}) {
  try {
    const src = buf.toString('latin1');
    if (!src.startsWith('%PDF') || /\/Encrypt\s/.test(src.slice(-4096))) return null;
    const objs = new Map();
    const head = /(\d+)\s+(\d+)\s+obj\b/g;
    for (let m = head.exec(src); m; m = head.exec(src)) {
      const lx = lexer(src); lx.pos = m.index + m[0].length;
      const value = parseValue(lx);
      let stream = null;
      const after = lx.pos;
      const sm = /^\s*stream\r?\n/.exec(src.slice(after, after + 32));
      let resume = after;
      if (sm && value && typeof value === 'object' && !Array.isArray(value)) {
        const ds = after + sm[0].length;
        const len = typeof value.Length === 'number' ? value.Length : -1;
        const es = len >= 0 && /^\s*endstream/.test(src.slice(ds + len, ds + len + 16)) ? ds + len : src.indexOf('endstream', ds);
        stream = buf.subarray(ds, es < 0 ? src.length : es);
        resume = es < 0 ? src.length : es;
      }
      objs.set(Number(m[1]), { value, stream });
      head.lastIndex = resume;
    }
    const get = (v) => (v && typeof v === 'object' && 'ref' in v ? (objs.get(v.ref) || {}).value : v);
    const decode = (o) => {
      if (!o || !o.stream) return null;
      const f = get(o.value.Filter);
      const filters = (Array.isArray(f) ? f : [f]).filter(Boolean).map(nameOf);
      if (filters.some((x) => x !== 'FlateDecode')) return null;
      if (!filters.length) return o.stream;
      try { return zlib.inflateSync(o.stream); } catch { try { return zlib.inflateSync(o.stream, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return null; } }
    };
    // Objects kept inside object streams.
    for (const [, o] of [...objs]) {
      if (nameOf(o.value && o.value.Type) !== 'ObjStm') continue;
      const data = decode(o); if (!data) continue;
      const s = data.toString('latin1');
      const lx = lexer(s);
      const pairs = [];
      for (let k = 0; k < o.value.N; k++) { const a = lx.next(); const b = lx.next(); if (!a || !b) break; pairs.push([a.v, b.v]); }
      for (const [num, off] of pairs) {
        if (objs.has(num)) continue;
        const l2 = lexer(s); l2.pos = o.value.First + off;
        objs.set(num, { value: parseValue(l2), stream: null });
      }
    }
    const catalog = [...objs.values()].find((o) => o.value && nameOf(o.value.Type) === 'Catalog');
    if (!catalog) return null;
    const pages = [];
    const walk = (node, inherited, depth = 0) => {
      const n = get(node);
      if (!n || depth > 32 || pages.length >= maxPages) return;
      const res = n.Resources ? get(n.Resources) : inherited;
      if (nameOf(n.Type) === 'Pages' || Array.isArray(get(n.Kids))) { (get(n.Kids) || []).forEach((k) => walk(k, res, depth + 1)); return; }
      pages.push({ page: n, res });
    };
    walk(get(catalog.value).Pages, null);
    const fonts = new Map();
    const fontOf = (ref) => {
      const key = ref && ref.ref !== undefined ? ref.ref : ref;
      if (fonts.has(key)) return fonts.get(key);
      const f = get(ref) || {};
      const font = { two: nameOf(f.Subtype) === 'Type0', map: null, enc: {} };
      const tu = f.ToUnicode && objs.get(f.ToUnicode.ref);
      const cmap = tu && decode(tu);
      if (cmap) font.map = parseCMap(cmap.toString('latin1'), font);
      const enc = get(f.Encoding);
      const diffs = enc && typeof enc === 'object' && Array.isArray(get(enc.Differences)) ? get(enc.Differences) : [];
      let code = 0;
      for (const d of diffs) {
        if (typeof d === 'number') { code = d; continue; }
        const g = nameOf(d) || '';
        const u = GLYPHS[g] || (/^uni([0-9A-F]{4})$/.test(g) ? String.fromCharCode(parseInt(g.slice(3), 16)) : (g.length === 1 && g) || '');
        if (u) font.enc[code] = u;
        code++;
      }
      fonts.set(key, font);
      return font;
    };
    const show = (font, bytes) => {
      if (!font) return bytes;
      let out = '';
      const w = font.two ? 2 : 1;
      for (let k = 0; k + w <= bytes.length; k += w) {
        const c = w === 2 ? (bytes.charCodeAt(k) << 8) | bytes.charCodeAt(k + 1) : bytes.charCodeAt(k);
        if (font.map && font.map.has(c)) out += font.map.get(c);
        else if (font.enc[c]) out += font.enc[c];
        else if (w === 1) out += CP1252[c] || String.fromCharCode(c);
      }
      return out;
    };
    const runContent = (data, res, st, depth = 0) => {
      const lx = lexer(data.toString('latin1'));
      const ops = [];
      for (let t = lx.next(); t; t = lx.next()) {
        if (t.k !== 'kw') { ops.push(parseValue(lx, t)); continue; }
        const op = t.v;
        if (op === 'BI') { const end = lx.src.indexOf('EI', lx.pos); lx.pos = end < 0 ? lx.src.length : end + 2; ops.length = 0; continue; }
        if (op === 'Tf') { const fr = get(res && res.Font) || {}; st.font = fr[nameOf(ops[0])] ? fontOf(fr[nameOf(ops[0])]) : null; }
        else if (op === 'Tm') { st.y = ops[5]; st.moved = true; }
        else if (op === 'Td' || op === 'TD') { st.y = (st.y || 0) + (ops[1] || 0); if (op === 'TD') st.lead = -(ops[1] || 0); if (ops[0]) st.moved = true; }
        else if (op === 'TL') st.lead = ops[0] || 0;
        else if (op === 'T*') st.y = (st.y || 0) - (st.lead || 0);
        else if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
          if (op === "'" || op === '"') st.y = (st.y || 0) - (st.lead || 0);
          if (st.lastY !== null && Math.abs(st.y - st.lastY) > 0.5) st.out.push('\n');
          else if (st.moved && st.out.length && !/\s$/.test(st.out[st.out.length - 1])) st.out.push(' ');
          st.moved = false; st.lastY = st.y;
          const arg = ops[ops.length - 1];
          const items = op === 'TJ' && Array.isArray(arg) ? arg : [arg];
          for (const it of items) {
            if (typeof it === 'number') { if (it < -200 && st.out.length && !/\s$/.test(st.out[st.out.length - 1])) st.out.push(' '); continue; }
            if (it && typeof it.str === 'string') st.out.push(show(st.font, it.str));
          }
        } else if (op === 'Do' && depth < 3) {
          const xo = get(res && res.XObject) || {};
          const ref = xo[nameOf(ops[0])];
          const o = ref && objs.get(ref.ref);
          if (o && nameOf(o.value.Subtype) === 'Form') { const d = decode(o); if (d) runContent(d, get(o.value.Resources) || res, st, depth + 1); }
        }
        ops.length = 0;
      }
    };
    const out = pages.map(({ page, res }) => {
      const c = get(page.Contents);
      const list = Array.isArray(c) ? c : [page.Contents];
      const st = { font: null, y: 0, lastY: null, lead: 0, moved: false, out: [] };
      const data = Buffer.concat(list.map((r) => (r && r.ref !== undefined ? decode(objs.get(r.ref)) : null)).filter(Boolean).flatMap((b) => [b, Buffer.from('\n')]));
      if (data.length) runContent(data, get(res), st);
      return st.out.join('').replace(/\t/g, ' ').replace(/[  ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    });
    return { pages: out };
  } catch { return null; }
}

// ── Article headings and passages ───────────────────────────────────────────
// A heading line: "20. Training compensation", "19bis Registration and
// reporting of minors", "18.  SPECIAL PROVISIONS RELATING TO CONTRACTS".
// Not a paragraph: no full stop, colon or digit after the number's title.
const HEADING = /^(\d{1,2}(?:bis|ter|quater)?)\.?\s{1,4}([A-Za-z][A-Za-z ,’'()–-]{2,70})$/;
/** The headings of a document's pages, for its index: [{ ref: 'art. 20', title, page }], first sight of each. */
// A page where many lines end with a page number is a table of contents.
const TOC_LINES = 6;
const isContents = (text) => text.split('\n').filter((l) => /[A-Za-z]\s+\d{1,3}$/.test(l.trim())).length >= TOC_LINES;
function articleIndex(pages) {
  const seen = new Set();
  const out = [];
  pages.forEach((text, i) => {
    if (isContents(text)) return;
    for (const line of text.split('\n')) {
      const m = HEADING.exec(line.trim());
      if (!m) continue;
      const ref = `art. ${m[1]}`;
      if (seen.has(ref)) continue;
      seen.add(ref);
      out.push({ ref, title: m[2].trim(), page: i + 1 });
    }
  });
  return out;
}

// The passages the system relies on, for "compare with the previous edition".
// Each is found by its heading and ends where the next one starts.
const COMPARE = [
  { ref: 'art. 6', start: /\n6\.\s+registration periods\s*\n/gi, end: /\n7\.\s+player passport/i },
  { ref: 'art. 18', start: /\n18\.\s+special provisions relating to contra/gi, end: /\n18\s?bis\.?\s/i },
  { ref: 'art. 19', start: /\n19\.\s+protection of minors\s*\n/gi, end: /\n19\s?bis\.?\s/i },
  { ref: 'art. 20', start: /\n20\.\s+training compensation\s*\n/gi, end: /\n21\.\s+solidarity mechanism\s*\n/i },
  { ref: 'art. 21', start: /\n21\.\s+solidarity mechanism\s*\n/gi, end: /\n(?:0?9\.|21\s?bis\.?|22\.|jurisdiction\b|player participation)/i },
  { ref: 'Annexe 4', start: /\n1\.\s+objective\s*\n1\.\s+a player.s training and education/gi, end: /\n1\.\s+solidarity contribution\s*\n/i },
  { ref: 'Annexe 5', start: /\n1\.\s+solidarity contribution\s*\n/gi, end: /\nannexe\s*\n\s*rules for the status|\n1\.\s+scope\s*\n1\.\s+the rules for the status and transfer of futsal/i },
];
const COMPARE_MAX = 40000;
// Lines repeated on many pages (running heads, page numbers), and short
// side heads repeated on a few, are not text.
const FURNITURE_PAGES = 4;
const SHORT_WORDS = 4;
function furniture(pages) {
  const count = new Map();
  pages.forEach((p) => new Set(p.split('\n').map((l) => l.trim())).forEach((l) => count.set(l, (count.get(l) || 0) + 1)));
  const short = (l) => l.split(/\s+/).length <= SHORT_WORDS && !/[.,;:]$/.test(l) && !/^\d/.test(l);
  return new Set([...count].filter(([l, n]) => n >= FURNITURE_PAGES || (n >= 2 && short(l))).map(([l]) => l));
}
/** One passage of a document (by COMPARE ref), with the furniture taken out; null when its heading is not found. */
function passage(pages, ref) {
  const spec = COMPARE.find((c) => c.ref === ref);
  if (!spec) return null;
  const skip = furniture(pages);
  const text = `\n${pages.map((p) => p.split('\n').filter((l) => !skip.has(l.trim()) && /[A-Za-z]{2}/.test(l)).join('\n')).join('\n')}\n`;
  // The last heading that has its end after it (the table of contents comes first; a later annexe may repeat a title).
  const found = [...text.matchAll(spec.start)].reverse()
    .map((m) => ({ from: m.index + 1, end: text.slice(m.index + 2).search(spec.end) }))
    .find((x) => x.end >= 0);
  return found ? text.slice(found.from, found.from + 1 + found.end).slice(0, COMPARE_MAX).trim() : null;
}
// Paragraph numbers and spacing move between editions with the layout; the words are what is compared.
// Superscript ordinals ("23 rd") come out as words of their own; what follows the last full stop is side heads.
const MARKER = /^(\(?\d{1,2}[.)]|[a-z]\)|\([ivx]+\)|st|nd|rd|th|[–•-])$/;
const comparable = (s) => s.slice(0, s.lastIndexOf('.') + 1 || s.length).toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').split(/\s+/).filter((w) => w && !MARKER.test(w)).join('');

// Side heads that land inside a passage at a page break ("Training
// compensation", "Annexe 05") are words of the document's own headings: a
// run of only such words, present in one edition and not the other, is
// layout, not text. Any other difference, however small, is a difference.
const RESYNC = 25;
const MAX_SKIP = 60;
function noiseWords(pages) {
  const titles = articleIndex(pages).map((x) => x.title);
  return new Set(['annexe', 'annexes', ...titles.join(' ').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2)]);
}
/** Whether a run of letters is only heading words and numbers. */
function onlyNoise(run, vocab) {
  const ok = [true];
  for (let i = 1; i <= run.length; i++) {
    ok[i] = [...vocab].some((w) => i >= w.length && ok[i - w.length] && run.slice(i - w.length, i) === w)
      || (/\d/.test(run[i - 1]) && ok[i - 1]);
  }
  return !!ok[run.length];
}
function sameWords(x, y, vocab) {
  let i = 0; let j = 0;
  const skip = (s, at, other, oat) => {
    for (let k = 1; k <= MAX_SKIP && at + k <= s.length; k++) {
      if (s.slice(at + k, at + k + RESYNC) === other.slice(oat, oat + RESYNC) && onlyNoise(s.slice(at, at + k), vocab)) return k;
    }
    return 0;
  };
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { i++; j++; continue; }
    const kx = skip(x, i, y, j);
    if (kx) { i += kx; continue; }
    const ky = skip(y, j, x, i);
    if (ky) { j += ky; continue; }
    return false;
  }
  return onlyNoise(x.slice(i), vocab) && onlyNoise(y.slice(j), vocab);
}

/** "same text" | "text differs" (both passages) | "could not compare", per relied-on passage. Never what a difference means. */
function compareEditions(oldPages, newPages) {
  const vocab = noiseWords([...(oldPages || []), ...(newPages || [])]);
  return COMPARE.map(({ ref }) => {
    const a = oldPages && passage(oldPages, ref);
    const b = newPages && passage(newPages, ref);
    if (!a || !b) return { ref, result: 'cannot' };
    if (sameWords(comparable(a), comparable(b), vocab)) return { ref, result: 'same' };
    return { ref, result: 'differs', before: a.slice(0, QUOTE_CHARS), after: b.slice(0, QUOTE_CHARS) };
  });
}

// ── Stored files and text ───────────────────────────────────────────────────
/** A stored file back as a Buffer (files/{fileId} and its chunks), or null. */
async function loadFile(db, fileId) {
  if (!fileId) return null;
  const meta = await db.collection('files').doc(String(fileId)).get();
  if (!meta.exists) return null;
  const parts = Number(meta.data().parts) || 0;
  if (parts < 1 || parts > MAX_FILE_PARTS) return null;
  const chunks = await Promise.all(Array.from({ length: parts }, (_, i) => db.collection('files').doc(String(fileId)).collection('chunks').doc(String(i)).get()));
  if (chunks.some((c) => !c.exists)) return null;
  const m = /^data:([^;]+);base64,(.*)$/s.exec(chunks.map((c) => c.data().data).join(''));
  return m ? { buffer: Buffer.from(m[2], 'base64'), mimeType: m[1], name: meta.data().name || '' } : null;
}

/** Pages grouped into parts under PART_CHARS: [{ from, to, pages: [text] }]. */
function partsOf(pages) {
  return pages.reduce((parts, text, i) => {
    const last = parts[parts.length - 1];
    const size = last ? last.pages.reduce((n, p) => n + p.length, 0) : 0;
    if (last && size + text.length <= PART_CHARS) { last.pages.push(text.slice(0, PART_CHARS)); last.to = i + 1; return parts; }
    return [...parts, { from: i + 1, to: i + 1, pages: [text.slice(0, PART_CHARS)] }];
  }, []);
}

/** Every page of a document's stored text ([] when none). */
async function loadPages(db, id, textParts) {
  if (!textParts) return [];
  const parts = await Promise.all(Array.from({ length: textParts }, (_, i) => documentsCol(db).doc(id).collection(PARTS).doc(String(i)).get()));
  return parts.filter((p) => p.exists).flatMap((p) => p.data().pages || []);
}

/**
 * Reads the stored PDF of a row and keeps its text: { sha256, pages, textParts, index }.
 * A PDF with no readable text keeps textParts 0 ("file only").
 */
async function extractAndStore(db, id, fileId) {
  const file = await loadFile(db, fileId);
  if (!file) return { sha256: null, pages: null, textParts: 0, index: [], fileMissing: true };
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const text = file.mimeType === 'application/pdf' || file.buffer.subarray(0, 4).toString('latin1') === '%PDF' ? pdfText(file.buffer) : null;
  const pages = text ? text.pages : [];
  const readable = pages.some((p) => p.replace(/\s/g, '').length > 40);
  const parts = readable ? partsOf(pages) : [];
  await Promise.all(parts.map((p, i) => documentsCol(db).doc(id).collection(PARTS).doc(String(i)).set(p)));
  return { sha256, pages: text ? pages.length : null, textParts: parts.length, index: readable ? articleIndex(pages).slice(0, 400) : [] };
}

// ── Adding, marking, deleting ───────────────────────────────────────────────
const clean = (s, max = 300) => String(s || '').trim().slice(0, max);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

/**
 * Registers a document, or adds a file and facts to an existing row (a seed
 * row included). input: { id?, docKey?, title, kind, edition, circularNo,
 * issuedOn, inForceFrom, topics, pageUrl, pdfUrl, read, readNote, file }.
 * The file must already be stored (uploadFile). Answers the row.
 */
async function addDocument(db, input = {}, { by = '', now = new Date() } = {}) {
  const today = israelDate(now);
  const rows = await listDocuments(db, { today, withDeleted: true });
  const existing = input.id ? rows.find((r) => r.id === input.id) : null;
  if (input.id && !existing) throw new Error('document not found');
  const title = clean(input.title, 300) || (existing && existing.title);
  if (!title) throw new Error('a document needs a title');
  const edition = clean(input.edition, 60) || (existing && existing.edition) || '';
  const sameTitle = rows.find((r) => titleKey(r.title) === titleKey(title));
  const docKey = slug(input.docKey) || (existing && existing.docKey) || (sameTitle && sameTitle.docKey) || slug(titleKey(title));
  const id = (existing && existing.id) || slug(`${docKey}-${edition || today}`) || `doc-${now.getTime()}`;
  if (!existing && rows.some((r) => r.id === id && !r.deletedAt)) throw new Error('this edition is already in the library');
  const topics = Array.isArray(input.topics) && input.topics.length ? input.topics.filter((x) => TOPICS.includes(x))
    : (existing && existing.topics) || (sameTitle && sameTitle.topics) || topicsOfTitle(title);
  const row = {
    docKey, title,
    kind: KINDS.includes(input.kind) ? input.kind : (existing && existing.kind) || 'regulation',
    edition,
    circularNo: Number.isInteger(Number(input.circularNo)) && Number(input.circularNo) > 0 ? Number(input.circularNo) : (existing && existing.circularNo) || null,
    issuedOn: isDay(input.issuedOn) ? input.issuedOn : (existing && existing.issuedOn) || null,
    inForceFrom: isDay(input.inForceFrom) ? input.inForceFrom : (existing && existing.inForceFrom) || null,
    topics,
    pageUrl: /^https:\/\//.test(String(input.pageUrl || '')) ? clean(input.pageUrl, 500) : (existing && existing.pageUrl) || '',
    pdfUrl: /^https:\/\//.test(String(input.pdfUrl || '')) ? clean(input.pdfUrl, 500) : (existing && existing.pdfUrl) || '',
    read: READS.includes(input.read) ? input.read : (existing && existing.read) || 'no',
    readNote: input.readNote !== undefined ? clean(input.readNote, 500) : (existing && existing.readNote) || '',
    readOn: READS.includes(input.read) && input.read !== 'no' ? today : (existing && existing.readOn) || '',
    deletedAt: null,
    updatedAt: now.toISOString(), updatedBy: by,
    ...(existing ? {} : { addedAt: now.toISOString(), addedBy: by }),
  };
  const f = input.file;
  let fileFacts = {};
  if (f && f.fileId) {
    const facts = await extractAndStore(db, id, String(f.fileId));
    if (facts.fileMissing) throw new Error('the uploaded file was not found');
    const known = existing && existing.sha256;
    fileFacts = {
      file: { fileId: String(f.fileId), name: clean(f.name, 200), size: Number(f.size) || 0, type: clean(f.type, 80) || 'application/pdf', uploadedAt: clean(f.uploadedAt, 40) || now.toISOString(), uploadedBy: by },
      sha256: facts.sha256, pages: facts.pages, textParts: facts.textParts, index: facts.index,
      // The file is the one whose fingerprint the seed row carries, or another one.
      ...(known ? { sameAsChecked: known === facts.sha256 } : {}),
    };
  }
  await documentsCol(db).doc(id).set({ ...row, ...fileFacts }, { merge: true });
  const after = (await listDocuments(db, { today })).find((r) => r.id === id);
  return viewOf(after);
}

/** Marks what was read of a document: full, part or no, with a note. */
async function markRead(db, id, { read, readNote = '' } = {}, { by = '', now = new Date() } = {}) {
  if (!READS.includes(read)) throw new Error('read is full, part or no');
  const today = israelDate(now);
  const row = (await listDocuments(db, { today })).find((r) => r.id === id);
  if (!row) throw new Error('document not found');
  await documentsCol(db).doc(id).set({ docKey: row.docKey, title: row.title, read, readNote: clean(readNote, 500), readOn: read === 'no' ? '' : today, updatedAt: now.toISOString(), updatedBy: by }, { merge: true });
  return { id, read };
}

/** Deletes a row (a tombstone; the file stays, for the weekly backup and an undo by hand). */
async function deleteDocument(db, id, { by = '', now = new Date() } = {}) {
  const row = (await listDocuments(db, { today: israelDate(now) })).find((r) => r.id === id);
  if (!row) throw new Error('document not found');
  await documentsCol(db).doc(id).set({ docKey: row.docKey, title: row.title, deletedAt: now.toISOString(), deletedBy: by }, { merge: true });
  return { id, deleted: true };
}

/** "Compare with the previous edition" for one row: the relied-on passages, side by side when they differ. */
async function compareWithPrevious(db, id, { today = israelDate(new Date()) } = {}) {
  const rows = await listDocuments(db, { today });
  const row = rows.find((r) => r.id === id);
  if (!row) throw new Error('document not found');
  const older = rows.filter((r) => r.docKey === row.docKey && r.id !== id && effectiveDay(r) < effectiveDay(row))
    .sort((a, b) => effectiveDay(b).localeCompare(effectiveDay(a)))[0];
  if (!older) return { id, previous: null, results: [], note: 'No earlier edition of this document is in the library.' };
  const [a, b] = await Promise.all([loadPages(db, older.id, older.textParts), loadPages(db, row.id, row.textParts)]);
  if (!a.length || !b.length) return { id, previous: older.id, results: COMPARE.map(({ ref }) => ({ ref, result: 'cannot' })), note: 'Both editions need a stored file with text.' };
  return { id, previous: older.id, previousEdition: older.edition, results: compareEditions(a, b) };
}

// ── What a change touches (plan 7.5) ────────────────────────────────────────
const TRAINING_LAST_AGE = 23;
const ADULT_AGE = 18;
const REPR_WITHIN_DAYS = 365;
const DAY_MS = 86400000;
const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * Which players and deals a change in these topics touches:
 * { players: [{ id, name, why }], deals: [{ id, player, club, why }], screens: [path] }.
 * data: { players, deals, today, association? (windows: the association concerned) }. Pure.
 */
function touchedBy(topics, data) {
  const today = (data && data.today) || israelDate(new Date());
  const players = ((data && data.players) || []).filter((p) => p && !p.deletedAt);
  const byId = new Map(players.map((p) => [p.id, p]));
  const open = ((data && data.deals) || []).filter((d) => d && !d.deletedAt && !isClosedStage(String(d.stage || '')));
  const outP = new Map();
  const outD = new Map();
  const screens = new Set();
  const addP = (p, why) => outP.set(p.id, { id: p.id, name: playerName(p), why: [...new Set([...((outP.get(p.id) || {}).why || []), why])] });
  const addD = (d, why) => {
    const p = byId.get(d.playerId);
    outD.set(d.id, { id: d.id, player: p ? playerName(p) : '', club: d.clubName || '', why: [...new Set([...((outD.get(d.id) || {}).why || []), why])] });
  };
  const abroad = (d) => norm(d.leagueCountry) && norm(d.leagueCountry) !== 'israel';
  const yearAge = (p) => (p && /^\d{4}/.test(String(p.dob || '')) ? Number(today.slice(0, 4)) - Number(String(p.dob).slice(0, 4)) : null);
  for (const topic of topics || []) {
    if (topic === 'training') {
      screens.add('/fifa/calculator');
      open.filter((d) => abroad(d) && yearAge(byId.get(d.playerId)) !== null && yearAge(byId.get(d.playerId)) <= TRAINING_LAST_AGE).forEach((d) => addD(d, 'training'));
    } else if (topic === 'minors') {
      open.forEach((d) => {
        const p = byId.get(d.playerId);
        if (p && p.dob && ageOn(p.dob, today) < ADULT_AGE) { addP(p, 'minors'); addD(d, 'minors'); }
      });
    } else if (topic === 'transfers') {
      open.forEach((d) => addD(d, 'transfers'));
    } else if (topic === 'agents') {
      open.forEach((d) => addD(d, 'agents'));
      players.filter((p) => isDay(p.reprEnd) && p.reprEnd >= today && (Date.parse(p.reprEnd) - Date.parse(today)) / DAY_MS <= REPR_WITHIN_DAYS).forEach((p) => addP(p, 'agents'));
    } else if (topic === 'eligibility') {
      screens.add('/fifa/eligibility');
      players.filter((p) => Array.isArray(p.nationalities) && new Set(p.nationalities.map(norm).filter(Boolean)).size >= 2).forEach((p) => addP(p, 'eligibility'));
    } else if (topic === 'windows') {
      screens.add('/fifa/windows');
      const assoc = norm(data && data.association);
      open.filter((d) => !assoc || norm(d.leagueCountry) === assoc).forEach((d) => addD(d, 'windows'));
    }
  }
  return { players: [...outP.values()], deals: [...outD.values()], screens: [...screens] };
}

// ── Searching ───────────────────────────────────────────────────────────────
const words = (q) => norm(q).split(/\s+/).filter((w) => w.length > 1);
const rowMatches = (r, q) => {
  const hay = norm([r.title, r.edition, r.docKey, (r.topics || []).join(' '), r.circularNo ? `circular ${r.circularNo} ${r.circularNo}` : ''].join(' '));
  return words(q).every((w) => hay.includes(w));
};
/** Snippets of a document's pages that hold every word of the query: [{ page, text }]. */
function findInPages(pages, query, limit = MAX_HITS) {
  const ws = words(query);
  if (!ws.length) return [];
  return pages.map((text, i) => ({ text, page: i + 1 }))
    .filter(({ text }) => ws.every((w) => norm(text).includes(w)))
    .slice(0, limit)
    .map(({ text, page }) => {
      const at = Math.max(0, norm(text).indexOf(ws[0]) - SNIPPET_CHARS / 4);
      return { page, text: text.slice(at, at + SNIPPET_CHARS).trim() };
    });
}
/** The text of an article: the page its heading is on and the next one, from the stored index. */
function articlePages(pages, index, article) {
  const want = norm(article).replace(/^(article|art\.?)\s*/, '').replace(/[^0-9a-z]/g, '');
  const hit = (index || []).find((x) => x.ref.replace(/^art\.\s*/, '') === want);
  if (!hit) return [];
  return [hit.page, hit.page + 1].filter((n) => n <= pages.length).map((n) => ({ page: n, text: pages[n - 1].slice(0, QUOTE_CHARS / 2) }));
}

// ── Golda's tools ───────────────────────────────────────────────────────────
const { DISCLAIMER } = require('./regulations.js');
const RULE = 'Say what the library holds as returned: title, edition, state (current, upcoming with its in-force date, superseded), whether it was read and the link. A document with hasText false was not read by you: give its title, edition and link and say you have not read it. Quote only text that fifa_document returned in this turn, with its page; never a rule from memory or from the web. Findings are changes seen on FIFA\'s lists, not what they mean. End with the closing line.';

const TOOL_DEFS = [
  { name: 'fifa_library', description: 'The agency\'s FIFA document library: regulations, circulars and guides by edition. Each row: id, title, edition, state (current, upcoming with inForceFrom, superseded), topics, whether it was read (full, part, no), FIFA\'s page and PDF links, and hasText (its text is stored and fifa_document can quote it). Pass query to filter by title or circular number, topic to filter by topic (transfers, training, minors, agents, eligibility, windows, disciplinary, procedure, governance, national). A query is also searched in the stored texts (textHits, with document and page). Also returns the open findings of the weekly watch of FIFA\'s lists (new editions, new circulars).',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, topic: { type: 'string', enum: TOPICS } }, additionalProperties: true } },
  { name: 'fifa_document', description: 'Open one FIFA library document (documentId from fifa_library): the stored text of an article (article: "20", "18bis") or of the pages holding a phrase (query), with page numbers. A document with a stored PDF but no text layer comes back as the PDF itself, when small enough. A document with no stored file answers notStored with its title, edition and link: say you have not read it.',
    input_schema: { type: 'object', properties: { documentId: { type: 'string' }, article: { type: 'string' }, query: { type: 'string' } }, required: ['documentId'], additionalProperties: true } },
];
// Reading for every role.
const READ = ['fifa_library', 'fifa_document'];
const ACTIONS = {};

function tools(ctx) {
  const { db } = ctx || {};
  return {
    fifa_library: async (input = {}) => {
      const today = israelDate(new Date());
      const rows = await listDocuments(db, { today });
      const q = clean(input.query, 120);
      const topic = TOPICS.includes(input.topic) ? input.topic : '';
      const listed = rows.filter((r) => (!topic || (r.topics || []).includes(topic)) && (!q || rowMatches(r, q)));
      const textHits = [];
      if (q) {
        for (const r of rows.filter((x) => x.textParts > 0)) {
          if (textHits.length >= MAX_HITS) break;
          findInPages(await loadPages(db, r.id, r.textParts), q, 2).forEach((h) => textHits.push({ documentId: r.id, title: r.title, edition: r.edition, ...h }));
        }
      }
      const findings = await listFindings(db, { state: 'open' });
      return {
        today,
        documents: listed.map(viewOf).map(({ seed, sha256, textParts, ...v }) => v),
        ...(textHits.length ? { textHits: textHits.slice(0, MAX_HITS) } : {}),
        findings: findings.filter((f) => f.source === 'fifa-watch' || f.source === 'fifa-library').slice(0, 10).map((f) => ({ title: f.title, detail: f.detail, createdAt: f.createdAt })),
        rule: RULE,
        disclaimer: DISCLAIMER,
      };
    },
    fifa_document: async (input = {}) => {
      const today = israelDate(new Date());
      const row = (await listDocuments(db, { today })).find((r) => r.id === String(input.documentId || ''));
      if (!row) throw new Error('document not found: call fifa_library for the ids');
      const about = { documentId: row.id, title: row.title, edition: row.edition, state: row.state, pageUrl: row.pageUrl, pdfUrl: row.pdfUrl };
      if (!row.file) return { ...about, notStored: true, note: 'The PDF of this document is not in the library: you have not read it. Give the title, edition and link.', disclaimer: DISCLAIMER };
      if (row.textParts > 0) {
        const pages = await loadPages(db, row.id, row.textParts);
        const passages = input.article ? articlePages(pages, row.index, input.article) : findInPages(pages, input.query || '', 3);
        return {
          ...about,
          passages,
          ...(passages.length ? {} : { note: input.article ? 'That article heading was not found in the stored text. Try a phrase (query).' : 'Nothing found for that phrase. Try other words or an article.' }),
          index: (row.index || []).slice(0, 80).map((x) => `${x.ref} ${x.title} (p. ${x.page})`),
          rule: RULE,
          disclaimer: DISCLAIMER,
        };
      }
      // A stored PDF with no text layer: the PDF itself, when the model can take it.
      const file = await loadFile(db, row.file.fileId);
      if (!file) return { ...about, note: 'The stored file could not be read back.', disclaimer: DISCLAIMER };
      if (file.buffer.length > READ_MAX_BYTES || (row.pages || 0) > READ_MAX_PAGES) return { ...about, note: 'The file has no text layer and is too large to open here.', disclaimer: DISCLAIMER };
      return { __content: [
        { type: 'text', text: `FIFA library: "${row.title}", ${row.edition} (${row.state}). Quote it with its page. ${RULE} Closing line: ${DISCLAIMER}` },
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.buffer.toString('base64') } },
      ] };
    },
  };
}

/** Her lines about the library in the system prompt. */
function section(role) {
  void role;
  return '- FIFA library ("איזו מהדורה של ה-RSTP בתוקף", "מה כתוב בסעיף 20", "יש חוזר חדש של פיפ"א"): fifa_library lists the documents by edition, with their state, whether they were read, the link and the open changes found on FIFA\'s lists; fifa_document opens one (an article or a phrase) and gives the text with its page. Quote only what fifa_document returned, with the document, edition, article and page. A document with no stored file: give the title, edition and link and say you have not read it. Never state a rule from memory or from the web, and end with the closing line.';
}

module.exports = {
  TOOL_DEFS, READ, ACTIONS, tools, section, listDocuments, touchedBy, documentsCol, DOCS,
  SEED, viewOf, addDocument, markRead, deleteDocument, compareWithPrevious, compareEditions, passage,
  pdfText, articleIndex, findInPages, titleKey, topicsOfTitle, editionDay, effectiveDay, withStates, loadFile, TOPICS, KINDS, READS,
};
