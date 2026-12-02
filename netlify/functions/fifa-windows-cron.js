// Weekly trigger for the transfer windows check (FIFA wave, package B):
// Mondays 04:00 UTC. Like the other crons it only kicks the background
// worker over HTTP; the work and its runJob record are there.
const { schedule } = require('@netlify/functions');
const { internalHeaders } = require('./lib/auth.js');

exports.handler = schedule('0 4 * * 1', async () => {
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  try {
    const res = await fetch(`${base}/.netlify/functions/fifa-windows-background`, {
      method: 'POST', headers: await internalHeaders('fifa-windows-cron'),
    });
    return { statusCode: 200, body: `triggered: ${res.status}` };
  } catch (e) {
    return { statusCode: 500, body: String(e) };
  }
});
