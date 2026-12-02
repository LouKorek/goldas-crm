// Admin: start any scheduled job now, from the Health tab. The jobs with a
// background worker of their own are kicked the way their crons kick them;
// the rest run through ops-background. Answers at once; the run shows up in
// `jobs` within seconds, which the screen listens to.
//
//   POST { job: 'sync-matches' | 'ifa-server-sync' | 'tm-watch' | 'ig-watch' | 'backup' | 'nightly-engines' | 'send-alerts' | 'golda-briefing' | 'gmail-sync' | 'golda-radar' | 'golda-media' | 'golda-research' | 'fifa-windows' | 'fifa-watch' | 'fifa-checklist' }
//
// A worker that runs more than one job is told which in the body, as its cron
// tells it (golda-radar-background: { task: 'media' } is the media pass); the
// other workers get no body, as before.
const { withAuth, json, internalHeaders } = require('./lib/auth.js');

const WORKERS = { 'sync-matches': 'sync-matches-background', 'ifa-server-sync': 'ifa-server-sync-background', 'tm-watch': 'tm-watch-background', 'ig-watch': 'ig-watch-background', 'gmail-sync': 'gmail-sync-background',
  'golda-research': 'golda-research-background' };
WORKERS['golda-radar'] = 'golda-radar-background';   // Golda 3.0: the market radar's scan
WORKERS['golda-media'] = 'golda-radar-background';   // wave 4: the daily media pass, the radar's worker
const BODIES = { 'golda-media': { task: 'media' } };
// The FIFA wave's jobs: the weekly transfer windows check and FIFA library watch, the daily checklist marks.
WORKERS['fifa-windows'] = 'fifa-windows-background';
WORKERS['fifa-watch'] = 'fifa-watch-background';
WORKERS['fifa-checklist'] = 'fifa-checklist-background';
const OPS = new Set(['backup', 'nightly-engines', 'send-alerts', 'golda-briefing', 'meta-onboard']);

exports.handler = withAuth({ action: 'manage_settings' }, async (event, ctx) => {
  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'bad json' }); }
  const job = String(body.job || '');
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  const purpose = `admin-run:${ctx.auth.user.email}`;
  let res;
  if (WORKERS[job] && BODIES[job]) {
    res = await fetch(`${base}/.netlify/functions/${WORKERS[job]}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(await internalHeaders(purpose)) }, body: JSON.stringify(BODIES[job]),
    });
  } else if (WORKERS[job]) {
    res = await fetch(`${base}/.netlify/functions/${WORKERS[job]}`, { method: 'POST', headers: await internalHeaders(purpose) });
  } else if (OPS.has(job)) {
    res = await fetch(`${base}/.netlify/functions/ops-background`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(await internalHeaders(purpose)) }, body: JSON.stringify({ task: job }),
    });
  } else {
    return json(400, { error: `unknown job ${job}` });
  }
  if (!res.ok && res.status !== 202) return json(502, { error: `could not start ${job} (${res.status})` });
  return json(200, { started: job });
});
exports._internal = { WORKERS, BODIES, OPS: [...OPS] };
