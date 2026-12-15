// The brief before a meeting: which meetings are due, what the brief says,
// that it goes to the owner once per meeting, and that a failed one is tried again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeDb, stubFirestore, recorder, OWNER, MANAGER } = require('./fake-firestore.js');
stubFirestore();

const { dueMeetings, subjectsOf, meetingFacts, buildMeetingBrief, dueNow, runMeetingBriefs, israelMinutes, FROM_MIN, TO_MIN } = require('../golda-meeting-brief.js');

// Wednesday 25/11/2026, 10:00 in Israel (UTC+2)
const NOW = new Date('2026-11-25T08:00:00Z');
const TODAY = '2026-11-25';
const meeting = (id, time, extra = {}) => ({ id, title: `פגישה ${id}`, date: TODAY, time, ...extra });

test('a meeting is due when it starts in 10 to 70 minutes, once', () => {
  assert.equal(israelMinutes(NOW), 600);
  assert.deepEqual([FROM_MIN, TO_MIN], [10, 70]);
  const rows = [meeting('early', '10:09'), meeting('soon', '10:10'), meeting('hour', '11:00'), meeting('edge', '11:10'), meeting('later', '11:11'), meeting('past', '09:30'),
    meeting('allday', '11:00', { allDay: true }), meeting('untimed', ''), meeting('gone', '11:00', { deletedAt: 'x' }), meeting('tomorrow', '11:00', { date: '2026-11-26' }),
    meeting('nodate', '11:00', { date: '' })];
  const due = dueMeetings(rows, {}, NOW);
  assert.deepEqual(due.map((m) => [m.id, m.inMinutes]), [['soon', 10], ['hour', 60], ['edge', 70]]);
  assert.equal(due[1].key, 'hour|2026-11-25');
  // already briefed: not again, while a meeting moved to another day is a new one
  assert.deepEqual(dueMeetings(rows, { 'hour|2026-11-25': 1, 'edge|2026-11-24': 1 }, NOW).map((m) => m.id), ['soon', 'edge']);
});

test('a meeting just after midnight is briefed the evening before', () => {
  const night = new Date('2026-11-25T21:30:00Z');   // 23:30 in Israel
  const due = dueMeetings([meeting('m', '00:15', { date: '2026-11-26' }), meeting('n', '01:00', { date: '2026-11-26' })], {}, night);
  assert.deepEqual(due.map((m) => [m.id, m.inMinutes]), [['m', 45]]);
});

const DATA = {
  players: [
    { id: 'p1', fullName: 'Dana Cohen', gender: 'Women', dob: '2004-03-01', primaryPosition: 'ST', currentClub: 'Maccabi Haifa', contractEnd: '2026-12-10', reprEnd: '2027-06-30', passportExpiry: '2030-01-01' },
    { id: 'p2', fullName: 'Assaf Levi', gender: 'Men', dob: '2006-12-30', contractStatus: 'Free', passportExpiry: '2026-11-20' },
    { id: 'p3', fullName: 'Old Player', deletedAt: 'x' },
  ],
  deals: [
    { id: 'd1', playerId: 'p1', playerName: 'Dana Cohen', clubName: 'Hapoel Test', stage: 'Offered to Club', enteredStageAt: '2026-11-15T10:00:00Z' },
    { id: 'd2', playerId: 'p1', playerName: 'Dana Cohen', clubName: 'Closed FC', stage: 'Offered to Club', closedAt: '2026-11-01' },
    { id: 'd3', playerId: 'p9', playerName: 'Noa Bar', clubName: 'Hapoel Test', stage: 'Offered to Club', enteredStageAt: '2026-11-20T10:00:00Z' },
  ],
  requirements: [{ id: 'r1', clubName: 'Hapoel Test', requiredPosition: 'CB', status: 'open' }, { id: 'r2', clubName: 'Hapoel Test', requiredPosition: 'GK', status: 'closed' }],
  tasks: [
    { id: 't1', title: 'לשלוח חוזה לדנה', linkedPlayers: ['p1'], dueDate: '2026-11-20' },
    { id: 't2', title: 'נסגרה', linkedPlayers: ['p1'], done: true },
    { id: 't3', title: 'לא קשורה', linkedPlayers: ['p2'] },
  ],
  meetings: [
    { id: 'old', title: 'שיחה עם דנה', date: '2026-11-10', time: '12:00', linkedPlayers: ['p1'], notes: 'סוכם שנחכה להצעה של הפועל עד סוף החודש.' },
    { id: 'older', title: 'היכרות', date: '2026-10-01', time: '12:00', linkedPlayers: ['p1'], notes: 'פגישה ראשונה.' },
    { id: 'future', title: 'אחרי', date: '2026-12-01', time: '12:00', linkedPlayers: ['p1'], notes: 'עוד לא קרה.' },
  ],
  memories: [{ id: 'a', text: 'Dana Cohen מעדיפה לשחק בחו"ל' }, { id: 'b', text: 'משהו על מישהו אחר' }],
};

test('the brief is about the linked players, or the names in the title', () => {
  assert.deepEqual(subjectsOf({ title: 'פגישה', linkedPlayers: ['p1', 'p3', 'nope'] }, DATA).players.map((p) => p.id), ['p1']);
  const byName = subjectsOf({ title: 'שיחה: Assaf Levi + Hapoel Test', notes: '' }, DATA);
  assert.deepEqual([byName.players.map((p) => p.id), byName.clubs], [['p2'], [{ id: '', name: 'Hapoel Test' }]]);
  assert.deepEqual(subjectsOf({ title: 'ארוחת צהריים' }, DATA), { players: [], clubs: [], contacts: [], guestsLeft: [] });
});

test('the facts: who, the dates that matter, open deals and tasks, what was last agreed', () => {
  const m = { id: 'm1', title: 'פגישה עם דנה', date: TODAY, time: '11:00', endTime: '12:00', location: 'קפה', guests: ['Dana Cohen'], notes: 'חידוש חוזה', linkedPlayers: ['p1'], inMinutes: 60 };
  const f = meetingFacts(m, DATA, NOW);
  assert.equal(f.people.length, 1);
  const p = f.people[0];
  assert.deepEqual([p.name, p.age, p.woman, p.position, p.club], ['Dana Cohen', 22, true, 'ST', 'Maccabi Haifa']);
  assert.equal(p.dates.length, 2, 'a passport far from its end is not a line');
  assert.match(p.dates[0], /חוזה עד 10\/12\/2026 \(בעוד 15 ימים\) ⏳/);
  assert.deepEqual(p.deals.map((d) => [d.club, d.days]), [['Hapoel Test', 10]]);
  assert.deepEqual(p.tasks, [{ title: 'לשלוח חוזה לדנה', dueDate: '2026-11-20', overdue: true }]);
  assert.deepEqual([f.last.date, f.last.title], ['2026-11-10', 'שיחה עם דנה']);
  assert.deepEqual(f.memories, ['Dana Cohen מעדיפה לשחק בחו"ל']);
  assert.equal(f.link, 'https://goldas-crm.netlify.app/players/p1');

  const text = buildMeetingBrief('לו', f);
  assert.match(text, /^\*לו, פגישה בעוד כשעה\* 🗓️\n\*פגישה עם דנה\* · 11:00–12:00 · קפה/);
  assert.match(text, /משתתפים: Dana Cohen/);
  assert.match(text, /על הפרק: חידוש חוזה/);
  assert.match(text, /\*Dana Cohen\* · ST · Maccabi Haifa · בת 22/);
  assert.match(text, /• עסקה פתוחה: Hapoel Test, בשלב ".+" כבר 10 ימים/);
  assert.match(text, /• משימה פתוחה: לשלוח חוזה לדנה \(עד 20\/11\) ⚠️ באיחור/);
  assert.match(text, /\*מה סוכם לאחרונה:\*\n• בפגישה הקודמת \(10\/11, שיחה עם דנה\): סוכם שנחכה להצעה/);
  assert.match(text, /• מהזיכרון שלי: Dana Cohen מעדיפה/);
  assert.ok(!text.includes('Closed FC') && !text.includes('נסגרה') && !text.includes('עוד לא קרה'));
});

test('a club in the title brings its open deals and requirements; a passport that ran out is flagged', () => {
  const f = meetingFacts({ id: 'm2', title: 'Assaf Levi מול Hapoel Test', date: TODAY, time: '10:30', inMinutes: 30 }, DATA, NOW);
  assert.deepEqual(f.people[0].club, 'שחקן חופשי');
  assert.match(f.people[0].dates[0], /דרכון עד 20\/11\/2026 \(עבר לפני 5 ימים\) ⚠️/);
  const stage = f.clubs[0].deals[0].stage;
  assert.deepEqual(f.clubs, [{ name: 'Hapoel Test', id: '', deals: [{ player: 'Dana Cohen', club: 'Hapoel Test', stage, stageCode: 'Offered to Club', days: 10 }, { player: 'Noa Bar', club: 'Hapoel Test', stage, stageCode: 'Offered to Club', days: 5 }], requirements: ['CB'] }]);
  const text = buildMeetingBrief('לו', f);
  assert.match(text, /פגישה בעוד 30 דקות/);
  assert.match(text, /\*Hapoel Test\*\n• עסקה פתוחה: Dana Cohen/);
  assert.match(text, /• דרישות פתוחות: CB/);
  assert.match(text, /https:\/\/goldas-crm\.netlify\.app\/players\/p2$/);
});

test('a meeting about nobody the CRM knows still gets a short brief that says so', () => {
  const text = buildMeetingBrief('לו', meetingFacts({ id: 'm3', title: 'רואה חשבון', date: TODAY, time: '11:00', inMinutes: 55 }, DATA, NOW));
  assert.match(text, /לא מצאתי במערכת שחקן או מועדון שקשורים לפגישה הזאת/);
  assert.match(text, /\/calendar$/);
});

// ── the run ─────────────────────────────────────────────────────────────────
const byId = (rows) => Object.fromEntries(rows.map(({ id, ...r }) => [id, r]));
function seed(meetings, extra = {}) {
  return fakeDb({
    app_users: { lou: OWNER, dani: MANAGER },
    players: byId(DATA.players), deals: byId(DATA.deals), club_requirements: byId(DATA.requirements), tasks: byId(DATA.tasks),
    meetings: { ...byId(DATA.meetings), ...byId(meetings) }, golda_memory: { a: { text: 'Dana Cohen מעדיפה לשחק בחו"ל', shared: true }, mine: { text: 'Dana Cohen: פרטי של דני', owner: 'dani@x.com' } },
    ...extra,
  });
}
const DUE = { id: 'm1', title: 'פגישה עם דנה', date: TODAY, time: '11:00', linkedPlayers: ['p1'] };

test('the cron check is true only while a meeting waits for its brief', async () => {
  assert.deepEqual((await dueNow(seed([DUE]), NOW)).map((m) => m.id), ['m1']);
  assert.deepEqual(await dueNow(seed([{ ...DUE, time: '15:00' }]), NOW), []);
  assert.deepEqual(await dueNow(seed([DUE], { app_meta: { goldaMeetingBriefs: { keys: { 'm1|2026-11-25': 1 } } } }), NOW), []);
});

test('the brief goes to the owner only, once per meeting', async () => {
  const db = seed([DUE, { id: 'm4', title: 'רואה חשבון', date: TODAY, time: '10:40' }]);
  const { out, send } = recorder();
  const notes = [];
  const r = await runMeetingBriefs(db, NOW, { send, job: { note: (s) => notes.push(s) } });
  assert.deepEqual(r, { sent: 2, failed: 0, meetings: ['רואה חשבון', 'פגישה עם דנה'] });
  assert.deepEqual(out.map((m) => [m.to, m.kind, m.buttons]), [['lou.korek@gmail.com', 'meeting', []], ['lou.korek@gmail.com', 'meeting', []]]);
  assert.match(out[1].body, /\*Dana Cohen\*/);
  assert.match(out[1].body, /מהזיכרון שלי: Dana Cohen מעדיפה/);
  assert.ok(!out[1].body.includes('פרטי של דני'), "another person's private memory stays private");
  assert.deepEqual(Object.keys(db.read('app_meta', 'goldaMeetingBriefs').keys).sort(), ['m1|2026-11-25', 'm4|2026-11-25']);
  assert.equal(db.all('wa_sessions').length, 0, 'a brief is not a turn of the conversation');
  // ...but it is kept in the chat's history, so a follow-up question has it in front of her
  const history = db.read('wa_sessions/972500000001/threads', 'main').history;
  assert.deepEqual(history.map((h) => [h.role, h.proactive]), [['assistant', 'meeting'], ['assistant', 'meeting']]);
  assert.match(history[1].text, /\*Dana Cohen\*/);
  // the key keeps the start it was briefed for
  assert.deepEqual(db.read('app_meta', 'goldaMeetingBriefs').keys['m1|2026-11-25'], { at: NOW.getTime(), start: '11:00' });
  // ten minutes later: nothing again
  const again = await runMeetingBriefs(db, new Date(NOW.getTime() + 600000), { send, job: { note: () => {} } });
  assert.deepEqual([again.sent, out.length], [0, 2]);
});

test('a brief that failed is not marked, so the next check sends it; old keys are dropped', async () => {
  const db = seed([DUE], { app_meta: { goldaMeetingBriefs: { keys: { 'x|2026-11-01': 1, 'y|2026-11-24': 1 } } } });
  let fail = true;
  const sent = [];
  const send = async (u, body) => { if (fail) throw new Error('WhatsApp API 500'); sent.push(body); return { state: 'sent' }; };
  const notes = [];
  const first = await runMeetingBriefs(db, NOW, { send, job: { note: (s) => notes.push(s) } });
  assert.deepEqual([first.sent, first.failed], [0, 1]);
  assert.equal(notes[0], 'meeting brief failed (פגישה עם דנה): Error', 'a job note holds the error\'s code or name, never its text');
  assert.equal('m1|2026-11-25' in db.read('app_meta', 'goldaMeetingBriefs').keys, false);
  fail = false;
  const second = await runMeetingBriefs(db, new Date(NOW.getTime() + 600000), { send, job: { note: () => {} } });
  assert.equal(second.sent, 1);
  assert.match(sent[0], /פגישה בעוד 50 דקות|פגישה בעוד כשעה/);
  assert.deepEqual(Object.keys(db.read('app_meta', 'goldaMeetingBriefs').keys).sort(), ['m1|2026-11-25', 'y|2026-11-24']);
});

test('without the owner on WhatsApp nothing is sent, to anyone', async () => {
  const db = seed([DUE]);
  await db.collection('app_users').doc('lou').set({ ...OWNER, channels: [] });
  const { out, send } = recorder();
  const notes = [];
  const r = await runMeetingBriefs(db, NOW, { send, job: { note: (s) => notes.push(s) } });
  assert.equal(r.sent, 0);
  assert.equal(out.length, 0);
  assert.match(notes[0], /the owner has no WhatsApp number/);
});

// ── wave 4 (package B): guests as people, clubs by alias, talks, projects, media, offers, delivery, the tool ──
const brief = require('../golda-meeting-brief.js');
const { matchGuests, previewOf, MOVE_MIN, TEXT_MAX } = brief;
const { briefTools, briefSection, BRIEF_DEFS } = brief._internal;

const CONTACTS = {
  c1: { contactName: 'Nikos Papas', contactRole: 'Sporting Director', clubId: 'k1', clubName: 'Apollon Test', contactEmail: 'nikos@apollon.test',
    touches: [{ id: 't0', at: '2026-10-01T10:00:00Z', channel: 'email' }, { id: 't1', at: '2026-11-16T10:00:00Z', channel: 'call', note: 'ביקש וידאו של דנה' }] },
  c2: { contactName: 'Rina Shalev', contactRole: 'Head Coach', clubName: 'Hapoel Tel Aviv', contactEmail: 'rina@hapoel.test' },
  c3: { contactName: 'Avi Levi', contactRole: 'Agent' },
  c4: { contactName: 'Levi Avi', contactRole: 'Scout' },
  c5: { contactName: 'Moshe', contactRole: 'CEO' },
  gone: { contactName: 'Old Contact', contactEmail: 'old@x.test', deletedAt: 'x' },
};
const CLUBS = {
  k1: { name: 'Apollon Test', aliases: ['אפולון טסט'] },
  k2: { name: 'Hapoel Tel Aviv', aliases: ['הפועל ת"א'] },
};
const contactRows = Object.entries(CONTACTS).map(([id, c]) => ({ id, ...c }));
const clubRows = Object.entries(CLUBS).map(([id, c]) => ({ id, ...c }));

test('guests are matched to contacts by address or a full name of one contact only', () => {
  const r = matchGuests(['Someone <NIKOS@apollon.test>', 'shalev rina', 'Avi Levi', 'Moshe', 'old@x.test', 'stranger@else.test', ''], contactRows);
  assert.deepEqual(r.matched.map((m) => [m.guest, m.contact.id]), [['Someone <NIKOS@apollon.test>', 'c1'], ['shalev rina', 'c2']]);
  // two contacts with the same name, a one-word name, a deleted contact and an unknown address stay plain guests
  assert.deepEqual(r.left, ['Avi Levi', 'Moshe', 'old@x.test', 'stranger@else.test']);
  assert.deepEqual(matchGuests(['nikos@apollon.test', 'Nikos Papas'], contactRows).matched.length, 1, 'one contact is listed once');
});

test('clubs come from the clubs list by name or alias (clubKey) and from a matched guest', () => {
  const data = { ...DATA, clubs: clubRows, contacts: contactRows };
  const byAlias = subjectsOf({ title: 'פגישה עם הפועל תל-אביב', guests: [] }, data);
  assert.deepEqual(byAlias.clubs, [{ id: 'k2', name: 'Hapoel Tel Aviv' }]);
  const byHebrew = subjectsOf({ title: 'ארוחה', notes: 'עם אפולון טסט', guests: [] }, data);
  assert.deepEqual(byHebrew.clubs, [{ id: 'k1', name: 'Apollon Test' }]);
  const byGuest = subjectsOf({ title: 'קפה', guests: ['nikos@apollon.test', 'rina@hapoel.test'] }, data);
  assert.deepEqual(byGuest.clubs, [{ id: 'k1', name: 'Apollon Test' }, { id: 'k2', name: 'Hapoel Tel Aviv' }]);
  assert.deepEqual(byGuest.contacts.map((c) => c.contact.id), ['c1', 'c2']);
});

// The data a full brief reads: DATA plus contacts, clubs, talks, projects, mail.
const W4 = { id: 'm5', title: 'Apollon Test – Nikos', date: TODAY, time: '11:00', linkedPlayers: ['p1'], guests: ['Nikos Papas <nikos@apollon.test>', 'Moshe', 'Avi Levi'] };
const INTERACTIONS = {
  i1: { kind: 'call', playerId: 'p1', clubId: 'k1', text: 'סיכום שיחה: מחכים להצעה רשמית', at: '2026-11-22T10:00:00Z' },
  i2: { kind: 'note', clubId: 'k1', text: 'המועדון מחפש חלוצה', at: '2026-11-23T10:00:00Z' },
  i3: { kind: 'call', playerId: 'p1', text: 'ישנה', at: '2026-11-01T10:00:00Z' },
  i4: { kind: 'stage_change', playerId: 'p1', text: 'שלב', at: '2026-11-24T13:00:00Z' },
  i5: { kind: 'note', playerId: 'p1', text: 'העמלה תהיה 10%', at: '2026-11-24T12:00:00Z' },
  i6: { kind: 'call', playerId: 'p9', text: 'לא קשורה', at: '2026-11-24T12:30:00Z' },
};
const PROJECTS = {
  gp1: { kind: 'club_search', status: 'active', playerId: 'p1', playerName: 'Dana Cohen', title: 'חיפוש מועדון לדנה', owner: 'lou.korek@gmail.com',
    clubs: [{ name: 'Apollon Test', status: 'interested', source: 'crm' }, { name: 'X FC', status: 'candidate', source: 'web' }, { name: 'Y FC', status: 'contacted', source: 'crm' }] },
  gp2: { kind: 'club_search', status: 'done', playerId: 'p1', title: 'ישן', owner: 'lou.korek@gmail.com', clubs: [] },
};
const MAIL = {
  mm1: { gmailId: 'mm1', contactIds: ['c1'], clubIds: ['k1'], dealIds: ['d1'], at: Date.parse('2026-11-24T09:00:00Z'), direction: 'in', subject: 'Offer – D. Cohen', hidden: false },
  mm2: { gmailId: 'mm2', contactIds: ['c1'], clubIds: ['k1'], dealIds: [], at: Date.parse('2026-11-20T09:00:00Z'), direction: 'out', subject: 'Video of Dana', hidden: false },
  mm3: { gmailId: 'mm3', contactIds: ['c1'], dealIds: [], at: Date.parse('2026-11-25T07:00:00Z'), hidden: true },
};
const MEDIA_ROWS = [
  { playerId: 'p1', player: 'Dana Cohen', title: 'Dana Cohen scores twice', host: 'sport.test', url: 'https://sport.test/a', kind: 'match', tone: 'good', date: '2026-11-23' },
  { playerId: 'p1', player: 'Dana Cohen', title: 'Dana Cohen linked with a club in Cyprus', host: 'rumours.test', url: 'https://rumours.test/b', kind: 'rumour', tone: 'neutral', date: '2026-11-24' },
  { playerId: 'p1', player: 'Dana Cohen', title: 'third', host: 'x.test', url: 'https://x.test/c', kind: 'news', tone: 'neutral', date: '2026-11-20' },
];
const OFFER_ROWS = [{ id: 'mm1', club: 'Apollon Test', players: ['Dana Cohen'], subject: 'Offer – D. Cohen', date: '2026-11-24' }];
/** The two other packages' contracts, as stubs that record how they were asked. */
function stubLibs({ mediaFails = false, offersMustNotRun = false } = {}) {
  const calls = { media: [], offers: [] };
  return {
    calls,
    media: { forPlayers: async (db, ids, opts) => { calls.media.push([ids, opts]); if (mediaFails) { const e = new Error('search said something private'); e.code = 'E_MEDIA'; throw e; } return { p1: MEDIA_ROWS }; } },
    offers: { waitingFor: async (db, q) => { if (offersMustNotRun) assert.fail('offers are asked only for a reader with money'); calls.offers.push(q); return OFFER_ROWS; } },
  };
}
const seed4 = (meetings = [W4], extra = {}) => seed(meetings, { contacts: CONTACTS, clubs: CLUBS, interactions: INTERACTIONS, golda_projects: PROJECTS, mail_messages: MAIL, ...extra });
const fullData = (role) => ({
  ...DATA, contacts: contactRows, clubs: clubRows, interactions: Object.entries(INTERACTIONS).map(([id, i]) => ({ id, ...i })),
  projects: [{ id: 'gp1', ...PROJECTS.gp1 }], mail: Object.entries(MAIL).map(([id, m]) => ({ id, ...m })), media: { p1: MEDIA_ROWS }, offers: OFFER_ROWS, role,
});

test('the facts of wave 4: who the guests are, the last talks, the project, the media, the offers', () => {
  const f = meetingFacts({ ...W4, inMinutes: 60 }, fullData(), NOW, { role: 'admin' });
  assert.deepEqual(f.contacts, [{ id: 'c1', name: 'Nikos Papas', role: 'Sporting Director', club: 'Apollon Test',
    lastTouch: { channel: 'call', date: '2026-11-16', note: 'ביקש וידאו של דנה' }, lastMail: { date: '2026-11-24', direction: 'in', subject: 'Offer – D. Cohen' } }]);
  assert.deepEqual(f.guestsLeft, ['Moshe', 'Avi Levi']);
  assert.deepEqual(f.clubs.map((c) => [c.id, c.name]), [['k1', 'Apollon Test']]);
  assert.deepEqual(f.talks.map((t) => [t.kind, t.date, t.text]), [['note', '2026-11-24', 'העמלה תהיה 10%'], ['note', '2026-11-23', 'המועדון מחפש חלוצה']]);
  assert.deepEqual(f.projects, [{ title: 'חיפוש מועדון לדנה', player: 'Dana Cohen', clubs: [{ name: 'Apollon Test', status: 'interested' }, { name: 'Y FC', status: 'contacted' }] }]);
  assert.deepEqual(f.media.map((m) => [m.kind, m.url]), [['match', 'https://sport.test/a'], ['rumour', 'https://rumours.test/b']], 'two a player');
  assert.deepEqual(f.offers, [{ club: 'Apollon Test', players: ['Dana Cohen'], subject: 'Offer – D. Cohen', date: '2026-11-24' }]);

  const text = buildMeetingBrief('לו', f);
  assert.match(text, /\*עם מי:\*\n• Nikos Papas · מנהל מקצועי · Apollon Test\n {2}קשר אחרון: שיחה, 16\/11 \(ביקש וידאו של דנה\)\n {2}מייל אחרון: 24\/11, קיבלנו "Offer – D\. Cohen"/);
  assert.match(text, /\*הצעות ממייל שמחכות לך:\*\n• Apollon Test · Dana Cohen · "Offer – D\. Cohen" · 24\/11/);
  assert.match(text, /\*שיחות אחרונות:\*\n• 24\/11 · הערה · Dana Cohen: העמלה/);
  assert.match(text, /\*פרויקט:\*\n• חיפוש מועדון לדנה: Apollon Test \(מעוניינים\), Y FC \(פנינו\)/);
  assert.match(text, /\*בתקשורת:\*\n• Dana Cohen: Dana Cohen scores twice \(sport\.test\) https:\/\/sport\.test\/a\n• Dana Cohen: שמועה: Dana Cohen linked/);
  assert.ok(text.length <= TEXT_MAX);
  assert.equal(previewOf(f), 'תדריך לפגישה "Apollon Test – Nikos" ב-11:00 עם Nikos Papas');
});

test('money: a manager gets no deal mail, no offers and no talk that names money; a viewer gets no mail at all', () => {
  const m = meetingFacts({ ...W4, inMinutes: 60 }, fullData(), NOW, { role: 'manager' });
  assert.deepEqual(m.contacts[0].lastMail, { date: '2026-11-20', direction: 'out', subject: 'Video of Dana' });
  assert.deepEqual(m.offers, []);
  assert.deepEqual(m.talks.map((t) => t.text), ['המועדון מחפש חלוצה', 'סיכום שיחה: מחכים להצעה רשמית']);
  const mt = buildMeetingBrief('דני', m);
  assert.ok(!mt.includes('Offer – D. Cohen') && !mt.includes('הצעות ממייל') && !mt.includes('10%'));
  const v = meetingFacts({ ...W4, inMinutes: 60 }, fullData(), NOW, { role: 'viewer' });
  assert.equal(v.contacts[0].lastMail, null);
  assert.ok(v.contacts[0].lastTouch, 'the touch is not mail');
  assert.deepEqual(v.offers, []);
});

test('money: an offer mail not yet on a deal is no "last mail" for a manager (wave 4 review); the talks filter reads amounts in words', () => {
  // Nikos's newest mail is an offer the sync marked, with no deal yet: its subject names the amount.
  const offerMail = { id: 'mm4', gmailId: 'mm4', contactIds: ['c1'], clubIds: ['k1'], dealIds: [], at: Date.parse('2026-11-24T12:00:00Z'), direction: 'in', subject: 'Offer for Dana: 1.2 million', hidden: false,
    offer: { score: 5, hits: ['offer', 'amount'], playerIds: ['p1'], clubId: 'k1', contactIds: ['c1'], state: 'new' } };
  const talks = { i7: { kind: 'call', playerId: 'p1', clubId: 'k1', text: 'They talked about 300 אלף for her', at: '2026-11-24T14:00:00Z' } };
  const data = (role) => { const d = fullData(role); return { ...d, mail: [...d.mail, offerMail], interactions: [...d.interactions, ...Object.entries(talks).map(([id, i]) => ({ id, ...i }))] }; };
  const m = meetingFacts({ ...W4, inMinutes: 60 }, data('manager'), NOW, { role: 'manager' });
  assert.deepEqual(m.contacts[0].lastMail, { date: '2026-11-20', direction: 'out', subject: 'Video of Dana' }, 'the offer mail is skipped');
  assert.ok(!m.talks.some((t) => /300 אלף/.test(t.text)), 'a talk naming an amount in words is not for a manager');
  const mt = buildMeetingBrief('דני', m);
  assert.ok(!mt.includes('1.2 million') && !mt.includes('Offer for Dana') && !mt.includes('300 אלף'));
  const a = meetingFacts({ ...W4, inMinutes: 60 }, data('admin'), NOW, { role: 'admin' });
  assert.equal(a.contacts[0].lastMail.subject, 'Offer for Dana: 1.2 million', 'the admin sees it');
  assert.ok(a.talks.some((t) => /300 אלף/.test(t.text)));
});

test('the run reads the guests\' mail, the media and the offers through their contracts, and every section reaches the owner', async () => {
  const db = seed4();
  const libs = stubLibs();
  const { out, send } = recorder();
  const r = await runMeetingBriefs(db, NOW, { send, libs, job: { note: () => {} } });
  assert.equal(r.sent, 1);
  assert.deepEqual(libs.calls.media, [[['p1'], { days: 14, n: 2, now: NOW }]]);
  assert.deepEqual(libs.calls.offers, [{ playerIds: ['p1'], clubIds: ['k1'], role: 'admin', now: NOW }]);
  const body = out[0].body;
  for (const s of ['*עם מי:*', 'מייל אחרון: 24/11, קיבלנו "Offer – D. Cohen"', '*הצעות ממייל שמחכות לך:*', '*שיחות אחרונות:*', '*פרויקט:*', '*בתקשורת:*', 'שמועה: ']) assert.ok(body.includes(s), s);
  assert.ok(!body.includes('ישן'), 'a project that is done is not listed');
});

test('a section that fails to load is left out with a code in the job notes; the brief still goes', async () => {
  const db = seed4();
  const libs = stubLibs({ mediaFails: true });
  const { out, send } = recorder();
  const notes = [];
  const r = await runMeetingBriefs(db, NOW, { send, libs: { ...libs, offers: { waitingFor: async () => { throw new TypeError('x'); } } }, job: { note: (s) => notes.push(s) } });
  assert.equal(r.sent, 1);
  assert.ok(!out[0].body.includes('*בתקשורת:*') && !out[0].body.includes('הצעות ממייל'));
  assert.ok(notes.includes('meeting brief: media failed (E_MEDIA)') && notes.includes('meeting brief: offers failed (TypeError)'));
  assert.ok(!notes.join(' ').includes('private'), 'never an error\'s text');
});

test('the brief expires at the meeting\'s start, carries a one-line preview and is kept in the chat', async () => {
  const outbox = require('../wa-outbox.js');
  const orig = outbox.deliver;
  const got = [];
  outbox.deliver = async (db, msg) => { got.push(msg); return { state: 'queued' }; };
  try {
    const db = seed4();
    const notes = [];
    await runMeetingBriefs(db, NOW, { libs: stubLibs(), job: { note: (s) => notes.push(s) } });
    assert.equal(got.length, 1);
    assert.equal(got[0].expiresAt, Date.parse('2026-11-25T09:00:00Z'), '11:00 in Israel');
    assert.equal(got[0].preview, 'תדריך לפגישה "Apollon Test – Nikos" ב-11:00 עם Nikos Papas');
    assert.equal(got[0].to, '972500000001');
    assert.ok(notes.includes('meeting: window closed, queued'));
    assert.match(db.read('wa_sessions/972500000001/threads', 'main').history[0].text, /\*עם מי:\*/);
  } finally { outbox.deliver = orig; }
  // an injected sender gets the preview and the expiry too (lib/golda-nudge.js passes { expiresAt })
  const seen = [];
  await runMeetingBriefs(seed4(), NOW, { libs: stubLibs(), send: async (u, body, kind, buttons, ref, preview, opts = {}) => { seen.push([preview, opts.expiresAt]); return { state: 'sent' }; }, job: { note() {} } });
  assert.deepEqual(seen, [['תדריך לפגישה "Apollon Test – Nikos" ב-11:00 עם Nikos Papas', Date.parse('2026-11-25T09:00:00Z')]]);
});

test('a meeting moved 30 minutes or more the same day is briefed again; 10 minutes is not; old numeric keys still count', async () => {
  assert.equal(MOVE_MIN, 30);
  const at = (time) => [meeting('mv', time)];
  const key = { 'mv|2026-11-25': { at: 1, start: '10:30' } };
  assert.deepEqual(dueMeetings(at('10:40'), key, NOW), [], 'moved by 10 minutes');
  const moved = dueMeetings(at('11:00'), key, NOW);
  assert.deepEqual(moved.map((m) => [m.id, m.movedFrom]), [['mv', '10:30']]);
  assert.deepEqual(dueMeetings(at('11:00'), { 'mv|2026-11-25': 1700000000000 }, NOW), [], 'a key from before wave 4');
  assert.deepEqual(dueMeetings(at('10:30'), { 'mv|2026-11-25': { at: 1 } }, NOW), [], 'a key with no start counts as briefed');

  const db = seed([{ ...DUE, time: '10:30' }]);
  const { out, send } = recorder();
  await runMeetingBriefs(db, NOW, { send, libs: stubLibs(), job: { note() {} } });
  await db.collection('meetings').doc('m1').set({ ...DUE, time: '11:10' });
  const later = new Date(NOW.getTime() + 10 * 60000);
  const notes = [];
  const r = await runMeetingBriefs(db, later, { send, libs: stubLibs(), job: { note: (s) => notes.push(s) } });
  assert.deepEqual([r.sent, out.length], [1, 2]);
  assert.match(out[1].body, /\(השעה זזה מ-10:30\)/);
  assert.match(notes.join('\n'), /\(moved\)/);
  assert.deepEqual(db.read('app_meta', 'goldaMeetingBriefs').keys['m1|2026-11-25'], { at: later.getTime(), start: '11:10' });
});

test('a long brief is cut to one WhatsApp message in whole sections, media first, then projects, then memories', () => {
  const f = meetingFacts({ ...W4, inMinutes: 60 }, fullData(), NOW, { role: 'admin' });
  const full = buildMeetingBrief('לו', f);
  const noMedia = buildMeetingBrief('לו', f, { max: full.length - 1 });
  assert.ok(!noMedia.includes('*בתקשורת:*') && noMedia.includes('*פרויקט:*') && noMedia.includes('מהזיכרון שלי'));
  const noProjects = buildMeetingBrief('לו', f, { max: noMedia.length - 1 });
  assert.ok(!noProjects.includes('*פרויקט:*') && noProjects.includes('מהזיכרון שלי'));
  const noMemories = buildMeetingBrief('לו', f, { max: noProjects.length - 1 });
  assert.ok(!noMemories.includes('מהזיכרון שלי') && noMemories.includes('*שיחות אחרונות:*') && noMemories.includes('*Dana Cohen*'));
  // at the real limit: many long mentions go, the rest stays whole
  const big = { ...f, media: Array.from({ length: 40 }, (_, i) => ({ player: 'Dana Cohen', title: `${'x'.repeat(150)} ${i}`, host: 'h.test', url: `https://h.test/${i}`, kind: 'news' })) };
  const cut = buildMeetingBrief('לו', big);
  assert.ok(cut.length <= TEXT_MAX && !cut.includes('*בתקשורת:*') && cut.includes('*פרויקט:*') && cut.endsWith(f.link));
});

// ── the tool ──
const ADMIN_ID = { email: 'lou.korek@gmail.com', name: 'לו קורק', role: 'admin', phone: '972500000001' };
const toolFor = (db, role, libs = stubLibs()) => briefTools({ db, identity: { ...ADMIN_ID, role }, role, now: NOW.getTime(), libs }).meeting_brief;
const OTHERS = [
  { id: 'm6', title: 'אימון פתוח', date: TODAY, time: '15:00' },
  { id: 'm7', title: 'שיחה עם רינה', date: '2026-11-26', time: '10:00', guests: ['rina@hapoel.test'] },
  { id: 'm8', title: 'עבר', date: TODAY, time: '07:00' },
];

test('meeting_brief: by id, by time, by name (alias or contact), and the next one', async () => {
  const db = seed4([W4, ...OTHERS]);
  const byId = await toolFor(db, 'admin')({ meetingId: 'm5' });
  assert.equal(byId.found, true);
  assert.deepEqual([byId.meeting.id, byId.meeting.time, byId.meeting.startsInMinutes], ['m5', '11:00', 60]);
  assert.deepEqual(byId.contacts.map((c) => [c.name, c.role, c.lastTouch.channel, c.lastMail.subject]), [['Nikos Papas', 'Sporting Director', 'call', 'Offer – D. Cohen']]);
  assert.deepEqual(byId.players[0].deals, [{ club: 'Hapoel Test', stage: 'Offered to Club', days: 10 }], 'a stage is a code, not Hebrew');
  assert.deepEqual(byId.players[0].due.map((d) => [d.what, d.days]), [['contract', 15], ['representation', 217]]);
  assert.equal(byId.offers.length, 1);
  assert.equal(byId.media[1].rumour, true);
  assert.deepEqual(byId.missing, []);
  assert.deepEqual(byId.meeting.guestsNotInCrm, ['Moshe', 'Avi Levi']);

  assert.equal((await toolFor(db, 'admin')({ when: '11:00' })).meeting.id, 'm5');
  assert.equal((await toolFor(db, 'admin')({ when: '2026-11-26 10:00' })).meeting.id, 'm7');
  assert.equal((await toolFor(db, 'admin')({ when: 'tomorrow' })).meeting.id, 'm7');
  assert.equal((await toolFor(db, 'admin')({ about: 'אפולון טסט' })).meeting.id, 'm5', 'a club by its alias');
  assert.equal((await toolFor(db, 'admin')({ about: 'Nikos' })).meeting.id, 'm5', 'a guest by his contact name');
  const rina = await toolFor(db, 'admin')({ about: 'Rina Shalev' });
  assert.deepEqual([rina.meeting.id, rina.missing], ['m7', ['no_player_linked']]);
  assert.equal((await toolFor(db, 'admin')({})).meeting.id, 'm5', 'the next one; a meeting that ended hours ago is not next');
});

test('meeting_brief: several on the day asks which; nothing found and bad input are codes', async () => {
  const db = seed4([W4, ...OTHERS]);
  const several = await toolFor(db, 'admin')({ when: 'today' });
  assert.deepEqual([several.found, several.code, several.meetings.map((m) => m.id)], [false, 'several', ['m8', 'm5', 'm6']]);
  assert.deepEqual(await toolFor(db, 'admin')({ about: 'nobody here' }).then((r) => [r.found, r.code]), [false, 'no_meeting_found']);
  assert.deepEqual(await toolFor(db, 'admin')({ when: 'someday' }).then((r) => r.code), 'bad_when');
  assert.deepEqual(await toolFor(db, 'admin')({ meetingId: '../x' }).then((r) => r.code), 'bad_meeting_id');
  assert.deepEqual(await toolFor(db, 'admin')({ meetingId: 'nope' }).then((r) => r.code), 'meeting_not_found');
  await assert.rejects(briefTools({ db, identity: { role: 'player' }, role: 'player', libs: stubLibs() }).meeting_brief({ meetingId: 'm5' }), /agency team only/);
});

test('meeting_brief: a manager gets no deal mail and no offers; a viewer gets no mail at all', async () => {
  const db = seed4([W4]);
  const manager = await toolFor(db, 'manager', stubLibs({ offersMustNotRun: true }))({ meetingId: 'm5' });
  assert.equal(manager.contacts[0].lastMail.subject, 'Video of Dana');
  assert.equal('offers' in manager, false);
  assert.ok(!JSON.stringify(manager).includes('Offer – D. Cohen') && !JSON.stringify(manager).includes('10%'));
  assert.deepEqual(manager.missing, ['deal_mail_and_offers_admin_only']);
  const viewer = await toolFor(db, 'viewer', stubLibs({ offersMustNotRun: true }))({ meetingId: 'm5' });
  assert.equal(viewer.contacts[0].lastMail, null);
  assert.equal('offers' in viewer, false);
  assert.deepEqual(viewer.missing, ['no_mail_for_this_role']);
});

test('the tool is switched on (BRIEF_TOOL_READY) and well formed', () => {
  assert.equal(brief.BRIEF_TOOL_READY, true);
  assert.deepEqual([brief.TOOL_DEFS, brief.READ, brief.ACTIONS], [BRIEF_DEFS, ['meeting_brief'], {}]);
  assert.deepEqual(Object.keys(brief.tools({ db: fakeDb(), role: 'admin', identity: ADMIN_ID })), ['meeting_brief']);
  assert.equal(brief.section('admin'), briefSection('admin'));
  assert.equal(brief.section('manager'), briefSection('manager'));
  assert.equal(brief.section('player'), '');
  assert.deepEqual(BRIEF_DEFS.map((t) => [t.name, t.input_schema.type, Object.keys(t.input_schema.properties)]), [['meeting_brief', 'object', ['meetingId', 'when', 'about']]]);
  assert.match(briefSection('admin'), /meeting_brief/);
  assert.ok(!/admin/.test(briefSection('admin')), 'an admin gets no money caveat');
  assert.match(briefSection('manager'), /no mail linked to deals and no mail offers/);
  assert.equal(briefSection('player'), '');
});
