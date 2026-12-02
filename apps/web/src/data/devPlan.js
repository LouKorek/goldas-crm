// The development plan in the app (wave 5, idea 6, package A). The plan lives
// on players/{id}.devPlan; the card applies a plan draft in the browser with
// the same engine Golda uses (@goldas/domain applyPlanChange) and saves the
// whole plan through updatePlayer (audited, role checked by canEditNow).
//
//   savePlan(player, change) → updatePlayer(player.id, { devPlan })   → { plan, wrote }
//
// A draft that breaks a rule (no amount of money, at most 10 goals, a target
// date not in the past, the lengths) throws the engine's PlanError with its
// code, before anything is written; the card says it in a sentence. Plans are
// for represented players only.
import { applyPlanChange, cleanPlan, israelDate, stageOfPlayer, PlanError } from '@goldas/domain';
import { canEditNow, currentUserMeta } from 'lib/db';
import { updatePlayer } from './players';

/** Apply a plan draft to the player's plan and save it. */
export const savePlan = async (player, change) => {
  if (!canEditNow()) throw new Error('View-only access: you do not have permission to make changes.');
  if (!player || !player.id) throw new PlanError('not_found');
  if (stageOfPlayer(player) !== 'represented') throw new PlanError('not_represented');
  const { email } = currentUserMeta();
  const { plan, wrote } = applyPlanChange(cleanPlan(player.devPlan), { ...change, playerId: player.id },
    { today: israelDate(), by: email, now: new Date().toISOString() });
  await updatePlayer(player.id, { devPlan: plan }, player);
  return { plan, wrote };
};
