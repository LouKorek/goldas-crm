// The commission forecast screen, /finance/forecast (wave 5, idea 10, package D).
// Admin only (the route is guarded like /finance, and the screen checks
// useCan('money') itself). Range and month / quarter switch, a table per
// currency with the three scenarios side by side (never added across
// currencies, never multiplied by a chance), the deals behind it with assumed
// dates marked, the "no figure" list and the Excel export. `.table-page`.
// Data through data/forecast.js (golda-feed ?kind=forecast).
//
// The scaffold's stub: renders nothing until package D lands.
export default function CommissionForecast() {
  return null;
}
