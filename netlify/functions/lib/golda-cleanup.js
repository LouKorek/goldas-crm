// The weekly data cleanup: Golda looks over the CRM for records that disagree
// with themselves or with each other, and asks the owner about them one at a
// time, as a WhatsApp card with buttons.
//
//   scanCleanup(data, today)                 pure: the findings in the data
//   runCleanupScan(db, now, { hour, job })   once a week, at night: saves them in golda_cleanup
//   offerCleanup(db, owner, now, { hour })   at most one card a day, five a week, to the owner only
//   onCleanupTap(...)                        what a tap on a card does (lib/golda-taps.js)
//
// What it checks (each on live records only, from the fields the CRM really has):
//   noClub         a represented player "Under Contract"/"Loan" with no club → fix: mark Free
//   contractEnded  a represented player still "Under Contract"/"Loan" after contractEnd → fix: mark Free
//   freeWithClub   a player marked Free who still has a currentClub → fix: clear the club
//   reqExpired     an open club requirement past its validUntil → fix: status closed
//   matchOrphan    a match linked to a player that no longer exists → fix: unlink him
//                  (report only when no linked player would be left)
//   dupContact     two contacts with the same name and the same phone or e-mail
//                  → fix: mark the newer one duplicateOf the older (a link; nothing is merged or deleted)
//   dupPlayer      two represented players with the same name and date of birth → report only
//   dobFuture      a date of birth in the future → report only
//   contractOrder  a contract that starts after it ends → report only
//   reprEnded      a represented player whose representation agreement has ended → report only
//   dealOrphan     an open deal whose player no longer exists → report only
//
// A fix is applied only when the owner taps "לתקן", and only after the finding
// is checked again against the data as it is at that moment. It goes through
// Golda's own update tool (lib/wa-agent.js createTools), so it is audited like
// any change of hers and "בטל" in the next message takes it back. Nothing is
// ever deleted. "להשאיר" keeps the record as it is and the finding is not raised
// again unless its data changes; "לא שוב" stops that kind of check for good
// (app_meta/goldaCleanup.mutedKinds).
//
// The cards go out like the radar's (lib/golda-radar.js): through the outbox,
// so the WhatsApp 24-hour window is respected; in the day only; never on top
// of a question of hers he has not answered.
const crypto = require('crypto');
const { israelDate, addDays, isClosedStage } = require('@goldas/domain');
const { OWNER_EMAIL } = require('./firestore.js');
const { awaitsAnswer } = require('./golda-effort.js');
const taps = require('./golda-taps.js');
const { nudge, chatOf } = require('./golda-nudge.js');

const COLLECTION = 'golda_cleanup';
const META = ['app_meta', 'goldaCleanup'];
const PER_WEEK = 5;
const PER_DAY = 1;
const SCAN_HOURS = [2, 6];          // Israel time, at night
const WAIT_FOR_ANSWER_MS = 2 * 3600000;
const CARD_EXPIRES_MS = 7 * 86400000;
const QUIET = (hour) => hour < 8 || hour >= 22;
const FIX = 'לתקן', KEEP = 'להשאיר', MUTE = 'לא שוב';
const KINDS = ['contractEnded', 'noClub', 'freeWithClub', 'reqExpired', 'matchOrphan', 'dupContact', 'dupPlayer', 'dobFuture', 'contractOrder', 'reprEnded', 'dealOrphan'];
const KIND_LABEL = {
  contractEnded: 'חוזים שהסתיימו', noClub: 'שחקנים בחוזה בלי קבוצה', freeWithClub: 'שחקנים חופשיים עם קבוצה', reqExpired: 'דרישות שפג תוקפן',
  matchOrphan: 'משחקים שמקושרים לשחקן שנמחק', dupContact: 'אנשי קשר כפולים', dupPlayer: 'שחקנים כפולים', dobFuture: 'תאריכי לידה עתידיים',
  contractOrder: 'חוזים שמתחילים אחרי שהם נגמרים', reprEnded: 'הסכמי ייצוג שפגו', dealOrphan: 'עסקאות של שחקן שנמחק',
};

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const digitsOf = (s) => String(s || '').replace(/\D/g, '');
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const dmy = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : String(s || ''); };
const live = (d) => d && !d.deletedAt;
const represented = (p) => live(p) && (!p.stage || p.stage === 'represented');
const nameOf = (p) => String((p && (p.fullName || p.name || p.playerName)) || '').trim() || 'ללא שם';
const msOf = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : typeof v === 'number' ? v : Date.parse(v || '') || 0);
const hashOf = (v) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const idOf = (kind, ids) => `${kind}-${ids.join('-')}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 300);
const noJob = { note: () => {} };
const israelHour = (now) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hour12: false }).format(now instanceof Date ? now : new Date(now)));
/** The Sunday that starts this Israel week, YYYY-MM-DD. */
const weekOf = (today) => addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay());

/**
 * scanCleanup({ players, contacts, matches, requirements, deals }, today) → [finding]
 * finding: { id, kind, ids, text, fixText, fix: { collection, id, data } | null, hash }
 * Every input row is { id, ...fields }. Pure: reads nothing, writes nothing.
 */
function scanCleanup({ players = [], contacts = [], matches = [], requirements = [], deals = [] } = {}, today) {
  const out = [];
  const add = (kind, ids, facts, text, fix = null, fixText = '') => out.push({ id: idOf(kind, ids), kind, ids, text, fix, fixText, hash: hashOf({ facts, fix }) });
  const alive = new Set(players.filter(live).map((p) => p.id));

  for (const p of players.filter(represented)) {
    const name = nameOf(p);
    const g = (m, f) => (p.gender === 'Women' ? f : m);
    const bound = p.contractStatus === 'Under Contract' || p.contractStatus === 'Loan';
    const club = String(p.currentClub || '').trim();
    if (bound && isDay(p.contractEnd) && p.contractEnd < today) {
      add('contractEnded', [p.id], [p.contractStatus, p.contractEnd, club],
        `החוזה של ${name}${club ? ` ב${club}` : ''} הסתיים ב-${dmy(p.contractEnd)}, ו${g('הוא', 'היא')} עדיין ${g('רשום', 'רשומה')} ${p.contractStatus === 'Loan' ? 'בהשאלה' : 'בחוזה'}.`,
        { collection: 'players', id: p.id, data: { contractStatus: 'Free' } },
        `לסמן ${g('אותו כשחקן חופשי', 'אותה כשחקנית חופשית')} (הקבוצה ופרטי החוזה יורדו מהכרטיס).`);
    } else if (bound && !club) {
      add('noClub', [p.id], [p.contractStatus, club],
        `${name} ${g('רשום', 'רשומה')} ${p.contractStatus === 'Loan' ? 'בהשאלה' : 'בחוזה'}, אבל בלי קבוצה.`,
        { collection: 'players', id: p.id, data: { contractStatus: 'Free' } },
        `לסמן ${g('אותו כשחקן חופשי', 'אותה כשחקנית חופשית')}. אם יש ${g('לו', 'לה')} קבוצה, עדיף "להשאיר" ולהוסיף אותה בכרטיס.`);
    }
    if (p.contractStatus === 'Free' && club) {
      add('freeWithClub', [p.id], [p.contractStatus, club],
        `${name} ${g('רשום כשחקן חופשי', 'רשומה כשחקנית חופשית')}, אבל עדיין מופיעה ${g('אצלו', 'אצלה')} הקבוצה ${club}.`,
        { collection: 'players', id: p.id, data: { currentClub: '' } },
        'להוריד את הקבוצה מהכרטיס.');
    }
    if (isDay(p.dob) && p.dob > today) add('dobFuture', [p.id], [p.dob], `תאריך הלידה של ${name} (${dmy(p.dob)}) הוא בעתיד.`);
    if (isDay(p.contractStart) && isDay(p.contractEnd) && p.contractStart > p.contractEnd) {
      add('contractOrder', [p.id], [p.contractStart, p.contractEnd], `החוזה של ${name} מתחיל ב-${dmy(p.contractStart)} ונגמר ב-${dmy(p.contractEnd)}, לפני שהוא מתחיל.`);
    }
    if (isDay(p.reprEnd) && p.reprEnd < today) add('reprEnded', [p.id], [p.reprEnd], `הסכם הייצוג של ${name} פג ב-${dmy(p.reprEnd)}, ו${g('הוא עדיין רשום אצלנו כמיוצג', 'היא עדיין רשומה אצלנו כמיוצגת')}.`);
  }

  // Two represented players with the same name and the same date of birth.
  const byPlayer = new Map();
  for (const p of players.filter(represented)) {
    const key = `${norm(nameOf(p))}|${p.dob || ''}|${p.gender || ''}`;
    if (!norm(nameOf(p))) continue;
    byPlayer.set(key, [...(byPlayer.get(key) || []), p]);
  }
  for (const group of byPlayer.values()) {
    if (group.length < 2) continue;
    const ids = group.map((p) => p.id).sort();
    add('dupPlayer', ids, ids, `${nameOf(group[0])} מופיע ${group.length} פעמים ברשימת השחקנים המיוצגים, עם אותו תאריך לידה.`);
  }

  for (const r of requirements.filter(live)) {
    if ((r.status || 'open') === 'open' && isDay(r.validUntil) && r.validUntil < today) {
      add('reqExpired', [r.id], [r.status || 'open', r.validUntil],
        `הדרישה של ${r.clubName || 'קבוצה'}${r.requiredPosition ? ` (${r.requiredPosition})` : ''} פתוחה, אבל התוקף שלה פג ב-${dmy(r.validUntil)}.`,
        { collection: 'club_requirements', id: r.id, data: { status: 'closed' } },
        'לסגור את הדרישה.');
    }
  }

  for (const m of matches.filter(live)) {
    const linked = Array.isArray(m.linkedPlayers) ? m.linkedPlayers : [];
    const gone = linked.filter((id) => !alive.has(id));
    if (!gone.length) continue;
    const keep = linked.filter((id) => alive.has(id));
    const game = `${m.homeTeam || '?'} - ${m.awayTeam || '?'}${isDay(m.date) ? ` (${dmy(m.date)})` : ''}`;
    if (keep.length) {
      add('matchOrphan', [m.id], [linked], `המשחק ${game} מקושר ל-${gone.length === 1 ? 'שחקן שכבר לא קיים במערכת' : `${gone.length} שחקנים שכבר לא קיימים במערכת`}.`,
        { collection: 'matches', id: m.id, data: { linkedPlayers: keep } }, 'להסיר את הקישור לשחקן שנמחק.');
    } else {
      add('matchOrphan', [m.id], [linked], `המשחק ${game} מקושר רק לשחקנים שכבר לא קיימים במערכת. כדאי להחליט בלוח המשחקים אם להשאיר אותו.`);
    }
  }

  // Two contacts with the same name and the same phone or e-mail: the newer is linked to the older.
  const people = contacts.filter((c) => live(c) && !c.duplicateOf && norm(c.contactName));
  const seen = new Set();
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i], b = people[j];
      if (norm(a.contactName) !== norm(b.contactName)) continue;
      const phone = digitsOf(a.contactPhone).length >= 9 && digitsOf(a.contactPhone).slice(-9) === digitsOf(b.contactPhone).slice(-9);
      const mail = a.contactEmail && String(a.contactEmail).trim().toLowerCase() === String(b.contactEmail || '').trim().toLowerCase();
      if (!phone && !mail) continue;
      const [older, newer] = msOf(a.createdAt) && msOf(b.createdAt) && msOf(b.createdAt) < msOf(a.createdAt) ? [b, a] : [a, b];
      if (seen.has(newer.id)) continue;
      seen.add(newer.id);
      add('dupContact', [older.id, newer.id], [older.id, newer.id],
        `איש הקשר ${a.contactName}${(a.clubName || a.agencyName) ? ` (${a.clubName || a.agencyName})` : ''} מופיע פעמיים, עם אותו ${phone ? 'טלפון' : 'אימייל'}.`,
        { collection: 'contacts', id: newer.id, data: { duplicateOf: older.id } },
        'לסמן את הכרטיס החדש יותר ככפול של הישן (קישור בלבד; שום דבר לא נמחק או מתמזג).');
    }
  }

  for (const d of deals.filter(live)) {
    if (!d.playerId || isClosedStage(d.stage) || alive.has(d.playerId)) continue;
    add('dealOrphan', [d.id], [d.playerId, d.stage], `העסקה של ${d.playerName || 'שחקן'} עם ${d.clubName || 'קבוצה'} פתוחה, אבל השחקן כבר לא קיים במערכת.`);
  }
  return out;
}

const rowsOf = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
async function loadData(db) {
  const [players, contacts, matches, requirements, deals] = await Promise.all(
    ['players', 'contacts', 'matches', 'club_requirements', 'deals'].map((c) => db.collection(c).get().then(rowsOf)),
  );
  return { players, contacts, matches, requirements, deals };
}
async function readMeta(db) {
  const s = await db.collection(META[0]).doc(META[1]).get();
  return s.exists ? (s.data() || {}) : {};
}

/**
 * runCleanupScan(db, now, { hour, today, job, force }) → { scanned, found, fresh } | { skipped }
 * Once a week, in the night hours: finds what disagrees and saves it. Sends nothing.
 * A finding the owner kept comes back only when its data changed; one he fixed
 * or that is gone is not touched.
 */
async function runCleanupScan(db, now = new Date(), { hour, today, job = noJob, force = false } = {}) {
  const day = today || israelDate(now instanceof Date ? now : new Date(now));
  const h = Number.isFinite(hour) ? hour : israelHour(now);
  const week = weekOf(day);
  const meta = await readMeta(db);
  if (!force && (h < SCAN_HOURS[0] || h >= SCAN_HOURS[1] || meta.scannedWeek === week)) return { skipped: 'not now' };
  const found = scanCleanup(await loadData(db), day);
  const at = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  let fresh = 0;
  for (const f of found) {
    const ref = db.collection(COLLECTION).doc(f.id);
    const s = await ref.get();
    const was = s.exists ? (s.data() || {}) : null;
    // Kept as it is: raised again only when its data changed. Fixed or open with the same data: left alone.
    if (was && was.hash === f.hash && ['kept', 'fixed', 'muted', 'sent'].includes(was.state)) { await ref.set({ seenWeek: week }, { merge: true }); continue; }
    if (was && was.state === 'open' && was.hash === f.hash) { await ref.set({ seenWeek: week }, { merge: true }); continue; }
    await ref.set({ kind: f.kind, ids: f.ids, text: f.text, fixText: f.fixText, fix: f.fix, hash: f.hash, state: 'open', seenWeek: week, foundAt: at, sentAt: null, tappedAt: null });
    fresh++;
  }
  await db.collection(META[0]).doc(META[1]).set({ scannedWeek: week, scannedAt: at, found: found.length }, { merge: true });
  job.note(`cleanup scan: ${found.length} finding(s), ${fresh} new`);
  return { scanned: true, found: found.length, fresh };
}

/** The card for one finding: its text, what the fix would do, and its buttons. */
function buildCleanupCard(f) {
  const lines = ['🧹 *בדיקת סדר שבועית*', '', f.text];
  if (f.fix) lines.push('', `ההצעה שלי: ${f.fixText}`, 'רק בלחיצה על "לתקן", ו"בטל" אחרי זה מחזיר.');
  return { text: lines.join('\n'), buttons: f.fix ? [FIX, KEEP, MUTE] : [KEEP, MUTE] };
}

/**
 * offerCleanup(db, owner, now, { hour, send, job }) → { sent, id } | { skipped }
 * One finding as a card: at most one a day and five a week, in the day only,
 * never on top of a question of hers he has not answered. Fixable findings first.
 */
async function offerCleanup(db, owner, now = new Date(), { hour, send = null, job = noJob } = {}) {
  const at = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const h = Number.isFinite(hour) ? hour : israelHour(now);
  if (QUIET(h)) return { skipped: 'quiet hours' };
  const today = israelDate(new Date(at));
  const week = weekOf(today);
  const meta = await readMeta(db);
  const sentWeek = meta.sentWeek === week ? Number(meta.sentCount) || 0 : 0;
  if (sentWeek >= PER_WEEK) return { skipped: 'enough this week' };
  if (meta.sentDay === today && (Number(meta.sentToday) || 0) >= PER_DAY) return { skipped: 'enough today' };
  const muted = new Set(Array.isArray(meta.mutedKinds) ? meta.mutedKinds : []);
  const open = rowsOf(await db.collection(COLLECTION).where('state', '==', 'open').get())
    .filter((f) => f.seenWeek === week && !muted.has(f.kind))
    .sort((a, b) => (b.fix ? 1 : 0) - (a.fix ? 1 : 0) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || String(a.id).localeCompare(String(b.id)));
  if (!open.length) return { skipped: 'nothing to offer' };

  const { threadRef } = await chatOf(db, owner);
  const thread = await threadRef.get();
  const history = thread.exists && Array.isArray(thread.data().history) ? thread.data().history : [];
  const last = history[history.length - 1];
  if (last && at - (Number(last.at) || 0) < WAIT_FOR_ANSWER_MS && awaitsAnswer(history)) return { skipped: 'waiting for an answer' };

  const f = open[0];
  const card = buildCleanupCard(f);
  await nudge(db, owner, { body: card.text, buttons: card.buttons, kind: 'cleanup', remember: true, expiresAt: at + CARD_EXPIRES_MS, ref: { type: 'cleanup', id: f.id } }, { now: at, send, job });
  await db.collection(COLLECTION).doc(f.id).set({ state: 'sent', sentAt: at }, { merge: true });
  await db.collection(META[0]).doc(META[1]).set({ sentWeek: week, sentCount: sentWeek + 1, sentDay: today, sentToday: (meta.sentDay === today ? Number(meta.sentToday) || 0 : 0) + 1, lastSentAt: at }, { merge: true });
  job.note(`cleanup card → the owner (${sentWeek + 1} of ${PER_WEEK} this week)`);
  return { sent: 1, id: f.id };
}

const isOwner = (identity = {}) => identity.role === 'admin' && String(identity.email || '').toLowerCase() === OWNER_EMAIL;
const DONE = {
  contractEnded: 'סימנתי בכרטיס שאין חוזה', noClub: 'סימנתי בכרטיס שאין חוזה', freeWithClub: 'הורדתי את הקבוצה מהכרטיס',
  reqExpired: 'סגרתי את הדרישה', matchOrphan: 'הסרתי מהמשחק את הקישור לשחקן שנמחק', dupContact: 'סימנתי את הכרטיס החדש ככפול של הישן',
};
const FIXED_REPLY = (kind) => `${DONE[kind] || 'תיקנתי'}. אם זה לא נכון, כתוב "בטל" ואחזיר את זה.`;
const KEPT_REPLY = 'בסדר, משאירה את זה כמו שזה. לא אעלה את זה שוב, אלא אם משהו בנתונים ישתנה.';
const MUTED_REPLY = (kind) => `הבנתי, לא אבדוק יותר ${KIND_LABEL[kind] || 'את זה'}.`;
const GONE_REPLY = 'זה כבר השתנה בינתיים, אז לא שיניתי כלום.';
const FAILED_REPLY = 'לא הצלחתי לתקן את זה, לא שיניתי כלום. כדאי לבדוק בכרטיס עצמו.';

/**
 * A tap on a cleanup card, by its button's title. The owner's only: anyone
 * else's tap goes on to the conversation. "לתקן" checks the finding again
 * against the data as it is now and writes through Golda's update tool.
 */
async function onCleanupTap({ db, ref, title, ctx = {} }) {
  if (!isOwner(ctx.identity)) return { handled: false };
  const action = title === FIX ? 'fix' : title === KEEP ? 'keep' : title === MUTE ? 'mute' : null;
  if (!action) return { handled: false };
  const docRef = db.collection(COLLECTION).doc(String(ref.id || ''));
  const snap = await docRef.get();
  if (!snap.exists) return { handled: true, reply: GONE_REPLY };
  const f = { id: snap.id, ...snap.data() };
  const at = Number(ctx.now) || Date.now();
  if (action === 'keep') { await docRef.set({ state: 'kept', tappedAt: at }, { merge: true }); return { handled: true, reply: KEPT_REPLY }; }
  if (action === 'mute') {
    await docRef.set({ state: 'muted', tappedAt: at }, { merge: true });
    const meta = await readMeta(db);
    const muted = [...new Set([...(Array.isArray(meta.mutedKinds) ? meta.mutedKinds : []), f.kind])];
    await db.collection(META[0]).doc(META[1]).set({ mutedKinds: muted }, { merge: true });
    return { handled: true, reply: MUTED_REPLY(f.kind) };
  }
  if (!f.fix || f.state === 'fixed') return { handled: true, reply: f.state === 'fixed' ? 'זה כבר תוקן.' : GONE_REPLY };
  // The data may have changed since the card went out: the same finding, with the same data, or nothing.
  const now = scanCleanup(await loadData(db), israelDate(new Date(at))).find((x) => x.id === f.id);
  if (!now || now.hash !== f.hash || !now.fix) { await docRef.set({ state: 'gone', tappedAt: at }, { merge: true }); return { handled: true, reply: GONE_REPLY }; }
  try {
    const { createTools } = require('./wa-agent.js');
    const tools = createTools({ db, admin: ctx.admin, identity: ctx.identity, session: {}, assistantName: 'גולדה', channel: 'whatsapp', turnText: title, writerTexts: [title] });
    await tools.run('update', { collection: now.fix.collection, id: now.fix.id, data: now.fix.data });
  } catch (e) {
    console.error('[golda-cleanup] the fix was not applied:', e && (e.code || e.name));
    return { handled: true, reply: FAILED_REPLY };
  }
  await docRef.set({ state: 'fixed', tappedAt: at }, { merge: true });
  return { handled: true, reply: FIXED_REPLY(f.kind) };
}
taps.onTap('cleanup', onCleanupTap);

module.exports = { scanCleanup, runCleanupScan, offerCleanup, onCleanupTap, buildCleanupCard, weekOf, KINDS, PER_WEEK, PER_DAY, COLLECTION, _internal: { FIX, KEEP, MUTE, hashOf, idOf } };
