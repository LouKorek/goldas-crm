// Every interface language listed in src/i18n/languages.js has a dictionary
// with exactly the keys of he.js, no empty value, the {placeholders} of each
// key, and Western digits; then the Arabic screen's own rules. A new language
// is covered as soon as its row is in languages.js. Run: npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import LANGUAGES from '../languages.js';
import HE from '../he.js';
import DYNAMIC from '../dynamic.js';

// Every dictionary but Hebrew is its own file, loaded on demand; read them all.
const DICT = {};
for (const l of LANGUAGES) DICT[l.code] = l.dict !== undefined ? l.dict : (await l.load()).default;

const placeholders = (s) => (String(s).match(/\{\{?[\w/#]+\}?\}/g) || []).sort();
// Any decimal digit that is not 0-9 (Arabic-Indic, Persian, Devanagari...).
const NATIVE_DIGIT = /(?![0-9])\p{Nd}/u;

test('the language table is well formed', () => {
  const codes = LANGUAGES.map((l) => l.code);
  assert.equal(new Set(codes).size, codes.length, 'a code is listed twice');
  assert.equal(codes[0], 'he', 'Hebrew is the default and comes first');
  for (const l of LANGUAGES) {
    assert.match(l.code, /^[a-z]{2,3}$/, `${l.code}: code`);
    assert.ok(l.name && l.name.trim(), `${l.code}: its name in its own language`);
    assert.ok(['ltr', 'rtl'].includes(l.dir), `${l.code}: dir is ltr or rtl`);
    assert.doesNotThrow(() => new Intl.DateTimeFormat(`${l.locale}-u-nu-latn`), `${l.code}: locale ${l.locale}`);
    assert.ok(l.code === 'en' ? l.dict === null : DICT[l.code] && typeof DICT[l.code] === 'object', `${l.code}: dictionary`);
    if (l.code !== 'he' && l.code !== 'en') assert.equal(typeof l.load, 'function', `${l.code}: loaded on demand`);
  }
});

for (const l of LANGUAGES.filter((x) => DICT[x.code] && x.code !== 'he')) {
  const D = DICT[l.code];
  test(`${l.code}: every Hebrew key has an entry`, () => {
    const missing = Object.keys(HE).filter((k) => !(k in D));
    assert.deepEqual(missing, [], `in he.js but not in ${l.code}.js: ${missing.join(' | ')}`);
  });
  test(`${l.code}: no key that Hebrew does not have`, () => {
    const extra = Object.keys(D).filter((k) => !(k in HE));
    assert.deepEqual(extra, [], `in ${l.code}.js but not in he.js: ${extra.join(' | ')}`);
  });
  test(`${l.code}: no empty value`, () => {
    const empty = Object.entries(D).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => k);
    assert.deepEqual(empty, []);
  });
  test(`${l.code}: each value keeps the placeholders of its key`, () => {
    const bad = Object.entries(D).filter(([k, v]) => placeholders(k).join() !== placeholders(v).join()).map(([k, v]) => `${k} -> ${v}`);
    assert.deepEqual(bad, []);
  });
  test(`${l.code}: digits are Western (0-9)`, () => {
    const native = Object.entries(D).filter(([, v]) => NATIVE_DIGIT.test(v)).map(([k]) => k);
    assert.deepEqual(native, []);
  });
}

test('Hebrew values keep the placeholders of their key', () => {
  const bad = Object.entries(HE).filter(([k, v]) => placeholders(k).join() !== placeholders(v).join()).map(([k, v]) => `${k} -> ${v}`);
  assert.deepEqual(bad, []);
});

test('every dynamic text shape is in every dictionary', () => {
  const missing = LANGUAGES.filter((l) => DICT[l.code]).flatMap((l) => DYNAMIC.filter((k) => !(k in DICT[l.code])).map((k) => `${l.code}: ${k}`));
  assert.deepEqual(missing, []);
});

test('the Arabic screen reads the texts the domain builds with numbers and names', async () => {
  const i18n = await import('../../lib/i18n.js');
  // A filled-in name, amount or score is its own bidi island on the Arabic screen.
  const I = (s) => `\u2068${s}\u2069`;
  await i18n.loadLanguage('ar');
  i18n.setLang('ar');
  assert.equal(i18n.getLang(), 'ar');
  assert.equal(i18n.isRtl(), true);
  assert.equal(i18n.dir(), 'rtl');
  assert.equal(i18n.langDir('en'), 'ltr');
  assert.equal(i18n.tx('Contract at Hapoel Haifa ends in 12 days'), `ينتهي العقد مع ${I('Hapoel Haifa')} بعد 12 يومًا`);
  assert.equal(i18n.tx('Contract ends in 30 days'), 'ينتهي العقد بعد 30 يومًا');
  assert.equal(i18n.tl({ he: 'גיל 21 ✓', en: 'Age 21 ✓' }), 'العمر 21 ✓');
  assert.equal(i18n.tx('Turns 18 tomorrow · adult'), 'يبلغ 18 عامًا غدًا · بالغ');
  // A payment line: the payer's name stays whole, the count is the number,
  // and the amount keeps its currency sign on the left.
  assert.equal(i18n.tx('€6,000 from FC Porto (Fee) 5 days late'), `${I('€6,000')} من ${I('FC Porto (Fee)')} متأخرة 5 أيام`);
  assert.equal(i18n.t('Also: {x}', { x: '₪40,000' }), `إضافةً إلى: ${I('₪40,000')}`);
  // A percentage after Arabic letters keeps its sign after the number.
  assert.equal(i18n.tx('Asks 20% over budget'), `يطلب ${I('20%')} فوق الميزانية`);
  // Counted nouns take the form their number asks for; a range keeps the plural.
  assert.equal(i18n.t('in {n} days', { n: 1 }), 'بعد يوم واحد');
  assert.equal(i18n.t('in {n} days', { n: 2 }), 'بعد يومين');
  assert.equal(i18n.t('in {n} days', { n: 7 }), 'بعد 7 أيام');
  assert.equal(i18n.t('in {n} days', { n: 103 }), 'بعد 103 أيام');
  assert.equal(i18n.arCounts('1–2 أسابيع'), '1–2 أسابيع');
  assert.equal(i18n.unitFor(212, 'days'), 'يومًا');
  assert.equal(i18n.unitFor(210, 'days'), 'أيام');
  // Dates and numbers: Western digits, one left-to-right run (no direction marks).
  const when = i18n.fmtDateTime(new Date('2026-12-02T10:31:00'));
  assert.doesNotMatch(when, /[\u200e\u200f\u061c]/);
  assert.doesNotMatch(when + i18n.fmtNumber(1234567), NATIVE_DIGIT);
  assert.equal(i18n.locale(), 'ar-IL-u-ca-gregory-hc-h23-nu-latn');
  // A text no shape fits stays as it is.
  assert.equal(i18n.tx('Maccabi Netanya'), 'Maccabi Netanya');
  // Documents from the Arabic screen go back to English.
  assert.equal(i18n.docText(i18n.t('Contract end')), 'Contract end');
  assert.equal(i18n.srcLang(), 'en');
  // A language with no entry for a key shows the English key.
  assert.equal(i18n.t('A key no dictionary has'), 'A key no dictionary has');
});

test('Persian dates stay Gregorian, and every language has a 24-hour clock', async () => {
  const i18n = await import('../../lib/i18n.js');
  for (const code of ['fa', 'hi', 'am']) {
    await i18n.loadLanguage(code);
    i18n.setLang(code);
    const s = i18n.fmtDateTime(new Date('2026-12-02T15:31:00'));
    assert.match(s, /26/, `${code}: ${s}`);
    assert.match(s, /15:31/, `${code}: ${s}`);
    assert.doesNotMatch(s, /\b(AM|PM)\b|अपराह्न|ከሰዓት/, `${code}: ${s}`);
  }
  i18n.setLang('fa');
  assert.equal(i18n.listSep(), '، ');
  i18n.setLang('he');
});
