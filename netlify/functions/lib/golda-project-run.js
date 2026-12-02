// The daily follow-up of Golda's projects and their optional web pass for
// clubs (wave 3, feature 7). Package B fills this module; until then it is
// the scaffold's stub: nothing is due and the briefing has nothing to say.
//
//   runDue({ db, now, client? })     golda-briefing-background with { task: 'projects' },
//                                    woken by golda-queue-cron when a web pass is queued
//   forBriefing({ db, user, now })   → [{ id, title, moved[], waiting[], quiet }] for one
//                                    recipient's morning briefing (golda-briefing.js)

/** The queued web passes, run now: none yet. */
async function runDue(_opts = {}) { return []; }

/** What one person's projects did since the last briefing: nothing yet. */
async function forBriefing(_opts = {}) { return []; }

module.exports = { runDue, forBriefing };
