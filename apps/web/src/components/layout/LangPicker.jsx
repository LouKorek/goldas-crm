import React from 'react';
import { LANGS, LANG_NAMES, getLang, setLang, langDir, t } from 'lib/i18n';

// The interface languages (src/i18n/languages.js), each written in its own
// language so it can be found by someone who cannot read the current one.
// Up to four sit side by side as buttons; a longer list is one native select,
// which every phone opens as its own scrolling picker, so 25 languages stay as
// easy to pick on a 400px screen as three. Picking one reloads the app in that
// language (lib/i18n.js).
export const LANG_BUTTONS_MAX = 4;

export default function LangPicker({ langs = LANGS }) {
  const lang = getLang();
  if (langs.length > LANG_BUTTONS_MAX) {
    return (
      <select className="lang-select" value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t('Language')}>
        {langs.map((l) => <option key={l} value={l} lang={l} dir={langDir(l)}>{LANG_NAMES[l] || l}</option>)}
      </select>
    );
  }
  return (
    <div className="lang-pick" role="radiogroup" aria-label={t('Language')}>
      {langs.map((l) => (
        <button key={l} type="button" role="radio" aria-checked={l === lang} lang={l} dir={langDir(l)}
          className={l === lang ? 'on' : undefined} onClick={() => setLang(l)}>
          {LANG_NAMES[l] || l}
        </button>
      ))}
    </div>
  );
}
