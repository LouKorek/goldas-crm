import { describe, it, expect } from 'vitest';
import {
  projectProgress, reportLines, projectHash, projectSnapshot, toMs, FOLLOW_LIMITS,
  reportFacts, factText, factLang, quietText, type ProjectFact,
  type ProjectRec, type ContactRec, type TaskRec, type DealRec,
} from '../engines/projectProgress';
import { PROJECT_LIMITS, EXTEND_DAYS, stagePassedByClubs, applyUpdate } from '../engines/projects';
import { type Project } from '../schemas';

// Invented people and clubs only. 10:00 in Israel on 2 Dec 2026.
const NOW = new Date('2026-12-02T08:00:00Z');
const TODAY = '2026-12-02';
const DAY = 86400000;
const HOUR = 3600000;
// Day counts the cases use, by name (the engine's own numbers come from FOLLOW_LIMITS).
const FOLLOW = FOLLOW_LIMITS.followAfterDays;          // 4
const WEEK = FOLLOW_LIMITS.quietNoteDays;               // 7
const LIFE = FOLLOW_LIMITS.lifetimeDays;                // 45
const CAP = FOLLOW_LIMITS.followTasksPerDay;            // 3
const EXTEND = FOLLOW_LIMITS.extendDays;                // 30
const OPENED = 12;                                      // the fixture project opened 12 days ago
const D = { two: 2, three: 3, five: 5, six: 6, eight: 8, nine: 9, ten: 10, thirty: 30 } as const;
const LINES_MAX = 8;
const LINE_MAX = 200;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

const project = (over: Partial<ProjectRec> = {}): ProjectRec => ({
  id: 'prj1', kind: 'club_search', title: 'Dani Testman: a club in Cyprus', owner: 'writer@example.test', status: 'active',
  playerId: 'p1', playerName: 'Dani Testman', target: { country: 'Cyprus', league: '', notes: '' },
  stages: [
    { key: 'clubs', title: 'Suitable clubs', status: 'doing', doneAt: null },
    { key: 'contacts', title: 'Contacts', status: 'todo', doneAt: null },
    { key: 'outreach', title: 'Outreach drafts', status: 'todo', doneAt: null },
    { key: 'followup', title: 'Follow-up', status: 'todo', doneAt: null },
  ],
  clubs: [
    { name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'candidate', contactId: '', lastTouchAt: null, taskId: '' },
    { name: 'Omonia Exempla', clubId: 'c-omo', source: 'crm', status: 'candidate', contactId: '', lastTouchAt: null, taskId: '' },
    { name: 'Anorthosis Fictiva', clubId: '', source: 'web', sourceUrl: 'https://example.test/a', status: 'candidate', contactId: '', lastTouchAt: null, taskId: '' },
  ],
  log: [],
  budget: { modelCalls: 0, usd: 0, webPasses: 0 }, web: { state: 'none', attempts: 0 },
  reported: null, createdAt: daysAgo(OPENED), expiresAt: new Date(NOW.getTime() + (LIFE - OPENED) * DAY).toISOString(), deletedAt: null,
  ...over,
});
const contact = (id: string, over: Partial<ContactRec> = {}): ContactRec => ({ id, contactName: `Contact ${id}`, clubName: '', clubId: '', touches: [], ...over });
const touch = (at: string, playerId = 'p1', channel = 'whatsapp') => ({ id: `t-${at}`, at, channel, playerId, by: 'writer@example.test', note: '' });
const club = (p: ProjectRec, name: string) => (p.clubs || []).find((c) => c.name === name)!;

describe('projectProgress: the clubs', () => {
  it('a contact at the club (by clubId) → contact_found, contactId kept', () => {
    const r = projectProgress(project(), { contacts: [contact('k1', { clubId: 'c-apo' })] }, NOW);
    expect(club(r.next, 'Apollon Testa')).toMatchObject({ status: 'contact_found', contactId: 'k1' });
    expect(r.changes).toContainEqual({ type: 'club', club: 'Apollon Testa', from: 'candidate', to: 'contact_found', why: 'contact' });
    expect(club(r.next, 'Omonia Exempla').status).toBe('candidate');
  });

  it('matches a web club by its name (clubKey), not only by id', () => {
    const r = projectProgress(project(), { contacts: [contact('k2', { clubName: 'Anorthosis Fictiva F.C.' })] }, NOW);
    expect(club(r.next, 'Anorthosis Fictiva')).toMatchObject({ status: 'contact_found', contactId: 'k2' });
  });

  it('a touch for this player after the project opened → contacted, with lastTouchAt', () => {
    const at = daysAgo(D.two);
    const r = projectProgress(project(), { contacts: [contact('k1', { clubId: 'c-apo', touches: [touch(at)] })] }, NOW);
    expect(club(r.next, 'Apollon Testa')).toMatchObject({ status: 'contacted', lastTouchAt: at, contactId: 'k1' });
    expect(r.changes).toContainEqual({ type: 'touch', club: 'Apollon Testa', at, channel: 'whatsapp' });
    expect(r.changes).toContainEqual(expect.objectContaining({ type: 'club', club: 'Apollon Testa', from: 'candidate', to: 'contacted', why: 'touch' }));
  });

  it('a touch before the project opened, or about another player, does not count', () => {
    const r = projectProgress(project(), { contacts: [contact('k1', { clubId: 'c-apo', touches: [touch(daysAgo(D.thirty)), touch(daysAgo(1), 'p-other')] })] }, NOW);
    expect(club(r.next, 'Apollon Testa').status).toBe('contact_found');
    expect(r.changes.some((c) => c.type === 'touch')).toBe(false);
  });

  it('a live deal for the player and the club → interested; "Not Relevant" and "Not Contacted" deals do not', () => {
    const deals: DealRec[] = [
      { id: 'd1', playerId: 'p1', clubId: 'c-omo', clubName: 'Omonia Exempla', stage: 'Initial Talks' },
      { id: 'd2', playerId: 'p1', clubName: 'Apollon Testa', stage: 'Not Relevant' },
      { id: 'd3', playerId: 'p1', clubName: 'Anorthosis Fictiva', stage: 'Not Contacted' },
      { id: 'd4', playerId: 'p1', clubName: 'Anorthosis Fictiva', stage: 'Negotiation', deletedAt: daysAgo(1) },
    ];
    const r = projectProgress(project(), { deals }, NOW);
    expect(club(r.next, 'Omonia Exempla').status).toBe('interested');
    expect(club(r.next, 'Apollon Testa').status).toBe('candidate');
    expect(club(r.next, 'Anorthosis Fictiva').status).toBe('candidate');
  });

  it('never moves a club back, and never touches a declined or dropped club', () => {
    const p = project({ clubs: [
      { name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'interested', contactId: 'k1', lastTouchAt: null, taskId: '' },
      { name: 'Omonia Exempla', clubId: 'c-omo', source: 'crm', status: 'declined', contactId: '', lastTouchAt: null, taskId: '' },
    ] });
    const r = projectProgress(p, { contacts: [contact('k1', { clubId: 'c-apo', touches: [touch(daysAgo(1))] }), contact('k3', { clubId: 'c-omo', touches: [touch(daysAgo(1))] })] }, NOW);
    expect(club(r.next, 'Apollon Testa').status).toBe('interested');
    expect(club(r.next, 'Omonia Exempla')).toMatchObject({ status: 'declined', contactId: '' });
    expect(r.changes.some((c) => c.type === 'club')).toBe(false);
  });

  it("the club's task done: taskId cleared, the step reported", () => {
    const p = project({ clubs: [{ name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'contacted', contactId: 'k1', lastTouchAt: daysAgo(D.six), taskId: 'tk1' }] });
    const tasks: TaskRec[] = [{ id: 'tk1', projectId: 'prj1', projectClub: 'Apollon Testa', done: true, doneAt: daysAgo(1) }];
    const r = projectProgress(p, { tasks }, NOW);
    expect(club(r.next, 'Apollon Testa')).toMatchObject({ taskId: '', lastTaskDoneAt: daysAgo(1) });
    expect(r.changes).toContainEqual({ type: 'task_done', club: 'Apollon Testa', taskId: 'tk1' });
    expect(r.followUps).toEqual([]);   // done yesterday: the clock starts again
  });

  it('does not change its input', () => {
    const p = project();
    const before = JSON.stringify(p);
    projectProgress(p, { contacts: [contact('k1', { clubId: 'c-apo', touches: [touch(daysAgo(5))] })] }, NOW);
    expect(JSON.stringify(p)).toBe(before);
  });
});

describe('projectProgress: the stages', () => {
  it('club search: clubs done, then contacts done once every live club has a contact; the next stage is doing', () => {
    const p = project({ clubs: [
      { name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'candidate' },
      { name: 'Omonia Exempla', clubId: 'c-omo', source: 'crm', status: 'dropped' },
    ] });
    const r = projectProgress(p, { contacts: [contact('k1', { clubId: 'c-apo' })] }, NOW);
    expect(r.next.stages!.map((s) => s.status)).toEqual(['done', 'done', 'doing', 'todo']);
    expect(r.changes.filter((c) => c.type === 'stage').map((c) => c.type === 'stage' && `${c.key}:${c.to}`)).toEqual(['clubs:done', 'contacts:done', 'outreach:doing']);
  });

  it('the clubs stage waits while a web pass for clubs is queued or running', () => {
    const r = projectProgress(project({ web: { state: 'queued', attempts: 0 } }), {}, NOW);
    expect(r.next.stages![0].status).toBe('doing');
  });

  it('the follow-up stage is done once every club still on the list answered (declined counts), as the writer\'s own update does', () => {
    const p = project({ stages: [
      { key: 'clubs', title: 'Suitable clubs', status: 'done', doneAt: daysAgo(D.ten) },
      { key: 'contacts', title: 'Contacts', status: 'done', doneAt: daysAgo(D.ten) },
      { key: 'outreach', title: 'Outreach drafts', status: 'done', doneAt: daysAgo(D.five) },
      { key: 'followup', title: 'Follow-up', status: 'doing', doneAt: null },
    ], clubs: [
      { name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'declined', contactId: 'k1' },
      { name: 'Omonia Exempla', clubId: 'c-omo', source: 'crm', status: 'replied', contactId: 'k2' },
      { name: 'Anorthosis Fictiva', clubId: '', source: 'web', status: 'dropped' },
    ] });
    const r = projectProgress(p, {}, NOW);
    expect(r.next.stages!.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done']);
    expect(r.changes).toContainEqual({ type: 'stage', key: 'followup', title: 'Follow-up', from: 'doing', to: 'done' });
    // The writer's path (applyUpdate) agrees on the same clubs.
    expect(stagePassedByClubs('followup', p.clubs)).toBe(true);
    // One club still waiting for an answer keeps the follow-up open.
    const waiting = project({ ...p, clubs: [...p.clubs!.slice(0, 2), { name: 'Pafos Imaginary', source: 'crm', status: 'contacted', contactId: 'k3', lastTouchAt: daysAgo(1) }] });
    expect(projectProgress(waiting, {}, NOW).next.stages![3].status).toBe('doing');
    // Every club declined: every stage is passed, as in applyUpdate.
    const allNo = project({ clubs: [{ name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'declined' }] });
    expect(projectProgress(allNo, {}, NOW).next.stages!.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done']);
  });

  it('a project task with a stageKey done → that stage done (custom project)', () => {
    const p = project({ kind: 'custom', clubs: [], stages: [
      { key: 's1', title: 'Collect videos', status: 'doing', doneAt: null },
      { key: 's2', title: 'Send to scouts', status: 'todo', doneAt: null },
    ] });
    const tasks: TaskRec[] = [{ id: 'ts1', projectId: 'prj1', stageKey: 's1', done: true, doneAt: daysAgo(1) }, { id: 'ts2', projectId: 'other', stageKey: 's2', done: true }];
    const r = projectProgress(p, { tasks }, NOW);
    expect(r.next.stages).toMatchObject([{ key: 's1', status: 'done', doneAt: daysAgo(1) }, { key: 's2', status: 'doing' }]);
  });
});

describe('projectProgress: follow-ups', () => {
  const contacted = (over: Record<string, unknown> = {}) => project({ clubs: [
    { name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'contacted', contactId: 'k1', lastTouchAt: daysAgo(FOLLOW), taskId: '', ...over },
  ] });

  it(`contacted with nothing new for ${FOLLOW_LIMITS.followAfterDays} days → one follow-up, due today`, () => {
    const r = projectProgress(contacted(), {}, NOW);
    expect(r.followUps).toEqual([{ projectId: 'prj1', owner: 'writer@example.test', playerId: 'p1', playerName: 'Dani Testman', club: 'Apollon Testa', clubId: 'c-apo', contactId: 'k1', dueDate: TODAY, days: FOLLOW }]);
    expect(club(r.next, 'Apollon Testa').followUpAt).toBe(NOW.toISOString());
    expect(r.changes).toContainEqual({ type: 'followup', club: 'Apollon Testa', days: FOLLOW });
  });

  it('not before 4 days', () => {
    expect(projectProgress(contacted({ lastTouchAt: daysAgo(D.three) }), {}, NOW).followUps).toEqual([]);
  });

  it('only once per club per 4 days: not while its task is open, not again 2 days after one was opened', () => {
    const openTask: TaskRec[] = [{ id: 'tk9', projectId: 'prj1', projectClub: 'Apollon Testa', done: false }];
    expect(projectProgress(contacted({ taskId: 'tk9' }), { tasks: openTask }, NOW).followUps).toEqual([]);
    // The task was deleted, but the last follow-up is 2 days old.
    expect(projectProgress(contacted({ lastTouchAt: daysAgo(D.ten), followUpAt: daysAgo(D.two) }), {}, NOW).followUps).toEqual([]);
    // Four days after the last follow-up, a new one may come.
    expect(projectProgress(contacted({ lastTouchAt: daysAgo(D.ten), followUpAt: daysAgo(FOLLOW) }), {}, NOW).followUps).toHaveLength(1);
  });

  it('a second run on the result opens nothing more (idempotent)', () => {
    const first = projectProgress(contacted(), {}, NOW);
    const again = projectProgress(first.next, {}, new Date(NOW.getTime() + HOUR));
    expect(again.followUps).toEqual([]);
  });

  it(`at most ${CAP} a project a day, the longest waits first, counting those already opened today`, () => {
    const names = ['A Club', 'B Club', 'C Club', 'D Club', 'E Club'];
    const p = project({ clubs: names.map((name, i) => ({ name, source: 'crm', status: 'contacted', contactId: '', lastTouchAt: daysAgo(D.five + i), taskId: '' })) });
    const r = projectProgress(p, {}, NOW);
    expect(r.followUps.map((f) => f.club)).toEqual(['E Club', 'D Club', 'C Club']);
    const today: TaskRec[] = [{ id: 'x1', projectId: 'prj1', auto: 'project_followup', followDay: TODAY, done: true, projectClub: 'Z Club' },
      { id: 'x2', projectId: 'prj1', auto: 'project_followup', followDay: TODAY, deletedAt: daysAgo(0), projectClub: 'Y Club' }];
    expect(projectProgress(p, { tasks: today }, NOW).followUps.map((f) => f.club)).toEqual(['E Club']);
  });

  it('a club contacted by status only (no touch) counts from when it became contacted', () => {
    const r = projectProgress(contacted({ lastTouchAt: null, statusAt: daysAgo(D.five) }), {}, NOW);
    expect(r.followUps).toHaveLength(1);
  });
});

describe('projectProgress: lifetime and hash', () => {
  it('past expiresAt → paused, expired, logged once; no follow-ups on a paused project', () => {
    const p = project({ createdAt: daysAgo(LIFE), expiresAt: daysAgo(0), clubs: [
      { name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'contacted', contactId: 'k1', lastTouchAt: daysAgo(D.nine), taskId: '' },
    ] });
    const r = projectProgress(p, {}, NOW);
    expect(r.expired).toBe(true);
    expect(r.next).toMatchObject({ status: 'paused', pausedReason: 'expired' });
    expect(r.followUps).toEqual([]);
    expect(r.changes).toContainEqual({ type: 'expired', days: LIFE });
    expect(r.next.log!.at(-1)).toMatchObject({ by: 'golda-auto' });
    // The next day it is not active any more: nothing.
    const after = projectProgress(r.next, {}, new Date(NOW.getTime() + DAY));
    expect(after.changes).toEqual([]);
    expect(after.expired).toBe(false);
  });

  it('"continue" after the lifetime ran out gives 30 more days, so the next morning does not pause it again', () => {
    const p = project({ createdAt: daysAgo(LIFE), expiresAt: daysAgo(0) });
    const paused = projectProgress(p, {}, NOW).next;
    expect(paused).toMatchObject({ status: 'paused', pausedReason: 'expired' });
    // The writer says "continue" (project_update or the app's button) with no extendDays.
    const resumed = applyUpdate(paused as unknown as Project, { type: 'status', status: 'active', by: 'writer@example.test' }, NOW) as Project & { pausedReason?: unknown };
    expect(resumed.status).toBe('active');
    expect(resumed.expiresAt).toBe(new Date(NOW.getTime() + EXTEND_DAYS * DAY).toISOString());
    expect(resumed.pausedReason).toBeNull();
    const nextMorning = projectProgress(resumed as unknown as ProjectRec, {}, new Date(NOW.getTime() + DAY));
    expect(nextMorning.expired).toBe(false);
    expect(nextMorning.next.status).toBe('active');
    // A pause the writer asked for (not the lifetime) keeps its date when it goes on.
    const own = applyUpdate(applyUpdate(project() as unknown as Project, { type: 'status', status: 'paused' }, NOW), { type: 'status', status: 'active' }, NOW);
    expect(own.expiresAt).toBe(project().expiresAt);
  });

  it('the follow-up numbers are the projects\' own (PROJECT_LIMITS), one source', () => {
    expect(FOLLOW_LIMITS).toEqual({ followTasksPerDay: PROJECT_LIMITS.followTasksPerDay, followAfterDays: PROJECT_LIMITS.followAfterDays,
      quietNoteDays: PROJECT_LIMITS.quietNoteDays, lifetimeDays: PROJECT_LIMITS.lifetimeDays, extendDays: EXTEND_DAYS });
  });

  it('the hash is stable when nothing changed, and changes when something did', () => {
    const p = project();
    const a = projectProgress(p, {}, NOW);
    const b = projectProgress(p, {}, new Date(NOW.getTime() + DAY));
    expect(a.hash).toBe(b.hash);
    // Already-done stages are the only change on the first run; a second run on its result is quiet.
    const again = projectProgress(a.next, {}, NOW);
    expect(again.changes).toEqual([]);
    expect(again.hash).toBe(a.hash);
    expect(projectHash(again.next)).toBe(a.hash);
    const moved = projectProgress(a.next, { contacts: [contact('k1', { clubId: 'c-apo' })] }, NOW);
    expect(moved.hash).not.toBe(a.hash);
  });

  it('reads Firestore timestamps as well as ISO text', () => {
    const ts = { toMillis: () => Date.parse('2026-11-20T00:00:00Z') };
    expect(toMs(ts)).toBe(Date.parse('2026-11-20T00:00:00Z'));
    const SECONDS = 10, NANOS = 5e6, MILLIS = 10005;
    expect(toMs({ _seconds: SECONDS, _nanoseconds: NANOS })).toBe(MILLIS);
    expect(Number.isNaN(toMs('not a date'))).toBe(true);
  });
});

describe('reportLines', () => {
  const reportedNow = (p: ProjectRec, at = daysAgo(1)): ProjectRec => ({ ...p, reported: { hash: projectHash(p), at, snap: projectSnapshot(p) } });

  it('first report: the clubs it starts with, and what waits for the writer', () => {
    const r = projectProgress(project(), {}, NOW);
    const lines = reportLines(r.next, r.changes, NOW);
    expect(lines.moved).toEqual(['clubs added: 2 from the CRM', 'clubs added: 1 from the web search, each with a source in the project']);
    // No club has a contact yet, so no stage is done (the one rule of engines/projects: stagePassedByClubs).
    expect(r.next.stages!.map((s) => s.status)).toEqual(['doing', 'todo', 'todo', 'todo']);
    expect(lines.waiting).toContain('3 clubs without a known contact');
    expect(lines.quiet).toBe(false);
  });

  it('names what moved since the last report and what waits, as facts', () => {
    const base = reportedNow(projectProgress(project(), {}, NOW).next);
    const r = projectProgress(base, { contacts: [contact('k1', { clubId: 'c-apo', touches: [touch(daysAgo(1))] }), contact('k2', { clubId: 'c-omo' })] }, NOW);
    const lines = reportLines(r.next, r.changes, NOW);
    expect(lines.moved).toContain('Apollon Testa: candidate → contacted');
    expect(lines.moved).toContain('Omonia Exempla: candidate → contact_found');
    expect(lines.moved.some((l) => l.includes('new contact'))).toBe(false);   // the status line already says it
    expect(lines.waiting).toContain('Omonia Exempla: contact found, no outreach draft yet');
    expect(lines.waiting).toContain('1 club without a known contact');
  });

  it("the writer's own changes (project_update) show too, through the last report's snapshot", () => {
    const base = reportedNow(projectProgress(project(), {}, NOW).next);
    const set: Record<string, string> = { 'Omonia Exempla': 'declined', 'Apollon Testa': 'drafted' };
    const edited: ProjectRec = { ...base, clubs: base.clubs!.map((c) => ({ ...c, status: set[String(c.name)] || c.status })) };
    const r = projectProgress(edited, {}, NOW);
    const lines = reportLines(r.next, r.changes, NOW);
    expect(lines.moved).toEqual(expect.arrayContaining(['Omonia Exempla: candidate → declined', 'Apollon Testa: candidate → drafted']));
    expect(lines.waiting).toContain('Apollon Testa: outreach draft waits to be sent');
  });

  it('a follow-up and an expiry are said under waiting', () => {
    const p = reportedNow(project({ clubs: [{ name: 'Apollon Testa', clubId: 'c-apo', source: 'crm', status: 'contacted', contactId: 'k1', lastTouchAt: daysAgo(FOLLOW), taskId: '' }] }));
    const r = projectProgress(p, {}, NOW);
    expect(reportLines(r.next, r.changes, NOW).waiting).toContain(`Apollon Testa: no answer for ${FOLLOW} days, follow-up task opened for today`);
    const old = reportedNow(project({ createdAt: daysAgo(LIFE), expiresAt: daysAgo(0) }));
    const e = projectProgress(old, {}, NOW);
    expect(reportLines(e.next, e.changes, NOW).waiting[0]).toBe(`project paused after ${LIFE} days; "continue" extends it ${EXTEND} days`);
  });

  it('nothing at all when nothing changed and the weekly note is not due', () => {
    const base = reportedNow(projectProgress(project(), {}, NOW).next);
    const r = projectProgress({ ...base, lastChangeAt: daysAgo(D.two) }, {}, NOW);
    expect(reportLines(r.next, r.changes, NOW)).toEqual({ moved: [], waiting: [], quiet: false });
  });

  it('one quiet note after a week without a change, then not again for a week', () => {
    const base = reportedNow(projectProgress(project(), {}, NOW).next, daysAgo(D.eight));
    const p = { ...base, lastChangeAt: daysAgo(D.eight) };
    const first = reportLines(p, [], NOW);
    expect(first.quiet).toBe(true);
    expect(first.moved).toEqual([]);
    expect(first.waiting).toContain('3 clubs without a known contact');
    expect(reportLines({ ...p, lastQuietNoteAt: daysAgo(D.three) }, [], NOW).quiet).toBe(false);
    expect(reportLines({ ...p, lastQuietNoteAt: daysAgo(WEEK) }, [], NOW).quiet).toBe(true);
  });

  it(`keeps at most ${LINES_MAX} lines of ${LINE_MAX} characters each`, () => {
    const long = 'X'.repeat(LINE_MAX + LINE_MAX);
    const p = reportedNow(project({ clubs: Array.from({ length: LINES_MAX + FOLLOW }, (_, i) => ({ name: `${long}${i}`, source: 'crm', status: 'candidate' })) }));
    const edited = { ...p, clubs: p.clubs!.map((c) => ({ ...c, status: 'drafted' })) };
    const lines = reportLines(edited, [], NOW);
    expect(lines.moved).toHaveLength(LINES_MAX);
    expect(lines.waiting).toHaveLength(LINES_MAX);
    expect(Math.max(...lines.moved.map((l) => l.length))).toBe(LINE_MAX);
  });
});

describe('factText: the report facts in the writer\'s language', () => {
  const facts: ProjectFact[] = [
    { k: 'club_moved', club: 'Apollon Testa', from: 'candidate', to: 'contacted' },
    { k: 'added_crm', n: 2 }, { k: 'added_web', n: 1 }, { k: 'web_failed' }, { k: 'web_empty' },
    { k: 'stage_done', key: 'clubs', title: 'Suitable clubs' }, { k: 'stage_done', key: 's1', title: 'Medical check' },
    { k: 'project_status', from: 'active', to: 'done' },
    { k: 'touch', club: 'Omonia Exempla', channel: 'whatsapp', date: '2026-12-01' },
    { k: 'task_done', club: 'Omonia Exempla' }, { k: 'expired', days: 45, extend: 30 },
    { k: 'followup', club: 'Apollon Testa', days: 7 }, { k: 'replied', club: 'A' }, { k: 'drafted', club: 'B' },
    { k: 'contact_found', club: 'C' }, { k: 'no_contact', n: 1 }, { k: 'no_contact', n: 3 },
  ];
  it('English is the same line reportLines gives the model', () => {
    expect(factText(facts[0], 'en')).toBe('Apollon Testa: candidate → contacted');
    expect(factText(facts[10], 'en')).toBe('project paused after 45 days; "continue" extends it 30 days');
    expect(factText(facts[15], 'en')).toBe('1 club without a known contact');
  });
  it('Hebrew and Arabic: every fact has its own words, no English left but names', () => {
    for (const lang of ['he', 'ar']) {
      for (const f of facts) {
        const text = factText(f, lang);
        expect(text.length).toBeGreaterThan(0);
        const words = text.replace(/Apollon Testa|Omonia Exempla|Medical check|CRM|\b[ABC]\b/g, '');
        expect(words, `${lang} ${f.k}: ${text}`).not.toMatch(/[A-Za-z]{3,}/);
      }
    }
    expect(factText(facts[0], 'he')).toBe('Apollon Testa: עבר מ"מועמד" ל"נוצר קשר"');
    expect(factText(facts[5], 'he')).toBe('השלב "מועדונים מתאימים" הושלם');
    expect(factText(facts[6], 'he')).toBe('השלב "Medical check" הושלם');      // the writer's own title stays
    expect(factText(facts[8], 'he')).toBe('Omonia Exempla: קשר חדש (וואטסאפ) ב-1.12.2026');
    expect(factText(facts[5], 'ar')).toBe('اكتملت مرحلة "أندية مناسبة"');
  });
  it('any other language is English; iw is Hebrew', () => {
    expect(factLang('el')).toBe('en');
    expect(factLang(undefined)).toBe('en');
    expect(factLang('iw')).toBe('he');
    expect(factLang('he-IL')).toBe('he');
    expect(factText(facts[1], 'fr')).toBe('clubs added: 2 from the CRM');
    expect(quietText('he')).toBe('שבוע בלי תזוזה');
    expect(quietText('de')).toBe('a week without movement');
  });
  it('reportLines is reportFacts in English', () => {
    const p = project({ clubs: [{ name: 'Apollon Testa', source: 'crm', status: 'contacted' }, { name: 'Omonia Exempla', source: 'crm', status: 'drafted' }], reported: { snap: { st: 'active', w: 'none', clubs: [{ n: 'Apollon Testa', s: 'candidate', src: 'crm' }], stages: [] } } });
    const f = reportFacts(p, [], NOW);
    const l = reportLines(p, [], NOW);
    expect(l.moved).toEqual(f.moved.map((x) => factText(x, 'en')));
    expect(l.waiting).toEqual(f.waiting.map((x) => factText(x, 'en')));
    expect(l.moved).toContain('Apollon Testa: candidate → contacted');
    expect(l.waiting).toContain('Omonia Exempla: outreach draft waits to be sent');
  });
});
