// Transfer windows (registration periods, RSTP art. 6) as dated, sourced
// claims per association (package B of the FIFA wave): the store
// (fifa_windows, one document per association; fifa_window_imports, one per
// import or manual change), the weekly check, and Golda's tool to add a claim.
// The existing `transfer_windows` tool stays in lib/transfer-windows.js.
//
// SCAFFOLD (plan 3.1 and 3.3): the tool name, the registry shape, the
// collections and loadWindows(db) are final; package B builds the rest.
// Registered through lib/golda-fifa.js.
const WINDOWS = 'fifa_windows';
const IMPORTS = 'fifa_window_imports';

const windowsCol = (db) => db.collection(WINDOWS);
const importsCol = (db) => db.collection(IMPORTS);

/**
 * Every association's windows (AssocWindows[] of the domain's
 * engines/registrationPeriods). Package B makes it fall back to the seed
 * (netlify/functions/data/fifa-windows-seed.json) when the store is empty.
 */
async function loadWindows(db) {
  const snap = await windowsCol(db).get();
  return snap.docs.map((d) => ({ code: d.id, ...d.data() }));
}

/** The weekly check (fifa-windows-background): freshness, conflicts, plausibility. Not built yet. */
async function runWindowsCheck(db, now, job) {
  void db; void now;
  if (job) job.note('Not built yet (FIFA wave, package B): nothing was read or changed.');
  return { built: false };
}

const TOOL_DEFS = [
  { name: 'transfer_windows_set', description: 'Add one dated claim of a registration period with its source, or import FIFA\'s transfer windows CSV sent as a file. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { association: { type: 'string' } }, additionalProperties: true } },
];
const READ = [];
// Adding a claim is an edit; resolving a conflict and the CSV import are checked for manage_settings inside the tool.
const ACTIONS = { transfer_windows_set: 'edit' };

const notReady = (tool) => ({ notReady: true, tool, note: 'This tool is still being built. Tell the writer it is not available yet; do not answer from memory or from the web.' });

function tools(ctx) {
  void ctx;
  return { transfer_windows_set: async () => notReady('transfer_windows_set') };
}

/** The prompt lines for these tools: none until they are built. */
function section(role) { void role; return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, loadWindows, runWindowsCheck, windowsCol, importsCol, WINDOWS, IMPORTS };
