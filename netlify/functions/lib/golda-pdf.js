// Documents Golda makes and hands over: the one-page player CV, the same
// sheet the app downloads (apps/web/src/lib/playerCv.js), and the monthly
// report for a player and his family (apps/web/src/lib/monthlyReport.js),
// built here on the server so she can send them on WhatsApp or show them in
// the app chat.
//
// The sources are ES modules of the web app; the functions bundler
// (esbuild) folds it, jsPDF and the embedded fonts into this function. Tests
// pass their own `load` (an esbuild bundle built on the fly).
//
// In the other 23 languages Golda speaks (lib/golda-langs.js) the CV and the
// report are built by lib/golda-doc-pdf.js, on the same stationery, with
// fonts for every script.
const { playerName, playerMatchRows, summarizeStats, currentSeason, monthlyReportFacts, cleanReportText, reportOf } = require('@goldas/domain');
const langs = require('./golda-langs.js');

const APP_URL = () => (process.env.URL || 'https://goldas-crm.netlify.app').replace(/\/$/, '');

let _logo;
/** The agency logo as a data: URL (from the site itself), or null. Cached per instance. */
async function logoDataUrl(fetchImpl = fetch) {
  if (_logo !== undefined) return _logo;
  try {
    const res = await fetchImpl(`${APP_URL()}/logo.png`);
    _logo = res.ok ? `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}` : null;
  } catch { _logo = null; }
  return _logo;
}

function defaultLoad() {
  /* eslint-disable global-require */
  const cv = require('../../../apps/web/src/lib/playerCv.js');
  const report = require('../../../apps/web/src/lib/monthlyReport.js');
  const fonts = require('../../../apps/web/src/lib/pdfFonts.js');
  const jspdf = require('jspdf');
  return { buildPlayerCv: cv.buildPlayerCv, buildMonthlyReport: report.buildMonthlyReport, fonts, jsPDF: jspdf.jsPDF || jspdf.default || jspdf };
}

/**
 * The current season's totals of a player from the matches in Firestore
 * (matches/{id}.playerStats), for the CV's season row; null when none or on
 * any read failure (the CV never waits on it).
 */
async function seasonOf(db, playerId, now = new Date()) {
  if (!db || !playerId) return null;
  try {
    const snap = await db.collection('matches').where('linkedPlayers', 'array-contains', playerId).get();
    const label = currentSeason(now);
    const rows = playerMatchRows(snap.docs.map((d) => ({ id: d.id, ...d.data() })), playerId).filter((r) => r.season === label);
    return rows.length ? { label, ...summarizeStats(rows) } : null;
  } catch (e) {
    console.warn('[golda-pdf] season read failed:', e.message);
    return null;
  }
}

/** The language a document is made in: one of lib/golda-langs.js LANGS, anything else → `fallback`. */
const docLang = (lang, fallback) => langs.langOf(lang, fallback);

/**
 * The player's CV as a PDF buffer. lang 'en' (clubs abroad, the default),
 * 'he', or any of the other 23 languages of lib/golda-langs.js (those are
 * built by lib/golda-doc-pdf.js; an unknown language → English).
 * With `db`, the current season's match totals are read and printed; pass
 * `season` to give them directly. Returns { buffer, filename, mimeType }.
 */
async function playerCvPdf(player, { lang = 'en', load = defaultLoad, logo, db = null, season, today } = {}) {
  const l = docLang(lang, 'en');
  const totals = season !== undefined ? season : await seasonOf(db, player.id);
  const name = playerName(player);
  if (l !== 'he' && l !== 'en') {
    const { cvPdf } = require('./golda-doc-pdf.js');
    const file = await cvPdf({ ...player, playerName: name }, { lang: l, category: player.category || 'men', logo: logo === undefined ? await logoDataUrl() : logo, season: totals, today });
    return { buffer: file.buffer, filename: file.filename, mimeType: file.mimeType };
  }
  const { buildPlayerCv, fonts, jsPDF } = load();
  const { doc } = await buildPlayerCv(jsPDF, fonts, { ...player, playerName: name }, player.category || 'men',
    { lang: l, logo: logo === undefined ? await logoDataUrl() : logo, season: totals });
  // The app's file name drops Hebrew; WhatsApp and the app show it, so keep it.
  const filename = `${String(name || 'player').replace(/[\\/:*?"<>|]/g, '').trim() || 'player'} - Gold A&S.pdf`;
  return { buffer: Buffer.from(doc.output('arraybuffer')), filename, mimeType: 'application/pdf' };
}

/** A player's matches (the ones he is linked to), for his numbers. */
async function matchesOf(db, playerId) {
  const snap = await db.collection('matches').where('linkedPlayers', 'array-contains', playerId).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * The monthly report of a player for a month ('YYYY-MM') as a PDF buffer.
 * lang 'he' (the default: it is for the family), 'en', or any of the other
 * 23 languages of lib/golda-langs.js (lib/golda-doc-pdf.js; unknown → Hebrew).
 * The numbers come from his matches (read with `db`, or pass `matches`); the
 * two written parts from players/{id}.monthlyReports[month] (or pass
 * `report` { did, next }). Returns { buffer, filename, mimeType }.
 */
async function playerReportPdf(player, month, { lang = 'he', load = defaultLoad, logo, db = null, matches, report, today } = {}) {
  const l = docLang(lang, 'he');
  const rows = matches !== undefined ? matches : (db ? await matchesOf(db, player.id) : []);
  const facts = monthlyReportFacts(rows, player.id, month);
  const text = cleanReportText(report || reportOf(player, month) || {});
  const name = playerName(player);
  if (l !== 'he' && l !== 'en') {
    const { reportPdf } = require('./golda-doc-pdf.js');
    const file = await reportPdf({ playerName: name, currentClub: player.currentClub || '' }, { ...facts, ...text },
      { lang: l, logo: logo === undefined ? await logoDataUrl() : logo, today });
    return { buffer: file.buffer, filename: file.filename, mimeType: file.mimeType };
  }
  const { buildMonthlyReport, fonts, jsPDF } = load();
  const { doc, filename } = await buildMonthlyReport(jsPDF, fonts, { playerName: name, currentClub: player.currentClub || '' }, { ...facts, ...text },
    { lang: l, logo: logo === undefined ? await logoDataUrl() : logo });
  return { buffer: Buffer.from(doc.output('arraybuffer')), filename, mimeType: 'application/pdf' };
}

function dossierLoad() {
  /* eslint-disable global-require */
  const dossier = require('../../../apps/web/src/lib/dossierPdf.js');
  const fonts = require('../../../apps/web/src/lib/pdfFonts.js');
  const jspdf = require('jspdf');
  return { buildDossier: dossier.buildDossier, fonts, jsPDF: jspdf.jsPDF || jspdf.default || jspdf };
}

/**
 * A research dossier (lib/golda-research.js cleanDossier) as a PDF buffer:
 * Hebrew, on the agency's stationery, as many pages as it needs
 * (apps/web/src/lib/dossierPdf.js). Returns { buffer, filename, mimeType, pages }.
 */
async function dossierPdf(dossier, { load = dossierLoad, logo } = {}) {
  const { buildDossier, fonts, jsPDF } = load();
  const { doc, filename, pages } = await buildDossier(jsPDF, fonts, dossier, { logo: logo === undefined ? await logoDataUrl() : logo });
  return { buffer: Buffer.from(doc.output('arraybuffer')), filename, mimeType: 'application/pdf', pages };
}

module.exports = { playerCvPdf, playerReportPdf, dossierPdf, matchesOf, logoDataUrl, seasonOf, _reset: () => { _logo = undefined; } };
