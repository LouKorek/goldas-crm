// The daily follow-up of Golda's projects and their optional web pass for
// clubs (wave 3, feature 7; plan 3.3 and 5). Golda never contacts anyone here:
// the follow-up opens tasks for the writer, the web pass only lists clubs with
// the page each came from, and both reach the writer in the morning briefing.
//
//   forBriefing({ db, user, now })
//     Called by golda-briefing.js once per recipient, at his briefing hour.
//     Loads his active projects (owner = his email) and, for each one, the
//     contacts, the project's tasks and the player's deals; runs the pure
//     engine (packages/domain engines/projectProgress: no model call) and
//     writes, in one transaction per project, what it returns: the project
//     (clubs, stages, a pause at the end of its life) when something changed,
//     follow-up tasks (at most 3 a project a day, actor 'golda-auto', one id per
//     project, club and day, so a second run the same day opens nothing more),
//     and reported { hash, at, snap } when the project had something to say.
//     Returns [{ id, title, moved[], waiting[], quiet, facts }] for the projects with
//     something to say, nothing for the others. A web pass that died while
//     'running' is put back in the queue here too (or failed after 2 tries),
//     since the queue cron only looks for 'queued'.
//
//   runDue({ db, now, client, clock, job }) → [{ id, status, reason, … }], [] when idle
//     golda-briefing-background with { task: 'projects' }, woken by
//     golda-queue-cron when a project's web pass waits (web.state 'queued').
//     First puts back runs that died while 'running' (20 minutes, 2 tries).
//     Returns at once when nothing is queued. Then asks the day's background
//     ceiling (lib/golda-cost.js gate, kind 'project'); closed → nothing runs
//     and the pass waits for the next day. Per project: refused for good
//     (web.state 'failed') when the project is not active, when its own budget
//     is spent (3 model calls or 1.5 dollars over its life) or after 2 tries.
//     One model call with web search (the request is set up as in
//     lib/golda-research.js, whose source helpers it reuses), 8 minutes at
//     most, at most two resumes of a paused search while the budget and the
//     ceiling allow. A club is kept only with the address of a page the search
//     returned, never one already in the project or in the CRM's clubs of that
//     country; kept clubs join the project as source 'web', up to 12 clubs.
//     Every call is priced into the ledger as kind 'project'. A pass starts
//     only when it can end within 13 minutes of the run's start (the
//     background function has 15).
//
// Nothing private goes to a log or a job note: states and numbers.
const crypto = require('crypto');
const { projectProgress, reportLines, reportFacts, projectHash, projectSnapshot, toMs, israelDate, clubKey, PROJECT_LIMITS } = require('@goldas/domain');
const cost = require('./golda-cost.js');
const { effortForTask } = require('./golda-effort.js');
// The source helpers of the research dossier: one way to read and check a page address.
const { seenIn, cleanUrl, normUrl, cleanWebText, parseStep } = require('./golda-research.js')._internal;

const { model: MODEL, effort: EFFORT } = effortForTask('project');
const COLLECTION = 'golda_projects';
const MIN = 60000;
// Per project, over its life: PROJECT_LIMITS.modelCalls / .usd and .clubs
// (engines/projects.ts), the same numbers project_plan and project_update keep.
const BUDGET_CALLS = PROJECT_LIMITS.modelCalls;
const BUDGET_USD = PROJECT_LIMITS.usd;
const CLUBS_MAX = PROJECT_LIMITS.clubs;
const MAX_ATTEMPTS = 2;
const STUCK_MS = 20 * MIN;               // a pass still 'running' after this died with its function
const PASS_MS = 8 * MIN;                 // one pass, all its calls
const RUN_MS = 13 * MIN;                 // no pass starts unless it can end by then
const QUEUED_PER_RUN = 5;
const RESUMES = 2;
const SEARCHES_PER_CALL = 5;
const MAX_TOKENS = 8000;
const WEB_CLUBS_MAX = 8;
const PROJECTS_MAX = 10;
const TRANSIENT = new Set(['timeout', 'call_failed']);
const NOOP_JOB = { note: () => {} };

const msOf = (now) => { const m = toMs(now); return Number.isFinite(m) ? m : Date.now(); };
const iso = (ms) => new Date(ms).toISOString();
const keyOf = (name) => clubKey(name) || String(name || '').trim().toLowerCase();
const micro = (v) => Math.round((Number(v) || 0) * 1e6) / 1e6;
const str = (v, n) => String(cleanWebText(v)).replace(/\s+/g, ' ').trim().slice(0, n);
const rowsOf = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const fv = () => require('./firestore.js').admin.firestore.FieldValue;

/** How many tries the queued request already had: a request queued again after the last one ended starts at 0. */
function attemptsOf(web = {}) {
  const queued = toMs(web.queuedAt), finished = toMs(web.finishedAt);
  if (Number.isFinite(finished) && Number.isFinite(queued) && queued > finished) return 0;
  return Math.max(0, Math.floor(Number(web.attempts) || 0));
}
const budgetOf = (p) => {
  const b = (p && p.budget) || {};
  return { modelCalls: Math.max(0, Number(b.modelCalls) || 0), usd: Math.max(0, Number(b.usd) || 0), webPasses: Math.max(0, Number(b.webPasses) || 0) };
};
const spent = (b) => b.modelCalls >= BUDGET_CALLS || b.usd >= BUDGET_USD;

/**
 * Puts back web passes that died while 'running' (their function ended): to
 * 'queued' while tries are left, else 'failed'. `rows` are project rows with id.
 * Returns [{ id, status, reason }] for those it moved. Never throws.
 */
async function recoverStuck(db, rows, nowMs) {
  const moved = [];
  for (const row of rows) {
    const web = row.web || {};
    if (web.state !== 'running' || nowMs - toMs(web.startedAt) < STUCK_MS) continue;   // an unreadable start counts as stuck
    try {
      const ref = db.collection(COLLECTION).doc(row.id);
      const done = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const w = (snap.exists && (snap.data() || {}).web) || {};
        if (w.state !== 'running' || nowMs - toMs(w.startedAt) < STUCK_MS) return null;
        const again = attemptsOf(w) < MAX_ATTEMPTS;
        const web = { ...w, state: again ? 'queued' : 'failed', reason: again ? 'stuck' : 'gave_up', ...(again ? {} : { finishedAt: iso(nowMs) }) };
        tx.set(ref, { web }, { merge: true });
        return { id: row.id, status: web.state, reason: web.reason };
      });
      if (done) moved.push(done);
    } catch (e) {
      console.warn('[golda-project-run] a stuck pass was not put back:', e && e.name);
    }
  }
  return moved;
}

// ── the daily follow-up ─────────────────────────────────────────────────────

/** One id per project, club and day: the same follow-up is never opened twice. */
const followTaskId = (projectId, club, day) => `projfu_${crypto.createHash('sha1').update(`${projectId}|${keyOf(club)}|${day}`).digest('hex').slice(0, 20)}`;

/** The task a follow-up opens, as the briefing's own follow-up tasks are written (golda-briefing.js syncFollowups). */
function followTask(f, day) {
  const FieldValue = fv();
  return {
    // The agency's tasks are written in Hebrew, as the deal follow-ups are; the club and the player are as stored.
    title: `מעקב: ${f.club}${f.playerName ? ` · ${f.playerName}` : ''}`,
    dueDate: f.dueDate, priority: 'Normal', done: false,
    linkedPlayers: f.playerId ? [f.playerId] : [], owner: f.owner, source: 'golda', auto: 'project_followup',
    projectId: f.projectId, projectClub: f.club, followDay: day, ...(f.contactId ? { contactId: f.contactId } : {}),
    deletedAt: null, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    createdBy: 'golda', lastEditedBy: 'golda', lastEditedByName: 'גולדה', lastEditedAt: FieldValue.serverTimestamp(),
  };
}
const auditRow = (row) => ({ ...row, by: 'golda', byName: 'גולדה', via: 'golda', actor: 'golda-auto', at: fv().serverTimestamp(), undone: false });

/** The project fields the follow-up may change. */
const PROJECT_FIELDS = ['clubs', 'stages', 'status', 'log', 'lastChangeAt', 'pausedReason', 'pausedAt'];

/** One project's follow-up, in one transaction. Returns its briefing entry or null. */
async function followOne(db, p, { contacts, nowMs }) {
  const ref = db.collection(COLLECTION).doc(p.id);
  const day = israelDate(new Date(nowMs));
  const [tasks, deals] = await Promise.all([
    db.collection('tasks').where('projectId', '==', p.id).get().then(rowsOf),            // deleted ones too: they count in the day's cap
    p.playerId ? db.collection('deals').where('playerId', '==', p.playerId).get().then(rowsOf) : [],
  ]);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const fresh = { ...snap.data(), id: p.id };
    if (fresh.status !== 'active' || fresh.deletedAt) return null;
    const r = projectProgress(fresh, { contacts, tasks, deals }, nowMs);
    const taskRefs = r.followUps.map((f) => db.collection('tasks').doc(followTaskId(p.id, f.club, day)));
    const taskSnaps = await Promise.all(taskRefs.map((t) => tx.get(t)));
    // Reads are done; the writes follow.
    const idOf = new Map(r.followUps.map((f, i) => [keyOf(f.club), taskRefs[i].id]));
    const next = { ...r.next, clubs: (r.next.clubs || []).map((c) => (idOf.has(keyOf(c.name)) ? { ...c, taskId: idOf.get(keyOf(c.name)) } : c)) };
    const lines = reportLines(next, r.changes, nowMs);
    const facts = reportFacts(next, r.changes, nowMs);
    const tell = lines.moved.length > 0 || lines.waiting.length > 0 || lines.quiet;
    const changed = projectHash(next) !== projectHash(fresh) || r.followUps.length > 0 || r.expired || next.lastChangeAt !== fresh.lastChangeAt;
    const patch = {};
    if (changed) for (const k of PROJECT_FIELDS) if (next[k] !== undefined) patch[k] = next[k];
    const changedFields = Object.keys(patch);
    if (tell) {
      patch.reported = { hash: projectHash(next), at: iso(nowMs), snap: projectSnapshot(next) };
      if (lines.quiet) patch.lastQuietNoteAt = iso(nowMs);
    }
    taskSnaps.forEach((s, i) => {
      if (s.exists) return;
      const task = followTask(r.followUps[i], day);
      tx.set(taskRefs[i], task);
      tx.set(db.collection('audit').doc(), auditRow({ action: 'create', collection: 'tasks', docId: taskRefs[i].id, after: { title: task.title, dueDate: task.dueDate }, fields: Object.keys(task) }));
    });
    if (Object.keys(patch).length) tx.set(ref, patch, { merge: true });
    if (changedFields.length) {
      tx.set(db.collection('audit').doc(), auditRow({ action: 'update', collection: COLLECTION, docId: p.id, fields: changedFields,
        after: { status: next.status, changes: r.changes.length, followUps: r.followUps.length } }));
    }
    return tell ? { id: p.id, title: String(fresh.title || ''), moved: lines.moved, waiting: lines.waiting, quiet: lines.quiet,
      facts: { moved: facts.moved, waiting: facts.waiting } } : null;
  });
}

/** forBriefing({ db, user, now }) → [{ id, title, moved[], waiting[], quiet, facts }]; never throws for one project.
 *  moved/waiting: English lines for the briefing model; facts: the same as data, for the template's own words. */
async function forBriefing({ db, user, now = new Date() } = {}) {
  const email = String((user && user.email) || '').trim();
  if (!db || !email) return [];
  const nowMs = msOf(now);
  const owners = [...new Set([email, email.toLowerCase()])];
  const mine = (await Promise.all(owners.map((o) => db.collection(COLLECTION).where('owner', '==', o).get().then(rowsOf))))
    .flat().filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i);
  await recoverStuck(db, mine, nowMs);
  const active = mine.filter((p) => p.status === 'active' && !p.deletedAt).slice(0, PROJECTS_MAX);
  if (!active.length) return [];
  // Every contact once a day per recipient: a club's contact may be spelled differently from the project's club.
  const contacts = active.some((p) => Array.isArray(p.clubs) && p.clubs.length)
    ? await db.collection('contacts').get().then(rowsOf).then((rows) => rows.filter((c) => !c.deletedAt)) : [];
  const out = [];
  for (const p of active) {
    try {
      const entry = await followOne(db, p, { contacts, nowMs });
      if (entry) out.push(entry);
    } catch (e) {
      console.warn('[golda-project-run] a project follow-up failed:', e && (e.code || e.name));
    }
  }
  return out;
}

// ── the web pass for clubs ──────────────────────────────────────────────────

const SYSTEM = [
  "You are Golda (גולדה), the assistant of Gold A&S, a football players' agency in Israel. You build a shortlist of clubs for the agency's own use: the agency decides later whom to approach. You never contact anyone.",
  'You get the target (country, league, notes), what the player is (position, age, foot, height, level) and clubs to leave out ("exclude"). Search the web (league and federation sites, Transfermarkt, club sites, reliable football news) for clubs in that country that could fit such a player: the right level, and a need or a fit in that position.',
  'Every club comes from a page your search returned, and its "source" is the full address of that page. Never name a club from memory, never guess, never build an address yourself. Leave out every club in "exclude".',
  '"why" is one short factual sentence in English about the fit (league level, a need in the position), with no personal data about anyone.',
  `Answer with JSON only, no other text: {"clubs":[{"name":"","country":"","league":"","why":"","source":"https://..."}]}, at most ${WEB_CLUBS_MAX} clubs. With nothing found, answer {"clubs":[]}.`,
].join('\n');

/** The player as the search sees him: what he is, never who he is. */
function playerFacts(player, nowMs) {
  const p = player || {};
  const dob = Date.parse(p.dob || '');
  const age = Number.isFinite(dob) ? Math.floor((nowMs - dob) / (365.25 * 86400000)) : null;
  return {
    position: p.primaryPosition || '', otherPositions: Array.isArray(p.secondaryPositions) ? p.secondaryPositions.slice(0, 3) : [],
    age, foot: p.foot || '', height: p.height || '', gender: p.gender || '', category: p.category || '',
    playsIn: [p.leagueCountry, p.leagueTier].filter(Boolean).join(' '),
  };
}

/** What the pass asks with, and the club keys it must leave out (the project's clubs and the CRM's clubs of that country). */
async function passInput(db, row, nowMs) {
  const target = row.target || {};
  const [player, crmClubs] = await Promise.all([
    row.playerId ? db.collection('players').doc(row.playerId).get().then((s) => (s.exists ? s.data() : null)).catch(() => null) : null,
    target.country ? db.collection('clubs').where('country', '==', target.country).get().then(rowsOf).catch(() => []) : [],
  ]);
  const own = (Array.isArray(row.clubs) ? row.clubs : []).map((c) => c && c.name).filter(Boolean);
  const crm = crmClubs.filter((c) => !c.deletedAt).flatMap((c) => [c.name, ...(Array.isArray(c.aliases) ? c.aliases : [])]).filter(Boolean);
  const exclude = new Set([...own, ...crm].map(keyOf).filter(Boolean));
  return {
    input: {
      country: String(target.country || '').slice(0, 80), league: String(target.league || '').slice(0, 120), notes: String(target.notes || '').slice(0, 300),
      player: playerFacts(player, nowMs), exclude: own.slice(0, CLUBS_MAX), today: israelDate(new Date(nowMs)),
    },
    exclude,
  };
}

/** The stream's final message, or a 'timeout' error once `left` ms have passed (the stream is stopped). */
function finalWithin(stream, left) {
  const stop = () => { try { if (typeof stream.abort === 'function') stream.abort(); } catch { /* nothing to stop */ } };
  if (!(left > 0)) { stop(); return Promise.reject(new Error('timeout')); }
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => { stop(); reject(new Error('timeout')); }, left); });
  return Promise.race([stream.finalMessage(), late]).finally(() => clearTimeout(timer));
}

/**
 * One web pass: one call with web search, a paused search sent back while the
 * project's budget, the day's ceiling and the time allow. Every answer is
 * priced into the ledger (kind 'project'); a call that broke is estimated on
 * the high side. Returns { ok, raw, seen, usd, calls, reason }; never throws.
 */
async function webPass(anthropic, input, { db, at, clock, deadline, left }) {
  let usd = 0, calls = 0, inFlight = null;
  const seen = new Set();
  const textOf = (res) => ((res && res.content) || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
  const done = (out) => ({ ...out, seen, usd, calls });
  try {
    const messages = [{ role: 'user', content: JSON.stringify(input) }];
    let res;
    for (let i = 0; ; i++) {
      const req = {
        model: MODEL, max_tokens: MAX_TOKENS, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: EFFORT },
        system: SYSTEM, tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: SEARCHES_PER_CALL }], messages: [...messages],
      };
      inFlight = req;
      res = await finalWithin(anthropic.beta.messages.stream(req), deadline - clock());
      inFlight = null;
      calls++;
      usd += (await cost.record(db, { kind: 'project', model: cost.billedModel(res.model, MODEL), usage: res.usage, now: at() })).usd;
      seenIn(res.content, seen);
      if (res.stop_reason !== 'pause_turn') break;
      // Sent back only while the project's budget, the day's ceiling and the time allow.
      if (i >= RESUMES || calls >= left.calls || usd >= left.usd || clock() >= deadline || !(await cost.gate(db, 'project', { now: at() })).ok) break;
      messages.push({ role: 'assistant', content: res.content });
    }
    if (res.stop_reason === 'refusal') return done({ ok: false, reason: 'refusal' });
    const json = parseStep(textOf(res));
    if (!json) return done({ ok: false, reason: res.stop_reason === 'pause_turn' ? 'unfinished' : 'no_json' });
    return done({ ok: true, raw: Array.isArray(json.clubs) ? json.clubs : [] });
  } catch (e) {
    if (inFlight) {
      calls++;
      usd += (await cost.record(db, { kind: 'project', model: MODEL, usage: cost.estimateUsage(inFlight), now: at(), estimate: true })).usd;
    }
    return done({ ok: false, reason: e && e.message === 'timeout' ? 'timeout' : 'call_failed' });
  }
}

/**
 * The clubs of one answer as the project keeps them: only with the address of
 * a page the search returned, never one to leave out, never twice.
 */
function cleanClubs(raw, { seen, exclude, country }) {
  const out = [];
  const keys = new Set(exclude);
  for (const c of Array.isArray(raw) ? raw : []) {
    if (!c || typeof c !== 'object') continue;
    const name = str(c.name, 80);
    const sourceUrl = cleanUrl(c.source || c.sourceUrl);
    const key = keyOf(name);
    if (!name || !key || keys.has(key) || !sourceUrl || !seen.has(normUrl(sourceUrl))) continue;
    keys.add(key);
    out.push({
      name, clubId: '', country: str(c.country, 60) || String(country || ''), source: 'web', sourceUrl, why: str(c.why, 200),
      status: 'candidate', contactId: '', lastTouchAt: null, taskId: '',
    });
    if (out.length >= WEB_CLUBS_MAX) break;
  }
  return out;
}

/** Takes one queued pass: only one run works on it. Refuses for good what may not run. */
async function takePass(db, ref, nowMs) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { skip: 'missing' };
    const d = snap.data() || {};
    const web = d.web || {};
    if (web.state !== 'queued') return { skip: web.state || 'none' };
    const refuse = (reason) => { tx.set(ref, { web: { ...web, state: 'failed', reason, finishedAt: iso(nowMs) } }, { merge: true }); return { refused: reason }; };
    if (d.deletedAt || d.status !== 'active') return refuse('inactive');
    if (spent(budgetOf(d))) return refuse('budget');
    const attempts = attemptsOf(web);
    if (attempts >= MAX_ATTEMPTS) return refuse('gave_up');
    const running = { ...web, state: 'running', attempts: attempts + 1, startedAt: iso(nowMs), reason: null };
    tx.set(ref, { web: running }, { merge: true });
    return { row: { ...d, id: ref.id, web: running } };
  });
}

/** Writes what one pass found and cost onto the project as it is now (the writer may have changed it meanwhile). */
async function finishPass(db, ref, res, { country, exclude, nowMs }) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { added: 0, state: 'missing' };
    const d = snap.data() || {};
    const clubs = Array.isArray(d.clubs) ? d.clubs : [];
    const have = new Set([...exclude, ...clubs.map((c) => keyOf(c && c.name))]);
    const found = res.ok ? cleanClubs(res.raw, { seen: res.seen, exclude: have, country }) : [];
    const added = found.slice(0, Math.max(0, CLUBS_MAX - clubs.length));
    const b = budgetOf(d);
    const budget = { ...(d.budget || {}), modelCalls: b.modelCalls + res.calls, usd: micro(b.usd + res.usd), webPasses: b.webPasses + (res.calls > 0 ? 1 : 0) };
    const web = d.web || {};
    const again = !res.ok && TRANSIENT.has(res.reason) && attemptsOf(web) < MAX_ATTEMPTS && !spent(budget);
    const state = res.ok ? 'done' : again ? 'queued' : 'failed';
    const at = iso(nowMs);
    const patch = {
      budget,
      web: { ...web, state, reason: res.ok ? null : res.reason, found: added.length, ...(state === 'queued' ? {} : { finishedAt: at }) },
      ...(added.length ? {
        clubs: [...clubs, ...added], lastChangeAt: at,
        log: [...(Array.isArray(d.log) ? d.log : []), { at, by: 'golda-auto', text: `web: +${added.length} clubs` }].slice(-50),
      } : {}),
    };
    tx.set(ref, patch, { merge: true });
    if (added.length) {
      tx.set(db.collection('audit').doc(), auditRow({ action: 'update', collection: COLLECTION, docId: ref.id, fields: Object.keys(patch), after: { webClubs: added.length } }));
    }
    return { added: added.length, state };
  });
}

/** One queued project, from taking it to writing what came back. */
async function runOne(db, ref, { anthropic, at, clock, job }) {
  const taken = await takePass(db, ref, at());
  if (taken.skip) return { id: ref.id, status: 'skipped', reason: taken.skip };
  if (taken.refused) { job.note(`project pass refused: ${taken.refused}`); return { id: ref.id, status: 'failed', reason: taken.refused }; }
  const row = taken.row;
  const b = budgetOf(row);
  const { input, exclude } = await passInput(db, row, at());
  const res = await webPass(anthropic, input, {
    db, at, clock, deadline: clock() + PASS_MS, left: { calls: BUDGET_CALLS - b.modelCalls, usd: BUDGET_USD - b.usd },
  });
  const fin = await finishPass(db, ref, res, { country: input.country, exclude, nowMs: at() });
  job.note(`project pass: ${fin.state}, ${fin.added} club(s) added, ${res.calls} call(s), ${micro(res.usd)} USD${res.ok ? '' : `, ${res.reason}`}`);
  return { id: ref.id, status: fin.state, reason: res.ok ? null : res.reason, added: fin.added, calls: res.calls, usd: micro(res.usd) };
}

/**
 * runDue({ db, now, client, clock, job }) → [{ id, status, reason, added?, calls?, usd? }]
 * One row per project this run touched: status 'done' | 'queued' (back in the
 * queue: died while running, or a call broke with a try left) | 'failed' |
 * 'waiting' (left queued: the day's ceiling, or no time left in this run) |
 * 'skipped' | 'error'. [] when nothing was queued or running.
 */
async function runDue({ db, now = new Date(), client, clock = Date.now, job = NOOP_JOB } = {}) {
  const t0 = clock();
  const startMs = msOf(now);
  const at = () => startMs + (clock() - t0);
  const col = db.collection(COLLECTION);
  const running = await col.where('web.state', '==', 'running').limit(PROJECTS_MAX).get().then(rowsOf).catch(() => []);
  const out = await recoverStuck(db, running, at());
  const queued = (await col.where('web.state', '==', 'queued').limit(QUEUED_PER_RUN).get()).docs;
  if (!queued.length) return out;
  const wait = (docs, reason) => docs.map((d) => ({ id: d.id, status: 'waiting', reason }));

  // The day's ceiling on what she does on her own: closed means no call, and the passes wait for tomorrow.
  const g = await cost.gate(db, 'project', { now: at() });
  if (!g.ok) { job.note(`project passes wait: the day's ceiling is reached (${micro(g.spentUsd)} of ${g.capUsd} USD)`); return [...out, ...wait(queued, 'cap')]; }
  if (!client && !process.env.ANTHROPIC_API_KEY) {
    // Without a model nothing can run; failed, so the queue check stops waking this run.
    for (const d of queued) await d.ref.set({ web: { ...((d.data() || {}).web || {}), state: 'failed', reason: 'no_key', finishedAt: iso(at()) } }, { merge: true });
    return [...out, ...queued.map((d) => ({ id: d.id, status: 'failed', reason: 'no_key' }))];
  }
  const anthropic = client || new (require('@anthropic-ai/sdk'))();
  let ran = 0;
  for (const [i, d] of queued.entries()) {
    if (clock() - t0 + PASS_MS > RUN_MS) return [...out, ...wait(queued.slice(i), 'time')];
    if (ran > 0 && !(await cost.gate(db, 'project', { now: at() })).ok) return [...out, ...wait(queued.slice(i), 'cap')];
    try {
      const r = await runOne(db, d.ref || col.doc(d.id), { anthropic, at, clock, job });
      out.push(r);
      if (r.status !== 'skipped') ran++;
    } catch (e) {
      // Whatever broke, its text may hold what was found: only its kind is kept. The pass is put back by the stuck check.
      console.error('[golda-project-run] a pass failed:', e && e.name);
      out.push({ id: d.id, status: 'error', reason: (e && e.name) || 'error' });
    }
  }
  return out;
}

module.exports = {
  runDue, forBriefing,
  COLLECTION, BUDGET_CALLS, BUDGET_USD, MAX_ATTEMPTS, STUCK_MS, PASS_MS, RUN_MS,
  _internal: { recoverStuck, followOne, followTaskId, cleanClubs, takePass, finishPass, webPass, passInput, playerFacts, attemptsOf, SYSTEM },
};
