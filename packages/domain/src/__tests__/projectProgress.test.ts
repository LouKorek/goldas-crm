import { describe, it, expect } from 'vitest';
import {
  projectProgress, reportLines, projectHash, projectSnapshot, toMs, FOLLOW_LIMITS,
  type ProjectRec, type ContactRec, type TaskRec, type DealRec,
} from '../engines/projectProgress';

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
    expect(lines.moved).toEqual(expect.arrayContaining(['clubs added: 2 from the CRM', 'clubs added: 1 from the web search, each with a source in the project', 'stage Suitable clubs: done']));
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
