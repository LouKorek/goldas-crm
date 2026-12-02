// Package A of wave 2: an Excel workbook of CRM data, made by Golda and sent
// to the writer (plan section 4). Scaffold stub: the final tool name and input
// schema, registered through lib/golda-files.js; the tool is not built yet.
//
// The tool reads the data itself on the server (source + where), so numbers
// are never retyped by the model; rows mode is for a table that is not one
// collection, its values copied from earlier tool results. The workbook is
// built by buildWorkbook in packages/domain (src/workbook.ts), the same
// builder the app's own exports use.
const { LANGS } = require('./golda-langs.js');

const SOURCES = ['players', 'deals', 'matches', 'requirements', 'tasks', 'contacts', 'payments'];
const COLUMN_TYPES = ['text', 'int', 'number', 'money', 'date', 'percent', 'link'];
const OPS = ['eq', 'ne', 'contains', 'gt', 'gte', 'lt', 'lte', 'in', 'empty', 'notEmpty'];
const MAX_ROWS = 2000;            // above it the tool says how many there are and asks to narrow
const ROWS_MODE_MAX_ROWS = 300;
const ROWS_MODE_MAX_COLS = 12;

const EXCEL_TOOL_DEF = {
  name: 'excel',
  description: 'Make an Excel workbook (.xlsx, Gold A&S design, print-ready) and send it to the writer with your answer; nobody else gets it. ' +
    `source: read the rows here from the CRM (${SOURCES.join(', ')}), filtered by where (the same filter as list), with columns (field keys; header optional, in the writer's language) and sort. ` +
    `Or rows: a table that is not one collection, at most ${ROWS_MODE_MAX_ROWS} rows by ${ROWS_MODE_MAX_COLS} columns, every value copied exactly from tool results you read in this conversation; columns then give each column's header and type. ` +
    `At most ${MAX_ROWS} rows; above that the tool says how many there are, so ask the writer to narrow it. payments and money columns (fee, commission, payments) are for admins only. ` +
    'lang: the language the writer wrote in, when it is one of the enum; any other language → en. Your text with it: one short line on what the file holds and how many rows.',
  input_schema: {
    type: 'object',
    properties: {
      source: { type: 'string', enum: SOURCES, description: 'The CRM data to read; omit when passing rows' },
      where: {
        type: 'array', description: 'source: all must match. Dates compare as YYYY-MM-DD text; on list fields, eq/contains mean "includes".',
        items: { type: 'object', properties: { field: { type: 'string' }, op: { type: 'string', enum: OPS }, value: {} }, required: ['field', 'op'], additionalProperties: false },
      },
      columns: {
        type: 'array', description: 'The columns in reading order. source: field keys (omit for the default columns of the source); rows: one per cell of a row.',
        items: {
          type: 'object',
          properties: {
            key: { type: 'string', description: 'source: the field key; rows: a short id of the column' },
            header: { type: 'string', description: "The heading, in the writer's language" },
            type: { type: 'string', enum: COLUMN_TYPES, description: 'rows: how the cells are written (dates YYYY-MM-DD, numbers as digits)' },
            currency: { type: 'string', description: 'money: the currency code of the column (EUR, USD, ILS); currencies are never added together' },
          },
          required: ['key'], additionalProperties: false,
        },
      },
      sort: { type: 'object', properties: { field: { type: 'string' }, desc: { type: 'boolean' } }, required: ['field'], additionalProperties: false },
      rows: {
        type: 'array', maxItems: ROWS_MODE_MAX_ROWS, description: 'Instead of source: the rows, each a list of cells in the order of columns',
        items: { type: 'array', maxItems: ROWS_MODE_MAX_COLS, items: { type: ['string', 'number', 'null'] } },
      },
      title: { type: 'string', description: "The workbook's title (and file name), in the writer's language" },
      lang: { type: 'string', enum: LANGS },
    },
    additionalProperties: false,
  },
};

const TOOL_DEFS = [EXCEL_TOOL_DEF];
const READ = ['excel'];
const ACTIONS = {};

function tools() {
  return { excel: async () => { throw new Error('excel is not built yet'); } };
}

/** The prompt lines for this package ('' until it is built). */
function section() { return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, EXCEL_TOOL_DEF, SOURCES, COLUMN_TYPES, MAX_ROWS, ROWS_MODE_MAX_ROWS, ROWS_MODE_MAX_COLS };
