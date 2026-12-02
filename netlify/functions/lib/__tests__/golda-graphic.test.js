// The Instagram picture itself (lib/golda-graphic.js): a real JPEG at the
// right size, under the limit, in Hebrew and English, with a long name, with
// and without a photo; the direction of mixed lines; the caption; birthdays.
const test = require('node:test');
const assert = require('node:assert/strict');
const jpeg = require('jpeg-js');
const g = require('../golda-graphic.js');

const NOAM = { kind: 'signing', lang: 'he', name: 'נועם ברזילי', club: 'מכבי נתניה' };
const LONG_EN = { kind: 'goal', lang: 'en', name: 'Alexandros Konstantinopoulos-Papadimitriou Junior', opponent: 'Hapoel Tel Aviv', goals: 2, teamGoals: 2, opponentGoals: 1, minute: '67', competition: 'Premier League' };
const LONG_HE = { kind: 'birthday', lang: 'he', name: 'אלכסנדרוס קונסטנטינופולוס-פפדימיטריו הבן', age: 23 };

// A plain test photo: a tall JPEG drawn here (no outside image).
function photo(w = 900, h = 1200) {
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; data[i] = 40 + (x % 200); data[i + 1] = 90; data[i + 2] = 60 + (y % 150); data[i + 3] = 255; }
  return jpeg.encode({ data, width: w, height: h }, 80).data;
}

const isJpeg = (b) => b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;

test('a post and a story are JPEGs of the right size, well under 5 MB', async () => {
  for (const size of ['post', 'story']) {
    const r = await g.renderGraphic({ facts: NOAM, size });
    assert.equal(r.type, 'image/jpeg');
    assert.ok(isJpeg(r.bytes));
    const img = jpeg.decode(r.bytes, { useTArray: true });
    assert.deepEqual([img.width, img.height], [g.SIZES[size].w, g.SIZES[size].h]);
    assert.ok(r.bytes.length < 5 * 1024 * 1024 && r.bytes.length <= g.MAX_BYTES);
    assert.equal(r.photoUsed, false);
  }
});

test('every kind, Hebrew and English, a long name, with a photo: nothing throws', async () => {
  const shot = photo();
  for (const facts of [NOAM, LONG_EN, LONG_HE, { kind: 'custom', lang: 'en', name: 'Noam Barzilai', headline: 'First call-up to the national team' }]) {
    const r = await g.renderGraphic({ facts, size: 'story', photo: shot });
    assert.equal(r.photoUsed, true, facts.kind);
    assert.ok(r.bytes.length > 10000 && r.bytes.length < 5 * 1024 * 1024);
  }
});

test('a photo that cannot be read gives the card of words, not an error', async () => {
  const r = await g.renderGraphic({ facts: NOAM, size: 'post', photo: Buffer.from('not an image') });
  assert.equal(r.photoUsed, false);
  assert.ok(isJpeg(r.bytes));
});

test('the words on the picture come from the facts only', () => {
  const s = g.graphicTexts(NOAM);
  assert.equal(s.name, 'נועם ברזילי');
  assert.ok(s.details.some((d) => d.text === 'מכבי נתניה'));
  const goal = g.graphicTexts(LONG_EN);
  assert.equal(goal.hero, 'BRACE');
  assert.deepEqual(goal.details.map((d) => d.text), ['vs Hapoel Tel Aviv', "Won 2-1 · 67' · Premier League"]);
  const bare = g.graphicTexts({ kind: 'goal', lang: 'he', name: 'נועם', opponent: 'הפועל' });
  assert.deepEqual(bare.details.map((d) => d.text), ['נגד הפועל']);   // no score or minute that was not given
});

test('a Hebrew line with an English club reads right to left, the club in one piece', () => {
  // runs in reading order; a space between them is its own run (S), placed by the drawer
  assert.deepEqual(g.lineRuns('נגד Hapoel Tel Aviv', 'rtl'), [{ t: 'נגד', dir: 'R' }, { t: 1, dir: 'S' }, { t: 'Hapoel Tel Aviv', dir: 'L' }]);
  assert.deepEqual(g.lineRuns('vs מכבי חיפה', 'ltr'), [{ t: 'vs', dir: 'L' }, { t: 1, dir: 'S' }, { t: 'מכבי חיפה', dir: 'R' }]);
});

test('Hebrew mixed with English and numbers: a list separator ends the English part, a number keeps its sign', () => {
  const show = (s) => g.lineRuns(s).map((r) => `${r.dir}:${r.t}`);
  // "CRM, 2.12.2026" is two parts read right to left, not one English block glued to the Hebrew
  assert.deepEqual(show('מתוך ה-CRM, 2.12.2026'), ['R:מתוך ה', 'N:-', 'L:CRM', 'N:,', 'S:1', 'L:2.12.2026']);
  assert.deepEqual(show('בית · Omri Ben-David · Teddy'), ['R:בית', 'S:1', 'N:·', 'S:1', 'L:Omri Ben-David', 'S:1', 'N:·', 'S:1', 'L:Teddy']);
  // joiners inside a name or a number keep it whole
  assert.deepEqual(show("שחקן ב-Ironi Modi'in (U17)"), ['R:שחקן ב', 'N:-', "L:Ironi Modi'in (U17)"]);
  assert.deepEqual(show('מכבי חיפה (נוער) נגד Hapoel'), ['R:מכבי חיפה (נוער) נגד', 'S:1', 'L:Hapoel']);
  assert.deepEqual(show('אימון נערים (Kfar Saba)'), ['R:אימון נערים', 'S:1', 'L:(Kfar Saba)']);
  assert.deepEqual(show('אופציה ל-2028, €1,000 לחודש'), ['R:אופציה ל', 'N:-', 'L:2028', 'N:,', 'S:1', 'L:€1,000', 'S:1', 'R:לחודש']);
  assert.deepEqual(show('עלייה של 50% בדקות'), ['R:עלייה של', 'S:1', 'L:50%', 'S:1', 'R:בדקות']);
  // a score after an English team is its own part, not part of the team's name; "Under 19" stays whole
  assert.deepEqual(show('נגד Hapoel 2-1'), ['R:נגד', 'S:1', 'L:Hapoel', 'S:1', 'L:2-1']);
  assert.deepEqual(show('מכבי Under 19 בבית'), ['R:מכבי', 'S:1', 'L:Under 19', 'S:1', 'R:בבית']);
  // a Hebrew result reads right to left: our 2 on the right in a win, our 1 on the right in a loss; a range stays as typed
  assert.deepEqual(show('ניצחון 2-1 על Hapoel'), ['R:ניצחון', 'S:1', 'L:2', 'N:-', 'L:1', 'S:1', 'R:על', 'S:1', 'L:Hapoel']);
  assert.deepEqual(show('הפסד 1-2 ל-Hapoel'), ['R:הפסד', 'S:1', 'L:1', 'N:-', 'L:2', 'S:1', 'R:ל', 'N:-', 'L:Hapoel']);
  assert.deepEqual(show('גילאי 16-18'), ['R:גילאי', 'S:1', 'L:16-18']);
  // an English line is untouched
  assert.deepEqual(show('Maccabi Haifa, Hapoel 2-1'), ['L:Maccabi Haifa, Hapoel 2-1']);
});

test('a result says who won: the word, our goals first, the opponent; nothing when a number is missing', () => {
  assert.equal(g.resultText({ ours: 2, theirs: 1, opponent: 'Hapoel' }), 'ניצחון 2‏-‏1 על Hapoel');   // marks around the dash: our 2 shows on the right
  assert.equal(g.resultText({ ours: 1, theirs: 2, opponent: 'Hapoel' }), 'הפסד 1‏-‏2 ל-Hapoel');
  assert.equal(g.resultText({ ours: 1, theirs: 2, opponent: 'הפועל' }), 'הפסד 1‏-‏2 להפועל');
  assert.equal(g.resultText({ ours: 0, theirs: 0, opponent: 'הפועל' }), 'תיקו 0‏-‏0 מול הפועל');
  assert.equal(g.resultText({ ours: 3, theirs: 1, opponent: 'Hapoel', lang: 'en' }), 'Won 3-1 vs Hapoel');
  assert.equal(g.resultText({ ours: 0, theirs: 1, lang: 'en' }), 'Lost 0-1');
  assert.equal(g.resultText({ ours: 2 }), '');
  assert.deepEqual(g.graphicTexts({ ...NOAM, kind: 'goal', opponent: 'Hapoel', teamGoals: 1, opponentGoals: 1 }).details.map((d) => d.text), ['נגד Hapoel', 'תיקו 1‏-‏1']);
  // Golda's own Hebrew text gets the same marks, once; ranges, dates and English are left alone
  assert.equal(g.hebrewScores('ניצחון 3-0 על הפועל, גילאי 16-18, Won 2-1'), 'ניצחון 3‏-‏0 על הפועל, גילאי 16-18, Won 2-1');
  assert.equal(g.hebrewScores(g.hebrewScores('הפסד 0:2')), 'הפסד 0‏:‏2');
});

test('the caption: two lines of facts, the fixed tags and the handle; in Hebrew no Latin tag inside a Hebrew line', () => {
  const he = g.buildCaption(NOAM).split('\n');
  assert.equal(he[0], 'ברכות לנועם ברזילי על החתימה במכבי נתניה!');
  assert.equal(he[3], '#כדורגל #חתימה');
  assert.equal(he[4], `#GoldAS ${g.HANDLE}`);
  const en = g.buildCaption(LONG_EN).split('\n');
  assert.equal(en[0], 'Alexandros Konstantinopoulos-Papadimitriou Junior scored a brace against Hapoel Tel Aviv in the 67th minute!');
  assert.equal(en[1], 'Result: Won 2-1 · Premier League');
  assert.deepEqual(en.slice(-2), ['#GoldAS #football #goal', '@goldas_loukorek']);
  // a birthday with no age says no number
  assert.doesNotMatch(g.buildCaption({ kind: 'birthday', lang: 'he', name: 'דנה', female: true }), /\d/);
  assert.match(g.buildCaption({ kind: 'birthday', lang: 'he', name: 'דנה', female: true, age: 21 }), /הולדתה ה-21/);
});

test('birthdays and ages, 29 February included', () => {
  assert.equal(g.isBirthday('2002-11-25', '2026-11-25'), true);
  assert.equal(g.isBirthday('2002-11-24', '2026-11-25'), false);
  assert.equal(g.isBirthday('2004-02-29', '2027-02-28'), true);    // not a leap year
  assert.equal(g.isBirthday('2004-02-29', '2028-02-28'), false);   // a leap year has its own day
  assert.equal(g.ageOn('2002-11-25', '2026-11-25'), 24);
  assert.equal(g.ageOn('', '2026-11-25'), null);
});

test('neutrals together at the end of a Hebrew line are drawn right to left, and WhatsApp text keeps them as written', () => {
  const runs = g.lineRuns('מסתיים ב-13/01 (עוד 42 ימים).', 'R');
  assert.deepEqual(runs[runs.length - 1], { t: '.(', dir: 'N' }, 'the full stop to the left of the closing bracket');
  assert.equal(g.isolateLine('מסתיים ב-13/01 (עוד 42 ימים).'), 'מסתיים ב-‏13/01‏ (עוד ‏42‏ ימים).');
  assert.equal(g.isolateLine('• 13:30: Yair Shemesh'), '• 13:30: Yair Shemesh', 'an English line is left alone unless forced');
  assert.equal(g.isolateLine('• 13:30: Yair Shemesh', { force: true }), '‏• ‏13:30‏: ‏Yair Shemesh‏');
  assert.equal(g.isolateLine('הכל בבית: https://x.y/home'), 'הכל בבית: https://x.y/home', 'a link is never wrapped');
});
