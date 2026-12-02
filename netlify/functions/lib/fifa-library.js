// The FIFA document library (package C of the FIFA wave): one document per
// edition in fifa_documents (the PDF itself in files/{fileId}/chunks, its
// text for searching), what a new edition touches in the agency's work, and
// Golda's tools to list the library and open a document.
//
// SCAFFOLD (plan 3.1): the tool names, the registry shape, the collection and
// touchedBy(topics, data) are final; package C builds the rest.
// Registered through lib/golda-fifa.js.
const DOCS = 'fifa_documents';

const documentsCol = (db) => db.collection(DOCS);

/** Every library row that is not deleted. */
async function listDocuments(db) {
  const snap = await documentsCol(db).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((d) => !d.deletedAt);
}

/**
 * Which players and deals a change in these topics touches (plan 7.5):
 * { players: [...], deals: [...], screens: [...] }. Pure. Not built yet.
 */
function touchedBy(topics, data) {
  void topics; void data;
  return { players: [], deals: [], screens: [] };
}

const TOOL_DEFS = [
  { name: 'fifa_library', description: 'List or search the agency\'s FIFA document library: title, edition, state, in force from, read or not, link, open findings. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, additionalProperties: true } },
  { name: 'fifa_document', description: 'The stored text of one FIFA library document for an article or a search phrase, with page numbers. Not available yet: it answers notReady.',
    input_schema: { type: 'object', properties: { documentId: { type: 'string' } }, additionalProperties: true } },
];
// Reading for every role.
const READ = ['fifa_library', 'fifa_document'];
const ACTIONS = {};

const notReady = (tool) => ({ notReady: true, tool, note: 'This tool is still being built. Tell the writer it is not available yet; do not answer from memory or from the web.' });

function tools(ctx) {
  void ctx;
  return {
    fifa_library: async () => notReady('fifa_library'),
    fifa_document: async () => notReady('fifa_document'),
  };
}

/** The prompt lines for these tools: none until they are built. */
function section(role) { void role; return ''; }

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, listDocuments, touchedBy, documentsCol, DOCS };
