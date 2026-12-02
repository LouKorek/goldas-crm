// Golda's call notes (wave 3, feature 8): what a call recording says, saved
// after the writer's yes. Package C fills this module; until then it is the
// scaffold's stub, wired through lib/golda-work.js, with no tool and no prompt line.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel) }

const TOOL_DEFS = [];
const READ = [];
const ACTIONS = {};

/** The implementations, by tool name. */
function tools(_ctx) { return {}; }

/** The prompt lines of this package ('' for none). */
function section(_role, _channel) { return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section };
