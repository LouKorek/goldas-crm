// The video harness's agency book (dev/video.html, vite.video.config.js): a
// fictional football agency's CRM as it would look on a busy, well-run day.
// Every person here is invented (players, agents, club staff, the team); the
// clubs are real clubs. All dates are relative to today, so the book always
// looks current. Names that a user typed are in Latin letters and the notes in
// English, with a few Hebrew club names, as an Israeli agency writes them.
// Nothing here reaches production: the page keeps it in memory.
import { clubKey, pickDealMoney, stripDealMoney } from '@goldas/domain';
import { Timestamp } from './demo-timestamp.js';

// ── Time ────────────────────────────────────────────────────────────────────
const NOW = Date.now();
const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** A calendar day `n` days from today ('YYYY-MM-DD'). */
export const day = (n) => local(new Date(NOW + n * DAY));
/** An ISO moment `n` days from now at hh:mm local time. */
const at = (n, hm = '10:00') => { const d = new Date(NOW + n * DAY); const [h, m] = hm.split(':').map(Number); d.setHours(h, m, 0, 0); return d.toISOString(); };
const ts = (n, hm) => Timestamp.fromDate(at(n, hm));
const minsAgo = (m) => Timestamp.fromMillis(NOW - m * 60e3);
/** A birth date: the birthday `inDays` days from today (negative = already passed) is the player's `years`th. */
const born = (years, inDays) => { const d = new Date(NOW + inDays * DAY); d.setFullYear(d.getFullYear() - years); return local(d); };
const LAST_MONTH = (() => { const d = new Date(NOW); return local(new Date(d.getFullYear(), d.getMonth() - 1, 15)).slice(0, 7); })();
const seasonStart = (() => { const d = new Date(NOW); const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return `${y}`; })();

// ── The team ────────────────────────────────────────────────────────────────
export const DEMO_USER = { email: 'lou@gold-as.com', name: 'Lou Korek', role: 'admin' };
export const DEMO_TEAM = [
  DEMO_USER,
  { email: 'maya@gold-as.com', name: 'Maya Adler', role: 'manager' },
  { email: 'daniel@gold-as.com', name: 'Daniel Ross', role: 'manager' },
  { email: 'noa@gold-as.com', name: 'Noa Peretz', role: 'viewer' },
];
const LOU = DEMO_USER.email, MAYA = 'maya@gold-as.com', DANIEL = 'daniel@gold-as.com';

// A small deterministic random, so the book is the same on every load.
let seed = 11;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = (list) => list[Math.floor(rnd() * list.length)];

// ── Documents (the viewer opens them: a small PDF or a picture) ─────────────
const files = [];
const chunks = {};
function pdf(title, lines) {
  const esc = (s) => String(s).replace(/[\\()]/g, (c) => `\\${c}`);
  const body = [`BT /F1 20 Tf 60 760 Td (${esc(title)}) Tj ET`, ...lines.map((l, i) => `BT /F1 12 Tf 60 ${720 - i * 20} Td (${esc(l)}) Tj ET`),
    'BT /F1 10 Tf 60 60 Td (Sample document for the product tour. Fictional data.) Tj ET'].join('\n');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const offsets = objs.map((o, i) => { const off = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return off; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return `data:application/pdf;base64,${btoa(out)}`;
}
function portrait(name, tone) {
  const initials = name.split(' ').map((w) => w[0]).slice(0, 2).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tone}"/><stop offset="1" stop-color="#0b2a20"/></linearGradient></defs><rect width="400" height="500" fill="url(#g)"/><circle cx="200" cy="175" r="74" fill="#d9c8a9"/><path d="M58 500c0-112 64-184 142-184s142 72 142 184z" fill="#f4f0e6"/><text x="200" y="468" font-family="Helvetica" font-size="34" font-weight="700" fill="#c9a227" text-anchor="middle">${initials}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}
const fileRef = (id, name, type, dataUrl, uploadedDays, extra = {}) => {
  files.push({ id, name, originalName: name, type, size: Math.round(dataUrl.length * 0.74), parts: 1, uploadedAt: at(uploadedDays), uploadedBy: LOU });
  chunks[`files/${id}/chunks`] = [{ id: '0', data: dataUrl }];
  return { fileId: id, name, originalName: name, type, size: Math.round(dataUrl.length * 0.74), uploadedAt: at(uploadedDays), uploadedBy: LOU, ...extra };
};

// ── Clubs ───────────────────────────────────────────────────────────────────
const CLUB_LIST = [
  ['Maccabi Haifa', 'Israel', 'Tier 1', 'mhaifafc.com', ['מכבי חיפה']],
  ["Hapoel Be'er Sheva", 'Israel', 'Tier 1', 'hbs.co.il', ['הפועל באר שבע']],
  ['Maccabi Tel Aviv', 'Israel', 'Tier 1', 'maccabi-tlv.co.il', ['מכבי תל אביב']],
  ['Hapoel Tel Aviv', 'Israel', 'Tier 1', '', ['הפועל תל אביב']],
  ['Beitar Jerusalem', 'Israel', 'Tier 1', '', ['בית"ר ירושלים']],
  ['Maccabi Netanya', 'Israel', 'Tier 1', '', ['מכבי נתניה']],
  ['Hapoel Haifa', 'Israel', 'Tier 1', '', ['הפועל חיפה']],
  ['Bnei Sakhnin', 'Israel', 'Tier 1', '', ['בני סכנין']],
  ['Ironi Kiryat Shmona', 'Israel', 'Tier 1', '', ['עירוני קריית שמונה']],
  ['Hapoel Jerusalem', 'Israel', 'Tier 1', '', ['הפועל ירושלים']],
  ['Maccabi Petah Tikva', 'Israel', 'Tier 2', '', ['מכבי פתח תקווה']],
  ['Hapoel Ra\'anana', 'Israel', 'Tier 2', '', ['הפועל רעננה']],
  ['Maccabi Kishronot Hadera', 'Israel', 'Tier 1', '', []],
  ['ASA Tel Aviv University', 'Israel', 'Tier 1', '', []],
  ['Real Betis', 'Spain', 'Tier 1', 'realbetisbalompie.es', ['Betis']],
  ['FC Porto', 'Portugal', 'Tier 1', 'fcporto.pt', ['Porto']],
  ['Club Brugge', 'Belgium', 'Tier 1', 'clubbrugge.be', ['Brugge']],
  ['Anderlecht', 'Belgium', 'Tier 1', '', []],
  ['Hertha BSC', 'Germany', 'Tier 2', 'herthabsc.com', ['Hertha Berlin']],
  ['AZ Alkmaar', 'Netherlands', 'Tier 1', '', ['AZ']],
  ['Sturm Graz', 'Austria', 'Tier 1', '', []],
  ['Legia Warsaw', 'Poland', 'Tier 1', '', ['Legia']],
  ['Slavia Prague', 'Czech Republic', 'Tier 1', '', []],
  ['Celtic', 'Scotland', 'Tier 1', '', []],
  ['Olympiacos', 'Greece', 'Tier 1', '', []],
  ['APOEL', 'Cyprus', 'Tier 1', '', []],
  ['Ajax', 'Netherlands', 'Tier 1', '', []],
  ['OL Lyonnes', 'France', 'Tier 1', '', ['Lyon Women']],
  ['Brighton & Hove Albion Women', 'England', 'Tier 1', '', ['Brighton Women']],
  ['Hammarby IF', 'Sweden', 'Tier 1', '', ['Hammarby']],
  ['New York City FC', 'United States', 'Tier 1', '', ['NYCFC']],
];
const clubs = CLUB_LIST.map(([name, country, leagueTier, domain, aliases], i) => ({
  id: `club${i}`, name, key: clubKey(name), aliases, country, leagueTier, website: domain ? `https://${domain}` : '', emailDomain: domain, logoUrl: '', notes: '',
  ...(i === 0 ? { notes: 'Strong relationship with the sporting director. They buy young Israeli midfielders every summer.', trainingCategory: 'II' } : {}),
}));
const clubId = (name) => (clubs.find((c) => c.name === name) || {}).id || '';

// ── Represented players ─────────────────────────────────────────────────────
const BY = LOU;
const AT = at(-12);
const pdfDoc = (id, name, lines, days, extra) => fileRef(id, name, 'application/pdf', pdf(name.replace(/\.pdf$/, ''), lines), days, extra);
function docsFor(p) {
  const slug = p.id.replace('p_', '');
  return {
    contractFiles: p.contractStatus === 'Free' ? [] : [pdfDoc(`f_${slug}_contract`, `${p.fullName} - contract ${p.currentClub}.pdf`, [`Player: ${p.fullName}`, `Club: ${p.currentClub}`, `Ends: ${p.contractEnd}`], -300)],
    passportFiles: [pdfDoc(`f_${slug}_passport`, `${p.fullName} - passport.pdf`, [`Holder: ${p.fullName}`, `Expires: ${p.passportExpiry}`], -400)],
    reprFiles: [pdfDoc(`f_${slug}_repr`, `Representation agreement - ${p.fullName}.pdf`, [`Agency: Gold A&S`, `Player: ${p.fullName}`, `Valid until: ${p.reprEnd}`], -380, { expiresAt: p.reprEnd })],
    photoFiles: [fileRef(`f_${slug}_photo`, `${p.fullName} - photo.svg`, 'image/svg+xml', portrait(p.fullName, p.tone || '#2f6f58'), -200)],
  };
}
const base = (o) => ({
  stage: 'represented', gender: 'Men', contractStatus: 'Under Contract', foot: 'Right', leagueTier: 'Tier 1', leagueCountry: 'Israel',
  passportNumber: '', siteCard: { on: true, checkedAt: day(-3) }, createdAt: at(-420), source: 'manual', notes: '', ...o,
});
const players = [
  base({ id: 'p_eden', fullName: 'Eden Malka', category: 'men', dob: born(22, 41), nationalities: ['Israel'], primaryPosition: 'CM', secondaryPositions: ['AM'], height: 178,
    currentClub: 'Maccabi Haifa', currentClubId: 'club0', league: 'Israeli Premier League', contractStart: '2024-07-01', contractEnd: day(570), reprStart: day(-500), reprEnd: day(595),
    passportNumber: '3381 0427', passportExpiry: day(1460), natTeamStatus: 'Current Youth', natTeamCountry: 'Israel U21', videoLink: 'https://youtu.be/eden-malka-2026',
    profileLink: 'https://www.transfermarkt.com/eden-malka/profil/spieler/900101', ifaTeamUrl: 'https://www.football.org.il/players/player/?player_id=900101',
    notes: 'Box-to-box midfielder, strong left foot for a right-footer. Betis and Brugge both watched him in October.', tone: '#2f6f58',
    goldaAccess: true, goldaPhone: '0524417781', goldaWeek: true, goldaTrainingReminder: true, goldaMatchWish: true,
    contractTerms: { salary: 38000, currency: 'ILS', salaryPeriod: 'month', signingFee: 120000, releaseClause: 5500000, optionYears: 1, optionHolder: 'club', optionDeadline: day(150), bonuses: '₪5,000 per league goal or assist; ₪150,000 if the team wins the league', keyDates: [{ date: day(48), label: 'Salary rises 10% (second season)' }], notes: 'Release clause in ILS (about €1.4m), valid for clubs abroad only.', source: 'the contract (PDF, 14 pages)', extractedAt: at(-40) } }),
  base({ id: 'p_tomas', fullName: 'Tomás Ferreira', category: 'men', dob: born(25, 120), nationalities: ['Portugal'], primaryPosition: 'ST', height: 186, currentClub: 'Maccabi Tel Aviv', currentClubId: 'club2',
    league: 'Israeli Premier League', contractStart: day(-150), contractEnd: day(940), reprStart: day(-700), reprEnd: day(400), passportExpiry: day(2100), videoLink: 'https://youtu.be/tomas-ferreira',
    profileLink: 'https://www.transfermarkt.com/tomas-ferreira/profil/spieler/900102', notes: 'Signed in the summer window. Nine goals so far.', tone: '#3b4a6b' }),
  base({ id: 'p_yonatan', fullName: 'Yonatan Levi', category: 'men', dob: born(27, -60), nationalities: ['Israel'], primaryPosition: 'CB', height: 189, currentClub: 'Hapoel Tel Aviv', currentClubId: 'club3',
    league: 'Israeli Premier League', contractStart: '2023-07-01', contractEnd: day(28), reprStart: day(-900), reprEnd: day(300), passportExpiry: day(900), videoLink: 'https://youtu.be/yonatan-levi',
    natTeamStatus: 'Former Youth', natTeamCountry: 'Israel', notes: 'Contract ends this season. Talking to Be\'er Sheva about a two-year deal.', tone: '#6b3b4a' }),
  base({ id: 'p_amir', fullName: 'Amir Haddad', category: 'men', dob: born(20, 200), nationalities: ['Israel'], primaryPosition: 'RW', secondaryPositions: ['LW'], foot: 'Left', height: 174,
    currentClub: 'Bnei Sakhnin', currentClubId: 'club7', league: 'Israeli Premier League', contractStart: day(-500), contractEnd: day(600), reprStart: day(-300), reprEnd: day(800), passportExpiry: day(1800),
    videoLink: 'https://youtu.be/amir-haddad', natTeamStatus: 'Current Youth', natTeamCountry: 'Israel U21', tone: '#4a6b3b' }),
  base({ id: 'p_ido', fullName: 'Ido Ben-Ami', category: 'men', dob: born(29, 90), nationalities: ['Israel'], primaryPosition: 'GK', height: 191, currentClub: 'Beitar Jerusalem', currentClubId: 'club4',
    league: 'Israeli Premier League', contractStart: day(-120), contractEnd: day(610), reprStart: day(-700), reprEnd: day(25), passportExpiry: day(1200), videoLink: 'https://youtu.be/ido-ben-ami',
    notes: 'Representation renewal to sign this month.', tone: '#2f5f6f' }),
  base({ id: 'p_nadav', fullName: 'Nadav Shapira', category: 'men', dob: born(24, 300), nationalities: ['Israel', 'Poland'], primaryPosition: 'DM', height: 183, currentClub: 'Maccabi Netanya', currentClubId: 'club5',
    league: 'Israeli Premier League', contractStart: day(-480), contractEnd: day(250), reprStart: day(-480), reprEnd: day(700), passportExpiry: day(1500), videoLink: 'https://youtu.be/nadav-shapira', tone: '#5f4a2f' }),
  base({ id: 'p_kwame', fullName: 'Kwame Asante', category: 'men', dob: born(23, 150), nationalities: ['Ghana'], primaryPosition: 'ST', secondaryPositions: ['RW'], height: 182, currentClub: 'Ironi Kiryat Shmona', currentClubId: 'club8',
    league: 'Israeli Premier League', contractStart: day(-400), contractEnd: day(330), reprStart: day(-400), reprEnd: day(690), passportExpiry: day(55), videoLink: 'https://youtu.be/kwame-asante', tone: '#6f2f5f' }),
  base({ id: 'p_mateo', fullName: 'Mateo Ricci', category: 'jewish', dob: born(19, 60), nationalities: ['Italy', 'Israel'], primaryPosition: 'CM', height: 180, currentClub: 'Club Brugge', currentClubId: 'club16',
    leagueCountry: 'Belgium', league: 'Belgian Pro League', contractStart: day(-200), contractEnd: day(900), reprStart: day(-250), reprEnd: day(850), passportExpiry: day(2500), videoLink: 'https://youtu.be/mateo-ricci',
    natTeamStatus: 'Current Youth', natTeamCountry: 'Italy U19', notes: 'Eligible for Israel through his mother. The IFA asked about him for the U21.', tone: '#2f3f6f' }),
  base({ id: 'p_ethan', fullName: 'Ethan Rosen', category: 'jewish', dob: born(21, 15), nationalities: ['United States'], primaryPosition: 'LB', foot: 'Left', height: 177, currentClub: 'New York City FC', currentClubId: 'club30',
    leagueCountry: 'United States', league: 'MLS', contractStart: day(-330), contractEnd: day(400), reprStart: day(-90), reprEnd: day(1000), passportExpiry: day(2800), videoLink: 'https://youtu.be/ethan-rosen', tone: '#3f6f2f' }),
  base({ id: 'p_shira', fullName: 'Shira Golan', category: 'women', gender: 'Women', dob: born(24, 220), nationalities: ['Israel'], primaryPosition: 'ST', height: 168, currentClub: 'Maccabi Kishronot Hadera', currentClubId: 'club12',
    league: "Israeli Women's League", contractStart: day(-500), contractEnd: day(210), reprStart: day(-500), reprEnd: day(550), passportExpiry: day(1700), videoLink: 'https://youtu.be/shira-golan',
    natTeamStatus: 'Current Senior', natTeamCountry: 'Israel', notes: 'Top scorer of the league. Lyon asked for her full match videos.', tone: '#6f3f2f' }),
  base({ id: 'p_lior', fullName: 'Lior Azoulay', category: 'women', gender: 'Women', dob: born(21, 100), nationalities: ['Israel', 'France'], primaryPosition: 'CB', height: 172, currentClub: 'ASA Tel Aviv University', currentClubId: 'club13',
    league: "Israeli Women's League", contractStart: day(-200), contractEnd: day(500), reprStart: day(-200), reprEnd: day(900), passportExpiry: day(1900), videoLink: 'https://youtu.be/lior-azoulay', tone: '#3f2f6f' }),
  base({ id: 'p_emma', fullName: 'Emma Lindqvist', category: 'women', gender: 'Women', dob: born(26, 170), nationalities: ['Sweden'], primaryPosition: 'AM', height: 170, currentClub: 'Hammarby IF', currentClubId: 'club29',
    leagueCountry: 'Sweden', league: 'Damallsvenskan', contractStart: day(-600), contractEnd: day(30), reprStart: day(-400), reprEnd: day(700), passportExpiry: day(2200), videoLink: 'https://youtu.be/emma-lindqvist', tone: '#2f6f6f' }),
  base({ id: 'p_noam', fullName: 'Noam Barak', category: 'youth', dob: born(16, -140), nationalities: ['Israel'], primaryPosition: 'AM', height: 171, currentClub: 'Maccabi Tel Aviv', currentClubIsYouth: true, currentClubId: 'club2',
    league: 'Israel U17', contractStatus: 'Under Contract', contractStart: day(-160), contractEnd: day(560), reprStart: day(-160), reprEnd: day(560), passportExpiry: day(1300), videoLink: 'https://youtu.be/noam-barak',
    natTeamStatus: 'Current Youth', natTeamCountry: 'Israel U17', guardianName: 'Ronit Barak', guardianPhone: '0546620193', notes: 'Minor: every decision goes through his parents. School comes first.', tone: '#6f6f2f' }),
  base({ id: 'p_ariel', fullName: 'Ariel Cohen', category: 'youth', dob: born(18, 4), nationalities: ['Israel'], primaryPosition: 'LW', foot: 'Left', height: 176, currentClub: 'Maccabi Haifa', currentClubIsYouth: true, currentClubId: 'club0',
    league: 'Israel U19', contractStart: day(-300), contractEnd: day(250), reprStart: day(-300), reprEnd: day(430), passportExpiry: day(1000), videoLink: 'https://youtu.be/ariel-cohen',
    notes: 'Trains with the first team twice a week. Turns 18 this week: first professional contract on the table.', tone: '#2f6f3f' }),
].map((p) => ({ ...p, name: p.fullName, ...docsFor(p) }));
const P = Object.fromEntries(players.map((p) => [p.id.replace('p_', ''), p]));

// Eden: the full story (monthly report, development plan, an injury history).
Object.assign(P.eden, {
  monthlyReports: {
    [LAST_MONTH]: { did: ['Met the sporting director about his minutes and a new deal', 'Sent his updated highlights to Real Betis and Club Brugge', 'Set up extra finishing sessions with a private coach'],
      next: 'Next month we follow up with Betis after their scout sees the derby, and start talks on extending his contract.', status: 'approved', by: LOU, at: at(-28) },
  },
  devPlan: {
    status: 'active', reviewEveryDays: 30, nextReview: day(6), lastReviewAt: day(-24),
    goals: [
      { id: 'g1', area: 'technical', title: 'Shots from outside the box', measure: '3 shots on target a game in training', targetDate: day(80), status: 'on_track', progress: 50 },
      { id: 'g2', area: 'physical', title: 'Play 90 minutes every week', measure: '8 full games in a row', targetDate: day(45), status: 'on_track', progress: 75 },
      { id: 'g3', area: 'career', title: 'A move abroad next summer', measure: 'Two concrete offers from top-15 leagues', targetDate: day(200), status: 'open', progress: 25 },
      { id: 'g4', area: 'mental', title: 'Pre-match routine', measure: '', targetDate: day(-20), status: 'done', progress: 100, doneAt: day(-22) },
    ],
    notes: [
      { id: 'n3', at: at(-3), by: LOU, goalId: 'g3', text: 'Betis scout confirmed for the derby. Brugge want a call in January.' },
      { id: 'n2', at: at(-24), by: MAYA, text: 'Monthly review with Eden and his father: happy with the minutes, wants more goals.', review: true },
      { id: 'n1', at: at(-70), by: LOU, text: 'Plan opened after the summer meeting with the family.' },
    ],
    createdAt: at(-70), createdBy: LOU, updatedAt: at(-3), updatedBy: LOU,
  },
  injuries: [
    { id: 'inj_e1', type: 'muscle', bodyPart: 'calf', side: 'right', date: day(-95), expectedReturn: day(-80), status: 'returned', returnedAt: day(-81), source: 'club', note: 'Grade 1 strain, back in two weeks.', createdAt: at(-95), createdBy: LOU, updatedAt: at(-81), updatedBy: LOU },
  ],
});
// Nadav: injured now; Ariel and Kwame have a plan; Shira a minor knock.
Object.assign(P.nadav, {
  injuries: [
    { id: 'inj_n1', type: 'ligament', bodyPart: 'knee', side: 'left', date: day(-18), expectedReturn: day(-2), status: 'rehab', source: 'club', note: 'MCL sprain. The club physio expects him back in training next week.', createdAt: at(-18), createdBy: MAYA, updatedAt: at(-5), updatedBy: MAYA },
    { id: 'inj_n0', type: 'muscle', bodyPart: 'hamstring', side: 'left', date: day(-160), expectedReturn: day(-140), status: 'returned', returnedAt: day(-138), source: 'team', note: '', createdAt: at(-160), createdBy: LOU, updatedAt: at(-138), updatedBy: LOU },
  ],
});
Object.assign(P.shira, {
  injuries: [{ id: 'inj_s1', type: 'knock', bodyPart: 'ankle', side: 'right', date: day(-3), expectedReturn: day(4), status: 'doubt', source: 'player', note: 'Twisted it in training, doubtful for Saturday.', createdAt: at(-3), createdBy: MAYA, updatedAt: at(-3), updatedBy: MAYA }],
});
Object.assign(P.ariel, {
  devPlan: { status: 'active', reviewEveryDays: 30, nextReview: day(-1), lastReviewAt: day(-31),
    goals: [
      { id: 'g1', area: 'tactical', title: 'Defensive work off the ball', measure: 'Coach rating 7+ on pressing', targetDate: day(60), status: 'on_track', progress: 50 },
      { id: 'g2', area: 'career', title: 'First professional contract', measure: 'Signed before the winter window', targetDate: day(30), status: 'at_risk', progress: 25 },
    ],
    notes: [{ id: 'n1', at: at(-31), by: LOU, text: 'Plan opened with Ariel and his mother.', review: true }],
    createdAt: at(-31), createdBy: LOU, updatedAt: at(-31), updatedBy: LOU },
});
Object.assign(P.kwame, {
  devPlan: { status: 'active', reviewEveryDays: 45, nextReview: day(20), lastReviewAt: day(-25),
    goals: [{ id: 'g1', area: 'technical', title: 'Hold-up play with his back to goal', measure: '', targetDate: day(70), status: 'on_track', progress: 50 }],
    notes: [], createdAt: at(-60), createdBy: DANIEL, updatedAt: at(-25), updatedBy: DANIEL },
});
Object.assign(P.shira, {
  devPlan: { status: 'active', reviewEveryDays: 30, nextReview: day(9), lastReviewAt: day(-21),
    goals: [
      { id: 'g1', area: 'career', title: 'A move to a top European league', measure: 'An offer from a Liga F, Frauen-Bundesliga or Première Ligue club', targetDate: day(180), status: 'on_track', progress: 50 },
      { id: 'g2', area: 'technical', title: 'Finishing with her weaker foot', measure: '25% of her shots with the right foot', targetDate: day(90), status: 'on_track', progress: 25 },
      { id: 'g3', area: 'physical', title: 'Ankle strength after the knock', measure: 'Two weeks of prevention work, no pain', targetDate: day(14), status: 'at_risk', progress: 25 },
    ],
    notes: [
      { id: 'n2', at: at(-2), by: MAYA, goalId: 'g1', text: 'Lyon asked for full-match videos of her last five games.' },
      { id: 'n1', at: at(-21), by: MAYA, text: 'Monthly review: top scorer, ready for the next step.', review: true },
    ],
    createdAt: at(-90), createdBy: MAYA, updatedAt: at(-2), updatedBy: MAYA },
});
Object.assign(P.nadav, {
  devPlan: { status: 'active', reviewEveryDays: 14, nextReview: day(3), lastReviewAt: day(-11),
    goals: [
      { id: 'g1', area: 'physical', title: 'Back to full training after the knee', measure: 'Cleared by the club physio', targetDate: day(7), status: 'on_track', progress: 75 },
      { id: 'g2', area: 'career', title: 'A new contract or a move by the summer', measure: 'Contract ends in eight months', targetDate: day(150), status: 'open', progress: 0 },
      { id: 'g3', area: 'tactical', title: 'Play as the single holding midfielder', measure: 'Coach rating 7+ in a 4-3-3', targetDate: day(100), status: 'open', progress: 25 },
    ],
    notes: [
      { id: 'n2', at: at(-5), by: MAYA, goalId: 'g1', text: 'Physio: the knee is stable, running on the pitch from Sunday.' },
      { id: 'n1', at: at(-11), by: LOU, text: 'Review after the injury: focus on getting back fit, then the contract.', review: true },
    ],
    createdAt: at(-120), createdBy: LOU, updatedAt: at(-5), updatedBy: MAYA },
});
Object.assign(P.noam, {
  devPlan: { status: 'active', reviewEveryDays: 30, nextReview: day(12), lastReviewAt: day(-18),
    goals: [
      { id: 'g1', area: 'technical', title: 'Play forward under pressure', measure: 'Coach rating 7+ on receiving between the lines', targetDate: day(75), status: 'on_track', progress: 50 },
      { id: 'g2', area: 'career', title: 'The Ajax academy trial in February', measure: 'A week with the U17, a report from their coaches', targetDate: day(70), status: 'on_track', progress: 25 },
      { id: 'g3', area: 'mental', title: 'School and football together', measure: 'Grades kept up, agreed with his parents', targetDate: day(200), status: 'on_track', progress: 50 },
    ],
    notes: [
      { id: 'n2', at: at(-6), by: LOU, goalId: 'g2', text: 'Met his parents: they agree to the trial if school allows the week.' },
      { id: 'n1', at: at(-18), by: LOU, text: 'Monthly review with Noam and his mother.', review: true },
    ],
    createdAt: at(-150), createdBy: LOU, updatedAt: at(-6), updatedBy: LOU },
});
for (const p of [P.tomas, P.yonatan, P.shira, P.noam]) {
  p.monthlyReports = { [LAST_MONTH]: { did: ['Weekly call with the player', 'Reviewed his minutes and match ratings with the coach'], next: 'Keep following his games and plan the winter window.', status: p === P.noam ? 'draft' : 'approved', by: MAYA, at: at(-27) } };
}
P.eden.reprFiles[0].agreementId = 'agr_eden';

// ── Candidates (the market) ─────────────────────────────────────────────────
const MEN_NAMES = ['Rafael Montoya', 'Lucas Andrade', 'Jonas Becker', 'Mikkel Sørensen', 'Ivan Petrović', 'Omer Dahan', 'Gil Vaknin', 'Bruno Carvalho', 'Samuel Okafor', 'Tomer Hazan',
  'Luca Moretti', 'Adam Nowak', 'Yarden Elbaz', 'Karim Mansour', 'Diego Salazar', 'Erik Johansson', 'Nikos Pappas', 'Ben Shalev', 'Matías Rojas', 'Oscar Lindgren'];
const WOMEN_NAMES = ['Sofia Marín', 'Hannah Weiss', 'Maya Ziv', 'Chloé Bernard', 'Ella Nyström', 'Tal Avraham', 'Laura Gómez', 'Yael Friedman'];
const YOUTH_NAMES = ['Itay Golan', 'Roy Mizrahi', 'Liam Katz', 'Omri Sasson', 'Daniel Avidan', 'Elad Peretz', 'Yuval Stern', 'Nir Amsalem'];
const JEWISH_NAMES = ['Jacob Feldman', 'Noah Goldberg', 'Daniel Kaplan', 'Leo Rosenthal', 'Aaron Weissman', 'Samuel Levy', 'Max Bernstein', 'Ari Schwartz', 'Joshua Klein'];
const STATUS_CYCLE = ['Not Contacted', 'Waiting Response', 'Initial Talks', 'Mandate Received', 'Offered to Club', 'Negotiation', 'Not Contacted', 'Initial Talks', 'Waiting Response', 'Not Relevant'];
const POS = ['ST', 'CB', 'CM', 'RW', 'LB', 'DM', 'AM', 'GK', 'LW', 'RB'];
const FOREIGN = [['Spain', 'Real Valladolid', 'LaLiga 2'], ['Portugal', 'Vitória SC', 'Liga Portugal'], ['Germany', 'SV Darmstadt 98', '2. Bundesliga'], ['Denmark', 'Brøndby IF', 'Superliga'], ['Serbia', 'FK Vojvodina', 'SuperLiga'],
  ['Israel', 'Hapoel Haifa', 'Israeli Premier League'], ['Israel', 'Maccabi Petah Tikva', 'Liga Leumit'], ['Brazil', 'Coritiba', 'Série B'], ['Nigeria', 'Ironi Kiryat Shmona', 'Israeli Premier League'], ['Israel', 'Hapoel Jerusalem', 'Israeli Premier League'],
  ['Italy', 'US Cremonese', 'Serie B'], ['Poland', 'Lech Poznań', 'Ekstraklasa'], ['Israel', "Hapoel Ra'anana", 'Liga Leumit'], ['Lebanon', 'Bnei Sakhnin', 'Israeli Premier League'], ['Colombia', 'Deportivo Cali', 'Primera A'],
  ['Sweden', 'IFK Norrköping', 'Allsvenskan'], ['Greece', 'Aris Thessaloniki', 'Super League'], ['Israel', 'Maccabi Netanya', 'Israeli Premier League'], ['Chile', 'Universidad Católica', 'Primera División'], ['Sweden', 'Kalmar FF', 'Allsvenskan']];
const NOTE = ['Watched him live in November: quick, brave on the ball.', 'Agent open to a move in January.', 'Free agent next summer.', 'Asked for his full-match videos.', 'Club wants €400k, negotiable.', 'Good fit for a top-six Israeli club.', ''];
const AGENTS = ['Carlos Mendes', 'Paul Hartmann', 'Ofer Sasson', 'Nicolas Dubois', 'Jan Kowalski', ''];
function candidate(name, i, cat) {
  const status = STATUS_CYCLE[(i + cat.length) % STATUS_CYCLE.length];
  const stage = status === 'Not Relevant' ? 'not_relevant' : status === 'Not Contacted' ? 'tracking' : 'in_process';
  const women = cat === 'women';
  const [country, club, league] = cat === 'youth' ? ['Israel', pick(['Maccabi Haifa U19', 'Hapoel Tel Aviv U19', 'Beitar Jerusalem U17', 'Maccabi Netanya U19']), 'Israel U19']
    : cat === 'jewish' ? pick([['United States', 'Philadelphia Union II', 'MLS Next Pro'], ['England', 'Brentford B', 'Premier League 2'], ['France', 'FC Lorient', 'Ligue 2'], ['Argentina', 'Club Atlético Atlanta', 'Primera Nacional'], ['Germany', 'TSG Hoffenheim II', 'Regionalliga']])
      : women ? pick([['Spain', 'Sevilla FC Femenino', 'Liga F'], ['Germany', 'SGS Essen', 'Frauen-Bundesliga'], ['Israel', 'Hapoel Be\'er Sheva Women', "Israeli Women's League"], ['France', 'Dijon FCO', 'Première Ligue'], ['Sweden', 'BK Häcken', 'Damallsvenskan']])
        : FOREIGN[i % FOREIGN.length];
  const age = cat === 'youth' ? 16 + (i % 3) : 19 + ((i * 7) % 12);
  const nat = cat === 'jewish' ? [country, 'Israel'].slice(0, i % 2 ? 2 : 1) : [country === 'Nigeria' ? 'Nigeria' : country === 'Lebanon' ? 'Israel' : country];
  return {
    id: `c_${cat}_${i}`, stage, category: cat, playerName: name, gender: women ? 'Women' : 'Men', status, primaryPosition: POS[(i + cat.length) % POS.length],
    secondaryPositions: i % 3 === 0 ? [POS[(i + 5) % POS.length]] : [], dob: born(age, 30 + i * 11), currentClub: club, league, leagueCountry: country, leagueTier: 'Tier 1',
    height: String((women ? 162 : 172) + ((i * 5) % 18)), foot: i % 4 === 1 ? 'Left' : 'Right', nationalities: nat, agentName: AGENTS[i % AGENTS.length], agentPhone: AGENTS[i % AGENTS.length] ? `+3519${String(10000000 + i * 7919).slice(0, 8)}` : '',
    salary: i % 3 === 0 ? String((4 + (i % 6)) * 1000) : '', transferFee: i % 4 === 0 ? String((2 + (i % 5)) * 100000) : '', videoLink: i % 2 === 0 ? `https://youtu.be/demo-${cat}-${i}` : '',
    profileLink: `https://www.transfermarkt.com/${name.toLowerCase().replace(/[^a-z]+/g, '-')}/profil/spieler/${910000 + i}`, natTeamStatus: i % 5 === 0 ? 'Current Youth' : '',
    notes: NOTE[i % NOTE.length], createdAt: at(-10 - i * 4), source: cat === 'jewish' && i % 3 === 0 ? 'tm_watch' : 'manual', ...(cat === 'youth' ? { currentClubIsYouth: true } : {}),
  };
}
const candidates = [
  ...MEN_NAMES.map((n, i) => candidate(n, i, 'men')),
  ...WOMEN_NAMES.map((n, i) => candidate(n, i, 'women')),
  ...YOUTH_NAMES.map((n, i) => candidate(n, i, 'youth')),
  ...JEWISH_NAMES.map((n, i) => candidate(n, i, 'jewish')),
];
const C = (name) => candidates.find((c) => c.playerName === name);
Object.assign(C('Rafael Montoya'), { status: 'Offered to Club', stage: 'in_process', primaryPosition: 'CB', notes: 'Offered to Maccabi Netanya for the CB requirement. They want a second video.' });
C('Lucas Andrade').linkedClubs = [{ clubName: 'Real Betis', linkedAt: at(-9) }];
C('Diego Salazar').linkedClubs = [{ clubName: 'Real Betis', linkedAt: at(-4) }];
Object.assign(C('Sofia Marín'), { status: 'Negotiation', stage: 'in_process', notes: 'Hadera want her for the second half of the season.' });

// ── Deals ───────────────────────────────────────────────────────────────────
const hist = (stages) => stages.map(([stage, d, note = '']) => ({ stage, at: at(d), by: LOU, note }));
const pay = (id, label, amount, currency, due, payer, extra = {}) => ({
  id, label, amount, currency, dueDate: day(due), payer, paidAt: null, paidAmount: null, note: '', createdBy: LOU, createdAt: at(-60), ...extra,
});
// A day later this month (about nine days ahead, or the month's last day).
const DUE_THIS_MONTH = (() => { const d = new Date(NOW); const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return Math.min(last, d.getDate() + 9) - d.getDate(); })();
const terms = (t) => ({ years: 1, note: '', by: LOU, at: at(-20), ...t });
const deal = (id, p, club, stage, enteredDays, extra = {}) => ({
  id, playerId: p.id, playerName: p.fullName || p.playerName, category: p.category, clubId: clubId(club), clubName: club, stage,
  enteredStageAt: at(enteredDays), createdAt: at(enteredDays - 40), owner: LOU, notes: '', source: 'manual', mandateFiles: [], payments: [], ...extra,
});
const deals = [
  deal('d_eden_betis', P.eden, 'Real Betis', 'Negotiation', -6, { history: hist([['Initial Talks', -60], ['Mandate Received', -45], ['Offered to Club', -30], ['Negotiation', -6, 'First offer received: €1.2M + 15% sell-on.']]),
    transferFee: '€1.5M', salary: '€45,000 a month', commission: '€54,000', commissionTerms: terms({ kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', years: 3, expectedClose: day(35) }),
    notes: 'Betis sporting director flying in for the derby. Counter-offer at €1.5M.', mandateConfirmed: true,
    mandateFiles: [pdfDoc('f_mandate_betis', 'Mandate - Eden Malka - Real Betis.pdf', ['Mandate to negotiate on behalf of Maccabi Haifa', 'Player: Eden Malka', 'Club: Real Betis'], -45)] }),
  deal('d_tomas_mta', P.tomas, 'Maccabi Tel Aviv', 'Contract Signed', -150, { history: hist([['Offered to Club', -200], ['Negotiation', -175], ['Draft Signed', -160], ['Contract Signed', -150]]), closedAt: at(-150),
    transferFee: '€600,000', salary: '€22,000 a month', commission: '€48,000',
    payments: [pay('pay_t1', 'Commission - first instalment', 24000, 'EUR', -140, { kind: 'club', name: 'Maccabi Tel Aviv' }, { paidAt: day(-138) }),
      pay('pay_t2', 'Commission - second instalment', 24000, 'EUR', 2, { kind: 'club', name: 'Maccabi Tel Aviv' })] }),
  deal('d_yonatan_hbs', P.yonatan, "Hapoel Be'er Sheva", 'Offered to Club', -9, { history: hist([['Initial Talks', -30], ['Offered to Club', -9]]), salary: '₪55,000 a month',
    commission: '₪60,000', commissionTerms: terms({ kind: 'fixed', amount: 60000, currency: 'ILS', expectedClose: day(40) }), notes: 'Free transfer in the summer. Coach likes him.' }),
  deal('d_kwame_sturm', P.kwame, 'Sturm Graz', 'Initial Talks', -4, { history: hist([['Initial Talks', -4]]), transferFee: '€350,000', commission: '€17,500' }),
  deal('d_shira_lyon', P.shira, 'OL Lyonnes', 'Mandate Received', -12, { history: hist([['Initial Talks', -40], ['Mandate Received', -12]]), salary: '€6,500 a month',
    commission: '€7,800', commissionTerms: terms({ kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', expectedClose: day(60) }), mandateConfirmed: true }),
  deal('d_emma_brighton', P.emma, 'Brighton & Hove Albion Women', 'Draft Signed', -3, { history: hist([['Offered to Club', -50], ['Negotiation', -20], ['Draft Signed', -3]]), salary: '£4,800 a month',
    commission: '£12,000', commissionTerms: terms({ kind: 'fixed', amount: 12000, currency: 'GBP', expectedClose: day(10) }),
    payments: [pay('pay_e1', 'Signing commission', 6000, 'GBP', 5, { kind: 'club', name: 'Brighton & Hove Albion Women' }), pay('pay_e2', 'Second half', 6000, 'GBP', 95, { kind: 'club', name: 'Brighton & Hove Albion Women' })] }),
  deal('d_amir_haifa', P.amir, 'Maccabi Haifa', 'Waiting Response', -19, { history: hist([['Offered to Club', -33], ['Waiting Response', -19]]), notes: 'Sent the video and the stats. Chase them after the weekend.' }),
  deal('d_ido_beitar', P.ido, 'Beitar Jerusalem', 'Contract Signed', -120, { history: hist([['Negotiation', -140], ['Contract Signed', -120]]), closedAt: at(-120), salary: '₪48,000 a month',
    commission: '₪90,000 in three payments',
    payments: [pay('pay_i1', 'Commission 1/3', 30000, 'ILS', -110, { kind: 'club', name: 'Beitar Jerusalem' }, { paidAt: day(-108) }),
      pay('pay_i2', 'Commission 2/3', 30000, 'ILS', -12, { kind: 'club', name: 'Beitar Jerusalem' }),
      pay('pay_i3', 'Commission 3/3', 30000, 'ILS', 70, { kind: 'club', name: 'Beitar Jerusalem' })] }),
  deal('d_noam_ajax', P.noam, 'Ajax', 'Initial Talks', -2, { history: hist([['Initial Talks', -2, 'Ajax academy asked for a trial in February.']]), notes: 'Minor: FIFA art. 19 applies. Parents in the loop.' }),
  deal('d_nadav_legia', P.nadav, 'Legia Warsaw', 'Not Relevant', -25, { history: hist([['Offered to Club', -70], ['Not Relevant', -25, 'Went for another DM.']]), closedAt: at(-25) }),
  deal('d_lior_asa', P.lior, 'ASA Tel Aviv University', 'Contract Signed', -21, { history: hist([['Negotiation', -40], ['Contract Signed', -21, 'Renewed for two more seasons.']]), closedAt: at(-21), salary: '₪16,000 a month',
    commission: '₪36,000 in two payments',
    payments: [pay('pay_l1', 'Renewal commission 1/2', 18000, 'ILS', DUE_THIS_MONTH, { kind: 'club', name: 'ASA Tel Aviv University' }), pay('pay_l2', 'Renewal commission 2/2', 18000, 'ILS', 120, { kind: 'club', name: 'ASA Tel Aviv University' })] }),
  deal('d_mateo_haifa', P.mateo, 'Maccabi Haifa', 'Not Contacted', -1, { history: hist([['Not Contacted', -1]]), notes: 'Idea: Haifa need a CM if Eden leaves in January. Talk to the sporting director.' }),
  deal('d_rafael_netanya', C('Rafael Montoya'), 'Maccabi Netanya', 'Offered to Club', -5, { history: hist([['Offered to Club', -5]]), transferFee: '€250k', commission: '€20,000',
    commissionTerms: terms({ kind: 'fixed', amount: 20000, currency: 'EUR', expectedClose: day(50) }) }),
  deal('d_sofia_hadera', C('Sofia Marín'), 'Maccabi Kishronot Hadera', 'Negotiation', -8, { history: hist([['Offered to Club', -20], ['Negotiation', -8]]), salary: '₪14,000 a month', commission: '₪15,000',
    payments: [pay('pay_s1', 'Advance from the player', 5000, 'ILS', -4, { kind: 'player', name: 'Sofia Marín' }, { paidAt: day(-3), paidAmount: 2500 })] }),
];

// ── Matches (this season, with each of our players' numbers) ────────────────
const matches = [];
let mid = 0;
const OPP = ['Hapoel Haifa', 'Maccabi Netanya', 'Bnei Sakhnin', "Hapoel Be'er Sheva", 'Beitar Jerusalem', 'Ironi Kiryat Shmona', 'Hapoel Jerusalem', 'Maccabi Tel Aviv', 'Hapoel Tel Aviv', 'Maccabi Petah Tikva'];
const STADIUM = { 'Maccabi Haifa': 'Sammy Ofer Stadium', 'Maccabi Tel Aviv': 'Bloomfield Stadium', 'Hapoel Tel Aviv': 'Bloomfield Stadium', "Hapoel Be'er Sheva": 'Turner Stadium', 'Beitar Jerusalem': 'Teddy Stadium', 'Maccabi Netanya': 'Netanya Stadium', 'Bnei Sakhnin': 'Doha Stadium', 'Ironi Kiryat Shmona': 'Kiryat Shmona Municipal' };
function season(p, { from = -110, every = 7, offset = 0, goalsRate = 0.25, assistRate = 0.2, startRate = 0.85, comp = 'Israeli Premier League', opps = OPP, team = p.currentClub, out = null } = {}) {
  for (let d = from + offset, i = 0; d < -1; d += every, i++) {
    const home = i % 2 === 0;
    const k = i + offset * 3;
    const opp = opps[k % opps.length] === team ? opps[(k + 1) % opps.length] : opps[k % opps.length];
    const played = rnd() < startRate;
    const injured = !!out && d >= out[0] && d <= out[1];
    const minutes = (played ? (rnd() < 0.7 ? 90 : 60 + Math.floor(rnd() * 25)) : (rnd() < 0.5 ? 0 : 15 + Math.floor(rnd() * 20))) * (injured ? 0 : 1);
    const goals = minutes > 0 && rnd() < goalsRate ? (rnd() < 0.2 ? 2 : 1) : 0;
    const assists = minutes > 0 && rnd() < assistRate ? 1 : 0;
    const hs = Math.floor(rnd() * 3) + (home ? goals : 0), as = Math.floor(rnd() * 3) + (home ? 0 : goals);
    matches.push({
      id: `x${mid++}`, date: day(d), time: pick(['17:00', '19:30', '20:30', '21:00']), homeTeam: home ? team : opp, awayTeam: home ? opp : team, competition: comp,
      stadiumName: STADIUM[home ? team : opp] || '', homeScore: hs, awayScore: as, status: 'played', source: comp.startsWith('Israeli') ? 'ifa' : 'manual', linkedPlayers: [p.id],
      playerStats: { [p.id]: { minutes, goals, assists, ...(minutes > 0 ? { rating: Math.round((6 + rnd() * 2.5 + goals * 0.5) * 2) / 2 } : {}), by: MAYA, at: at(d + 1) } },
    });
  }
}
season(P.eden, { goalsRate: 0.3, assistRate: 0.35, startRate: 0.95 });
season(P.tomas, { offset: 1, goalsRate: 0.55, assistRate: 0.15 });
season(P.yonatan, { offset: 2, goalsRate: 0.06, assistRate: 0.05 });
season(P.amir, { offset: 3, goalsRate: 0.2, assistRate: 0.3, startRate: 0.6 });
season(P.ido, { offset: 4, goalsRate: 0, assistRate: 0, startRate: 1 });
season(P.kwame, { offset: 5, goalsRate: 0.4, assistRate: 0.15, startRate: 0.7 });
season(P.shira, { offset: 6, goalsRate: 0.7, assistRate: 0.2, comp: "Israeli Women's League", opps: ['ASA Tel Aviv University', "Hapoel Be'er Sheva Women", 'Maccabi Holon Women', 'Hapoel Jerusalem Women', 'Bnot Sakhnin'] });
season(P.mateo, { offset: 1, every: 7, goalsRate: 0.1, assistRate: 0.2, startRate: 0.5, comp: 'Belgian Pro League', opps: ['Anderlecht', 'Genk', 'Gent', 'Standard Liège', 'Union SG', 'Antwerp'] });
season(P.nadav, { offset: 7, goalsRate: 0.05, assistRate: 0.15, startRate: 0.9, out: [-18, -1] });
season(P.lior, { offset: 8, goalsRate: 0.08, assistRate: 0.05, startRate: 0.95, comp: "Israeli Women's League", opps: ['Maccabi Kishronot Hadera', "Hapoel Be'er Sheva Women", 'Maccabi Holon Women', 'Hapoel Jerusalem Women', 'Bnot Sakhnin'] });
season(P.noam, { offset: 2, goalsRate: 0.35, assistRate: 0.3, startRate: 0.8, team: 'Maccabi Tel Aviv U17', comp: 'Israel U17 League', opps: ['Hapoel Haifa U17', 'Beitar Jerusalem U17', "Hapoel Be'er Sheva U17", 'Maccabi Haifa U17', 'Hapoel Tel Aviv U17', 'Maccabi Netanya U17'] });
season(P.ariel, { offset: 4, goalsRate: 0.3, assistRate: 0.25, startRate: 0.85, team: 'Maccabi Haifa U19', comp: 'Israel U19 League', opps: ['Maccabi Tel Aviv U19', 'Hapoel Tel Aviv U19', 'Beitar Jerusalem U19', 'Maccabi Netanya U19', "Hapoel Be'er Sheva U19"] });
// The goal of the season, with a note.
const best = matches.find((m) => m.playerStats.p_eden && m.playerStats.p_eden.minutes === 90 && m.date < day(-20));
if (best) Object.assign(best.playerStats.p_eden, { goals: 2, assists: 1, rating: 9, note: 'Two goals and an assist. The Betis scout was in the stand.', watchedBy: 'Lou, Maya' });
// Today, tomorrow and the week ahead.
const fixture = (d, time, home, away, linked, comp = 'Israeli Premier League', extra = {}) => matches.push({ id: `x${mid++}`, date: day(d), time, homeTeam: home, awayTeam: away, competition: comp, stadiumName: STADIUM[home] || '', source: 'ifa', linkedPlayers: linked, status: 'scheduled', ...extra });
fixture(0, '20:30', 'Maccabi Haifa', 'Hapoel Tel Aviv', ['p_eden', 'p_yonatan', 'p_ariel'], 'Israeli Premier League', { watchedBy: 'Lou' });
fixture(1, '19:00', 'Maccabi Kishronot Hadera', 'ASA Tel Aviv University', ['p_shira', 'p_lior'], "Israeli Women's League");
fixture(1, '17:30', 'Maccabi Tel Aviv U17', 'Hapoel Haifa U17', ['p_noam'], 'Israel U17 League');
fixture(2, '20:00', 'Bnei Sakhnin', 'Beitar Jerusalem', ['p_amir', 'p_ido']);
fixture(3, '19:30', 'Maccabi Netanya', 'Maccabi Tel Aviv', ['p_nadav', 'p_tomas']);
fixture(4, '18:00', 'Ironi Kiryat Shmona', "Hapoel Be'er Sheva", ['p_kwame']);
fixture(4, '20:45', 'Club Brugge', 'Anderlecht', ['p_mateo'], 'Belgian Pro League');
fixture(6, '18:30', 'Hammarby IF', 'BK Häcken', ['p_emma'], 'Damallsvenskan');
fixture(7, '20:30', 'Hapoel Tel Aviv', 'Maccabi Tel Aviv', ['p_yonatan', 'p_tomas']);
fixture(9, '19:00', 'Maccabi Haifa', 'Bnei Sakhnin', ['p_eden', 'p_amir']);

// ── Trainings and meetings (this week) ──────────────────────────────────────
const monday = (() => { const d = new Date(NOW); d.setDate(d.getDate() - d.getDay()); return local(d); })();
const trainings = [
  { id: 'tr_noam', title: 'Maccabi Tel Aviv U17', place: 'Kiryat Shalom training ground', time: '17:30', ageGroup: 'nearim_a', linkedPlayers: ['p_noam'], date: '', rule: { freq: 'weekly', byWeekday: [0, 2, 4], start: day(-120), until: null }, exceptions: [], owner: LOU, source: 'manual', notes: '' },
  { id: 'tr_ariel', title: 'Maccabi Haifa U19', place: 'Neve Sha\'anan training centre', time: '16:00', ageGroup: 'noar', linkedPlayers: ['p_ariel'], date: '', rule: { freq: 'weekly', byWeekday: [1, 3], start: day(-200), until: null }, exceptions: [], owner: LOU, source: 'manual', notes: '' },
  { id: 'tr_ariel_first', title: 'First-team session with Maccabi Haifa', place: 'Neve Sha\'anan training centre', time: '10:00', linkedPlayers: ['p_ariel'], date: day(0), rule: null, exceptions: [], owner: LOU, source: 'manual', notes: 'Invited by the head coach.' },
  { id: 'tr_eden_extra', title: 'Finishing session with private coach', place: 'Kfar Saba', time: '09:00', linkedPlayers: ['p_eden'], date: day(1), rule: null, exceptions: [], owner: MAYA, source: 'manual', notes: '' },
];
void monday;
const meetings = [
  { id: 'mt1', title: 'Gold A&S | Maccabi Haifa sporting director', date: day(0), time: '12:30', endTime: '13:30', location: 'Sammy Ofer Stadium, Haifa', linkedPlayers: ['p_eden', 'p_ariel'], linkedContacts: ['k_mh_sd'], guests: ['Avi Sharon'], notes: 'Ariel\'s first pro contract and Eden\'s extension.' },
  { id: 'mt2', title: 'Video call: Real Betis scouting', date: day(0), time: '16:00', endTime: '16:30', location: '', meetUrl: 'https://meet.google.com/demo-betis-call', linkedPlayers: ['p_eden'], linkedContacts: ['k_betis_scout'], guests: ['Javier Ortega'] },
  { id: 'mt3', title: 'Noam Barak with his parents', date: day(1), time: '18:30', endTime: '19:30', location: 'Ramat Gan', linkedPlayers: ['p_noam'], guests: ['Ronit Barak'], notes: 'Ajax trial in February: what it means for school.' },
  { id: 'mt4', title: 'Lunch with Brighton Women\'s head of recruitment', date: day(2), time: '13:00', endTime: '14:30', location: 'Tel Aviv Port', linkedPlayers: ['p_emma'], linkedContacts: ['k_brighton'] },
  { id: 'mt5', title: 'Agency weekly', date: day(3), time: '09:30', endTime: '10:30', location: 'Gold A&S office', linkedPlayers: [], guests: ['Maya Adler', 'Daniel Ross'] },
  { id: 'mt6', title: 'Israel FA licensing seminar', date: day(5), allDay: true, location: 'Ramat Gan', linkedPlayers: [] },
  { id: 'mt7', title: 'Contract talks: Yonatan Levi', date: day(-2), time: '11:00', endTime: '12:00', location: "Be'er Sheva", linkedPlayers: ['p_yonatan'], linkedContacts: ['k_hbs_sd'] },
];

// ── Club requirements ───────────────────────────────────────────────────────
const req = (id, club, pos, o = {}) => ({ id, clubName: club, clubId: clubId(club), gender: 'Men', requiredPosition: pos, status: 'open', validUntil: day(60), ageMin: 20, ageMax: 28, salary: '', transferFee: '',
  contactName: '', contactPhone: '', contactRole: 'Sporting Director', league: '', notes: '', createdAt: at(-20), lastEditedByName: 'Lou Korek', ...o });
const scout = (days, list) => ({ at: at(days, '08:30'), candidates: list.map(([name, age, position, club, why, slug]) => ({ name, age, position, club, why, link: `https://www.transfermarkt.com/${slug}/profil/spieler/0` })) });
const club_requirements = [
  req('r1', 'Maccabi Netanya', 'CB', { salary: '8000', transferFee: '300000', contactName: 'Eli Ben-David', contactPhone: '+972524410021', league: 'Israeli Premier League', tablePosition: 7,
    notes: 'Left-footed preferred. Must be ready to start in January.',
    scouting: scout(-2, [['Marko Ilić', 25, 'CB', 'FK Vojvodina', 'Contract ends in June; 2.3 aerial duels won per game; left-footed.', 'marko-ilic'], ['Tiago Rocha', 23, 'CB', 'Vitória SC B', 'Captain of the B team, ready for first-team football; buy-out €250k.', 'tiago-rocha']]) }),
  req('r2', 'Real Betis', 'CM', { ageMin: 19, ageMax: 24, transferFee: '2000000', contactName: 'Javier Ortega', contactRole: 'Scout', league: 'LaLiga', notes: 'Second-tier budget for a young midfielder who can grow into the first team.',
    scouting: scout(-5, [['Andrés Vidal', 21, 'CM', 'Real Valladolid', 'Ninety-two percent pass completion in LaLiga 2; Spain U21 squad.', 'andres-vidal']]) }),
  req('r3', "Hapoel Be'er Sheva", 'ST', { salary: '18000', contactName: 'Ronen Azulay', contactPhone: '+972523301144', league: 'Israeli Premier League', tablePosition: 2,
    scouting: scout(-1, [['Samuel Okafor', 24, 'ST', 'Ironi Kiryat Shmona', 'Seven goals in twelve games; contract ends in June.', 'samuel-okafor'], ['Jonas Becker', 26, 'ST', 'SV Darmstadt 98', 'Wants to play abroad; strong in the air.', 'jonas-becker'], ['Erik Johansson', 22, 'ST', 'IFK Norrköping', 'Quick; available for around €400k.', 'erik-johansson']]) }),
  req('r4', 'OL Lyonnes', 'ST', { gender: 'Women', ageMin: 20, ageMax: 27, salary: '7000', contactName: 'Camille Laurent', contactRole: 'Technical Director', league: 'Première Ligue', notes: 'Back-up striker for the Champions League squad.',
    scouting: scout(-3, [['Laura Gómez', 23, 'ST', 'Sevilla FC Femenino', 'Eleven goals last season; Spain U23.', 'laura-gomez']]) }),
  req('r5', 'Sturm Graz', 'RW', { ageMin: 19, ageMax: 23, transferFee: '800000', contactName: 'Florian Huber', contactRole: 'Scout', league: 'Austrian Bundesliga',
    scouting: scout(-4, [['Lucas Andrade', 21, 'RW', 'Vitória SC', 'Dribbles per game in the top 5 of Liga Portugal U23.', 'lucas-andrade'], ['Karim Mansour', 22, 'RW', 'Bnei Sakhnin', 'Left-footed winger on the right; strong second half of the season.', 'karim-mansour']]) }),
  req('r6', 'Maccabi Haifa', 'GK', { clubIsYouth: true, ageMin: 17, ageMax: 19, contactName: 'Avi Sharon', contactPhone: '+972524400100', league: 'Israel U19', notes: 'U19 keeper for the youth league and the UEFA Youth League.' }),
  req('r7', 'Hertha BSC', 'LB', { ageMin: 20, ageMax: 25, transferFee: '', contactName: 'Tobias Krämer', contactRole: 'Scout', league: '2. Bundesliga', validUntil: day(-4), notes: 'Window for this one closed on their side.' }),
  req('r8', 'Brighton & Hove Albion Women', 'AM', { gender: 'Women', status: 'filled', contactName: 'Sarah Whitfield', contactRole: 'Head Coach', league: "Women's Super League", notes: 'Filled by Emma Lindqvist.' }),
];

// ── Contacts: people at clubs and at agencies ───────────────────────────────
const touch = (id, d, channel, note, playerId = '', by = LOU) => ({ id, at: at(d, '11:00'), channel, by, playerId, dealId: '', note });
const contacts = [
  { id: 'k_mh_sd', kind: 'club', clubName: 'Maccabi Haifa', clubId: 'club0', contactName: 'Avi Sharon', contactRole: 'Sporting Director', contactPhone: '+972524400100', contactEmail: 'avi.sharon@mhaifafc.com', football: { men: true, women: false },
    touches: [touch('t1', -1, 'call', 'Set today\'s meeting about Ariel and Eden.', 'p_ariel'), touch('t2', -12, 'meeting', 'Training ground visit, watched the U19.', 'p_ariel'), touch('t3', -40, 'whatsapp', 'Sent Eden\'s season stats.', 'p_eden')],
    knows: [{ contactId: 'k_betis_scout', kind: 'knows', note: 'Worked together in Spain', at: at(-200), by: LOU }] },
  { id: 'k_mh_coach', kind: 'club', clubName: 'Maccabi Haifa', clubId: 'club0', contactName: 'Yossi Dahan', contactRole: 'Head Coach', contactPhone: '+972524400101', football: { men: true, women: false }, touches: [touch('t4', -9, 'call', 'Asked about Ariel joining first-team sessions.', 'p_ariel')] },
  { id: 'k_hbs_sd', kind: 'club', clubName: "Hapoel Be'er Sheva", clubId: 'club1', contactName: 'Ronen Azulay', contactRole: 'Sporting Director', contactPhone: '+972523301144', contactEmail: 'ronen@hbs.co.il', football: { men: true, women: false },
    touches: [touch('t5', -2, 'meeting', 'Contract talks for Yonatan Levi.', 'p_yonatan'), touch('t6', -9, 'email', 'Offered Yonatan Levi as a free transfer.', 'p_yonatan')] },
  { id: 'k_mta_sd', kind: 'club', clubName: 'Maccabi Tel Aviv', clubId: 'club2', contactName: 'Gilad Mor', contactRole: 'Sporting Director', contactPhone: '+972523300200', football: { men: true, women: false }, touches: [touch('t7', -20, 'call', 'Second commission instalment for Tomás due next week.', 'p_tomas')] },
  { id: 'k_mta_academy', kind: 'club', clubName: 'Maccabi Tel Aviv', clubId: 'club2', clubIsYouth: true, contactName: 'Shai Biton', contactRole: 'Technical Director', contactPhone: '+972523300201', football: { men: true, women: false }, touches: [touch('t8', -6, 'whatsapp', 'Ajax interest in Noam: keeping them informed.', 'p_noam')] },
  { id: 'k_hta', kind: 'club', clubName: 'Hapoel Tel Aviv', clubId: 'club3', contactName: 'Oren Klein', contactRole: 'CEO', contactPhone: '+972523300300', football: { men: true, women: false }, touches: [touch('t9', -30, 'call', 'Yonatan\'s renewal: they offered one year.', 'p_yonatan')] },
  { id: 'k_beitar', kind: 'club', clubName: 'Beitar Jerusalem', clubId: 'club4', contactName: 'Moshe Tal', contactRole: 'CEO', contactPhone: '+972523300400', football: { men: true, women: false }, touches: [touch('t10', -13, 'email', 'Reminder: second commission payment for Ido is late.', 'p_ido')] },
  { id: 'k_netanya', kind: 'club', clubName: 'Maccabi Netanya', clubId: 'club5', contactName: 'Eli Ben-David', contactRole: 'Sporting Director', contactPhone: '+972524410021', football: { men: true, women: false }, touches: [touch('t11', -5, 'whatsapp', 'Offered Rafael Montoya for the CB slot.')] },
  { id: 'k_sakhnin', kind: 'club', clubName: 'Bnei Sakhnin', clubId: 'club7', contactName: 'Fadi Khoury', contactRole: 'Sporting Director', contactPhone: '+972523300700', football: { men: true, women: false }, touches: [touch('t12', -45, 'meeting', 'Amir\'s minutes and a possible move.', 'p_amir')] },
  { id: 'k_ks', kind: 'club', clubName: 'Ironi Kiryat Shmona', clubId: 'club8', contactName: 'Itzik Ohana', contactRole: 'President', contactPhone: '+972523300800', football: { men: true, women: false } },
  { id: 'k_hadera', kind: 'club', clubName: 'Maccabi Kishronot Hadera', clubId: 'club12', contactName: 'Dana Shoham', contactRole: 'Sporting Director', contactPhone: '+972523301200', football: { men: false, women: true }, touches: [touch('t13', -8, 'call', 'Negotiation for Sofia Marín.')] },
  { id: 'k_asa', kind: 'club', clubName: 'ASA Tel Aviv University', clubId: 'club13', contactName: 'Michal Raz', contactRole: 'Head Coach', contactPhone: '+972523301300', football: { men: false, women: true } },
  { id: 'k_betis_scout', kind: 'club', clubName: 'Real Betis', clubId: 'club14', contactName: 'Javier Ortega', contactRole: 'Scout', contactPhone: '+34600420117', contactEmail: 'j.ortega@realbetisbalompie.es', football: { men: true, women: false }, leagueCountry: 'Spain',
    touches: [touch('t14', -3, 'call', 'Confirmed he flies in for the derby.', 'p_eden'), touch('t15', -30, 'email', 'Sent Eden Malka\'s highlights and stats.', 'p_eden')] },
  { id: 'k_porto', kind: 'club', clubName: 'FC Porto', clubId: 'club15', contactName: 'Rui Teixeira', contactRole: 'Scout', contactPhone: '+351912300400', football: { men: true, women: false }, touches: [touch('t16', -150, 'meeting', 'Tomás Ferreira release terms.', 'p_tomas')] },
  { id: 'k_brugge', kind: 'club', clubName: 'Club Brugge', clubId: 'club16', contactName: 'Pieter Claes', contactRole: 'Technical Director', contactPhone: '+32470220011', football: { men: true, women: false }, touches: [touch('t17', -22, 'call', 'Mateo\'s minutes and Eden as a target for January.', 'p_mateo')] },
  { id: 'k_hertha', kind: 'club', clubName: 'Hertha BSC', clubId: 'club18', contactName: 'Tobias Krämer', contactRole: 'Scout', contactPhone: '+491701234500', football: { men: true, women: false }, touches: [touch('t18', -60, 'email', 'Left-back profiles for the loan market.')] },
  { id: 'k_sturm', kind: 'club', clubName: 'Sturm Graz', clubId: 'club20', contactName: 'Florian Huber', contactRole: 'Scout', contactPhone: '+436641230011', football: { men: true, women: false }, touches: [touch('t19', -4, 'call', 'First call about Kwame Asante.', 'p_kwame')] },
  { id: 'k_lyon', kind: 'club', clubName: 'OL Lyonnes', clubId: 'club27', contactName: 'Camille Laurent', contactRole: 'Technical Director', contactPhone: '+33612300450', football: { men: false, women: true }, touches: [touch('t20', -12, 'email', 'Mandate for Shira Golan confirmed.', 'p_shira')] },
  { id: 'k_brighton', kind: 'club', clubName: 'Brighton & Hove Albion Women', clubId: 'club28', contactName: 'Sarah Whitfield', contactRole: 'Head Coach', contactPhone: '+447700900452', football: { men: false, women: true }, touches: [touch('t21', -3, 'meeting', 'Draft contract for Emma signed.', 'p_emma')] },
  { id: 'k_hammarby', kind: 'club', clubName: 'Hammarby IF', clubId: 'club29', contactName: 'Johan Berg', contactRole: 'Sporting Director', contactPhone: '+46701230011', football: { men: true, women: true } },
  { id: 'k_ajax', kind: 'club', clubName: 'Ajax', clubId: 'club26', contactName: 'Ruben de Vries', contactRole: 'Scout', contactPhone: '+31612300456', football: { men: true, women: false }, touches: [touch('t22', -2, 'call', 'Academy trial for Noam Barak in February.', 'p_noam')] },
  { id: 'k_nycfc', kind: 'club', clubName: 'New York City FC', clubId: 'club30', contactName: 'Mark Sullivan', contactRole: 'Technical Director', contactPhone: '+12125550143', football: { men: true, women: false } },
];
// More people at clubs, so the book looks its real size.
const FIRST = ['Amit', 'Ofir', 'Guy', 'Tal', 'Roni', 'Erez', 'Nimrod', 'Stefan', 'Marco', 'João', 'Pavel', 'Lars', 'Kostas', 'Tomasz', 'Hugo', 'Liam', 'Matteo', 'Andreas', 'Sergio', 'Tamar'];
const LAST = ['Cohen', 'Levi', 'Mizrahi', 'Friedman', 'Rossi', 'Silva', 'García', 'Müller', 'Novak', 'Nielsen', 'Papadakis', 'Jansen', 'Kowalczyk', 'Martin', 'Dahan', 'Navon'];
const ROLES = ['Sporting Director', 'Head Coach', 'Scout', 'CEO', 'Technical Director', 'President'];
const EXTRA_CLUBS = ['Hapoel Haifa', 'Hapoel Jerusalem', 'Maccabi Petah Tikva', "Hapoel Ra'anana", 'Anderlecht', 'AZ Alkmaar', 'Legia Warsaw', 'Slavia Prague', 'Celtic', 'Olympiacos', 'APOEL', 'Sevilla FC Femenino', 'Lech Poznań', 'Brøndby IF', 'Vitória SC', 'SV Darmstadt 98', 'FK Vojvodina', 'Aris Thessaloniki', 'Kalmar FF'];
EXTRA_CLUBS.forEach((club, i) => {
  const women = /Femenino/.test(club);
  const old = rnd();
  contacts.push({ id: `k_x${i}`, kind: 'club', clubName: club, clubId: clubId(club), contactName: `${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`, contactRole: ROLES[i % ROLES.length],
    contactPhone: `+97250${String(4100000 + i * 3371).slice(0, 7)}`, football: women ? { men: false, women: true } : i % 5 === 0 ? { men: true, women: true } : { men: true, women: false },
    ...(old < 0.8 ? { touches: [touch(`tx${i}`, -Math.floor(5 + old * 200), pick(['call', 'whatsapp', 'email', 'meeting']), pick(['Shared our list for the January window.', 'Asked about their needs for next season.', 'Sent a player profile.', 'Catch-up call.']))] } : {}) });
});
// Agencies we work with (partners on deals, mandates, players' previous agents).
const agencies = [
  ['North Star Sports', 'Gal Rosen', 'Agency Owner', '+972523900100', { men: true, women: false }],
  ['Iberia Football Partners', 'Pablo Navarro', 'Agent', '+34600900200', { men: true, women: true }],
  ['Lusitania Management', 'Carlos Mendes', 'Agent', '+351919000300', { men: true, women: false }],
  ['Women First Football', 'Rachel Moore', 'Agency Owner', '+447700900400', { men: false, women: true }],
  ['Nordic Talent Group', 'Erik Holm', 'Agent', '+46701900500', { men: true, women: true }],
  ['Balkan Sports Agency', 'Dragan Jović', 'Agent', '+381601900600', { men: true, women: false }],
  ['Rhein Football Consulting', 'Paul Hartmann', 'Agent', '+491701900700', { men: true, women: false }],
  ['Atlas Scouting', 'Ofer Sasson', 'Scout', '+972523900800', { men: true, women: true }],
  ['Paris Elite Sport', 'Nicolas Dubois', 'Agent', '+33612900900', { men: false, women: true }],
  ['Polonia Players', 'Jan Kowalski', 'Agent', '+48601901000', { men: true, women: false }],
];
agencies.forEach(([agencyName, contactName, contactRole, contactPhone, football], i) => contacts.push({
  id: `ag${i}`, kind: 'agency', agencyName, contactName, contactRole, contactPhone, football,
  ...(i < 6 ? { touches: [touch(`ta${i}`, -(3 + i * 9), pick(['call', 'whatsapp', 'email']), ['Co-agency on Rafael Montoya.', 'Asked if Eden Malka has a mandate for Spain.', 'Tomás Ferreira: previous agent, all settled.', 'Shared two women\'s strikers for Lyon.', 'Swedish market update.', 'A Serbian centre-back for Netanya.'][i])] } : {}),
}));
// The relationship map's way in to Real Betis: North Star knows Avi Sharon, who knows Javier Ortega.
contacts.find((c) => c.id === 'ag0').knows = [{ contactId: 'k_mh_sd', kind: 'introduced', note: 'Introduced us in 2024', at: at(-500), by: LOU }];

// ── Tasks (Lou's own list) ──────────────────────────────────────────────────
const task = (id, title, due, priority, o = {}) => ({ id, title, dueDate: due === null ? '' : day(due), priority, notes: '', linkedPlayers: [], done: false, owner: LOU, createdAt: at(-10), ...o });
const tasks = [
  task('tk1', 'Send Betis the counter-offer for Eden Malka', 0, 'Urgent', { linkedPlayers: ['p_eden'], notes: '€1.5M + 15% sell-on, as agreed with Maccabi Haifa.' }),
  task('tk2', 'Chase Beitar for Ido\'s second commission payment', -3, 'High', { linkedPlayers: ['p_ido'] }),
  task('tk3', 'Renew Ido Ben-Ami\'s representation agreement', 2, 'High', { linkedPlayers: ['p_ido'] }),
  task('tk4', 'Prepare Ariel Cohen\'s first pro contract terms', 0, 'High', { linkedPlayers: ['p_ariel'], notes: 'Meeting with Avi Sharon at 12:30.' }),
  task('tk5', 'Book flights for the Ajax trial (Noam + father)', 12, 'Normal', { linkedPlayers: ['p_noam'] }),
  task('tk6', 'Send Lyon Shira\'s full-match videos', 1, 'High', { linkedPlayers: ['p_shira'] }),
  task('tk7', 'Follow up with Maccabi Haifa on Amir Haddad', -1, 'Normal', { linkedPlayers: ['p_amir'] }),
  task('tk8', 'Approve Noam\'s monthly report for his parents', 3, 'Normal', { linkedPlayers: ['p_noam'] }),
  task('tk9', 'Check Kwame\'s passport renewal appointment', 6, 'Normal', { linkedPlayers: ['p_kwame'] }),
  task('tk10', 'Update the website cards for the new season', 9, 'Low'),
  task('tk11', 'Watch Rafael Montoya vs. Brøndby (full match)', 4, 'Low'),
  task('tk12', 'Sign Emma Lindqvist\'s draft contract', -5, 'High', { linkedPlayers: ['p_emma'], done: true, doneAt: at(-3) }),
  task('tk13', 'Send Tomás his monthly report', -6, 'Normal', { linkedPlayers: ['p_tomas'], done: true, doneAt: at(-6) }),
  task('tk14', 'Call Yonatan after the Be\'er Sheva meeting', -2, 'Normal', { linkedPlayers: ['p_yonatan'], done: true, doneAt: at(-2) }),
  task('tk_maya1', 'Collect Shira\'s match ratings', 1, 'Normal', { owner: MAYA }),
];

// ── The timeline (interactions) ─────────────────────────────────────────────
const ix = (id, kind, playerId, text, d, by = LOU, dealId = '', club = '') => ({ id, kind, playerId, dealId, clubId: club ? clubId(club) : '', text, by, at: at(d, '10:30') });
const interactions = [
  ix('i1', 'call', 'p_eden', 'Called Eden after the game: happy with the two goals, asked about Betis.', -20),
  ix('i2', 'stage_change', 'p_eden', 'Deal with Real Betis moved to Negotiation.', -6, LOU, 'd_eden_betis', 'Real Betis'),
  ix('i3', 'meeting', 'p_eden', 'Monthly review with Eden and his father.', -24, MAYA),
  ix('i4', 'message', 'p_eden', 'Sent the updated highlights to Betis and Brugge.', -30, LOU, '', 'Real Betis'),
  ix('i5', 'note', 'p_eden', 'Betis want a medical in January if the clubs agree.', -2, LOU, 'd_eden_betis', 'Real Betis'),
  ix('i6', 'system', 'p_eden', 'Golda added the match vs. Hapoel Haifa with his numbers.', -4),
  ix('i7', 'call', 'p_yonatan', 'Yonatan prefers two years in Be\'er Sheva over one more at Hapoel Tel Aviv.', -2),
  ix('i8', 'meeting', 'p_noam', 'Met Noam\'s parents about the Ajax interest.', -6),
  ix('i9', 'call', 'p_shira', 'Lyon asked for her medical history.', -10, MAYA),
  ix('i10', 'stage_change', 'p_emma', 'Deal with Brighton moved to Draft Signed.', -3, LOU, 'd_emma_brighton'),
  ix('i11', 'note', 'p_kwame', 'Sturm Graz scout will watch him on Saturday.', -4, DANIEL),
  ix('i12', 'call', 'p_ariel', 'Ariel trained with the first team, coach very happy.', -1, LOU, '', 'Maccabi Haifa'),
  ix('i16', 'meeting', 'p_eden', 'Lunch with Avi Sharon: Haifa open to selling Eden in January for the right fee.', -8, LOU, '', 'Maccabi Haifa'),
  ix('i17', 'call', 'p_amir', 'Chased Haifa about Amir; they will decide after the cup game.', -11, LOU, 'd_amir_haifa', 'Maccabi Haifa'),
  ix('i18', 'message', 'p_ariel', 'Sent Haifa our proposal for Ariel\'s first professional contract.', -15, MAYA, '', 'Maccabi Haifa'),
  ix('i19', 'call', 'p_kwame', 'Florian Huber: Sturm will send a loan offer this week.', -5, DANIEL, 'd_kwame_sturm', 'Sturm Graz'),
  ix('i20', 'meeting', 'p_yonatan', 'Met Ronen Azulay in Be\'er Sheva about Yonatan.', -2, LOU, 'd_yonatan_hbs', "Hapoel Be'er Sheva"),
  ix('i13', 'promotion', 'p_mateo', 'Moved from candidates to represented.', -250),
  ix('i14', 'note', 'p_nadav', 'Physio update: back in full training next week.', -5, MAYA),
  ix('i15', 'message', 'p_tomas', 'Congratulated him on the brace against Netanya.', -9),
];

// ── TM Watch (Jewish players abroad, found on Transfermarkt) ────────────────
const TM = [
  ['Jacob Feldman', 'Philadelphia Union II', 'United States', 'MLS Next Pro', 'CB', 20, ['United States', 'Israel'], 0, 'never', '€300k', 'new'],
  ['Leo Rosenthal', 'TSG Hoffenheim II', 'Germany', 'Regionalliga', 'CM', 19, ['Germany'], 1, 'never', '€200k', 'new'],
  ['Max Bernstein', 'Brentford B', 'England', 'Premier League 2', 'ST', 18, ['England', 'United States'], 0, 'never', '€150k', 'new'],
  ['Gabriel Cohen-Silva', 'Club Atlético Atlanta', 'Argentina', 'Primera Nacional', 'RW', 22, ['Argentina'], 1, 'never', '€400k', 'new'],
  ['Simon Hirsch', 'FC Zürich II', 'Switzerland', 'Promotion League', 'GK', 21, ['Switzerland'], 2, 'never', '€50k', 'new'],
  ['Noah Goldberg', 'Toronto FC II', 'Canada', 'MLS Next Pro', 'LB', 20, ['Canada'], 1, 'played', '€175k', 'seen'],
  ['Daniel Kaplan', 'FC Lorient', 'France', 'Ligue 2', 'DM', 23, ['France', 'Israel'], 0, 'played', '€900k', 'seen'],
  ['Aaron Weissman', 'Hibernian', 'Scotland', 'Premiership', 'CB', 24, ['Scotland'], 1, 'never', '€600k', 'seen'],
  ['Joshua Klein', 'Melbourne Victory', 'Australia', 'A-League', 'AM', 22, ['Australia'], 1, 'never', '€350k', 'seen'],
  ['Ari Schwartz', 'Sparta Rotterdam', 'Netherlands', 'Eredivisie', 'LW', 21, ['Netherlands'], 0, 'never', '€1.2m', 'seen'],
  ['Samuel Levy', 'Racing Club', 'Argentina', 'Primera División', 'CM', 25, ['Argentina', 'Israel'], 0, 'played', '€1.5m', 'seen'],
  ['Ethan Marcus', 'San Diego FC', 'United States', 'MLS', 'RB', 23, ['United States'], 1, 'never', '€700k', 'seen'],
  ['Lucas Wolf', 'SK Rapid II', 'Austria', '2. Liga', 'ST', 19, ['Austria'], 2, 'never', '€100k', 'seen'],
  ['Benjamin Roth', 'Kortrijk', 'Belgium', 'Challenger Pro League', 'CB', 26, ['Belgium'], 2, 'played', '€450k', 'dismissed'],
  ['Mikael Adler', 'IFK Göteborg', 'Sweden', 'Allsvenskan', 'GK', 27, ['Sweden'], 1, 'never', '€800k', 'seen'],
  ['Tomas Grün', 'Viktoria Plzeň B', 'Czech Republic', 'ČNFL', 'DM', 18, ['Czech Republic'], 2, 'never', '€75k', 'seen'],
];
const tmWatch = TM.map(([name, club, clubCountry, league, position, age, citizenships, tier, israelHistory, marketValue, status], i) => ({
  id: `tm${i}`, name, club, clubCountry, league, leagueTier: tier === 0 ? 'Tier 1' : 'Tier 2', position, age, citizenships, tier, israelHistory, israelClubs: israelHistory === 'played' ? ['Maccabi Tel Aviv U19'] : [],
  marketValue, contractUntil: day(200 + i * 40), matchedOn: pick(['Jewish surname list', 'Israeli citizenship', 'Played for Israel youth']), status, starred: [1, 6, 10].includes(i), addedToPipeline: i === 6,
  firstSeen: ts(status === 'new' ? -1 : -10 - i * 6), tmUrl: `https://www.transfermarkt.com/${name.toLowerCase().replace(/[^a-z]+/g, '-')}/profil/spieler/${920000 + i}`, activeAbroad: true,
}));

// ── The agency's Instagram ──────────────────────────────────────────────────
const igDaily = [];
let followers = 11240;
for (let d = -90; d <= 0; d++) {
  const bump = [-60, -41, -22, -8, -3].includes(d) ? 90 + Math.floor(rnd() * 120) : 0;
  const gained = 6 + Math.floor(rnd() * 22) + bump;
  followers += gained - Math.floor(rnd() * 6);
  igDaily.push({ id: day(d), date: day(d), followers, following: 412 + Math.floor((d + 90) / 15), postCount: 318 + Math.floor((d + 90) / 7), newFollowers: gained });
}
const IG = [
  [-3, 'Signed! Emma Lindqvist joins Brighton & Hove Albion Women. Proud of you, Emma.', 'IMAGE', 1840, 126],
  [-8, 'Eden Malka, two goals and an assist. Player of the week.', 'CAROUSEL_ALBUM', 2310, 188],
  [-13, 'Shira Golan called up to the national team again.', 'IMAGE', 1420, 97],
  [-19, 'Behind the scenes: a day with our youth players.', 'VIDEO', 3150, 211],
  [-22, 'Tomás Ferreira scores again for Maccabi Tel Aviv.', 'IMAGE', 1690, 104],
  [-30, 'Our team at the Israel FA agents\' conference.', 'IMAGE', 860, 41],
  [-41, 'Welcome to the family, Ethan Rosen.', 'CAROUSEL_ALBUM', 2080, 156],
  [-52, 'Mateo Ricci makes his Club Brugge debut.', 'VIDEO', 2640, 173],
  [-60, 'Summer window wrap-up: six moves done.', 'CAROUSEL_ALBUM', 2920, 240],
];
const igPosts = IG.map(([d, caption, type, likes, comments], i) => ({ id: `ig${i}`, shortcode: `DEMO${i}x`, takenAt: at(d, '19:00'), caption, type, likes, comments, url: '' }));

// ── Jobs (the overnight runs) ───────────────────────────────────────────────
const job = (name, mins, durationMs, extra = {}) => ({ id: `${name}-${mins}`, name, status: 'ok', startedAt: minsAgo(mins), durationMs, trigger: 'schedule', ...extra });
const jobs = [
  job('golda-briefing', 35, 8200), job('golda-queue', 6, 1900), job('send-alerts', 190, 6400), job('nightly-engines', 360, 41000), job('ifa-server-sync', 372, 58000),
  job('sync-matches', 365, 23000), job('tm-watch', 280, 412000, { notes: ['2 new players found'] }), job('ig-watch', 330, 9000), job('golda-radar', 150, 148000), job('backup-weekly', 60 * 24 * 3, 94000),
  job('calendar-sync', 20, 4200), job('gmail-sync', 15, 7300),
];

// ── Documents kept in Firestore by the server (app_meta) ────────────────────
const app_meta = [
  { id: 'tmWatch', lastRunAt: minsAgo(280), lastRunNew: 5, running: false, chainDepth: 0, budget: 4000, used: 1210 },
  { id: 'igWatch', followers, following: 418, postCount: 331, label: 'goldas_football', emoji: '⚽', lastRunAt: minsAgo(330) },
  { id: 'syncWarnings', runAt: at(0, '03:10'), list: [] },
  { id: 'fifaFindings', open: [{ id: 'ff1', title: 'Winter window in Israel opens in four weeks', detail: 'Israel (men\'s professional): registration period 2 opens soon.', severity: 'info', createdAt: at(-2) }] },
  { id: 'whatsapp', connected: true, number: '+972 52 000 0000', lastInboundAt: minsAgo(12) },
];

// ── Team (app_users), saved views and the recycle bin ───────────────────────
const app_users = DEMO_TEAM.map((u, i) => ({ id: u.email, email: u.email, name: u.name, role: u.role, active: true, emailAlerts: i < 3, whatsapp: i < 3 ? `97252${4400000 + i * 1111}` : '',
  channels: i === 0 ? ['email', 'whatsapp'] : i < 3 ? ['whatsapp'] : ['email'], briefingHour: [7, 8, 8, 9][i], addedBy: LOU, addedAt: ts(-400 + i * 30) }));
const saved_views = [
  { id: 'sv1', name: 'Contracts ending this season', query: { stage: 'represented', contractWithinDays: 210 } },
  { id: 'sv2', name: 'Women: open deals', query: { category: 'women' } },
];
// Removed in the last weeks, restorable from the recycle bin.
const gone = (d) => ({ deletedAt: ts(d), deletedBy: LOU });
const recycled = {
  tasks: [task('tk_old1', 'Call Hertha about a loan for Ethan', -20, 'Low', gone(-6)), task('tk_old2', 'Draft of the summer newsletter', -30, 'Low', gone(-12))],
  meetings: [{ id: 'mt_old', title: 'Coffee with Anderlecht scout (cancelled)', date: day(-4), time: '10:00', linkedPlayers: [], ...gone(-5) }],
  contacts: [{ id: 'k_old', kind: 'club', clubName: 'Celtic', contactName: 'Old Scout Account', contactRole: 'Scout', contactPhone: '', football: { men: true, women: false }, ...gone(-9) }],
  club_requirements: [req('r_old', 'Legia Warsaw', 'DM', { ...gone(-14), status: 'closed' })],
};

// ── Golda's audit trail (what she changed, for Home and her Actions tab) ────
const audit = [
  { id: 'a1', action: 'create', collection: 'matches', docId: 'x_golda', via: 'golda', by: LOU, byName: 'Golda', sender: 'Lou Korek', channel: 'whatsapp', at: minsAgo(55),
    after: { title: 'Maccabi Haifa vs. Hapoel Tel Aviv', homeTeam: 'Maccabi Haifa', awayTeam: 'Hapoel Tel Aviv' }, fields: ['homeTeam', 'awayTeam', 'date', 'time', 'linkedPlayers'] },
  { id: 'a2', action: 'update', collection: 'players', docId: 'p_eden', via: 'golda', by: LOU, byName: 'Golda', sender: 'Lou Korek', channel: 'app', at: minsAgo(140),
    before: { fullName: 'Eden Malka', notes: '' }, after: { fullName: 'Eden Malka', notes: 'Betis and Brugge both watched him in October.' }, fields: ['notes'] },
  { id: 'a3', action: 'create', collection: 'tasks', docId: 'tk1', via: 'golda', by: LOU, byName: 'Golda', sender: 'Lou Korek', channel: 'whatsapp', at: minsAgo(230), after: { title: 'Send Betis the counter-offer for Eden Malka' }, fields: ['title', 'dueDate', 'priority'] },
  { id: 'a4', action: 'create', collection: 'players', docId: 'c_men_0', via: 'golda', by: MAYA, byName: 'Golda', sender: 'Maya Adler', channel: 'app', at: minsAgo(400), after: { playerName: 'Rafael Montoya' }, fields: ['playerName', 'currentClub', 'primaryPosition'] },
  { id: 'a5', action: 'update', collection: 'deals', docId: 'd_emma_brighton', via: 'golda', by: LOU, byName: 'Golda', sender: 'Lou Korek', channel: 'whatsapp', at: minsAgo(610), after: { playerName: 'Emma Lindqvist', clubName: 'Brighton & Hove Albion Women', stage: 'Draft Signed' }, fields: ['stage'] },
  { id: 'a6', action: 'create', collection: 'contacts', docId: 'k_sturm', via: 'golda', by: DANIEL, byName: 'Golda', sender: 'Daniel Ross', channel: 'app', at: minsAgo(900), after: { contactName: 'Florian Huber', clubName: 'Sturm Graz' }, fields: ['contactName', 'clubName', 'contactPhone'] },
  { id: 'a7', action: 'create', collection: 'meetings', docId: 'mt4', via: 'golda', by: LOU, byName: 'Golda', sender: 'Lou Korek', channel: 'whatsapp', at: minsAgo(1300), after: { title: 'Lunch with Brighton Women\'s head of recruitment' }, fields: ['title', 'date', 'time'] },
];

// ── The book ────────────────────────────────────────────────────────────────
export const FIXTURES = {
  players: [...players, ...candidates],
  clubs,
  deals: deals.map((d) => ({ ...d, enteredStageAt: d.enteredStageAt })),
  matches,
  trainings,
  meetings: [...meetings, ...recycled.meetings],
  club_requirements: [...club_requirements, ...recycled.club_requirements],
  contacts: [...contacts, ...recycled.contacts],
  tasks: [...tasks, ...recycled.tasks],
  interactions,
  tmWatch,
  igDaily,
  igPosts,
  jobs,
  app_meta,
  app_users,
  saved_views,
  audit,
  files,
  ...chunks,
  settings: [],
};
// A deal's money lives in its own document (deal_money/{id}) since migration 011.
FIXTURES.deal_money = FIXTURES.deals.map((d) => ({ id: d.id, dealId: d.id, ...pickDealMoney(d) }));
FIXTURES.deals = FIXTURES.deals.map((d) => stripDealMoney(d));
void seasonStart;
