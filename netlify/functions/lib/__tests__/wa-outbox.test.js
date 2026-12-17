// Golda outside WhatsApp's 24-hour window: what is sent, what waits, what
// re-opens the conversation, and how a failed status is understood.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.FIREBASE_SERVICE_ACCOUNT_KEY = '{}';
process.env.OWNER_EMAIL = 'lou.korek@gmail.com';

const outbox = require('../wa-outbox.js');
const { extractStatuses, extractMessages } = require('../wa-api.js');
const { needsRecheck, ensureTemplate, TEMPLATES, DIGEST, UPDATE } = require('../wa-templates.js');
const { buildBriefing } = require('../golda-briefing.js');

const plain = (s) => String(s).replace(/\u200F/g, '');   // the invisible right-to-left marks aside (lib/golda-graphic.js isolateLine)
const approved = (...names) => ({ templates: Object.fromEntries(names.map((n) => [n, { name: n, language: 'he', accounts: { 1: { status: 'APPROVED' } } }])) });

const H = 3600000;

/** Just enough of Firestore for the module: docs, merge, equality queries. */
function fakeDb(seed = {}) {
  const data = JSON.parse(JSON.stringify(seed));
  let n = 0;
  const col = (name) => ({
    doc(id = `auto${++n}`) {
      return {
        id,
        async get() { const d = data[name]?.[id]; return { exists: !!d, data: () => (d ? { ...d } : undefined) }; },
        async set(v, o) { data[name] = data[name] || {}; data[name][id] = o?.merge ? { ...(data[name][id] || {}), ...v } : { ...v }; },
      };
    },
    where(f, _op, v) {
      const filters = [[f, v]];
      const q = {
        where(f2, _o, v2) { filters.push([f2, v2]); return q; },
        async get() {
          const docs = Object.entries(data[name] || {}).filter(([, d]) => filters.every(([k, x]) => d[k] === x))
            .map(([id, d]) => ({ id, data: () => ({ ...d }) }));
          return { docs };
        },
      };
      return q;
    },
  });
  return { data, collection: col };
}

function fakeApi() {
  const calls = [];
  let i = 0;
  return {
    calls,
    async sendText(to, body, via) { calls.push({ kind: 'text', to, body, via }); return [`wamid.t${++i}`]; },
    async sendTemplate(to, name, language, via, components = []) {
      calls.push({ kind: 'template', to, name, language, via, components });
      if (name !== 'hello_world' && via === 'no-template-here') throw new Error('WhatsApp API 404: {"error":{"code":132001,"message":"Template name does not exist"}}');
      return `wamid.tpl${++i}`;
    },
  };
}
const quiet = { log: () => {} };

test('the window is open for (nearly) the full 24 hours after the last inbound message, unknown before the first one', () => {
  const now = Date.now();
  assert.equal(outbox.windowState({}, now), 'unknown');
  assert.equal(outbox.windowState({ lastInbound: now - 2 * H }, now), 'open');
  assert.equal(outbox.windowState({ lastInbound: now - 23.5 * H }, now), 'open', 'yesterday 08:00 still covers today 07:30');
  assert.equal(outbox.windowState({ lastInbound: now - 23.95 * H }, now), 'closed');
  assert.equal(outbox.windowState({ lastInbound: now - 30 * H }, now), 'closed');
});

test('inside the window the text is sent and recorded under its message id', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - H } } });
  const api = fakeApi();
  const r = await outbox.deliver(db, { to: '+972 50-000-0001', body: 'בוקר טוב', kind: 'briefing' }, { now, api, ...quiet });
  assert.equal(r.state, 'sent');
  assert.equal(api.calls.length, 1);
  assert.equal(db.data.wa_outbox['wamid.t1'].state, 'sent');
  assert.equal(db.data.wa_outbox['wamid.t1'].kind, 'briefing');
});

test('outside the window the text waits; a content-free template goes out once, not twice', async () => {
  const now = Date.now();
  const meta = approved('golda_update');
  meta.templates.golda_digest = { name: 'golda_digest', language: 'he', accounts: { 1: { status: 'REJECTED' } } };
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } }, app_meta: { whatsapp: meta } });
  const api = fakeApi();
  const a = await outbox.deliver(db, { to: '972500000001', body: 'תדריך', kind: 'briefing' }, { now, api, ...quiet });
  const b = await outbox.deliver(db, { to: '972500000001', body: 'דחוף', kind: 'urgent' }, { now: now + 60000, api, ...quiet });
  assert.equal(a.state, 'queued'); assert.equal(b.state, 'queued');
  assert.equal(a.reengage.template, 'golda_update');
  assert.equal(b.reengage.skipped, 'recently');
  assert.deepEqual(api.calls.map((c) => c.kind), ['template']);
  assert.equal(Object.values(db.data.wa_outbox).filter((r) => r.state === 'queued').length, 2);
});

test('with the digest approved, every queued update goes out as a template that carries its content', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } }, app_meta: { whatsapp: approved('golda_digest', 'golda_update') } });
  const api = fakeApi();
  const a = await outbox.deliver(db, { to: '972500000001', body: '*בוקר טוב, לו* ☀️\n\n*היום:*\n• 19:00 · הפועל – מכבי\n\nהכל בבית: https://x.y/home', kind: 'briefing' }, { now, api, ...quiet });
  const b = await outbox.deliver(db, { to: '972500000001', body: '*לו, שים לב* ⚠️\n• נועם: החוזה מסתיים בעוד 5 ימים', kind: 'urgent' }, { now: now + 60000, api, ...quiet });
  assert.equal(a.reengage.template, 'golda_digest'); assert.equal(b.reengage.template, 'golda_digest');
  assert.equal(api.calls.length, 2);
  const [t1, s1] = api.calls[0].components[0].parameters.map((p) => p.text);
  assert.equal(t1, 'בוקר טוב, לו ☀️');
  assert.equal(s1, 'היום ב-\u200F19:00\u200F: הפועל – מכבי.', 'one game today is one sentence, its time held in place');
  assert.equal(plain(api.calls[1].components[0].parameters[1].text), 'נועם: החוזה מסתיים בעוד 5 ימים.');
  assert.equal(Object.values(db.data.wa_outbox).filter((r) => r.state === 'queued').length, 2, 'the full texts still wait for the tap');
});

test('the digest of a real briefing is one clean line without markdown, links or newlines', () => {
  const body = buildBriefing({ name: 'לו', alerts: [{ type: 'contract', days: 5, subject: { name: 'נועם ברזילי' }, proof: { he: 'החוזה מסתיים בעוד 5 ימים' }, dueDate: '2026-10-27' }], games: [], goldaActions: 3, now: new Date('2026-10-22T05:00:00Z') });
  const d = outbox.digestOf(body);
  assert.equal(plain(d.title), 'בוקר טוב, לו ☀️ 22/10');
  assert.equal(plain(d.summary), 'נועם ברזילי: החוזה מסתיים בעוד 5 ימים (27/10)', 'the one thing that needs him, not the whole briefing in a line');
  assert.ok(!/[*_\n]|https?:| · /.test(d.title + d.summary));
  const long = outbox.digestOf(`כותרת\n${'שורה ארוכה מאוד '.repeat(100)}`);
  assert.ok(long.summary.length <= 640 && plain(long.summary).endsWith('…'));
});

test('fallbacks: the digest is tried while its status is unknown or pending; pointer, then hello_world, when it is missing on the number\'s account', async () => {
  const now = Date.now();
  assert.deepEqual(outbox.templateFor({}), { name: 'golda_digest', language: 'he', own: true, digest: true, optimistic: true });
  assert.equal(outbox.templateFor({ templates: { golda_digest: { accounts: { 1: { status: 'PENDING' } } } } }).optimistic, true);
  assert.equal(outbox.templateFor({ templates: { golda_digest: { accounts: { 1: { status: 'error', error: '(#200) no permission' } } } } }).name, 'golda_digest', 'a token that may not read the status does not stop the send');
  assert.equal(outbox.templateFor({ templates: { golda_digest: { accounts: { 1: { status: 'REJECTED' } } }, golda_update: { accounts: { 1: { status: 'REJECTED' } } } } }).name, 'hello_world', 'rejected on every account that answered: skipped');
  assert.equal(outbox.templateFor(approved('golda_update')).name, 'golda_digest', 'the digest is still tried first; the pointer is approved and comes next');
  assert.equal(outbox.nextTemplate(outbox.templateFor(approved('golda_update')), approved('golda_update')).name, 'golda_update');
  assert.equal(outbox.nextTemplate({ name: 'golda_digest' }, { template: { name: 'golda_update', language: 'he', accounts: { 1: { status: 'APPROVED' } } } }).name, 'golda_update', 'the older single-template field still counts');
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } }, app_meta: { whatsapp: approved('golda_digest', 'golda_update') } });
  const api = fakeApi();
  const r = await outbox.deliver(db, { to: '972500000001', body: 'x', via: 'no-template-here' }, { now, api, ...quiet });
  assert.equal(r.reengage.template, 'hello_world');
  assert.deepEqual(api.calls.map((c) => c.name), ['golda_digest', 'golda_update', 'hello_world']);
});

test('a 131047 status turns a sent text into a queued one and re-engages; delivered is recorded', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_outbox: { 'wamid.a': { to: '972500000001', via: 'p1', body: 'תדריך', state: 'sent' }, 'wamid.b': { to: '972500000001', via: 'p1', body: 'שני', state: 'sent' } } });
  const api = fakeApi();
  const statuses = extractStatuses({ entry: [{ changes: [{ value: { metadata: { phone_number_id: 'p1' }, statuses: [
    { id: 'wamid.a', status: 'failed', recipient_id: '972500000001', timestamp: '1', errors: [{ code: 131047, title: 'Re-engagement message', message: 'More than 24 hours have passed' }] },
    { id: 'wamid.b', status: 'delivered', recipient_id: '972500000001', timestamp: '2' },
    { id: 'wamid.unknown', status: 'read', recipient_id: '972500000001', timestamp: '3' },
  ] } }] }] });
  assert.equal(statuses.length, 3);
  assert.ok(outbox.isWindowError(statuses[0].errors));
  const handled = await outbox.onStatuses(db, statuses, { now, api, ...quiet });
  assert.equal(handled, 2);
  assert.equal(db.data.wa_outbox['wamid.a'].state, 'queued');
  assert.equal(db.data.wa_outbox['wamid.b'].state, 'delivered');
  assert.equal(db.data.wa_contacts['972500000001'].lastFailure.code, 131047);
  assert.deepEqual(api.calls.map((c) => c.kind), ['template']);
});

test('an inbound message opens the window and releases what waited, oldest first', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_outbox: {
    q2: { to: '972500000001', body: 'שני', state: 'queued', queuedAt: now - H },
    q1: { to: '972500000001', body: 'ראשון', state: 'queued', queuedAt: now - 2 * H },
    other: { to: '972500000002', body: 'לא שלי', state: 'queued', queuedAt: now - 3 * H },
    done: { to: '972500000001', body: 'נשלח', state: 'sent' },
  } });
  const api = fakeApi();
  const r = await outbox.onInbound(db, '972500000001', 'p1', { now, api, ...quiet });
  assert.deepEqual(r, { pending: 2, flushed: 2 });
  assert.deepEqual(api.calls.map((c) => c.body), ['ראשון', 'שני']);
  assert.equal(db.data.wa_outbox.q1.state, 'sent');
  assert.equal(db.data.wa_outbox.other.state, 'queued');
  assert.equal(db.data.wa_contacts['972500000001'].lastInbound, now);
  assert.equal(outbox.windowState(db.data.wa_contacts['972500000001'], now), 'open');
});

test('a quick-reply tap arrives with its payload', () => {
  const [m] = extractMessages({ entry: [{ changes: [{ value: { metadata: { phone_number_id: 'p1' }, messages: [
    { id: 'wamid.x', from: '972500000001', type: 'button', timestamp: '1', button: { payload: 'שלחי את העדכון', text: 'שלחי את העדכון' } },
  ] } }] }] });
  assert.equal(m.type, 'button');
  assert.equal(m.text, 'שלחי את העדכון');
  assert.equal(m.payload, 'שלחי את העדכון');
});

test('every template is created where missing and re-checked while pending', async () => {
  const seen = [];
  const fetchImpl = async (url, opts = {}) => {
    seen.push(`${opts.method || 'GET'} ${url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '')}`);
    const get = (opts.method || 'GET') === 'GET';
    if (url.includes('/uploads?')) return { json: async () => ({ id: 'upload:s1' }) };
    if (url.endsWith('/upload:s1')) return { json: async () => ({ h: '4::handle' }) };
    if (opts.method === 'POST' && url.endsWith('/222/message_templates')) posted.push(JSON.parse(opts.body));
    if (get && url.includes('/111/')) { const name = url.match(/name=(\w+)/)[1]; return { json: async () => ({ data: [{ id: 't1', name, language: 'he', status: 'APPROVED' }] }) }; }
    if (get && url.includes('/222/')) return { json: async () => ({ data: [] }) };
    if (opts.method === 'POST') return { json: async () => ({ id: 't2', status: 'PENDING' }) };
    return { json: async () => ({ error: { code: 200, message: 'no permission' } }) };
  };
  const db = fakeDb();
  const posted = [];
  const picture = async () => ({ bytes: Buffer.from('jpeg'), type: 'image/jpeg' });
  const r = await ensureTemplate(db, { fetchImpl, env: { WA_TOKEN: 'x', WA_WABA_IDS: '111,222' }, now: 5, picture, ...quiet });
  for (const t of TEMPLATES) {
    const acc = r.templates[t.name].accounts;
    assert.equal(acc['111'].status, 'APPROVED');
    assert.equal(acc['222'].status, 'PENDING'); assert.equal(acc['222'].created, true);
    assert.equal(acc['1832860131306016'].status, 'error');
  }
  assert.equal(seen.filter((s) => s.startsWith('POST 222/message_templates')).length, TEMPLATES.length);
  // golda_board is created with its example picture: one upload session, one handle, reused for every account.
  assert.equal(seen.filter((s) => s.includes('/uploads?')).length, 1);
  const board = posted.find((t) => t.name === 'golda_board');
  assert.deepEqual(board.components[0], { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['4::handle'] } });
  assert.ok(!/^\{\{|\}\}$/.test(board.components[1].text), 'Meta refuses a body that starts or ends with a variable');
  assert.equal(db.data.app_meta.whatsapp.template.name, UPDATE.name);
  assert.equal(db.data.app_meta.whatsapp.templates[DIGEST.name].language, 'he');
  assert.equal(needsRecheck(db.data.app_meta.whatsapp, 10), false, 'both approved somewhere: no recheck');
  const pending = { templates: { golda_board: { accounts: { 1: { status: 'APPROVED' } }, checkedAt: 0 }, golda_brief: { accounts: { 1: { status: 'APPROVED' } }, checkedAt: 0 }, golda_digest: { accounts: { 1: { status: 'PENDING' } }, checkedAt: 0 }, golda_update: { accounts: { 1: { status: 'APPROVED' } }, checkedAt: 0 } } };
  assert.equal(needsRecheck(pending, 2 * H), true);
  assert.equal(needsRecheck({ templates: { ...pending.templates, golda_digest: { accounts: { 1: { status: 'PENDING' } }, checkedAt: 2 * H - 1000 } } }, 2 * H), false);
  assert.equal(needsRecheck({}), true);
  assert.equal(needsRecheck({ template: { accounts: { 1: { status: 'APPROVED' } } } }), true, 'the old shape alone means the digest was never checked');
});

test('unknown status, closed window: the digest is tried, hello_world goes out when Meta has no such template, and nothing content-free repeats within 12h', async () => {
  const now = Date.now();
  const meta = { templates: { golda_digest: { accounts: { 1: { status: 'error', error: '(#200)' } } }, golda_update: { accounts: { 1: { status: 'error', error: '(#200)' } } } } };
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } }, app_meta: { whatsapp: meta } });
  const api = fakeApi();
  const a = await outbox.deliver(db, { to: '972500000001', body: 'תדריך', via: 'no-template-here' }, { now, api, ...quiet });
  assert.equal(a.reengage.template, 'hello_world');
  assert.deepEqual(api.calls.map((c) => c.name), ['golda_digest', 'golda_update', 'hello_world']);
  const b = await outbox.deliver(db, { to: '972500000001', body: 'דחוף', via: 'no-template-here' }, { now: now + 60000, api, ...quiet });
  assert.deepEqual(b.reengage, { skipped: 'recently', tried: 'golda_digest' });
  assert.deepEqual(api.calls.slice(3).map((c) => c.name), ['golda_digest'], 'the digest may be retried (it would carry the content); hello_world may not');
  assert.equal(db.data.app_meta.whatsapp.templates.golda_digest.accounts[1].status, 'error', 'nothing observed yet');
});

test('the first digest Meta accepts marks it approved, so the status no longer depends on a token that can read it', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } }, app_meta: { whatsapp: {} } });
  const api = fakeApi();
  const a = await outbox.deliver(db, { to: '972500000001', body: 'בוקר טוב\nהיום: משחק', via: 'p1' }, { now, api, ...quiet });
  assert.equal(a.reengage.template, 'golda_digest');
  assert.equal(api.calls[0].components[0].parameters[0].text, 'בוקר טוב');
  const acc = db.data.app_meta.whatsapp.templates.golda_digest.accounts;
  assert.equal(acc['sent:p1'].status, 'APPROVED');
  assert.equal(outbox.templateFor(db.data.app_meta.whatsapp).optimistic, undefined, 'next time it is picked as approved');
});

const MORNING = '*בוקר טוב, Lou* ☀️ 12/11\n\n*הכי חשוב היום:*\n• 4 בירורי סוכן פתוחים: 3 באיחור של 24 ימים\n• 2 שחקנים שלנו משחקים היום\n\n*היום:*\n• אימון · 14:00 Naveh Salant\n• אימון · 15:30 Assaf Ackerman\n\n*לטיפול:*\n• Naveh Salant: יום הולדת 17 בעוד 7 ימים';

test('a briefing goes out as the brief: its title and three lines, each its own parameter, without markdown', async () => {
  const b = outbox.briefOf(MORNING);
  assert.deepEqual({ title: plain(b.title), lines: b.lines.map(plain) }, { title: 'בוקר טוב, Lou ☀️ 12/11', lines: ['4 בירורי סוכן פתוחים: 3 באיחור של 24 ימים', '2 שחקנים שלנו משחקים היום', '2 אימונים היום, הראשון 14:00 Naveh Salant'] }, 'the day\'s schedule is one line');
  assert.equal(outbox.briefOf('*לו, שים לב* ⚠️\n• נועם: החוזה מסתיים בעוד 5 ימים'), null, 'too short for the brief');
  assert.ok(outbox.briefOf(`כותרת\n• ${'מילה '.repeat(60)}\n• ב\n• ג`).lines[0].endsWith('…'));
  assert.ok(outbox.briefOf(`כותרת\n• ${'מילה '.repeat(60)}\n• ב\n• ג`).lines[0].length <= 110);
  const now = Date.now();
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } }, app_meta: { whatsapp: approved('golda_brief', 'golda_digest', 'golda_update') } });
  const api = fakeApi();
  const a = await outbox.deliver(db, { to: '972500000001', body: MORNING, kind: 'briefing' }, { now, api, ...quiet });
  const u = await outbox.deliver(db, { to: '972500000001', body: '*לו, שים לב* ⚠️\n• נועם: החוזה מסתיים בעוד 5 ימים', kind: 'urgent' }, { now: now + 60000, api, ...quiet });
  assert.equal(a.reengage.template, 'golda_brief');
  assert.equal(u.reengage.template, 'golda_digest', 'a short update still goes as the digest');
  const params = api.calls[0].components[0].parameters.map((p) => p.text);
  assert.equal(params.length, 4);
  assert.ok(params.every((t) => !/[*_\n]/.test(t)));
  assert.equal(db.data.wa_outbox[a.id].teaser, 'golda_brief');
});

test('while the brief awaits review, the digest goes out instead', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } }, app_meta: { whatsapp: approved('golda_digest') } });
  const api = fakeApi();
  api.sendTemplate = async (to, name, language, via, components = []) => {
    api.calls.push({ name, components });
    if (name === 'golda_brief') throw new Error('WhatsApp API 404: {"error":{"code":132001,"message":"Template name does not exist"}}');
    return 'wamid.x';
  };
  const a = await outbox.deliver(db, { to: '972500000001', body: MORNING, kind: 'briefing' }, { now, api, ...quiet });
  assert.deepEqual(api.calls.map((c) => c.name), ['golda_brief', 'golda_digest']);
  assert.equal(a.reengage.template, 'golda_digest');
  assert.equal(api.calls[1].components[0].parameters.length, 2);
});

test('an unrelated message does not bring back a briefing the template already showed; the button does, and a stale one expires', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_outbox: {
    brief: { to: '972500000001', body: 'תדריך', state: 'queued', queuedAt: now - H, teaser: 'golda_brief', teasedAt: now - H },
    old: { to: '972500000001', body: 'תדריך של אתמול', state: 'queued', queuedAt: now - 25 * H, teaser: 'golda_digest', teasedAt: now - 25 * H },
    unseen: { to: '972500000001', body: 'לא ראית', state: 'queued', queuedAt: now - 2 * H },
  } });
  const api = fakeApi();
  const r1 = await outbox.onInbound(db, '972500000001', 'p1', { now, api, ...quiet });
  assert.deepEqual(r1, { pending: 1, flushed: 1 });
  assert.deepEqual(api.calls.map((c) => c.body), ['לא ראית'], 'only what the person never saw');
  assert.equal(db.data.wa_outbox.brief.state, 'queued');
  assert.equal(db.data.wa_outbox.old.state, 'expired');
  const r2 = await outbox.onInbound(db, '972500000001', 'p1', { now: now + 60000, api, release: true, ...quiet });
  assert.deepEqual(r2, { pending: 1, flushed: 1 });
  assert.deepEqual(api.calls.map((c) => c.body), ['לא ראית', 'תדריך']);
  assert.equal(db.data.wa_outbox.old.state, 'expired', 'yesterday\'s never comes back');
});

test('Yuval\'s tap: the requirement he tapped on goes out first; texts that waited for weeks are dropped; at most five go out at once', async () => {
  const now = Date.now();
  const rows = {
    tapped: { to: '972500000003', body: 'דרישה חדשה במערכת', state: 'queued', queuedAt: now - 60000, teaser: 'golda_digest', teasedAt: now - 60000, teaserId: 'wamid.req' },
    other: { to: '972500000003', body: 'עדכון אחר', state: 'queued', queuedAt: now - 2 * H, teaser: 'golda_digest', teasedAt: now - 2 * H, teaserId: 'wamid.other' },
    dated: { to: '972500000003', body: 'תזכורת עם תאריך', state: 'queued', queuedAt: now - 60 * H, expiresAt: now + H },
  };
  for (let d = 1; d <= 50; d++) rows[`october${d}`] = { to: '972500000003', body: `בוקר טוב ${d}`, state: 'queued', queuedAt: now - (55 - d) * 24 * H };
  for (let k = 1; k <= 6; k++) rows[`fresh${k}`] = { to: '972500000003', body: `טרי ${k}`, state: 'queued', queuedAt: now - (10 - k) * H };
  const db = fakeDb({ wa_outbox: rows });
  const api = fakeApi();
  const r = await outbox.onInbound(db, '972500000003', 'p1', { now, api, release: true, contextId: 'wamid.req', ...quiet });
  assert.equal(r.flushed, outbox.FLUSH_MAX);
  assert.equal(r.pending, 9, 'the tapped one, the other summed-up one, the dated one and six fresh');
  assert.equal(api.calls[0].body, 'דרישה חדשה במערכת', 'what he tapped on comes first');
  assert.ok(!api.calls.some((c) => /בוקר טוב/.test(c.body)), 'nothing from weeks ago');
  assert.equal(db.data.wa_outbox.october1.state, 'expired');
  assert.equal(db.data.wa_outbox.october1.reason, 'stale');
  assert.equal(db.data.wa_outbox.dated.state, 'sent', 'a text with its own date keeps it');
  const left = Object.values(db.data.wa_outbox).filter((x) => x.state === 'queued').length;
  assert.equal(left, 4, 'the rest wait for the next message');
  const r2 = await outbox.onInbound(db, '972500000003', 'p1', { now: now + 60000, api, release: true, ...quiet });
  assert.equal(r2.flushed, 4);
});

test('a tap without a matching template id releases the newest summed-up text first', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_outbox: {
    older: { to: '972500000003', body: 'ישן', state: 'queued', queuedAt: now - 3 * H, teaser: 'golda_digest', teasedAt: now - 3 * H },
    newer: { to: '972500000003', body: 'חדש', state: 'queued', queuedAt: now - H, teaser: 'golda_digest', teasedAt: now - H },
  } });
  const api = fakeApi();
  await outbox.onInbound(db, '972500000003', 'p1', { now, api, release: true, contextId: 'wamid.unknown', ...quiet });
  assert.deepEqual(api.calls.map((c) => c.body), ['חדש', 'ישן']);
});

test('the template that carried a queued text is remembered by its message id, so its button finds it', async () => {
  const now = Date.now();
  const db = fakeDb({ app_meta: { whatsapp: approved('golda_digest') }, wa_contacts: { '972500000003': { lastInbound: now - 30 * H } } });
  const api = fakeApi();
  const r = await outbox.deliver(db, { to: '972500000003', body: 'דרישה חדשה במערכת', via: 'p1' }, { now, api, ...quiet });
  assert.equal(r.state, 'queued');
  const row = db.data.wa_outbox[r.id];
  assert.equal(row.teaserId, r.reengage.id);
  assert.ok(row.teaserId);
});

// Lou's two real messages of 02/12 (the 07:36 briefing and the 08:31 games
// question), names changed: the layout and the mix of Hebrew and English are his.
const LOU_MORNING = [
  '*בוקר טוב, Lou* ☀️ 02/12',
  '',
  '*הכי חשוב היום:*',
  '• Ariel Stone: הסכם הייצוג מסתיים ב-13/01 (עוד 42 ימים). הוא באימון היום ב-14:30, וזו הזדמנות טובה לפתוח את נושא החידוש.',
  '• Jonah Weiss חוגג 18 בעוד 4 ימים (06/12) ונהיה בגיר 🎂',
  '• 11 משימות "לברר סוכן" באיחור. 3 מהן תקועות כבר 44 ימים.',
  '',
  '*היום:*',
  '• 13:30: Yair Gold',
  '• 14:30: Omer Tal + Ariel Stone',
  '• 19:30: Adi Ben Ami',
  '• 20:00: Aviv Lev',
  '• 20:00: Rafi Linn (סינטטי הפועל)',
  '• 20:30: Shai Dor (מגרש עליון)',
  '',
  '*לטיפול:*',
  '• 3 משימות "לברר סוכן" באיחור של 44 ימים (מ-19/10): Kris Bloom, Dor Lev, Noé Stein',
  '• 1 באיחור של 20 ימים (מ-12/11): N. N. Silver',
  '• 7 באיחור של 19 ימים (מ-13/11): Player One, Player Two, Player Three, Player Four, Player Five, Player Six, Player Seven',
  '',
  'הכל בבית: https://goldas-crm.netlify.app/home/today',
].join('\n');
const LOU_GAMES = [
  '*איך היה אתמול, Lou?* ⚽',
  '• מ.ס. אשדוד – כפר קאסם: Naveh Sal',
  '• בני יהודה – מכבי פ"ת: Noam Bar',
  '• הפועל חדרה – מ.כ. נוה יוסף (17:00): Assaf Ack',
  '• מ.כ. ערד – סקציה נס ציונה (19:30): Tomer Co',
  '• הפועל ראשל"צ – מ.ס. אשדוד (19:40): Omri Tak',
  '',
  'לכל שחקן: דקות, גולים, בישולים וציון 1-10, בשורה אחת. למשל: "דני 70 דקות גול 7".',
  'לא שיחק? "לא שיחק". לא ראינו? "דלג".',
].join('\n');
const LOU_GAMES_PREVIEW = '5 שחקנים שלנו שיחקו אתמול. לחצו על הכפתור ואשלח את הרשימה, ואפשר לענות בשורה לכל שחקן.';

/** Every run of Latin letters, digits or times inside Hebrew sits between right-to-left marks, with no Hebrew between them. */
function assertIsolated(s, what) {
  const HE = /[\u0590-\u05FF]/;
  for (const m of s.matchAll(/[A-Za-z0-9]+/g)) {
    let i = m.index - 1;
    while (i >= 0 && s[i] !== '\u200F' && !HE.test(s[i])) i -= 1;
    let j = m.index + m[0].length;
    while (j < s.length && s[j] !== '\u200F' && !HE.test(s[j])) j += 1;
    assert.ok(s[i] === '\u200F' && s[j] === '\u200F', `${what}: "${m[0]}" is held in place in ${JSON.stringify(s)}`);
  }
}
function assertOrderly(s, what, max) {
  assert.ok(!plain(s).includes(' · '), `${what}: no "·" chain`);
  assert.ok(!/[\n\t]/.test(s), `${what}: one line`);
  assert.ok(!/:\s*$/.test(plain(s)), `${what}: does not end in a colon`);
  assert.ok(plain(s).length <= max, `${what}: ${plain(s).length} > ${max}`);
  assert.ok(!/‏{2}/.test(s), `${what}: no doubled marks`);
  assertIsolated(s, what);
}

test('Lou\'s morning briefing: a short digest and a brief of three whole ideas, Latin names held in place', () => {
  const d = outbox.digestOf(LOU_MORNING);
  assert.equal(plain(d.title), 'בוקר טוב, Lou ☀️ 02/12');
  assert.equal(plain(d.summary), 'Ariel Stone: הסכם הייצוג מסתיים ב-13/01 (עוד 42 ימים). ועוד 6 נושאים בפירוט.');
  assertOrderly(d.title, 'digest title', 60);
  assertOrderly(d.summary, 'digest summary', 200);
  const b = outbox.briefOf(LOU_MORNING);
  assert.equal(b.lines.length, 3);
  assert.deepEqual(b.lines.map(plain), [
    'Ariel Stone: הסכם הייצוג מסתיים ב-13/01 (עוד 42 ימים).',
    'Jonah Weiss חוגג 18 בעוד 4 ימים (06/12) ונהיה בגיר 🎂',
    '6 אימונים ומשחקים היום, הראשון 13:30 Yair Gold',
  ]);
  b.lines.forEach((l, i) => assertOrderly(l, `brief line ${i + 1}`, 110));
  // A line that starts in English still reads right to left.
  assert.ok(b.lines[0].startsWith('‏'));
});

test('Lou\'s games question: the template shows how many played and what the button does, never the list squeezed into a line', () => {
  const d = outbox.digestOf(LOU_GAMES, { preview: LOU_GAMES_PREVIEW });
  assert.equal(plain(d.title), 'איך היה אתמול, Lou? ⚽');
  assert.equal(plain(d.summary), LOU_GAMES_PREVIEW);
  assertOrderly(d.title, 'title', 60);
  assertOrderly(d.summary, 'summary', 200);
  assert.equal(outbox.briefOf(LOU_GAMES, { preview: LOU_GAMES_PREVIEW }), null, 'the sender\'s own line, not three lines of the list');
  // Without the sender's line the digest still makes one sentence and a count.
  const bare = outbox.digestOf(LOU_GAMES);
  assertOrderly(bare.summary, 'bare summary', 200);
  assert.match(plain(bare.summary), /ועוד \d+ נושאים בפירוט\.$/);
});

test('golda_board leads the chain for a multi-line update; the existing chain stays behind it', () => {
  assert.deepEqual(outbox.templateChain({}, LOU_MORNING).map((t) => t.name), ['golda_board', 'golda_brief', 'golda_digest', 'golda_update', 'hello_world']);
  assert.deepEqual(outbox.templateChain({}, LOU_GAMES, { preview: LOU_GAMES_PREVIEW }).map((t) => t.name), ['golda_board', 'golda_digest', 'golda_update', 'hello_world']);
  assert.ok(outbox.templateChain({}, LOU_MORNING)[0].board);
  // one short line is no board
  assert.equal(outbox.templateChain({}, '*לו* שים לב: החוזה מסתיים מחר')[0].name, 'golda_digest');
  // a board Meta rejected is skipped
  const rejected = { templates: { golda_board: { accounts: { 1: { status: 'REJECTED' } } } } };
  assert.equal(outbox.templateChain(rejected, LOU_MORNING)[0].name, 'golda_brief');
});

test('the board picture is drawn for both of Lou\'s messages: one JPG, Golda\'s width, nothing dropped', async () => {
  const now = new Date('2026-12-02T05:36:00Z').getTime();
  for (const [body, preview] of [[LOU_MORNING, ''], [LOU_GAMES, LOU_GAMES_PREVIEW]]) {
    const img = await outbox.boardPicture(body, { lang: 'he', now, preview });
    assert.equal(img.mimeType, 'image/jpeg');
    assert.deepEqual([...img.bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.equal(img.width, 1080);
    assert.ok(img.height >= 600 && img.height <= 2200, `height ${img.height}`);
    assert.equal(img.dropped, 0);
  }
});

function boardApi({ failBoard = false, upload = true } = {}) {
  const api = fakeApi();
  const send = api.sendTemplate;
  api.uploads = [];
  if (upload) api.uploadImage = async (img, via) => { api.uploads.push({ ...img, via }); return 'media-1'; };
  api.sendTemplate = async (to, name, ...rest) => {
    if (failBoard && name === 'golda_board') { api.calls.push({ kind: 'template', to, name, failed: true }); throw new Error('WhatsApp API 404: {"error":{"code":132001,"message":"Template name does not exist"}}'); }
    return send(to, name, ...rest);
  };
  return api;
}
const closed = (now) => fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - 30 * H } } });
const fakeDraw = async () => ({ bytes: Buffer.from('jpeg'), mimeType: 'image/jpeg' });

test('the board goes out with the picture as its header and the digest under it', async () => {
  const now = Date.now();
  const db = closed(now);
  const api = boardApi();
  const r = await outbox.deliver(db, { to: '972500000001', body: LOU_MORNING, kind: 'briefing' }, { now, api, draw: fakeDraw, ...quiet });
  assert.equal(r.reengage.template, 'golda_board');
  assert.equal(api.uploads.length, 1);
  const [header, body] = api.calls[0].components;
  assert.deepEqual(header, { type: 'header', parameters: [{ type: 'image', image: { id: 'media-1' } }] });
  assert.deepEqual(body.parameters.map((p) => plain(p.text)), ['בוקר טוב, Lou ☀️ 02/12', 'Ariel Stone: הסכם הייצוג מסתיים ב-13/01 (עוד 42 ימים). ועוד 6 נושאים בפירוט.']);
  assert.equal(Object.values(db.data.wa_outbox)[0].teaser, 'golda_board');
});

test('no board template, no picture, or no upload: the brief or the digest goes instead', async () => {
  const now = Date.now();
  // the template is missing on the account
  let api = boardApi({ failBoard: true });
  let r = await outbox.deliver(closed(now), { to: '972500000001', body: LOU_MORNING }, { now, api, draw: fakeDraw, ...quiet });
  assert.equal(r.reengage.template, 'golda_brief');
  assert.deepEqual(api.calls.map((c) => c.name), ['golda_board', 'golda_brief']);
  // the picture cannot be drawn
  api = boardApi();
  r = await outbox.deliver(closed(now), { to: '972500000001', body: LOU_MORNING }, { now, api, draw: async () => { throw new Error('no fonts'); }, ...quiet });
  assert.equal(r.reengage.template, 'golda_brief');
  assert.deepEqual(api.calls.map((c) => c.name), ['golda_brief']);
  // the upload fails
  api = boardApi();
  api.uploadImage = async () => { throw new Error('WhatsApp API 400'); };
  r = await outbox.deliver(closed(now), { to: '972500000001', body: LOU_GAMES, preview: LOU_GAMES_PREVIEW }, { now, api, draw: fakeDraw, ...quiet });
  assert.equal(r.reengage.template, 'golda_digest', 'the games question has no brief: the digest with the sender\'s line');
  assert.equal(plain(api.calls[0].components[0].parameters[1].text), LOU_GAMES_PREVIEW);
  // no upload here at all
  api = boardApi({ upload: false });
  r = await outbox.deliver(closed(now), { to: '972500000001', body: LOU_MORNING }, { now, api, draw: fakeDraw, ...quiet });
  assert.equal(r.reengage.template, 'golda_brief');
});

test('inside the window the full text keeps its lines, and "13:30: Yair Gold" keeps its order', async () => {
  const now = Date.now();
  const db = fakeDb({ wa_contacts: { 972500000001: { lastInbound: now - H } } });
  const api = fakeApi();
  await outbox.deliver(db, { to: '972500000001', body: LOU_MORNING }, { now, api, ...quiet });
  const sent = api.calls[0].body;
  assert.equal(plain(sent), LOU_MORNING, 'nothing but the invisible marks is added');
  assert.equal(sent.split('\n').length, LOU_MORNING.split('\n').length);
  const line = sent.split('\n').find((l) => plain(l) === '• 13:30: Yair Gold');
  assert.equal(line, '‏• ‏13:30‏: ‏Yair Gold‏');
  assert.ok(sent.includes('https://goldas-crm.netlify.app/home/today') && !/‏https/.test(sent), 'the link is untouched');
});

test('the Meta token is tried before WA_TOKEN on every account, and no token is ever logged', async () => {
  const tried = [];
  const lines = [];
  const fetchImpl = async (url, opts = {}) => {
    const auth = (opts.headers || {}).authorization || '';
    tried.push(`${auth.split(' ')[1]} ${url.includes('/1832860131306016/') ? 'test' : 'other'}`);
    if (auth.endsWith('META-SECRET')) return { json: async () => ({ data: [{ id: 't', name: url.match(/name=(\w+)/)[1], language: 'he', status: 'APPROVED' }] }) };
    return { json: async () => ({ error: { code: 200, message: 'no permission' } }) };
  };
  const r = await ensureTemplate(fakeDb(), { fetchImpl, env: { WA_TOKEN: 'WA-SECRET' }, metaToken: 'META-SECRET', now: 5, picture: fakeDraw, log: (l) => lines.push(l) });
  for (const t of TEMPLATES) assert.deepEqual(r.templates[t.name].accounts['1832860131306016'], { status: 'APPROVED', id: 't', by: 'meta' });
  assert.ok(tried.every((t) => t.startsWith('META-SECRET')), 'WA_TOKEN not needed once the Meta token manages the account');
  assert.ok(!lines.join('\n').includes('SECRET'));
  // The Meta token refused: WA_TOKEN second, both errors kept without the keys.
  const refuse = async () => ({ json: async () => ({ error: { code: 200, message: 'no permission' } }) });
  const r2 = await ensureTemplate(fakeDb(), { fetchImpl: refuse, env: { WA_TOKEN: 'WA-SECRET' }, metaToken: 'META-SECRET', now: 5, picture: fakeDraw, ...quiet });
  assert.equal(r2.templates.golda_digest.accounts['1832860131306016'].error, 'meta: 200: no permission | wa: 200: no permission');
  assert.ok(!JSON.stringify(r2).includes('SECRET'));
});
