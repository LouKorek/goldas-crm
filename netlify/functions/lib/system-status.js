// What the system says about its own health, for a check from outside the
// CRM (system-status.js): did the scheduled jobs run, is the mailbox being
// read, is there a good backup, how many phones take notifications, what
// Golda's thinking cost today, is Golda on her own WhatsApp number yet, how
// often the fact check changed an answer and how the nightly quality test did.
//
// The page is open to anyone who has the address, so it holds states, times
// and counts only. Every value is either a number, a time, a yes/no or one
// word from a fixed list below: never a name, an address, an id, a file name,
// an error text or anything else a person typed. A value that is not on a
// list comes out as "unknown".
const { statusOf } = require('./golda-cost.js');
const { statsOf: factCheckOf } = require('./golda-factcheck.js');
const { evalStatus } = require('./golda-eval.js');

const JOB_NAME = /^[a-z][a-z0-9-]{1,40}$/;
const JOB_STATES = new Set(['ok', 'error']);
const TRIGGERS = new Set(['schedule', 'manual', 'deploy']);
const MAIL_STATES = new Set(['ok', 'no_addresses', 'needs_api', 'error']);
const API_STATES = new Set(['on', 'off', 'switched_on']);
const SEARCH_STATES = new Set(['never', 'running', 'done']);
const BACKUP_STATES = new Set(['ok', 'partial', 'error', 'running']);
// What Meta answers about the WhatsApp account (lib/meta-onboard.js), in lower case.
const VERIFICATION_STATES = new Set(['verified', 'not_verified', 'pending', 'pending_need_more_info', 'pending_submission', 'rejected', 'failed', 'expired', 'revoked', 'ineligible']);
const REVIEW_STATES = new Set(['approved', 'pending', 'rejected']);
// Meta's words for one phone number (GET /{phone-id}?fields=status,platform_type,quality_rating).
const PHONE_STATES = new Set(['connected', 'disconnected', 'pending', 'offline', 'unverified', 'flagged', 'restricted', 'rate_limited', 'banned', 'migrated', 'deleted', 'unknown']);
const PLATFORMS = new Set(['cloud_api', 'on_premise', 'not_applicable']);
const QUALITY = new Set(['green', 'yellow', 'red', 'unknown', 'na']);
// The nightly quality test (lib/golda-eval.js): how its last run ended and why it stopped early.
const EVAL_STATES = new Set(['done', 'partial', 'skipped']);
const EVAL_REASONS = new Set(['cap', 'budget', 'time', 'errors']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const word = (v, allowed) => (allowed.has(v) ? v : v == null ? null : 'unknown');
const count = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : null);
/** A Firestore time, a number of milliseconds or an ISO string, as ISO; null when it is none of them. */
function when(v) {
  const ms = v == null ? NaN : typeof v.toMillis === 'function' ? v.toMillis() : typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : typeof v._seconds === 'number' ? v._seconds * 1000 : NaN;
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}
const data = (snap) => (snap && snap.exists ? snap.data() || {} : {});
/** A sum of money as a plain number with two decimals; null when it is not a number. */
const money = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null);

function jobsOf(status) {
  const out = {};
  for (const [name, j] of Object.entries(status || {})) {
    if (!JOB_NAME.test(name) || !j || typeof j !== 'object') continue;
    const last = j.last || {};
    out[name] = {
      status: word(last.status, JOB_STATES), at: when(last.startedAt), seconds: count(last.durationMs) == null ? null : Math.round(last.durationMs / 1000),
      trigger: word(last.trigger, TRIGGERS), running: !!j.runningSince, lastFailedAt: when(j.lastError && j.lastError.startedAt),
    };
  }
  return out;
}

function mailOf(m) {
  return {
    connected: !!m.connected, state: word(m.state, MAIL_STATES), api: word(m.api && m.api.state, API_STATES),
    contactAddresses: count(m.book && m.book.emails), clubDomains: count(m.book && m.book.domains),
    messagesKept: count(m.linkedCount), waiting: count(m.backlog), lastReadAt: when(m.lastSyncAt), lastFailedAt: when(m.lastError && m.lastError.at),
    // The address search (lib/mail-addresses.js): two numbers, never the values themselves.
    addressesFilled: count(m.found && m.found.filled), suggestionsOpen: count(m.found && m.found.open),
    // How far the search got: its state, how many contacts and clubs it looks for, how many sent messages its current
    // (daily) pass has read, and how many the last pass over the whole year read (null until one has finished and counted).
    addressSearch: word(m.found && m.found.state, SEARCH_STATES), addressTargets: count(m.found && m.found.targets), sentRead: count(m.found && m.found.read),
    sentReadYear: m.found && m.found.yearTotal != null ? count(m.found.yearTotal) : null,
  };
}

function backupOf(rows) {
  const sorted = [...rows].sort((a, b) => (Date.parse(when(b.startedAt) || 0) || 0) - (Date.parse(when(a.startedAt) || 0) || 0));
  const one = (b) => (b ? { status: word(b.status, BACKUP_STATES), at: when(b.startedAt), readBackOk: b.verified === true, outsideCopy: !!b.offsite, documents: count(b.docs) } : null);
  return { latest: one(sorted[0]), latestGood: one(sorted.find((b) => (b.status === 'ok' || b.status === 'partial') && b.verified !== false)) };
}

/** What Golda's model calls cost today against the day's ceiling for her own work (lib/golda-cost.js): two sums and a yes/no. */
function costOf(c) {
  return { todayUsd: money(c.todayUsd), capUsd: money(c.capUsd), capped: c.capped === true };
}

/**
 * Golda's quality (lib/golda-factcheck.js, lib/golda-eval.js): how many answers
 * the fact check looked at and changed, today and over 14 days, and the
 * nightly test's last score. Counts, dates and fixed words only: never a case
 * id, a question or an answer.
 */
function qualityOf(fc, ev) {
  const nums = (d) => (d ? { checked: count(d.checked), changed: count(d.changed), skipped: count(d.skipped), failed: count(d.failed) } : null);
  const last = ev && ev.lastRun;
  return {
    factCheck: fc ? { today: nums(fc.today), last14Days: nums(fc.period) } : null,
    nightlyTest: last ? {
      date: DAY.test(String(last.date)) ? last.date : null, state: word(last.state, EVAL_STATES), stoppedBecause: last.reason ? word(last.reason, EVAL_REASONS) : null,
      score: count(last.score), questions: count(last.total), asked: count(last.run), passed: count(last.passed), failed: Array.isArray(last.failed) ? last.failed.length : null,
    } : null,
  };
}

/** Golda's move to her own WhatsApp number (lib/meta-onboard.js): done or not, and Meta's two words about the account. Never the number. */
function whatsappOf(o) {
  const low = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
  const account = o.account || {};
  return {
    ownNumber: o.done === true, ownNumberAt: when(o.doneAt), checkedAt: when(o.checkedAt),
    businessVerification: word(low(account.businessVerification), VERIFICATION_STATES), accountReview: word(low(account.review), REVIEW_STATES),
    currentNumber: o.current ? currentOf(o.current) : null,
  };
}

/** The number Golda talks from today: Meta's words, an error code and the last re-registration. Never the number or Meta's text. */
function currentOf(c) {
  const low = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
  const code = (v) => (Number.isInteger(v) && v >= 0 && v < 1e7 ? v : null);
  const reg = c.register || null;
  return {
    checkedAt: when(c.at), readable: c.readable === true, errorCode: c.readable === false ? code(c.errorCode) : null,
    errorSubcode: c.readable === false ? code(c.errorSubcode) : null, keysTried: c.readable === false ? code(c.keysTried) : null,
    via: c.readable ? ({ 1: 'golda', 2: 'lou' })[c.via] || null : null,
    state: c.readable ? word(low(c.status), PHONE_STATES) : null, platform: c.readable ? word(low(c.platform), PLATFORMS) : null,
    quality: c.readable ? word(low(c.quality), QUALITY) : null,
    register: reg ? { ok: reg.ok === true, at: when(reg.at), errorCode: reg.ok ? null : code(reg.errorCode) } : null,
  };
}

/** The whole status. Reads eight small things and never throws for one of them. */
async function readStatus(db, now = Date.now()) {
  const safe = async (read, fallback) => { try { return await read(); } catch { return fallback; } };
  const [jobs, mail, backups, phones, cost, onboard, fc, ev] = await Promise.all([
    safe(() => db.collection('app_meta').doc('jobStatus').get().then(data), null),
    safe(() => db.collection('app_meta').doc('gmail').get().then(data), null),
    safe(() => db.collection('backups').orderBy('startedAt', 'desc').limit(8).get().then((s) => s.docs.map((d) => d.data() || {})), null),
    safe(() => db.collection('push_subscriptions').limit(200).get().then((s) => s.docs.length), null),
    safe(() => statusOf(db, now), null),
    safe(() => db.collection('app_meta').doc('metaConnect').get().then((snap) => data(snap).onboard || null), null),
    safe(() => factCheckOf(db, now), null),
    safe(() => evalStatus(db), null),
  ]);
  return {
    at: new Date(now).toISOString(),
    jobs: jobs ? jobsOf(jobs) : null,
    mail: mail ? mailOf(mail) : null,
    backup: backups ? backupOf(backups) : null,
    notifications: { devices: phones },
    cost: cost ? costOf(cost) : null,
    whatsapp: onboard ? whatsappOf(onboard) : null,
    quality: qualityOf(fc, ev),
  };
}

module.exports = { readStatus, jobsOf, mailOf, backupOf, whatsappOf, currentOf, qualityOf, when };
