// Transfermarkt watch — finds football players worldwide with an Israeli /
// Jewish connection, playing OUTSIDE Israel.
//
// Two detection tracks, run daily (see tm-watch-cron.js) or on demand from
// the TM Watch screen:
//
//   A. CITIZENSHIP — Transfermarkt's "Foreigners" statistic lists every
//      player with Israeli citizenship currently playing outside Israel.
//      A daily diff of that list catches: brand-new profiles, existing
//      players whose profile just gained Israeli citizenship, and players
//      who moved abroad. Highest confidence.
//
//   B. NAMES — a large curated database of Jewish/Israeli surnames and
//      first names (data/jewish-names.js, ~650 search spellings expanded by
//      transliteration folding) is rotated through Transfermarkt's player
//      search, a batch per run. New hits are verified via their profile
//      page (citizenship, club, league country) and excluded if they play
//      in Israel, are retired, or are 40+.
//
// Results live in the `tmWatch` Firestore collection; the client screen is
// /pipeline/jewish/tm-watch. New candidates are emailed to the owner.
//
// Env: FIREBASE_SERVICE_ACCOUNT_KEY, SCRAPER_API_KEY, GMAIL_APP_PASSWORD.

const { admin, getDb, OWNER_EMAIL } = require('./lib/firestore.js');
const { withAuth } = require('./lib/auth.js');
const { runJob } = require('./lib/jobs.js');
const cheerio    = require('cheerio');
const nodemailer = require('nodemailer');
const { matchName, buildQueries } = require('./data/jewish-names.js');
const { scraperAccount } = require('./lib/scraper-account.js');
const { tmSpendCap, creditGate } = require('./lib/tm-budget.js');

const TM_BASE        = 'https://www.transfermarkt.com';
const ISRAEL_LAND_ID = 74;

// Per-run request budget (overridable via app_meta/tmWatch doc).
const DEFAULTS = {
  nameQueriesPerRun: 50,   // TM search queries per run (rotates the full list)
  profileFetchCap:   40,   // max new-candidate profile verifications per run
  maxPagesPerHost:   6,    // legionaere pagination cap per host country
};


// ───────────────────── Fetch via ScraperAPI ─────────────────────
// Transfermarkt is fully server-rendered — no JS render needed, which keeps
// ScraperAPI usage at 1 credit per request.
// Credit accounting: DIRECT_COUNT costs nothing, REQUEST_COUNT is the
// number of ScraperAPI credits actually consumed.
let REQUEST_COUNT = 0;
let DIRECT_COUNT  = 0;
// The run's credit ceiling (lib/tm-budget.js creditGate), set at the start of
// every run. Free direct requests never ask it; paid ones always do.
let GATE = creditGate(0);
// Once Transfermarkt starts refusing us outright, every later direct attempt
// will fail too — so after a few refusals we stop wasting round trips and go
// straight to the proxy for the rest of the run.
let DIRECT_FAILURES = 0;
const DIRECT_GIVE_UP_AFTER = 3;

function tmHeaders(targetUrl) {
  const isJson = targetUrl.includes('/ceapi/');
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    'Accept': isJson ? 'application/json' : 'text/html,application/xhtml+xml',
    ...(isJson ? { 'X-Requested-With': 'XMLHttpRequest', 'Referer': TM_BASE + '/' } : {}),
    'Accept-Language': 'en-US,en;q=0.9',
  };
}

async function fetchHtml(targetUrl) {
  const apiKey = (process.env.SCRAPER_API_KEY || '').trim();

  // Try the plain request first — it is free. Only pay for a credit when
  // this is actually blocked.
  if (DIRECT_FAILURES < DIRECT_GIVE_UP_AFTER) {
    try {
      DIRECT_COUNT++;
      const res = await fetch(targetUrl, { headers: tmHeaders(targetUrl) });
      if (res.ok) { DIRECT_FAILURES = 0; return res.text(); }
      DIRECT_FAILURES++;
    } catch (e) { DIRECT_FAILURES++; }
  }

  if (!apiKey) throw new Error(`fetch ${targetUrl} → blocked and no proxy key`);
  if (!GATE.take()) throw new Error(`fetch ${targetUrl} → blocked and today's ScraperAPI credits are spent`);
  REQUEST_COUNT++;
  const res = await fetch(
    `https://api.scraperapi.com/?${new URLSearchParams({ api_key: apiKey, url: targetUrl }).toString()}`,
    { headers: tmHeaders(targetUrl) });
  if (!res.ok) throw new Error(`fetch ${targetUrl} → ${res.status}`);
  return res.text();
}

const tmIdFromHref = (href) => {
  const m = /\/spieler\/(\d+)/.exec(href || '');
  return m ? m[1] : null;
};
const abs = (href) => (href && href.startsWith('/') ? TM_BASE + href : href);

// ───────────────────── Track A: citizenship (Foreigners pages) ──────────
async function scanCitizenshipTrack(log, timeUp) {
  const players = new Map(); // tmId → player
  const overviewUrl = `${TM_BASE}/land-statistik/legionaere/statistik/stat/?land_id=${ISRAEL_LAND_ID}`;
  const $ov = cheerio.load(await fetchHtml(overviewUrl));

  // Country rows link to per-host-country player lists.
  const hosts = [];
  $ov('table.items a[href*="/spieler-statistik/legionaere/"]').each((_, a) => {
    const href = $ov(a).attr('href');
    const text = $ov(a).text().trim();
    if (!href || !text) return;
    if (!hosts.some(h => h.href === href)) hosts.push({ href, country: text });
  });
  log.push(`Track A: ${hosts.length} host countries`);

  let complete = true;
  for (const host of hosts) {
    if (timeUp()) { complete = false; log.push('Track A: time budget hit'); break; }
    const seenPages = new Set();
    let pageUrls = [abs(host.href)];
    for (let i = 0; i < pageUrls.length && seenPages.size < DEFAULTS.maxPagesPerHost; i++) {
      const url = pageUrls[i];
      if (seenPages.has(url)) continue;
      seenPages.add(url);
      let $;
      try { $ = cheerio.load(await fetchHtml(url)); }
      catch (e) { log.push(`A ${host.country}: ${e.message}`); continue; }

      $('table.items tbody > tr').each((_, tr) => {
        const $tr = $(tr);
        const a = $tr.find('a[href*="/profil/spieler/"]').first();
        const id = tmIdFromHref(a.attr('href'));
        if (!id || players.has(id)) return;
        const cells = $tr.children('td').map((_, td) => $(td).text().trim().replace(/\s+/g, ' ')).get();
        if (cells.length < 4) return; // nested sub-row
        const clubA   = $tr.find('a[href*="/startseite/verein/"]').first();
        const clubTd  = clubA.closest('td').last();
        const leagueA = $tr.find('a[href*="/wettbewerb/"]').first();
        const leagueCode = (/\/wettbewerb\/([A-Za-z0-9]+)/.exec(leagueA.attr('href') || '') || [])[1] || '';
        // Citizenship flags only — drop any flag rendered inside the club/league cell.
        const flags = $tr.find('img.flaggenrahmen')
          .filter((_, f) => !(clubTd.length && $.contains(clubTd.get(0), f)))
          .map((_, f) => $(f).attr('title')).get().filter(Boolean);
        const name = a.text().trim() || a.attr('title') || '';
        // cells[1] is "Name Position" from the nested table — strip the name.
        const position = (cells[1] || '').replace(name, '').trim();
        const contractUntil = cells.find(c => /^\d{2}[./-]\d{2}[./-]\d{4}$/.test(c)) || '';
        const mv = cells[cells.length - 1] || '';
        players.set(id, {
          tmId: id,
          name,
          tmUrl: abs(a.attr('href')),
          club: clubA.attr('title') || clubA.text().trim() || '',
          clubCountry: host.country,
          league: leagueA.text().trim() || '',
          leagueCode,
          contractUntil,
          position,
          citizenships: flags,
          marketValue: /€|k|m/.test(mv) ? mv : '',
          age: parseInt(cells[2], 10) || null,
          matchType: 'citizenship',
          tier: 0,
          matchedOn: 'Israeli citizenship (plays abroad)',
        });
      });

      // Follow pagination on the first page only.
      if (i === 0) {
        $('ul.tm-pagination a, .pager a, ul.pagination a').each((_, a) => {
          const href = abs($(a).attr('href'));
          if (href && /\/page\/\d+/.test(href) && !pageUrls.includes(href)) pageUrls.push(href);
        });
        pageUrls = pageUrls.slice(0, DEFAULTS.maxPagesPerHost);
      }
    }
  }
  log.push(`Track A: ${players.size} players with Israeli citizenship abroad${complete ? '' : ' (partial)'}`);
  return { players, complete };
}

// ───────────────────── Track B: name search rotation ─────────────────────
async function scanNameTrack(meta, existingIds, log, timeUp) {
  const queries = buildQueries();
  const perRun  = meta.nameQueriesPerRun || DEFAULTS.nameQueriesPerRun;
  const start   = (meta.cursor || 0) % queries.length;
  const batch   = [];
  for (let i = 0; i < perRun; i++) batch.push(queries[(start + i) % queries.length]);

  const candidates = new Map(); // tmId → shallow candidate
  let processed = 0;
  for (const q of batch) {
    if (timeUp()) { log.push('Track B: time budget hit'); break; }
    processed++;
    let $;
    try { $ = cheerio.load(await fetchHtml(`${TM_BASE}/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(q)}`)); }
    catch (e) { log.push(`B "${q}": ${e.message}`); continue; }
    $('table.items tbody > tr').each((_, tr) => {
      const $tr = $(tr);
      const a = $tr.find('a[href*="/profil/spieler/"]').first();
      const id = tmIdFromHref(a.attr('href'));
      if (!id || candidates.has(id) || existingIds.has(id)) return;
      const cells = $tr.children('td').map((_, td) => $(td).text().trim().replace(/\s+/g, ' ')).get();
      if (cells.length < 4) return;
      const rowText = cells.join(' ');
      if (/retired|karriereende/i.test(rowText)) return;              // פרשו — לא רלוונטי
      const age = parseInt(cells[3], 10);
      if (age && age >= 40) return;
      const flags = $tr.find('img.flaggenrahmen').map((_, f) => $(f).attr('title')).get().filter(Boolean);
      if (flags.includes('Israel')) return; // Track A owns citizenship cases
      const name = a.text().trim() || a.attr('title') || '';
      const nameHit = matchName(name);
      if (!nameHit) return;
      candidates.set(id, {
        tmId: id, name, tmUrl: abs(a.attr('href')),
        citizenships: flags, age: age || null,
        tier: nameHit.tier, matchedOn: nameHit.matchedOn, matchType: 'name',
      });
    });
  }
  const nextCursor = (start + processed) % queries.length;
  log.push(`Track B: queries ${start}–${start + processed} / ${queries.length}, ${candidates.size} unverified candidates`);
  return { candidates, nextCursor, processed };
}

// Verify a name-track candidate via their profile page. Returns enriched
// candidate, or null if excluded (Israel league / retired).
async function verifyCandidate(cand, log) {
  let html;
  try { html = await fetchHtml(cand.tmUrl); }
  catch (e) { log.push(`verify ${cand.name}: ${e.message}`); return { ...cand, verifyFailed: true }; }
  const $ = cheerio.load(html);

  // Info-table label/value pairs.
  const info = {};
  $('span.info-table__content--regular').each((_, el) => {
    const label = $(el).text().trim().replace(/:$/, '');
    const val = $(el).next('span.info-table__content--bold');
    if (label && val.length) info[label] = val;
  });

  const citiz = info['Citizenship']
    ? info['Citizenship'].find('img.flaggenrahmen').map((_, f) => $(f).attr('title')).get()
      .concat(info['Citizenship'].text().trim().split(/\s{2,}/)).map(s => (s || '').trim()).filter(Boolean)
    : cand.citizenships;
  const citizenships = [...new Set(citiz)];

  const clubA = $('.data-header__club a, a.data-header__club-link').first();
  const club  = clubA.text().trim() || (info['Current club'] ? info['Current club'].text().trim() : '');
  const leagueA = $('a[href*="/startseite/wettbewerb/"]').first();
  const league  = leagueA.text().trim();
  const leagueCode = (/\/wettbewerb\/([A-Za-z0-9]+)/.exec(leagueA.attr('href') || '') || [])[1] || '';
  const tierWord = /League level:?\s*([A-Za-z]+)\s+Tier/i.exec($('.data-header').text());
  const leagueTier = tierWord ? ({ first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 }[tierWord[1].toLowerCase()] || null) : null;
  // League country: the small flag beside the league line in the header.
  const clubCountry = $('.data-header__league-area img.flaggenrahmen, .data-header__club-info img.flaggenrahmen')
    .first().attr('title') || '';

  const headerText = $('.data-header').text();
  if (/retired/i.test(club) || /Retired since/i.test(headerText)) return null;
  if ((clubCountry || '').toLowerCase() === 'israel') return null;
  if (citizenships.includes('Israel') && (clubCountry || '').toLowerCase() === 'israel') return null;

  const mv = $('.data-header__market-value-wrapper').first().text().trim().replace(/\s+/g, ' ').split('Last update')[0].trim();
  const pos = info['Position'] ? info['Position'].text().trim() : '';

  return {
    ...cand,
    citizenships,
    club: club || cand.club || '',
    league, leagueCode, leagueTier, clubCountry,
    marketValue: /€/.test(mv) ? mv : '',
    position: pos,
    // A name candidate that turns out to hold Israeli citizenship but plays
    // abroad is effectively a citizenship match.
    matchType: citizenships.includes('Israel') ? 'citizenship' : 'name',
    matchedOn: citizenships.includes('Israel')
      ? `Israeli citizenship + ${cand.matchedOn}`
      : cand.matchedOn,
    tier: citizenships.includes('Israel') ? 0 : cand.tier,
  };
}

// ───────────────── Israel career-history check ─────────────────
// TM's internal transfer-history API returns every career move (youth
// included) with a country flag URL per club — /flagge/.../74.png = Israel.
// One request per player, cached forever on the doc as israelHistory:
// 'never' | 'played'.
const HISTORY_VERSION = 4;

// Transfermarkt's country ids: Israel is 74, and every club in the transfer
// history carries its flag URL. Country names never appear in the payload —
// which is why searching the pages for "Israel" found nothing.
const ISR_FLAG = /\/flagge\/[^"']*\/74\.png/i;

async function checkIsraelHistory(tmId, clubCountry) {
  // The career and profile pages are now client-rendered: they return 95KB of
  // chrome with no results table and no competition links at all, which is
  // what made every player look like he had never played in Israel. The
  // transfer history the page itself loads is plain JSON, answers a direct
  // request, and costs no proxy credit.
  let payload = null;
  try {
    payload = JSON.parse(await fetchHtml(`${TM_BASE}/ceapi/transferHistory/list/${tmId}`));
  } catch (e) {
    return null;   // unread — retried next run rather than written off as "never"
  }
  if (!payload || !Array.isArray(payload.transfers)) return null;

  const israelClubs = new Set();
  for (const t of payload.transfers) {
    for (const side of [t.from, t.to]) {
      if (side && ISR_FLAG.test(side.countryFlag || '')) {
        israelClubs.add((side.clubName || 'Israel').trim());
      }
    }
  }

  // A player still at his first club has no transfers to inspect; the club
  // country already collected by the scan settles it.
  if (!israelClubs.size && /^israel$/i.test((clubCountry || '').trim())) {
    israelClubs.add('Israel');
  }

  return {
    israelHistory: israelClubs.size ? 'played' : 'never',
    israelClubs: [...israelClubs].filter(Boolean).slice(0, 8),
    transferCount: payload.transfers.length,
    historyVersion: HISTORY_VERSION,
  };
}

// ───────────────────── Email digest ─────────────────────
function buildEmail(newOnes) {
  const gold = '#C9A84C', dark = '#16201A';
  const label = { 0: '🇮🇱 Israeli citizenship', 1: '🕎 Strong name match', 2: '❔ Possible name match' };
  const groups = [0, 1, 2].map(t => ({ t, items: newOnes.filter(p => p.tier === t) })).filter(g => g.items.length);
  let rows = '';
  for (const g of groups) {
    rows += `<tr><td style="padding:16px 0 4px;font:700 13px Arial;color:${gold};text-transform:uppercase;letter-spacing:.04em">${label[g.t]} (${g.items.length})</td></tr>`;
    for (const p of g.items) {
      rows += `<tr><td><div style="border-left:3px solid ${g.t === 0 ? '#4A90D9' : gold};background:#faf8f2;border-radius:6px;padding:10px 14px;margin:5px 0">
        <div style="font:600 14px Arial;color:#1c1c1c"><a href="${p.tmUrl}" style="color:#1c1c1c;text-decoration:none">${p.name}</a>${p.age ? ` · ${p.age}` : ''}${p.position ? ` · ${p.position}` : ''}</div>
        <div style="font:12px Arial;color:#666;margin-top:2px">${[p.club, p.clubCountry, p.marketValue].filter(Boolean).join(' · ')}</div>
        <div style="font:11px Arial;color:#999;margin-top:2px">${p.matchedOn} · <a href="${p.tmUrl}" style="color:${gold}">Transfermarkt ↗</a></div>
      </div></td></tr>`;
    }
  }
  return `<div style="max-width:620px;margin:0 auto;font-family:Arial"><div style="background:${dark};padding:20px 24px;border-radius:12px 12px 0 0"><div style="font:700 22px Georgia,serif;color:${gold}">Gold A&amp;S</div><div style="font:12px Arial;color:#9bbf9d;letter-spacing:.1em;text-transform:uppercase;margin-top:2px">TM Watch · ${newOnes.length} new candidate${newOnes.length === 1 ? '' : 's'}</div></div><div style="border:1px solid #eee;border-top:none;border-radius:0 0 12px 12px;padding:8px 24px 20px"><table width="100%" cellpadding="0" cellspacing="0">${rows}</table><div style="font:11px Arial;color:#aaa;padding-top:12px">Review at goldas-crm.netlify.app → Jewish → TM Watch</div></div></div>`;
}

// ───────────────────── Main ─────────────────────
async function run() {
  const log = [];
  const db = getDb();
  const metaRef = db.collection('app_meta').doc('tmWatch');
  const metaSnap = await metaRef.get();
  const meta = metaSnap.exists ? metaSnap.data() : {};

  // Re-entrancy guard: skip if a run started < 20 minutes ago.
  const startedAt = meta.runStartedAt ? meta.runStartedAt.toMillis?.() ?? 0 : 0;
  if (meta.running && Date.now() - startedAt < 20 * 60 * 1000) {
    return { statusCode: 200, body: 'already running' };
  }
  await metaRef.set({ running: true, runStartedAt: admin.firestore.Timestamp.now() }, { merge: true });

  // Netlify background functions are killed at 15 minutes — leave margin so
  // every run finishes its writes and clears the running flag.
  const t0 = Date.now();
  const RUN_BUDGET_MS = 11 * 60 * 1000;

  // Credit budget: what is left on the ScraperAPI account is spread evenly
  // over the days until its monthly reset (lib/tm-budget.js), shared by every
  // run and chain link of the day, so the watch keeps working all month
  // instead of emptying the free plan in a week. Only TM Watch uses the key.
  const acct = await scraperAccount();
  const remaining = acct.requestLimit == null ? null
    : Math.max(0, Number(acct.requestLimit) - Number(acct.requestCount || 0));
  const today = new Date().toISOString().slice(0, 10);
  const spentBefore = meta.creditDay === today ? (meta.creditSpentToday || 0) : 0;
  const spendCap = tmSpendCap({
    remaining, spentToday: spentBefore, nextReset: acct.nextReset || null, today,
    reserve: meta.creditReserve ?? 20, perRunMax: meta.creditBudget ?? 150,
  });
  const creditFields = () => ({ creditDay: today, creditSpentToday: spentBefore + REQUEST_COUNT });
  const budgetUp = () => REQUEST_COUNT >= spendCap;
  const timeUp = () => Date.now() - t0 > RUN_BUDGET_MS || budgetUp();
  log.push(`Budget: ${remaining == null ? 'unknown' : remaining} credits left (reset ${acct.nextReset || '?'}), ${spentBefore} spent today, up to ${spendCap} this run`);

  // A warm container keeps module state between runs: start every run's
  // counters and its credit ceiling from zero.
  REQUEST_COUNT = 0; DIRECT_COUNT = 0; DIRECT_FAILURES = 0;
  GATE = creditGate(spendCap);

  // Nothing to spend (the month's credits are gone, or today's share is):
  // say so plainly and stop, instead of a run that looks fine and finds
  // nothing. The screen already shows the account and its reset date.
  if (spendCap === 0) {
    const why = `Skipped: no ScraperAPI credits to spend today (${remaining == null ? '?' : remaining} left, reset ${acct.nextReset || '?'})`;
    await metaRef.set({
      running: false, lastRunAt: admin.firestore.Timestamp.now(), lastRunNew: 0, lastRunRequests: 0, lastRunDirect: 0,
      lastRunLog: [...log, why].join(' | '), skippedForCredits: true, ...creditFields(),
    }, { merge: true });
    return { statusCode: 200, body: why };
  }

  try {
    const chainDepth = meta.chainDepth || 0;

    // Reading the whole collection costs one Firestore read per document, and
    // a chain of twenty links was paying that bill twenty times over — the
    // single biggest reason the project kept hitting its daily quota. Link 0
    // reads everything (it has to: Track A diffs the full roster) and leaves
    // behind an id index plus the queue of players still needing a history
    // check. Continuation links read that one document instead, and then only
    // the handful of player records they are about to work on.
    const idxRef = db.collection('app_meta').doc('tmWatchIndex');
    let existing, existingIds, queuedHistory = null, storedQueue = null;

    if (chainDepth === 0) {
      const snap = await db.collection('tmWatch').get();
      existing = new Map(snap.docs.map(d => [d.id, d.data()]));
      existingIds = new Set(existing.keys());
    } else {
      const idx = (await idxRef.get()).data() || {};
      existingIds = new Set(idx.ids || []);
      storedQueue = idx.historyQueue || [];
      queuedHistory = storedQueue.slice(0, meta.historyChecksPerRun || 120);
      const docs = queuedHistory.length
        ? await db.getAll(...queuedHistory.map(id => db.collection('tmWatch').doc(id)))
        : [];
      existing = new Map(docs.filter(d => d.exists).map(d => [d.id, d.data()]));
      log.push(`Chain link ${chainDepth}: index read (${existingIds.size} known), ${existing.size} records loaded`);
    }

    // Track A — runs in full at every chain start (daily cron / manual
    // click). Chained continuation runs skip it: they exist purely to finish
    // the name cycle + history backfill, and citizenship was already fully
    // covered by link 0 of the chain.
    const { players: abroad, complete: abroadComplete } = chainDepth > 0
      ? { players: new Map(), complete: false }
      : await scanCitizenshipTrack(log, timeUp);
    if (chainDepth > 0) log.push(`Chain link ${chainDepth}: citizenship track already covered`);

    // Track B
    const { candidates, nextCursor, processed } = await scanNameTrack(meta, existingIds, log, timeUp);
    const verified = [];
    let fetches = 0;
    const cap = meta.profileFetchCap || DEFAULTS.profileFetchCap;
    for (const cand of candidates.values()) {
      if (abroad.has(cand.tmId)) continue;
      if (fetches >= cap || timeUp()) break;
      fetches++;
      const v = await verifyCandidate(cand, log);
      if (v && !v.verifyFailed) verified.push(v);
    }
    log.push(`Track B: ${fetches} profiles verified, ${verified.length} passed`);

    // League tier resolution — one competition-page fetch per league, cached
    // forever in app_meta/tmLeagues ({ code: { name, tier } }).
    const leagueCacheRef = db.collection('app_meta').doc('tmLeagues');
    const leagueCache = (await leagueCacheRef.get()).data() || {};
    const wanted = new Map();
    for (const p of [...abroad.values(), ...verified]) {
      if (p.leagueCode && p.leagueTier == null && !(p.leagueCode in leagueCache)) {
        wanted.set(p.leagueCode, p.league || '');
      }
    }
    let leagueFetches = 0;
    for (const [code, lname] of wanted) {
      if (leagueFetches >= 25 || timeUp()) break;
      leagueFetches++;
      try {
        const html = await fetchHtml(`${TM_BASE}/x/startseite/wettbewerb/${code}`);
        const m = /League level:?[\s\S]{0,300}?(First|Second|Third|Fourth|Fifth|Sixth)\s+Tier/i.exec(html);
        leagueCache[code] = {
          name: lname,
          tier: m ? ({ first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 }[m[1].toLowerCase()] || null) : null,
        };
      } catch (e) { leagueCache[code] = { name: lname, tier: null }; }
    }
    if (leagueFetches) await leagueCacheRef.set(leagueCache, { merge: true });
    log.push(`Leagues: ${leagueFetches} fetched, ${Object.keys(leagueCache).length} cached`);
    const applyTier = (p) => {
      if (p.leagueTier == null && p.leagueCode && leagueCache[p.leagueCode]) {
        p.leagueTier = leagueCache[p.leagueCode].tier;
      }
      return p;
    };
    abroad.forEach(applyTier);
    verified.forEach(applyTier);

    // Merge + diff
    const now = admin.firestore.Timestamp.now();
    const newOnes = [];
    const writes = [];
    const seenThisRun = new Set();

    const upsert = (p) => {
      seenThisRun.add(p.tmId);
      const prev = existing.get(p.tmId);
      const ref = db.collection('tmWatch').doc(p.tmId);
      if (!prev) {
        newOnes.push(p);
        writes.push(ref.set({
          ...p, status: 'new', starred: false, activeAbroad: true,
          firstSeen: now, lastSeen: now,
        }));
      } else {
        const upgraded = prev.matchType !== 'citizenship' && p.matchType === 'citizenship';
        if (upgraded && prev.status !== 'dismissed') newOnes.push({ ...p, upgraded: true });
        writes.push(ref.set({
          name: p.name, tmUrl: p.tmUrl,
          club: p.club || prev.club || '', clubCountry: p.clubCountry || prev.clubCountry || '',
          league: p.league || prev.league || '',
          leagueCode: p.leagueCode || prev.leagueCode || '',
          leagueTier: p.leagueTier ?? prev.leagueTier ?? null,
          contractUntil: p.contractUntil || prev.contractUntil || '',
          position: p.position || prev.position || '',
          citizenships: p.citizenships?.length ? p.citizenships : prev.citizenships || [],
          marketValue: p.marketValue || prev.marketValue || '',
          age: p.age || prev.age || null,
          matchType: upgraded ? 'citizenship' : prev.matchType,
          tier: upgraded ? 0 : Math.min(prev.tier ?? 2, p.tier ?? 2),
          matchedOn: upgraded ? p.matchedOn : prev.matchedOn,
          activeAbroad: true, lastSeen: now,
          ...(upgraded && prev.status === 'seen' ? { status: 'new' } : {}),
        }, { merge: true }));
      }
    };
    abroad.forEach(upsert);
    verified.forEach(upsert);

    // Citizenship players who vanished from the abroad list (moved to Israel,
    // retired, or lost the flag) — mark inactive, keep the record. Only valid
    // when Track A actually completed; a partial scan proves nothing.
    if (abroadComplete) {
      for (const [id, prev] of existing) {
        if (prev.matchType === 'citizenship' && prev.activeAbroad !== false && !seenThisRun.has(id)) {
          writes.push(db.collection('tmWatch').doc(id).set({ activeAbroad: false, lastSeen: now }, { merge: true }));
        }
      }
    }
    await Promise.all(writes);

    // Backfill Israel career history for docs that don't have it yet
    // (existing + just-created), capped per run.
    const histCap = meta.historyChecksPerRun || 120;
    // On link 0 the whole roster is in hand, so the queue is recomputed from
    // scratch; continuation links work through the slice they were handed.
    const needHistory = queuedHistory ? [...queuedHistory] : [];
    if (!queuedHistory) {
      for (const [id, prev] of existing) {
        // Anything checked by an older version of the checker is re-verified:
        // the first two keyed off markup Transfermarkt no longer emits, which
        // is what labelled every player "never".
        if (prev.israelHistory == null || (prev.historyVersion || 0) < HISTORY_VERSION) needHistory.push(id);
      }
    }
    for (const p of newOnes) {
      if (!p.upgraded && !existing.has(p.tmId)) needHistory.push(p.tmId);
    }
    const fullHistoryQueue = [...needHistory];
    let histChecked = 0, histNever = 0, histPlayed = 0, histFailed = 0;
    const histWrites = [];
    const processedIds = new Set();
    for (const id of needHistory) {
      if (histChecked >= histCap || timeUp()) break;
      histChecked++;
      processedIds.add(id);
      const prev = existing.get(id);
      const h = await checkIsraelHistory(id, prev?.clubCountry);
      if (h) {
        if (h.israelHistory === 'never') histNever++; else histPlayed++;
        // Firestore's daily write quota is finite and a re-verification pass
        // touches every record, so only write when the verdict or the checker
        // version actually moved. Re-running a scan then costs almost nothing.
        const unchanged = prev
          && prev.israelHistory === h.israelHistory
          && prev.historyVersion === h.historyVersion
          && (prev.israelClubs || []).join('|') === h.israelClubs.join('|');
        if (!unchanged) {
          histWrites.push(db.collection('tmWatch').doc(id).set({
            ...h, historyCheckedAt: now,
          }, { merge: true }));
        }
      } else histFailed++;
    }
    await Promise.all(histWrites);

    // Hand the next link a queue and an id list so it never has to read the
    // collection again. A failed check stays at the back of the queue rather
    // than being dropped.
    const remainingQueue = [...new Set([...(storedQueue || []), ...fullHistoryQueue])]
      .filter(id => !processedIds.has(id));
    for (const p of newOnes) if (!p.upgraded) existingIds.add(p.tmId);
    await idxRef.set({
      ids: [...existingIds],
      historyQueue: remainingQueue,
      updatedAt: now,
    });
    log.push(`History: ${histChecked} checked (never ${histNever} / played ${histPlayed} / failed ${histFailed}), ${histWrites.length} written, ${remainingQueue.length} queued`);

    // Email digest for genuinely new/upgraded candidates.
    if (newOnes.length && process.env.GMAIL_APP_PASSWORD) {
      const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: { user: OWNER_EMAIL, pass: process.env.GMAIL_APP_PASSWORD },
      });
      await transporter.sendMail({
        from: `"Gold A&S TM Watch" <${OWNER_EMAIL}>`,
        to: OWNER_EMAIL,
        subject: `TM Watch — ${newOnes.length} new candidate${newOnes.length === 1 ? '' : 's'}`,
        html: buildEmail(newOnes),
      });
      log.push(`Email sent (${newOnes.length} new)`);
    }

    // ── Full-coverage chaining ──
    // One "scan" (daily cron or the Scan button) keeps re-invoking itself
    // until the ENTIRE name list has been searched and the history backfill
    // is drained — so a single daily scan means full Transfermarkt coverage,
    // not a partial slice. Hard cap of 20 links as a safety brake.
    const totalQueries = buildQueries().length;
    const cycleProgress = (chainDepth === 0 ? 0 : (meta.cycleProgress || 0)) + processed;
    const historyRemaining = remainingQueue.length;
    // A chain of 20 links at 11 minutes each can run for most of a morning,
    // which reads as "stuck" long before it is. Cap the whole cycle by wall
    // clock as well as by link count; whatever is left resumes tomorrow.
    const cycleStartedAt = chainDepth === 0
      ? Date.now()
      : (meta.cycleStartedAt?.toDate?.().getTime() || Date.now());
    const cycleHours = (Date.now() - cycleStartedAt) / 3600000;
    const shouldChain = (cycleProgress < totalQueries || historyRemaining > 0)
      && chainDepth < 20 && cycleHours < 2 && !budgetUp();
    if (!shouldChain && cycleHours >= 2) log.push('Cycle stopped at the 2-hour ceiling — resumes next run');
    log.push(`Cycle: ${cycleProgress}/${totalQueries} names, ${historyRemaining} history left → ${shouldChain ? `chaining (link ${chainDepth + 1})` : 'cycle complete'}`);

    await metaRef.set({
      running: false, cursor: nextCursor, lastError: null,
      chainDepth: shouldChain ? chainDepth + 1 : 0,
      cycleProgress: shouldChain ? cycleProgress : 0,
      lastCycleCompletedAt: shouldChain ? (meta.lastCycleCompletedAt || null) : now,
      cycleStartedAt: chainDepth === 0
        ? admin.firestore.Timestamp.fromMillis(cycleStartedAt)
        : (meta.cycleStartedAt || admin.firestore.Timestamp.fromMillis(cycleStartedAt)),
      historyRemaining,
      lastRunAt: now, lastRunLog: log.slice(0, 40).join(' | '),
      ...creditFields(),
      lastRunRequests: REQUEST_COUNT, lastRunDirect: DIRECT_COUNT, lastRunNew: newOnes.length, skippedForCredits: false,
      lastRunSeconds: Math.round((Date.now() - t0) / 1000),
      totalTracked: existingIds.size + newOnes.filter(p => !p.upgraded).length,
    }, { merge: true });

    if (shouldChain) {
      const base = process.env.URL || 'https://goldas-crm.netlify.app';
      try { await fetch(`${base}/.netlify/functions/tm-watch-background`, { method: 'POST' }); }
      catch (e) { console.error('chain trigger failed:', e); }
    }

    console.log(log.join('\n'));
    return { statusCode: 200, body: `ok: ${newOnes.length} new, ${REQUEST_COUNT} credits (+${DIRECT_COUNT} free), chain=${shouldChain}` };
  } catch (e) {
    await metaRef.set({ running: false, lastError: String(e), lastRunAt: admin.firestore.Timestamp.now(), ...creditFields() }, { merge: true });
    console.error('tm-watch failed:', e);
    return { statusCode: 500, body: String(e) };
  }
}

// Callers: the daily cron (internal nonce) or a manager pressing Run on the
// TM Watch screen (Firebase ID token). Each run is recorded in `jobs`.
exports.handler = withAuth({ action: 'run_sync', internal: true }, async () =>
  runJob('tm-watch', async (job) => { const r = await run(); job.note(r.body); return r; }));
