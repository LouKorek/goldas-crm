// The fonts Golda's pictures and documents are set in, for every script her
// 25 languages write (lib/golda-langs.js), and which one draws which letter.
//
//   Heebo (400, 700)              Hebrew, and Latin with its accents (the site's font)
//   Bebas Neue (400)              tall Latin capitals and numbers on display lines (the site's font)
//   Noto Sans (400, 700)          Cyrillic, Greek, and any Latin letter Heebo lacks
//   Noto Sans Condensed (700)     Cyrillic and Greek on display lines, in capitals: Bebas Neue's partner
//   Noto Sans Arabic (400, 700)   Arabic and Persian
//   Noto Sans Ethiopic (400, 700) Amharic
//   Noto Sans Devanagari (400, 700) Hindi
//   Noto Sans SC / JP / KR (400, 700) Chinese, Japanese, Korean
//
// Heebo and Bebas Neue come from the site (apps/web/public/fonts); the Noto
// fonts travel with the functions (netlify/functions/fonts, see OFL.txt there
// and scripts/make-golda-fonts.py, which cut them). The CJK fonts are cut to
// the common set of each national standard (GB2312 level 1 for Chinese, JIS
// X 0208 level 1 and the kana for Japanese, the 2350 KS X 1001 syllables for
// Korean) plus every character of our fixed words; a rarer character is not
// in them.
//
// resvg falls back from one font to another letter by letter only now and
// then (an Arabic word under "Heebo" came out as empty boxes), so nothing is
// left to it: every line is cut into pieces of one script (piecesOf) and each
// piece names its own font. A letter no font here has is noted in `missing`,
// and the picture is refused with those letters named rather than drawn with
// empty boxes; Golda then answers in text.
//
// resvg shapes Arabic, Ethiopic, Cyrillic, Greek and CJK correctly, but not
// Devanagari (its vowel signs land on the wrong letter and spaces vanish), so a
// Hindi piece is shaped by HarfBuzz (harfbuzzjs) and drawn as outlines. HarfBuzz
// also measures every piece: its widths are the ones resvg draws with.
const fs = require('fs');
const path = require('path');
const { siteAsset, measurer } = require('./youtube-thumb.js');

const F = {
  heebo: 'Heebo', bebas: 'Bebas Neue', noto: 'Noto Sans', cond: 'Noto Sans Condensed', arabic: 'Noto Sans Arabic',
  ethiopic: 'Noto Sans Ethiopic', deva: 'Noto Sans Devanagari', sc: 'Noto Sans SC', jp: 'Noto Sans JP', kr: 'Noto Sans KR',
};
// [family, weight, file]; the site's own fonts are fetched like the cover's (siteAsset).
const SITE = [[F.heebo, 700, 'fonts/Heebo-700.ttf'], [F.heebo, 400, 'fonts/Heebo-400.ttf'], [F.bebas, 400, 'fonts/BebasNeue-400.ttf']];
const OWN = [
  [F.noto, 400, 'NotoSans-400.ttf'], [F.noto, 700, 'NotoSans-700.ttf'], [F.cond, 700, 'NotoSansCondensed-700.ttf'],
  [F.arabic, 400, 'NotoSansArabic-400.ttf'], [F.arabic, 700, 'NotoSansArabic-700.ttf'],
  [F.ethiopic, 400, 'NotoSansEthiopic-400.ttf'], [F.ethiopic, 700, 'NotoSansEthiopic-700.ttf'],
  [F.deva, 400, 'NotoSansDevanagari-400.ttf'], [F.deva, 700, 'NotoSansDevanagari-700.ttf'],
  [F.sc, 400, 'NotoSansSC-400.ttf'], [F.sc, 700, 'NotoSansSC-700.ttf'],
  [F.jp, 400, 'NotoSansJP-400.ttf'], [F.jp, 700, 'NotoSansJP-700.ttf'],
  [F.kr, 400, 'NotoSansKR-400.ttf'], [F.kr, 700, 'NotoSansKR-700.ttf'],
];
/** Families drawn as outlines from HarfBuzz instead of as resvg text. */
const OUTLINED = new Set([F.deva]);

// ── scripts ─────────────────────────────────────────────────────────────────

const RTL_CHAR = /[֐-׿יִ-ﭏ؀-ٟ٪-ۯۺ-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
/** Letters that read right to left: Hebrew, Arabic and Persian (not their digits, which read left to right). */
const isRtlChar = (ch) => RTL_CHAR.test(ch);
const hasRtl = (s) => RTL_CHAR.test(String(s || ''));

/** The script of a letter, or null for what goes with its neighbours (digits, spaces, punctuation, marks). */
function scriptOf(ch) {
  const c = ch.codePointAt(0);
  if ((c >= 0x0590 && c <= 0x05FF) || (c >= 0xFB1D && c <= 0xFB4F)) return 'hebrew';
  if ((c >= 0x0660 && c <= 0x0669) || (c >= 0x06F0 && c <= 0x06F9)) return null;
  if ((c >= 0x0600 && c <= 0x06FF) || (c >= 0x0750 && c <= 0x077F) || (c >= 0x08A0 && c <= 0x08FF) || (c >= 0xFB50 && c <= 0xFDFF) || (c >= 0xFE70 && c <= 0xFEFF)) return 'arabic';
  if (c >= 0x0400 && c <= 0x052F) return 'cyrillic';
  if ((c >= 0x0370 && c <= 0x03FF) || (c >= 0x1F00 && c <= 0x1FFF)) return 'greek';
  if ((c >= 0x1200 && c <= 0x139F) || (c >= 0x2D80 && c <= 0x2DDF)) return 'ethiopic';
  if ((c >= 0x0900 && c <= 0x097F) || (c >= 0xA8E0 && c <= 0xA8FF)) return 'devanagari';
  if (c === 0x30FB) return null;   // the katakana middle dot is punctuation
  if ((c >= 0x3040 && c <= 0x30FF) || (c >= 0x31F0 && c <= 0x31FF) || (c >= 0xFF66 && c <= 0xFF9F)) return 'kana';
  if ((c >= 0xAC00 && c <= 0xD7AF) || (c >= 0x1100 && c <= 0x11FF) || (c >= 0x3130 && c <= 0x318F)) return 'hangul';
  if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0xF900 && c <= 0xFAFF)) return 'han';
  if (/\p{L}/u.test(ch)) return 'latin';
  return null;
}

/** Scripts written in capitals on a display line, and so set in a font of capitals. */
const CASED = new Set(['latin', 'cyrillic', 'greek']);
/** Is a text only in scripts that may be spaced out letter by letter (Latin, Cyrillic, Greek)? */
const spaceable = (s) => [...String(s || '')].every((ch) => { const k = scriptOf(ch); return !k || CASED.has(k); });

const CJK = { zh: F.sc, ja: F.jp, ko: F.kr };

/**
 * The families a letter of `script` may be set in, best first.
 *   role       'display' (names, heroes, times) or 'body'
 *   display    the line may use Bebas Neue (no right-to-left letter in it, and the font is there)
 *   cjk        the CJK family to prefer for Han (by the picture's language)
 */
function familiesFor(script, { role = 'body', display = false, cjk = F.sc } = {}) {
  const big = role === 'display';
  switch (script) {
    case 'hebrew': return [F.heebo];
    case 'latin': return big && display ? [F.bebas, F.cond, F.heebo, F.noto] : [F.heebo, F.noto];
    case 'cyrillic': case 'greek': return big ? [F.cond, F.noto] : [F.noto];
    case 'arabic': return [F.arabic];
    case 'ethiopic': return [F.ethiopic];
    case 'devanagari': return [F.deva];
    case 'kana': return [F.jp];
    case 'hangul': return [F.kr];
    case 'han': return [cjk, ...[F.sc, F.jp, F.kr].filter((x) => x !== cjk)];
    default: return big && display ? [F.bebas, F.heebo, F.noto] : [F.heebo, F.noto];
  }
}

/** A Cyrillic or Greek piece on a display line is set in capitals, like the Latin ones in Bebas Neue (Greek capitals drop their accents). */
const capitals = (t, lang) => String(t).toLocaleUpperCase(lang === 'el' || /[Ͱ-Ͽἀ-῿]/.test(t) ? 'el' : lang || undefined);

/**
 * A run of text (one direction, no edge spaces) cut into pieces of one font,
 * in reading order: [{ t, family }]. Digits, punctuation and marks stay with
 * the letters before them (after them at the start), in that font when it has
 * them. `covers(family, ch)` says whether a font has a letter (all do when
 * unknown); a letter none has is added to `missing`.
 *   home  the family for a run with no letters at all ("2-1", "17:30")
 */
function piecesOf(text, { role = 'body', display = false, cjk = F.sc, home = null, prev = null, covers = null, missing = null, lang = '' } = {}) {
  const has = covers || (() => true);
  const chars = [...String(text)];
  const scripts = chars.map(scriptOf);
  const pick = (script, ch) => {
    const list = familiesFor(script, { role, display, cjk });
    const f = list.find((fam) => has(fam, ch));
    if (!f && missing) missing.add(ch);
    return f || list[0];
  };
  // For punctuation on its own: the font before it, then any font that has it.
  const order = [prev, home, F.heebo, F.noto, cjk, F.sc, F.jp, F.kr, F.arabic, F.ethiopic, F.deva].filter(Boolean);
  const anyFont = (ch) => order.find((fam) => has(fam, ch));
  const pieces = [];
  let cur = null;
  const lead = [];   // neutrals before the first letter
  chars.forEach((ch, i) => {
    const s = scripts[i];
    if (!s) {
      if (cur && has(cur.family, ch)) { cur.t += ch; return; }
      if (!cur) { lead.push(ch); return; }
      const f = anyFont(ch);
      if (!f && missing) missing.add(ch);
      cur = { t: ch, family: f || F.heebo, script: null };
      pieces.push(cur);
      return;
    }
    // A Han letter in a Japanese line keeps the Japanese font, and so on: the
    // piece before decides between CJK fonts that both have the letter.
    let fam = pick(s, ch);
    if (cur && cur.script && s === 'han' && ['kana', 'han', 'hangul'].includes(cur.script) && has(cur.family, ch) && [F.sc, F.jp, F.kr].includes(cur.family)) fam = cur.family;
    if (cur && cur.family === fam) { cur.t += ch; cur.script = cur.script || s; return; }
    cur = { t: ch, family: fam, script: s };
    pieces.push(cur);
  });
  if (lead.length) {
    const t = lead.join('');
    if (pieces.length && [...t].every((ch) => has(pieces[0].family, ch))) pieces[0].t = t + pieces[0].t;
    else {
      const all = [...t];
      const f = [pieces[0]?.family, ...order].filter(Boolean).find((fam) => all.every((ch) => has(fam, ch)));
      if (f) pieces.unshift({ t, family: f, script: null });
      else {
        // No one font has them all: each goes in a font that has it.
        pieces.unshift(...all.map((ch) => {
          const g = anyFont(ch);
          if (!g && missing) missing.add(ch);
          return { t: ch, family: g || home || F.heebo, script: null };
        }));
      }
    }
  }
  return pieces.map((p) => ({ t: p.family === F.cond ? capitals(p.t, lang) : p.t, family: p.family }));
}

// ── loading ─────────────────────────────────────────────────────────────────

const FONT_DIRS = [path.join(__dirname, '../fonts'), path.join(__dirname, 'fonts'), path.join(process.cwd(), 'netlify/functions/fonts')];
const _own = {};
function ownFont(file) {
  if (file in _own) return _own[file];
  for (const dir of FONT_DIRS) {
    const p = path.join(dir, file);
    try { if (fs.existsSync(p)) return (_own[file] = fs.readFileSync(p)); } catch { /* not packed with the function */ }
  }
  return (_own[file] = null);
}

let _hb = null;
/** HarfBuzz (an ES module, loaded once); null when it cannot load. */
async function harfbuzz() {
  if (_hb !== null) return _hb || null;
  try { _hb = await import('harfbuzzjs'); } catch { _hb = false; }
  return _hb || null;
}

let _faces = null;
/**
 * Every font, loaded once: [{ family, weight, bytes, cmap: Set, hb: { face, font, upem } | null }].
 * The site's fonts may be fetched; ours are read from disk.
 */
async function loadFaces({ fetchImpl = fetch, env = process.env } = {}) {
  if (_faces) return _faces;
  const hb = await harfbuzz();
  const site = await Promise.all(SITE.map(([family, weight, rel]) => siteAsset(rel, { fetchImpl, env }).then((bytes) => ({ family, weight, bytes })).catch(() => null)));
  const own = OWN.map(([family, weight, file]) => { const bytes = ownFont(file); return bytes ? { family, weight, bytes } : null; });
  const faces = [...site, ...own].filter(Boolean);
  for (const f of faces) {
    f.cmap = null; f.hb = null;
    if (!hb) continue;
    try {
      const face = new hb.Face(new hb.Blob(new Uint8Array(f.bytes)));
      f.hb = { face, font: new hb.Font(face), upem: face.upem };
      f.cmap = new Set(face.collectUnicodes());
    } catch { f.hb = null; }
  }
  if (!faces.some((f) => f.family === F.heebo)) throw new Error('the picture fonts could not be loaded');
  // Kept only when complete, so a failed fetch is tried again next time.
  if (faces.filter((f) => SITE.some(([fam]) => fam === f.family)).length === SITE.length) _faces = faces;
  return faces;
}

/**
 * A kit for one picture or document: what resvg needs and how to measure and
 * draw text in any of the families above.
 *   kit.measure(t, { family, weight, size, spacing })  the advance width (measure.kit is the kit)
 *   kit.covers(family, ch)    does that font have the letter
 *   kit.outline(t, family, weight)  HarfBuzz glyphs for an outlined family: { upem, glyphs: [{ d, x, y }], advance }
 *   kit.fontsFor(svg)         the resvg font option with only the fonts that SVG names
 *   kit.missing               letters met that no font has
 *   kit.display               Bebas Neue is there
 *   kit.cjk                   the CJK family for Han, by `lang`
 */
async function fontKit({ lang = 'en', fetchImpl = fetch, env = process.env, Resvg = null } = {}) {
  const faces = await loadFaces({ fetchImpl, env });
  const byFamily = new Map();
  for (const f of faces) { if (!byFamily.has(f.family)) byFamily.set(f.family, []); byFamily.get(f.family).push(f); }
  const faceOf = (family, weight = 400) => {
    const list = byFamily.get(family) || [];
    return list.slice().sort((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight))[0] || null;
  };
  const hbReady = faces.some((f) => f.hb);
  const covers = (family, ch) => {
    const list = byFamily.get(family);
    if (!list) return false;
    if (OUTLINED.has(family) && !hbReady) return false;
    const cp = ch.codePointAt(0);
    if (cp === 0x20 || cp === 0x200C || cp === 0x200D || cp === 0x200F || cp === 0x200E) return true;
    return list.some((f) => !f.cmap || f.cmap.has(cp));
  };
  const hb = await harfbuzz();
  const shapeCache = new Map();
  const shaped = (t, family, weight) => {
    const key = `${family}|${weight}|${t}`;
    if (shapeCache.has(key)) return shapeCache.get(key);
    const face = faceOf(family, weight);
    let out = null;
    if (hb && face?.hb) {
      const buf = new hb.Buffer();
      buf.addText(t);
      buf.guessSegmentProperties();
      hb.shape(face.hb.font, buf);
      const g = buf.getGlyphInfosAndPositions();
      out = { face, glyphs: g, advance: g.reduce((a, x) => a + x.xAdvance, 0) };
      try { buf.destroy?.(); } catch { /* freed with the page */ }
    }
    shapeCache.set(key, out);
    return out;
  };
  let fallback = null;
  const measure = (t, { family, weight = 400, size, spacing = 0 }) => {
    const s = shaped(String(t), family, weight);
    if (s) return (s.advance * size) / s.face.hb.upem + Math.max(0, [...String(t)].length - 1) * spacing;
    if (!fallback && Resvg) fallback = measurer(Resvg, { fontBuffers: faces.map((f) => new Uint8Array(f.bytes)), defaultFontFamily: F.heebo, loadSystemFonts: false });
    if (fallback) return fallback(t, { family, weight, size, spacing });
    return [...String(t)].length * size * 0.56;
  };
  const pathCache = new Map();
  const outline = (t, family, weight = 400) => {
    const s = shaped(String(t), family, weight);
    if (!s) return null;
    let x = 0;
    const glyphs = s.glyphs.map((g) => {
      const key = `${family}|${s.face.weight}|${g.codepoint}`;
      if (!pathCache.has(key)) pathCache.set(key, s.face.hb.font.glyphToPath(g.codepoint));
      const out = { d: pathCache.get(key), x: x + g.xOffset, y: g.yOffset };
      x += g.xAdvance;
      return out;
    });
    return { upem: s.face.hb.upem, glyphs, advance: s.advance };
  };
  const fontsFor = (svg) => {
    const named = new Set([...String(svg).matchAll(/font-family="([^"]+)"/g)].map((m) => m[1]));
    named.add(F.heebo);
    return { fontBuffers: faces.filter((f) => named.has(f.family)).map((f) => new Uint8Array(f.bytes)), defaultFontFamily: F.heebo, loadSystemFonts: false };
  };
  const kit = { measure, covers, outline, fontsFor, missing: new Set(), display: byFamily.has(F.bebas), cjk: CJK[lang] || F.sc, lang, outlined: OUTLINED };
  measure.kit = kit;
  return kit;
}

/** The error for letters no font has (Golda then answers in text). */
function missingError(missing) {
  const list = [...missing].slice(0, 12);
  const show = list.map((ch) => `${ch} (U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`).join(', ');
  return new Error(`the picture fonts cannot draw ${show}: answer in text, or leave those characters out`);
}

module.exports = {
  F, SITE, OWN, OUTLINED, scriptOf, familiesFor, piecesOf, capitals, spaceable, isRtlChar, hasRtl, RTL_CHAR,
  fontKit, loadFaces, harfbuzz, missingError, ownFont,
};
