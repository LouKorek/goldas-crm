// Golda's tools for training compensation and solidarity (package A of the
// FIFA wave): they run trainingCompensation and solidarityContribution from
// the shared domain, so WhatsApp gives the same number as the calculator
// screen (/fifa/calculator), and return the per-club lines, the total, the
// sources (document, edition, article with page, link), the assumptions, the
// notes and the closing line.
//
// The CRM holds no career history: the player record gives the date of birth
// and gender, a club record its country (and so its association) and, when
// set, its training category (clubs/{id}.trainingCategory). The career rows
// and the move come from the conversation. A fact that is missing is listed
// under `missing` and nothing is computed: Golda asks for it, never fills it
// from memory or from the web (plan 10.1). Registered through lib/golda-fifa.js.
const { trainingCompensation, solidarityContribution, rewardsText, TR_TEXT, associationOfCountry, associationName, CLUB_CATEGORIES, playerName } = require('@goldas/domain');
const { DISCLAIMER } = require('./regulations.js');

// A day as YYYY-MM-DD: matches "2024-07-01"; rejects "1.7.2024" and "2024-7-1".
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v) => DAY.test(String(v || ''));
const CATEGORY_ENUM = [...CLUB_CATEGORIES];

const CAREER_SCHEMA = {
  type: 'array',
  description: 'The player\'s registrations in date order (the player passport): one row per club, a loan under the club he was loaned to. Ask the writer for it; never fill it from memory or the web.',
  items: {
    type: 'object',
    properties: {
      club: { type: 'string' },
      country: { type: 'string', description: 'The club\'s country (as the CRM writes it, "Israel") or its FIFA association code ("ISR").' },
      from: { type: 'string', description: 'YYYY-MM-DD' },
      to: { type: 'string', description: 'YYYY-MM-DD; empty while still registered there' },
      status: { type: 'string', enum: ['amateur', 'professional'] },
      loan: { type: 'boolean' },
      category: { type: 'string', enum: CATEGORY_ENUM, description: 'The club\'s training category, only when the writer gave it (needed for the former club inside the EU/EEA).' },
    },
    required: ['club', 'country', 'from', 'status'],
  },
};
const PLAYER_PROPS = {
  playerId: { type: 'string', description: 'A player in the CRM: his date of birth and gender are read from the record.' },
  dateOfBirth: { type: 'string', description: 'YYYY-MM-DD, when there is no playerId or the record has none.' },
  gender: { type: 'string', enum: ['male', 'female'] },
  career: CAREER_SCHEMA,
};

const TOOL_DEFS = [
  { name: 'training_compensation', description: 'Training compensation estimate under FIFA RSTP art. 20 and Annexe 4 (calendar years of the 12th to 21st birthdays, FIFA\'s 2026 training costs, the EU/EEA rule of art. 6) for a player (playerId or dateOfBirth), his career and the move: a first professional registration or an international transfer. Returns the per-club lines (years, days, rate, amount), the total, the date to pay by, the sources (document, edition, article with page, link), the assumptions, the notes and the closing line. When the new club\'s category is not on record and its association has two categories (Israel: III and IV) it returns both. Missing facts come back under missing: ask for them. The same numbers as the calculator screen.',
    input_schema: {
      type: 'object',
      properties: {
        ...PLAYER_PROPS,
        move: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['first_professional', 'international_transfer'], description: 'first_professional: his first registration as a professional; international_transfer: a professional moving to a club of another association (before the end of the calendar year of his 23rd birthday). A move inside one association is national rules, not computed.' },
            registrationDate: { type: 'string', description: 'YYYY-MM-DD of the registration with the new club.' },
            newClubId: { type: 'string', description: 'The new club in the CRM: its country and training category are read from the record.' },
            newClubName: { type: 'string' },
            newClubCountry: { type: 'string', description: 'Country or FIFA association code of the new club, when there is no newClubId.' },
            newClubCategory: { type: 'string', enum: CATEGORY_ENUM, description: 'Only when the writer gave it or the club record has it.' },
            formerClubCategory: { type: 'string', enum: CATEGORY_ENUM },
            terminatedWithoutJustCause: { type: 'boolean', description: 'The former club terminated the contract without just cause.' },
            reacquiresAmateur: { type: 'boolean', description: 'The professional reacquires amateur status on the transfer.' },
            contractOffer: { type: 'string', enum: ['offered', 'not_offered', 'unknown'], description: 'EU/EEA: did the former club offer a contract in writing at least 60 days before the contract expired.' },
            trainingCompletedOn: { type: 'string', description: 'YYYY-MM-DD, only when the writer states training ended before the 21st birthday year.' },
            playerTerminatedWithJustCause: { type: 'boolean' },
          },
          required: ['type', 'registrationDate'],
        },
      },
      required: ['move'],
      additionalProperties: false,
    } },
  { name: 'solidarity_contribution', description: 'Solidarity contribution split under FIFA RSTP art. 21 and Annexe 5: 5% of the compensation of an international transfer of a professional (or a transfer inside one association to which a training club of another association is entitled), shared by calendar years of the 12th to 23rd birthdays. Pass the career, the transfer and the compensation (agreed amount, or the amount received with the 5% withheld; optional instalments). Returns each club\'s share and amount, what is not allocated, the date each instalment\'s share is due, the sources, the assumptions, the notes and the closing line. Missing facts come back under missing: ask for them.',
    input_schema: {
      type: 'object',
      properties: {
        ...PLAYER_PROPS,
        transfer: {
          type: 'object',
          properties: {
            fromCountry: { type: 'string', description: 'Country or FIFA association code of the club he leaves.' },
            toCountry: { type: 'string', description: 'Country or FIFA association code of the new club.' },
            toClubId: { type: 'string', description: 'The new club in the CRM, instead of toCountry.' },
            date: { type: 'string', description: 'YYYY-MM-DD of the registration with the new club.' },
          },
          required: ['date'],
        },
        compensation: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['agreed', 'received'], description: 'agreed: the fee in the transfer agreement; received: what the former club received, with the 5% already withheld.' },
            amount: { type: 'number' },
            currency: { type: 'string', description: 'EUR, USD, GBP...' },
            instalments: { type: 'array', items: { type: 'object', properties: { amount: { type: 'number' }, paidOn: { type: 'string' } }, required: ['amount'] } },
          },
          required: ['amount', 'currency'],
        },
      },
      required: ['transfer', 'compensation'],
      additionalProperties: false,
    } },
];
// Reading for every role.
const READ = ['training_compensation', 'solidarity_contribution'];
const ACTIONS = {};

const RULE = [
  'An estimate under the text and the amounts FIFA published: say "הערכה לפי הנוסח והסכומים שפורסמו" (in the chat\'s language) and list the assumptions.',
  'Every amount, percentage, date and count comes from this result only: no arithmetic of your own.',
  'Each rule you mention comes with its document, edition, article and page and the link, exactly as in sources; a source with status guidance is FIFA\'s Help Centre, not the regulation: say so ("לפי מרכז העזרה של FIFA, שאינו התקנון").',
  'Neutral wording: never say a club "must pay", "is entitled" or that something is allowed or forbidden; say what the annexe\'s text gives on the facts entered.',
  'When byCategory is returned, show each category\'s result and say the new club\'s category is not on record.',
  'Lines marked nationalRules are left to national rules and not computed: say so, with no number.',
  'End with the closing line (disclaimer), in the chat\'s language.',
].join(' ');

const clean = (s) => String(s || '').trim();
const genderOf = (v) => (v === 'Women' || v === 'female' ? 'female' : v === 'Men' || v === 'male' ? 'male' : undefined);
const categoryOf = (v) => (CATEGORY_ENUM.includes(clean(v).toUpperCase()) ? clean(v).toUpperCase() : null);

/** One live document, or null. */
async function docOf(db, col, id) {
  if (!id) return null;
  const s = await db.collection(col).doc(String(id)).get();
  return s.exists && !(s.data() || {}).deletedAt ? { id: s.id, ...s.data() } : null;
}

/** The player's facts: the record first, the typed facts where it has none. */
async function playerFacts(db, input, missing) {
  const player = await docOf(db, 'players', input.playerId);
  if (input.playerId && !player) throw new Error('player not found');
  const dateOfBirth = clean(input.dateOfBirth) || clean(player && player.dob);
  if (!isDay(dateOfBirth)) missing.push('dateOfBirth: the player\'s date of birth (YYYY-MM-DD)');
  const gender = genderOf(input.gender) || genderOf(player && player.gender);
  return { player, dateOfBirth, gender };
}

/** The career rows in the engine's shape; a row whose country is not recognised is listed as missing. */
function careerOf(rows, missing) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) missing.push('career: every club from the year of the 12th birthday, with country, from and to dates and amateur or professional');
  return list.map((r, i) => {
    const association = associationOfCountry(r.country || r.association);
    if (!association) missing.push(`career[${i}].country: the country of ${clean(r.club) || 'this club'} is not recognised`);
    if (!isDay(r.from)) missing.push(`career[${i}].from: the start date at ${clean(r.club) || 'this club'}`);
    return {
      club: clean(r.club), association: association || '', from: clean(r.from), to: clean(r.to),
      status: r.status === 'professional' ? 'professional' : 'amateur',
      ...(r.loan ? { loan: true } : {}),
      ...(categoryOf(r.category) ? { category: categoryOf(r.category) } : {}),
    };
  });
}

/** A club of the CRM as { name, association, category }. */
async function clubFacts(db, clubId) {
  const club = await docOf(db, 'clubs', clubId);
  if (clubId && !club) throw new Error('club not found');
  return club ? { name: clean(club.name), association: associationOfCountry(club.country), category: categoryOf(club.trainingCategory) } : null;
}

const sourcesOut = (r) => r.sources.map((s) => ({ document: s.document, edition: s.edition, article: s.article, url: s.url, readOn: s.readOn, status: s.status }));
const tcLinesOut = (r) => r.lines.map((l) => ({
  club: l.club, association: l.association, amount: l.nationalRules ? null : l.amount,
  ...(l.nationalRules ? { nationalRules: true } : {}), ...(l.former ? { former: true } : {}),
  ...(l.underClearingHouseMinimum ? { underClearingHouseMinimum: true } : {}), ...(l.note ? { note: l.note } : {}),
  years: l.years.map((y) => ({ year: y.year, days: y.days, daysInYear: y.daysIn, rate: y.rate, amount: y.amount })),
}));
const tcOut = (r) => ({
  applicable: r.applicable, due: r.due, reason: r.reason, category: r.category || null, currency: r.currency,
  euEea: !!r.euEea, baseRate: r.baseRate === undefined ? null : r.baseRate, total: r.total, payBy: r.payBy, lines: tcLinesOut(r),
});

function tools(ctx) {
  const { db } = ctx;
  return {
    training_compensation: async (input = {}) => {
      const missing = [];
      const move = input.move || {};
      const { player, dateOfBirth, gender } = await playerFacts(db, input, missing);
      const career = careerOf(input.career, missing);
      const fromClub = await clubFacts(db, move.newClubId);
      const newAssoc = (fromClub && fromClub.association) || associationOfCountry(move.newClubCountry);
      if (!newAssoc) missing.push('move.newClubCountry: the new club\'s country');
      if (!isDay(move.registrationDate)) missing.push('move.registrationDate: the date of the registration with the new club');
      if (!['first_professional', 'international_transfer'].includes(move.type)) missing.push('move.type: first_professional or international_transfer');
      const about = { ...(player ? { player: playerName(player), playerId: player.id } : {}), newClub: (fromClub && fromClub.name) || clean(move.newClubName), ...(newAssoc ? { newClubAssociation: `${newAssoc} (${associationName(newAssoc)})` } : {}) };
      if (missing.length) return { about, missing, note: 'Nothing was computed. Ask the writer for what is missing; never fill it from memory or from the web.' };
      const r = trainingCompensation({
        dateOfBirth, gender, career,
        move: {
          type: move.type, registrationDate: move.registrationDate,
          newClub: { name: about.newClub || '', association: newAssoc, category: categoryOf(move.newClubCategory) || (fromClub && fromClub.category) || null },
          formerClubCategory: categoryOf(move.formerClubCategory),
          terminatedWithoutJustCause: !!move.terminatedWithoutJustCause, reacquiresAmateur: !!move.reacquiresAmateur,
          contractOffer: move.contractOffer || 'unknown', trainingCompletedOn: clean(move.trainingCompletedOn) || undefined,
          playerTerminatedWithJustCause: !!move.playerTerminatedWithJustCause,
        },
      });
      return {
        about, errors: r.errors, errorsText: r.errors.map((e) => TR_TEXT[e] || e), ...tcOut(r), reasonText: r.reason ? TR_TEXT[r.reason] || r.reason : null,
        ...(r.byCategory ? { byCategory: r.byCategory.map((b) => ({ category: b.category, ...tcOut(b.result) })) } : {}),
        sources: sourcesOut(r), assumptions: r.assumptions, notes: r.notes,
        text: rewardsText('tc', r), rule: RULE, disclaimer: DISCLAIMER,
      };
    },
    solidarity_contribution: async (input = {}) => {
      const missing = [];
      const transfer = input.transfer || {};
      const comp = input.compensation || {};
      const { player, dateOfBirth, gender } = await playerFacts(db, input, missing);
      const career = careerOf(input.career, missing);
      const toClub = await clubFacts(db, transfer.toClubId);
      const toAssoc = (toClub && toClub.association) || associationOfCountry(transfer.toCountry);
      const lastRow = [...career].filter((r) => r.from && r.from < clean(transfer.date)).sort((a, b) => a.from.localeCompare(b.from)).pop();
      const fromAssoc = associationOfCountry(transfer.fromCountry) || (lastRow && lastRow.association) || null;
      if (!toAssoc) missing.push('transfer.toCountry: the new club\'s country');
      if (!fromAssoc) missing.push('transfer.fromCountry: the country of the club he leaves');
      if (!isDay(transfer.date)) missing.push('transfer.date: the date of the registration with the new club');
      if (!Number.isFinite(Number(comp.amount))) missing.push('compensation.amount: the transfer compensation');
      if (!clean(comp.currency)) missing.push('compensation.currency');
      const about = { ...(player ? { player: playerName(player), playerId: player.id } : {}), ...(toClub ? { newClub: toClub.name } : {}) };
      if (missing.length) return { about, missing, note: 'Nothing was computed. Ask the writer for what is missing; never fill it from memory or from the web.' };
      const instalments = Array.isArray(comp.instalments) && comp.instalments.length
        ? comp.instalments.map((i) => ({ amount: Number(i.amount), ...(isDay(i.paidOn) ? { paidOn: i.paidOn } : {}) })) : undefined;
      const r = solidarityContribution({
        dateOfBirth, gender, career,
        transfer: { fromAssociation: fromAssoc, toAssociation: toAssoc, date: transfer.date },
        compensation: { mode: comp.mode === 'received' ? 'received' : 'agreed', amount: Number(comp.amount), currency: clean(comp.currency).toUpperCase(), ...(instalments ? { instalments } : {}) },
      });
      const linesOut = (lines) => lines.map((l) => ({ club: l.club, association: l.association, share: l.share, amount: l.amount, entitled: l.entitled, ...(l.note ? { note: l.note } : {}) }));
      return {
        about, errors: r.errors, errorsText: r.errors.map((e) => TR_TEXT[e] || e), applicable: r.applicable, reason: r.reason, reasonText: r.reason ? TR_TEXT[r.reason] || r.reason : null, currency: r.currency,
        base: r.base, pot: r.pot, unallocated: r.unallocated, lines: linesOut(r.lines),
        instalments: r.instalments.map((i) => ({ amount: i.amount, dueBy: i.dueBy, lines: linesOut(i.lines) })),
        sources: sourcesOut(r), assumptions: r.assumptions, notes: r.notes,
        text: rewardsText('sol', r), rule: RULE, disclaimer: DISCLAIMER,
      };
    },
  };
}

/** Her lines about training compensation and solidarity in the system prompt (every role). */
function section(role) {
  void role;
  return '- Training compensation and solidarity ("כמה פיצויי אימון מגיעים על…", "כמה סולידריות יקבלו המועדונים שלו", "מה מגיע להפועל מהמכירה"): training_compensation (first professional registration, or an international transfer up to the year of the 23rd birthday) or solidarity_contribution (5% of a transfer fee), with the playerId when he is in the CRM and the clubs he played for from age 12 (country, dates, amateur or professional), which you ask for: the CRM does not hold the career. What comes back under missing, ask for; never fill it from memory or the web, and never guess a club\'s category. Show the lines, the total and the date as returned, with each rule\'s document, edition, article and link; say it is an estimate under the published text and amounts, give the assumptions, say guidance is FIFA\'s Help Centre and not the regulation, and end with the closing line. No arithmetic of your own and no "must pay" or "is entitled". The screen /fifa/calculator gives the same numbers.';
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section };
