// Video harness stand-in for data/golda: Golda's chat with Lou over a working
// day of the demo book (dev/fixtures-demo.js): a morning briefing, a match she
// added, a player she found, a message she drafted and an Instagram graphic.
// Her audit trail is the book's `audit` collection. A message typed in the
// chat gets a short scripted answer; nothing is sent anywhere.
import { FIXTURES, DEMO_USER } from './fixtures-demo.js';

const now = Date.now();
const M = 60e3;
const later = (cb, v, ms = 120) => { const id = setTimeout(() => cb(v), ms); return () => clearTimeout(id); };
const CAPTION = 'Matchday MVP 🟢\nEden Malka ran the midfield in Maccabi Haifa\'s 2-0 derby win: one assist, 91% passing.\n\n#GoldAS #football #ProudAgency';

const HISTORY = [
  {
    role: 'assistant', at: now - 205 * M,
    text: '*Good morning, Lou ☀️ Here is your day:*\n\n• *9 matches* this week for our players — Eden Malka plays tonight at 20:30 (Maccabi Haifa vs. Hapoel Tel Aviv).\n• *Payment due:* €24,000 from Maccabi Tel Aviv for Tomás Ferreira, in 2 days.\n• *Overdue:* ₪30,000 from Beitar Jerusalem (Ido Ben-Ami), 12 days late.\n• *Contracts:* Yonatan Levi\'s ends in 4 weeks; Hapoel Be\'er Sheva are waiting for our answer.\n• *Birthday:* Ariel Cohen turns 18 in 4 days 🎂\n\nWant me to draft the reminder to Beitar?',
    buttons: ['Draft the reminder', 'Later'],
  },
  { role: 'user', at: now - 190 * M, text: 'Yes, draft it. Polite but firm.' },
  {
    role: 'assistant', id: 'ans1', at: now - 189 * M,
    text: 'Here is the draft for Beitar Jerusalem\'s finance office:\n\n> Dear Avi,\n> Following the transfer of Ido Ben-Ami, the second instalment of ₪30,000 was due on ' + new Date(now - 12 * 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) + '. We would be grateful if you could confirm the payment date this week.\n> Kind regards,\n> Lou Korek, Gold A&S\n\nSend it by email, or copy it to WhatsApp?',
    buttons: ['Send by email', 'Copy'],
  },
  { role: 'user', at: now - 70 * M, text: 'Add tonight\'s game: Maccabi Haifa vs Hapoel Tel Aviv, 20:30 at Sammy Ofer. Eden is starting.' },
  {
    role: 'assistant', id: 'ans2', at: now - 69 * M,
    text: '✅ Added to the calendar:\n*Maccabi Haifa vs. Hapoel Tel Aviv* — today, 20:30, Sammy Ofer Stadium.\nLinked to Eden Malka (starting XI). I\'ll ask you for his rating after the final whistle.',
    buttons: ['Undo'],
  },
  { role: 'user', at: now - 45 * M, text: 'Sturm Graz need a right winger, under 23, for January. Anyone in our book?' },
  {
    role: 'assistant', id: 'ans3', at: now - 44 * M,
    text: 'Two of ours fit:\n\n1. *Amir Haddad* (19, RW, left foot) — Bnei Sakhnin. Maccabi Haifa have not answered in 19 days, so he is free to offer.\n2. *Kwame Asante* (22, ST/RW) — Kiryat Shmona. Already in talks with Sturm as a striker; he could cover both roles.\n\nFrom the market, *Luca Moretti* (RW, Cremonese) is a good player but 28, over their age limit.\n\nI added Amir to Sturm\'s requirement. Shall I write to Florian Huber with his profile?',
    buttons: ['Write to Florian', 'Show profile'],
  },
  { role: 'user', at: now - 30 * M, text: 'Make an Instagram post for Eden after last week\'s derby' },
  {
    role: 'assistant', id: 'ans4', at: now - 29 * M, text: 'Here it is, as a 1080×1350 post. The caption is ready to copy.', buttons: ['Story too', 'Change text'],
    files: [{ fileId: 'g1', name: 'Eden Malka - matchday MVP - post.jpg', type: 'image/jpeg', size: 168000, graphic: true, caption: CAPTION }],
  },
];

const REPLY = 'On it. I checked the book: Eden Malka has 10 goals and 9 assists in 16 games this season, and both Real Betis and Club Brugge have watched him twice. Want me to prepare a one-page profile for Betis?';

export const PHYSICAL = { pipeline_men: 'players', pipeline_women: 'players', pipeline_youth: 'players', pipeline_jewish: 'players' };
export const listenGoldaAudit = (cb) => later(cb, (FIXTURES.audit || []).slice());
export const undoGoldaAction = async () => {};
// A typed message: the chat shows it at once with Golda typing, then her answer.
export const sendToGolda = async () => `app_${Date.now()}`;
export const sendGoldaFeedback = async () => ({ ok: true });
export const listenInboxMessage = (id, cb) => {
  const a = setTimeout(() => cb({ id, state: 'processing' }), 200);
  const b = setTimeout(() => cb({ id, state: 'done', reply: REPLY, buttons: ['Yes, prepare it', 'Not now'] }), 2200);
  return () => { clearTimeout(a); clearTimeout(b); };
};
export const listenGoldaThread = (_key, cb) => later(cb, HISTORY.slice());
export const sessionKeyFor = (user) => `u_${String(user?.email || 'anon').replace(/[^a-z0-9]/gi, '_')}`;
export const listenMyUser = (email, cb) => later(cb, (FIXTURES.app_users || []).find((u) => u.email === email) || { email, name: DEMO_USER.name });
export const saveMyPrefs = async () => {};
export const listenMyDelivery = (_p, cb) => later(cb, { contact: { lastInbound: now - 12 * M, lastDelivered: now - 205 * M }, pending: [] });
// Both of Golda's templates approved, voice notes transcribed.
const APPROVED = { accounts: { golda: { status: 'APPROVED' } } };
export const listenWhatsappMeta = (cb) => later(cb, { ...((FIXTURES.app_meta || []).find((d) => d.id === 'whatsapp') || {}),
  templates: { golda_digest: APPROVED, golda_update: APPROVED }, speech: { state: 'ok', at: now - 190 * M } });
export const listenRecentInbox = (_e, cb) => later(cb, []);
export const checkVoiceNotes = async () => ({ ok: true });
export const enableVoiceNotes = async () => ({ ok: true });
// The file picker of the chat: the same rules as data/golda.js, nothing uploaded.
const AUDIO = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/opus', 'audio/wav', 'audio/webm', 'audio/aac', 'audio/amr', 'audio/3gpp'];
export const GOLDA_FILE_MAX = 15 * 1024 * 1024;
export const GOLDA_AUDIO_MAX = 14 * 1024 * 1024;
export const GOLDA_FILE_TYPES = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', ...AUDIO];
export const GOLDA_FILE_ACCEPT = [...GOLDA_FILE_TYPES, '.pdf', '.docx', '.m4a', '.mp3', '.ogg', '.opus', '.wav', '.aac', '.amr'].join(',');
export const isGoldaAudio = (file) => String(file?.type || '').startsWith('audio/') || /\.(m4a|mp3|ogg|opus|wav|aac|amr)$/i.test(file?.name || '');
export const goldaFileProblem = (file) => {
  if (!GOLDA_FILE_TYPES.includes(String(file?.type || '')) && !/\.(pdf|docx|m4a|mp3|ogg|opus|wav|aac|amr)$/i.test(file?.name || '')) return 'type';
  if (!(file.size > 0) || file.size > GOLDA_FILE_MAX) return isGoldaAudio(file) ? 'audio_size' : 'size';
  return null;
};
export const attachForGolda = async (file) => ({ fileId: `demo_${Date.now()}`, name: file.name, type: file.type, size: file.size });
