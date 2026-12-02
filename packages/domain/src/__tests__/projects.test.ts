/* eslint-disable ts-patterns/no-magic-numbers -- test fixtures are the plan's literal limits, dates and counts */
// Golda's projects (wave 3, package A): the plan, its checks and the changes
// the writer reports. Every player, club and person here is invented.
import { describe, it, expect } from 'vitest';
import {
  buildPlan, validateDraft, applyUpdate, openProject, advanceStages, canMoveClub, hasMoney, needsWebPass,
  PROJECT_LIMITS, WEB_PASS_BELOW, ProjectError, type PlanClubInput,
} from '../engines/projects';
import { CLUB_SEARCH_STAGES, projectSchema, projectDraftSchema, type Project } from '../schemas';

const NOW = new Date('2026-12-02T08:00:00.000Z');
const LATER = new Date('2026-12-05T08:00:00.000Z');
const OWNER = 'lou@x.com';
const PLAYER = { id: 'p1', name: 'Noam Barzilai' };
// Runs of characters that are not letters, digits or _: matches " " and "." in "Imaginary F.C.", rejects "abc_1".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5CW%2B&testString=Imaginary%20F.C.%0Aabc_1
const NOT_WORD = /\W+/g;
const club = (name: string, extra: Partial<PlanClubInput> = {}): PlanClubInput => ({ name, clubId: `c_${name.toLowerCase().replace(NOT_WORD, '_')}`, country: 'Cyprus', why: 'crm', ...extra });

const search = (clubs: PlanClubInput[] = [club('Imaginary FC'), club('Invented United')]) =>
  buildPlan({ kind: 'club_search', player: PLAYER, target: { country: 'Cyprus' }, crmClubs: clubs, owner: OWNER }, NOW);
const opened = (clubs?: PlanClubInput[]): Project => openProject(search(clubs), { createdBy: OWNER, now: NOW });
const codeOf = (fn: () => unknown): string => {
  try { fn(); } catch (e) { return (e as ProjectError).code; }
  return 'no error';
};

describe('PROJECT_LIMITS', () => {
  it('holds the plan defaults', () => {
    expect(PROJECT_LIMITS).toEqual({ activePerWriter: 3, activeAgency: 6, clubs: 12, customStages: [2, 6], lifetimeDays: 45,
      modelCalls: 3, usd: 1.5, followTasksPerDay: 3, followAfterDays: 4, quietNoteDays: 7 });
    expect(WEB_PASS_BELOW).toBe(5);
  });
});

describe('buildPlan', () => {
  it('a club search has the four stages in order, the first in progress', () => {
    const d = search();
    expect(d.stages.map((s) => s.key)).toEqual([...CLUB_SEARCH_STAGES]);
    expect(d.stages.map((s) => s.status)).toEqual(['doing', 'todo', 'todo', 'todo']);
    expect(d.status).toBe('active');
    expect(d.owner).toBe(OWNER);
    expect(d.playerId).toBe('p1');
    expect(d.title).toBe('Noam Barzilai · Cyprus');
    expect(d.web).toEqual({ state: 'none', attempts: 0 });
    expect(d.budget).toEqual({ modelCalls: 0, usd: 0, webPasses: 0 });
    expect(projectDraftSchema.safeParse(d).success).toBe(true);
  });

  it('CRM clubs come first, a club named twice is kept once, a known contact starts at contact_found', () => {
    const d = search([
      club('Web Found FC', { source: 'web', sourceUrl: 'https://example.org/wf' }),
      club('Imaginary FC', { contactId: 'k1' }),
      club('Imaginary F.C.'),
      club('Invented United'),
    ]);
    expect(d.clubs.map((c) => c.name)).toEqual(['Imaginary FC', 'Invented United', 'Web Found FC']);
    expect(d.clubs.map((c) => c.source)).toEqual(['crm', 'crm', 'web']);
    expect(d.clubs[0]).toMatchObject({ status: 'contact_found', contactId: 'k1', country: 'Cyprus' });
    expect(d.clubs[1].status).toBe('candidate');
  });

  it('keeps at most 12 clubs', () => {
    const many = Array.from({ length: 15 }, (_, i) => club(`Fictional Club ${i + 1}`));
    expect(search(many).clubs).toHaveLength(12);
    expect(search(many).clubs[11].name).toBe('Fictional Club 12');
  });

  it('a custom project takes the writer\'s stages, keys s1..sn, and no clubs', () => {
    const d = buildPlan({ kind: 'custom', player: PLAYER, customStages: ['Medical file', 'Visa papers', 'Flights'], crmClubs: [club('Imaginary FC')], owner: OWNER, title: 'Move abroad' }, NOW);
    expect(d.stages.map((s) => [s.key, s.title, s.status])).toEqual([['s1', 'Medical file', 'doing'], ['s2', 'Visa papers', 'todo'], ['s3', 'Flights', 'todo']]);
    expect(d.clubs).toEqual([]);
    expect(d.title).toBe('Move abroad');
    expect(validateDraft(d)).toEqual({ ok: true });
  });

  it('asks for the web pass only for a club search with fewer than 5 CRM clubs', () => {
    expect(needsWebPass(search())).toBe(true);
    expect(needsWebPass(search(Array.from({ length: 5 }, (_, i) => club(`Fictional Club ${i}`))))).toBe(false);
    expect(needsWebPass(buildPlan({ kind: 'custom', customStages: ['a', 'b'], owner: OWNER, title: 't' }, NOW))).toBe(false);
  });
});

describe('validateDraft', () => {
  it('accepts a good club search', () => {
    expect(validateDraft(search())).toEqual({ ok: true });
  });

  it('names what is missing in a club search', () => {
    const d = buildPlan({ kind: 'club_search', player: null, target: {}, owner: '' }, NOW);
    const r = validateDraft(d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toEqual(expect.arrayContaining(['player', 'country', 'owner']));
  });

  it('a custom project needs 2 to 6 stages with titles', () => {
    const mk = (stages: string[]) => validateDraft(buildPlan({ kind: 'custom', customStages: stages, owner: OWNER, title: 'A plan' }, NOW));
    expect(mk(['only one'])).toEqual({ ok: false, problems: ['stage_count'] });
    expect(mk(['1', '2', '3', '4', '5', '6', '7'].map((n) => `step ${n}`))).toEqual({ ok: false, problems: ['stage_count'] });
    expect(mk(['one', ' '])).toEqual({ ok: false, problems: ['stage_title'] });
    expect(mk(['one', 'two'])).toEqual({ ok: true });
    expect(mk(['one', 'two', 'three', 'four', 'five', 'six'])).toEqual({ ok: true });
  });

  it('refuses money anywhere in the texts, more than 12 clubs, a club twice and unknown kinds', () => {
    const d = search();
    expect(validateDraft({ ...d, target: { ...d.target, notes: 'salary up to €3,000 a month' } })).toEqual({ ok: false, problems: ['money'] });
    expect(validateDraft({ ...d, title: 'Search · 20% commission' })).toEqual({ ok: false, problems: ['money'] });
    const thirteen = Array.from({ length: 13 }, (_, i) => ({ ...d.clubs[0], name: `Fictional Club ${i}`, clubId: `x${i}` }));
    expect(validateDraft({ ...d, clubs: thirteen })).toEqual({ ok: false, problems: ['club_cap'] });
    expect(validateDraft({ ...d, clubs: [d.clubs[0], { ...d.clubs[0] }] })).toEqual({ ok: false, problems: ['club_twice'] });
    expect(validateDraft({ ...d, kind: 'other' as never }).ok).toBe(false);
    expect(validateDraft(null).ok).toBe(false);
  });
});

describe('hasMoney', () => {
  it('finds amounts, currencies and the agency\'s money words, in English and Hebrew', () => {
    ['€300k', '300₪', '2000 usd', '50 אלף שקל', '1.5m euros', 'commission 10%', 'agent fee', 'עמלה של 5%', 'משכורת גבוהה', 'transfer fees']
      .forEach((s) => expect(hasMoney(s), s).toBe(true));
    ['trial in March', '3 clubs in Europe', 'U19 squad', 'feedback after the game', 'contact the coach', '', null]
      .forEach((s) => expect(hasMoney(s), String(s)).toBe(false));
  });
});

describe('openProject', () => {
  it('is active for 45 days, logs the opening and queues the web pass when the CRM gave few clubs', () => {
    const p = opened();
    expect(p.status).toBe('active');
    expect(p.createdAt).toBe(NOW.toISOString());
    expect(p.expiresAt).toBe('2027-01-16T08:00:00.000Z');
    expect(p.web).toEqual({ state: 'queued', attempts: 0, queuedAt: NOW.toISOString() });
    expect(p.log.map((l) => l.text)).toEqual(['planned', 'opened']);
    expect(p.deletedAt).toBeNull();
    expect(projectSchema.safeParse(p).success).toBe(true);
    const full = openProject(search(Array.from({ length: 6 }, (_, i) => club(`Fictional Club ${i}`))), { createdBy: OWNER, now: NOW });
    expect(full.web).toEqual({ state: 'none', attempts: 0 });
  });
});

describe('applyUpdate', () => {
  it('moves a club forward, logs it, stamps the touch and does not touch the input', () => {
    const p = opened();
    const next = applyUpdate(p, { type: 'club', club: 'imaginary fc', status: 'contacted', by: OWNER }, LATER);
    expect(next.clubs[0]).toMatchObject({ name: 'Imaginary FC', status: 'contacted', lastTouchAt: LATER.toISOString() });
    expect(next.log.at(-1)).toEqual({ at: LATER.toISOString(), by: OWNER, text: 'club Imaginary FC: candidate → contacted' });
    expect(next.lastChangeAt).toBe(LATER.toISOString());
    expect(p.clubs[0].status).toBe('candidate');
  });

  it('no going back from declined (or any step back) without an explicit reopen', () => {
    const p = applyUpdate(opened(), { type: 'club', club: 'Imaginary FC', status: 'declined', note: 'not interested' }, LATER);
    expect(p.log.at(-1)?.text).toBe('club Imaginary FC: candidate → declined · not interested');
    expect(codeOf(() => applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'contacted' }, LATER))).toBe('backwards');
    expect(codeOf(() => applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'interested' }, LATER))).toBe('backwards');
    const back = applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'contacted', reopen: true }, LATER);
    expect(back.clubs[0].status).toBe('contacted');
    const c = applyUpdate(opened(), { type: 'club', club: 'Invented United', status: 'contacted' }, LATER);
    expect(codeOf(() => applyUpdate(c, { type: 'club', club: 'Invented United', status: 'drafted' }, LATER))).toBe('backwards');
    expect(canMoveClub('candidate', 'dropped')).toBe(true);
    expect(canMoveClub('dropped', 'candidate')).toBe(false);
  });

  it('adds a club the writer names, up to 12', () => {
    const p = applyUpdate(opened(), { type: 'club', club: 'Omonia Fictional', status: 'candidate', source: 'web', why: 'writer' }, LATER);
    expect(p.clubs.at(-1)).toMatchObject({ name: 'Omonia Fictional', status: 'candidate', source: 'web', country: 'Cyprus', why: 'writer' });
    const full = opened(Array.from({ length: 12 }, (_, i) => club(`Fictional Club ${i}`)));
    expect(codeOf(() => applyUpdate(full, { type: 'club', club: 'One Too Many FC', status: 'candidate' }, LATER))).toBe('club_cap');
    // A club already on the list is not "added" again.
    expect(applyUpdate(full, { type: 'club', club: 'Fictional Club 3', status: 'drafted' }, LATER).clubs).toHaveLength(12);
  });

  it('a stage is done by itself when every club still on the list has passed it', () => {
    let p = opened();
    p = applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'contact_found' }, LATER);
    expect(p.stages.map((s) => s.status)).toEqual(['doing', 'todo', 'todo', 'todo']);
    p = applyUpdate(p, { type: 'club', club: 'Invented United', status: 'dropped' }, LATER);
    expect(p.stages.map((s) => s.status)).toEqual(['done', 'done', 'doing', 'todo']);
    expect(p.stages[0].doneAt).toBe(LATER.toISOString());
    p = applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'contacted' }, LATER);
    expect(p.stages.map((s) => s.status)).toEqual(['done', 'done', 'done', 'doing']);
    p = applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'declined' }, LATER);
    expect(p.stages.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done']);
    // A new candidate does not undo a done stage.
    p = applyUpdate(p, { type: 'club', club: 'Late Addition FC', status: 'candidate' }, LATER);
    expect(p.stages.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done']);
    expect(advanceStages({ kind: 'club_search', stages: opened().stages, clubs: [] }, LATER).map((s) => s.status)).toEqual(['doing', 'todo', 'todo', 'todo']);
  });

  it('a stage moves as the writer says; doing is one stage at a time', () => {
    const p = applyUpdate(opened(), { type: 'stage', key: 'clubs', status: 'done' }, LATER);
    expect(p.stages.map((s) => s.status)).toEqual(['done', 'doing', 'todo', 'todo']);
    const q = applyUpdate(p, { type: 'stage', key: 'outreach', status: 'doing' }, LATER);
    expect(q.stages.map((s) => s.status)).toEqual(['done', 'todo', 'doing', 'todo']);
    expect(codeOf(() => applyUpdate(p, { type: 'stage', key: 'nope', status: 'done' }, LATER))).toBe('not_found');
  });

  it('notes go to the log, newest 50, never with money', () => {
    const p = Array.from({ length: 60 }, (_, i) => i).reduce((acc, i) => applyUpdate(acc, { type: 'note', text: `note ${i}`, by: OWNER }, LATER), opened());
    expect(p.log).toHaveLength(50);
    expect(p.log.at(-1)?.text).toBe('note 59');
    expect(codeOf(() => applyUpdate(p, { type: 'note', text: 'they offer 200k euros' }, LATER))).toBe('money');
    expect(codeOf(() => applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'replied', note: 'asked for the agent fee' }, LATER))).toBe('money');
    expect(codeOf(() => applyUpdate(p, { type: 'note', text: '  ' }, LATER))).toBe('empty');
  });

  it('pause, resume with more days, cancel; a cancelled project reopens only on purpose', () => {
    const paused = applyUpdate(opened(), { type: 'status', status: 'paused' }, LATER);
    expect(paused.status).toBe('paused');
    const resumed = applyUpdate(paused, { type: 'status', status: 'active', extendDays: 90 }, LATER);
    expect(resumed.expiresAt).toBe('2027-01-04T08:00:00.000Z');
    const cancelled = applyUpdate(resumed, { type: 'status', status: 'cancelled' }, LATER);
    expect(codeOf(() => applyUpdate(cancelled, { type: 'status', status: 'active' }, LATER))).toBe('closed');
    expect(applyUpdate(cancelled, { type: 'status', status: 'active', reopen: true }, LATER).status).toBe('active');
    expect(codeOf(() => applyUpdate(opened(), { type: 'status', status: 'gone' as never }, LATER))).toBe('bad_status');
    expect(codeOf(() => applyUpdate(opened(), { type: 'other' } as never, LATER))).toBe('bad_change');
  });

  it('"continue" on a project paused at the end of its life adds 30 days even without extendDays, and clears the reason', () => {
    const ran = { ...applyUpdate(opened(), { type: 'status', status: 'paused' }, LATER), pausedReason: 'expired', pausedAt: LATER.toISOString() } as Project;
    const back = applyUpdate(ran, { type: 'status', status: 'active' }, LATER) as Project & { pausedReason?: unknown; pausedAt?: unknown };
    expect(back.expiresAt).toBe('2027-01-04T08:00:00.000Z');
    expect(back.pausedReason).toBeNull();
    expect(back.pausedAt).toBeNull();
    // expiresAt already past counts too (a project paused by hand after its date).
    const late = new Date('2027-02-01T08:00:00.000Z');
    const old = applyUpdate(applyUpdate(opened(), { type: 'status', status: 'paused' }, late), { type: 'status', status: 'active' }, late);
    expect(old.expiresAt).toBe('2027-03-03T08:00:00.000Z');
    // A pause by hand inside the lifetime keeps its date.
    const kept = applyUpdate(applyUpdate(opened(), { type: 'status', status: 'paused' }, LATER), { type: 'status', status: 'active' }, LATER);
    expect(kept.expiresAt).toBe(opened().expiresAt);
  });

  it('a custom project has no clubs to move', () => {
    const p = openProject(buildPlan({ kind: 'custom', customStages: ['a', 'b'], owner: OWNER, title: 'Plan' }, NOW), { createdBy: OWNER, now: NOW });
    expect(codeOf(() => applyUpdate(p, { type: 'club', club: 'Imaginary FC', status: 'candidate' }, LATER))).toBe('not_club_search');
    expect(applyUpdate(p, { type: 'stage', key: 's1', status: 'done' }, LATER).stages.map((s) => s.status)).toEqual(['done', 'doing']);
  });
});
