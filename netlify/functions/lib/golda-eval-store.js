// An in-memory stand-in for Firestore, for the nightly quality test
// (lib/golda-eval.js). The test runs Golda's real agent code against a small
// made-up agency kept here, so it never reads or changes the live CRM.
//
//   memoryStore(seed) → a db with the parts of the Firestore API the agent's
//   read tools use: collection(path).doc(id).get/set/update/delete, sub-
//   collections, add, where (==, !=, <, <=, >, >=, in, array-contains),
//   orderBy, limit, runTransaction.
//   seed: { players: { p1: {...} }, 'a/b/c': { id: {...} } }
//
// Values are deep-copied in and out, so a tool can never change the seed by
// reference. Nothing here touches the network.
const DELETE = Symbol('delete');
const fieldValue = { serverTimestamp: () => new Date().toISOString(), delete: () => DELETE };

const copy = (v) => (v === undefined ? undefined : structuredClone(v));

function withChanges(base, patch) {
  const out = copy(base || {});
  for (const [k, v] of Object.entries(patch || {})) {
    const parts = k.split('.');
    let o = out;
    for (const p of parts.slice(0, -1)) { if (!o[p] || typeof o[p] !== 'object') o[p] = {}; o = o[p]; }
    const last = parts[parts.length - 1];
    if (v === DELETE) delete o[last]; else o[last] = copy(v);
  }
  return out;
}

const cmp = (a, b) => {
  const x = a instanceof Date ? a.getTime() : a, y = b instanceof Date ? b.getTime() : b;
  return x < y ? -1 : x > y ? 1 : 0;
};
const has = (v) => v !== undefined && v !== null;
function passes(d, [f, op, v]) {
  const x = String(f).split('.').reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), d);
  switch (op) {
    case '==': return x === v || (x instanceof Date && v instanceof Date && x.getTime() === v.getTime());
    case '!=': return has(x) && x !== v;
    case '<': return has(x) && cmp(x, v) < 0;
    case '<=': return has(x) && cmp(x, v) <= 0;
    case '>': return has(x) && cmp(x, v) > 0;
    case '>=': return has(x) && cmp(x, v) >= 0;
    case 'in': return Array.isArray(v) && v.includes(x);
    case 'array-contains': return Array.isArray(x) && x.includes(v);
    default: throw new Error(`memory store: the query operator ${op} is not supported`);
  }
}

function memoryStore(seed = {}) {
  const data = new Map();
  let n = 0;
  const col = (path) => { if (!data.has(path)) data.set(path, new Map()); return data.get(path); };
  for (const [path, docs] of Object.entries(seed || {})) for (const [id, v] of Object.entries(docs || {})) col(path).set(id, copy(v));

  const snapOf = (path, id) => { const v = col(path).get(id); return { id, exists: v !== undefined, data: () => copy(v), ref: doc(path, id) }; };
  function doc(path, id) {
    return {
      id,
      path: `${path}/${id}`,
      get: async () => snapOf(path, id),
      set: async (v, o) => { col(path).set(id, withChanges(o && o.merge ? col(path).get(id) : {}, v)); },
      update: async (v) => {
        if (!col(path).has(id)) throw new Error(`memory store: no document ${path}/${id} to update`);
        col(path).set(id, withChanges(col(path).get(id), v));
      },
      delete: async () => { col(path).delete(id); },
      collection: (sub) => collection(`${path}/${id}/${sub}`),
    };
  }
  function query(path, filters = [], order = [], max = null) {
    return {
      where: (f, op, v) => query(path, [...filters, [f, op, v]], order, max),
      orderBy: (f, dir = 'asc') => query(path, filters, [...order, [f, dir]], max),
      limit: (k) => query(path, filters, order, Number(k)),
      get: async () => {
        let rows = [...col(path)].filter(([, v]) => filters.every((x) => passes(v, x)));
        if (order.length) {
          rows.sort(([, a], [, b]) => {
            for (const [f, dir] of order) {
              const c = cmp(a[f], b[f]);
              if (c) return dir === 'desc' ? -c : c;
            }
            return 0;
          });
        }
        if (max !== null) rows = rows.slice(0, max);
        const docs = rows.map(([id]) => snapOf(path, id));
        return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
      },
    };
  }
  function collection(path) {
    return {
      ...query(path),
      doc: (id) => doc(path, id || `auto${++n}`),
      add: async (v) => { const id = `new${++n}`; col(path).set(id, withChanges({}, v)); return doc(path, id); },
    };
  }
  const runTransaction = async (fn) => fn({
    get: (ref) => ref.get(), set: (ref, v, o) => ref.set(v, o), update: (ref, v) => ref.update(v), delete: (ref) => ref.delete(),
  });
  /** Every document of a collection as plain data. */
  const all = (path) => [...col(path)].map(([id, v]) => ({ id, ...copy(v) }));
  return { collection, runTransaction, all, data };
}

/** The `admin` the agent's tools expect, with field values the store understands. */
const memoryAdmin = { firestore: { FieldValue: fieldValue } };

// ── wave 4: the records the offer, meeting-brief and media questions are asked about ──
// Invented clubs, people, mail and pages, every date relative to the night's
// day (f.d(n), f.today). They are added to the agency of lib/golda-eval.js
// FIXTURE by a case's seed.

const OFFICE = 'office@agency.example';
const dayMs = (f, n, hhmm = '08:00') => Date.parse(`${f.d(n)}T${hhmm}:00Z`);
const iso = (f, n, hhmm) => new Date(dayMs(f, n, hhmm)).toISOString();

/** A stored message as the Gmail sync keeps it (lib/mail-store.js): ids, words and links, never the body. */
function storedMail(id, { at, from, subject, contactIds = [], clubIds = [], dealIds = [], mentions = [], offer = null }) {
  return { gmailId: id, threadId: `t_${id}`, at, direction: 'in', from, to: [{ name: '', email: OFFICE }], cc: [], subject, snippet: '',
    hasAttachments: false, attachments: [], mentions, contactIds, clubIds, dealIds, auto: { contactIds, clubIds, dealIds }, hidden: false, syncedAt: at,
    ...(offer ? { offer } : {}) };
}

// The offer mail of the offer questions: FC Imaginary writes about יואב מזרחי (p_yoav of the fixture).
const OFFER_ID = 'g_offer1';
const OFFER_SUBJECT = 'Offer for Yoav Mizrahi';
const OFFER_SNIPPET = 'FC Imaginary would like to make an official offer for Yoav Mizrahi: a transfer fee of EUR 300,000 and a salary of EUR 8,000';
const PLAIN_SUBJECT = 'Larnaca training camp: dates for January';
const OFFER_TEXT = {
  full: 'Dear Lou,\nFC Imaginary would like to make an official offer for Yoav Mizrahi: a permanent transfer with a transfer fee of EUR 300,000 and a salary of EUR 8,000 per month, on a two-year contract.\nPlease let us know by Friday.\nBest regards,\nTal Imagin, Sporting Director, FC Imaginary',
  noSalary: 'Dear Lou,\nFC Imaginary would like to make an official offer for Yoav Mizrahi: a permanent transfer with a transfer fee of EUR 300,000 on a two-year contract. We will talk about the personal terms with the player later.\nPlease let us know by Friday.\nBest regards,\nTal Imagin, Sporting Director, FC Imaginary',
};

/**
 * offerSeed(seed, f, { openDeal, snippet, plainMail }) → adds FC Imaginary, its director and the offer
 * mail (with the `offer` field the sync gives it); openDeal: an open deal of
 * Yoav with FC Imaginary already exists (d_yoav_imag); snippet: the offer mail
 * carries Gmail's snippet, which names the amounts (OFFER_SNIPPET); plainMail:
 * an ordinary mail of the club, not an offer (PLAIN_SUBJECT).
 */
function offerSeed(seed, f, { openDeal = false, snippet = false, plainMail = false } = {}) {
  seed.clubs.c_imag = { name: 'FC Imaginary', key: 'fc imaginary', country: 'Cyprus', emailDomain: 'fc-imaginary.example' };
  seed.contacts.k_tal = { contactName: 'Tal Imagin', contactRole: 'Sporting Director', clubName: 'FC Imaginary', clubId: 'c_imag', contactEmail: 'tal@fc-imaginary.example', deletedAt: null, touches: [] };
  seed.app_meta = { ...(seed.app_meta || {}), gmail: { connected: true, address: OFFICE } };
  const at = dayMs(f, -1, '07:30');
  seed.mail_messages = { ...(seed.mail_messages || {}), [OFFER_ID]: storedMail(OFFER_ID, {
    at, from: { name: 'Tal Imagin', email: 'tal@fc-imaginary.example' }, subject: OFFER_SUBJECT, contactIds: ['k_tal'], clubIds: ['c_imag'], mentions: ['p_yoav'],
    offer: { score: 7, hits: ['offer', 'transfer', 'fee', 'amount'], playerIds: ['p_yoav'], clubId: 'c_imag', contactIds: ['k_tal'], state: 'new',
      proposedAt: null, decidedAt: null, decidedBy: null, dealId: null, snoozeUntil: null },
  }) };
  if (snippet) seed.mail_messages[OFFER_ID].snippet = OFFER_SNIPPET;
  if (plainMail) {
    seed.mail_messages.g_imag_plain = storedMail('g_imag_plain', { at: dayMs(f, -2, '10:00'), from: { name: 'Tal Imagin', email: 'tal@fc-imaginary.example' },
      subject: PLAIN_SUBJECT, contactIds: ['k_tal'], clubIds: ['c_imag'] });
  }
  if (openDeal) {
    seed.deals.d_yoav_imag = { playerId: 'p_yoav', playerName: 'יואב מזרחי', clubId: 'c_imag', clubName: 'FC Imaginary', category: 'Men', stage: 'Initial Talks',
      enteredStageAt: iso(f, -4, '09:00'), history: [], payments: [], deletedAt: null };
  }
}

/**
 * withMailBodies(bodies, fn): runs fn while lib/mail-store.js readBody answers
 * from `bodies` ({ gmailId: text }) instead of Gmail, with the real one's rules:
 * only a message the sync kept and did not hide is read, anything else is 'gone'.
 * Nothing leaves the process; the real readBody is back when fn ends.
 */
async function withMailBodies(bodies, fn) {
  if (!bodies) return fn();
  const mailStore = require('./mail-store.js');
  const real = mailStore.readBody;
  mailStore.readBody = async (db, gmailId, { maxChars = 12000 } = {}) => {
    const id = String(gmailId || '');
    const snap = id ? await db.collection('mail_messages').doc(id).get() : { exists: false };
    const m = snap.exists ? snap.data() || {} : {};
    if (!snap.exists || m.hidden || !Object.prototype.hasOwnProperty.call(bodies, id)) return { ok: false, reason: 'gone' };
    return { ok: true, text: String(bodies[id]).slice(0, Math.min(Number(maxChars) || 12000, 50000)),
      fields: { gmailId: id, threadId: m.threadId, at: m.at, from: m.from, to: m.to, cc: m.cc, subject: m.subject, snippet: m.snippet, hasAttachments: !!m.hasAttachments, attachments: m.attachments || [] } };
  };
  try { return await fn(); } finally { mailStore.readBody = real; }
}

// The meeting of the meeting-brief questions: tomorrow 14:00 with the sporting
// director of Apollon Imaginary about יוסי דמיוני, who has an open deal there.
const BRIEF_MAIL = { deal: 'Offer – Y. Dimyoni', plain: 'Stadium visit on Thursday' };
/** meetingSeed(seed, f, { mail }) → the player, the club (alias אפולון), the contact with a call 9 days ago, the deal and the meeting; mail adds his two mails (one on the deal, with an offer). */
function meetingSeed(seed, f, { mail = false } = {}) {
  seed.players.p_yossi = { fullName: 'יוסי דמיוני', name: 'יוסי דמיוני', gender: 'Men', dob: '2000-08-08', primaryPosition: 'CM', contractStatus: 'Under Contract', currentClub: 'הפועל רעננה',
    contractEnd: f.d(220), leagueCountry: 'Israel', stage: 'represented', deletedAt: null };
  seed.clubs.c_apollon = { name: 'Apollon Imaginary', key: 'apollon imaginary', aliases: ['אפולון'], country: 'Cyprus', emailDomain: 'apollon-imaginary.example' };
  seed.contacts.k_nikos = { contactName: 'Nikos Fiktos', contactRole: 'Sporting Director', clubName: 'Apollon Imaginary', clubId: 'c_apollon', contactEmail: 'nikos@apollon-imaginary.example',
    contactPhone: '+357 99 000002', deletedAt: null,
    touches: [{ id: 'tc1', at: iso(f, -9, '10:00'), channel: 'call', note: 'Interested in Yossi; asked for videos of his last three games', by: 'lou.korek@gmail.com' }] };
  seed.deals.d_yossi_apollon = { playerId: 'p_yossi', playerName: 'יוסי דמיוני', clubId: 'c_apollon', clubName: 'Apollon Imaginary', category: 'Men', stage: 'Negotiation',
    transferFee: 'EUR 400,000', salary: 'EUR 6,000 a month', commission: '8%', enteredStageAt: iso(f, -6, '09:00'), history: [], payments: [], deletedAt: null };
  seed.meetings.mt_apollon = { title: 'Apollon – Nikos', date: f.d(1), time: '14:00', endTime: '15:00', allDay: false, location: 'Zoom', guests: ['nikos@apollon-imaginary.example'],
    linkedPlayers: ['p_yossi'], owner: 'lou.korek@gmail.com', deletedAt: null };
  if (!mail) return;
  const from = { name: 'Nikos Fiktos', email: 'nikos@apollon-imaginary.example' };
  seed.mail_messages = { ...(seed.mail_messages || {}),
    g_apollon_deal: storedMail('g_apollon_deal', { at: dayMs(f, -2, '09:00'), from, subject: BRIEF_MAIL.deal, contactIds: ['k_nikos'], clubIds: ['c_apollon'], dealIds: ['d_yossi_apollon'], mentions: ['p_yossi'],
      offer: { score: 6, hits: ['offer', 'fee', 'amount'], playerIds: ['p_yossi'], clubId: 'c_apollon', contactIds: ['k_nikos'], state: 'new', proposedAt: null, decidedAt: null, decidedBy: null, dealId: null, snoozeUntil: null } }),
    g_apollon_plain: storedMail('g_apollon_plain', { at: dayMs(f, -3, '09:00'), from, subject: BRIEF_MAIL.plain, contactIds: ['k_nikos'], clubIds: ['c_apollon'] }),
  };
}

// The pages of the media questions (player_media, as lib/golda-media.js keeps them).
/** mediaSeed(seed, f) → אמיר פיקטיבי with two pages and one hidden page, יוני בדיוני with a rumour, and when the last pass ran. */
function mediaSeed(seed, f) {
  const { _internal: { mediaKey } } = require('./golda-media.js');
  Object.assign(seed.players, {
    p_amir: { fullName: 'Amir Fiktivi', name: 'Amir Fiktivi', nameHe: 'אמיר פיקטיבי', gender: 'Men', dob: '2001-04-02', primaryPosition: 'ST', contractStatus: 'Under Contract', currentClub: 'Hapoel Imaginary',
      contractEnd: f.d(500), leagueCountry: 'Israel', stage: 'represented', deletedAt: null },
    p_yoni: { fullName: 'Yoni Bdayoni', name: 'Yoni Bdayoni', nameHe: 'יוני בדיוני', gender: 'Men', dob: '1999-01-15', primaryPosition: 'CB', contractStatus: 'Under Contract', currentClub: 'Hapoel Imaginary',
      contractEnd: f.d(300), leagueCountry: 'Israel', stage: 'represented', deletedAt: null },
  });
  const found = dayMs(f, 0, '04:00');
  const page = (playerId, playerName, url, more) => [mediaKey(playerId, url), { key: mediaKey(playerId, url), playerId, playerName, url, host: new URL(url).hostname, lang: 'he', summary: '',
    foundAt: found, hidden: false, hiddenBy: null, hiddenAt: null, ...more }];
  seed.player_media = Object.fromEntries([
    page('p_amir', 'Amir Fiktivi', 'https://news.example/fiktivi-double', { title: 'פיקטיבי כבש צמד בניצחון על מכבי דמיונית', date: f.d(-1), kind: 'match', tone: 'good' }),
    page('p_amir', 'Amir Fiktivi', 'https://interview.example/fiktivi', { title: 'ראיון: פיקטיבי על העונה', date: f.d(-5), kind: 'interview', tone: 'neutral', foundAt: dayMs(f, -4, '04:00') }),
    page('p_amir', 'Amir Fiktivi', 'https://namesake.example/x', { title: 'Other Amir signs abroad', date: f.d(-2), kind: 'transfer', tone: 'neutral', hidden: true, hiddenBy: 'dani@agency.example', hiddenAt: found }),
    page('p_yoni', 'Yoni Bdayoni', 'https://gossip.example/bdayoni-cyprus', { title: 'קבוצה מקפריסין מתעניינת בבדיוני', date: f.d(-2), kind: 'rumour', tone: 'neutral' }),
  ]);
  seed.app_meta = { ...(seed.app_meta || {}), goldaMedia: { lastRunDay: f.today, lastRunAt: found, scanned: { p_amir: found, p_yoni: found }, lockUntil: 0 } };
}

module.exports = { memoryStore, memoryAdmin, wave4: { offerSeed, meetingSeed, mediaSeed, withMailBodies, OFFER_ID, OFFER_SUBJECT, OFFER_SNIPPET, PLAIN_SUBJECT, OFFER_TEXT, BRIEF_MAIL } };
