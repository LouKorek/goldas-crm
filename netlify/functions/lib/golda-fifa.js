// The registry of Golda's FIFA tools. Each package of the FIFA wave keeps its
// tools in its own module, which exports the same shape:
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role) }
//
//   TOOL_DEFS  the tool definitions offered to the model
//   READ       names open to every role (reading)
//   ACTIONS    { name: action } for the rest, checked with can(role, action)
//   tools(ctx) the implementations, ctx = { db, identity, role, can, channel, state, media }
//              (media: the file sent with this WhatsApp message, e.g. FIFA's windows CSV)
//   section(role)  the lines this package adds to the prompt ('' for none)
//
// lib/wa-agent.js wires this file once; a package changes only its own
// module, never this file or wa-agent.js. The player's own Golda
// (lib/golda-player.js) gets none of these tools.
const MODULES = [
  require('./golda-training-rewards.js'),   // A: training compensation and solidarity
  require('./fifa-windows.js'),             // B: transfer windows (transfer_windows_set)
  require('./fifa-library.js'),             // C: the FIFA library
  require('./golda-eligibility.js'),        // C: national-team eligibility
  require('./golda-deal-desk.js'),          // D: deal simulator and transfer checklist
];

const FIFA_TOOL_DEFS = MODULES.flatMap((m) => m.TOOL_DEFS);
const FIFA_READ_TOOLS = MODULES.flatMap((m) => m.READ);
const FIFA_TOOL_ACTION = Object.assign({}, ...MODULES.map((m) => m.ACTIONS));

// A name defined twice, or a tool that is neither read nor guarded by an
// action, is a mistake in a package module: fail on load, not in a chat.
{
  const names = FIFA_TOOL_DEFS.map((t) => t.name);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length) throw new Error(`golda-fifa: tool defined twice: ${twice.join(', ')}`);
  const open = names.filter((n) => !FIFA_READ_TOOLS.includes(n) && !FIFA_TOOL_ACTION[n]);
  if (open.length) throw new Error(`golda-fifa: tool with no permission: ${open.join(', ')}`);
}

/** Every package's implementations, for createTools in lib/wa-agent.js. */
function fifaTools(ctx) {
  return Object.assign({}, ...MODULES.map((m) => m.tools(ctx)));
}

/** The prompt lines of every package, for this role ('' while none is built). */
function fifaSection(role) {
  return MODULES.map((m) => m.section(role)).filter(Boolean).join('\n');
}

module.exports = { FIFA_TOOL_DEFS, FIFA_READ_TOOLS, FIFA_TOOL_ACTION, fifaTools, fifaSection };
