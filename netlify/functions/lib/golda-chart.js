// Package B of wave 2: a chart as a branded picture, sent to the writer
// (plan section 5). Scaffold stub: the final tool name and input schema,
// registered through lib/golda-files.js; the tool is not built yet.
//
// The picture shares the frame of the visual answers (lib/golda-visual.js:
// drawKit, chrome, placer, renderPages): 1080 wide, JPEG, the same colours and
// fonts, sent as an image (graphic: true). Time runs left to right in every
// language; titles, legend and labels follow the language.
const { LANGS } = require('./golda-langs.js');

const KINDS = ['minutes', 'revenue', 'deal_stages', 'custom'];
const FORMS = ['columns', 'line', 'bars'];
const MAX_SERIES = 3;
const MAX_POINTS = 24;

const CHART_TOOL_DEF = {
  name: 'chart',
  description: 'Draw a chart as a branded picture (Gold A&S colours, 1080 wide) and send it to the writer with your answer; nobody else gets it. ' +
    'kind minutes: a player\'s minutes match by match in a season (playerId; season like 2026/27, default the current one), read here from the CRM. ' +
    'kind revenue: money paid and expected per month, one picture per currency, never added together (from YYYY-MM, months); admins only. ' +
    'kind deal_stages: how many open deals are at each stage, in pipeline order. ' +
    `kind custom: form columns, line or bars, labels (at most ${MAX_POINTS}) and up to ${MAX_SERIES} series of numbers copied exactly from tool results you read in this conversation; a series of money is for admins only. ` +
    'lang: the language the writer wrote in, when it is one of the enum; any other language → en. Your text with it: one short line on what the chart shows and the key numbers.',
  input_schema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: KINDS },
      playerId: { type: 'string', description: 'minutes: the player (id from search/list)' },
      season: { type: 'string', description: 'minutes: the season, like 2026/27; default the current one' },
      from: { type: 'string', description: 'revenue: the first month, YYYY-MM' },
      months: { type: 'integer', minimum: 1, maximum: MAX_POINTS, description: 'revenue: how many months from `from`' },
      form: { type: 'string', enum: FORMS, description: 'custom: columns, a line, or horizontal bars' },
      title: { type: 'string', description: "custom: the heading, in the writer's language; others: optional, replaces the default" },
      subtitle: { type: 'string', description: 'custom: one short line under the heading, e.g. where the numbers are from' },
      labels: { type: 'array', maxItems: MAX_POINTS, items: { type: 'string' }, description: 'custom: the label of each point, in order (time left to right)' },
      series: {
        type: 'array', maxItems: MAX_SERIES, description: 'custom: the numbers, one value per label (null for none)',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: "The series' name for the legend, in the writer's language" },
            values: { type: 'array', maxItems: MAX_POINTS, items: { type: ['number', 'null'] } },
            money: { type: 'boolean', description: 'true when the values are money (admins only)' },
            currency: { type: 'string', description: 'money: the currency code (EUR, USD, ILS)' },
          },
          required: ['values'], additionalProperties: false,
        },
      },
      lang: { type: 'string', enum: LANGS },
    },
    required: ['kind'], additionalProperties: false,
  },
};

const TOOL_DEFS = [CHART_TOOL_DEF];
const READ = ['chart'];
const ACTIONS = {};

function tools() {
  return { chart: async () => { throw new Error('chart is not built yet'); } };
}

/** The prompt lines for this package ('' until it is built). */
function section() { return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, CHART_TOOL_DEF, KINDS, FORMS, MAX_SERIES, MAX_POINTS };
