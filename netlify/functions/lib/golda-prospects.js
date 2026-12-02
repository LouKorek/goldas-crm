// Prospect ranking (wave 5, idea 9, package C). The scaffold's stub: the
// registry exports of plan 3.3 with their empty answers, so lib/golda-work.js
// can load it before the package lands. Nothing here reads, writes or sends anything.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), RANK_READY }   (lib/golda-work.js)
//
// Tool (package C): prospect_rank (read). The score is the plain weighted sum of
// @goldas/domain engines/prospectRank.ts over stored fields, never a model's
// opinion; the weights are in settings/prospectRank (an admin sets them on the
// ranking screen). A non-admin never sees a requirement's budget.
//
// RANK_READY hides the package: while it is false TOOL_DEFS, READ and ACTIONS
// are empty, tools() gives none and section() adds no prompt line. The merge
// step flips it.

const RANK_READY = false;

// Package C: prospect_rank (read).
const DEFS = [];
const TOOL_DEFS = RANK_READY ? DEFS : [];
const READ = [];
const ACTIONS = {};

/** The tool implementations ({} while hidden). */
function tools(ctx) {
  return {};
}

/** The prompt lines of this package ('' while hidden). */
function section(role, channel = 'whatsapp') {
  return '';
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, RANK_READY };
