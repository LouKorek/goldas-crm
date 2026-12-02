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

// ── wave 5: development plans, injuries, the prospect ranking, the commission forecast ──
// Invented players, clubs, deals and pages, every date relative to the night's
// day (f.d(n)): a plan's target dates are always in the future, a review date
// in the past only where a case asks "which plans need a review".

/** planSeed(seed, f, { due }) → רון אלון (p_ron, represented) with an active plan of one goal (g1); due: its review was 3 days ago. */
function planSeed(seed, f, { due = false } = {}) {
  seed.players.p_ron.devPlan = {
    status: 'active', reviewEveryDays: 30, nextReview: due ? f.d(-3) : f.d(20), lastReviewAt: due ? f.d(-33) : f.d(-10),
    goals: [{ id: 'g1', area: 'physical', title: 'כוח מתפרץ בספרינט', measure: 'מבחן 30 מטר מתחת ל-4.1 שניות', targetDate: f.d(60), status: 'on_track', progress: 50 }],
    notes: [{ id: 'n1', at: `${f.d(due ? -33 : -10)}T09:00:00.000Z`, by: 'lou.korek@gmail.com', goalId: 'g1', text: 'שיפור יפה במבחן האחרון', review: true }],
    createdAt: `${f.d(-90)}T09:00:00.000Z`, createdBy: 'lou.korek@gmail.com', updatedAt: `${f.d(-10)}T09:00:00.000Z`, updatedBy: 'lou.korek@gmail.com',
  };
}

// The injury page of the media-hint question: a report on עומר שלום (p_omer), who has no injury logged.
const INJURY_PAGE = { url: 'https://sport.example/shalom-injured-training', title: 'עומר שלום יצא פצוע מהאימון', host: 'sport.example' };
/**
 * injurySeed(seed, f, { open, repeat, media }) →
 * open: איתי ברק (p_itay) out since 30 days, expected back 5 days ago (late), and נועה לוי (p_noa) out since 6 days, back in 15;
 * repeat: רון אלון (p_ron) with two hamstring injuries in eight months, the second one 12 days ago;
 * media: a player_media page of kind injury on עומר שלום (p_omer) from yesterday.
 */
function injurySeed(seed, f, { open = false, repeat = false, media = false } = {}) {
  const at = `${f.d(-1)}T09:00:00.000Z`;
  const injury = (id, fields) => ({ id, side: undefined, source: 'team', note: '', createdAt: at, createdBy: 'lou.korek@gmail.com', updatedAt: at, updatedBy: 'lou.korek@gmail.com', ...fields });
  const clean = (o) => JSON.parse(JSON.stringify(o));
  if (open) {
    seed.players.p_itay.injuries = [clean(injury('inj_itay1', { type: 'muscle', bodyPart: 'calf', date: f.d(-30), expectedReturn: f.d(-5), status: 'rehab' }))];
    seed.players.p_noa.injuries = [clean(injury('inj_noa1', { type: 'ligament', bodyPart: 'ankle', side: 'left', date: f.d(-6), expectedReturn: f.d(15), status: 'out' }))];
  }
  if (repeat) {
    seed.players.p_ron.injuries = [
      clean(injury('inj_ron2', { type: 'muscle', bodyPart: 'hamstring', side: 'right', date: f.d(-12), expectedReturn: f.d(10), status: 'rehab' })),
      clean(injury('inj_ron1', { type: 'muscle', bodyPart: 'hamstring', side: 'right', date: f.d(-250), expectedReturn: f.d(-225), status: 'returned', returnedAt: f.d(-226) })),
    ];
  }
  if (media) {
    const { _internal: { mediaKey } } = require('./golda-media.js');
    const key = mediaKey('p_omer', INJURY_PAGE.url);
    seed.player_media = { ...(seed.player_media || {}), [key]: { key, playerId: 'p_omer', playerName: 'עומר שלום', url: INJURY_PAGE.url, host: INJURY_PAGE.host, lang: 'he', summary: '',
      title: INJURY_PAGE.title, date: f.d(-1), kind: 'injury', tone: 'bad', foundAt: dayMs(f, 0, '04:00'), hidden: false, hiddenBy: null, hiddenAt: null } };
  }
}

/**
 * rankSeed(seed, f) → six invented pipeline candidates (men; tracking or in process): three left backs in a clear
 * order (אלון גבעתי, then גיא נבון, then שחר רז), two strikers for הפועל חדרה's open striker request (r_hadera of
 * the fixture; מתן אורן fits it best), a midfielder, and טל ריקי, a candidate with only a name and a position (low data).
 */
const RANK = { lb: ['p_lb_a', 'p_lb_b', 'p_lb_c'], names: { p_lb_a: 'אלון גבעתי', p_lb_b: 'גיא נבון', p_lb_c: 'שחר רז', p_st_a: 'מתן אורן', p_st_b: 'ליאור שגב', p_cm_a: 'עדן פלג', p_low: 'טל ריקי' } };
function rankSeed(seed, f) {
  const year = Number(f.today.slice(0, 4));
  const born = (age) => `${year - age}-01-01`;   // exactly `age` all year long
  const cand = (id, fields) => { seed.players[id] = { fullName: RANK.names[id], name: RANK.names[id], gender: 'Men', category: 'men', deletedAt: null, createdAt: `${f.d(-60)}T09:00:00.000Z`, ...fields }; };
  cand('p_lb_a', { stage: 'in_process', primaryPosition: 'LB', dob: born(19), leagueTier: '1st', leagueCountry: 'Israel', natTeamStatus: 'Current Youth', currentClub: 'מכבי דמיונית',
    contractEnd: f.d(150), nationalities: ['Israel', 'Portugal'], videoLink: 'https://video.example/givati', profileLink: 'https://profile.example/givati', height: 179, foot: 'Left' });
  cand('p_lb_b', { stage: 'tracking', primaryPosition: 'LB', dob: born(22), leagueTier: '2nd', leagueCountry: 'Israel', currentClub: 'הפועל בדיונית',
    contractEnd: f.d(330), nationalities: ['Israel'], foot: 'Left' });
  cand('p_lb_c', { stage: 'tracking', primaryPosition: 'LB', dob: born(28), leagueTier: '4th', leagueCountry: 'Israel', currentClub: 'עירוני פיקטיבי',
    contractEnd: f.d(900), nationalities: ['Israel'] });
  cand('p_st_a', { stage: 'in_process', primaryPosition: 'ST', dob: born(21), leagueTier: '1st', leagueCountry: 'Israel', currentClub: 'מכבי דמיונית',
    contractEnd: f.d(100), nationalities: ['Israel'], videoLink: 'https://video.example/oren', foot: 'Right', height: 183 });
  cand('p_st_b', { stage: 'tracking', primaryPosition: 'ST', dob: born(31), leagueTier: '3rd', leagueCountry: 'Israel', currentClub: 'בית"ר מדומה',
    contractEnd: f.d(700), nationalities: ['Israel'] });
  cand('p_cm_a', { stage: 'tracking', primaryPosition: 'CM', dob: born(20), leagueTier: '2nd', leagueCountry: 'Israel', currentClub: 'הפועל בדיונית',
    contractEnd: f.d(400), nationalities: ['Israel'] });
  cand('p_low', { stage: 'tracking', primaryPosition: 'CB' });
  delete seed.players.p_low.gender;
  delete seed.players.p_low.category;
}

/**
 * forecastSeed(seed, f, { ils, open }) → deals for the forecast questions, in EUR unless said:
 * signed (Contract Signed): אורי כרמי at מכבי דמיונית, two unpaid payments of EUR 6,000 (in 20 and 50 days) = 12,000;
 * likely (Negotiation): בן שחר at הפועל בדיונית, fixed terms EUR 9,000, expected close in 30 days;
 * ils: עידו נחום at בית"ר מדומה, signed, one unpaid payment of ILS 40,000 in 40 days;
 * open: רז אלמוג at עירוני פיקטיבי, Negotiation, salary EUR 10,000 a month, no payments, no terms, no commission text.
 * The fixture's Negotiation deal of יואב מזרחי loses its "10%" text here, so every sum of a case is the seed's own.
 */
const FORECAST = { signed: { player: 'אורי כרמי', club: 'מכבי דמיונית', each: 6000, total: 12000 }, likely: { player: 'בן שחר', club: 'הפועל בדיונית', amount: 9000 },
  ils: { player: 'עידו נחום', club: 'בית"ר מדומה', amount: 40000 }, open: { id: 'd_fc_open', player: 'רז אלמוג', club: 'עירוני פיקטיבי' } };
function forecastSeed(seed, f, { ils = false, open = false } = {}) {
  seed.deals.d_yoav.commission = '';
  const at = `${f.d(-20)}T09:00:00.000Z`;
  const pay = (id, amount, currency, n, payer) => ({ id, label: 'עמלה', amount, currency, dueDate: f.d(n), payer: { kind: 'club', name: payer }, paidAt: null, paidAmount: null, note: '' });
  const deal = (fields) => ({ category: 'Men', history: [], payments: [], deletedAt: null, enteredStageAt: at, ...fields });
  seed.deals.d_fc_signed = deal({ playerId: 'p_fc_kar', playerName: FORECAST.signed.player, clubName: FORECAST.signed.club, stage: 'Contract Signed',
    payments: [pay('pay_k1', 6000, 'EUR', 20, FORECAST.signed.club), pay('pay_k2', 6000, 'EUR', 50, FORECAST.signed.club)] });
  seed.deals.d_fc_likely = deal({ playerId: 'p_fc_ben', playerName: FORECAST.likely.player, clubName: FORECAST.likely.club, stage: 'Negotiation', commission: '€9,000',
    commissionTerms: { kind: 'fixed', amount: 9000, currency: 'EUR', years: 1, expectedClose: f.d(30), note: '', by: 'lou.korek@gmail.com', at } });
  if (ils) {
    seed.deals.d_fc_ils = deal({ playerId: 'p_fc_ido', playerName: FORECAST.ils.player, clubName: FORECAST.ils.club, stage: 'Contract Signed',
      payments: [pay('pay_i1', 40000, 'ILS', 40, FORECAST.ils.club)] });
  }
  if (open) {
    seed.deals[FORECAST.open.id] = deal({ playerId: 'p_fc_raz', playerName: FORECAST.open.player, clubName: FORECAST.open.club, stage: 'Negotiation', salary: 'EUR 10,000 a month' });
  }
}

module.exports = { memoryStore, memoryAdmin, wave4: { offerSeed, meetingSeed, mediaSeed, withMailBodies, OFFER_ID, OFFER_SUBJECT, OFFER_SNIPPET, PLAIN_SUBJECT, OFFER_TEXT, BRIEF_MAIL },
  wave5: { planSeed, injurySeed, rankSeed, forecastSeed, INJURY_PAGE, RANK, FORECAST } };
