// Golda's tools for training compensation and solidarity (package A of the
// FIFA wave): they run trainingCompensation and solidarityContribution from
// the shared domain for a player in the CRM or for typed facts, and return
// the per-club lines, the total, the sources, the assumptions and the notes.
//
// SCAFFOLD (plan 3.1): the tool names and the registry shape are final; the
// tools answer "not ready" and section() adds nothing to the prompt until
// package A builds them. Registered through lib/golda-fifa.js.
const TOOL_DEFS = [
  { name: 'training_compensation', description: 'Training compensation estimate under RSTP Annexe 4 for a player (playerId) and a move. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { playerId: { type: 'string' } }, additionalProperties: true } },
  { name: 'solidarity_contribution', description: 'Solidarity contribution split under RSTP Annexe 5 for a player (playerId) and a transfer fee. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { playerId: { type: 'string' } }, additionalProperties: true } },
];
// Reading for every role.
const READ = ['training_compensation', 'solidarity_contribution'];
const ACTIONS = {};

const notReady = (tool) => ({ notReady: true, tool, note: 'This tool is still being built. Tell the writer it is not available yet; do not answer from memory or from the web.' });

function tools(ctx) {
  void ctx;
  return {
    training_compensation: async () => notReady('training_compensation'),
    solidarity_contribution: async () => notReady('solidarity_contribution'),
  };
}

/** The prompt lines for these tools: none until they are built. */
function section(role) { void role; return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section };
