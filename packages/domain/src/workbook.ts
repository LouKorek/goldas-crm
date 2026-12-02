/**
 * The one Excel builder of the agency (wave 2, package A): every workbook
 * Golda sends and every export of the app is made here, so they all follow
 * the owner's rule for files: the Gold A&S look and title, Arial, borders, a
 * frozen header repeated on every printed page, right to left for he/ar/fa,
 * landscape when wide, fit to the page width, column widths from the content,
 * real numbers and dates, and the page number and the day it was made in the
 * footer.
 *
 * ExcelJS is passed in, so this package keeps no dependency on it: the
 * functions bundle it from the root package.json and the web app from its own.
 *
 * Each sheet:
 *   row 1   the agency line (gold on green)
 *   row 2   the title (white on green, 16)
 *   row 3   the subtitle: the filter in words and the row count (gold on green)
 *   row 4   the header row (green on gold, bold): frozen, repeated on every
 *           printed page, with an auto filter
 *   rows 5… the data (Arial 10, thin borders, light zebra), then a totals row
 *           when the sheet asks for one (a live SUBTOTAL, so it follows the filter)
 */
import { CURRENCY_SYMBOL } from './engines/finance.js';
import { israelDate } from './engines/dates.js';

/** How the cells of a column are written. */
export type WorkbookColumnType = 'text' | 'int' | 'number' | 'money' | 'date' | 'percent' | 'link';

export interface WorkbookColumn {
  /** The key of the column's value in each row. */
  key: string;
  /** The heading, in the writer's language. */
  header: string;
  type: WorkbookColumnType;
  /** money: the column's currency code (EUR, USD, ILS); currencies are never added together. */
  currency?: string;
  /** Width in characters; from the content when left out. */
  width?: number;
}

/** A picture beside the table (the app's chart of a section). */
export interface WorkbookImage {
  /** A data URL or bare base64. */
  base64: string;
  extension: 'png' | 'jpeg';
  /** Size in pixels as drawn. */
  width: number;
  height: number;
}

export interface WorkbookSheet {
  /** The sheet's name (Excel allows 31 characters, without : \ / ? * [ ]); made safe and unique here. */
  name: string;
  columns: WorkbookColumn[];
  /**
   * One object per row, keyed by column key. text: any value (lists are joined);
   * int/number: numbers; money: a number in the column's currency, or
   * { amount, currency } for a cell in its own; percent: a fraction (0.25 = 25%);
   * date: YYYY-MM-DD (or a Date); link: a URL or { text, url }.
   * A value that does not fit its type is written as text, never dropped.
   */
  rows: Array<Record<string, unknown>>;
  /** Keys of the columns that get a total row. */
  totals?: string[];
  /** The band's title and subtitle on this sheet (the workbook's when left out). */
  title?: string;
  subtitle?: string;
  /** Data bars on the number columns (the app's dashboard sheets). */
  dataBars?: boolean;
  image?: WorkbookImage;
}

/** The fixed words of the file, in its language (lib/golda-langs.js DOC on the server). */
export interface WorkbookWords {
  /** "Page {p} of {n}": the footer's page number, {p} and {n} filled with &P and &N. */
  page: string;
  /** "Made {d}": the footer's date, {d} filled with madeOn. */
  made: string;
  /** The total row's label. */
  total: string;
  /** The agency line over the title; "GOLD A&S — FOOTBALL AGENCY" when left out. */
  agency?: string;
}

export interface WorkbookSpec {
  /** One of Golda's 25 languages (lib/golda-langs.js LANGS). */
  lang: string;
  /** Right to left (he, ar, fa): the sheet's view and the alignment. */
  rtl: boolean;
  title: string;
  subtitle?: string;
  /** The day it was made, already written in the file's language. */
  madeOn: string;
  words: WorkbookWords;
  sheets: WorkbookSheet[];
}

/** The part of ExcelJS the builder takes: its Workbook class. */
export interface ExcelJsLike<W> {
  Workbook: new () => W;
}

// ── the look ────────────────────────────────────────────────────────────────

/** The Gold A&S colours (the app's BRAND in apps/web/src/lib/report/report.js). */
export const WORKBOOK_COLORS = {
  gold: 'C8A24A', goldDark: '8A6B22', goldSoft: 'EFE4C8', green: '0A140D', ink: '16201A', muted: '6F7C70',
  cream: 'F7F3EC', white: 'FFFFFF', rule: 'D9C68A',
} as const;
const C = WORKBOOK_COLORS;
/** Arial: on every phone and computer, with the Hebrew and Arabic letters; other scripts fall back to the device's font. */
export const WORKBOOK_FONT = 'Arial';
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const AGENCY = 'GOLD A&S — FOOTBALL AGENCY';

/** The header row; the band takes the three rows above it. */
export const WORKBOOK_HEADER_ROW = 4;
const FIRST = WORKBOOK_HEADER_ROW + 1;
const BAND_AGENCY_ROW = 1;
const BAND_TITLE_ROW = 2;
const BAND_SUBTITLE_ROW = 3;
/** Column widths from the content stay within these (characters). */
export const WORKBOOK_MIN_WIDTH = 8;
export const WORKBOOK_MAX_WIDTH = 48;
/** Above this summed width (characters) the page turns to landscape. */
export const WORKBOOK_LANDSCAPE_FROM = 95;

// Font sizes (points).
const SIZE_BODY = 10;
const SIZE_TITLE = 16;
const SIZE_AGENCY = 9;
const SIZE_HEADER_CODE = 9;
const SIZE_FOOTER_CODE = 8;
// Row heights (points) and how a wrapped line adds to them.
const HEIGHT_AGENCY = 20;
const HEIGHT_TITLE = 30;
const HEIGHT_SUBTITLE = 20;
const HEIGHT_HEADER_MIN = 24;
const HEIGHT_ROW = 18;
const HEIGHT_TOTALS = 20;
const LINE_HEIGHT = 13;
const HEADER_PADDING = 9;
const ROW_PADDING = 5;
// Widths (characters).
const HEADER_MAX = 24;            // a heading wraps beyond this
const BOLD_WIDTH = 1.1;           // bold letters are wider
const CELL_PADDING = 3;           // room around a value (indent and the filter arrow)
const WRAP_ROOM = 2;
const TITLE_SCALE = 1.7;          // a 16-point title against 10-point cells
const SUBTITLE_SCALE = 1.05;
const WIDE_LETTER = 2;            // an East Asian letter takes two columns
const TITLE_CODE_MAX = 70;        // Excel allows 255 characters in a header or footer
const LINK_TEXT_MAX = 45;
const SHEET_NAME_BASE = 28;       // of Excel's 31, room for " 2"
const SHEET_NAME_SHORT = 25;
const SHEET_NAME_TRIES = 99;
const SHEET_SUFFIX_FROM = 2;
const FILE_TITLE_MAX = 80;
// A picture beside the table (pixels).
const PICTURE_MAX = 520;
const PICTURE_HEIGHT = 200;
const PICTURE_GAP_COL = 0.3;
const PICTURE_TOP_LIFT = 0.8;
const PIXELS_PER_CHAR = 7;
const PICTURE_ROOM = 2;
// Print: A4, margins in inches (as the app's exports had them).
const PAPER_A4 = 9;
const MARGIN_SIDE = 0.4;
const MARGIN_EDGE = 0.6;
const MARGIN_BAND = 0.3;
const MARGINS = { left: MARGIN_SIDE, right: MARGIN_SIDE, top: MARGIN_EDGE, bottom: MARGIN_EDGE, header: MARGIN_BAND, footer: MARGIN_BAND } as const;
const SUBTOTAL_SUM = 109;         // SUBTOTAL's sum that skips the rows the filter hides
const PERCENT = 100;
const CENTS = 100;
const EPSILON = 1e-9;
const FRACTION_DIGITS = 2;

const RTL_LANGS = new Set(['he', 'ar', 'fa']);
/** Dates are day/month/year, except year-first where that is how dates are read. */
const YEAR_FIRST = new Set(['ja', 'zh', 'ko']);
const NUMERIC: ReadonlySet<WorkbookColumnType> = new Set(['int', 'number', 'money', 'percent']);
const SUMMABLE: ReadonlySet<WorkbookColumnType> = new Set(['int', 'number', 'money']);

const argb = (hex: string) => ({ argb: `FF${hex}` });
const solid = (hex: string) => ({ type: 'pattern', pattern: 'solid', fgColor: argb(hex) });
const line = (hex: string, style = 'thin') => ({ style, color: argb(hex) });
const box = (hex: string) => ({ top: line(hex), bottom: line(hex), left: line(hex), right: line(hex) });
const font = (extra: Record<string, unknown> = {}) => ({ name: WORKBOOK_FONT, size: SIZE_BODY, color: argb(C.ink), ...extra });

// ── text ────────────────────────────────────────────────────────────────────

// An emoji with its skin tone, variation selector and joined parts. Matches "⚽" in "Noam ⚽" and all of "👍🏽"; rejects "©" (text, not emoji).
// https://regex101.com/?regex=(%3F%3A%5Cp%7BEmoji_Presentation%7D%7C%5Cp%7BExtended_Pictographic%7D%5CuFE0F)%5B%5Cu%7B1F3FB%7D-%5Cu%7B1F3FF%7D%5D%3F%5CuFE0F%3F(%3F%3A%5Cu200D(%3F%3A%5Cp%7BEmoji_Presentation%7D%7C%5Cp%7BExtended_Pictographic%7D)%5B%5Cu%7B1F3FB%7D-%5Cu%7B1F3FF%7D%5D%3F%5CuFE0F%3F)*&flags=gu&testString=Noam%20%E2%9A%BD%0A%F0%9F%91%8D%F0%9F%8F%BD%0ALou%20%C2%A9
const EMOJI = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️)[\u{1F3FB}-\u{1F3FF}]?️?(?:‍(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})[\u{1F3FB}-\u{1F3FF}]?️?)*/gu;
// Variation selectors, the keycap mark and tag letters left after an emoji. Matches the marks of "1️⃣"; rejects "abc".
// https://regex101.com/?regex=%5B%5CuFE0E%5CuFE0F%5Cu20E3%5Cu%7BE0020%7D-%5Cu%7BE007F%7D%5D&flags=gu&testString=1%EF%B8%8F%E2%83%A3%0Aabc
const MARKS = /[︎️⃣\u{E0020}-\u{E007F}]/gu;
// Control characters, and the bidi embeddings and isolates that would turn a cell's text around. Matches the bell in "a\u0007b"; rejects "a b".
// https://regex101.com/?regex=%5B%5Cp%7BCc%7D%5Cu202A-%5Cu202E%5Cu2066-%5Cu2069%5D&flags=gu&testString=a%07b%0Aa%20b
const CONTROL = /[\p{Cc}‪-‮⁦-⁩]/gu;
// A run of white space. Matches "   " in "a   b"; rejects "ab".
// https://regex101.com/?regex=%5Cs%2B&flags=g&testString=a%20%20%20b%0Aab
const SPACES = /\s+/g;
// An East Asian wide letter (Hangul, CJK, full-width forms). Matches "選" of "選手"; rejects "Noam".
// https://regex101.com/?regex=%5B%5Cu1100-%5Cu115F%5Cu2E80-%5CuA4CF%5CuAC00-%5CuD7A3%5CuF900-%5CuFAFF%5CuFE30-%5CuFE4F%5CuFF00-%5CuFF60%5CuFFE0-%5CuFFE6%5D&flags=u&testString=%E9%81%B8%E6%89%8B%0ANoam
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
// What a sheet name may not hold. Matches "/", ":", "[" in "Q1/2027: [draft]"; rejects "Players 2027".
// https://regex101.com/?regex=%5B%5B%5C%5D%3A*%3F%2F%5C%5C'%5D&flags=g&testString=Q1%2F2027%3A%20%5Bdraft%5D%0APlayers%202027
const SHEET_BAD = /[[\]:*?/\\']/g;
// What a file name may not hold on a phone or a computer. Matches "/", ":", "?" in "a/b:c?"; rejects "Players 2027".
// https://regex101.com/?regex=%5B%5C%5C%2F%3A*%3F%22%3C%3E%7C%23%25%7B%7D%5E~%60%5D&flags=g&testString=a%2Fb%3Ac%3F%0APlayers%202027
const FILE_BAD = /[\\/:*?"<>|#%{}^~`]/g;
// Dots and spaces in a file name, folded into one dash. Matches ". " in "a. b"; rejects "ab".
// https://regex101.com/?regex=%5B.%5Cs%5D%2B&flags=g&testString=a.%20b%0Aab
const FILE_GAPS = /[.\s]+/g;

/** The label of an object in a list cell (a linked club, a file). */
const labelOf = (o: object): string => {
  const r = o as Record<string, unknown>;
  const key = ['name', 'clubName', 'label', 'title', 'text'].find((k) => typeof r[k] === 'string' && r[k]);
  return key ? String(r[key]) : '';
};

/**
 * The text of a cell: every letter of every script stays; only emoji and
 * control characters go, and runs of spaces become one.
 */
export function workbookText(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? labelOf(x) : String(x ?? ''))).filter(Boolean).join(', ') : String(v);
  return s.replace(EMOJI, '').replace(MARKS, '').replace(CONTROL, ' ').replace(SPACES, ' ').trim();
}

/** How many character columns a text takes. */
export const textWidth = (s: string): number => Array.from(s).reduce((n, ch) => n + (WIDE.test(ch) ? WIDE_LETTER : 1), 0);

const cut = (s: string, max: number): string => Array.from(s).slice(0, max).join('').trim();
const clip = (s: string, max: number): string => (Array.from(s).length > max ? `${cut(s, max - 1)}…` : s);

/** A sheet name Excel takes: no : \ / ? * [ ] ', at most 31 characters, unique in the workbook. */
export function safeSheetName(name: string, used: Set<string>): string {
  const base = cut(workbookText(name).replace(SHEET_BAD, ' ').replace(SPACES, ' '), SHEET_NAME_BASE) || 'Sheet';
  const tries = [base, ...Array.from({ length: SHEET_NAME_TRIES }, (_, i) => `${cut(base, SHEET_NAME_SHORT)} ${i + SHEET_SUFFIX_FROM}`)];
  const free = tries.find((t) => !used.has(t.toLowerCase()) && t.toLowerCase() !== 'history') ?? `Sheet ${used.size + 1}`;
  used.add(free.toLowerCase());
  return free;
}

/** "<title>-<yyyy-mm-dd>.xlsx": letters of any script kept, nothing a phone or a file system refuses. */
export function workbookFileName(title: string, day: string = israelDate()): string {
  const t = cut(workbookText(title).replace(FILE_BAD, ' ').replace(FILE_GAPS, ' '), FILE_TITLE_MAX).split(' ').filter(Boolean).join('-');
  return `${t || 'export'}-${day}.xlsx`;
}

// ── values ──────────────────────────────────────────────────────────────────

// A calendar day written year first. Matches "2027-06-30"; rejects "30/06/2027".
// https://regex101.com/?regex=%5E(%5Cd%7B4%7D)-(%5Cd%7B2%7D)-(%5Cd%7B2%7D)%24&flags=&testString=2027-06-30%0A30%2F06%2F2027
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
// A calendar day written day first, as the agency writes it. Matches "30/06/2027" and "30.6.2027"; rejects "2027-06-30".
// https://regex101.com/?regex=%5E(%5Cd%7B1%2C2%7D)%5B%2F.%5D(%5Cd%7B1%2C2%7D)%5B%2F.%5D(%5Cd%7B4%7D)%24&flags=&testString=30%2F06%2F2027%0A2027-06-30
const DMY = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/;
// A moment (a stored timestamp). Matches "2026-11-25T10:00:00.000Z"; rejects "2026-11-25".
// https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7DT%5Cd%7B2%7D%3A%5Cd%7B2%7D&flags=&testString=2026-11-25T10%3A00%3A00.000Z%0A2026-11-25
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
// The thousands marks and spaces inside a written number. Matches "," and " " in "1,250 000"; rejects "1250".
// https://regex101.com/?regex=%5B%5Cs%2C%5D&flags=g&testString=1%2C250%20000%0A1250
const NUMBER_MARKS = /[\s,]/g;
// A plain number once the marks are gone. Matches "-1250.5"; rejects "12a".
// https://regex101.com/?regex=%5E-%3F%5Cd%2B(%5C.%5Cd%2B)%3F%24&flags=&testString=-1250.5%0A12a
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
// The link schemes a cell may open. Matches "https://gold-as.com"; rejects "javascript:alert(1)".
// https://regex101.com/?regex=%5E(https%3F%3A%5C%2F%5C%2F%7Cmailto%3A%7Ctel%3A)&flags=i&testString=https%3A%2F%2Fgold-as.com%0Ajavascript%3Aalert(1)
const SAFE_LINK = /^(https?:\/\/|mailto:|tel:)/i;
// An address written without its scheme. Matches "www.gold-as.com"; rejects "gold-as.com".
// https://regex101.com/?regex=%5Ewww%5C.&flags=i&testString=www.gold-as.com%0Agold-as.com
const BARE_WWW = /^www\./i;
// Any white space (a URL has none). Matches " " in "a b"; rejects "ab".
// https://regex101.com/?regex=%5Cs&flags=&testString=a%20b%0Aab
const HAS_SPACE = /\s/;
// A {placeholder} in a fixed word. Matches "{p}" in "Page {p} of {n}"; rejects "Page 1".
// https://regex101.com/?regex=%5C%7B(%5Cw%2B)%5C%7D&flags=g&testString=Page%20%7Bp%7D%20of%20%7Bn%7D%0APage%201
const PLACEHOLDER = /\{(\w+)\}/g;

const utcDay = (y: number, m: number, d: number): Date | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t : null;
};
const fromDay = (s: string): Date | null => {
  const m = DAY.exec(s);
  return m ? utcDay(Number(m[1]), Number(m[2]), Number(m[3])) : null;
};

/** A calendar day as a Date at 00:00 UTC (what Excel reads as that day), or null. */
export function workbookDate(v: unknown): Date | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : utcDay(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (DAY.test(s)) return fromDay(s);
  if (STAMP.test(s)) {
    const t = new Date(s);
    return isNaN(t.getTime()) ? null : fromDay(israelDate(t));   // a moment is the day it was in Israel
  }
  const m = DMY.exec(s);
  return m ? utcDay(Number(m[3]), Number(m[2]), Number(m[1])) : null;
}

/** A number written in a cell, or null: digits with , as the thousands mark. */
const numberOf = (v: unknown): number | null => {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(NUMBER_MARKS, '');
  return PLAIN_NUMBER.test(s) ? Number(s) : null;
};

interface Money { amount: number; currency: string }
const moneyOf = (v: unknown, currency: string): Money | null => {
  if (v && typeof v === 'object' && 'amount' in v) {
    const r = v as { amount: unknown; currency?: unknown };
    const n = numberOf(r.amount);
    return n === null ? null : { amount: n, currency: String(r.currency || currency || '') };
  }
  const n = numberOf(v);
  return n === null ? null : { amount: n, currency };
};

interface Link { text: string; url: string }
const linkOf = (v: unknown): Link | null => {
  const given = v && typeof v === 'object' && 'url' in v ? (v as Link) : null;
  const written = typeof v === 'string' ? v.trim() : '';
  const raw = given ? String(given.url || '') : written;
  const url = BARE_WWW.test(raw) ? `https://${raw}` : raw;
  if (!SAFE_LINK.test(url) || HAS_SPACE.test(url)) return null;
  const bare = url.replace(SAFE_LINK, '');
  const shown = bare.endsWith('/') ? bare.slice(0, -1) : bare;
  return { text: workbookText(given?.text) || clip(shown, LINK_TEXT_MAX), url };
};

const hasCents = (n: number) => Math.abs(n - Math.round(n)) > EPSILON;
const intText = (n: number) => Math.round(n).toLocaleString('en-US');
const centsText = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: FRACTION_DIGITS, maximumFractionDigits: FRACTION_DIGITS });
const amountText = (n: number, cents: boolean) => (cents ? centsText(n) : intText(n));

/** The currency sign of a code (€, $, £, ₪), or the code itself. */
export const currencySign = (code: string): string => (CURRENCY_SYMBOL as Record<string, string>)[code] ?? (code ? `${code} ` : '');
/** Excel's number format for money in a currency: the sign before the number, as the agency writes it. */
export function moneyFormat(code: string, cents = false): string {
  const n = cents ? '#,##0.00' : '#,##0';
  const sign = currencySign(code).split('"').join('');
  return sign ? `"${sign}"${n};-"${sign}"${n}` : n;
}

/** One written cell: its value, its number format, and the text it shows (for the width). */
interface Cell { value: unknown; numFmt?: string; link?: boolean; text: string }
interface CellContext { col: WorkbookColumn; cents: boolean; dateFmt: string; currencies: Set<string> }

/** How each type writes a value; null when the value does not fit (then it is written as text). */
const WRITERS: Record<WorkbookColumnType, (v: unknown, x: CellContext) => Cell | null> = {
  text: () => null,
  int: (v) => {
    const n = numberOf(v);
    return n === null ? null : { value: Math.round(n), numFmt: '#,##0', text: intText(n) };
  },
  number: (v, x) => {
    const n = numberOf(v);
    return n === null ? null : { value: n, numFmt: x.cents ? '#,##0.00' : '#,##0', text: amountText(n, x.cents) };
  },
  money: (v, x) => {
    const m = moneyOf(v, x.col.currency || '');
    if (!m) return null;
    x.currencies.add(m.currency);
    return { value: m.amount, numFmt: moneyFormat(m.currency, x.cents), text: `${currencySign(m.currency)}${amountText(m.amount, x.cents)}` };
  },
  percent: (v, x) => {
    const n = numberOf(v);
    return n === null ? null : { value: n, numFmt: x.cents ? '0.0%' : '0%', text: `${(n * PERCENT).toFixed(x.cents ? 1 : 0)}%` };
  },
  date: (v, x) => {
    const d = workbookDate(v);
    return d ? { value: d, numFmt: x.dateFmt, text: x.dateFmt } : null;
  },
  link: (v) => {
    const l = linkOf(v);
    return l ? { value: { text: l.text, hyperlink: l.url }, link: true, text: l.text } : null;
  },
};

/** A value as text: a yes/no as a tick, a number in a text column as the number, anything else as its words. */
const asText = (v: unknown, type: WorkbookColumnType): Cell => {
  if (typeof v === 'boolean') return { value: v ? '✓' : '', text: v ? '✓' : '' };
  if (type === 'text' && typeof v === 'number') return { value: v, text: String(v) };
  const s = workbookText(v);
  return { value: s, text: s };
};

/** One prepared column: its cells, and how wide and wrapped it is. */
interface Prepared {
  col: WorkbookColumn;
  header: string;
  cells: Cell[];
  width: number;
  wrap: boolean;
  /** The single currency of a money column, '' when mixed or unknown. */
  currency: string;
  mixed: boolean;
  cents: boolean;
  numeric: boolean;
}

/** Whether any value of the column has cents (money, numbers) or a tenth of a percent. */
const anyCents = (col: WorkbookColumn, raws: unknown[]): boolean => raws.some((v) => {
  if (col.type === 'money') { const m = moneyOf(v, ''); return !!m && hasCents(m.amount); }
  const n = numberOf(v);
  if (n === null) return false;
  return hasCents(col.type === 'percent' ? n * PERCENT : n);
});

function prepare(col: WorkbookColumn, rows: Array<Record<string, unknown>>, lang: string): Prepared {
  const raws = rows.map((r) => r[col.key]);
  const x: CellContext = { col, cents: anyCents(col, raws), dateFmt: YEAR_FIRST.has(lang) ? 'yyyy-mm-dd' : 'dd/mm/yyyy', currencies: new Set<string>() };
  const write = WRITERS[col.type] ?? WRITERS.text;
  const cells = raws.map((v): Cell => (v === null || v === undefined || v === '' ? { value: null, text: '' } : write(v, x) ?? asText(v, col.type)));
  const header = workbookText(col.header) || col.key;
  const longest = Math.max(0, ...cells.map((c) => textWidth(c.text)));
  const headerWidth = Math.min(textWidth(header), HEADER_MAX) * BOLD_WIDTH;
  const width = Math.max(WORKBOOK_MIN_WIDTH, Math.min(WORKBOOK_MAX_WIDTH, col.width ?? Math.ceil(Math.max(longest, headerWidth) + CELL_PADDING)));
  const numeric = NUMERIC.has(col.type);
  return {
    col, header, cells, width, wrap: !numeric && longest + WRAP_ROOM > width,
    currency: x.currencies.size === 1 ? [...x.currencies][0] : '', mixed: x.currencies.size > 1, cents: x.cents, numeric,
  };
}

// ── the workbook ────────────────────────────────────────────────────────────

// The part of ExcelJS's objects the builder uses.
interface XCell { value: unknown; numFmt: string; font: unknown; fill: unknown; border: unknown; alignment: unknown }
interface XRow { height: number; getCell(i: number): XCell }
interface XColumn { width: number; letter: string }
interface XSheet {
  getColumn(i: number): XColumn;
  getRow(i: number): XRow;
  getCell(r: number, c: number): XCell;
  mergeCells(top: number, left: number, bottom: number, right: number): void;
  addConditionalFormatting(o: unknown): void;
  addImage(id: number, o: unknown): void;
  autoFilter: unknown;
  pageSetup: unknown;
  headerFooter: unknown;
}
interface XBook {
  creator: string; lastModifiedBy: string; company: string; title: string; created: Date; modified: Date;
  addWorksheet(name: string, o: unknown): XSheet;
  addImage(o: unknown): number;
}

/** Builds the workbook of `spec` with ExcelJS (passed in); the caller writes it to a buffer. */
export function buildWorkbook<W>(ExcelJS: ExcelJsLike<W>, spec: WorkbookSpec): W {
  if (!spec.sheets?.length) throw new Error('a workbook needs at least one sheet');
  const book = new ExcelJS.Workbook();
  const wb = book as unknown as XBook;
  const title = workbookText(spec.title) || 'Gold A&S';
  Object.assign(wb, { creator: 'Gold A&S', lastModifiedBy: 'Gold A&S', company: 'Gold A&S Football Agency', title, created: new Date(), modified: new Date() });
  const rtl = !!spec.rtl || RTL_LANGS.has(spec.lang);
  const used = new Set<string>();
  spec.sheets.forEach((sheet) => addSheet(wb, spec, sheet, { rtl, used, title }));
  return book;
}

interface SheetContext { rtl: boolean; used: Set<string>; title: string }
interface Sides { start: string; end: string; order: string }

function addSheet(wb: XBook, spec: WorkbookSpec, sheet: WorkbookSheet, o: SheetContext) {
  const sides: Sides = o.rtl ? { start: 'right', end: 'left', order: 'rtl' } : { start: 'left', end: 'right', order: 'ltr' };
  const title = workbookText(sheet.title) || o.title;
  const subtitle = workbookText(sheet.subtitle ?? spec.subtitle) || workbookText(fillIn(spec.words.made, { d: spec.madeOn }));
  const agency = workbookText(spec.words.agency) || AGENCY;
  const columns: WorkbookColumn[] = sheet.columns.length ? sheet.columns : [{ key: '_', header: '', type: 'text' }];
  const cols = widenForBand(columns.map((c) => prepare(c, sheet.rows, spec.lang)), title, subtitle, agency);

  const ws = wb.addWorksheet(safeSheetName(sheet.name || title, o.used), {
    properties: { tabColor: argb(C.gold), defaultRowHeight: HEIGHT_ROW },
    views: [{ state: 'frozen', xSplit: 0, ySplit: WORKBOOK_HEADER_ROW, topLeftCell: `A${FIRST}`, activeCell: `A${FIRST}`, rightToLeft: o.rtl, showGridLines: false }],
  });
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; });

  drawBand(ws, cols.length, sides, [
    { row: BAND_AGENCY_ROW, text: agency, font: { size: SIZE_AGENCY, bold: true, color: argb(C.gold) }, height: HEIGHT_AGENCY },
    { row: BAND_TITLE_ROW, text: title, font: { size: SIZE_TITLE, bold: true, color: argb(C.white) }, height: HEIGHT_TITLE },
    { row: BAND_SUBTITLE_ROW, text: subtitle, font: { size: SIZE_BODY, color: argb(C.gold) }, height: HEIGHT_SUBTITLE },
  ]);
  drawHeader(ws, cols, sides);
  drawRows(ws, cols, sheet.rows.length, sides);
  drawTotals(ws, cols, sheet, spec.words.total, sides);
  const lastData = WORKBOOK_HEADER_ROW + sheet.rows.length;
  if (sheet.rows.length) ws.autoFilter = { from: { row: WORKBOOK_HEADER_ROW, column: 1 }, to: { row: lastData, column: cols.length } };
  if (sheet.dataBars && sheet.rows.length > 1) drawDataBars(ws, cols, lastData);
  const pictureWidth = sheet.image?.base64 ? drawPicture(wb, ws, sheet.image, cols.length) : 0;

  // Print: A4, landscape when wide, fit to the width, the header row on every page.
  const wide = cols.reduce((a, c) => a + c.width, 0) + pictureWidth > WORKBOOK_LANDSCAPE_FROM;
  ws.pageSetup = {
    paperSize: PAPER_A4, orientation: wide ? 'landscape' : 'portrait',
    fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
    margins: { ...MARGINS },
    printTitlesRow: `${WORKBOOK_HEADER_ROW}:${WORKBOOK_HEADER_ROW}`,
  };
  ws.headerFooter = headerFooter(spec, title, o.rtl);
}

/** The band is as wide as the table; a short table is widened so the title shows whole. */
function widenForBand(cols: Prepared[], title: string, subtitle: string, agency: string): Prepared[] {
  const need = Math.max(textWidth(title) * TITLE_SCALE, textWidth(subtitle) * SUBTITLE_SCALE, textWidth(agency) * BOLD_WIDTH) + WRAP_ROOM;
  const sum = cols.reduce((a, c) => a + c.width, 0);
  if (sum >= need) return cols;
  const k = need / sum;
  return cols.map((c) => (c.col.width === undefined ? { ...c, width: Math.min(WORKBOOK_MAX_WIDTH, Math.ceil(c.width * k)) } : c));
}

interface BandLine { row: number; text: string; font: Record<string, unknown>; height: number }
function drawBand(ws: XSheet, n: number, sides: Sides, lines: BandLine[]) {
  lines.forEach((b) => {
    if (n > 1) ws.mergeCells(b.row, 1, b.row, n);
    const cell = ws.getCell(b.row, 1);
    cell.value = b.text;
    cell.font = font(b.font);
    cell.fill = solid(C.green);
    cell.alignment = { vertical: 'middle', horizontal: sides.start, readingOrder: sides.order, indent: 1 };
    ws.getRow(b.row).height = b.height;
  });
}

function drawHeader(ws: XSheet, cols: Prepared[], sides: Sides) {
  const head = ws.getRow(WORKBOOK_HEADER_ROW);
  const strong = line(C.goldDark, 'medium');
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = font({ bold: true, color: argb(C.green) });
    cell.fill = solid(C.gold);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true, readingOrder: sides.order };
    cell.border = { top: strong, bottom: strong, left: line(C.goldDark), right: line(C.goldDark) };
  });
  const lines = Math.max(1, ...cols.map((c) => Math.ceil((textWidth(c.header) * BOLD_WIDTH) / Math.max(1, c.width - WRAP_ROOM))));
  head.height = Math.max(HEIGHT_HEADER_MIN, lines * LINE_HEIGHT + HEADER_PADDING);
}

/** Where a cell's value sits: dates and links in the middle, numbers at the end of the line, words at its start. */
function alignOf(c: Prepared, v: Cell, sides: Sides): string {
  if (v.link || c.col.type === 'date') return 'center';
  return c.numeric && typeof v.value === 'number' ? sides.end : sides.start;
}

function drawRows(ws: XSheet, cols: Prepared[], count: number, sides: Sides) {
  const border = box(C.rule);
  const tints = [solid(C.white), solid(C.cream)];
  Array.from({ length: count }).forEach((_, ri) => {
    const row = ws.getRow(FIRST + ri);
    const lines = cols.map((c, ci) => {
      const v = c.cells[ri];
      const cell = row.getCell(ci + 1);
      const horizontal = alignOf(c, v, sides);
      cell.value = v.value;
      if (v.numFmt) cell.numFmt = v.numFmt;
      cell.font = v.link ? font({ underline: true, color: argb(C.goldDark) }) : font();
      cell.fill = tints[ri % tints.length];
      cell.border = border;
      cell.alignment = { vertical: 'middle', horizontal, wrapText: c.wrap, readingOrder: sides.order, ...(horizontal === 'center' ? {} : { indent: 1 }) };
      return c.wrap ? Math.ceil(textWidth(v.text) / Math.max(1, c.width - CELL_PADDING)) : 1;
    });
    const most = Math.max(1, ...lines);
    row.height = most > 1 ? most * LINE_HEIGHT + ROW_PADDING : HEIGHT_ROW;
  });
}

/** The totals row: a live SUBTOTAL per summed column (it follows the filter); money only in one currency. */
function drawTotals(ws: XSheet, cols: Prepared[], sheet: WorkbookSheet, label: string, sides: Sides) {
  const totals = new Set(sheet.totals ?? []);
  const summed = cols.map((c) => totals.has(c.col.key) && SUMMABLE.has(c.col.type) && !c.mixed && sheet.rows.length > 0);
  if (!summed.some(Boolean)) return;
  const lastData = WORKBOOK_HEADER_ROW + sheet.rows.length;
  const row = ws.getRow(lastData + 1);
  const labelAt = summed.findIndex((s) => !s);
  cols.forEach((c, ci) => {
    const cell = row.getCell(ci + 1);
    if (summed[ci]) {
      const letter = ws.getColumn(ci + 1).letter;
      const sum = c.cells.map((x) => x.value).filter((x): x is number => typeof x === 'number').reduce((a, b) => a + b, 0);
      cell.value = { formula: `SUBTOTAL(${SUBTOTAL_SUM},${letter}${FIRST}:${letter}${lastData})`, result: Math.round(sum * CENTS) / CENTS };
      cell.numFmt = c.col.type === 'money' ? moneyFormat(c.currency, c.cents) : numberFormat(c);
      cell.alignment = { vertical: 'middle', horizontal: sides.end, readingOrder: sides.order, indent: 1 };
    } else if (ci === labelAt) {
      cell.value = workbookText(label);
      cell.alignment = { vertical: 'middle', horizontal: sides.start, readingOrder: sides.order, indent: 1 };
    }
    cell.font = font({ bold: true });
    cell.fill = solid(C.goldSoft);
    cell.border = { top: line(C.goldDark, 'medium'), bottom: line(C.goldDark), left: line(C.rule), right: line(C.rule) };
  });
  row.height = HEIGHT_TOTALS;
}
const numberFormat = (c: Prepared) => (c.cents && c.col.type === 'number' ? '#,##0.00' : '#,##0');

function drawDataBars(ws: XSheet, cols: Prepared[], lastData: number) {
  cols.forEach((c, i) => {
    if (!SUMMABLE.has(c.col.type) || c.mixed) return;
    const letter = ws.getColumn(i + 1).letter;
    ws.addConditionalFormatting({
      ref: `${letter}${FIRST}:${letter}${lastData}`,
      rules: [{ type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }], color: argb(C.gold), gradient: true, minLength: 0, maxLength: PERCENT }],
    });
  });
}

/** The picture beside the table (in a right-to-left sheet the columns mirror, so it is still beside it); returns its width in characters. */
function drawPicture(wb: XBook, ws: XSheet, img: WorkbookImage, n: number): number {
  const id = wb.addImage({ base64: img.base64, extension: img.extension });
  const w = Math.min(PICTURE_MAX, img.width || PICTURE_MAX);
  const h = Math.round((img.height || PICTURE_HEIGHT) * (w / (img.width || PICTURE_MAX)));
  ws.addImage(id, { tl: { col: n + PICTURE_GAP_COL, row: WORKBOOK_HEADER_ROW - PICTURE_TOP_LIFT }, ext: { width: w, height: h } });
  return w / PIXELS_PER_CHAR + PICTURE_ROOM;
}

const fillIn = (s: string, v: Record<string, string>) => String(s || '').replace(PLACEHOLDER, (m, k: string) => v[k] ?? '');

/**
 * The printed page's header (the agency, the title) and footer (the day it was
 * made at the start of the line, the page number at its end), as Excel's
 * header and footer codes; & in a text is written &&.
 */
export function headerFooter(spec: Pick<WorkbookSpec, 'words' | 'madeOn'>, title: string, rtl: boolean): { differentFirst: false; oddHeader: string; oddFooter: string } {
  const esc = (s: string) => workbookText(s).split('&').join('&&');
  const sans = (bold = false) => `&"${WORKBOOK_FONT},${bold ? 'Bold' : 'Regular'}"`;
  const made = esc(clip(workbookText(fillIn(spec.words.made, { d: spec.madeOn })), TITLE_CODE_MAX));
  const page = esc(spec.words.page).replace('{p}', '&P').replace('{n}', '&N');
  const agency = `${sans(true)}&${SIZE_HEADER_CODE}&K${C.goldDark}GOLD A&&S`;
  const head = `${sans(true)}&${SIZE_HEADER_CODE}&K${C.ink}${esc(clip(workbookText(title), TITLE_CODE_MAX))}`;
  const madeCode = `${sans()}&${SIZE_FOOTER_CODE}&K${C.muted}${made}`;
  const pageCode = `${sans()}&${SIZE_FOOTER_CODE}&K${C.muted}${page}`;
  // Sections are fixed left/centre/right on paper: the start of a right-to-left line is on the right.
  return {
    differentFirst: false,
    oddHeader: rtl ? `&C${head}&R${agency}` : `&L${agency}&C${head}`,
    oddFooter: rtl ? `&L${pageCode}&R${madeCode}` : `&L${madeCode}&R${pageCode}`,
  };
}
