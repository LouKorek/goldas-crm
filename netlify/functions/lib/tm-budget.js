// How many ScraperAPI credits TM Watch may spend right now.
//
// The free plan gives 1,000 credits a month and a full TM Watch day can use
// 150, so a flat per-run budget empties the account in about a week (it hit
// 1,042/1,000 on 6 Nov 2026) and the watch then stands still until the
// reset. Instead, what is left is spread evenly over the days until the
// reset: each day may spend its share, and a day that spends less leaves
// more for the days after it.
//
//   remaining   credits left on the account now (null = unknown)
//   spentToday  credits TM Watch already spent today (all runs/links)
//   nextReset   'YYYY-MM-DD' of the next monthly reset (null = unknown)
//   today       'YYYY-MM-DD' (UTC)
//   reserve     credits never touched (safety margin)
//   perRunMax   hard ceiling for one run
const DAY = 86400000;

function daysUntil(nextReset, today) {
  const a = Date.parse(`${today}T00:00:00Z`);
  const b = Date.parse(`${nextReset}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(1, Math.ceil((b - a) / DAY));
}

function tmSpendCap({ remaining, spentToday = 0, nextReset, today, reserve = 20, perRunMax = 150 }) {
  if (remaining == null) return Math.min(perRunMax, 30);
  const usable = Math.max(0, remaining - reserve);
  const days = nextReset ? daysUntil(nextReset, today) : null;
  // Unknown reset date: assume a 30-day month.
  const perDay = Math.floor((usable + spentToday) / (days ?? 30));
  return Math.max(0, Math.min(perRunMax, usable, perDay - spentToday));
}

// A hard ceiling on proxy credits for one run. The loops in the watch only
// look at the budget between items, so a host country's pages or a batch of
// profiles could run past the day's share; over a month that overshoot
// emptied the account ten days early (1,022/1,000 on 20 Dec 2026). Every paid
// request now asks the gate first, and is refused once the run's cap is spent.
function creditGate(cap) {
  let spent = 0;
  return {
    take() { if (spent >= cap) return false; spent++; return true; },
    get spent() { return spent; },
    get exhausted() { return spent >= cap; },
  };
}

module.exports = { tmSpendCap, daysUntil, creditGate };
