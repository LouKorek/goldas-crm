// Golda's 25 languages (lib/golda-langs.js) and what draws them
// (lib/golda-fonts.js, lib/golda-graphic.js, lib/golda-doc-pdf.js): the words
// of a result, right to left Arabic and Persian with our goals on the right,
// dates through Intl in Western digits, a font for every letter of every
// fixed word, and the CV and the report as real PDFs in the new scripts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const langs = require('../golda-langs.js');
const g = require('../golda-graphic.js');
const fonts = require('../golda-fonts.js');
const v = require('../golda-visual.js');
const docPdf = require('../golda-doc-pdf.js');
const { resvgModule } = require('../youtube-thumb.js');

const RLM = '‏';
const NEW = langs.LANGS.filter((l) => l !== 'he' && l !== 'en');
const txt = (runs) => runs.map((r) => (r.dir === 'S' ? ' '.repeat(r.t) : r.t)).join('');

/** The digits of a line in the order the eye meets them from the left (runs are placed from the reading start). */
function digitsSeen(text) {
  const runs = g.lineRuns(text);
  const base = g.hasRtl(text) ? 'R' : 'L';
  const order = base === 'R' ? runs.slice().reverse() : runs;
  return order.map((r) => (r.dir === 'R' ? [...r.t].reverse().join('') : r.dir === 'S' ? ' ' : r.t)).join('').replace(/[^\d-]/g, '');
}

test('25 languages; three right to left; anything else → the fallback', () => {
  assert.equal(langs.LANGS.length, 25);
  assert.deepEqual(langs.LANGS.filter(langs.isRtl), ['he', 'ar', 'fa']);
  assert.equal(langs.langOf('ru'), 'ru');
  assert.equal(langs.langOf('SR'), 'sr');
  assert.equal(langs.langOf('sv'), 'en');
  assert.equal(langs.langOf('', 'he'), 'he');
  for (const l of NEW) {
    assert.ok(langs.wordsOf(l), `picture words for ${l}`);
    assert.ok(langs.docWordsOf(l), `document words for ${l}`);
    assert.ok(langs.captionOf(l), `caption for ${l}`);
    assert.ok(langs.RESULT[l], `result words for ${l}`);
  }
});

test('dates and numbers in Western digits, the language\'s own words', () => {
  for (const l of langs.LANGS) {
    const s = [langs.dateLong('2026-12-02', l), langs.dateRange('2026-12-06', '2026-12-12', l), langs.monthYear('2026-11', l), langs.dayMonth('2026-11-09', l), ...langs.dayNames(l)].join(' ');
    assert.doesNotMatch(s, /[٠-٩۰-۹०-९]/, `${l}: Western digits`);
    assert.doesNotMatch(s, /[‎‏؜  ]/, `${l}: no hidden marks or odd spaces`);
  }
  assert.equal(langs.dateLong('2026-12-02', 'de'), '2. Dezember 2026');
  assert.equal(langs.dateRange('2026-12-06', '2026-12-12', 'zh'), '2026年12月6日–12日');
  assert.equal(langs.dayNames('ru')[0], 'Воскресенье');
  assert.equal(langs.dayNames('sr')[1], 'Ponedeljak');   // Serbian in Latin script, like the web interface
  assert.equal(langs.plural('ru', 5, langs.docWordsOf('ru').goals), '5 голов');
  assert.equal(langs.plural('ru', 2, langs.docWordsOf('ru').goals), '2 гола');
  assert.equal(langs.plural('ar', 2, langs.docWordsOf('ar').goals), 'هدفان');
});

test('a result in many languages: the word, our goals first, the opponent', () => {
  const cases = {
    ru: ['Победа 2-1', 'Поражение 0-3', 'Ничья 1-1'], de: ['Sieg 2-1 gegen', 'Niederlage 0-3 gegen', 'Unentschieden 1-1 gegen'],
    fr: ['Victoire 2-1 contre', 'Défaite 0-3 contre', 'Match nul 1-1 contre'], el: ['Νίκη 2-1', 'Ήττα 0-3', 'Ισοπαλία 1-1'],
    tr: ['2-1 galibiyet', '0-3 mağlubiyet', '1-1 beraberlik'], zh: ['2-1 战胜', '0-3 负于', '1-1 战平'], ja: ['2-1で勝利', '0-3で敗戦', '1-1で引き分け'],
    ko: ['2-1 승리', '0-3 패배', '1-1 무승부'], hi: ['2-1 से जीत', '0-3 से हार', '1-1 से ड्रॉ'], sr: ['Pobeda 2-1', 'Poraz 0-3', 'Nerešeno 1-1'],
  };
  for (const [lang, [win, loss, draw]] of Object.entries(cases)) {
    const r = (ours, theirs) => g.resultText({ ours, theirs, opponent: 'Hapoel', lang });
    assert.ok(r(2, 1).includes(win) && r(2, 1).includes('Hapoel'), `${lang}: ${r(2, 1)}`);
    assert.ok(r(0, 3).includes(loss), `${lang}: ${r(0, 3)}`);
    assert.ok(r(1, 1).includes(draw), `${lang}: ${r(1, 1)}`);
    assert.doesNotMatch(r(2, 1), /‏/, `${lang}: left to right, no marks`);
  }
  assert.equal(g.resultText({ ours: 2, theirs: 1, lang: 'de' }), 'Sieg 2-1');
  assert.equal(g.resultText({ ours: 2, lang: 'ru' }), '');
  // Every result the tool writes is recognised as one, in every language.
  for (const lang of langs.LANGS) {
    for (const [o, t] of [[2, 1], [0, 3], [1, 1]]) {
      const s = g.resultText({ ours: o, theirs: t, opponent: 'Hapoel', lang });
      assert.match(s.replace(/‏/g, ''), langs.RESULT_WORD, `${lang}: ${s}`);
    }
  }
});

test('Arabic and Persian scores work like Hebrew: our goals on the right, win and loss', () => {
  const cases = [
    ['ar', 2, 1, `فوز 2${RLM}-${RLM}1 على الزمالك`], ['ar', 0, 3, `خسارة 0${RLM}-${RLM}3 أمام الزمالك`], ['ar', 1, 1, `تعادل 1${RLM}-${RLM}1 مع الزمالك`],
    ['fa', 2, 1, `پیروزی 2${RLM}-${RLM}1 مقابل استقلال`], ['fa', 0, 3, `شکست 0${RLM}-${RLM}3 مقابل استقلال`],
  ];
  for (const [lang, ours, theirs, want] of cases) {
    const opponent = lang === 'ar' ? 'الزمالك' : 'استقلال';
    const s = g.resultText({ ours, theirs, opponent, lang });
    assert.equal(s, want);
    // Seen from the left: the opponent's goals, the dash, ours: a win has the bigger number on the right, a loss the smaller.
    assert.equal(digitsSeen(s), `${theirs}-${ours}`, `${lang} ${ours}-${theirs}`);
  }
  // Golda's own Arabic and Persian text gets the same marks, once; ranges and English are left alone.
  assert.equal(g.rtlScores('فوز 3-0 على الأهلي، الأعمار 16-18، Won 2-1'), `فوز 3${RLM}-${RLM}0 على الأهلي، الأعمار 16-18، Won 2-1`);
  assert.equal(g.rtlScores(g.rtlScores('شکست 0:2')), `شکست 0${RLM}:${RLM}2`);
  assert.equal(g.rtlScores('ניצחון 3-0 על הפועל'), `ניצחון 3${RLM}-${RLM}0 על הפועל`);
});

test('Arabic lines: right to left, an English club in one piece, brackets kept with their words', () => {
  const runs = g.lineRuns('الأهلي  (Israel 1)');
  assert.deepEqual(runs.map((r) => r.dir), ['R', 'S', 'L']);
  assert.equal(runs[2].t, '(Israel 1)');
  const mixed = g.lineRuns('سجّل ضد Maccabi Haifa هدفين');
  assert.deepEqual(mixed.filter((r) => r.dir !== 'S').map((r) => [r.dir, r.t]), [['R', 'سجّل ضد'], ['L', 'Maccabi Haifa'], ['R', 'هدفين']]);
  // A mark stays on its letter; Persian's half-space joins a word, not splits it.
  assert.equal(g.lineRuns('پست‌های دیگر').filter((r) => r.dir === 'R').map((r) => r.t).join(' '), 'پست‌های دیگر');
  // The minute after a goal reads 67' in a right to left line too.
  assert.ok(txt(g.lineRuns("هدف في الدقيقة 67'")).includes("67'"));
});

test('each script gets its font; a neutral sign stays with the text around it', () => {
  const fam = (t, o = {}) => fonts.piecesOf(t, { role: 'body', cjk: fonts.F.sc, home: fonts.F.heebo, ...o }).map((p) => p.family);
  assert.deepEqual(fam('Иван'), [fonts.F.noto]);
  assert.deepEqual(fam('Γιώργος'), [fonts.F.noto]);
  assert.deepEqual(fam('محمد'), [fonts.F.arabic]);
  assert.deepEqual(fam('አበበ'), [fonts.F.ethiopic]);
  assert.deepEqual(fam('राहुल'), [fonts.F.deva]);
  assert.deepEqual(fam('손흥민'), [fonts.F.kr]);
  assert.deepEqual(fam('浦和レッズ', { cjk: fonts.F.jp }), [fonts.F.jp]);
  assert.deepEqual(fam('北京国安'), [fonts.F.sc]);
  assert.deepEqual(fam('Çağrı'), [fonts.F.heebo]);
  assert.deepEqual(fam('Иван Petrov'), [fonts.F.noto, fonts.F.heebo]);
  assert.equal(fonts.scriptOf('٣'), null);   // Arabic digits are neutral (we write Western ones)
});

test('every fixed word of every language has a font for each letter (no empty boxes)', { timeout: 120000 }, async () => {
  const { Resvg } = await resvgModule();
  const strings = (o) => (typeof o === 'string' ? [o] : typeof o === 'function' ? [] : o && typeof o === 'object' ? Object.values(o).flatMap(strings) : []);
  for (const lang of NEW) {
    const kit = await fonts.fontKit({ lang, Resvg });
    const all = [...strings(langs.W[lang]), ...strings(langs.DOC[lang]), ...langs.dayNames(lang), langs.dateRange('2026-11-29', '2026-12-05', lang),
      ...[[2, 1], [0, 3], [1, 1]].map(([o, t]) => g.resultText({ ours: o, theirs: t, opponent: 'Hapoel', lang }))];
    for (const s of all) {
      for (const role of ['body', 'display']) g.shapeLine(s.replace(/\{\w+\}/g, '7'), { size: 40, role, measure: kit.measure, hasDisplay: kit.display });
    }
    assert.deepEqual([...kit.missing], [], `${lang}: letters with no font`);
  }
});

test('a letter no font has is named, not drawn as a box', async () => {
  const { Resvg } = await resvgModule();
  const kit = await fonts.fontKit({ lang: 'zh', Resvg });
  g.shapeLine('龘', { size: 40, measure: kit.measure });   // outside the subset of common characters
  assert.ok(kit.missing.has('龘'));
  assert.match(fonts.missingError(kit.missing).message, /U\+9F98/);
});

test('a table picture in each script draws, with nothing missing', { timeout: 120000 }, async () => {
  const sample = {
    ru: ['Иван Петров', 'Спартак Москва'], el: ['Γιώργος Παπαδόπουλος', 'Ολυμπιακός'], ar: ['محمد أبو خضير', 'الأهلي'], fa: ['مهدی طارمی', 'پرسپولیس'],
    am: ['አበበ ቢቂላ', 'ቅዱስ ጊዮርጊስ'], hi: ['राहुल शर्मा', 'मोहन बागान'], zh: ['王大雷', '北京国安'], ja: ['田中 碧', '浦和レッズ'], ko: ['손흥민', '전북 현대'], tr: ['Çağrı Öztürk', 'Fenerbahçe'],
  };
  for (const [lang, [name, club]] of Object.entries(sample)) {
    const w = langs.docWordsOf(lang);
    const spec = v.tableSpec({ title: w.title, columns: [w.player, w.club, w.match], rows: [[name, club, g.resultText({ ours: 2, theirs: 1, opponent: club, lang })]] });
    const r = await v.renderVisual({ kind: 'table', lang, spec, today: '2026-12-02' });
    assert.equal(r.images.length, 1, lang);
    assert.equal(r.images[0].bytes[0], 0xFF, lang);
  }
});

test('a long word in a narrow column wraps onto more lines; nothing is cut', () => {
  const lines = v.cellLines('Mönchengladbachfußballspieler gegen Hapoel', { maxWidth: 300, weight: 400 });
  assert.ok(lines.length >= 2 && lines.length <= 3);
  assert.ok(!lines.some((l) => l.cut), 'nothing cut');
  const joined = lines.map((l) => txt(l.runs)).join('').replace(/-/g, '').replace(/\s+/g, '');
  assert.equal(joined, 'MönchengladbachfußballspielergegenHapoel');
});

// ── the CV and the monthly report in the new languages ──

const LOGO = (() => {
  const f = path.join(__dirname, '..', '..', '..', '..', 'apps', 'web', 'public', 'logo.png');
  return fs.existsSync(f) ? `data:image/png;base64,${fs.readFileSync(f).toString('base64')}` : null;
})();
const PLAYER = {
  playerName: 'محمد أبو خضير', dob: '2001-05-12', height: 182, foot: 'Right', primaryPosition: 'Centre-Back', secondaryPositions: ['Right-Back'],
  nationalities: ['Egypt'], natTeamStatus: 'Former Youth', currentClub: 'الأهلي', notes: 'لاعب وسط سريع.',
  videoLink: 'https://youtu.be/abcdefghijk', profileLink: 'transfermarkt.com/x',
};
const pdfText = (b) => b.toString('latin1');

test('the CV in Arabic, Chinese and Hindi: a real PDF with its title, two links and the footer', { timeout: 120000 }, async () => {
  for (const lang of ['ar', 'zh', 'hi']) {
    const r = await docPdf.cvPdf(PLAYER, { lang, logo: LOGO, today: '2026-12-02', season: { label: '2026/27', apps: 12, minutes: 840, goals: 3, assists: 2 } });
    const s = pdfText(r.buffer);
    assert.equal(s.slice(0, 8), '%PDF-1.4');
    assert.match(s, /%%EOF\n$/);
    assert.equal(r.pages, 1);
    assert.equal((s.match(/\/Subtype \/Link/g) || []).length, 2, lang);
    assert.match(s, /\/URI \(https:\/\/youtube\.com\/watch\?v=abcdefghijk\)/);
    assert.match(s, /\/URI \(https:\/\/transfermarkt\.com\/x\)/);
    assert.match(s, /\/Title <FEFF/);   // the name, in UTF-16
    assert.equal(r.filename, 'محمد أبو خضير - Gold A&S.pdf');
  }
});

test('a long CV and a busy month go on over pages, each page numbered', { timeout: 120000 }, async () => {
  const long = { ...PLAYER, notes: Array.from({ length: 40 }, () => 'لاعب وسط سريع يجيد التمرير الطويل والضغط العالي ويتحدث ثلاث لغات.').join('\n') };
  const cv = await docPdf.cvPdf(long, { lang: 'ar', logo: null, today: '2026-12-02' });
  assert.ok(cv.pages >= 2);
  assert.match(pdfText(cv.buffer), new RegExp(`/Count ${cv.pages} `));
  const sheet = new docPdf.Sheet({ lang: 'ru', kit: await fonts.fontKit({ lang: 'ru', Resvg: (await resvgModule()).Resvg }), name: 'Иван', today: '2026-12-02' });
  sheet.newPage(); sheet.newPage();
  sheet.footers();
  assert.ok(sheet.pages[1].parts.join('').includes('Стр.'), 'the page number is on the page');
  const matches = Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`, title: g.resultText({ ours: i % 3, theirs: 1, opponent: 'Борусия Мёнхенгладбах', lang: 'ru' }), competition: 'Лига Европы', minutes: 90, goals: 0, assists: 0 }));
  const rep = await docPdf.reportPdf({ playerName: 'Иван Петров', currentClub: 'Спартак' }, { month: '2026-11', matches, monthTotals: { apps: 30 }, did: ['Отправили профиль'], next: 'Ждём ответа.' }, { lang: 'ru', today: '2026-12-02' });
  assert.ok(rep.pages >= 2, 'all 30 matches, over two pages');
  assert.equal(rep.filename, 'Иван Петров - ноябрь 2026 г. - Gold A&S.pdf');
});

test('the CV words: national team, season line, age and the image size of the logo', () => {
  const L = langs.docWordsOf('de');
  assert.equal(docPdf.nationalTeam({ natTeamCountry: 'Germany', natTeamStatus: 'Former Youth' }, L), langs.fill(L.natFormerYouth, { c: 'Germany' }));
  assert.equal(docPdf.nationalTeam({ nationalities: ['Germany'], natTeamStatus: 'None' }, L), '');
  assert.deepEqual(docPdf.seasonLine({ label: '2026/27', apps: 1, goals: 0, assists: 2, minutes: 90 }, 'ru'), { label: 'Сезон 2026/27', value: '1 матч  ·  90 мин  ·  0 голов  ·  2 передачи' });
  assert.equal(docPdf.seasonLine({ label: '2026/27' }, 'ru'), null);
  assert.equal(docPdf.ageOf('2001-12-03', '2026-12-02'), 24);
  assert.equal(docPdf.ageOf('2001-12-02', '2026-12-02'), 25);
  if (LOGO) assert.deepEqual(docPdf.imageSize(LOGO) && [docPdf.imageSize(LOGO).w > 0, docPdf.imageSize(LOGO).href.startsWith('data:image/')], [true, true]);
});

test('playerCvPdf and playerReportPdf send the new languages to the new builder, he and en stay on jsPDF', { timeout: 120000 }, async () => {
  const { playerCvPdf, playerReportPdf } = require('../golda-pdf.js');
  let jspdf = 0;
  const load = () => { jspdf++; throw new Error('jsPDF was asked'); };
  const cv = await playerCvPdf({ id: 'p', fullName: 'Иван Петров', currentClub: 'Спартак' }, { lang: 'ru', load, logo: null, season: null, today: '2026-12-02' });
  assert.equal(cv.filename, 'Иван Петров - Gold A&S.pdf');
  const rep = await playerReportPdf({ id: 'p', fullName: 'Ιβάν' }, '2026-11', { lang: 'el', load, logo: null, matches: [], report: { did: ['Ένα'], next: 'Δύο' }, today: '2026-12-02' });
  assert.equal(rep.buffer.slice(0, 5).toString(), '%PDF-');
  assert.equal(jspdf, 0);
  await assert.rejects(playerCvPdf({ id: 'p', fullName: 'A' }, { lang: 'sv', load, logo: null, season: null }), /jsPDF was asked/);   // an unknown language → English
});

test('a PDF of pages: a valid cross-reference table', () => {
  const tiny = require('jpeg-js').encode({ data: Buffer.alloc(4 * 4 * 4, 255), width: 4, height: 4 }, 80).data;
  const b = docPdf.pdfOfPages([{ jpeg: Buffer.from(tiny), width: 4, height: 4, links: [{ x: 10, y: 20, w: 30, h: 40, url: 'https://x.com/a b' }] }], { title: 'A (b)', date: new Date('2026-12-02T10:00:00Z') });
  const s = pdfText(b);
  const xref = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(xref, xref + 4), 'xref');
  // Each object starts where the table says.
  const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.equal(s.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
  assert.match(s, /\/Title \(A \\\(b\\\)\)/);
  assert.match(s, /\/URI \(https:\/\/x\.com\/a%20b\)/);
  assert.match(s, /\/Rect \[10\.00 781\.89 40\.00 821\.89\]/);
});

test('Serbian is written in Latin script, as on the website; what people write is recognised in either script', () => {
  const CYR = /[Ѐ-ӿ]/;
  const all = JSON.stringify([langs.W.sr, langs.DOC.sr, langs.RESULT.sr.w, langs.NAMES.sr]);
  assert.doesNotMatch(all, CYR);
  const c = langs.CAPTION.sr;
  assert.doesNotMatch([...c.signing('Marko', 'Partizan'), c.goal('Marko', true, 2, 'Vojvodina', 70), c.result('2-1'), ...c.birthday('Marko', false, 18)].join(' '), CYR);
  assert.match(c.goal('Ana', true, 1, '', 0), /postigla gol/);
  assert.equal(langs.dateLong('2026-11-30', 'sr'), '30. novembar 2026.');
  assert.match(langs.localeOf('sr'), /^sr-Latn-RS-/);
  for (const s of ['Pobeda 2-1, protivnik: Partizan', 'Победа 2-1, противник: Партизан']) assert.ok(langs.RESULT_WORD.test(s), s);
  assert.ok(langs.GAME_WORD.test('2-1 protiv Partizana'));
});
