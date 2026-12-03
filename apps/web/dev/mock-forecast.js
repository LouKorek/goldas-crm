// Harness stand-in for data/forecast: the forecast is worked out in the page with
// the real domain engine over the dev fixtures (invented deals), as golda-feed
// does on the server. The text readers are a small stand-in for lib/golda-deal.js.
// Admin only, as on the server: another role gets the 403 the app gets.
import { forecastCommission, forecastLater, filterForecast, forecastWindow, clampMonths, cleanCommissionTerms, commissionDisplay, emptyForecast, mergeDealMoney } from '@goldas/domain';
import { FIXTURES } from './fixtures.js';
import { updateDoc_, currentUserMeta } from 'lib/db';

const TODAY = new Date().toISOString().slice(0, 10);
// A tiny stand-in for lib/golda-deal.js readFigure / readCommission.
const SYM = { '€': 'EUR', '₪': 'ILS', '$': 'USD', '£': 'GBP' };
const NUM = /([€₪$£])?\s*(\d[\d,.]*)\s*([kKmM])?/;
const figure = (text, opts = {}) => {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const m = NUM.exec(s);
  if (!m) return { unclear: true, text: s };
  const mult = /k/i.test(m[3] || '') ? 1e3 : /m/i.test(m[3] || '') ? 1e6 : 1;
  const amount = Number(m[2].replace(/,/g, '')) * mult;
  const perMonth = opts.salary ? (/month|חודש/.test(s) ? amount : amount / 12) : undefined;
  return { amount, currency: SYM[m[1]] || 'EUR', assumed: m[1] ? [] : ['currency'], text: s, ...(perMonth ? { perMonth } : {}) };
};
const commission = (text) => {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const p = /(\d+(?:\.\d+)?)\s*%/.exec(s);
  if (p) return { percent: Number(p[1]), text: s };
  if (/about|בערך/.test(s)) return { unclear: true, text: s };
  return figure(s);
};
const readers = { figure, commission };
// The deals with their money (FIXTURES.deal_money), as golda-feed reads them for an admin.
const live = () => mergeDealMoney((FIXTURES.deals || []).filter((d) => !d.deletedAt), new Map((FIXTURES.deal_money || []).map((m) => [m.id, m])));
const wait = () => new Promise((r) => setTimeout(r, 120));

const adminOnly = () => { if (currentUserMeta().role !== 'admin') { const e = new Error('Request failed (403)'); e.status = 403; throw e; } };

export const getForecast = async (months = 12, { dealId } = {}) => {
  await wait();
  adminOnly();
  const m = clampMonths(months);
  const all = forecastCommission(live(), { today: TODAY, months: m, readers });
  const result = dealId ? filterForecast(all, { dealId }, TODAY, m) : all;
  const win = forecastWindow(TODAY, m);
  return { ...emptyForecast(), ...result, later: forecastLater(result, TODAY, m), window: { first: win.first, last: win.last, months: m }, today: TODAY };
};

export const saveTerms = async (dealId, terms) => {
  await wait();
  adminOnly();
  const deal = live().find((d) => d.id === dealId);
  if (!deal) throw new Error('not found');
  let patch;
  if (terms === null) {
    patch = { commissionTerms: null, ...(String(deal.commission || '') === commissionDisplay(deal.commissionTerms || {}) ? { commission: '' } : {}) };
  } else {
    const c = cleanCommissionTerms(terms);
    if (!c.ok) { const e = new Error(c.errors.join('; ')); e.errors = c.errors; throw e; }
    const t = { ...c.terms, by: 'lou@example.com', at: new Date().toISOString() };
    patch = { commissionTerms: t, commission: commissionDisplay(t) };
  }
  // The terms are the deal's money: they go on its deal_money document (FIXTURES.deal_money).
  if (!(FIXTURES.deal_money || []).some((m) => m.id === dealId)) (FIXTURES.deal_money = FIXTURES.deal_money || []).push({ id: dealId, dealId });
  await updateDoc_('deal_money', dealId, patch);
  const after = { ...deal, ...patch };
  const p = forecastCommission([after], { today: TODAY, months: 24, readers });
  return { deal: { id: dealId, commissionTerms: after.commissionTerms, commission: after.commission || '' }, rows: [...p.rows, ...p.undated], noFigure: p.noFigure };
};
