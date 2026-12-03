// Golda's deal desk (package D of the FIFA wave):
//
// 1. deal_simulate: runs simulateDeal from the shared domain (the same
//    function the /fifa/simulator screen runs), card by card: the window,
//    training compensation and solidarity (package A's engines), the totals as
//    plain arithmetic on those, the documents (the checklist), regulation
//    pointers (lib/regulations.js) and, only for whoever may see money, the
//    agency's commission. Nothing is saved.
// 2. transfer_checklist: a deal's international transfer checklist with the
//    window countdown (package B's periodStatus). Reading is for every role;
//    ticking an item or setting the move is an edit, written on the deal itself
//    (deal.transferChecklist) with a line in the audit log.
// 3. openChecklistDeals(data, association): pure, for the closing-window
//    message (lib/transfer-windows.js, wired at the merge step).
// 4. checklistFindings(db, now): a deal with open items 7, 3 or 1 days before
//    its window closes becomes a finding (lib/fifa-findings.js), once per deal
//    and mark. Run by a scheduled job (wired at the merge step).
//
// Every rule comes from the engines with its document, edition, article, link
// and status, and every answer ends with DISCLAIMER from lib/regulations.js.
// Registered through lib/golda-fifa.js.
const domain = require('@goldas/domain');
const { can, israelDate, daysBetween, isClosedStage, playerName, checklistAssociationOf, dealChecklistInput, checklistFor, checklistProgress, checklistCountdown, checklistMark, simulateDeal, formatMoney } = domain;
const { DISCLAIMER, regulationFlags } = require('./regulations.js');
const { loadWindows } = require('./fifa-windows.js');
const { addFinding } = require('./fifa-findings.js');

const APP = 'https://goldas-crm.netlify.app';
const dealLink = (id) => `${APP}/market/deals?deal=${id}`;
const simulatorLink = (id) => `${APP}/fifa/simulator${id ? `?deal=${id}` : ''}`;
const MOVE_TYPES = ['permanent', 'loan', 'free', 'first_professional'];
const PLAYER_STATUSES = ['amateur', 'professional', 'out_of_contract'];
const CATEGORIES = ['I', 'II', 'III', 'IV'];
const NOTE_MAX = 300;
const CRITICAL_MARK = 1;

const dmy = (d) => (d ? `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.${d.slice(0, 4)}` : '');
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const live = (d) => d && !d.deletedAt;
const all = async (db, col) => (await db.collection(col).get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter(live);
const one = async (db, col, id) => {
  if (!id) return null;
  const s = await db.collection(col).doc(String(id)).get();
  return s.exists && live(s.data()) ? { id: s.id, ...s.data() } : null;
};

// ── What the engines need, from the records ─────────────────────────────────

/** The real engines; a test passes fakes for A and B. */
const realDeps = (associations) => ({
  trainingCompensation: domain.trainingCompensation, solidarityContribution: domain.solidarityContribution,
  periodStatus: domain.periodStatus, checklistFor: domain.checklistFor, associations,
});

const windowCategoryOf = (player) => (player && String(player.gender || '') === 'Women' ? 'women' : 'men');

/** periodStatus guarded: before package B's engine is in place (or with no data) the countdown is unknown. */
function statusOf(deps, association, category, today) {
  if (!association) return null;
  try { return deps.periodStatus(deps.associations, { association, category, today }); } catch { return null; }
}

/**
 * Everything the checklist of one deal shows: the move as saved (or as the
 * records suggest, through the domain's dealChecklistInput, the same reading
 * as the screen), the items, the ticks, the progress and the countdown.
 */
function dealChecklist({ deal, player = null, club = null, deps, today }) {
  const saved = deal.transferChecklist || {};
  const { input, association, age, assumed } = dealChecklistInput({
    saved, dob: player && player.dob, playerCountry: player && player.leagueCountry, clubCountry: club && club.country, associations: deps.associations, today,
  });
  const items = checklistFor(input);
  const progress = checklistProgress(items, saved);
  const status = statusOf(deps, association, windowCategoryOf(player), today);
  const countdown = checklistCountdown(status, today, saved.expectedRegistration || null);
  return { saved, input, items, progress, countdown, association, age, assumed };
}

// ── Hebrew text (Golda renders it in the language of the conversation) ──────

const STATUS_HE = { verified: 'נבדק בנוסח הרשמי', guidance: 'לפי מרכז העזרה של FIFA, שאינו התקנון', unverified: 'לא נבדק במקור', not_read: 'לא נקרא', practice: 'נוהג של הסוכנות, לא תקנה' };
const MISSING_HE = {
  'player.dateOfBirth': 'תאריך הלידה של השחקן', career: 'היסטוריית הרישום של השחקן (מועדון, התאחדות, מתאריך, עד תאריך, חובב או מקצוען)',
  expectedRegistration: 'תאריך הרישום הצפוי', 'destination.association': 'ההתאחדות של המועדון החדש (קוד FIFA)',
  'destination.category': 'קטגוריית האימון של המועדון החדש (I עד IV)', fee: 'דמי ההעברה והמטבע', formerAssociation: 'ההתאחדות של המועדון הקודם',
  'commission.percent': 'אחוז העמלה של הסוכנות', 'fee or contract.salary': 'דמי העברה או שכר', 'contract.currency': 'מטבע השכר', 'contract.months': 'אורך החוזה בחודשים',
};
const missingHe = (list) => list.map((k) => MISSING_HE[k] || k).join(', ');
const sourceHe = (s) => (s ? `${s.document}${s.edition ? `, מהדורת ${s.edition}` : ''}${s.article ? `, ${s.article}` : ''}, נקרא ב-${dmy(s.readOn)} (${STATUS_HE[s.status] || s.status}). ${s.url}` : STATUS_HE.practice);

function countdownHe(cd) {
  const itc = `${cd.itc.note} (${sourceHe(cd.itc.source)})`;
  if (cd.state === 'open') {
    return [
      `החלון פתוח ונסגר ב-${dmy(cd.closes)}: נשארו ${cd.daysLeft} ימים.`,
      cd.conflict ? `המקורות לא מסכימים על התאריכים${cd.displayedCloses ? ` (FIFA מציגה סגירה ב-${dmy(cd.displayedCloses)})` : ''}; הספירה לפי התאריך הזהיר.` : '',
      cd.target ? `יעד מוצע: ${dmy(cd.target)}, ${domain.CHECKLIST_BUFFER_DAYS} ימים לפני הסגירה. זה מרווח של הסוכנות, לא כלל.` : '',
      itc,
    ].filter(Boolean).join(' ');
  }
  if (cd.state === 'closed' && cd.opens) return `החלון סגור היום ונפתח ב-${dmy(cd.opens)} (בעוד ${cd.daysToOpen} ימים).${cd.conflict ? ' המקורות לא מסכימים על התאריכים; הספירה לפי התאריך הזהיר.' : ''} ${itc}`;
  if (cd.state === 'after') return 'אין חלון פתוח או עתידי רשום להתאחדות הזאת. יש חריגים בסעיף 6 של ה-RSTP; זו רק הפניה.';
  return 'אין אצלי תאריכי חלון להתאחדות הזאת, אז אין ספירה לאחור.';
}

function checklistText(c, deal) {
  const ticks = (c.saved && c.saved.items) || {};
  const lines = [
    `רשימת מסמכים להעברה: ${deal.playerName || ''} ↔ ${deal.clubName || ''} (${c.progress.done}/${c.progress.total} סומנו).`,
    countdownHe(c.countdown),
    ...c.items.map((i, n) => `${n + 1}. ${ticks[i.id] && ticks[i.id].done ? '✓' : '○'} ${i.label}${i.note ? `. ${i.note}` : ''}. מקור: ${sourceHe(i.source)}`),
    ...(c.assumed.length ? [`לא נשמר בעסקה ונלקח כברירת מחדל: ${c.assumed.join(', ')}.`] : []),
    DISCLAIMER,
  ];
  return lines.join('\n');
}

const money = (n, cur) => (n === null || n === undefined ? '—' : formatMoney(n, cur));

function simulationText(sim, input) {
  const out = [`סימולציה (לא נשמר דבר): ${input.player.name || ''} ← ${input.destination.club || ''} (${input.destination.association || '?'}). הערכה בלבד, לא קביעה משפטית.`];
  for (const c of sim.cards) {
    const head = { window: 'חלון', training: 'פיצויי אימון', solidarity: 'סולידריות', totals: 'סיכום', documents: 'מסמכים', regulations: 'הפניות לתקנות', commission: 'עמלת הסוכנות' }[c.part];
    if (c.error) { out.push(`${head}: לא חושב (${c.error}).`); continue; }
    if (!c.ready) { out.push(`${head}: חסר ${missingHe(c.missing)}.`); continue; }
    const d = c.data;
    if (c.part === 'window') {
      const on = d.onExpected;
      out.push(`${head}: במועד הרישום הצפוי ${dmy(input.expectedRegistration)} החלון ${{ open: 'פתוח', closed: 'סגור', after: 'אחרי החלון', unknown: 'לא ידוע' }[on.state] || on.state}. היום: ${countdownHe(d.today)}`);
    } else if (c.part === 'training') {
      d.runs.forEach((r) => out.push(`${head}, קטגוריה ${r.category}: ${r.result.due ? money(r.result.total, r.result.currency) : `לא חל (${r.result.reason || ''})`}.`));
      if (d.bothCategories) out.push('הקטגוריה של המועדון לא רשומה; מועדון ישראלי יכול להיות III או IV, אז מוצגות שתיהן.');
    } else if (c.part === 'solidarity') {
      out.push(d.noCompensation ? `${head}: אין דמי העברה, אז אין מה לחלק.` : `${head}: ${money(d.result.pot, d.result.currency)} מתוך ${money(d.result.base, d.result.currency)}; לא מחולק: ${money(d.result.unallocated, d.result.currency)}.`);
    } else if (c.part === 'totals') {
      d.buyer.forEach((b) => out.push(`המועדון הקונה${b.category ? ` (קטגוריה ${b.category})` : ''}: דמי העברה ${money(b.fee, d.currency)} + פיצויי אימון ${money(b.training, b.trainingCurrency || d.currency)} = ${b.total === null ? 'לא מחושב (חסר רכיב או מטבעות שונים)' : money(b.total, d.currency)}.`));
      out.push(`המועדון המוכר: ${money(d.seller.fee, d.currency)} פחות סולידריות ${money(d.seller.solidarity, d.currency)} = ${money(d.seller.total, d.currency)}.`);
    } else if (c.part === 'documents') {
      out.push(`${head}: ${d.items.length} פריטים (${d.international ? 'בינלאומי' : 'בתוך התאחדות אחת'}${d.minor ? ', מתחת ל-18' : ''}); transfer_checklist מציג אותם.`);
    } else if (c.part === 'regulations') {
      d.pointers.forEach((p) => out.push(`הפניה: ${sourceHe(p.source)}`));
      if (d.server) d.server.flags.forEach((f) => out.push(f.text));
    } else if (c.part === 'commission') {
      d.results.forEach((r) => out.push(r.ok ? `${head}: ${money(r.total, r.currency)} (${r.percent}%)` : `${head}: חסר ${r.missing.join(', ')}`));
    }
  }
  out.push(DISCLAIMER);
  return out.join('\n');
}

// ── The tools ───────────────────────────────────────────────────────────────

const CAREER_ROW = {
  type: 'object',
  properties: {
    club: { type: 'string' }, association: { type: 'string', description: 'FIFA code: ISR, GER...' },
    from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD, empty while still there' },
    status: { type: 'string', enum: ['amateur', 'professional'] }, loan: { type: 'boolean' }, category: { type: 'string', enum: CATEGORIES },
  },
  required: ['club', 'association', 'from', 'status'],
};

const TOOL_DEFS = [
  { name: 'deal_simulate', description: 'Simulate one scenario of a deal, card by card: the registration window on the expected date (and the countdown from today), a training compensation estimate (RSTP Annexe 4) and the solidarity 5% and its split (Annexe 5), the totals (fee + training compensation for the buyer, fee - solidarity for the seller; plain arithmetic, currencies never added), the documents the move needs, regulation pointers, and for admins only the agency commission. Pass dealId (or playerId) and the scenario: association (FIFA code of the new club), clubCategory (I-IV; leave empty for an Israeli club whose category is unknown: both III and IV are shown), moveType, fee and currency, expectedRegistration, career rows (from the writer; never invent them). A card that lacks a fact says which: ask for it. Nothing is saved. Call twice to compare two scenarios.',
    input_schema: {
      type: 'object',
      properties: {
        dealId: { type: 'string' }, playerId: { type: 'string' },
        club: { type: 'string' }, association: { type: 'string' }, clubCategory: { type: 'string', enum: CATEGORIES },
        moveType: { type: 'string', enum: MOVE_TYPES }, playerStatus: { type: 'string', enum: PLAYER_STATUSES },
        fee: { type: 'number' }, currency: { type: 'string', enum: ['EUR', 'USD', 'GBP', 'ILS'] },
        instalments: { type: 'array', items: { type: 'object', properties: { amount: { type: 'number' }, dueOn: { type: 'string' } }, required: ['amount'] } },
        expectedRegistration: { type: 'string', description: 'YYYY-MM-DD' }, formerAssociation: { type: 'string' },
        contractMonths: { type: 'number' }, salary: { type: 'number' }, salaryCurrency: { type: 'string', enum: ['EUR', 'USD', 'GBP', 'ILS'] }, salaryPeriod: { type: 'string', enum: ['month', 'year', 'season'] },
        commissionPercent: { type: 'number', description: 'admins only' }, commissionCount: { type: 'integer' }, commissionEveryMonths: { type: 'integer' },
        career: { type: 'array', items: CAREER_ROW },
      },
      additionalProperties: false,
    } },
  { name: 'transfer_checklist', description: 'A deal\'s international transfer checklist (documents and steps, each with its source: RSTP Annexe 3 and art. 19, the FIFA Clearing House Regulations, FIFA Help Centre guidance, or agency practice) with the countdown to the new association\'s window closing (the cautious date when sources disagree). action show (default; every role), tick / untick an item (edit), or setup to save the move on the deal: moveType, association, expectedRegistration, playerStatus, international, withPayment (edit).',
    input_schema: {
      type: 'object',
      properties: {
        dealId: { type: 'string' }, action: { type: 'string', enum: ['show', 'tick', 'untick', 'setup'] }, item: { type: 'string', description: 'the item id, for tick / untick' }, note: { type: 'string' },
        moveType: { type: 'string', enum: MOVE_TYPES }, association: { type: 'string' }, expectedRegistration: { type: 'string', description: 'YYYY-MM-DD' },
        playerStatus: { type: 'string', enum: PLAYER_STATUSES }, international: { type: 'boolean' }, withPayment: { type: 'boolean' },
      },
      required: ['dealId'],
      additionalProperties: false,
    } },
];
// Reading for every role; the commission card (money) and ticking an item (edit) are checked inside the tools.
const READ = ['deal_simulate', 'transfer_checklist'];
const ACTIONS = {};

const RULE = 'Show each card as returned. Every number, date and percent comes from this result: no arithmetic of your own, no number from memory. Cite each rule with its document, edition, article, the day it was read and the link. A source with status guidance is FIFA Help Centre guidance ("לפי מרכז העזרה של FIFA, שאינו התקנון"); unverified or not_read: say it was not checked; practice: the agency\'s practice, no regulation. Say "הערכה" and never that a club must pay, is entitled, or that something is allowed or forbidden. When sources disagree on a window, show both and say the countdown uses the cautious date. A card that lists missing facts has no number: ask for them; never fill them from memory or the web. End with the disclaimer line, in the language of the conversation.';

/** The scenario of the simulator from a deal, a player and the tool's input. */
function scenarioOf(input, { player, deal, club, associations, today, money }) {
  const association = String(input.association || (deal && deal.transferChecklist && deal.transferChecklist.association) || checklistAssociationOf(associations, club && club.country) || '').toUpperCase();
  const saved = (deal && deal.transferChecklist) || {};
  const currency = input.currency || '';
  return {
    player: {
      ...(player ? { id: player.id, name: playerName(player) } : {}),
      ...(player && isDay(player.dob) ? { dateOfBirth: player.dob } : {}),
      ...(player && player.gender ? { gender: player.gender === 'Women' ? 'female' : 'male' } : {}),
      category: windowCategoryOf(player),
    },
    destination: { club: input.club || (deal && deal.clubName) || (club && club.name) || '', association, category: input.clubCategory || (club && CATEGORIES.includes(club.trainingCategory) ? club.trainingCategory : null) },
    moveType: input.moveType || saved.moveType || 'permanent',
    fee: Number.isFinite(input.fee) && input.fee > 0 && currency ? { amount: input.fee, currency, ...(Array.isArray(input.instalments) ? { instalments: input.instalments } : {}) } : null,
    expectedRegistration: input.expectedRegistration || saved.expectedRegistration || null,
    contract: Number.isFinite(input.salary) ? { months: input.contractMonths, salary: input.salary, currency: input.salaryCurrency || currency, salaryPeriod: input.salaryPeriod || 'month' } : null,
    career: Array.isArray(input.career) ? input.career.map((r) => ({ ...r, to: r.to || '' })) : [],
    today, money,
    formerAssociation: input.formerAssociation || null,
    playerStatus: input.playerStatus || saved.playerStatus || null,
    commission: money && Number.isFinite(input.commissionPercent) ? { percent: input.commissionPercent, count: input.commissionCount, everyMonths: input.commissionEveryMonths } : null,
  };
}

function tools(ctx) {
  const { db, identity = {}, role } = ctx;
  const allowed = ctx.can || (() => false);
  // The clock: a test passes ctx.now; Golda runs on the real one.
  const now = () => (ctx.now ? new Date(ctx.now) : new Date());
  const depsFor = (associations) => ({ ...realDeps(associations), ...(ctx.deps || {}), associations });
  const windows = async () => { try { return await loadWindows(db); } catch { return []; } };
  const by = identity.email || '';

  return {
    deal_simulate: async (input = {}) => {
      const today = israelDate(now());
      const money = allowed(role, 'money');
      // Its payments and commission (deal_money/{id}) feed the regulation pointers, for a role with 'money' only.
      const deal = await require('./deal-money.js').withMoney(db, await one(db, 'deals', input.dealId), role);
      if (input.dealId && !deal) throw new Error('deal not found');
      const player = await one(db, 'players', input.playerId || (deal && deal.playerId));
      if (input.playerId && !player) throw new Error('player not found');
      const club = deal ? await one(db, 'clubs', deal.clubId) : null;
      const associations = await windows();
      const scenario = scenarioOf(input, { player, deal, club, associations, today, money });
      const deps = depsFor(associations);
      // The regulation pointers of lib/regulations.js, for a deal like this one (nothing is written).
      deps.regulationFlags = () => {
        const hypothetical = { ...(deal || {}), stage: (deal && deal.stage) || 'Negotiation', closedAt: null, deletedAt: null, ...(scenario.expectedRegistration ? { expectedRegistration: scenario.expectedRegistration } : {}) };
        const r = regulationFlags({ player, deal: hypothetical, club, today, money, windows: associations });
        // Each flag's line without its own closing disclaimer: the answer ends with one.
        const text = (f) => f.line.split('\n').filter((l) => l !== DISCLAIMER).join(' ');
        return { flags: r.flags.map((f) => ({ id: f.id, text: text(f) })), notVerified: r.notVerified.map((n) => n.topic || n.id), missing: r.missing.map((m) => m.he) };
      };
      const sim = simulateDeal(scenario, deps);
      return {
        saved: false, today, ...(deal ? { dealId: deal.id, link: dealLink(deal.id) } : {}), simulator: simulatorLink(deal && deal.id),
        scenario: { ...scenario, career: scenario.career.length },
        cards: sim.cards, sources: sim.sources, notes: sim.notes, assumptions: sim.assumptions,
        ...(money ? {} : { commission: 'Not shown: the agency commission is for admins only.' }),
        text: simulationText(sim, scenario), rule: RULE, disclaimer: DISCLAIMER,
      };
    },

    transfer_checklist: async (input = {}) => {
      const today = israelDate(now());
      const action = input.action || 'show';
      if (!['show', 'tick', 'untick', 'setup'].includes(action)) throw new Error('action is show, tick, untick or setup');
      const ref = db.collection('deals').doc(String(input.dealId || ''));
      const deal = await one(db, 'deals', input.dealId);
      if (!deal) throw new Error('deal not found');
      const [player, club, associations] = await Promise.all([one(db, 'players', deal.playerId), one(db, 'clubs', deal.clubId), windows()]);
      const deps = depsFor(associations);
      let current = deal;
      if (action !== 'show') {
        if (!allowed(role, 'edit')) throw new Error(`${identity.name || 'the writer'} is a ${role || 'viewer'} and may not change a checklist`);
        const before = deal.transferChecklist || {};
        const next = { ...before, items: { ...(before.items || {}) } };
        if (action === 'setup') {
          if (input.moveType) { if (!MOVE_TYPES.includes(input.moveType)) throw new Error(`moveType is one of ${MOVE_TYPES.join(', ')}`); next.moveType = input.moveType; }
          if (input.playerStatus) { if (!PLAYER_STATUSES.includes(input.playerStatus)) throw new Error('unknown playerStatus'); next.playerStatus = input.playerStatus; }
          if (input.association) next.association = String(input.association).toUpperCase();
          if (input.expectedRegistration) { if (!isDay(input.expectedRegistration)) throw new Error('expectedRegistration is YYYY-MM-DD'); next.expectedRegistration = input.expectedRegistration; }
          if (typeof input.international === 'boolean') next.international = input.international;
          if (typeof input.withPayment === 'boolean') next.withPayment = input.withPayment;
        } else {
          const { items } = dealChecklist({ deal: { ...deal, transferChecklist: next }, player, club, deps, today });
          if (!items.some((i) => i.id === input.item)) throw new Error(`item is one of: ${items.map((i) => i.id).join(', ')}`);
          next.items[input.item] = { ...(next.items[input.item] || {}), done: action === 'tick', by, at: now().toISOString(), ...(input.note ? { note: String(input.note).slice(0, NOTE_MAX) } : {}) };
        }
        const at = now().toISOString();
        await ref.set({ transferChecklist: next, updatedAt: at, lastEditedBy: by }, { merge: true });
        await db.collection('audit').add({
          action: 'update', collection: 'deals', docId: deal.id, name: deal.playerName || '',
          summary: `Transfer checklist: ${action === 'setup' ? 'move set up' : `${input.item} ${action === 'tick' ? 'ticked' : 'unticked'}`}`,
          fields: ['transferChecklist'], before: { transferChecklist: before }, after: { transferChecklist: next },
          by, byName: `${identity.name || by} (Golda)`, via: 'golda', channel: ctx.channel || '', actor: 'golda', at, undone: false,
        }).catch((e) => console.error('[golda-deal-desk] audit failed:', e.message));
        current = { ...deal, transferChecklist: next };
      }
      const c = dealChecklist({ deal: current, player, club, deps, today });
      return {
        dealId: deal.id, link: dealLink(deal.id), saved: action !== 'show', today,
        move: c.input, association: c.association, assumed: c.assumed,
        progress: c.progress, countdown: c.countdown,
        items: c.items.map((i) => ({ ...i, done: !!(c.saved.items && c.saved.items[i.id] && c.saved.items[i.id].done) })),
        text: checklistText(c, deal), rule: RULE, disclaimer: DISCLAIMER,
      };
    },
  };
}

// ── For the merge step: the closing-window message and the findings ─────────

/**
 * The open deals in one association whose checklist still has open items,
 * for the closing-window message (lib/transfer-windows.js, merge step).
 * Pure over the loaded data ({ deals, players, clubs, associations, today }).
 */
function openChecklistDeals(data, association) {
  const { deals = [], players = [], clubs = [], associations = [] } = data || {};
  const today = (data && data.today) || israelDate(new Date());
  const code = String(association || '').toUpperCase();
  const deps = { ...realDeps(associations), periodStatus: () => { throw new Error('no countdown here'); } };
  return deals.filter((d) => live(d) && !d.closedAt && !isClosedStage(d.stage) && d.transferChecklist).flatMap((deal) => {
    const player = players.find((p) => p.id === deal.playerId) || null;
    const club = clubs.find((x) => x.id === deal.clubId) || null;
    const c = dealChecklist({ deal, player, club, deps, today });
    if (!code || c.association !== code || !c.progress.open.length) return [];
    return [{ dealId: deal.id, player: deal.playerName || (player && playerName(player)) || '', club: deal.clubName || '', open: c.progress.open.length, total: c.progress.total, link: dealLink(deal.id) }];
  });
}

/**
 * A finding for each open deal with open checklist items on a mark (7, 3 or 1
 * days before its window closes), once per deal, closing day and mark.
 * For a daily server job (merge step). → { checked, added }
 */
async function checklistFindings(db, now = new Date(), deps = null) {
  const today = israelDate(now);
  const [deals, players, clubs, associations] = await Promise.all([all(db, 'deals'), all(db, 'players'), all(db, 'clubs'), loadWindows(db).catch(() => [])]);
  const d = { ...realDeps(associations), ...(deps || {}), associations };
  let checked = 0;
  let added = 0;
  for (const deal of deals.filter((x) => !x.closedAt && !isClosedStage(x.stage) && x.transferChecklist)) {
    checked += 1;
    const c = dealChecklist({ deal, player: players.find((p) => p.id === deal.playerId) || null, club: clubs.find((x) => x.id === deal.clubId) || null, deps: d, today });
    const mark = checklistMark(c.countdown);
    if (mark === null || !c.progress.open.length) continue;
    const r = await addFinding(db, {
      key: `checklist:${deal.id}:${c.countdown.closes}:${mark}`, source: 'deal-desk',
      title: `${deal.playerName || ''} ↔ ${deal.clubName || ''}: ${c.progress.open.length} open checklist items, window closes ${c.countdown.closes}`,
      detail: `${c.association}: ${daysBetween(today, c.countdown.closes)} days left${c.countdown.conflict ? ' (sources disagree; cautious date)' : ''}. ${dealLink(deal.id)}`,
      touches: [`deals/${deal.id}`], severity: mark <= CRITICAL_MARK ? 'critical' : 'warning',
    }, now);
    if (r.added) added += 1;
  }
  return { checked, added };
}

/** Her lines about the deal desk in the system prompt. */
function section(role) {
  const commission = can(role, 'money')
    ? 'The commission card is yours to show (admins).'
    : 'The agency commission is for admins only: it is not in the result for this writer; if asked, say only an admin can see it.';
  return `- Deal simulator ("מה יעלה לקבוצה לקנות את…", "תעשי סימולציה לעסקה של…", "כמה יגיע לסולידריות…"): deal_simulate with the dealId (or playerId) and the scenario the writer gave. Career rows, fees and dates come only from the writer or the records; a card that lists missing facts is asked about, never filled. To compare two scenarios (category III against IV, two fees) call it twice. Answer from \`text\`; every number comes from the result. ${commission} Nothing is saved; the screen is ${simulatorLink()}.
- Transfer documents and the window ("מה חסר להעברה של…", "סמני שהחוזה הגיע"): transfer_checklist with the dealId (show; tick / untick an item; setup the move). Ticking or setting up is for those who may edit. Say how many days are left to the window and which source each item comes from; Help Centre items are guidance, agency-practice items cite no rule. Every answer from these two tools ends with the disclaimer line.`;
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, openChecklistDeals, checklistFindings, dealChecklist, checklistAssociationOf, scenarioOf };
