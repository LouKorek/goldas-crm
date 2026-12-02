// The weekly watch of FIFA's readable index pages for new editions and
// circulars (package C of the FIFA wave). It never downloads a PDF: FIFA's
// PDF library refuses automated readers. What it saw last time is kept in
// fifa_watch, one document per source page; each change becomes a finding
// (lib/fifa-findings.js), and one WhatsApp update goes to the admins when a
// run found something.
//
//   1. Read each index page with a plain GET and an honest User-Agent.
//   2. Take every link to a document with its title, date and circular number.
//   3. Compare with the last run and with the library: a new document, a new
//      edition of one the library holds, one that left FIFA's list. A page
//      that cannot be read or parses to nothing changes nothing and is noted.
//   4. A library edition whose in-force day has come: "X is now in force".
//   5. In June: the yearly reminder to look for a new edition of the Statutes
//      (no index page lists them).
// The first run of a source records what it lists and reports nothing.
const crypto = require('crypto');
const cheerio = require('cheerio');
const { israelDate } = require('@goldas/domain');
const { addFinding } = require('./fifa-findings.js');
const { listDocuments, touchedBy, titleKey, topicsOfTitle, editionDay } = require('./fifa-library.js');

const WATCH = 'fifa_watch';
const SOURCE = 'fifa-watch';
const watchCol = (db) => db.collection(WATCH);

const SOURCES = [
  { id: 'help-centre', name: 'FIFA Regulatory Help Centre, document library', url: 'https://support.fifatms.com/en/support/solutions/7000019224' },
  { id: 'clearing-house', name: 'FIFA Clearing House, regulations and explanatory notes', url: 'https://inside.fifa.com/transfer-system/clearing-house/regulations-and-explanatory-notes' },
  { id: 'agents', name: 'FIFA, football agents', url: 'https://inside.fifa.com/transfer-system/agents' },
];
const USER_AGENT = 'GoldAS-CRM-FIFA-watch/1.0 (a weekly read of FIFA index pages; no PDF downloads)';
const FETCH_TIMEOUT_MS = 20000;
const IN_FORCE_LOOKBACK_DAYS = 14;
const STATUTES_MONTH = '06';
const NAMES_SHOWN = 4;
const DAY_MS = 86400000;

/** The HTML of an index page, or null. Plain GET, no retry through another service. */
async function defaultFetchPage(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' }, signal: ctrl.signal, redirect: 'follow' });
    return res.ok ? await res.text() : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

const DATE_DMY = /\b(\d{1,2})[./](\d{1,2})[./](20\d{2})\b/;
const DATE_WORDS = /\b(\d{1,2}\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20\d{2})\b/i;
/** A day (YYYY-MM-DD) written in a piece of text, or ''. */
function dayIn(text) {
  const s = String(text || '');
  const dmy = DATE_DMY.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const w = DATE_WORDS.exec(s);
  return w ? editionDay(w[0]) : '';
}
const circularIn = (s) => { const m = /circular[\s_-]*(?:no\.?|letter|number)?[\s_-]*(\d{3,4})/i.exec(String(s || '')); return m ? Number(m[1]) : null; };
const isDocLink = (href, text) => /\.pdf(\?|#|$)/i.test(href) || /digitalhub\.fifa\.com/i.test(href) || /\b(circular|regulations?|guide|commentary)\b/i.test(text);

/**
 * The documents an index page lists: [{ url, title, day, circularNo, edition }].
 * Links to PDFs (FIFA's digital hub) and links named as a regulation,
 * circular or guide; the date is looked for in the link and in its row.
 */
function parseList(html, base) {
  const $ = cheerio.load(String(html || ''));
  const seen = new Set();
  const out = [];
  $('a[href]').each((_, a) => {
    const el = $(a);
    let url;
    try { url = new URL(el.attr('href'), base).toString(); } catch { return; }
    if (!/^https:\/\//.test(url)) return;
    const title = (el.attr('title') || el.text() || '').replace(/\s+/g, ' ').trim();
    if (!title || title.length < 6 || !isDocLink(url, title) || seen.has(url)) return;
    seen.add(url);
    const row = el.closest('li, tr, article, .article, p, div').first().text().replace(/\s+/g, ' ').trim();
    const day = dayIn(title) || dayIn(row);
    const edition = (DATE_WORDS.exec(title) || [])[0] || '';
    out.push({ url, title: title.slice(0, 300), day, circularNo: circularIn(title) || circularIn(url), edition });
  });
  return out;
}
const hashOf = (items) => crypto.createHash('sha256').update(items.map((x) => x.url).sort().join('\n')).digest('hex');

/** What a change touches, as short lines for a finding and the message. */
function touchLines(t) {
  const out = [];
  if (t.deals.length) out.push({ kind: 'deals', count: t.deals.length, names: [...new Set(t.deals.map((d) => d.player).filter(Boolean))].slice(0, NAMES_SHOWN) });
  if (t.players.length) out.push({ kind: 'players', count: t.players.length, names: t.players.map((p) => p.name).filter(Boolean).slice(0, NAMES_SHOWN) });
  t.screens.forEach((s) => out.push({ kind: 'screen', path: s }));
  return out;
}
const SCREEN_HE = { '/fifa/calculator': 'מחשבון פיצויי האימון', '/fifa/eligibility': 'בדיקת הזכאות לנבחרת', '/fifa/windows': 'חלונות ההעברות' };
const touchHe = (touches) => {
  if (!touches || !touches.length) return 'לא סווג עדיין';
  return touches.map((x) => {
    if (x.kind === 'deals') return `${x.count} עסקאות פתוחות${x.names.length ? ` (${x.names.join(', ')})` : ''}`;
    if (x.kind === 'players') return `${x.count} שחקנים${x.names.length ? ` (${x.names.join(', ')})` : ''}`;
    return SCREEN_HE[x.path] || x.path;
  }).join(', ');
};

/** The weekly message to the admins: one line per change, then what was not read. */
function messageOf(changes) {
  const lines = [`ספריית FIFA: ${changes.length === 1 ? 'שינוי אחד' : `${changes.length} שינויים`} השבוע`];
  changes.forEach((c, i) => {
    lines.push(`${i + 1}. ${c.he}${c.url ? ` ${c.url}` : ''}`);
    if (c.touches) lines.push(`   נוגע ל: ${touchHe(c.touches)}`);
  });
  if (changes.some((c) => c.unread)) lines.push('עוד לא קראתי את המסמכים. כדי שאקרא, צריך להעלות את ה-PDF לספרייה.');
  return lines.join('\n');
}

/** Players and open deals, for what a change touches. */
async function loadData(db, today) {
  const [players, deals] = await Promise.all(['players', 'deals'].map(async (c) => (await db.collection(c).get()).docs.map((d) => ({ id: d.id, ...d.data() }))));
  return { players, deals, today };
}

/** Admins who can be written to on WhatsApp now. */
async function adminRecipients(db) {
  const { whatsappRecipients } = require('./golda-identity.js');
  const users = (await db.collection('app_users').get()).docs.map((d) => ({ id: d.id, email: d.id, ...d.data() }));
  return whatsappRecipients(users).filter((u) => u.role === 'admin' && u.phone);
}

/**
 * One weekly run (fifa-watch-background). Options for tests: fetchPage(url) →
 * html | null, send(u, body) → { state }, sources.
 * Answers { sources: [{ id, ok, listed, note }], findings, sent }.
 */
async function runWatch(db, now = new Date(), job = null, { fetchPage = defaultFetchPage, send = null, sources = SOURCES } = {}) {
  const today = israelDate(now);
  const library = await listDocuments(db, { today });
  const knownPdf = new Set(library.map((r) => r.pdfUrl).filter(Boolean));
  const changes = [];
  const report = [];
  let data = null;
  const touchesFor = async (topics) => {
    if (!topics.length) return [];
    data = data || await loadData(db, today);
    return touchLines(touchedBy(topics, data));
  };

  for (const src of sources) {
    const ref = watchCol(db).doc(src.id);
    const before = await ref.get();
    const prev = before.exists ? before.data() : null;
    const html = await fetchPage(src.url);
    const items = html ? parseList(html, src.url) : [];
    if (!items.length) {
      // Unreadable or empty: nothing is compared and nothing changes but the note.
      const note = html ? 'empty' : 'unreadable';
      await ref.set({ url: src.url, name: src.name, lastCheckedAt: now.toISOString(), lastOk: false, lastNote: note }, { merge: true });
      report.push({ id: src.id, ok: false, listed: 0, note });
      if (job) job.note(`${src.id}: could not read the list this week (${note})`);
      continue;
    }
    if (prev && Array.isArray(prev.items)) {
      const was = new Set(prev.items.map((x) => x.url));
      const is = new Set(items.map((x) => x.url));
      for (const it of items.filter((x) => !was.has(x.url) && !knownPdf.has(x.url))) {
        const same = library.filter((r) => titleKey(r.title) && titleKey(r.title) === titleKey(it.title))
          .sort((a, b) => String(b.inForceFrom || b.issuedOn || '').localeCompare(String(a.inForceFrom || a.issuedOn || '')))[0];
        const topics = same ? (same.topics || []) : topicsOfTitle(it.title);
        const touches = await touchesFor(topics);
        if (same) {
          const he = `מהדורה חדשה: ${it.title}${it.edition && !it.title.includes(it.edition) ? ` (${it.edition})` : ''} (מחליף את ${same.edition || same.title})`;
          changes.push({ key: `edition:${it.url}`, title: `New edition: ${it.title}`, detail: `Listed on ${src.name}. It would supersede the library row "${same.title}, ${same.edition}". ${it.url}`, he, url: it.url, touches, unread: true, severity: 'warning' });
        } else {
          const kind = it.circularNo ? `חוזר חדש: Circular no. ${it.circularNo},` : 'מסמך חדש:';
          changes.push({ key: `new:${it.url}`, title: `New on FIFA's list: ${it.title}`, detail: `Listed on ${src.name}${it.day ? ` (${it.day})` : ''}. ${it.url}`, he: `${kind} ${it.title}`, url: it.url, touches: topics.length ? touches : null, unread: true, severity: 'info' });
        }
      }
      for (const gone of prev.items.filter((x) => !is.has(x.url))) {
        changes.push({ key: `removed:${gone.url}:${today}`, title: `Removed from FIFA's list: ${gone.title}`, detail: `No longer listed on ${src.name}. ${gone.url}`, he: `הוסר מהרשימה של FIFA: ${gone.title}`, url: '', severity: 'info' });
      }
    }
    await ref.set({ url: src.url, name: src.name, items, hash: hashOf(items), lastCheckedAt: now.toISOString(), lastOk: true, lastNote: prev ? '' : 'baseline' }, { merge: true });
    report.push({ id: src.id, ok: true, listed: items.length, note: prev ? '' : 'baseline' });
    if (job) job.note(`${src.id}: ${items.length} listed${prev ? '' : ' (first run: recorded, nothing reported)'}`);
  }

  // Library editions whose day has come.
  const since = israelDate(new Date(now.getTime() - IN_FORCE_LOOKBACK_DAYS * DAY_MS));
  for (const r of library.filter((x) => x.inForceFrom && x.inForceFrom <= today && x.inForceFrom > since)) {
    const touches = await touchesFor(r.topics || []);
    changes.push({ key: `inforce:${r.id}`, title: `Now in force: ${r.title}, ${r.edition}`, detail: `In force from ${r.inForceFrom}; earlier editions of it are now marked superseded in the library.`, he: `נכנס לתוקף: ${r.title}, מהדורת ${r.edition}`, url: r.pdfUrl || r.pageUrl, touches, severity: 'warning' });
  }
  if (today.slice(5, 7) === STATUTES_MONTH) {
    changes.push({ key: `statutes-reminder:${today.slice(0, 4)}`, title: 'Check for a new edition of the FIFA Statutes', detail: 'The FIFA Congress usually meets in May, and no index page FIFA serves lists the Statutes\' editions. The library holds the May 2024 edition.', he: 'תזכורת שנתית: הקונגרס של FIFA מתכנס במאי. כדאי לבדוק אם יצאה מהדורה חדשה של התקנון (Statutes)', url: 'https://inside.fifa.com/legal/documents', severity: 'info' });
  }

  // Findings once per key; only what is new this run goes in the message.
  const added = [];
  for (const c of changes) {
    const r = await addFinding(db, { key: c.key, source: SOURCE, title: c.title, detail: c.detail, touches: c.touches || [], severity: c.severity }, now);
    if (r.added) added.push(c);
  }
  let sent = 0;
  if (added.length) {
    const body = messageOf(added);
    const recipients = await adminRecipients(db);
    const deliver = send || ((u, text) => require('./wa-outbox.js').deliver(db, { to: u.phone, body: text, kind: 'fifa_library' }, { now: now.getTime() }));
    for (const u of recipients) {
      try { await deliver(u, body); sent++; } catch (e) { if (job) job.note(`message failed (${(e && e.name) || 'error'})`); }
    }
  }
  if (job) job.note(`${added.length} new findings, ${sent} messages`);
  return { sources: report, findings: added.length, sent };
}

module.exports = { runWatch, watchCol, WATCH, SOURCES, parseList, messageOf, dayIn, USER_AGENT };
