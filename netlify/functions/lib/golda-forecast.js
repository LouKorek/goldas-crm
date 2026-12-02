// Commission forecast (wave 5, idea 10, package D). Admin only (action 'money').
// The scaffold's stub: the exports of plan 3.3 with their empty answers, so
// lib/golda-work.js and golda-feed can call them before the package lands.
// Nothing here reads, writes or sends anything.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), FORECAST_READY,   (lib/golda-work.js)
//     forecastFor, http }
//
//   forecastFor(db, { months, now })   loads deals, players, clubs; injects the lib/golda-deal.js readers;
//                                      → the @goldas/domain forecastCommission result
//   http(event, ctx)                   golda-feed ?kind=forecast
//                                        GET  &months=12              → the engine result ('money'; otherwise 403)
//                                        POST { dealId, terms }        ('money'; validated as commission_review does;
//                                                                       commissionTerms + the legacy commission text
//                                                                       in one audited write, via 'app'; terms: null clears)
//
// Tools (package D): commission_forecast, commission_review, commission_save (all 'money').
// commissionTerms is stripped from deals for a role without 'money' (lib/wa-agent.js)
// and refused by the generic create / update.
//
// FORECAST_READY hides the package: while it is false TOOL_DEFS, READ and ACTIONS
// are empty, tools() gives none, section() adds no prompt line, forecastFor()
// answers an empty forecast and http() answers 404. The merge step flips it.
const { emptyForecast } = require('@goldas/domain');

const FORECAST_READY = false;

// Package D: commission_forecast, commission_review, commission_save ('money').
const DEFS = [];
const TOOL_DEFS = FORECAST_READY ? DEFS : [];
const READ = [];
const ACTIONS = {};

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

/** The tool implementations ({} while hidden). */
function tools(ctx) {
  return {};
}

/** The prompt lines of this package ('' while hidden). */
function section(role, channel = 'whatsapp') {
  return '';
}

/** The forecast over the stored deals (stub: empty). */
async function forecastFor(db, { months, now } = {}) {
  return emptyForecast();
}

/** golda-feed ?kind=forecast (stub: not there yet). */
async function http(event, ctx) {
  return json(404, { error: 'not found' });
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, FORECAST_READY, forecastFor, http };
