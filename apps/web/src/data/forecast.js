// The commission forecast in the app (wave 5, idea 10, package D). Admin only:
// both calls go through golda-feed, which checks the action 'money' on the server.
//
//   getForecast(months)      GET  ?kind=forecast&months=  → the engine result
//   saveTerms(dealId, terms) POST { kind: 'forecast', dealId, terms }   (terms: null clears)
//
// The scaffold's stub: reads and writes nothing until package D lands.
import { emptyForecast } from '@goldas/domain';

/** The forecast for the next `months` months (stub: empty). */
export const getForecast = async (months = 12) => emptyForecast();

/** Save a deal's commission terms (stub: nothing saved). */
export const saveTerms = async (dealId, terms) => null;
