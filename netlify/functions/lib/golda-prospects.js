// Prospect ranking (wave 5, idea 9, package C): the tool prospect_rank, a
// module of lib/golda-work.js.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), RANK_READY }   (lib/golda-work.js)
//
// prospect_rank (read, every team role) loads the pipeline players (tracking,
// in process), the open club requirements, this season's match rows, the
// touches of the last 30 days (contact touches and timeline entries that name
// a player) and the saved weights (settings/prospectRank, else the defaults),
// and returns the top rows of @goldas/domain rankProspects: score, coverage,
// low data, every factor with its value, weight, points and reason, and the
// missing fields, plus the weights used. The score is the plain weighted sum
// of stored fields, never a model's opinion and never Golda's: she shows the
// sum, explains it with the factors and marks any comment of her own as hers.
// Free text (notes) is never read. One-off `weights` change one answer and are
// never saved: an admin saves weights on the ranking screen
// (/scouting/ranking, apps/web/src/data/prospectRank.js).
//
// Money: no row carries an asking salary, a fee or a requirement's budget, for
// any role; the `need` factor uses the matching score only as a number and
// names the requirement by its club and position. Represented players are
// never listed. The player's own Golda gets none of this (lib/golda-player.js).
//
// RANK_READY hides the package: while it is false TOOL_DEFS, READ and ACTIONS
// are empty, tools() gives none and section() adds no prompt line. The merge
// step flips it. The tests call the implementation through _internal.
const {
  rankProspects, cleanRankWeights, rankAge, isOpenRequirement, israelDate, addDays, seasonOf,
  stageOfPlayer, categoryFromPlayer, clubKey, RANK_FACTORS, RANK_WEIGHT_MAX, RANK_TOUCH_DAYS, POSITIONS, CATEGORIES,
} = require('@goldas/domain');

const RANK_READY = true;

const SETTINGS = ['settings', 'prospectRank'];
const N_DEFAULT = 10;
const N_MAX = 25;
const AGE_MIN = 14;
const AGE_MAX = 45;
const CLUB_MAX = 80;
const PERCENT = 100;
/** The month a season starts (seasonOf: July), so this season's matches are read from its first day. */
const SEASON_START = '-07-01';
const YEAR_DIGITS = 4;
/** Timeline entries that are a touch with the player (not the system's own stage changes). */
const TOUCH_KINDS = ['note', 'call', 'meeting', 'message'];
// An id as Firestore and the app write them: letters, digits, _ and -, 1-160 long.
// Matches 'req_12-a'; rejects 'a/b' and ''. https://regex101.com/?regex=%5E%5BA-Za-z0-9_-%5D%7B1%2C160%7D%24&testString=req_12-a%0Aa%2Fb
const ID_RX = /^[A-Za-z0-9_-]{1,160}$/;

const str = (v, max = 200) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, max));
const live = (rows) => (rows || []).filter((r) => r && !r.deletedAt);
const rowsOf = (snap) => (snap && snap.docs ? snap.docs.map((d) => ({ id: d.id, ...d.data() })) : []);
const nowOf = (ctx) => (ctx.now ? new Date(typeof ctx.now === 'function' ? ctx.now() : ctx.now) : new Date());

const DEFS = [
  { name: 'prospect_rank',
    description: 'The prospect ranking: the pipeline candidates (tracking and in process, never represented players) ranked by a plain weighted sum of eight factors read from stored fields (age, level: league tier and national team, minutes this season, fit to the open club requests, contract end, progress in the pipeline, passport, profile completeness). An unknown factor is left out and the rest rescaled; coverage says how much of the weight was known and lowData marks rows under 50%. Each row gives the score, coverage, every factor with value, weight, points and reason, and the missing fields. Use it for "who are the best prospects", "top left backs", "who fits <club>\'s request best", and "why is X first". Show the engine\'s order and scores as they are; never reorder or invent a factor. Free-text notes never count. weights changes them for this one answer only (never saved); an admin saves weights on the ranking screen.',
    input_schema: { type: 'object', additionalProperties: false, properties: {
      position: { type: 'string', enum: [...POSITIONS], description: 'Only players who play this position (primary or secondary): GK CB RB LB CDM CM CAM RM LM RW LW CF ST.' },
      pipeline: { type: 'string', enum: [...CATEGORIES], description: 'Only one market: men, women, youth, jewish (Jewish abroad).' },
      maxAge: { type: 'integer', minimum: AGE_MIN, maximum: AGE_MAX, description: 'Only players this age or younger (a player with no date of birth is left out).' },
      club: { type: 'string', description: 'Score the fit factor against this club\'s open requests only (the club name as the writer said it).' },
      requirementId: { type: 'string', description: 'Score the fit factor against this one requirement: only the players it takes, in its position unless position is given.' },
      n: { type: 'integer', minimum: 1, maximum: N_MAX, description: `How many rows (default ${N_DEFAULT}, at most ${N_MAX}).` },
      weights: { type: 'object', additionalProperties: false, description: 'Weights 0..100 for this answer only, e.g. { "age": 40 }; the others keep the saved ones. Never saved.',
        properties: Object.fromEntries(RANK_FACTORS.map((f) => [f, { type: 'number', minimum: 0, maximum: RANK_WEIGHT_MAX }])) },
    } } },
];
const TOOL_DEFS = RANK_READY ? DEFS : [];
const READ = RANK_READY ? ['prospect_rank'] : [];
const ACTIONS = {};

/** Everything the ranking reads, in one round of reads. */
async function loadData(db, today) {
  const seasonStart = `${String(seasonOf(today)).slice(0, YEAR_DIGITS)}${SEASON_START}`;
  const sinceDay = addDays(today, -RANK_TOUCH_DAYS);
  const since = `${sinceDay}T00:00:00`;
  // interactions.at is an ISO string from every writer today, but Firestore orders types apart (a string
  // range never returns a Timestamp), so a row stored with a Timestamp is read by a second, Date range;
  // the two are merged by id. The engine reads either (toDateStr).
  const touchRows = () => Promise.all([
    db.collection('interactions').where('at', '>=', since).get().then(rowsOf).catch(() => []),
    db.collection('interactions').where('at', '>=', new Date(`${sinceDay}T00:00:00Z`)).get().then(rowsOf).catch(() => []),
  ]).then(([a, b]) => [...new Map([...a, ...b].map((r) => [r.id, r])).values()]);
  const [players, requirements, matches, contacts, interactions, saved] = await Promise.all([
    db.collection('players').get().then(rowsOf).then(live),
    db.collection('club_requirements').get().then(rowsOf).then(live),
    db.collection('matches').where('date', '>=', seasonStart).get().then(rowsOf).then(live).catch(() => []),
    db.collection('contacts').get().then(rowsOf).then(live).catch(() => []),
    touchRows(),
    db.collection(SETTINGS[0]).doc(SETTINGS[1]).get().then((s) => (s.exists ? s.data() || {} : null)).catch(() => null),
  ]);
  const touches = [
    ...contacts.flatMap((c) => (Array.isArray(c.touches) ? c.touches : []).filter((t) => t && t.playerId).map((t) => ({ playerId: t.playerId, at: t.at }))),
    ...interactions.filter((i) => i.playerId && TOUCH_KINDS.includes(i.kind)).map((i) => ({ playerId: i.playerId, at: i.at })),
  ];
  return { players, requirements, matches, touches, saved };
}

/** The writer's one-off weights over the saved ones: { weights, from, ignored } or { error }. */
function weightsFor(saved, oneOff) {
  const base = cleanRankWeights(saved && saved.weights).weights;
  if (oneOff === undefined || oneOff === null) return { weights: base, from: saved && saved.weights ? 'saved' : 'default', ignored: [] };
  if (typeof oneOff !== 'object' || Array.isArray(oneOff)) return { error: 'bad_weights' };
  const ignored = Object.keys(oneOff).filter((k) => !RANK_FACTORS.includes(k));
  const given = Object.fromEntries(Object.entries(oneOff).filter(([k]) => RANK_FACTORS.includes(k)));
  const { weights, usedDefaults } = cleanRankWeights({ ...base, ...given });
  return { weights, from: usedDefaults ? 'default_all_zero_refused' : 'this_answer', ignored };
}

/** One ranked row as the tool returns it: no money, the reason in the writer's language. */
function toolRow(row, i, player, today, lang) {
  const he = lang === 'he';
  return {
    rank: i + 1,
    id: row.id,
    name: row.name,
    age: rankAge(player.dob, today),
    position: str(player.primaryPosition, 8),
    club: str(player.currentClub, CLUB_MAX),
    pipeline: categoryFromPlayer(player),
    stage: stageOfPlayer(player),
    score: row.score,
    coverage: Math.round(row.coverage * PERCENT),
    lowData: row.lowData,
    factors: row.factors.map((f) => ({ factor: f.factor, value: f.value, weight: f.weight, points: f.points, why: he ? f.why.he : f.why.en })),
    missing: row.missing,
  };
}

/** The tool implementations (tests call them through _internal even while hidden). */
function rankTools(ctx) {
  const { db, identity = {}, role } = ctx;
  return {
    prospect_rank: async (input = {}) => {
      if (!role || role === 'player' || identity.role === 'player') throw new Error('the prospect ranking is for the agency team only');
      const { position, pipeline, maxAge, club, requirementId, n, weights } = input || {};
      const pos = str(position, 8).toUpperCase();
      if (pos && !POSITIONS.includes(pos)) return { ok: false, code: 'bad_position', positions: POSITIONS };
      const market = str(pipeline, 10).toLowerCase();
      if (market && !CATEGORIES.includes(market)) return { ok: false, code: 'bad_pipeline', pipelines: CATEGORIES };
      const age = maxAge === undefined || maxAge === null || maxAge === '' ? null : Number(maxAge);
      if (age !== null && !(Number.isInteger(age) && age >= AGE_MIN && age <= AGE_MAX)) return { ok: false, code: 'bad_max_age' };
      const reqId = str(requirementId, 160);
      if (reqId && !ID_RX.test(reqId)) return { ok: false, code: 'bad_requirement_id' };
      const count = Math.min(N_MAX, Math.max(1, Number.isInteger(Number(n)) && Number(n) > 0 ? Number(n) : N_DEFAULT));

      const now = nowOf(ctx);
      const today = israelDate(now);
      const data = await loadData(db, today);
      const w = weightsFor(data.saved, weights);
      if (w.error) return { ok: false, code: w.error };

      const named = reqId ? data.requirements.find((r) => r.id === reqId) : null;
      if (reqId && !named) return { ok: false, code: 'requirement_not_found' };
      const clubName = str(club, CLUB_MAX);
      const open = data.requirements.filter((r) => isOpenRequirement(r, today));
      const filter = {
        ...(pos ? { position: pos } : {}), ...(market ? { pipeline: market } : {}), ...(age !== null ? { maxAge: age } : {}),
        ...(clubName ? { club: clubName } : {}), ...(reqId ? { requirementId: reqId } : {}),
      };
      const rows = rankProspects(data.players, { weights: w.weights, requirements: data.requirements, matchRows: data.matches, touches: data.touches, today, filter });
      const byId = new Map(data.players.map((p) => [p.id, p]));
      const shown = rows.slice(0, count).map((r, i) => toolRow(r, i, byId.get(r.id) || {}, today, ctx.lang));
      const clubOpen = clubName && !reqId ? open.filter((r) => (clubKey(clubName) && clubKey(r.clubName) === clubKey(clubName)) || r.clubId === clubName).length : null;
      return {
        ok: true,
        today,
        filter,
        weights: w.weights,
        weightsFrom: w.from,
        ...(w.ignored.length ? { ignoredWeights: w.ignored } : {}),
        // The requirement by its club and position only: never its budget.
        ...(named ? { requirement: { id: named.id, club: str(named.clubName, CLUB_MAX), position: str(named.requiredPosition, 8), open: isOpenRequirement(named, today) } } : {}),
        openRequests: open.length,
        ...(clubOpen !== null ? { clubOpenRequests: clubOpen } : {}),
        ...(clubOpen === 0 ? { code: 'no_open_request_for_this_club' } : {}),
        ranked: rows.length,
        shown: shown.length,
        rows: shown,
        note: 'The engine\'s order and scores: show them as they are. score = 100 × Σ(weight × value) ÷ Σ(weight of the known factors); points add up to the score. Say when a row is lowData and name its missing fields. Mark any comment of your own as yours; never reorder. Weights are changed by an admin on the ranking screen (Scouting → Prospect ranking).',
      };
    },
  };
}

/** The prompt lines of this package. */
function rankSection(role) {
  if (!role || role === 'player') return '';
  return [
    '- Prospect ranking: "who are the best prospects / the top left backs / who fits <club>\'s request" → prospect_rank (position, pipeline, maxAge, club or requirementId, n). The ranking is a sum you show, never your opinion: give the rows in the engine\'s order with their scores and, for each, its two strongest factors. "Why is he first?" → list his factors with their points (and the missing ones). Say when a row is low on data and which fields are missing. Never reorder the list by your own judgement and never invent a factor ("talent", "potential"); a comment of your own is marked as yours. Weights are changed by an admin on the ranking screen (Scouting → Prospect ranking); weights in the tool are for one answer only.',
  ].join('\n');
}

/** The tool implementations ({} while hidden). */
function tools(ctx) {
  return RANK_READY ? rankTools(ctx) : {};
}

/** The prompt lines of this package ('' while hidden). */
function section(role, channel = 'whatsapp') {
  return RANK_READY ? rankSection(role, channel) : '';
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, RANK_READY, _internal: { DEFS, rankTools, rankSection, loadData, weightsFor } };
