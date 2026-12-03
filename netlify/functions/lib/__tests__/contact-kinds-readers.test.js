// The server's readers of the contacts book after it got two kinds (club and
// agency, packages/domain/src/contacts.ts; migration 012): a club's brief, a
// club search and the mail book never count an agency contact as club staff,
// and Golda's generic contact tools create, find and change agency contacts
// and the men's / women's football flags. Invented people and clubs only.
const test = require('node:test');
const assert = require('node:assert/strict');
delete process.env.SCRAPER_API_KEY;
const { fakeDb, stubFirestore } = require('./fake-firestore.js');

const admin = stubFirestore(() => null);
const { createTools, systemPrompt } = require('../wa-agent.js');
const { clubBriefOf } = require('../golda-briefs.js');
const { buildBook } = require('../mail-store.js');
const projects = require('../golda-projects.js');
const excel = require('../golda-excel.js');

const LOU = { email: 'lou@example.test', name: 'לו', role: 'admin', phone: '972500000001' };
const tools = (db, identity = LOU) => createTools({ db, admin, identity, media: null, session: { turn: 1 }, assistantName: 'גולדה', channel: 'whatsapp' });
const NOW = new Date('2026-12-03T08:00:00Z');

const CONTACTS = () => ({
    sd: { kind: 'club', contactName: 'Dana Example', clubName: 'Hapoel Fictiva', clubId: 'hf', contactRole: 'Sporting Director', contactPhone: '+35700000001', contactEmail: 'dana@hapoel-fictiva.example' },
    // An agent whose record still names the club (written by an old tab): still not club staff.
    ag: { kind: 'agency', contactName: 'Avi Sample', agencyName: 'Sample Sports Agency', clubName: 'Hapoel Fictiva', contactRole: 'Agent', contactEmail: 'avi@sample-agency.example', football: { men: true, women: false } },
    legacy: { contactName: 'Old Record', clubName: 'Beitar Fictiva', contactRole: 'Head Coach' },
});
const contactRows = () => Object.entries(CONTACTS()).map(([id, c]) => ({ id, ...c }));
const seed = () => fakeDb({
  clubs: { hf: { name: 'Hapoel Fictiva', key: 'hapoel fictiva', country: 'Cyprus', emailDomain: 'hapoel-fictiva.example' } },
  contacts: CONTACTS(),
  players: {}, deals: {}, club_requirements: {}, matches: {}, meetings: {},
});

test('a club\'s brief lists the club\'s own people, never an agency contact', () => {
  const contacts = contactRows();
  const brief = clubBriefOf({ players: [], requirements: [], deals: [], matches: [], meetings: [], contacts }, 'Hapoel Fictiva', NOW);
  assert.deepEqual(brief.contacts.map((c) => c.name), ['Dana Example']);
});

test('a club search offers the club\'s contact, never an agent with the club\'s name on him', async () => {
  const db = fakeDb({
    clubs: { hf: { name: 'Hapoel Fictiva', key: 'hapoel fictiva', country: 'Cyprus' } },
    contacts: { ag: { kind: 'agency', contactName: 'Avi Sample', agencyName: 'Sample Sports Agency', clubName: 'Hapoel Fictiva', contactRole: 'Agent', contactPhone: '+35700000009' } },
    club_requirements: {},
  });
  const out = await projects._internal.crmClubsFor(db, { player: { id: 'p1', gender: 'Men' }, country: 'Cyprus', now: NOW });
  const hf = out.find((c) => c.name === 'Hapoel Fictiva');
  assert.ok(hf, JSON.stringify(out));
  assert.ok(!hf.contactId, 'the agent is not the club\'s contact');
});

test('the mail book: an agency contact\'s address is matched to him, and joins no club', () => {
  const contacts = contactRows();
  const book = buildBook({ contacts, clubs: [{ id: 'hf', name: 'Hapoel Fictiva', key: 'hapoel fictiva' }], deals: [], players: [], own: 'office@agency.example' });
  assert.deepEqual(book.emails.get('avi@sample-agency.example'), [{ contactId: 'ag', clubId: null }]);
  assert.deepEqual(book.emails.get('dana@hapoel-fictiva.example'), [{ contactId: 'sd', clubId: 'hf' }]);
});

test('Golda creates an agency contact: kind agency, the agency\'s name, no club; football flags as given', async () => {
  const db = seed();
  const r = await tools(db).run('create', { collection: 'contacts', data: { kind: 'agency', contactName: 'Noa Test', clubName: 'Women First Agency', contactRole: 'Agency Owner', football: { women: true } } });
  assert.equal(r.created, true);
  const c = db.read('contacts', r.id);
  assert.equal(c.kind, 'agency');
  assert.equal(c.agencyName, 'Women First Agency');
  assert.equal(c.clubName, '', 'an agency contact carries no club');
  assert.deepEqual(c.football, { men: false, women: true });
  // A new contact with no kind is a club contact.
  const k = await tools(db).run('create', { collection: 'contacts', data: { contactName: 'Club Person', clubName: 'Maccabi Fictiva', contactRole: 'Scout' } });
  assert.equal(db.read('contacts', k.id).kind, 'club');
});

test('Golda refuses a role that does not fit the kind, and an unknown kind', async () => {
  const db = seed();
  await assert.rejects(tools(db).run('create', { collection: 'contacts', data: { kind: 'agency', contactName: 'X', contactRole: 'Head Coach' } }), /Agent, Agency Owner, Scout, Other/);
  await assert.rejects(tools(db).run('create', { collection: 'contacts', data: { kind: 'scouts', contactName: 'X' } }), /kind must be one of: club, agency/);
  await assert.rejects(tools(db).run('update', { collection: 'contacts', id: 'sd', data: { kind: 'agency' } }), /contactRole of an agency contact/);
});

test('Golda finds agency contacts by the agency\'s name and reports kind, agency and football', async () => {
  const db = seed();
  const found = await tools(db).run('search', { query: 'Sample Sports', collection: 'contacts' });
  assert.equal(found.length, 1);
  assert.deepEqual({ ...found[0] }, { collection: 'contacts', id: 'ag', clubName: 'Hapoel Fictiva', contactName: 'Avi Sample', contactRole: 'Agent', kind: 'agency', agencyName: 'Sample Sports Agency', football: 'men' });
  const listed = await tools(db).run('list', { collection: 'contacts', where: [{ field: 'kind', op: 'eq', value: 'agency' }], fields: ['contactName', 'agencyName', 'football'] });
  assert.deepEqual(listed.rows, [{ id: 'ag', contactName: 'Avi Sample', agencyName: 'Sample Sports Agency', football: { men: true, women: false } }]);
  // A record from before migration 012 reads as a club contact.
  const clubs = await tools(db).run('list', { collection: 'contacts', where: [{ field: 'kind', op: 'eq', value: 'club' }] });
  assert.deepEqual(clubs.rows.map((x) => x.id).sort(), ['legacy', 'sd']);
  assert.equal((await tools(db).run('get', { collection: 'contacts', id: 'legacy' })).kind, 'club');
});

test('Golda sets each football flag on its own, and moves a contact between the tabs', async () => {
  const db = seed();
  await tools(db).run('update', { collection: 'contacts', id: 'ag', data: { football: { women: true } } });
  assert.deepEqual(db.read('contacts', 'ag').football, { men: true, women: true });
  await tools(db).run('update', { collection: 'contacts', id: 'ag', data: { football: { men: false } } });
  assert.deepEqual(db.read('contacts', 'ag').football, { men: false, women: true });
  // Club → agency: the club becomes the agency's name, the club fields go.
  await tools(db).run('update', { collection: 'contacts', id: 'legacy', data: { kind: 'agency', contactRole: 'Scout' } });
  const moved = db.read('contacts', 'legacy');
  assert.deepEqual([moved.kind, moved.agencyName, moved.clubName], ['agency', 'Beitar Fictiva', '']);
});

test('Golda\'s prompt names both kinds, their roles and the football flags', () => {
  const p = systemPrompt('גולדה', LOU);
  assert.match(p, /kind \(club\|agency/);
  assert.match(p, /Agent\|Agency Owner\|Scout\|Other/);
  assert.match(p, /football \{men: bool, women: bool\}/);
});

test('the Excel of contacts: kind, club or agency, and football in the file\'s words', async () => {
  const db = seed();
  const rows = await excel._internal.readSource(db, 'contacts', { today: '2026-12-03', now: NOW, lang: 'he' });
  const ag = rows.find((r) => r.id === 'ag');
  assert.deepEqual([ag.kind, ag.organization, ag.football, ag.footballMen], ['agency', 'Sample Sports Agency', 'men', true]);
  assert.equal(rows.find((r) => r.id === 'legacy').kind, 'club');
  assert.deepEqual(excel._internal.SOURCE.contacts.columns, ['contactName', 'kind', 'organization', 'contactRole', 'football', 'contactPhone', 'contactEmail']);
});
