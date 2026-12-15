// A brief before every meeting. About an hour before a meeting or a call in
// the CRM's meetings (Lou's agency calendar), Golda sends him a short brief:
// who it is with, what was last agreed, the open deals and tasks, what waits.
//
// When: golda-queue-cron looks every ten minutes (dueNow: two small reads) and,
// only when a meeting is coming up, wakes golda-briefing-background with
// { task: 'meeting-briefs' }, which runs runMeetingBriefs below.
// Once per meeting and day: app_meta/goldaMeetingBriefs.keys['<id>|<date>'] =
// { at, start } (the start time it was briefed for; an old numeric value still
// counts as briefed). A meeting moved by MOVE_MIN minutes or more the same day
// is briefed again. To the owner only, through lib/golda-nudge.js (lib/wa-outbox.js).
// No model call: the brief is built from the records, so it is fast and always
// the same facts the app shows. Fixed Hebrew, as every own-initiative message.
//
// Wave 4 (package B) adds, each section only when it has something:
//   guests as people: a guest is matched to a contact by address, or by a full
//     name (two words or more, any order, one contact only: the name rule of
//     lib/mail-addresses.js): role, club, last touch, last mail (mail linked to
//     a deal only for a reader with 'money'; none at all for a reader without 'edit');
//   clubs also from `clubs` (name, key, aliases through clubKey) and a matched guest's club;
//   the last two talks (interactions of kind call / meeting / note) about its players and clubs;
//   the active projects of its players (the clubs contacted / replied / interested);
//   media mentions (lib/golda-media.js forPlayers, 14 days, 2 a player);
//   mail offers waiting (lib/golda-offers.js waitingFor, 'money' only).
// Delivery: expiresAt = the meeting's start (a brief never arrives after the
// meeting began), a one-line preview for the template outside the 24-hour
// window, remember: true (a follow-up question has the brief in front of her),
// and the text is cut to one WhatsApp message in whole sections, lowest
// priority first (media, projects, memories, ...).
//
// The same facts on request: the read tool meeting_brief (a module of
// lib/golda-work.js, hidden while BRIEF_TOOL_READY is false). It returns facts
// and codes; the model phrases them in the writer's language.
const { israelDate, daysBetween, addDays, playerName, isClosedStage, daysInStage, DEAL_STAGE_LABELS, clubKey, normalizeEmail, can, isAgencyContact } = require('@goldas/domain');
const { whatsappRecipients } = require('./golda-identity.js');
const { visibleMemories } = require('./golda-memory.js');
const { ownerOf, nudge } = require('./golda-nudge.js');

const APP = 'https://goldas-crm.netlify.app';
const META = ['app_meta', 'goldaMeetingBriefs'];
// A meeting is briefed the first time a check finds it between these many
// minutes away: normally 60 to 70 before; one added late still gets its brief.
const FROM_MIN = 10;
const TO_MIN = 70;
const MOVE_MIN = 30;          // a start moved this much the same day is briefed again
const KEEP_KEYS_DAYS = 3;
const NOTE_MAX = 400;
const TEXT_MAX = 4000;        // one WhatsApp message (4096), as lib/wa-api.js splits
const LIMIT = { contacts: 4, clubs: 4, talks: 2, talk: 300, touchNote: 140, subject: 140, projects: 2, projectClubs: 6, media: 6, mediaDays: 14, mediaPerPlayer: 2, offers: 3, searchDays: 30, several: 5 };
const TALK_KINDS = ['call', 'meeting', 'note'];
const PROJECT_CLUB_STATES = ['contacted', 'replied', 'interested'];

const live = (rows) => (rows || []).filter((r) => r && !r.deletedAt);
const fmtDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${m[3]}/${m[2]}` : String(s || ''); };
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const norm = (s) => String(s || '').toLowerCase().replace(/["'׳״.,()\-–]/g, ' ').replace(/\s+/g, ' ').trim();
const minutesOf = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const timeOf = (v) => { if (typeof v === 'number') return v; const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; };
/** A day 'YYYY-MM-DD' from a stored time (ms, ISO) or a day. */
const dayOf = (v) => {
  if (typeof v === 'number') return v > 0 ? israelDate(new Date(v)) : '';
  const s = String(v || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  return Number.isFinite(t) ? israelDate(new Date(t)) : (/^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '');
};
const errCode = (e) => (e && (e.code || e.status || e.name)) || 'error';

// Names as comparable words, in any order (lib/mail-addresses.js nameTokens / nameKey).
const QUOTES = /['’‘`´׳״"“”]/g;
const nameTokens = (name) => {
  const s = String(name || '').normalize('NFKD').replace(/־/g, ' ').replace(/[̀-֑ͯ-ׇ]/g, '')
    .toLowerCase().replace(QUOTES, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return s ? s.split(' ') : [];
};
const nameKey = (tokens) => [...tokens].sort().join(' ');

/** Minutes since midnight in Israel. */
function israelMinutes(now) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false }).format(now).split(':').map(Number);
  return (h % 24) * 60 + m;
}

const keyOf = (m) => `${m.id}|${m.date}`;

/**
 * Whether a meeting was already briefed for this start: an old numeric value
 * (before wave 4) counts as briefed; { at, start } counts unless the start
 * moved MOVE_MIN minutes or more since.
 */
function briefedFor(sent, start) {
  if (!sent) return false;
  if (typeof sent !== 'object') return true;
  const was = minutesOf(sent.start);
  return was === null || start === null || Math.abs(start - was) < MOVE_MIN;
}

/** The meetings to brief now: timed, not all-day, starting within the window, not briefed yet. */
function dueMeetings(meetings, sentKeys = {}, now = new Date()) {
  const today = israelDate(now);
  const nowMin = israelMinutes(now);
  const out = [];
  for (const m of live(meetings)) {
    if (m.allDay || !/^\d{4}-\d{2}-\d{2}$/.test(String(m.date || ''))) continue;
    const start = minutesOf(m.time);
    if (start === null) continue;
    const days = daysBetween(today, m.date);
    if (days < 0 || days > 1) continue;
    const inMinutes = days * 1440 + start - nowMin;
    const sent = sentKeys[keyOf(m)];
    if (inMinutes < FROM_MIN || inMinutes > TO_MIN || briefedFor(sent, start)) continue;
    out.push({ ...m, inMinutes, key: keyOf(m), ...(sent && typeof sent === 'object' && sent.start ? { movedFrom: sent.start } : {}) });
  }
  return out.sort((a, b) => a.inMinutes - b.inMinutes);
}

/**
 * The guests that are contacts of the CRM: by address (one contact with it), or
 * by a full name of two words or more, word order aside, that one contact has.
 * → { matched: [{ guest, contact }], left: [guest] }
 */
function matchGuests(guests, contacts) {
  const all = live(contacts);
  const matched = [];
  const left = [];
  const seen = new Set();
  for (const g of (Array.isArray(guests) ? guests : []).slice(0, 12)) {
    const raw = String(g || '').trim();
    if (!raw) continue;
    const addr = normalizeEmail(raw) || normalizeEmail((/[^\s<>"',;()]+@[^\s<>"',;()]+/.exec(raw) || [''])[0]);
    let hits = addr ? all.filter((c) => normalizeEmail(c.contactEmail) === addr) : [];
    if (!hits.length) {
      const tokens = nameTokens(raw.replace(/<[^>]*>/g, ' ').replace(/[^\s<>"',;()]+@[^\s<>"',;()]+/g, ' '));
      if (tokens.length >= 2) hits = all.filter((c) => { const t = nameTokens(c.contactName); return t.length >= 2 && nameKey(t) === nameKey(tokens); });
    }
    if (hits.length === 1 && !seen.has(hits[0].id)) { seen.add(hits[0].id); matched.push({ guest: raw, contact: hits[0] }); } else if (hits.length !== 1) left.push(raw);
  }
  return { matched, left };
}

/** clubKey of every name a club goes by → its id, when only one club has it. */
function clubIndex(clubs) {
  const byKey = new Map();
  const rows = live(clubs);
  for (const c of rows) {
    for (const k of new Set([c.key, c.name, ...(Array.isArray(c.aliases) ? c.aliases : [])].map((x) => clubKey(x)).filter(Boolean))) {
      byKey.set(k, byKey.has(k) && byKey.get(k) !== c.id ? null : c.id);
    }
  }
  return { byKey, byId: new Map(rows.map((c) => [c.id, c])) };
}

/** The people and clubs a meeting is about: the linked players (or the names in its title), its clubs and its guests that are contacts. */
function subjectsOf(meeting, { players = [], deals = [], requirements = [], clubs: clubRows = [], contacts = [] }) {
  const all = live(players);
  let linked = (meeting.linkedPlayers || []).map((id) => all.find((p) => p.id === id)).filter(Boolean);
  const text = `${meeting.title || ''} ${meeting.notes || ''}`;
  const title = ` ${norm(text)} `;
  const titleKey = ` ${clubKey(text)} `;
  if (!linked.length) {
    linked = all.filter((p) => { const n = norm(playerName(p)); return n.length >= 4 && n.includes(' ') && title.includes(` ${n} `); }).slice(0, 4);
  }
  const index = clubIndex(clubRows);
  const found = new Map();   // clubKey (or the folded name) → { id, name }
  const add = (name, id = '') => {
    const nm = String(name || '').trim();
    const k = clubKey(nm) || norm(nm);
    if (!k) return;
    const cid = id || index.byKey.get(clubKey(nm)) || '';
    const had = found.get(k);
    if (!had) found.set(k, { id: cid, name: nm });
    else if (!had.id && cid) had.id = cid;
  };
  const inTitle = (s) => { const n = norm(s); const k = clubKey(s); return (n.length >= 4 && title.includes(` ${n} `)) || (k.length >= 4 && titleKey.includes(` ${k} `)); };
  for (const r of [...live(deals), ...live(requirements)]) if (r.clubName && norm(r.clubName).length >= 4 && title.includes(` ${norm(r.clubName)} `)) add(r.clubName, r.clubId);
  for (const c of live(clubRows)) {
    if ([c.name, c.key, ...(Array.isArray(c.aliases) ? c.aliases : [])].some((f) => f && inTitle(f))) add(c.name, c.id);
  }
  const guests = matchGuests(meeting.guests, contacts);
  for (const { contact } of guests.matched) {
    if (isAgencyContact(contact)) continue;   // an agent brings his agency, not a club, into the meeting
    const row = contact.clubId && index.byId.get(contact.clubId);
    if (row) add(row.name, row.id);
    else if (contact.clubName) add(contact.clubName, contact.clubId);
  }
  return { players: linked, clubs: [...found.values()].slice(0, LIMIT.clubs), contacts: guests.matched.slice(0, LIMIT.contacts), guestsLeft: guests.left };
}

const ageOf = (dob, today) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob || '')); if (!m) return null; let a = Number(today.slice(0, 4)) - Number(m[1]); if (today.slice(5) < `${m[2]}-${m[3]}`) a--; return a; };

/** A date field with how far it is: "30/06/2027 (בעוד 217 ימים)" / "(פג לפני 3 ימים)". */
function dueLine(label, date, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return null;
  const d = daysBetween(today, date);
  const [y, mo, da] = date.split('-');
  const when = d === 0 ? 'היום' : d > 0 ? `בעוד ${d} ימים` : `עבר לפני ${-d} ימים`;
  return `${label} ${da}/${mo}/${y} (${when})${d < 0 ? ' ⚠️' : d <= 30 ? ' ⏳' : ''}`;
}

/** The same dates as codes, for the tool: [{ what, date, days }]. */
function dueCodes(p, today) {
  const out = [];
  const push = (what, date) => { if (/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) out.push({ what, date, days: daysBetween(today, date) }); };
  push('contract', p.contractEnd);
  push('representation', p.reprEnd);
  if (/^\d{4}/.test(String(p.passportExpiry || '')) && daysBetween(today, p.passportExpiry) <= 120) push('passport', p.passportExpiry);
  return out;
}

// Deal mail and offer mail are for 'money' only (lib/mail-store.js decides which is which).
const moneyMail = (m) => require('./mail-store.js').moneyMail(m);
const hasMoney = (s) => { try { return require('./golda-calls.js')._internal.hasMoney(s); } catch { return /[€$₪£]|\d\s*%/.test(String(s || '')); } };

/**
 * Everything the brief says, as plain data (tested).
 *   data  { players, deals, requirements, tasks, meetings, memories,
 *           contacts, clubs, interactions, projects,                 (records)
 *           mail: [mail_messages rows of the guests], media: { [playerId]: rows }, offers: [rows] }
 *   role  the reader's role: deal mail and offers need 'money'; any mail needs 'edit'.
 */
function meetingFacts(meeting, data, now = new Date(), { role = 'admin' } = {}) {
  const today = israelDate(now);
  const money = can(role, 'money');
  const mailOk = can(role, 'edit');
  const { players, clubs, contacts, guestsLeft } = subjectsOf(meeting, data);
  const ids = new Set(players.map((p) => p.id));
  const index = clubIndex(data.clubs);
  const clubIds = new Set(clubs.map((c) => c.id).filter(Boolean));
  const openDeal = (d) => !d.closedAt && !isClosedStage(d.stage);
  const dealLine = (d) => {
    const days = daysInStage(d, now);
    return { player: d.playerName || '', club: d.clubName || '', stage: DEAL_STAGE_LABELS[d.stage] || d.stage || '', stageCode: d.stage || '', days: days === null ? null : days };
  };
  const taskOf = (t) => ({ title: t.title || '', dueDate: t.dueDate || '', overdue: Boolean(t.dueDate && t.dueDate < today) });
  const openTasks = live(data.tasks).filter((t) => !t.done);
  const sameClub = (name, id, c) => (c.id && id && id === c.id) || norm(name) === norm(c.name) || (!!clubKey(name) && clubKey(name) === clubKey(c.name));

  const people = players.map((p) => ({
    id: p.id, name: playerName(p), age: ageOf(p.dob, today), woman: p.gender === 'Women', position: p.primaryPosition || '',
    club: p.currentClub || (p.contractStatus === 'Free' ? (p.gender === 'Women' ? 'שחקנית חופשייה' : 'שחקן חופשי') : ''),
    free: !p.currentClub && p.contractStatus === 'Free',
    dates: [dueLine('חוזה עד', p.contractEnd, today), dueLine('הסכם ייצוג עד', p.reprEnd, today),
      /^\d{4}/.test(String(p.passportExpiry || '')) && daysBetween(today, p.passportExpiry) <= 120 ? dueLine('דרכון עד', p.passportExpiry, today) : null].filter(Boolean),
    due: dueCodes(p, today),
    deals: live(data.deals).filter((d) => d.playerId === p.id && openDeal(d)).map(dealLine),
    tasks: openTasks.filter((t) => (t.linkedPlayers || []).includes(p.id)).map(taskOf).slice(0, 4),
  }));
  const clubFacts = clubs.map((c) => ({
    name: c.name,
    id: c.id || '',
    deals: live(data.deals).filter((d) => sameClub(d.clubName, d.clubId, c) && openDeal(d) && !ids.has(d.playerId)).map(dealLine).slice(0, 4),
    requirements: live(data.requirements).filter((r) => sameClub(r.clubName, r.clubId, c) && (r.status || 'open') === 'open').map((r) => r.requiredPosition || '').filter(Boolean).slice(0, 4),
  }));

  // The guests that are contacts: who they are, the last touch and the last mail.
  // Deal mail and offer mail (lib/mail-store.js moneyMail) only with 'money'.
  const mailRows = mailOk ? (data.mail || []).filter((m) => m && !m.hidden && (money || !moneyMail(m))) : [];
  const people2 = contacts.map(({ contact: c }) => {
    const touch = (Array.isArray(c.touches) ? c.touches : []).filter((t) => t && timeOf(t.at)).sort((a, b) => timeOf(b.at) - timeOf(a.at))[0];
    const mail = mailRows.filter((m) => (m.contactIds || []).includes(c.id)).sort((a, b) => timeOf(b.at) - timeOf(a.at))[0];
    const agency = isAgencyContact(c);
    const row = !agency && c.clubId && index.byId.get(c.clubId);
    return {
      id: c.id, name: c.contactName || '', role: c.contactRole || '', club: agency ? '' : ((row && row.name) || c.clubName || ''),
      ...(agency ? { agency: c.agencyName || '' } : {}),
      lastTouch: touch ? { channel: touch.channel || 'other', date: dayOf(touch.at), note: clip(touch.note, LIMIT.touchNote) } : null,
      lastMail: mail ? { date: dayOf(mail.at), direction: mail.direction === 'out' ? 'out' : 'in', subject: clip(mail.subject, LIMIT.subject) } : null,
    };
  });

  // The last talks about its players and clubs (call notes of wave 3, meeting notes, notes).
  const nameOfPlayer = (id) => { const p = live(data.players).find((x) => x.id === id); return p ? playerName(p) : ''; };
  const nameOfClub = (id) => { const c = index.byId.get(id); return c ? c.name || '' : ''; };
  const talks = live(data.interactions)
    .filter((i) => TALK_KINDS.includes(i.kind) && String(i.text || '').trim() && ((i.playerId && ids.has(i.playerId)) || (i.clubId && clubIds.has(i.clubId))))
    .filter((i) => money || !hasMoney(i.text))
    .sort((a, b) => timeOf(b.at) - timeOf(a.at)).slice(0, LIMIT.talks)
    .map((i) => ({ kind: i.kind, date: dayOf(i.at), player: i.playerId ? nameOfPlayer(i.playerId) : '', club: i.clubId ? nameOfClub(i.clubId) : '', text: clip(i.text, LIMIT.talk) }));

  // The active projects of its players, with the clubs that moved.
  const projects = live(data.projects).filter((p) => (p.status || 'active') === 'active' && p.playerId && ids.has(p.playerId)).slice(0, LIMIT.projects)
    .map((p) => ({ title: clip(p.title, 120), player: p.playerName || nameOfPlayer(p.playerId),
      clubs: (Array.isArray(p.clubs) ? p.clubs : []).filter((c) => c && PROJECT_CLUB_STATES.includes(c.status)).slice(0, LIMIT.projectClubs).map((c) => ({ name: c.name || '', status: c.status })) }));

  // In the media (lib/golda-media.js forPlayers) and the mail offers waiting (lib/golda-offers.js, money only).
  const mediaMap = data.media && typeof data.media === 'object' && !Array.isArray(data.media) ? data.media : {};
  const media = players.flatMap((p) => (Array.isArray(mediaMap[p.id]) ? mediaMap[p.id] : []).slice(0, LIMIT.mediaPerPlayer).map((r) => ({
    player: r.player || r.playerName || playerName(p), title: clip(r.title, 140), host: String(r.host || ''), url: String(r.url || ''),
    kind: r.kind || 'other', tone: r.tone || 'neutral', date: dayOf(r.date),
  }))).filter((r) => r.title && /^https?:\/\//.test(r.url)).slice(0, LIMIT.media);
  const offers = money ? (Array.isArray(data.offers) ? data.offers : []).slice(0, LIMIT.offers).map((o) => ({
    club: String(o.club || ''), players: (Array.isArray(o.players) ? o.players : []).slice(0, 4).map(String), subject: clip(o.subject, LIMIT.subject), date: dayOf(o.date),
  })) : [];

  // What was last agreed: the latest earlier meeting about the same people (or
  // with the same title) that has notes, and what Golda remembers about them.
  const sameTitle = norm(meeting.title);
  const before = live(data.meetings).filter((m) => m.id !== meeting.id && String(m.notes || '').trim()
    && (m.date < meeting.date || (m.date === meeting.date && String(m.time || '') < String(meeting.time || '')))
    && ((m.linkedPlayers || []).some((id) => ids.has(id)) || (sameTitle && norm(m.title) === sameTitle)))
    .sort((a, b) => `${b.date} ${b.time || ''}`.localeCompare(`${a.date} ${a.time || ''}`));
  const last = before[0] ? { date: before[0].date, title: before[0].title || '', notes: clip(before[0].notes, NOTE_MAX) } : null;
  const names = [...players.map((p) => norm(playerName(p))), ...clubs.map((c) => norm(c.name))].filter(Boolean);
  const memories = (data.memories || []).filter((m) => { const t = norm(`${m.about || ''} ${m.text || ''}`); return names.some((n) => t.includes(n)); })
    .slice(0, 3).map((m) => clip(m.text, 220));

  return {
    id: meeting.id || '', date: meeting.date || '',
    title: meeting.title || 'פגישה', time: meeting.time || '', endTime: meeting.endTime || '', location: meeting.location || '', meetUrl: meeting.meetUrl || '',
    guests: (Array.isArray(meeting.guests) ? meeting.guests : []).slice(0, 6), guestsLeft: guestsLeft.slice(0, 6), agenda: clip(meeting.notes, NOTE_MAX),
    inMinutes: meeting.inMinutes, movedFrom: meeting.movedFrom || '',
    contacts: people2, people, clubs: clubFacts, talks, projects, media, offers, last, memories,
    link: people.length === 1 ? `${APP}/players/${people[0].id}` : `${APP}/calendar`,
  };
}

// ── the automatic message (fixed Hebrew) ────────────────────────────────────

const ROLE_HE = { 'Sporting Director': 'מנהל מקצועי', 'Head Coach': 'מאמן ראשי', CEO: 'מנכ"ל', President: 'נשיא', Scout: 'סקאוט', Agent: 'סוכן', 'Agency Owner': 'בעלים של סוכנות', 'Technical Director': 'מנהל טכני' };
const TOUCH_HE = { whatsapp: 'וואטסאפ', call: 'שיחה', meeting: 'פגישה', email: 'מייל', other: 'קשר' };
const TALK_HE = { call: 'שיחה', meeting: 'פגישה', note: 'הערה' };
const STATE_HE = { contacted: 'פנינו', replied: 'ענו', interested: 'מעוניינים' };
// The sections a long brief loses first, in this order (WhatsApp takes one message of TEXT_MAX).
const CUT_ORDER = ['media', 'projects', 'memories', 'talks', 'last', 'clubs', 'offers', 'contacts'];

/** The brief's sections, each a list of lines; `omit` leaves sections out. */
function briefLines(first, f, omit = new Set()) {
  const inMin = Number(f.inMinutes);
  const when = !Number.isFinite(inMin) ? 'בקרוב' : inMin >= 50 ? 'בעוד כשעה' : `בעוד ${inMin} דקות`;
  const out = [`*${first}, פגישה ${when}* 🗓️`, `*${f.title}* · ${f.time}${f.endTime ? `–${f.endTime}` : ''}${f.location ? ` · ${f.location}` : ''}`];
  if (f.movedFrom) out.push(`(השעה זזה מ-${f.movedFrom})`);
  if (f.meetUrl) out.push(f.meetUrl);
  if (f.guests.length) out.push(`משתתפים: ${f.guests.join(', ')}`);
  if (f.agenda) out.push(`על הפרק: ${f.agenda}`);
  const contacts = omit.has('contacts') ? [] : (f.contacts || []);
  if (contacts.length) {
    out.push('', '*עם מי:*');
    for (const c of contacts) {
      out.push(`• ${c.name}${[ROLE_HE[c.role] || '', c.club || c.agency].filter(Boolean).map((x) => ` · ${x}`).join('')}`);
      if (c.lastTouch) out.push(`  קשר אחרון: ${TOUCH_HE[c.lastTouch.channel] || TOUCH_HE.other}, ${fmtDate(c.lastTouch.date)}${c.lastTouch.note ? ` (${c.lastTouch.note})` : ''}`);
      if (c.lastMail) out.push(`  מייל אחרון: ${fmtDate(c.lastMail.date)}, ${c.lastMail.direction === 'out' ? 'שלחנו' : 'קיבלנו'}${c.lastMail.subject ? ` "${c.lastMail.subject}"` : ''}`);
    }
  }

  for (const p of f.people) {
    out.push('', `*${p.name}*${[p.position, p.club, p.age !== null ? `${p.woman ? 'בת' : 'בן'} ${p.age}` : ''].filter(Boolean).map((x) => ` · ${x}`).join('')}`);
    for (const d of p.dates) out.push(`• ${d}`);
    for (const d of p.deals) out.push(`• עסקה פתוחה: ${d.club}, בשלב "${d.stage}"${d.days !== null ? ` כבר ${d.days} ימים` : ''}`);
    for (const t of p.tasks) out.push(`• משימה פתוחה: ${t.title}${t.dueDate ? ` (עד ${fmtDate(t.dueDate)})` : ''}${t.overdue ? ' ⚠️ באיחור' : ''}`);
    if (!p.dates.length && !p.deals.length && !p.tasks.length) out.push('• אין תאריכים קרובים, עסקאות או משימות פתוחות.');
  }
  if (!omit.has('clubs')) {
    for (const c of f.clubs) {
      if (!c.deals.length && !c.requirements.length) continue;
      out.push('', `*${c.name}*`);
      for (const d of c.deals) out.push(`• עסקה פתוחה: ${d.player}, בשלב "${d.stage}"${d.days !== null ? ` כבר ${d.days} ימים` : ''}`);
      if (c.requirements.length) out.push(`• דרישות פתוחות: ${c.requirements.join(', ')}`);
    }
  }
  const offers = omit.has('offers') ? [] : (f.offers || []);
  if (offers.length) {
    out.push('', '*הצעות ממייל שמחכות לך:*');
    for (const o of offers) out.push(`• ${[o.club, o.players.join(', '), o.subject ? `"${o.subject}"` : '', fmtDate(o.date)].filter(Boolean).join(' · ')}`);
  }
  const talks = omit.has('talks') ? [] : (f.talks || []);
  if (talks.length) {
    out.push('', '*שיחות אחרונות:*');
    for (const t of talks) out.push(`• ${fmtDate(t.date)} · ${TALK_HE[t.kind] || t.kind}${t.player || t.club ? ` · ${[t.player, t.club].filter(Boolean).join(', ')}` : ''}: ${t.text}`);
  }
  const last = omit.has('last') ? null : f.last;
  const memories = omit.has('memories') ? [] : f.memories;
  if (last || memories.length) {
    out.push('', '*מה סוכם לאחרונה:*');
    if (last) out.push(`• בפגישה הקודמת (${fmtDate(last.date)}${last.title ? `, ${last.title}` : ''}): ${last.notes}`);
    for (const m of memories) out.push(`• מהזיכרון שלי: ${m}`);
  }
  const projects = omit.has('projects') ? [] : (f.projects || []);
  if (projects.length) {
    out.push('', '*פרויקט:*');
    for (const p of projects) out.push(`• ${p.title}${p.clubs.length ? `: ${p.clubs.map((c) => `${c.name} (${STATE_HE[c.status] || c.status})`).join(', ')}` : ''}`);
  }
  const media = omit.has('media') ? [] : (f.media || []);
  if (media.length) {
    out.push('', '*בתקשורת:*');
    for (const m of media) out.push(`• ${m.player}: ${m.kind === 'rumour' ? 'שמועה: ' : ''}${m.title}${m.host ? ` (${m.host})` : ''} ${m.url}`);
  }
  if (!f.people.length && !f.clubs.some((c) => c.deals.length || c.requirements.length) && !(f.contacts || []).length && !f.last && !f.memories.length) {
    out.push('', 'לא מצאתי במערכת שחקן או מועדון שקשורים לפגישה הזאת. אם היא על שחקן, אפשר לקשר אותו לפגישה ואכין תדריך מלא.');
  }
  out.push('', f.link);
  return out;
}

/** The brief as WhatsApp text, cut to one message in whole sections (CUT_ORDER) when it is too long. */
function buildMeetingBrief(first, f, { max = TEXT_MAX } = {}) {
  const omit = new Set();
  let text = briefLines(first, f, omit).join('\n');
  for (const section of CUT_ORDER) {
    if (text.length <= max) break;
    omit.add(section);
    text = briefLines(first, f, omit).join('\n');
  }
  if (text.length > max) text = `${text.slice(0, max - f.link.length - 3)}…\n\n${f.link}`;
  return text;
}

/** The brief in one line, for the template outside WhatsApp's 24-hour window. */
function previewOf(f) {
  const who = (f.contacts || [])[0] ? ` עם ${f.contacts[0].name}` : (f.people[0] ? ` על ${f.people[0].name}` : '');
  return clip(`תדריך לפגישה "${f.title}" ב-${f.time}${who}`, 200);
}

const rowsOf = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

/** Today's and tomorrow's meetings (a meeting just after midnight is briefed the evening before). */
async function loadNear(db, now) {
  const today = israelDate(now);
  const snaps = await Promise.all([today, addDays(today, 1)].map((d) => db.collection('meetings').where('date', '==', d).get()));
  return live(snaps.flatMap(rowsOf));
}

async function loadSent(db) {
  const snap = await db.collection(META[0]).doc(META[1]).get();
  return snap.exists ? (snap.data().keys || {}) : {};
}

/** The cron's cheap check: is there a meeting to brief right now? */
async function dueNow(db, now = new Date()) {
  const near = await loadNear(db, now);
  if (!dueMeetings(near, {}, now).length) return [];
  return dueMeetings(near, await loadSent(db), now);
}

/** The records every brief reads. The wave 4 ones never break a brief: a failed read is an empty list. */
async function loadData(db, identity, { job = null } = {}) {
  const soft = (what, p) => p.catch((e) => { if (job) job.note(`meeting brief: ${what} failed (${errCode(e)})`); return []; });
  const [players, deals, requirements, tasks, meetings, memories, contacts, clubs, interactions, projects] = await Promise.all([
    db.collection('players').get().then(rowsOf), db.collection('deals').get().then(rowsOf), db.collection('club_requirements').get().then(rowsOf),
    db.collection('tasks').get().then(rowsOf), db.collection('meetings').get().then(rowsOf),
    db.collection('golda_memory').get().then(rowsOf).catch(() => []),
    soft('contacts', db.collection('contacts').get().then(rowsOf)), soft('clubs', db.collection('clubs').get().then(rowsOf)),
    soft('interactions', db.collection('interactions').get().then(rowsOf)),
    soft('projects', db.collection('golda_projects').where('status', '==', 'active').get().then(rowsOf)),
  ]);
  return { players, deals, requirements, tasks, meetings, contacts, clubs, interactions, projects, memories: visibleMemories(memories, { email: identity.email, phone: identity.phone }) };
}

/** The other packages this brief reads through their contracts (tests pass stubs). */
const libsOf = (libs = {}) => ({
  media: libs.media || require('./golda-media.js'),
  offers: libs.offers || require('./golda-offers.js'),
  mail: libs.mail || require('./mail-store.js'),
});

/**
 * The guests' mail, the players' media and the mail offers waiting, for one
 * meeting. Each is caught: a failure is an empty section and a job note with a code.
 */
async function loadExtras(db, meeting, data, role, { libs = {}, job = null, now = new Date() } = {}) {
  const L = libsOf(libs);
  const s = subjectsOf(meeting, data);
  const playerIds = s.players.map((p) => p.id);
  const clubIds = s.clubs.map((c) => c.id).filter(Boolean);
  const money = can(role, 'money');
  const caught = (what, fallback) => (e) => { if (job) job.note(`meeting brief: ${what} failed (${errCode(e)})`); return fallback; };
  const [mail, media, offers] = await Promise.all([
    can(role, 'edit') && s.contacts.length
      ? Promise.all(s.contacts.map(({ contact }) => L.mail.messagesFor(db, 'contact', contact.id, { money }))).then((l) => l.flat()).catch(caught('mail', []))
      : [],
    playerIds.length ? Promise.resolve().then(() => L.media.forPlayers(db, playerIds, { days: LIMIT.mediaDays, n: LIMIT.mediaPerPlayer, now })).catch(caught('media', {})) : {},
    money && (playerIds.length || clubIds.length) ? Promise.resolve().then(() => L.offers.waitingFor(db, { playerIds, clubIds, role, now })).catch(caught('offers', [])) : [],
  ]);
  return {
    mail: Array.isArray(mail) ? mail : [],
    media: media && typeof media === 'object' && !Array.isArray(media) ? media : {},
    offers: Array.isArray(offers) ? offers : [],
  };
}

/** The meeting's start in ms, from the minutes left (Israel's offsets are whole minutes). */
const startMs = (m, now) => Math.floor(now.getTime() / 60000) * 60000 + Number(m.inMinutes) * 60000;

/**
 * Sends the briefs that are due. Returns { sent, failed, meetings }; a brief
 * that failed is tried again at the next check, while its meeting is still ahead.
 *   send  tests inject the sender: (u, body, kind, buttons, ref, preview, { expiresAt }) → { state }
 *   libs  tests inject { media, offers, mail } (their stub contracts)
 */
async function runMeetingBriefs(db, now = new Date(), { send = null, job = { note: () => {} }, libs = {} } = {}) {
  const sentKeys = await loadSent(db);
  const due = dueMeetings(await loadNear(db, now), sentKeys, now);
  if (!due.length) return { sent: 0, meetings: [] };
  const users = rowsOf(await db.collection('app_users').get());
  const owner = ownerOf(whatsappRecipients(users));
  if (!owner) { job.note('meeting brief: the owner has no WhatsApp number on the Team screen'); return { sent: 0, meetings: [], note: 'no owner on WhatsApp' }; }

  const data = await loadData(db, owner, { job });
  const role = owner.role || 'admin';
  const first = (owner.name || '').split(' ')[0] || 'לו';
  const today = israelDate(now);
  const keys = Object.fromEntries(Object.entries(sentKeys).filter(([k]) => { const d = k.split('|')[1]; return /^\d{4}-\d{2}-\d{2}$/.test(d) && daysBetween(d, today) <= KEEP_KEYS_DAYS; }));
  const done = [];
  let failed = 0;
  for (const m of due) {
    try {
      const extras = await loadExtras(db, m, data, role, { libs, job, now });
      const facts = meetingFacts(m, { ...data, ...extras }, now, { role });
      await nudge(db, owner, { body: buildMeetingBrief(first, facts), kind: 'meeting', remember: true, expiresAt: startMs(m, now), preview: previewOf(facts) }, { now: now.getTime(), send, job });
      keys[m.key] = { at: now.getTime(), start: m.time };
      done.push(m.title || m.id);
      job.note(`meeting brief → ${owner.email}: ${m.title || m.id} (${m.time})${m.movedFrom ? ' (moved)' : ''}`);
    } catch (e) {
      failed++;
      job.note(`meeting brief failed (${m.title || m.id}): ${errCode(e)}`);
    }
  }
  // Each brief goes out once, whatever happens after: the keys are saved even when a later one failed.
  if (done.length) await db.collection(META[0]).doc(META[1]).set({ keys, updatedAt: now.getTime() });
  return { sent: done.length, failed, meetings: done };
}

// ── wave 4 (package B): the brief on request, as a module of lib/golda-work.js ──
// { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel) }, hidden while
// BRIEF_TOOL_READY is false (the registry is on, so the module hides its own tool):
// no definition, no permission, no implementation, no prompt line. The merge step flips it.
const BRIEF_TOOL_READY = true;
const BRIEF_DEFS = [
  { name: 'meeting_brief',
    description: "The brief for one meeting in the agency calendar, from the records (no web): who it is with (the guests that are contacts: role, club, last touch, last mail), the players (age, position, club, contract / representation / passport dates, open deals, open tasks), the clubs (open deals, open requirements), the last talks, what was agreed at the previous meeting, the player's project, media mentions, mail offers waiting. Pick the meeting by meetingId, by when (\"next\", \"today\", \"tomorrow\", \"YYYY-MM-DD\", \"YYYY-MM-DD HH:MM\" or \"HH:MM\" today) and/or by about (a person, player or club it is with). With none it takes the next meeting. Returns facts and codes: phrase them in the writer's language.",
    input_schema: { type: 'object', additionalProperties: false, properties: {
      meetingId: { type: 'string', description: 'The meeting id, when known.' },
      when: { type: 'string', description: 'next | today | tomorrow | YYYY-MM-DD | YYYY-MM-DD HH:MM | HH:MM (today), in Israel time.' },
      about: { type: 'string', description: 'Who or what the meeting is with: a contact, a player or a club, as the writer named it.' },
    } } },
];
const TOOL_DEFS = BRIEF_TOOL_READY ? BRIEF_DEFS : [];
const READ = BRIEF_TOOL_READY ? ['meeting_brief'] : [];
const ACTIONS = {};

/** The facts as the tool returns them: codes instead of the Hebrew of the automatic message. */
function toolView(f, role) {
  const money = can(role, 'money');
  const missing = [];
  if (!f.people.length) missing.push('no_player_linked');
  if (!can(role, 'edit')) missing.push('no_mail_for_this_role');
  else if (!money) missing.push('deal_mail_and_offers_admin_only');
  return {
    found: true,
    meeting: { id: f.id, title: f.title, date: f.date, time: f.time, endTime: f.endTime, location: f.location, meetUrl: f.meetUrl, agenda: f.agenda,
      guestsNotInCrm: f.guestsLeft, ...(Number.isFinite(Number(f.inMinutes)) ? { startsInMinutes: Number(f.inMinutes) } : {}) },
    contacts: f.contacts,
    players: f.people.map((p) => ({ id: p.id, name: p.name, age: p.age, position: p.position, club: p.free ? '' : p.club, free: p.free, due: p.due,
      deals: p.deals.map((d) => ({ club: d.club, stage: d.stageCode, days: d.days })), tasks: p.tasks })),
    clubs: f.clubs.filter((c) => c.deals.length || c.requirements.length).map((c) => ({ name: c.name, deals: c.deals.map((d) => ({ player: d.player, stage: d.stageCode, days: d.days })), requirements: c.requirements })),
    talks: f.talks, lastMeeting: f.last, memories: f.memories, projects: f.projects,
    media: f.media.map((m) => ({ ...m, rumour: m.kind === 'rumour' })),
    ...(money ? { offers: f.offers } : {}),
    missing, link: f.link,
    instruction: "Phrase this brief in the writer's language, short: the meeting line, who it is with, then what matters. Dates are YYYY-MM-DD (write them as dd/mm); 'days' is from today (negative = past). A media row with rumour true is a rumour: call it that. Never add facts that are not here. With 'no_player_linked', say no player is linked to the meeting and offer to link one.",
  };
}

/** Which meeting the writer means. → { meeting } | { several: [...] } | { none: code } */
async function pickMeeting(db, { meetingId, when, about }, data, now) {
  const today = israelDate(now);
  const nowMin = israelMinutes(now);
  if (meetingId) {
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(String(meetingId))) return { none: 'bad_meeting_id' };
    const s = await db.collection('meetings').doc(String(meetingId)).get();
    return s.exists && !(s.data() || {}).deletedAt ? { meeting: { id: s.id, ...s.data() } } : { none: 'meeting_not_found' };
  }
  const w = String(when || '').trim().toLowerCase();
  let date = null;
  let time = null;
  if (!w || w === 'next') date = null;
  else if (w === 'today') date = today;
  else if (w === 'tomorrow') date = addDays(today, 1);
  else {
    const m = /^(?:(\d{4}-\d{2}-\d{2}))?\s*(?:(\d{1,2}:\d{2}))?$/.exec(w);
    if (!m || (!m[1] && !m[2])) return { none: 'bad_when' };
    date = m[1] || today;
    time = m[2] ? minutesOf(m[2]) : null;
    if (m[2] && time === null) return { none: 'bad_when' };
  }
  const rows = date
    ? live(rowsOf(await db.collection('meetings').where('date', '==', date).get()))
    : live(rowsOf(await db.collection('meetings').where('date', '>=', today).get())).filter((m) => daysBetween(today, m.date) <= LIMIT.searchDays
      && (m.date > today || m.allDay || minutesOf(m.time) === null || minutesOf(m.time) >= nowMin - 60));
  // "about": the words of the meeting (title, notes, guests, linked players) or of its guests' contacts and clubs.
  const forms = new Set();
  if (about) {
    const n = norm(about);
    if (n.length >= 2) forms.add(n);
    const k = clubKey(about);
    for (const c of live(data.clubs)) {
      const all = [c.name, c.key, ...(Array.isArray(c.aliases) ? c.aliases : [])].filter(Boolean);
      if (k && all.some((x) => clubKey(x) === k)) for (const x of all) { const nx = norm(x); if (nx.length >= 3) forms.add(nx); }
    }
    if (!forms.size) return { none: 'bad_about' };
  }
  const words = (m) => {
    const s = subjectsOf(m, data);
    return ` ${norm([m.title, m.notes, ...(Array.isArray(m.guests) ? m.guests : []), ...s.players.map(playerName),
      ...s.contacts.map(({ contact }) => `${contact.contactName || ''} ${contact.clubName || ''} ${contact.agencyName || ''}`), ...s.clubs.map((c) => c.name)].join(' '))} `;
  };
  const hits = rows.filter((m) => !forms.size || [...forms].some((f) => words(m).includes(f)))
    .sort((a, b) => `${a.date} ${a.time || ''}`.localeCompare(`${b.date} ${b.time || ''}`));
  if (!hits.length) return { none: 'no_meeting_found' };
  if (time !== null) {
    const near = hits.filter((m) => minutesOf(m.time) !== null && Math.abs(minutesOf(m.time) - time) <= 60)
      .sort((a, b) => Math.abs(minutesOf(a.time) - time) - Math.abs(minutesOf(b.time) - time));
    return near.length ? { meeting: near[0] } : { none: 'no_meeting_found' };
  }
  // "next" or "the meeting with X": the first one; a whole day with several and no name: let the writer choose.
  if (!date || forms.size || hits.length === 1) return { meeting: hits[0] };
  return { several: hits.slice(0, LIMIT.several).map((m) => ({ id: m.id, date: m.date, time: m.allDay ? '' : m.time || '', title: m.title || '' })) };
}

/** The tool implementations ({} while hidden; tests call briefTools directly). */
function briefTools(ctx) {
  const { db, identity = {}, role } = ctx;
  return {
    meeting_brief: async ({ meetingId, when, about } = {}) => {
      if (!role || role === 'player' || identity.role === 'player' || !can(role, 'read')) throw new Error('the meeting brief is for the agency team only');
      // ctx.now (tests and the eval): a time, or a function giving one, as lib/golda-projects.js takes it.
      const now = ctx.now ? new Date(typeof ctx.now === 'function' ? ctx.now() : ctx.now) : new Date();
      const data = await loadData(db, identity);
      const pick = await pickMeeting(db, { meetingId, when, about }, data, now);
      if (pick.none) return { found: false, code: pick.none, note: 'No matching meeting in the agency calendar (searched today and the next 30 days, or the day asked). Ask which meeting, or offer to look at the calendar.' };
      if (pick.several) return { found: false, code: 'several', meetings: pick.several, note: 'Several meetings match: ask which one (list them by time and title), then call again with its meetingId.' };
      const m = pick.meeting;
      const today = israelDate(now);
      const start = minutesOf(m.time);
      const days = /^\d{4}-\d{2}-\d{2}$/.test(String(m.date || '')) ? daysBetween(today, m.date) : null;
      const inMinutes = !m.allDay && start !== null && days !== null && days >= 0 && days <= 1 ? days * 1440 + start - israelMinutes(now) : undefined;
      const meeting = { ...m, ...(inMinutes !== undefined && inMinutes >= 0 ? { inMinutes } : { inMinutes: undefined }) };
      const extras = await loadExtras(db, meeting, data, role, { libs: ctx.libs, now });
      return toolView(meetingFacts(meeting, { ...data, ...extras }, now, { role }), role);
    },
  };
}

/** The prompt lines of meeting_brief for this role. */
function briefSection(role) {
  if (!role || role === 'player') return '';
  return [
    '- Meetings: when the writer asks to prepare for a meeting ("prepare me for the meeting with X", "what do I need for tomorrow 10:00", "תכיני אותי לפגישה"), call meeting_brief (by meetingId, when or about) and give its facts in his language. Do not rebuild a brief from other tools. Several matches: ask which one. A brief with no player linked: say so and offer to link the player to the meeting.',
    can(role, 'money') ? '' : '- The brief this writer gets has no mail linked to deals and no mail offers: those are for an admin. Do not look for them elsewhere.',
  ].filter(Boolean).join('\n');
}

function tools(ctx) {
  return BRIEF_TOOL_READY ? briefTools(ctx) : {};
}
/** The prompt lines of this package ('' while hidden). */
function section(role, channel = 'whatsapp') {
  return BRIEF_TOOL_READY ? briefSection(role, channel) : '';
}

module.exports = {
  dueMeetings, subjectsOf, meetingFacts, buildMeetingBrief, dueNow, runMeetingBriefs, israelMinutes, FROM_MIN, TO_MIN,
  TOOL_DEFS, READ, ACTIONS, tools, section, BRIEF_TOOL_READY,
  matchGuests, previewOf, MOVE_MIN, TEXT_MAX,
  _internal: { BRIEF_DEFS, briefTools, briefSection, pickMeeting, toolView, loadData, loadExtras, briefedFor, startMs },
};
