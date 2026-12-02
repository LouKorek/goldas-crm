// The development plan in the app (wave 5, idea 6, package A). The plan lives
// on players/{id}.devPlan; the card applies a plan draft in the browser with
// the same engine Golda uses (@goldas/domain applyPlanChange) and saves the
// whole plan through updatePlayer (audited, role checked by canEditNow).
//
//   savePlan(player, change) → updatePlayer(player.id, { devPlan })
//
// The scaffold's stub: writes nothing until package A lands.

/** Apply a plan draft to the player's plan and save it (stub: nothing saved). */
export const savePlan = async (player, change) => null;
