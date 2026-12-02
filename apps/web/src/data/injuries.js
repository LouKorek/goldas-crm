// Injuries in the app (wave 5, idea 7, package B). The list lives on
// players/{id}.injuries and is saved through updatePlayer (audited, role
// checked by canEditNow). The hints from media and matches come from the
// server through golda-feed (?kind=injuries); the browser never reads
// player_media or app_meta/goldaInjuries itself. A hint is never saved as an injury.
//
//   saveInjury(player, injury), removeInjury(player, id) → updatePlayer(...)
//   getHints(playerId?) → { hints, canEdit }, dismissHint(id) → golda-feed
//
// The scaffold's stub: reads and writes nothing until package B lands.

/** Add or update one injury on the player (stub: nothing saved). */
export const saveInjury = async (player, injury) => null;

/** Remove one injury from the player (stub: nothing saved). */
export const removeInjury = async (player, id) => null;

/** The hints waiting for a decision, for one player or all (stub: none). */
export const getHints = async (playerId) => ({ hints: [], canEdit: false });

/** "Not injured": the hint is dismissed (stub: nothing changed). */
export const dismissHint = async (id) => null;
