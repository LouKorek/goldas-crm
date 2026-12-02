import React from 'react';
import ReactDOM from 'react-dom/client';
import { applyDocumentLang, loadLanguage } from './lib/i18n';

// Language and direction are set before the first paint, so Hebrew never
// flashes left-to-right. The chosen language's dictionary is fetched before
// the app is imported, because many labels are resolved once when their
// module loads.
applyDocumentLang();

loadLanguage().then(() => import('./App')).then(({ default: App }) => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode><App /></React.StrictMode>
  );
});
