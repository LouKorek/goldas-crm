// The FIFA library screen's server (FIFA wave, package C). The browser never
// reads fifa_documents or fifa_findings itself.
//
//   GET  → { today, documents, findings, watch }       every role (read)
//   POST { action, ... }
//     add        { id?, title, docKey, kind, edition, circularNo, issuedOn,
//                  inForceFrom, topics, pageUrl, pdfUrl, read, readNote,
//                  file }   register a document, or add a file to a row (edit).
//                  The PDF is stored first by the browser's uploadFile.
//     markRead   { id, read: full | part | no, readNote }          (edit)
//     finding    { id, state: open | seen | done | dismissed }     (edit)
//     compare    { id }   the relied-on passages against the previous edition (read)
//     delete     { id }                                             (manage_settings)
const { withAuth, json } = require('./lib/auth.js');
const { getDb } = require('./lib/firestore.js');
const { can, israelDate } = require('@goldas/domain');
const lib = require('./lib/fifa-library.js');
const { listFindings, markFinding } = require('./lib/fifa-findings.js');
const { watchCol } = require('./lib/fifa-watch.js');

const NEEDS = { add: 'edit', markRead: 'edit', finding: 'edit', compare: 'read', delete: 'manage_settings' };

async function view(db, now) {
  const today = israelDate(now);
  const [rows, findings, watch] = await Promise.all([
    lib.listDocuments(db, { today }),
    listFindings(db, { state: 'open' }),
    watchCol(db).get(),
  ]);
  return {
    today,
    documents: rows.map(lib.viewOf),
    findings: findings.filter((f) => f.source === 'fifa-watch' || f.source === 'fifa-library')
      .map((f) => ({ id: f.id, title: f.title, detail: f.detail, severity: f.severity, touches: f.touches || [], createdAt: f.createdAt })),
    watch: watch.docs.map((d) => ({ id: d.id, name: d.data().name || d.id, lastCheckedAt: d.data().lastCheckedAt || '', lastOk: !!d.data().lastOk, listed: Array.isArray(d.data().items) ? d.data().items.length : 0, note: d.data().lastNote || '' })),
  };
}

async function handle(event, ctx, { db = getDb(), now = new Date() } = {}) {
  if (event.httpMethod === 'GET') return json(200, await view(db, now));
  if (event.httpMethod !== 'POST') return json(405, { error: 'GET or POST only' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Bad JSON' }); }
  const action = body && body.action;
  if (!NEEDS[action]) return json(400, { error: 'unknown action' });
  const user = (ctx && ctx.auth && ctx.auth.user) || {};
  if (!can(user.role, NEEDS[action])) return json(403, { error: 'Forbidden' });
  const by = user.email || '';
  try {
    if (action === 'add') return json(200, { document: await lib.addDocument(db, body, { by, now }) });
    if (action === 'markRead') return json(200, await lib.markRead(db, String(body.id || ''), body, { by, now }));
    if (action === 'finding') return json(200, await markFinding(db, String(body.id || ''), body.state, by, now));
    if (action === 'compare') return json(200, await lib.compareWithPrevious(db, String(body.id || ''), { today: israelDate(now) }));
    return json(200, await lib.deleteDocument(db, String(body.id || ''), { by, now }));
  } catch (e) {
    // Messages of these functions name what is wrong with the request, never a stored value.
    return json(400, { error: String((e && e.message) || 'failed').slice(0, 200) });
  }
}

exports.handler = withAuth({ action: 'read' }, (event, ctx) => handle(event, ctx));
exports._internal = { handle, view };
