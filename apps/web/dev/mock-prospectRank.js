// Harness stand-in for data/prospectRank: the weights live in this page's memory
// (the real module reads settings/prospectRank and falls back to the defaults
// after a timeout when there is no Firebase). ?weights=fail answers as a failed read.
import { DEFAULT_RANK_WEIGHTS, cleanRankWeights, can } from '@goldas/domain';
import { currentUserMeta } from 'lib/db';

let saved = null;
const fail = typeof location !== 'undefined' && new URLSearchParams(location.search).get('weights') === 'fail';
export async function loadWeights() {
  if (fail) return { weights: { ...DEFAULT_RANK_WEIGHTS }, saved: false, updatedAt: '', updatedBy: '', error: true };
  return saved ? { weights: { ...saved.weights }, saved: true, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy, error: false }
    : { weights: { ...DEFAULT_RANK_WEIGHTS }, saved: false, updatedAt: '', updatedBy: '', error: false };
}
export const getWeights = async () => (await loadWeights()).weights;
export async function saveWeights(weights) {
  const { email, role } = currentUserMeta();
  if (!can(role, 'manage_settings')) throw new Error('Only an admin can change the ranking weights.');
  const { weights: clean, usedDefaults } = cleanRankWeights(weights);
  if (usedDefaults) throw new Error('At least one weight must be above zero.');
  saved = { weights: clean, updatedAt: new Date().toISOString(), updatedBy: email };
  return clean;
}
