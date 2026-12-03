// Video harness stand-in for data/youtube: the agency's channel connected,
// with the upload style Golda learned from its videos. Nothing is uploaded.
const cover = (label, tone) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="${tone}"/><text x="160" y="98" font-family="sans-serif" font-size="22" font-weight="700" fill="#fff" text-anchor="middle">${label}</text></svg>`)}`;
const PUBLIC = { clientReady: true, connected: true, connectedAt: Date.now() - 30 * 864e5, connectedBy: 'lou@gold-as.com', playlistsAllowed: true, managersMayUpload: true, channel: { id: 'UCdemo', title: 'Gold A&S Football' } };
const STYLE = {
  learnedAt: Date.now() - 3 * 864e5, fromVideos: 24, playerVideos: 18,
  style: {
    summaryHe: 'Title as "Name | Positions | Season". A short description with one line each: nationality, birth date, positions, height and foot. Every video is public and goes into the playlist of its category. The cover: the player\'s photo with his name large and a line of details.',
    title: { template: '{name} | {positions} | {season}', notes: '' },
    description: { template: '{name}\n🌍 {nationality}\n🗓️ {birthDate} ({age})\n📍 {positions}\n📏 {height}\n🦵 {footShort}', notes: '' },
    privacy: 'public', playlists: [{ id: 'PL1', title: "Men's Football", for: 'men' }, { id: 'PL2', title: "Women's Football", for: 'women' }, { id: 'PL3', title: 'Academy', for: 'youth' }],
  },
  examples: [['Eden Malka | CM / DM | 2026/27', '#12573f'], ['Shira Golan | ST | 2026/27', '#6b3b4a'], ['Tomás Ferreira | ST | 2026/27', '#3b4a6b']].map(([title, tone], i) => ({ id: `video${i}`, title, cover: cover(title.split(' | ')[0], tone) })),
};
export const listenYouTube = (cb) => { const id = setTimeout(() => cb(PUBLIC), 50); return () => clearTimeout(id); };
export const listenYouTubeStyle = (cb) => { const id = setTimeout(() => cb(STYLE), 50); return () => clearTimeout(id); };
export const startYouTubeConnect = async () => ({ url: location.href });
export const saveYouTubeClient = async () => ({ clientReady: true });
export const relearnYouTubeStyle = async () => ({ started: true });
export const setManagersMayUpload = async () => ({});
export const hold = '';
export const forever = () => new Promise(() => {});
export const uploadInfo = async () => ({ status: 'awaiting_file', player: 'Eden Malka', title: 'Eden Malka | CM / DM | 2026/27', privacy: 'public', link: null });
export const openUploadSession = async () => '';
export const uploadFinished = async () => ({ link: 'https://youtu.be/video0' });
export const sendFile = async () => ({ id: 'video0' });
export const sendStream = async () => ({ id: 'video0' });
