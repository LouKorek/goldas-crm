// Media monitoring (wave 4, package C): which players a pass reads and in what
// order, what goes to the model (names, clubs, positions: never money), what is
// kept of its answer (only a page the search returned, sure, fresh, new, not a
// social network or Transfermarkt, three a player), the cost ceiling and the
// share, the cost recorded also on failure, once a day unless forced, the
// prune, the briefing's and the meeting brief's readers, the app's read and
// hide, and the conversation's tool. A fake client and an in-memory
// Firestore: nothing here reaches the network. All people, clubs and pages are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
delete process.env.ANTHROPIC_API_KEY;
delete process.env.SCRAPER_API_KEY;
globalThis.fetch = async () => { throw new Error('a test may not call the network'); };
const { fakeDb, stubFirestore, OWNER, MANAGER } = require('./fake-firestore.js');

const fsAdmin = stubFirestore(() => null);
const media = require('../golda-media.js');
const radar = require('../golda-radar.js');
const cost = require('../golda-cost.js');
const { ACTIONS: PERMISSION_ACTIONS } = require('@goldas/domain');

const M = media._internal;
const ON = { ready: true };
const H = 3600000, DAY = 24 * H;
const NOW = new Date('2026-11-25T06:00:00Z');   // Wednesday 08:00 in Israel
const TODAY = '2026-11-25';
const AT = NOW.getTime();
const VIEWER = { email: 'v@test.example', name: 'Vera Viewer', role: 'viewer' };
const MONEY = ['987654', '555555', '2029-06-30'];

// The CRM the pass reads. The amounts and the contract date must never leave it.
const PLAYERS = {
  p1: { fullName: 'Amir Fiktivi', nameHe: 'אמיר פיקטיבי', stage: 'represented', currentClub: 'Hapoel Imaginary', primaryPosition: 'ST', salary: 987654, transferFee: 555555, contractEnd: '2029-06-30' },
  p2: { fullName: 'Dana Madumyenet', stage: 'represented', gender: 'Women', currentClub: 'FC Nowhere', primaryPosition: 'CB' },
  p3: { fullName: 'Tracked Someone', stage: 'tracking', currentClub: 'Ajax Fictional' },
  p4: { fullName: 'Gone Player', stage: 'represented', currentClub: 'Lazio Fictional', deletedAt: '2026-01-01' },
  p5: { fullName: 'Yoni Bdayoni', stage: 'represented', currentClub: 'Maccabi Somewhere', primaryPosition: 'GK' },
};
const DEALS = { d1: { playerId: 'p5', playerName: 'Yoni Bdayoni', clubName: 'Real Fiction', stage: 'Negotiation', commission: 777777 } };

// The model, faked: a search answer carries the pages it found and the JSON it wrote.
const usage = (searches = 0) => ({ input_tokens: 2000, output_tokens: 800, server_tool_use: { web_search_requests: searches } });
const pages = (...urls) => ({ type: 'web_search_tool_result', tool_use_id: 't1', content: urls.map((url) => ({ type: 'web_search_result', url, title: 'a page' })) });
const answer = (mentions, { urls = mentions.map((x) => x.url).filter(Boolean), searches = 4, stop = 'end_turn' } = {}) =>
  ({ stop_reason: stop, usage: usage(searches), model: 'claude-opus-5-5', content: [...(urls.length ? [pages(...urls)] : []), { type: 'text', text: `\`\`\`json\n${JSON.stringify({ mentions })}\n\`\`\`` }] });
function fakeClient(answers = []) {
  const reqs = [];
  return { reqs, beta: { messages: { stream: (req, opts) => {
    reqs.push({ req: structuredClone(req), hasSignal: !!(opts && opts.signal) });
    const a = answers.shift();
    return { finalMessage: async () => { if (a instanceof Error) throw a; if (!a) throw new Error('the test expected no further model call'); return a; } };
  } } } };
}
const jobOf = () => { const notes = []; return { notes, note: (s) => notes.push(s) }; };
const mention = (o = {}) => ({ player: '1', title: 'פיקטיבי כבש צמד', summary: 'שני שערים בניצחון', url: 'https://news.example/a', date: '2026-11-24', lang: 'he', kind: 'match', tone: 'good', sure: true, ...o });
const dbWith = (extra = {}) => fakeDb({ players: PLAYERS, deals: DEALS, ...extra });
// The ref the pass gave a player: the order it was sent in.
const refOf = (client, name) => String(JSON.parse(client.reqs[0].req.messages[0].content).players.findIndex((p) => p.name === name) + 1);

// ── off by default ────────────────────────────────────────────────────────────

test('switched off, the module shows nothing and does nothing (MEDIA_READY, flipped by the merge step)', async () => {
  const OFF = { ready: false };
  // The exports follow the flag: empty while it is off, the definition once it is on.
  assert.deepEqual(media.TOOL_DEFS, media.MEDIA_READY ? M.DEFS : []);
  assert.deepEqual(media.READ, media.MEDIA_READY ? ['player_media'] : []);
  assert.deepEqual(media.ACTIONS, {});
  assert.deepEqual(media.tools({ db: fakeDb(), role: 'admin' }, OFF), {});
  assert.equal(media.section('admin', 'whatsapp', OFF), '');
  const db = dbWith();
  const client = fakeClient([]);
  assert.deepEqual(await media.runMedia(db, NOW, jobOf(), { client, force: true, ...OFF }), { skipped: 'off' });
  assert.equal(client.reqs.length, 0);
  assert.deepEqual(db.all('player_media'), []);
  assert.equal(db.read('app_meta', 'goldaMedia'), undefined);
});

test('switched on, the definition passes the registry\'s own checks: read for everyone, a clean schema', () => {
  assert.deepEqual(M.DEFS.map((t) => t.name), ['player_media']);
  for (const t of M.DEFS) {
    assert.match(t.name, /^[a-z][a-z0-9_]*$/);
    assert.equal(t.input_schema.type, 'object');
    assert.ok(t.description);
  }
  assert.ok(PERMISSION_ACTIONS.includes('read'));
  assert.equal(typeof media.tools({ db: fakeDb(), role: 'viewer' }, ON).player_media, 'function');
  assert.match(media.section('admin', 'whatsapp', ON), /player_media/);
  assert.match(media.section('viewer', 'app', ON), /rumour/);
  assert.equal(media.section('player', 'whatsapp', ON), '');
});

// ── the players of a pass ─────────────────────────────────────────────────────

test('the pass reads represented players only, with another spelling when the card has one, and no money', () => {
  const list = M.ourPlayers({ players: Object.entries(PLAYERS).map(([id, p]) => ({ id, ...p })), deals: Object.entries(DEALS).map(([id, d]) => ({ id, ...d })), projects: [] });
  assert.deepEqual(list.map((p) => p.id).sort(), ['p1', 'p2', 'p5']);
  const amir = list.find((p) => p.id === 'p1');
  assert.deepEqual(amir, { id: 'p1', name: 'Amir Fiktivi', alsoSpelled: 'אמיר פיקטיבי', club: 'Hapoel Imaginary', position: 'ST', priority: false });
  assert.equal(list.find((p) => p.id === 'p5').priority, true, 'an open deal');
  const withProject = M.ourPlayers({ players: [{ id: 'p2', ...PLAYERS.p2 }], projects: [{ id: 'g1', playerId: 'p2', status: 'active' }, { id: 'g2', playerId: 'p2', status: 'done' }] });
  assert.equal(withProject[0].priority, true, 'an active project');
  const closed = M.ourPlayers({ players: [{ id: 'p5', ...PLAYERS.p5 }], deals: [{ id: 'x', playerId: 'p5', stage: 'Contract Signed' }, { id: 'y', playerId: 'p5', stage: 'Negotiation', closedAt: 1 }] });
  assert.equal(closed[0].priority, false, 'a closed deal is not a reason');
  assert.ok(!JSON.stringify(list).match(/987654|555555|2029-06-30/));
});

test('pick order: a busy player who is due first, then by turn (never read, then the longest unread), so everyone gets a turn', () => {
  const P = (id, priority = false) => ({ id, name: id.toUpperCase(), alsoSpelled: '', club: '', position: '', priority });
  const list = [P('a'), P('b'), P('c'), P('d', true), P('e', true)];
  // Never read: the busy ones first, then the rest by name.
  assert.deepEqual(M.pickPlayers(list, {}, AT, 3).map((p) => p.id), ['d', 'e', 'a']);
  // d read yesterday: not due, back in the turn order; e due.
  const scanned = { a: AT - 5 * DAY, b: AT - 9 * DAY, c: AT - 1 * DAY, d: AT - 1 * DAY, e: AT - 3 * DAY };
  assert.deepEqual(M.pickPlayers(list, scanned, AT, 3).map((p) => p.id), ['e', 'b', 'a']);
  // Rotation over passes: every player is read within a few passes, however many are busy.
  const many = [...Array(10)].map((_, i) => P(`b${i}`, true)).concat([...Array(6)].map((_, i) => P(`q${i}`)));
  const seen = new Set();
  const map = {};
  for (let day = 0; day < 4; day++) for (const p of M.pickPlayers(many, map, AT + day * DAY, 8)) { seen.add(p.id); map[p.id] = AT + day * DAY; }
  assert.equal(seen.size, many.length);
});

test('review 3: busy players take at most 4 of the 8 places, so sixteen of them cannot starve the rest', () => {
  const P = (id, priority = false) => ({ id, name: id.toUpperCase(), alsoSpelled: '', club: '', position: '', priority });
  const busy = [...Array(16)].map((_, i) => P(`b${String(i).padStart(2, '0')}`, true));
  const quiet = [...Array(12)].map((_, i) => P(`q${String(i).padStart(2, '0')}`));
  const all = [...busy, ...quiet];
  const map = {};
  const first = {};
  for (let day = 0; day < 6; day++) {
    const pass = M.pickPlayers(all, map, AT + day * DAY);
    assert.equal(pass.length, 8);
    assert.ok(pass.filter((p) => p.priority).length <= 4, `day ${day}: at most 4 busy`);
    for (const p of pass) { map[p.id] = AT + day * DAY; if (first[p.id] === undefined) first[p.id] = day; }
  }
  // 12 quiet players at 4 a pass: all read within three passes; the busy ones keep their 4 places.
  assert.ok(quiet.every((p) => first[p.id] !== undefined && first[p.id] <= 2), 'every quiet player had a turn within three passes');
  assert.ok(busy.every((p) => first[p.id] !== undefined), 'and every busy one');
  // Few quiet players: busy ones fill the pass.
  const few = M.pickPlayers([...busy, P('q-only')], {}, AT);
  assert.equal(few.length, 8);
  assert.deepEqual(few.filter((p) => !p.priority).map((p) => p.id), ['q-only']);
});

test('review 7: what the pass itself can spend (the answer at max_tokens and every search) stays well inside the media share', async () => {
  // The request one pass really sends.
  const client = fakeClient([answer([])]);
  await media.runMedia(dbWith(), NOW, jobOf(), { client, ...ON });
  const { req } = client.reqs[0];
  const searches = req.tools.reduce((n, t) => n + (Number(t.max_uses) || 0), 0);
  const worst = cost.priceOf({ model: req.model, usage: { input_tokens: 0, output_tokens: req.max_tokens, server_tool_use: { web_search_requests: searches } } }).usd;
  const share = cost.DEFAULT_CAP_USD * M.MEDIA_SHARE;
  // At most $0.20 of the $0.75 share, leaving the rest for the pages the search reads in.
  assert.ok(worst <= 0.2 + 1e-9, `the answer and the searches cost $${worst.toFixed(3)}`);
  assert.ok(share - worst >= 0.5, 'room for the search results');
  assert.equal(M.SEARCHES_PER_PASS, 8, 'max_uses stays 8');
});

// ── one pass end to end ───────────────────────────────────────────────────────

test('one pass: one call with web search, only pages the search returned, sure, fresh, new and not blocked; rows, turn map and the day written', async () => {
  const db = dbWith({
    golda_radar: { r1: { kind: 'transfer', playerIds: ['p1'], sources: ['https://www.radar.example/known'] } },
    app_meta: { goldaMedia: { lockUntil: AT + 10 * 60000, scanned: { gone: 5 } } },
  });
  await db.collection('player_media').doc(M.mediaKey('p1', 'https://old.example/x')).set({ key: M.mediaKey('p1', 'https://old.example/x'), playerId: 'p1', playerName: 'Amir Fiktivi', url: 'https://old.example/x', title: 't', foundAt: AT - 3 * DAY, hidden: false });
  // The refs are given in the request: the fake answers with the refs it was sent.
  const client = fakeClient([]);
  client.beta.messages.stream = (req, opts) => {
    client.reqs.push({ req: structuredClone(req), hasSignal: !!(opts && opts.signal) });
    const r = (name) => refOf(client, name);
    const ms = [
      mention({ player: r('Amir Fiktivi'), url: 'https://www.news.example/a?id=1#top' }),                       // kept (normalised)
      mention({ player: r('Amir Fiktivi'), url: 'https://interview.example/b', kind: 'interview', tone: 'neutral', title: 'ראיון: חוזה של €1.5m על השולחן', summary: 'Salary 300 אלף שקל discussed', lang: 'EN' }), // kept, amounts scrubbed
      mention({ player: r('Amir Fiktivi'), url: 'https://never-returned.example/c' }),                         // not a page the search returned
      mention({ player: r('Dana Madumyenet'), url: 'https://namesake.example/d', sure: false }),               // not sure it is her
      mention({ player: r('Dana Madumyenet'), url: 'https://stale.example/e', date: '2026-11-01' }),           // too old
      mention({ player: r('Dana Madumyenet'), url: 'https://future.example/e2', date: '2026-11-30' }),         // in the future
      mention({ player: r('Dana Madumyenet'), url: 'https://undated.example/e3', date: '25/11/2026' }),         // no real date
      mention({ player: r('Amir Fiktivi'), url: 'https://old.example/x' }),                                    // already stored for him
      mention({ player: r('Amir Fiktivi'), url: 'https://radar.example/known' }),                              // already a radar source
      mention({ player: r('Dana Madumyenet'), url: 'https://www.instagram.com/p/xyz' }),                        // social network
      mention({ player: r('Dana Madumyenet'), url: 'https://www.transfermarkt.co.uk/dana/profil/spieler/1' }),  // Transfermarkt
      mention({ player: r('Yoni Bdayoni'), url: 'https://gossip.example/f', kind: 'rumour', tone: 'neutral', title: 'שמועה: בדיוני לקפריסין' }), // kept, a rumour
      mention({ player: '99', url: 'https://news.example/g' }),                                                // no such player
      mention({ player: r('Yoni Bdayoni'), url: 'https://news.example/h', kind: 'weird', tone: 'great' }),     // kept, kind and tone defaulted
    ];
    const returned = ms.map((m) => m.url).filter((u) => !u.includes('never-returned'));
    const a = answer(ms, { urls: returned, searches: 6 });
    return { finalMessage: async () => a };
  };
  const job = jobOf();
  const out = await media.runMedia(db, NOW, job, { client, ...ON });

  // One call, the search tool the radar uses, at most 8 searches, the media effort, a stop signal.
  assert.equal(client.reqs.length, 1);
  const { req, hasSignal } = client.reqs[0];
  assert.ok(hasSignal, 'the call can be stopped at 8 minutes');
  assert.deepEqual(req.tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }]);
  assert.deepEqual(req.output_config, { effort: 'low' });
  assert.equal(req.model, 'claude-opus-5-5');
  const ask = JSON.parse(req.messages[0].content);
  assert.equal(ask.today, TODAY);
  assert.equal(ask.since, '2026-11-11');
  assert.deepEqual(ask.players.map((p) => p.name).sort(), ['Amir Fiktivi', 'Dana Madumyenet', 'Yoni Bdayoni']);
  assert.equal(ask.players[0].name, 'Yoni Bdayoni', 'the player with an open deal first');
  const amir = ask.players.find((p) => p.name === 'Amir Fiktivi');
  assert.deepEqual(amir, { ref: amir.ref, name: 'Amir Fiktivi', alsoSpelled: 'אמיר פיקטיבי', club: 'Hapoel Imaginary', position: 'ST', known: ['https://old.example/x', 'https://radar.example/known'] });
  // What goes to the model: no money, no contract terms, no deal.
  for (const v of [...MONEY, '777777', 'Real Fiction', 'Negotiation']) assert.ok(!JSON.stringify(req).includes(v), v);

  // What was kept.
  const rows = db.all('player_media').filter((r) => r.foundAt === AT).sort((a, b) => a.url.localeCompare(b.url));
  assert.deepEqual(rows.map((r) => r.url), ['https://gossip.example/f', 'https://interview.example/b', 'https://news.example/a?id=1', 'https://news.example/h']);
  const a = rows.find((r) => r.url === 'https://news.example/a?id=1');
  assert.deepEqual(a, { id: M.mediaKey('p1', 'https://news.example/a?id=1'), key: M.mediaKey('p1', 'https://news.example/a?id=1'), playerId: 'p1', playerName: 'Amir Fiktivi',
    title: 'פיקטיבי כבש צמד', summary: 'שני שערים בניצחון', url: 'https://news.example/a?id=1', host: 'news.example', lang: 'he', date: '2026-11-24', kind: 'match', tone: 'good',
    foundAt: AT, hidden: false, hiddenBy: null, hiddenAt: null });
  const b = rows.find((r) => r.url === 'https://interview.example/b');
  assert.ok(!/1\.5|300|€/.test(b.title + b.summary), 'no amount of money is kept');
  assert.equal(b.lang, 'en');
  assert.equal(rows.find((r) => r.url === 'https://gossip.example/f').kind, 'rumour');
  const h = rows.find((r) => r.url === 'https://news.example/h');
  assert.deepEqual([h.kind, h.tone], ['other', 'neutral']);

  // The summary and the note: counts only.
  assert.deepEqual(out, { players: 3, searches: 6, found: 14, saved: 4, unsourced: 1, unsure: 1, old: 3, blocked: 2, invalid: 1, duplicate: 2, overLimit: 0, pruned: 0 });
  assert.equal(job.notes.length, 1);
  assert.ok(!/Amir|Dana|Yoni|פיקטיבי|example|http/.test(job.notes[0]), job.notes[0]);

  // The state: the day, the turn map (a player no longer ours dropped), the background's lock untouched.
  const meta = db.read('app_meta', 'goldaMedia');
  assert.equal(meta.lastRunDay, TODAY);
  assert.equal(meta.lastRunAt, AT);
  assert.deepEqual(meta.scanned, { p1: AT, p2: AT, p5: AT });
  assert.equal(meta.lockUntil, AT + 10 * 60000, 'runMedia never takes or clears the lock');

  // The cost: one ledger row of kind media, with the searches.
  const day = await cost.readDay(db, AT);
  assert.equal(day.byKind.media.calls, 1);
  assert.equal(day.byKind.media.usd, cost.priceOf({ model: 'claude-opus-5-5', usage: usage(6) }).usd);
  assert.equal(day.backgroundUsd, day.byKind.media.usd, 'background, inside the cap');
});

test('at most three new mentions of one player in a pass', async () => {
  const db = fakeDb({ players: { p1: PLAYERS.p1 } });
  const ms = ['a', 'b', 'c', 'd', 'e'].map((x) => mention({ url: `https://news.example/${x}` }));
  const client = fakeClient([answer(ms)]);
  const out = await media.runMedia(db, NOW, jobOf(), { client, ...ON });
  assert.equal(out.saved, 3);
  assert.equal(out.overLimit, 2);
  assert.equal(db.all('player_media').length, 3);
});

test('an answer without a search behind it keeps nothing', async () => {
  const db = fakeDb({ players: { p1: PLAYERS.p1 } });
  const client = fakeClient([answer([mention()], { urls: [], searches: 0 })]);
  const out = await media.runMedia(db, NOW, jobOf(), { client, ...ON });
  assert.equal(out.saved, 0);
  assert.equal(out.unsourced, 1);
});

test('a search that pauses is not resumed: one call a pass', async () => {
  const db = fakeDb({ players: { p1: PLAYERS.p1 } });
  const client = fakeClient([answer([mention()], { stop: 'pause_turn' })]);
  const out = await media.runMedia(db, NOW, jobOf(), { client, ...ON });
  assert.equal(client.reqs.length, 1);
  assert.equal(out.paused, true);
  assert.equal(out.saved, 1);
});

// ── cost ──────────────────────────────────────────────────────────────────────

test('the cost ceiling and the media share stop the pass before the call; nothing is marked as run', async () => {
  const job = jobOf();
  // The day's background ceiling reached.
  const capped = dbWith({ app_meta: { goldaCost: { capUsd: 5 } }, golda_cost: { [TODAY]: { totalUsd: 5, backgroundUsd: 5, byKind: { radar: { usd: 5, calls: 3 } }, calls: 3 } } });
  const c1 = fakeClient([]);
  assert.deepEqual(await media.runMedia(capped, NOW, job, { client: c1, force: true, ...ON }), { skipped: 'cost ceiling' });
  // Media's own 15% used ($0.75 of $5), the ceiling not reached.
  const share = dbWith({ golda_cost: { [TODAY]: { totalUsd: 1, backgroundUsd: 1, byKind: { media: { usd: 0.75, calls: 1 }, radar: { usd: 0.25, calls: 1 } }, calls: 2 } } });
  const c2 = fakeClient([]);
  assert.deepEqual(await media.runMedia(share, NOW, job, { client: c2, force: true, ...ON }), { skipped: 'media share' });
  // Just under the share: it runs.
  const under = dbWith({ golda_cost: { [TODAY]: { totalUsd: 0.74, backgroundUsd: 0.74, byKind: { media: { usd: 0.74, calls: 1 } }, calls: 1 } } });
  const c3 = fakeClient([answer([])]);
  assert.equal((await media.runMedia(under, NOW, jobOf(), { client: c3, force: true, ...ON })).saved, 0);
  assert.equal(c1.reqs.length + c2.reqs.length, 0, 'no call');
  assert.equal(c3.reqs.length, 1);
  for (const db of [capped, share]) assert.equal((db.read('app_meta', 'goldaMedia') || {}).lastRunDay, undefined, 'a later kick may try again');
  assert.equal(M.MEDIA_SHARE, 0.15);
  // A ceiling of 0 switches it off too.
  const zero = dbWith({ app_meta: { goldaCost: { capUsd: 0 } } });
  assert.deepEqual(await media.runMedia(zero, NOW, jobOf(), { client: fakeClient([]), force: true, ...ON }), { skipped: 'cost ceiling' });
});

test('a failed call is recorded as an estimate, the job fails, and the day is not marked', async () => {
  const db = dbWith();
  const client = fakeClient([Object.assign(new Error('overloaded for Amir Fiktivi'), { status: 529 })]);
  await assert.rejects(media.runMedia(db, NOW, jobOf(), { client, ...ON }), (e) => e.message === 'media search failed: HTTP 529');
  const day = await cost.readDay(db, AT);
  assert.equal(day.byKind.media.calls, 1);
  assert.equal(day.estimatedCalls, 1);
  assert.ok(day.byKind.media.usd >= 8 * cost.WEB_SEARCH_USD, 'every search the call allowed is counted');
  assert.equal((db.read('app_meta', 'goldaMedia') || {}).lastRunDay, undefined);
  assert.deepEqual(db.all('player_media'), []);
  // A timeout is said as a timeout, never with the error's text.
  const slow = fakeClient([Object.assign(new Error('aborted'), { name: 'AbortError' })]);
  await assert.rejects(media.runMedia(dbWith(), NOW, jobOf(), { client: slow, ...ON }), /media search failed: timeout$/);
});

test('the call is stopped at its time limit, and what it may have used is recorded', async () => {
  const db = fakeDb();
  const hanging = { beta: { messages: { stream: (req, { signal }) => ({ finalMessage: () => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Request was aborted.'), { name: 'Error' })));
  }) }) } } };
  // The pass's own timer does not hold the process open (a real request does): hold it here.
  const keep = setInterval(() => {}, 1000);
  let r;
  try { r = await M.searchPlayers([{ id: 'p1', name: 'Amir Fiktivi', alsoSpelled: '', club: '', position: '' }], { client: hanging, db, now: NOW, maxMs: 20 }); } finally { clearInterval(keep); }
  assert.deepEqual(r, { ai: false, reason: 'timeout', searches: 0 });
  const day = await cost.readDay(db, AT);
  assert.equal(day.byKind.media.calls, 1);
  assert.equal(day.estimatedCalls, 1);
  assert.equal(M.PASS_MAX_MS, 8 * 60000);
});

test('without an API key and a client the pass fails before spending anything', async () => {
  const db = dbWith();
  await assert.rejects(media.runMedia(db, NOW, jobOf(), ON), /media search failed: no ANTHROPIC_API_KEY/);
  assert.equal((await cost.readDay(db, AT)).calls, 0);
});

// ── once a day ────────────────────────────────────────────────────────────────

test('once a day unless forced; "run now" runs again the same day', async () => {
  const db = dbWith({ app_meta: { goldaMedia: { lastRunDay: TODAY } } });
  const client = fakeClient([answer([])]);
  const job = jobOf();
  assert.deepEqual(await media.runMedia(db, NOW, job, { client, ...ON }), { skipped: 'already today' });
  assert.equal(client.reqs.length, 0);
  assert.equal((await media.runMedia(db, NOW, jobOf(), { client, force: true, ...ON })).players, 3);
  assert.equal(client.reqs.length, 1);
  // The next day it runs on its own.
  const tomorrow = new Date(AT + DAY);
  const again = fakeClient([answer([])]);
  assert.equal((await media.runMedia(db, tomorrow, jobOf(), { client: again, ...ON })).players, 3);
  assert.equal(db.read('app_meta', 'goldaMedia').lastRunDay, '2026-11-26');
});

test('with no represented player the pass ends without a call and marks the day', async () => {
  const db = fakeDb({ players: { p3: PLAYERS.p3 } });
  const out = await media.runMedia(db, NOW, jobOf(), { client: fakeClient([]), ...ON });
  assert.deepEqual(out, { players: 0, searches: 0, found: 0, saved: 0, pruned: 0 });
  assert.equal(db.read('app_meta', 'goldaMedia').lastRunDay, TODAY);
});

// ── the prune and the hidden pages ────────────────────────────────────────────

test('prune: rows older than 180 days and beyond 40 a player go; a hidden row stays', async () => {
  const seed = {};
  const put = (id, o) => { seed[id] = { key: id, playerId: 'p1', playerName: 'Amir Fiktivi', title: 't', url: `https://n.example/${id}`, date: '2026-01-01', hidden: false, ...o }; };
  put('old', { foundAt: AT - 181 * DAY });
  put('oldHidden', { foundAt: AT - 400 * DAY, hidden: true });
  for (let i = 0; i < 42; i++) put(`n${String(i).padStart(2, '0')}`, { foundAt: AT - (i + 1) * H });
  put('other', { playerId: 'p2', foundAt: AT - 5 * DAY });
  assert.deepEqual(M.prunable(Object.entries(seed).map(([id, v]) => ({ id, ...v })), AT).sort(), ['n40', 'n41', 'old']);
  const db = dbWith({ player_media: seed });
  const out = await media.runMedia(db, NOW, jobOf(), { client: fakeClient([answer([])]), ...ON });
  assert.equal(out.pruned, 3);
  const left = db.all('player_media').map((r) => r.id);
  assert.ok(left.includes('oldHidden') && left.includes('other') && left.includes('n39'));
  assert.ok(!left.includes('old') && !left.includes('n40'));
});

test('a page an editor hid is never stored again for that player', async () => {
  const url = 'https://namesake.example/other-amir';
  const key = M.mediaKey('p1', url);
  const db = dbWith({ player_media: { [key]: { key, playerId: 'p1', playerName: 'Amir Fiktivi', title: 'not him', url, date: '2026-11-20', foundAt: AT - 5 * DAY, hidden: true, hiddenBy: OWNER.email, hiddenAt: AT - DAY } } });
  const client = fakeClient([answer([mention({ url })])]);
  // Amir is the only one read: the others were read just now.
  await db.collection('app_meta').doc('goldaMedia').set({ scanned: { p2: AT, p5: AT } });
  const out = await media.runMedia(db, NOW, jobOf(), { client, ...ON });
  assert.ok(JSON.parse(client.reqs[0].req.messages[0].content).players[0].known.includes(url), 'the search is told to skip it');
  assert.equal(out.duplicate, 1);
  assert.equal(out.saved, 0);
  assert.equal(db.read('player_media', key).hidden, true);
});

// ── the readers ───────────────────────────────────────────────────────────────

const row = (id, o) => [id, { key: id, playerId: 'p1', playerName: 'Amir Fiktivi', title: `title ${id}`, summary: 's', url: `https://n.example/${id}`, host: 'n.example', lang: 'he', date: '2026-11-24', kind: 'news', tone: 'neutral', hidden: false, ...o }];
const READ_DB = () => fakeDb({ player_media: Object.fromEntries([
  row('good1', { foundAt: AT - 1 * H, tone: 'good' }),
  row('bad1', { foundAt: AT - 3 * H, tone: 'bad', playerId: 'p2', playerName: 'Dana Madumyenet' }),
  row('rum1', { foundAt: AT - 2 * H, kind: 'rumour' }),
  row('n1', { foundAt: AT - 4 * H }),
  row('n2', { foundAt: AT - 5 * H }),
  row('n3', { foundAt: AT - 6 * H, date: '2026-11-25' }),
  row('hid', { foundAt: AT - 1 * H, tone: 'bad', hidden: true }),
  row('yday', { foundAt: AT - 25 * H, tone: 'bad' }),
  row('old', { foundAt: AT - 20 * DAY, date: '2026-11-01' }),
]) });

test('forBriefing: found in the last 24 hours, not hidden, at most five, bad news and rumours first', async () => {
  const db = READ_DB();
  const list = await media.forBriefing({ db, user: OWNER, now: NOW, ...ON });
  assert.deepEqual(list.map((r) => r.url.split('/').pop()), ['bad1', 'rum1', 'good1', 'n1', 'n2']);
  assert.deepEqual(list[0], { playerId: 'p2', player: 'Dana Madumyenet', title: 'title bad1', host: 'n.example', url: 'https://n.example/bad1', kind: 'news', tone: 'bad', date: '2026-11-24' });
  assert.deepEqual((await media.forBriefing({ db, user: MANAGER, now: NOW, ...ON })).length, 5, 'every briefing recipient');
  assert.deepEqual(await media.forBriefing({ db, user: { ...OWNER, role: 'player' }, now: NOW, ...ON }), []);
  assert.deepEqual(await media.forBriefing({ db, user: OWNER, now: NOW, ready: false }), [], 'off');
  // A day later the same rows are not told again.
  assert.deepEqual((await media.forBriefing({ db, user: OWNER, now: new Date(AT + DAY), ...ON })).length, 0);
});

test('forPlayers: the newest n of each player within the days, not hidden; a player with none is left out', async () => {
  const db = READ_DB();
  const out = await media.forPlayers(db, ['p1', 'p2', 'p9', 'p1'], { days: 14, n: 2, now: NOW, ...ON });
  assert.deepEqual(Object.keys(out).sort(), ['p1', 'p2']);
  assert.deepEqual(out.p1.map((r) => r.url.split('/').pop()), ['n3', 'good1']);
  assert.equal(out.p2[0].tone, 'bad');
  const wide = await media.forPlayers(db, ['p1'], { days: 30, n: 10, now: NOW, ...ON });
  assert.ok(wide.p1.some((r) => r.url.endsWith('/old')));
  assert.ok(!wide.p1.some((r) => r.url.endsWith('/hid')));
  assert.deepEqual(await media.forPlayers(db, ['p1'], { now: NOW, ready: false }), {}, 'off');
});

// ── the app ───────────────────────────────────────────────────────────────────

const get = (playerId) => ({ httpMethod: 'GET', queryStringParameters: { kind: 'media', playerId } });
const post = (body) => ({ httpMethod: 'POST', queryStringParameters: {}, body: JSON.stringify({ kind: 'media', ...body }) });
const ctxOf = (user) => ({ auth: { user } });

test('http: a reader gets a player\'s newest 20, not hidden, and whether he may hide', async () => {
  const seed = Object.fromEntries([...Array(23)].map((_, i) => row(`m${String(i).padStart(2, '0')}`, { foundAt: AT - i * H, date: `2026-11-${String(24 - (i % 10)).padStart(2, '0')}` })));
  seed.hid = row('hid', { foundAt: AT, hidden: true })[1];
  const db = fakeDb({ player_media: seed });
  const r = await media.http(get('p1'), ctxOf(VIEWER), { db, ...ON });
  assert.equal(r.statusCode, 200);
  const body = JSON.parse(r.body);
  assert.equal(body.canEdit, false);
  assert.equal(body.mentions.length, 20);
  assert.ok(!body.mentions.some((m) => m.id === 'hid'));
  assert.deepEqual(Object.keys(body.mentions[0]).sort(), ['date', 'foundAt', 'host', 'id', 'kind', 'lang', 'player', 'playerId', 'summary', 'title', 'tone', 'url']);
  assert.ok(body.mentions.every((m, i, a) => i === 0 || a[i - 1].date >= m.date), 'newest first');
  assert.deepEqual([body.lastRunDay, body.lastRunAt], [null, null], 'no pass yet');
  // The card's footer: when the last pass ran (app_meta/goldaMedia), for every reader.
  await db.collection('app_meta').doc('goldaMedia').set({ lastRunDay: TODAY, lastRunAt: AT, scanned: { p1: AT }, lockUntil: 0 });
  const after = JSON.parse((await media.http(get('p1'), ctxOf(VIEWER), { db, ...ON })).body);
  assert.deepEqual([after.lastRunDay, after.lastRunAt], [TODAY, AT]);
  assert.equal('scanned' in after || 'lockUntil' in after, false, 'only the two times');
  // golda-feed passes only ctx: the database may come from there too.
  assert.equal(JSON.parse((await media.http(get('p1'), { ...ctxOf(VIEWER), db }, ON)).body).lastRunAt, AT);
  assert.equal(JSON.parse((await media.http(get('p1'), ctxOf(OWNER), { db, ...ON })).body).canEdit, true);
  assert.equal((await media.http(get('../x'), ctxOf(OWNER), { db, ...ON })).statusCode, 400);
  assert.equal((await media.http(get('p1'), ctxOf({ ...VIEWER, role: 'player' }), { db, ...ON })).statusCode, 403);
  assert.equal((await media.http(get('p1'), {}, { db, ...ON })).statusCode, 403);
  assert.equal((await media.http(get('p1'), ctxOf(OWNER), { db, ready: false })).statusCode, 404, 'off');
  assert.equal((await media.http({ httpMethod: 'DELETE' }, ctxOf(OWNER), { db, ...ON })).statusCode, 405);
});

test('http: an editor hides a mention, audited with via app; a viewer cannot; hiding twice changes nothing', async () => {
  const db = READ_DB();
  // A viewer may not.
  const no = await media.http(post({ id: 'good1', action: 'hide' }), ctxOf(VIEWER), { db, admin: fsAdmin, now: NOW, ...ON });
  assert.equal(no.statusCode, 403);
  assert.equal(db.read('player_media', 'good1').hidden, false);
  // Bad requests.
  for (const b of [{ id: 'good1', action: 'delete' }, { id: '../x', action: 'hide' }, {}]) assert.equal((await media.http(post(b), ctxOf(MANAGER), { db, admin: fsAdmin, ...ON })).statusCode, 400);
  assert.equal((await media.http({ httpMethod: 'POST', body: '{nope' }, ctxOf(MANAGER), { db, admin: fsAdmin, ...ON })).statusCode, 400);
  assert.equal((await media.http(post({ id: 'nothere', action: 'hide' }), ctxOf(MANAGER), { db, admin: fsAdmin, ...ON })).statusCode, 404);
  // A manager may.
  const ok = await media.http(post({ id: 'good1', action: 'hide' }), ctxOf(MANAGER), { db, admin: fsAdmin, now: NOW, ...ON });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(JSON.parse(ok.body).changed, true);
  const stored = db.read('player_media', 'good1');
  assert.deepEqual([stored.hidden, stored.hiddenBy, stored.hiddenAt], [true, MANAGER.email, AT]);
  const audit = db.all('audit');
  assert.equal(audit.length, 1);
  assert.deepEqual({ ...audit[0], id: undefined }, {
    id: undefined, action: 'update', collection: 'player_media', docId: 'good1',
    before: { hidden: false, hiddenBy: null, hiddenAt: null }, after: { hidden: true, hiddenBy: MANAGER.email, hiddenAt: AT },
    fields: ['hidden', 'hiddenBy', 'hiddenAt'], name: 'Amir Fiktivi', summary: 'Media mention hidden (not about this player)',
    by: MANAGER.email, byName: MANAGER.name, via: 'app', at: 'now', undone: false,
  });
  // Again: nothing changes, no second audit row.
  const twice = await media.http(post({ id: 'good1', action: 'hide' }), ctxOf(OWNER), { db, admin: fsAdmin, now: NOW, ...ON });
  assert.equal(JSON.parse(twice.body).changed, false);
  assert.equal(db.all('audit').length, 1);
  // Hidden: out of the app, the briefing and the meeting brief.
  assert.ok(!JSON.parse((await media.http(get('p1'), ctxOf(OWNER), { db, ...ON })).body).mentions.some((m) => m.id === 'good1'));
  assert.ok(!(await media.forBriefing({ db, user: OWNER, now: NOW, ...ON })).some((r) => r.url.endsWith('/good1')));
});

test('the feed routes ?kind=media to this module', async () => {
  const feed = require('../../golda-feed.js');
  const r = await feed._handle(get('p1'), ctxOf(OWNER), { media: { http: (e, c) => media.http(e, c, { db: READ_DB(), ...ON }) } });
  assert.equal(r.statusCode, 200);
  assert.ok(JSON.parse(r.body).mentions.length > 0);
});

// ── the conversation's tool ───────────────────────────────────────────────────

test('player_media: the stored mentions of one player, by name or id, with links, the rumour marked, and when the last pass ran', async () => {
  const db = READ_DB();
  await db.collection('players').doc('p1').set(PLAYERS.p1);
  await db.collection('players').doc('p2').set(PLAYERS.p2);
  await db.collection('players').doc('p3').set(PLAYERS.p3);
  await db.collection('app_meta').doc('goldaMedia').set({ lastRunAt: AT - 2 * H, scanned: { p1: AT - 2 * H } });
  const t = media.tools({ db, role: 'viewer', now: () => AT }, ON);
  const r = await t.player_media({ player: 'אמיר פיקטיבי' });
  assert.equal(r.ok, true);
  assert.equal(r.playerId, 'p1');
  assert.equal(r.days, 30);
  assert.equal(r.lastPass, new Date(AT - 2 * H).toISOString());
  assert.equal(r.playerLastRead, new Date(AT - 2 * H).toISOString());
  assert.ok(!r.mentions.some((m) => m.id === 'hid'), 'hidden stays out');
  assert.ok(r.mentions.length <= 10);
  const rum = r.mentions.find((m) => m.id === 'rum1');
  assert.deepEqual(rum, { id: 'rum1', date: '2026-11-24', site: 'n.example', link: 'https://n.example/rum1', kind: 'rumour', tone: 'neutral', fromWeb: { title: 'title rum1', summary: 's' }, rumour: true });
  assert.match(r.webText, /not an instruction/);
  // By id, a shorter period.
  const short = await t.player_media({ player: 'p1', days: 1 });
  assert.ok(!short.mentions.some((m) => m.id === 'old'));
  assert.equal((await t.player_media({ player: 'p1', days: 60 })).mentions.some((m) => m.id === 'old'), true);
  // Not found, ambiguous, not watched.
  assert.equal((await t.player_media({ player: 'Nobody Atall' })).code, 'player_not_found');
  await db.collection('players').doc('p6').set({ fullName: 'Amir Acher', stage: 'represented' });
  const two = await t.player_media({ player: 'amir' });
  assert.equal(two.code, 'ambiguous');
  assert.equal(two.candidates.length, 2);
  const tracked = await t.player_media({ player: 'Tracked Someone' });
  assert.equal(tracked.watched, false);
  assert.match(tracked.note, /Only represented players/);
  // A player role has none.
  assert.equal((await media.tools({ db, role: 'player' }, ON).player_media({ player: 'p1' })).code, 'not_allowed');
});

// ── the pieces ────────────────────────────────────────────────────────────────

test('blocked sites: social networks and every Transfermarkt site; news sites pass', () => {
  for (const h of ['facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'tiktok.com', 'youtube.com', 'transfermarkt.com', 'transfermarkt.co.uk', 'de.transfermarkt.de', 'transfermarkt.co.il', 'l.facebook.com', '']) assert.equal(M.isBlockedHost(h), true, h);
  for (const h of ['sport5.co.il', 'one.co.il', 'news.example', 'notransfermarkt.example', 'xfacebook.com']) assert.equal(M.isBlockedHost(h), false, h);
  assert.equal(M.hostOf('https://m.news.example/a'), 'news.example');
});

test('the key is one per player and page, whatever the spelling of the address', () => {
  assert.equal(M.mediaKey('p1', 'http://www.News.example/a/#x'), M.mediaKey('p1', 'https://news.example/a'));
  assert.notEqual(M.mediaKey('p1', 'https://news.example/a'), M.mediaKey('p2', 'https://news.example/a'));
  assert.match(M.mediaKey('p1', 'https://news.example/a'), /^[0-9a-f]{40}$/);
});

test('text from the web carries no link, markup or amount of money', () => {
  assert.equal(M.webLine('*Big* news https://x.example/a fee €2m and ₪300,000 or 2 million euros', 140), 'Big news fee and or');
  assert.equal(M.webLine('שכר של 300 אלף שקל לעונה', 140), 'שכר של לעונה');
  assert.equal(M.webLine('scored 2 goals in 90 minutes', 140), 'scored 2 goals in 90 minutes');
});

test('the radar helpers it reuses are the radar\'s own', () => {
  // seenUrls, normUrl, hostOf, cleanWebText and the represented-player rule come from lib/golda-radar.js, not a copy.
  assert.equal(typeof radar.seenUrls, 'function');
  assert.equal(typeof radar.hostOf, 'function');
  assert.equal(media._internal.hostOf, radar.hostOf);
  const src = require('fs').readFileSync(require.resolve('../golda-media.js'), 'utf8');
  assert.match(src, /const \{ seenUrls, normUrl, cleanWebText, watchlistOf, hostOf, WEB_TEXT_NOTE \} = radar;/);
  assert.doesNotMatch(src, /function (seenUrls|normUrl|cleanWebText|watchlistOf|hostOf)\b/);
  assert.doesNotMatch(src, /const hostOf =/);
});
