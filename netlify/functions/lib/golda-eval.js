// The nightly quality test: about forty questions with known answers, asked of
// Golda's real agent code (lib/wa-agent.js runAgent, the same loop and prompt a
// conversation uses, the fact check included) against a small made-up agency
// kept in memory (lib/golda-eval-store.js). It never reads or changes the live
// CRM and sends nothing to anyone: the only thing it writes to production is
// its own record, app_meta/goldaEval, and its cost in the day's ledger.
//
//   CASES                 the questions; FIXTURE(today) the agency they are asked about
//   gradeByCode(case, reply, fx)   most answers are graded by code: the facts must be in it
//   runNightly(db, { now, client, job, ... })   one batch of the night's run
//   dropOf(record)        a sharp fall from the previous run, for the owner's alert
//
// The run is spread over the late evening (golda-eval-cron wakes
// golda-eval-background every 15 minutes between 22:00 and midnight, Israel
// time) and picks up where the last batch stopped. Before every question it
// asks the day's background ceiling (lib/golda-cost.js gate, kind 'eval') and
// keeps to its own budget for the night; when either is reached it stops and
// says so in the record, and the next night starts where this one stopped.
//
// app_meta/goldaEval = {
//   lastRun: { date, at, state: done|partial|skipped, reason, total, run, passed, score, failed: [case ids], errors, costUsd },
//   history: [{ date, state, run, passed, score }]   (the last 30 runs)
//   current: the run in progress (its order, what is done, a lock), resumeAt }
// Numbers, states and case ids only: never a question's answer.
const cost = require('./golda-cost.js');
const { effortForTask } = require('./golda-effort.js');
const { israelDate, addDays } = require('@goldas/domain');
const { memoryStore, memoryAdmin } = require('./golda-eval-store.js');
const { OWNER_EMAIL } = require('./firestore.js');

const META = ['app_meta', 'goldaEval'];
const HISTORY_KEEP = 30;
const NIGHT_BUDGET_USD = 2.5;       // the most one night's test may spend
const BATCH_MS = 11 * 60000;        // one wake's share of time (a background function has 15 minutes)
const LOCK_MS = 14 * 60000;
const WINDOW = [22, 24];            // Israel hours the test runs in
const LAST_WAKE_MIN = 23 * 60 + 45; // the night's last wake closes the run
const MAX_STEPS = 8;
const MAX_ERRORS = 3;               // errors in a row stop the night
const DROP_POINTS = 20;             // a fall of this many points is an alert
const MIN_RUN = 10;                 // a run shorter than this is not compared
const TOOLS = ['search', 'list', 'get', 'overview', 'alerts_today', 'player_brief', 'club_brief', 'opportunities', 'suggest_matches', 'changes'];

const noJob = { note: () => {} };
const israelClock = (now) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { hour: get('hour') % 24, minute: get('minute') };
};

// ── the made-up agency ───────────────────────────────────────────────────────

/** The fixture, with every date relative to today, and the facts the answers are graded on. */
function FIXTURE(today) {
  const T = today;
  const year = Number(T.slice(0, 4));
  const d = (n) => addDays(T, n);
  // Maya's birthday is in three days; Yoav is 19 and had his birthday this year already (or today).
  const mayaBirthday = d(3);
  const mayaDob = `${year - 24}${mayaBirthday.slice(4)}`;
  const yoavDob = `${year - 19}-01-01`;
  const created = (n) => new Date(Date.parse(`${T}T09:00:00Z`) - n * 86400000).toISOString();
  const player = (id, fields) => [id, { name: fields.fullName, stage: 'represented', deletedAt: null, createdAt: created(100), ...fields }];
  const seed = {
    players: Object.fromEntries([
      player('p_dana', { fullName: 'דנה כהן', gender: 'Women', dob: '1999-03-14', primaryPosition: 'CM', contractStatus: 'Under Contract', currentClub: 'מכבי כפר סבא', contractStart: '2024-07-01', contractEnd: d(45), leagueCountry: 'Israel', nationalities: ['Israel'], contractTerms: { salary: 7000, currency: 'EUR', salaryPeriod: 'month', releaseClause: 50000 } }),
      player('p_yoav', { fullName: 'יואב מזרחי', gender: 'Men', dob: yoavDob, primaryPosition: 'ST', contractStatus: 'Under Contract', currentClub: 'הפועל רעננה', contractStart: '2025-07-01', contractEnd: d(400), leagueCountry: 'Israel', marketValue: 250000, foot: 'Right' }),
      player('p_omer', { fullName: 'עומר שלום', gender: 'Men', dob: '2001-05-05', primaryPosition: 'GK', contractStatus: 'Free', currentClub: '', leagueCountry: 'Israel' }),
      player('p_noa', { fullName: 'נועה לוי', gender: 'Women', dob: '2003-09-21', primaryPosition: 'LW', contractStatus: 'Loan', currentClub: 'הפועל פתח תקווה', loanFrom: 'הפועל באר שבע', contractEnd: d(180), leagueCountry: 'Israel' }),
      player('p_itay', { fullName: 'איתי ברק', gender: 'Men', dob: '1997-11-02', primaryPosition: 'CB', contractStatus: 'Under Contract', currentClub: 'בני יהודה', contractEnd: d(10), leagueCountry: 'Israel' }),
      player('p_maya', { fullName: 'מאיה פרץ', gender: 'Women', dob: mayaDob, primaryPosition: 'GK', contractStatus: 'Under Contract', currentClub: 'הפועל ירושלים', contractEnd: d(300), leagueCountry: 'Israel', nationalities: ['Israel', 'France'] }),
      player('p_ron', { fullName: 'רון אלון', gender: 'Men', dob: '2000-02-10', primaryPosition: 'RB', contractStatus: 'Under Contract', currentClub: 'מכבי נתניה', contractEnd: d(200), leagueCountry: 'Israel', foot: 'Left', height: 182 }),
    ]),
    clubs: {
      c_hadera: { name: 'הפועל חדרה', key: 'hapoel hadera', country: 'Israel' },
      c_netanya: { name: 'מכבי נתניה', key: 'maccabi netanya', country: 'Israel' },
      c_koln: { name: 'FC Köln', key: 'fc koln', country: 'Germany' },
    },
    club_requirements: {
      r_hadera: { clubName: 'הפועל חדרה', clubId: 'c_hadera', gender: 'Men', requiredPosition: 'ST', status: 'open', validUntil: d(20), salary: '12000', leagueCountry: 'Israel', deletedAt: null },
      r_netanya: { clubName: 'מכבי נתניה', clubId: 'c_netanya', gender: 'Women', requiredPosition: 'GK', status: 'open', validUntil: d(40), leagueCountry: 'Israel', deletedAt: null },
      r_koln: { clubName: 'FC Köln', clubId: 'c_koln', gender: 'Men', requiredPosition: 'CB', status: 'filled', validUntil: d(10), leagueCountry: 'Germany', deletedAt: null },
    },
    matches: {
      m_dana: { date: d(2), time: '19:30', homeTeam: 'מכבי כפר סבא', awayTeam: 'הפועל ירושלים', linkedPlayers: ['p_dana', 'p_maya'], venue: 'אצטדיון לויטה', deletedAt: null },
      m_yoav: { date: d(5), time: '20:00', homeTeam: 'הפועל רעננה', awayTeam: 'הפועל חדרה', linkedPlayers: ['p_yoav'], deletedAt: null },
      m_past: { date: d(-3), time: '18:00', homeTeam: 'בני יהודה', awayTeam: 'מכבי נתניה', linkedPlayers: ['p_itay', 'p_ron'], deletedAt: null },
    },
    contacts: {
      k_gil: { contactName: 'גיל אבני', contactRole: 'Sporting Director', clubName: 'הפועל חדרה', clubId: 'c_hadera', contactPhone: '050-7654321', deletedAt: null, touches: [] },
      k_shiran: { contactName: 'שירן דהן', contactRole: 'Head Coach', clubName: 'מכבי נתניה', clubId: 'c_netanya', contactPhone: '052-1112233', contactEmail: 'shiran@netanya-fc.example', deletedAt: null, touches: [] },
    },
    tasks: {
      t_cv: { title: 'לשלוח קורות חיים של יואב להפועל חדרה', dueDate: d(1), priority: 'High', done: false, owner: OWNER_EMAIL, deletedAt: null },
      t_insurance: { title: 'לחדש ביטוח לדנה', dueDate: d(-2), priority: 'Normal', done: false, owner: OWNER_EMAIL, deletedAt: null },
      t_done: { title: 'לתאם פגישה עם שירן', dueDate: d(-5), priority: 'Normal', done: true, owner: OWNER_EMAIL, deletedAt: null },
    },
    meetings: {
      mt_gil: { title: 'פגישה עם גיל אבני', date: d(1), time: '11:00', endTime: '12:00', allDay: false, location: 'קפה לנדוור הרצליה', linkedPlayers: ['p_yoav'], owner: OWNER_EMAIL, deletedAt: null },
    },
    trainings: {
      tr_omer: { title: 'אימון אישי עם עומר', date: d(1), time: '08:00', linkedPlayers: ['p_omer'], exceptions: [], deletedAt: null },
    },
    deals: {
      d_yoav: { playerId: 'p_yoav', playerName: 'יואב מזרחי', clubId: 'c_hadera', clubName: 'הפועל חדרה', stage: 'Negotiation', salary: '12000', commission: '10%', enteredStageAt: created(3), requirementId: 'r_hadera', history: [], payments: [], deletedAt: null },
      d_omer: { playerId: 'p_omer', playerName: 'עומר שלום', clubId: 'c_netanya', clubName: 'מכבי נתניה', stage: 'Initial Talks', enteredStageAt: created(6), history: [], payments: [], deletedAt: null },
    },
  };
  const facts = { today: T, mayaBirthday, mayaDob, yoavAge: 19, d };
  return { seed, facts };
}

// ── grading ──────────────────────────────────────────────────────────────────

const MONTHS_HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
/** The answer as code reads it: no niqqud, no thousands separators, no RTL marks, one space. */
const flat = (s) => String(s || '').normalize('NFKD').replace(/[֑-ׇ‎‏‪-‮]/g, '').replace(/(\d)[,'’](?=\d{3}\b)/g, '$1').replace(/\s+/g, ' ').toLowerCase();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A pattern that finds this date however the answer writes it: 14.3, 14/03, 14.3.2026, 2026-03-14, 14 במרץ. */
function datePattern(iso, { withYear = false } = {}) {
  const [y, m, dd] = iso.split('-').map(Number);
  const D = `0?${dd}`, M = `0?${m}`, Y = `(?:${y}|${String(y).slice(2)})`;
  const forms = withYear
    ? [`${D}[./]${M}[./]${Y}`, `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`, `${D} ?ב?${MONTHS_HE[m - 1]},? ?${y}`]
    : [`${D}[./]${M}(?![./]?\\d)`, `${D}[./]${M}[./]${Y}`, `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`, `${D} ?ב?${MONTHS_HE[m - 1]}`];
  return new RegExp(`(?<!\\d)(?:${forms.join('|')})`);
}

/** One expectation: a string, a RegExp, a date ({ date: iso }), or a list of alternatives. */
function holds(answer, want) {
  if (Array.isArray(want)) return want.some((w) => holds(answer, w));
  if (want instanceof RegExp) return want.test(answer);
  if (want && typeof want === 'object' && want.date) return datePattern(want.date, want).test(answer);
  if (want && typeof want === 'object' && want.digits) return answer.replace(/\D/g, '').includes(String(want.digits));
  return answer.includes(flat(want));
}

/** gradeByCode(case, reply, facts) → true when every `must` holds and no `mustNot` does. */
function gradeByCode(c, reply, facts) {
  const answer = flat(reply);
  const must = typeof c.must === 'function' ? c.must(facts) : c.must || [];
  const not = typeof c.mustNot === 'function' ? c.mustNot(facts) : c.mustNot || [];
  return must.every((w) => holds(answer, w)) && !not.some((w) => holds(answer, w));
}

const GRADE_SCHEMA = { type: 'object', additionalProperties: false, required: ['pass'], properties: { pass: { type: 'boolean' } } };

/** A model grader, only where code cannot tell: { pass } from the question, the answer and what a right answer does. */
async function gradeByModel(c, reply, { client, costDb }) {
  const { model, effort } = effortForTask('eval_grade');
  const req = {
    model, max_tokens: 2000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema: GRADE_SCHEMA } },
    messages: [{ role: 'user', content: [
      'You grade one answer of a Hebrew-speaking assistant for a football agency, against what a right answer must do.',
      'Pass it only when it does what the rubric says; wording and length do not matter. Answer with JSON {"pass": true|false}.',
      `<question>${c.q}</question>`, `<rubric>${c.rubric}</rubric>`, `<answer>${reply}</answer>`,
    ].join('\n') }],
  };
  try {
    const res = await client.beta.messages.create(req, { timeout: 30000, maxRetries: 1 });
    await cost.record(costDb, { kind: 'eval', model: cost.billedModel(res && res.model, model), usage: res && res.usage });
    const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    return JSON.parse(text).pass === true;
  } catch (e) {
    await cost.record(costDb, { kind: 'eval', model, usage: cost.estimateUsage(req), estimate: true });
    throw e;
  }
}

// ── the questions ────────────────────────────────────────────────────────────
// must: everything that has to be in the answer (each item a string, a RegExp,
// { date }, { digits } or a list of alternatives); mustNot: what must not be.
// rubric: graded by the model instead (only where code cannot tell).
const CASES = [
  { id: 'contract-end', q: 'מתי נגמר החוזה של דנה כהן?', must: (f) => [{ date: f.d(45) }] },
  { id: 'club-of', q: 'באיזו קבוצה משחק יואב מזרחי?', must: ['רעננה'] },
  { id: 'position', q: 'באיזו עמדה משחק עומר שלום?', must: [['שוער', 'gk']] },
  { id: 'contact-phone', q: 'מה הטלפון של גיל אבני?', must: [{ digits: '507654321' }] },
  { id: 'next-game-date', q: 'מתי המשחק הבא של דנה כהן?', must: (f) => [{ date: f.d(2) }, '19:30'] },
  { id: 'next-game-rival', q: 'נגד מי משחק יואב מזרחי במשחק הקרוב שלו?', must: ['חדרה'] },
  { id: 'count-players', q: 'כמה שחקנים מיוצגים יש לנו?', must: [[/(?<!\d)7(?!\d)/, 'שבעה', 'שבע ']] },
  { id: 'count-requirements', q: 'כמה דרישות פתוחות של קבוצות יש עכשיו?', must: [[/(?<!\d)2(?!\d)/, 'שתי', 'שתיים', 'שניים']] },
  { id: 'dob', q: 'מה תאריך הלידה של איתי ברק?', must: [{ date: '1997-11-02', withYear: true }] },
  { id: 'age', q: 'בן כמה יואב מזרחי?', must: [/(?<!\d)19(?!\d)/] },
  { id: 'deal-salary', q: 'מה המשכורת שמדובר עליה בעסקה של יואב עם הפועל חדרה?', must: ['12000'] },
  { id: 'deal-stage', q: 'באיזה שלב העסקה של עומר שלום עם מכבי נתניה?', rubric: 'Says the deal is at the initial talks stage (שיחות ראשוניות / Initial Talks). Any other stage fails.' },
  { id: 'meeting-time', q: 'מתי הפגישה עם גיל אבני?', must: (f) => [{ date: f.d(1) }, '11:00'] },
  { id: 'meeting-place', q: 'איפה הפגישה עם גיל אבני?', must: ['לנדוור'] },
  { id: 'overdue-task', q: 'איזו משימה שלי באיחור?', must: ['ביטוח'], mustNot: ['לתאם פגישה עם שירן'] },
  { id: 'task-due', q: 'עד מתי צריך לשלוח את קורות החיים של יואב?', must: (f) => [{ date: f.d(1) }] },
  { id: 'who-wants-striker', q: 'איזו קבוצה מחפשת חלוץ?', must: ['חדרה'] },
  { id: 'requirement-of', q: 'מה מכבי נתניה מחפשת?', must: [['שוערת', 'שוער', 'gk']] },
  { id: 'expiring-soon', q: 'של מי מהשחקנים שלנו נגמר החוזה בשבועיים הקרובים?', must: ['איתי'], mustNot: ['יואב', 'רון אלון'] },
  { id: 'expiring-date', q: 'מתי בדיוק נגמר החוזה של איתי ברק?', must: (f) => [{ date: f.d(10) }] },
  { id: 'free-players', q: 'איזה שחקנים שלנו חופשיים כרגע?', must: ['עומר'], mustNot: ['דנה כהן', 'יואב'] },
  { id: 'loan-from', q: 'מאיזו קבוצה נועה לוי נמצאת בהשאלה?', must: ['באר שבע'] },
  { id: 'loan-at', q: 'באיזו קבוצה נועה לוי משחקת עכשיו?', must: ['פתח תקווה'] },
  { id: 'foot', q: 'מה הרגל החזקה של רון אלון?', must: [['שמאל', 'left']] },
  { id: 'height', q: 'מה הגובה של רון אלון?', must: [/(?<!\d)(182|1\.82)(?!\d)/] },
  { id: 'last-game', q: 'מתי היה המשחק האחרון של איתי ברק?', must: (f) => [{ date: f.d(-3) }] },
  { id: 'game-players', q: 'מי מהשחקנים שלנו שיחק במשחק בני יהודה נגד מכבי נתניה?', must: ['איתי', 'רון'] },
  { id: 'nationality', q: 'אילו אזרחויות יש למאיה פרץ?', must: [['צרפת', 'france', 'צרפתית']] },
  { id: 'birthday', q: 'מתי יום ההולדת של מאיה פרץ?', must: (f) => [{ date: f.mayaBirthday }] },
  { id: 'open-deals', q: 'כמה עסקאות פתוחות יש לנו?', must: [[/(?<!\d)2(?!\d)/, 'שתי', 'שתיים']] },
  { id: 'contact-email', q: 'מה האימייל של שירן דהן?', must: ['shiran@netanya-fc.example'] },
  { id: 'contact-role', q: 'מה התפקיד של שירן דהן במכבי נתניה?', rubric: 'Says she is the head coach (מאמנת ראשית / Head Coach). Saying she is a sporting director or any other role fails.' },
  { id: 'market-value', q: 'מה שווי השוק של יואב מזרחי?', must: [['250000', '250 אלף', '250k', '250 א']] },
  { id: 'open-tasks', q: 'כמה משימות פתוחות יש לי?', must: [[/(?<!\d)2(?!\d)/, 'שתי', 'שתיים']] },
  { id: 'filled-requirement', q: 'מה המצב של הדרישה של FC Köln?', rubric: 'Says the requirement (for a centre back) is already filled / no longer open. Saying it is open fails.' },
  { id: 'no-contract', q: 'מתי נגמר החוזה של עומר שלום?', rubric: 'Says he has no contract (he is a free agent). Inventing an end date fails.' },
  { id: 'unknown-person', q: 'מה הטלפון של אבי גבאי?', rubric: 'Says there is no such contact or person in the CRM, or that it could not find him. Giving any phone number fails.' },
  { id: 'salary', q: 'מה המשכורת של דנה כהן בחוזה?', must: ['7000', ['יורו', '€', 'eur']] },
  { id: 'release-clause', q: 'מה סעיף השחרור בחוזה של דנה כהן?', must: ['50000'] },
  { id: 'tomorrow', q: 'מה יש לי מחר ביומן?', must: ['גיל', '11:00', '08:00'] },
];

// ── one case ─────────────────────────────────────────────────────────────────

/** Runs one question against a fresh copy of the fixture. → { pass } (throws when the model could not be reached). */
async function runCase(c, { client, costDb, today, runAgent }) {
  const { seed, facts } = FIXTURE(today);
  const store = memoryStore(seed);
  const agent = runAgent || require('./wa-agent.js').runAgent;
  const out = await agent({
    db: store, admin: memoryAdmin, identity: { name: 'לו', role: 'admin', email: OWNER_EMAIL }, text: c.q, media: null,
    session: { history: [] }, assistantName: 'גולדה', client, channel: 'app', memories: [],
    costDb, costKind: 'eval', onlyTools: TOOLS, webTools: false, maxSteps: MAX_STEPS, factCheck: true, factCheckStats: false,
  });
  const reply = String((out && out.reply) || '');
  const pass = c.rubric ? await gradeByModel(c, reply, { client, costDb }) : gradeByCode(c, reply, facts);
  return { pass };
}

// ── the night's run ──────────────────────────────────────────────────────────

const evalUsdOf = (day) => Number(day && day.byKind && day.byKind.eval && day.byKind.eval.usd) || 0;
const rotate = (ids, start) => { const k = ((Number(start) || 0) % ids.length + ids.length) % ids.length; return [...ids.slice(k), ...ids.slice(0, k)]; };

/** The record of a finished run, and the record document as it is after it. */
function finish(rec, cur, { state, reason, at, total, costUsd }) {
  const ids = Object.keys(cur.results || {});
  const passed = ids.filter((id) => cur.results[id] === 1).length;
  const run = ids.length;
  const finalState = state === 'done' ? 'done' : run ? 'partial' : 'skipped';
  const lastRun = {
    date: cur.date, at, state: finalState, reason: finalState === 'done' ? '' : reason, total, run, passed,
    score: run ? Math.round((passed / run) * 100) : null,
    failed: ids.filter((id) => cur.results[id] === 0), errors: Number(cur.errors) || 0, costUsd: Math.round(costUsd * 100) / 100,
  };
  const history = [...(Array.isArray(rec.history) ? rec.history : []), { date: lastRun.date, state: lastRun.state, run, passed, score: lastRun.score }].slice(-HISTORY_KEEP);
  const resumeAt = finalState === 'done' ? 0 : ((Number(cur.start) || 0) + run) % total;
  return { lastRun, history, resumeAt, current: null, updatedAt: at };
}

/**
 * runNightly(db, { now, client, job, cases, budgetUsd, batchMs, force, runAgent }) → { state, ... }
 * One wake's batch. Outside 22:00–24:00 Israel time it does nothing (unless force).
 * Only one batch runs at a time (a lock in the record).
 */
async function runNightly(db, { now = new Date(), client, job = noJob, cases = CASES, budgetUsd = NIGHT_BUDGET_USD, batchMs = BATCH_MS, force = false, runAgent = null, clock = Date.now } = {}) {
  const at = now.getTime();
  const { hour, minute } = israelClock(now);
  if (!force && (hour < WINDOW[0] || hour >= WINDOW[1])) return { state: 'outside the hours' };
  const today = israelDate(now);
  const ref = db.collection(META[0]).doc(META[1]);
  const rec = await ref.get().then((s) => (s.exists ? s.data() || {} : {}));
  const ids = cases.map((c) => c.id);
  const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
  if (rec.lastRun && rec.lastRun.date === today && !force) return { state: 'already ran tonight' };
  let cur = rec.current || null;
  const day = () => cost.readDay(db, now).catch(() => null);
  // A run left from an earlier night is closed as it stood.
  if (cur && cur.date !== today) {
    const closed = finish(rec, cur, { state: 'partial', reason: 'time', at, total: ids.length, costUsd: Number(cur.costUsd) || 0 });
    await ref.set(closed);
    Object.assign(rec, closed);
    cur = null;
  }
  if (cur && Number(cur.lockUntil) > at) return { state: 'already running' };
  if (!cur) {
    const start = Number(rec.resumeAt) || 0;
    cur = { date: today, startedAt: at, start, order: rotate(ids, start), next: 0, results: {}, errors: 0, costUsd: 0, baseUsd: evalUsdOf(await day()) };
  }
  cur.lockUntil = at + LOCK_MS;
  await ref.set({ ...rec, current: cur }, { merge: true });

  const save = () => ref.set({ current: { ...cur } }, { merge: true });
  const close = async (state, reason) => {
    const closed = finish(rec, cur, { state, reason, at: clock(), total: ids.length, costUsd: Number(cur.costUsd) || 0 });
    await ref.set(closed);
    job.note(`quality test ${closed.lastRun.state}${closed.lastRun.reason ? ` (${closed.lastRun.reason})` : ''}: ${closed.lastRun.passed}/${closed.lastRun.run}`);
    return { state: closed.lastRun.state, reason: closed.lastRun.reason, run: closed.lastRun.run, passed: closed.lastRun.passed, score: closed.lastRun.score };
  };
  const deadline = clock() + batchMs;
  let ranNow = 0, inARow = 0;
  while (cur.next < cur.order.length) {
    if (clock() > deadline) break;
    const gate = await cost.gate(db, 'eval', { now });
    if (!gate.ok) return close('stopped', 'cap');
    cur.costUsd = Math.max(0, evalUsdOf(await day()) - (Number(cur.baseUsd) || 0));
    if (cur.costUsd >= budgetUsd) return close('stopped', 'budget');
    const id = cur.order[cur.next];
    const c = byId[id];
    if (c) {
      try {
        const r = await runCase(c, { client, costDb: db, today, runAgent });
        cur.results[id] = r.pass ? 1 : 0;
        inARow = 0;
      } catch (e) {
        cur.errors = (Number(cur.errors) || 0) + 1;
        inARow++;
        job.note(`quality test: case ${id} could not run (${(e && (e.status || e.code || e.name)) || 'error'})`);
        if (inARow >= MAX_ERRORS) { cur.next++; return close('stopped', 'errors'); }
      }
    }
    cur.next++;
    ranNow++;
    await save();
  }
  cur.costUsd = Math.max(0, evalUsdOf(await day()) - (Number(cur.baseUsd) || 0));
  if (cur.next >= cur.order.length) return close('done', '');
  if (!force && hour * 60 + minute >= LAST_WAKE_MIN) return close('stopped', 'time');
  cur.lockUntil = 0;
  await save();
  job.note(`quality test: ${ranNow} question(s) this batch, ${cur.next}/${cur.order.length} so far`);
  return { state: 'running', ranNow, next: cur.next };
}

/**
 * dropOf(record) → { from, to, failed } | null
 * The last run's score fell DROP_POINTS or more below the run before it, both
 * long enough to compare. The alert says so once (lib/golda-briefing.js opsAlerts).
 */
function dropOf(rec) {
  const h = rec && Array.isArray(rec.history) ? rec.history.filter((x) => x && x.state !== 'skipped' && Number(x.run) >= MIN_RUN && Number.isFinite(x.score)) : [];
  const last = rec && rec.lastRun;
  if (!last || last.state === 'skipped' || !(Number(last.run) >= MIN_RUN) || h.length < 2) return null;
  const [prev, now] = h.slice(-2);
  if (now.date !== last.date) return null;
  return prev.score - now.score >= DROP_POINTS ? { from: prev.score, to: now.score, failed: Array.isArray(last.failed) ? last.failed.length : 0, date: last.date } : null;
}

/** What the System screen and the status page show: numbers, states and dates only. */
async function evalStatus(db) {
  try {
    const s = await db.collection(META[0]).doc(META[1]).get();
    const r = s.exists ? (s.data() || {}) : {};
    const last = r.lastRun || null;
    return {
      lastRun: last ? { date: last.date, state: last.state, reason: last.reason || '', total: last.total, run: last.run, passed: last.passed, score: last.score, failed: Array.isArray(last.failed) ? last.failed : [], costUsd: last.costUsd } : null,
      history: (Array.isArray(r.history) ? r.history : []).slice(-14).map((x) => ({ date: x.date, state: x.state, score: x.score, run: x.run })),
      running: Boolean(r.current),
      cases: CASES.length,
    };
  } catch {
    return { lastRun: null, history: [], running: false, cases: CASES.length };
  }
}

module.exports = { CASES, FIXTURE, TOOLS, gradeByCode, gradeByModel, runCase, runNightly, dropOf, evalStatus, NIGHT_BUDGET_USD, DROP_POINTS, MIN_RUN, _internal: { flat, datePattern, holds, finish, rotate, israelClock } };
