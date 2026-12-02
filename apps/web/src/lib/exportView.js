// View export — exports the currently visible (filtered + sorted) rows of
// any screen to a styled Excel workbook, a branded PDF, or straight to the
// printer. Thin adapter over lib/report (the one report engine every screen
// and the Snapshot dashboard share), kept for the call sites that pass
// { filename, title, subtitle, columns, rows }.
//
// `columns`: [{ key, label, width?, format?, pdfLabel?, numeric? }], where
// format(value, row) returns the display value (string, number, or
// { text, url } for a hyperlink cell).
import { listReport } from './report/report';
import { srcLang, docText } from './i18n';

// The report is drawn in Hebrew or English (its fonts have no Arabic): from the
// Arabic screen it comes out in English, each interface text back to its key.
const docArgs = (args) => ({
  lang: srcLang(),
  ...args,
  filename: docText(args.filename),
  title: docText(args.title),
  subtitle: docText(args.subtitle),
  columns: (args.columns || []).map((c) => ({
    ...c,
    label: docText(c.label),
    pdfLabel: docText(c.pdfLabel),
    ...(c.format ? { format: (v, r) => docText(c.format(v, r)) } : {}),
  })),
});

export async function exportToExcel(args) {
  const { exportExcel } = await import('./report/excel');
  await exportExcel(listReport(docArgs(args)));
}

export async function exportToPdf(args) {
  const { exportPdf } = await import('./report/pdf');
  await exportPdf(listReport(docArgs(args)));
}

/** Print-ready PDF opened in a new tab with the print dialog already up. */
export async function exportToPrint(args, win) {
  const { exportPdf } = await import('./report/pdf');
  await exportPdf(listReport(docArgs(args)), { print: true, win });
}
