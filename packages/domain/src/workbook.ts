/**
 * The one Excel builder of the agency (wave 2, package A): every workbook
 * Golda sends and every export of the app is made here, so they all follow
 * the owner's rule for files: the Gold A&S look and title, Arial, borders, a
 * frozen header repeated on every printed page, right to left for he/ar/fa,
 * landscape when wide, fit to the page width, column widths from the content,
 * real numbers and dates, and the page number and the day it was made in the
 * footer.
 *
 * Scaffold stub: the shape of WorkbookSpec is frozen (plan 3.3); buildWorkbook
 * is written by package A. ExcelJS is passed in, so this package keeps no
 * dependency on it: the functions bundle it from the root package.json and the
 * web app from its own.
 */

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

export interface WorkbookSheet {
  /** The sheet's name (Excel allows 31 characters, without : \ / ? * [ ]). */
  name: string;
  columns: WorkbookColumn[];
  /** One object per row, keyed by column key; dates as YYYY-MM-DD, money and numbers as numbers. */
  rows: Array<Record<string, unknown>>;
  /** Keys of the columns that get a total row. */
  totals?: string[];
}

/** The fixed words of the file, in its language (lib/golda-langs.js DOC on the server). */
export interface WorkbookWords {
  /** "Page {p} of {n}": the footer's page number, {p} and {n} filled with &P and &N. */
  page: string;
  /** "Made {d}": the footer's date, {d} filled with madeOn. */
  made: string;
  /** The total row's label. */
  total: string;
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

/** Builds the workbook of `spec` with ExcelJS (passed in); the caller writes it to a buffer. */
export function buildWorkbook<W>(ExcelJS: ExcelJsLike<W>, spec: WorkbookSpec): W {
  void ExcelJS;
  void spec;
  throw new Error('buildWorkbook is not built yet');
}
