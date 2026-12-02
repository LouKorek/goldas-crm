import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import {
  buildWorkbook, workbookText, workbookDate, workbookFileName, safeSheetName, moneyFormat, headerFooter, textWidth,
  WORKBOOK_HEADER_ROW, WORKBOOK_MIN_WIDTH, WORKBOOK_MAX_WIDTH, type WorkbookSpec, type WorkbookSheet,
} from '../workbook';

// The owner's rule for every file, read back from the written workbook. Names are invented.
const HE_WORDS = { page: 'עמוד {p} מתוך {n}', made: 'הופק ב-{d}', total: 'סה"כ' };
const EN_WORDS = { page: 'Page {p} of {n}', made: 'Made {d}', total: 'Total' };
const FIRST_DATA_ROW = WORKBOOK_HEADER_ROW + 1;
const SECOND_DATA_ROW = FIRST_DATA_ROW + 1;
const NARROW_COLUMNS = 3;
const WIDE_COLUMNS = 9;
const LONG_TEXT = 'A long scouting note that goes on well past the widest column the sheet allows, so it wraps inside its cell instead.';
const FEE = 250000;
const FEE_CENTS = 1250.5;
const DAY = '2027-06-30';
const PAPER_A4 = 9;
const NAME_COL = 1;
const DATE_COL = 2;
const LINK_COL = 2;
const DAY_LENGTH = 10;
/** The calendar day of a cell's date. */
const dayOf = (v: unknown) => (v as Date).toISOString().slice(0, DAY_LENGTH);

const sheet = (columns: number, extra: Partial<WorkbookSheet> = {}): WorkbookSheet => ({
  name: 'Players',
  columns: [
    { key: 'name', header: 'Name', type: 'text' },
    { key: 'end', header: 'Contract end', type: 'date' },
    { key: 'fee', header: 'Fee', type: 'money', currency: 'EUR' },
    ...Array.from({ length: columns - NARROW_COLUMNS }, (_, i) => ({ key: `x${i}`, header: `Extra column ${i}`, type: 'text' as const })),
  ],
  rows: [
    { name: 'Noam Shalev', end: DAY, fee: FEE },
    { name: 'Eitan Barak', end: '31/01/2027', fee: FEE_CENTS },
  ],
  ...extra,
});
const spec = (lang: string, extra: Partial<WorkbookSpec> = {}): WorkbookSpec => ({
  lang, rtl: ['he', 'ar', 'fa'].includes(lang), title: 'Contracts ending in 2027', subtitle: 'Contract end: 2027', madeOn: '2 December 2026',
  words: lang === 'he' ? HE_WORDS : EN_WORDS, sheets: [sheet(NARROW_COLUMNS)], ...extra,
});

/** Build, write to a buffer and read back, as a phone or Excel would open it. */
async function roundTrip(s: WorkbookSpec): Promise<ExcelJS.Workbook> {
  const wb = buildWorkbook(ExcelJS, s);
  const buf = await wb.xlsx.writeBuffer();
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(buf);
  return back;
}

describe('buildWorkbook', () => {
  it('freezes the header row and repeats it on every printed page', async () => {
    const ws = (await roundTrip(spec('en'))).worksheets[0];
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: WORKBOOK_HEADER_ROW });
    expect(ws.pageSetup.printTitlesRow).toBe(`${WORKBOOK_HEADER_ROW}:${WORKBOOK_HEADER_ROW}`);
    expect(ws.getRow(WORKBOOK_HEADER_ROW).values).toEqual([undefined, 'Name', 'Contract end', 'Fee']);
  });

  it('is right to left for he, ar and fa, and not for en', async () => {
    const rtlOf = async (lang: string) => (await roundTrip(spec(lang))).worksheets[0].views[0].rightToLeft;
    expect(await rtlOf('he')).toBe(true);
    expect(await rtlOf('ar')).toBe(true);
    expect(await rtlOf('fa')).toBe(true);
    expect(await rtlOf('en')).toBeFalsy();
  });

  it('prints A4, fit to the page width, portrait when narrow and landscape when wide', async () => {
    const narrow = (await roundTrip(spec('en'))).worksheets[0].pageSetup;
    const wide = (await roundTrip(spec('en', { sheets: [sheet(WIDE_COLUMNS)] }))).worksheets[0].pageSetup;
    expect(narrow).toMatchObject({ paperSize: PAPER_A4, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 });
    expect(wide.orientation).toBe('landscape');
  });

  it('writes page x of y and the day it was made in the footer, in the file\'s language', async () => {
    const he = (await roundTrip(spec('he'))).worksheets[0].headerFooter;
    expect(he.oddFooter).toContain('עמוד &P מתוך &N');
    expect(he.oddFooter).toContain('הופק ב-2 December 2026');
    const en = (await roundTrip(spec('en'))).worksheets[0].headerFooter;
    const foot = en.oddFooter ?? '';
    expect(foot.startsWith('&L')).toBe(true);
    expect(foot.indexOf('Made 2 December 2026')).toBeLessThan(foot.indexOf('&R'));
    expect(foot.endsWith('Page &P of &N')).toBe(true);
    expect(en.oddHeader).toContain('GOLD A&&S');
  });

  it('keeps column widths within range, wrapping long text', async () => {
    const s = spec('en', { sheets: [sheet(NARROW_COLUMNS, { rows: [{ name: LONG_TEXT, end: DAY, fee: FEE }] })] });
    const ws = (await roundTrip(s)).worksheets[0];
    const widths = [NAME_COL, DATE_COL, NARROW_COLUMNS].map((i) => ws.getColumn(i).width ?? 0);
    widths.forEach((w) => { expect(w).toBeGreaterThanOrEqual(WORKBOOK_MIN_WIDTH); expect(w).toBeLessThanOrEqual(WORKBOOK_MAX_WIDTH); });
    expect(ws.getColumn(1).width).toBe(WORKBOOK_MAX_WIDTH);
    expect(ws.getCell(FIRST_DATA_ROW, 1).alignment?.wrapText).toBe(true);
  });

  it('writes dates as dates and money as numbers with the currency format', async () => {
    const ws = (await roundTrip(spec('en'))).worksheets[0];
    const end = ws.getCell(FIRST_DATA_ROW, DATE_COL);
    expect(end.value).toBeInstanceOf(Date);
    expect(dayOf(end.value)).toBe(DAY);
    expect(end.numFmt).toBe('dd/mm/yyyy');
    expect(dayOf(ws.getCell(SECOND_DATA_ROW, DATE_COL).value)).toBe('2027-01-31');
    const fee = ws.getCell(FIRST_DATA_ROW, NARROW_COLUMNS);
    expect(fee.value).toBe(FEE);
    expect(fee.numFmt).toBe('"€"#,##0.00;-"€"#,##0.00');
    expect(ws.getCell(SECOND_DATA_ROW, NARROW_COLUMNS).value).toBe(FEE_CENTS);
  });

  it('writes year-first dates for ja, zh and ko', async () => {
    const ws = (await roundTrip(spec('ja'))).worksheets[0];
    expect(ws.getCell(FIRST_DATA_ROW, DATE_COL).numFmt).toBe('yyyy-mm-dd');
  });

  it('adds a totals row as a live SUBTOTAL, never over two currencies', async () => {
    const one = (await roundTrip(spec('en', { sheets: [sheet(NARROW_COLUMNS, { totals: ['fee'] })] }))).worksheets[0];
    const totalRow = SECOND_DATA_ROW + 1;
    expect(one.getCell(totalRow, 1).value).toBe('Total');
    expect(one.getCell(totalRow, NARROW_COLUMNS).value).toMatchObject({ formula: 'SUBTOTAL(109,C5:C6)', result: FEE + FEE_CENTS });
    const mixed = sheet(NARROW_COLUMNS, { totals: ['fee'], rows: [{ name: 'A', fee: { amount: FEE, currency: 'EUR' } }, { name: 'B', fee: { amount: FEE, currency: 'ILS' } }] });
    const two = (await roundTrip(spec('en', { sheets: [mixed] }))).worksheets[0];
    expect(two.getCell(totalRow, NARROW_COLUMNS).value).toBeNull();
    expect(two.getCell(SECOND_DATA_ROW, NARROW_COLUMNS).numFmt).toContain('"₪"');
  });

  it('draws the band: the agency line, the title and the subtitle', async () => {
    const ws = (await roundTrip(spec('en'))).worksheets[0];
    expect(ws.getCell('A1').value).toBe('GOLD A&S — FOOTBALL AGENCY');
    expect(ws.getCell('A2').value).toBe('Contracts ending in 2027');
    expect(ws.getCell('A3').value).toBe('Contract end: 2027');
    expect(ws.getCell('A2').font).toMatchObject({ name: 'Arial', bold: true });
    expect(ws.getCell(FIRST_DATA_ROW, 1).font).toMatchObject({ name: 'Arial' });
  });

  it('writes a value that does not fit its type as text, and links only with a safe scheme', async () => {
    const s = spec('en', { sheets: [{ name: 'S', columns: [{ key: 'd', header: 'D', type: 'date' }, { key: 'l', header: 'L', type: 'link' }], rows: [{ d: 'soon', l: 'javascript:alert(1)' }, { d: DAY, l: 'www.gold-as.com' }] }] });
    const ws = (await roundTrip(s)).worksheets[0];
    expect(ws.getCell(FIRST_DATA_ROW, 1).value).toBe('soon');
    expect(ws.getCell(FIRST_DATA_ROW, LINK_COL).value).toBe('javascript:alert(1)');
    expect(ws.getCell(SECOND_DATA_ROW, LINK_COL).value).toMatchObject({ text: 'www.gold-as.com', hyperlink: 'https://www.gold-as.com' });
  });
});

describe('the helpers', () => {
  it('keeps every script and drops emoji and control characters', () => {
    expect(workbookText('Noam ⚽ Shalev')).toBe('Noam Shalev');
    expect(workbookText('👍🏽 Иван')).toBe('Иван');
    expect(workbookText('سامي\u0007 حداد')).toBe('سامي حداد');
    expect(workbookText('佐藤 翔')).toBe('佐藤 翔');
    expect(workbookText('پست‌های')).toBe('پست‌های');
    expect(workbookText(['Israel', 'France'])).toBe('Israel, France');
    expect(workbookText('© Gold A&S')).toBe('© Gold A&S');
  });

  it('reads calendar days', () => {
    expect(workbookDate(DAY)?.toISOString()).toBe('2027-06-30T00:00:00.000Z');
    expect(workbookDate('30/06/2027')?.toISOString()).toBe('2027-06-30T00:00:00.000Z');
    expect(workbookDate('2026-11-30T23:30:00.000Z')?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(workbookDate('2027-02-30')).toBeNull();
    expect(workbookDate('soon')).toBeNull();
  });

  it('makes safe, unique sheet names and file names', () => {
    const used = new Set<string>();
    expect(safeSheetName('Q1/2027: [draft]', used)).toBe('Q1 2027 draft');
    expect(safeSheetName('Q1/2027: [draft]', used)).toBe('Q1 2027 draft 2');
    expect(workbookFileName('חוזים: 2027/28 ⚽', '2026-12-02')).toBe('חוזים-2027-28-2026-12-02.xlsx');
    expect(workbookFileName('', '2026-12-02')).toBe('export-2026-12-02.xlsx');
  });

  it('writes money formats and header codes', () => {
    expect(moneyFormat('ILS')).toBe('"₪"#,##0;-"₪"#,##0');
    expect(moneyFormat('CHF')).toBe('"CHF "#,##0;-"CHF "#,##0');
    expect(moneyFormat('')).toBe('#,##0');
    const rtl = headerFooter({ words: HE_WORDS, madeOn: '2 בדצמבר 2026' }, 'A & B', true);
    expect(rtl.oddHeader).toContain('A && B');
    expect(rtl.oddFooter.startsWith('&L')).toBe(true);
    expect(rtl.oddFooter.endsWith('הופק ב-2 בדצמבר 2026')).toBe(true);
    expect(rtl.oddFooter.indexOf('&R')).toBeGreaterThan(rtl.oddFooter.indexOf('עמוד &P'));
    expect(textWidth('選手')).toBe(textWidth('Noam'));
  });
});
