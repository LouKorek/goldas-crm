// The ranking weights in the app (wave 5, idea 9, package C): settings/prospectRank
// = { weights: { age, level, minutes, need, contract, progress, passport, profile },
// updatedAt, updatedBy }, each 0..100; a missing document means the defaults.
// An admin saves them, as settings/notifications is written today.
//
//   getWeights()        → the weights (the defaults when none are saved)
//   saveWeights(weights) (admin)
//
// The scaffold's stub: reads and writes nothing until package C lands.
import { DEFAULT_RANK_WEIGHTS } from '@goldas/domain';

/** The saved weights, else the defaults (stub: the defaults). */
export const getWeights = async () => ({ ...DEFAULT_RANK_WEIGHTS });

/** Save the weights (admin; stub: nothing saved). */
export const saveWeights = async (weights) => null;
