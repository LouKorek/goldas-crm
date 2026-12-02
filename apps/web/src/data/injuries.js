// Injuries in the app (wave 5, idea 7, package B). The list lives on
// players/{id}.injuries and is saved through updatePlayer (audited, role
// checked by canEditNow). The hints from media and matches come from the
// server through golda-feed (?kind=injuries); the browser never reads
// player_media or app_meta/goldaInjuries itself. A hint is never saved as an
// injury: a person opens the form from it, checks it and saves it.
//
//   saveInjury(player, injury), removeInjury(player, id) → updatePlayer(...)
//   getHints(playerId?) → { hints, canEdit }, dismissHint(id) → golda-feed
import { cleanInjury, injuriesOf, INJURY_LIMITS } from '@goldas/domain';
import { updatePlayer } from 'data/players';
import { canEditNow, currentUserMeta } from 'lib/db';
import { callFunction, callFunctionJson } from 'lib/api';

// A web page the server sent for a media hint: http(s) only, so a stored
// "javascript:" address can never become a link. Matches "https://news.example/a"; rejects "javascript:x".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%5C%2F%5C%2F%5CS%2B%24&testString=https%3A%2F%2Fnews.example%2Fa%0Ajavascript%3Ax
const WEB = /^https?:\/\/\S+$/;
// A hint id as lib/golda-injuries.js makes it. Matches "media:k1", "match:p1:m3"; rejects "x:1" and "media:../a".
// https://regex101.com/?flavor=javascript&regex=%5E(media%3A%5BA-Za-z0-9_-%5D%2B%7Cmatch%3A%5BA-Za-z0-9_-%5D%2B%3A%5BA-Za-z0-9_-%5D%2B)%24&testString=media%3Ak1%0Amatch%3Ap1%3Am3%0Ax%3A1
const HINT_ID = /^(media:[A-Za-z0-9_-]+|match:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+)$/;

const guard = () => { if (!canEditNow()) throw new Error('View-only access: you do not have permission to make changes.'); };
const newId = () => `inj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const stored = (player) => (Array.isArray(player?.injuries) ? player.injuries : []);
const byDate = (a, b) => String((cleanInjury(b) || {}).date || '').localeCompare(String((cleanInjury(a) || {}).date || ''));

/**
 * Add or update one injury on the player (an id that is already there is an
 * update; no id is a new one). The record is cleaned with the same engine
 * Golda uses; the creator stays, the editor and the time are stamped.
 * Returns the saved record.
 */
export const saveInjury = async (player, injury) => {
  guard();
  if (!player?.id) throw new Error('player needed');
  const list = stored(player);
  const was = injury?.id ? injuriesOf(player).find((i) => i.id === injury.id) : null;
  if (!was && list.length >= INJURY_LIMITS.perPlayer) throw new Error('limit');
  const now = new Date().toISOString();
  const { email } = currentUserMeta();
  const id = was ? was.id : newId();
  const record = cleanInjury({
    ...injury, id,
    createdAt: was?.createdAt || now, createdBy: was?.createdBy || email,
    updatedAt: now, updatedBy: email,
  });
  if (!record) throw new Error('bad injury');
  if (record.status !== 'returned') delete record.returnedAt;
  const next = [record, ...list.filter((x) => !(x && x.id === id))].sort(byDate);
  await updatePlayer(player.id, { injuries: next }, player);
  return record;
};

/** Remove one injury from the player's list. */
export const removeInjury = async (player, id) => {
  guard();
  if (!player?.id || !id) throw new Error('player and injury needed');
  const list = stored(player);
  const next = list.filter((x) => !(x && x.id === id));
  if (next.length === list.length) return null;
  await updatePlayer(player.id, { injuries: next }, player);
  return id;
};

/**
 * The hints waiting for a decision, for one player or all, newest first:
 * { hints: [{ id, playerId, player, kind: 'media'|'match', date, title, host, url, matchIds }], canEdit }.
 * Each one is a report or a pattern, never a confirmed injury.
 */
export const getHints = async (playerId) => {
  const data = await callFunctionJson('golda-feed', { query: { kind: 'injuries', ...(playerId ? { playerId } : {}) } });
  const hints = (Array.isArray(data?.hints) ? data.hints : [])
    .filter((h) => h && HINT_ID.test(String(h.id || '')) && (h.kind === 'media' || h.kind === 'match'))
    .map((h) => ({ ...h, url: typeof h.url === 'string' && WEB.test(h.url) ? h.url : '' }));
  return { hints, canEdit: data?.canEdit === true };
};

/**
 * "Not injured": the hint is dismissed and never suggested again. A hint
 * someone else already decided (404) simply leaves the list.
 */
export const dismissHint = async (id) => {
  const res = await callFunction('golda-feed', { method: 'POST', query: { kind: 'injuries' }, body: { kind: 'injuries', id, action: 'dismiss' } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 404) return { gone: true };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
};
