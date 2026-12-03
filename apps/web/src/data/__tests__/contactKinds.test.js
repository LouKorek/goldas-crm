// The contacts book's two kinds in the browser (packages/domain/src/contacts.ts,
// migration 012). Every screen reads contacts through data/contacts.js, whose
// listener normalizes kind and football once, and writes the kind through it;
// the Clubs / Agencies tabs are routes of the one Contacts screen (PR #61), and
// the screens that group people by club count club contacts only. These checks
// read the source, like dealMoneyBoundary.test.js. Run: npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  if (statSync(p).isDirectory()) return name === '__tests__' || name === 'i18n' ? [] : walk(p);
  return /\.(js|jsx)$/.test(name) ? [p] : [];
});
const files = walk(SRC).map((p) => ({ path: relative(SRC, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }));
const read = (path) => files.find((f) => f.path === path)?.text || '';

test('only data/contacts.js listens to contacts, and it normalizes every record', () => {
  // "listenCollection(PATHS.CONTACTS" or "listenCollection('contacts'" anywhere else is a screen filling defaults itself.
  const LISTEN = /listenCollection\(\s*(PATHS\.CONTACTS|['"]contacts['"])/;
  assert.deepEqual(files.filter((f) => f.path !== 'data/contacts.js' && LISTEN.test(f.text)).map((f) => f.path), []);
  const data = read('data/contacts.js');
  assert.match(data, /listenCollection\(PATHS\.CONTACTS, \(rows\) => callback\(rows\.map\(normalizeContact\)\)/);
  assert.match(data, /shapeContactWrite\(data, null\)/);
  assert.match(data, /shapeContactWrite\(data, before\)/);
});

test('a new or changed contact is written through data/contacts.js (the kind is shaped once)', () => {
  const WRITE = /(addDoc_|setDoc_)\(\s*PATHS\.CONTACTS/;
  assert.deepEqual(files.filter((f) => f.path !== 'data/contacts.js' && WRITE.test(f.text)).map((f) => f.path), []);
  const page = read('pages/Contacts.jsx');
  assert.match(page, /addContact\(data\)/);
  assert.match(page, /updateContact\(modal\.edit\.id, data, modal\.edit\)/);
});

test('the tabs are routes of the one Contacts screen, remembered per viewer', () => {
  const app = read('App.jsx');
  assert.match(app, /<Route path="contacts"\s+element=\{<Contacts \/>\} \/>/);
  assert.match(app, /<Route path="contacts\/:tab"\s+element=\{<Contacts \/>\} \/>/);
  const page = read('pages/Contacts.jsx');
  assert.match(page, /const TABS = \{ clubs: 'club', agencies: 'agency' \};/);
  assert.match(page, /localStorage\.getItem\(TAB_KEY\)/);
  // The redirect keeps ?view=map&club=… and the state a search hit passes.
  assert.match(page, /navigate\(\{ pathname: `\/contacts\/\$\{tab\}`, search: location\.search \}, \{ replace: true, state: location\.state \}\)/);
});

test('nav lists the tabs as scopes of /contacts, under the area named Contacts', () => {
  const nav = read('lib/nav.js');
  assert.match(nav, /key: 'clubs', label: t\('Contacts'\), icon: 'clubs', path: '\/contacts'/);
  assert.match(nav, /\{ label: t\('Clubs'\), path: '\/contacts\/clubs', icon: 'clubs', scopeOf: '\/contacts', tab: true \}/);
  assert.match(nav, /\{ label: t\('Agencies'\), path: '\/contacts\/agencies', icon: 'contacts', scopeOf: '\/contacts', tab: true \}/);
});

test('the screens that group people by club count club contacts only', () => {
  for (const path of ['pages/Clubs.jsx', 'pages/Pipeline.jsx']) {
    assert.match(read(path), /listenContacts\(\(rows\) => setContacts\(clubContactsOf\(rows\)\)\)/, path);
  }
  // The recycle bin, the search and the map show an agency contact's agency.
  assert.match(read('data/recycle.js'), /contactOrgName\(r\)/);
  assert.match(read('components/ui/GlobalSearch.jsx'), /c\.kind === 'agency' \? '\/contacts\/agencies' : '\/contacts\/clubs'/);
  assert.match(read('components/contacts/ContactNetwork.jsx'), /n\.agency/);
});
