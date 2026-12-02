// Transfer windows (registration periods, RSTP art. 6) as dated, sourced
// claims per association (package B of the FIFA wave): the store
// (fifa_windows, one document per association; fifa_window_imports, one per
// import or manual change), FIFA's own CSV, the weekly check, and Golda's
// tool to add a claim. The domain engine (engines/registrationPeriods) decides
// which date is shown and what the countdown uses; this module only stores.
//
// Three ways in (plan 6.3): FIFA's CSV uploaded by a person (previewed, then
// committed), one manual claim with its source, and the seed
// (data/fifa-windows-seed.json, built from FIFA's CSV of 2026-12-02 and the
// unofficial rows of lib/transfer-windows.js), which is what loadWindows
// answers while the store is empty and what is written first on the first
// change. A claim is never overwritten: a new statement is added beside the
// old ones; a later CSV that repeats the same dates only moves its readOn.
//
// Registered through lib/golda-fifa.js. The weekly check runs in
// fifa-windows-background (runJob 'fifa-windows').
const {
  effectivePeriod, periodStatus, matchPeriod, periodId, plausibility, associationFor, currentClaims,
  israelDate, daysBetween, isClosedStage, WINDOW_CATEGORIES, CLAIM_SOURCES,
} = require('@goldas/domain');
const { addFinding } = require('./fifa-findings.js');

const WINDOWS = 'fifa_windows';
const IMPORTS = 'fifa_window_imports';
const FIFA_PAGE = 'https://inside.fifa.com/transfer-system/player-transfers';

const windowsCol = (db) => db.collection(WINDOWS);
const importsCol = (db) => db.collection(IMPORTS);

// The seed is read on first use (it is also what the build script of the seed writes).
let seedCache = null;
const seed = () => (seedCache = seedCache || require('../data/fifa-windows-seed.json'));
/** FIFA's association names (as in its CSV) -> { code, confederation, countries }. */
const directory = () => seed().directory || {};

const clone = (v) => JSON.parse(JSON.stringify(v));
const ISO = /^\d{4}-\d{2}-\d{2}$/;   // "2027-01-11" yes, "11/01/2027" no
const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;   // "23:59" yes, "24:00" no
const isDate = (s) => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// ── FIFA's CSV ───────────────────────────────────────────────────────────
// The header of the file from the "Download CSV" button of FIFA's transfer
// windows page, as downloaded on 2026-12-02 (487 rows, ';' between fields):
// one row per association, category and season, with up to two periods.
const CSV_COLUMNS = {
  name: 'member associations', category: 'category', season: 'season', seasonFrom: 'season start', seasonTo: 'season end',
  p1Opens: 'registration period 1 start', p1Closes: 'registration period 1 end',
  p2Opens: 'registration period 2 start', p2Closes: 'registration period 2 end',
};
const CSV_CATEGORIES = { "men's professional": 'men', "women's professional": 'women', amateur: 'amateur' };

/** One CSV line split on `sep`, with "quoted; fields" kept whole. */
function splitLine(line, sep) {
  const out = []; let cur = ''; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; }
    else if (ch === sep && !quoted) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/**
 * Parses FIFA's transfer windows CSV. Refuses a file whose header it does not
 * recognise (throws, naming the columns it expected), and lists the rows it
 * could not read instead of guessing them.
 * Returns { rows: [{ name, category, season, seasonFrom, seasonTo, periods: [{ opens, closes }] }], skipped: [{ line, reason }] }.
 */
function parseFifaCsv(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error('The file is empty.');
  const sep = lines[0].includes(';') ? ';' : ',';
  const header = splitLine(lines[0], sep).map((h) => h.toLowerCase().replace(/\s+/g, ' '));
  const idx = Object.fromEntries(Object.entries(CSV_COLUMNS).map(([k, name]) => [k, header.indexOf(name)]));
  const missing = Object.entries(idx).filter(([, i]) => i < 0).map(([k]) => CSV_COLUMNS[k]);
  if (missing.length) {
    throw new Error(`This is not the CSV of FIFA's transfer windows page as known on 2026-12-02: missing column(s) ${missing.map((m) => `"${m}"`).join(', ')}. Nothing was read.`);
  }
  const rows = []; const skipped = [];
  lines.slice(1).forEach((line, n) => {
    const f = splitLine(line, sep);
    const get = (k) => f[idx[k]] || '';
    const category = CSV_CATEGORIES[get('category').toLowerCase()];
    const lineNo = n + 2;
    if (!get('name')) { skipped.push({ line: lineNo, reason: 'no association name' }); return; }
    if (!category) { skipped.push({ line: lineNo, reason: `unknown category "${get('category')}"` }); return; }
    const periods = [];
    for (const [o, c] of [['p1Opens', 'p1Closes'], ['p2Opens', 'p2Closes']]) {
      const opens = get(o); const closes = get(c);
      if (!opens && !closes) continue;
      if (!isDate(opens) || !isDate(closes) || opens > closes) { skipped.push({ line: lineNo, reason: `unreadable period "${opens}" to "${closes}"` }); continue; }
      periods.push({ opens, closes });
    }
    const seasonFrom = isDate(get('seasonFrom')) ? get('seasonFrom') : '';
    const seasonTo = isDate(get('seasonTo')) ? get('seasonTo') : '';
    rows.push({ name: get('name'), category, season: get('season'), seasonFrom, seasonTo, periods });
  });
  return { rows, skipped };
}

// ── Associations ─────────────────────────────────────────────────────────
/** A stand-in code for a name FIFA's directory does not know yet ("New Land" -> "NEW_LAND"). */
const codeFromName = (name) => String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');

/** The store's association for a CSV name, or a new one from the directory (codeKnown false when it is not in it). */
function assocForName(byCode, name) {
  const existing = [...byCode.values()].find((a) => a.name === name);
  if (existing) return { assoc: existing, codeKnown: true };
  const d = directory()[name];
  const code = d ? d.code : codeFromName(name);
  if (byCode.has(code)) return { assoc: byCode.get(code), codeKnown: !!d };
  const assoc = { code, name, confederation: d ? d.confederation : '', countries: d ? d.countries : [name], periods: [] };
  return { assoc, codeKnown: !!d, created: true };
}

/**
 * Applies parsed CSV rows to a copy of the associations, each row a fifa_tool
 * claim read on `readOn`. Pure. Returns { associations, diff } where diff has
 * added, changed, confirmed, removed and unknown (names with no FIFA code).
 */
function applyCsv(associations, rows, { readOn, by = 'import:csv', note = '' }) {
  const byCode = new Map(clone(associations || []).map((a) => [a.code, a]));
  const diff = { added: [], changed: [], confirmed: 0, removed: [], unknown: [], touched: [] };
  const seen = new Set();   // `${code}|${periodId}` the file speaks about
  const covered = new Set();   // `${code}|${category}` the file has a row for
  for (const r of rows) {
    const { assoc, codeKnown, created } = assocForName(byCode, r.name);
    if (created) byCode.set(assoc.code, assoc);
    if (!codeKnown && !diff.unknown.includes(r.name)) diff.unknown.push(r.name);
    covered.add(`${assoc.code}|${r.category}`);
    if (r.seasonFrom && r.seasonTo) {
      assoc.seasons = { ...(assoc.seasons || {}), [r.category]: { label: r.season, from: r.seasonFrom, to: r.seasonTo } };
      if (r.category === 'men' || !assoc.season) assoc.season = { from: r.seasonFrom, to: r.seasonTo };
    }
    for (const p of r.periods) {
      let period = matchPeriod(assoc.periods, r.category, p.opens, p.closes);
      const claim = { source: 'fifa_tool', opens: p.opens, closes: p.closes, closesAt: '', readOn, by, url: FIFA_PAGE, note };
      const label = { code: assoc.code, name: assoc.name, category: r.category, opens: p.opens, closes: p.closes };
      if (!period) {
        period = { id: uniqueId(assoc.periods, periodId(r.category, p.opens)), category: r.category, claims: [], resolved: null };
        assoc.periods.push(period);
      }
      seen.add(`${assoc.code}|${period.id}`);
      const before = currentClaims(period.claims).find((c) => c.source === 'fifa_tool');
      if (before && before.opens === p.opens && before.closes === p.closes) {
        // The same statement again: it is confirmed, not repeated.
        before.firstReadOn = before.firstReadOn || before.readOn;
        before.readOn = readOn;
        diff.confirmed++;
      } else {
        period.claims.push(claim);
        (before ? diff.changed : diff.added).push(before ? { ...label, was: { opens: before.opens, closes: before.closes } } : label);
      }
      if (!diff.touched.includes(assoc.code)) diff.touched.push(assoc.code);
    }
  }
  // Periods still to come that FIFA's file no longer lists: shown as removed, never deleted.
  const today = readOn;
  for (const a of byCode.values()) {
    for (const p of a.periods) {
      if (!covered.has(`${a.code}|${p.category}`) || seen.has(`${a.code}|${p.id}`)) continue;
      const f = currentClaims(p.claims).find((c) => c.source === 'fifa_tool');
      if (f && f.closes >= today) diff.removed.push({ code: a.code, name: a.name, category: p.category, opens: f.opens, closes: f.closes });
    }
  }
  return { associations: [...byCode.values()], diff };
}

const uniqueId = (periods, id) => {
  if (!periods.some((p) => p.id === id)) return id;
  let n = 2;
  while (periods.some((p) => p.id === `${id}-${n}`)) n++;
  return `${id}-${n}`;
};

// ── The store ────────────────────────────────────────────────────────────
/**
 * Every association's windows (AssocWindows[] of the domain's
 * engines/registrationPeriods). Falls back to the seed when the store is empty.
 */
async function loadWindows(db) {
  const snap = await windowsCol(db).get();
  if (!snap.docs.length) return clone(seed().associations || []);
  return snap.docs.map((d) => ({ code: d.id, ...d.data() }));
}

/** Whether the store still answers from the seed. */
async function storeIsEmpty(db) { return !(await windowsCol(db).get()).docs.length; }

/** Writes the seed once, before the first change, so the seed's claims are kept beside the new one. */
async function ensureSeeded(db, now) {
  if (!(await storeIsEmpty(db))) return false;
  await Promise.all((seed().associations || []).map((a) => windowsCol(db).doc(a.code).set({ ...a, updatedAt: now.toISOString(), updatedBy: 'seed' })));
  await importsCol(db).add({ kind: 'seed', state: 'done', by: 'seed', at: now.toISOString(), associations: (seed().associations || []).length, source: seed().source || '' });
  return true;
}

async function saveAssociations(db, list, who, now) {
  await Promise.all(list.map((a) => windowsCol(db).doc(a.code).set({ ...a, updatedAt: now.toISOString(), updatedBy: who })));
}

/** Step 1 of an import: parse, compare with the store, keep it pending. Changes nothing in fifa_windows. */
async function previewCsv(db, text, who, now = new Date()) {
  const { rows, skipped } = parseFifaCsv(text);
  if (!rows.length) throw new Error('The file has a known header but no rows.');
  const today = israelDate(now);
  const current = await loadWindows(db);
  const { diff, associations } = applyCsv(current, rows, { readOn: today, by: 'import:csv' });
  const conflicts = conflictsIn(associations.filter((a) => diff.touched.includes(a.code)), today);
  const ref = importsCol(db).doc();
  const summary = { rows: rows.length, skipped: skipped.length, added: diff.added.length, changed: diff.changed.length, confirmed: diff.confirmed, removed: diff.removed.length, unknown: diff.unknown.length, associations: diff.touched.length, conflicts: conflicts.length };
  await ref.set({ kind: 'csv', state: 'pending', by: who, at: now.toISOString(), rows, skipped, summary });
  return { importId: ref.id, summary, added: diff.added, changed: diff.changed, removed: diff.removed, unknown: diff.unknown, skipped, conflicts };
}

/** Step 2: the pending import is applied (each row a fifa_tool claim dated the day of the commit). */
async function commitCsv(db, importId, who, now = new Date()) {
  const ref = importsCol(db).doc(String(importId || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new Error('import not found');
  const imp = snap.data();
  if (imp.state !== 'pending') throw new Error(`this import is already ${imp.state}`);
  await ensureSeeded(db, now);
  const today = israelDate(now);
  const { associations, diff } = applyCsv(await loadWindows(db), imp.rows || [], { readOn: today, by: 'import:csv' });
  await saveAssociations(db, associations.filter((a) => diff.touched.includes(a.code)), who, now);
  const summary = { ...imp.summary, added: diff.added.length, changed: diff.changed.length, confirmed: diff.confirmed, removed: diff.removed.length };
  await ref.set({ state: 'done', committedBy: who, committedAt: now.toISOString(), summary, added: diff.added, changed: diff.changed, removed: diff.removed, rows: [] }, { merge: true });
  return { importId: ref.id, summary };
}

const SOURCES_BY_HAND = ['association', 'unofficial', 'fifa_tool'];

/** Checks a claim typed by a person; answers the reason it is refused, or ''. */
function claimProblem(c) {
  if (!WINDOW_CATEGORIES.includes(c.category)) return `category must be one of ${WINDOW_CATEGORIES.join(', ')}`;
  if (!SOURCES_BY_HAND.includes(c.source)) return `source must be one of ${SOURCES_BY_HAND.join(', ')}`;
  if (!isDate(c.opens) || !isDate(c.closes)) return 'opens and closes must be dates (YYYY-MM-DD)';
  if (c.opens > c.closes) return 'opens must not be after closes';
  if (c.closesAt && !HOUR.test(c.closesAt)) return 'closesAt must be an hour (HH:MM)';
  if (c.closesAt && c.source === 'fifa_tool') return 'FIFA\'s page gives dates only: an hour needs another source';
  if (c.source !== 'unofficial' && !/^https:\/\//.test(c.url || '')) return 'an official claim needs the https link of where it was read';   // "https://www.football.org.il/..." yes, "football.org.il" no
  if (c.source === 'association' && !String(c.document || '').trim()) return 'an association claim needs the name of the publication (for example "IFA official publication no. 630")';
  if (c.source === 'unofficial' && !String(c.url || c.note || c.document || '').trim()) return 'say where an unofficial date was found';
  return '';
}

/** Adds one dated claim with its source (an edit). Answers the period as it now stands. */
async function addClaim(db, input, who, now = new Date()) {
  const c = {
    association: String(input.association || '').trim(), country: String(input.country || '').trim(),
    category: input.category || 'men', source: input.source, opens: String(input.opens || ''), closes: String(input.closes || ''),
    closesAt: String(input.closesAt || ''), url: String(input.url || '').trim(), document: String(input.document || '').trim(), note: String(input.note || '').trim(),
  };
  const problem = claimProblem(c);
  if (problem) throw new Error(problem);
  await ensureSeeded(db, now);
  const all = await loadWindows(db);
  let assoc = associationFor(all, { association: c.association, country: c.country });
  if (!assoc) {
    const name = Object.keys(directory()).find((n) => n.toLowerCase() === (c.association || c.country).toLowerCase()
      || directory()[n].code === c.association.toUpperCase() || (directory()[n].countries || []).some((k) => k.toLowerCase() === c.country.toLowerCase()));
    if (!name) throw new Error(`no association "${c.association || c.country}" is known; use its FIFA name or code`);
    const d = directory()[name];
    assoc = { code: d.code, name, confederation: d.confederation, countries: d.countries, periods: [] };
  }
  const today = israelDate(now);
  let period = matchPeriod(assoc.periods, c.category, c.opens, c.closes);
  if (!period) { period = { id: uniqueId(assoc.periods, periodId(c.category, c.opens)), category: c.category, claims: [], resolved: null }; assoc.periods.push(period); }
  const note = [c.document, c.note].filter(Boolean).join(': ');
  period.claims.push({ source: c.source, opens: c.opens, closes: c.closes, closesAt: c.source === 'fifa_tool' ? '' : c.closesAt, readOn: today, by: who, url: c.url, note });
  await saveAssociations(db, [assoc], who, now);
  await importsCol(db).add({ kind: 'claim', state: 'done', by: who, at: now.toISOString(), code: assoc.code, periodId: period.id, claim: period.claims[period.claims.length - 1] });
  return { code: assoc.code, name: assoc.name, periodId: period.id, effective: effectivePeriod(period) };
}

/** An admin decides which source a period uses (manage_settings); clear: true undoes it. */
async function resolvePeriod(db, { association, periodId: id, use, note = '', clear = false }, who, now = new Date()) {
  await ensureSeeded(db, now);
  const assoc = associationFor(await loadWindows(db), { association });
  if (!assoc) throw new Error('association not found');
  const period = assoc.periods.find((p) => p.id === id);
  if (!period) throw new Error('period not found');
  if (clear) period.resolved = null;
  else {
    if (!CLAIM_SOURCES.includes(use) || !period.claims.some((c) => c.source === use)) throw new Error('use must be a source that has a claim in this period');
    period.resolved = { use, by: who, at: now.toISOString(), note: String(note || '') };
  }
  await saveAssociations(db, [assoc], who, now);
  await importsCol(db).add({ kind: clear ? 'unresolve' : 'resolve', state: 'done', by: who, at: now.toISOString(), code: assoc.code, periodId: id, use: clear ? null : use, note: String(note || '') });
  return { code: assoc.code, periodId: id, effective: effectivePeriod(period) };
}

/** The last changes (imports, claims, decisions), newest first. */
async function recentImports(db, limit = 10) {
  const snap = await importsCol(db).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .map(({ rows, ...rest }) => { void rows; return rest; })
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, limit);
}

// ── The weekly check ─────────────────────────────────────────────────────
const STALE_DAYS = 30;
const SOON_DAYS = 60;

/** Periods that are still to come or open, whose sources disagree and no admin decided. */
function conflictsIn(associations, today) {
  return associations.flatMap((a) => a.periods
    .map((p) => ({ p, e: effectivePeriod(p) }))
    .filter(({ e }) => e.conflict && !e.resolved && e.countdown && e.countdown.closes >= today)
    .map(({ p, e }) => ({ code: a.code, name: a.name, periodId: p.id, category: p.category, claims: currentClaims(e.claims).map((c) => ({ source: c.source, opens: c.opens, closes: c.closes })), countdown: e.countdown })));
}

/** The associations that matter to the agency now: open deals' clubs and represented players' clubs or leagues. */
async function associationsInPlay(db, associations, given = {}) {
  const rows = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  const [deals, clubs, players] = await Promise.all([
    given.deals || db.collection('deals').get().then(rows).catch(() => []),
    given.clubs || db.collection('clubs').get().then(rows).catch(() => []),
    given.players || db.collection('players').get().then(rows).catch(() => []),
  ]);
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const out = new Map();   // code -> { deals: n, players: n }
  const bump = (country, key) => {
    const a = country ? associationFor(associations, { country }) : null;
    if (!a) return;
    const v = out.get(a.code) || { deals: 0, players: 0 };
    v[key]++; out.set(a.code, v);
  };
  deals.filter((d) => !d.deletedAt && !isClosedStage(d.stage)).forEach((d) => bump((clubById.get(d.clubId) || {}).country, 'deals'));
  players.filter((p) => !p.deletedAt && (!p.stage || p.stage === 'represented'))
    .forEach((p) => bump((clubById.get(p.currentClubId) || {}).country || p.leagueCountry, 'players'));
  return out;
}

/**
 * The weekly check (fifa-windows-background): freshness of FIFA's dates for
 * the associations in play, sources that disagree, and the art. 6(2)
 * plausibility check, each as a finding (fifa-findings, once per key). One
 * WhatsApp update to the admins when something new was found. FIFA's page
 * itself is not read: the build could not test it (plan 6.3, spike), so a
 * person uploads FIFA's CSV when this check asks for it.
 */
async function runWindowsCheck(db, now = new Date(), job = null, { send = null, users = null } = {}) {
  const note = (s) => { if (job) job.note(s); };
  const today = israelDate(now);
  const associations = await loadWindows(db);
  const inPlay = await associationsInPlay(db, associations);
  const found = [];
  const add = async (f) => { const r = await addFinding(db, { source: 'fifa-windows', ...f }, now); if (r.added) found.push(f); };

  // Freshness: a FIFA date read more than 30 days ago, of a period that opens or closes within 60 days.
  for (const code of inPlay.keys()) {
    const a = associations.find((x) => x.code === code);
    for (const p of a.periods.filter((x) => x.category !== 'amateur')) {
      const e = effectivePeriod(p);
      const f = currentClaims(p.claims).find((c) => c.source === 'fifa_tool');
      if (!e.countdown || e.countdown.closes < today) continue;
      const soon = [e.countdown.opens, e.countdown.closes].some((d) => d >= today && daysBetween(today, d) <= SOON_DAYS);
      const readOn = f ? f.readOn : '';
      if (!soon || (readOn && daysBetween(readOn, today) <= STALE_DAYS)) continue;
      await add({ key: `windows:${code}:${p.id}:stale:${readOn || 'none'}`, severity: 'warning', touches: [`fifa_windows/${code}`],
        title: `Re-confirm the ${p.category} window of ${a.name}`,
        detail: readOn ? `FIFA's dates (${e.opens} to ${e.closes}) were last read on ${readOn}. Download the CSV from ${FIFA_PAGE} and import it on the windows screen.`
          : `No date from FIFA's page is on record for this period (${e.opens} to ${e.closes}, ${e.used ? e.used.source : ''}). Download the CSV from ${FIFA_PAGE} and import it on the windows screen.` });
    }
  }
  // Conflicts.
  for (const c of conflictsIn(associations, today)) {
    const sig = c.claims.map((x) => `${x.source}=${x.opens}..${x.closes}`).join(',');
    await add({ key: `windows:${c.code}:${c.periodId}:conflict:${sig}`, severity: 'warning', touches: [`fifa_windows/${c.code}`],
      title: `Sources disagree on the ${c.category} window of ${c.name}`,
      detail: `${c.claims.map((x) => `${x.source}: ${x.opens} to ${x.closes}`).join('; ')}. The countdown uses ${c.countdown.opens} to ${c.countdown.closes} until an admin decides.` });
  }
  // Plausibility against art. 6(2): a reason to check the dates, never a conclusion.
  for (const a of associations) {
    for (const i of plausibility(a)) {
      await add({ key: `windows:${a.code}:${i.periodIds.join('+')}:${i.kind}:${i.days}`, severity: 'info', touches: [`fifa_windows/${a.code}`],
        title: `Check the dates of ${a.name} (${i.category})`,
        detail: i.kind === 'long'
          ? `A registration period of ${i.days} days is on record; RSTP art. 6(2) speaks of at most ${i.limitDays} days (12 weeks) for the first period. Check the dates; this is not a conclusion.`
          : `The season's two registration periods add up to ${i.days} days; RSTP art. 6(2) says together at most ${i.limitDays} days (16 weeks). Check the dates; this is not a conclusion.` });
    }
  }
  note(`windows: ${associations.length} association(s), ${inPlay.size} in play, ${found.length} new finding(s)`);

  let sent = 0;
  if (found.length) {
    const list = users || (await db.collection('app_users').get().then((s) => s.docs.map((d) => ({ id: d.id, email: d.id, ...d.data() }))).catch(() => []));
    const { whatsappRecipients } = require('./golda-identity.js');
    const admins = whatsappRecipients(list).filter((u) => u.role === 'admin');
    const deliver = send || (async (u, body, kind) => require('./wa-outbox.js').deliver(db, { to: u.phone, body, kind }, { now: now.getTime() }));
    const body = buildFindingsMessage(found, inPlay);
    for (const u of admins) { await deliver(u, body, 'update'); sent++; }
    note(`windows update → ${sent} admin(s)`);
  }
  return { associations: associations.length, inPlay: inPlay.size, findings: found.length, sent };
}

/** The admins' WhatsApp update: what was found, and the open deals in each association. */
function buildFindingsMessage(found, inPlay) {
  const lines = ['*חלונות העברות: בדיקה שבועית* 🔁', ''];
  for (const f of found.slice(0, 12)) {
    const code = String(f.touches[0] || '').split('/')[1];
    const n = (inPlay.get(code) || {}).deals || 0;
    lines.push(`• ${f.title}${n ? ` (${n} עסקאות פתוחות)` : ''}`, `  ${f.detail}`);
  }
  if (found.length > 12) lines.push(`ועוד ${found.length - 12}.`);
  lines.push('', `הפרטים במסך חלונות ההעברות. ${FIFA_PAGE}`);
  return lines.join('\n');
}

// ── Golda's tool ─────────────────────────────────────────────────────────
const TOOL_DEFS = [
  { name: 'transfer_windows_set',
    description: 'Add one dated claim of a registration period (transfer window) with its source, import FIFA\'s transfer windows CSV sent as a file (two steps: preview, then confirm with importId), or resolve sources that disagree. A claim is never overwritten: it is stored beside the others. Use only dates the writer gives or read from a named official publication; never from memory or a web search.',
    input_schema: { type: 'object', properties: {
      action: { type: 'string', enum: ['claim', 'import_preview', 'import_confirm', 'resolve'], description: 'claim (default), import_preview (the CSV sent with this message, or csvText), import_confirm (importId), resolve (admins)' },
      association: { type: 'string', description: 'FIFA name or code, e.g. "Israel" or "ISR"' },
      country: { type: 'string' },
      category: { type: 'string', enum: ['men', 'women', 'amateur'] },
      source: { type: 'string', enum: ['association', 'unofficial', 'fifa_tool'], description: 'association = the association\'s own publication; fifa_tool = FIFA\'s transfer windows page; unofficial = anything else' },
      opens: { type: 'string', description: 'YYYY-MM-DD' }, closes: { type: 'string', description: 'YYYY-MM-DD' },
      closesAt: { type: 'string', description: 'HH:MM, only from an association or unofficial source' },
      url: { type: 'string' }, document: { type: 'string', description: 'the publication\'s name, e.g. "IFA official publication no. 630"' }, note: { type: 'string' },
      csvText: { type: 'string' }, importId: { type: 'string' },
      periodId: { type: 'string' }, use: { type: 'string', enum: ['fifa_tool', 'association', 'unofficial'] }, clear: { type: 'boolean' },
    }, additionalProperties: false } },
];
const READ = [];
// Adding a claim is an edit; resolving a conflict and the CSV import are checked for manage_settings inside the tool.
const ACTIONS = { transfer_windows_set: 'edit' };

const RULE = 'Say only the dates in this result, with their source and the date each was read. Where sources disagree, give both and say which the countdown uses. FIFA\'s dates are what each association entered in FIFA\'s system; FIFA takes no responsibility for them. End with the disclaimer line, in the language of the conversation.';

function tools(ctx) {
  const { db, identity = {}, role, can = () => false, state } = ctx || {};
  const who = identity.email || identity.phone || 'golda';
  const media = ctx && ctx.media;
  const { DISCLAIMER } = require('./regulations.js');
  return {
    transfer_windows_set: async (input = {}) => {
      const action = input.action || 'claim';
      const now = new Date();
      if (action !== 'claim' && !can(role, 'manage_settings')) throw new Error('only an admin may import FIFA\'s CSV or resolve sources that disagree');
      if (action === 'import_preview') {
        const text = input.csvText || (media && /csv|text|excel/i.test(media.mimeType || media.filename || '') ? media.buffer.toString('utf8') : '');
        if (!text) return { error: 'no CSV', instruction: 'Ask the writer to send FIFA\'s CSV (the "Download CSV" button on the transfer windows page) as a file in this chat, or to import it on the windows screen.' };
        const p = await previewCsv(db, text, who, now);
        return { ...p, added: p.added.slice(0, 20), changed: p.changed.slice(0, 20), removed: p.removed.slice(0, 20), instruction: 'Show the writer the summary (rows, added, changed, removed, conflicts, unknown names) and ask once whether to save; on yes, call again with action import_confirm and this importId.', rule: RULE, disclaimer: DISCLAIMER };
      }
      if (action === 'import_confirm') {
        const r = await commitCsv(db, input.importId, who, now);
        if (state) state.changed = true;
        return { ...r, rule: RULE, disclaimer: DISCLAIMER };
      }
      if (action === 'resolve') {
        const r = await resolvePeriod(db, input, who, now);
        if (state) state.changed = true;
        return { ...r, rule: RULE, disclaimer: DISCLAIMER };
      }
      const r = await addClaim(db, input, who, now);
      if (state) state.changed = true;
      const status = periodStatus(await loadWindows(db), { association: r.code, category: input.category || 'men', today: israelDate(now) });
      return { saved: true, ...r, status: { state: status.state, daysLeft: status.daysLeft, daysToOpen: status.daysToOpen, countdown: status.countdown, notes: status.notes }, rule: RULE, disclaimer: DISCLAIMER };
    },
    // The existing transfer_windows tool (lib/transfer-windows.js), now read from this store.
    // wa-agent.js still lists its old body; the registry's implementations are assigned after it, so this one answers.
    transfer_windows: async (input = {}) => require('./transfer-windows.js').transferWindowsAnswer(db, input, new Date()),
  };
}

/** The prompt lines for these tools. */
function section(role) {
  void role;
  return [
    '- "חלון העברות" / "מתי נסגר החלון" / "מי מתאים לחלון" → transfer_windows (association, country, category or dealId; without them, the associations that matter to the agency). It answers from the store of dated claims per association: FIFA\'s dates (TMS, as entered by each association), the association\'s own publication, or an unofficial source, each with the day it was read. Where sources disagree, give both and say which date the countdown uses (the cautious one). Never take a window date from memory or a web search; when the tool has no date, say it is not on record. Then connect it to players who need a club (free agents, contracts ending, loans ending) and the open requirements. End with the disclaimer line.',
    '- A date the writer read in an official publication, or FIFA\'s CSV sent as a file → transfer_windows_set (a claim needs its source and link; the CSV is previewed first and saved only after the writer confirms; importing and resolving are for admins).',
  ].join('\n');
}

module.exports = {
  TOOL_DEFS, READ, ACTIONS, tools, section,
  loadWindows, runWindowsCheck, windowsCol, importsCol, WINDOWS, IMPORTS, FIFA_PAGE,
  parseFifaCsv, applyCsv, previewCsv, commitCsv, addClaim, resolvePeriod, recentImports, ensureSeeded, storeIsEmpty,
  associationsInPlay, conflictsIn, buildFindingsMessage, claimProblem, directory, codeFromName,
};
