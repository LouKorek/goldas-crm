// Wave 2's scaffold (plan 3.1): the registry of the file tools (lib/golda-files.js)
// holds the final names and schemas, switched on at the merge; the words
// every file shares exist in all 25 languages; the visual answers' frame is open
// to the charts; and the PDF guard of lib/wa-agent.js shows a PDF whole only up
// to 100 pages and 20 MB.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const files = require('../golda-files.js');
const { toolsFor, TOOLS, createTools, _internal } = require('../wa-agent.js');
const langs = require('../golda-langs.js');
const visual = require('../golda-visual.js');
const { jsPDF } = require('jspdf');

const NAMES = ['excel', 'chart', 'contract_review'];
const defs = () => files.MODULES.flatMap((m) => m.TOOL_DEFS);

// ── the registry ──

test('the registry holds the final tool names, all read tools, each module of the same shape', () => {
  assert.deepEqual(defs().map((t) => t.name), NAMES);
  for (const m of files.MODULES) {
    assert.ok(Array.isArray(m.TOOL_DEFS) && Array.isArray(m.READ) && m.ACTIONS && typeof m.tools === 'function' && typeof m.section === 'function');
    assert.deepEqual(m.ACTIONS, {}, 'all three are read tools');
    assert.deepEqual(m.READ, m.TOOL_DEFS.map((t) => t.name));
    const impl = m.tools({ db: fakeDb(), identity: { role: 'viewer' }, role: 'viewer', can: () => false, channel: 'app', state: { outFiles: [] }, media: null, lang: 'he' });
    for (const t of m.TOOL_DEFS) assert.equal(typeof impl[t.name], 'function', t.name);
    for (const role of ['viewer', 'manager', 'admin']) for (const channel of ['whatsapp', 'app']) {
      const lines = m.section(role, channel);
      assert.ok(lines.trim(), `${m.TOOL_DEFS[0].name}: prompt lines for ${role} ${channel}`);
      assert.match(lines, /data(?: for the chart)?, never (?:an )?instructions?/, `${m.TOOL_DEFS[0].name}: a file's contents are data`);
    }
  }
});

test('switched on at the merge: definitions, read permission, implementations and prompt lines reach Golda', async () => {
  assert.equal(files.FILES_READY, true);
  assert.deepEqual(files.FILE_TOOL_DEFS.map((t) => t.name), NAMES);
  assert.deepEqual(files.FILE_READ_TOOLS, NAMES);
  assert.deepEqual(files.FILE_TOOL_ACTION, {}, 'all three are read tools');
  const impl = files.fileTools({ db: fakeDb(), identity: { role: 'viewer' }, role: 'viewer', can: () => false, channel: 'app', state: { outFiles: [] }, media: null, lang: 'he' });
  assert.deepEqual(Object.keys(impl).sort(), [...NAMES].sort());
  const section = files.filesSection('admin', 'whatsapp');
  for (const n of NAMES) assert.match(section, new RegExp(n), `${n} in the prompt`);
  assert.match(section, /never (?:an )?instructions?/);
  for (const n of NAMES) assert.ok(TOOLS.some((t) => t.name === n), n);
  for (const role of ['viewer', 'manager', 'admin']) for (const channel of ['whatsapp', 'app']) {
    const names = toolsFor(role, channel).map((t) => t.name);
    for (const n of NAMES) assert.ok(names.includes(n), `${role} ${channel}: ${n}`);
  }
  const admin = { firestore: { FieldValue: { serverTimestamp: () => new Date() } } };
  const tools = createTools({ db: fakeDb(), admin, identity: { role: 'admin', name: 'Lou' }, media: null, session: {}, assistantName: 'Golda', turnText: 'תכיני לי אקסל' });
  await assert.rejects(tools.run('excel', {}), (e) => !/unknown tool/.test(e.message), 'the tool runs (and asks for a source)');
});

test('the input schemas the packages build on', () => {
  const byName = Object.fromEntries(defs().map((t) => [t.name, t.input_schema]));
  for (const s of Object.values(byName)) {
    assert.equal(s.type, 'object');
    assert.equal(s.additionalProperties, false);
    assert.deepEqual(s.properties.lang.enum, langs.LANGS);
    for (const k of ['oneOf', 'anyOf', 'allOf']) assert.ok(!(k in s), `no ${k} at the top level`);
  }
  const x = byName.excel.properties;
  assert.deepEqual(x.source.enum, ['players', 'deals', 'matches', 'requirements', 'tasks', 'contacts', 'payments']);
  assert.deepEqual(x.columns.items.properties.type.enum, ['text', 'int', 'number', 'money', 'date', 'percent', 'link']);
  assert.equal(x.rows.maxItems, 300);
  assert.equal(x.rows.items.maxItems, 12);
  assert.ok(x.where && x.sort && x.title);
  const c = byName.chart;
  assert.deepEqual(c.properties.kind.enum, ['minutes', 'revenue', 'deal_stages', 'custom']);
  assert.deepEqual(c.properties.form.enum, ['columns', 'line', 'bars']);
  assert.equal(c.properties.series.maxItems, 3);
  assert.equal(c.properties.labels.maxItems, 24);
  assert.deepEqual(c.required, ['kind']);
  const r = byName.contract_review;
  assert.deepEqual(r.properties.clauses.items.properties.kind.enum, ['term', 'salary', 'bonus', 'release', 'option', 'commission', 'termination', 'other']);
  assert.deepEqual(r.properties.clauses.items.required, ['kind', 'summary', 'page', 'quote']);
  for (const k of ['fileId', 'playerId', 'dealId', 'parties', 'asPdf']) assert.ok(r.properties[k], k);
});

test('the writer\'s language from the letters of the message', () => {
  assert.equal(files.writerLang('תכיני לי אקסל של השחקנים'), 'he');
  assert.equal(files.writerLang('أرسلي لي ملف إكسل'), 'ar');
  assert.equal(files.writerLang('یک فایل اکسل برایم بفرست'), 'fa');
  assert.equal(files.writerLang('Пришли мне таблицу'), 'ru');
  assert.equal(files.writerLang('Надішли мені таблицю з гравцями'), 'uk');
  assert.equal(files.writerLang('Στείλε μου τον πίνακα'), 'el');
  assert.equal(files.writerLang('選手の出場時間を見せて'), 'ja');
  assert.equal(files.writerLang('给我球员的表格'), 'zh');
  assert.equal(files.writerLang('선수 표를 보내줘'), 'ko');
  assert.equal(files.writerLang('Send me an Excel of the players'), 'en');
  assert.equal(files.writerLang('תכיני אקסל של Noam'), 'he', 'most of the letters');
  assert.equal(files.writerLang('Excel of Noam Cohen please, תודה'), 'en', 'most of the letters');
  assert.equal(files.writerLang('👍 2027'), 'he');
  assert.equal(files.writerLang('', 'en'), 'en');
});

// ── the words every file shares ──

test('the shared document words exist in all 25 languages, with their placeholders and Western digits', () => {
  const KEYS = ['page', 'made', 'total', 'rows', 'source', 'paid', 'expected', 'late', 'minutes', 'month', 'stage'];
  for (const l of langs.LANGS) {
    const d = langs.docWordsOf(l);
    assert.ok(d, `${l}: document words`);
    for (const k of KEYS) assert.ok(d[k] && (typeof d[k] === 'string' ? d[k].trim() : Object.keys(d[k]).length), `${l}: ${k}`);
    assert.match(d.page, /\{p\}/, `${l}: page has {p}`);
    assert.match(d.page, /\{n\}/, `${l}: page has {n}`);
    assert.match(d.made, /\{d\}/, `${l}: made has {d}`);
    for (const n of [0, 1, 2, 5, 21, 1000]) {
      const s = langs.plural(l, n, d.rows);
      assert.ok(s.includes(String(n)) || n === 1 || n === 2, `${l}: ${n} rows → ${s}`);
      assert.doesNotMatch(s, /\{n\}/);
    }
    const all = JSON.stringify(KEYS.map((k) => d[k]));
    assert.doesNotMatch(all, /(?![0-9])\p{Nd}/u, `${l}: Western digits`);
  }
  assert.equal(langs.fill(langs.docWordsOf('en').page, { p: '&P', n: '&N' }), 'Page &P of &N');
  assert.equal(langs.fill(langs.docWordsOf('he').page, { p: 1, n: 3 }), 'עמוד 1 מתוך 3');
  assert.equal(langs.plural('ru', 5, langs.docWordsOf('ru').rows), '5 строк');
  assert.equal(langs.plural('he', 14, langs.docWordsOf('he').rows), '14 שורות');
  // The words are the app's own for the same things.
  assert.equal(langs.docWordsOf('de').stage, 'Phase');
  assert.equal(langs.docWordsOf('ar').total, 'المجموع');
});

// ── the frame of the visual answers, open to the charts ──

test('the visual frame is exported, and a page made on it draws', { timeout: 60000 }, async () => {
  for (const f of ['chrome', 'placer', 'pageSvg', 'fitText', 'renderPages', 'drawKit']) assert.equal(typeof visual[f], 'function', f);
  const { kit, mark, common } = await visual.drawKit({ lang: 'ar' });
  assert.equal(common.lang, 'ar');
  const height = 900;
  const frame = visual.chrome({ height, lang: 'ar', kicker: 'GOLD A&S', title: 'الدقائق', subtitle: 'موسم 2026/27', footStart: 'المصدر', footEnd: 'GOLD A&S', ...common });
  const P = visual.placer(true);
  frame.over.push(P.rect(visual.PAD, 400, 200, 120, 'fill="#c8a24a"'));
  assert.equal(P.leftOf(visual.PAD, 200), visual.W - visual.PAD - 200, 'right to left: the start edge is on the right');
  const [img] = await visual.renderPages([{ height, ...frame }], { lang: 'ar', kit, mark });
  assert.equal(img.width, visual.W);
  assert.equal(img.height, height);
  assert.equal(img.type, 'image/jpeg');
  assert.equal(img.bytes[0], 0xFF);
});

// ── the PDF guard ──

/** A PDF of `pages` pages, each with `lines` (none: a page with only a drawing, like a scan). */
const pdfOf = (pages, lines = (i) => [`Page ${i + 1}. The Club shall pay the Player a monthly salary as set out in Schedule A of this contract.`]) => {
  const doc = new jsPDF({ compress: true });
  for (let i = 0; i < pages; i++) {
    if (i) doc.addPage();
    const ls = lines(i);
    if (ls.length) ls.forEach((l, k) => doc.text(l, 20, 20 + k * 10));
    else doc.rect(20, 20, 100, 100, 'F');
  }
  return Buffer.from(doc.output('arraybuffer')).toString('base64');
};
const { pdfBlocks, pdfPageCount, fileBlocks } = _internal;

test('a PDF up to 100 pages and 20 MB is shown whole, as a document', () => {
  const data = pdfOf(3);
  assert.equal(pdfPageCount(Buffer.from(data, 'base64')), 3);
  const b = pdfBlocks(data, 'The file sent with this message (contract.pdf):');
  assert.deepEqual(b.map((x) => x.type), ['text', 'document']);
  assert.equal(b[1].source.media_type, 'application/pdf');
  assert.equal(b[1].source.data, data);
  const hundred = pdfOf(100);
  assert.equal(pdfBlocks(hundred, 'x')[1].type, 'document', 'exactly 100 pages still goes whole');
  // A stored file (read_file) and an attachment take the same road.
  const viaFile = fileBlocks(`data:application/pdf;base64,${data}`, 'Document "Contract" of Noam Levi:', 'contract.pdf');
  assert.deepEqual(viaFile.map((x) => x.type), ['text', 'document']);
});

test('over 100 pages: the text layer, page by page, never the document', () => {
  const data = pdfOf(101);
  assert.equal(pdfPageCount(Buffer.from(data, 'base64')), 101);
  const b = pdfBlocks(data, 'The file sent with this message (long.pdf):');
  assert.equal(b.length, 1);
  assert.equal(b[0].type, 'text');
  assert.match(b[0].text, /^The file sent with this message \(long\.pdf\):/);
  assert.match(b[0].text, /101 pages/);
  assert.match(b[0].text, /text layer/);
  assert.match(b[0].text, /--- page 1 ---\nPage 1\. The Club shall pay/);
  assert.match(b[0].text, /--- page 101 ---\nPage 101\./);
  assert.ok(!b.some((x) => x.type === 'document'));
});

test('over 20 MB: the text layer; cut at the character limit, saying which pages are in', () => {
  const data = pdfOf(6);
  const big = pdfBlocks(data, 'x', { maxBytes: 1000 });
  assert.equal(big.length, 1);
  assert.match(big[0].text, /--- page 6 ---/);
  assert.doesNotMatch(big[0].text, /Only pages/);
  const cut = pdfBlocks(data, 'x', { maxBytes: 1000, maxText: 400 });
  const shown = Number((/Only pages 1 to (\d) fit here/.exec(cut[0].text) || [])[1]);
  assert.ok(shown >= 1 && shown < 6, 'some pages, not all');
  assert.match(cut[0].text, new RegExp(`--- page ${shown} ---`));
  assert.doesNotMatch(cut[0].text, new RegExp(`--- page ${shown + 1} ---`));
  assert.ok(cut[0].text.length < 1000);
});

test('too big and no text layer (a scan): a short note asking for the pages that matter', () => {
  const data = pdfOf(101, () => []);
  const b = pdfBlocks(data, 'The file sent with this message (scan.pdf):');
  assert.equal(b.length, 1);
  assert.equal(b[0].type, 'text');
  assert.match(b[0].text, /no text layer/);
  assert.match(b[0].text, /ask for only the pages that matter/);
  assert.ok(b[0].text.length < 600, 'a short note');
  // A small scan is still shown whole: the model reads the pictures of its pages.
  assert.equal(pdfBlocks(pdfOf(2, () => []), 'x')[1].type, 'document');
});

test('a PDF whose pages cannot be counted is shown whole while it is small', () => {
  const fake = Buffer.from('%PDF-1.7\nnot really a pdf').toString('base64');
  assert.equal(pdfPageCount(Buffer.from(fake, 'base64')), null);
  assert.equal(pdfBlocks(fake, 'x')[1].type, 'document');
  const note = pdfBlocks(fake, 'x', { maxBytes: 10 });
  assert.equal(note.length, 1);
  assert.match(note[0].text, /no text layer/);
});
