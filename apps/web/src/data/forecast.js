// The commission forecast in the app (wave 5, idea 10, package D). Admin only:
// both calls go through golda-feed, which checks the action 'money' on the server
// (lib/golda-forecast.js http). The forecast is computed there, where the deal
// room's text readers live: the browser never reads deal money to sum it.
//
//   getForecast(months, { dealId })  GET  ?kind=forecast&months=[&dealId=]
//                                    → the engine result + { later, window, today }
//   saveTerms(dealId, terms)         POST { kind: 'forecast', dealId, terms }   (terms: null clears)
//                                    → { deal: { id, commissionTerms, commission }, rows, noFigure }
import { emptyForecast } from '@goldas/domain';
import { callFunction, callFunctionJson } from 'lib/api';

const list = (v) => (Array.isArray(v) ? v : []);

/**
 * The forecast for the next `months` months (this month and the next months - 1):
 * { rows, byMonth, byQuarter, totals, undated, noFigure, later: { count, totals }, window: { first, last, months }, today }.
 * With dealId, only that deal's rows (the deal drawer).
 */
export const getForecast = async (months = 12, { dealId } = {}) => {
  const data = await callFunctionJson('golda-feed', { query: { kind: 'forecast', months: String(months), ...(dealId ? { dealId } : {}) } });
  const base = emptyForecast();
  return {
    ...base,
    rows: list(data?.rows), byMonth: list(data?.byMonth), byQuarter: list(data?.byQuarter), totals: list(data?.totals),
    undated: list(data?.undated), noFigure: list(data?.noFigure),
    later: { count: Number(data?.later?.count) || 0, totals: list(data?.later?.totals) },
    window: data?.window || null,
    today: data?.today || '',
  };
};

/**
 * Save a deal's commission terms (validated again on the server; the deal's
 * commission text follows them). terms: null clears them. Throws with the
 * server's reasons when they do not pass.
 */
export const saveTerms = async (dealId, terms) => {
  const res = await callFunction('golda-feed', { method: 'POST', query: { kind: 'forecast' }, body: { kind: 'forecast', dealId, terms } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(list(data.errors).join('; ') || data.error || `Request failed (${res.status})`);
    err.errors = list(data.errors);
    throw err;
  }
  return data;
};
