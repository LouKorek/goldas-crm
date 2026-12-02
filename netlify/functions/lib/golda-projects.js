// Golda's projects (wave 3, feature 7): a multi-day plan for one player, kept
// in golda_projects. Package A fills this module; until then it is the
// scaffold's stub, wired through lib/golda-work.js, with no tool, no prompt
// line and nothing to read.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), listFor, setStatus }
//
// The shapes are the plan's contracts (plan 3.3): ctx is the one lib/wa-agent.js
// hands every wave 3 module, see lib/golda-work.js.

const TOOL_DEFS = [];
const READ = [];
const ACTIONS = {};

/** The implementations, by tool name. */
function tools(_ctx) { return {}; }

/** The prompt lines of this package ('' for none). */
function section(_role, _channel) { return ''; }

/** The projects a person may see (the app's golda-projects function): none yet. */
async function listFor(_db, _opts = {}) { return []; }

/** Pause, resume or cancel a project from the app: nothing to change yet. */
async function setStatus(_db, _opts = {}) { return null; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, listFor, setStatus };
