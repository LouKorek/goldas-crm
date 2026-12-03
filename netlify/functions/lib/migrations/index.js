// Data migrations of the new model. Each migration plans its writes from the
// current data (pure: no write happens while planning), so the admin screen
// can show exactly what will change before anything runs, and the same plan
// is what runs. Each is idempotent and recorded in `migrations/{id}`.
//
//   status(store)        → [{ id, title, status, ranAt, report }]
//   dryRun(store)        → the same, with a fresh report for every pending one
//   run(store, opts)     → runs every pending migration in order; returns { migrations, ran }
//                          A migration whose record is 'running' and was started or updated less
//                          than LOCK_MINUTES ago is not started again: run() throws (another run
//                          holds it); an older 'running' record is a run that died and is taken over.
const MIGRATIONS = [
  require('./001-unify-players.js'),
  require('./002-clubs.js'),
  require('./003-deals.js'),
  require('./004-golda-audit.js'),
  require('./005-golda-numbers.js'),
  require('./006-clean-matches.js'),
  require('./007-eyal-and-hadera-dupes.js'),
  require('./008-kishronot-hadera.js'),
  require('./009-ashdod-squads.js'),
  require('./010-migrate-job-and-times.js'),
  require('./011-deal-money.js'),
  require('./012-contact-kinds.js'),
];

const LOCK_MINUTES = 15;
const msOf = (v) => { const t = Date.parse(v || ''); return Number.isNaN(t) ? null : t; };

/** A run of this migration started or updated less than LOCK_MINUTES ago, by the record. */
function heldByAnother(rec, nowIso) {
  if (!rec || rec.status !== 'running') return false;
  const at = msOf(rec.updatedAt) ?? msOf(rec.startedAt);
  const now = msOf(nowIso);
  return at !== null && now !== null && now - at < LOCK_MINUTES * 60000;
}

async function records(store) {
  const rows = await store.load('migrations');
  return new Map(rows.map((r) => [r.id, r]));
}

async function status(store) {
  const rec = await records(store);
  return MIGRATIONS.map((m) => {
    const r = rec.get(m.id);
    return { id: m.id, title: m.title, status: r?.status || 'pending', ranAt: r?.ranAt || null, report: r?.report || null, error: r?.error || null };
  });
}

async function dryRun(store) {
  const out = await status(store);
  for (const row of out) {
    if (row.status === 'done') continue;
    const m = MIGRATIONS.find((x) => x.id === row.id);
    try {
      const { report } = await m.plan(store);
      row.report = report;
    } catch (e) {
      row.report = { summary: `שגיאה בתכנון: ${e.message}`, notes: [] };
    }
  }
  return out;
}

async function run(store, opts = {}) {
  const { only = null, log = () => {} } = opts;
  const ran = [];
  for (const m of MIGRATIONS) {
    const rec = (await records(store)).get(m.id);
    if (rec?.status === 'done') continue;
    if (only && !only.includes(m.id)) continue;
    if (heldByAnother(rec, store.now())) {
      throw new Error(`${m.id} is already running (since ${rec.updatedAt || rec.startedAt}); not started again for ${LOCK_MINUTES} minutes`);
    }
    log(`${m.id}: planning`);
    store.set('migrations', m.id, { id: m.id, title: m.title, status: 'running', startedAt: store.now(), updatedAt: store.now() });
    await store.flush();
    try {
      const { report, writes } = await m.plan(store);
      for (const [col, docId, data, merge] of writes) store.set(col, docId, data, merge !== false);
      const n = await store.flush();
      store.set('migrations', m.id, { status: 'done', ranAt: store.now(), report, writes: n, error: null });
      await store.flush();
      log(`${m.id}: ${n} writes`);
      ran.push({ id: m.id, writes: n, summary: report.summary });
    } catch (e) {
      store.set('migrations', m.id, { status: 'error', ranAt: store.now(), error: String(e && e.message || e).slice(0, 2000) });
      await store.flush();
      throw e;
    }
  }
  return { migrations: await status(store), ran };
}

async function hasPending(store) {
  return (await status(store)).some((m) => m.status !== 'done');
}

module.exports = { MIGRATIONS, status, dryRun, run, hasPending, LOCK_MINUTES, heldByAnother };
