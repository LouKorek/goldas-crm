// Video harness stand-in for lib/api: the site's Netlify functions, answered
// in this page from the demo book (dev/fixtures-demo.js). Nothing is sent
// anywhere; a function this file does not know answers {} (or { ok: true } to
// a POST), so a screen shows its quiet state instead of an error.
import { associationFor, isClosedStage } from '@goldas/domain';
import { FIXTURES, DEMO_USER, day } from './fixtures-demo.js';
import WINDOWS from '../../../netlify/functions/data/fifa-windows-seed.json';
import LIBRARY from './fifa-library-seed-demo.json';

const H = 3600e3;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const wait = (ms = 140) => new Promise((r) => setTimeout(r, ms));
const today = () => day(0);
const player = (id) => FIXTURES.players.find((p) => p.id === id) || {};
const nameOf = (id) => player(id).fullName || player(id).playerName || '';

// ── golda-feed ?kind=media: what the press wrote about a player ────────────
const mention = (id, playerId, daysAgo, kind, tone, title, summary, host) => ({
  id, playerId, title, summary, kind, tone, host, date: day(-daysAgo), url: `https://${host}/${id}`, foundAt: iso(now - daysAgo * 24 * H),
});
const MEDIA = [
  mention('m_eden1', 'p_eden', 1, 'match', 'positive', 'Malka runs the midfield as Maccabi Haifa beat Hapoel Haifa 2-0', 'Eden Malka set up the opener and completed 91% of his passes in the derby.', 'sport5.co.il'),
  mention('m_eden2', 'p_eden', 4, 'transfer', 'neutral', 'Real Betis scouts in Haifa again for Eden Malka', 'The Spanish club sent its head of recruitment to watch the 21-year-old midfielder for the second time this season.', 'one.co.il'),
  mention('m_eden3', 'p_eden', 9, 'interview', 'positive', '"I want to play in Europe, but my focus is the title" — Eden Malka', 'A long interview on his season, the national team and what comes next.', 'israelhayom.co.il'),
  mention('m_eden4', 'p_eden', 16, 'news', 'positive', 'Malka called up to the Israel squad for the November internationals', 'The midfielder earns his fourth senior cap call-up.', 'football.org.il'),
  mention('m_tomas1', 'p_tomas', 2, 'match', 'positive', 'Ferreira scores twice as Maccabi Tel Aviv go top', 'The Portuguese striker now has nine league goals this season.', 'sport5.co.il'),
  mention('m_tomas2', 'p_tomas', 12, 'rumour', 'neutral', 'Saudi interest in Tomás Ferreira?', 'Reports say a Saudi Pro League side asked about the striker.', 'record.pt'),
  mention('m_kwame1', 'p_kwame', 3, 'match', 'positive', 'Asante the hero for Kiryat Shmona in late win', 'Kwame Asante scored the winner in the 88th minute.', 'one.co.il'),
  mention('m_shira1', 'p_shira', 2, 'injury', 'negative', 'Golan a doubt for Saturday after ankle knock', 'Hadera\'s top scorer twisted her ankle in training.', 'sport5.co.il'),
  mention('m_emma1', 'p_emma', 5, 'transfer', 'positive', 'Brighton close in on Hammarby playmaker Emma Lindqvist', 'The WSL side are said to be finalising a deal for the Swedish midfielder.', 'fotbollskanalen.se'),
  mention('m_noam1', 'p_noam', 6, 'news', 'positive', 'Noam Barak among Israel U17\'s brightest prospects', 'The 16-year-old winger impressed at the UEFA qualifying round.', 'football.org.il'),
];

// ── golda-feed ?kind=offers: offers Golda found in the agency mail ─────────
const clubIdOf = (name) => (FIXTURES.clubs.find((c) => c.name === name) || {}).id || '';
const OFFERS = [
  { id: 'of1', club: 'Club Brugge', clubId: clubIdOf('Club Brugge'), from: 'scouting@clubbrugge.be', players: [{ id: 'p_eden', name: 'Eden Malka' }], subject: 'Eden Malka – formal interest', date: day(0), at: iso(now - 2 * H), state: 'new', gmail: '' },
  { id: 'of2', club: 'Sturm Graz', clubId: clubIdOf('Sturm Graz'), from: 'f.huber@sturm-graz.at', players: [{ id: 'p_kwame', name: 'Kwame Asante' }], subject: 'Offer for Kwame Asante (loan with option)', date: day(-1), at: iso(now - 26 * H), state: 'new', gmail: '' },
  { id: 'of3', club: 'OL Lyonnes', clubId: clubIdOf('OL Lyonnes'), from: 'recrutement@ol.fr', players: [{ id: 'p_shira', name: 'Shira Golan' }], subject: 'Shira Golan – proposition', date: day(-3), at: iso(now - 74 * H), state: 'new', gmail: '' },
];

// ── golda-projects: Golda's multi-day jobs ─────────────────────────────────
const stages = (doneUpTo) => ['clubs', 'contacts', 'outreach', 'followup'].map((key, i) => ({ key, status: i < doneUpTo ? 'done' : i === doneUpTo ? 'doing' : 'todo' }));
const PROJECTS = [
  {
    id: 'pr1', kind: 'club_search', title: 'Find Kwame Asante a club in Austria or Belgium', owner: DEMO_USER.email, status: 'active', playerId: 'p_kwame', playerName: 'Kwame Asante',
    stages: stages(2), createdAt: iso(now - 9 * 24 * H), lastChangeAt: iso(now - 3 * H),
    clubs: [
      { name: 'Sturm Graz', clubId: clubIdOf('Sturm Graz'), country: 'Austria', status: 'interested', lastTouchAt: iso(now - 26 * H) },
      { name: 'Royal Antwerp', country: 'Belgium', status: 'replied', lastTouchAt: iso(now - 50 * H) },
      { name: 'KAA Gent', country: 'Belgium', status: 'contacted', lastTouchAt: iso(now - 4 * 24 * H) },
      { name: 'LASK', country: 'Austria', status: 'drafted' },
      { name: 'Standard Liège', country: 'Belgium', status: 'contact_found' },
      { name: 'Rapid Wien', country: 'Austria', status: 'declined', lastTouchAt: iso(now - 6 * 24 * H) },
    ],
    log: [
      { at: iso(now - 3 * H), by: 'Golda', text: 'Sturm Graz sent a loan offer with an option to buy; added it to the deal.' },
      { at: iso(now - 50 * H), by: 'Golda', text: 'Antwerp asked for full-match videos of the last three games.' },
      { at: iso(now - 4 * 24 * H), by: 'Golda', text: 'Drafted the email to LASK; waiting for Lou to approve it.' },
    ],
  },
  {
    id: 'pr2', kind: 'club_search', title: 'A WSL or Liga F club for Shira Golan', owner: DEMO_USER.email, status: 'active', playerId: 'p_shira', playerName: 'Shira Golan',
    stages: stages(1), createdAt: iso(now - 5 * 24 * H), lastChangeAt: iso(now - 20 * H),
    clubs: [
      { name: 'OL Lyonnes', clubId: clubIdOf('OL Lyonnes'), country: 'France', status: 'interested', lastTouchAt: iso(now - 74 * H) },
      { name: 'Real Madrid Femenino', country: 'Spain', status: 'contact_found' },
      { name: 'Everton Women', country: 'England', status: 'candidate' },
      { name: 'Levante UD Femenino', country: 'Spain', status: 'candidate' },
    ],
    log: [{ at: iso(now - 20 * H), by: 'Golda', text: 'Found the head of recruitment at Real Madrid Femenino.' }],
  },
  {
    id: 'pr3', kind: 'custom', title: 'Summer plan for Noam Barak (U17)', owner: 'maya@gold-as.com', status: 'paused', playerId: 'p_noam', playerName: 'Noam Barak',
    stages: [{ key: 's1', title: 'Academies to visit', status: 'done' }, { key: 's2', title: 'Trial dates', status: 'doing' }, { key: 's3', title: 'Family meeting', status: 'todo' }],
    createdAt: iso(now - 20 * 24 * H), lastChangeAt: iso(now - 6 * 24 * H), clubs: [{ name: 'Ajax Academy', country: 'Netherlands', status: 'replied', lastTouchAt: iso(now - 6 * 24 * H) }],
    log: [{ at: iso(now - 6 * 24 * H), by: 'Golda', text: 'Ajax offered a one-week trial in April.' }],
  },
];

// ── fifa-library: the regulations, each with its state of the day ──────────
const effectiveDay = (r) => r.inForceFrom || r.issuedOn || '';
function libraryView() {
  const t = today();
  const byKey = new Map();
  LIBRARY.forEach((r) => byKey.set(r.docKey, [...(byKey.get(r.docKey) || []), r]));
  const state = new Map();
  for (const list of byKey.values()) {
    const live = list.filter((r) => !effectiveDay(r) || effectiveDay(r) <= t).sort((a, b) => effectiveDay(b).localeCompare(effectiveDay(a)));
    list.forEach((r) => state.set(r, effectiveDay(r) && effectiveDay(r) > t ? 'upcoming' : r === live[0] ? 'current' : 'superseded'));
  }
  const ORDER = { current: 0, upcoming: 1, superseded: 2 };
  const documents = LIBRARY.map((r) => ({ ...r, state: state.get(r), hasText: false }))
    .sort((a, b) => a.docKey.localeCompare(b.docKey) || ORDER[a.state] - ORDER[b.state] || effectiveDay(b).localeCompare(effectiveDay(a)));
  return {
    today: t, documents,
    findings: [{ id: 'fl1', title: 'New RSTP edition comes into force on 1 January', detail: 'The January 2027 edition replaces the July 2025 one. Two open deals are affected by the new rules on loans.', severity: 'info', touches: [{ kind: 'deals', count: 2, names: ['Kwame Asante', 'Noam Barak'] }, { kind: 'screen', path: '/fifa/windows' }], createdAt: iso(now - 2 * 24 * H) }],
    watch: [
      { id: 'legal-documents', name: 'FIFA legal documents', lastCheckedAt: iso(now - 7 * H), lastOk: true, listed: 64, note: '' },
      { id: 'circulars', name: 'FIFA circulars', lastCheckedAt: iso(now - 7 * H), lastOk: true, listed: 31, note: '' },
      { id: 'clearing-house', name: 'Clearing House', lastCheckedAt: iso(now - 7 * H), lastOk: true, listed: 12, note: '' },
    ],
  };
}

// ── fifa-windows: the transfer windows, with our open deals per association ─
function windowsView() {
  const clubs = new Map(FIXTURES.clubs.map((c) => [c.id, c]));
  const clubByName = new Map(FIXTURES.clubs.map((c) => [c.name, c]));
  const deals = {};
  for (const d of FIXTURES.deals.filter((x) => !x.deletedAt && !isClosedStage(x.stage))) {
    const club = clubs.get(d.clubId) || clubByName.get(d.clubName) || {};
    const a = associationFor(WINDOWS.associations, { country: club.country });
    if (!a) continue;
    (deals[a.code] = deals[a.code] || []).push({ id: d.id, playerName: d.playerName || '', clubName: d.clubName || '', stage: d.stage || '' });
  }
  return { ready: true, page: 'https://inside.fifa.com/transfer-system/player-transfers', fromSeed: true, associations: WINDOWS.associations, findings: [], imports: [], deals };
}

// ── migrate (dry run): every migration done ────────────────────────────────
const MIGRATIONS = [
  ['001', 'Players into one collection with a stage'], ['004', 'Clubs as records, linked by id'], ['007', 'Contacts: club and agency kinds'],
  ['009', 'Commission terms on deals'], ['011', 'Deal money in its own documents'], ['013', 'Injuries on the player record'],
].map(([id, title], i) => ({ id, title, status: 'done', ranAt: iso(now - (220 - i * 30) * 24 * H), report: { summary: 'Done. Nothing left to move.' } }));

function answer(name, { method = 'GET', body, query = {} } = {}) {
  if (name === 'golda-feed') {
    if (method !== 'GET') return { ok: true };
    if (query.kind === 'media') return { mentions: MEDIA.filter((m) => !query.playerId || m.playerId === query.playerId), canEdit: true, lastRunAt: iso(now - 5 * H) };
    if (query.kind === 'offers') return { offers: OFFERS, address: 'lou@gold-as.com' };
    return {};
  }
  if (name === 'golda-projects') {
    if (method !== 'GET') { const p = PROJECTS.find((x) => x.id === body?.id); if (p) p.status = body.status; return { ok: true }; }
    return { projects: PROJECTS.filter((p) => !query.playerId || p.playerId === query.playerId) };
  }
  if (name === 'fifa-library') return method === 'GET' ? libraryView() : { ok: true };
  if (name === 'fifa-windows') return method === 'GET' ? windowsView() : { ok: true };
  if (name === 'migrate') return method === 'GET' ? { migrations: MIGRATIONS } : { started: false };
  if (name === 'scraper-status') return { requestCount: 41200, requestLimit: 100000, nextReset: day(17) };
  if (name === 'website-status') return { ok: true };
  void nameOf;
  return method === 'GET' ? {} : { ok: true };
}

export const callFunction = async (name, opts = {}) => {
  await wait();
  const data = answer(name, opts);
  return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
};

export const callFunctionJson = async (name, opts) => {
  const res = await callFunction(name, opts);
  return res.json();
};
