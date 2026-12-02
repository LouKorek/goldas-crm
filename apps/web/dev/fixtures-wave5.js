// Wave 5 in the dev harness (invented data): a development plan and injuries on
// represented players, and commission terms on deals for the forecast.
//   The plan and injuries cards:  /dev/app.html?path=/players/p1   (a plan, an open injury past its date, an old one)
//                                 /dev/app.html?path=/players/p3   (no injury; a media hint waits: dev/mock-injuries.js)
//   The players list ("Injured"): /dev/app.html?path=/players
//   The ranking:                  /dev/app.html?path=/scouting/ranking
//   The forecast (admin only):    /dev/app.html?path=/finance/forecast
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const AT = '2026-11-20T09:00:00Z';
const BY = 'owner@example.com';
const terms = (t) => ({ years: 1, note: '', by: BY, at: AT, ...t });

export function addWave5Fixtures(FIXTURES) {
  const player = (id) => FIXTURES.players.find((p) => p.id === id);
  Object.assign(player('p1'), {
    devPlan: {
      status: 'active', reviewEveryDays: 30, nextReview: day(-2), lastReviewAt: day(-32),
      goals: [
        { id: 'g1', area: 'technical', title: 'רגל שמאל במסירות ארוכות', measure: '20 מסירות ארוכות באימון, 70% מדויקות', targetDate: day(90), status: 'on_track', progress: 50 },
        { id: 'g2', area: 'physical', title: 'שמונה משחקים מלאים', measure: '8 משחקים של 90 דקות', targetDate: day(-4), status: 'at_risk', progress: 25 },
        { id: 'g3', area: 'mental', title: 'שגרת הכנה לפני משחק', measure: '', targetDate: day(40), status: 'open', progress: 0 },
      ],
      notes: [
        { id: 'n2', at: '2026-11-25T10:00:00Z', by: BY, goalId: 'g1', text: 'שיחה עם מאמן הכושר: מוסיפים 15 דקות של מסירות ארוכות פעמיים בשבוע.' },
        { id: 'n1', at: '2026-11-01T10:00:00Z', by: BY, text: 'נפתחה התוכנית אחרי הפגישה עם המשפחה.', review: true },
      ],
      createdAt: '2026-10-01T10:00:00Z', createdBy: BY, updatedAt: '2026-11-25T10:00:00Z', updatedBy: BY,
    },
    injuries: [
      { id: 'inj1', type: 'muscle', bodyPart: 'hamstring', side: 'left', date: day(-20), expectedReturn: day(-3), status: 'rehab', source: 'club',
        note: 'לפי הפיזיותרפיסט של הקבוצה', createdAt: AT, createdBy: BY, updatedAt: AT, updatedBy: BY },
      { id: 'inj0', type: 'ligament', bodyPart: 'ankle', side: 'right', date: day(-200), expectedReturn: day(-170), status: 'returned', returnedAt: day(-168), source: 'team',
        note: '', createdAt: AT, createdBy: BY, updatedAt: AT, updatedBy: BY },
    ],
  });
  Object.assign(player('p2'), {
    injuries: [{ id: 'inj2', type: 'knock', bodyPart: 'knee', date: day(-2), expectedReturn: day(10), status: 'doubt', source: 'team', note: '', createdAt: AT, createdBy: BY, updatedAt: AT, updatedBy: BY }],
  });
  // The forecast: d8 has scheduled payments (rule 1); these get terms (rule 2) or old text (rule 3).
  const deal = (id) => FIXTURES.deals.find((d) => d.id === id);
  Object.assign(deal('d5'), { salary: '€20,000 a month', commissionTerms: terms({ kind: 'percent', percent: 10, base: 'salary', currency: 'EUR', expectedClose: day(30) }), commission: '10% of one year\'s salary' });
  Object.assign(deal('d4'), { commissionTerms: terms({ kind: 'fixed', amount: 25000, currency: 'USD', expectedClose: day(70), note: 'Paid by the club on registration' }), commission: '$25,000' });
  Object.assign(deal('d2'), { commission: '8%' });
  Object.assign(deal('d3'), { commission: 'about 30K shekels' });
}
