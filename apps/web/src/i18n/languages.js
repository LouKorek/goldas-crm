// The interface languages, in the order the switcher lists them. One row per
// language: its code (the <html lang> and the localStorage value), its name in
// its own language (what the switcher shows), its direction, the Intl locale
// its dates and numbers are written in (lib/i18n.js adds "-u-ca-gregory-hc-h23-nu-latn",
// so digits are always 0-9, the calendar Gregorian and the clock 24-hour), and its dictionary. English is the key language and
// has no dictionary; every other language has a file here with exactly the
// keys of he.js (a test checks each one against he.js).
//
// Hebrew, the default, is bundled with the app (`dict`). Every other
// dictionary is its own file, fetched only by people who use that language
// (`load`): lib/i18n.js loadLanguage() reads it before the app's first render,
// so a page never carries 25 dictionaries.
//
// Adding a language: create xx.js with the keys of he.js and add its row with
// `load: () => import('./xx.js')`. Right to left: he, ar, fa (also listed in
// apps/web/index.html, so the direction is right before the first paint).
import HE from './he.js';

export const LANGUAGES = [
  { code: 'he', name: 'עברית', dir: 'rtl', locale: 'he-IL', dict: HE },
  { code: 'en', name: 'English', dir: 'ltr', locale: 'en-GB', dict: null },
  { code: 'ar', name: 'العربية', dir: 'rtl', locale: 'ar-IL', load: () => import('./ar.js') },
  { code: 'ru', name: 'Русский', dir: 'ltr', locale: 'ru-RU', load: () => import('./ru.js') },
  { code: 'uk', name: 'Українська', dir: 'ltr', locale: 'uk-UA', load: () => import('./uk.js') },
  { code: 'fr', name: 'Français', dir: 'ltr', locale: 'fr-FR', load: () => import('./fr.js') },
  { code: 'es', name: 'Español', dir: 'ltr', locale: 'es-ES', load: () => import('./es.js') },
  { code: 'pt', name: 'Português', dir: 'ltr', locale: 'pt-BR', load: () => import('./pt.js') },
  { code: 'de', name: 'Deutsch', dir: 'ltr', locale: 'de-DE', load: () => import('./de.js') },
  { code: 'it', name: 'Italiano', dir: 'ltr', locale: 'it-IT', load: () => import('./it.js') },
  { code: 'nl', name: 'Nederlands', dir: 'ltr', locale: 'nl-NL', load: () => import('./nl.js') },
  { code: 'ro', name: 'Română', dir: 'ltr', locale: 'ro-RO', load: () => import('./ro.js') },
  { code: 'tr', name: 'Türkçe', dir: 'ltr', locale: 'tr-TR', load: () => import('./tr.js') },
  { code: 'el', name: 'Ελληνικά', dir: 'ltr', locale: 'el-GR', load: () => import('./el.js') },
  { code: 'am', name: 'አማርኛ', dir: 'ltr', locale: 'am-ET', load: () => import('./am.js') },
  { code: 'pl', name: 'Polski', dir: 'ltr', locale: 'pl-PL', load: () => import('./pl.js') },
  { code: 'cs', name: 'Čeština', dir: 'ltr', locale: 'cs-CZ', load: () => import('./cs.js') },
  { code: 'sr', name: 'Srpski', dir: 'ltr', locale: 'sr-Latn-RS', load: () => import('./sr.js') },
  { code: 'hr', name: 'Hrvatski', dir: 'ltr', locale: 'hr-HR', load: () => import('./hr.js') },
  { code: 'hu', name: 'Magyar', dir: 'ltr', locale: 'hu-HU', load: () => import('./hu.js') },
  { code: 'fa', name: 'فارسی', dir: 'rtl', locale: 'fa-IR', load: () => import('./fa.js') },
  { code: 'hi', name: 'हिन्दी', dir: 'ltr', locale: 'hi-IN', load: () => import('./hi.js') },
  { code: 'zh', name: '简体中文', dir: 'ltr', locale: 'zh-CN', load: () => import('./zh.js') },
  { code: 'ja', name: '日本語', dir: 'ltr', locale: 'ja-JP', load: () => import('./ja.js') },
  { code: 'ko', name: '한국어', dir: 'ltr', locale: 'ko-KR', load: () => import('./ko.js') },
];

export default LANGUAGES;
