// Transfer windows (FIFA registration periods), so Golda can say what is
// open, what opens soon and what closes soon, and warn ahead of a deadline.
//
// Since the FIFA wave (package B) the dates come from the store of sourced
// claims per association (lib/fifa-windows.js, fifa_windows): FIFA's own CSV
// (the dates each association entered in TMS), the association's own
// publication, or an unofficial source, side by side. The table below is the
// older list of league deadlines (thetransferclock.com, checked 2026-11-08,
// not an official source; it carries the closing hours). It went into the
// store's seed as `unofficial` claims and stays here as the fallback of
// windowStatus/windowMarks and for lib/regulations.js.
const { israelDate, daysBetween, periodStatus, effectivePeriod, associationFor, currentClaims, WINDOW_CATEGORIES } = require('@goldas/domain');

const SOURCE = 'thetransferclock.com (2026-11-08)';
const W = (league, country, kind, opens, closes, closesAt = '') => ({ league, country, kind, opens, closes, closesAt });
const WINDOWS = [
  W('Premier League', 'England', 'summer', '2026-06-15', '2026-09-01', '23:00'),
  W('Serie A', 'Italy', 'summer', '2026-06-29', '2026-09-01', '20:00'),
  W('La Liga', 'Spain', 'summer', '2026-07-01', '2026-09-01', '23:59'),
  W('Bundesliga', 'Germany', 'summer', '2026-07-01', '2026-08-31', '20:00'),
  W('Ligue 1', 'France', 'summer', '2026-06-15', '2026-09-01', '19:59'),
  W('Primeira Liga', 'Portugal', 'summer', '2026-07-01', '2026-09-15', '23:59'),
  W('Belgian Pro League', 'Belgium', 'summer', '2026-06-17', '2026-09-03', '23:59'),
  W('Eredivisie', 'Netherlands', 'summer', '2026-06-22', '2026-09-02', '23:59'),
  W('Süper Lig', 'Turkey', 'summer', '2026-06-22', '2026-09-04', '23:59'),
  W('Saudi Pro League', 'Saudi Arabia', 'summer', '2026-07-22', '2026-10-12', '23:59'),
  W('MLS', 'USA', 'summer', '2026-07-13', '2026-09-02', '23:59'),
  W('Premier League', 'England', 'winter', '2027-01-01', '2027-02-01', '23:00'),
  W('Serie A', 'Italy', 'winter', '2027-01-02', '2027-02-01', '20:00'),
  W('La Liga', 'Spain', 'winter', '2027-01-02', '2027-02-02', '23:59'),
  W('Bundesliga', 'Germany', 'winter', '2027-01-01', '2027-02-01', '20:00'),
  W('Ligue 1', 'France', 'winter', '2027-01-01', '2027-02-01', '19:59'),
  W('Primeira Liga', 'Portugal', 'winter', '2027-01-04', '2027-02-06', '23:59'),
  W('Belgian Pro League', 'Belgium', 'winter', '2027-01-02', '2027-02-03', '23:59'),
  W('Eredivisie', 'Netherlands', 'winter', '2027-01-04', '2027-02-02', '23:59'),
  W('Süper Lig', 'Turkey', 'winter', '2027-01-01', '2027-02-05', '23:59'),
  W('Saudi Pro League', 'Saudi Arabia', 'winter', '2027-01-03', '2027-01-31', '23:59'),
];
const MISSING = ['Israel (Ligat HaAl and the lower leagues): dates not published in the source yet; check the IFA site or the news'];

// Days before an opening or a closing that are worth a message.
const OPEN_MARKS = [14, 0];
const CLOSE_MARKS = [14, 7, 3, 1];

/** What is open now, what opens in the next 60 days, and what closes in the next 30. */
function windowStatus(now = new Date(), windows = WINDOWS, meta = { notCovered: MISSING, source: SOURCE }) {
  const today = israelDate(now);
  const open = []; const opening = []; const closingSoon = [];
  for (const w of windows) {
    const toOpen = daysBetween(today, w.opens);
    const toClose = daysBetween(today, w.closes);
    if (toOpen <= 0 && toClose >= 0) {
      open.push({ ...w, daysLeft: toClose });
      if (toClose <= 30) closingSoon.push({ ...w, daysLeft: toClose });
    } else if (toOpen > 0 && toOpen <= 60) opening.push({ ...w, daysToOpen: toOpen });
  }
  return { today, open, opening, closingSoon, notCovered: meta.notCovered || [], source: meta.source || '' };
}

/**
 * Today's deadline marks, grouped into one line per kind of event:
 * [{ key, kind: 'opens'|'closes', days, leagues: [..], date }]. Each key is
 * sent once (the briefing's sent-state keeps it).
 */
function windowMarks(now = new Date(), windows = WINDOWS) {
  const today = israelDate(now);
  const groups = new Map();
  for (const w of windows) {
    const toOpen = daysBetween(today, w.opens);
    const toClose = daysBetween(today, w.closes);
    let ev = null;
    if (OPEN_MARKS.includes(toOpen)) ev = { kind: 'opens', days: toOpen, date: w.opens };
    else if (toOpen <= 0 && CLOSE_MARKS.includes(toClose)) ev = { kind: 'closes', days: toClose, date: w.closes };
    if (!ev) continue;
    const k = `${ev.kind}|${ev.days}`;
    if (!groups.has(k)) groups.set(k, { ...ev, leagues: [], codes: [], key: `tw|${w.kind}|${today}|${k}` });
    if (w.code && !groups.get(k).codes.includes(w.code)) groups.get(k).codes.push(w.code);
    groups.get(k).leagues.push(`${w.league}${ev.kind === 'closes' && w.closesAt ? ` (${w.closes.slice(8, 10)}/${w.closes.slice(5, 7)} ${w.closesAt})` : ''}`);
  }
  return [...groups.values()];
}

/** One WhatsApp message for the day's marks. */
/**
 * The message for the window marks of the day. dealsOf(code) → the deals of
 * that association with open checklist items (lib/golda-deal-desk.js
 * openChecklistDeals), named under a closing window.
 */
function buildWindowMessage(first, marks, dealsOf = null) {
  if (!marks.length) return '';
  const lines = [`*חלונות העברות, ${first}* 🔁`];
  for (const m of marks.sort((a, b) => a.days - b.days)) {
    const when = m.days === 0 ? 'נפתח היום'
      : m.kind === 'opens' ? (m.days === 1 ? 'נפתח מחר' : `נפתח בעוד ${m.days} ימים`)
        : m.days === 1 ? 'נסגר מחר' : `נסגר בעוד ${m.days} ימים`;
    lines.push(`• ${when}: ${m.leagues.join(', ')}`);
    if (m.kind !== 'closes' || typeof dealsOf !== 'function') continue;
    const seen = new Set();
    for (const code of m.codes || []) {
      for (const d of dealsOf(code) || []) {
        if (seen.has(d.dealId)) continue;
        seen.add(d.dealId);
        lines.push(`   ◦ ${d.player}${d.club ? ` → ${d.club}` : ''}: ${d.open === 1 ? 'פריט אחד פתוח' : `${d.open} פריטים פתוחים`} מתוך ${d.total} ברשימת ההעברה. ${d.link}`);
      }
    }
  }
  lines.push('', 'כדאי לבדוק עכשיו מי מהשחקנים צריך מועדון לפני הסגירה. אפשר לשאול אותי "מי מתאים לחלון".');
  return lines.join('\n');
}

const TRANSFER_TOOL_DEF = {
  name: 'transfer_windows',
  description: 'Transfer windows (registration periods) from the store of dated, sourced claims per association: FIFA\'s dates as entered by each association, the association\'s own publication, or an unofficial source. With association, country or dealId: that association\'s state (open, closed, after the last window, unknown), dates, days left, every claim with its source and read date, and whether sources disagree. Without them: what is open, what opens in the next 60 days and what closes in the next 30, for the associations that matter to the agency.',
  input_schema: { type: 'object', properties: {
    association: { type: 'string', description: 'FIFA name or code, e.g. "Israel" or "ISR"' },
    country: { type: 'string', description: 'a club\'s country as in the CRM' },
    category: { type: 'string', enum: ['men', 'women', 'amateur'], description: 'men by default' },
    dealId: { type: 'string', description: 'the window of the deal\'s club' },
  }, additionalProperties: false },
};

// ── From the store (lib/fifa-windows.js) ────────────────────────────────────
// The associations Golda and the briefing speak about without being asked:
// Israel, the leagues of the table above, and those of the agency's open deals
// and represented players.
const CORE = ['ISR', 'ENG', 'ITA', 'ESP', 'GER', 'FRA', 'POR', 'BEL', 'NED', 'TUR', 'KSA', 'USA'];
const kindOf = (opens) => (Number(String(opens).slice(5, 7)) >= 5 && Number(String(opens).slice(5, 7)) <= 9 ? 'summer' : 'winter');

/** One association's men's periods as the flat rows windowStatus/windowMarks read (the countdown's cautious dates). */
function rowsOf(assoc, category = 'men') {
  return (assoc.periods || []).filter((p) => p.category === category).map((p) => ({ p, e: effectivePeriod(p) }))
    .filter(({ e }) => e.countdown)
    .map(({ e }) => ({ league: assoc.name, country: assoc.name, code: assoc.code, kind: kindOf(e.countdown.opens), opens: e.countdown.opens, closes: e.countdown.closes, closesAt: e.countdown.closes === e.closes ? e.closesAt : '', conflict: e.conflict, source: e.used ? e.used.source : '' }));
}

/** The latest day FIFA's dates were read, among these associations. */
const fifaReadOn = (associations) => associations.flatMap((a) => a.periods || []).flatMap((p) => p.claims || [])
  .filter((c) => c.source === 'fifa_tool').reduce((m, c) => (String(c.readOn || '') > m ? String(c.readOn) : m), '');

/**
 * The store's men's windows of the associations that matter, as rows for
 * windowStatus/windowMarks (golda-briefing). { rows, meta }.
 */
// The hourly briefing reads the windows through a cache of the day (app_meta/goldaWindowsDay):
// the store and the clubs are read again only when the day changes, the store is
// saved (lib/fifa-windows.js deletes the cache) or the clubs and countries in play change.
const DAY_CACHE = 'goldaWindowsDay';
function inPlayKey(data = {}) {
  const parts = new Set();
  for (const d of data.deals || []) if (!d.deletedAt && !d.closedAt) parts.add(`d:${d.clubId || ''}:${d.stage || ''}`);
  for (const p of data.players || []) if (!p.deletedAt && (!p.stage || p.stage === 'represented')) parts.add(`p:${p.currentClubId || ''}:${p.leagueCountry || ''}`);
  return require('crypto').createHash('sha1').update([...parts].sort().join('|')).digest('hex');
}
async function windowRowsForDay(db, data, today) {
  const ref = db.collection('app_meta').doc(DAY_CACHE);
  const key = inPlayKey(data);
  const snap = await ref.get().catch(() => null);
  const c = snap && snap.exists ? snap.data() : null;
  if (c && c.date === today && c.key === key && Array.isArray(c.rows)) return { rows: c.rows, meta: c.meta || {}, cached: true };
  const fresh = await loadWindowRows(db, data);
  await ref.set({ date: today, key, rows: fresh.rows, meta: fresh.meta, at: new Date().toISOString() }).catch(() => {});
  return { ...fresh, cached: false };
}
async function forgetDayCache(db) {
  await db.collection('app_meta').doc(DAY_CACHE).delete().catch(() => {});
}
/** dealsOf(code) for buildWindowMessage: read the clubs and the store once, only on a day with a closing mark. */
async function checklistDealsOf(db, data, today) {
  const fw = require('./fifa-windows.js');
  const { openChecklistDeals } = require('./golda-deal-desk.js');
  const rows = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  const [associations, clubs] = await Promise.all([fw.loadWindows(db), data.clubs || db.collection('clubs').get().then(rows)]);
  const input = { deals: data.deals || [], players: data.players || [], clubs, associations, today };
  return (code) => openChecklistDeals(input, code);
}
async function loadWindowRows(db, data = {}) {
  const fw = require('./fifa-windows.js');
  const associations = await fw.loadWindows(db);
  const inPlay = await fw.associationsInPlay(db, associations, { deals: data.deals, players: data.players, clubs: data.clubs });
  const codes = new Set([...CORE, ...inPlay.keys()]);
  const chosen = associations.filter((a) => codes.has(a.code));
  const rows = chosen.flatMap((a) => rowsOf(a));
  const readOn = fifaReadOn(chosen);
  const missing = [...codes].filter((c) => !chosen.some((a) => a.code === c && rowsOf(a).length));
  return { rows, meta: { source: `FIFA transfer windows page (dates as entered by each association${readOn ? `, read ${readOn}` : ''}) and the other sources on record, per association`, notCovered: missing.map((c) => `${c}: no men's window on record`) } };
}

const claimOut = (c) => ({ source: c.source, opens: c.opens, closes: c.closes, closesAt: c.closesAt || '', readOn: c.readOn || '', url: c.url || '', note: c.note || '' });

/**
 * The transfer_windows tool. With association / country / dealId: that
 * association's status from the domain engine, with every claim. Without:
 * open, opening (60 days) and closing (30 days) among the associations that
 * matter. Every answer carries the rule for Golda and the disclaimer line.
 */
async function transferWindowsAnswer(db, input = {}, now = new Date()) {
  const fw = require('./fifa-windows.js');
  const { DISCLAIMER } = require('./regulations.js');
  const today = israelDate(now);
  const category = WINDOW_CATEGORIES.includes(input.category) ? input.category : 'men';
  const associations = await fw.loadWindows(db);
  const rule = 'Numbers and dates only from this result, with the source and the day each was read. FIFA\'s dates are those each association entered in FIFA\'s system (TMS); FIFA takes no responsibility for them. Where sources disagree, say both and which date the countdown uses. An unofficial date is said to be unofficial. Not on record means not known: never fill it from memory or the web. Neutral wording; end with the disclaimer line in the language of the conversation.';
  const base = { today, category, page: fw.FIFA_PAGE, rule, disclaimer: DISCLAIMER };
  let q = { association: input.association, country: input.country };
  if (input.dealId) {
    const d = await db.collection('deals').doc(String(input.dealId)).get();
    if (!d.exists) return { ...base, error: 'deal not found' };
    const deal = d.data();
    const club = deal.clubId ? await db.collection('clubs').doc(String(deal.clubId)).get() : null;
    const country = club && club.exists ? club.data().country : '';
    if (!country) return { ...base, deal: { id: d.id, club: deal.clubName || '' }, state: 'unknown', note: 'The deal\'s club has no country on record, so its association is not known. Ask which country.' };
    q = { country };
  }
  if (q.association || q.country) {
    const s = periodStatus(associations, { ...q, category, today });
    const a = associationFor(associations, q);
    const e = s.effective;
    return {
      ...base, association: a ? { code: a.code, name: a.name } : null, state: s.state,
      opens: e ? e.opens : '', closes: e ? e.closes : '', closesAt: e ? e.closesAt : '', closesAtFrom: e ? e.closesAtFrom : '',
      shownFrom: e && e.used ? e.used.source : '', daysLeft: s.daysLeft, daysToOpen: s.daysToOpen, countdown: s.countdown, urgency: s.urgency,
      conflict: e ? e.conflict : false, resolved: e ? !!e.resolved : false,
      claims: e ? currentClaims(e.claims).map(claimOut) : [],
      previous: s.previous ? { opens: s.previous.effective.opens, closes: s.previous.effective.closes } : null,
      season: a ? (a.seasons && a.seasons[category]) || a.season || null : null,
      sources: s.sources, notes: s.notes, assumptions: s.assumptions,
    };
  }
  const { rows, meta } = await loadWindowRows(db);
  const st = windowStatus(now, rows, meta);
  return { ...base, ...st, note: 'Men\'s windows of Israel, the main leagues and the associations of open deals and represented players. Ask with association or country for another one, or category for women or amateur.' };
}

module.exports = { WINDOWS, windowStatus, windowMarks, buildWindowMessage, TRANSFER_TOOL_DEF, SOURCE, loadWindowRows, windowRowsForDay, forgetDayCache, checklistDealsOf, DAY_CACHE, transferWindowsAnswer, rowsOf, CORE };
