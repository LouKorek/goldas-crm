// Video harness entry. The interface language comes from ?lang= (en by
// default, he, ar): it is stored where the app keeps it (localStorage 'lang')
// before lib/i18n loads, since i18n reads it once when its module loads; then
// the dictionary is fetched before any screen is imported, as in src/index.jsx.
const q = new URLSearchParams(location.search);
const lang = ['en', 'he', 'ar'].includes(q.get('lang')) ? q.get('lang') : 'en';
try { localStorage.setItem('lang', lang); } catch { /* private window */ }
// Remembered tabs would make a recording depend on the last one; start clean.
try { ['home-tab', 'contacts-tab', 'golda-tab'].forEach((k) => localStorage.removeItem(k)); } catch { /* private window */ }

const { applyDocumentLang, loadLanguage } = await import('../src/lib/i18n');
applyDocumentLang();
await loadLanguage();
await import('./video.jsx');
