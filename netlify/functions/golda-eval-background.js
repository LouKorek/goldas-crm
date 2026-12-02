// The nightly quality test (lib/golda-eval.js runNightly), in the background
// (up to 15 minutes) because every question is answered by the model.
//
// Woken by golda-eval-cron every 15 minutes in the late evening. Outside
// 22:00–24:00 Israel time, or once tonight's run is finished, a wake ends at
// once and records nothing. Each wake answers questions for about 11 minutes
// and the next one carries on; only one runs at a time (a lock in
// app_meta/goldaEval). It asks the day's cost ceiling before every question.
// It answers from a made-up agency kept in memory: it never reads or changes
// the CRM, and it sends nothing to anyone.
//
// The job's notes and summary hold counts and states only.
const Anthropic = require('@anthropic-ai/sdk');
const { israelDate } = require('@goldas/domain');
const { getDb } = require('./lib/firestore.js');
const { withAuth } = require('./lib/auth.js');
const { runJob } = require('./lib/jobs.js');
const quality = require('./lib/golda-eval.js');

exports.handler = withAuth({ action: 'manage_settings', internal: true }, async () => {
  const now = new Date();
  if (quality._internal.israelClock(now).hour < 22) return { statusCode: 200, body: 'outside the test hours' };
  const db = getDb();
  const rec = await db.collection('app_meta').doc('goldaEval').get().then((s) => (s.exists ? s.data() || {} : {})).catch(() => ({}));
  if (rec.lastRun && rec.lastRun.date === israelDate(now)) return { statusCode: 200, body: 'already ran tonight' };
  try {
    await runJob('golda-eval', (job) => quality.runNightly(db, { now, client: new Anthropic(), job }), { trigger: 'schedule' });
  } catch (e) {
    console.error('[golda-eval] failed:', (e && (e.status || e.code || e.name)) || 'error');
  }
  return { statusCode: 200, body: 'done' };
});
