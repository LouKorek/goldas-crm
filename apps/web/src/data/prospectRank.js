// The ranking weights in the app (wave 5, idea 9, package C): settings/prospectRank
// = { weights: { age, level, minutes, need, contract, progress, passport, profile },
// updatedAt, updatedBy }, each 0..100; a missing document means the defaults.
// An admin saves them (manage_settings), as settings/notifications is written
// today (lib/alerts.js). Golda reads the same document (lib/golda-prospects.js);
// her one-off weights are never saved.
//
//   getWeights()         → the weights (the defaults when none are saved or the read fails)
//   loadWeights()        → { weights, saved, updatedAt, updatedBy, error }: error is true when the
//                          read failed (offline, no access, no answer in 6 s); the weights are then
//                          the defaults, and whether others are saved is unknown
//   saveWeights(weights) (admin) → the weights saved; all at zero is refused
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from 'lib/firebase';
import { currentUserMeta } from 'lib/db';
import { DEFAULT_RANK_WEIGHTS, cleanRankWeights, can } from '@goldas/domain';

const COL = 'settings';
const ID = 'prospectRank';
/** A read that never answers (offline, a dev harness without Firebase) counts as failed. */
const READ_TIMEOUT_MS = 6000;

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

/** The saved weights with who saved them; the defaults when there are none. A failed read says so
 * (error: true) instead of passing the defaults off as "not saved", so a screen never offers to save
 * the defaults over weights it could not read. */
export async function loadWeights() {
  try {
    const snap = await withTimeout(getDoc(doc(db, COL, ID)), READ_TIMEOUT_MS);
    if (snap.exists()) {
      const d = snap.data() || {};
      return { weights: cleanRankWeights(d.weights).weights, saved: true, updatedAt: d.updatedAt || '', updatedBy: d.updatedBy || '', error: false };
    }
    return { weights: { ...DEFAULT_RANK_WEIGHTS }, saved: false, updatedAt: '', updatedBy: '', error: false };
  } catch (e) {
    console.error('prospectRank weights read failed:', e?.message || e);
    return { weights: { ...DEFAULT_RANK_WEIGHTS }, saved: false, updatedAt: '', updatedBy: '', error: true };
  }
}

/** The saved weights, else the defaults. */
export const getWeights = async () => (await loadWeights()).weights;

/** Save the weights (admin only). Each is kept 0..100; all at zero is refused. */
export async function saveWeights(weights) {
  const { email, role } = currentUserMeta();
  if (!can(role, 'manage_settings')) throw new Error('Only an admin can change the ranking weights.');
  const { weights: clean, usedDefaults } = cleanRankWeights(weights);
  if (usedDefaults) throw new Error('At least one weight must be above zero.');
  await setDoc(doc(db, COL, ID), { weights: clean, updatedAt: new Date().toISOString(), updatedBy: email });
  return clean;
}
