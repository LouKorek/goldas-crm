// Wave 4's data for the CRM's own screens, through one thin router (plan 3.3,
// D10): the browser never reads player_media or mail_messages itself. Each
// package answers in its own lib; this file only picks the lib by `kind`.
//
//   GET  ?kind=media&playerId=<id>            → lib/golda-media.js http   { mentions, canEdit }   any signed-in user
//   POST { kind: 'media', id, action: 'hide' } → lib/golda-media.js http   needs the right to edit
//   GET  ?kind=offers                          → lib/golda-offers.js http  { offers } ('money'; an empty list otherwise)
//   POST { kind: 'offers', id, action: 'dismiss' } → lib/golda-offers.js http ('money')
//   any other kind                             → 400
//
// The libs check the action of each request with can(); a write is audited
// with via 'app'. While a package is a stub its http answers 404.
const { withAuth, json } = require('./lib/auth.js');
const media = require('./lib/golda-media.js');
const offers = require('./lib/golda-offers.js');

const LIBS = { media, offers };

/** The kind of a request: ?kind= on a GET, the body's kind on a POST; '' when there is none. */
function kindOf(event) {
  const q = (event && event.queryStringParameters) || {};
  if (q.kind) return String(q.kind);
  if (event && event.httpMethod === 'POST') {
    try { return String((JSON.parse(event.body || '{}') || {}).kind || ''); } catch { return ''; }
  }
  return '';
}

async function handle(event, ctx, libs = LIBS) {
  const kind = kindOf(event);
  if (!Object.prototype.hasOwnProperty.call(libs, kind)) return json(400, { error: 'bad request' });
  return libs[kind].http(event, ctx);
}

exports.handler = withAuth({ action: 'read' }, (event, ctx) => handle(event, ctx));
exports._handle = handle;
