// Moves Golda onto her own number (+972 55-295-9496) by itself, once Meta
// allows it — no browser, no one at a computer.
//
// Runs every hour from meta-onboard-cron (and right after Lou signs in with
// Facebook). With the server's management token (lib/meta-auth.js) it:
//   1. reads the account's review status and the number's status;
//   2. when the number is verified but not registered for the Cloud API,
//      registers it with a two-step PIN the server generates and keeps sealed
//      (Meta refuses while the account review is open: recorded, retried next hour);
//   3. once registered: subscribes our app to the account (webhook), creates
//      Golda's templates there, and switches Golda's default sending number
//      to it (app_meta/whatsapp.primaryPhoneId, read by lib/wa-api.js);
//   4. tells Lou on WhatsApp, once.
// Along the way it puts Golda's profile photo (lib/golda-photo.js) on the
// number she talks from today, and on her own number once it is registered.
// Everything it saw goes to app_meta/metaConnect.onboard for the admin screen.
const crypto = require('crypto');
const auth = require('./meta-auth.js');

const GRAPH = 'https://graph.facebook.com/v21.0';

async function call(token, path, { method = 'GET', body, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${GRAPH}/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  // Meta's generic "(#100) Invalid parameter" says nothing; the reason sits in
  // error_data.details / error_user_title, so keep all of it (no secrets in it).
  const e = json.error || null;
  const err = e ? {
    code: e.code || res.status, subcode: e.error_subcode || null,
    message: String(e.error_user_msg || e.message || '').slice(0, 240),
    details: String(e.error_data?.details || e.error_user_title || '').slice(0, 300) || null,
  } : null;
  return { ok: res.ok && !err, status: res.status, body: json, error: err };
}

const registered = (p) => p && (p.platform_type === 'CLOUD_API' || p.status === 'CONNECTED');

// The number's public WhatsApp business profile. Meta's review asked for it to
// be complete (category, description, website). No street address or email:
// Lou's business address and email are never stored or published from here.
// Bump `v` when the text changes, and every number gets it again.
const PROFILE = {
  v: 1,
  about: 'העוזרת של צוות Gold A&S ⚽',
  description: 'גולדה היא העוזרת הדיגיטלית של Gold A&S, סוכנות לייצוג וניהול קריירה של שחקני כדורגל. היא עובדת עם צוות הסוכנות בלבד.',
  vertical: 'PROF_SERVICES',
  websites: ['https://gold-as.com'],
};
const hasProfile = (profiles, phoneId) => !!(profiles && profiles[phoneId]?.ok && profiles[phoneId].v === PROFILE.v);
const { hasPhoto } = require('./golda-photo.js');

/**
 * One pass. deps: { fetchImpl, now, notify(text) → Promise, ensureTemplates(token) → Promise<summary>, log,
 *   setPhoto(token, phoneId) → Promise<{ ok, url, ... }>, currentPhoneId (the number Golda talks from today) }
 * Returns the summary it stored.
 */
/** The state of the number Golda talks from today, and a fresh registration
 *  when Meta lists it but not as connected to the Cloud API. Stores codes and
 *  Meta's own fixed words only. */
async function checkCurrent(db, phoneId, tokens, { fetchImpl = fetch, now = Date.now(), log = console.log, prev = null } = {}) {
  // Read with Golda's own key first (WA_TOKEN), then with Lou's Facebook key:
  // on 2026-12-15 Golda's key could not read the number at all (#100), and
  // Lou's key may be the one allowed to see and register it.
  const keys = (Array.isArray(tokens) ? tokens : [tokens]).filter(Boolean).filter((k, i, a) => a.indexOf(k) === i);
  let r = null; let token = null; let via = 0;
  for (let i = 0; i < keys.length; i += 1) {
    r = await call(keys[i], `${phoneId}?fields=status,platform_type,code_verification_status,quality_rating,name_status`, { fetchImpl });
    if (r.ok) { token = keys[i]; via = i + 1; break; }
    log(`[meta-onboard] key ${i + 1} cannot read Golda's current number: ${r.error?.code}/${r.error?.subcode} ${r.error?.message}`);
  }
  if (!r || !r.ok) {
    return { at: now, readable: false, errorCode: Number(r?.error?.code) || 0, errorSubcode: Number(r?.error?.subcode) || null, keysTried: keys.length, register: prev?.register || null };
  }
  const cur = {
    at: now, readable: true, via, status: r.body.status || null, platform: r.body.platform_type || null,
    verification: r.body.code_verification_status || null, quality: r.body.quality_rating || null, register: prev?.register || null,
  };
  if (r.body.status !== 'CONNECTED' || r.body.platform_type !== 'CLOUD_API') {
    let pin = await auth.getSecret(db, 'pinCurrent');
    if (!pin) { pin = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); await auth.setSecret(db, 'pinCurrent', pin); }
    const reg = await call(token, `${phoneId}/register`, { method: 'POST', body: { messaging_product: 'whatsapp', pin }, fetchImpl });
    cur.register = reg.ok ? { ok: true, at: now } : { ok: false, at: now, errorCode: Number(reg.error?.code) || 0 };
    log(`[meta-onboard] Golda's current number was ${cur.status}/${cur.platform}; register ${reg.ok ? 'done' : `refused ${reg.error?.code} ${reg.error?.message}`}`);
  }
  return cur;
}

async function run(db, { fetchImpl = fetch, now = Date.now(), notify = null, ensureTemplates = null, log = console.log, setPhoto = null, currentPhoneId = null, currentToken = null } = {}) {
  const pubRef = db.collection('app_meta').doc('metaConnect');
  const prev = ((await pubRef.get()).data() || {}).onboard || {};
  const token = await auth.getToken(db);
  const out = { checkedAt: now, phoneId: auth.REAL_PHONE, waba: auth.REAL_WABA, done: !!prev.done, doneAt: prev.doneAt || null, notifiedAt: prev.notifiedAt || null };
  if (!token) {
    out.stage = 'not_connected';
    await pubRef.set({ onboard: out }, { merge: true });
    return out;
  }

  // Golda's profile photo, once per number (and again if the photo changes).
  out.photo = { ...(prev.photo || {}) };
  const ensurePhoto = async (phoneId) => {
    if (!setPhoto || !phoneId || hasPhoto(out.photo, phoneId)) return;
    out.photo[phoneId] = await setPhoto(token, phoneId);
    log(`[meta-onboard] profile photo on ${phoneId}: ${out.photo[phoneId].ok ? 'set' : out.photo[phoneId].error?.message}`);
  };
  if (currentPhoneId && currentPhoneId !== auth.REAL_PHONE) await ensurePhoto(currentPhoneId);

  // The number Golda talks from today (the test number until she moves):
  // is it still on WhatsApp? On 2026-12-15 it silently dropped off (Lou saw
  // one grey tick and "Invite Golda back to WhatsApp"; nothing reached the
  // webhook), so every pass reads its state and, when Meta lists it but not
  // as a live Cloud API number, registers it again with a sealed PIN.
  if (currentPhoneId && currentPhoneId !== auth.REAL_PHONE) {
    out.current = await checkCurrent(db, currentPhoneId, [currentToken, token], { fetchImpl, now, log, prev: prev.current });
  }

  const waba = await call(token, `${auth.REAL_WABA}?fields=name,account_review_status,business_verification_status`, { fetchImpl });
  out.account = waba.ok ? { review: waba.body.account_review_status || null, businessVerification: waba.body.business_verification_status || null } : { error: waba.error };
  const phone = await call(token, `${auth.REAL_PHONE}?fields=display_phone_number,verified_name,code_verification_status,name_status,status,platform_type,quality_rating`, { fetchImpl });
  out.phone = phone.ok ? {
    number: phone.body.display_phone_number || null, name: phone.body.verified_name || null,
    verification: phone.body.code_verification_status || null, nameStatus: phone.body.name_status || null,
    status: phone.body.status || null, platform: phone.body.platform_type || null, quality: phone.body.quality_rating || null,
  } : { error: phone.error };

  // While Meta still reviews the account, reading the number itself can fail
  // ("WhatsApp Business account not verified") although the key reads the
  // account fine. That is Meta's wait, not a missing key: go on and try to
  // register (Meta refuses until the review ends; retried every hour).
  const phoneHidden = !phone.ok && waba.ok;
  if (phoneHidden) out.phoneError = phone.error;
  if (!phone.ok && !phoneHidden) {
    // #100 "does not exist / missing permissions" or #200: the key cannot see
    // Golda's account; Lou signs in again and picks "Golda - Gold AS".
    out.stage = [100, 200, 10].includes(Number(phone.error?.code)) ? 'no_access' : 'error';
    out.lastError = phone.error;
    await pubRef.set({ onboard: out }, { merge: true });
    log(`[meta-onboard] cannot read the number: ${phone.error?.code} ${phone.error?.message}`);
    return out;
  }

  // The business profile on her own number: hourly until Meta takes it
  // (it may refuse while the account review is open; retried next pass).
  out.profile = { ...(prev.profile || {}) };
  if (!hasProfile(out.profile, auth.REAL_PHONE)) {
    const { v, ...fields } = PROFILE;
    const r = await call(token, `${auth.REAL_PHONE}/whatsapp_business_profile`, { method: 'POST', body: { messaging_product: 'whatsapp', ...fields }, fetchImpl });
    out.profile[auth.REAL_PHONE] = r.ok ? { ok: true, at: now, v } : { ok: false, at: now, v, error: r.error };
    log(`[meta-onboard] business profile on ${auth.REAL_PHONE}: ${r.ok ? 'set' : r.error?.message}`);
  }

  // 2. register
  if (phoneHidden || !registered(phone.body)) {
    if (!phoneHidden && phone.body.code_verification_status !== 'VERIFIED') {
      out.stage = 'needs_code';   // the SMS code step was never finished
    } else {
      let pin = await auth.getSecret(db, 'pin');
      if (!pin) { pin = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); await auth.setSecret(db, 'pin', pin); }
      const reg = await call(token, `${auth.REAL_PHONE}/register`, { method: 'POST', body: { messaging_product: 'whatsapp', pin }, fetchImpl });
      out.register = reg.ok ? { ok: true, at: now } : { ok: false, at: now, error: reg.error };
      if (!reg.ok) {
        out.stage = 'waiting_for_meta';
        out.lastError = reg.error;
        await pubRef.set({ onboard: out }, { merge: true });
        log(`[meta-onboard] register refused: ${reg.error?.code} ${reg.error?.message}`);
        return out;
      }
      log('[meta-onboard] number registered for the Cloud API');
    }
    if (out.stage === 'needs_code') {
      await pubRef.set({ onboard: out }, { merge: true });
      return out;
    }
  }

  // 3. wire it up (idempotent; repeated every pass until done)
  const sub = await call(token, `${auth.REAL_WABA}/subscribed_apps`, { method: 'POST', fetchImpl });
  out.subscribed = sub.ok ? true : { error: sub.error };
  await ensurePhoto(auth.REAL_PHONE);
  if (ensureTemplates) {
    try { out.templates = await ensureTemplates(token); } catch (e) { out.templates = { error: String(e.message).slice(0, 200) }; }
  }
  const waRef = db.collection('app_meta').doc('whatsapp');
  const wa = (await waRef.get()).data() || {};
  if (wa.primaryPhoneId !== auth.REAL_PHONE) {
    await waRef.set({ primaryPhoneId: auth.REAL_PHONE, primarySince: now, managedPhoneIds: [auth.REAL_PHONE] }, { merge: true });
    log(`[meta-onboard] Golda now sends from ${auth.REAL_PHONE}`);
  }
  out.stage = 'live';
  if (!out.done) { out.done = true; out.doneAt = now; }

  // 4. tell Lou, once
  if (!out.notifiedAt && notify) {
    try {
      await notify('גולדה עברה למספר שלה: 055-295-9496 ✅\nמעכשיו אני כותבת לך משם. כדאי לשמור אותו באנשי הקשר בשם "גולדה" ולשלוח לי שם הודעה אחת, ככה ההודעות שלי יגיעו בלי הגבלה.');
      out.notifiedAt = now;
    } catch (e) { out.notifyError = String(e.message).slice(0, 200); }
  }
  await pubRef.set({ onboard: out }, { merge: true });
  return out;
}

/** Hourly until Golda is live on her number; after that once a day is enough. */
async function shouldRun(db, now = Date.now()) {
  const o = ((await db.collection('app_meta').doc('metaConnect').get()).data() || {}).onboard || {};
  return !(o.done && o.notifiedAt && now - (o.checkedAt || 0) < 23 * 3600000);
}

/** run() with the real WhatsApp helpers: templates via lib/wa-templates.js,
 *  the note to Lou from the number she already talks to (WA_PHONE_ID). */
async function runWithDeps({ db = require('./firestore.js').getDb(), force = false } = {}) {
  if (!force && !(await shouldRun(db))) return { stage: 'live', skipped: 'checked today' };
  const { ensureTemplate } = require('./wa-templates.js');
  const { deliver } = require('./wa-outbox.js');
  const { digits } = require('./wa-api.js');
  const lou = digits((process.env.WA_ALLOWED_NUMBERS || '').split(',')[0].split(':')[0]);
  const photo = require('./golda-photo.js');
  return run(db, {
    setPhoto: (token, phoneId) => photo.setPhoto(token, phoneId, { appId: auth.APP_ID }),
    currentPhoneId: process.env.WA_PHONE_ID || null,
    currentToken: process.env.WA_TOKEN || null,
    ensureTemplates: async (token) => {
      const t = await ensureTemplate(db, { metaToken: token });
      return Object.fromEntries(Object.entries(t.templates || {}).map(([n, x]) => [n, x.accounts?.[auth.REAL_WABA]?.status || 'unknown']));
    },
    notify: lou ? (text) => deliver(db, { to: lou, body: text, via: process.env.WA_PHONE_ID || null, kind: 'system' }) : null,
  });
}

module.exports = { run, runWithDeps, shouldRun, registered, checkCurrent, PROFILE, _internal: { call } };
