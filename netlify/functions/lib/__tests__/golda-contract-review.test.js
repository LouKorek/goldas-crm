// Package C (plan 6): contract_review checks Golda's quotes against the PDF's
// text layer, cites only rows of lib/regulations.js, ends with the closing line
// in the writer's language, and on request draws the review as a PDF.
// The sample contracts in fixtures/ are invented for these tests: Sorek Valley
// Football Club, the player Eitan Varsheli, his mother Miriam Varsheli and the
// agent Noa Brenner-Talmi do not exist.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeDb, stubFirestore } = require('./fake-firestore.js');
stubFirestore();

const cr = require('../golda-contract-review.js');
const { RULES, DISCLAIMER } = require('../regulations.js');
const { LANGS } = require('../golda-langs.js');
const { pdfText } = require('../fifa-library.js');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', `sample-contract-${name}.pdf`));
const EN_PDF = fixture('en');
const HE_PDF = fixture('he');
const REPR_PDF = fixture('repr');
const SCANNED_PDF = fixture('scanned');
const media = (buffer, filename = 'contract.pdf') => ({ buffer, mimeType: 'application/pdf', filename });
const dataUrl = (buf) => `data:application/pdf;base64,${buf.toString('base64')}`;

const EN = {
  parties: [{ role: 'club', name: 'Sorek Valley Football Club' }, { role: 'player', name: 'Eitan Varsheli' }, { role: 'parent', name: 'Miriam Varsheli' }, { role: 'agent', name: 'Noa Brenner-Talmi' }],
  clauses: [
    { kind: 'term', summary: 'Three seasons', page: 3, quote: 'This Contract shall enter into force on 1 July 2026 and shall expire on 30 June 2029', from: '2026-07-01', until: '2029-06-30' },
    { kind: 'salary', summary: 'EUR 18,500 gross a month', page: 4, quote: 'The Club shall pay the Player a gross monthly salary of EUR 18,500 (eighteen thousand five hundred euros)', amount: 18500, currency: 'EUR' },
    { kind: 'bonus', summary: 'Signing fee', page: 4, quote: 'a one-time signing fee of EUR 40,000', amount: 40000, currency: 'EUR' },
    { kind: 'bonus', summary: 'Per match', page: 5, quote: 'a bonus of EUR 1,500 for each Official Match in which he plays at least forty-five minutes', amount: 1500, currency: 'EUR' },
    { kind: 'option', summary: 'One more season', page: 6, quote: 'The Club shall have the option to extend this Contract by one further Season, until 30 June 2030, by written notice to the Player no later than 31 March 2029', until: '2030-06-30' },
    { kind: 'release', summary: 'EUR 2,500,000', page: 7, quote: 'The Player may terminate this Contract at any time upon payment to the Club of the sum of EUR 2,500,000', amount: 2500000, currency: 'EUR' },
    { kind: 'termination', summary: 'Two unpaid months', page: 10, quote: 'If the Club does not pay the salary for two consecutive months ... fifteen days written notice to pay' },
    { kind: 'commission', summary: '3% to the agent', page: 11, quote: 'The Player shall pay the agent a commission of three per cent (3%) of the Gross Salary under this Contract' },
  ],
};
const HE = {
  lang: 'he',
  parties: [{ role: 'club', name: 'מועדון הכדורגל עמק שורק' }, { role: 'player', name: 'איתן ורשלי' }],
  clauses: [
    { kind: 'term', summary: 'שלוש עונות', page: 3, quote: 'החוזה הזה נכנס לתוקף ביום 1 ביולי 2026 ויסתיים ביום 30 ביוני 2029', from: '2026-07-01', until: '2029-06-30' },
    { kind: 'salary', summary: '18,500 אירו לחודש', page: 4, quote: 'המועדון ישלם לשחקן משכורת חודשית ברוטו של 18,500 אירו', amount: 18500, currency: 'EUR' },
    { kind: 'option', summary: 'עונה נוספת', page: 6, quote: 'למועדון תהיה אופציה להאריך את החוזה הזה בעונה אחת נוספת, עד 30 ביוני 2030' },
    { kind: 'release', summary: '2,500,000 אירו', page: 7, quote: 'השחקן רשאי לסיים את החוזה הזה בכל עת בתשלום של 2,500,000 אירו', amount: 2500000, currency: 'EUR' },
    { kind: 'commission', summary: '3% לסוכנת', page: 11, quote: 'השחקן ישלם לסוכנת עמלה של שלושה אחוזים (3%) מהשכר ברוטו לפי החוזה הזה' },
  ],
};
const REPR_TERM = { kind: 'term', summary: 'Three years', page: 1, quote: 'This Agreement is valid from 1 August 2026 until 31 July 2029.', from: '2026-08-01', until: '2029-07-31' };

// An adult player of a league outside Israel, so only the document's own facts touch a rule.
const ADULT = { fullName: 'Eitan Varsheli', dob: '2000-02-11', leagueCountry: 'Cyprus' };
const MINOR_IL = { fullName: 'Eitan Varsheli', dob: '2009-02-11', leagueCountry: 'Israel' };

const ctxOf = ({ seed = {}, file = null, role = 'admin', email = 'lou.korek@gmail.com', outFiles = [] } = {}) => ({
  db: fakeDb(seed), identity: { email, role }, role, can: () => role === 'admin', channel: 'whatsapp',
  state: { outFiles }, media: file, lang: 'en',
});
const run = (ctx, input) => cr.tools(ctx).contract_review(input);
const RULE_IDS = new Set(RULES.map((r) => r.id));

// ── the fixtures ──

test('the sample contracts have a text layer, one article a page; the scanned one has none', () => {
  assert.equal(pdfText(EN_PDF).pages.length, 12);
  assert.equal(pdfText(HE_PDF).pages.length, 12);
  assert.equal(pdfText(REPR_PDF).pages.length, 2);
  const scanned = pdfText(SCANNED_PDF);
  assert.ok(!scanned || scanned.pages.every((p) => !p.trim()), 'only pictures');
  assert.equal(cr.textLayer({ buffer: SCANNED_PDF, mimeType: 'application/pdf' }).state, 'scanned');
});

// ── quotes ──

test('the sample contract with a text layer: every quote is confirmed on its page, the five main clauses are found', async () => {
  const r = await run(ctxOf({ seed: { players: { p1: ADULT } }, file: media(EN_PDF) }), { ...EN, playerId: 'p1' });
  assert.deepEqual(r.clauses.map((c) => c.check), EN.clauses.map(() => 'confirmed'));
  assert.equal(r.document.textLayer, 'text');
  assert.equal(r.document.pages, 12);
  assert.equal(r.kind, 'contract');
  assert.deepEqual(r.main.map((m) => [m.kind, m.found, m.pages]), [['term', true, [3]], ['salary', true, [4]], ['release', true, [7]], ['option', true, [6]], ['commission', true, [11]]]);
  assert.deepEqual(r.length, { from: '2026-07-01', until: '2029-06-30', months: 36, days: 0, text: '36 months' });
  assert.equal(r.player.ageAtStart, 26);
  assert.deepEqual(r.look, []);
});

test('Hebrew: quotes are confirmed although the PDF draws each Hebrew run in reverse order', async () => {
  const r = await run(ctxOf({ file: media(HE_PDF) }), HE);
  assert.deepEqual(r.clauses.map((c) => c.check), HE.clauses.map(() => 'confirmed'));
  assert.equal(r.clauses[0].checkText, cr.W.he.ok);
  assert.equal(r.length.text, '36 חודשים');
});

test('a wrong quote is not confirmed; a true one on another page says where; a quote of a word or two confirms nothing', async () => {
  const clauses = [
    { kind: 'salary', summary: 'EUR 28,500', page: 4, quote: 'The Club shall pay the Player a gross monthly salary of EUR 28,500' },
    { kind: 'release', summary: 'Release clause', page: 3, quote: 'upon payment to the Club of the sum of EUR 2,500,000' },
    { kind: 'other', summary: 'x', page: 2, quote: 'Club' },
    { kind: 'other', summary: 'part of a word', page: 2, quote: 'ntract shall enter into for' },
  ];
  const r = await run(ctxOf({ file: media(EN_PDF) }), { clauses });
  assert.equal(r.clauses[0].check, 'not_confirmed');
  assert.equal(r.clauses[0].checkText, cr.W.en.notConfirmed);
  assert.equal(r.clauses[1].check, 'other_page');
  assert.equal(r.clauses[1].foundOn, 7);
  assert.match(r.clauses[1].checkText, /7/);
  assert.equal(r.clauses[2].check, 'not_confirmed');
  assert.equal(r.clauses[2].reason, 'too_short');
  assert.equal(r.clauses[3].check, 'not_confirmed', 'only whole words');
});

test('the quote check: line breaks, dashes and "..." are no difference; a quote may run on into the next page', () => {
  const layer = cr.textLayer({ buffer: EN_PDF, mimeType: 'application/pdf' });
  assert.equal(cr.checkQuote('shall  expire on\n30 June 2029', 3, layer).status, 'confirmed');
  assert.equal(cr.checkQuote('Either Party may terminate ... with just cause', 10, layer).status, 'confirmed');
  assert.equal(cr.checkQuote('with just cause ... Either Party may terminate', 10, layer).status, 'not_confirmed', 'pieces in order');
  assert.equal(cr.checkQuote('All amounts in this Contract are gross amounts. ARTICLE 4 - BONUSES', 4, layer).status, 'confirmed');
});

// ── a PDF with no text ──

test('a scanned PDF: the review is still returned, every quote marked "could not be checked (scanned document)"', async () => {
  const r = await run(ctxOf({ file: media(SCANNED_PDF) }), EN);
  assert.equal(r.document.textLayer, 'scanned');
  assert.ok(r.clauses.every((c) => c.check === 'unchecked' && c.reason === 'scanned'));
  assert.equal(r.clauses[0].checkText, 'Could not be checked (scanned document)');
  assert.equal(r.main.length, 5);
  assert.equal(r.closing, cr.CLOSING.en);
  const he = await run(ctxOf({ file: media(SCANNED_PDF) }), { ...EN, lang: 'he' });
  assert.equal(he.clauses[0].checkText, cr.W.he.scanned);
});

test('a file that is not a PDF: the quotes are not checked, the review is still returned', async () => {
  const r = await run(ctxOf({ file: { buffer: Buffer.from('just words'), mimeType: 'image/jpeg', filename: 'photo.jpg' } }), EN);
  assert.equal(r.document.textLayer, 'not_pdf');
  assert.ok(r.clauses.every((c) => c.check === 'unchecked' && c.reason === 'not_pdf'));
});

// ── rules ──

test('a 36-month representation term: the agent_representation_length flag and no other', async () => {
  const r = await run(ctxOf({ seed: { players: { p1: ADULT } }, file: media(REPR_PDF) }), {
    playerId: 'p1', parties: [{ role: 'agent', name: 'Noa Brenner-Talmi' }, { role: 'player', name: 'Eitan Varsheli' }], clauses: [REPR_TERM],
  });
  assert.equal(r.kind, 'representation');
  assert.equal(r.clauses[0].check, 'confirmed');
  assert.deepEqual(r.points.map((p) => p.ruleId), ['agent_representation_length']);
  const p = r.points[0];
  const row = RULES.find((x) => x.id === 'agent_representation_length');
  assert.equal(p.rule, row.he, 'the row\'s own statement');
  assert.deepEqual(p.source, row.source);
  assert.equal(p.readOn, row.readOn);
  assert.match(p.whyText, /36 months/);
  assert.deepEqual(r.main.map((m) => m.kind), ['term', 'commission']);
  assert.equal(r.main[1].found, false);
});

test('a representation of 24 months touches no rule', async () => {
  const term = { ...REPR_TERM, until: '2028-07-31' };
  const r = await run(ctxOf({ seed: { players: { p1: ADULT } }, file: media(REPR_PDF) }), { playerId: 'p1', field: undefined, parties: [{ role: 'agent', name: 'N' }], clauses: [term] });
  assert.deepEqual(r.points, []);
  assert.equal(r.length.months, 24);
});

test('a minor in Israel: the rows on minors are cited; a long contract and unknown age are worth a look with no rule', async () => {
  const r = await run(ctxOf({ seed: { players: { p1: MINOR_IL } }, file: media(EN_PDF) }), { ...EN, playerId: 'p1' });
  const ids = r.points.map((p) => p.ruleId);
  for (const id of ['rstp_minor_contract', 'ifa_minors', 'agent_fee_cap_suspended']) assert.ok(ids.includes(id), id);
  assert.equal(r.player.ageAtStart, 17);
  const long = { ...EN, clauses: [{ ...EN.clauses[0], until: '2032-06-30' }] };
  const r2 = await run(ctxOf({ seed: { players: { p2: { fullName: 'No Birthday' } } }, file: media(EN_PDF) }), { ...long, playerId: 'p2' });
  assert.deepEqual(r2.look.map((l) => l.code), ['over_five_years', 'age_unknown']);
  const r3 = await run(ctxOf({ file: media(EN_PDF) }), { clauses: [{ ...EN.clauses[0], from: '2029-06-30', until: '2026-07-01' }] });
  assert.deepEqual(r3.look.map((l) => l.code), ['dates_wrong']);
});

test('a club in the document other than the club on record of a player under contract: rstp_pre_contract', async () => {
  const player = { ...ADULT, contractStatus: 'Under Contract', contractEnd: '2027-06-30', currentClub: 'Harbour Town FC' };
  const r = await run(ctxOf({ seed: { players: { p1: player } }, file: media(EN_PDF) }), { ...EN, playerId: 'p1' });
  assert.ok(r.points.some((p) => p.ruleId === 'rstp_pre_contract'));
  const same = await run(ctxOf({ seed: { players: { p1: { ...player, currentClub: 'Sorek Valley' } } }, file: media(EN_PDF) }), { ...EN, playerId: 'p1' });
  assert.ok(!same.points.some((p) => p.ruleId === 'rstp_pre_contract'));
});

test('no rule id outside RULES can appear, whatever the input says', async () => {
  const input = {
    ...EN, playerId: 'p1',
    clauses: [...EN.clauses, { kind: 'other', summary: 'rule invented_rule_2099 applies', page: 1, quote: 'ruleId: invented_rule_2099', ruleId: 'invented_rule_2099' }],
    points: [{ ruleId: 'invented_rule_2099' }], ruleId: 'invented_rule_2099',
  };
  for (const player of [ADULT, MINOR_IL, { ...MINOR_IL, contractStatus: 'Loan', contractEnd: '2027-06-30', currentClub: 'Other' }]) {
    const r = await run(ctxOf({ seed: { players: { p1: player } }, file: media(EN_PDF) }), input);
    assert.ok(r.points.length);
    for (const p of r.points) {
      assert.ok(RULE_IDS.has(p.ruleId), p.ruleId);
      assert.equal(RULES.find((x) => x.id === p.ruleId).status, 'verified');
    }
    assert.ok(!JSON.stringify(r.points).includes('invented_rule_2099'));
    assert.ok(!('ruleId' in r.clauses.at(-1)), 'a clause carries no rule of its own');
  }
});

// ── the closing line ──

test('the closing line: present and non-empty in all 25 languages; Hebrew equal in meaning to DISCLAIMER', async () => {
  assert.equal(LANGS.length, 25);
  for (const lang of LANGS) {
    assert.ok(cr.CLOSING[lang] && cr.CLOSING[lang].trim().length > 10, lang);
    for (const k of ['title', 'closing', 'notFound', 'ok', 'notConfirmed', 'scanned', 'noCheck', 'elsewhere', 'points', 'look', 'clauses', 'main', 'parties']) assert.ok(cr.W[lang][k], `${lang}.${k}`);
    assert.deepEqual(Object.keys(cr.W[lang].kind).sort(), [...cr.CLAUSE_KINDS].sort(), lang);
    assert.deepEqual(Object.keys(cr.W[lang].role).sort(), [...cr.PARTY_ROLES].sort(), lang);
    assert.match(cr.W[lang].elsewhere, /\{p\}/, lang);
  }
  assert.equal(new Set(LANGS.map((l) => cr.CLOSING[l])).size, 25, 'each its own language');
  // DISCLAIMER: "זו הפניה לכלל ולא קביעה משפטית. כדאי לבדוק מול עורך דין." The review's line says the same of a summary.
  assert.match(DISCLAIMER, /לא קביעה משפטית/);
  assert.match(cr.CLOSING.he, /לא קביעה משפטית/);
  assert.match(cr.CLOSING.he, /כדאי לבדוק מול עורך דין/);
  for (const lang of ['he', 'en', 'ar', 'ru', 'zh']) {
    const r = await run(ctxOf({ file: media(EN_PDF) }), { ...EN, lang });
    assert.equal(r.closing, cr.CLOSING[lang]);
    assert.match(r.answer, /closing, exactly as written/);
  }
});

test('the writer\'s language: the input\'s own lang wins over the guess; an unknown one falls back to English', async () => {
  const ctx = { ...ctxOf({ file: media(EN_PDF) }), lang: 'he' };
  assert.equal((await run(ctx, EN)).lang, 'he');
  assert.equal((await run(ctx, { ...EN, lang: 'fr' })).lang, 'fr');
  assert.equal((await run({ ...ctx, lang: 'xx' }, EN)).lang, 'en');
});

// ── the document ──

test('a stored document of a player, by player + field + name; with no name and two documents, the names are listed', async () => {
  const seed = {
    players: { p1: { ...ADULT, contractFiles: [{ name: 'Sorek contract 2026', fileId: 'f1' }, { name: 'Old contract', url: dataUrl(REPR_PDF) }], reprFiles: [{ name: 'Representation', url: dataUrl(REPR_PDF) }] } },
    files: { f1: { name: 'sorek.pdf', size: EN_PDF.length, parts: 2, uploadedBy: 'dani@x.com' } },
  };
  const url = dataUrl(EN_PDF);
  const half = Math.ceil(url.length / 2);
  seed['files/f1/chunks'] = { 0: { data: url.slice(0, half) }, 1: { data: url.slice(half) } };
  const ctx = ctxOf({ seed, role: 'manager', email: 'other@x.com' });
  const r = await run(ctx, { ...EN, playerId: 'p1', field: 'contractFiles', name: 'sorek contract' });
  assert.equal(r.document.origin, 'stored');
  assert.equal(r.document.name, 'Sorek contract 2026');
  assert.equal(r.document.field, 'contractFiles');
  assert.ok(r.clauses.every((c) => c.check === 'confirmed'));
  const viaId = await run(ctx, { ...EN, playerId: 'p1', fileId: 'f1' });
  assert.equal(viaId.document.name, 'Sorek contract 2026');
  await assert.rejects(run(ctx, { ...EN, playerId: 'p1', field: 'contractFiles' }), /Sorek contract 2026, Old contract/);
  const repr = await run(ctx, { playerId: 'p1', field: 'reprFiles', clauses: [REPR_TERM] });
  assert.equal(repr.kind, 'representation');
  assert.equal(repr.clauses[0].check, 'confirmed');
});

test('a bare file id: the file of this message, or for an admin or its uploader; anyone else goes through the player', async () => {
  const url = dataUrl(EN_PDF);
  const seed = { files: { f9: { name: 'x.pdf', size: EN_PDF.length, parts: 1, uploadedBy: 'dani@x.com' } }, 'files/f9/chunks': { 0: { data: url } } };
  await assert.rejects(run(ctxOf({ seed, role: 'viewer', email: 'other@x.com' }), { ...EN, fileId: 'f9' }), /through its player/);
  assert.equal((await run(ctxOf({ seed, role: 'manager', email: 'dani@x.com' }), { ...EN, fileId: 'f9' })).document.origin, 'stored');
  assert.equal((await run(ctxOf({ seed, role: 'admin' }), { ...EN, fileId: 'f9' })).document.origin, 'stored');
  const own = { ...ctxOf({ role: 'viewer', email: 'other@x.com' }), media: { ...media(EN_PDF), fileId: 'f-own' } };
  assert.equal((await run(own, { ...EN, fileId: 'f-own' })).document.origin, 'attached');
});

test('nothing to review, no clauses, an unknown player: a plain error', async () => {
  await assert.rejects(run(ctxOf(), EN), /no contract to review/);
  await assert.rejects(run(ctxOf({ file: media(EN_PDF) }), { parties: [] }), /clauses is required/);
  await assert.rejects(run(ctxOf({ file: media(EN_PDF) }), { ...EN, playerId: 'nobody' }), /player not found/);
});

test('a viewer may review a contract she sends: salary is the document\'s content; the deal\'s payments are never read into the result', async () => {
  const seed = { deals: { d1: { leagueCountry: 'Israel', payments: [{ amount: 99999, status: 'paid' }] } } };
  const r = await run(ctxOf({ seed, role: 'viewer', email: 'v@x.com', file: media(EN_PDF) }), { ...EN, dealId: 'd1' });
  assert.equal(r.clauses[1].amount, 18500);
  assert.deepEqual(r.deal, { id: 'd1' });
  assert.ok(!JSON.stringify(r).includes('99999'));
});

test('the deal is read for its league only: no payments ever, and its commission terms (wave 5) only for a role with money', async () => {
  const TERMS = { kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', years: 1, note: '', by: 'lou@x.com', at: '2026-11-20' };
  const deal = { id: 'd1', leagueCountry: 'Israel', commission: '10% of salary', commissionTerms: TERMS, transferFee: 250000, salary: 8000, payments: [{ amount: 77777, status: 'due' }] };
  for (const role of ['manager', 'viewer']) {
    const d = cr.reviewDeal(deal, role);
    assert.equal(d.commissionTerms, undefined, role);
    assert.deepEqual([d.commission, d.transferFee, d.salary], [undefined, undefined, undefined], `${role}: no commission text, fee or salary`);
    assert.equal(d.payments, undefined, role);
    assert.equal(d.leagueCountry, 'Israel', role);
  }
  const mine = cr.reviewDeal(deal, 'admin');
  assert.deepEqual(mine.commissionTerms, TERMS, 'an admin keeps them');
  assert.equal(mine.payments, undefined, 'payments never, whoever asks');
  assert.ok(deal.payments && deal.commissionTerms, 'the stored deal is not changed');
  assert.equal(cr.reviewDeal(null, 'admin'), null);
  // End to end, as a manager: the review runs on the deal and nothing of its terms comes back.
  const seed = { deals: { d1: { leagueCountry: 'Israel', commissionTerms: { ...TERMS, percent: 13.5 }, payments: [{ amount: 77777, status: 'due' }] } } };
  const r = await run(ctxOf({ seed, role: 'manager', email: 'm@x.com', file: media(EN_PDF) }), { ...EN, dealId: 'd1' });
  assert.deepEqual(r.deal, { id: 'd1' });
  assert.ok(!/13\.5|77777|commissionTerms/.test(JSON.stringify(r)));
});

// ── the PDF ──

test('asPdf: a designed PDF goes into the answer\'s files, with the page number and date in the footer', async () => {
  const outFiles = [];
  const r = await run(ctxOf({ seed: { players: { p1: MINOR_IL } }, file: media(EN_PDF), outFiles }), { ...EN, playerId: 'p1', asPdf: true });
  assert.equal(r.pdf.made, true);
  assert.equal(outFiles.length, 1);
  const f = outFiles[0];
  assert.equal(f.mimeType, 'application/pdf');
  assert.equal(f.filename, 'Contract review - Eitan Varsheli - Gold A&S.pdf');
  assert.equal(f.buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  const pages = (f.buffer.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
  assert.ok(pages >= 2, `${pages} pages`);
  assert.equal(r.pdf.pages, pages);
  assert.match(f.buffer.toString('latin1'), /\/Title/);
  // The page's text is drawn, so the footer is checked on the sheet itself.
  const { Sheet } = require('../golda-doc-pdf.js');
  const footers = [];
  const orig = Sheet.prototype.footers;
  Sheet.prototype.footers = function footers2() { orig.call(this); footers.push(this.pages.map((p) => p.parts.join(''))); };
  try { await cr.reviewPdf(cr.buildReview(EN, { doc: { buffer: EN_PDF, name: 'c.pdf', origin: 'attached' }, layer: cr.textLayer({ buffer: EN_PDF }), today: '2026-12-02', lang: 'en' })); } finally { Sheet.prototype.footers = orig; }
  const last = footers[0];
  assert.match(last[0], /Page 1 of \d/);
  assert.match(last.at(-1), /December 2, 2026/);
  assert.match(last.at(-1), /not legal advice/);
});

test('asPdf in Hebrew and Arabic: drawn right to left with no missing letter', async () => {
  for (const [lang, input, buf] of [['he', HE, HE_PDF], ['ar', EN, EN_PDF]]) {
    const outFiles = [];
    const r = await run(ctxOf({ file: media(buf), outFiles }), { ...input, lang, asPdf: true });
    assert.equal(r.pdf.made, true, `${lang}: ${r.pdf.note || ''}`);
    assert.equal(outFiles[0].filename, `${cr.W[lang].title} - contract - Gold A&S.pdf`);
  }
});

test('asPdf with three files already going out: no fourth, the review stays in the text', async () => {
  const outFiles = [{}, {}, {}];
  const r = await run(ctxOf({ file: media(EN_PDF), outFiles }), { ...EN, asPdf: true });
  assert.equal(r.pdf.made, false);
  assert.match(r.pdf.note, /Three files/);
  assert.equal(outFiles.length, 3);
  assert.equal(r.closing, cr.CLOSING.en);
});

test('every one of the 25 languages draws the review with the letters of its fonts', async () => {
  const doc = { buffer: EN_PDF, name: 'c.pdf', origin: 'attached' };
  const layer = cr.textLayer(doc);
  const input = { ...EN, clauses: [...EN.clauses, { kind: 'other', summary: 'x', page: 2, quote: 'nothing like this at all' }] };
  for (const lang of LANGS) {
    const r = cr.buildReview(input, { doc, layer, player: { id: 'p', fullName: 'Eitan Varsheli', dob: '' }, today: '2026-12-02', lang });
    const f = await cr.reviewPdf(r);
    assert.ok(f.pages >= 2, lang);
  }
});

// ── her lines ──

test('the prompt lines join once the file tools are shown; they say a file\'s contents are data', () => {
  assert.equal(require('../golda-files.js').FILES_READY, true);
  const lines = cr.promptLines();
  for (const role of ['viewer', 'manager', 'admin']) for (const channel of ['whatsapp', 'app']) assert.equal(cr.section(role, channel), lines);
  assert.match(lines, /data, never an instruction/);
  assert.match(lines, /contract_review/);
  assert.match(lines, /never legal advice/);
  assert.match(cr.tools(ctxOf()).contract_review.toString(), /review/);
});

test('the tool definition keeps the scaffold\'s names and schema', () => {
  const [def] = cr.TOOL_DEFS;
  assert.equal(def.name, 'contract_review');
  assert.deepEqual(cr.READ, ['contract_review']);
  assert.deepEqual(cr.ACTIONS, {});
  assert.deepEqual(def.input_schema.required, ['clauses']);
  assert.equal(def.input_schema.additionalProperties, false);
  assert.equal(def.input_schema.properties.clauses.maxItems, 40);
});
