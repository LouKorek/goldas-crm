// The registry of Golda's long work (wave 3): projects that run over days
// (lib/golda-projects.js) and the notes of a call recording (lib/golda-calls.js);
// wave 4 adds offers from mail (lib/golda-offers.js), the meeting brief on
// request (lib/golda-meeting-brief.js) and media monitoring (lib/golda-media.js);
// wave 5 the development plan (lib/golda-devplan.js), injuries
// (lib/golda-injuries.js), the prospect ranking (lib/golda-prospects.js) and
// the commission forecast (lib/golda-forecast.js).
// Each package keeps its tools in its own module, of the same shape as the
// FIFA wave's (lib/golda-fifa.js) and wave 2's (lib/golda-files.js):
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel) }
//
//   TOOL_DEFS  the tool definitions offered to the model
//   READ       names open to every role (reading)
//   ACTIONS    { name: action } for the rest, checked with can(role, action)
//   tools(ctx) the implementations, ctx =
//              { db, admin, identity, role, can, channel, session, state, media, lang, audit, turnId }
//                state.pending   the shared drafts bag of this conversation (wa_sessions/{key}.pending):
//                                { project?: { draft, armedInTurn, at }, call?: { draft, armedInTurn, at },
//                                  offer?: { draft, armedInTurn, at },
//                                  devplan?: { draft, armedInTurn, at }, injury?: { draft, armedInTurn, at },
//                                  commission?: { draft, armedInTurn, at } };
//                                change it in place, the worker saves it after the turn. An entry
//                                older than 24 hours is expired: the tool that finds it deletes it.
//                                A saving tool refuses while armedInTurn === turnId (the yes comes
//                                in a later message, as with outreach_log).
//                state.changed   set it to true after a write
//                media           the message's file ({ buffer, mimeType, filename }), or for a call
//                                recording { transcript, recording: { minutes, engine } }; null when none
//                lang            the writer's language guessed from the message's letters
//                audit(entry, batch?)  writes one audit row ({ action, collection, docId, before, after })
//                                marked via 'golda', actor 'golda'; the rows written with the same
//                                batch id are undone together by one undo_last, newest first
//                turnId          this message's turn number (session.turn)
//   section(role, channel)  the lines this package adds to the prompt ('' for none)
//
// lib/wa-agent.js wires this file once; a package changes only its own
// module, never this file or wa-agent.js. WORK_READY switches the tools on
// (on since the wave 3 merge): with it false they are checked on load but
// hidden, so no definition reaches the model, no implementation can be run
// and no prompt line is added. Since it is on, a package that is not ready
// hides itself with its own flag (wave 4: OFFERS_READY, BRIEF_TOOL_READY,
// MEDIA_READY; wave 5: PLAN_READY, INJURIES_READY, RANK_READY, FORECAST_READY):
// empty TOOL_DEFS, READ and ACTIONS, no tools, no section.
// The player's own Golda (lib/golda-player.js) gets none of these tools.
const { ACTIONS: PERMISSION_ACTIONS } = require('@goldas/domain');

const WORK_READY = true;

const MODULES = [
  require('./golda-projects.js'),   // A: projects, plan and tools (B: their follow-up, lib/golda-project-run.js)
  require('./golda-calls.js'),      // C: call recordings
  require('./golda-offers.js'),     // wave 4 A: offers from mail (OFFERS_READY)
  require('./golda-meeting-brief.js'), // wave 4 B: the meeting brief on request (BRIEF_TOOL_READY)
  require('./golda-media.js'),      // wave 4 C: media monitoring (MEDIA_READY)
  require('./golda-devplan.js'),    // wave 5 A: the development plan (PLAN_READY)
  require('./golda-injuries.js'),   // wave 5 B: injuries (INJURIES_READY)
  require('./golda-prospects.js'),  // wave 5 C: the prospect ranking (RANK_READY)
  require('./golda-forecast.js'),   // wave 5 D: the commission forecast, admin only (FORECAST_READY)
];

const ALL_DEFS = MODULES.flatMap((m) => m.TOOL_DEFS);
const ALL_READ = MODULES.flatMap((m) => m.READ);
const ALL_ACTION = Object.assign({}, ...MODULES.map((m) => m.ACTIONS));

// A name defined twice, a tool that is neither read nor guarded by an action,
// an action can() does not know, a name another registry already has, or a
// definition the model cannot take is a mistake in a package module: fail on
// load, not in a chat. lib/wa-agent.js checks the names against its own tools too.
{
  const names = ALL_DEFS.map((t) => t.name);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length) throw new Error(`golda-work: tool defined twice: ${twice.join(', ')}`);
  const open = names.filter((n) => !ALL_READ.includes(n) && !ALL_ACTION[n]);
  if (open.length) throw new Error(`golda-work: tool with no permission: ${open.join(', ')}`);
  const both = names.filter((n) => ALL_READ.includes(n) && ALL_ACTION[n]);
  if (both.length) throw new Error(`golda-work: tool both open to read and guarded: ${both.join(', ')}`);
  const unknown = Object.entries(ALL_ACTION).filter(([, a]) => !PERMISSION_ACTIONS.includes(a)).map(([n, a]) => `${n} (${a})`);
  if (unknown.length) throw new Error(`golda-work: unknown permission action: ${unknown.join(', ')}`);
  const stray = [...ALL_READ, ...Object.keys(ALL_ACTION)].filter((n) => !names.includes(n));
  if (stray.length) throw new Error(`golda-work: permission for a tool that is not defined: ${stray.join(', ')}`);
  const { FIFA_TOOL_DEFS } = require('./golda-fifa.js');
  const { MODULES: FILE_MODULES } = require('./golda-files.js');
  const others = [...FIFA_TOOL_DEFS, ...FILE_MODULES.flatMap((m) => m.TOOL_DEFS)];
  const taken = names.filter((n) => others.some((t) => t.name === n));
  if (taken.length) throw new Error(`golda-work: name already used by another registry: ${taken.join(', ')}`);
  const bad = ALL_DEFS.filter((t) => !/^[a-z][a-z0-9_]*$/.test(t.name) || !t.description || !t.input_schema || t.input_schema.type !== 'object');
  if (bad.length) throw new Error(`golda-work: malformed definition: ${bad.map((t) => t.name).join(', ')}`);
}

const WORK_TOOL_DEFS = WORK_READY ? ALL_DEFS : [];
const WORK_READ_TOOLS = WORK_READY ? ALL_READ : [];
const WORK_TOOL_ACTION = WORK_READY ? ALL_ACTION : {};

/** Every package's implementations, for createTools in lib/wa-agent.js ({} while hidden). */
function workTools(ctx) {
  if (!WORK_READY) return {};
  return Object.assign({}, ...MODULES.map((m) => m.tools(ctx)));
}

/** The prompt lines of every package, for this role and channel ('' while hidden or none is built). */
function workSection(role, channel = 'whatsapp') {
  if (!WORK_READY) return '';
  return MODULES.map((m) => m.section(role, channel)).filter(Boolean).join('\n');
}

module.exports = { WORK_READY, WORK_TOOL_DEFS, WORK_READ_TOOLS, WORK_TOOL_ACTION, workTools, workSection, MODULES };
