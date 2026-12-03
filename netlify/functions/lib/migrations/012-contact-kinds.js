// 012 — the contacts book holds two kinds of people: at a club and at an
// agency (packages/domain/src/contacts.ts). Until now an agent was a contact
// with contactRole 'Agent', and the agency's name sat in clubName.
//
//   contactRole 'Agent'  → kind 'agency', agencyName = the clubName it had;
//                          clubName and clubId leave the record, so no club
//                          page, club brief or club list counts the agent as
//                          club staff; the old values stay on the record as
//                          formerClubName / formerClubId (nothing is lost).
//   any other contact    → kind 'club' (the fields it has stay as they are).
//
// Every contact it touches gets kindMigratedBy: '012-contact-kinds', which is
// what reverse(store) undoes. Deleted contacts (the recycle bin) move too, so a
// restore brings back the same shape. The football flags are not guessed: a
// contact stays unmarked until someone marks it.
//
// Idempotent: a contact that already has a kind ('club' or 'agency') is never
// written, so a second plan writes nothing. reverse(store) is the way back
// (docs/runbooks.md).
const id = '012-contact-kinds';
const title = 'אנשי קשר: מועדונים וסוכנויות (סוכנים עוברים ללשונית הסוכנויות)';
const NOTES_MAX = 30;
const KINDS = new Set(['club', 'agency']);

const s = (v) => (typeof v === 'string' ? v.trim() : '');
const label = (c) => s(c.contactName) || s(c.clubName) || c.id;

async function plan(store) {
  const contacts = await store.load('contacts');
  const writes = [];
  const notes = [];
  const counts = { contacts: contacts.length, agency: 0, club: 0, alreadyKind: 0 };
  for (const c of contacts) {
    if (KINDS.has(c.kind)) { counts.alreadyKind += 1; continue; }
    if (s(c.contactRole) === 'Agent') {
      counts.agency += 1;
      const club = s(c.clubName);
      const patch = { kind: 'agency', agencyName: s(c.agencyName) || club, kindMigratedBy: id };
      if (c.clubName !== undefined) { patch.formerClubName = c.clubName; patch.clubName = store.deleteField(); }
      if (c.clubId !== undefined) { patch.formerClubId = c.clubId; patch.clubId = store.deleteField(); }
      writes.push(['contacts', c.id, patch, true]);
      if (notes.length < NOTES_MAX) notes.push(`${label(c)}: סוכן — עובר לסוכנויות${club ? ` (סוכנות: ${club})` : ''}`);
    } else {
      counts.club += 1;
      writes.push(['contacts', c.id, { kind: 'club', kindMigratedBy: id }, true]);
    }
  }
  if (counts.agency > NOTES_MAX) notes.push(`ועוד ${counts.agency - NOTES_MAX} סוכנים`);
  const report = {
    summary: `${counts.agency} סוכנים עוברים ללשונית הסוכנויות (שם המועדון שלהם נהיה שם הסוכנות ונשמר גם כ-formerClubName); ${counts.club} אנשי קשר מסומנים כאנשי מועדון${counts.alreadyKind ? `; ${counts.alreadyKind} כבר מסומנים` : ''}.`,
    counts,
    notes,
  };
  return { report, writes };
}

/**
 * The way back (docs/runbooks.md): every contact 012 wrote loses kind and kindMigratedBy; an agent gets
 * clubName / clubId back from formerClubName / formerClubId, and agencyName leaves it when it is still the
 * name 012 gave it (a name typed later is kept). Contacts added as agencies after 012 are left as they are.
 * Running it twice is harmless. → { report, writes } like plan; run the writes with store.set and store.flush.
 */
async function reverse(store) {
  const contacts = await store.load('contacts');
  const writes = [];
  let agents = 0;
  let clubs = 0;
  for (const c of contacts) {
    if (c.kindMigratedBy !== id) continue;
    const patch = { kind: store.deleteField(), kindMigratedBy: store.deleteField() };
    if (c.kind === 'agency' || c.formerClubName !== undefined || c.formerClubId !== undefined) {
      agents += 1;
      if (c.formerClubName !== undefined) { patch.clubName = c.formerClubName; patch.formerClubName = store.deleteField(); }
      if (c.formerClubId !== undefined) { patch.clubId = c.formerClubId; patch.formerClubId = store.deleteField(); }
      if (c.agencyName !== undefined && s(c.agencyName) === s(c.formerClubName)) patch.agencyName = store.deleteField();
    } else {
      clubs += 1;
    }
    writes.push(['contacts', c.id, patch, true]);
  }
  return { report: { summary: `${agents} סוכנים חוזרים לשדה המועדון; ${clubs} אנשי קשר של מועדונים מאבדים את הסימון.`, counts: { agents, clubs }, notes: [] }, writes };
}

module.exports = { id, title, plan, reverse };
