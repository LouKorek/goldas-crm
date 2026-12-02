// Golda's deal desk (package D of the FIFA wave): the deal simulator
// (simulateDeal from the shared domain; the commission part only for those
// who may see money) and a deal's international transfer checklist with its
// window countdown (shown to all; ticking an item is an edit).
//
// SCAFFOLD (plan 3.1): the tool names, the registry shape and
// openChecklistDeals(data, association) are final; the tools answer "not
// ready" until package D builds them. Registered through lib/golda-fifa.js.
const TOOL_DEFS = [
  { name: 'deal_simulate', description: 'Simulate a deal card by card: window, training compensation, solidarity, totals, documents, regulation pointers and, for admins, the agency commission. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, dealId: { type: 'string' } }, additionalProperties: true } },
  { name: 'transfer_checklist', description: 'Show or update a deal\'s international transfer checklist with the window countdown. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { dealId: { type: 'string' } }, additionalProperties: true } },
];
// Reading for every role; the commission card (money) and ticking an item (edit) are checked inside the tools.
const READ = ['deal_simulate', 'transfer_checklist'];
const ACTIONS = {};

const notReady = (tool) => ({ notReady: true, tool, note: 'This tool is still being built. Tell the writer it is not available yet; do not answer from memory or from the web.' });

/**
 * The open deals in one association whose checklist still has open items,
 * for the closing-window message (lib/transfer-windows.js, merge step).
 * Pure over the loaded data ({ deals, players, clubs }). Not built yet.
 */
function openChecklistDeals(data, association) {
  void data; void association;
  return [];
}

function tools(ctx) {
  void ctx;
  return {
    deal_simulate: async () => notReady('deal_simulate'),
    transfer_checklist: async () => notReady('transfer_checklist'),
  };
}

/** The prompt lines for these tools: none until they are built. */
function section(role) { void role; return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, openChecklistDeals };
