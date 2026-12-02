// Every three hours: kick the market radar's scan (golda-radar-background.js).
// The scan reads the web with the model, which takes longer than a scheduled
// function may run, so this only calls the worker, like the other crons.
// The worker itself scans only between 07:00 and 22:00 Israel time, so the
// night's kicks end at once and record nothing. At :10 past, away from the
// hourly briefing run at :30 that sends the cards.
//
// Wave 4: a second kick, { task: 'media' }, for the daily media pass of our
// players (lib/golda-media.js), in the same worker. The pass runs once a day
// (the first kick in the scan hours of a new day); the other kicks end at once.
// A failed second kick never changes what the first one answered.
const { schedule } = require('@netlify/functions');
const { internalHeaders } = require('./lib/auth.js');

exports.handler = schedule('10 */3 * * *', async () => {
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  const kick = async (body) => fetch(`${base}/.netlify/functions/golda-radar-background`, {
    method: 'POST', headers: await internalHeaders('golda-radar-cron'), body: JSON.stringify(body),
  });
  try {
    const res = await kick({ reason: 'cron' });
    const media = await kick({ reason: 'cron', task: 'media' }).then((r) => r.status, (e) => {
      console.error('[golda-radar-cron] media trigger failed:', e && e.message);
      return 'failed';
    });
    return { statusCode: 200, body: `triggered: ${res.status}; media: ${media}` };
  } catch (e) {
    console.error('[golda-radar-cron] trigger failed:', e && e.message);
    return { statusCode: 500, body: String((e && e.message) || e) };
  }
});
