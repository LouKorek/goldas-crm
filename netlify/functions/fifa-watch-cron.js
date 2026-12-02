// Weekly trigger for the FIFA library watch (FIFA wave, package C):
// Mondays 04:30 UTC. Like the other crons it only kicks the background
// worker over HTTP; the work and its runJob record are there.
const { schedule } = require('@netlify/functions');
const { internalHeaders } = require('./lib/auth.js');

exports.handler = schedule('30 4 * * 1', async () => {
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  try {
    const res = await fetch(`${base}/.netlify/functions/fifa-watch-background`, {
      method: 'POST', headers: await internalHeaders('fifa-watch-cron'),
    });
    return { statusCode: 200, body: `triggered: ${res.status}` };
  } catch (e) {
    return { statusCode: 500, body: String(e) };
  }
});
