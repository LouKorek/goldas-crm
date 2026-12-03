import { addNetworkFixtures } from './fixtures-network.js';
import { addWave5Fixtures } from './fixtures-wave5.js';
import { clubKey, pickDealMoney, stripDealMoney } from '@goldas/domain';
const CLUBS = ['מכבי חיפה', 'הפועל באר שבע', 'בית"ר ירושלים', 'מכבי תל אביב', 'Real Betis', 'FC Porto'];
const CLUB_KEYS = CLUBS.map(clubKey);
const POS = ['GK', 'CB', 'RB', 'LB', 'DM', 'CM', 'AM', 'RW', 'LW', 'ST'];
const ST = ['Not Contacted', 'Waiting Response', 'Initial Talks', 'Mandate Received', 'Offered to Club', 'Negotiation'];
const CATS = ['men', 'women', 'youth', 'jewish'];
const NAMES = ['Daniel de la Cruz', 'עומרי תקלה', 'Lucas Silva', 'דן רינגל', 'Maya Cohen', 'נועה לוי', 'Ethan Gold', 'יואב מזרחי'];
const players = [
  ...Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, stage: 'tracking', category: CATS[i % 4], playerName: `${NAMES[i % 8]} ${i}`, gender: i % 4 === 1 ? 'Women' : 'Men',
    status: ST[i % ST.length], primaryPosition: POS[i % 10], dob: `${1998 + (i % 12)}-0${1 + (i % 9)}-1${i % 9}`, currentClub: CLUBS[i % 6], height: String(170 + i), foot: 'Right',
    agentName: 'Agent X', agentPhone: '+380950663545', salary: '1000', nationalities: ['Israel'], leagueCountry: 'Israel', leagueTier: 'Tier 1', league: 'Israel 1' })),
  // Older candidates saved before the market field existed.
  { id: 'old1', stage: 'tracking', playerName: 'Legacy Man', gender: 'Men', status: 'Not Contacted', primaryPosition: 'CB' },
  // A stale stored stage (status says in talks) and a real "Not relevant".
  { id: 'stale1', stage: 'not_relevant', category: 'men', playerName: 'Stale Stage', gender: 'Men', status: 'Initial Talks', primaryPosition: 'RW' },
  { id: 'gone1', stage: 'not_relevant', category: 'men', playerName: 'Gone Player', gender: 'Men', status: 'Not Relevant', primaryPosition: 'LB' },
  { id: 'old2', stage: 'in_process', playerName: 'Legacy Woman', gender: 'Women', status: 'Initial Talks', primaryPosition: 'ST' },
  // Represented players for the checklist card and the score on the players list:
  // r1 added last week (onboarding), r2 a complete veteran, r3 a veteran with gaps whose games do not reach the calendar.
  ...(() => {
    const FILE = [{ name: 'doc', fileId: 'f-demo', type: 'application/pdf', uploadedAt: '2026-01-01' }];
    const base = { stage: 'represented', gender: 'Men', contractStatus: 'Under Contract', contractEnd: '2027-06-30', reprEnd: '2027-06-30', passportExpiry: '2030-01-01', dob: '2006-04-12',
      primaryPosition: 'CM', currentClub: 'מכבי חיפה', foot: 'Right', nationalities: ['Israel'], leagueCountry: 'Israel', leagueTier: 'Tier 1', reprFiles: FILE, passportFiles: FILE, photoFiles: FILE,
      videoLink: 'https://youtu.be/demo', ifaTeamUrl: 'https://www.football.org.il/players/player/?player_id=1', profileLink: 'https://www.transfermarkt.com/x/profil/spieler/1', siteCard: { on: true, checkedAt: '2026-11-20' }, createdAt: '2024-03-01T10:00:00Z' };
    return [
      { ...base, id: 'r1', fullName: 'Noam Barzilai', createdAt: new Date(Date.now() - 6 * 86400000).toISOString(), reprFiles: [], photoFiles: [], passportFiles: [], videoLink: '', ifaTeamUrl: '', profileLink: '', siteCard: { on: false, checkedAt: '2026-11-20' }, foot: '' },
      { ...base, id: 'r2', fullName: 'Gavin Karam' },
      { ...base, id: 'r3', fullName: 'Yair Shemesh', videoLink: '', contractEnd: '', siteCard: undefined },
    ];
  })(),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, stage: 'represented', category: 'men', fullName: `שחקן מיוצג ${i}`, gender: 'Men', primaryPosition: POS[i], currentClub: CLUBS[i % 6], contractStatus: 'Under Contract', contractEnd: '2027-06-30', dob: '2002-01-01', ...(i === 1 ? { goldaAccess: true, goldaPhone: '0521234567', goldaWeek: true, goldaMatchWish: true } : {}), ...(i === 3 ? { goldaAccess: true, goldaPhone: '0527654321', goldaWeek: false, goldaTrainingReminder: false, goldaMatchWish: false, goldaSendsStoppedAt: '2026-11-22T18:40:00.000Z' } : {}) })),
  // A represented minor, for the agreement dialog (the parent and the player both sign): /players/m1.
  { id: 'm1', stage: 'represented', category: 'youth', fullName: 'יואב כהן', gender: 'Men', primaryPosition: 'CM', currentClub: CLUBS[0], currentClubIsYouth: true, contractStatus: 'Under Contract', dob: '2011-06-01' },
];
// The monthly report: p1 has a draft for the last full month (the month the dialog opens on).
const LAST_MONTH = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - 1, 15).toISOString().slice(0, 7); })();
Object.assign(players.find((p) => p.id === 'p1'), { monthlyReports: { [LAST_MONTH]: {
  did: ['שיחה עם המאמן על הדקות שלו ועל ההתקדמות באימונים', 'פגישה עם ההורים לסיכום תחילת העונה', 'שלחנו קטעי וידאו מעודכנים לשני סקאוטים בחו"ל'],
  next: 'בחודש הבא נמשיך לעקוב אחרי הדקות שלו בליגה, ונקבע איתכם שיחה קצרה באמצע החודש.', status: 'draft', by: 'owner@example.com', at: '2026-11-02T09:00:00Z' } } });
// p1's signed representation agreement (dev/mock-agreements.js "s1"), filed in his documents as the server files it.
players.find((p) => p.id === 'p1').reprFiles = [{ fileId: 'agr_s1', name: 'הסכם ייצוג - שחקן מיוצג 1 - 2025-06-01.pdf', originalName: 'agreement.pdf', type: 'application/pdf', size: 48211, uploadedAt: '2025-06-01T10:00:00Z', expiresAt: '2026-06-30', agreementId: 's1' }];
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
// Payments on deals (Finance screen): paid, one partial, one late, one due
// this week, two currencies, and an unpaid one on a Not Relevant deal.
const pay = (id, amount, currency, due, extra = {}) => ({
  id, label: '', amount, currency, dueDate: day(due), payer: { kind: 'club', name: '' }, paidAt: null, paidAmount: null, note: '',
  createdBy: 'lou@example.com', createdAt: '2026-09-01T09:00:00Z', ...extra,
});
const PAYMENTS = {
  d8: [
    pay('pay_a', 8000, 'EUR', -60, { label: 'עמלה — תשלום ראשון', payer: { kind: 'club', name: CLUBS[0] }, paidAt: day(-57) }),
    pay('pay_b', 6000, 'EUR', -5, { label: 'עמלה — תשלום שני', payer: { kind: 'club', name: CLUBS[0] } }),
    pay('pay_c', 6000, 'EUR', 120, { label: 'עמלה — תשלום שלישי', payer: { kind: 'club', name: CLUBS[0] } }),
  ],
  d5: [
    pay('pay_d', 12000, 'ILS', -35, { label: 'דמי חתימה', payer: { kind: 'player', name: 'שחקן' }, paidAt: day(-30) }),
    pay('pay_e', 30000, 'ILS', 3, { label: 'עמלה', payer: { kind: 'club', name: CLUBS[5 % 6] } }),
    pay('pay_f', 15000, 'ILS', 25, { label: 'בונוס הופעות', paidAt: day(-2), paidAmount: 5000 }),
  ],
  d3: [pay('pay_g', 4000, 'EUR', 40, { label: 'עמלה' })],
  d9: [pay('pay_h', 5000, 'EUR', -10, { label: 'עמלה' })],
};
export const FIXTURES = {
  players,
  meetings: [
    { id: 'm1', title: "Gold A&S | Harwin's (Jonah)", date: day(0), time: '21:00', endTime: '21:45', location: '', notes: '', linkedPlayers: ['p1'], guests: ['Jonah'], meetUrl: 'https://meet.google.com/abc-defg-hij' },
    { id: 'm2', title: "Gold A&S | Dubinsky's (Shay)", date: day(1), time: '18:00', endTime: '18:45', location: 'G כוכב הצפון', linkedPlayers: [] },
    { id: 'm3', title: 'כנס סוכנים', date: day(2), endDate: day(3), allDay: true, location: 'תל אביב' },
  ],
  deals: [
    ...Array.from({ length: 8 }, (_, i) => ({ id: `d${i}`, playerId: `c${i}`, playerName: players[i].playerName, clubName: CLUBS[(i + 2) % 6], stage: ST[i % 6], enteredStageAt: '2026-10-01', createdAt: '2026-09-01' })),
    { id: 'd8', playerId: 'p2', playerName: 'שחקן מיוצג 2', clubName: CLUBS[0], stage: 'Contract Signed', enteredStageAt: '2026-08-01', createdAt: '2026-06-01' },
    { id: 'd9', playerId: 'p3', playerName: 'שחקן מיוצג 3', clubName: CLUBS[1], stage: 'Not Relevant', enteredStageAt: '2026-10-20', createdAt: '2026-07-01', closedAt: '2026-10-20T10:00:00Z' },
  ].map((d) => ({ ...d, payments: PAYMENTS[d.id] || [] })),
  club_requirements: Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, clubName: CLUBS[i], gender: i % 2 ? 'Women' : 'Men', requiredPosition: POS[i], status: 'open', validUntil: '2026-12-31', ageMin: 18, ageMax: 28, salary: '2000',
    ...(i === 0 ? { scouting: { at: '2026-11-15T08:31:00Z', candidates: [
      { name: 'Ido Shahar', age: 24, position: 'GK', club: 'Hapoel Hadera', why: 'חוזה מסתיים ביוני 2027, שוער ראשון בליגת העל, 11 שערים נקיים העונה', link: 'https://www.transfermarkt.com/ido-shahar/profil/spieler/1' },
      { name: 'Tomer Levi', age: 21, position: 'GK', club: 'Maccabi Petah Tikva U21', why: 'שוער שני, מחפש דקות; מועמד להשאלה', link: 'https://www.transfermarkt.com/tomer-levi/profil/spieler/2' },
    ] } } : {}) })),
  // Matches with per-match player data (playerStats) for p1 across two seasons,
  // one played match without data, and one upcoming.
  matches: [
    ...[[-150, 0, 0, 0, null], [-140, 15, 0, 0, 6], [-120, 90, 1, 0, 7.5], [-96, 72, 0, 1, 6.5], [-82, 90, 2, 1, 8.5], [-68, 0, 0, 0, null],
      [-54, 64, 0, 0, 6], [-40, 90, 0, 2, 7], [-26, 81, 1, 0, 7], [-12, 90, 0, 0, 6.5], [-5, 30, 0, 0, null]].map(([d, minutes, goals, assists, rating], i) => ({
      id: `x${i}`, date: day(d), time: '19:30', homeTeam: CLUBS[i % 6], awayTeam: CLUBS[(i + 3) % 6], source: i % 2 ? 'ifa' : 'manual', linkedPlayers: ['p1', 'p2'],
      watchedBy: i === 9 ? 'Lou, Dana' : '', competition: i % 3 === 0 ? 'ליגת העל' : '',
      playerStats: { p1: { minutes, goals, assists, ...(rating ? { rating } : {}), ...(i === 4 ? { note: 'Two goals and an assist, best game of the season.' } : {}), by: 'owner@example.com', at: '2026-11-01T08:00:00Z' },
        ...(i === 9 ? { p2: { minutes: 0 } } : {}) },
    })),
    { id: 'x20', date: day(-1), time: '20:00', homeTeam: CLUBS[0], awayTeam: CLUBS[1], source: 'ifa', linkedPlayers: ['p1', 'p3'], watchedBy: 'Lou' },
    { id: 'x21', date: day(4), time: '18:00', homeTeam: CLUBS[2], awayTeam: CLUBS[0], source: 'ifa', linkedPlayers: ['p1'] },
  ],
  // k0 and k4 have e-mail addresses, so the harness shows their mail (dev/mock-mail.js).
  contacts: [...Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, clubName: CLUBS[i], contactName: `איש קשר ${i}`, contactRole: 'Sporting Director', contactPhone: '+972501234567',
    // Men's / women's football (contacts.football): k0 men, k1 women, k2 both, the rest not marked; k3 has no kind (a record from before migration 012).
    ...(i === 3 ? {} : { kind: 'club' }),
    ...(i === 0 ? { football: { men: true, women: false } } : i === 1 ? { football: { men: false, women: true } } : i === 2 ? { football: { men: true, women: true } } : {}),
    contactEmail: i === 0 ? 'sd@maccabi-haifa.co.il' : i === 4 ? 'scouting@realbetis.es' : '',
    // Touches (Golda's outreach drafts that went out, and calls and meetings added by hand): k0 has three, k4 one, the rest none.
    ...(i === 0 ? { touches: [
      { id: 't1', at: '2026-10-02T09:30:00.000Z', channel: 'call', by: 'owner@example.com', playerId: '', dealId: '', note: 'Introduction call about the summer window' },
      { id: 't2', at: '2026-11-24T16:05:00.000Z', channel: 'whatsapp', by: 'owner@example.com', playerId: 'p1', dealId: '', note: 'הצעת שחקן מיוצג 1 לעמדת הבלם' },
      { id: 't3', at: '2026-11-10T11:00:00.000Z', channel: 'meeting', by: 'owner@example.com', playerId: 'r2', dealId: '', note: 'פגישה במגרש האימונים, ראה את גאבין' },
    ] } : {}),
    ...(i === 4 ? { leagueCountry: 'Spain', touches: [{ id: 't4', at: '2026-11-18T08:00:00.000Z', channel: 'whatsapp', by: 'owner@example.com', playerId: 'r2', dealId: '', note: 'Offered Gavin Karam as a central midfielder' }] } : {}),
  })),
  // Agency contacts (the agencies tab): invented agencies; one marked men, one women, one both, one not marked.
  { id: 'ag0', kind: 'agency', agencyName: 'סוכנות כוכבי הצפון', contactName: 'אבי דוגמה', contactRole: 'Agent', contactPhone: '+972501112223', contactEmail: 'avi@north-stars.example', football: { men: true, women: false } },
  { id: 'ag1', kind: 'agency', agencyName: 'Women First Agency', contactName: 'Noa Test', contactRole: 'Agency Owner', contactPhone: '+447700900001', football: { men: false, women: true } },
  { id: 'ag2', kind: 'agency', agencyName: 'סוכנות גול פלוס', contactName: 'דנה ניסיון', contactRole: 'Scout', football: { men: true, women: true },
    touches: [{ id: 't5', at: '2026-11-28T10:00:00.000Z', channel: 'call', by: 'owner@example.com', playerId: 'p1', dealId: '', note: 'Asked about a striker for a client club' }] },
  // An agent moved by migration 012 with no club name: no agency name yet.
  { id: 'ag4', kind: 'agency', agencyName: '', contactName: 'Nathan Example', contactRole: 'Agent', contactPhone: '+61400000001', formerClubName: '' },
  // A long club name, shown in full on the phone card.
  { id: 'cl-long', kind: 'club', clubName: 'Hapoel Kfar Saba Football Club Youth Academy', clubIsYouth: true, league: 'Israel 1st', contactName: 'Idan Example', contactRole: 'Chairman', contactPhone: '+972500000009' },
  { id: 'ag3', kind: 'agency', agencyName: 'Iberia Sports Management', contactName: 'Pablo Ficticio', contactRole: 'Other', contactPhone: '+34600000001' },
  ],
  // Club documents (the club page): the first two with an e-mail domain.
  clubs: CLUBS.map((name, i) => ({ id: `club${i}`, name, key: CLUB_KEYS[i], aliases: [], country: i < 4 ? 'Israel' : '', leagueTier: '', website: '', notes: '', logoUrl: '',
    emailDomain: ['maccabi-haifa.co.il', 'hbs.co.il', '', '', 'realbetisbalompie.es', ''][i] })),
};
// The relationship map's story and a realistic-size book (dev/fixtures-network.js).
addNetworkFixtures(FIXTURES);
// Wave 5: a plan and injuries on p1 and p2, commission terms on deals (dev/fixtures-wave5.js).
addWave5Fixtures(FIXTURES);
// A deal's money (payments, commission terms, fee, salary) lives in its own
// document, deal_money/{id}, as in the app since migration 011: the deals carry
// none, and only an admin's screens load it (dev/mock-dealMoney.js). d9 still
// carries its payments on the deal too, as a deal written before the migration
// ran would: listenDeals drops them for a manager (scripts/money-harness-check.mjs).
FIXTURES.deal_money = FIXTURES.deals.map((d) => ({ id: d.id, dealId: d.id, ...pickDealMoney(d) }));
FIXTURES.deals = FIXTURES.deals.map((d) => (d.id === 'd9' ? d : stripDealMoney(d)));
// The recycle bin (/dev/app.html?path=/recycle): one soft-deleted record of several kinds,
// added last so no other fixture builds on them; every other listener drops them (dev/mock-db.js).
const GONE = { deletedAt: '2026-11-28T09:15:00.000Z', deletedBy: 'owner@example.com' };
FIXTURES.clubs.push({ id: 'club-gone', name: 'Hapoel Example', key: clubKey('Hapoel Example'), aliases: [], ...GONE });
FIXTURES.deals.push({ id: 'd-gone', playerId: 'c3', playerName: 'דן רינגל 3', clubName: 'FC Porto', stage: 'Initial Talks', enteredStageAt: '2026-10-01', ...GONE });
FIXTURES.contacts.push({ id: 'k-gone', kind: 'club', clubName: 'Real Betis', contactName: 'Removed Contact', contactRole: 'Scout', ...GONE });
FIXTURES.matches.push({ id: 'mt-gone', homeTeam: 'מכבי חיפה', awayTeam: 'FC Porto', date: '2026-11-20', ...GONE });
FIXTURES.meetings.push({ id: 'm-gone', title: 'Old meeting', date: '2026-11-21', ...GONE });
