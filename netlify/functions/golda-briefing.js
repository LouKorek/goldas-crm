// Golda speaks first. Every hour this checks, for each user who chose
// WhatsApp as a channel and saved their number on the Team screen:
//   1. the morning briefing, once a day at the hour they picked (Israel time):
//      today's games and trainings, what needs action, what Golda did;
//   2. urgent alerts the moment they appear (a contract ending within a week,
//      a night job that failed), each sent once per threshold
//      (lib/alert-keys.js, state in app_meta/goldaSent); and, for a person
//      with no phone registered for notifications, what the phone would have
//      shown (lib/push.js: a deal stuck far too long, his own overdue task, a
//      late payment), in the day only, so nothing depends on an install;
//   3. for admins, operations alerts (lib/golda-briefing.js opsAlerts): a job
//      that failed twice in a row, a quota past 80%, the IFA browser sync
//      silent for 36 hours. Once a day each.
//   4. for the owner only, in the day and after his briefing: the website
//      following the CRM (lib/golda-site-follow.js: a draft and "לפרסם?") and
//      one question a day about a gap in a player's record
//      (lib/golda-daily-question.js), and in the morning one question about
//      yesterday's matches of represented players that have no numbers yet
//      (lib/golda-match-report.js), and on the 1st of the month a reminder that
//      last month's player reports can be prepared (lib/golda-monthly-report.js).
//      In an hour when none of those went out, she offers an Instagram graphic
//      for a represented player's birthday or yesterday's goal
//      (lib/golda-instagram.js; the picture only after his yes).
//      Before all of those, once on the day it happens: that her own work
//      reached the day's cost ceiling and waits for tomorrow (lib/golda-cost.js);
//      then an offer found in the agency mail (lib/golda-offers.js), then an
//      injury hint from media or matches (lib/golda-injuries.js: a question
//      with three buttons; it never writes an injury).
//      Never two in the same hour; on a day she asks about matches the monthly
//      reminder waits for the next day, and on a day she asks about matches or
//      reminds about the reports the daily question waits for the next day.
// The first three come from the alerts engine the app uses; nothing is computed here.
// The morning briefing's text is written by the model from those facts plus
// the last day's audit and the person's memories (lib/golda-briefing-ai.js);
// it falls back to the template briefing if the model is unavailable.
// Urgent and ops messages stay template-based.
// Every message goes through lib/wa-outbox.js: inside WhatsApp's 24-hour window
// it is sent; outside it, it waits in wa_outbox and the person gets Golda's
// digest template instead (the update's title and summary, a button for the
// full text). While a template awaits Meta's approval, lib/wa-templates.js
// re-checks it hourly.
const { schedule } = require('@netlify/functions');
const { admin, getDb, OWNER_EMAIL, listRepresented, isLive } = require('./lib/firestore.js');
const { computeAlerts, mergeSettings, israelDate, daysBetween, expandTrainings, AGE_GROUPS, can, mergeDealMoney, stripDealMoney } = require('@goldas/domain');
const { loadMoney } = require('./lib/deal-money.js');
const { buildBriefing, urgentAlerts, phoneOnlyAlerts, buildUrgent, opsAlerts, buildOps } = require('./lib/golda-briefing.js');
const { pushKey } = require('./lib/push.js');
const { writeBriefing } = require('./lib/golda-briefing-ai.js');
const { opportunitiesOf } = require('./lib/golda-briefs.js');
const { writeRecap, buildRecap } = require('./lib/golda-briefing-ai.js');
const pro = require('./lib/golda-proactive.js');
const tw = require('./lib/transfer-windows.js');
const scouting = require('./lib/golda-scouting.js');
const { buildPlayerNotesMessage } = require('./lib/golda-player.js');
const { visibleMemories } = require('./lib/golda-memory.js');
const { changesFrom } = require('./lib/golda-insights.js');
const { internalHeaders } = require('./lib/auth.js');
const { scraperAccount } = require('./lib/scraper-account.js');
const { whatsappRecipients } = require('./lib/golda-identity.js');
const outbox = require('./lib/wa-outbox.js');
const { ensureTemplate, needsRecheck } = require('./lib/wa-templates.js');
const { ownerOf, nudge } = require('./lib/golda-nudge.js');
const { followSite, checkSiteCards } = require('./lib/golda-site-follow.js');
const { askDaily } = require('./lib/golda-daily-question.js');
// Wave 3: what each person's projects did since the last briefing (a stub until package B).
const projectRun = require('./lib/golda-project-run.js');
// Wave 4: offers from mail (admins only) and our players in the media, for the briefing; one offer card in the owner chain.
const offersLib = require('./lib/golda-offers.js');
const mediaLib = require('./lib/golda-media.js');
const injuriesLib = require('./lib/golda-injuries.js');
const { askMatches, askedMatchesOn } = require('./lib/golda-match-report.js');
const { askMonthlyReports, remindedOn } = require('./lib/golda-monthly-report.js');
const { offerGraphics } = require('./lib/golda-instagram.js');
const cost = require('./lib/golda-cost.js');
const { reviewNightly, offerProposal } = require('./lib/golda-review.js');

const KEEP_DAYS = 400;
const israelHour = (now) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hour12: false }).format(now));

async function loadAll(db) {
  const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(isLive);
  const dayAgo = new Date(Date.now() - 86400000);
  const [players, matches, deals, requirements, tasks, jobs, trainings, users, settingsSnap, sentSnap, audit, ifaSync, scraper, whatsapp, recent, memories, meetings, feedback] = await Promise.all([
    listRepresented(db),
    db.collection('matches').get().then(rows),
    db.collection('deals').get().then(rows),
    db.collection('club_requirements').get().then(rows),
    db.collection('tasks').get().then(rows),
    db.collection('jobs').orderBy('startedAt', 'desc').limit(40).get().then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    db.collection('trainings').get().then(rows),
    db.collection('app_users').get().then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    db.collection('settings').doc('notifications').get(),
    db.collection('app_meta').doc('goldaSent').get(),
    db.collection('audit').where('via', '==', 'golda').get().then((s) => s.docs.map((d) => d.data())),
    db.collection('app_meta').doc('ifaBrowserSync').get().then((s) => (s.exists ? s.data() : null)),
    scraperAccount().catch(() => null),
    db.collection('app_meta').doc('whatsapp').get().then((s) => (s.exists ? s.data() : {})),
    // Everything the team changed in the last day, for "what changed since yesterday".
    db.collection('audit').where('at', '>=', dayAgo).get().then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))).catch(() => []),
    db.collection('golda_memory').get().then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))).catch(() => []),
    // Lou's meetings (kept in sync with his agency calendar "Gold A&S").
    db.collection('meetings').get().then(rows).catch(() => []),
    // The team's 👍/👎 on Golda's answers, for the weekly quality review.
    db.collection('golda_feedback').where('at', '>=', new Date(Date.now() - 8 * 86400000)).get().then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))).catch(() => []),
  ]);
  // The deals' money (deal_money/{id}) is put on them only for a reader with 'money' (dealsFor below).
  const money = await loadMoney(db);
  return { players, matches, deals, money, requirements, tasks, jobs, trainings, users,
    settings: mergeSettings({ ...(settingsSnap.exists ? settingsSnap.data() : {}), matchDays: [0] }),
    sent: sentSnap.exists ? (sentSnap.data() || {}) : {}, audit, ifaSync, scraper, whatsapp, recent, memories,
    meetings, feedback };
}

/** The deals as this reader may see them: with their money for a role with 'money', without it for anyone else. */
const dealsFor = (data, role) => (can(role, 'money') ? mergeDealMoney(data.deals, data.money || null) : (data.deals || []).map(stripDealMoney));

// Messages between briefings wait for the day: nothing is sent at night.
const QUIET = (hour) => hour < 8 || hour >= 22;

/** Opens follow-up tasks for deals that wait too long and closes the ones that are moot. */
// At most this many new follow-up tasks a day, so the first run on a full
// pipeline does not bury the task list: the longest waits go first.
const FOLLOWUPS_PER_DAY = 5;

async function syncFollowups(db, data, now, job, budget = FOLLOWUPS_PER_DAY) {
  const created = [];
  const FieldValue = admin.firestore.FieldValue;
  for (const t of pro.dealFollowups({ deals: data.deals, tasks: data.tasks, now, owner: OWNER_EMAIL }).slice(0, Math.max(0, budget))) {
    const ref = await db.collection('tasks').add({ ...t, source: 'golda', deletedAt: null, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      createdBy: 'golda', lastEditedBy: 'golda', lastEditedByName: 'גולדה', lastEditedAt: FieldValue.serverTimestamp() });
    await db.collection('audit').add({ action: 'create', collection: 'tasks', docId: ref.id, after: { title: t.title, dueDate: t.dueDate }, fields: Object.keys(t),
      by: 'golda', byName: 'גולדה', via: 'golda', actor: 'golda-auto', at: FieldValue.serverTimestamp(), undone: false }).catch(() => {});
    created.push({ ...t, id: ref.id });
  }
  const closed = pro.followupsToClose({ deals: data.deals, tasks: data.tasks });
  for (const t of closed) {
    await db.collection('tasks').doc(t.id).update({ done: true, doneAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), lastEditedBy: 'golda', lastEditedByName: 'גולדה',
      notes: `${(data.tasks.find((x) => x.id === t.id) || {}).notes || ''}\nנסגרה אוטומטית: העסקה ${t.dealStage ? `עברה לשלב "${t.dealStage}"` : 'כבר לא פעילה'}.`.trim() });
  }
  if (created.length || closed.length) job.note(`follow-ups: ${created.length} opened, ${closed.length} closed`);
  return created;
}

/**
 * Tells the owner, once a day, that Golda's own work reached the day's cost
 * ceiling (lib/golda-cost.js). A message that could not go out is offered
 * again the next hour. Never throws.
 */
async function tellCap(db, owner, now, { send, job } = {}) {
  let body = null;
  try {
    body = await cost.capNotice(db, { now });
    if (!body) return {};
    await nudge(db, owner, { body, kind: 'cost', remember: true }, { now: now.getTime(), send, job });
    job.note('cost ceiling reached → told the owner');
    return { sent: 1 };
  } catch (e) {
    job.note(`cost notice failed: ${e.message}`);
    if (body) await cost.capNoticeUnsent(db, { now }).catch(() => {});
    return {};
  }
}

function buildFollowupMessage(first, tasks) {
  const lines = [`*פתחתי משימות מעקב, ${first}* ✅`];
  for (const t of tasks.slice(0, 10)) lines.push(`• ${t.title}`);
  lines.push('', 'הן במסך המשימות, ונסגרות לבד כשהעסקה זזה. https://goldas-crm.netlify.app/tasks');
  return lines.join('\n');
}

function todaysGames({ matches, trainings, players }, today) {
  const nameOf = (id) => { const p = players.find((x) => x.id === id); return p ? (p.fullName || p.name || '') : ''; };
  const games = matches.filter((m) => m.date === today).map((m) => ({
    date: m.date, time: m.time || '', title: `${m.homeTeam} – ${m.awayTeam}`,
    sub: [m.stadiumName, (m.linkedPlayers || []).map(nameOf).filter(Boolean).join(', ')].filter(Boolean).join(' · '),
  }));
  for (const tr of trainings) {
    for (const o of expandTrainings([tr], today, today)) {
      if (o.cancelled) continue;
      const group = AGE_GROUPS.find((g) => g.id === tr.ageGroup);
      games.push({ date: o.date, time: o.time || tr.time || '', title: `אימון: ${tr.title || ''}`,
        sub: [group && group.he, tr.place, (tr.linkedPlayers || []).map(nameOf).filter(Boolean).join(', ')].filter(Boolean).join(' · ') });
    }
  }
  return games.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}

/** Today's meetings (Lou's agency calendar). */
function todaysMeetings(meetings, players, today) {
  const nameOf = (id) => { const p = players.find((x) => x.id === id); return p ? (p.fullName || p.name || '') : ''; };
  return (meetings || []).filter((m) => m.date === today || (m.endDate && m.date < today && m.endDate >= today)).map((m) => ({
    date: today, time: m.date === today ? (m.time || '') : '', title: `פגישה: ${m.title}`,
    sub: [m.endTime && m.date === today ? `עד ${m.endTime}` : '', m.location, (m.linkedPlayers || []).map(nameOf).filter(Boolean).join(', ')].filter(Boolean).join(' · '),
  }));
}

const safe = (fn, fallback) => { try { return fn(); } catch (e) { console.warn('[briefing]', e.message); return fallback; } };

/** The last week's audit, only when the recap is due. */
async function loadWeek(db) {
  const snap = await db.collection('audit').where('at', '>=', new Date(Date.now() - 7 * 86400000)).get();
  return { audit: snap.docs.map((d) => d.data()) };
}

/** The week's strongest requirement × player matches; a failure only drops them from the briefing. */
function safeOpportunities(data, now) {
  try { return opportunitiesOf({ players: data.players, requirements: data.requirements, deals: data.deals, now, n: 3 }); } catch (e) { console.warn('[briefing] opportunities failed:', e.message); return []; }
}

function pruneSent(keys, today) {
  const out = {};
  for (const [k, v] of Object.entries(keys || {})) if (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) && daysBetween(String(v), today) <= KEEP_DAYS) out[k] = v;
  return out;
}

async function run(job, now = new Date(), { force = false, send, write, scout, site: siteClient } = {}) {
  const db = getDb();
  const data = await loadAll(db);
  if (needsRecheck(data.whatsapp, now.getTime())) {
    try { const t = await ensureTemplate(db, { now: now.getTime() }); if (!t.skipped) job.note(`templates: ${Object.values(t.templates).map((x) => `${x.name} ${Object.values(x.accounts).map((a) => a.status).join('/')}`).join(', ')}`); }
    catch (e) { job.note(`template check failed: ${e.message}`); }
  }
  // Each proactive message is sent, or queued with a re-engagement template when the window is closed.
  const say = send || (async (u, body, kind) => {
    const r = await outbox.deliver(db, { to: u.phone, body, kind }, { now: now.getTime() });
    if (r.state === 'queued') job.note(`${kind} → ${u.email}: window closed, queued${r.reengage?.template ? `, template ${r.reengage.template}` : r.reengage?.error ? `, template failed: ${r.reengage.error}` : ''}`);
    return r;
  });
  const today = israelDate(now);
  const hour = israelHour(now);
  // Once a night: which players have a card on the website, for the player checklist. Nothing is sent.
  await checkSiteCards(db, data.players, now, { hour, today, site: siteClient, job }).catch((e) => job.note(`site cards failed: ${e.message}`));
  // Once a night: she reads back the answers marked 👎 and proposes a rule for each (lib/golda-review.js). Nothing is sent.
  await reviewNightly(db, now, { hour, today, job }).catch(() => job.note('self-review failed'));
  // Once a week, at night: what in the CRM disagrees with itself (lib/golda-cleanup.js). Nothing is sent or changed.
  await require('./lib/golda-cleanup.js').runCleanupScan(db, now, { hour, today, job }).catch((e) => job.note(`cleanup scan failed (${(e && (e.code || e.name)) || 'error'})`));
  const recipients = whatsappRecipients(data.users);
  if (!recipients.length) return { sent: 0, note: 'no WhatsApp recipients' };

  const sent = { briefings: { ...(data.sent.briefings || {}) }, alerts: pruneSent(data.sent.alerts, today), ops: pruneSent(data.sent.ops, today), recaps: { ...(data.sent.recaps || {}) }, scoutedOn: data.sent.scoutedOn || null,
    eventsAt: Number(data.sent.eventsAt) || now.getTime() - 3600000,
    followups: data.sent.followups?.date === today ? { ...data.sent.followups } : { date: today, n: 0 } };
  const quiet = QUIET(hour);
  const since = sent.eventsAt;
  // Follow-up tasks are opened in the day only, so the message about them goes out with them.
  const followups = quiet ? [] : await syncFollowups(db, data, now, job, FOLLOWUPS_PER_DAY - sent.followups.n).catch((e) => { job.note(`follow-ups failed: ${e.message}`); return []; });
  sent.followups.n += followups.length;
  const newReqs = quiet ? [] : safe(() => pro.newRequirementFits({ requirements: data.requirements, players: data.players, deals: data.deals, since, now }), []);
  const userNames = Object.fromEntries((data.users || []).map((u) => [String(u.email || u.id || '').toLowerCase(), (u.name || '').split(' ')[0] || u.email]));
  // The windows of the store (lib/fifa-windows.js, the seed while it is empty), for the associations that matter.
  const fromStore = await tw.windowRowsForDay(db, data, today).catch((e) => { job.note(`windows store failed (${(e && (e.code || e.name)) || 'error'})`); return null; });
  const windowsNow = safe(() => (fromStore ? tw.windowStatus(now, fromStore.rows, fromStore.meta) : tw.windowStatus(now)), null);
  const marks = quiet ? [] : safe(() => (fromStore ? tw.windowMarks(now, fromStore.rows) : tw.windowMarks(now)), []);
  // A closing window names the deals with open checklist items (lib/golda-deal-desk.js): read only when a closing mark is about to be sent.
  let dealsOfP = null;
  const dealsOfFor = (ms) => (!ms.some((m) => m.kind === 'closes') ? null
    : (dealsOfP = dealsOfP || tw.checklistDealsOf(db, data, today).catch((e) => { job.note(`checklist deals failed (${(e && (e.code || e.name)) || 'error'})`); return null; })));
  const recapTime = pro.isRecapTime(now);
  const recapData = recapTime ? await loadWeek(db).catch(() => ({ audit: [] })) : null;
  // Sunday 10:00: the week's scouting for open requirements, once a day whatever happens after.
  let scouted = [];
  if (!quiet && scouting.isScoutTime(now) && sent.scoutedOn !== today) {
    sent.scoutedOn = today;
    scouted = await scouting.runScouting(db, data, now, job, { scout }).catch((e) => { job.note(`scouting failed: ${e.message}`); return []; });
    job.note(`scouting: ${scouted.length} requirement(s), ${scouted.reduce((n, x) => n + x.candidates.length, 0)} candidate(s)`);
  }
  // What players told Golda: to the admins in the day; at night it waits for the morning.
  const playerNotes = quiet ? [] : await db.collection('golda_player_notes').where('delivered', '==', false).get()
    .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.atMs || 0) - (b.atMs || 0)))
    .catch((e) => { job.note(`player notes failed: ${e.message}`); return []; });
  let notesHeard = false;
  // The backups' own state (lib/backup.js): the admins hear, in the day, when the last good one is too old.
  const backups = quiet ? null : await db.collection('backups').orderBy('startedAt', 'desc').limit(12).get()
    .then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))).catch(() => null);
  // Last night's quality test (lib/golda-eval.js): a sharp fall is one alert to the owner, in the day.
  const qualityTest = quiet ? null : await db.collection('app_meta').doc('goldaEval').get().then((s) => (s.exists ? s.data() : null)).catch(() => null);
  const ops = opsAlerts({ jobs: data.jobs, ifaSync: data.ifaSync, scraper: data.scraper, backups, qualityTest, now });
  const dayMs = 86400000;
  const goldaActions = data.audit.filter((a) => (a.at?.toMillis?.() || 0) > now.getTime() - dayMs).length;
  let count = 0;

  for (const u of recipients) {
    const mine = u.role === 'admin' ? data.tasks : data.tasks.filter((x) => (x.owner || OWNER_EMAIL) === u.email);
    // Payment alerts only for a reader who may see money (admins).
    const deals = dealsFor(data, u.role);
    const r = computeAlerts({ ...data, deals, tasks: mine, settings: data.settings, now, money: can(u.role, 'money') });
    const first = (u.name || '').split(' ')[0] || u.name;
    try {
      if ((force || hour === u.briefingHour) && sent.briefings[u.email] !== today) {
        const games = [...todaysGames(data, today), ...todaysMeetings(data.meetings, data.players, today)]
          .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
        // Facts, not prose: a section of their own only when there is something to say (none while the stub answers []).
        const projects = await projectRun.forBriefing({ db, user: u, now })
          .then((list) => (Array.isArray(list) ? list : []))
          .catch((e) => { job.note(`projects ${u.email} failed (${(e && (e.code || e.name)) || 'error'})`); return []; });
        // Wave 4, each its own section only when it has rows; offers only for 'money' (the lib checks it again).
        const rowsOf = (list) => (Array.isArray(list) ? list : []);
        const skip = (what) => (e) => { job.note(`${what} ${u.email} failed (${(e && (e.code || e.name)) || 'error'})`); return []; };
        const offers = can(u.role, 'money')
          ? await Promise.resolve().then(() => offersLib.forBriefing({ db, user: u, now })).then(rowsOf).catch(skip('mail offers'))
          : [];
        const media = await Promise.resolve().then(() => mediaLib.forBriefing({ db, user: u, now })).then(rowsOf).catch(skip('media'));
        const fallbackText = buildBriefing({ name: first, alerts: r.alerts, games, goldaActions, projects, offers, media, now });
        const changes24h = changesFrom(data.recent || [], { since: '24h', limit: 150 }, {}, now.getTime(), { role: u.role }).changes;
        const b = await (write || writeBriefing)({
          name: first, today, games, alerts: r.alerts, changes24h, deals, requirements: data.requirements,
          opportunities: safeOpportunities(data, now),
          weekAhead: pro.israelClock(now).weekday === 0 ? safe(() => pro.weekAhead(data, now), []) : [],
          transferWindows: windowsNow, projects, offers, media,
          memories: visibleMemories(data.memories || [], { email: u.email, phone: u.phone }), fallbackText, db,
        });
        if (!b.ai) job.note(`briefing ${u.email}: template (${b.reason})`);
        await say(u, b.text, 'briefing');
        sent.briefings[u.email] = today; count++;
        job.note(`briefing → ${u.email}`);
      }
      // A late payment is told once here, as on the phone, not every day (pushKey); every other key is the email's.
      const urgentKey = (a) => `${u.email}|${pushKey(a, data.settings, today)}`;
      // Both ways run together (Lou, 2026-11-25): Golda says them in the day whether or not a phone is registered.
      const onPhone = quiet ? [] : phoneOnlyAlerts(r.alerts, u.email, OWNER_EMAIL);
      const urgent = [...urgentAlerts(r.alerts), ...onPhone].filter((a) => !sent.alerts[urgentKey(a)]);
      if (urgent.length && sent.briefings[u.email] === today) {   // after the briefing, never before it on the same morning
        await say(u, buildUrgent(first, urgent), 'urgent');
        urgent.forEach((a) => { sent.alerts[urgentKey(a)] = today; });
        count++;
        job.note(`${urgent.length} urgent → ${u.email}`);
      }
      const team = u.role === 'admin' || u.role === 'manager';
      // Between briefings: a new requirement with its best fits, the team's deal moves, the follow-ups opened for me.
      if (!quiet && sent.briefings[u.email] === today) {
        const reqs = team ? newReqs.filter((r) => String(r.by).toLowerCase() !== u.email) : [];
        if (reqs.length) { await say(u, pro.buildRequirementMessage(first, reqs), 'update'); count++; job.note(`${reqs.length} new requirement(s) → ${u.email}`); }
        const moves = u.role === 'admin' ? pro.teamDealMoves({ deals: data.deals, since, email: u.email, names: userNames }) : [];
        if (moves.length) { await say(u, pro.buildMovesMessage(first, moves), 'update'); count++; job.note(`${moves.length} deal move(s) → ${u.email}`); }
        const mineF = followups.filter((t) => String(t.owner || OWNER_EMAIL).toLowerCase() === u.email);
        if (mineF.length) { await say(u, buildFollowupMessage(first, mineF), 'update'); count++; }
        if (team && scouted.some((x) => x.candidates.length)) { await say(u, scouting.buildScoutingMessage(first, scouted), 'update'); count++; job.note(`scouting → ${u.email}`); }
        if (u.role === 'admin' && playerNotes.length) { await say(u, buildPlayerNotesMessage(first, playerNotes), 'update'); count++; notesHeard = true; job.note(`${playerNotes.length} player note(s) → ${u.email}`); }
        const myMarks = team ? marks.filter((m) => !sent.alerts[`${u.email}|${m.key}`]) : [];
        if (myMarks.length) {
          await say(u, tw.buildWindowMessage(first, myMarks, await dealsOfFor(myMarks)), 'update');
          myMarks.forEach((m) => { sent.alerts[`${u.email}|${m.key}`] = today; });
          count++;
        }
      }
      // Thursday evening: the week that was.
      if (recapTime && sent.recaps[u.email] !== today) {
        const facts = pro.recapFacts({ ...data, audit: recapData.audit, feedback: data.feedback || [] }, now);
        const quality = u.role === 'admin' ? facts.quality : null;
        const nextWeek = safe(() => pro.weekAhead(data, new Date(now.getTime() + 3 * 86400000)), []);
        const b = await (write?.recap || writeRecap)({ name: first, facts, nextWeek, quality, fallbackText: buildRecap(first, facts, quality), db });
        if (!b.ai) job.note(`recap ${u.email}: template (${b.reason})`);
        await say(u, b.text, 'recap');
        sent.recaps[u.email] = today; count++;
        job.note(`recap → ${u.email}`);
      }
      const mineOps = u.role === 'admin' ? ops.filter((o) => !sent.ops[`${u.email}|${o.key}`] && (!o.ownerOnly || u.email === OWNER_EMAIL)) : [];
      if (mineOps.length) {
        await say(u, buildOps(first, mineOps), 'ops');
        mineOps.forEach((o) => { sent.ops[`${u.email}|${o.key}`] = today; });
        count++;
        job.note(`${mineOps.length} ops → ${u.email}`);
      }
    } catch (e) {
      job.note(`${u.email}: ${e.message}`);
      console.error('[golda-briefing] send failed:', u.email, e.message);
    }
  }
  // What Golda starts on her own with the owner. A failure here never costs the hour's other messages.
  const owner = ownerOf(recipients);
  if (owner && !quiet && sent.briefings[owner.email] === today) {
    // The day's ceiling on what she spends on her own was reached: said once, and it takes this hour's turn.
    const capped = await tellCap(db, owner, now, { send, job });
    // A step that threw may have sent its message before it failed, so a failure counts as having spoken for the rest of the chain.
    const failed = (what) => (e) => { job.note(`${what} failed (${(e && (e.status || e.code || e.name)) || 'error'})`); return { failed: true }; };
    // Wave 4: an offer from mail goes first in the hour's order (lib/golda-offers.js; {} when there is nothing to propose).
    const mailOffer = capped.sent ? {} : await Promise.resolve().then(() => offersLib.offerCard(db, owner, now, { hour, send, job })).then((x) => x || {}).catch(failed('mail offer'));
    const mailSpoke = !!(mailOffer.sent || mailOffer.failed);
    // Wave 5: right after it, one injury hint from media or matches (lib/golda-injuries.js; {} when there is none).
    // A hint is only a question to the owner: the card writes nothing to the player.
    const injuryHint = capped.sent || mailSpoke ? {} : await Promise.resolve().then(() => injuriesLib.hintCard(db, owner, now, { hour, send, job })).then((x) => x || {}).catch(failed('injury hint'));
    // The cards that go first in the hour (mail offer, injury hint): when one spoke, the rest of the chain waits.
    // The injury hint card saves its state before it sends and catches its own send, so only a real send counts:
    // a failure (or a throw before the send) never silences the rest of the hour.
    const firstSpoke = mailSpoke || !!injuryHint.sent;
    const site = capped.sent || firstSpoke ? {} : await followSite(db, owner, data.players, now, { admin, send, job, site: siteClient }).catch((e) => { job.note(`site follow failed: ${e.message}`); return {}; });
    const games = site.sent || firstSpoke ? {} : await askMatches(db, owner, { matches: data.matches, players: data.players, users: data.users }, now, { hour, send, job }).catch((e) => { job.note(`match question failed: ${e.message}`); return {}; });
    const matchDay = !!games.sent || await askedMatchesOn(db, today).catch(() => false);
    const reports = site.sent || matchDay || firstSpoke ? {} : await askMonthlyReports(db, owner, { players: data.players }, now, { hour, send, job }).catch((e) => { job.note(`monthly reports reminder failed: ${e.message}`); return {}; });
    const reportDay = !!reports.sent || await remindedOn(db, today).catch(() => false);
    const asked = site.sent || matchDay || reportDay || firstSpoke ? {} : await askDaily(db, owner, data.players, now, { hour, send, job }).catch((e) => { job.note(`daily question failed: ${e.message}`); return {}; });
    // An Instagram graphic for a birthday or yesterday's goal: only in an hour when nothing else of hers went out.
    const offer = site.sent || games.sent || reports.sent || asked.sent || firstSpoke ? {} : await offerGraphics(db, owner, { players: data.players, matches: data.matches }, now, { hour, send, job }).catch((e) => { job.note(`graphic offer failed: ${e.message}`); return {}; });
    count += (capped.sent || 0) + (mailOffer.sent || 0) + (injuryHint.sent || 0) + (site.sent || 0) + (games.sent || 0) + (reports.sent || 0) + (asked.sent || 0) + (offer.sent || 0);
    // Golda 3.0, the market radar: one opportunity card, else one cold-contact nudge, only in an hour when nothing else of hers went out.
    // Both tell their state in the job's notes and never a name, so a failure is noted by its kind, not its text.
    const spoke = capped.sent || firstSpoke || site.sent || games.sent || reports.sent || asked.sent || offer.sent;
    const card = spoke ? {} : await require('./lib/golda-radar.js').offerRadar(db, owner, now, { hour, send, job }).catch(failed('radar card'));
    const cardSpoke = card.sent || card.failed;
    const cold = spoke || cardSpoke ? {} : await require('./lib/golda-network.js').coldNudge(db, owner, data, now, { hour, send, job }).catch(failed('cold-contact nudge'));
    count += (card.sent || 0) + (cold.sent || 0);
    // A rule she proposed for herself after a 👎: at most one a day, only in an hour when nothing else of hers went out.
    const proposal = spoke || cardSpoke || cold.sent || cold.failed ? {} : await offerProposal(db, owner, now, { hour, send, job }).catch(() => { job.note('rule proposal failed'); return {}; });
    count += proposal.sent || 0;
    // The weekly cleanup: one finding as a card, only in an hour when nothing else of hers went out.
    const tidy = spoke || cardSpoke || cold.sent || cold.failed || proposal.sent ? {} : await require('./lib/golda-cleanup.js').offerCleanup(db, owner, now, { hour, send, job }).catch(failed('cleanup card'));
    count += tidy.sent || 0;
  }
  if (notesHeard) await Promise.all(playerNotes.map((n) => db.collection('golda_player_notes').doc(n.id).update({ delivered: true, deliveredAt: now.toISOString() }).catch(() => {})));
  if (!quiet) sent.eventsAt = now.getTime();   // at night the events wait for the morning
  await db.collection('app_meta').doc('goldaSent').set({ ...sent, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  return { sent: count, recipients: recipients.length, hour };
}

// Every hour at :30. Israel is UTC+2/+3, so "07" Israel time is reached once
// a day whatever the season; the state above makes each briefing one-a-day.
// The briefing is written by the model, which takes longer than a scheduled
// function may run, so the cron only kicks golda-briefing-background (up to
// 15 minutes) over HTTP with a single-use internal nonce, like sync-matches-cron.
exports.handler = schedule('30 * * * *', async () => {
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  try {
    const res = await fetch(`${base}/.netlify/functions/golda-briefing-background`, {
      method: 'POST',
      headers: await internalHeaders('golda-briefing-cron'),
    });
    return { statusCode: 200, body: `triggered: ${res.status}` };
  } catch (e) {
    console.error('[golda-briefing] trigger failed:', e);
    return { statusCode: 500, body: String(e.message || e) };
  }
});
exports._internal = { todaysGames, todaysMeetings, pruneSent, israelHour, run, buildFollowupMessage, QUIET, syncFollowups, FOLLOWUPS_PER_DAY, tellCap };
