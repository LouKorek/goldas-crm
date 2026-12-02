// The player CV and the monthly report in the 23 languages beyond Hebrew and
// English (lib/golda-langs.js): the same sheets as the app's
// (apps/web/src/lib/playerCv.js, monthlyReport.js), on the same stationery,
// built here because jsPDF's embedded fonts hold only Latin and Hebrew.
//
// Each page is laid out as an SVG with the picture fonts (lib/golda-fonts.js:
// Noto for Cyrillic, Greek, Arabic, Ethiopic, Devanagari and CJK, HarfBuzz
// shaping for Hindi), the text set by the same line code as Golda's pictures
// (lib/golda-graphic.js shapeLine: mixed scripts, right to left for Arabic and
// Persian, our goals first in a score), drawn by resvg at print resolution
// and put in a PDF of its own (pdfOfPages below): one JPEG per page, the
// title in the file's properties, and the video and Transfermarkt buttons as
// real links. Nothing is cut: a long word wraps, and what does not fit the
// page goes on to the next, which carries a slim masthead. Every page has the
// agency line, its number and the day it was made in the footer.
//
// The facts are the same as the app's sheets, and only those: names, clubs,
// positions and countries print as they are stored.
const { resvgModule, noEmoji } = require('./youtube-thumb.js');
const { shapeLine, fitBlock, drawLine, rtlScores } = require('./golda-graphic.js');
const { fontKit, missingError, spaceable } = require('./golda-fonts.js');
const langs = require('./golda-langs.js');

const PW = 595.28, PH = 841.89;          // A4 in points
const M = 48, CW = PW - M * 2;
const SCALE = 2.5;                       // 180 dpi
const FOOT_TOP = PH - 56;                // the footer band starts here
const BOTTOM = PH - 80;                  // nothing of the body goes below this
const C = {
  dark: '#122E21', crest: '#061E14', gold: '#C9A84C', goldDark: '#8E6A24', ink: '#14171A',
  muted: '#8A8A8A', rule: '#E2DDCE', navy: '#1A3049', red: '#C02A2A', white: '#FFFFFF',
};
const FOOT_WORD = { R: 'Right', L: 'Left', B: 'Both', Right: 'Right', Left: 'Left', Both: 'Both' };
const UNSPACED = /[぀-ヿ㐀-鿿豈-﫿＀-￯]/;
const NO_LINE_START = /^[、。，．・：；！？）」』】〕%,.;:!?)]$/;

const clean = (s) => noEmoji(String(s ?? '')).replace(/[ \t]+/g, ' ').trim();
const n0 = (v) => Math.max(0, Number(v) || 0);

/** Age in whole years on `today` ('YYYY-MM-DD'), or null. */
function ageOf(dob, today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob || ''));
  const t = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(today || ''));
  if (!m || !t) return null;
  let age = Number(t[1]) - Number(m[1]);
  if (Number(t[2]) < Number(m[2]) || (t[2] === m[2] && Number(t[3]) < Number(m[3]))) age--;
  return age >= 0 && age < 100 ? age : null;
}

/**
 * A PNG or JPEG given as a data: URL: { w, h, href } with the href naming
 * the type its bytes really are (the site's logo.png is a JPEG), or null.
 */
function imageSize(dataUrl) {
  const m = /^data:image\/[a-z]+;base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const b = Buffer.from(m[1], 'base64');
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504E47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), href: `data:image/png;base64,${m[1]}` };
  if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xFF) return null;
    const marker = b[i + 1], len = b.readUInt16BE(i + 2);
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
      return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5), href: `data:image/jpeg;base64,${m[1]}` };
    }
    i += 2 + len;
  }
  return null;
}

// ── the sheet: pages of SVG, laid out from the reading start ─────────────────

class Sheet {
  constructor({ lang, kit, name, today }) {
    this.lang = lang;
    this.kit = kit;
    this.rtl = langs.isRtl(lang);
    this.L = langs.docWordsOf(lang);
    this.name = name;
    this.today = today;
    this.pages = [];
    this.y = 0;
  }

  // A page x measured from the reading start (the left edge, or the right one in Arabic and Persian).
  X(x) { return this.rtl ? PW - x : x; }

  get page() { return this.target || this.pages[this.pages.length - 1]; }

  add(svg) { this.page.parts.push(svg); }

  upper(s) { return String(s).toLocaleUpperCase(this.lang); }

  shape(text, { size, weight = 400, spacing = 0 }) {
    return shapeLine(String(text), { size, weight, spacing, measure: this.kit.measure, hasDisplay: false });
  }

  /** The largest size ≤ wanted (and ≥ min) at which the text fits. */
  fit(text, wanted, maxWidth, opts = {}, min = wanted * 0.6) {
    let line = this.shape(text, { ...opts, size: wanted });
    if (line.width <= maxWidth) return line;
    const size = Math.max(min, Math.floor(wanted * (maxWidth / line.width) * 100) / 100);
    line = this.shape(text, { ...opts, size });
    return line;
  }

  /** A shaped line placed with its reading start at x (from the reading start), baseline y. */
  put(line, x, y, fill, opacity = 1) {
    const cx = this.rtl ? PW - x - line.width / 2 : x + line.width / 2;
    this.add(drawLine(line, { cx, y, fill, opacity }));
  }

  /** A shaped line placed with its reading end at x (from the reading start). */
  putEnd(line, x, y, fill) { this.put(line, x - line.width, y, fill); }

  centre(line, cx, y, fill) { this.add(drawLine(line, { cx, y, fill })); }

  /** A rectangle given from the reading start. */
  box(x, y, w, h, fill, rx = 0) {
    const px = this.rtl ? PW - x - w : x;
    this.add(`<rect x="${px.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}"${rx ? ` rx="${rx}"` : ''} fill="${fill}"/>`);
    return px;
  }

  rule(y, colour = C.rule, width = 0.6, x1 = M, x2 = PW - M) {
    this.add(`<line x1="${x1}" y1="${y.toFixed(2)}" x2="${x2}" y2="${y.toFixed(2)}" stroke="${colour}" stroke-width="${width}"/>`);
  }

  link(px, y, w, h, url) { if (url) this.page.links.push({ x: px, y, w, h, url }); }

  /** A text broken into lines no wider than maxWidth; a word too long for a line breaks inside, with a hyphen. */
  wrap(text, maxWidth, opts) {
    const tokens = [];
    for (const word of String(text).split(' ').filter(Boolean)) {
      if (UNSPACED.test(word)) {
        // Chinese and Japanese break between any two characters.
        const chars = [...word];
        chars.forEach((ch, i) => tokens.push({ t: ch, glue: i > 0 }));
        continue;
      }
      if (this.shape(word, opts).width <= maxWidth) { tokens.push({ t: word }); continue; }
      let rest = [...word];
      let first = true;
      while (rest.length && this.shape(rest.join(''), opts).width > maxWidth) {
        let k = 0;
        for (let i = 2; i < rest.length - 1; i++) {
          if (/\p{M}/u.test(rest[i])) continue;
          const head = rest.slice(0, i).join('');
          if (this.shape(spaceable(head) ? `${head}-` : head, opts).width <= maxWidth) k = i; else break;
        }
        if (!k) break;
        const head = rest.slice(0, k).join('');
        tokens.push({ t: spaceable(head) ? `${head}-` : head, glue: !first, hard: true });
        first = false;
        rest = rest.slice(k);
      }
      if (rest.length) tokens.push({ t: rest.join(''), glue: !first });
    }
    const lines = [];
    let cur = '';
    for (const tk of tokens) {
      const next = cur ? (tk.glue ? cur + tk.t : `${cur} ${tk.t}`) : tk.t;
      if (!cur || this.shape(next, opts).width <= maxWidth || NO_LINE_START.test(tk.t)) cur = next;
      else { lines.push(cur); cur = tk.t; }
      if (tk.hard) { lines.push(cur); cur = ''; }
    }
    if (cur) lines.push(cur);
    return lines.map((t) => this.shape(t, opts));
  }

  // ── pages ──

  /** A new page; after the first, a slim masthead with the agency and the player. */
  newPage() {
    this.pages.push({ parts: [], links: [] });
    if (this.pages.length === 1) { this.y = 0; return; }
    this.add(`<rect x="0" y="0" width="${PW}" height="46" fill="${C.dark}"/><rect x="0" y="46" width="${PW}" height="2" fill="${C.gold}"/>`);
    const agency = this.fit(this.upper(`Gold A&S  ·  ${this.L.agency}`), 7.6, CW / 2 - 8, { weight: 700, spacing: 1.15 });
    this.put(agency, M, 28, C.gold);
    const who = this.fit(clean(this.name), 11, CW / 2 - 8, { weight: 700 });
    this.putEnd(who, PW - M, 28, C.white);
    this.y = 84;
  }

  /** Room for h more points on this page, or a new one. */
  need(h) { if (this.y + h > BOTTOM) this.newPage(); }

  /** A gold section heading; returns the baseline of the first line under it. */
  section(text, y = this.y) {
    this.label(text, M, y);
    this.rule(y + 6, C.gold, 1.2);
    return y + 26;
  }

  label(text, x, y, colour = C.goldDark, size = 7.6, maxWidth = CW) {
    const line = this.fit(this.upper(text), size, maxWidth, { weight: 700, spacing: 1.15 });
    this.put(line, x, y, colour);
    return line;
  }

  /** Paragraph lines from the reading start at x, flowing onto new pages; returns the y under them. */
  paragraph(lines, x, step, colour = C.ink, { before } = {}) {
    for (const line of lines) {
      if (this.y + step > BOTTOM) this.newPage();
      if (before) before(this.y);
      this.put(line, x, this.y, colour);
      this.y += step;
    }
    return this.y;
  }

  /** The footer on every page: the agency line at the reading start, the page and the day at the end. */
  footers() {
    const L = this.L;
    const n = this.pages.length;
    const made = langs.fill(L.made, { d: langs.dateLong(this.today, this.lang) });
    this.pages.forEach((page, i) => {
      this.target = page;
      this.add(`<rect x="0" y="${FOOT_TOP - 2}" width="${PW}" height="2" fill="${C.gold}"/><rect x="0" y="${FOOT_TOP}" width="${PW}" height="56" fill="${C.dark}"/>`);
      const end = this.fit(`${langs.fill(L.page, { p: i + 1, n })}  ·  ${made}`, 7.6, CW * 0.45, { weight: 400 });
      this.putEnd(end, PW - M, PH - 26, C.gold);
      const agency = this.fit(this.upper(`gold-as.com  ·  Lou Korek  ·  ${L.agent}`), 7.6, CW - end.width - 18, { weight: 700, spacing: 1.15 }, 5);
      this.put(agency, M, PH - 26, C.gold);
    });
    this.target = null;
  }

  /** The masthead band of the first page: logo tile, agency, the name and a strap line. */
  masthead({ band, logo, logoH, nameSize, strap }) {
    this.add(`<rect x="0" y="0" width="${PW}" height="${band}" fill="${C.dark}"/><rect x="0" y="${band}" width="${PW}" height="3" fill="${C.gold}"/>`);
    let textX = M;
    const size = imageSize(logo);
    if (size) {
      const h = logoH;
      const w = Math.min((size.w / size.h) * h, logoH * 2);
      const ly = (band - h) / 2 - 4;
      const lx = this.rtl ? PW - M - w : M;
      this.add(`<rect x="${(lx - 5).toFixed(2)}" y="${(ly - 5).toFixed(2)}" width="${(w + 10).toFixed(2)}" height="${h + 10}" rx="3" fill="${C.crest}" stroke="${C.goldDark}" stroke-width="0.8"/>`);
      this.add(`<image x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" width="${w.toFixed(2)}" height="${h}" href="${size.href}" preserveAspectRatio="xMidYMid meet"/>`);
      textX = M + w + 30;
    }
    const room = PW - M - textX;
    this.label(`Gold A&S  ·  ${this.L.agency}`, textX, band * 0.35, C.gold, 8, room);
    const names = fitBlock(clean(this.name) || this.L.player, nameSize, room, { weight: 700, measure: this.kit.measure, hasDisplay: false });
    let y = band * 0.59;
    if (names.length > 1) y -= names[0].size * 0.55;
    for (const line of names) { this.put(line, textX, y, C.white); y += line.size * 1.12; }
    if (strap) this.put(this.fit(strap, 11, room, { weight: 400, spacing: 0.5 }), textX, Math.max(band * 0.73, y - names[names.length - 1].size * 1.12 + 22), C.gold);
  }
}

// ── icons beside the CV's rows (stroked in gold, 12.5pt boxes) ───────────────

const ICONS = {
  globe: (x, y, s) => `<circle cx="${x + s / 2}" cy="${y + s / 2}" r="${s / 2}"/><ellipse cx="${x + s / 2}" cy="${y + s / 2}" rx="${s * 0.21}" ry="${s / 2}"/><line x1="${x}" y1="${y + s / 2}" x2="${x + s}" y2="${y + s / 2}"/>`,
  calendar: (x, y, s) => `<rect x="${x}" y="${y + s * 0.14}" width="${s}" height="${s * 0.86}" rx="1"/><line x1="${x}" y1="${y + s * 0.4}" x2="${x + s}" y2="${y + s * 0.4}"/><line x1="${x + s * 0.28}" y1="${y}" x2="${x + s * 0.28}" y2="${y + s * 0.22}"/><line x1="${x + s * 0.72}" y1="${y}" x2="${x + s * 0.72}" y2="${y + s * 0.22}"/>`,
  shield: (x, y, s) => `<path d="M${x} ${y}h${s}v${s * 0.46}l${-s / 2} ${s * 0.54}l${-s / 2} ${-s * 0.54}z"/>`,
  flag: (x, y, s) => `<line x1="${x + s * 0.16}" y1="${y}" x2="${x + s * 0.16}" y2="${y + s}"/><path d="M${x + s * 0.16} ${y + s * 0.06}l${s * 0.68} ${s * 0.18}l${-s * 0.68} ${s * 0.18}z"/>`,
  pitch: (x, y, s) => `<rect x="${x}" y="${y + s * 0.13}" width="${s}" height="${s * 0.74}"/><line x1="${x + s / 2}" y1="${y + s * 0.13}" x2="${x + s / 2}" y2="${y + s * 0.87}"/><circle cx="${x + s / 2}" cy="${y + s / 2}" r="${s * 0.17}"/>`,
  ruler: (x, y, s) => `<rect x="${x}" y="${y + s * 0.28}" width="${s}" height="${s * 0.44}"/>${[0.28, 0.5, 0.72].map((f) => `<line x1="${x + s * f}" y1="${y + s * 0.28}" x2="${x + s * f}" y2="${y + s * 0.48}"/>`).join('')}`,
  foot: (x, y, s) => {
    const cx = x + s * 0.46;
    const toes = [[-0.22, 0.17, 0.088], [-0.03, 0.13, 0.07], [0.14, 0.15, 0.058], [0.27, 0.2, 0.046]]
      .map(([dx, dy, r]) => `<circle cx="${cx + s * dx}" cy="${y + s * dy}" r="${s * r}"/>`).join('');
    return `<g fill="${C.goldDark}" stroke="none"><ellipse cx="${cx}" cy="${y + s * 0.48}" rx="${s * 0.28}" ry="${s * 0.24}"/><ellipse cx="${cx}" cy="${y + s * 0.85}" rx="${s * 0.155}" ry="${s * 0.13}"/>${toes}</g>`;
  },
  ball: (x, y, s) => `<circle cx="${x + s / 2}" cy="${y + s / 2}" r="${s / 2}"/><circle cx="${x + s / 2}" cy="${y + s / 2}" r="${s * 0.17}" fill="${C.goldDark}"/>`,
};
const icon = (name, x, y, s) => `<g fill="none" stroke="${C.goldDark}" stroke-width="0.9">${ICONS[name](x, y, s)}</g>`;

// ── the words of the sheets ──────────────────────────────────────────────────

function videoUrl(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  const id = v.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{6,})/);
  if (id) return `https://youtube.com/watch?v=${id[1]}`;
  return /^https?:\/\//.test(v) ? v : `https://${v}`;
}
const absUrl = (raw) => { const v = String(raw || '').trim(); return !v ? '' : /^https?:\/\//i.test(v) ? v : `https://${v}`; };

/** "Former Nigeria Youth", said the language's way; '' without a country or a status. */
function nationalTeam(player, L) {
  const country = clean(player.natTeamCountry || (player.nationalities || [])[0] || '');
  const st = String(player.natTeamStatus ?? '').trim();
  if (!country || !st || st === 'None') return '';
  const former = st.startsWith('Former'), youth = st.endsWith('Youth');
  const form = former && youth ? L.natFormerYouth : former ? L.natFormer : youth ? L.natYouth : L.natCur;
  return langs.fill(form, { c: country });
}

/** The season line: { label: "Сезон 2026/27", value: "12 матчей · 840 мин · 3 гола · 2 передачи" } or null. */
function seasonLine(season, lang) {
  if (!season || !season.label) return null;
  const L = langs.docWordsOf(lang);
  if (!n0(season.apps) && !n0(season.goals) && !n0(season.assists)) return null;
  const parts = [langs.plural(lang, n0(season.apps), L.apps)];
  if (n0(season.minutes)) parts.push(`${n0(season.minutes)} ${L.min}`);
  parts.push(langs.plural(lang, n0(season.goals), L.goals), langs.plural(lang, n0(season.assists), L.assists));
  return { label: `${L.season} ${season.label}`, value: parts.join('  ·  ') };
}

const heightText = (cm, lang) => `${new Intl.NumberFormat(langs.localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(cm) / 100)} m`;

// ── the CV ───────────────────────────────────────────────────────────────────

function layoutCv(sheet, player, { category = 'men', logo = null, season = null }) {
  const { L, lang } = sheet;
  const footWord = (f) => L.foot_[FOOT_WORD[f] || f] || clean(f);
  const age = ageOf(player.dob, sheet.today) ?? (Number(player.age) > 0 ? Math.round(Number(player.age)) : null);
  const natTeam = nationalTeam(player, L);
  sheet.newPage();

  // ── masthead
  const strap = [L.cat[category] || L.cat.men, natTeam || clean((player.nationalities || [])[0])].filter(Boolean).join('  ·  ');
  sheet.masthead({ band: 150, logo, logoH: 64, nameSize: 28, strap });

  // ── the four headline figures
  const stats = [
    [L.age, age ? String(age) : ''],
    [L.height, player.height ? heightText(player.height, lang) : ''],
    [L.foot, player.foot ? footWord(player.foot) : ''],
    [L.position, clean(player.primaryPosition)],
  ].filter(([, v]) => v);
  const STRIP_Y = 184, STRIP_H = stats.length ? 62 : 0;
  const colW = CW / Math.max(stats.length, 1);
  stats.forEach(([k, v], idx) => {
    const i = sheet.rtl ? stats.length - 1 - idx : idx;   // the first figure at the reading start
    const cx = M + colW * i + colW / 2;
    if (i) sheet.add(`<line x1="${M + colW * i}" y1="${STRIP_Y + 4}" x2="${M + colW * i}" y2="${STRIP_Y + STRIP_H - 6}" stroke="${C.rule}" stroke-width="0.7"/>`);
    sheet.centre(sheet.fit(v, 21, colW - 12, { weight: 700 }, 11), cx, STRIP_Y + 30, C.ink);
    sheet.centre(sheet.fit(sheet.upper(k), 7.4, colW - 10, { weight: 700, spacing: 1.15 }), cx, STRIP_Y + 47, C.goldDark);
  });

  // ── the record, row by row
  const league = player.leagueMode === 'manual'
    ? clean(player.leagueManual)
    : [player.leagueCountry, String(player.leagueTier || '').replace('Tier ', '')].filter(Boolean).map(clean).join(' ');
  const dob = /^\d{4}-\d{2}-\d{2}/.test(String(player.dob || '')) ? `${langs.dateLong(String(player.dob).slice(0, 10), lang)}${age ? `  (${age})` : ''}` : '';
  const rows = [
    ['globe', L.nationality, (player.nationalities || []).map(clean).filter(Boolean).join('  ·  ')],
    ['calendar', L.dob, dob],
    ['shield', L.club, player.currentClub ? `${clean(player.currentClub)}${league ? `  (${league})` : ''}` : L.freeAgent],
    ['flag', L.natTeam, natTeam],
    ['pitch', L.mainPos, clean(player.primaryPosition)],
    ['pitch', L.otherPos, (player.secondaryPositions || []).map(clean).filter(Boolean).join('  /  ')],
    ['ruler', L.height, player.height ? heightText(player.height, lang) : ''],
    ['foot', L.prefFoot, player.foot ? footWord(player.foot) : ''],
  ].filter(([, , v]) => v);
  const s = seasonLine(season, lang);
  if (s) rows.push(['ball', s.label, s.value]);

  sheet.y = STRIP_Y + STRIP_H + 44;
  sheet.label(L.profile, M, sheet.y - 16);
  sheet.rule(sheet.y - 10, C.gold, 1.2);
  sheet.y += 12;
  const ICON_S = 12.5, LABEL_X = M + 30, VALUE_X = M + 168;
  for (const [name, label, value] of rows) {
    const lines = sheet.wrap(value, PW - M - VALUE_X, { size: 12, weight: 400 });
    sheet.need(11 + (lines.length - 1) * 16);
    const y = sheet.y;
    sheet.add(icon(name, sheet.rtl ? PW - M - ICON_S : M, y - ICON_S + 2.5, ICON_S));
    sheet.label(label, LABEL_X, y, C.muted, 7.4, VALUE_X - LABEL_X - 10);
    lines.forEach((line, k) => sheet.put(line, VALUE_X, y + k * 16, C.ink));
    sheet.y = y + 11 + (lines.length - 1) * 16;
    sheet.rule(sheet.y);
    sheet.y += 21;
  }

  // ── scouting notes, every word of them
  const notes = String(player.notes || '').split(/\n+/).map(clean).filter(Boolean);
  if (notes.length) {
    sheet.need(60);
    sheet.y = sheet.section(L.notes, sheet.y + 8);
    for (const para of notes) {
      sheet.paragraph(sheet.wrap(para, CW, { size: 10.5, weight: 400 }), M, 15.2);
      sheet.y += 4;
    }
  }

  // ── link buttons
  const buttons = [
    { text: L.video, url: videoUrl(player.videoLink), kind: 'video' },
    { text: L.tm, url: absUrl(player.profileLink), kind: 'tm' },
  ].filter((b) => b.url);
  if (buttons.length) {
    const BH = 40, GAP = 16;
    const BW = Math.min(238, (CW - GAP * (buttons.length - 1)) / buttons.length);
    if (sheet.y + 16 + BH > BOTTOM) sheet.newPage();
    const by = Math.min(Math.max(sheet.y + 16, PH - 176), BOTTOM - BH);
    buttons.forEach((b, i) => {
      const bx = M + i * (BW + GAP);
      const px = sheet.box(bx, by, BW, BH, b.kind === 'video' ? C.red : C.navy, 3);
      const gx = bx + 14, gy = by + (BH - 16) / 2;
      const gp = sheet.rtl ? PW - gx - 20 : gx;
      if (b.kind === 'video') {
        sheet.add(`<rect x="${gp}" y="${gy + 2}" width="20" height="13" rx="2.5" fill="none" stroke="#fff" stroke-width="1.1"/><path d="M${gp + 7} ${gy + 4.6}v7.8l6.2-3.9z" fill="#fff"/>`);
      } else {
        sheet.add(`<rect x="${gp + 1}" y="${gy}" width="18" height="16" rx="2" fill="#fff"/>`);
        sheet.centre(sheet.shape('TM', { size: 8, weight: 700 }), gp + 10, gy + 11.4, C.navy);
      }
      const t = sheet.fit(sheet.upper(b.text), 8.8, BW - 52, { weight: 700, spacing: 0.9 }, 6);
      sheet.put(t, gx + 32, by + BH / 2 + 3.4, C.white);
      sheet.link(px, by, BW, BH, b.url);
    });
    sheet.y = by + BH + 10;
  }
}

// ── the monthly report ───────────────────────────────────────────────────────

function layoutReport(sheet, player, r, { logo = null }) {
  const { L, lang } = sheet;
  const month = String(r.month || '');
  sheet.newPage();
  const strap = [`${L.title}  ·  ${/^\d{4}-\d{2}$/.test(month) ? langs.monthYear(month, lang) : month}`, clean(player.currentClub)].filter(Boolean).join('  ·  ');
  sheet.masthead({ band: 132, logo, logoH: 56, nameSize: 26, strap });

  // ── the month in numbers
  let y = sheet.section(L.numbers, 132 + 38);
  const t = r.monthTotals || {};
  const figures = [[L.mApps, t.apps], [L.mMinutes, t.minutes], [L.mGoals, t.goals], [L.mAssists, t.assists]];
  const colW = CW / figures.length;
  figures.forEach(([k, v], idx) => {
    const i = sheet.rtl ? figures.length - 1 - idx : idx;
    const cx = M + colW * i + colW / 2;
    if (i) sheet.add(`<line x1="${M + colW * i}" y1="${y - 6}" x2="${M + colW * i}" y2="${y + 30}" stroke="${C.rule}" stroke-width="0.7"/>`);
    sheet.centre(sheet.shape(String(n0(v)), { size: 24, weight: 700 }), cx, y + 14, C.ink);
    sheet.centre(sheet.fit(sheet.upper(k), 7.6, colW - 10, { weight: 700, spacing: 1.15 }), cx, y + 30, C.goldDark);
  });
  y += 56;
  const season = seasonLine(r.season, lang);
  if (season) {
    for (const line of sheet.wrap(`${season.label} ${L.soFar}:  ${season.value}`, CW, { size: 9.5, weight: 400 })) {
      sheet.put(line, M, y, C.muted);
      y += 13;
    }
    y += 1;
  }
  sheet.y = y;

  // ── the month's matches: every one of them, the table goes on over pages
  sheet.need(60);
  sheet.y = sheet.section(L.matches, sheet.y + 18);
  const rows = Array.isArray(r.matches) ? r.matches : [];
  if (!rows.length) {
    sheet.paragraph(sheet.wrap(L.noMatches, CW, { size: 10.5, weight: 400 }), M, 15);
  } else {
    const NUM = 42;
    const cols = [
      { key: 'date', w: 56 }, { key: 'match', w: CW - 56 - 112 - NUM * 3 }, { key: 'competition', w: 112 },
      { key: 'min', w: NUM, num: true }, { key: 'g', w: NUM, num: true }, { key: 'a', w: NUM, num: true },
    ];
    let cx = M;
    for (const c of cols) { c.x = cx; cx += c.w; }
    const head = { date: L.date, match: L.match, competition: L.competition, min: L.colMin, g: L.colG, a: L.colA };
    const header = () => {
      for (const c of cols) {
        const line = sheet.fit(sheet.upper(head[c.key]), 7.2, c.w - 6, { weight: 700, spacing: c.num ? 0.4 : 1 }, 5);
        if (c.num) sheet.centre(line, sheet.X(c.x + c.w / 2), sheet.y - 4, C.muted);
        else sheet.put(line, c.x, sheet.y - 4, C.muted);
      }
      sheet.y += 4;
    };
    header();
    for (const m of rows) {
      const played = m.played !== false;
      const vals = {
        date: /^\d{4}-\d{2}-\d{2}/.test(String(m.date || '')) ? langs.dayMonth(String(m.date).slice(0, 10), lang) : '',
        match: rtlScores(clean(m.title)), competition: clean(m.competition),
        min: String(n0(m.minutes)), g: played ? String(n0(m.goals)) : '-', a: played ? String(n0(m.assists)) : '-',
      };
      const cells = cols.map((c) => (c.num
        ? [sheet.shape(vals[c.key], { size: 10, weight: Number(vals[c.key]) > 0 && c.key !== 'min' ? 700 : 400 })]
        : sheet.wrap(vals[c.key], c.w - 8, { size: c.key === 'date' ? 9.5 : 10, weight: 400 })));
      const n = Math.max(...cells.map((l) => l.length || 1));
      const h = 19 + (n - 1) * 13;
      if (sheet.y + h > BOTTOM) { sheet.newPage(); header(); }
      sheet.rule(sheet.y);
      const base = sheet.y + 13.5;
      cols.forEach((c, i) => {
        const colour = c.key === 'competition' || c.key === 'date' ? C.muted : C.ink;
        cells[i].forEach((line, k) => {
          if (c.num) sheet.centre(line, sheet.X(c.x + c.w / 2), base + k * 13, colour);
          else sheet.put(line, c.x, base + k * 13, colour);
        });
      });
      sheet.y += h;
    }
    sheet.rule(sheet.y);
    sheet.y += 4;
  }

  // ── what we did this month
  const did = (Array.isArray(r.did) ? r.did : []).map((s) => rtlScores(clean(s))).filter(Boolean);
  if (did.length) {
    sheet.need(70);
    sheet.y = sheet.section(L.did, sheet.y + 24);
    for (const item of did) {
      const lines = sheet.wrap(item, CW - 18, { size: 10.5, weight: 400 });
      let first = true;
      sheet.paragraph(lines, M + 16, 14, C.ink, {
        before: (yy) => { if (first) sheet.box(M, yy - 6.5, 5, 5, C.gold); first = false; },
      });
      sheet.y += 5;
    }
  }

  // ── the next step
  const next = rtlScores(clean(r.next));
  if (next) {
    sheet.need(60);
    sheet.y = sheet.section(L.next, sheet.y + 20);
    const lines = sheet.wrap(next, CW - 16, { size: 11, weight: 400 });
    sheet.paragraph(lines, M + 14, 15.5, C.ink, { before: (yy) => sheet.box(M, yy - 11, 3, 15.5, C.gold) });
  }

  // ── closing line, above the footer of the last page
  if (sheet.y + 10 > PH - 88) sheet.newPage();
  sheet.put(sheet.fit(L.closing, 10.5, CW, { weight: 700 }), M, PH - 74, C.goldDark);
}

// ── SVG pages → JPEG → PDF ───────────────────────────────────────────────────

const pageSvg = (page) => `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}" height="${PH}" viewBox="0 0 ${PW} ${PH}"><rect width="${PW}" height="${PH}" fill="#fff"/>${page.parts.join('')}</svg>`;

/** A PDF string: ASCII as is (escaped), anything else as UTF-16 with its byte mark. */
function pdfString(s) {
  const t = String(s);
  if (/^[\x20-\x7E]*$/.test(t)) return `(${t.replace(/[\\()]/g, (c) => `\\${c}`)})`;
  return `<FEFF${Buffer.from(t, 'utf16le').swap16().toString('hex').toUpperCase()}>`;
}

/**
 * A PDF of whole-page JPEG images: [{ jpeg, width, height, links: [{ x, y, w, h, url }] }]
 * (link boxes in points from the top left), with the title shown by readers.
 */
function pdfOfPages(pages, { title = '', date = new Date() } = {}) {
  const chunks = [];
  const offsets = [];
  let size = 0;
  const push = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); chunks.push(buf); size += buf.length; };
  const obj = (id, body) => { offsets[id] = size; push(`${id} 0 obj\n`); for (const part of [].concat(body)) push(part); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  // 1 catalog, 2 pages, 3 info; each page: page, contents, image, then its links.
  let next = 4;
  const plan = pages.map((p) => {
    const ids = { page: next++, contents: next++, image: next++, links: p.links.map(() => next++) };
    return { ...p, ids };
  });
  const d = date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  obj(1, `<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>`);
  obj(2, `<< /Type /Pages /Count ${plan.length} /Kids [${plan.map((p) => `${p.ids.page} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${pdfString(title)} /Producer (Gold A&S) /CreationDate (D:${d}Z) >>`);
  for (const p of plan) {
    const annots = p.ids.links.length ? ` /Annots [${p.ids.links.map((id) => `${id} 0 R`).join(' ')}]` : '';
    obj(p.ids.page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${p.ids.image} 0 R >> >> /Contents ${p.ids.contents} 0 R${annots} >>`);
    const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(p.ids.contents, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    obj(p.ids.image, [`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream']);
    p.links.forEach((l, i) => {
      const rect = [l.x, PH - l.y - l.h, l.x + l.w, PH - l.y].map((v) => v.toFixed(2)).join(' ');
      obj(p.ids.links[i], `<< /Type /Annot /Subtype /Link /Rect [${rect}] /Border [0 0 0] /A << /S /URI /URI ${pdfString(encodeURI(decodeURI(l.url)))} >> >>`);
    });
  }
  const xref = size;
  push(`xref\n0 ${next}\n0000000000 65535 f \n`);
  for (let id = 1; id < next; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${next} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

async function renderSheet(sheet, { title, quality = 84 }) {
  sheet.footers();
  if (sheet.kit.missing.size) throw missingError(sheet.kit.missing);
  const { Resvg } = await resvgModule();
  const jpeg = require('jpeg-js');
  const pages = sheet.pages.map((page) => {
    const svg = pageSvg(page);
    const img = new Resvg(svg, { fitTo: { mode: 'width', value: Math.round(PW * SCALE) }, font: sheet.kit.fontsFor(svg) }).render();
    const out = jpeg.encode({ data: Buffer.from(img.pixels), width: img.width, height: img.height }, quality).data;
    return { jpeg: Buffer.from(out), width: img.width, height: img.height, links: page.links };
  });
  return { buffer: pdfOfPages(pages, { title }), pages: pages.length };
}

const fileSafe = (s) => String(s || 'player').replace(/[\\/:*?"<>|]/g, '').trim() || 'player';
const todayOf = (today) => (/^\d{4}-\d{2}-\d{2}$/.test(String(today || '')) ? today : new Date().toISOString().slice(0, 10));

/**
 * The CV in `lang` (one of the 23 in lib/golda-langs.js other than he and en).
 * player: the CRM record with playerName; season: { label, apps, minutes, goals, assists } or null.
 * Returns { buffer, filename, mimeType, pages }.
 */
async function cvPdf(player, { lang, category = 'men', logo = null, season = null, today, fetchImpl = fetch, env = process.env } = {}) {
  if (!langs.docWordsOf(lang)) throw new Error(`no CV words for ${lang}`);
  const { Resvg } = await resvgModule();
  const kit = await fontKit({ lang, fetchImpl, env, Resvg });
  const name = clean(player.playerName) || langs.docWordsOf(lang).player;
  const sheet = new Sheet({ lang, kit, name, today: todayOf(today) });
  layoutCv(sheet, player, { category, logo, season });
  const { buffer, pages } = await renderSheet(sheet, { title: `${name} - Gold A&S` });
  return { buffer, filename: `${fileSafe(name)} - Gold A&S.pdf`, mimeType: 'application/pdf', pages };
}

/**
 * The monthly report in `lang`. report: { month, matches, monthTotals, season, did, next }
 * (the same as apps/web/src/lib/monthlyReport.js takes). Returns { buffer, filename, mimeType, pages }.
 */
async function reportPdf(player, report, { lang, logo = null, today, fetchImpl = fetch, env = process.env } = {}) {
  if (!langs.docWordsOf(lang)) throw new Error(`no report words for ${lang}`);
  const { Resvg } = await resvgModule();
  const kit = await fontKit({ lang, fetchImpl, env, Resvg });
  const L = langs.docWordsOf(lang);
  const name = clean(player.playerName) || L.player;
  const sheet = new Sheet({ lang, kit, name, today: todayOf(today) });
  layoutReport(sheet, player, report || {}, { logo });
  const month = String(report?.month || '');
  const when = /^\d{4}-\d{2}$/.test(month) ? langs.monthYear(month, lang) : month;
  const { buffer, pages } = await renderSheet(sheet, { title: `${name} - ${L.title} ${when} - Gold A&S` });
  return { buffer, filename: `${fileSafe(name)} - ${fileSafe(when)} - Gold A&S.pdf`, mimeType: 'application/pdf', pages };
}

module.exports = { cvPdf, reportPdf, pdfOfPages, seasonLine, nationalTeam, ageOf, imageSize, Sheet };
