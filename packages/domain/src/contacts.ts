// The contacts book (contacts/{id}): people at a club and people at an agency.
//
//   kind 'club' (the default, also when kind is absent): clubName, clubId,
//     clubIsYouth, the league fields; contactRole one of CONTACT_ROLES.
//   kind 'agency': agencyName; contactRole one of AGENCY_ROLES. An agency
//     contact carries no clubName, so nothing that groups people by club (the
//     club page, a club brief, a club's contacts on the relationship map, the
//     clubs offered from the contacts) counts it as club staff.
//   football: { men, women }, two independent flags, on both kinds; absent or
//     both false = not marked yet.
//
// Migration 012 (netlify/functions/lib/migrations/012-contact-kinds.js) gave
// every contact its kind. The browser's listener (apps/web/src/data/contacts.js)
// and the server readers read records through normalizeContact(), so a record
// written before the migration reads the same way.
import { CONTACT_ROLES, AGENCY_ROLES, FOOTBALL_SIDES } from './constants.js';
import type { ContactKind, FootballSide } from './constants.js';

type Rec = Record<string, unknown> | null | undefined;
export interface Football { men: boolean; women: boolean }

const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 'agency' or 'club' (the default when kind is absent or unknown). */
export function contactKind(c: Rec): ContactKind {
  return c && c.kind === 'agency' ? 'agency' : 'club';
}
export const isAgencyContact = (c: Rec): boolean => contactKind(c) === 'agency';
export const isClubContact = (c: Rec): boolean => contactKind(c) === 'club';

/** A kind from any input ('agency', 'Agency', ' club '…); anything else is 'club'. */
export const toContactKind = (v: unknown): ContactKind => (s(v).toLowerCase() === 'agency' ? 'agency' : 'club');

/** The roles of a kind: CONTACT_ROLES at a club, AGENCY_ROLES at an agency. */
export const contactRolesFor = (kind: unknown): readonly string[] => (toContactKind(kind) === 'agency' ? AGENCY_ROLES : CONTACT_ROLES);

/** Whether a role may be stored on a contact of this kind ('' always may). */
export const roleFitsKind = (role: unknown, kind: unknown): boolean => !s(role) || contactRolesFor(kind).includes(s(role));

/** The men's / women's football flags of a contact; absent → both false. */
export function footballOf(c: Rec): Football {
  const f = c && c.football && typeof c.football === 'object' ? c.football as Record<string, unknown> : {};
  return { men: f.men === true, women: f.women === true };
}
export const footballMarked = (c: Rec): boolean => { const f = footballOf(c); return f.men || f.women; };
/** The sides a contact works in, in order: [], ['men'], ['women'] or ['men', 'women']. */
export const footballSides = (c: Rec): FootballSide[] => { const f = footballOf(c); return FOOTBALL_SIDES.filter((k) => f[k]); };

/**
 * The flags a write asks for, each one on its own: { men: true } sets men and
 * leaves women as it was. Also takes 'men' | 'women' | 'both' | 'none' and a
 * list ['men', 'women'], which set both flags. null when the value says nothing.
 */
export function footballPatch(v: unknown): Partial<Football> | null {
  if (Array.isArray(v)) {
    const list = v.map((x) => s(x).toLowerCase());
    if (list.some((x) => !(FOOTBALL_SIDES as readonly string[]).includes(x))) return null;
    return { men: list.includes('men'), women: list.includes('women') };
  }
  if (typeof v === 'string') {
    const w = s(v).toLowerCase();
    if (w === 'men') return { men: true, women: false };
    if (w === 'women') return { men: false, women: true };
    if (w === 'both') return { men: true, women: true };
    if (w === 'none' || w === '') return { men: false, women: false };
    return null;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const given = FOOTBALL_SIDES.filter((k) => k in o);
    if (!given.length || given.some((k) => typeof o[k] !== 'boolean')) return null;
    return Object.fromEntries(given.map((k) => [k, o[k] as boolean])) as Partial<Football>;
  }
  return null;
}

/** The organisation a contact belongs to: the agency's name, or the club's. */
export const contactOrgName = (c: Rec): string => (isAgencyContact(c) ? s(c && c.agencyName) : s(c && c.clubName));

/** A contact as every reader sees it: kind, agencyName and football always present. */
export function normalizeContact<T extends Record<string, unknown>>(c: T): T & { kind: ContactKind; agencyName: string; football: Football } {
  return { ...c, kind: contactKind(c), agencyName: s(c.agencyName), football: footballOf(c) };
}

const CLUB_ONLY = ['clubName', 'clubId', 'league', 'leagueCountry', 'leagueTier', 'leagueManual'] as const;

/**
 * Shapes a write to a contact (the Contacts screen's save, Golda's create and
 * update). `before` is the stored record on an update, null on a create.
 *  - kind: taken from the write, else from the record; a create always gets one.
 *  - agency: the club fields are emptied (clubName, clubId, clubIsYouth, the
 *    league), and a clubName given with an agency (or the club of a contact
 *    switched to an agency) becomes its agencyName when none is given.
 *  - club: agencyName is emptied when the kind is written.
 *  - football: merged flag by flag onto the record's flags.
 * Throws on a football value it cannot read or a role that does not fit the kind.
 */
export function shapeContactWrite(data: Record<string, unknown>, before: Rec = null): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  const kindWritten = 'kind' in data || !before;
  const kind = 'kind' in data ? toContactKind(data.kind) : contactKind(before);
  if (kindWritten) out.kind = kind;
  if (kind === 'agency') {
    const switched = !!before && kindWritten && contactKind(before) === 'club';
    if (kindWritten || 'clubName' in data) {
      const storedAgency = 'agencyName' in data ? '' : s(before && before.agencyName);
      const named = s(data.agencyName) || storedAgency;
      const storedClub = switched ? s(before && before.clubName) : '';
      const fromClub = s(data.clubName) || storedClub;
      if (!named && fromClub) out.agencyName = fromClub;
      Object.assign(out, Object.fromEntries(CLUB_ONLY.map((k) => [k, ''])), { clubIsYouth: false });
    }
  } else if (kindWritten) {
    out.agencyName = '';
  }
  if ('agencyName' in out) out.agencyName = s(out.agencyName);
  if ('football' in data) {
    const patch = footballPatch(data.football);
    if (!patch) throw new Error('football must be { men: true|false, women: true|false } (either flag alone is fine)');
    out.football = { ...footballOf(before), ...patch };
  }
  const storedRole = kindWritten && before ? before.contactRole : undefined;
  const role = 'contactRole' in data ? data.contactRole : storedRole;
  if (role !== undefined && !roleFitsKind(role, kind)) {
    const whose = kind === 'agency' ? 'an agency' : 'a club';
    throw new Error(`contactRole of ${whose} contact must be one of: ${contactRolesFor(kind).join(', ')}`);
  }
  return out;
}

export interface ContactFilter { kind?: ContactKind | ''; football?: FootballSide | ''; term?: string }

/**
 * The Contacts screen's filter: the tab's kind, the football chip ('men' shows
 * contacts marked men, 'women' those marked women; unmarked ones only under
 * all) and the search words over the organisation, name, role and phone.
 */
export function contactMatches(c: Rec, { kind = '', football = '', term = '' }: ContactFilter = {}): boolean {
  if (!c) return false;
  if (kind && contactKind(c) !== kind) return false;
  if (football && !footballOf(c)[football]) return false;
  const q = s(term).toLowerCase();
  if (!q) return true;
  const hay = [contactOrgName(c), s(c.contactName), s(c.contactRole), s(c.contactPhone)].join(' ').toLowerCase();
  // Splits the search on runs of whitespace: "hapoel  sd" → ["hapoel", "sd"]; "hapoel" stays one word.
  // https://regex101.com/?regex=%5Cs%2B&testString=hapoel%20%20sd
  return q.split(/\s+/).every((w) => hay.includes(w));
}

