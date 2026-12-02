// The transfer windows screen's server (FIFA wave, package B). GET reads every
// association's windows (the seed while the store is empty), the open
// findings of the weekly check, the last changes and the agency's open deals
// per association. POST adds a claim (edit), or previews and commits FIFA's
// CSV and resolves sources that disagree (manage_settings). The browser never
// reads fifa_windows itself.
const { withAuth, json } = require('./lib/auth.js');
const { getDb } = require('./lib/firestore.js');
const { can, isClosedStage, associationFor } = require('@goldas/domain');
const fw = require('./lib/fifa-windows.js');
const { listFindings } = require('./lib/fifa-findings.js');

const MAX_CSV = 2 * 1024 * 1024;

/** Open deals per association code, for "My deals" and the drawer. */
async function dealsByAssociation(db, associations) {
  const rows = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  const [deals, clubs] = await Promise.all([db.collection('deals').get().then(rows), db.collection('clubs').get().then(rows)]);
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const out = {};
  for (const d of deals.filter((x) => !x.deletedAt && !isClosedStage(x.stage))) {
    const a = associationFor(associations, { country: (clubById.get(d.clubId) || {}).country });
    if (!a) continue;
    (out[a.code] = out[a.code] || []).push({ id: d.id, playerName: d.playerName || '', clubName: d.clubName || '', stage: d.stage || '' });
  }
  return out;
}

exports.handler = withAuth({ action: 'read' }, async (event, context) => {
  const db = getDb();
  const user = context.auth.user || {};
  const who = user.email || 'unknown';
  if (!event.httpMethod || event.httpMethod === 'GET') {
    const associations = await fw.loadWindows(db);
    const [fromSeed, findings, imports, deals] = await Promise.all([
      fw.storeIsEmpty(db),
      listFindings(db, { state: 'open', source: 'fifa-windows' }).catch(() => []),
      fw.recentImports(db, 10).catch(() => []),
      dealsByAssociation(db, associations).catch(() => ({})),
    ]);
    return json(200, { ready: true, page: fw.FIFA_PAGE, fromSeed, associations, findings, imports, deals });
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'GET or POST' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'bad JSON' }); }
  const action = body.action || 'claim';
  const need = action === 'claim' ? 'edit' : 'manage_settings';
  if (!can(user.role, need)) return json(403, { error: 'Forbidden' });
  try {
    if (action === 'claim') return json(200, await fw.addClaim(db, body, who));
    if (action === 'preview') {
      if (String(body.csv || '').length > MAX_CSV) return json(400, { error: 'the file is too large for FIFA\'s windows CSV' });
      return json(200, await fw.previewCsv(db, body.csv, who));
    }
    if (action === 'commit') return json(200, await fw.commitCsv(db, body.importId, who));
    if (action === 'resolve') return json(200, await fw.resolvePeriod(db, body, who));
    return json(400, { error: `unknown action ${action}` });
  } catch (e) {
    return json(400, { error: e.message });
  }
});
