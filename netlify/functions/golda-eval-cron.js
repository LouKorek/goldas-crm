// Every 15 minutes in the late evening: wake the nightly quality test
// (golda-eval-background.js). The test asks the model, which takes longer than
// a scheduled function may run, so this only calls the worker, like the other
// crons. 19:00–21:59 UTC covers 22:00–24:00 Israel time in winter (UTC+2) and
// in summer (UTC+3); the worker itself runs only between 22:00 and midnight
// Israel time, so a wake outside them ends at once and records nothing.
const { schedule } = require('@netlify/functions');
const { internalHeaders } = require('./lib/auth.js');

exports.handler = schedule('*/15 19-21 * * *', async () => {
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  try {
    const res = await fetch(`${base}/.netlify/functions/golda-eval-background`, {
      method: 'POST', headers: await internalHeaders('golda-eval-cron'), body: JSON.stringify({ reason: 'cron' }),
    });
    return { statusCode: 200, body: `triggered: ${res.status}` };
  } catch (e) {
    console.error('[golda-eval-cron] trigger failed:', e && e.message);
    return { statusCode: 500, body: String((e && e.message) || e) };
  }
});
