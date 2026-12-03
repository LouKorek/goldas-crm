#!/usr/bin/env node
// Screenshots of every screen of the video harness (dev/video.html), for the
// product tour: desktop 1920x1080 and phone 390x844, light and dark, English,
// plus a few screens in Hebrew and Arabic for the language-switch scene. It
// also writes report.json and report.txt: console errors, text that reads as
// an empty state, numbers that are a lone "0", and horizontal overflow.
//
// Start the harness first (it serves on 127.0.0.1:3200):
//   cd apps/web && npx vite --config vite.video.config.js --host 127.0.0.1
// Then:
//   node scripts/video-shots.mjs --out /some/folder              (deviceScaleFactor 2, for the video)
//   node scripts/video-shots.mjs --out /some/folder --scale 1    (quicker, for checking)
//   options: --only <regex on the shot name>  --device desktop,phone  --theme light,dark
//            --langs-only (just the he/ar shots)  --no-full (skip full-page shots)  --jobs 4
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const flag = (name) => args.includes(`--${name}`);
const BASE = opt('base', 'http://127.0.0.1:3200/dev/video.html');
const OUT = path.resolve(opt('out', path.join(os.tmpdir(), 'goldas-video-shots')));
const SCALE = Number(opt('scale', '2'));
const ONLY = opt('only', '') ? new RegExp(opt('only', '')) : null;
const DEVICES = opt('device', 'desktop,phone').split(',');
const THEMES = opt('theme', 'light,dark').split(',');
const JOBS = Number(opt('jobs', '4'));
const FULL = !flag('no-full');

const VIEW = { desktop: { width: 1920, height: 1080, isMobile: false }, phone: { width: 390, height: 844, isMobile: true, hasTouch: true } };

// Every screen of the app (src/lib/nav.js AREAS and the routes of src/App.jsx).
// `click` presses a tab after the page loads; `wait` gives a slow screen more time.
const ROUTES = [
  ['home-today', '/home/today'],
  ['home-snapshot', '/home/snapshot'],
  ['players', '/players'],
  ['player-eden', '/players/p_eden'],
  ['player-shira', '/players/p_shira'],
  ['player-noam', '/players/p_noam'],
  ['player-nadav', '/players/p_nadav'],
  ['market-prospects', '/market/prospects'],
  ['pipeline-men', '/pipeline/men'],
  ['pipeline-women', '/pipeline/women'],
  ['pipeline-youth', '/pipeline/youth'],
  ['pipeline-jewish', '/pipeline/jewish'],
  ['market-requirements', '/market/requirements'],
  ['market-deals', '/market/deals'],
  ['finance', '/finance'],
  ['finance-forecast', '/finance/forecast'],
  ['contacts-clubs', '/contacts/clubs'],
  ['contacts-agencies', '/contacts/agencies'],
  ['contacts-map', '/contacts/clubs?view=map'],
  ['clubs', '/clubs'],
  ['club-maccabi-haifa', '/clubs/club0'],
  ['club-real-betis', '/clubs/club14'],
  ['calendar', '/calendar'],
  ['matches', '/matches'],
  ['scouting-tm-watch', '/scouting/tm-watch'],
  ['scouting-ranking', '/scouting/ranking'],
  ['fifa-windows', '/fifa/windows'],
  ['fifa-calculator', '/fifa/calculator'],
  ['fifa-library', '/fifa/library'],
  ['fifa-eligibility', '/fifa/eligibility'],
  ['fifa-simulator', '/fifa/simulator'],
  ['golda-chat', '/golda', { click: 'Chat' }],
  ['golda-projects', '/golda', { click: 'Projects' }],
  ['golda-actions', '/golda', { click: 'Actions' }],
  ['golda-briefing', '/golda', { click: 'My briefing' }],
  ['tasks', '/tasks'],
  ['notifications', '/notifications'],
  ['social', '/social'],
  ['recycle', '/recycle'],
  ['team', '/team'],
  ...['health', 'quotas', 'backups', 'audit', 'errors', 'whatsapp', 'calendar', 'youtube', 'mail', 'website', 'agreements'].map((k) => [`admin-${k}`, `/admin/${k}`]),
  ['admin-migrations', '/admin/migrations'],
  ['public-player-page', '/p/eden'],
  ['public-sign-page', '/sign/eden'],
];
// The language-switch scene: a few screens in Hebrew and Arabic.
const LANG_ROUTES = [['home-today', '/home/today'], ['players', '/players'], ['player-eden', '/players/p_eden']];

// Text that reads as an empty or broken state (English interface).
const EMPTY = /\b(no data|nothing (yet|here|to show)|no [a-z ]{1,30} yet|not connected|no results|failed to|could not|something went wrong|offline)\b/i;

const shots = [];
const routeKey = (name) => !ONLY || ONLY.test(name);
if (!flag('langs-only')) {
  for (const [name, route, extra] of ROUTES) for (const device of DEVICES) for (const theme of THEMES) {
    const id = `en-${device}-${theme}-${name}`;
    if (routeKey(id)) shots.push({ id, route, extra: extra || {}, device, theme, lang: 'en' });
  }
}
for (const lang of ['he', 'ar']) for (const [name, route] of LANG_ROUTES) for (const device of DEVICES) {
  const id = `${lang}-${device}-light-${name}`;
  if (routeKey(id)) shots.push({ id, route, extra: {}, device, theme: 'light', lang });
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const report = [];

async function shoot(s) {
  const v = VIEW[s.device];
  const context = await browser.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: SCALE, isMobile: v.isMobile, hasTouch: !!v.hasTouch });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  const url = `${BASE}?path=${encodeURIComponent(s.route)}&lang=${s.lang}&theme=${s.theme}`;
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    if (s.extra.click) {
      await page.getByRole('tab', { name: s.extra.click, exact: true }).click({ timeout: 8000 });
    }
    // Wait for the data: no spinner and no skeleton left (at most ~8 s), then let it settle.
    await page.waitForFunction(() => !document.querySelector('.spinner, [class*="skeleton" i], [aria-busy="true"]'), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(s.extra.wait || 900);
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.screenshot({ path: path.join(OUT, `${s.id}.png`) });
    if (FULL && s.device === 'desktop' && s.lang === 'en') await page.screenshot({ path: path.join(OUT, `${s.id}-full.png`), fullPage: true });
    const found = await page.evaluate((emptyRe) => {
      const re = new RegExp(emptyRe, 'i');
      const text = document.body.innerText;
      const empty = [...new Set(text.split('\n').map((l) => l.trim()).filter((l) => l && l.length < 140 && re.test(l)))].slice(0, 12);
      const zeros = [];
      for (const el of document.querySelectorAll('body *')) {
        if (el.children.length || el.closest('svg, input, textarea, select')) continue;
        if (el.textContent.trim() !== '0') continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const label = (el.parentElement?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        zeros.push(label);
      }
      const W = window.innerWidth;
      const overflow = document.documentElement.scrollWidth > W + 1 ? document.documentElement.scrollWidth : 0;
      const wide = [];
      if (overflow) {
        for (const el of document.querySelectorAll('body *')) {
          const r = el.getBoundingClientRect();
          if (r.right > W + 1 && r.width && getComputedStyle(el).position !== 'fixed') {
            let inScroller = false;
            for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const ox = getComputedStyle(a).overflowX; if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') { inScroller = true; break; } }
            if (!inScroller) wide.push(`${el.tagName.toLowerCase()}.${String(el.className || '').slice(0, 40)} right=${Math.round(r.right)}`);
          }
          if (wide.length > 5) break;
        }
      }
      return { empty, zeros: [...new Set(zeros)].slice(0, 10), overflow, wide };
    }, EMPTY.source);
    report.push({ id: s.id, url, errors, ...found });
  } catch (e) {
    report.push({ id: s.id, url, errors: [...errors, `script: ${e.message.split('\n')[0]}`], empty: [], zeros: [], overflow: 0, wide: [] });
  } finally {
    await context.close();
  }
}

const queue = shots.slice();
const started = Date.now();
await Promise.all(Array.from({ length: Math.max(1, JOBS) }, async () => {
  while (queue.length) {
    const s = queue.shift();
    await shoot(s);
    process.stdout.write(`\r${report.length}/${shots.length} ${s.id}                    `);
  }
}));
await browser.close();

report.sort((a, b) => a.id.localeCompare(b.id));
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
const lines = [];
for (const r of report) {
  const issues = [];
  if (r.errors.length) issues.push(`  console errors (${r.errors.length}):\n${r.errors.slice(0, 5).map((e) => `    - ${e}`).join('\n')}`);
  if (r.empty.length) issues.push(`  empty-looking text: ${r.empty.map((e) => JSON.stringify(e)).join(', ')}`);
  if (r.zeros.length) issues.push(`  lone zeros: ${r.zeros.map((e) => JSON.stringify(e)).join(', ')}`);
  if (r.overflow) issues.push(`  horizontal overflow: page is ${r.overflow}px wide${r.wide.length ? ` (${r.wide.join('; ')})` : ''}`);
  if (issues.length) lines.push(`${r.id}\n${issues.join('\n')}`);
}
const summary = `${report.length} screenshots in ${Math.round((Date.now() - started) / 1000)} s, scale ${SCALE}, ${lines.length} with something to look at.\n\n`;
fs.writeFileSync(path.join(OUT, 'report.txt'), summary + lines.join('\n\n') + '\n');
console.log(`\n${summary}Report: ${path.join(OUT, 'report.txt')}`);
