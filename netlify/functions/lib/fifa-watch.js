// The weekly watch of FIFA's readable index pages for new editions and
// circulars (package C of the FIFA wave). It never downloads a PDF: FIFA's
// PDF library refuses automated readers. What it saw last time is kept in
// fifa_watch, one document per source page; each change becomes a finding
// (lib/fifa-findings.js).
//
// SCAFFOLD (plan 3.1): the collection and runWatch() are final; package C
// builds the reading.
const WATCH = 'fifa_watch';

const watchCol = (db) => db.collection(WATCH);

/** One weekly run (fifa-watch-background). Not built yet: reads nothing, changes nothing. */
async function runWatch(db, now, job) {
  void db; void now;
  if (job) job.note('Not built yet (FIFA wave, package C): nothing was read or changed.');
  return { built: false };
}

module.exports = { runWatch, watchCol, WATCH };
