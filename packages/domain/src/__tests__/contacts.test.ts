import { describe, it, expect } from 'vitest';
import {
  contactKind, isAgencyContact, isClubContact, toContactKind, contactRolesFor, roleFitsKind,
  footballOf, footballMarked, footballSides, footballPatch, contactOrgName, normalizeContact,
  shapeContactWrite, contactMatches,
} from '../contacts';
import { CONTACT_KINDS, CONTACT_ROLES, AGENCY_ROLES } from '../constants';
import { contactSchema } from '../schemas';
import { buildNetwork } from '../engines/network';
import { projectProgress, type ProjectRec } from '../engines/projectProgress';

// Invented people, clubs and agencies only.
const club = { id: 'k1', contactName: 'Dana Example', clubName: 'Hapoel Fictiva', contactRole: 'Sporting Director' };
const agency = { id: 'k2', kind: 'agency', contactName: 'Avi Sample', agencyName: 'Sample Sports Agency', contactRole: 'Agent' };

describe('contact kinds', () => {
  it('a contact without a kind is a club contact', () => {
    expect(CONTACT_KINDS).toEqual(['club', 'agency']);
    expect(contactKind({})).toBe('club');
    expect(contactKind(null)).toBe('club');
    expect(contactKind({ kind: 'something' })).toBe('club');
    expect(contactKind(agency)).toBe('agency');
    expect(isAgencyContact(agency) && isClubContact(club)).toBe(true);
    expect(toContactKind(' Agency ')).toBe('agency');
  });

  it('each kind has its own roles; the club roles stay CONTACT_ROLES', () => {
    expect(AGENCY_ROLES).toEqual(['Agent', 'Agency Owner', 'Scout', 'Other']);
    expect(contactRolesFor('club')).toBe(CONTACT_ROLES);
    expect(contactRolesFor('agency')).toBe(AGENCY_ROLES);
    expect(roleFitsKind('Agency Owner', 'agency')).toBe(true);
    expect(roleFitsKind('Agency Owner', 'club')).toBe(false);
    expect(roleFitsKind('Head Coach', 'agency')).toBe(false);
    expect(roleFitsKind('', 'agency')).toBe(true);
  });

  it('the organisation is the agency for an agency contact and the club otherwise', () => {
    expect(contactOrgName(club)).toBe('Hapoel Fictiva');
    expect(contactOrgName(agency)).toBe('Sample Sports Agency');
    expect(contactOrgName({ kind: 'agency', clubName: 'Left over' })).toBe('');
  });

  it('normalizeContact fills kind, agencyName and football, and keeps the rest', () => {
    expect(normalizeContact({ id: 'x', contactName: 'X' })).toEqual({ id: 'x', contactName: 'X', kind: 'club', agencyName: '', football: { men: false, women: false } });
    expect(normalizeContact({ ...agency, football: { women: true } })).toMatchObject({ kind: 'agency', agencyName: 'Sample Sports Agency', football: { men: false, women: true } });
  });
});

describe('men\'s and women\'s football', () => {
  it('two independent flags; absent is not marked', () => {
    expect(footballOf({})).toEqual({ men: false, women: false });
    expect(footballOf({ football: { men: true, women: 'yes' } })).toEqual({ men: true, women: false });
    expect(footballMarked({})).toBe(false);
    expect(footballMarked({ football: { women: true } })).toBe(true);
    expect(footballSides({ football: { men: true, women: true } })).toEqual(['men', 'women']);
  });

  it('a patch sets each flag on its own; words and lists set both', () => {
    expect(footballPatch({ men: true })).toEqual({ men: true });
    expect(footballPatch({ women: false })).toEqual({ women: false });
    expect(footballPatch('both')).toEqual({ men: true, women: true });
    expect(footballPatch(['women'])).toEqual({ men: false, women: true });
    expect(footballPatch({ men: 'yes' })).toBeNull();
    expect(footballPatch('kids')).toBeNull();
    expect(footballPatch({})).toBeNull();
  });
});

describe('shapeContactWrite', () => {
  it('a new contact always gets a kind (club by default)', () => {
    expect(shapeContactWrite({ contactName: 'X' })).toMatchObject({ kind: 'club', agencyName: '' });
  });

  it('an agency contact carries no club: a clubName given with it becomes its agencyName', () => {
    const out = shapeContactWrite({ kind: 'agency', contactName: 'Avi', clubName: 'Sample Agency', clubIsYouth: true, leagueCountry: 'Israel' });
    expect(out).toMatchObject({ kind: 'agency', agencyName: 'Sample Agency', clubName: '', clubId: '', clubIsYouth: false, leagueCountry: '', league: '' });
  });

  it('switching kind on an update: club → agency keeps the club as the agency name unless one is given; agency → club empties it', () => {
    const before = { ...club, clubId: 'c1' };
    expect(shapeContactWrite({ kind: 'agency', contactRole: 'Agent' }, before)).toMatchObject({ kind: 'agency', agencyName: 'Hapoel Fictiva', clubName: '', clubId: '' });
    expect(shapeContactWrite({ kind: 'agency', agencyName: 'Other Agency', contactRole: 'Agent' }, before).agencyName).toBe('Other Agency');
    expect(shapeContactWrite({ kind: 'club', clubName: 'Maccabi Fictiva', contactRole: 'Scout' }, agency)).toMatchObject({ kind: 'club', agencyName: '', clubName: 'Maccabi Fictiva' });
  });

  it('a role that does not fit the kind is refused, also when only the kind changes', () => {
    expect(() => shapeContactWrite({ kind: 'agency', contactRole: 'Head Coach' })).toThrow('Agent, Agency Owner, Scout, Other');
    expect(() => shapeContactWrite({ kind: 'agency' }, club)).toThrow('agency contact');
    expect(() => shapeContactWrite({ contactRole: 'Agency Owner' }, club)).toThrow('club contact');
    expect(shapeContactWrite({ contactRole: 'Agency Owner' }, agency)).toEqual({ contactRole: 'Agency Owner' });
  });

  it('football is merged flag by flag onto the record', () => {
    const before = { ...agency, football: { men: true, women: false } };
    expect(shapeContactWrite({ football: { women: true } }, before).football).toEqual({ men: true, women: true });
    expect(shapeContactWrite({ football: { men: false } }, before).football).toEqual({ men: false, women: false });
    expect(() => shapeContactWrite({ football: 'kids' }, before)).toThrow('football must be');
  });

  it('a partial update that names neither kind nor clubName leaves the kind fields alone', () => {
    expect(shapeContactWrite({ contactPhone: '+972500000000' }, agency)).toEqual({ contactPhone: '+972500000000' });
  });
});

describe('contactMatches (the Contacts screen\'s tabs, football chip and search)', () => {
  const rows = [
    { ...club, football: { men: true } },
    { ...agency, football: { men: true, women: true } },
    { id: 'k3', kind: 'agency', contactName: 'Noa Test', agencyName: 'Women First', contactRole: 'Scout', football: { women: true } },
    { id: 'k4', contactName: 'Unmarked Person', clubName: 'Beitar Fictiva' },
  ];
  const ids = (f: Parameters<typeof contactMatches>[1]) => rows.filter((c) => contactMatches(c, f)).map((c) => c.id);

  it('a tab shows its kind only', () => {
    expect(ids({ kind: 'club' })).toEqual(['k1', 'k4']);
    expect(ids({ kind: 'agency' })).toEqual(['k2', 'k3']);
  });
  it('men shows contacts marked men, women those marked women; unmarked only under all', () => {
    expect(ids({ football: 'men' })).toEqual(['k1', 'k2']);
    expect(ids({ football: 'women' })).toEqual(['k2', 'k3']);
    expect(ids({ kind: 'club', football: 'women' })).toEqual([]);
    expect(ids({})).toEqual(['k1', 'k2', 'k3', 'k4']);
  });
  it('the search reads the agency name inside the agencies tab', () => {
    expect(ids({ kind: 'agency', term: 'sample' })).toEqual(['k2']);
    expect(ids({ kind: 'club', term: 'sample' })).toEqual([]);
    expect(ids({ term: 'women first scout' })).toEqual(['k3']);
  });
});

describe('the contact schema', () => {
  it('defaults: kind club, no agency, football not marked', () => {
    expect(contactSchema.parse({ contactName: 'X' })).toMatchObject({ kind: 'club', agencyName: '', football: { men: false, women: false } });
  });
  it('an agency contact takes an agency role; a club contact a club role', () => {
    expect(contactSchema.parse({ ...agency, contactRole: 'Agency Owner' }).kind).toBe('agency');
    expect(() => contactSchema.parse({ ...agency, contactRole: 'Head Coach' })).toThrow();
    expect(() => contactSchema.parse({ ...club, contactRole: 'Agency Owner' })).toThrow();
    expect(contactSchema.parse({ ...club, contactRole: 'Scout' }).contactRole).toBe('Scout');
  });
  it('football takes the two flags only', () => {
    expect(contactSchema.parse({ contactName: 'X', football: { women: true } }).football).toEqual({ men: false, women: true });
    expect(() => contactSchema.parse({ contactName: 'X', football: { kids: true } })).toThrow();
    expect(() => contactSchema.parse({ contactName: 'X', kind: 'scout' })).toThrow();
  });
});

describe('agency contacts are not club staff', () => {
  it('on the relationship map an agency contact works at no club, even with a club name left on it', () => {
    const net = buildNetwork({ contacts: [{ ...agency, clubName: 'Hapoel Fictiva' }, club], now: new Date('2026-12-03T10:00:00Z') });
    const node = net.nodes.get('c:k2');
    expect(node).toMatchObject({ club: '', agency: 'Sample Sports Agency', name: 'Avi Sample' });
    expect(net.links.some((l) => (l.a === 'c:k2' || l.b === 'c:k2') && l.kinds.includes('works_at'))).toBe(false);
    expect(net.nodes.get('c:k1')?.club).toBeTruthy();
  });

  it('a club search project finds a club contact at the club, never an agency contact with the same club name', () => {
    const p: ProjectRec = {
      id: 'prj', kind: 'club_search', status: 'active', playerId: 'p1', createdAt: '2026-11-20T08:00:00Z', expiresAt: '2027-01-20T08:00:00Z',
      stages: [{ key: 'clubs', title: 'Clubs', status: 'doing', doneAt: null }],
      clubs: [{ name: 'Hapoel Fictiva', clubId: '', source: 'web', status: 'candidate', contactId: '', lastTouchAt: null, taskId: '' }],
      log: [],
    };
    const agencyOnly = projectProgress(p, { contacts: [{ ...agency, clubName: 'Hapoel Fictiva' }] }, new Date('2026-12-03T08:00:00Z'));
    expect((agencyOnly.next.clubs || [])[0].status).toBe('candidate');
    const withClub = projectProgress(p, { contacts: [club] }, new Date('2026-12-03T08:00:00Z'));
    expect((withClub.next.clubs || [])[0]).toMatchObject({ status: 'contact_found', contactId: 'k1' });
  });
});
