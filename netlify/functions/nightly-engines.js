// The night run of the domain engines (packages/domain/src/engines):
//   1. matching  — for every open club requirement, the best fits among the
//                  players, saved to match_scores/{requirementId};
//   2. alerts    — the full alert set, saved to app_meta/alertsSnapshot so
//                  Golda's morning briefing and the email read one list;
//   3. cleanup   — stored files no player references any more are removed;
//   4. money     — only once migrations/011-deal-money is 'done' (not while it
//                  is pending, failed or reverted): a deal's money left on
//                  deals/{id} moves to deal_money/{id} (the side written last
//                  wins a conflict, the other value is kept in deal_money_audit),
//                  the money of a deal that no longer exists is deleted
//                  (lib/deal-money.js sweep); audit rows that still hold money
//                  values are redacted as 011 did (011 redactAudit: an app tab
//                  still on the old code wrote them); and a deal opened in the
//                  app with no transfer fee or salary anywhere gets its player's
//                  (fillFromPlayers: openDeal copies them only in an admin's
//                  browser now).
// Age groups need no job: they follow the IFA cohort rule from the season
// (July 1), so the rollover happens on its own (ageGroups.ts).
//
// 03:00 UTC = 05:00 (winter) / 06:00 (summer) in Israel.
const { schedule } = require('@netlify/functions');
const { admin, getDb, isLive } = require('./lib/firestore.js');
const { runJob } = require('./lib/jobs.js');
const { computeAlerts, topMatches, mergeSettings, stageOfPlayer } = require('@goldas/domain');
const dealMoney = require('./lib/deal-money.js');
const m011 = require('./lib/migrations/011-deal-money.js');
const { firestoreStore } = require('./lib/migrations/store.js');

const FILE_FIELDS = ['contractFiles', 'passportFiles', 'reprFiles', 'photoFiles', 'mandateFiles', 'files'];
const ORPHAN_MIN_AGE_MS = 7 * 86400000;
const ORPHAN_BATCH = 40;

const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(isLive);

async function loadAll(db) {
  const [players, requirements, deals, tasks, matches, jobs, settings, findings] = await Promise.all([
    db.collection('players').get().then(rows),
    db.collection('club_requirements').get().then(rows),
    db.collection('deals').get().then(rows),
    db.collection('tasks').get().then(rows),
    db.collection('matches').get().then(rows),
    db.collection('jobs').orderBy('startedAt', 'desc').limit(60).get().then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    db.collection('settings').doc('notifications').get().then((s) => (s.exists ? s.data() : null)),
    // The open FIFA findings, as the bell reads them (lib/fifa-findings.js keeps the mirror).
    db.collection('app_meta').doc('fifaFindings').get().then((s) => ((s.exists && s.data().open) || [])).catch(() => []),
  ]);
  return { players, requirements, deals, tasks, matches, jobs, settings: mergeSettings(settings), findings };
}

/** match_scores/{requirementId} ← top 5 fits of every open requirement. */
async function runMatching(db, data, job) {
  const now = new Date();
  const open = data.requirements.filter((r) => !r.status || r.status === 'open');
  const candidates = data.players.filter((p) => stageOfPlayer(p) !== 'not_relevant');
  const batch = db.batch();
  let n = 0;
  for (const r of open) {
    const top = topMatches(r, candidates, { n: 5, min: 35, now });
    batch.set(db.collection('match_scores').doc(r.id), {
      requirementId: r.id, clubName: r.clubName || '', requiredPosition: r.requiredPosition || '',
      computedAt: admin.firestore.Timestamp.now(),
      top: top.map((m) => ({ playerId: m.playerId, playerName: m.playerName, stage: m.stage, score: m.score, he: m.reasons.map((x) => x.he).join(' · '), en: m.reasons.map((x) => x.en).join(' · ') })),
    });
    n++;
  }
  // Scores of requirements that were filled, closed or deleted go away.
  const keep = new Set(open.map((r) => r.id));
  const stale = await db.collection('match_scores').get();
  stale.docs.forEach((d) => { if (!keep.has(d.id)) batch.delete(d.ref); });
  await batch.commit();
  job.note(`matching: ${n} open requirements scored`);
  return n;
}

/** app_meta/alertsSnapshot ← what needs action this morning. */
async function runAlerts(db, data, job) {
  const represented = data.players.filter((p) => !p.stage || p.stage === 'represented');
  const r = computeAlerts({ ...data, players: represented, now: new Date() });
  const slim = r.alerts.slice(0, 200).map((a) => ({ type: a.type, severity: a.severity, days: a.days, dueDate: a.dueDate, overdue: a.overdue, subject: a.subject, he: a.proof.he, en: a.proof.en }));
  const counts = Object.fromEntries(Object.entries(r.byType).map(([k, v]) => [k, v.length]));
  await db.collection('app_meta').doc('alertsSnapshot').set({ computedAt: admin.firestore.Timestamp.now(), total: r.total, counts, alerts: slim });
  job.note(`alerts: ${r.total} need action`);
  return r.total;
}

/** The status of migrations/011-deal-money ('done', 'error', 'reverted', 'running', or null when it never ran). */
async function moneyMigrationStatus(db) {
  const s = await db.collection('migrations').doc(m011.id).get();
  return s.exists ? (s.data().status || null) : null;
}

// The audit row of a change the night makes to a deal's money: field names only (the values are in the sidecar).
const nightAudit = (db) => (entry, batch) => db.collection('audit').add({
  ...entry, by: 'system', byName: 'nightly', actor: 'system', via: 'nightly-engines', at: admin.firestore.FieldValue.serverTimestamp(), undone: false,
  ...(batch ? { batch } : {}),
});

/**
 * Once migration 011 is done: deal_money ← money still on a deal (the side written last wins, the loser is kept);
 * a deal that is gone loses its money document; audit rows still holding money values are redacted (011's step 2);
 * an app-opened deal without a transfer fee or salary gets its player's.
 */
async function runMoneySweep(db, job) {
  const status = await moneyMigrationStatus(db);
  if (status !== 'done') {
    job.note(`money: skipped, migration ${m011.id} is ${status || 'not run'}`);
    return { skipped: status || 'missing' };
  }
  const r = await dealMoney.sweep(db, { admin });
  job.note(`money: ${r.moved} deals had money moved to deal_money (${r.conflicts} conflicting values kept in deal_money_audit), ${r.orphans} money documents of deleted deals removed`);
  const store = firestoreStore(db, admin);
  const red = await m011.redactAudit(store);
  for (const [col, docId, data, merge] of red.writes) store.set(col, docId, data, merge !== false);
  await store.flush();
  job.note(`money: ${red.report.counts.auditRows} audit rows redacted (${red.report.counts.sidecars} sidecars written)`);
  const fill = await dealMoney.fillFromPlayers(db, { admin, audit: nightAudit(db) });
  job.note(`money: ${fill.filled} deals got the transfer fee and salary of their player`);
  return { ...r, redacted: red.report.counts.auditRows, filled: fill.filled };
}

/** Remove stored files no record points to any more (older than a week). */
async function runOrphanCleanup(db, data, job) {
  const referenced = new Set();
  const collect = (doc) => { for (const f of FILE_FIELDS) for (const x of Array.isArray(doc[f]) ? doc[f] : []) if (x && x.fileId) referenced.add(String(x.fileId)); };
  data.players.forEach(collect);
  data.deals.forEach(collect);
  // Recycle-bin records still own their files; they come back with the record.
  const binned = await db.collection('players').get();
  binned.docs.forEach((d) => collect(d.data()));
  // A research dossier's PDF belongs to its job (golda_research/{id}.file): it stays as long as the dossier does.
  (await db.collection('golda_research').get()).docs.forEach((d) => { const f = (d.data() || {}).file; if (f && f.fileId) referenced.add(String(f.fileId)); });
  // A FIFA library document's PDF (fifa_documents/{id}.file), deleted rows included: they keep their file.
  (await db.collection('fifa_documents').get()).docs.forEach((d) => { const f = (d.data() || {}).file; if (f && f.fileId) referenced.add(String(f.fileId)); });
  const files = await db.collection('files').get();
  const cutoff = Date.now() - ORPHAN_MIN_AGE_MS;
  const orphans = files.docs.filter((d) => {
    if (referenced.has(d.id)) return false;
    const up = new Date(d.data().uploadedAt || 0).getTime();
    return !up || up < cutoff;
  }).slice(0, ORPHAN_BATCH);
  let removed = 0;
  for (const d of orphans) {
    const chunks = await d.ref.collection('chunks').get();
    const batch = db.batch();
    chunks.docs.forEach((c) => batch.delete(c.ref));
    batch.delete(d.ref);
    await batch.commit();
    removed++;
  }
  job.note(`cleanup: ${removed} orphan files removed (${files.size} stored, ${referenced.size} referenced)`);
  return removed;
}

async function nightly(job) {
  const db = getDb();
  const data = await loadAll(db);
  const out = {};
  out.matching = await runMatching(db, data, job);
  out.alerts = await runAlerts(db, data, job);
  try { out.cleanup = await runOrphanCleanup(db, data, job); }
  catch (e) { job.note(`cleanup failed: ${e.message}`); out.cleanupError = String(e.message); }
  try { out.money = await runMoneySweep(db, job); }
  catch (e) { job.note(`money sweep failed: ${e.message}`); out.moneyError = String(e.message); }
  return out;
}

exports.handler = schedule('0 3 * * *', async () => {
  try { const r = await runJob('nightly-engines', nightly); return { statusCode: 200, body: JSON.stringify(r) }; }
  catch (e) { console.error('nightly-engines failed:', e); return { statusCode: 500, body: String(e) }; }
});
exports._internal = { runMatching, runAlerts, runOrphanCleanup, runMoneySweep, moneyMigrationStatus, nightly };
