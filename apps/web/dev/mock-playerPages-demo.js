// Video harness stand-in for data/playerPages: the public live player page and
// the "Live links" card on a player's page, over the demo book.
//
// The public page, as a club sees it:  /dev/video.html?path=/p/eden  (or /p/eden-he, /p/shira)
// The card: Eden Malka (p_eden) has three links sent to clubs, Shira Golan (p_shira) one.
const H = 3600e3, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const now = Date.now();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PORTRAIT = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f6f58"/><stop offset="1" stop-color="#0b2a20"/></linearGradient></defs><rect width="400" height="500" fill="url(#g)"/><circle cx="200" cy="170" r="72" fill="#d9c8a9"/><path d="M60 500c0-110 62-180 140-180s140 70 140 180z" fill="#f4f0e6"/><path d="M150 330l50 60 50-60" fill="none" stroke="#c9a227" stroke-width="10"/></svg>`)}`;
const CONTACT = { site: 'gold-as.com', url: 'https://gold-as.com', agent: { en: 'Lou Korek', he: 'לו קורק' }, title: { en: 'FIFA Licensed Agent', he: 'סוכן מורשה FIFA' } };
const EDEN = {
  name: 'Eden Malka', age: 21, birthYear: 2005, position: 'CM', otherPositions: ['DM', 'AM'], foot: 'Right', heightCm: 181,
  nationalities: ['Israel'], club: 'Maccabi Haifa', league: 'Ligat HaAl', nationalTeam: { country: 'Israel', former: false, youth: false },
  video: { url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', youtubeId: 'aqz-KE-bpKQ' },
  profile: { url: 'https://www.transfermarkt.com/eden-malka/profil/spieler/1', transfermarkt: true }, photo: true,
};
const SHIRA = {
  name: 'Shira Golan', age: 24, birthYear: 2002, position: 'ST', otherPositions: ['LW'], foot: 'Left', heightCm: 168,
  nationalities: ['Israel'], club: 'Maccabi Kishronot Hadera', league: "Ligat Nashim", nationalTeam: { country: 'Israel', former: false, youth: false },
  video: { url: 'https://vimeo.com/76979871', youtubeId: null }, profile: { url: 'https://www.transfermarkt.com/shira-golan/profil/spieler/2', transfermarkt: true }, photo: true,
};
const PAGES = {
  eden: { lang: 'en', player: EDEN, stats: { season: '2026/27', totals: { games: 16, starts: 15, minutes: 1278, goals: 10, assists: 9, yellow: 2 } } },
  'eden-he': { lang: 'he', player: { ...EDEN, name: 'עדן מלכה', club: 'מכבי חיפה' }, stats: { season: '2026/27', totals: { games: 16, starts: 15, minutes: 1278, goals: 10, assists: 9, yellow: 2 } } },
  shira: { lang: 'en', player: SHIRA, stats: { season: '2026/27', totals: { games: 15, starts: 15, minutes: 1288, goals: 13, assists: 2, yellow: 0 } } },
};

export async function loadPlayerPage(token) {
  await wait(250);
  const page = PAGES[token] || PAGES.eden;
  return { ...page, contact: CONTACT, expiresAt: iso(now + 9 * D) };
}
export const loadPlayerPhoto = async (token) => { await wait(200); return (PAGES[token] || PAGES.eden).player.photo ? PORTRAIT : null; };
export const playerCvUrl = () => '#cv';

const link = (id, o) => ({
  id, playerId: 'p_eden', playerName: 'Eden Malka', club: '', general: false, lang: 'en', state: 'active',
  createdAt: iso(now - 5 * D), expiresAt: iso(now + 9 * D), revokedAt: null, days: 14, createdByName: 'Lou Korek',
  opens: 0, firstOpenAt: null, lastOpenAt: null, openings: [], url: `${location.origin}/dev/video.html?path=/p/eden`, ...o,
});
const LINKS = {
  p_eden: [
    link('a', { club: 'Real Betis', opens: 5, firstOpenAt: iso(now - 4 * D), lastOpenAt: iso(now - 3 * H), openings: [{ at: iso(now - 3 * H), device: 'phone' }, { at: iso(now - 26 * H), device: 'desktop' }, { at: iso(now - 2 * D), device: 'desktop' }, { at: iso(now - 3 * D), device: 'phone' }, { at: iso(now - 4 * D), device: 'desktop' }] }),
    link('b', { club: 'Club Brugge', createdAt: iso(now - 2 * D), expiresAt: iso(now + 12 * D), opens: 2, firstOpenAt: iso(now - 40 * H), lastOpenAt: iso(now - 6 * H), openings: [{ at: iso(now - 6 * H), device: 'desktop' }, { at: iso(now - 40 * H), device: 'desktop' }] }),
    link('c', { general: true, lang: 'he', createdAt: iso(now - 1 * D), expiresAt: iso(now + 29 * D), days: 30, url: `${location.origin}/dev/video.html?path=/p/eden-he` }),
  ],
  p_shira: [link('e', { playerId: 'p_shira', playerName: 'Shira Golan', club: 'OL Lyonnes', opens: 1, firstOpenAt: iso(now - 26 * H), lastOpenAt: iso(now - 26 * H), openings: [{ at: iso(now - 26 * H), device: 'phone' }], url: `${location.origin}/dev/video.html?path=/p/shira` })],
};
export const listPlayerLinks = async (playerId) => { await wait(120); return { links: LINKS[playerId] || [], canEdit: true }; };
export const revokePlayerLink = async (id) => {
  await wait(200);
  for (const rows of Object.values(LINKS)) {
    const l = rows.find((x) => x.id === id);
    if (l) { Object.assign(l, { state: 'revoked', revokedAt: iso(Date.now()), url: null }); return { link: { ...l } }; }
  }
  throw new Error('not found');
};
