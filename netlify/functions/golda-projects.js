// Golda's projects for the CRM's own screens (wave 3, plan 3.3): the project
// card on the player page and the pause / resume / cancel buttons. The
// browser never reads golda_projects itself.
//
//   GET  ?playerId=<id>               → { projects: [...], canEdit }   any signed-in user (read)
//        (no playerId)                → an admin: every project; anyone else: the projects he owns
//   POST { id, status }               → { project }                    needs the right to edit
//        status: 'paused' | 'active' | 'cancelled'; audited with via 'app'
//
// A project is opened only by Golda after the writer's yes (lib/golda-projects.js);
// there is no "create" here on purpose.
const { withAuth, json } = require('./lib/auth.js');
const { getDb, admin } = require('./lib/firestore.js');
const { can } = require('@goldas/domain');
const projects = require('./lib/golda-projects.js');

// A record id: letters, digits, _ and -, 1-80 long. Matches "p_123-ab", rejects "../x" and "".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B1%2C80%7D%24&testString=p_123-ab%0A..%2Fx
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const CONFLICT = { limit_writer: 409, limit_agency: 409, duplicate: 409, closed: 409 };

async function handle(event, ctx, deps = {}) {
  const db = deps.db || getDb();
  const user = ctx.auth.user;
  const editor = !!user && can(user.role, 'edit');

  if (event.httpMethod === 'GET') {
    const playerId = String((event.queryStringParameters || {}).playerId || '');
    if (playerId && !ID.test(playerId)) return json(400, { error: 'bad request' });
    const list = await projects.listFor(db, { role: user.role, email: user.email, playerId: playerId || undefined });
    return json(200, { projects: list, canEdit: editor });
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'bad request' }); }
  if (!body || !ID.test(String(body.id || '')) || !['paused', 'active', 'cancelled'].includes(body.status)) return json(400, { error: 'bad request' });
  if (!editor) return json(403, { error: 'Forbidden' });
  const FieldValue = (deps.admin || admin).firestore.FieldValue;
  const audit = (entry) => db.collection('audit').add({
    ...entry, fields: Object.keys(entry.after || {}), name: '', summary: `Golda project: ${body.status}`,
    by: user.email, byName: user.name || '', via: 'app', at: FieldValue.serverTimestamp(), undone: false,
  });
  const out = await projects.setStatus(db, { id: body.id, status: body.status, who: user, audit, now: deps.now || new Date() });
  if (!out) return json(404, { error: 'not found' });
  if (!out.ok) return json(CONFLICT[out.code] || 400, { error: out.code, ...(out.limit ? { limit: out.limit } : {}) });
  return json(200, { project: out.project });
}

exports.handler = withAuth({ action: 'read' }, (event, ctx) => handle(event, ctx));
exports._handle = handle;
