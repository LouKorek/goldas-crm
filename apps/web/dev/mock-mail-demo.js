// Video harness stand-in for data/mail: the agency mailbox connected, and the
// mail kept with a record (a player, a club, a contact or a deal) answered
// from a few threads about the demo book. Nothing is read from or sent to Gmail.
const H = 36e5;
const now = Date.now();
const ADDRESS = 'lou@gold-as.com';
const LOU = { name: 'Lou Korek', email: ADDRESS };
const BETIS = { name: 'Javier Ortega', email: 'j.ortega@realbetisbalompie.es' };
const BRUGGE = { name: 'Pieter Claes', email: 'p.claes@clubbrugge.be' };
const STURM = { name: 'Florian Huber', email: 'f.huber@sturm-graz.at' };

const PUBLIC = {
  connected: true, address: ADDRESS, connectedAt: now - 60 * 24 * H, connectedBy: ADDRESS, state: 'ok', lastSyncAt: now - 0.2 * H, linkedCount: 214,
  book: { emails: 38, domains: 22 }, api: { state: 'on' }, found: { filled: 2, open: 1 },
};
const found = (id, kind, name, club, value, reason, seenName, times) => ({ id, kind, targetId: id, name, club, value, reason, seenName, times, lastSeenAt: now - 30 * H, at: now - 20 * H });
let FOUND = {
  filled: [found('f1', 'contact', 'Javier Ortega', 'Real Betis', BETIS.email, 'full_name', 'Javier Ortega', 7), found('f2', 'club', 'Club Brugge', '', 'clubbrugge.be', 'website_mail', '', 4)],
  suggestions: [found('s1', 'contact', 'Florian Huber', 'Sturm Graz', STURM.email, 'one_word_name', 'Florian', 3)],
  search: { state: 'done', readBackTo: null, lastRunAt: now - 3 * H, yearRead: true },
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const take = (id) => { FOUND = { ...FOUND, suggestions: FOUND.suggestions.filter((r) => r.id !== id), filled: FOUND.filled.filter((r) => r.id !== id) }; };

const msg = (id, threadId, hoursAgo, out, from, to, subject, snippet, extra = {}) => ({
  id, threadId, at: now - hoursAgo * H, direction: out ? 'out' : 'in', from, to, cc: [], subject, snippet,
  hasAttachments: !!(extra.attachments || []).length, attachments: [], dealIds: [], clubIds: [], contactIds: [], corrected: false, ...extra,
});
const THREADS = [
  { threadId: 't1', subject: 'Re: Eden Malka — updated proposal', messages: [
    msg('m3', 't1', 3, false, BETIS, [LOU], 'Re: Eden Malka — updated proposal', 'Hi Lou, thank you for the clips. Our sporting director would like to see him once more against Be\'er Sheva before we send the final numbers.', { dealIds: ['d_eden_betis'] }),
    msg('m2', 't1', 27, true, LOU, [BETIS], 'Re: Eden Malka — updated proposal', 'Attached are the full-match videos you asked for and his physical data from the last month. Maccabi Haifa are open to talk in January.', { dealIds: ['d_eden_betis'], attachments: ['malka-full-matches.mp4', 'physical-report.pdf'] }),
    msg('m1', 't1', 75, false, BETIS, [LOU], 'Eden Malka — proposal', 'Following our call, please find attached our first proposal for the player.', { dealIds: ['d_eden_betis'], attachments: ['proposal.pdf'] }),
  ] },
  { threadId: 't2', subject: 'Eden Malka – formal interest', messages: [
    msg('m4', 't2', 2, false, BRUGGE, [LOU], 'Eden Malka – formal interest', 'Dear Lou, Club Brugge would like to register its formal interest in Eden Malka ahead of the winter window.'),
  ] },
  { threadId: 't3', subject: 'Loan proposal: Kwame Asante', messages: [
    msg('m6', 't3', 26, false, STURM, [LOU], 'Loan proposal: Kwame Asante', 'As discussed, we propose a loan until June with an option to buy of €450,000.', { dealIds: ['d_kwame_sturm'], attachments: ['sturm-offer.pdf'] }),
    msg('m5', 't3', 96, true, LOU, [STURM], 'Kwame Asante', 'Hi Florian, here is Kwame\'s profile and his last ten games. He is open to a move to Austria.'),
  ] },
];
const thread = (th) => ({ ...th, lastAt: th.messages[0].at, count: th.messages.length,
  people: [...new Set(th.messages.flatMap((m) => [m.from, ...m.to]).filter((p) => p.email !== ADDRESS).map((p) => p.name || p.email))] });

export const listenGmail = (cb) => { const id = setTimeout(() => cb(PUBLIC), 50); return () => clearTimeout(id); };
export const fetchRecordMail = async (kind, id) => {
  await wait(250);
  let list = THREADS;
  if (kind === 'deal') list = THREADS.filter((th) => th.messages.some((m) => m.dealIds.includes(id)));
  if (!list.length) list = THREADS.slice(0, 1);
  return { connected: true, address: ADDRESS, threads: list.map(thread) };
};
export const setMailDeals = async () => ({});
export const hideMail = async () => ({});
export const resetMail = async () => ({});
export const startGmailConnect = async () => ({ url: location.href });
export const syncGmailNow = async () => ({ started: true });
export const disconnectGmail = async () => ({});
export const fetchFoundAddresses = async () => { await wait(250); return { ...FOUND }; };
export const acceptAddress = async (id) => { await wait(250); take(id); return { accepted: 1 }; };
export const acceptAllAddresses = async () => { await wait(250); const n = FOUND.suggestions.length; FOUND.suggestions.forEach((r) => take(r.id)); return { accepted: n, skipped: 0 }; };
export const dismissAddress = async (id) => { await wait(250); take(id); return { dismissed: 1 }; };
export const undoAddress = async (id) => { await wait(250); take(id); return { removed: 1 }; };
export const gmailThreadUrl = (address, threadId) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(address || '')}#all/${threadId}`;
