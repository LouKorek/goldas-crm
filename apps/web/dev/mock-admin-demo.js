// Video harness stand-in for data/admin: the System screen over the demo book.
// Golda's cost meter comes from the test harness's stand-in (dev/mock-admin.js,
// an ordinary day); the runs, the audit trail and the backup search answer
// from dev/fixtures-demo.js, and the backups and quotas are set here.
import { FIXTURES } from './fixtures-demo.js';

export * from './mock-admin.js';

const later = (cb, v) => { const id = setTimeout(() => cb(v), 50); return () => clearTimeout(id); };
const meta = (id) => (FIXTURES.app_meta || []).find((d) => d.id === id) || {};
const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : new Date(v || 0).getTime());

// The overnight runs, with the times the jobs page expects (Date objects).
export const listenJobs = (cb) => later(cb, (FIXTURES.jobs || []).map((j) => ({ ...j, startedAt: new Date(ms(j.startedAt)) })));
export const listenAudit = (cb) => later(cb, (FIXTURES.audit || []).slice().sort((a, b) => ms(b.at) - ms(a.at)));
export const listenTmWatchMeta = (cb) => later(cb, meta('tmWatch'));
export const listenGoldaUsage = (cb) => later(cb, { count: 48, inputTokens: 912000, outputTokens: 61400, sessions: 4 });

const FOUND = [
  { path: 'players/p_eden', collection: 'players', id: 'p_eden', name: 'Eden Malka' },
  { path: 'deals/d_eden_betis', collection: 'deals', id: 'd_eden_betis', name: 'Eden Malka → Real Betis' },
  { path: 'tasks/tk1', collection: 'tasks', id: 'tk1', name: 'Send Betis the counter-offer for Eden Malka' },
];
export const findInBackup = async (id, q) => ({ records: /eden|malka/i.test(q) ? FOUND : [] });

// Quotas: ScraperAPI part used, six production deploys this month.
const H = 3600e3, D = 24 * H, now = Date.now();
const isoDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
export const fetchScraperStatus = async () => ({ requestCount: 41200, requestLimit: 100000, nextReset: isoDay(now + 17 * D) });
export const listenDeploys = (cb) => later(cb, { [isoDay(now).slice(0, 7)]: 6 });
// Backups: a quiet month, each weekly copy checked and kept outside the database.
const backup = (id, daysAgo) => ({ id, startedAt: new Date(now - daysAgo * D - 3 * H), status: 'ok', verified: true, docs: 4812 - daysAgo * 9, chars: (9.4 - daysAgo * 0.02) * 1048576,
  chunks: 11, collections: new Array(19).fill('c'), offsite: { key: `k${id}`, bytes: 2.1e6 } });
const BACKUPS = [backup('b7c1e09a', 3), backup('a41d77f2', 10), backup('5fd0a3c8', 17), backup('2c9e4410', 24)];
export const listenBackups = (cb) => later(cb, BACKUPS);
// WhatsApp: Golda live on her own number.
export const listenMetaConnect = (cb) => later(cb, {
  connected: true, connectedAt: new Date(now - 41 * D).toISOString(), expiresAt: null, tokenType: 'System user', reachesWaba: true,
  onboard: {
    stage: 'live', checkedAt: new Date(now - 22 * 60e3).toISOString(),
    account: { review: 'APPROVED', businessVerification: 'verified' },
    phone: { status: 'CONNECTED', platform: 'CLOUD_API', verification: 'VERIFIED' },
    templates: { morning_briefing: 'APPROVED', payment_reminder: 'APPROVED', match_report: 'APPROVED' },
    photo: { 1410468102146516: { ok: true } },
  },
});
export const fetchOffsiteCopies = async () => ({ copies: BACKUPS.map((b) => ({ key: `${isoDay(b.startedAt.getTime())}_${b.id}.jsonl.gz`, date: isoDay(b.startedAt.getTime()), id: b.id })) });
