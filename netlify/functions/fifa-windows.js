// The transfer windows screen's server (FIFA wave, package B): GET reads every
// association's windows; adding a claim (edit), the FIFA CSV import and
// resolving a conflict (manage_settings) go through POST. The browser never
// reads fifa_windows itself.
//
// SCAFFOLD (plan 3.1): answers "not ready" and reads nothing yet.
const { withAuth, json } = require('./lib/auth.js');

exports.handler = withAuth({ action: 'read' }, async (event) => {
  if (event.httpMethod && event.httpMethod !== 'GET') return json(501, { error: 'not ready', ready: false });
  return json(200, { ready: false, associations: [] });
});
