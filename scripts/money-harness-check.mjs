// A deal's money in the browser, checked on the running pages of the dev
// harness (apps/web/dev, invented data): as a manager no page loads
// data/dealMoney.js or listens to deal_money, and no deal reaches a screen with
// money on it; as an admin the pages that show money listen to it and show it.
// It also takes the screenshots (1366x768) of Deals (a deal's drawer with its
// payments and commission terms), Finance and Home, for both roles.
//
// Start the harness first:
//   cd apps/web && npx vite --config vite.harness.config.js --host 127.0.0.1
// then:
//   node scripts/money-harness-check.mjs [<screenshot dir>]
// Exits 1 when a check fails.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.HARNESS_URL || 'http://127.0.0.1:3100';
const out = process.argv[2] || '';
if (out) mkdirSync(out, { recursive: true });
const MONEY_KEYS = ['payments', 'commissionTerms', 'commission', 'transferFee', 'salary'];
// The deal opened in the drawer: d5 has payments and commission terms (dev/fixtures.js, fixtures-wave5.js).
const PAGES = [
  ['deals', '/market/deals?deal=d5'],
  ['finance', '/finance'],
  ['home', '/home/today'],
];

const browser = await chromium.launch();
const failures = [];
const fail = (msg) => { failures.push(msg); console.log(`  FAIL ${msg}`); };
const ok = (msg) => console.log(`  ok   ${msg}`);

for (const role of ['manager', 'admin']) {
  console.log(`${role}:`);
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL' });
  for (const [name, path] of PAGES) {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // Every module the page fetches: the money module must not be among a manager's.
    const modules = [];
    page.on('request', (r) => { if (/\/(data\/dealMoney|dev\/mock-dealMoney)\.js/.test(r.url())) modules.push(r.url()); });
    await page.goto(`${BASE}/dev/app.html?path=${encodeURIComponent(path)}&role=${role}`);
    await page.waitForSelector('.main-content > *', { timeout: 20000 });
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(() => ({
      listened: window.__listened || [],
      money: window.__dealMoney || null,
    }));
    const listensMoney = seen.listened.includes('deal_money');
    const text = await page.evaluate(() => document.body.innerText);
    if (role === 'manager') {
      if (listensMoney) fail(`${name}: a manager's page listened to deal_money`); else ok(`${name}: no listener on deal_money`);
      if (seen.money || modules.length) fail(`${name}: a manager's page loaded data/dealMoney.js`); else ok(`${name}: data/dealMoney.js never loaded`);
      if (seen.listened.includes('deals')) ok(`${name}: deals listened (without money)`);
    } else if (name !== 'home' || seen.money) {
      // Home loads it for the payment alerts; Deals and Finance always.
      if (!listensMoney || !seen.money || !seen.money.listens) fail(`${name}: an admin's page did not listen to deal_money`); else ok(`${name}: listens to deal_money (${seen.money.listens}x)`);
    }
    if (name === 'deals') {
      const shown = /תשלומים|Payments/.test(text) && /30,000|30000|‏30,000/.test(text);
      if (role === 'admin' && !shown) fail('deals: the admin drawer shows no payments');
      if (role === 'admin' && shown) ok('deals: the admin drawer shows the payments');
      if (role === 'manager' && /30,000|12,000|25,000/.test(text)) fail('deals: a money figure is on the manager\'s screen');
    }
    if (name === 'finance' && role === 'admin') {
      if (/עמלה|Commission/.test(text) && /₪|€|\$/.test(text)) ok('finance: payments listed'); else fail('finance: no payments on the admin\'s page');
    }
    if (errors.length) fail(`${name}: page errors: ${[...new Set(errors)].join(' | ').slice(0, 300)}`);
    if (out) await page.screenshot({ path: `${out}/${role}-${name}.png`, fullPage: false });
    await page.close();
  }
  await ctx.close();
}
// The deals as a manager's screen gets them: none carries a money key.
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/dev/app.html?path=${encodeURIComponent('/market/deals')}&role=manager`);
  await page.waitForSelector('.main-content > *', { timeout: 20000 });
  // d9 still has its payments on the deal (a deal from before migration 011, dev/fixtures.js).
  const got = await page.evaluate(async (MONEY) => {
    const { listenDeals } = await import('/src/data/deals.js');
    const { FIXTURES } = await import('/dev/fixtures.js');
    const legacy = (FIXTURES.deals.find((d) => d.id === 'd9') || {}).payments;
    const keys = await new Promise((res) => { const u = listenDeals({}, (rows) => { setTimeout(() => u(), 0); res(rows.flatMap((r) => Object.keys(r).filter((k) => MONEY.includes(k)))); }); });
    return { keys, legacy: Array.isArray(legacy) && legacy.length > 0 };
  }, MONEY_KEYS);
  if (!got.legacy) fail('the fixture deal d9 lost its legacy payments (the check below would prove nothing)');
  if (got.keys.length) fail(`listenDeals gave a manager money keys: ${[...new Set(got.keys)].join(', ')}`); else ok('listenDeals gives a manager no money key (a legacy deal included)');
  await ctx.close();
}
await browser.close();
console.log(failures.length ? `\n${failures.length} check(s) failed.` : '\nAll money checks passed.');
process.exit(failures.length ? 1 : 0);
