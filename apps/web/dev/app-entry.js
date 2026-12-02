// Like src/index.jsx: the chosen language's dictionary loads before the harness
// imports any screen, because many labels are resolved when their module loads.
import { applyDocumentLang, loadLanguage } from '../src/lib/i18n';
applyDocumentLang();
loadLanguage().then(() => import('./app.jsx'));
