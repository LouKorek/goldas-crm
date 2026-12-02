// Player development plan (wave 5, idea 6, package A). The scaffold's stub:
// the registry exports of plan 3.3 with their empty answers, so lib/golda-work.js
// can load it before the package lands. Nothing here reads, writes or sends anything.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), PLAN_READY }   (lib/golda-work.js)
//
// Tools (package A): devplan_get (read), devplan_review (edit), devplan_save (edit).
// The plan lives on players/{id}.devPlan (@goldas/domain engines/devPlan.ts); the
// generic create / update refuse the field (lib/wa-agent.js). A save runs in a
// later message than its review: state.pending.devplan = { draft, armedInTurn, at }.
// None of these tools is given to the player's own Golda.
//
// PLAN_READY hides the package: lib/golda-work.js is switched on (WORK_READY),
// so this module hides its own tools. While it is false TOOL_DEFS, READ and
// ACTIONS are empty, tools() gives none and section() adds no prompt line.
// The merge step flips it.

const PLAN_READY = false;

// Package A: devplan_get (read), devplan_review / devplan_save (edit).
const DEFS = [];
const TOOL_DEFS = PLAN_READY ? DEFS : [];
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

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, PLAN_READY };
