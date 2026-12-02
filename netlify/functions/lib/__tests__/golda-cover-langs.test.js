// The YouTube cover (lib/youtube-thumb.js) in the scripts beyond Hebrew and
// English: its lines are shaped and measured like every other picture's
// (lib/golda-fonts.js, shapeLine and drawLine of lib/golda-graphic.js), so
// Hindi comes out as HarfBuzz outlines, Arabic and Amharic in their Noto
// fonts, an English line with an Arabic word stays left to right, a bar is as
// wide as its words, and nothing leaves the cover.
const test = require('node:test');
const assert = require('node:assert/strict');
const thumb = require('../youtube-thumb.js');
const fonts = require('../golda-fonts.js');

const BASE = { birthDateDots: '12.05.2001', positions: 'Centre-Back', heightM: '182' };
const PEOPLE = {
  hi: { firstName: 'राहुल', lastName: 'शर्मा', nationality: 'भारत' },
  ar: { firstName: 'محمد', lastName: 'أبو خضير', nationality: 'مصر' },
  am: { firstName: 'አበበ', lastName: 'ቢቂላ', nationality: 'ኢትዮጵያ' },
};
const valuesOf = (lang) => ({ ...BASE, ...PEOPLE[lang], name: `${PEOPLE[lang].firstName} ${PEOPLE[lang].lastName}` });
const noFetch = async () => { throw new Error('the fonts come with the repository'); };
/** The real fonts, measured and shaped by HarfBuzz (a fresh kit: its `missing` starts empty). */
async function kit() {
  const { Resvg } = await thumb.resvgModule();
  return fonts.fontKit({ lang: 'en', Resvg, fetchImpl: noFetch });
}
const LAYOUTS = [{}, { layout: 'panel', side: 'right', topLine: '2025-2026', rows: ['{birthDateDots}', '{nationality}'] }, { layout: 'band', rows: ['{nationality}', '{positions}'] }];

test('Hindi on a cover is drawn as HarfBuzz outlines, never as resvg text', async () => {
  const k = await kit();
  for (const spec of LAYOUTS) {
    const svg = thumb.layoutCover({ spec, values: valuesOf('hi'), measure: k.measure, hasDisplay: k.display }).over.join('');
    assert.doesNotMatch(svg, /<text[^>]*>[^<]*[ऀ-ॿ]/, `${spec.layout || 'bars'}: no Devanagari left to resvg`);
    assert.match(svg, /<g transform="translate\([\d.]+ \d+\) scale\([\d.]+ -[\d.]+\)" fill="#[0-9A-Fa-f]{6}"><path /, 'outlines');
  }
  // HarfBuzz puts the vowel sign of "शर्मा" (र् over म, then ा) where it belongs:
  // fewer glyphs than letters, and the reph after the letter it sits on.
  const o = k.outline('शर्मा', fonts.F.deva, 700);
  assert.ok(o.glyphs.length < [...'शर्मा'].length, `${o.glyphs.length} glyphs`);
  assert.equal(k.missing.size, 0);
});

test('Arabic and Amharic names name their own fonts; the Latin words of a row stay in the tall capitals', async () => {
  const k = await kit();
  const ar = thumb.layoutCover({ spec: {}, values: valuesOf('ar'), measure: k.measure, hasDisplay: k.display }).over.join('');
  assert.match(ar, /font-family="Noto Sans Arabic"[^>]*>محمد</);
  assert.match(ar, /font-family="Noto Sans Arabic"[^>]*>مصر</);
  assert.match(ar, /font-family="Bebas Neue"[^>]*>NATIONALITY</);
  const am = thumb.layoutCover({ spec: {}, values: valuesOf('am'), measure: k.measure, hasDisplay: k.display }).over.join('');
  assert.match(am, /font-family="Noto Sans Ethiopic"[^>]*>አበበ</);
  assert.match(am, /font-family="Noto Sans Ethiopic"[^>]*>ኢትዮጵያ</);
  assert.doesNotMatch(ar + am, /direction="rtl"/);
  assert.equal(k.missing.size, 0);
});

test('"Nationality : مصر" reads left to right from its first letter; an Arabic name reads right to left', async () => {
  const k = await kit();
  const over = thumb.layoutCover({ spec: {}, values: valuesOf('ar'), measure: k.measure, hasDisplay: k.display }).over.join('');
  const x = (word) => Number(new RegExp(`<text x="([\\d.]+)"[^>]*fill="#FFFFFF">${word}<`).exec(over)[1]);
  assert.ok(x('NATIONALITY') < x('مصر'), 'the label on the left, the country after it');
  // The surname is one right-to-left piece, its two words in their own order, its left edge at the cover's margin.
  assert.equal(x('أبو خضير'), 70);
});

test('a bar is as wide as its words, and every line keeps to the left margin of a left cover', async () => {
  const k = await kit();
  for (const lang of Object.keys(PEOPLE)) {
    const lay = thumb.layoutCover({ spec: {}, values: valuesOf(lang), measure: k.measure, hasDisplay: k.display });
    const attrs = (p) => Object.fromEntries([...p.matchAll(/([\w-]+)="([\d.]+)"/g)].map((m) => [m[1], Number(m[2])]));
    const rects = lay.over.filter((p) => p.startsWith('<rect')).map(attrs);
    assert.equal(rects.length, 4, lang);
    for (const r of rects) assert.equal(r.x, 64, `${lang}: bars start at the margin`);
    // The country ends the second bar: its right edge is the bar's, less the padding.
    const country = PEOPLE[lang].nationality;
    const bar = rects[1];
    // Each line is one piece of the drawing; the bar's words come right after it.
    const words = lay.over[lay.over.findIndex((p) => p.startsWith('<rect')) + 3];
    let right;
    if (lang === 'hi') {
      const [, x, k1] = /<g transform="translate\(([\d.]+) \d+\) scale\(([\d.]+) /.exec(words);
      right = Number(x) + k.outline(country, fonts.F.deva, 700).advance * Number(k1);
    } else {
      const t = new RegExp(`<text [^>]*>${country}</text>`).exec(words)[0];
      const a = attrs(t);
      right = a.x + k.measure(country, { family: /font-family="([^"]+)"/.exec(t)[1], weight: a['font-weight'], size: a['font-size'] });
    }
    assert.ok(Math.abs(bar.x + bar.width - 18 - right) < 2, `${lang}: bar ends ${bar.x + bar.width - 18}, words end ${right.toFixed(1)}`);
    // Nothing leaves the cover.
    for (const r of rects) assert.ok(r.y + r.height <= thumb.H, `${lang}: bar inside the cover`);
    const ys = [...lay.over.join('').matchAll(/<text x="[\d.]+" y="(\d+)"/g)].map((m) => Number(m[1]));
    assert.ok(ys.every((y) => y > 0 && y < thumb.H), lang);
  }
});

test('a very long name in a deep script shrinks so the four bars still fit', async () => {
  const k = await kit();
  const values = { ...valuesOf('ar'), firstName: 'عبد الرحمن', lastName: 'أبو خضير الحسيني' };
  const lay = thumb.layoutCover({ spec: { rows: [...thumb.DEFAULT_SPEC.rows, 'Club : {club}', 'Foot : {foot}'] }, values: { ...values, club: 'الأهلي', foot: 'يمين' }, measure: k.measure, hasDisplay: k.display });
  const rects = lay.over.filter((p) => p.startsWith('<rect'));
  assert.equal(rects.length, 6);
  const last = rects[rects.length - 1];
  assert.ok(Number(/ y="(\d+)"/.exec(last)[1]) + Number(/height="(\d+)"/.exec(last)[1]) <= thumb.H);
});

test('renderCover draws Hindi, Arabic and Amharic covers, and names a letter no font has', { timeout: 120000 }, async () => {
  for (const lang of Object.keys(PEOPLE)) {
    for (const spec of LAYOUTS) {
      const r = await thumb.renderCover({ background: null, spec, values: valuesOf(lang), fetchImpl: noFetch });
      assert.deepEqual([r.width, r.height, r.type], [1280, 720, 'image/jpeg'], lang);
    }
  }
  await assert.rejects(thumb.renderCover({ background: null, spec: {}, values: { firstName: '龘', lastName: 'Wang' }, fetchImpl: noFetch }), /U\+9F98/);
});
