// A second look at the facts before an answer goes out.
//
// Golda reads the CRM through her tools and then writes her answer. Once in a
// while the answer says a date, an hour, a number, an amount or a name that is
// not what the tool returned (a contract that ends 30.6 written as 31.6, a club
// with a similar name). checkDraft() runs after the draft is written and before
// it is sent: one small model call that sees ONLY the draft and the tool
// results of this turn, and answers with exact corrections. The code applies
// them as exact text replacements, once. There is no second round.
//
// It is skipped when there is nothing to check: no tool data was read this
// turn, or the draft holds no date, hour, number, amount and none of the names
// the tools returned. Whatever goes wrong (a timeout, an error, an answer that
// is not the expected shape) the draft goes out as it was and the failure is
// logged: the check never blocks or holds up an answer for long.
//
// Its cost is recorded in the day's ledger as its own kind, 'factcheck', which
// is foreground like a chat (a person is waiting), so the ceiling never blocks
// it. How often it ran and how often it changed something is kept per day in
// app_meta/goldaFactCheck (numbers only), shown on the System screen and on
// the status page.
const cost = require('./golda-cost.js');
const { effortForTask } = require('./golda-effort.js');
const { israelDate } = require('@goldas/domain');

const STATS = ['app_meta', 'goldaFactCheck'];
const STAT_DAYS = 14;
const TOOL_DATA_MAX = 40000;    // characters of tool results the check reads
const ONE_RESULT_MAX = 12000;   // characters of one tool result
const MAX_CORRECTIONS = 8;
const TIMEOUT_MS = 20000;
const MAX_TOKENS = 4000;
const MIN_DRAFT = 12;           // shorter than this there is no fact worth a call

// Fields that name a person, a club or a game in what the tools return.
const NAME_FIELDS = new Set(['fullName', 'playerName', 'name', 'clubName', 'agencyName', 'currentClub', 'contactName', 'homeTeam', 'awayTeam', 'club', 'loanFrom']);
const MONTHS = /(ינואר|פברואר|מרץ|מרס|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר|january|february|march|april|may|june|july|august|september|october|november|december)/i;
const MONEY = /[€$₪£]|יורו|דולר|שקל|ש"ח|אלף|מיליון/;
// Golda's buttons ([[כפתורים: ...]]) and links are never touched.
const KEEP = /(\[\[[\s\S]*?\]\]|https?:\/\/\S+)/g;

/** Every name the tool results hold, from the fields that carry names. */
function namesIn(log = []) {
  const out = new Set();
  const walk = (v, depth = 0) => {
    if (!v || depth > 6) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 300)) walk(x, depth + 1); return; }
    if (typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (NAME_FIELDS.has(k) && typeof x === 'string' && x.trim().length >= 3) out.add(x.trim());
      else if (x && typeof x === 'object') walk(x, depth + 1);
    }
  };
  for (const r of log) { try { walk(JSON.parse(r.output)); } catch { /* not JSON: no names */ } }
  return [...out];
}

/** Does the draft say anything the tool data could prove wrong? */
function hasFacts(draft, names = []) {
  const t = String(draft || '').replace(KEEP, ' ');
  if (t.trim().length < MIN_DRAFT) return false;
  if (/\d/.test(t) || MONTHS.test(t) || MONEY.test(t)) return true;
  return names.some((n) => t.includes(n) || n.split(/\s+/).some((w) => w.length >= 3 && t.includes(w)));
}

/** The tool results as the check reads them: newest last, capped. */
function toolText(log = []) {
  const parts = [];
  let size = 0;
  for (let i = log.length - 1; i >= 0 && size < TOOL_DATA_MAX; i--) {
    const r = log[i];
    const body = String(r.output || '').slice(0, ONE_RESULT_MAX);
    const part = `### ${r.name}\n${body}`;
    parts.unshift(part.slice(0, TOOL_DATA_MAX - size));
    size += part.length;
  }
  return parts.join('\n\n');
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['corrections'],
  properties: {
    corrections: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['wrong', 'right'],
        properties: { wrong: { type: 'string' }, right: { type: 'string' } },
      },
    },
  },
};

function prompt(draft, data, today) {
  return [
    `Today is ${today} (Israel). Below is a DRAFT answer an assistant wrote (in whatever language the writer used) for a football agency, and the DATA its tools returned while answering.`,
    'Check only these facts in the draft against the data: dates, days of the week, times, ages, numbers, amounts of money and currencies, and the names of people and clubs.',
    'A fact is WRONG only when the data clearly states a different value for the same thing. A fact the data does not mention is NOT wrong. Wording, tone, opinions, advice and anything else are not your business.',
    'Dates in the data are usually YYYY-MM-DD; the draft may write them as D.M, D.M.YYYY or in words. The same date in another format is correct.',
    'Answer with JSON: {"corrections":[{"wrong":"...","right":"..."}]}. "wrong" is a short piece of the draft copied EXACTLY, character for character, as short as possible but unique; "right" is what it should say, in the draft\'s language and format. No corrections → {"corrections":[]}.',
    '',
    '<draft>',
    draft,
    '</draft>',
    '',
    '<data>',
    data,
    '</data>',
  ].join('\n');
}

/** Applies the corrections as exact replacements outside buttons and links. Returns { text, applied }. */
function applyCorrections(draft, corrections = []) {
  const pieces = String(draft).split(KEEP);   // odd indexes are kept as they are
  let applied = 0;
  for (const c of corrections.slice(0, MAX_CORRECTIONS)) {
    const wrong = String((c && c.wrong) || '');
    const right = String((c && c.right) || '');
    if (!wrong.trim() || wrong === right || right.length > wrong.length * 3 + 40) continue;
    if (/https?:\/\/|\[\[|\]\]/.test(wrong + right)) continue;
    const i = pieces.findIndex((p, k) => k % 2 === 0 && p.includes(wrong));
    if (i < 0) continue;
    pieces[i] = pieces[i].replace(wrong, () => right);
    applied++;
  }
  return { text: pieces.join(''), applied };
}

/** Adds one result to the day's counters. Never throws. */
async function count(db, outcome, now = Date.now()) {
  if (!db) return;
  try {
    const date = israelDate(new Date(now));
    const ref = db.collection(STATS[0]).doc(STATS[1]);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const days = (snap.exists && snap.data() && snap.data().days) || {};
      const day = { drafts: 0, checked: 0, skipped: 0, changed: 0, failed: 0, ...(days[date] || {}) };
      day.drafts++;
      if (outcome === 'skipped') day.skipped++;
      else if (outcome === 'failed') day.failed++;
      else { day.checked++; if (outcome === 'changed') day.changed++; }
      const keep = Object.keys({ ...days, [date]: day }).sort().slice(-STAT_DAYS);
      const next = {};
      for (const k of keep) next[k] = k === date ? day : days[k];
      tx.set(ref, { days: next, updatedAt: now });
    });
  } catch (e) {
    console.warn('[golda-factcheck] the counter was not written:', e && e.message);
  }
}

/** The counters for the System screen and the status page: today, and the sum of the last 14 days. Numbers only. */
async function statsOf(db, now = Date.now()) {
  const zero = { drafts: 0, checked: 0, skipped: 0, changed: 0, failed: 0 };
  try {
    const snap = await db.collection(STATS[0]).doc(STATS[1]).get();
    const days = (snap.exists && snap.data() && snap.data().days) || {};
    const today = israelDate(new Date(now));
    const period = { ...zero };
    for (const d of Object.values(days)) for (const k of Object.keys(zero)) period[k] += Number(d && d[k]) || 0;
    return { today: { ...zero, ...(days[today] || {}) }, period, days: Object.keys(days).length };
  } catch {
    return { today: { ...zero }, period: { ...zero }, days: 0 };
  }
}

/**
 * checkDraft({ client, draft, toolLog, db, costDb, kind, now, stats }) → { text, outcome, applied }
 *   draft    the answer as the agent wrote it
 *   toolLog  [{ name, output }] what the tools returned this turn (errors left out)
 *   kind     the ledger kind its cost goes under ('factcheck'; the nightly test passes 'eval')
 *   stats    false: do not count it (the nightly test)
 * outcome: 'skipped' | 'clean' | 'changed' | 'failed'. text is the draft itself unless corrections applied.
 */
async function checkDraft({ client, draft, toolLog = [], db, costDb = db, kind = 'factcheck', now = Date.now(), stats = true } = {}) {
  const done = async (outcome, text = draft, applied = 0) => {
    if (stats) await count(db, outcome, now);
    return { text, outcome, applied };
  };
  // A client that cannot make the call (a test's scripted model) has no checker at all: nothing is counted.
  const create = client && client.beta && client.beta.messages && client.beta.messages.create;
  if (typeof create !== 'function') return { text: draft, outcome: 'skipped', applied: 0 };
  const log = (toolLog || []).filter((r) => r && r.output);
  if (!draft || !log.length || !hasFacts(draft, namesIn(log))) return done('skipped');
  const { model, effort } = effortForTask('factcheck');
  const req = {
    model,
    max_tokens: MAX_TOKENS,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: prompt(draft, toolText(log), israelDate(new Date(now))) }],
  };
  let res;
  try {
    res = await client.beta.messages.create(req, { timeout: TIMEOUT_MS, maxRetries: 0 });
  } catch (e) {
    console.warn('[golda-factcheck] the check failed, the draft goes out as it is:', e && e.message);
    await cost.record(costDb, { kind, model, usage: cost.estimateUsage(req), estimate: true, now });
    return done('failed');
  }
  await cost.record(costDb, { kind, model: cost.billedModel(res && res.model, model), usage: res && res.usage, now });
  try {
    if (!res || res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') throw new Error(`stopped: ${res && res.stop_reason}`);
    const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.corrections)) throw new Error('no corrections list');
    if (!parsed.corrections.length) return done('clean');
    const out = applyCorrections(draft, parsed.corrections);
    return out.applied ? done('changed', out.text, out.applied) : done('clean');
  } catch (e) {
    console.warn('[golda-factcheck] the answer of the check was not usable, the draft goes out as it is:', e && e.message);
    return done('failed');
  }
}

module.exports = { checkDraft, statsOf, _internal: { namesIn, hasFacts, toolText, applyCorrections, prompt, SCHEMA, STATS, MAX_CORRECTIONS } };
