// Daily trigger for the transfer checklist marks (FIFA wave, package D):
// 04:15 UTC every day. Like the other crons it only kicks the background
// worker over HTTP; the work and its runJob record are there. The schedule
// stays a string literal here: Netlify reads it from this file at build time.
const { schedule } = require('@netlify/functions');
const { internalHeaders } = require('./lib/auth.js');

exports.handler = schedule('15 4 * * *', async () => {
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  try {
    const res = await fetch(`${base}/.netlify/functions/fifa-checklist-background`, {
      method: 'POST', headers: await internalHeaders('fifa-checklist-cron'),
    });
    return { statusCode: 200, body: `triggered: ${res.status}` };
  } catch (e) {
    return { statusCode: 500, body: String(e) };
  }
});
