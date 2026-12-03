// Golda's projects (wave 3, feature 7): a plan over days for one player, kept
// in golda_projects (plan 3.3, 4). Wired through lib/golda-work.js, which keeps
// it hidden until WORK_READY.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), listFor, setStatus }
//
// project_plan reads the player, the CRM's clubs and the open club requirements
// in the target country, builds the draft (packages/domain engines/projects),
// checks the limits and arms it on the conversation (state.pending.project).
// It writes nothing. Only the writer's yes in a LATER message lets project_open
// write the project (and, for a custom project, one task per stage), all in one
// audit batch, so one undo_last takes it all back. project_update records what
// the writer says moved; project_status reads.
//
// Golda never contacts a club: a project's outreach is the existing drafts
// (outreach_prepare, outreach_link, outreach_log in lib/golda-outreach.js), which
// the writer sends himself. No money is kept in a project (hasMoney refuses it),
// and the tools return codes and facts; the model says them in the writer's language.
// The daily follow-up and the overnight web pass are lib/golda-project-run.js (package B).
const {
  can: canDo, playerName, clubKey, scoreRequirement,
  buildPlan, validateDraft, applyUpdate, openProject, needsWebPass, hasMoney, ProjectError,
  PROJECT_LIMITS, PROJECT_CLUB_STATUSES, PROJECT_STAGE_STATUSES, EXTEND_DAYS, isClubContact,
} = require('@goldas/domain');

const COL = 'golda_projects';
const APP = 'https://goldas-crm.netlify.app';
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const MENU_STATUSES = ['active', 'paused', 'done', 'cancelled'];
const APP_STATUSES = ['paused', 'active', 'cancelled'];
const LOG_SHOWN = 8;
const LIST_MAX = 50;

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const live = (d) => d && !d.deletedAt;
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(live);
const fail = (code, extra = {}) => ({ ok: false, code, ...extra });

const TOOL_DEFS = [
  { name: 'project_plan', description: 'Plan a project that runs over days for one player: kind "club_search" (find a club in a country: the CRM\'s clubs and open requirements there, then contacts, outreach drafts the writer sends himself, and follow-up) or "custom" (2-6 steps the writer named, one task each). Builds the plan and shows it; it opens NOTHING and writes nothing. Show the plan and ask; only after the writer\'s yes in a LATER message call project_open.',
    input_schema: { type: 'object', properties: {
      kind: { type: 'string', enum: ['club_search', 'custom'] },
      playerId: { type: 'string', description: 'The player (players id). Needed for a club search.' },
      country: { type: 'string', description: 'The target country in English, as in the CRM (e.g. "Cyprus"). Needed for a club search.' },
      league: { type: 'string', description: 'A league or level the writer named, optional.' },
      notes: { type: 'string', description: 'What the writer asked for, in a short line (never an amount of money).' },
      stages: { type: 'array', items: { type: 'string' }, description: 'custom only: the 2-6 steps in the writer\'s words, in order.' },
      title: { type: 'string', description: 'A short title in the writer\'s language; optional for a club search, needed for a custom project.' },
    }, required: ['kind'], additionalProperties: false } },
  { name: 'project_open', description: 'Open the project planned with project_plan, after the writer said yes in a LATER message than the plan. Writes it (and a custom project\'s tasks) as one change that undo_last takes back whole. Refused in the message that made the plan.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'project_status', description: 'Read projects: one in full (id), the open projects of a player (playerId), or the writer\'s own open projects (neither). Stages, clubs with their status and contact, the latest log lines, the web pass.',
    input_schema: { type: 'object', properties: { id: { type: 'string' }, playerId: { type: 'string' } }, additionalProperties: false } },
  { name: 'project_update', description: 'Record what the writer said moved in an open project: a club\'s status ("Apollon answered, not interested" → declined), a club to add, a stage, a note, or the project\'s status (paused, active, done, cancelled; "continue" after the 45 days → active with extend=true). A club moves forward only; back, or out of declined/dropped, needs reopen=true and the writer\'s clear words. Never an amount of money.',
    input_schema: { type: 'object', properties: {
      id: { type: 'string', description: 'The project (project_status gives it).' },
      club: { type: 'object', properties: {
        name: { type: 'string' }, status: { type: 'string', enum: [...PROJECT_CLUB_STATUSES] },
        contactId: { type: 'string', description: 'The contact at the club (contacts id), when known.' }, note: { type: 'string' },
      }, required: ['name'], additionalProperties: false },
      stage: { type: 'object', properties: { key: { type: 'string' }, status: { type: 'string', enum: [...PROJECT_STAGE_STATUSES] } }, required: ['key', 'status'], additionalProperties: false },
      note: { type: 'string' },
      status: { type: 'string', enum: MENU_STATUSES },
      extend: { type: 'boolean', description: 'With status active: give a paused project 30 more days.' },
      reopen: { type: 'boolean', description: 'Allow a club or a closed project to go back, only on the writer\'s clear words.' },
    }, required: ['id'], additionalProperties: false } },
];
const READ = ['project_status'];
const ACTIONS = { project_plan: 'edit', project_open: 'edit', project_update: 'edit' };

/** The project as shown to the model and the app; Golda's own cost only for who may see money. */
function viewOf(id, d, { money = false, full = true } = {}) {
  const budget = d.budget || {};
  return {
    id, kind: d.kind, title: d.title, status: d.status, owner: d.owner || '',
    playerId: d.playerId || '', playerName: d.playerName || '', target: d.target || {},
    stages: (d.stages || []).map((s) => ({ key: s.key, title: s.title, status: s.status, doneAt: s.doneAt || null, ...(s.taskId ? { taskId: s.taskId } : {}) })),
    clubs: (d.clubs || []).map((c) => ({ name: c.name, clubId: c.clubId || '', country: c.country || '', status: c.status, source: c.source, sourceUrl: c.sourceUrl || '',
      why: c.why || '', contactId: c.contactId || '', lastTouchAt: c.lastTouchAt || null, taskId: c.taskId || '' })),
    log: (d.log || []).slice(full ? -LOG_SHOWN : -2).reverse(),
    web: { state: (d.web && d.web.state) || 'none' },
    budget: { modelCalls: budget.modelCalls || 0, webPasses: budget.webPasses || 0, ...(money ? { usd: budget.usd || 0 } : {}) },
    createdAt: d.createdAt || null, expiresAt: d.expiresAt || null, lastChangeAt: d.lastChangeAt || null,
    ...(d.playerId ? { link: `${APP}/players/${d.playerId}` } : {}),
  };
}

/** The active projects now: the writer's, the agency's, and a club search for the same player and country. */
async function activeCounts(db, { owner, playerId, country, except }) {
  const active = rows(await db.collection(COL).where('status', '==', 'active').get()).filter((p) => p.id !== except);
  const same = playerId && country ? active.find((p) => p.kind === 'club_search' && p.playerId === playerId && norm(p.target && p.target.country) === norm(country)) : null;
  return { mine: active.filter((p) => p.owner === owner).length, agency: active.length, same };
}

/** The limit a new (or resumed) active project would break, as a refusal, or null. */
async function limitRefusal(db, { owner, kind, playerId, country, except }) {
  const n = await activeCounts(db, { owner, playerId, country: kind === 'club_search' ? country : '', except });
  if (n.same) return fail('duplicate', { id: n.same.id, title: n.same.title });
  if (n.mine >= PROJECT_LIMITS.activePerWriter) return fail('limit_writer', { limit: PROJECT_LIMITS.activePerWriter, active: n.mine });
  if (n.agency >= PROJECT_LIMITS.activeAgency) return fail('limit_agency', { limit: PROJECT_LIMITS.activeAgency, active: n.agency });
  return null;
}

/**
 * The CRM's clubs for a club search: open requirements in the country that the
 * player fits first (best match first), then clubs there with a contact, then
 * the rest by name. The player's own club is left out.
 */
async function crmClubsFor(db, { player, country, now }) {
  const want = norm(country);
  const [clubs, requirements, contacts] = await Promise.all(['clubs', 'club_requirements', 'contacts'].map(async (c) => rows(await db.collection(c).get())));
  const own = (c) => (player.currentClubId && c.id === player.currentClubId) || (clubKey(player.currentClub) && clubKey(player.currentClub) === clubKey(c.name || c.clubName));
  const contactOf = (clubId, name) => {
    // The club's own people only: an agency contact is never the club's contact.
    const at = contacts.filter((k) => isClubContact(k) && ((clubId && k.clubId === clubId) || (clubKey(name) && clubKey(k.clubName) === clubKey(name))));
    return at.find((k) => k.contactPhone) || at[0] || null;
  };
  const inCountry = clubs.filter((c) => norm(c.country) === want && !own(c));
  const reqs = requirements
    .filter((r) => (!r.status || r.status === 'open') && norm(r.leagueCountry) === want && r.clubName && !own(r))
    .map((r) => ({ r, s: scoreRequirement(r, [player], now)[0] }))
    .filter((x) => !x.s || x.s.eligible)
    .sort((a, b) => ((b.s && b.s.score) || 0) - ((a.s && a.s.score) || 0));
  const fromReq = reqs.map(({ r, s }) => {
    const club = clubs.find((c) => (r.clubId && c.id === r.clubId) || clubKey(c.name) === clubKey(r.clubName));
    const contact = contactOf(club ? club.id : r.clubId, r.clubName);
    return { name: club ? club.name : r.clubName, clubId: club ? club.id : (r.clubId || ''), country, contactId: contact ? contact.id : '',
      why: `open requirement${r.requiredPosition ? ` ${r.requiredPosition}` : ''}${s ? ` (match ${s.score})` : ''}` };
  });
  const fromClubs = inCountry.map((c) => {
    const contact = contactOf(c.id, c.name);
    return { name: c.name, clubId: c.id, country: c.country || country, contactId: contact ? contact.id : '', why: contact ? 'CRM club, contact known' : 'CRM club' };
  }).sort((a, b) => Number(Boolean(b.contactId)) - Number(Boolean(a.contactId)) || a.name.localeCompare(b.name));
  return [...fromReq, ...fromClubs].map((c) => ({ ...c, source: 'crm' }));
}

/** The prompt lines of this package ('' while the long work is switched off). */
function section(role, channel = 'whatsapp') {
  // Read when called, not on load: lib/golda-work.js loads this module first.
  if (!require('./golda-work.js').WORK_READY) return '';
  const writer = canDo(role, 'edit');
  const buttons = channel === 'app' ? '' : ' with buttons [[כפתורים: כן, לפתוח | לא]]';
  if (!writer) {
    return '- Projects (a goal that takes days, like finding a player a club abroad): you may show them with project_status ("מה עם הפרויקט של…"). Opening, changing or pausing one is for an admin or a manager: say so in one line.';
  }
  return `- Projects: a goal that takes days and several steps ("תמצאי ליוסי קבוצה בקפריסין", "תכיני את המעבר של… בשלבים") is a project, not one answer. Find the player, then project_plan (kind club_search with the country in English as in the CRM, or kind custom with the 2-6 steps the writer named). It writes nothing. Show the plan briefly in the writer's language: the stages, the CRM clubs it found with why, whether you will look for more clubs on the web overnight (webPass), that it runs ${PROJECT_LIMITS.lifetimeDays} days, and that you write the drafts and he sends them himself; then ask${buttons}. Only after his yes in a LATER message: project_open, and say where he sees it (the player's card in the app). A refusal code (limit_writer, limit_agency, duplicate, money, same_turn, expired) is said plainly in one line; for duplicate offer the existing project.
- Inside a project you never contact a club and never promise to: you draft. For a club with a contact: outreach_prepare, outreach_link, and after his yes that it went out, outreach_log and then project_update (club status contacted). When he tells you what happened ("אפולון ענו שלא מעוניינים", "תוסיפי את אומוניה", "עצרי את הפרויקט", "תמשיכי") → project_update (declined, a new club, status paused, status active with extend=true). "מה עם הפרויקט של…" → project_status. A club goes back only on his clear words (reopen). Never put an amount of money, a commission or a salary in a project. What moved is reported in the morning briefing; you send no other message about it on your own.`;
}

/**
 * The implementations, by tool name. ctx is the one lib/wa-agent.js hands every
 * wave 3 module: { db, admin, identity, role, can, channel, session, state, media, lang, audit, turnId }.
 */
function tools(ctx) {
  const { db, admin, identity = {}, role = 'viewer', state = {}, audit, turnId } = ctx;
  const can = ctx.can || canDo;
  const owner = String(identity.email || '').trim();
  const nowOf = () => (ctx.now ? new Date(ctx.now()) : new Date());
  const batch = `project_${turnId}`;
  if (!state.pending) state.pending = {};
  const mayEdit = () => can(role, 'edit');

  // An armed plan older than a day is dropped by whichever tool finds it.
  function armed() {
    const p = state.pending.project;
    if (!p) return null;
    if (!(nowOf().getTime() - Number(p.at || 0) < PENDING_TTL_MS)) { delete state.pending.project; return { expired: true }; }
    return p;
  }

  async function plan({ kind = 'club_search', playerId, country, league, notes, stages, title } = {}) {
    armed();
    if (!mayEdit()) return fail('not_allowed', { role });
    if (!owner) return fail('no_owner');
    if (!['club_search', 'custom'].includes(kind)) return fail('bad_kind');
    if ([notes, title, league, ...(Array.isArray(stages) ? stages : [])].some(hasMoney)) return fail('money');
    const now = nowOf();
    let player = null;
    if (playerId) {
      const s = await db.collection('players').doc(String(playerId)).get();
      if (!s.exists || !live(s.data())) return fail('player_not_found');
      player = { id: s.id, ...s.data() };
    }
    if (kind === 'club_search' && !player) return fail('player_needed');
    if (kind === 'club_search' && !String(country || '').trim()) return fail('country_needed');
    if (kind === 'custom' && !String(title || '').trim()) return fail('title_needed');
    const refused = await limitRefusal(db, { owner, kind, playerId: player ? player.id : '', country });
    if (refused) return refused;
    const crmClubs = kind === 'club_search' ? await crmClubsFor(db, { player, country: String(country).trim(), now }) : [];
    const draft = buildPlan({ kind, player: player ? { id: player.id, name: playerName(player) || player.fullName } : null,
      target: { country, league, notes }, crmClubs, customStages: Array.isArray(stages) ? stages : [], owner, title }, now);
    const check = validateDraft(draft);
    if (!check.ok) return fail('invalid', { problems: check.problems });
    state.pending.project = { draft, armedInTurn: turnId, at: now.getTime() };
    const webPass = needsWebPass(draft);
    return {
      ok: true, armed: true, wrote: false,
      plan: {
        kind: draft.kind, title: draft.title, player: draft.playerName || null, target: draft.target,
        stages: draft.stages.map((s) => ({ key: s.key, title: s.title })),
        clubs: draft.clubs.map((c) => ({ name: c.name, why: c.why, contactKnown: Boolean(c.contactId) })),
        crmClubs: draft.clubs.length, webPass, lifetimeDays: PROJECT_LIMITS.lifetimeDays,
        tasks: draft.kind === 'custom' ? draft.stages.length : 0,
      },
      rules: { goldaContactsClubs: false, drafts: 'Golda drafts, the writer sends himself', moneyKept: false },
      instruction: 'Nothing is open yet. Show this plan in the writer\'s language and ask; call project_open only after his yes in a later message.',
    };
  }

  async function open() {
    if (!mayEdit()) return fail('not_allowed', { role });
    const p = armed();
    if (!p) return fail('nothing_armed');
    if (p.expired) return fail('expired', { instruction: 'The plan waited more than a day: make it again with project_plan.' });
    if (p.armedInTurn === turnId) return fail('same_turn', { instruction: 'The plan was made in this same message: wait for the writer\'s yes in a later message.' });
    const draft = p.draft;
    const check = validateDraft(draft);
    if (!check.ok) { delete state.pending.project; return fail('invalid', { problems: check.problems }); }
    const refused = await limitRefusal(db, { owner: draft.owner, kind: draft.kind, playerId: draft.playerId, country: draft.target && draft.target.country });
    if (refused) { delete state.pending.project; return refused; }
    const now = nowOf();
    const ref = db.collection(COL).doc();
    const project = openProject(draft, { createdBy: owner, now });
    // A custom project: one task per stage, written with the project (B marks a stage done when its task is).
    const tasks = draft.kind === 'custom' ? draft.stages.map((s) => ({ ref: db.collection('tasks').doc(), stage: s })) : [];
    project.stages = project.stages.map((s) => { const t = tasks.find((x) => x.stage.key === s.key); return t ? { ...s, taskId: t.ref.id } : s; });
    const doc = { ...project, updatedAt: now.toISOString() };
    await ref.set(doc);
    await audit({ action: 'create', collection: COL, docId: ref.id, before: null, after: doc }, batch);
    const FieldValue = admin && admin.firestore && admin.firestore.FieldValue;
    const stamp = FieldValue ? FieldValue.serverTimestamp() : now.toISOString();
    for (const t of tasks) {
      const task = { title: `${draft.title}: ${t.stage.title}`.slice(0, 200), dueDate: '', priority: 'Normal', notes: '', done: false, owner: draft.owner,
        linkedPlayers: draft.playerId ? [draft.playerId] : [], source: 'golda', projectId: ref.id, stageKey: t.stage.key };
      await t.ref.set({ ...task, deletedAt: null, createdAt: stamp, updatedAt: stamp, lastEditedAt: stamp, createdBy: owner, lastEditedBy: owner, lastEditedByName: `${identity.name || ''} (Golda)`.trim() });
      await audit({ action: 'create', collection: 'tasks', docId: t.ref.id, before: null, after: task }, batch);
    }
    delete state.pending.project;
    state.changed = true;
    return { ok: true, opened: true, id: ref.id, title: project.title, status: 'active', expiresAt: project.expiresAt,
      webPass: project.web.state === 'queued', tasks: tasks.length, ...(project.playerId ? { link: `${APP}/players/${project.playerId}` } : {}),
      instruction: project.web.state === 'queued' ? 'Say you will look for more clubs on the web overnight and report in the morning briefing.' : '' };
  }

  async function status({ id, playerId } = {}) {
    armed();
    const money = can(role, 'money');
    if (id) {
      const s = await db.collection(COL).doc(String(id)).get();
      if (!s.exists || !live(s.data())) return fail('not_found');
      return { ok: true, project: viewOf(s.id, s.data(), { money }) };
    }
    const list = rows(await (playerId ? db.collection(COL).where('playerId', '==', String(playerId)) : db.collection(COL).where('owner', '==', owner)).get())
      .filter((p) => p.status === 'active' || p.status === 'paused')
      .sort((a, b) => String(b.lastChangeAt || '').localeCompare(String(a.lastChangeAt || '')));
    const pending = state.pending.project;
    return { ok: true, projects: list.map((p) => viewOf(p.id, p, { money, full: false })),
      ...(pending ? { planWaiting: { title: pending.draft.title, kind: pending.draft.kind } } : {}) };
  }

  /** A club the writer named: the CRM's record when there is one, otherwise his own words. */
  async function clubFacts(name) {
    const all = rows(await db.collection('clubs').get());
    const hit = all.find((c) => clubKey(c.name) && clubKey(c.name) === clubKey(name));
    return hit ? { clubId: hit.id, country: hit.country || '', source: 'crm', why: 'CRM club, named by the writer' } : { source: 'web', why: 'named by the writer' };
  }

  async function update({ id, club, stage, note, status: to, extend, reopen } = {}) {
    armed();
    if (!mayEdit()) return fail('not_allowed', { role });
    const ref = db.collection(COL).doc(String(id || ''));
    const s = id ? await ref.get() : null;
    if (!s || !s.exists || !live(s.data())) return fail('not_found');
    const before = s.data();
    const by = owner;
    const changes = [];
    if (club && club.name) {
      // A club already on the list keeps its status unless one is given; a new one starts as a candidate.
      const known = (before.clubs || []).find((c) => clubKey(c.name) === clubKey(club.name));
      changes.push({ type: 'club', club: club.name, status: club.status || (known ? known.status : 'candidate'),
        contactId: club.contactId, note: club.note, reopen: Boolean(reopen), by, ...(known ? {} : await clubFacts(club.name)) });
    }
    if (stage && stage.key) changes.push({ type: 'stage', key: stage.key, status: stage.status, by });
    if (note) changes.push({ type: 'note', text: note, by });
    if (to) changes.push({ type: 'status', status: to, reopen: Boolean(reopen), extendDays: extend ? EXTEND_DAYS : 0, by });
    if (!changes.length) return fail('nothing_to_change');
    if (to === 'active' && before.status !== 'active') {
      const refused = await limitRefusal(db, { owner: before.owner, kind: before.kind, playerId: before.playerId, country: before.target && before.target.country, except: s.id });
      if (refused) return refused;
    }
    const now = nowOf();
    let next = { ...before };
    try {
      for (const c of changes) next = applyUpdate(next, c, now);
    } catch (e) {
      if (e instanceof ProjectError || e.code) return fail(e.code || 'refused', { detail: e.message });
      throw e;
    }
    const keys = ['clubs', 'stages', 'log', 'status', 'expiresAt', 'pausedReason', 'pausedAt', 'lastChangeAt'];
    const was = Object.fromEntries(keys.map((k) => [k, before[k] === undefined ? null : before[k]]));
    const after = Object.fromEntries(keys.map((k) => [k, next[k] === undefined ? null : next[k]]));
    await ref.update({ ...after, updatedAt: now.toISOString() });
    await audit({ action: 'update', collection: COL, docId: s.id, before: was, after }, batch);
    // A custom stage the writer called done: its task is done too, in the same change.
    if (stage && stage.status === 'done' && before.kind === 'custom') {
      const taskId = ((before.stages || []).find((x) => x.key === stage.key) || {}).taskId;
      const t = taskId ? await db.collection('tasks').doc(taskId).get() : null;
      if (t && t.exists && live(t.data()) && !t.data().done) {
        await db.collection('tasks').doc(taskId).update({ done: true, updatedAt: now.toISOString(), lastEditedBy: owner });
        await audit({ action: 'update', collection: 'tasks', docId: taskId, before: { done: false }, after: { done: true } }, batch);
      }
    }
    state.changed = true;
    return { ok: true, id: s.id, changed: changes.map((c) => c.type), project: viewOf(s.id, next, { money: can(role, 'money'), full: false }) };
  }

  return { project_plan: plan, project_open: open, project_status: status, project_update: update };
}

/**
 * The projects a person may see, for the app (the golda-projects function).
 * With a playerId: that player's projects (every role reads every player).
 * Without: an admin sees all, anyone else the projects he owns. Newest change first.
 */
async function listFor(db, { role, email, playerId } = {}) {
  const q = playerId ? db.collection(COL).where('playerId', '==', String(playerId))
    : canDo(role, 'manage_users') ? db.collection(COL) : db.collection(COL).where('owner', '==', String(email || ''));
  const money = canDo(role, 'money');
  return rows(await q.get())
    .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || String(b.lastChangeAt || '').localeCompare(String(a.lastChangeAt || '')))
    .slice(0, LIST_MAX)
    .map((p) => viewOf(p.id, p, { money }));
}

/**
 * Pause, resume or cancel a project from the app. who = { email, name, role };
 * audit(entry) writes the audit row (the function marks it via 'app').
 * Returns null when there is no such project, a refusal with a code, or { ok, project }.
 */
async function setStatus(db, { id, status, who = {}, audit, now = new Date() } = {}) {
  if (!APP_STATUSES.includes(status)) return fail('bad_status');
  if (!canDo(who.role, 'edit')) return fail('not_allowed');
  const ref = db.collection(COL).doc(String(id || ''));
  const s = id ? await ref.get() : null;
  if (!s || !s.exists || !live(s.data())) return null;
  const before = s.data();
  if (status === 'active' && before.status !== 'active') {
    const refused = await limitRefusal(db, { owner: before.owner, kind: before.kind, playerId: before.playerId, country: before.target && before.target.country, except: s.id });
    if (refused) return refused;
  }
  let next;
  try {
    next = applyUpdate(before, { type: 'status', status, by: who.email || '' }, now);
  } catch (e) {
    if (e.code) return fail(e.code);
    throw e;
  }
  // expiresAt and the pause's reason too: "continue" after the 45 days adds 30 (engines/projects statusChange).
  const keys = ['status', 'log', 'expiresAt', 'pausedReason', 'pausedAt', 'lastChangeAt'];
  const was = Object.fromEntries(keys.map((k) => [k, before[k] === undefined ? null : before[k]]));
  const after = Object.fromEntries(keys.map((k) => [k, next[k] === undefined ? null : next[k]]));
  await ref.update({ ...after, updatedAt: new Date(now).toISOString() });
  if (audit) await audit({ action: 'update', collection: COL, docId: s.id, before: was, after });
  return { ok: true, project: viewOf(s.id, next, { money: canDo(who.role, 'money') }) };
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, listFor, setStatus, _internal: { viewOf, crmClubsFor, limitRefusal, PENDING_TTL_MS } };
