// Golda's message templates on Meta. A business may only send an approved
// template outside WhatsApp's 24-hour window, so Golda has four of her own:
//   golda_board   the whole update as a picture in the header (drawn like her
//                 other pictures, lib/golda-visual.js kind update), its title
//                 and one short sentence under it, and a button for the full
//                 text (lib/wa-outbox.js boardPicture / digestOf). It leads
//                 for an update with several things;
//   golda_brief   the update's title and three short lines, each one whole
//                 idea, plus a button for the full text (lib/wa-outbox.js
//                 briefOf). Template parameters may not hold line breaks, so
//                 every line is its own parameter;
//   golda_digest  the title and one short sentence (the most important
//                 thing, and how many more are in the full text) plus a
//                 button for the full text (lib/wa-outbox.js digestOf), for
//                 updates too short for the others;
//   golda_update  the older pointer ("there is an update, tap"), kept as the
//                 fallback while the others await review;
// and Meta's hello_world behind them all.
//
// ensureTemplate() is idempotent and runs on every production deploy
// (deploy-succeeded), from whatsapp-setup?template=1, and each hour from
// golda-briefing while a template is pending: it reads each template's status
// on every WhatsApp account we know (WA_WABA_IDS plus the test account), creates
// it where it is missing, and writes the result to app_meta/whatsapp.templates.
// Creating or reading templates needs the whatsapp_business_management
// permission. WA_TOKEN (the "golda" system user) only sends messages: reading
// or creating a template with it answers (#200), which is why golda_brief was
// never created on the test account Golda wrote from (it answered 'error'
// every hour and the digest went out instead). So every account is tried
// with the server's own Meta token first (lib/meta-auth.js, after Lou's one
// Facebook sign-in) and WA_TOKEN second; the first that can manage it wins.
// Without either the status stays 'error' and the next template down is used.
// golda_board has an IMAGE header, and Meta creates such a template only with
// an example picture uploaded through its Resumable Upload API (the app's
// /uploads, then the bytes) for a header_handle; a token that may not upload
// leaves golda_board at 'error', the others are unaffected. Never logs a token.
const GRAPH = 'https://graph.facebook.com/v21.0';
const TEST_WABA = '1832860131306016';   // Meta's test number lives here (since 15.12.2026; the first one, 1394027662708325, was removed by Meta)

const DIGEST = {
  name: 'golda_digest',
  language: 'he',
  category: 'UTILITY',
  components: [
    {
      type: 'BODY',
      text: 'עדכון מגולדה 📋\n{{1}}\n{{2}}\n\nלפירוט המלא לחצו על הכפתור, או כתבו לי כל דבר.',   // Meta refuses a body that starts or ends with a variable (100/2388299)
      example: { body_text: [['בוקר טוב, לו ☀️ 22.10.2026', 'היום: 19:00 הפועל – מכבי · דורש פעולה (2): חוזה של נועם ברזילי מסתיים בעוד 5 ימים · ב-24 השעות האחרונות ביצעתי 3 שינויים במערכת']] },
    },
    { type: 'FOOTER', text: 'גולדה · Gold A&S' },
    { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'שלחי את הפירוט' }] },
  ],
};
const BRIEF = {
  name: 'golda_brief',
  language: 'he',
  category: 'UTILITY',
  components: [
    {
      type: 'BODY',
      text: 'עדכון מגולדה 📋\n{{1}}\n\n• {{2}}\n• {{3}}\n• {{4}}\n\nלפירוט המלא לחצו על הכפתור, או כתבו לי כל דבר.',
      example: { body_text: [['בוקר טוב, לו ☀️ 12/11', '4 בירורי סוכן פתוחים, 3 מהם באיחור', '2 שחקנים שלנו משחקים היום', 'נווה סלנט: יום הולדת 17 בעוד 7 ימים']] },
    },
    { type: 'FOOTER', text: 'גולדה · Gold A&S' },
    { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'שלחי את הפירוט' }] },
  ],
};
const UPDATE = {
  name: 'golda_update',
  language: 'he',
  category: 'UTILITY',
  components: [
    { type: 'BODY', text: 'יש לי עדכון חדש בשבילך מהמערכת 📋\nלחצו על הכפתור ואשלח אותו מיד.' },
    { type: 'FOOTER', text: 'גולדה · Gold A&S' },
    { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'שלחי את העדכון' }] },
  ],
};
const BOARD = {
  name: 'golda_board',
  language: 'he',
  category: 'UTILITY',
  components: [
    { type: 'HEADER', format: 'IMAGE' },   // example.header_handle is filled in when it is created (exampleHandle)
    {
      type: 'BODY',
      text: 'עדכון מגולדה 📋\n{{1}}\n\n{{2}}\n\nהפירוט המלא בתמונה ובכפתור.',
      example: { body_text: [['בוקר טוב, Lou ☀️ 02/12', 'Daniel Shor: הסכם הייצוג מסתיים ב-13/01 (עוד 42 ימים). ועוד 5 נושאים בפירוט.']] },
    },
    { type: 'FOOTER', text: 'גולדה · Gold A&S' },
    { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'שלחי את הפירוט' }] },
  ],
};
const TEMPLATES = [BOARD, BRIEF, DIGEST, UPDATE];
const hasImageHeader = (t) => (t.components || []).some((c) => c.type === 'HEADER' && c.format === 'IMAGE');
const TEMPLATE = UPDATE;   // compatibility

const wabaIds = (env = process.env) => Array.from(new Set(
  `${env.WA_WABA_IDS || '1564386882158483'},${TEST_WABA}`.split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x)),
));

async function graph(path, method = 'GET', body, fetchImpl = fetch, token = process.env.WA_TOKEN) {
  const res = await fetchImpl(`${GRAPH}/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

/**
 * Meta's Resumable Upload API: a picture becomes a header_handle, the example
 * an IMAGE header template must carry when it is created. Two calls on the
 * app (lib/meta-auth.js APP_ID): open an upload session, then send the bytes.
 */
async function uploadExample(bytes, { token, fetchImpl = fetch, appId = require('./meta-auth.js').APP_ID, type = 'image/jpeg' } = {}) {
  const qs = new URLSearchParams({ file_name: `golda-board-example.${type === 'image/png' ? 'png' : 'jpg'}`, file_length: String(bytes.length), file_type: type });
  const open = await fetchImpl(`${GRAPH}/${appId}/uploads?${qs}`, { method: 'POST', headers: { authorization: `OAuth ${token}` } });
  const session = await open.json().catch(() => ({}));
  if (session.error || !session.id) throw new Error(`upload session ${session.error?.code || open.status}: ${session.error?.message || 'no id'}`.slice(0, 200));
  const put = await fetchImpl(`${GRAPH}/${session.id}`, { method: 'POST', headers: { authorization: `OAuth ${token}`, file_offset: '0', 'content-type': type }, body: bytes });
  const done = await put.json().catch(() => ({}));
  if (done.error || !done.h) throw new Error(`upload ${done.error?.code || put.status}: ${done.error?.message || 'no handle'}`.slice(0, 200));
  return done.h;
}

/**
 * The example picture of golda_board: a sample update drawn the way the real
 * ones are; the agency's mark when the picture cannot be drawn here.
 */
async function exampleImage() {
  try {
    const { boardPicture } = require('./wa-outbox.js');
    const img = await boardPicture(EXAMPLE_UPDATE, { lang: 'he' });
    return { bytes: img.bytes, type: img.mimeType || 'image/jpeg' };
  } catch {
    const { siteAsset } = require('./youtube-thumb.js');
    return { bytes: await siteAsset('brand-mark.png'), type: 'image/png' };
  }
}
const EXAMPLE_UPDATE = [
  '*בוקר טוב, Lou* ☀️ 02/12', '',
  '*הכי חשוב היום:*', '• Daniel Shor: הסכם הייצוג מסתיים ב-13/01 (עוד 42 ימים).', '• Eli Ben David חוגג 18 בעוד 4 ימים (06/12) 🎂', '',
  '*היום:*', '• 13:30: Yoav Katz', '• 14:30: Omer Golan + Daniel Shor', '• 19:30: Tom Peretz', '',
  '*לטיפול:*', '• 3 משימות "לברר סוכן" באיחור של 44 ימים', '• 2 חוזים מסתיימים החודש',
].join('\n');

/**
 * One account, one template: read its status; create it when missing.
 * `example(token)` gives the header_handle of a template with a picture header.
 */
async function ensureOn(waba, { fetchImpl = fetch, template = UPDATE, token = process.env.WA_TOKEN, example = null } = {}) {
  const got = await graph(`${waba}/message_templates?name=${template.name}&fields=id,name,status,language,category,rejected_reason`, 'GET', null, fetchImpl, token);
  if (got.body?.error) return { status: 'error', error: `${got.body.error.code || got.status}: ${got.body.error.message || ''}`.slice(0, 200) };
  const found = (got.body?.data || []).find((t) => t.name === template.name && t.language === template.language);
  if (found) return { status: found.status || 'UNKNOWN', id: found.id || null, ...(found.rejected_reason && found.rejected_reason !== 'NONE' ? { error: found.rejected_reason } : {}) };
  let body = template;
  if (hasImageHeader(template)) {
    let handle;
    try {
      if (!example) throw new Error('no example picture');
      handle = await example(token);
    } catch (e) { return { status: 'error', error: `header example: ${String(e.message)}`.slice(0, 200) }; }
    body = { ...template, components: template.components.map((c) => (c.type === 'HEADER' && c.format === 'IMAGE' ? { ...c, example: { header_handle: [handle] } } : c)) };
  }
  const made = await graph(`${waba}/message_templates`, 'POST', body, fetchImpl, token);
  if (made.body?.error) return { status: 'error', error: `${made.body.error.code || made.status}: ${made.body.error.message || ''}`.slice(0, 200) };
  return { status: made.body?.status || 'PENDING', id: made.body?.id || null, created: true };
}

/**
 * Every template on every account. Writes app_meta/whatsapp.templates
 * { name: { language, accounts: { waba: { status, id?, error?, by? } }, checkedAt } }
 * (and `template` = golda_update, for the fields older code reads). `by` says
 * which key managed the account ('meta' the server's, 'wa' WA_TOKEN), never the key.
 */
async function ensureTemplate(db, { fetchImpl = fetch, env = process.env, log = console.log, now = Date.now(), metaToken, picture = exampleImage } = {}) {
  if (metaToken === undefined) {
    try { metaToken = await require('./meta-auth.js').getToken(db); } catch { metaToken = null; }
  }
  if (!env.WA_TOKEN && !metaToken) return { skipped: 'no WhatsApp token' };
  // The server's Meta token first on every account (it may manage templates), WA_TOKEN second.
  const keys = [];
  if (metaToken) keys.push({ by: 'meta', token: metaToken });
  if (env.WA_TOKEN && env.WA_TOKEN !== metaToken) keys.push({ by: 'wa', token: env.WA_TOKEN });
  // One example picture and one handle per key, for every account it creates golda_board on.
  let bytes = null;
  const handles = new Map();
  const example = async (token) => {
    if (!handles.has(token)) {
      handles.set(token, (async () => {
        if (!bytes) bytes = await picture();
        return uploadExample(bytes.bytes, { token, fetchImpl, type: bytes.type });
      })());
    }
    return handles.get(token);
  };
  const templates = {};
  for (const template of TEMPLATES) {
    const accounts = {};
    for (const waba of wabaIds(env)) {
      const errors = [];
      for (const k of keys) {
        let r;
        try { r = await ensureOn(waba, { fetchImpl, template, token: k.token, example }); }
        catch (e) { r = { status: 'error', error: String(e.message).slice(0, 200) }; }
        if (r.status !== 'error') { accounts[waba] = { ...r, by: k.by }; break; }
        errors.push(keys.length > 1 ? `${k.by}: ${r.error}` : r.error);
      }
      if (!accounts[waba]) accounts[waba] = { status: 'error', error: errors.join(' | ').slice(0, 400) };
    }
    templates[template.name] = { name: template.name, language: template.language, accounts, checkedAt: now };
    const line = Object.entries(accounts).map(([w, a]) => `${w}: ${a.status}${a.created ? ' (created)' : ''}${a.by ? ` [${a.by}]` : ''}${a.error ? ` – ${a.error}` : ''}`).join('; ');
    log(`[wa-templates] ${template.name}: ${line}`);
  }
  await db.collection('app_meta').doc('whatsapp').set({ templates, template: templates[UPDATE.name] }, { merge: true });
  return { templates, checkedAt: now, accounts: templates[DIGEST.name].accounts, name: DIGEST.name };
}

const approvedSomewhere = (t) => Object.values(t?.accounts || {}).some((a) => a.status === 'APPROVED');

/** True while some template still waits for Meta's review (or was never checked), at most once an hour. */
const needsRecheck = (meta, now = Date.now(), everyMs = 3600000) => {
  const all = meta?.templates;
  if (!all) return true;
  const pending = TEMPLATES.filter((t) => !approvedSomewhere(all[t.name]));
  if (!pending.length) return false;
  const checked = Math.min(...pending.map((t) => all[t.name]?.checkedAt || 0));
  return now - checked >= everyMs;
};

module.exports = { ensureTemplate, ensureOn, uploadExample, exampleImage, needsRecheck, approvedSomewhere, wabaIds, TEMPLATES, BOARD, BRIEF, DIGEST, UPDATE, TEMPLATE, TEST_WABA, EXAMPLE_UPDATE };
