// A long call recording in, its words out, for one turn only (wave 3,
// feature 8). Package C fills this module; until then it is the scaffold's
// stub: no audio type is taken, nothing is a recording, and intake() lets
// every message through as it was (a voice note stays a voice note).
//
// The worker (lib/golda-worker.js) asks intake() before its voice-note
// branch. When it answers, the message's text becomes `note` and the agent's
// media becomes { transcript, recording: meta }: the transcript reaches the
// model as one text block of that turn (lib/wa-agent.js mediaBlocks) and is
// never written to wa_inbox, the history, a log or a file. The audio is never kept.

const CALLS_READY = false;

// The app's upload types a recording may come as (lib/golda-worker.js APP_FILE_TYPES takes them).
const AUDIO_TYPES = [];

const LIMITS = { bytes: 14 * 1024 * 1024, minutes: 90, perWriterPerDay: 6, timeoutMs: 8 * 60 * 1000 };

/** Is this message a call recording (and not a voice note)? */
function isRecording(_msg, _media) { return false; }

/** The words of a long recording: { ok, text, minutes, engine, usd } | { ok: false, reason }. */
async function transcribeLong(_buffer, _mimeType, _opts = {}) { return { ok: false, reason: 'not_ready' }; }

/** null, or { note, transcript, meta: { minutes, engine } } for a recording. */
async function intake(_args = {}) { return null; }

module.exports = { CALLS_READY, AUDIO_TYPES, LIMITS, isRecording, transcribeLong, intake };
