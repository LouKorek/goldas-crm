// Offers from mail (wave 4, idea 4, package A). The scaffold's stub: the
// exports of plan 3.3 with their empty answers, so the Gmail sync, the
// briefing, the owner chain, the meeting brief and golda-feed can call them
// before the package lands. Nothing here reads, writes or sends anything.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), OFFERS_READY,   (lib/golda-work.js)
//     signalFor, forBriefing, waitingFor, offerCard, http }
//
//   signalFor({ fields, scan, rec, players, now })   the Gmail sync (lib/mail-store.js) calls it for every
//                       message it stores; → null or the `offer` field (state 'new'). It is awaited and
//                       a throw is caught there, so it may become async; the sync also passes `db`.
//   forBriefing({ db, user, now })                   → [] unless can(user.role, 'money'):
//                       [{ id, club, players[], subject, date }]
//   waitingFor(db, { playerIds, clubIds, role })      → the same rows, for the meeting brief; [] without 'money'
//   offerCard(db, owner, now, { hour, send, job })    one card through nudge() in the owner chain; → { sent }
//   http(event, ctx)                                  golda-feed ?kind=offers
//
// OFFERS_READY hides the package: lib/golda-work.js is switched on (WORK_READY),
// so this module hides its own tools. While it is false TOOL_DEFS, READ and
// ACTIONS are empty, tools() gives none and section() adds no prompt line.
// The merge step flips it.

const OFFERS_READY = false;

// Package A: mail_offers, offer_review, offer_open (all action 'money').
const DEFS = [];
const TOOL_DEFS = OFFERS_READY ? DEFS : [];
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

/** The offer signal of one stored message, or null (stub: never one). */
function signalFor({ fields, scan, rec, players, now } = {}) {
  return null;
}

/** The offers waiting for this person's briefing (stub: none). */
async function forBriefing({ db, user, now } = {}) {
  return [];
}

/** The offers waiting about these players and clubs, for the meeting brief (stub: none). */
async function waitingFor(db, { playerIds = [], clubIds = [], role = '' } = {}) {
  return [];
}

/** One offer card to the owner in the hourly chain (stub: nothing sent). */
async function offerCard(db, owner, now, { hour, send, job } = {}) {
  return {};
}

/** golda-feed ?kind=offers (stub: not there yet). */
async function http(event, ctx) {
  return json(404, { error: 'not found' });
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, OFFERS_READY, signalFor, forBriefing, waitingFor, offerCard, http };
