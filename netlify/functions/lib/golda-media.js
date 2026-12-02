// Media monitoring (wave 4, idea 8, package C): once a day Golda looks on the
// web for pages about the agency's own players (news, interviews, match
// reports that single the player out, transfer talk, injuries, rumours) and
// keeps each one, with its address, in player_media. She tells it in the
// morning briefing, on the player page, in the meeting brief and on request.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), MEDIA_READY,   (lib/golda-work.js)
//     runMedia, forBriefing, forPlayers, http }
//
//   runMedia(db, now, job, { client, force })   one pass, from golda-radar-background ({ task: 'media' }),
//                       inside runJob('golda-media') and under the lock app_meta/goldaMedia.lockUntil
//                       that the background takes (never taken or cleared here); → counts only
//   forBriefing({ db, user, now })              → [{ playerId, player, title, host, url, kind, tone, date }]
//                       found in the last 24 hours, not hidden, at most 5, bad news and rumours first
//   forPlayers(db, playerIds, { days, n, now }) → { [playerId]: [same rows] }, newest first
//   http(event, ctx)                            golda-feed ?kind=media: GET a player's newest 20 (read),
//                       POST { id, action: 'hide' } (edit, audited with via 'app')
//
// The owner's conditions, as the code keeps them (plan D7-D9, 3.5):
//   - A mention is kept only with an address the search itself returned
//     (lib/golda-radar.js seenUrls / normUrl), the model's sure === true (the
//     page names the club or otherwise makes clear it is our player), a date in
//     the last 14 days, a site that is not a social network or Transfermarkt,
//     and an address not already known for that player (player_media, hidden
//     ones included) or in a radar finding. A rumour is kind 'rumour'.
//   - What goes to the model: name (and another spelling the card carries),
//     club, position, and the addresses already known. Never money or contract
//     terms; amounts are scrubbed from what comes back.
//   - One model call a pass (web search, at most 8 searches, effort media_scan),
//     never past 8 minutes. The pass asks the day's cost ceiling first and by
//     itself never takes more than 15% of it (kind 'media' in lib/golda-cost.js);
//     what it spent is recorded also when it failed (an estimate).
//   - Job notes and logs hold counts and states only: no name, no title, no address.
//   - Represented players only (the radar's own rule, watchlistOf); candidates
//     and the pipeline are not watched.
//
// Data (read and written by functions only):
//   player_media/{key}  key = sha1(playerId + normalised URL) =
//     { key, playerId, playerName, title, summary, url, host, lang, date, kind, tone,
//       foundAt, hidden, hiddenBy, hiddenAt }
//   app_meta/goldaMedia = { lastRunDay, lastRunAt, scanned: { [playerId]: ms }, lockUntil (the background's) }
//
// MEDIA_READY switches the package on (the wave 4 merge flipped it). Were it
// false, TOOL_DEFS, READ and ACTIONS would be empty, tools() would give none,
// section() no prompt line, the pass would record itself as off, the readers
// would answer empty and http 404. Each of them takes { ready } for the tests.
const crypto = require('crypto');
const { can, playerName, israelDate, daysBetween, isClosedStage } = require('@goldas/domain');
const { effortForTask } = require('./golda-effort.js');
const cost = require('./golda-cost.js');
const radar = require('./golda-radar.js');

// hostOf: the site of a page as the radar reads it (www., m., mobile., amp. dropped).
const { seenUrls, normUrl, cleanWebText, watchlistOf, hostOf, WEB_TEXT_NOTE } = radar;

const MEDIA_READY = true;

const SCAN = effortForTask('media_scan');
const COLLECTION = 'player_media';
const META = ['app_meta', 'goldaMedia'];

const KINDS = ['news', 'interview', 'match', 'transfer', 'injury', 'rumour', 'other'];
const TONES = ['good', 'neutral', 'bad'];

const PLAYERS_PER_PASS = 8;
const BUSY_PER_PASS = 4;           // at most this many players with a deal or a project in one pass, so the rest keep their turn
const SEARCHES_PER_PASS = 8;
// The answer is at most 8 players × 3 mentions of a few short fields (about 3,000 tokens) plus
// low-effort thinking. 6,000 output tokens ($0.12) and 8 searches ($0.08) leave about $0.55 of the
// $0.75 share for the pages the search reads in, so one pass stays near its share.
const MAX_TOKENS = 6000;
const PASS_MAX_MS = 8 * 60000;     // the background function has 15 minutes; the pass stops at 8
const FRESH_DAYS = 14;             // a page older than this is not news
const NEW_PER_PLAYER = 3;          // new mentions kept per player in one pass
const KEEP_DAYS = 180;
const KEEP_PER_PLAYER = 40;
const KNOWN_SENT = 10;             // addresses already known, sent per player so the search skips them
const PRIORITY_DUE_DAYS = 2;       // a player with an open deal or an active project goes first when not read for this long
const MEDIA_SHARE = 0.15;          // of the day's background ceiling
const BRIEFING_HOURS = 24;
const BRIEFING_MAX = 5;
const TOOL_DAYS = 30;
const TOOL_DAYS_MAX = 180;
const TOOL_MAX = 10;
const APP_MAX = 20;

const DAY = 86400000;
const str = (v, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const msOf = (now) => (now instanceof Date ? now.getTime() : Number(now) || Date.now());
const dateOf = (now) => (now instanceof Date ? now : new Date(msOf(now)));
const live = (d) => d && !d.deletedAt;
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const noJob = { note: () => {} };

// ── pages ─────────────────────────────────────────────────────────────────────


// Social networks (behind a login, and not news about the player) and Transfermarkt: never a source.
const BLOCKED_HOSTS = [
  'facebook.com', 'fb.com', 'fb.watch', 'instagram.com', 'threads.net', 'threads.com', 'x.com', 'twitter.com', 't.co', 'tiktok.com',
  'linkedin.com', 'snapchat.com', 'pinterest.com', 'reddit.com', 'youtube.com', 'youtu.be', 'vk.com', 't.me', 'telegram.me',
  'whatsapp.com', 'wa.me', 'weibo.com', 'bsky.app', 'mastodon.social',
];
/** A site that is never kept as a source: a social network or Transfermarkt (any of its country sites). */
function isBlockedHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return true;
  if (/(^|\.)transfermarkt\.[a-z.]+$/.test(h)) return true;
  return BLOCKED_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

/** The id of a mention: one per player and page. */
const mediaKey = (playerId, url) => crypto.createHash('sha1').update(String(playerId || '') + normUrl(url)).digest('hex');

// An amount of money, however a page writes it ("€1.5m", "2 million euros", "₪30,000", "300 אלף שקל").
// https://regex101.com/?flavor=javascript&flags=giu&regex=(%3F%3A%5B%E2%82%AC%24%C2%A3%E2%82%AA%5D%5Cs%3F%5Cd%5B%5Cd.%2C%5D*%5Cs*(%3F%3Ak%7Cm%7Cmn%7Cmillion%7Cmillions%7Cbn%7C%D7%9E%D7%99%D7%9C%D7%99%D7%95%D7%9F%7C%D7%90%D7%9C%D7%A3)%3F%7C%5Cd%5B%5Cd.%2C%5D*%5Cs*(%3F%3Ak%7Cm%7Cmn%7Cmillion%7Cmillions%7Cbn%7C%D7%9E%D7%99%D7%9C%D7%99%D7%95%D7%9F%7C%D7%90%D7%9C%D7%A3)%3F%5Cs*(%3F%3A%E2%82%AC%7C%5C%24%7C%C2%A3%7C%E2%82%AA%7Ceuros%3F%7Cdollars%3F%7Cpounds%3F%7Cshekels%3F%7C%D7%99%D7%95%D7%A8%D7%95%7C%D7%93%D7%95%D7%9C%D7%A8%7C%D7%A9%D7%A7%D7%9C(%3F%3A%D7%99%D7%9D)%3F%7C%D7%A9%22%D7%97))&testString=fee%20%E2%82%AC1.5m%20agreed%0A2%20million%20euros%0A%E2%82%AA30%2C000%0A300%20%D7%90%D7%9C%D7%A3%20%D7%A9%D7%A7%D7%9C%0Ascored%202%20goals
const MONEY = /(?:[€$£₪]\s?\d[\d.,]*\s*(?:k|m|mn|million|millions|bn|מיליון|אלף)?|\d[\d.,]*\s*(?:k|m|mn|million|millions|bn|מיליון|אלף)?\s*(?:€|\$|£|₪|euros?|dollars?|pounds?|shekels?|יורו|דולר|שקל(?:ים)?|ש"ח))/giu;
/** Text written from the web, safe to keep and show: cleaned as the radar cleans it, and no amount of money. */
const webLine = (v, n) => cleanWebText(String(v ?? '').replace(MONEY, ' '), n);

// ── the players of a pass ─────────────────────────────────────────────────────

/**
 * ourPlayers({ players, deals, projects }) → [{ id, name, alsoSpelled, club, position, priority }]
 * The agency's represented players (the radar's rule: watchlistOf), with
 * another spelling of the name when the card carries one (nameHe, hebrewName,
 * or a legacy fullName that differs), and priority when the player has an
 * open deal or an active project. No money, no contract terms.
 */
function ourPlayers({ players = [], deals = [], projects = [] } = {}) {
  const byId = new Map(players.map((p) => [String(p.id || ''), p]));
  const busy = new Set([
    ...deals.filter((d) => live(d) && !d.closedAt && !isClosedStage(d.stage) && d.playerId).map((d) => String(d.playerId)),
    ...projects.filter((p) => live(p) && p.status === 'active' && p.playerId).map((p) => String(p.playerId)),
  ]);
  return watchlistOf({ players }).players.map((p) => {
    const card = byId.get(p.id) || {};
    const other = [card.nameHe, card.hebrewName, card.fullName, card.playerName].map((v) => str(v, 80)).find((v) => v && norm(v) !== norm(p.name)) || '';
    return { id: p.id, name: p.name, alsoSpelled: other, club: p.club, position: p.position, priority: busy.has(p.id) };
  });
}

/**
 * pickPlayers(list, scanned, now, n, busyMax) → the players of this pass.
 * First a player with an open deal or an active project who was not read in
 * the last PRIORITY_DUE_DAYS, then everyone by turn (never read first, then the
 * longest unread). At most busyMax (4 of the 8) of them are busy players
 * while others wait, so sixteen busy players cannot fill every pass and starve
 * the rest; when there are not enough others, busy players fill the pass.
 */
function pickPlayers(list = [], scanned = {}, now = Date.now(), n = PLAYERS_PER_PASS, busyMax = BUSY_PER_PASS) {
  const at = msOf(now);
  const last = (p) => Number(scanned[p.id]) || 0;
  const due = (p) => p.priority && at - last(p) >= PRIORITY_DUE_DAYS * DAY;
  const order = [...list].sort((a, b) => Number(due(b)) - Number(due(a)) || last(a) - last(b) || Number(b.priority) - Number(a.priority) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const out = [];
  let busy = 0;
  for (const p of order) {
    if (out.length >= n) break;
    if (p.priority) { if (busy >= busyMax) continue; busy++; }
    out.push(p);
  }
  for (const p of order) { if (out.length >= n) break; if (!out.includes(p)) out.push(p); }
  return out;
}

// ── the model's answer, cleaned ───────────────────────────────────────────────

/**
 * parseMentions(text, { refs, urls, searched, today }) → { mentions, counts } | null (no JSON in the answer)
 * refs: { [ref]: player }. A mention stays only when it names a player of this
 * pass, its address is a page the search returned (`urls`, normalised) and not
 * a blocked site, the model says sure === true, and its date is a real day in
 * the last FRESH_DAYS (not in the future). The checks against what is already
 * stored are the caller's.
 */
function parseMentions(text, { refs = {}, urls = new Set(), searched = true, today } = {}) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch { return null; }
  if (!Array.isArray(j.mentions)) return null;
  const counts = { found: 0, unsourced: 0, unsure: 0, old: 0, blocked: 0, invalid: 0 };
  const mentions = [];
  for (const x of j.mentions) {
    if (!x || typeof x !== 'object') continue;
    counts.found++;
    const player = refs[str(x.player, 20)];
    const title = webLine(x.title, 140);
    if (!player || !title) { counts.invalid++; continue; }
    const url = normUrl(str(x.url, 500));
    if (!url || !searched || !urls.has(url)) { counts.unsourced++; continue; }
    const host = hostOf(url);
    if (isBlockedHost(host)) { counts.blocked++; continue; }
    if (x.sure !== true) { counts.unsure++; continue; }
    // A calendar day: matches "2026-11-25", rejects "25/11/2026".
    // https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-11-25%0A25%2F11%2F2026
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(x.date)) ? str(x.date) : '';
    const age = date ? daysBetween(date, today) : NaN;
    if (!(age >= 0 && age <= FRESH_DAYS)) { counts.old++; continue; }
    mentions.push({
      player, url, host, date, title,
      summary: webLine(x.summary, 240),
      lang: /^[a-z]{2}$/.test(str(x.lang, 5).toLowerCase()) ? str(x.lang, 5).toLowerCase() : '',
      kind: KINDS.includes(x.kind) ? x.kind : 'other',
      tone: TONES.includes(x.tone) ? x.tone : 'neutral',
    });
  }
  return { mentions, counts };
}

// ── the model call ────────────────────────────────────────────────────────────

const SYSTEM = [
  "You are Golda (גולדה), the media monitor of Gold A&S, a football players' agency in Israel.",
  'You get a few of the agency\'s own players: each with a ref, the name as the agency keeps it (and another spelling when there is one), the club and the position, and the addresses of pages already known about the player ("known"). Search the web for pages from the last 14 days (not before "since") that are about each player: news, interviews, match reports that single the player out, transfer talk, injuries.',
  'A page counts only when it is clearly about this player: it names the player\'s club, or otherwise makes clear it is the same person (position, age, national team). A namesake is not the player. Not sure → "sure": false.',
  'Never invent anything. Every mention is a page you found in this search, and its url is the address of that page. No page, no mention. Skip the pages in "known". Never a social network (Facebook, Instagram, X, TikTok, YouTube and the like) and never Transfermarkt.',
  'Transfer talk that neither the club nor the player confirmed is kind "rumour", whatever the page calls it. "tone" is how the page reads for the player: good, neutral or bad.',
  `Answer with JSON only, no other text: {"mentions":[{"player":"the ref","title":"one short line in Hebrew: what the page says about the player","summary":"one short line in Hebrew","url":"https://...","date":"YYYY-MM-DD, the page's date","lang":"the page's language, two letters","kind":"news|interview|match|transfer|injury|rumour|other","tone":"good|neutral|bad","sure":true}]}. No amount of money, salary or contract term in title or summary. Up to ${NEW_PER_PLAYER} a player, the most useful first. Nothing found → {"mentions":[]}.`,
].join('\n');

// Counts and states only in notes and logs: an error text could carry a name.
const failure = (e, timedOut = false) => (timedOut || (e && e.name === 'AbortError') ? 'timeout' : e && e.status ? `HTTP ${e.status}` : (e && e.name) || 'error');
const textOf = (res) => ((res && res.content) || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');

/**
 * searchPlayers(picked, { client, db, now, known, since }) → { ai, reason?, text, urls, searches, paused }
 * The pass's one model call, with web search. Never throws; with `db`, what
 * it spent goes to the day's ledger as kind 'media', also when it failed: a
 * call that threw is recorded as an estimate (lib/golda-cost.js estimateUsage).
 * A call that pauses (pause_turn) is not resumed: one call a pass.
 */
async function searchPlayers(picked, { client, db = null, now = new Date(), known = {}, since = '', maxMs = PASS_MAX_MS } = {}) {
  if (!client && !process.env.ANTHROPIC_API_KEY) return { ai: false, reason: 'no ANTHROPIC_API_KEY', searches: 0 };
  const req = {
    model: SCAN.model, max_tokens: MAX_TOKENS, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: SCAN.effort },
    system: SYSTEM, tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: SEARCHES_PER_PASS }],
    messages: [{ role: 'user', content: JSON.stringify({
      today: israelDate(dateOf(now)), since,
      players: picked.map((p, i) => ({
        ref: String(i + 1), name: p.name, ...(p.alsoSpelled ? { alsoSpelled: p.alsoSpelled } : {}),
        ...(p.club ? { club: p.club } : {}), ...(p.position ? { position: p.position } : {}),
        known: (known[p.id] || []).slice(0, KNOWN_SENT),
      })),
    }) }],
  };
  let res = null, failed = false;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), maxMs);
  if (timer.unref) timer.unref();
  try {
    const anthropic = client || new (require('@anthropic-ai/sdk'))();
    res = await anthropic.beta.messages.stream(req, { signal: stop.signal }).finalMessage();
    const urls = seenUrls(res.content);
    const searches = cost.tokensOf(res.usage).searches;
    return { ai: true, text: textOf(res), urls, searches, searched: urls.size > 0 || searches > 0, paused: res.stop_reason === 'pause_turn' };
  } catch (e) {
    failed = true;
    return { ai: false, reason: failure(e, stop.signal.aborted), searches: 0 };
  } finally {
    clearTimeout(timer);
    // The call that broke used something too: its cost is estimated on the high side.
    if (failed) await cost.record(db, { kind: 'media', model: SCAN.model, usage: cost.estimateUsage(req), now, estimate: true });
    else await cost.record(db, { kind: 'media', model: cost.billedModel(res && res.model, SCAN.model), usage: res && res.usage, now });
  }
}

// ── the pass ──────────────────────────────────────────────────────────────────

async function readState(db) {
  const snap = await db.collection(META[0]).doc(META[1]).get();
  return snap.exists ? (snap.data() || {}) : {};
}

/**
 * roomFor(db, at) → { ok, why?, spentUsd, capUsd, mine }
 * May the pass spend now: the day's background ceiling not reached
 * (lib/golda-cost.js gate) and media under its share of it.
 */
async function roomFor(db, at) {
  const g = await cost.gate(db, 'media', { now: at });
  if (!g.ok || g.spentUsd >= g.capUsd) return { ok: false, why: 'cost ceiling', spentUsd: g.spentUsd, capUsd: g.capUsd, mine: 0 };
  const mine = await cost.readDay(db, at).then((d) => (d.byKind.media ? d.byKind.media.usd : 0)).catch(() => 0);
  if (mine >= g.capUsd * MEDIA_SHARE) return { ok: false, why: 'media share', spentUsd: g.spentUsd, capUsd: g.capUsd, mine };
  return { ok: true, spentUsd: g.spentUsd, capUsd: g.capUsd, mine };
}

/** The whole state document written back with the pass's fields; the background's lockUntil is kept as it is. */
async function saveRun(db, fields) {
  const ref = db.collection(META[0]).doc(META[1]);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    tx.set(ref, { ...(snap.exists ? snap.data() : {}), ...fields });
  });
}

/** What may go: rows older than KEEP_DAYS and rows beyond KEEP_PER_PLAYER (the oldest). A hidden row stays, so its page is never stored again. */
function prunable(stored, at) {
  const out = [];
  const byPlayer = new Map();
  for (const s of stored) {
    if (s.hidden) continue;
    if (at - (Number(s.foundAt) || 0) > KEEP_DAYS * DAY) { out.push(s.id); continue; }
    if (!byPlayer.has(s.playerId)) byPlayer.set(s.playerId, []);
    byPlayer.get(s.playerId).push(s);
  }
  for (const list of byPlayer.values()) {
    list.sort((a, b) => (Number(b.foundAt) || 0) - (Number(a.foundAt) || 0) || String(b.date || '').localeCompare(String(a.date || '')));
    out.push(...list.slice(KEEP_PER_PLAYER).map((s) => s.id));
  }
  return out;
}

/**
 * runMedia(db, now, job, { client, force, ready }) → a summary of counts
 * One pass: once a day (force: "run now" any time), the cost ceiling and the
 * share, 8 players, one model call, what has a returned address and is new,
 * the rows saved, the old ones pruned, the turn map and lastRunDay written.
 * The lock is the background's (golda-radar-background.js). Throws when the
 * search itself failed, so the job shows as failed and a later kick tries again.
 */
async function runMedia(db, now = new Date(), job = noJob, { client, force = false, ready = MEDIA_READY, search = searchPlayers } = {}) {
  if (!ready) return { skipped: 'off' };
  const at = msOf(now);
  const today = israelDate(dateOf(now));
  const state = await readState(db);
  if (!force && state.lastRunDay === today) { job.note('media skipped: today\'s pass already ran'); return { skipped: 'already today' }; }
  const room = await roomFor(db, at);
  if (room.why === 'cost ceiling') {
    job.note(`media skipped: the day's background cost ceiling is reached ($${room.spentUsd.toFixed(2)} of $${room.capUsd.toFixed(2)})`);
    return { skipped: 'cost ceiling' };
  }
  if (room.why === 'media share') {
    job.note(`media skipped: it has used its share of the day's ceiling ($${room.mine.toFixed(2)} of $${(room.capUsd * MEDIA_SHARE).toFixed(2)})`);
    return { skipped: 'media share' };
  }

  const get = (c) => db.collection(c).get().then(rows);
  const [players, deals, projects, stored, findings] = await Promise.all(['players', 'deals', 'golda_projects', COLLECTION, 'golda_radar'].map(get));
  const ours = ourPlayers({ players, deals, projects });
  const scanned = Object.fromEntries(Object.entries(state.scanned || {}).filter(([id]) => ours.some((p) => p.id === id)));
  const pruned = prunable(stored, at);
  const finish = async (fields) => {
    await saveRun(db, { lastRunDay: today, lastRunAt: at, scanned, ...fields });
    await Promise.all(pruned.map((id) => db.collection(COLLECTION).doc(id).delete().catch(() => {})));
  };
  if (!ours.length) {
    await finish({});
    job.note(`media: no represented player to read; ${pruned.length} old mention(s) pruned`);
    return { players: 0, searches: 0, found: 0, saved: 0, pruned: pruned.length };
  }

  const picked = pickPlayers(ours, scanned, at);
  const knownKeys = new Set(stored.map((s) => s.key || s.id));
  const radarUrls = new Set(findings.flatMap((f) => (Array.isArray(f.sources) ? f.sources : []).map(normUrl)).filter(Boolean));
  const known = {};
  for (const p of picked) {
    const mine = stored.filter((s) => s.playerId === p.id).sort((a, b) => (Number(b.foundAt) || 0) - (Number(a.foundAt) || 0)).map((s) => s.url);
    const fromRadar = findings.filter((f) => (f.playerIds || []).includes(p.id)).flatMap((f) => f.sources || []);
    known[p.id] = [...new Set([...mine, ...fromRadar].map(normUrl).filter(Boolean))];
  }
  const sinceDay = israelDate(new Date(at - FRESH_DAYS * DAY));
  const r = await search(picked, { client, db, now, known, since: sinceDay });
  if (!r.ai) throw new Error(`media search failed: ${r.reason}`);

  const refs = Object.fromEntries(picked.map((p, i) => [String(i + 1), p]));
  const answer = parseMentions(r.text, { refs, urls: r.urls, searched: r.searched, today });
  const c = answer ? answer.counts : { found: 0, unsourced: 0, unsure: 0, old: 0, blocked: 0, invalid: 0 };
  let duplicate = 0, over = 0, saved = 0;
  const perPlayer = new Map();
  for (const x of answer ? answer.mentions : []) {
    const key = mediaKey(x.player.id, x.url);
    if (knownKeys.has(key) || radarUrls.has(x.url)) { duplicate++; continue; }
    const n = perPlayer.get(x.player.id) || 0;
    if (n >= NEW_PER_PLAYER) { over++; continue; }
    perPlayer.set(x.player.id, n + 1);
    knownKeys.add(key);
    await db.collection(COLLECTION).doc(key).set({
      key, playerId: x.player.id, playerName: x.player.name, title: x.title, summary: x.summary, url: x.url, host: x.host, lang: x.lang,
      date: x.date, kind: x.kind, tone: x.tone, foundAt: at, hidden: false, hiddenBy: null, hiddenAt: null,
    });
    saved++;
  }
  for (const p of picked) scanned[p.id] = at;
  await finish({});

  const summary = {
    players: picked.length, searches: r.searches || 0, found: c.found, saved, unsourced: c.unsourced, unsure: c.unsure, old: c.old,
    blocked: c.blocked, invalid: c.invalid, duplicate, overLimit: over, pruned: pruned.length,
    ...(answer ? {} : { noAnswer: true }), ...(r.paused ? { paused: true } : {}),
  };
  job.note(`media: ${picked.length} player(s) read, ${summary.searches} search(es), ${c.found} mention(s): ${saved} saved, ${c.unsourced} without a returned page, ${c.unsure} not sure it is our player, ${c.old} old or undated, ${c.blocked} on a blocked site, ${duplicate} already known, ${over} over the limit, ${c.invalid} malformed; ${pruned.length} old mention(s) pruned${answer ? '' : '; the answer held no JSON'}${r.paused ? '; the search paused and was not resumed' : ''}`);
  return summary;
}

// ── reading the mentions ──────────────────────────────────────────────────────

/** A mention as the briefing, the meeting brief and the app see it; text from the web cleaned again on the way out. */
const rowOf = (s) => ({
  playerId: s.playerId, player: str(s.playerName, 80), title: webLine(s.title, 140), host: str(s.host, 80), url: s.url,
  kind: KINDS.includes(s.kind) ? s.kind : 'other', tone: TONES.includes(s.tone) ? s.tone : 'neutral', date: s.date || '',
});
const newestFirst = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.foundAt) || 0) - (Number(a.foundAt) || 0) || String(a.id).localeCompare(String(b.id));
const shown = (s) => s && !s.hidden && s.url && s.title;

/**
 * forBriefing({ db, user, now, ready }) → the mentions found in the last 24
 * hours, not hidden, at most 5: bad news and rumours first, then the newest.
 * For every briefing recipient who may read (admin and manager); stateless,
 * so each mention is told once (in the briefing after it was found).
 */
async function forBriefing({ db, user = {}, now = new Date(), ready = MEDIA_READY } = {}) {
  if (!ready || !user || user.role === 'player' || !can(user.role, 'read')) return [];
  const at = msOf(now);
  const since = at - BRIEFING_HOURS * 3600000;
  const list = rows(await db.collection(COLLECTION).where('foundAt', '>=', since).get())
    .filter((s) => shown(s) && Number(s.foundAt) <= at);
  const weight = (s) => (s.tone === 'bad' ? 2 : 0) + (s.kind === 'rumour' ? 1 : 0);
  return list.sort((a, b) => weight(b) - weight(a) || (Number(b.foundAt) || 0) - (Number(a.foundAt) || 0) || newestFirst(a, b))
    .slice(0, BRIEFING_MAX).map(rowOf);
}

/**
 * forPlayers(db, playerIds, { days, n, now, ready }) → { [playerId]: rows }
 * The newest n mentions of each player dated (or, undated, found) in the last
 * `days`, not hidden; a player with none is left out. For the meeting brief.
 */
async function forPlayers(db, playerIds = [], { days = FRESH_DAYS, n = 2, now = new Date(), ready = MEDIA_READY } = {}) {
  if (!ready) return {};
  const at = msOf(now);
  const today = israelDate(dateOf(now));
  const maxDays = Math.max(1, Number(days) || FRESH_DAYS);
  const max = Math.max(1, Number(n) || 2);
  const out = {};
  for (const id of [...new Set((playerIds || []).map(String).filter(Boolean))]) {
    const list = rows(await db.collection(COLLECTION).where('playerId', '==', id).get())
      .filter((s) => shown(s) && (s.date ? daysBetween(s.date, today) <= maxDays : at - (Number(s.foundAt) || 0) <= maxDays * DAY))
      .sort(newestFirst).slice(0, max);
    if (list.length) out[id] = list.map(rowOf);
  }
  return out;
}

// ── the conversation's tool ───────────────────────────────────────────────────

const DEFS = [
  { name: 'player_media', description: 'What was written about one of the agency\'s represented players on the web lately, from your own daily media pass (news, interviews, match reports, transfer talk, injuries, rumours): each mention with its site, date, kind, tone (your reading of it) and link, newest first, and when the last pass ran. Use for "מה כתבו על יוסי", "יש משהו בתקשורת על…". It does not search the web.',
    input_schema: { type: 'object', properties: {
      player: { type: 'string', description: 'The player: the id from search, or the name as the writer said it.' },
      days: { type: 'integer', description: 'How far back, default 30, max 180.' },
    }, required: ['player'], additionalProperties: false } },
];
const TOOL_DEFS = MEDIA_READY ? DEFS : [];
const READ = MEDIA_READY ? ['player_media'] : [];
const ACTIONS = {};

/** A mention as the conversation sees it: what was written from the web sits under fromWeb. */
const toolView = (s) => ({
  id: s.id, date: s.date || '', site: str(s.host, 80), link: s.url, kind: KINDS.includes(s.kind) ? s.kind : 'other', tone: TONES.includes(s.tone) ? s.tone : 'neutral',
  fromWeb: { title: webLine(s.title, 140), summary: webLine(s.summary, 240) }, ...(s.kind === 'rumour' ? { rumour: true } : {}),
});

/** The player the writer named: an id, or one name among the live players. */
async function findPlayer(db, said) {
  const q = str(said, 120);
  if (!q) return { code: 'player_needed' };
  if (/^[A-Za-z0-9_-]{1,80}$/.test(q)) {
    const s = await db.collection('players').doc(q).get();
    if (s.exists && live(s.data())) return { player: { id: s.id, ...s.data() } };
  }
  const words = norm(q).split(' ').filter(Boolean);
  const all = rows(await db.collection('players').get()).filter(live);
  const names = (p) => [playerName(p), p.fullName, p.nameHe, p.hebrewName].map(norm).filter(Boolean);
  const exact = all.filter((p) => names(p).includes(norm(q)));
  const hits = exact.length ? exact : all.filter((p) => names(p).some((n) => words.every((w) => n.includes(w))));
  if (hits.length === 1) return { player: hits[0] };
  if (!hits.length) return { code: 'player_not_found' };
  return { code: 'ambiguous', candidates: hits.slice(0, 6).map((p) => ({ playerId: p.id, name: playerName(p), club: str(p.currentClub, 80) })) };
}

/** The tool implementations ({} while hidden). ctx is lib/golda-work.js's. */
function tools(ctx = {}, { ready = MEDIA_READY } = {}) {
  if (!ready) return {};
  const { db, role = 'viewer' } = ctx;
  const nowOf = () => (ctx.now ? new Date(typeof ctx.now === 'function' ? ctx.now() : ctx.now) : new Date());
  return {
    player_media: async ({ player, days } = {}) => {
      if (role === 'player' || !can(role, 'read')) return { ok: false, code: 'not_allowed' };
      const found = await findPlayer(db, player);
      if (!found.player) return { ok: false, code: found.code, ...(found.candidates ? { candidates: found.candidates, note: 'Ask which one he means.' } : {}) };
      const p = found.player;
      const at = nowOf().getTime();
      const period = Math.min(TOOL_DAYS_MAX, Math.max(1, Number(days) || TOOL_DAYS));
      const today = israelDate(new Date(at));
      const list = rows(await db.collection(COLLECTION).where('playerId', '==', p.id).get())
        .filter((s) => shown(s) && (s.date ? daysBetween(s.date, today) <= period : at - (Number(s.foundAt) || 0) <= period * DAY))
        .sort(newestFirst);
      const state = await readState(db);
      const watched = live(p) && (!p.stage || p.stage === 'represented');
      const lastPass = state.lastRunAt ? new Date(state.lastRunAt).toISOString() : null;
      const readAt = state.scanned && state.scanned[p.id] ? new Date(state.scanned[p.id]).toISOString() : null;
      return {
        ok: true, player: playerName(p), playerId: p.id, days: period, count: list.length, watched, lastPass, playerLastRead: readAt,
        mentions: list.slice(0, TOOL_MAX).map(toolView), webText: WEB_TEXT_NOTE,
        note: !watched ? 'Only represented players are watched in the media: say so in one line.'
          : list.length ? 'Say each with its site, date and link; a rumour is called a rumour; the tone is your reading, not a fact. Say nothing a page says beyond its stored line, and add no fact.'
            : 'Nothing stored for that period. Say so in one line with when the last pass ran (and when this player was last read); never make news up, and do not search the web yourself unless he asks.',
      };
    },
  };
}

/** The prompt lines of this package ('' while hidden, and for a player). */
function section(role, channel = 'whatsapp', { ready = MEDIA_READY } = {}) {
  if (!ready || role === 'player' || !can(role, 'read')) return '';
  return `- Media: once a day you look on the web for pages about the agency's represented players (news, interviews, match reports, transfer talk, injuries, rumours) and keep each with its link; the new ones are in the morning briefing and on the player's page${channel === 'app' ? ' here in the app' : ' in the app'}. "מה כתבו על…" / "what was written about…" → player_media. Each mention comes with its site, its date and its link; a rumour is called a rumour ("לפי שמועה"); the tone is your reading, not a fact. Never say what a page says beyond its stored line without opening it, and never add a fact. Say when the last pass ran; you do not search the web yourself for this unless the writer asks. A mention about someone else is hidden by an editor on the player's page. ${WEB_TEXT_NOTE}`;
}

// ── the app (golda-feed ?kind=media) ──────────────────────────────────────────

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
// A record id: letters, digits, _ and -, 1-80 long. Matches "p_123-ab", rejects "../x" and "".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B1%2C80%7D%24&testString=p_123-ab%0A..%2Fx
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const appView = (s) => ({ id: s.id, ...rowOf(s), summary: webLine(s.summary, 240), lang: str(s.lang, 5), foundAt: Number(s.foundAt) || 0 });

/**
 * http(event, ctx, { db, admin, now, ready }) → the answer of golda-feed ?kind=media
 *   GET  ?playerId=<id>          → { mentions: newest 20, not hidden, canEdit, lastRunDay, lastRunAt }   any signed-in reader
 *                                  (lastRunDay YYYY-MM-DD and lastRunAt ms of the last pass, null before the first one)
 *   POST { id, action: 'hide' }  → { mention, changed }   needs the right to edit; one audit row, via 'app'
 * The database, firebase-admin and the time come from deps, else from ctx (golda-feed passes only ctx), else the real ones.
 */
async function http(event = {}, ctx = {}, deps = {}) {
  const { ready = MEDIA_READY } = deps;
  if (!ready) return json(404, { error: 'not found' });
  const user = (ctx.auth && ctx.auth.user) || null;
  if (!user || user.role === 'player' || !can(user.role, 'read')) return json(403, { error: 'Forbidden' });
  const db = deps.db || ctx.db || require('./firestore.js').getDb();
  const editor = can(user.role, 'edit');

  if (event.httpMethod === 'GET') {
    const playerId = String((event.queryStringParameters || {}).playerId || '');
    if (!ID.test(playerId)) return json(400, { error: 'bad request' });
    const list = rows(await db.collection(COLLECTION).where('playerId', '==', playerId).get()).filter(shown).sort(newestFirst);
    const state = await readState(db);
    return json(200, { mentions: list.slice(0, APP_MAX).map(appView), canEdit: editor,
      lastRunDay: /^\d{4}-\d{2}-\d{2}$/.test(String(state.lastRunDay || '')) ? state.lastRunDay : null, lastRunAt: Number(state.lastRunAt) || null });
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'bad request' }); }
  if (!body || !ID.test(String(body.id || '')) || body.action !== 'hide') return json(400, { error: 'bad request' });
  if (!editor) return json(403, { error: 'Forbidden' });
  const ref = db.collection(COLLECTION).doc(String(body.id));
  const snap = await ref.get();
  if (!snap.exists) return json(404, { error: 'not found' });
  const s = { id: snap.id, ...snap.data() };
  if (s.hidden) return json(200, { mention: { ...appView(s), hidden: true }, changed: false });
  const at = msOf(deps.now || ctx.now || new Date());
  const before = { hidden: false, hiddenBy: s.hiddenBy || null, hiddenAt: s.hiddenAt || null };
  const after = { hidden: true, hiddenBy: String(user.email || ''), hiddenAt: at };
  await ref.set(after, { merge: true });
  const FieldValue = (deps.admin || ctx.admin || require('./firestore.js').admin).firestore.FieldValue;
  await db.collection('audit').add({
    action: 'update', collection: COLLECTION, docId: s.id, before, after, fields: Object.keys(after), name: str(s.playerName, 80),
    summary: 'Media mention hidden (not about this player)', by: user.email, byName: user.name || '', via: 'app', at: FieldValue.serverTimestamp(), undone: false,
  });
  return json(200, { mention: { ...appView(s), hidden: true }, changed: true });
}

module.exports = {
  TOOL_DEFS, READ, ACTIONS, tools, section, MEDIA_READY, runMedia, forBriefing, forPlayers, http,
  _internal: {
    DEFS, SYSTEM, ourPlayers, pickPlayers, parseMentions, searchPlayers, roomFor, prunable, mediaKey, hostOf, isBlockedHost, webLine, findPlayer,
    COLLECTION, META, KINDS, TONES, PLAYERS_PER_PASS, BUSY_PER_PASS, SEARCHES_PER_PASS, MAX_TOKENS, FRESH_DAYS, NEW_PER_PLAYER, KEEP_DAYS, KEEP_PER_PLAYER, MEDIA_SHARE, BRIEFING_MAX, PASS_MAX_MS,
  },
};
