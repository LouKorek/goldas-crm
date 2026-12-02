// The daily transfer checklist marks (FIFA wave, package D): for each open
// deal with a saved checklist and open items, a finding 7, 3 and 1 days
// before its window closes (lib/golda-deal-desk.js checklistFindings), once
// per deal, closing day and mark. Woken by fifa-checklist-cron and by "Run
// now" in the Admin health tab; recorded with runJob('fifa-checklist'). The
// job's notes carry counts only; the findings reach the bell (fifa_update).
const { getDb } = require('./lib/firestore.js');
const { withAuth } = require('./lib/auth.js');
const { runJob } = require('./lib/jobs.js');
const { checklistFindings } = require('./lib/golda-deal-desk.js');

exports.handler = withAuth({ action: 'manage_settings', internal: true }, async () => {
  const db = getDb();
  const summary = await runJob('fifa-checklist', async (job) => {
    const r = await checklistFindings(db, new Date());
    job.note(`${r.checked} deal(s) with a checklist, ${r.added} new finding(s)`);
    return r;
  });
  return { statusCode: 200, body: JSON.stringify(summary) };
});
