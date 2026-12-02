// Golda wave 4 in the app: the media mentions of a player (player_media) and
// the offers Golda found in the agency mail (mail_messages.offer). The browser
// never reads either collection itself: both go through the signed-in
// golda-feed function, which routes ?kind=media to lib/golda-media.js and
// ?kind=offers to lib/golda-offers.js. Those apply the permissions (any
// signed-in user reads mentions, an editor hides one; offers are admin only
// and come back as an empty list for anyone else) and audit every change.
import { callFunction, callFunctionJson } from 'lib/api';

/** A time the server sent (ISO text, YYYY-MM-DD, milliseconds or a serialized Timestamp) as milliseconds, or 0. */
export const feedTime = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const n = Date.parse(v); return Number.isNaN(n) ? 0 : n; }
  const s = v._seconds ?? v.seconds;
  return typeof s === 'number' ? s * 1000 : 0;
};

const isWebUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);

/**
 * One player's media mentions, newest first: { mentions, canEdit, lastRun }.
 * A mention: { id, title, summary, url, host, date (YYYY-MM-DD), kind, tone, foundAt }.
 * Hidden rows and rows without a web address are left out. `lastRun` is the
 * last media pass when the server sends it (lastRunAt or lastRunDay), else null.
 */
export const fetchMedia = async (playerId) => {
  const data = await callFunctionJson('golda-feed', { query: { kind: 'media', playerId } });
  const list = Array.isArray(data?.mentions) ? data.mentions : [];
  const mentions = list
    .filter((m) => m && (m.id || m.key) && !m.hidden && isWebUrl(m.url))
    .map((m) => ({ ...m, id: m.id || m.key }))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || feedTime(b.foundAt) - feedTime(a.foundAt));
  return { mentions, canEdit: data?.canEdit === true, lastRun: data?.lastRunAt || data?.lastRunDay || null };
};

// A change the server answers 404 (the row is gone) or 409 (already decided
// by someone else) needs nothing more: the row simply leaves the list.
const post = async (body) => {
  const res = await callFunction('golda-feed', { method: 'POST', query: { kind: body.kind }, body });
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 || res.status === 409) return { gone: true };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
};

/** "Not about this player" (id = the mention key): the page is hidden and never stored again for him. */
export const hideMention = (id) => post({ kind: 'media', id, action: 'hide' });

/**
 * The offers from mail waiting for an admin, newest first (the strip shows the
 * first few, so the latest mail is never behind "Show all"): { offers, address }. An offer as lib/golda-offers.js
 * sends it: { id (the Gmail id), club, clubId, from, players: [{ id, name }],
 * subject, date, at, state, gmail (the link to the mail) }; players become
 * their names here. `address` is the connected mailbox when the server sends
 * it, for a Gmail link built here when `gmail` is missing.
 */
export const fetchMailOffers = async () => {
  const data = await callFunctionJson('golda-feed', { query: { kind: 'offers' } });
  const list = Array.isArray(data?.offers) ? data.offers : [];
  const offers = list
    .filter((o) => o && o.id && !['dismissed', 'opened'].includes(o.state))
    .map((o) => ({
      ...o,
      players: (Array.isArray(o.players) ? o.players : []).map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean),
      gmailUrl: isWebUrl(o.gmail) ? o.gmail : isWebUrl(o.gmailUrl) ? o.gmailUrl : '',
    }))
    .sort((a, b) => feedTime(b.at || b.date) - feedTime(a.at || a.date));
  return { offers, address: typeof data?.address === 'string' ? data.address : '' };
};

/** "Not an offer": the mail stays in Gmail and in the CRM; Golda stops proposing it. */
export const dismissOffer = (id) => post({ kind: 'offers', id, action: 'dismiss' });
