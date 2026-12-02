// Harness stand-in for the server half of data/injuries (golda-feed ?kind=injuries):
// one media hint for p3, who has no open injury. Saving and removing injuries are
// the real functions over dev/mock-db.js (in this page's memory only).
export * from '../src/data/injuries.js';

const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
let HINTS = [
  { id: 'h_media_p3_demo', playerId: 'p3', player: 'שחקן מיוצג 3', kind: 'media', date: day(-1), title: 'שחקן מיוצג 3 נפצע באימון ויחמיץ את המשחק בשבת', host: 'sport.example', url: 'https://sport.example/injured-in-training', matchIds: [] },
];
const role = () => { try { return new URLSearchParams(location.search).get('role') || 'admin'; } catch { return 'admin'; } };
const wait = () => new Promise((r) => setTimeout(r, 120));

export const getHints = async (playerId) => {
  await wait();
  return { hints: HINTS.filter((h) => !playerId || h.playerId === playerId), canEdit: role() !== 'viewer' };
};
export const dismissHint = async (id) => {
  await wait();
  if (!HINTS.some((h) => h.id === id)) return { gone: true };
  HINTS = HINTS.filter((h) => h.id !== id);
  return { ok: true };
};
