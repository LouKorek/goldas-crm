// Golda's outgoing mail on WhatsApp, and why it needs one.
//
// WhatsApp lets a business write freely only inside the 24 hours after the
// person last wrote (the "customer-service window"). Outside it, a free-form
// text is accepted (HTTP 200) and then fails quietly with status error 131047;
// the only thing allowed is an approved template. Golda's briefing used to
// call that a success, so when Lou was quiet for a day she went silent too.
//
// This module makes every proactive message accountable:
//   deliver(db, {to, body, via, kind, buttons, carryOnly, expiresAt, preview, lang})
//     buttons (optional, up to three reply buttons under the text) travel with
//     the message wherever it goes: sent with it now, or kept on the queued
//     row and sent with it when the window opens. A template carries none.
//     window open or unknown → send the text (English names and times held
//     in place inside the Hebrew, isolateText of lib/golda-graphic.js), record
//     it in wa_outbox under Meta's message id (state 'sent'); window closed →
//     keep the full text in wa_outbox (state 'queued') and send a template
//     instead, best first (templateChain):
//       golda_board   an update with several things: the whole update drawn
//                     as one picture (boardPicture → lib/golda-visual.js,
//                     kind update) in the template's header, its title and
//                     one short sentence under it (digestOf);
//       golda_brief   the title and three short lines, each one whole idea;
//                     a schedule is one line, never a list of times (briefOf);
//       golda_digest  the title and one short sentence: the most important
//                     thing, then "ועוד N נושאים בפירוט" (digestOf);
//     all three with a button for the full text. A template parameter holds
//     no line breaks, so none of them is ever the whole update flattened
//     into one line. Before they are approved, the pointer template
//     golda_update or Meta's hello_world (at most one of those per
//     RE_ENGAGE_GAP_MS per person, since they carry nothing).
//     preview (optional): the sender's own one line for the templates (the
//     games question: "5 שחקנים שלנו שיחקו אתמול…"), kept on the row.
//     lang (optional): the picture's language; else the update's letters.
//     carryOnly: only a template that carries the text (board / brief /
//     digest) may go; a player is never sent a content-free template.
//     expiresAt (ms): a queued text not released by then is dropped (a
//     reminder must not arrive after its training).
//     ref ({ type, id }, optional): what the message is about (a radar card,
//     a deal). It stays on the outbox row next to the WhatsApp message id
//     the send returned (messageId on a row sent at once, messageIds on a row
//     released later), so a tap on one of the message's buttons, which names
//     that id, can be traced back to it (lib/golda-taps.js).
//   onStatuses(db, statuses)   webhook: 'delivered' / 'read' / 'failed' on the
//     outbox row; a 131047 failure turns the row into 'queued' and re-engages.
//   onInbound(db, phone, via, {release})  webhook: the person wrote, so the
//     window is open for 24 hours: remember it (wa_contacts/{phone}.lastInbound)
//     and send what waited, oldest first. A text whose content already went out
//     in a template (row.teaser) waits for the template's button (release:
//     true) and is never sent as the answer to an unrelated message; it expires
//     after TEASER_TTL_MS. A text the person never saw goes out on any message.
//
// wa_contacts/{phone}: lastInbound, lastReengageAt, lastReengageTemplate,
//   lastDelivered, lastFailure {at, code, message}.
// wa_outbox/{id}: to, via, body, kind, buttons, ref, preview, lang, messageId | messageIds, state, queuedAt | sentAt, error, flushedAt.
const wa = require('./wa-api.js');
const { digits } = require('./golda-identity.js');
const { BOARD, BRIEF, DIGEST, UPDATE, approvedSomewhere } = require('./wa-templates.js');
const { isolateLine, isolateText } = require('./golda-graphic.js');

const WINDOW_MS = 24 * 3600000;
const SAFE_MS = WINDOW_MS - 10 * 60000;  // a few minutes' margin; a late 131047 still re-queues (onStatuses)
const TEASER_TTL_MS = 20 * 3600000;      // a brief's full text waits for its button this long
const STALE_MS = 48 * 3600000;          // a queued text with no date of its own is dropped after this long
const FLUSH_MAX = 5;                     // texts sent per incoming message; the rest wait for the next one
const RE_ENGAGE_GAP_MS = 12 * 3600000;   // one template per person per half day
const WINDOW_ERRORS = new Set([131047]); // "Re-engagement message": outside the window
const TEMPLATE_MISSING = new Set([132001, 132000, 132012, 132015, 132016]); // template not found / not approved / wrong parameters / paused / disabled
const FALLBACK_TEMPLATE = { name: 'hello_world', language: 'en_US' }; // pre-approved on every Meta test account
const PENDING_BUTTON = 'golda_send_pending';

const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : typeof v === 'number' ? v : v ? new Date(v).getTime() || 0 : 0);

/** 'open' | 'closed' | 'unknown' — unknown until the person wrote once after this shipped. */
function windowState(contact, now = Date.now()) {
  const last = ms(contact?.lastInbound);
  if (!last) return 'unknown';
  return now - last < SAFE_MS ? 'open' : 'closed';
}

const isWindowError = (errors) => (errors || []).some((e) => WINDOW_ERRORS.has(Number(e.code)));
const errorCode = (message) => Number((String(message || '').match(/"code"\s*:\s*(\d+)/) || [])[1]) || 0;

/**
 * Which template goes out when the window is closed. Preference: the board,
 * the brief and the digest (they carry the content), then the pointer, then
 * Meta's hello_world. Status
 * comes from app_meta/whatsapp.templates (lib/wa-templates.js) — but the
 * server's token may not be allowed to read it at all (#200), and Meta's
 * review can be long over before we notice. So a template whose status is
 * unknown, pending or unreadable is still TRIED (`optimistic`): Meta answers
 * 132001 for one that does not exist or is not approved yet, and reengage()
 * falls through to the next. Only a template Meta itself has rejected,
 * paused or disabled is skipped up front.
 */
const SKIP = new Set(['REJECTED', 'PAUSED', 'DISABLED', 'DELETED']);
const knownBad = (t) => {
  const known = Object.values(t?.accounts || {}).map((a) => a.status).filter((st) => st && st !== 'error');
  return known.length > 0 && known.every((st) => SKIP.has(st));
};
/**
 * Every template worth trying, best first. An update with several things
 * leads with golda_board (the whole update as a picture, a short line under
 * it); then, with three lines to show, the brief; then the digest; then the
 * pointer and hello_world. A board that cannot go (its template missing on
 * the account, the picture not drawn or not uploaded) falls to the next.
 * `opts.preview`: the sender's own one line for the templates (deliver).
 */
function templateChain(meta, body = '', opts = {}) {
  const all = meta?.templates || (meta?.template ? { [meta.template.name]: meta.template } : {});
  const order = [[DIGEST, 'digest'], [UPDATE, null]];
  if (body && briefOf(body, opts)) order.unshift([BRIEF, 'brief']);
  if (body && boardable(body, opts)) order.unshift([BOARD, 'board']);
  const chain = [];
  for (const [t, carries] of order) {
    if (knownBad(all[t.name])) continue;
    chain.push({ name: t.name, language: t.language, own: true, digest: !!carries, ...(carries === 'brief' ? { brief: true } : {}), ...(carries === 'board' ? { board: true } : {}), ...(approvedSomewhere(all[t.name]) ? {} : { optimistic: true }) });
  }
  chain.push({ ...FALLBACK_TEMPLATE, own: false, digest: false });
  return chain;
}
function templateFor(meta, body = '', opts = {}) { return templateChain(meta, body, opts)[0]; }

/** The next template after `tpl` failed as missing / not approved on this account. */
function nextTemplate(tpl, meta, body = '', opts = {}) {
  const chain = templateChain(meta, body, opts);
  const i = chain.findIndex((t) => t.name === tpl.name);
  return chain[i + 1] || { ...FALLBACK_TEMPLATE, own: false, digest: false };
}

const MD = /[*_~`]/g;
const URL_RE = /https?:\/\/\S+/g;
const DIGEST_MAX = 640;
const SENTENCE_MAX = 130;     // the digest's one sentence
const BRIEF_LINE_MAX = 110;   // a line of the brief
const BULLET = /^[•\-–·]\s*/;
const TIME = /^(\d{1,2}:\d{2})(?!\d|:\d)\s*[:·\-–]?\s+(\S.*)$/u;               // "13:30: Yair Shemesh", "19:00 · הפועל – מכבי"
const KIND_TIME = /^(אימון|משחק)\s*·\s*(\d{1,2}:\d{2})(?!\d)\s*[·:\-–]?\s*(\S.*)$/u;   // "אימון · 14:00 Naveh Salant"
const SCHEDULE_HEAD = /^(היום|מחר|הערב|השבוע|סוף השבוע|היום ומחר)$/;

/** A template parameter: one line, no markdown or links, at most `max` characters, never ending in a colon. */
const oneLine = (s) => String(s || '').replace(/‏/g, '').replace(MD, '').replace(URL_RE, '').replace(/[\t\n\r]+/g, ' ').replace(/ {2,}/g, ' ').trim();
const noTail = (s) => String(s).replace(/[\s:;,·•–\-]+$/u, '').trim();
function cut(s, max) {
  const t = noTail(s);
  if (t.length <= max) return t;
  return `${noTail(t.slice(0, max - 1).replace(/\s+\S*$/u, ''))}…`;
}
/** An item said short: the whole of it when it is short, else its first sentence, else cut at a word. */
function short(text, max) {
  const t = noTail(oneLine(text));
  if (t.length <= Math.min(max, 90)) return t;
  const first = /^(.{20,}?[.!?])(?=\s+\S)/u.exec(t);
  if (first && first[1].length <= max) return first[1];
  return cut(t, max);
}
const isolate = (s) => isolateLine(s);

/**
 * An update as Golda wrote it for WhatsApp, read back into its parts: the
 * title (the first line), and sections ("*היום:*" and the lines under it),
 * each with its items (bullet lines) and notes (other lines). Each item knows
 * its time when it starts with one ("13:30: Yair Shemesh", "אימון · 14:00 …")
 * and its head when it reads "head: the rest" ("Alon Mahlev: הסכם…").
 * Markdown, links and the "הכל בבית" line are left out. Used by the
 * templates' texts below and by the picture (lib/golda-visual.js layoutUpdate).
 */
function parseUpdate(body) {
  const lines = String(body || '').replace(/\r/g, '').split('\n');
  const clean = (s) => String(s || '').replace(/‏/g, '').replace(MD, '').replace(URL_RE, '').replace(/\t+/g, ' ').replace(/ {2,}/g, ' ').trim();
  let title = '';
  const sections = [];
  let cur = null;
  const open = (head) => { cur = { head, items: [], notes: [] }; sections.push(cur); };
  for (const raw of lines) {
    const t = clean(raw);
    if (!t) continue;
    if (!title) { title = noTail(t) || t; continue; }
    if (/^(הכל בבית|פרטים)\s*:?$/.test(t)) continue;
    const bullet = BULLET.test(t);
    const text = t.replace(BULLET, '').trim();
    if (!text) continue;
    if (!bullet && /:$/.test(text) && text.length <= 40) { open(noTail(text)); continue; }
    if (!cur) open('');
    if (bullet) cur.items.push(itemOf(text)); else cur.notes.push(text);
  }
  return { title: title || 'עדכון מגולדה', sections: sections.filter((s) => s.items.length || s.notes.length) };
}
function itemOf(text) {
  const k = KIND_TIME.exec(text);
  if (k) return { text, time: k[2], kind: k[1] === 'משחק' ? 'game' : 'training', rest: k[3] };
  const t = TIME.exec(text);
  if (t) return { text, time: t[1], rest: t[2], ...(/משחק|\s[–-]\s/.test(t[2]) ? { kind: 'game' } : /אימון/.test(t[2]) ? { kind: 'training' } : {}) };
  // "head: the rest", when the head is a name or a short title and not a sentence of its own.
  const i = text.indexOf(': ');
  // A sentence ends with a word of two letters or more and a full stop; "מ.ס. אשדוד" and "N. N." are abbreviations.
  if (i > 1 && i <= 70 && text.length - i > 3 && !/[^\s.]{2,}[.!?]\s/u.test(text.slice(0, i))) return { text, head: noTail(text.slice(0, i)), tail: text.slice(i + 2).trim() };
  return { text };
}
const isSchedule = (s) => s.items.length > 0 && s.items.filter((it) => it.time).length >= Math.max(1, Math.ceil(s.items.length * 0.6));

/** A schedule section as one line: "6 אימונים ומשחקים היום, הראשון 13:30 Yair Shemesh". */
function scheduleLine(s) {
  const timed = s.items.filter((it) => it.time).sort((a, b) => a.time.padStart(5, '0').localeCompare(b.time.padStart(5, '0')));
  const n = s.items.length;
  const first = timed[0];
  const who = cut(String(first.rest || '').replace(/^(אימון|משחק)\s*[·:]\s*/u, ''), 48);
  const head = s.head || 'היום';
  const games = s.items.every((it) => it.kind === 'game'), trainings = s.items.every((it) => it.kind === 'training');
  if (n === 1) return `${SCHEDULE_HEAD.test(head) ? head : `${head},`} ב-${first.time}: ${who}`;
  const kinds = games ? `${n} משחקים` : trainings ? `${n} אימונים` : `${n} אימונים ומשחקים`;
  return `${SCHEDULE_HEAD.test(head) ? `${kinds} ${head}` : `${head}: ${kinds}`}, הראשון ${first.time} ${who}`;
}
/**
 * A message with no bullet lines (a player's reminder: a title and a few
 * plain lines) is read with each line as an item; otherwise only bullets are
 * items and the other lines notes. `promoted` says which.
 */
function asItems(u) {
  if (u.sections.some((s) => s.items.length)) return { ...u, promoted: false };
  return { ...u, promoted: true, sections: u.sections.map((s) => ({ ...s, items: s.notes.map(itemOf), notes: [] })) };
}
/** How many things an update holds: each item, and a schedule as one. */
const topicsOf = (u) => u.sections.reduce((a, s) => a + (isSchedule(s) ? 1 : s.items.length), 0);
const moreText = (n) => (n === 1 ? 'ועוד נושא אחד בפירוט.' : `ועוד ${n} נושאים בפירוט.`);
/** The one line a template can hold: the most important item (the first that is not a schedule), else the schedule, else the first note. */
function leadOf(u) {
  for (const s of u.sections) for (const it of s.items) if (!isSchedule(s)) return { text: short(it.text, SENTENCE_MAX), topic: true };
  const sched = u.sections.find(isSchedule);
  if (sched) return { text: scheduleLine(sched), topic: true };
  for (const s of u.sections) for (const n of s.notes) return { text: short(s.head && !n.includes(':') ? `${s.head}: ${n}` : n, SENTENCE_MAX), topic: false };
  return null;
}
const endSentence = (s) => (/[.!?…)\p{Extended_Pictographic}]$/u.test(s) ? s : `${s}.`);

/**
 * The update as golda_digest (and golda_board) show it: its title, and one
 * short sentence: the single most important thing, then "ועוד N נושאים
 * בפירוט" when there is more. Never a chain of the whole update: the full
 * text waits for the button, and on golda_board the picture shows it all.
 * `preview` (from the sender) replaces the sentence. Template parameters hold
 * no line breaks; English names, times and numbers keep their place inside
 * the Hebrew (isolateLine, lib/golda-graphic.js).
 */
function digestOf(body, { preview = '' } = {}) {
  const u = asItems(parseUpdate(body));
  const title = cut(oneLine(u.title), 120) || 'עדכון מגולדה';
  let summary = noTail(oneLine(preview));
  // A short message of plain lines fits whole, as sentences ("הפועל – מכבי · 19:00. תן הכל ותיהנה.").
  const plain = u.promoted ? u.sections.flatMap((s) => s.items.map((it) => endSentence(noTail(oneLine(it.text))))).join(' ') : '';
  if (!summary && plain && plain.length <= SENTENCE_MAX) summary = plain;
  if (!summary) {
    const lead = leadOf(u);
    const rest = Math.max(0, topicsOf(u) - (lead && lead.topic ? 1 : 0));
    summary = lead ? endSentence(lead.text) : 'יש עדכון חדש בשבילך.';
    if (rest) summary = `${summary} ${moreText(rest)}`;
  }
  if (summary.length > DIGEST_MAX) summary = cut(summary, DIGEST_MAX);
  return { title: isolate(title), summary: isolate(summary) };
}
const digestComponents = ({ title, summary }) => [{ type: 'body', parameters: [{ type: 'text', text: title }, { type: 'text', text: summary }] }];

/**
 * The update as golda_brief shows it: its title and three short lines, each
 * one whole idea. The first section ("the most important today") leads; a
 * schedule ("היום:" and its times) is one line ("6 אימונים ומשחקים היום,
 * הראשון 13:30 Yair Shemesh"), never a list of times. Null when there are
 * fewer than three things to show, or the sender gave its own one line
 * (preview): the digest fits those.
 */
function briefOf(body, { preview = '' } = {}) {
  if (oneLine(preview)) return null;
  const u = asItems(parseUpdate(body));
  const firstPlain = u.sections.findIndex((s) => !isSchedule(s) && s.items.length);
  const hasSchedule = u.sections.some(isSchedule);
  const picked = [];
  u.sections.forEach((s, i) => {
    if (isSchedule(s)) { picked.push({ order: i === firstPlain ? 0 : 1, at: i, text: scheduleLine(s) }); return; }
    s.items.forEach((it, k) => picked.push({ order: i === firstPlain && k < (hasSchedule ? 2 : 3) ? 0 : 2, at: i + k / 100, text: short(it.text, BRIEF_LINE_MAX) }));
  });
  if (picked.length < 3) return null;
  const lines = picked.sort((a, b) => a.order - b.order || a.at - b.at).slice(0, 3).map((x) => isolate(cut(oneLine(x.text), BRIEF_LINE_MAX)));
  return { title: isolate(cut(oneLine(u.title), 120) || 'עדכון מגולדה'), lines };
}
const briefComponents = ({ title, lines }) => [{ type: 'body', parameters: [title, ...lines].map((text) => ({ type: 'text', text })) }];

/** An update long enough for the picture: two things or more (a sender's one line counts with one). */
function boardable(body, { preview = '' } = {}) {
  if (!body) return false;
  const u = parseUpdate(body);
  const items = u.sections.reduce((a, s) => a + s.items.length, 0);
  return items >= 2 || (items >= 1 && !!oneLine(preview));
}
const boardComponents = (imageId, params) => [{ type: 'header', parameters: [{ type: 'image', image: { id: imageId } }] }, ...digestComponents(params)];
const componentsFor = (t, body, { preview = '', imageId = null } = {}) => {
  if (!body || !t.digest) return [];
  if (t.board) return boardComponents(imageId, digestOf(body, { preview }));
  if (t.brief) { const b = briefOf(body, { preview }); if (b) return briefComponents(b); }
  return digestComponents(digestOf(body, { preview }));
};

/** The language of the picture: the sender's when given, else the update's own letters (Hebrew, Arabic, else English). */
const langOfText = (body, lang) => {
  const L = require('./golda-langs.js');
  if (lang && L.LANGS.includes(lang)) return lang;
  return /[֐-׿]/.test(body) ? 'he' : /[؀-ۿ]/.test(body) ? 'ar' : 'en';
};
/**
 * golda_board's picture: the whole update drawn like Golda's other pictures
 * (lib/golda-visual.js, kind update), one JPG that fits one picture.
 */
async function boardPicture(body, { lang = '', now = Date.now(), preview = '' } = {}) {
  const { renderVisual } = require('./golda-visual.js');
  const { israelDate } = require('@goldas/domain');
  const u = parseUpdate(body);
  const r = await renderVisual({ kind: 'update', update: u, lang: langOfText(body, lang), today: israelDate(new Date(now)) });
  const img = r.images[0];
  return { bytes: img.bytes, mimeType: img.type || 'image/jpeg', width: img.width, height: img.height, dropped: r.layout?.dropped || 0 };
}

async function contactRef(db, phone) { return db.collection('wa_contacts').doc(digits(phone)); }
async function readContact(db, phone) {
  const snap = await (await contactRef(db, phone)).get();
  return snap.exists ? (snap.data() || {}) : {};
}

/**
 * Reach the person outside the window. With `body`, and the digest template
 * approved, the message carries the update itself and goes out every time;
 * a content-free template (pointer / hello_world) is rate-limited instead.
 */
async function reengage(db, phone, via, contact, { now = Date.now(), api = wa, log = console.log, body = '', carryOnly = false, preview = '', lang = '', draw = boardPicture } = {}) {
  const meta = (await db.collection('app_meta').doc('whatsapp').get()).data() || {};
  const opts = { preview };
  let tpl = templateFor(meta, body, opts);
  if (carryOnly && !(tpl.digest && body)) return { skipped: 'no template carries the text' };
  // A content-free template is rate-limited; the digest carries the update, so it always goes.
  const recently = now - ms(contact.lastReengageAt) < RE_ENGAGE_GAP_MS;
  if (!(tpl.digest && body) && recently) return { skipped: 'recently' };
  const ref = await contactRef(db, phone);
  // golda_board's header: the update drawn as one picture, uploaded to WhatsApp for its media id.
  const picture = async () => {
    if (!api.uploadImage) throw new Error('no picture upload here');
    const img = await draw(body, { lang, now, preview });
    return api.uploadImage({ buffer: img.bytes, mimeType: img.mimeType || 'image/jpeg', filename: 'golda-update.jpg' }, via);
  };
  const send = async (t) => {
    const imageId = t.board ? await picture() : null;
    return api.sendTemplate(phone, t.name, t.language, via, componentsFor(t, body, { preview, imageId }));
  };
  try {
    let id;
    for (;;) {
      try {
        id = await send(tpl);
        break;
      } catch (e) {
        // The board falls through on any failure (the picture, its upload, its template); the others when the template is missing.
        if (!tpl.own || !(tpl.board || TEMPLATE_MISSING.has(errorCode(e.message)))) throw e;
        // Not on this number's account, or not approved yet: the next one down.
        const tried = tpl;
        tpl = nextTemplate(tpl, meta, body, opts);
        if (tried.board) log(`[wa-outbox] ${tried.name} not sent (${errorCode(e.message) || String(e.message).slice(0, 80)}); trying ${tpl.name}`);
        if (carryOnly && !(tpl.digest && body)) {
          log(`[wa-outbox] ${tried.name} not usable yet (${errorCode(e.message)}); no other template carries the text`);
          return { skipped: 'no template carries the text', tried: tried.name };
        }
        if (!(tpl.digest && body) && recently) {
          log(`[wa-outbox] ${tried.name} not usable yet (${errorCode(e.message)}); a content-free template already went out recently`);
          return { skipped: 'recently', tried: tried.name };
        }
      }
    }
    await ref.set({ lastReengageAt: now, lastReengageTemplate: tpl.name, lastReengageError: null }, { merge: true });
    if (tpl.optimistic) {
      // Meta accepted it, so it is approved on the account behind `via`; remember that, since the token may not be allowed to ask.
      await db.collection('app_meta').doc('whatsapp').set({ templates: { [tpl.name]: { name: tpl.name, language: tpl.language, accounts: { [`sent:${via || 'default'}`]: { status: 'APPROVED', observedAt: now } } } } }, { merge: true });
    }
    log(`[wa-outbox] re-engagement template ${tpl.name}${tpl.optimistic ? ' (first success)' : ''} → …${digits(phone).slice(-4)}`);
    return { template: tpl.name, id, carried: !!(tpl.digest && body) };
  } catch (e) {
    await ref.set({ lastReengageAt: now, lastReengageTemplate: tpl.name, lastReengageError: String(e.message).slice(0, 300) }, { merge: true });
    log(`[wa-outbox] re-engagement failed: ${e.message}`);
    return { error: e.message };
  }
}

/** A text, with its reply buttons when it has any. */
// The full text keeps its lines; English names and times inside the Hebrew keep their place (isolateText, lib/golda-graphic.js).
const sendOut = (api, phone, body, buttons, via) => {
  const text = isolateText(body);
  return buttons && buttons.length && api.sendButtons ? api.sendButtons(phone, text, buttons, via) : api.sendText(phone, text, via);
};
const cleanButtons = (buttons) => (Array.isArray(buttons) ? buttons.map((b) => String(b || '').trim()).filter(Boolean).slice(0, 3) : []);
/** What a message is about, as { type, id }; null when it is not given whole. */
const cleanRef = (ref) => (ref && ref.type && ref.id ? { type: String(ref.type).slice(0, 60), id: String(ref.id).slice(0, 200) } : null);

/** Send a proactive text, or hold it until the person writes. */
async function deliver(db, { to, body, via = null, kind = 'text', buttons = [], carryOnly = false, expiresAt = null, ref: about = null, preview = '', lang = '' }, { now = Date.now(), api = wa, log = console.log, draw = boardPicture } = {}) {
  const phone = digits(to);
  const contact = await readContact(db, phone);
  const state = windowState(contact, now);
  const taps = cleanButtons(buttons);
  const subject = cleanRef(about);
  const line = oneLine(preview).slice(0, 300);
  const extra = { ...(taps.length ? { buttons: taps } : {}), ...(Number(expiresAt) > 0 ? { expiresAt: Number(expiresAt) } : {}), ...(carryOnly ? { carryOnly: true } : {}), ...(subject ? { ref: subject } : {}), ...(line ? { preview: line } : {}), ...(lang ? { lang: String(lang).slice(0, 8) } : {}) };
  if (state !== 'closed') {
    const ids = await sendOut(api, phone, body, taps, via);
    for (const id of ids.filter(Boolean)) {
      await db.collection('wa_outbox').doc(id).set({ to: phone, via, body, kind, ...extra, messageId: id, state: 'sent', sentAt: now, window: state });
    }
    return { state: 'sent', ids };
  }
  const ref = db.collection('wa_outbox').doc();
  await ref.set({ to: phone, via, body, kind, ...extra, state: 'queued', queuedAt: now, reason: 'window closed' });
  const re = await reengage(db, phone, via, contact, { now, api, log, body, carryOnly, preview: line, lang, draw });
  if (re.carried) await ref.set({ teaser: re.template, teasedAt: now, ...(re.id ? { teaserId: re.id } : {}) }, { merge: true });
  return { state: 'queued', id: ref.id, reengage: re };
}

/** Webhook: delivery statuses for what was sent. */
async function onStatuses(db, statuses, { now = Date.now(), api = wa, log = console.log, draw = boardPicture } = {}) {
  let handled = 0;
  for (const s of statuses || []) {
    if (!s.id) continue;
    const ref = db.collection('wa_outbox').doc(s.id);
    const snap = await ref.get();
    if (!snap.exists) continue;   // a reply inside a conversation, not tracked
    const row = snap.data() || {};
    handled++;
    if (s.status === 'failed') {
      const err = s.errors?.[0] || {};
      const closed = isWindowError(s.errors);
      await ref.set({ state: closed ? 'queued' : 'failed', queuedAt: closed ? now : row.queuedAt || null, error: `${err.code || ''} ${err.title || ''} ${err.message || ''}`.trim(), reason: closed ? 'window closed' : 'failed', failedAt: now }, { merge: true });
      const cref = await contactRef(db, row.to);
      const contact = (await cref.get()).data() || {};
      await cref.set({ lastFailure: { at: now, code: err.code || 0, message: (err.message || err.title || '').slice(0, 200) } }, { merge: true });
      if (closed) {
        const re = await reengage(db, row.to, row.via || s.phoneId, contact, { now, api, log, body: row.body, carryOnly: !!row.carryOnly, preview: row.preview || '', lang: row.lang || '', draw });
        if (re.carried) await ref.set({ teaser: re.template, teasedAt: now, ...(re.id ? { teaserId: re.id } : {}) }, { merge: true });
      }
      continue;
    }
    if (s.status === 'delivered' || s.status === 'read') {
      if (row.state === 'sent' || row.state === 'delivered') await ref.set({ state: s.status, [`${s.status}At`]: now }, { merge: true });
      await (await contactRef(db, row.to)).set({ lastDelivered: now }, { merge: true });
    }
  }
  return handled;
}

/**
 * Webhook: the person wrote; the window is open, so release what waited.
 * `release` is true for a tap on a template's button: only then does a text
 * the template already summed up (row.teaser) follow. `contextId` is the
 * message the tap answered: its text goes out first (else the newest summed-up
 * one). A text that waited longer than STALE_MS with no date of its own is
 * dropped, and at most FLUSH_MAX go out per message, so the webhook keeps
 * inside its time and the person is not flooded; the rest wait for the next.
 */
async function onInbound(db, phone, via, { now = Date.now(), api = wa, log = console.log, release = false, contextId = null } = {}) {
  const p = digits(phone);
  await (await contactRef(db, p)).set({ lastInbound: now }, { merge: true });
  const snap = await db.collection('wa_outbox').where('to', '==', p).where('state', '==', 'queued').get();
  const all = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => ms(a.queuedAt) - ms(b.queuedAt));
  const expire = (r, reason) => db.collection('wa_outbox').doc(r.id).set({ state: 'expired', expiredAt: now, ...(reason ? { reason } : {}) }, { merge: true });
  let rows = [];
  let stale = 0;
  for (const r of all) {
    if (Number(r.expiresAt) > 0) {
      if (now > Number(r.expiresAt)) { await expire(r); continue; }
    } else if (now - ms(r.queuedAt) > STALE_MS) {
      await expire(r, 'stale');
      stale++;
      continue;
    }
    if (!r.teaser) { rows.push(r); continue; }
    if (now - ms(r.teasedAt || r.queuedAt) > TEASER_TTL_MS) { await expire(r); continue; }
    if (release) rows.push(r);
  }
  if (stale) log(`[wa-outbox] ${stale} old queued message(s) dropped for …${p.slice(-4)}`);
  if (release) {
    const teased = rows.filter((r) => r.teaser);
    const tapped = teased.filter((r) => contextId && r.teaserId === contextId);
    const first = tapped.length ? tapped : teased.slice(-1);
    rows = [...first, ...rows.filter((r) => !first.includes(r))];
  }
  let flushed = 0;
  for (const r of rows.slice(0, FLUSH_MAX)) {
    try {
      const ids = await sendOut(api, p, r.body, cleanButtons(r.buttons), via || r.via);
      await db.collection('wa_outbox').doc(r.id).set({ state: 'sent', sentAt: now, flushedAt: now, messageIds: ids.filter(Boolean), window: 'open' }, { merge: true });
      flushed++;
    } catch (e) {
      await db.collection('wa_outbox').doc(r.id).set({ error: String(e.message).slice(0, 300), attempts: (r.attempts || 0) + 1 }, { merge: true });
      log(`[wa-outbox] flush failed: ${e.message}`);
      break;   // keep the order; the next inbound message tries again
    }
  }
  return { pending: rows.length, flushed };
}

module.exports = { deliver, onStatuses, onInbound, windowState, templateFor, templateChain, nextTemplate, digestOf, briefOf, parseUpdate, boardable, boardPicture, isWindowError, reengage, PENDING_BUTTON, FALLBACK_TEMPLATE, WINDOW_MS, SAFE_MS, TEASER_TTL_MS, RE_ENGAGE_GAP_MS, STALE_MS, FLUSH_MAX, _internal: { errorCode } };
