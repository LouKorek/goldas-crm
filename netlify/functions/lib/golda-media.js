// Media monitoring (wave 4, idea 8, package C). The scaffold's stub: the
// exports of plan 3.3 with their empty answers, so the briefing, the meeting
// brief, golda-radar-background and golda-feed can call them before the
// package lands. Nothing here reads the web, writes or sends anything.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), MEDIA_READY,   (lib/golda-work.js)
//     runMedia, forBriefing, forPlayers, http }
//
//   runMedia(db, now, job, { client, force })   one pass, from golda-radar-background ({ task: 'media' }),
//                       inside runJob('golda-media') and under the lock app_meta/goldaMedia.lockUntil
//                       that the background takes; → counts only
//   forBriefing({ db, user, now })              → [{ playerId, player, title, host, url, kind, tone, date }]
//                       found in the last 24 hours, at most 5
//   forPlayers(db, playerIds, { days, n })      → { [playerId]: [same rows] }
//   http(event, ctx)                            golda-feed ?kind=media
//
// MEDIA_READY hides the package: lib/golda-work.js is switched on (WORK_READY),
// so this module hides its own tools. While it is false TOOL_DEFS, READ and
// ACTIONS are empty, tools() gives none, section() adds no prompt line and a
// scheduled kick of the pass ends before anything is recorded. The merge step flips it.

const MEDIA_READY = false;

// Package C: player_media (read).
const DEFS = [];
const TOOL_DEFS = MEDIA_READY ? DEFS : [];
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

/** One media pass (stub: switched off, nothing read or written). */
async function runMedia(db, now, job, { client, force } = {}) {
  return { skipped: 'off' };
}

/** The mentions found in the last 24 hours, for this person's briefing (stub: none). */
async function forBriefing({ db, user, now } = {}) {
  return [];
}

/** The latest mentions of these players, for the meeting brief and the tool (stub: none). */
async function forPlayers(db, playerIds = [], { days = 14, n = 2 } = {}) {
  return {};
}

/** golda-feed ?kind=media (stub: not there yet). */
async function http(event, ctx) {
  return json(404, { error: 'not found' });
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, MEDIA_READY, runMedia, forBriefing, forPlayers, http };
