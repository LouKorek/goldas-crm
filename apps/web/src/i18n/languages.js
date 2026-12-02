// The interface languages, in the order the switcher lists them. One row per
// language: its code (the <html lang> and the localStorage value), its name in
// its own language (what the switcher shows), its direction, the Intl locale
// its dates and numbers are written in (lib/i18n.js adds "-u-nu-latn", so the
// digits are always 0-9), and its dictionary. English is the key language and
// has no dictionary; every other language has a file here with exactly the
// keys of he.js (a test checks each one against he.js).
//
// Adding a language: create xx.js with the keys of he.js, import it below and
// add its row. Only Hebrew and Arabic are right to left.
import HE from './he.js';
import AR from './ar.js';

export const LANGUAGES = [
  { code: 'he', name: 'עברית', dir: 'rtl', locale: 'he-IL', dict: HE },
  { code: 'en', name: 'English', dir: 'ltr', locale: 'en-GB', dict: null },
  { code: 'ar', name: 'العربية', dir: 'rtl', locale: 'ar-IL', dict: AR },
];

export default LANGUAGES;
