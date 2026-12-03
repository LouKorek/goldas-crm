// Dev only: the video harness (dev/video.html) for recording the product tour.
//   cd apps/web && npx vite --config vite.video.config.js --host 127.0.0.1
//   http://127.0.0.1:3200/dev/video.html?path=/home/today&lang=en&theme=light
// The same stand-ins as vite.harness.config.js, but over a fictional agency
// book (dev/fixtures-demo.js) instead of the test fixtures, and with no
// Firebase at all: Firestore lives in the page (dev/mock-firestore-demo.js),
// the Netlify functions answer from dev/mock-api-demo.js. The normal harness
// (vite.harness.config.js, port 3100) and its checks are untouched.
import { defineConfig, mergeConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import base from './vite.config.js';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));
const DEV = r('./dev/');
const SRC_FIREBASE = r('./src/lib/firebase.js');

const alias = (from, file) => ({ find: new RegExp(`^${from.replace(/\//g, '\\/')}$`), replacement: r(`./dev/${file}`) });

// The shared dev mocks read './fixtures.js' (the test fixtures); here they read the demo book.
// src/lib/db.js and src/lib/alerts.js import './firebase' relatively; that is the demo stand-in too.
const demoRedirects = {
  name: 'video-demo-redirects',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!importer) return null;
    const from = path.dirname(importer.split('?')[0]);
    if (source === './fixtures.js' && from + path.sep === DEV) return r('./dev/fixtures-demo.js');
    if (source.startsWith('.') && path.resolve(from, source).replace(/\.js$/, '') === SRC_FIREBASE.replace(/\.js$/, '')) return r('./dev/mock-firebase-demo.js');
    return null;
  },
};

export default mergeConfig(base, defineConfig({
  plugins: [demoRedirects],
  resolve: {
    alias: [
      alias('firebase/app', 'mock-firebase-app-demo.js'),
      alias('firebase/auth', 'mock-firebase-auth-demo.js'),
      alias('firebase/firestore', 'mock-firestore-demo.js'),
      alias('lib/firebase', 'mock-firebase-demo.js'),
      alias('lib/api', 'mock-api-demo.js'),
      alias('lib/highlights-cut', 'mock-highlights-cut.js'),
      alias('data/calendarSync', 'mock-calendarSync-demo.js'),
      alias('data/youtube', 'mock-youtube-demo.js'),
      alias('data/website', 'mock-website-demo.js'),
      alias('data/admin', 'mock-admin-demo.js'),
      alias('data/completeness', 'mock-completeness-demo.js'),
      alias('data/playerPages', 'mock-playerPages-demo.js'),
      alias('data/agreements', 'mock-agreements-demo.js'),
      alias('data/push', 'mock-push.js'),
      alias('data/mail', 'mock-mail-demo.js'),
      alias('data/golda', 'mock-golda-demo.js'),
      alias('data/forecast', 'mock-forecast.js'),
      alias('data/dealMoney', 'mock-dealMoney.js'),
      alias('data/injuries', 'mock-injuries-demo.js'),
      alias('data/prospectRank', 'mock-prospectRank.js'),
    ],
  },
  optimizeDeps: { exclude: ['firebase'] },
  server: { port: 3200, strictPort: true },
}));
