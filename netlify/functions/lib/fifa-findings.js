// "Something changed" items of the FIFA wave: a window's dates that need
// re-confirming, sources that disagree, a new edition in FIFA's library, a
// deal with open checklist items close to a window's end. Packages B, C and D
// write them; the library screen and, after the merge step, the bell read them.
//
// One document per finding in fifa_findings, its id derived from `key`, so
// writing the same finding twice is a no-op (the weekly jobs may run again).
//
//   addFinding(db, { key, source, title, detail, touches, severity })
//   listFindings(db, { state, source })      newest first
//   markFinding(db, id, state, by)            open | seen | done | dismissed
//
// The open ones are mirrored to app_meta/fifaFindings (newest first, short
// fields only) after every change, so the app's bell reads one document
// instead of the collection (the fifa_update alert of engines/alerts.ts).
const crypto = require('crypto');

const FINDINGS = 'fifa_findings';
const SEVERITIES = ['info', 'warning', 'critical'];
const STATES = ['open', 'seen', 'done', 'dismissed'];

const findingsCol = (db) => db.collection(FINDINGS);
const MIRROR = 'fifaFindings';
const MIRROR_MAX = 50;
/** The deal a finding is about, when its touches name one ('deals/<id>'). */
const dealOf = (touches) => {
  const t = (Array.isArray(touches) ? touches : []).find((x) => typeof x === 'string' && x.startsWith('deals/'));
  return t ? t.slice('deals/'.length) : '';
};
/** app_meta/fifaFindings ← the open findings, for the bell. */
async function mirrorOpen(db, now = new Date()) {
  const snap = await findingsCol(db).where('state', '==', 'open').get();
  const open = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, MIRROR_MAX)
    .map((f) => ({ id: f.id, source: f.source || '', title: f.title || '', severity: f.severity || 'info', state: 'open', createdAt: f.createdAt || '', ...(dealOf(f.touches) ? { dealId: dealOf(f.touches) } : {}) }));
  await db.collection('app_meta').doc(MIRROR).set({ open, at: now.toISOString() });
  return open.length;
}
/** A stable document id for a finding's key (keys may hold any character). */
const findingId = (key) => crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 40);

/** Adds a finding once per key. Answers { id, added } (added false when it was already there). */
async function addFinding(db, { key, source = '', title = '', detail = '', touches = [], severity = 'info' } = {}, now = new Date()) {
  if (!key) throw new Error('a finding needs a key');
  if (!title) throw new Error('a finding needs a title');
  const ref = findingsCol(db).doc(findingId(key));
  const snap = await ref.get();
  if (snap.exists) return { id: ref.id, added: false };
  await ref.set({
    key: String(key), source: String(source), title: String(title), detail: String(detail),
    touches: Array.isArray(touches) ? touches : [],
    severity: SEVERITIES.includes(severity) ? severity : 'info',
    state: 'open', createdAt: now.toISOString(), updatedAt: now.toISOString(),
  });
  await mirrorOpen(db, now).catch(() => {});
  return { id: ref.id, added: true };
}

/** Findings in one state (open by default), optionally from one source, newest first. */
async function listFindings(db, { state = 'open', source = null } = {}) {
  let q = findingsCol(db);
  if (state) q = q.where('state', '==', state);
  const snap = await q.get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((f) => !source || f.source === source)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Moves a finding to another state, with who did it. */
async function markFinding(db, id, state, by = '', now = new Date()) {
  if (!STATES.includes(state)) throw new Error(`unknown state ${state}`);
  const ref = findingsCol(db).doc(String(id));
  const snap = await ref.get();
  if (!snap.exists) throw new Error('finding not found');
  await ref.set({ state, updatedAt: now.toISOString(), updatedBy: String(by || '') }, { merge: true });
  await mirrorOpen(db, now).catch(() => {});
  return { id: ref.id, state };
}

module.exports = { addFinding, listFindings, markFinding, mirrorOpen, findingId, SEVERITIES, STATES, FINDINGS, MIRROR };
