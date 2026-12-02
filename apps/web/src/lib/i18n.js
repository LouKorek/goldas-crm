// The interface languages, one key. Every interface string goes through t():
// the key is the English text as written in the code, and each other
// language has a dictionary in src/i18n/<code>.js holding the same keys as
// he.js (a test checks every language listed in src/i18n/languages.js). A key
// without an entry falls back to English, so a forgotten string is visible,
// never a crash.
//
// Hebrew (RTL) is the default; the others are picked in the language
// switcher. Switching language reloads the page: module-level labels
// (navigation, column lists) are resolved once at load, and a reload is
// simpler and safer than making every constant reactive.
//
// Documents the server or the browser produces for people outside the app
// (PDFs, agreements, reports, Golda's messages) stay in Hebrew or English:
// srcLang() is the language such a document, or a he/en source, is asked for.
import LANGUAGES from '../i18n/languages.js';
import DYNAMIC from '../i18n/dynamic.js';

export { LANGUAGES };
export const LANGS = LANGUAGES.map((l) => l.code);
const BY_CODE = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));
/** Each language's name in its own language (the switcher shows these). */
export const LANG_NAMES = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.name]));
const DICTS = Object.fromEntries(LANGUAGES.filter((l) => l.dict).map((l) => [l.code, l.dict]));
const KEY = 'lang';

function initialLang() {
  try {
    const saved = localStorage.getItem(KEY);
    if (LANGS.includes(saved)) return saved;
  } catch {}
  return 'he';
}

let lang = initialLang();

export const getLang = () => lang;
/** A language's direction, from its row in i18n/languages.js. */
export const langDir = (code) => BY_CODE[code]?.dir || 'ltr';
export const dir = () => langDir(lang);
export const isRtl = () => dir() === 'rtl';
/** The language a he/en source (a document, a domain text) is asked for. */
export const srcLang = () => (lang === 'he' ? 'he' : 'en');

/** Apply lang/dir to the document (called once at startup, before render). */
export function applyDocumentLang() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = dir();
  document.documentElement.dataset.lang = lang;
}

/** Persist the choice and reload so every label is re-resolved. */
export function setLang(next) {
  if (!LANGS.includes(next) || next === lang) return;
  try { localStorage.setItem(KEY, next); } catch {}
  lang = next;
  if (typeof window !== 'undefined') window.location.reload();
}

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

/**
 * Translate an interface string. `vars` fills {name} placeholders in both
 * languages, so a message can be built without string concatenation:
 *   t('{n} players found', { n: 3 })
 */
export function t(key, vars) {
  if (key === undefined || key === null) return '';
  const k = String(key);
  let out = k;
  const dict = DICTS[lang];
  if (dict) {
    const hit = dict[k] ?? dict[norm(k)];
    if (hit) {
      // Preserve the leading/trailing whitespace of JSX text fragments so
      // "Upcoming matches (" keeps its spacing against the expression next to it.
      const lead = k.match(/^\s*/)[0], tail = k.match(/\s*$/)[0];
      out = lead + hit + tail;
    }
  }
  const arabicScript = ARABIC_SCRIPT.has(lang);
  if (vars) for (const [name, v] of Object.entries(vars)) out = out.split(`{${name}}`).join(arabicScript ? arIsolate(v) : String(v));
  if (lang === 'ar') out = arCounts(out);
  return arabicScript ? out.replace(/(\d[\d,.]*%)/g, `${FSI}$1${PDI}`) : out;
}

// Mixed text in an Arabic-script screen (Arabic, Persian). After an Arabic
// letter, Western digits
// count as "Arabic numbers" for the Unicode bidi rules, and a currency sign,
// a plus, a dash or a percent next to them is then pushed to the wrong side
// ("₪40,000" shows as "40,000₪", the score "2-1" as "1-2"). Each filled-in
// value that is not Arabic and not a bare count (a name, an amount, a score,
// a date, a phone) goes in as its own island (first-strong isolate), and so
// does a percentage, so it reads exactly as it does on the Hebrew screen.
const FSI = '\u2068', PDI = '\u2069';
const ARABIC_SCRIPT = new Set(['ar', 'fa']);
/** One value as its own bidi island, in every language (for texts built outside t()). */
export const isolate = (v) => (v === undefined || v === null || v === '' ? '' : `${FSI}${v}${PDI}`);
const arIsolate = (v) => {
  const s = String(v);
  if (!s || /^\d+$/.test(s) || /[؀-ۿ]/.test(s)) return s;
  return `${FSI}${s}${PDI}`;
};

// Arabic counted nouns: 3-10 take the plural ("5 أيام"), 11 and up the
// singular ("12 يومًا"), 1 and 2 their own words ("يوم واحد", "يومين"). The
// dictionary writes every count in the plural; this picks the right form once
// the number is in. A range ("1–2 أسابيع") keeps the plural.
const AR_NOUNS = {
  'أيام': ['يوم واحد', 'يومين', 'يومًا'],
  'أسابيع': ['أسبوع واحد', 'أسبوعين', 'أسبوعًا'],
  'أشهر': ['شهر واحد', 'شهرين', 'شهرًا'],
  'سنوات': ['سنة واحدة', 'سنتين', 'سنة'],
  'ساعات': ['ساعة واحدة', 'ساعتين', 'ساعة'],
  'دقائق': ['دقيقة واحدة', 'دقيقتين', 'دقيقة'],
};
const AR_COUNT_RX = new RegExp(`(^|[^\\d–\\-])(\\d+) (${Object.keys(AR_NOUNS).join('|')})(?![\\u0600-\\u06FF])`, 'g');
export const arCounts = (s) => s.replace(AR_COUNT_RX, (all, pre, num, noun) => {
  const n = Number(num);
  const [one, two, many] = AR_NOUNS[noun];
  if (n === 1) return `${pre}${one}`;
  if (n === 2) return `${pre}${two}`;
  const r = n % 100;
  return r >= 3 && r <= 10 ? all : `${pre}${num} ${many}`;
});

/** A unit shown under its number ("210" over "days"): the form that number takes in Arabic. */
export const unitFor = (n, key) => {
  const w = t(key);
  const forms = lang === 'ar' ? AR_NOUNS[w] : null;
  if (!forms) return w;
  const a = Math.abs(Number(n)), r = a % 100;
  if (a === 1) return forms[0].split(' ')[0];
  if (a === 2) return forms[1];
  return r >= 3 && r <= 10 ? w : forms[2];
};

/** The comma between the items of a list of interface words ("، " in Arabic). */
export const listSep = () => (lang === 'ar' ? '، ' : ', ');

/** Translate a stored value (status, role, position…) for display only. */
export const tv = (value) => (value === undefined || value === null || value === '' ? '' : t(String(value)));

/**
 * A { he, en } label of the shared domain (stages, age groups, alert texts…)
 * in the interface language: Hebrew from the label itself, Arabic from the
 * label's own `ar` when it has one, else from the dictionary by its English.
 */
export const tl = (o) => {
  if (o === undefined || o === null) return '';
  if (typeof o !== 'object') return tx(String(o));
  if (o[lang] !== undefined && o[lang] !== null) return o[lang];
  return tx(o.en ?? '');
};

// The keys of i18n/dynamic.js as patterns, the most specific (the most fixed
// text) first, so "Contract ends in {n} days" wins over "{n} days".
let PATTERNS = null;
const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function patterns() {
  if (PATTERNS) return PATTERNS;
  PATTERNS = DYNAMIC.map((k) => {
    const names = [];
    const src = k.split(/(\{\w+\})/).map((part) => {
      const m = /^\{(\w+)\}$/.exec(part);
      if (!m) return escRx(part);
      names.push(m[1]);
      // A count is digits only, so "{payment} {n} days late" cannot take the
      // payer's name into {n}; any other part is the shortest text that fits.
      return m[1] === 'n' || m[1] === 'age' ? '(\\d+)' : '(.+?)';
    }).join('');
    return { k, names, rx: new RegExp(`^${src}$`), weight: k.replace(/\{\w+\}/g, '').length };
  }).sort((a, b) => b.weight - a.weight);
  return PATTERNS;
}

/**
 * Translate an English text the domain built with numbers and names in it
 * ("Contract at Hapoel ends in 12 days"): a dictionary hit first, then the
 * shapes of i18n/dynamic.js, whose filled-in parts are translated the same way.
 */
export function tx(s, depth = 0) {
  if (s === undefined || s === null) return '';
  const str = String(s);
  const dict = DICTS[lang];
  if (!dict) return str;
  const hit = dict[str] ?? dict[norm(str)];
  if (hit) return hit;
  if (depth > 2) return str;
  for (const p of patterns()) {
    const m = p.rx.exec(str);
    if (!m) continue;
    return t(p.k, Object.fromEntries(p.names.map((n, i) => [n, tx(m[i + 1], depth + 1)])));
  }
  return str;
}

/**
 * A text for a document from the Arabic screen: reports and exports are drawn
 * in Hebrew or English (their fonts have no Arabic), so an Arabic interface
 * string goes back to its English key. Other languages pass through.
 */
let REVERSE = null;
export const docText = (s) => {
  if (srcLang() === lang || typeof s !== 'string' || !DICTS[lang]) return s;
  REVERSE ??= Object.fromEntries(Object.entries(DICTS[lang]).map(([k, v]) => [v, k]));
  return REVERSE[s] ?? REVERSE[s.trim()] ?? s;
};

/** Israeli formats: 12/10/26, ₪ / €; Arabic keeps Western digits and a 24-hour clock. */
/**
 * The Intl locale of the interface language, always with Western digits
 * (-u-nu-latn): Israeli formats (12/10/26, ₪ / €) in every language.
 */
export const locale = () => `${BY_CODE[lang]?.locale || 'en-GB'}-u-nu-latn`;

/**
 * Some formats (Arabic) put right-to-left marks between the parts of a date
 * ("02\u200f/12\u200f/26"), which turn the date around next to Latin text. The app shows
 * dates and numbers as one left-to-right run in every language, so the marks
 * are taken out.
 */
export const plainMarks = (s) => String(s).replace(/[\u200e\u200f\u061c]/g, '');

export const fmtNumber = (n) => (n === null || n === undefined || n === '' ? '' : plainMarks(Number(n).toLocaleString(locale())));

export const fmtLongDate = (d, opts = { weekday: 'long', day: '2-digit', month: 'long' }) => {
  const dt = d instanceof Date ? d : new Date(d);
  return isNaN(dt) ? String(d || '') : plainMarks(dt.toLocaleDateString(locale(), opts));
};

/** "October 2026" for a YYYY-MM month key, in the interface language. */
export const fmtMonth = (month, opts = { month: 'long', year: 'numeric' }) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  if (!m) return String(month ?? '');
  return plainMarks(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15)).toLocaleDateString(locale(), { ...opts, timeZone: 'UTC' }));
};

export const fmtDateTime = (d) => {
  const dt = d instanceof Date ? d : new Date(d);
  return isNaN(dt) ? '' : plainMarks(dt.toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }));
};

/** Relative label for a day offset: today / tomorrow / in N days / N days ago. */
export const relDays = (days) => {
  if (days === null || days === undefined) return '';
  if (days === 0) return t('Today');
  if (days === 1) return t('Tomorrow');
  if (days === -1) return t('Yesterday');
  if (days > 0) return t('in {n} days', { n: days });
  return t('{n} days ago', { n: -days });
};
