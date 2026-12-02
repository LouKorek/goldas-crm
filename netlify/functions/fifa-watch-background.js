// The weekly watch of FIFA's index pages for new editions and circulars
// (FIFA wave, package C). Woken by fifa-watch-cron and by "Run now" in the
// Admin health tab; recorded with runJob('fifa-watch'). It never downloads
// FIFA's PDFs.
//
// SCAFFOLD (plan 3.1): records the run and does nothing else yet.
const { getDb } = require('./lib/firestore.js');
const { withAuth } = require('./lib/auth.js');
const { runJob } = require('./lib/jobs.js');
const { runWatch } = require('./lib/fifa-watch.js');

exports.handler = withAuth({ action: 'manage_settings', internal: true }, async () => {
  const db = getDb();
  const summary = await runJob('fifa-watch', (job) => runWatch(db, new Date(), job));
  return { statusCode: 200, body: JSON.stringify(summary) };
});
