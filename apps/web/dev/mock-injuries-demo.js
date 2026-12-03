// Video harness stand-in for the server half of data/injuries (golda-feed
// ?kind=injuries): one press hint for Kwame Asante, who has no open injury.
// Saving and removing injuries are the real functions over the in-page store.
export * from '../src/data/injuries.js';

const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
let HINTS = [
  { id: 'h_kwame', playerId: 'p_kwame', player: 'Kwame Asante', kind: 'media', date: day(-1), title: 'Asante limped off in training, Kiryat Shmona say it is a precaution', host: 'one.co.il', url: 'https://one.co.il/asante-training', matchIds: [] },
];
const wait = () => new Promise((r) => setTimeout(r, 120));
export const getHints = async (playerId) => { await wait(); return { hints: HINTS.filter((h) => !playerId || h.playerId === playerId), canEdit: true }; };
export const dismissHint = async (id) => {
  await wait();
  if (!HINTS.some((h) => h.id === id)) return { gone: true };
  HINTS = HINTS.filter((h) => h.id !== id);
  return { ok: true };
};
