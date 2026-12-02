// The FIFA library screen's server (FIFA wave, package C): GET lists the
// library and its open findings; registering an uploaded document and
// marking it read (edit) and deleting one (manage_settings) go through POST.
// The browser never reads fifa_documents itself.
//
// SCAFFOLD (plan 3.1): answers "not ready" and reads nothing yet.
const { withAuth, json } = require('./lib/auth.js');

exports.handler = withAuth({ action: 'read' }, async (event) => {
  if (event.httpMethod && event.httpMethod !== 'GET') return json(501, { error: 'not ready', ready: false });
  return json(200, { ready: false, documents: [], findings: [] });
});
