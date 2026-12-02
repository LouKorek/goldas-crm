// Golda's national-team eligibility tool (package C of the FIFA wave): it
// runs eligibilityCheck from the shared domain for a player and a target
// association and returns the route, each condition as met, not met or
// cannot be checked, and the sources. Never "eligible" or "not eligible".
//
// SCAFFOLD (plan 3.1): the tool name and the registry shape are final; the
// tool answers "not ready" until package C builds it.
// Registered through lib/golda-fifa.js.
const TOOL_DEFS = [
  { name: 'eligibility_check', description: 'National-team eligibility conditions (FIFA Statutes, RGAS arts 6 to 10) for a player (playerId) and a target association, on the facts entered. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, target: { type: 'string' } }, additionalProperties: true } },
];
// Reading for every role.
const READ = ['eligibility_check'];
const ACTIONS = {};

const notReady = (tool) => ({ notReady: true, tool, note: 'This tool is still being built. Tell the writer it is not available yet; do not answer from memory or from the web.' });

function tools(ctx) {
  void ctx;
  return { eligibility_check: async () => notReady('eligibility_check') };
}

/** The prompt lines for this tool: none until it is built. */
function section(role) { void role; return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section };
