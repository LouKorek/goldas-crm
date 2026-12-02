// The weekly transfer windows check (FIFA wave, package B): freshness of the
// dates on record, sources that disagree, and the art. 6(2) plausibility
// check, each as a finding. Woken by fifa-windows-cron and by "Run now" in
// the Admin health tab; recorded with runJob('fifa-windows'). The job's notes
// carry counts only. One WhatsApp update goes to the admins when there is a
// new finding (lib/fifa-windows.js runWindowsCheck).
const { getDb } = require('./lib/firestore.js');
const { withAuth } = require('./lib/auth.js');
const { runJob } = require('./lib/jobs.js');
const { runWindowsCheck } = require('./lib/fifa-windows.js');

exports.handler = withAuth({ action: 'manage_settings', internal: true }, async () => {
  const db = getDb();
  const summary = await runJob('fifa-windows', (job) => runWindowsCheck(db, new Date(), job));
  return { statusCode: 200, body: JSON.stringify(summary) };
});
