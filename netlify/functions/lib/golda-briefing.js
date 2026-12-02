// Golda's morning briefing and her urgent alerts, as WhatsApp text. Built
// from the same alerts engine the Home screen, Notifications and the daily
// email use, so everyone reads the same facts; no model call is needed.
const { israelDate, addDays, factText, quietText } = require('@goldas/domain');

const fmtDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${m[3]}/${m[2]}` : String(s || ''); };
const APP = 'https://goldas-crm.netlify.app';

const SECTION = {
  job_failed: 'נכשל בלילה',
  sync_mismatch: 'הסנכרון לא קישר משחקים',
  deal_stale: 'עסקאות שמחכות יותר מדי',
  contract: 'חוזים שמסתיימים',
  repr: 'הסכמי ייצוג שמסתיימים',
  passport: 'דרכונים שפגים',
  requirement_expired: 'דרישות מועדון שפגו',
  task_overdue: 'משימות',
  birthday: 'ימי הולדת',
  payment_late: 'תשלומים באיחור',
  payment_due: 'תשלומים שצפויים השבוע',
  injury_return: 'פציעות: מועד החזרה עבר',
  injury_repeat: 'פציעות חוזרות',
  plan_review: 'תוכניות פיתוח לסקירה',
};
// Payment alerts reach this list only for a reader who may see money (computeAlerts money: can(role, 'money')).
const ORDER = ['job_failed', 'payment_late', 'sync_mismatch', 'deal_stale', 'contract', 'repr', 'passport', 'injury_return', 'injury_repeat', 'requirement_expired', 'task_overdue', 'plan_review', 'payment_due', 'birthday'];

const line = (a) => `• ${a.subject.name}: ${a.proof.he}${a.dueDate && a.type !== 'birthday' ? ` (${fmtDate(a.dueDate)})` : ''}`;

/** A project's lines in the writer's language: its facts when it carries them, else its lines as they are. */
function projectLines(p, lang) {
  const f = p && p.facts;
  if (f && (Array.isArray(f.moved) || Array.isArray(f.waiting))) {
    return [...(f.moved || []), ...(f.waiting || [])].map((x) => { try { return factText(x, lang); } catch { return ''; } }).filter(Boolean);
  }
  return [...(p.moved || []), ...(p.waiting || [])];
}

/**
 * buildBriefing({ name, alerts, games, goldaActions, projects, now, lang })
 *   alerts        the engine's alert list (matches included; they go under "today")
 *   games         [{ date, time, title, sub }] today's matches and trainings, sorted
 *   goldaActions  how many changes Golda made in the last 24 hours
 *   projects      [{ id, title, moved[], waiting[], quiet, facts }] the person's projects with
 *                 something to say (lib/golda-project-run.js forBriefing); no section when empty.
 *                 moved/waiting are English lines for the model; this template has no model, so it
 *                 puts facts { moved[], waiting[] } in the writer's language (factText), and falls
 *                 back to the lines only for a project that carries no facts.
 *   lang          the writer's language for those facts (he, en, ar; English for any other); 'he' by default
 *   offers        (wave 4) [{ id, club, players[], subject, date }] offers from mail waiting for an admin
 *                 (lib/golda-offers.js forBriefing); no section when empty
 *   media         (wave 4) [{ playerId, player, title, host, url, kind, tone, date }] mentions found in the
 *                 last day (lib/golda-media.js forBriefing); no section when empty
 */
function buildBriefing({ name = 'לו', alerts = [], games = [], goldaActions = 0, projects = [], offers = [], media = [], now = new Date(), lang = 'he' }) {
  const today = israelDate(now);
  const out = [`*בוקר טוב, ${name}* ☀️ ${fmtDate(today)}`];
  const todays = games.filter((g) => g.date === today);
  out.push('');
  out.push(todays.length ? `*היום:*` : '*היום:* אין משחקים או אימונים.');
  for (const g of todays.slice(0, 8)) out.push(`• ${g.time ? `${g.time} · ` : ''}${g.title}${g.sub ? ` · ${g.sub}` : ''}`);
  if (todays.length > 8) out.push(`…ועוד ${todays.length - 8}`);

  const rest = alerts.filter((a) => a.type !== 'match');
  if (!rest.length) out.push('', '*דורש פעולה:* כלום. יום שקט 🙂');
  else {
    out.push('', `*דורש פעולה (${rest.length}):*`);
    for (const type of ORDER) {
      const list = rest.filter((a) => a.type === type);
      if (!list.length) continue;
      out.push(`_${SECTION[type]}_`);
      for (const a of list.slice(0, 5)) out.push(line(a));
      if (list.length > 5) out.push(`…ועוד ${list.length - 5}`);
    }
  }
  const told = (Array.isArray(projects) ? projects : []).filter((p) => p && ((p.moved || []).length || (p.waiting || []).length || p.quiet));
  if (told.length) {
    out.push('', '*פרויקטים:*');
    for (const p of told.slice(0, 6)) {
      out.push(`_${p.title}_`);
      for (const l of projectLines(p, lang).slice(0, 6)) out.push(`• ${l}`);
      if (p.quiet && !(p.moved || []).length && !(p.waiting || []).length) out.push(`• ${quietText(lang)}`);
    }
  }
  const waiting = (Array.isArray(offers) ? offers : []).filter((o) => o && (o.club || o.subject));
  if (waiting.length) {
    out.push('', '*הצעות ממייל שמחכות לך:*');
    for (const o of waiting.slice(0, 5)) {
      const who = (Array.isArray(o.players) ? o.players : []).filter(Boolean).join(', ');
      out.push(`• ${[o.club, who, o.subject, o.date ? fmtDate(o.date) : ''].filter(Boolean).join(' · ')}`);
    }
  }
  const mentions = (Array.isArray(media) ? media : []).filter((m) => m && m.title && m.url);
  if (mentions.length) {
    out.push('', '*בתקשורת:*');
    for (const m of mentions.slice(0, 5)) out.push(`• ${m.player ? `${m.player}: ` : ''}${m.kind === 'rumour' ? 'שמועה: ' : ''}${m.title}${m.host ? ` (${m.host})` : ''} ${m.url}`);
  }
  out.push('', goldaActions ? `ב-24 השעות האחרונות ביצעתי ${goldaActions === 1 ? 'שינוי אחד' : `${goldaActions} שינויים`} במערכת.` : 'ב-24 השעות האחרונות לא ביצעתי שינויים במערכת.');
  out.push(`הכל בבית: ${APP}/home/today`);
  return out.join('\n');
}

/** The alerts worth a message of their own, the hour they appear. */
function urgentAlerts(alerts) {
  return alerts.filter((a) => a.type === 'job_failed'
    || ((a.type === 'contract' || a.type === 'repr' || a.type === 'passport') && (a.overdue || a.days <= 7))
    || (a.type === 'birthday' && a.age === 18 && a.days === 0));
}

/**
 * What a phone notification carries and urgentAlerts does not (lib/push.js:
 * a deal stuck far too long, a task past its day, a payment past its day).
 * Golda tells them here too, with or without a phone registered, so nobody
 * has to install anything to hear of them and both ways run together.
 * A task goes to its owner only, as on the phone.
 */
const PHONE_ONLY = new Set(['deal_stale', 'task_overdue', 'payment_late']);
function phoneOnlyAlerts(alerts, email, ownerEmail = '') {
  const me = String(email || '').toLowerCase();
  return alerts.filter((a) => a.severity === 'critical' && PHONE_ONLY.has(a.type)
    && (a.type !== 'task_overdue' || String(a.record?.owner || ownerEmail).toLowerCase() === me));
}

const URGENT_LINES = 8;
function buildUrgent(name, alerts) {
  const head = alerts.length === 1 ? `*${name}, שימי לב* ⚠️` : `*${name}, ${alerts.length} דברים שדורשים תשומת לב* ⚠️`;
  // The first message after a quiet stretch can hold many; the screen has them all.
  const lines = alerts.slice(0, URGENT_LINES).map(line);
  if (alerts.length > URGENT_LINES) lines.push(`…ועוד ${alerts.length - URGENT_LINES}`);
  return [head, ...lines, '', `פרטים: ${APP}/notifications`].join('\n').replace('שימי לב', name === 'לו' ? 'שים לב' : 'שימו לב');
}

/**
 * Operations alerts for the admins, from what the system already records:
 *   - a job whose last two runs both failed (one failure is an ordinary alert);
 *   - the ScraperAPI quota at 80% or more;
 *   - the Israeli fixtures sync silent too long (quietHours);
 *   - a team page whose only readable copy is stale;
 *   - no good backup for more than a week;
 *   - last night's quality test fell sharply (lib/golda-eval.js), to the owner
 *     only (ownerOnly) and once for that night's run.
 * Each has a key that repeats once a day at most.
 */
const IFA_QUIET_HOURS = require('./ifa-exa.js').quietHours();

function opsAlerts({ jobs = [], ifaSync = null, scraper = null, backups = null, qualityTest = null, now = new Date() }) {
  const out = [];
  const today = israelDate(now);
  // Last night's quality test fell sharply (lib/golda-eval.js dropOf): once, to the owner only.
  const drop = qualityTest ? require('./golda-eval.js').dropOf(qualityTest) : null;
  if (drop && drop.date === addDays(today, -1)) {
    out.push({ key: `evaldrop|${drop.date}`, ownerOnly: true, text: `• הבדיקה הלילית של גולדה ירדה מ-${drop.from}% ל-${drop.to}% (${drop.failed} שאלות נכשלו). פרטים במסך הניהול ← מכסות.` });
  }
  // No good, checked backup for more than a week (the schedule is weekly).
  if (backups) {
    const h = require('./backup.js').backupHealth(backups, now.getTime());
    if (!h.ok) out.push({ key: `backup|${today}`, text: `• ${h.lastGoodAt ? `הגיבוי התקין האחרון של המערכת הוא מלפני ${h.ageDays} ימים` : 'אין למערכת אף גיבוי תקין'}. כדאי ללחוץ "גבה עכשיו" במסך הניהול ← גיבויים.` });
  }
  const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v ? Date.parse(v) || 0 : 0);
  const byName = {};
  for (const j of [...jobs].sort((a, b) => ms(b.startedAt) - ms(a.startedAt))) (byName[j.name] = byName[j.name] || []).push(j);
  for (const [name, runs] of Object.entries(byName)) {
    if (name === 'golda') continue;
    if (runs.length >= 2 && runs[0].status === 'error' && runs[1].status === 'error') {
      out.push({ key: `job2|${name}|${today}`, text: `• העבודה "${name}" נכשלה פעמיים ברצף: ${String(runs[0].error || '').slice(0, 100)}. כדאי לבדוק במסך הניהול ← בריאות.` });
    }
  }
  if (scraper && scraper.requestLimit && scraper.requestCount / scraper.requestLimit >= 0.8) {
    const pct = Math.round((scraper.requestCount / scraper.requestLimit) * 100);
    out.push({ key: `scraper80|${scraper.nextReset || today.slice(0, 7)}`, text: `• מכסת ScraperAPI ב-${pct}% (${scraper.requestCount}/${scraper.requestLimit})${scraper.nextReset ? `, מתאפסת ב-${fmtDate(scraper.nextReset)}` : ''}. מעקב TM ייעצר לבד כשיישארו 200 קרדיטים לסנכרון המשחקים.` });
  }
  // The Israeli fixtures are read by the server every morning (lib/ifa-exa.js),
  // which updates app_meta/ifaBrowserSync; quiet means it did not publish.
  const last = ifaSync ? Math.max(ms(ifaSync.lastRunAt), ms(ifaSync.lastSuccessAt)) : 0;
  if (ifaSync && last && now.getTime() - last > IFA_QUIET_HOURS * 3600000) {
    const hours = Math.round((now.getTime() - last) / 3600000);
    const why = ifaSync.lastRefused?.summary?.refused ? ` הסיבה האחרונה: ${String(ifaSync.lastRefused.summary.refused[0] || '').slice(0, 80)}.` : '';
    out.push({ key: `ifa36|${today}`, text: `• סנכרון ההתאחדות לא פורסם ${hours} שעות.${why} פרטים במסך הניהול ← בריאות.` });
  }
  // The copy of a team page the server could read stops at an old result, so
  // that team's dates may be wrong (lib/ifa-exa.js isStaleCopy).
  const stale = Array.isArray(ifaSync?.staleCopies) ? ifaSync.staleCopies : [];
  if (stale.length) {
    const names = [...new Set(stale.map((s) => s.name))];
    out.push({ key: `ifastale|${today}`, text: `• ייתכן שמועדי המשחקים של ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` ועוד ${names.length - 3}` : ''} לא מעודכנים: העותק של דף ההתאחדות שהשרת הצליח לקרוא ישן (תוצאה אחרונה ${fmtDate(stale[0].lastResult)}). כדאי לבדוק מול אתר ההתאחדות.` });
  }
  return out;
}

function buildOps(name, items) {
  return [`*${name}, עדכון תפעולי* 🔧`, ...items.map((i) => i.text), '', `${APP}/admin`].join('\n');
}

module.exports = { buildBriefing, urgentAlerts, phoneOnlyAlerts, buildUrgent, opsAlerts, buildOps, fmtDate };
