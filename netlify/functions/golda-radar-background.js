// The market radar's scan (lib/golda-radar.js runRadar), in the background (up
// to 15 minutes) because it searches the web with the model.
//
// Called by golda-radar-cron every three hours, and from System › Health ("run
// now"). A scheduled call outside 07:00 to 22:00 Israel time ends at once and
// records nothing; "run now" scans whatever the hour. Either way the scan asks
// the day's cost ceiling first, and only one runs at a time (a lock in
// app_meta/goldaRadar). It saves findings; it sends nothing: the cards leave
// from the hourly run (golda-briefing.js), one at a time.
//
// Wave 4: { task: 'media' } runs the daily media pass of our players instead
// (lib/golda-media.js runMedia, job 'golda-media'), with a lock of its own
// (app_meta/goldaMedia.lockUntil), so the radar and the pass never wait for
// each other. A scheduled kick ends at once, recording nothing, while
// MEDIA_READY is off, outside the scan hours, or when today's pass already ran
// (app_meta/goldaMedia.lastRunDay, written by runMedia); "run now" always runs
// (while MEDIA_READY is off it records the run as switched off).
//
// The job's notes and summary hold counts only.
const { getDb } = require('./lib/firestore.js');
const { withAuth } = require('./lib/auth.js');
const { runJob } = require('./lib/jobs.js');
const radar = require('./lib/golda-radar.js');
const media = require('./lib/golda-media.js');
const { israelDate } = require('@goldas/domain');

const MEDIA_META = ['app_meta', 'goldaMedia'];
const MEDIA_LOCK_MS = 15 * 60 * 1000;   // a background function's longest run

/**
 * Take the media pass's lock: 'locked', or 'busy' when another pass holds it,
 * or 'today' (nothing taken) when `today` is given and that day's pass already ran.
 */
async function lockMedia(db, now = Date.now(), { today = '' } = {}) {
  const ref = db.collection(MEDIA_META[0]).doc(MEDIA_META[1]);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const m = snap.exists ? (snap.data() || {}) : {};
    if (today && m.lastRunDay === today) return 'today';
    if (Number(m.lockUntil) > now) return 'busy';
    tx.set(ref, { lockUntil: now + MEDIA_LOCK_MS }, { merge: true });
    return 'locked';
  });
}
const unlockMedia = (db) => db.collection(MEDIA_META[0]).doc(MEDIA_META[1]).set({ lockUntil: 0 }, { merge: true }).catch(() => {});

async function mediaPass(scheduled, now, { db: given, mediaLib = media, run = runJob } = {}) {
  if (scheduled && !mediaLib.MEDIA_READY) return { statusCode: 200, body: 'media monitoring is off' };
  if (scheduled && !radar.isScanHour(now)) return { statusCode: 200, body: 'outside the scan hours' };
  const db = given || getDb();
  const lock = await lockMedia(db, now.getTime(), { today: scheduled ? israelDate(now) : '' });
  if (lock === 'today') return { statusCode: 200, body: 'already ran today' };
  if (lock !== 'locked') return { statusCode: 200, body: 'already running' };
  try {
    await run('golda-media', (job) => mediaLib.runMedia(db, now, job, { force: !scheduled }), { trigger: scheduled ? 'schedule' : 'manual' });
  } catch (e) {
    // Only the error's kind: its text could carry a player's name or a page.
    console.error('[golda-media] failed:', (e && (e.code || e.name)) || 'error');
  } finally {
    await unlockMedia(db);
  }
  return { statusCode: 200, body: 'done' };
}

exports.handler = withAuth({ action: 'manage_settings', internal: true }, async (event) => {
  let reason = '';
  let task = '';
  try {
    const body = JSON.parse((event && event.body) || '{}');
    reason = String(body.reason || '');
    task = String(body.task || '');
  } catch { /* none */ }
  const scheduled = reason === 'cron';
  const now = new Date();
  if (task === 'media') return mediaPass(scheduled, now);
  if (scheduled && !radar.isScanHour(now)) return { statusCode: 200, body: 'outside the scan hours' };
  const db = getDb();
  if (!(await radar.lockScan(db, now.getTime()))) return { statusCode: 200, body: 'already running' };
  try {
    await runJob('golda-radar', (job) => radar.runRadar(db, now, job, { force: !scheduled }), { trigger: scheduled ? 'schedule' : 'manual' });
  } catch (e) {
    // runRadar's own failure says only its kind ("radar scan failed: HTTP 529"); any other error's text could carry a name.
    console.error('[golda-radar] failed:', e && /^radar scan failed: /.test(String(e.message)) ? e.message : (e && (e.code || e.name)) || 'error');
  } finally {
    await radar.unlockScan(db);
  }
  return { statusCode: 200, body: 'done' };
});
exports._internal = { mediaPass, lockMedia, unlockMedia, MEDIA_META, MEDIA_LOCK_MS };
