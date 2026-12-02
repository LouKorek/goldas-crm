// Injury tracking (wave 5, idea 7, package B). The scaffold's stub: the exports
// of plan 3.3 with their empty answers, so lib/golda-work.js, the owner's hourly
// chain (golda-briefing.js) and golda-feed can call them before the package
// lands. Nothing here reads, writes or sends anything.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), INJURIES_READY,   (lib/golda-work.js)
//     hintsFor, hintCard, http }
//
//   hintsFor(db, { playerIds?, now })        → InjuryHint[] not dismissed, not logged, for players with no open injury
//   hintCard(db, owner, now, { hour, send, job })
//                                            one card to the owner through nudge() (remember: true), from the
//                                            owner chain right after the mail-offer card; → { sent } ({} when none)
//   http(event, ctx)                         golda-feed ?kind=injuries
//                                              GET  [&playerId=]                 → { hints, canEdit }   any signed-in user
//                                              POST { id: hintId, action: 'dismiss' } needs 'edit'; audited via 'app'
//
// Tools (package B): injury_list (read), injury_review (edit), injury_save (edit).
// Injuries live on players/{id}.injuries[] (@goldas/domain engines/injuries.ts);
// hint state on app_meta/goldaInjuries. Media and matches are hints only: an
// injury is written only after a person's yes. Health data stays in the team.
//
// INJURIES_READY hides the package: while it is false TOOL_DEFS, READ and ACTIONS
// are empty, tools() gives none, section() adds no prompt line, hintCard() sends
// nothing and http() answers 404. The merge step flips it.

const INJURIES_READY = false;

// Package B: injury_list (read), injury_review / injury_save (edit).
const DEFS = [];
const TOOL_DEFS = INJURIES_READY ? DEFS : [];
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

/** The waiting hints (stub: none). */
async function hintsFor(db, { playerIds, now } = {}) {
  return [];
}

/** One injury-hint card to the owner (stub: nothing to propose). */
async function hintCard(db, owner, now, { hour, send, job } = {}) {
  return {};
}

/** golda-feed ?kind=injuries (stub: not there yet). */
async function http(event, ctx) {
  return json(404, { error: 'not found' });
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, INJURIES_READY, hintsFor, hintCard, http };
