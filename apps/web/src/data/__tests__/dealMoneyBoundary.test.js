// The boundary around a deal's money in the browser (migration 011): the money
// lives in deal_money/{dealId}, and only data/dealMoney.js touches it, loaded
// on demand and only behind can(role, 'money'). A manager's or a viewer's
// browser then never subscribes to it. These checks read the source, so a new
// screen that reaches for the collection, imports the file statically or writes
// money onto deals/{id} fails here before it ships.
// (The dev harness check, scripts/money-harness-check.mjs, runs the pages.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../', import.meta.url));
const MONEY_FILE = join('data', 'dealMoney.js');
const MONEY_KEYS = ['payments', 'commissionTerms', 'commission', 'transferFee', 'salary'];

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  if (statSync(p).isDirectory()) return name === '__tests__' || name === 'i18n' ? [] : walk(p);
  return /\.(js|jsx)$/.test(name) ? [p] : [];
});
const files = walk(SRC).map((p) => ({ path: relative(SRC, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }));
const others = files.filter((f) => f.path !== MONEY_FILE.split(sep).join('/'));
const moneyFile = files.find((f) => f.path === 'data/dealMoney.js');

// The text of a call's arguments, from the "(" after `at` to its matching ")".
const argsAt = (text, at) => {
  const open = text.indexOf('(', at);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') { depth -= 1; if (depth === 0) return text.slice(open + 1, i); }
  }
  return text.slice(open + 1);
};

test('the deal_money and deal_money_audit collections are named only in data/dealMoney.js', () => {
  assert.ok(moneyFile, 'data/dealMoney.js exists');
  const named = others.filter((f) => /['"`]deal_money(_audit)?['"`]/.test(f.text)).map((f) => f.path);
  assert.deepEqual(named, []);
  // The domain's names for them never reach a Firestore call outside it either.
  const used = others.filter((f) => /\b(collection|doc|collectionGroup)\([^)]*DEAL_MONEY(_AUDIT)?_COLLECTION/.test(f.text)).map((f) => f.path);
  assert.deepEqual(used, []);
});

test('data/dealMoney.js is never imported statically, only with import()', () => {
  const STATIC = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"](?:data\/dealMoney|\.\.?\/(?:data\/)?dealMoney)(?:\.js)?['"]/;
  const bare = /(?:^|\n)\s*import\s*['"](?:data\/dealMoney|\.\.?\/(?:data\/)?dealMoney)(?:\.js)?['"]/;
  const offenders = others.filter((f) => STATIC.test(f.text) || bare.test(f.text)).map((f) => f.path);
  assert.deepEqual(offenders, []);
  const dynamic = others.filter((f) => /import\(\s*['"]data\/dealMoney['"]\s*\)/.test(f.text)).map((f) => f.path);
  assert.ok(dynamic.length > 0, 'some screen loads it');
  // Every import() of it uses the one specifier the dev harness maps (vite.harness.config.js).
  const odd = others.filter((f) => /import\(\s*['"][^'"]*dealMoney[^'"]*['"]\s*\)/.test(f.text) && !/import\(\s*['"]data\/dealMoney['"]\s*\)/.test(f.text)).map((f) => f.path);
  assert.deepEqual(odd, []);
});

test('every file that loads data/dealMoney.js checks the money permission first', () => {
  const loaders = others.filter((f) => /import\(\s*['"]data\/dealMoney['"]\s*\)/.test(f.text));
  for (const f of loaders) {
    // can(role, 'money'), a money flag the caller got from useCan('money'), or (the recycle bin) purgeDoc_'s admin check.
    assert.match(f.text, /can\([^)]*'money'\)|if \(!money\)|state\.money|purgeDoc_\(/, `${f.path} loads deal money without a money check`);
  }
});

test('every export of data/dealMoney.js is behind the role check', () => {
  const t = moneyFile.text;
  assert.match(t, /const mayMoney = \(\) => can\(currentUserMeta\(\)\.role, 'money'\)/);
  // The listener: no onSnapshot before the check, and the check returns early.
  const listen = t.slice(t.indexOf('export const listenDealMoney'), t.indexOf('\n};', t.indexOf('export const listenDealMoney')));
  assert.ok(listen.indexOf('if (!mayMoney())') >= 0 && listen.indexOf('if (!mayMoney())') < listen.indexOf('onSnapshot('), 'listenDealMoney checks the role before it subscribes');
  assert.match(listen, /if \(!mayMoney\(\)\) \{ callback\(null\); return \(\) => \{\}; \}/);
  // The writer every change goes through asserts it first.
  const write = t.slice(t.indexOf('const writeMoney'), t.indexOf('getDoc(', t.indexOf('const writeMoney')));
  assert.match(write, /assertMoney\(\);/);
  // Each exported function asserts, or goes through a function that does.
  const blocks = t.split(/\n(?=export )/).filter((b) => b.startsWith('export const'));
  assert.ok(blocks.length >= 8, `exports found: ${blocks.length}`);
  for (const b of blocks) {
    const name = /export const (\w+)/.exec(b)[1];
    assert.match(b, /mayMoney\(\)|assertMoney\(\)|writeMoney\(|updatePayment\(/, `${name} reaches deal money without the role check`);
  }
});

test('no file writes a money key onto deals/{id}', () => {
  const WRITE = /\b(addDoc_|updateDoc_|setDoc|updateDoc|addDoc)\(\s*(?:doc\(\s*db\s*,\s*)?(?:PATHS\.DEALS|'deals'|"deals")/g;
  const KEY = new RegExp(`(?:^|[\\s{,])(${MONEY_KEYS.join('|')})\\s*(?::|,|\\})`);
  const offenders = [];
  for (const f of files) {
    for (const m of f.text.matchAll(WRITE)) {
      const args = argsAt(f.text, m.index);
      if (KEY.test(args)) offenders.push(`${f.path}: ${m[0]}…`);
    }
  }
  assert.deepEqual(offenders, []);
  // The payment writers are thin wrappers in data/deals.js; the writes live in data/dealMoney.js.
  const deals = files.find((f) => f.path === 'data/deals.js').text;
  assert.doesNotMatch(deals, /savePayments|updateDoc_\(PATHS\.DEALS, deal\.id, \{ payments/);
  assert.match(deals, /import\('data\/dealMoney'\)/);
});

test('the deals listeners drop money for a role without it', () => {
  const deals = files.find((f) => f.path === 'data/deals.js').text;
  assert.match(deals, /money \? rows : rows\.map\(stripDealMoney\)/);
  // No screen opens its own raw listener on deals: they go through listenDeals (or pick fields).
  const raw = others.filter((f) => /listenCollection\(\s*PATHS\.DEALS\s*,/.test(f.text)).map((f) => f.path);
  assert.deepEqual(raw.sort(), ['components/contacts/ContactNetwork.jsx', 'data/deals.js'].sort());
  const network = files.find((f) => f.path === 'components/contacts/ContactNetwork.jsx').text;
  const picked = argsAt(network, network.indexOf('listenCollection(PATHS.DEALS'));
  for (const k of MONEY_KEYS) assert.doesNotMatch(picked, new RegExp(`\\b${k}\\b`), `ContactNetwork keeps ${k}`);
});
