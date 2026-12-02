// Excel for the report model (see report.js), made by the agency's one Excel
// builder (buildWorkbook in @goldas/domain, packages/domain/src/workbook.ts),
// the same one Golda's files use, so every workbook follows the owner's rule:
// the Gold A&S band and title, Arial, borders, a frozen header repeated on
// every printed page, right to left for he/ar/fa, landscape when wide, fit to
// the width, real numbers and dates, page x of y and the day it was made in
// the footer. This file only turns the report into the builder's spec:
//   "סיכום"  — the filters in force and the KPI figures, as a two-column table
//   one sheet per section — its table, data bars on the number columns, the
//                           chart picture beside it, a totals row when asked
//   "רשומות" — the full record list (when the report carries one)
import { buildWorkbook as buildSheets, workbookFileName, workbookText, XLSX_MIME } from '@goldas/domain';
import { BRAND, isLink, todayStamp, downloadBlob, hasHebrew } from './report';

// The file's fixed words; the app's exports are made in Hebrew or English
// (lib/exportView.js docArgs), and Golda's words for the same are in
// netlify/functions/lib/golda-langs.js DOC.
const WORDS = {
  he: { page: 'עמוד {p} מתוך {n}', made: 'הופק ב-{d}', total: 'סה"כ', agency: BRAND.nameHe, summary: 'סיכום', item: 'פרט', value: 'ערך', records: 'רשומות', rows: (n) => `${n} רשומות` },
  en: { page: 'Page {p} of {n}', made: 'Made {d}', total: 'Total', agency: BRAND.name, summary: 'Summary', item: 'Item', value: 'Value', records: 'Records', rows: (n) => `${n} rows` },
};
const RTL = new Set(['he', 'ar', 'fa']);

// A calendar day as the screens hand it over. "2027-06-30", "30/06/2027"; not "June 2027".
// https://regex101.com/?regex=%5E(%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%7C%5Cd%7B1%2C2%7D%5C%2F%5Cd%7B1%2C2%7D%5C%2F%5Cd%7B4%7D)%24&testString=2027-06-30%0A30%2F06%2F2027%0AJune%202027
const DAY = /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})$/;
// A percent as a screen writes it. "45%", "-2.5%"; not "45".
// https://regex101.com/?regex=%5E-%3F%5Cd%2B(%5C.%5Cd%2B)%3F%25%24&testString=45%25%0A-2.5%25%0A45
const PERCENT = /^-?\d+(\.\d+)?%$/;

const filled = (v) => v !== '' && v !== null && v !== undefined;

/** The builder's type for a column, from what the screen put in it: real numbers, dates and percents, never text. */
function typeOf(rows, key) {
  const vals = rows.map((r) => r[key]).filter(filled);
  if (!vals.length) return 'text';
  if (vals.some(isLink)) return 'link';
  if (vals.every((v) => typeof v === 'number')) return vals.every(Number.isInteger) ? 'int' : 'number';
  const texts = vals.every((v) => typeof v === 'string') ? vals.map((v) => v.trim()) : null;
  if (texts && texts.every((v) => DAY.test(v))) return 'date';
  if (texts && texts.every((v) => PERCENT.test(v))) return 'percent';
  return 'text';
}

/** A heading: the label's words; when the screen's label is an icon (an emoji), the PDF's label says it in words. */
function headerOf(c) {
  const label = String(c.label ?? '').trim();
  const words = workbookText(label);
  const iconic = words !== label.replace(/\s+/g, ' ');
  return (iconic && c.pdfLabel ? workbookText(c.pdfLabel) : words) || workbookText(c.pdfLabel) || c.key;
}

/** One table of the report as a sheet: typed columns, and the cells in the shape the builder takes. */
function tableSheet(name, columns, rows, extra = {}) {
  const cols = columns.map((c) => ({ key: c.key, header: headerOf(c), type: typeOf(rows, c.key), ...(c.width ? { width: c.width } : {}) }));
  const percent = new Set(cols.filter((c) => c.type === 'percent').map((c) => c.key));
  const data = rows.map((r) => Object.fromEntries(cols.map((c) => {
    const v = r[c.key];
    return [c.key, percent.has(c.key) && filled(v) ? Number(String(v).trim().slice(0, -1)) / 100 : v];
  })));
  return { name, columns: cols, rows: data, ...extra };
}

/** Number columns after the first: the ones a totals row sums. */
const summed = (sheet) => sheet.columns.slice(1).filter((c) => c.type === 'int' || c.type === 'number').map((c) => c.key);

/** The report as the builder's WorkbookSpec. */
export function workbookSpec(report, now = new Date()) {
  const lang = report.lang || 'he';
  const W = WORDS[lang] || WORDS.en;
  const sections = report.sections || [];
  const meta = report.meta || [];
  const sheets = [];

  // ── Summary: only when there is more than one thing to summarise.
  const summary = (report.kpis?.length || meta.length) && (sections.length !== 1 || report.kpis?.length);
  if (summary || (!sections.length && !report.records?.rows?.length)) {
    const rows = [...meta, ...(report.kpis || [])].map((m) => ({ label: m.label, value: m.value }));
    sheets.push(tableSheet(W.summary, [{ key: 'label', label: W.item }, { key: 'value', label: W.value }], rows, { title: report.title, subtitle: report.subtitle }));
  }

  // ── One sheet per section.
  for (const s of sections) {
    const sheet = tableSheet(s.title || report.title, s.columns, s.rows, {
      title: s.title || report.title,
      subtitle: s.subtitle || report.subtitle || meta.map((m) => `${m.label}: ${m.value}`).join('  ·  '),
      dataBars: true,
      ...(s.chart?.dataUrl ? { image: { base64: s.chart.dataUrl, extension: 'png', width: s.chart.width, height: s.chart.height } } : {}),
    });
    if (s.totals) sheet.totals = summed(sheet);
    sheets.push(sheet);
  }

  // ── Records.
  if (report.records?.rows?.length) {
    const r = report.records;
    sheets.push(tableSheet(r.title || W.records, r.columns, r.rows, { title: r.title || W.records, subtitle: W.rows(r.rows.length) }));
  }

  return {
    lang, rtl: RTL.has(lang) || hasHebrew(report.title), title: report.title || 'Report', subtitle: report.subtitle,
    madeOn: now.toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
    words: { page: W.page, made: W.made, total: W.total, agency: W.agency },
    sheets,
  };
}

export async function buildWorkbook(report) {
  const ExcelJS = (await import('exceljs')).default;
  return buildSheets(ExcelJS, workbookSpec(report));
}

export async function exportExcel(report) {
  const wb = await buildWorkbook(report);
  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: XLSX_MIME }), workbookFileName(report.filename || report.title, todayStamp()));
}
