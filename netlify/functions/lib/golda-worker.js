// Golda's brain, shared by both doors: a WhatsApp message handed over by the
// webhook, and a message typed in the app's Golda screen. One queued message
// in (wa_inbox/{id}), one reply out, in the sender's name.
//
// Conversation state lives in wa_sessions/{key} (key: the person's WhatsApp
// number, or u_<email> for an app user without one): the current topic, the
// per-number lock, the pending delete and the day's usage. Each topic's
// history is its own document under wa_sessions/{key}/threads/{topic}, so a
// long chat never pushes the session over Firestore's 1 MB document limit.
//
// Reliability: a message is processing while this runs (attempts counted);
// if the reply cannot be sent after the change was made, the message is left
// in state reply_pending and golda-queue-cron sends it later, so a change is
// never silently done without an answer. Messages from one person are handled
// one at a time through the lock, which lasts as long as a background run can.
const { admin, getDb } = require('./firestore.js');
const wa = require('./wa-api.js');
const { runAgent, MAIN_TOPIC, MODEL, _internal: { norm } } = require('./wa-agent.js');
const { resolveSender, userForApp, sessionKey } = require('./golda-identity.js');
const playerGolda = require('./golda-player.js');
const playerSends = require('./golda-player-sends.js');
const speech = require('./golda-speech.js');
// Wave 3: a long call recording, transcribed for its own turn only (a stub until package C).
const recording = require('./golda-recording.js');
const { VOICE_UNAVAILABLE } = require('./golda-voice.js');
const taps = require('./golda-taps.js');
require('./golda-cleanup.js');   // registers the weekly cleanup card's taps (lib/golda-taps.js)

const ASSISTANT_NAME = process.env.WA_ASSISTANT_NAME || 'גולדה';
const LOCK_MS = 15 * 60 * 1000;               // a background function's whole budget
const DAILY_LIMIT = Number(process.env.GOLDA_DAILY_LIMIT) || 150;
const HISTORY_KEEP = 80;
const ACK_AFTER_MS = 20000;                   // a long task gets a "still on it" line after this

// Golda offers taps by ending a reply with [[כפתורים: א | ב | ג]] (up to three).
const BUTTONS_RE = /\n?\s*\[\[\s*(?:כפתורים|buttons)\s*:\s*([^\]]+)\]\]\s*$/i;
function parseButtons(reply) {
  const text = String(reply || '');
  const m = BUTTONS_RE.exec(text);
  if (!m) return { text, buttons: [] };
  const buttons = [...new Set(m[1].split('|').map((b) => b.trim()).filter(Boolean))].slice(0, 3);
  return { text: text.slice(0, m.index).trimEnd(), buttons };
}

// The menu: one word opens a list of the things people ask most.
const MENU_RE = /^\s*(?:גולדה\s*[,:]?\s*)?(?:תפריט|menu|עזרה|help|\?)\s*[.!?]?\s*$/i;
const isMenuCommand = (text) => MENU_RE.test(String(text || ''));
const MENU_ROWS = [
  { id: 'm_brief', title: 'תדריך להיום', description: 'משחקים, אימונים, משימות והתראות' },
  { id: 'm_week', title: 'מה יש השבוע', description: 'משחקים ואימונים של השחקנים' },
  { id: 'm_tasks', title: 'המשימות שלי', description: 'פתוחות ובאיחור' },
  { id: 'm_opps', title: '3 הזדמנויות', description: 'דרישות פתוחות ושחקנים שמתאימים' },
  { id: 'm_changes', title: 'מה השתנה היום', description: 'עדכונים במערכת ב־24 השעות האחרונות' },
  { id: 'm_player', title: 'ספרי לי על שחקן', description: 'תמונת מצב מלאה על שחקן' },
];
const menuText = (first) => `${first}, הנה מה שאפשר לבקש ממני בלחיצה. אפשר גם פשוט לכתוב, לשלוח הודעה קולית, צילום של לו"ז או להעביר לי הודעה.`;

/** The text Golda works on: a forwarded message is marked as such. */
function inboundText(msg, text) {
  const t = String(text || '');
  return msg.forwarded && t ? `[הודעה מועברת]\n${t}` : t;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const threadKey = (topic) => (topic === MAIN_TOPIC ? 'main' : `t_${norm(topic).replace(/\s+/g, '_').slice(0, 80)}`);

// Topic commands, handled here so switching never depends on the model:
//   "גולדה, נושא חדש: <name>. <what it's for>"  "גולדה, חזרה לנושא <name>"  "גולדה, חזרה למערכת"
function topicCommand(text) {
  const t = String(text || '').trim().replace(/^גולדה\s*[,:]?\s*/, '');
  let m = /^נושא חדש\s*[:\-–]?\s*(.+)$/s.exec(t);
  if (m) {
    const rest = m[1].trim();
    const name = rest.split(/[.\n!?]/)[0].replace(/[.$#[\]/]/g, '').trim().slice(0, 60);
    return name ? { kind: 'new', name, purpose: rest } : null;
  }
  if (/^(חזרה|חזרי|תחזרי)\s+ל(נושא\s+)?(ה)?מערכת\s*[.!]?$/.test(t)) return { kind: 'main' };
  m = /^(?:חזרה|חזרי|תחזרי)\s+לנושא\s+(.+?)\s*[.!]?$/s.exec(t);
  if (m) return { kind: 'switch', name: m[1].trim() };
  return null;
}

function findTopic(topics, name) {
  const n = norm(name);
  const names = Object.keys(topics || {});
  return names.find((k) => norm(k) === n) || names.find((k) => norm(k).includes(n) || n.includes(norm(k))) || null;
}

/** Today's message count per person, reset by Israel date. */
function nextUsage(session, today) {
  const u = session.usage && session.usage.date === today ? session.usage : { date: today, count: 0, inputTokens: 0, outputTokens: 0 };
  return { ...u, count: u.count + 1 };
}

// The thread document of a topic, with a one-time move of the history that
// older sessions kept inline.
async function loadThread(sessRef, session, topic) {
  const ref = sessRef.collection('threads').doc(threadKey(topic));
  const snap = await ref.get();
  if (snap.exists) return { ref, history: snap.data().history || [] };
  const legacy = topic === MAIN_TOPIC ? session.history : session.topics?.[topic]?.history;
  return { ref, history: Array.isArray(legacy) ? legacy : [] };
}

async function identityFor(db, msg) {
  if (msg.channel === 'app') {
    const id = await userForApp(db, { email: msg.email, name: msg.name || msg.email, role: msg.role || 'viewer' });
    return id;
  }
  return resolveSender(db, msg.from);
}

/** The one line sent when WhatsApp refused a document Golda made: asking again makes it again. */
function docNotSent(names) {
  const list = names.filter(Boolean).join(', ');
  return `⚠️ הקובץ ${list ? `"${list}" ` : ''}לא עבר בוואטסאפ. אפשר לבקש ממני שוב ואכין אותו מחדש.`;
}

/** One "open in WhatsApp" button (lib/golda-outreach.js); a refused button goes as the plain link. */
async function sendLink(msg, l) {
  try { return await wa.sendCtaUrl(msg.from, l, msg.phoneId); } catch (e) {
    console.warn('[golda] link button refused, sending the plain link:', e.message);
    return wa.sendText(msg.from, `${l.body}\n${l.url}`, msg.phoneId);
  }
}

/**
 * Deliver a reply on the message's channel. Throws when WhatsApp refuses the text.
 * Order on WhatsApp: the voice note (when asked for), the text, the "open in
 * WhatsApp" buttons of drafts, and the reply buttons last, under the text's
 * last paragraph (the "did it go out?" question), then documents.
 */
async function deliver(msg, reply, { buttons = [], list = null, files = [], links = [], voice = null } = {}) {
  if (msg.channel === 'app') return [];                    // the app reads the reply (and its files) from the inbox document
  let ids = [];
  let text = reply;
  // An Instagram graphic (lib/golda-instagram.js) comes first, as an image,
  // then its caption as a message of its own so it can be copied; her words
  // and their buttons ("also a story?") come after. A picture of a schedule or
  // a table (lib/golda-visual.js) goes the same way, with no caption. Never
  // fails the reply.
  const graphics = files.filter((f) => f && f.graphic);
  const docs = files.filter((f) => !(f && f.graphic));
  for (const g of graphics) {
    // The caption is not put under the picture as well: it would be there twice.
    const bare = { buffer: g.buffer, filename: g.filename, mimeType: g.mimeType };
    try { ids.push(...await wa.sendImage(msg.from, bare, msg.phoneId)); } catch (e) {
      console.error('[golda] image delivery failed, sending it as a file:', g.filename, e.message);
      try { ids.push(...await wa.sendDocument(msg.from, bare, msg.phoneId)); } catch (e2) { console.error('[golda] graphic delivery failed:', g.filename, e2.message); continue; }
    }
    if (g.caption) { try { ids.push(...await wa.sendText(msg.from, g.caption, msg.phoneId)); } catch (e) { console.error('[golda] caption delivery failed:', e.message); } }
  }
  // A voice answer goes first; it never fails the reply.
  if (voice && voice.buffer) {
    try { ids.push(...await wa.sendVoice(msg.from, voice, msg.phoneId)); } catch (e) {
      console.error('[golda] voice note delivery failed:', e.message);
      text = `${text}\n\n${VOICE_UNAVAILABLE}`;
    }
  }
  if (list) ids.push(...await wa.sendList(msg.from, text, list.button, list.rows, msg.phoneId));
  else if (links.length) {
    // The question rides with the buttons below the links, so the link comes before "did it go out?".
    const split = buttons.length ? wa.splitForButtons(text) : { head: text, tail: '' };
    ids.push(...await wa.sendText(msg.from, split.head, msg.phoneId));
    for (const l of links) ids.push(...(await sendLink(msg, l)));
    if (buttons.length) ids.push(...await wa.sendButtons(msg.from, split.tail, buttons, msg.phoneId));
  }
  else if (buttons.length) ids.push(...await wa.sendButtons(msg.from, text, buttons, msg.phoneId));
  else ids.push(...await wa.sendText(msg.from, text, msg.phoneId));
  // Documents go right after the text. The text is what counts: a document
  // WhatsApp refuses is logged, and the text is not sent a second time for it.
  // When one is refused, the writer is told in one line, so a text that says
  // "attached" is never left standing with nothing under it.
  const missed = [];
  for (const f of docs) {
    try { ids = [...(ids || []), ...(await wa.sendDocument(msg.from, f, msg.phoneId))]; }
    catch (e) { console.error('[golda] document delivery failed:', f.filename, e.message); missed.push(f.filename); }
  }
  if (missed.length) {
    try { ids.push(...await wa.sendText(msg.from, docNotSent(missed), msg.phoneId)); } catch (e) { console.error('[golda] missed-document notice failed:', e.message); }
  }
  return ids;
}

// A document Golda made is kept like any CRM file (files/{id} + chunks), so the
// app can open it and a delayed reply can still send it. Nothing points at it
// from a player, so the nightly cleanup removes it after a week.
const FILE_CHUNK = 600 * 1024;
async function storeOutFile(db, file, who) {
  const dataUrl = `data:${file.mimeType};base64,${file.buffer.toString('base64')}`;
  const fileId = `golda_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const parts = [];
  for (let i = 0; i < dataUrl.length; i += FILE_CHUNK) parts.push(dataUrl.slice(i, i + FILE_CHUNK));
  await Promise.all(parts.map((data, i) => db.collection('files').doc(fileId).collection('chunks').doc(String(i)).set({ data })));
  const uploadedAt = new Date().toISOString();
  await db.collection('files').doc(fileId).set({ name: file.filename, originalName: file.filename, type: file.mimeType, size: file.buffer.length,
    parts: parts.length, uploadedAt, uploadedBy: who.email || 'golda', madeBy: 'golda' });
  return { fileId, name: file.filename, type: file.mimeType, size: file.buffer.length, uploadedAt,
    ...(file.graphic ? { graphic: true, caption: String(file.caption || '') } : {}) };
}

/** A stored document back as { buffer, filename, mimeType }, for a reply sent later. */
async function loadOutFile(db, ref) {
  const meta = await db.collection('files').doc(ref.fileId).get();
  if (!meta.exists) return null;
  const n = meta.data().parts || 1;
  const chunks = await Promise.all(Array.from({ length: n }, (_, i) => db.collection('files').doc(ref.fileId).collection('chunks').doc(String(i)).get()));
  if (chunks.some((c) => !c.exists)) return null;
  const dataUrl = chunks.map((c) => c.data().data).join('');
  return { buffer: Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'), filename: ref.name, mimeType: ref.type || 'application/pdf',
    ...(ref.graphic ? { graphic: true, caption: ref.caption || '' } : {}) };
}

// A file attached to a message in the app's chat (apps/web Golda.jsx): the
// screen saves it through the ordinary files path (files/{id} + chunks), then
// sends its id with the text. Only the sender's own upload of a kind Golda can
// read is taken: a PDF, a Word document or a photo, up to the CRM limit. The
// worker shows it to the agent as `media`, exactly like a WhatsApp attachment,
// so attach_file and contract_review work the same from both doors. Nothing
// points at it from a record, so the nightly cleanup removes it after a week
// unless Golda attaches it to a player.
const APP_FILE_MAX = 15 * 1024 * 1024;   // the CRM's upload limit (apps/web lib/db.js FILE_MAX, lib/wa-agent.js FILE_MAX)
const APP_FILE_TYPES = {
  'application/pdf': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'image/gif': 'image',
  // Wave 3: a call recording uploaded in the app (none until lib/golda-recording.js names its types).
  ...Object.fromEntries(recording.AUDIO_TYPES.map((t) => [t, 'audio'])),
};
const typeOfName = (name) => (/\.pdf$/i.test(name) ? 'application/pdf' : /\.docx$/i.test(name) ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : '');

/**
 * Check a file id the app sent with a message. Returns the reference the inbox
 * keeps ({ fileId, name, type, size, kind }) or { error } with the reason.
 */
async function appAttachment(db, fileId, email) {
  const id = String(fileId || '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return { error: 'bad file id' };
  const snap = await db.collection('files').doc(id).get();
  if (!snap.exists) return { error: 'file not found' };
  const meta = snap.data() || {};
  if (String(meta.uploadedBy || '').toLowerCase() !== String(email || '').toLowerCase()) return { error: 'not your file' };
  const name = String(meta.originalName || meta.name || 'file');
  const type = String(meta.type || '').toLowerCase() || typeOfName(name);
  if (!APP_FILE_TYPES[type]) return { error: 'type not supported' };
  if (!(meta.size > 0) || meta.size > APP_FILE_MAX) return { error: 'file too large' };
  return { fileId: id, name: String(meta.name || name), originalName: name, type, size: meta.size, kind: APP_FILE_TYPES[type] };
}

/** The app message's file as the agent's `media` ({ buffer, mimeType, filename }), or null. */
async function loadAppMedia(db, msg) {
  if (!msg || msg.channel !== 'app' || !msg.fileId) return null;
  const ref = await appAttachment(db, msg.fileId, msg.email);   // checked again: the inbox row is not the place to trust
  if (ref.error) { console.warn('[golda] app file refused:', ref.error); return null; }
  const n = (await db.collection('files').doc(ref.fileId).get()).data().parts || 1;
  const chunks = await Promise.all(Array.from({ length: n }, (_, i) => db.collection('files').doc(ref.fileId).collection('chunks').doc(String(i)).get()));
  if (chunks.some((c) => !c.exists)) { console.warn('[golda] app file is incomplete:', ref.fileId); return null; }
  const dataUrl = chunks.map((c) => c.data().data).join('');
  const buffer = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  return { buffer, mimeType: ref.type, filename: ref.originalName, fileId: ref.fileId };
}

/** A voice note in, its words out; the service state is kept for the Golda screen. */
async function transcribeVoice(db, media) {
  const ref = db.collection('app_meta').doc('whatsapp');
  try {
    const out = await speech.transcribe(media.buffer, media.mimeType);
    await ref.set({ speech: { state: 'ok', at: Date.now(), message: '' } }, { merge: true }).catch(() => {});
    return { text: out.text };
  } catch (e) {
    const state = e.state || 'error';
    console.warn('[golda] transcription failed:', state, e.message);
    // Only the service's own problems change its state; one bad recording does not.
    if (!['empty', 'bad_audio', 'unsupported'].includes(state)) {
      await ref.set({ speech: { state, at: Date.now(), message: String(e.message || '').slice(0, 300) } }, { merge: true }).catch(() => {});
    }
    return { error: state };
  }
}

async function processMessage(messageId) {
  const db = getDb();
  const inboxRef = db.collection('wa_inbox').doc(String(messageId));
  const msg = (await inboxRef.get()).data();
  if (!msg) return { status: 404, body: 'unknown message' };
  if (msg.state === 'done') return { status: 200, body: 'already handled' };
  if (msg.state === 'reply_pending') return resendReply(db, inboxRef, msg);

  const identity = await identityFor(db, msg);
  if (!identity) {
    await inboxRef.update({ state: 'dropped', error: 'unknown sender', doneAt: admin.firestore.FieldValue.serverTimestamp() });
    return { status: 200, body: 'unknown sender' };
  }
  const key = sessionKey(identity);
  const sessRef = db.collection('wa_sessions').doc(key);

  // Take the per-person lock; wait while another message is being handled.
  for (let i = 0; ; i++) {
    const got = await db.runTransaction(async (tx) => {
      const s = (await tx.get(sessRef)).data() || {};
      if (s.lockUntil && s.lockUntil > Date.now() && s.lockedBy !== messageId) return false;
      tx.set(sessRef, { lockUntil: Date.now() + LOCK_MS, lockedBy: messageId }, { merge: true });
      return true;
    });
    if (got) break;
    if (i > 120) { console.warn('[golda] lock wait gave up'); break; }
    await sleep(2000);
  }
  await inboxRef.update({ state: 'processing', attempts: admin.firestore.FieldValue.increment(1), startedAt: admin.firestore.FieldValue.serverTimestamp(), sessionKey: key, email: identity.email || '' });
  if (msg.channel !== 'app') await wa.markRead(messageId, msg.phoneId, { typing: true });

  const t0 = Date.now();
  let reply = '';
  try {
    const session = (await sessRef.get()).data() || {};
    session.turn = (session.turn || 0) + 1;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
    const usage = nextUsage(session, today);
    const sender = identity.name;
    const first = sender.split(' ')[0] || sender;

    let media = null;
    if (msg.mediaId) {
      try {
        const m = await wa.downloadMedia(msg.mediaId, msg.phoneId);
        // mediaId + phoneId let a later step fetch the same file again (a YouTube upload runs in the background).
        media = { ...m, filename: msg.filename || `file_${String(messageId).slice(-6)}`, mediaId: msg.mediaId, phoneId: msg.phoneId || null };
      } catch (e) { console.error('[golda] media download failed:', e.message); }
    } else if (msg.channel === 'app' && msg.fileId) {
      try { media = await loadAppMedia(db, msg); } catch (e) { console.error('[golda] app file load failed:', e.message); }
    }
    // The file the writer attached in the app shows on their own line of the conversation.
    const sentFiles = media && msg.channel === 'app' && msg.file ? [{ fileId: msg.file.fileId, name: msg.file.name, type: msg.file.type, size: msg.file.size }] : [];
    let text = msg.text;
    let voiceFailed = null;
    // A call recording (lib/golda-recording.js) before the voice-note branch: its words reach
    // the agent as media.transcript for this turn only. Unlike a voice note, the transcript is
    // never written to the inbox row, and the audio is not kept. A player's Golda takes none.
    const rec = media && identity.role !== 'player'
      ? await recording.intake({ db, msg, media, channel: msg.channel || 'whatsapp', identity })
        .catch((e) => { console.error('[golda] recording intake failed:', e && e.message); return null; })
      : null;
    if (rec) {
      text = rec.note;
      media = { transcript: String(rec.transcript || ''), recording: rec.meta || {} };
    } else if (msg.type === 'audio' && media) {
      const heard = await transcribeVoice(db, media);
      if (heard.text) {
        text = `🎤 ${heard.text}`;
        media = null;                                       // the words are what matters, not the recording
        await inboxRef.update({ transcript: heard.text }).catch(() => {});
      } else voiceFailed = heard.error;
    }
    text = inboundText(msg, text);
    if (['audio', 'sticker', 'location', 'contacts'].includes(msg.type) && !text) text = `(sent a ${msg.type} message, which you can't read; ask them to write it as text)`;

    const topics = { ...(session.topics || {}) };
    let current = session.topic && topics[session.topic] ? session.topic : MAIN_TOPIC;
    const isPlayer = identity.role === 'player';           // a player gets the read-only Golda: no menu, no topics, no CRM tools
    const cmd = isPlayer ? null : topicCommand(text);
    let direct = null;   // a reply that needs no model call
    let list = null;
    // A tap on a button of a card Golda sent on her own (lib/golda-taps.js): the card's own feature
    // answers it, before the model and whatever the day's count is. With no card behind the message,
    // or no feature registered for it, nothing here changes anything.
    const tap = msg.channel !== 'app' && msg.contextId
      ? await taps.handleTap(db, msg, { identity, first, admin, now: Date.now() })
      : { handled: false };
    // A player who writes "די" / "stop" turns off what Golda sends him on her own (before the model, over the daily limit too).
    const stopped = !tap.handled && isPlayer && playerSends.isStopCommand(text)
      ? await playerSends.stopForPlayer(db, admin, identity).catch((e) => { console.error('[golda] stopping player messages failed:', e.message); return null; })
      : null;
    if (tap.handled) direct = tap.reply || '';
    else if (stopped?.wasOn) direct = playerSends.stopConfirmation(identity);
    else if (isPlayer && usage.count > playerGolda.DAILY_LIMIT) direct = `${first}, הגענו למכסת ההודעות להיום. נמשיך מחר 🙂`;
    else if (usage.count > DAILY_LIMIT) direct = `${first}, הגענו למכסת ההודעות היומית (${DAILY_LIMIT}). נמשיך מחר, או שלו יכול להגדיל אותה.`;
    else if (voiceFailed) direct = `${first}, ${speech.excuse(voiceFailed)}. אפשר לכתוב לי את זה במילים?`;
    else if (!isPlayer && isMenuCommand(text)) {
      direct = menuText(first);
      list = { button: 'מה לעשות?', rows: MENU_ROWS };
    }
    else if (cmd?.kind === 'main') { current = MAIN_TOPIC; direct = `חזרנו לנושא המערכת, ${first}. במה לעזור?`; }
    else if (cmd?.kind === 'switch') {
      const found = findTopic(topics, cmd.name);
      if (found) { current = found; direct = `חזרנו לנושא *${found}*. ממשיכות מאיפה שעצרנו.`; }
      else direct = `לא מצאתי נושא בשם "${cmd.name}". הנושאים שיש: ${[MAIN_TOPIC, ...Object.keys(topics)].join(', ')}.`;
    } else if (cmd?.kind === 'new') {
      current = findTopic(topics, cmd.name) || cmd.name;
      topics[current] = { purpose: cmd.purpose, createdAt: topics[current]?.createdAt || Date.now() };
    }

    const thread = await loadThread(sessRef, session, current);
    const topic = current === MAIN_TOPIC ? null : { name: current, ...topics[current], history: thread.history };
    let pendingDeletes = Array.isArray(session.pendingDeletes) ? session.pendingDeletes : (session.pendingDelete ? [session.pendingDelete] : []), changed = false, userText = text || '', agentUsage = null, outFiles = [];
    let pendingOutreach, pending, links = [], voice = null;
    if (direct !== null) reply = direct;
    else {
      // A long task gets one "still on it" line, so the writer knows it was received.
      let ack = null;
      if (msg.channel !== 'app') {
        ack = setTimeout(() => { wa.sendText(msg.from, `רגע, ${first}, אני על זה 🔎`, msg.phoneId).catch(() => {}); }, ACK_AFTER_MS);
      }
      try {
        const out = isPlayer
          ? await playerGolda.runPlayerAgent({ db, admin, identity, text, media, history: thread.history })
          : await runAgent({ db, admin, identity, text, media, session: { ...session, history: thread.history }, assistantName: ASSISTANT_NAME, topic, topics: Object.keys(topics), channel: msg.channel || 'whatsapp' });
        ({ reply, pendingDeletes, changed, userText } = out);
        agentUsage = out.usage;
        outFiles = Array.isArray(out.files) ? out.files : [];
        pendingOutreach = out.pendingOutreach;
        pending = out.pending;
        links = Array.isArray(out.links) ? out.links : [];
        voice = out.voice || null;
      } finally { if (ack) clearTimeout(ack); }
    }
    const parsed = parseButtons(reply);
    reply = parsed.text;
    const buttons = list ? list.rows.map((r) => r.title) : parsed.buttons;

    // Documents she made are stored first, so the app and a later resend can reach them.
    const fileRefs = [];
    for (const f of outFiles) {
      try { fileRefs.push(await storeOutFile(db, f, identity)); } catch (e) { console.error('[golda] storing a document failed:', e.message); }
    }

    // Record the turn before sending, so a failed send never loses the history.
    const now = Date.now();
    // A file sent from the app without words keeps an empty line: the screen shows the file itself.
    const said = sentFiles.length && !String(msg.text || '').trim() ? '' : (typeof userText === 'string' ? userText : String(userText ?? ''));
    const turn = [{ role: 'user', text: said, at: now, channel: msg.channel || 'whatsapp', ...(sentFiles.length ? { files: sentFiles } : {}) }, { role: 'assistant', text: reply, at: now + 1, id: String(messageId), ...(buttons.length ? { buttons } : {}), ...(fileRefs.length ? { files: fileRefs } : {}) }];
    const patch = {
      topic: current, turn: session.turn, pendingDeletes: pendingDeletes || [], pendingDelete: admin.firestore.FieldValue.delete(), lastAt: now, lockUntil: 0, lockedBy: null,
      email: identity.email || '', name: identity.name, phone: identity.phone || '',
      usage: { ...usage, inputTokens: usage.inputTokens + (agentUsage?.inputTokens || 0), outputTokens: usage.outputTokens + (agentUsage?.outputTokens || 0) },
      history: admin.firestore.FieldValue.delete(),
      // Drafts waiting for "did it go out?" (lib/golda-outreach.js); kept as they were when the agent did not run.
      ...(Array.isArray(pendingOutreach) ? { pendingOutreach } : {}),
    };
    for (const k of Object.keys(topics)) delete topics[k].history;
    if (Object.keys(topics).length) patch.topics = topics;
    // A handled tap and its answer are part of the conversation too, so the next message is read with them in view.
    if (direct === null || (tap.handled && reply)) await thread.ref.set({ topic: current, history: [...thread.history, ...turn].slice(-HISTORY_KEEP), updatedAt: now }, { merge: true });
    await sessRef.set(patch, { merge: true });
    // The drafts of wave 3 waiting for a yes (lib/golda-work.js), beside pendingOutreach. Written
    // whole with update(), so a draft that was saved or dropped is gone (a merge would keep it);
    // only when the agent ran and the bag changed.
    const pendingNow = pendingWrite(session.pending, pending);
    if (pendingNow) await sessRef.update({ pending: pendingNow });

    const done = { reply, buttons, menu: Boolean(list), changed, topic: current, files: fileRefs, links, voiced: Boolean(voice), doneAt: admin.firestore.FieldValue.serverTimestamp(), durationMs: Date.now() - t0,
      usage: agentUsage ? { ...agentUsage, model: MODEL } : null };
    try {
      // A tap whose feature had nothing to say is done without a message.
      const ids = tap.handled && !reply ? [] : await deliver(msg, reply, { buttons: parsed.buttons, list, files: outFiles, links, voice });
      await inboxRef.update({ ...done, ...(tap.handled ? { tapped: true } : {}), state: 'done', sentIds: (ids || []).filter(Boolean) });
    } catch (e) {
      console.error('[golda] reply delivery failed:', e.message);
      await inboxRef.update({ ...done, state: 'reply_pending', error: String(e.message || e) });
    }
    await db.collection('jobs').add({ name: 'golda', status: 'ok', startedAt: admin.firestore.Timestamp.fromMillis(t0), finishedAt: admin.firestore.Timestamp.now(), durationMs: Date.now() - t0,
      notes: [], summary: { sender: identity.email || identity.name, channel: msg.channel || 'whatsapp', changed, steps: agentUsage?.steps || 0, inputTokens: agentUsage?.inputTokens || 0, outputTokens: agentUsage?.outputTokens || 0, model: agentUsage ? MODEL : null } }).catch(() => {});
    return { status: 200, body: 'ok' };
  } catch (e) {
    console.error('[golda] agent failed:', e);
    const first = (identity.name || 'לו').split(' ')[0];
    await inboxRef.update({ state: 'error', error: String(e.message || e), doneAt: admin.firestore.FieldValue.serverTimestamp(), reply: `${first}, נתקלתי בתקלה ולא ביצעתי את הבקשה. אפשר לנסות שוב בעוד דקה.` }).catch(() => {});
    await sessRef.set({ lockUntil: 0, lockedBy: null }, { merge: true }).catch(() => {});
    if (msg.channel !== 'app') await wa.sendText(msg.from, `${first}, נתקלתי בתקלה ולא ביצעתי את הבקשה. אפשר לנסות שוב בעוד דקה.`, msg.phoneId).catch(() => {});
    return { status: 200, body: 'failed' };
  }
}

/**
 * The pending bag to write after a turn, or null when there is nothing to write:
 * the agent did not run (after is not an object) or the bag is as it was.
 */
function pendingWrite(before, after) {
  if (!after || typeof after !== 'object' || Array.isArray(after)) return null;
  const was = before && typeof before === 'object' ? before : {};
  return JSON.stringify(was) === JSON.stringify(after) ? null : after;
}

/** A reply that was computed but never delivered. */
async function resendReply(db, inboxRef, msg) {
  try {
    const files = msg.channel === 'app' ? [] : (await Promise.all((Array.isArray(msg.files) ? msg.files : []).map((r) => loadOutFile(db, r).catch(() => null)))).filter(Boolean);
    const ids = await deliver(msg, msg.reply || '', { ...(msg.menu ? { list: { button: 'מה לעשות?', rows: MENU_ROWS } } : { buttons: Array.isArray(msg.buttons) ? msg.buttons : [] }), files, links: Array.isArray(msg.links) ? msg.links : [] });
    await inboxRef.update({ state: 'done', error: admin.firestore.FieldValue.delete(), resentAt: admin.firestore.FieldValue.serverTimestamp(), sentIds: (ids || []).filter(Boolean) });
    return { status: 200, body: 'resent' };
  } catch (e) {
    await inboxRef.update({ attempts: admin.firestore.FieldValue.increment(1), error: String(e.message || e) });
    return { status: 200, body: 'resend failed' };
  }
}

/**
 * Which queued messages the cron should push again: never handed off, stuck
 * in processing past a run's budget, failed on a transient error, or with a
 * reply still to send. Pure, so it is tested.
 */
function pickRetries(rows, now = Date.now(), { maxAttempts = 3, staleMs = LOCK_MS + 60000, queuedMs = 90000 } = {}) {
  const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : typeof v === 'number' ? v : 0);
  return rows.filter((m) => {
    const attempts = m.attempts || 0;
    if (m.state === 'queued') return now - ms(m.receivedAt) > queuedMs && attempts < maxAttempts;
    if (m.state === 'processing') return now - ms(m.startedAt) > staleMs && attempts < maxAttempts;
    if (m.state === 'reply_pending') return attempts < maxAttempts + 3;
    if (m.state === 'error') return attempts < maxAttempts && /ECONN|ETIMEDOUT|fetch failed|overloaded|529|503|rate limit|timeout/i.test(String(m.error || ''));
    return false;
  });
}

module.exports = { processMessage, pendingWrite, deliver, docNotSent, storeOutFile, loadOutFile, appAttachment, loadAppMedia, APP_FILE_TYPES, APP_FILE_MAX, pickRetries, topicCommand, findTopic, nextUsage, threadKey, parseButtons, isMenuCommand, inboundText, MENU_ROWS, ASSISTANT_NAME, DAILY_LIMIT };
