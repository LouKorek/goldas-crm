// Visual answers: when a question is about a span of time with several items
// or a list of several rows, Golda answers with a branded picture as well as
// her words. Two kinds, drawn on the server like the Instagram graphic
// (lib/golda-graphic.js): resvg (WebAssembly) renders an SVG, jpeg-js saves
// it, Heebo sets Hebrew and body text, Bebas Neue the times and tall Latin
// capitals, in the app's colours (deep green, card green, gold). No model draws
// anything and nothing is fetched from outside.
//
//   schedule  a week board (Sunday to Saturday, Israel time, today marked, the
//             days before it faded, a free day said so) or, for any other
//             range, an agenda of the days that have something. Games come
//             from `matches` and trainings from `trainings` expanded by their
//             weekly rule (expandTrainings), the same data and the same rules
//             as the Calendar screen and check_schedule. The tool reads them
//             itself; Golda only says whose and when. One player, a few, a
//             club, or the whole agency.
//   table     a title, 2 to 6 columns and up to 30 rows that Golda passes,
//             copied from tool results she already read ("whose contract ends
//             in 2027", "X against Y").
//   update    (not a tool kind) one of Golda's proactive updates, parsed by
//             lib/wa-outbox.js parseUpdate: its title, its sections and their
//             bullets, timed rows with the time in its own column. Always ONE
//             picture: normal sizes, then compact ones, then the last items
//             give way to "and N more in the full text". It is the header of
//             golda_board, the template outside WhatsApp's 24-hour window.
//
// Sizes: 1080 wide, as tall as the content, at most 2200 a picture (about a
// phone screen, so the words stay readable). A busy range is cut between days into
// two or three pictures, a day longer than a picture is continued on the next
// one, and past two pictures the items go one line each; nothing is clipped:
// a text too long for its place shrinks, then ends with "…". The picture comes
// in the writer's language when it is one of Golda's 25 (lib/golda-langs.js:
// day and month names through Intl, the other words written there), else in
// English. Hebrew, Arabic and Persian read right to left (the day column on the
// right); the others left to right. Numbers and dates keep their own direction
// inside a right-to-left line (lineRuns of lib/golda-graphic.js). A long word
// in a table cell (German, Greek) breaks with a hyphen, and Chinese or
// Japanese anywhere, rather than being cut.
//
// The picture goes into the answer's files and only to the writer: the worker
// sends it as an image before her text on WhatsApp, and the app chat shows it
// on her answer, like the Instagram graphic (lib/golda-worker.js).
const { addDays, daysBetween, weekday, israelDate, expandTrainings, playerName, AGE_GROUPS } = require('@goldas/domain');
const { resvgModule, siteAsset, roughMeasure, noEmoji } = require('./youtube-thumb.js');
const { shapeLine, fitLine, drawLine, deepOf, COLORS: C, MAX_BYTES } = require('./golda-graphic.js');
const { fontKit, missingError, hasRtl, spaceable } = require('./golda-fonts.js');
const langs = require('./golda-langs.js');

const W = 1080;
const MAX_H = 2200;              // about a phone screen; a taller picture is shown so small the words cannot be read
const MAX_PAGES = 3;             // an answer carries at most three files
const MAX_DAYS = 31;
const TABLE_MAX_ROWS = 30;
const TABLE_ROWS_PER_PAGE = 15;
const TABLE_MAX_COLS = 6;
const PAD = 56;
const HEAD_H = 296;
const FOOT_H = 128;
const KINDS = ['schedule', 'table'];

const clean = (s, n = 200) => noEmoji(String(s ?? '')).replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const live = (rows) => (rows || []).filter((r) => r && !r.deletedAt);
const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const hhmm = (t) => (/^\d{1,2}:\d{2}$/.test(String(t || '').trim()) ? String(t).trim().padStart(5, '0') : '');

const WORDS = {
  he: {
    days: ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'],
    months: ['בינואר', 'בפברואר', 'במרץ', 'באפריל', 'במאי', 'ביוני', 'ביולי', 'באוגוסט', 'בספטמבר', 'באוקטובר', 'בנובמבר', 'בדצמבר'],
    game: 'משחק', training: 'אימון', today: 'היום', free: 'יום פנוי', cont: 'המשך',
    week: 'לוח שבועי', agenda: 'לוח זמנים', agency: 'כל הסוכנות', players: (n) => `${n} שחקנים`,
    vs: 'נגד', home: 'בית', away: 'חוץ', more: (n) => `ועוד ${n}`,
    count: (g, t) => [g ? (g === 1 ? 'משחק אחד' : `${g} משחקים`) : '', t ? (t === 1 ? 'אימון אחד' : `${t} אימונים`) : ''].filter(Boolean).join('  ·  ') || 'אין משחקים ואימונים',
    rows: (n) => (n === 1 ? 'שורה אחת' : `${n} שורות`), asOf: (d) => `נכון ל-${d}`,
  },
  en: {
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    game: 'GAME', training: 'TRAINING', today: 'TODAY', free: 'Free day', cont: 'cont.',
    week: 'WEEKLY BOARD', agenda: 'SCHEDULE', agency: 'The agency', players: (n) => `${n} players`,
    vs: 'vs', home: 'home', away: 'away', more: (n) => `+${n}`,
    count: (g, t) => [g ? `${g} game${g === 1 ? '' : 's'}` : '', t ? `${t} training${t === 1 ? '' : 's'}` : ''].filter(Boolean).join('  ·  ') || 'Nothing on',
    rows: (n) => `${n} row${n === 1 ? '' : 's'}`, asOf: (d) => `as of ${d}`,
  },
};
WORDS.he.vsOf = (o) => `נגד ${o}`;
WORDS.en.vsOf = (o) => `vs ${o}`;
WORDS.he.trainingTitle = 'אימון';
WORDS.en.trainingTitle = 'Training';
const _words = {};
/** The board's words in a language (he and en above, the other 23 from lib/golda-langs.js); English for any other. */
function wordsOf(lang) {
  const L = langs.langOf(lang, 'en');
  if (WORDS[L]) return WORDS[L];
  if (_words[L]) return _words[L];
  const x = langs.wordsOf(L);
  const n = (forms) => (k) => langs.plural(L, k, forms);
  return (_words[L] = {
    days: langs.dayNames(L), game: x.game, training: x.training, today: x.today, free: x.free, cont: x.cont,
    week: x.week, agenda: x.agenda, agency: x.agency, players: n(x.players), vsOf: (o) => langs.fill(x.vs, { o }), home: x.home, away: x.away,
    more: (k) => langs.fill(x.more, { n: k }), trainingTitle: x.trainingTitle,
    count: (g, t) => [g ? n(x.games)(g) : '', t ? n(x.trainings)(t) : ''].filter(Boolean).join('  ·  ') || x.nothing,
    rows: n(x.rows), asOf: (d) => langs.fill(x.asOf, { d }),
  });
}
/** The day of a date as the board's date column shows it: "6.12", and in the language's own order otherwise ("12/6", "12. 6."). */
const dmOf = (d, lang) => (WORDS[lang] || !langs.LANGS.includes(lang) ? `${+d.slice(8, 10)}.${+d.slice(5, 7)}` : langs.tidy(new Intl.DateTimeFormat(langs.localeOf(lang), { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))));
const dm = (d) => `${+d.slice(8, 10)}.${+d.slice(5, 7)}`;
const dmy = (d) => `${dm(d)}.${d.slice(0, 4)}`;
/** "as of" a date: D.M.YYYY in Hebrew and English, the language's long date otherwise. */
const asOfDate = (d, lang) => (WORDS[lang] || !langs.LANGS.includes(lang) ? dmy(d) : langs.dateLong(d, lang));
const isRtl = (lang) => langs.isRtl(lang);

// ── dates ───────────────────────────────────────────────────────────────────

/** The Sunday-to-Saturday week holding `date` (+ `offset` weeks): { from, to }. */
function weekOf(date, offset = 0) {
  const from = addDays(date, -weekday(date) + 7 * offset);
  return { from, to: addDays(from, 6) };
}
const isWeek = (from, to) => weekday(from) === 0 && daysBetween(from, to) === 6;

/** "6–12 בדצמבר 2026" / "29 בנובמבר – 5 בדצמבר 2026" / "6–12 Dec 2026". */
function rangeText(from, to, lang) {
  if (!WORDS[lang] && langs.LANGS.includes(lang)) return langs.dateRange(from, to, lang);
  const w = wordsOf(lang);
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  if (from === to) return `${d1} ${w.months[m1 - 1]} ${y1}`;
  if (y1 === y2 && m1 === m2) return `${d1}–${d2} ${w.months[m1 - 1]} ${y1}`;
  if (y1 === y2) return `${d1} ${w.months[m1 - 1]} – ${d2} ${w.months[m2 - 1]} ${y1}`;
  return `${d1} ${w.months[m1 - 1]} ${y1} – ${d2} ${w.months[m2 - 1]} ${y2}`;
}

// ── the schedule's data ─────────────────────────────────────────────────────

/** Up to three names, then "and N more". */
const namesText = (names, w) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} ${w.more(names.length - 3)}` : names.join(', '));

/** Does a team name (as the fixtures write it) belong to the club? Loose, both ways. */
const sameClub = (team, club) => { const a = norm(team), b = norm(club); return !!(a && b && (a.includes(b) || b.includes(a))); };

/**
 * The games and trainings of a range, from plain rows: [{ date, time, kind:
 * 'game'|'training', title, sub, names }], sorted by day and time (a game with
 * no time yet comes last on its day). Cancelled trainings are left out; a
 * moved one shows on its new day.
 *   playerIds  only these players (their names show on an item only when more than one was asked for)
 *   club       only this club: its games, and the games and trainings of our players there
 *   neither    the whole agency, every linked player named
 */
function scheduleItems({ matches = [], trainings = [], players = [] } = {}, { from, to, playerIds = [], club = '', what = 'all', lang = 'he' } = {}) {
  const w = wordsOf(lang);
  const people = live(players);
  const byId = new Map(people.map((p) => [p.id, p]));
  const ids = [...new Set((playerIds || []).filter(Boolean))];
  const clubIds = club ? people.filter((p) => sameClub(p.currentClub, club) || sameClub(p.loanFrom, club)).map((p) => p.id) : [];
  const scope = ids.length ? new Set(ids) : club ? new Set(clubIds) : null;
  const mine = (r) => !scope || (Array.isArray(r.linkedPlayers) && r.linkedPlayers.some((id) => scope.has(id)));
  const shown = (linked = []) => {
    if (ids.length === 1) return [];
    const list = (linked || []).filter((id) => byId.has(id) && (!scope || scope.has(id)));
    return list.map((id) => clean(playerName(byId.get(id)), 60)).filter(Boolean);
  };
  const out = [];
  if (what !== 'trainings') {
    for (const m of live(matches)) {
      if (!validDate(m.date) || m.date < from || m.date > to) continue;
      if (!(mine(m) || (club && !ids.length && (sameClub(m.homeTeam, club) || sameClub(m.awayTeam, club))))) continue;
      const home = clean(m.homeTeam, 60), away = clean(m.awayTeam, 60);
      // "vs <the other team>" when one side is the club of a player it is about; otherwise both teams.
      const clubs = club && !ids.length ? [club] : (m.linkedPlayers || []).filter((id) => byId.has(id) && (!scope || scope.has(id))).map((id) => byId.get(id).currentClub).filter(Boolean);
      const ours = clubs.some((c) => sameClub(home, c)) ? 'home' : clubs.some((c) => sameClub(away, c)) ? 'away' : null;
      const title = ours && home && away ? w.vsOf(ours === 'home' ? away : home) : [home, away].filter(Boolean).join(' – ') || w.game;
      const details = [ours ? w[ours] : '', namesText(shown(m.linkedPlayers), w), clean(m.stadiumName, 60)].filter(Boolean);
      out.push({ date: m.date, time: hhmm(m.time), kind: 'game', title, details, sub: details.join(' · '), names: shown(m.linkedPlayers) });
    }
  }
  if (what !== 'games') {
    const list = live(trainings).filter(mine);
    const byTr = new Map(list.map((t) => [t.id, t]));
    for (const o of expandTrainings(list, from, to)) {
      if (o.cancelled) continue;
      const tr = byTr.get(o.trainingId) || {};
      const g = AGE_GROUPS.find((x) => x.id === tr.ageGroup);
      const title = clean(tr.title, 80) || w.trainingTitle;
      const details = [g ? g[lang === 'he' ? 'he' : 'en'] : '', namesText(shown(tr.linkedPlayers), w), clean(tr.place, 60)].filter(Boolean);
      out.push({ date: o.date, time: hhmm(o.time || tr.time), kind: 'training', title, details, sub: details.join(' · '), names: shown(tr.linkedPlayers) });
    }
  }
  return out.sort((a, b) => `${a.date}${a.time || '99:99'}`.localeCompare(`${b.date}${b.time || '99:99'}`));
}

// ── drawing helpers ─────────────────────────────────────────────────────────

/**
 * A line that fits maxWidth: the wanted size, shrunk down to `min`, and below
 * that cut with "…" (the mark is put at the end of the last run, so a cut
 * English name in a Hebrew line ends in it on its own right side).
 */
function fitText(text, { size, min = Math.round(size * 0.7), maxWidth, role = 'body', weight = 700, spacing = 0, measure, hasDisplay = true, base = null }) {
  const opts = { role, weight, spacing, measure, hasDisplay, base };
  const t = String(text ?? '');
  const fit = fitLine(t, size, maxWidth, opts);
  if (fit.size >= min && fit.width <= maxWidth) return fit;
  const at = (s) => shapeLine(s, { ...opts, size: min });
  if (at(t).width <= maxWidth) return at(t);
  const chars = [...t];
  // The kept text ends on a letter: no space, comma or dash before the mark.
  const head = (n) => chars.slice(0, n).join('').replace(/[\s,;:·•\-–—/(]+$/u, '');
  const withMark = (n) => {
    const line = at(head(n) || chars[0]);
    const mark = shapeLine('…', { ...opts, size: min }).runs[0];
    const runs = [...line.runs];
    let last = runs.length - 1;
    while (last > 0 && runs[last].dir === 'S') last--;
    const ends = runs[last];
    const ell = { ...mark, dir: 'N', family: ends ? ends.family : mark.family, weight: ends ? ends.weight : mark.weight };
    // In reading order the mark follows a run of the line's own direction and comes before one of the other.
    const sameDir = !ends || ends.dir === (line.base === 'R' ? 'R' : 'L') || ends.dir === 'N';
    runs.splice(sameDir ? last + 1 : last, 0, ell);
    return { ...line, runs, width: line.width + ell.width, cut: true };
  };
  let lo = 1, hi = chars.length - 1, n = 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (withMark(mid).width <= maxWidth) { n = mid; lo = mid + 1; } else hi = mid - 1;
  }
  // Rather at the end of a word, when that keeps most of what fits ("Gavin Karam, E…" → "Gavin Karam…").
  const space = chars.slice(0, n + 1).join('').lastIndexOf(' ');
  return withMark(space > n * 0.55 ? space : n);
}

/**
 * Pieces of one line joined by " · " (a place, who), each kept whole in its
 * own direction, so an English name never swaps places with the Hebrew piece
 * next to it. Shrinks to `min`, then the last piece that does not fit is cut
 * with "…" and the ones after it are left out.
 */
function fitParts(parts, { size, min = Math.round(size * 0.7), maxWidth, sep = '  ·  ', ...o }) {
  const list = (parts || []).map((x) => String(x ?? '').trim()).filter(Boolean);
  if (list.length <= 1) return fitText(list[0] || '', { size, min, maxWidth, ...o });
  const base = hasRtl(list.join(' ')) ? 'R' : 'L';
  const opts = { role: o.role || 'body', weight: o.weight ?? 700, spacing: 0, measure: o.measure, hasDisplay: o.hasDisplay ?? true };
  // A piece of the other direction keeps its own order inside: its runs go in reversed.
  const runsOf = (line) => ((line.base === 'R') === (base === 'R') ? line.runs : [...line.runs].reverse());
  const join = (lines, sz) => {
    const sepRuns = shapeLine(sep, { ...opts, size: sz }).runs;
    const runs = [];
    lines.forEach((l, i) => { if (i) runs.push(...sepRuns); runs.push(...runsOf(l)); });
    return { text: lines.map((l) => l.text).join(sep), base, runs, size: sz, spacing: 0, width: runs.reduce((a, r) => a + r.width, 0) };
  };
  const at = (sz) => join(list.map((t) => shapeLine(t, { ...opts, size: sz })), sz);
  const whole = at(size);
  if (whole.width <= maxWidth) return whole;
  const sz = Math.max(min, Math.floor(size * (maxWidth / whole.width) * 0.995));
  const shrunk = at(sz);
  if (shrunk.width <= maxWidth) return shrunk;
  // At the smallest size: whole pieces while they fit, then the next one cut.
  const sepW = shapeLine(sep, { ...opts, size: min }).runs.reduce((a, r) => a + r.width, 0);
  const kept = [];
  let used = 0;
  for (const t of list) {
    const l = shapeLine(t, { ...opts, size: min });
    const add = (kept.length ? sepW : 0) + l.width;
    if (used + add <= maxWidth) { kept.push(l); used += add; continue; }
    const left = maxWidth - used - (kept.length ? sepW : 0);
    if (left > min * 3) kept.push(fitText(t, { size: min, min, maxWidth: left, ...opts }));
    break;
  }
  return kept.length ? join(kept, min) : fitText(list[0], { size: min, min, maxWidth, ...opts });
}

const capOf = (line) => Math.round(line.size * (line.runs.some((r) => r.family === 'Bebas Neue') ? 0.72 : 0.74));

/**
 * The page's own direction: everything is laid out from the start edge
 * (right for Hebrew) and turned into x here.
 */
function placer(rtl) {
  const leftOf = (s, width) => (rtl ? W - s - width : s);
  return {
    leftOf,
    /** A line whose start edge is at s. */
    start: (line, s, y, fill, opacity = 1) => drawLine(line, { cx: leftOf(s, line.width) + line.width / 2, y, fill, opacity }),
    /** A line whose end edge is at e. */
    end: (line, e, y, fill, opacity = 1) => drawLine(line, { cx: leftOf(e - line.width, line.width) + line.width / 2, y, fill, opacity }),
    /** A line centred between s and s + width. */
    mid: (line, s, width, y, fill, opacity = 1) => drawLine(line, { cx: leftOf(s, width) + width / 2, y, fill, opacity }),
    rect: (s, y, width, height, attrs) => `<rect x="${leftOf(s, width).toFixed(1)}" y="${Math.round(y)}" width="${width.toFixed(1)}" height="${Math.round(height)}" ${attrs}/>`,
  };
}

/** The parts every picture shares: the background, the header, the footer and the frame. */
function chrome({ height, lang, kicker, title, subtitle, footStart, footEnd, measure, hasDisplay, hasMark }) {
  const rtl = isRtl(lang);
  const P = placer(rtl);
  const textW = W - 2 * PAD - (hasMark ? 130 : 0);
  const k = fitText(kicker, { size: 30, min: 22, maxWidth: textW, weight: 700, spacing: spaceable(kicker) ? 4 : 0, measure, hasDisplay });
  const t = fitText(title, { size: 68, min: 40, maxWidth: textW, role: 'display', weight: 700, measure, hasDisplay });
  const s = fitText(subtitle, { size: 32, min: 22, maxWidth: textW, weight: 400, measure, hasDisplay });
  const under = [
    `<defs><radialGradient id="light" gradientUnits="userSpaceOnUse" cx="${W / 2}" cy="0" r="1150"><stop offset="0" stop-color="#1c6b4f"/><stop offset="0.5" stop-color="${C.green}"/><stop offset="1" stop-color="${C.card}"/></radialGradient></defs>`,
    `<rect width="${W}" height="${height}" fill="${C.card}"/>`,
    `<rect width="${W}" height="${Math.min(height, 1400)}" fill="url(#light)"/>`,
  ];
  const over = [];
  over.push(P.start(k, PAD, 104, C.gold));
  over.push(P.start(t, PAD, 104 + 26 + capOf(t), C.white));
  // A subtitle in a script that hangs below the line (Arabic, Devanagari,
  // Ethiopic) rises by half of what the title's depth pushed it down, and the
  // gold rule keeps clear of its descenders; other scripts are as they were.
  const lift = deepOf(s) ? Math.round(deepOf(t) / 2) : 0;
  over.push(P.start(s, PAD, 104 + 26 + capOf(t) + 54 + deepOf(t) - lift, C.soft, 0.9));
  over.push(P.rect(PAD, HEAD_H - 34 + deepOf(s), 120, 6, `rx="3" fill="${C.gold}"`));
  // Footer: what is on it at the start, the agency at the end.
  const fy = height - 62;
  over.push(P.rect(PAD, height - FOOT_H + 18, W - 2 * PAD, 1.5, `fill="${C.gold}" fill-opacity="0.35"`));
  const fe = fitText(footEnd, { size: 34, min: 24, maxWidth: 360, role: 'display', weight: 700, spacing: 3, measure, hasDisplay });
  const fs = fitText(footStart, { size: 28, min: 20, maxWidth: W - 2 * PAD - fe.width - 40, weight: 400, measure, hasDisplay });
  over.push(P.start(fs, PAD, fy, C.soft, 0.9));
  over.push(P.end(fe, W - PAD, fy, C.gold, 0.95));
  over.push(`<rect x="22" y="22" width="${W - 44}" height="${height - 44}" rx="18" fill="none" stroke="${C.gold}" stroke-opacity="0.45" stroke-width="2.5"/>`);
  // The mark sits at the end of the header (left in Hebrew), level with the title.
  const markAt = hasMark ? { x: P.leftOf(W - PAD - 104, 104), y: 70, size: 104 } : null;
  return { under, over, markAt };
}

// ── the schedule's layout ───────────────────────────────────────────────────

const DAY_W = 170;               // the day column
const GAP = 22;
const TIME_W = 136;
const ITEM_H = 112, ITEM_H_COMPACT = 64;
const DAY_MIN = 116, DAY_TODAY_MIN = 160, DAY_FREE = 96;
const BLOCK_PAD = 14, BLOCK_GAP = 12;

/**
 * The day blocks of a range: the week board has all seven days (a free day is
 * a short row), an agenda only the days that have something.
 */
function dayBlocks(items, { from, to, board }) {
  const by = new Map();
  for (const it of items) { if (!by.has(it.date)) by.set(it.date, []); by.get(it.date).push(it); }
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (board || by.has(d)) days.push({ date: d, items: by.get(d) || [] });
  return days;
}

const blockHeight = (n, { today, compact }) => (n ? Math.max(today ? DAY_TODAY_MIN : DAY_MIN, n * (compact ? ITEM_H_COMPACT : ITEM_H) + 2 * BLOCK_PAD) : (today ? DAY_TODAY_MIN : DAY_FREE));

/**
 * Cut the blocks into pictures. A block never splits between pictures unless
 * it is taller than a whole picture; then it goes on in a block marked "cont."
 * The pictures are kept about the same height. Returns [[block]].
 */
function paginate(days, { today, compact }) {
  const room = MAX_H - HEAD_H - FOOT_H - 24;
  const perBlock = Math.floor((room - 2 * BLOCK_PAD) / (compact ? ITEM_H_COMPACT : ITEM_H));
  // A day too long for one picture becomes pieces.
  const blocks = [];
  for (const d of days) {
    if (!d.items.length) { blocks.push({ ...d, part: 0 }); continue; }
    for (let i = 0, part = 0; i < d.items.length; i += perBlock, part++) blocks.push({ date: d.date, items: d.items.slice(i, i + perBlock), part });
  }
  const h = (b) => blockHeight(b.items.length, { today: b.date === today, compact }) + BLOCK_GAP;
  const total = blocks.reduce((a, b) => a + h(b), 0);
  const fill = (cap) => {
    const pages = [[]];
    let used = 0;
    for (const b of blocks) {
      if (used + h(b) > cap && pages[pages.length - 1].length) { pages.push([]); used = 0; }
      pages[pages.length - 1].push(b); used += h(b);
    }
    return pages;
  };
  // The smallest height that still needs no more pictures than the content does: pictures of about the same height.
  const least = Math.max(1, Math.ceil(total / room));
  for (let cap = Math.ceil(total / least); cap < room; cap += 16) {
    const pages = fill(cap);
    if (pages.length <= least) return pages;
  }
  return fill(room);
}

/**
 * Everything of a schedule, as pages of SVG pieces (no fonts or images
 * needed: `measure` gives text widths). Returns { pages: [{ height, under,
 * over, markAt }], compact, counts }. Throws when it does not fit in MAX_PAGES.
 */
function layoutSchedule({ items, from, to, today, lang = 'he', who = '', measure = roughMeasure, hasDisplay = true, hasMark = true, compact: forceCompact = null }) {
  const w = wordsOf(lang);
  const rtl = isRtl(lang);
  const P = placer(rtl);
  const board = isWeek(from, to);
  const days = dayBlocks(items, { from, to, board });
  if (!days.length) days.push({ date: null, items: [] });
  let compact = forceCompact === true;
  let pages = paginate(days, { today, compact });
  if (forceCompact === null && pages.length > 2) { compact = true; pages = paginate(days, { today, compact }); }
  if (pages.length > MAX_PAGES) throw new Error(`too many items (${items.length}) for ${MAX_PAGES} pictures: narrow the range or the players, or answer in text`);
  const counts = { games: items.filter((i) => i.kind === 'game').length, trainings: items.filter((i) => i.kind === 'training').length };
  const itemH = compact ? ITEM_H_COMPACT : ITEM_H;
  const ia0 = PAD + DAY_W + GAP;              // where the items start
  const iaW = W - PAD - ia0;
  const textS = ia0 + TIME_W + 16;
  const textW = W - PAD - textS;
  const fit = (t, size, min, maxWidth, o = {}) => fitText(t, { size, min, maxWidth, measure, hasDisplay, ...o });

  const out = pages.map((blocks, pi) => {
    const parts = [];
    let y = HEAD_H;
    for (const b of blocks) {
      const isToday = b.date && b.date === today;
      const past = b.date && today && b.date < today;
      const hgt = blockHeight(b.items.length, { today: isToday, compact });
      const op = past ? 0.55 : 1;
      if (isToday) parts.push(P.rect(PAD - 18, y - 2, W - 2 * PAD + 36, hgt + 4, `rx="18" fill="#1c6b4f" fill-opacity="0.32" stroke="${C.gold}" stroke-opacity="0.85" stroke-width="2.5"`));
      // The day: its name, its date, "today", "cont." for the rest of a long day.
      if (b.date) {
        const name = fit(`${w.days[weekday(b.date)]}${b.part ? ` (${w.cont})` : ''}`, 32, 22, DAY_W, { weight: 700 });
        const date = fit(dmOf(b.date, lang), 46, 30, DAY_W, { role: 'display', weight: 700 });
        let ly = y + BLOCK_PAD + capOf(name) + 4;
        parts.push(P.start(name, PAD, ly, isToday ? C.gold : C.white, op));
        ly += 12 + capOf(date);
        parts.push(P.start(date, PAD, ly, isToday ? C.white : C.gold, op));
        if (isToday) {
          const tag = fit(w.today, 22, 18, DAY_W - 28, { weight: 700, spacing: rtl ? 0 : 2 });
          parts.push(P.rect(PAD, ly + 14, tag.width + 28, 34, `rx="17" fill="${C.gold}"`));
          parts.push(P.start(tag, PAD + 14, ly + 14 + 17 + capOf(tag) / 2, C.card));
        }
      }
      if (!b.items.length) {
        const free = fit(w.free, 28, 22, iaW, { weight: 400 });
        parts.push(P.start(free, ia0, y + Math.round(hgt / 2) + Math.round(capOf(free) / 2), C.soft, 0.45));
      }
      b.items.forEach((it, i) => {
        const top = y + BLOCK_PAD + i * itemH;
        const game = it.kind === 'game';
        if (i) parts.push(P.rect(ia0, top, iaW, 1.5, `fill="${C.white}" fill-opacity="0.1"`));
        const time = fit(it.time || '--:--', compact ? 42 : 52, 30, TIME_W - 14, { role: 'display', weight: 700 });
        if (compact) {
          // One line: a bar in the item's colour, the time, then what and who.
          parts.push(P.rect(ia0, top + 14, 6, itemH - 28, `rx="3" fill="${game ? C.gold : '#4fae85'}"`));
          parts.push(P.start(time, ia0 + 18, top + Math.round(itemH / 2) + Math.round(capOf(time) / 2), game ? C.gold : C.white, op));
          const line = fitParts([it.title, ...(it.details || [])], { size: 29, min: 22, maxWidth: textW, weight: 700, measure, hasDisplay });
          parts.push(P.start(line, textS, top + Math.round(itemH / 2) + Math.round(capOf(line) / 2), C.white, op));
          return;
        }
        parts.push(P.start(time, ia0, top + 16 + capOf(time), game ? C.gold : C.white, op));
        // The kind, as a small pill under the time: gold for a game, green for a training.
        const pill = fit(game ? w.game : w.training, 22, 12, TIME_W - 16, { weight: 700, spacing: rtl ? 0 : 1 });
        const pw = pill.width + 28, py = top + 16 + capOf(time) + 14;
        parts.push(P.rect(ia0, py, pw, 34, game ? `rx="17" fill="${C.gold}" fill-opacity="${op}"` : `rx="17" fill="#1c6b4f" fill-opacity="${0.9 * op}" stroke="#4fae85" stroke-opacity="${op}" stroke-width="1.5"`));
        parts.push(P.start(pill, ia0 + 14, py + 17 + Math.round(capOf(pill) / 2), game ? C.card : '#d8efe3', op));
        const title = fit(it.title, 38, 26, textW, { weight: 700 });
        const tY = top + (it.sub ? 18 : 30) + capOf(title);
        parts.push(P.start(title, textS, tY, C.white, op));
        if (it.sub) {
          const sub = fitParts(it.details || [it.sub], { size: 28, min: 21, maxWidth: textW, weight: 400, measure, hasDisplay });
          parts.push(P.start(sub, textS, tY + 22 + capOf(sub), C.soft, 0.88 * op));
        }
      });
      y += hgt + BLOCK_GAP;
    }
    const height = Math.max(y - BLOCK_GAP + 24 + FOOT_H, 900);
    const count = w.count(counts.games, counts.trainings);
    const head = chrome({
      height, lang, measure, hasDisplay, hasMark,
      kicker: `${board ? w.week : w.agenda}${pages.length > 1 ? `  ${pi + 1}/${pages.length}` : ''}`,
      title: who || w.agency,
      subtitle: rangeText(from, to, lang),
      footStart: count, footEnd: 'GOLD A&S',
    });
    return { height, under: head.under, over: [...parts, ...head.over], markAt: head.markAt };
  });
  return { pages: out, compact, counts, board };
}

// ── the table's layout ──────────────────────────────────────────────────────

const ROW_H = 78, ROW_H2 = 112, ROW_H3 = 150, HEAD_ROW_H = 70, CELL_PAD = 18;

/**
 * A table cell as one line, or two broken on a word when one line would have
 * to shrink below 26 or be cut. Only the second line is ever cut with "…".
 */
function cellLines(text, { maxWidth, weight, measure = roughMeasure, hasDisplay = true, wrap = true }) {
  const one = fitText(text, { size: 32, min: 22, maxWidth, weight, measure, hasDisplay });
  if (!wrap || (!one.cut && one.size >= 26)) return [one];
  const words = String(text).split(' ');
  const opts = { size: 28, weight, measure, hasDisplay };
  const flow = () => flowLines(String(text), { maxWidth, weight, measure, hasDisplay }) || [one];
  if (words.length < 2) return flow();
  const w = (from, to) => shapeLine(words.slice(from, to).join(' '), opts).width;
  // Where to break: after a score ("ניצחון 2-1 | על Hapoel"), never right after a
  // small joining word ("על", "מול", "vs"), else where the two lines are most even.
  let best = null;
  for (let k = 1; k < words.length; k++) {
    const a = w(0, k), b = w(k);
    if (a > maxWidth) break;
    let cost = Math.abs(a - b) + (b > maxWidth ? 10000 : 0);
    if (/^\d{1,2}\u200F?[-–:]\u200F?\d{1,2}$/.test(words[k - 1])) cost -= 5000;
    if (JOIN.test(words[k - 1])) cost += 5000;
    if (!best || cost < best.cost) best = { k, cost };
  }
  if (!best) return flow();
  const first = shapeLine(words.slice(0, best.k).join(' '), opts);
  const second = fitText(words.slice(best.k).join(' '), { size: 28, min: 22, maxWidth, weight, measure, hasDisplay });
  // Two lines that hold it all; a word too long for a line goes to flowLines (three lines, words broken).
  if (first.width > maxWidth || second.cut) return flow();
  return [first, second];
}
const JOIN = /^(על|מול|נגד|עם|של|ב|ל|מ|vs|to|with|at|of|the|and|ו|ضد|على|مع|أمام|مقابل|با|contre|contra|ante|gegen|contro|tegen|cu|против|проти|εναντίον|protiv|proti|z|de|la|le|der|die|das|und|et|y|e)$/iu;

/**
 * A cell in up to three lines, filled word by word. A word longer than a line
 * ("Mönchengladbachfußballspieler", "Ποδοσφαιρικός" in a narrow column)
 * breaks inside, with a hyphen where the script writes spaces between words;
 * Chinese and Japanese break between any two characters. Only the third line
 * is ever cut with "…". null when nothing can be broken (a right-to-left word
 * keeps whole: it shrinks or is cut).
 */
const UNSPACED = /[\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;
function flowLines(text, { maxWidth, weight, measure, hasDisplay }) {
  const opts = { size: 28, weight, measure, hasDisplay };
  const fits = (t) => shapeLine(t, opts).width <= maxWidth;
  // The pieces a line is made of: words, and the parts of a word too long for a line.
  const tokens = [];
  for (const word of text.split(' ').filter(Boolean)) {
    if (fits(word) || hasRtl(word) || shapeLine(word, { ...opts, size: 22 }).width <= maxWidth) { tokens.push(word); continue; }   // a word that fits a little smaller only shrinks
    const chars = [...word];
    const cjk = UNSPACED.test(word);
    let rest = chars;
    while (rest.length && !fits(rest.join(''))) {
      const head = (k) => { const a = rest.slice(0, k).join(''); return cjk || /[-‐]$/.test(a) ? a : `${a}-`; };
      let k = 0;
      for (let i = 2; i < rest.length - 1; i++) {
        if (/\p{M}/u.test(rest[i])) continue;      // never part a letter from its mark
        if (fits(head(i))) k = i; else break;
      }
      if (!k) break;
      tokens.push({ t: head(k), glue: true });
      rest = rest.slice(k);
    }
    if (rest.length) tokens.push(rest.join(''));
  }
  if (tokens.length < 2) return null;
  // Fill: a word part (glue) joins the next piece with no space.
  const lines = [];
  const glue = new Set();   // lines that end inside a word
  let cur = '';
  let glued = false;
  for (const tk of tokens) {
    const t = typeof tk === 'string' ? tk : tk.t;
    const next = cur ? (glued ? cur + t : `${cur} ${t}`) : t;
    if (!cur || fits(next)) cur = next;
    else { lines.push(cur); cur = t; }
    glued = typeof tk !== 'string';
    if (glued) { lines.push(cur); glue.add(lines.length - 1); cur = ''; glued = false; }
  }
  if (cur) lines.push(cur);
  // A joining word ("vs", "gegen") never ends a line when the next can take it.
  for (let i = 0; i < lines.length - 1; i++) {
    const ws = lines[i].split(' ');
    if (ws.length > 1 && JOIN.test(ws[ws.length - 1]) && fits(`${ws[ws.length - 1]} ${lines[i + 1]}`)) {
      lines[i + 1] = `${ws.pop()} ${lines[i + 1]}`;
      lines[i] = ws.join(' ');
    }
  }
  const kept = lines.slice(0, 3);
  // More than three: the rest goes on the third line (a broken word joined again), which then shrinks or is cut.
  if (lines.length > 3) {
    let third = lines[2];
    for (let i = 3; i < lines.length; i++) third = glue.has(i - 1) ? `${third.replace(/-$/, '')}${lines[i]}` : `${third} ${lines[i]}`;
    kept[2] = third;
  }
  return kept.map((t) => fitText(t, { size: 28, min: 22, maxWidth, weight, measure, hasDisplay }));
}
const NUMERIC = /^[\d\s.,:/\-+%₪$€()]+$/;

/** A table from Golda's values, checked: { title, subtitle, columns, rows, note }. */
// A score with no word saying whose it is ("נגד Hapoel 2-1") leaves the reader
// guessing who won; a result in a table always says win, loss or draw.
const SCORE_IN_TEXT = /(^|[^\d.:/-])(\d{1,2} ?[-–] ?\d{1,2}|\d{1,2} ?: ?\d)(?![\d.:/-])/;
// The words of a result, of a game and of a result column, in all 25 languages (lib/golda-langs.js).
const { RESULT_WORD, GAME_WORD, RESULT_COLUMN } = langs;
const bareResult = (v, column = '') => SCORE_IN_TEXT.test(v) && !RESULT_WORD.test(v) && (GAME_WORD.test(v) || RESULT_COLUMN.test(column));

function tableSpec(input = {}) {
  const title = clean(input.title, 80);
  if (!title) throw new Error('a table needs a title');
  const columns = (Array.isArray(input.columns) ? input.columns : []).map((c) => clean(c, 40));
  if (columns.length < 2 || columns.length > TABLE_MAX_COLS) throw new Error(`a table has 2 to ${TABLE_MAX_COLS} columns`);
  const rows = (Array.isArray(input.rows) ? input.rows : []).map((r) => (Array.isArray(r) ? r : [r]).slice(0, columns.length).map((v) => clean(v, 80)));
  if (!rows.length) throw new Error('a table needs at least one row');
  if (rows.length > TABLE_MAX_ROWS) throw new Error(`at most ${TABLE_MAX_ROWS} rows; answer the rest in text or split the question`);
  for (const r of rows) while (r.length < columns.length) r.push('');
  rows.forEach((r, i) => r.forEach((v, c) => {
    if (bareResult(v, columns[c])) throw new Error(`row ${i + 1}: a game result must say who won, our side's goals first and the opponent named: "ניצחון 2-1 על …" / "הפסד 1-2 ל…" / "תיקו 1-1 מול …" (English: "Won 2-1 vs …"; other languages the same way in their words, e.g. "Победа 2-1, соперник: …", "فوز 2-1 على …"); if you do not know which number is whose, leave the score out or ask`);
  }));
  return { title, subtitle: clean(input.subtitle, 100), columns, rows, note: clean(input.note, 100) };
}

/**
 * Column widths for the table's width: a narrow column gets what it needs, the
 * wide ones share the rest (what does not fit then shrinks, then is cut).
 */
function columnWidths(natural, avail) {
  const sum = natural.reduce((a, b) => a + b, 0);
  if (sum <= avail) return natural.map((n) => n + ((avail - sum) * n) / sum);
  const out = new Array(natural.length);
  let left = avail;
  const order = natural.map((n, i) => [n, i]).sort((a, b) => a[0] - b[0]);
  order.forEach(([n, i], k) => { const share = left / (order.length - k); out[i] = Math.min(n, share); left -= out[i]; });
  return out;
}

function layoutTable({ spec, today = '', lang = 'he', measure = roughMeasure, hasDisplay = true, hasMark = true }) {
  const w = wordsOf(lang);
  const rtl = isRtl(lang);
  const P = placer(rtl);
  const { columns, rows } = spec;
  const avail = W - 2 * PAD;
  const numeric = columns.map((_, c) => rows.every((r) => !r[c] || NUMERIC.test(r[c])) && rows.some((r) => r[c]));
  const natural = columns.map((h, c) => Math.max(
    shapeLine(h, { size: 26, weight: 700, measure, hasDisplay }).width,
    ...rows.map((r) => shapeLine(r[c] || '—', { size: 32, weight: c === 0 ? 700 : 400, measure, hasDisplay }).width),
  ) + 2 * CELL_PAD);
  const widths = columnWidths(natural.map((n) => Math.max(n, 110)), avail);
  const starts = widths.map((_, i) => PAD + widths.slice(0, i).reduce((a, b) => a + b, 0));
  // Each cell as one line, or two when it does not fit whole (a long club or a
  // result with the opponent's full name): broken on a word, never cut short
  // while two lines can hold it. A row with a two-line cell is taller.
  const cells = rows.map((r) => r.map((v, c) => cellLines(v || '—', {
    maxWidth: widths[c] - 2 * CELL_PAD, weight: c === 0 ? 700 : 400, measure, hasDisplay, wrap: !numeric[c] && !!v,
  })));
  const rowH = cells.map((r) => { const n = Math.max(...r.map((l) => l.length)); return n > 2 ? ROW_H3 : n > 1 ? ROW_H2 : ROW_H; });
  const room = MAX_H - HEAD_H - HEAD_ROW_H - 6 - 34 - FOOT_H;
  const pages = [];
  for (let i = 0; i < rows.length;) {
    let j = i, h = 0;
    while (j < rows.length && j - i < TABLE_ROWS_PER_PAGE && (j === i || h + rowH[j] <= room)) h += rowH[j++];
    pages.push({ list: rows.slice(i, j), from: i });
    i = j;
  }
  const out = pages.map(({ list, from }, pi) => {
    const parts = [];
    let y = HEAD_H;
    parts.push(P.rect(PAD, y, avail, HEAD_ROW_H, `rx="12" fill="${C.gold}" fill-opacity="0.16"`));
    columns.forEach((h, c) => {
      const line = fitText(h, { size: 26, min: 18, maxWidth: widths[c] - 2 * CELL_PAD, weight: 700, measure, hasDisplay });
      const by = y + HEAD_ROW_H / 2 + capOf(line) / 2;
      if (numeric[c]) parts.push(P.mid(line, starts[c], widths[c], by, C.gold));
      else parts.push(P.start(line, starts[c] + CELL_PAD, by, C.gold));
    });
    y += HEAD_ROW_H + 6;
    list.forEach((r, ri) => {
      const h = rowH[from + ri];
      if (ri % 2 === 1) parts.push(P.rect(PAD, y, avail, h, `rx="10" fill="${C.white}" fill-opacity="0.045"`));
      else if (ri) parts.push(P.rect(PAD + 12, y, avail - 24, 1.5, `fill="${C.white}" fill-opacity="0.08"`));
      r.forEach((v, c) => {
        const lines = cells[from + ri][c];
        const fill = v ? (c === 0 ? C.white : '#e8efe9') : C.soft;
        const op = v ? 1 : 0.45;
        const gap = 38;   // between the baselines of a two-line cell
        lines.forEach((line, k) => {
          const by = y + h / 2 + capOf(line) / 2 + (k - (lines.length - 1) / 2) * gap;
          if (numeric[c]) parts.push(P.mid(line, starts[c], widths[c], by, fill, op));
          else parts.push(P.start(line, starts[c] + CELL_PAD, by, fill, op));
        });
      });
      y += h;
    });
    const height = Math.max(y + 34 + FOOT_H, 900);
    const head = chrome({
      height, lang, measure, hasDisplay, hasMark,
      kicker: `GOLD A&S${pages.length > 1 ? `  ${pi + 1}/${pages.length}` : ''}`,
      title: spec.title,
      subtitle: spec.subtitle || (today ? w.asOf(asOfDate(today, lang)) : ''),
      footStart: spec.note || w.rows(rows.length), footEnd: 'GOLD A&S',
    });
    return { height, under: head.under, over: [...parts, ...head.over], markAt: head.markAt };
  });
  return { pages: out, widths, numeric };
}


// ── an update's layout (the golda_board template) ──────────────────────────

/**
 * Words of an update picture: he and en, and a neutral heading for the other
 * languages (the template itself is Hebrew).
 */
const UPDATE_WORDS = {
  he: { kicker: 'עדכון מגולדה', foot: (n) => (n === 1 ? 'נושא אחד' : `${n} נושאים`), more: (n) => (n === 1 ? 'ועוד פריט אחד בפירוט המלא' : `ועוד ${n} פריטים בפירוט המלא`), day: (d) => `יום ${d}` },
  en: { kicker: 'UPDATE FROM GOLDA', foot: (n) => `${n} topic${n === 1 ? '' : 's'}`, more: (n) => `${n} more in the full text`, day: (d) => d },
};
const updateWords = (lang) => UPDATE_WORDS[lang] || { ...UPDATE_WORDS.en, kicker: 'GOLDA', more: (n) => wordsOf(lang).more(n), foot: () => 'Golda' };
// Sizes: the normal ones, and smaller ones (two lines an item) for a long update.
const UPD = {
  normal: { head: 32, itemHead: 34, text: 31, note: 28, gap: 44, lines: 3, time: 46, timeW: 132, row: 68, pad: 16, secGap: 30 },
  compact: { head: 28, itemHead: 30, text: 27, note: 25, gap: 37, lines: 2, time: 40, timeW: 116, row: 54, pad: 11, secGap: 22 },
};
const DOT = 30;   // room for the gold dot before an item

/**
 * Words into lines of at most maxWidth, at most maxLines; what does not fit
 * goes on the last line, which shrinks, then ends with "…". Each line keeps
 * the direction of the whole text (a line of English names inside a Hebrew
 * item still lists them right to left, as lineRuns reads them).
 */
function wrapText(text, { size, weight = 400, maxWidth, maxLines = 3, measure, hasDisplay = true }) {
  const t = clean(text, 600);
  const base = hasRtl(t) ? 'R' : 'L';
  const opts = { size, weight, measure, hasDisplay, base };
  const words = t.split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const next = cur ? `${cur} ${words[i]}` : words[i];
    if (!cur || shapeLine(next, opts).width <= maxWidth) { cur = next; continue; }
    if (lines.length === maxLines - 1) { cur = `${cur} ${words.slice(i).join(' ')}`; break; }
    lines.push(cur);
    cur = words[i];
  }
  if (cur) lines.push(cur);
  return lines.map((l) => fitText(l, { size, min: Math.round(size * 0.84), maxWidth, weight, measure, hasDisplay, base }));
}

/**
 * The whole of an update (lib/wa-outbox.js parseUpdate: a title, sections of
 * items and notes) on ONE picture, for the header of the golda_board
 * template: a section's heading in gold, a timed item as a row with its time
 * (like the agenda), "head: the rest" as a bold head with the rest under it,
 * any other item as wrapped text, notes in a softer colour. Too long for one
 * picture at the normal sizes → the smaller ones; still too long → the last
 * items give way to "ועוד N פריטים בפירוט המלא" (the full text follows the
 * template's button). Returns { pages: [one page], compact, dropped }.
 */
function layoutUpdate({ update, today = '', lang = 'he', measure = roughMeasure, hasDisplay = true, hasMark = true }) {
  const rtl = isRtl(lang);
  const P = placer(rtl);
  const uw = updateWords(lang);
  const sections = (update && update.sections) || [];
  const fullW = W - 2 * PAD;
  const fit = (t, size, min, maxWidth, o = {}) => fitText(t, { size, min, maxWidth, measure, hasDisplay, ...o });

  // Blocks in reading order; each can say its height and draw itself at y for a set of sizes.
  const blocks = [];
  sections.forEach((sec, si) => {
    if (sec.head) blocks.push({ kind: 'head', text: sec.head, first: si === 0, section: si });
    for (const it of sec.items || []) blocks.push({ kind: it.time ? 'time' : it.head ? 'headTail' : 'item', it, section: si });
    (sec.notes || []).forEach((n, k) => blocks.push({ kind: 'note', text: n, section: si, gapBefore: k === 0 && (sec.items || []).length > 0 }));
  });
  // What the footer counts: each item, and the timed rows of a section as one (a day's schedule is one thing).
  const countable = blocks.filter((b) => b.kind === 'headTail' || b.kind === 'item').length + new Set(blocks.filter((b) => b.kind === 'time').map((b) => b.section)).size;

  const build = (b, m) => {
    if (b.kind === 'head') {
      const line = fit(b.text, m.head, 22, fullW, { weight: 700 });
      const top = b.first ? 6 : m.secGap;
      return { h: top + capOf(line) + 22, draw: (y) => [
        P.start(line, PAD, y + top + capOf(line), C.gold),
        P.rect(PAD, y + top + capOf(line) + 12, fullW, 1.5, `fill="${C.gold}" fill-opacity="0.3"`),
      ] };
    }
    if (b.kind === 'time') {
      const time = fit(b.it.time.padStart(5, '0'), m.time, 30, m.timeW - 12, { role: 'display', weight: 700 });
      const game = b.it.kind === 'game';
      const text = fit(b.it.rest, m.text + 1, Math.round(m.text * 0.8), fullW - m.timeW - 16, { weight: 700 });
      return { h: m.row, draw: (y) => [
        P.start(time, PAD, y + Math.round(m.row / 2) + Math.round(capOf(time) / 2), game ? C.gold : C.goldLight || C.gold),
        P.start(text, PAD + m.timeW + 16, y + Math.round(m.row / 2) + Math.round(capOf(text) / 2), C.white),
        P.rect(PAD, y + m.row - 1, fullW, 1, `fill="${C.white}" fill-opacity="0.08"`),
      ] };
    }
    if (b.kind === 'headTail') {
      const head = fit(b.it.head, m.itemHead, Math.round(m.itemHead * 0.75), fullW - DOT, { weight: 700 });
      const tail = wrapText(b.it.tail, { size: m.text, weight: 400, maxWidth: fullW - DOT, maxLines: m.lines, measure, hasDisplay });
      const h = m.pad + capOf(head) + tail.length * m.gap + m.pad + 4;
      return { h, draw: (y) => {
        const out = [];
        const hy = y + m.pad + capOf(head);
        out.push(P.rect(PAD + 4, hy - capOf(head) / 2 - 6, 12, 12, `rx="6" fill="${C.gold}"`));
        out.push(P.start(head, PAD + DOT, hy, C.white));
        tail.forEach((l, i) => out.push(P.start(l, PAD + DOT, hy + (i + 1) * m.gap, C.soft, 0.92)));
        return out;
      } };
    }
    if (b.kind === 'item') {
      const lines = wrapText(b.it.text, { size: m.text + 1, weight: 400, maxWidth: fullW - DOT, maxLines: m.lines, measure, hasDisplay });
      const first = capOf(lines[0]);
      const h = m.pad + first + (lines.length - 1) * m.gap + m.pad + 6;
      return { h, draw: (y) => {
        const out = [P.rect(PAD + 4, y + m.pad + first / 2 - 6, 12, 12, `rx="6" fill="${C.gold}"`)];
        lines.forEach((l, i) => out.push(P.start(l, PAD + DOT, y + m.pad + first + i * m.gap, C.white)));
        return out;
      } };
    }
    // A note: the softer colour, the full width.
    const lines = wrapText(b.text, { size: m.note, weight: 400, maxWidth: fullW, maxLines: m.lines + 1, measure, hasDisplay });
    const first = capOf(lines[0]);
    const top = m.pad + (b.gapBefore ? Math.round(m.secGap / 2) : 0);
    const h = top + first + (lines.length - 1) * (m.gap - 4) + m.pad;
    return { h, draw: (y) => lines.map((l, i) => P.start(l, PAD, y + top + first + i * (m.gap - 4), C.soft, 0.85)) };
  };

  const room = MAX_H - HEAD_H - FOOT_H - 24;
  const attempt = (m, keep) => {
    const shown = blocks.slice(0, keep);
    // A heading never stands last with nothing under it.
    while (shown.length && shown[shown.length - 1].kind === 'head') shown.pop();
    const built = shown.map((b) => build(b, m));
    const dropped = blocks.slice(shown.length).filter((b) => b.kind !== 'head' && b.kind !== 'note').length;
    let more = null;
    if (dropped) {
      const line = fit(uw.more(dropped), m.note + 2, 20, fullW, { weight: 700 });
      more = { h: m.secGap + capOf(line) + 10, draw: (y) => [P.start(line, PAD, y + m.secGap + capOf(line), C.gold, 0.95)] };
    }
    const total = built.reduce((a, x) => a + x.h, 0) + (more ? more.h : 0);
    return { built, more, total, dropped };
  };
  let mode = 'normal';
  let got = attempt(UPD.normal, blocks.length);
  if (got.total > room) { mode = 'compact'; got = attempt(UPD.compact, blocks.length); }
  for (let keep = blocks.length - 1; got.total > room && keep > 0; keep--) got = attempt(UPD.compact, keep);

  const parts = [];
  let y = HEAD_H - 6;
  for (const x of got.built) { parts.push(...x.draw(y)); y += x.h; }
  if (got.more) { parts.push(...got.more.draw(y)); y += got.more.h; }
  const height = Math.min(MAX_H, Math.max(y + 24 + FOOT_H, 900));
  const w = wordsOf(lang);
  const head = chrome({
    height, lang, measure, hasDisplay, hasMark,
    kicker: uw.kicker,
    title: clean(update && update.title, 120) || uw.kicker,
    subtitle: today ? `${uw.day(w.days[weekday(today)])} · ${rangeText(today, today, lang)}` : '',
    footStart: uw.foot(countable), footEnd: 'GOLD A&S',
  });
  return { pages: [{ height, under: head.under, over: [...parts, ...head.over], markAt: head.markAt }], compact: mode === 'compact', dropped: got.dropped };
}

// ── rendering ───────────────────────────────────────────────────────────────

const dataHref = (bytes, type) => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

function pageSvg(page, mark) {
  const p = [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${page.height}" viewBox="0 0 ${W} ${page.height}">`];
  p.push(...page.under);
  p.push(...page.over);
  if (mark && page.markAt) p.push(`<image x="${page.markAt.x}" y="${page.markAt.y}" width="${page.markAt.size}" height="${page.markAt.size}" preserveAspectRatio="xMidYMid meet" xlink:href="${dataHref(mark, 'image/png')}"/>`);
  p.push('</svg>');
  return p.join('');
}

/**
 * Draw a visual answer → { images: [{ bytes (JPG), width, height }], layout, ms }.
 *   kind schedule: { items, from, to, today, who }
 *   kind table:    { spec, today }
 *   kind update:   { update, today }  (not one of the tool's kinds: the
 *                  golda_board template's picture, lib/wa-outbox.js)
 */
async function renderVisual({ kind, lang = 'he', quality = 88, fetchImpl = fetch, env = process.env, ...data }) {
  const t0 = Date.now();
  if (!KINDS.includes(kind) && kind !== 'update') throw new Error(`kind must be ${KINDS.join(' or ')}`);
  const { kit, mark, common } = await drawKit({ lang, fetchImpl, env });
  const layout = kind === 'schedule' ? layoutSchedule({ ...data, ...common }) : kind === 'update' ? layoutUpdate({ ...data, ...common }) : layoutTable({ ...data, ...common });
  const images = await renderPages(layout.pages, { lang, quality, kit, mark });
  return { images, layout, ms: Date.now() - t0 };
}

/**
 * What a page is measured and drawn with, in `lang`: the font kit, the brand
 * mark (null when the site does not serve it) and `common`, the options every
 * layout takes ({ lang, measure, hasDisplay, hasMark }). Another picture that
 * shares the frame (lib/golda-chart.js) lays its pages out with `common`, on
 * chrome() and placer(), then draws them with renderPages.
 */
async function drawKit({ lang = 'he', fetchImpl = fetch, env = process.env } = {}) {
  const { Resvg } = await resvgModule();
  const kit = await fontKit({ lang, fetchImpl, env, Resvg });
  const mark = await siteAsset('brand-mark.png', { fetchImpl, env }).catch(() => null);
  return { kit, mark, common: { lang, measure: kit.measure, hasDisplay: kit.display, hasMark: !!mark } };
}

/**
 * Laid-out pages ({ height, under, over, markAt }, as chrome() starts them) →
 * [{ bytes (JPG under MAX_BYTES), type, width, height }]. Pass the kit and
 * mark the pages were measured with (drawKit); without them they are loaded
 * here for `lang`. A letter no font has fails here, before anything is drawn.
 */
async function renderPages(pages, { lang = 'he', quality = 88, kit, mark, fetchImpl = fetch, env = process.env } = {}) {
  const { Resvg } = await resvgModule();
  if (!kit) ({ kit, mark } = await drawKit({ lang, fetchImpl, env }));
  if (kit.missing.size) throw missingError(kit.missing);
  const jpeg = require('jpeg-js');
  return pages.map((page) => {
    const svg = pageSvg(page, mark);
    const img = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: kit.fontsFor(svg) }).render();
    let q = quality, out;
    do {
      out = jpeg.encode({ data: Buffer.from(img.pixels), width: img.width, height: img.height }, q).data;
      q -= 8;
    } while (out.length > MAX_BYTES && q > 40);
    return { bytes: Buffer.from(out), type: 'image/jpeg', width: img.width, height: img.height };
  });
}

// ── the tool ────────────────────────────────────────────────────────────────

const VISUAL_TOOL_DEF = {
  name: 'visual',
  description: 'Draw a branded picture (Gold A&S colours, 1080 wide; Hebrew, Arabic and Persian right to left) and send it to the writer with your answer; nobody else gets it. ' +
    'kind schedule: games and trainings read here from the CRM (matches and trainings, the same data as the Calendar), for players (playerIds), a club (club) or the whole agency (neither). ' +
    'week this (default) or next draws a week board, Sunday to Saturday with today marked; from and until (YYYY-MM-DD, at most 31 days) draws an agenda of the days that have something (a Sunday-Saturday span is a week board). what games or trainings for only one of them. A busy range comes as two or three pictures; nothing in the range → no picture, answer in text. ' +
    'kind table: title, columns (2 to 6) and rows (at most 30, 15 a picture) that you pass, every value copied exactly from tool results you read in this conversation (never invented, estimated or rounded); dates as D.M.YYYY, money and numbers as digits; a game result says who won, our side’s goals first ("ניצחון 2-1 על …", "הפסד 1-2 ל…", "תיקו 1-1 מול …"), never a bare "2-1"; subtitle and note optional (note: where the data is from). ' +
    'lang: the language the writer wrote in, when it is one of the enum (he, en, ar, ru, uk, fr, es, pt, de, it, nl, ro, tr, el, am, pl, cs, sr, hr, hu, fa, hi, zh, ja, ko); any other language → en. Table titles, columns and cells in that language too, names as they are. Your text with it: one short line on what the picture shows, then the key facts in a few short lines, so the message stands without the picture.',
  input_schema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: KINDS },
      lang: { type: 'string', enum: langs.LANGS },
      playerIds: { type: 'array', items: { type: 'string' }, description: 'schedule: only these players (ids from search/list); at most 12' },
      club: { type: 'string', description: 'schedule: only this club (its games, and our players there)' },
      week: { type: 'string', enum: ['this', 'next'], description: 'schedule: a week board' },
      from: { type: 'string', description: 'schedule: first day, YYYY-MM-DD' },
      until: { type: 'string', description: 'schedule: last day, YYYY-MM-DD' },
      what: { type: 'string', enum: ['all', 'games', 'trainings'] },
      title: { type: 'string', description: 'table: the heading; schedule: optional, replaces whose schedule it is' },
      subtitle: { type: 'string', description: 'table: one short line under the heading' },
      columns: { type: 'array', items: { type: 'string' }, description: 'table: the column names, in reading order' },
      rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'table: the rows, each a list of cells in the order of columns' },
      note: { type: 'string', description: 'table: a short line at the bottom, e.g. where the data is from' },
    },
    required: ['kind'], additionalProperties: false,
  },
};

/**
 * The rule in Golda's prompt: when a picture helps, and when it does not.
 * She decides by herself; "no pictures" from a writer wins, and lasts when he
 * says it as a standing preference (her memory, personal).
 */
function visualSection(channel = 'whatsapp') {
  return `- Pictures (visual), your own call, no need to be asked. When the answer is about a span of time with several items (this week's trainings, the next games, a player's week, the agency's weekend, "מה יש לנו השבוע") → visual kind=schedule with the players (playerIds), the club, or neither for the whole agency, and the range (week this/next, or from and until). When it is a list or a comparison of several rows ("למי נגמר החוזה ב-2027", "תשווי בין X ל-Y") → first read the data with your tools, then visual kind=table with exactly those values. The picture goes to the writer right before your text, so your text is one short line on what it shows plus the key facts in two to four short lines (the next game, what stands out), enough to make sense in a notification and without the picture; never repeat every row. A single fact ("מתי המשחק הבא של X?", one date, one number) stays text only, and so does an answer of two or three short lines. "בלי תמונות" / "רק טקסט" / "no pictures" → text only; said as a standing preference ("מעכשיו", "אף פעם", "תמיד") also save it with remember (shared=false), and while a memory says the writer wants no pictures you never call visual for them unless they ask for one. Asked for a picture ("תשלחי כתמונה", "תעשי לי טבלה") → make it. lang = the writer's language when it is one of the 25 the tool takes, English for any other. The picture goes only to the writer, never to anyone else.${channel === 'app' ? ' In this app chat it shows as an attachment on your answer.' : ''}`;
}

/** The range a schedule call asks for: { from, to } (Israel dates), checked. */
function rangeOf(input, today) {
  // The tool takes `until` (a key named `to` reads like a recipient, and Golda's tools take none).
  if (input.from || input.until) {
    const from = String(input.from || input.until), to = String(input.until || input.from);
    if (!validDate(from) || !validDate(to)) throw new Error('from and until are dates YYYY-MM-DD');
    if (to < from) throw new Error('until is before from');
    if (daysBetween(from, to) + 1 > MAX_DAYS) throw new Error(`at most ${MAX_DAYS} days in one picture`);
    return { from, to };
  }
  return weekOf(today, input.week === 'next' ? 1 : 0);
}

/** A short text of a schedule, for Golda's words: [{ day, items: ["17:30 אימון · …"] }]. */
function scheduleFacts(items, lang) {
  const w = wordsOf(lang);
  const days = [];
  for (const it of items) {
    const label = `${w.days[weekday(it.date)]} ${dmOf(it.date, lang)}`;
    if (!days.length || days[days.length - 1].date !== it.date) days.push({ date: it.date, day: label, items: [] });
    days[days.length - 1].items.push([it.time || '--:--', it.kind === 'game' ? w.game : w.training, it.title, it.sub].filter(Boolean).join(' · '));
  }
  return days;
}

/**
 * visualTools({ db, state, now, render })
 *   state  wa-agent's per-answer state: the pictures go into state.outFiles.
 * Reading only, open to every role, like list and overview.
 */
function visualTools({ db, state = { outFiles: [] }, now = () => new Date(), render = renderVisual }) {
  async function visual(input = {}) {
    const kind = input.kind;
    if (!KINDS.includes(kind)) throw new Error(`kind must be ${KINDS.join(' or ')}`);
    const lang = langs.LANGS.includes(input.lang) ? input.lang : 'he';
    const today = israelDate(now());
    const room = 3 - (state.outFiles || []).length;
    if (room <= 0) throw new Error('this answer already carries three files; answer in text');
    const push = (images, name) => images.forEach((img, i) => state.outFiles.push({
      buffer: img.bytes, filename: `${name}${images.length > 1 ? `-${i + 1}` : ''}.jpg`, mimeType: 'image/jpeg', graphic: true, visual: true,
    }));

    if (kind === 'table') {
      const spec = tableSpec(input);
      const pagesNeeded = Math.ceil(spec.rows.length / TABLE_ROWS_PER_PAGE);
      if (pagesNeeded > room) throw new Error(`room for ${room} picture(s) only in this answer`);
      const r = await render({ kind, lang, spec, today });
      push(r.images, 'table');
      return { made: true, kind, pictures: r.images.length, title: spec.title, rows: spec.rows.length, columns: spec.columns,
        note: 'The picture goes out right before your text. Your text: one short line on what it shows, then the key rows in a few short lines.' };
    }

    const { from, to } = rangeOf(input, today);
    const ids = [...new Set((Array.isArray(input.playerIds) ? input.playerIds : []).map(String).filter(Boolean))];
    if (ids.length > 12) throw new Error('at most 12 players in one picture');
    const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const [players, matches, trainings] = await Promise.all([
      db.collection('players').get().then(rows),
      db.collection('matches').where('date', '>=', from).get().then(rows),
      db.collection('trainings').get().then(rows),
    ]);
    const known = new Map(live(players).map((p) => [p.id, p]));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length) throw new Error(`no player with id ${missing.join(', ')}; find them with search first`);
    const club = clean(input.club, 60);
    const items = scheduleItems({ matches, trainings, players }, { from, to, playerIds: ids, club, what: ['games', 'trainings'].includes(input.what) ? input.what : 'all', lang });
    const names = ids.map((id) => clean(playerName(known.get(id)), 60));
    const who = clean(input.title, 60) || (names.length === 1 ? names[0] : names.length && names.length <= 3 ? names.join(' · ') : names.length ? wordsOf(lang).players(names.length) : club || '');
    const base = { kind, range: { from, to }, who: who || wordsOf(lang).agency, players: names };
    if (!items.length) {
      return { made: false, ...base, items: 0, note: 'Nothing in this range: no picture. Say so in one line (and offer the next week or a wider range).' };
    }
    const r = await render({ kind, lang, items, from, to, today, who });
    if (r.images.length > room) throw new Error(`it needs ${r.images.length} pictures and this answer has room for ${room}; answer in text or narrow the range`);
    push(r.images, `schedule-${from}`);
    const counts = r.layout?.counts || { games: items.filter((i) => i.kind === 'game').length, trainings: items.filter((i) => i.kind === 'training').length };
    return {
      made: true, ...base, pictures: r.images.length, layout: r.layout?.board ? 'week board' : 'agenda', games: counts.games, trainings: counts.trainings,
      days: scheduleFacts(items, lang).slice(0, 31),
      note: 'The picture goes out right before your text. Your text: one short line on what it shows, then the key facts (the next game, anything unusual) in two to four short lines. Never list every item again.',
    };
  }
  return { visual };
}

module.exports = {
  renderVisual, layoutSchedule, layoutTable, layoutUpdate, wrapText, scheduleItems, scheduleFacts, tableSpec, columnWidths, fitText, fitParts, weekOf, rangeOf, rangeText, paginate, dayBlocks,
  visualTools, visualSection, cellLines, VISUAL_TOOL_DEF, KINDS, MAX_H, MAX_PAGES, TABLE_MAX_ROWS, TABLE_ROWS_PER_PAGE, W,
  // The frame, shared with the charts (lib/golda-chart.js): the page's sizes, its parts and how it is drawn.
  chrome, placer, pageSvg, renderPages, drawKit, PAD, HEAD_H, FOOT_H,
};
