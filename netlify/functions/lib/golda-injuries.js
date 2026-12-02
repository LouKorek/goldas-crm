// Injury tracking (wave 5, idea 7, package B): the injuries of the agency's
// players, logged by a person in the app or by Golda after a person's yes, and
// the hints from media and matches that are shown, never saved.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), INJURIES_READY,   (lib/golda-work.js)
//     hintsFor, hintCard, http }
//
//   hintsFor(db, { playerIds?, now })        → InjuryHint[] not dismissed, not logged, for players with no open injury
//                                              (each with player, host and state; oldest last)
//   hintCard(db, owner, now, { hour, send, job })
//                                            one card to the owner through nudge() (remember: true), from the
//                                            owner chain right after the mail-offer card; → { sent: 1, id } |
//                                            { skipped: why } | {} (hidden)
//   http(event, ctx)                         golda-feed ?kind=injuries
//                                              GET  [&playerId=]                 → { hints, canEdit }   any signed-in user
//                                              POST { id: hintId, action: 'dismiss' } needs 'edit'; audited via 'app'
//
// 1. The tools (lib/golda-work.js; none for the player's own Golda):
//      injury_list   (read)  with a player: his injuries, the state of the day, a repeat, the matches missed per
//                            injury; without: every player with an open injury (who, what, since, expected back,
//                            days late) and the repeats; hints: true adds the waiting hints, each "not confirmed".
//      injury_review (edit)  checks a draft (plan 3.3) and arms state.pending.injury; writes nothing; returns the
//                            exact record. A new injury defaults to status out, source team; with injuryId it is an
//                            update; with hintId the source comes from the hint (media / match and its sourceRef).
//      injury_save   (edit)  in a LATER message only: one audited write of players/{id}.injuries (and, for a
//                            hint, its state → logged in the same batch); one undo_last takes it back.
// 2. The hint card, in the owner's hourly chain (golda-briefing.js, right after the mail-offer card): not in
//    quiet hours, one an hour, two a day, never on top of a question he has not answered; the oldest hint not
//    proposed yet (or whose "later" week has passed) → one WhatsApp message with three buttons: log an injury /
//    not injured / later. A tap (lib/golda-taps.js 'injury_hint'): "log" hands over to the conversation (she asks
//    the type, the body part and the expected return, then injury_review); "not injured" → dismissed; "later" →
//    back in 7 days. The card and its taps never write anything on the player.
// 3. The app (http, through golda-feed ?kind=injuries): the hints for the injuries card; "not injured".
//
// Hint state: app_meta/goldaInjuries = { hints: { [hintId]: { state: 'proposed'|'dismissed'|'logged', at, by,
//   playerId, snoozeUntil?, askedAt?, injuryId? } }, cardDay, cardsToday, lastCardAt }.
// A hint 'logged' whose injury is gone again (the save was undone, the injury removed in the app) counts as
// proposed: it is listed again, but never carded again. The injury itself carries its source (sourceRef), so
// undo_last, which takes back the player's injuries, brings the hint back with it.
//
// Rules: media and matches are hints only; an injury is never written without a person's yes. Health data
// stays inside the team: no tool here is given to the player's own Golda, nothing here goes to a web search,
// a public page, the CV or the website, and the hint card goes to the owner only, never to push. No amount
// of money in an injury note. No model call.
//
// INJURIES_READY hides the package: while it is false TOOL_DEFS, READ and ACTIONS are empty, tools() gives
// none, section() adds no prompt line, hintsFor() answers [], hintCard() {} and http() 404. The merge step
// flips it. The tests switch the runtime part on with _internal.flags.on.
const crypto = require('crypto');
const {
  can, playerName, israelDate, addDays, daysBetween, mentionsAmount, stageOfPlayer,
  cleanInjury, injuriesOf, injuryState, repeatsOf, missedMatchesOf, injuryHints, hintIdOf, injuryDay,
  INJURY_TYPES, BODY_PARTS, INJURY_SIDES, INJURY_STATUSES, INJURY_SOURCES, INJURY_LIMITS, INJURY_NOTE_CHARS, INJURY_WORDS,
} = require('@goldas/domain');
const taps = require('./golda-taps.js');

const INJURIES_READY = true;
const flags = { on: INJURIES_READY };
const on = () => flags.on === true;

const DAY = 864e5;
const HOUR = 36e5;
const TTL_MS = 24 * HOUR;                  // a draft waits a day for its yes
const META = ['app_meta', 'goldaInjuries'];
const MEDIA = 'player_media';
const APP = 'https://goldas-crm.netlify.app';
const SAME_HOUR_MS = 55 * 60000;            // never two cards in the same hour
const WAIT_FOR_ANSWER_MS = 2 * HOUR;
const CARD_EXPIRES_MS = 48 * HOUR;
const SNOOZE_DAYS = 7;
const ASKED_MS = 2 * HOUR;                  // a "log" tap this recent is the one he means
const QUIET = (hour) => hour < 8 || hour >= 22;
const LOG = 0, NOT_INJURED = 1, LATER = 2;
const BUTTONS = ['לרשום פציעה', 'לא פצוע', 'אחר כך'];
const NOT_INJURED_REPLY = 'הבנתי, לא פצוע. לא אציע את זה שוב.';
const LATER_REPLY = 'אין בעיה, אחזור לזה בעוד שבוע.';
const LIST_MAX = 40;
// A record id: letters, digits, _ and -, 1-80 long. Matches "p_123-ab", rejects "../x" and "".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B1%2C80%7D%24&testString=p_123-ab%0A..%2Fx
const ID = /^[A-Za-z0-9_-]{1,80}$/;
// A hint id: "media:<key>" or "match:<playerId>:<matchId>". Matches "media:3f9a", "match:p1:m3"; rejects "x:1" and "media:../a".
// https://regex101.com/?flavor=javascript&regex=%5E(media%3A%5BA-Za-z0-9_-%5D%7B1%2C120%7D%7Cmatch%3A%5BA-Za-z0-9_-%5D%7B1%2C80%7D%3A%5BA-Za-z0-9_-%5D%7B1%2C120%7D)%24&testString=media%3A3f9a%0Amatch%3Ap1%3Am3%0Ax%3A1
const HINT_ID = /^(media:[A-Za-z0-9_-]{1,120}|match:[A-Za-z0-9_-]{1,80}:[A-Za-z0-9_-]{1,120})$/;
// A web address the writer gave as the source: http(s) only. Matches "https://club.example/news"; rejects "javascript:x".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%2F%2F%5B%5E%5Cs%5D%7B3%2C300%7D%24&testString=https%3A%2F%2Fclub.example%2Fnews%0Ajavascript%3Ax
const WEB = /^https?:\/\/[^\s]{3,300}$/;
// Money in a note: a currency sign or word, k/m after a number, a thousands separator, or an amount in words
// (as lib/golda-offers.js). Matches "€200k", "300,000", "8000 shekels"; rejects "out 3 weeks" and "grade 2 tear".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5B%E2%82%AC%24%E2%82%AA%C2%A3%5D%7C%5Cd%5Cs*(k%7Cm)%5Cb%7C%5Cb(euros%3F%7Cdollars%3F%7Cshekels%3F%7Ceur%7Cusd%7Cils%7Cnis%7Cgbp)%5Cb&testString=%E2%82%AC200k%0Aout%203%20weeks
const MONEY = [/[€$₪£]/, /\d\s*(k|m)\b/i, /\b(euros?|dollars?|shekels?|eur|usd|ils|nis|gbp)\b/i, /(יורו|דולר|שקל|ש"ח|ש״ח|يورو|دولار|شيكل)/, /\d{1,3}(?:[,.'’]\d{3})+(?!\d)/];
const hasMoney = (s) => MONEY.some((re) => re.test(String(s || ''))) || mentionsAmount(String(s || ''));

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const noJob = { note: () => {} };
const live = (x) => x && !x.deletedAt;
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const msOf = (now) => (now instanceof Date ? now.getTime() : Number(now) || Date.now());
const dayOf = (ms) => israelDate(new Date(ms));
const israelHour = (ms) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hour12: false }).format(new Date(ms)));
const shown = (day) => (day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : '');
const media = () => require('./golda-media.js')._internal;
/** The site of a page ("sport5.co.il"), as the media pass reads it. */
const hostOf = (url) => { try { return media().hostOf(url) || ''; } catch { return ''; } };
/** A line written from the web, cleaned as the media pass cleans it (no amounts). */
const webLine = (v, n) => { try { return media().webLine(v, n); } catch { return clip(v, n); } };

// ── the hint state ────────────────────────────────────────────────────────────

async function readMeta(db) {
  const s = await db.collection(META[0]).doc(META[1]).get();
  const m = s.exists ? s.data() || {} : {};
  return { ...m, hints: m.hints && typeof m.hints === 'object' ? m.hints : {} };
}

/**
 * Writes these fields of the hint state, each by its own dotted path ("hints.<id>", "cardDay"), so a hint
 * written at the same moment by a tap, the app or the nightly run is never lost to a rewrite of the whole map.
 * The first write makes the document (an update needs one), nested the same way.
 */
async function writeMeta(db, fields) {
  const ref = db.collection(META[0]).doc(META[1]);
  if ((await ref.get()).exists) { await ref.update(fields); return; }
  const nested = {};
  for (const [path, v] of Object.entries(fields)) {
    const parts = path.split('.');
    const leaf = parts.pop();
    let o = nested;
    for (const part of parts) o = o[part] = o[part] && typeof o[part] === 'object' ? o[part] : {};
    o[leaf] = v;
  }
  await ref.set(nested, { merge: true });
}

/** JSON with its keys sorted, so the same data always reads the same. */
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
/** The player's injury list as it was when a draft was shown (a hash, not the list): injury_save compares it. */
const injuriesBase = (player) => crypto.createHash('sha1').update(stable((player && player.injuries) ?? null)).digest('hex');

/** Writes one hint's state; the other hints are not touched. */
async function putHint(db, id, value) {
  await writeMeta(db, { [`hints.${id}`]: value });
}

/** The players, media rows and matches the hints are read from. */
async function sources(db, playerIds) {
  const ids = Array.isArray(playerIds) && playerIds.length ? [...new Set(playerIds.map(String).filter((x) => ID.test(x)))] : null;
  const players = ids
    ? (await Promise.all(ids.map(async (id) => { const s = await db.collection('players').doc(id).get(); return s.exists ? { id: s.id, ...s.data() } : null; }))).filter(live)
    : rows(await db.collection('players').get()).filter(live);
  const mediaRows = rows(await db.collection(MEDIA).where('kind', '==', 'injury').get())
    .filter((m) => m.kind === 'injury' && !m.hidden && (!ids || ids.includes(String(m.playerId))));
  const matches = ids
    ? (await Promise.all(ids.map((id) => db.collection('matches').where('linkedPlayers', 'array-contains', id).get().then(rows)))).flat()
    : rows(await db.collection('matches').get());
  return { players, media: mediaRows, matches: matches.filter(live) };
}

/** A hint's effective state: none (new), proposed, dismissed or logged ('logged' with no injury of it counts as proposed). */
function stateOf(hint, meta, playersById) {
  const s = meta.hints[hint.id];
  if (!s || !s.state) return { state: 'new' };
  if (s.state === 'logged') {
    const p = playersById.get(hint.playerId);
    const still = p && injuriesOf(p).some((i) => hintIdOf(hint.playerId, i) === hint.id);
    return still ? s : { ...s, state: 'proposed' };
  }
  return s;
}

/** The hints with their state, player and site; dismissed and logged ones left out; oldest first. */
async function waiting(db, { playerIds, now = Date.now() } = {}) {
  const t = msOf(now);
  const src = await sources(db, playerIds);
  const meta = await readMeta(db);
  const byId = new Map(src.players.map((p) => [p.id, p]));
  const raw = injuryHints({ players: src.players, media: src.media, matchRows: src.matches, today: dayOf(t) });
  return raw.map((h) => {
    const s = stateOf(h, meta, byId);
    const p = byId.get(h.playerId) || {};
    return { ...h, ...(h.title ? { title: webLine(h.title, 140) } : {}), host: h.url ? hostOf(h.url) : '', player: playerName(p) || h.playerId,
      state: s.state, snoozeUntil: Number(s.snoozeUntil) || null, askedAt: Number(s.askedAt) || null };
  }).filter((h) => h.state === 'new' || h.state === 'proposed').sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** hintsFor(db, { playerIds?, now }) → the waiting hints ([] while hidden). */
async function hintsFor(db, { playerIds, now = Date.now() } = {}) {
  if (!on()) return [];
  return waiting(db, { playerIds, now });
}

// ── the card ──────────────────────────────────────────────────────────────────

/** buildHintCard(hint) → { text, buttons, preview }: Hebrew, short, "not confirmed", no advice. */
function buildHintCard(h) {
  const who = clip(h.player, 60) || 'אחד השחקנים';
  const lines = h.kind === 'media'
    ? ['*דיווח על פציעה?* 🩹', `לפי ${h.host || 'כתבה'}, ${who} נפצע/ה:`, h.title ? `"${clip(h.title, 140)}"` : '', h.url || '', shown(h.date)]
    : ['*אולי פציעה?* 🩹', `${who} לא שיחק/ה בשלושת המשחקים האחרונים (האחרון ב-${shown(h.date)}).`];
  const text = [...lines, '', 'זה לא מאושר. לרשום פציעה? אני לא רושמת כלום בלי אישור שלך.']
    .filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== '')).join('\n');
  const preview = clip(h.kind === 'media' ? `דיווח על פציעה: ${who} · ${h.host || ''}` : `אולי פציעה: ${who} · 3 משחקים בלי דקות`, 160);
  return { text, buttons: [...BUTTONS], preview };
}

/**
 * hintCard(db, owner, now, { hour, send, job }) → { sent: 1, id } | { skipped: why } | { failed: true } (the send failed) | {} (hidden)
 * One card in the owner's hourly chain (golda-briefing.js, right after the mail-offer card).
 */
async function hintCard(db, owner, now = new Date(), { hour, send = null, job = noJob } = {}) {
  if (!on()) return {};
  const t = msOf(now);
  const h = Number.isFinite(hour) ? hour : israelHour(t);
  if (QUIET(h)) return { skipped: 'quiet hours' };
  const meta = await readMeta(db);
  const today = dayOf(t);
  const cardsToday = meta.cardDay === today ? Number(meta.cardsToday) || 0 : 0;
  if (cardsToday >= INJURY_LIMITS.cardsPerDay) return { skipped: 'enough for today' };
  if (t - (Number(meta.lastCardAt) || 0) < SAME_HOUR_MS) return { skipped: 'one an hour' };
  // Never proposed, or proposed and its "later" week has passed; the oldest first.
  const due = (await waiting(db, { now: t }))
    .filter((x) => (x.state === 'new' && !meta.hints[x.id]) || (x.state === 'proposed' && x.snoozeUntil && x.snoozeUntil <= t && meta.hints[x.id] && meta.hints[x.id].state === 'proposed'));
  if (!due.length) return { skipped: 'nothing to propose' };

  const { chatOf, nudge } = require('./golda-nudge.js');
  const { awaitsAnswer } = require('./golda-effort.js');
  const { threadRef } = await chatOf(db, owner);
  const thread = await threadRef.get();
  const history = thread.exists && Array.isArray(thread.data().history) ? thread.data().history : [];
  const last = history[history.length - 1];
  if (last && t - (Number(last.at) || 0) < WAIT_FOR_ANSWER_MS && awaitsAnswer(history)) return { skipped: 'waiting for an answer' };

  // A record that cannot be made into a card is skipped (noted by its kind only), never the end of the chain.
  let x = null;
  let card = null;
  for (const h of due) {
    try { card = buildHintCard(h); x = h; break; } catch (e) { job.note(`injury hint skipped (${(e && e.name) || 'error'})`); }
  }
  if (!x) return { skipped: 'nothing to propose' };
  // The state first, then the card: a send that went out is never sent again because a write after it failed,
  // and the day's count holds even then. A send that fails leaves the hint for a later day (snoozeUntil).
  await writeMeta(db, {
    [`hints.${x.id}`]: { state: 'proposed', at: t, by: 'golda', playerId: x.playerId, snoozeUntil: null },
    cardDay: today, cardsToday: cardsToday + 1, lastCardAt: t,
  });
  try {
    await nudge(db, owner, { body: card.text, buttons: card.buttons, kind: 'injury-hint', remember: true, expiresAt: t + CARD_EXPIRES_MS, ref: { type: 'injury_hint', id: x.id }, preview: card.preview }, { now: t, send, job });
  } catch (e) {
    // Job notes hold kinds only: never the error's text, which could carry the number or a name.
    job.note(`injury hint card failed (${(e && (e.status || e.code || e.name)) || 'error'})`);
    await writeMeta(db, { [`hints.${x.id}.snoozeUntil`]: t + DAY }).catch(() => {});
    return { failed: true };
  }
  // Job notes hold counts only: no name, no title, no address.
  job.note(`injury hint card → the owner (${cardsToday + 1} of ${INJURY_LIMITS.cardsPerDay} today)`);
  return { sent: 1, id: x.id };
}

/**
 * The record of a change to the hint state in the audit log, for the person who made it. It has no
 * `before`: undo_last never reaches app_meta (lib/wa-agent.js), and a hint follows its injury anyway.
 */
async function hintAudit(db, { admin, by, name, via, summary, id, after, extra = {} }) {
  const FieldValue = (admin || require('./firestore.js').admin).firestore.FieldValue;
  await db.collection('audit').add({
    action: 'update', collection: META[0], docId: META[1], after: { [`hints.${id}`]: after }, fields: [`hints.${id}`], name: '', summary,
    by, byName: name || '', via, at: FieldValue.serverTimestamp(), undone: false, ...extra,
  });
}

/**
 * A tap on a hint card. "Not injured" and "later" are answered here with one line and no model call;
 * "log" marks the hint as the one he asked about and hands the message to the conversation, which
 * reads it with injury_list hints=true. Nothing is written on the player.
 */
async function onHintTap({ db, ref, button, ctx = {} }) {
  const id = ref && String(ref.id || '');
  if (!id || !HINT_ID.test(id)) return { handled: false };
  const meta = await readMeta(db);
  const was = meta.hints[id];
  if (!was) return { handled: false };
  const t = msOf(ctx.now || Date.now());
  const identity = ctx.identity || {};
  const by = String(identity.email || '').toLowerCase() || 'owner';
  if (button === LOG) {
    await putHint(db, id, { ...was, askedAt: t });
    return { handled: false };
  }
  if (button !== NOT_INJURED && button !== LATER) return { handled: false };
  const after = button === NOT_INJURED
    ? { ...was, state: 'dismissed', at: t, by, snoozeUntil: null }
    : { ...was, state: 'proposed', snoozeUntil: t + SNOOZE_DAYS * DAY };
  await putHint(db, id, after);
  await hintAudit(db, { admin: ctx.admin, by, name: `${identity.name || 'לו'} (גולדה)`, via: 'golda', id, after,
    summary: button === NOT_INJURED ? 'Injury hint: not injured (tap)' : 'Injury hint: later (tap)',
    extra: { channel: 'whatsapp', actor: 'golda', onBehalfOf: by, sender: identity.name || '' } });
  return { handled: true, reply: button === NOT_INJURED ? NOT_INJURED_REPLY : LATER_REPLY };
}
taps.onTap('injury_hint', onHintTap);

// ── the conversation's tools ──────────────────────────────────────────────────

const DRAFT_SCHEMA = { type: 'object', description: 'One injury, as the writer told it. Type and body part from the lists; anything unclear is "other" with the writer\'s words in the note.', properties: {
  playerId: { type: 'string', description: 'The player (id from search or injury_list, or his name).' },
  injuryId: { type: 'string', description: 'An injury he already has (from injury_list): the draft then updates it, for example status "returned".' },
  type: { type: 'string', enum: [...INJURY_TYPES] },
  bodyPart: { type: 'string', enum: [...BODY_PARTS] },
  side: { type: 'string', enum: [...INJURY_SIDES, ''], description: 'Only when the writer says it; "" clears it.' },
  date: { type: 'string', description: 'YYYY-MM-DD, the day it happened (not in the future). "Yesterday" is yesterday\'s date.' },
  expectedReturn: { type: 'string', description: 'YYYY-MM-DD, only from what the writer or the club said ("out six weeks" → date + 42 days); never your own estimate. "" clears it.' },
  status: { type: 'string', enum: [...INJURY_STATUSES], description: 'out (default for a new injury), rehab, doubt, returned.' },
  returnedAt: { type: 'string', description: 'YYYY-MM-DD, with status returned (default today).' },
  source: { type: 'string', enum: [...INJURY_SOURCES], description: 'Who said it: team (default), player, club, other. media / match come only from a hint.' },
  sourceUrl: { type: 'string', description: 'A link the writer gave for it (http/https), when there is one.' },
  note: { type: 'string', description: `At most ${INJURY_NOTE_CHARS} characters, in the writer's words. No amounts of money, no diagnosis of your own.` },
  hintId: { type: 'string', description: 'The hint this injury is logged from (injury_list hints=true), when he confirmed one.' },
} };

const DEFS = [
  { name: 'injury_list', description: 'The injuries of the agency\'s players (team only). With playerId: all his injuries (newest first) with the matches missed during each, whether one is open and past its expected return, how long he is out, and a repeat (same body part twice, or three injuries, in a year). Without: every player with an open injury (what, since, expected back, days late) and every repeat. hints=true adds the hints from media and matches that wait for a decision: each is NOT confirmed, never a fact. Read-only.',
    input_schema: { type: 'object', additionalProperties: false, properties: {
      playerId: { type: 'string', description: 'The player: id from search, or his name.' },
      open: { type: 'boolean', description: 'Without a player: false lists every injury of the last year, not only the open ones.' },
      hints: { type: 'boolean', description: 'true: also the waiting hints from media and matches.' },
    } } },
  { name: 'injury_review', description: 'Checks an injury draft (a new injury, or an update of one with injuryId) and arms it for a yes; writes nothing. Without a draft it returns the draft that is waiting. Returns the exact record injury_save would write and what was assumed. The yes must come in a LATER message, then injury_save.',
    input_schema: { type: 'object', additionalProperties: false, properties: { draft: DRAFT_SCHEMA } } },
  { name: 'injury_save', description: 'After the writer said yes in a LATER message to the injury injury_review showed: writes it on the player (and marks its hint logged), as one change that one undo_last takes back. cancel=true drops the draft without writing. Refused for a draft armed in this same message.',
    input_schema: { type: 'object', additionalProperties: false, properties: { cancel: { type: 'boolean' } } } },
];
const TOOL_DEFS = INJURIES_READY ? DEFS : [];
const READ_ON = ['injury_list'];
const ACTIONS_ON = { injury_review: 'edit', injury_save: 'edit' };
const READ = INJURIES_READY ? READ_ON : [];
const ACTIONS = INJURIES_READY ? ACTIONS_ON : {};

/** An injury as the conversation sees it (labels in English; the model says them in the writer's language). */
const view = (i, extra = {}) => ({
  injuryId: i.id, type: i.type, bodyPart: i.bodyPart, ...(i.side ? { side: i.side } : {}), date: i.date, ...(i.expectedReturn ? { expectedReturn: i.expectedReturn } : {}),
  status: i.status, ...(i.returnedAt ? { returnedAt: i.returnedAt } : {}), source: i.source, ...(i.sourceRef && i.sourceRef.url ? { link: i.sourceRef.url } : {}),
  ...(i.note ? { note: i.note } : {}), ...extra,
});
const hintView = (h) => ({ hintId: h.id, playerId: h.playerId, player: h.player, kind: h.kind, date: h.date, notConfirmed: true,
  ...(h.kind === 'media' ? { says: h.title || '', site: h.host || '', link: h.url || '' } : { says: 'no minutes in his last three matches', matchIds: h.matchIds || [] }),
  ...(h.askedAt ? { asked: true } : {}) });

/** The tool implementations ({} while hidden). */
function tools(ctx) {
  if (!on()) return {};
  const { db, admin, identity = {}, role, state, turnId } = ctx;
  const FieldValue = admin && admin.firestore && admin.firestore.FieldValue;
  const stampNow = () => (FieldValue && FieldValue.serverTimestamp ? FieldValue.serverTimestamp() : new Date().toISOString());
  const me = String(identity.email || '').toLowerCase();
  const byName = `${identity.name || 'לו'} (גולדה)`;
  const nowMs = () => (ctx.now ? msOf(typeof ctx.now === 'function' ? ctx.now() : ctx.now) : Date.now());
  const today = () => dayOf(nowMs());
  if (!state.pending) state.pending = {};
  const reader = () => {
    if (identity.role === 'player' || role === 'player' || !can(role, 'read')) throw new Error('injuries are for the agency team only');
  };
  const editor = () => {
    reader();
    if (!can(role, 'edit')) throw new Error(`${identity.name || 'the writer'} is a ${role || 'guest'} and may not change injuries; an admin or a manager can`);
  };
  const findPlayer = (said) => media().findPlayer(db, said);

  /** The pending injury draft, or null; an expired one is deleted. */
  function pendingInjury() {
    const p = state.pending.injury;
    if (!p) return null;
    if (!(nowMs() - (Number(p.at) || 0) < TTL_MS)) { delete state.pending.injury; return { expired: true }; }
    return p;
  }

  async function injuryList({ playerId, open = true, hints = false } = {}) {
    reader();
    const day = today();
    const allHints = hints === true ? await waiting(db, { now: nowMs() }) : null;
    if (playerId) {
      const found = await findPlayer(playerId);
      if (!found.player) return { ok: false, code: found.code, ...(found.candidates ? { candidates: found.candidates, note: 'Ask which one he means.' } : {}) };
      const p = found.player;
      const matches = rows(await db.collection('matches').where('linkedPlayers', 'array-contains', p.id).get()).filter(live);
      const list = injuriesOf(p);
      const st = injuryState(p, day);
      const rep = repeatsOf(p, day);
      return {
        ok: true, player: playerName(p), playerId: p.id, count: list.length,
        injuries: list.map((i) => view(i, {
          matchesMissed: missedMatchesOf(p, i, matches, day),
          ...(i.status !== 'returned' ? { daysOut: Math.max(0, daysBetween(i.date, day)) } : {}),
          ...(st.lateReturn.some((x) => x.id === i.id) ? { daysLate: daysBetween(i.expectedReturn, day) } : {}),
        })),
        now: { open: st.open.length, pastExpectedReturn: st.lateReturn.map((i) => i.id), daysOut: st.daysOut },
        repeat: rep ? { ...(rep.part ? { bodyPart: rep.part } : {}), count: rep.count, injuryIds: rep.injuries.map((i) => i.id), withinDays: INJURY_LIMITS.repeatDays } : null,
        ...(allHints ? { hints: allHints.filter((h) => h.playerId === p.id).map(hintView) } : {}),
        link: `${APP}/players/${p.id}`,
        note: list.length ? 'Say his injuries plainly: what, since when, expected back, and whether it is past that date. Never a medical opinion or a return date of your own.' : 'No injury is logged for him. Say so in one line.',
      };
    }
    const players = rows(await db.collection('players').get()).filter(live).filter((p) => ['represented', 'in_process'].includes(stageOfPlayer(p)));
    const out = players.flatMap((p) => {
      const st = injuryState(p, day);
      const list = open === false ? injuriesOf(p).filter((i) => daysBetween(i.date, day) <= INJURY_LIMITS.repeatDays) : st.open;
      if (!list.length) return [];
      return [{ playerId: p.id, player: playerName(p), injuries: list.map((i) => view(i, {
        ...(i.status !== 'returned' ? { daysOut: Math.max(0, daysBetween(i.date, day)) } : {}),
        ...(st.lateReturn.some((x) => x.id === i.id) ? { daysLate: daysBetween(i.expectedReturn, day) } : {}),
      })) }];
    }).sort((a, b) => a.player.localeCompare(b.player)).slice(0, LIST_MAX);
    const repeats = players.flatMap((p) => { const r = repeatsOf(p, day); return r ? [{ playerId: p.id, player: playerName(p), ...(r.part ? { bodyPart: r.part } : {}), count: r.count }] : []; });
    return {
      ok: true, count: out.length, players: out, repeats,
      ...(allHints ? { hints: allHints.map(hintView) } : {}),
      note: out.length ? 'Name each player with what, since when, expected back; say which are past the expected date (daysLate).' : 'Nobody is marked injured. Say so in one line.',
      ...(allHints && allHints.length ? { hintNote: 'Each hint is a report from media, or matches without minutes: NOT confirmed. Say it as "the media says… (site, link), not confirmed" and ask whether to log it; never log it without his yes.' } : {}),
    };
  }

  /**
   * Checks a draft against the player, the lists and the rules → { problems, assumed, record, player, mode, before, changes }.
   * Nothing is armed while there are problems.
   */
  async function check(raw) {
    const problems = [];
    const assumed = [];
    const d = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const found = await findPlayer(d.playerId);
    if (!found.player) return { problems: [d.playerId ? `${clip(d.playerId, 60)} is not one player in the CRM (${found.code}${found.candidates ? `: ${found.candidates.map((c) => `${c.name} ${c.playerId}`).join(', ')}` : ''})` : 'playerId is required'], assumed };
    const p = found.player;
    const day = today();
    const existing = injuriesOf(p);
    const base = d.injuryId ? existing.find((i) => i.id === String(d.injuryId)) : null;
    if (d.injuryId && !base) problems.push(`injuryId ${clip(d.injuryId, 40)} is not an injury of ${playerName(p)} (injury_list for his injuries)`);
    const mode = base ? 'update' : 'add';
    if (mode === 'add' && Array.isArray(p.injuries) && p.injuries.length >= INJURY_LIMITS.perPlayer) problems.push(`he has ${INJURY_LIMITS.perPlayer} injuries logged, the most a player keeps; an old one must be removed in the app first`);

    const pick = (k, list) => {
      if (d[k] === undefined || d[k] === null) return undefined;
      if (!list.includes(d[k])) { problems.push(`${k} must be one of: ${list.join(', ')}`); return undefined; }
      return d[k];
    };
    const type = pick('type', INJURY_TYPES);
    const bodyPart = pick('bodyPart', BODY_PARTS);
    const status = pick('status', INJURY_STATUSES);
    const source = pick('source', INJURY_SOURCES);
    const side = d.side === '' ? '' : pick('side', INJURY_SIDES);
    if (mode === 'add' && !type && d.type === undefined) problems.push(`type is required: one of ${INJURY_TYPES.join(', ')} ("other" when unclear, with the writer's words in the note)`);
    if (mode === 'add' && !bodyPart && d.bodyPart === undefined) problems.push(`bodyPart is required: one of ${BODY_PARTS.join(', ')} ("other" when unclear)`);
    if (source === 'media' || source === 'match') { if (!d.hintId) problems.push('source media / match comes only from a hint (pass its hintId)'); }

    const dayField = (k) => {
      if (d[k] === undefined || d[k] === null) return undefined;
      if (d[k] === '') return '';
      const v = injuryDay(d[k]);
      if (!v) problems.push(`${k} must be a date YYYY-MM-DD`);
      return v || undefined;
    };
    const date = dayField('date');
    const expectedReturn = dayField('expectedReturn');
    const returnedAt = dayField('returnedAt');
    if (date === '') problems.push('date cannot be cleared');

    // The record as it would be.
    const rec = base ? { ...base } : { id: '', type: type || 'other', bodyPart: bodyPart || 'other', date: '', status: 'out', source: 'team', note: '' };
    if (type) rec.type = type;
    if (bodyPart) rec.bodyPart = bodyPart;
    if (side === '') delete rec.side; else if (side) rec.side = side;
    if (date) rec.date = date;
    if (!rec.date) { rec.date = day; assumed.push('date: today'); }
    if (expectedReturn === '') delete rec.expectedReturn; else if (expectedReturn) rec.expectedReturn = expectedReturn;
    if (status) rec.status = status;
    else if (returnedAt) rec.status = 'returned';
    if (source) rec.source = source;
    if (rec.status === 'returned') {
      if (returnedAt) rec.returnedAt = returnedAt;
      if (!rec.returnedAt) { rec.returnedAt = day; assumed.push('returnedAt: today'); }
    } else {
      if (returnedAt) problems.push('returnedAt goes with status returned');
      delete rec.returnedAt;
    }
    if (d.note !== undefined && d.note !== null) {
      const note = String(d.note).replace(/\s+/g, ' ').trim();
      if (note.length > INJURY_NOTE_CHARS) problems.push(`note is over ${INJURY_NOTE_CHARS} characters`);
      if (hasMoney(note)) problems.push('no amounts of money in an injury note');
      rec.note = note.slice(0, INJURY_NOTE_CHARS);
    }
    if (d.sourceUrl !== undefined && d.sourceUrl !== '') {
      if (!WEB.test(String(d.sourceUrl))) problems.push('sourceUrl must be a web address (http or https)');
      else rec.sourceRef = { ...(rec.sourceRef || {}), url: String(d.sourceUrl) };
    }

    // From a hint: the source and its reference come from the hint itself.
    let hint = null;
    if (d.hintId) {
      const id = String(d.hintId);
      hint = HINT_ID.test(id) ? (await waiting(db, { playerIds: [p.id], now: nowMs() })).find((h) => h.id === id) : null;
      if (!hint) problems.push(`hintId ${clip(id, 60)} is not a hint waiting for ${playerName(p)} (injury_list hints=true)`);
      else if (mode === 'update') problems.push('a hint starts a new injury: leave injuryId out');
      else {
        rec.source = hint.kind;
        rec.sourceRef = hint.kind === 'media' ? { mediaId: hint.mediaId, ...(hint.url ? { url: hint.url } : {}) } : { matchId: (hint.matchIds || [])[0] };
      }
    }

    if (rec.date > day) problems.push('date is in the future: an injury is logged once it happened');
    if (rec.expectedReturn && rec.expectedReturn < rec.date) problems.push('expectedReturn is before the injury\'s date');
    if (rec.returnedAt && (rec.returnedAt < rec.date || rec.returnedAt > day)) problems.push('returnedAt must be between the injury\'s date and today');
    if (mode === 'add' && existing.some((i) => i.bodyPart === rec.bodyPart && i.date === rec.date)) {
      const same = existing.find((i) => i.bodyPart === rec.bodyPart && i.date === rec.date);
      problems.push(`an injury of the ${rec.bodyPart} on ${rec.date} is already logged (injuryId ${same.id}): pass that injuryId to update it`);
    }
    const FIELDS = ['type', 'bodyPart', 'side', 'date', 'expectedReturn', 'status', 'returnedAt', 'source', 'sourceRef', 'note'];
    const changes = base ? Object.fromEntries(FIELDS.filter((k) => JSON.stringify(base[k] ?? null) !== JSON.stringify(rec[k] ?? null)).map((k) => [k, { from: base[k] ?? null, to: rec[k] ?? null }])) : null;
    if (base && !Object.keys(changes).length) problems.push('nothing changes in that injury');
    return { problems, assumed, record: rec, player: p, mode, changes, hintId: hint ? hint.id : null };
  }

  /** The draft as it is armed: the writer's fields only, so the save checks them again against the CRM of then. */
  const INPUT = ['playerId', 'injuryId', 'type', 'bodyPart', 'side', 'date', 'expectedReturn', 'status', 'returnedAt', 'source', 'sourceUrl', 'note', 'hintId'];
  const inputOf = (d, playerId) => ({ ...Object.fromEntries(INPUT.filter((k) => d[k] !== undefined && d[k] !== null).map((k) => [k, d[k]])), playerId });

  const writesOf = (r) => ({
    player: playerName(r.player), playerId: r.player.id, mode: r.mode,
    injury: view(r.record), ...(r.changes ? { changes: r.changes } : {}),
    ...(r.hintId ? { hint: `${r.hintId} → logged` } : {}),
  });

  async function injuryReview({ draft } = {}) {
    editor();
    if (!draft) {
      const p = pendingInjury();
      if (!p) return { none: true };
      if (p.expired) return { none: true, expired: true, instruction: 'The injury draft waited more than 24 hours and was dropped; nothing was written.' };
      const r = await check(p.draft.input);
      return { pending: true, armedThisMessage: p.armedInTurn === turnId, ...(r.problems.length ? { problems: r.problems } : { writes: writesOf(r) }) };
    }
    const r = await check(draft);
    if (r.problems.length) {
      return { ok: false, problems: r.problems, instruction: 'Nothing is armed. Fix these (ask the writer what is missing) and call injury_review again with the whole draft.' };
    }
    state.pending.injury = { draft: { input: inputOf(draft, r.player.id), mode: r.mode, playerId: r.player.id }, armedInTurn: turnId, at: nowMs(), base: injuriesBase(r.player) };
    return {
      ok: true, armed: true, writes: writesOf(r), assumed: r.assumed,
      instruction: [
        'Nothing is written yet. Show the writer exactly this record (what, body part and side, since when, expected back, status, source, note) and ask whether to save it, with a buttons line of two labels in his language (yes, save | no).',
        r.assumed.length ? `Say what was assumed: ${r.assumed.join(', ')}.` : '',
        r.hintId ? 'It comes from a hint (media or matches): it was not confirmed until he says so now.' : '',
        'Only after his yes in a LATER message: injury_save. A change → injury_review again with the whole corrected draft. "No" → injury_save cancel=true.',
      ].filter(Boolean).join(' '),
    };
  }

  async function injurySave({ cancel = false } = {}) {
    editor();
    const p = pendingInjury();
    if (!p) throw new Error('no injury draft is waiting');
    if (p.expired) throw new Error('the injury draft waited more than 24 hours and was dropped; nothing was written');
    if (p.armedInTurn === turnId) throw new Error('the injury draft was made in this same message: show it and save it only after the writer says yes in a later message');
    if (cancel === true) { delete state.pending.injury; return { saved: false, dropped: true }; }
    // The player may have changed since the draft was shown: check it again.
    const r = await check(p.draft.input);
    if (r.problems.length) throw new Error(`the draft no longer fits: ${r.problems.join('; ')}. Nothing was written; show it again with injury_review.`);
    // As devplan_save: the player's injuries changed by someone else since the draft was shown (an edit in
    // the app that still lets the draft fit) drop the draft, so his yes never covers a list he did not see.
    if (p.base && p.base !== injuriesBase(r.player)) {
      delete state.pending.injury;
      throw new Error('the player\'s injuries were changed by someone else since the draft was shown. Nothing was written; read them again with injury_list and show a new draft with injury_review.');
    }
    const t = nowMs();
    const iso = new Date(t).toISOString();
    const batch = `injury_${turnId}`;
    const player = r.player;
    const id = r.mode === 'update' ? r.record.id : `inj_${t.toString(36)}${crypto.randomBytes(3).toString('hex')}`;
    const record = cleanInjury({ ...r.record, id, createdAt: r.mode === 'update' ? r.record.createdAt : iso, createdBy: r.mode === 'update' ? r.record.createdBy : me, updatedAt: iso, updatedBy: me });
    const was = Array.isArray(player.injuries) ? player.injuries : null;
    const kept = (was || []).filter((x) => !(x && x.id === id));
    const next = [record, ...kept].sort((a, b) => String((cleanInjury(b) || {}).date || '').localeCompare(String((cleanInjury(a) || {}).date || '')));
    const s = stampNow();
    await db.collection('players').doc(player.id).update({ injuries: next, updatedAt: s, lastEditedAt: s, lastEditedBy: me, lastEditedByName: byName });
    await ctx.audit({ action: 'update', collection: 'players', docId: player.id, before: { injuries: was }, after: { injuries: next } }, batch);
    if (r.hintId) {
      const meta = await readMeta(db);
      const after = { ...(meta.hints[r.hintId] || {}), state: 'logged', at: t, by: me, playerId: player.id, injuryId: id, snoozeUntil: null };
      await putHint(db, r.hintId, after);
      // Recorded for the history, without a before: undo_last takes back the injury, and the hint follows it.
      await ctx.audit({ action: 'update', collection: META[0], docId: META[1], after: { [`hints.${r.hintId}`]: after } }, batch);
    }
    delete state.pending.injury;
    state.changed = true;
    return { saved: true, mode: r.mode, playerId: player.id, injuryId: id, batch, link: `${APP}/players/${player.id}`,
      instruction: 'Say in one line what was saved. "Undo"/"בטלי" takes it back with undo_last.' };
  }

  return { injury_list: injuryList, injury_review: injuryReview, injury_save: injurySave };
}

/** The prompt lines of this package ('' while hidden, and for a player). */
function section(role, channel = 'whatsapp', { ready = on() } = {}) {
  if (!ready || role === 'player' || !can(role, 'read')) return '';
  const lines = [
    '- Injuries (team only): "who is injured?" / "מי פצוע?" → injury_list; a player\'s record → injury_list with playerId (it gives the matches missed, a late return and a repeat). Log an injury only when the writer says so: injury_review with the draft (type and body part from the lists; anything unclear is "other" with his words in the note; the date it happened; the expected return only as the writer or the club said it), show the exact record, and injury_save only after his yes in a LATER message. "He is back" → injury_review with injuryId and status returned.',
    '- A media report or matches without minutes are a HINT, never a fact and never a write: say "the media says… (site, link), not confirmed" and ask whether to log it; with his yes, injury_review with its hintId. You never give medical advice, a diagnosis or a return estimate of your own. Injuries never go outside the team: not to the player, a club, a web search, the website or a document for outside.',
  ];
  if (!can(role, 'edit')) lines.push('- This writer may read injuries but not change them: say an admin or a manager can.');
  return lines.join('\n');
}

// ── the app (golda-feed ?kind=injuries) ───────────────────────────────────────

const appHint = (h) => ({ id: h.id, playerId: h.playerId, player: h.player, kind: h.kind, date: h.date, title: h.title || '', host: h.host || '', url: h.url || '',
  matchIds: h.matchIds || [], state: h.state });

/**
 * GET  [?playerId=<id>]          → { hints, canEdit }   any signed-in member of the team (not a player)
 * POST { id, action: 'dismiss' } → { hint: { id, state } }   needs 'edit'; audited via 'app'
 * ctx.db / ctx.admin / ctx.now replace the database, firebase-admin and the clock (tests).
 */
async function http(event = {}, ctx = {}) {
  if (!on()) return json(404, { error: 'not found' });
  const user = (ctx.auth && ctx.auth.user) || null;
  if (!user || user.role === 'player' || !can(user.role, 'read')) return json(403, { error: 'Forbidden' });
  const db = ctx.db || require('./firestore.js').getDb();
  const editor = can(user.role, 'edit');
  const now = ctx.now || Date.now();
  if (event.httpMethod === 'GET') {
    const playerId = String((event.queryStringParameters || {}).playerId || '');
    if (playerId && !ID.test(playerId)) return json(400, { error: 'bad request' });
    const list = await waiting(db, { playerIds: playerId ? [playerId] : undefined, now });
    return json(200, { hints: list.reverse().map(appHint), canEdit: editor });
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });
  let body;
  try { body = JSON.parse(event.body || '{}') || {}; } catch { return json(400, { error: 'bad request' }); }
  if (!HINT_ID.test(String(body.id || '')) || body.action !== 'dismiss') return json(400, { error: 'bad request' });
  if (!editor) return json(403, { error: 'Forbidden' });
  const hint = (await waiting(db, { now })).find((h) => h.id === body.id);
  if (!hint) return json(404, { error: 'not found' });
  const t = msOf(now);
  const by = String(user.email || '').toLowerCase();
  const meta = await readMeta(db);
  const after = { ...(meta.hints[hint.id] || {}), state: 'dismissed', at: t, by, playerId: hint.playerId, snoozeUntil: null };
  await putHint(db, hint.id, after);
  await hintAudit(db, { admin: ctx.admin, by: user.email || '', name: user.name || '', via: 'app', id: hint.id, after, summary: 'Injury hint: not injured' });
  return json(200, { hint: { id: hint.id, state: 'dismissed' } });
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, INJURIES_READY, hintsFor, hintCard, http,
  _internal: { flags, DEFS, READ_ON, ACTIONS_ON, buildHintCard, onHintTap, waiting, putHint, BUTTONS, META, TTL_MS, HINT_ID, hasMoney } };
