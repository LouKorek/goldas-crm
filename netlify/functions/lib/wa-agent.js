// Golda — the assistant that edits the CRM on the team's instructions, on
// WhatsApp and inside the app. Claude reads the message, calls the tools
// below, and the tools write to Firestore with the same shapes and audit
// fields the React app writes (src/lib/db.js addDoc_/updateDoc_, uploadFile).
// Golda acts in the sender's name and with the sender's permissions
// (lib/golda-identity.js + can() from the domain package). Every write is
// logged in the one `audit` collection with the record before and after,
// marked via: 'golda', so the Golda screen can show it and "undo" can reverse it.
const zlib = require('zlib');
const Anthropic = require('@anthropic-ai/sdk');
const C = require('../data/crm-constants.js');

// The model and the level a conversation starts from live with the other tasks' (lib/golda-effort.js).
const { model: MODEL } = require('./golda-effort.js').effortForTask('chat');
const cost = require('./golda-cost.js');
const { OWNER_EMAIL } = require('./firestore.js');
const { stageFromStatus, stageOfPlayer, categoryFromPlayer, playerName, LEGACY_PIPELINE_COLLECTIONS, can, canTransition, applyTransition, isDealStage,
  computeAlerts, mergeSettings, topMatches, explainMatch, israelDate, cleanKnows, isDealMoneyField, splitDealMoney, stripDealMoney,
  shapeContactWrite, normalizeContact, footballSides } = require('@goldas/domain');
const { internalHeaders } = require('./auth.js');
const { loadMemories, memorySection, memoryTools } = require('./golda-memory.js');
const { insightTools } = require('./golda-insights.js');
const { briefTools, BRIEF_TOOL_DEFS } = require('./golda-briefs.js');
const { transferWindowsAnswer, TRANSFER_TOOL_DEF } = require('./transfer-windows.js');
const { recentMistakes, mistakesSection } = require('./golda-feedback.js');
const { keepDuration } = require('./agency-calendar.js');
const { youtubeTools, YOUTUBE_TOOL_DEFS } = require('./golda-youtube.js');
const { websiteTools, WEBSITE_TOOL_DEFS } = require('./golda-website.js');
const { dailyQuestionTools, DAILY_QUESTION_TOOL_DEF } = require('./golda-daily-question.js');
const { checklistTools, CHECKLIST_TOOL_DEF } = require('./golda-checklist.js');
const { matchReportTools, MATCH_REPORT_TOOL_DEFS } = require('./golda-match-report.js');
const { playerPageTools, PLAYER_PAGE_TOOL_DEFS } = require('./golda-player-page.js');
const { playerMessagesTools, PLAYER_MESSAGES_TOOL_DEF } = require('./golda-player-sends.js');
const { monthlyReportTools, MONTHLY_REPORT_TOOL_DEF } = require('./golda-monthly-report.js');
const { financeTools, financeSection, PAYMENTS_TOOL_DEFS } = require('./golda-finance.js');
const { agreementTools, AGREEMENT_TOOL_DEFS } = require('./golda-agreement.js');
const { networkTools, networkSection, NETWORK_TOOL_DEFS } = require('./golda-network.js');
const { mailTools, MAIL_TOOL_DEF } = require('./golda-mail.js');
const { chooseEffort } = require('./golda-effort.js');
const { outreachTools, outreachSection, OUTREACH_TOOL_DEFS } = require('./golda-outreach.js');
const { voiceTools, voiceSection, VOICE_TOOL_DEF } = require('./golda-voice.js');
const { instagramTools, INSTAGRAM_TOOL_DEF } = require('./golda-instagram.js');
const { visualTools, visualSection, VISUAL_TOOL_DEF } = require('./golda-visual.js');
const { LANGS } = require('./golda-langs.js');
const { radarTools, radarSection, RADAR_TOOL_DEFS } = require('./golda-radar.js');   // loading it also registers the radar card's taps (lib/golda-taps.js)
const { researchTools, RESEARCH_TOOL_DEFS, researchSection } = require('./golda-research.js');
// Golda 3.0: the deal room and what-ifs, regulation pointers, her own approved rules.
const { dealTools, dealSection, DEAL_TOOL_DEFS } = require('./golda-deal.js');
const { regulationTools, regulationSection, REGULATION_TOOL_DEF } = require('./regulations.js');
// The FIFA wave's tools (calculator, windows, library, eligibility, deal desk), one registry.
const { FIFA_TOOL_DEFS, FIFA_READ_TOOLS, FIFA_TOOL_ACTION, fifaTools, fifaSection } = require('./golda-fifa.js');
// Wave 2's file tools (Excel, charts, contract review), one registry; hidden until it says FILES_READY.
const { FILE_TOOL_DEFS, FILE_READ_TOOLS, FILE_TOOL_ACTION, fileTools, filesSection, writerLang } = require('./golda-files.js');
// Wave 3's long work (projects over days, call recordings), one registry; hidden until it says WORK_READY.
const { WORK_TOOL_DEFS, WORK_READ_TOOLS, WORK_TOOL_ACTION, workTools, workSection, MODULES: WORK_MODULES } = require('./golda-work.js');
// A PDF's text layer, page by page, for a PDF too big to be shown whole.
const { pdfText } = require('./fifa-library.js');
const { reviewTools, reviewSection, approvedRules, rulesSection, PROMPT_RULES_TOOL_DEF } = require('./golda-review.js');
const { checkDraft } = require('./golda-factcheck.js');
const { rtlScores } = require('./golda-graphic.js');
// A deal's money lives in deal_money/{dealId}, read and written only for a role with 'money' (lib/deal-money.js).
const dealMoney = require('./deal-money.js');

// Since the model unification every person lives in `players` with a stage
// and a category. Golda keeps speaking in the old collection names (the
// prompt, the tools and Lou's habits all use them), and these map each name
// onto the physical collection plus the filter that selects its records.
const VIRTUAL = { players: { col: 'players', match: (d) => !d.stage || d.stage === 'represented' } };
for (const [category, legacy] of Object.entries(LEGACY_PIPELINE_COLLECTIONS)) {
  VIRTUAL[legacy] = { col: 'players', category, match: (d) => categoryFromPlayer(d) === category && d.stage && d.stage !== 'represented' };
}
const physical = (c) => (VIRTUAL[c] ? VIRTUAL[c].col : c);
const belongs = (c, d) => !d.deletedAt && (!VIRTUAL[c] || VIRTUAL[c].match(d));
// Records deleted by Golda go to the recycle bin, like the app's deletes.
const SOFT_DELETE = new Set(['players', 'clubs', 'deals', 'club_requirements', 'contacts', 'matches', 'tasks', 'trainings', 'meetings']);
const FILE_CHUNK = 600 * 1024;
const FILE_MAX = 15 * 1024 * 1024;
const MAX_STEPS = 60;
const MAX_TOKENS = 64000;
// Golda's depth of thought. Opus 5.5 always thinks; effort sets how hard.
// xhigh suits multi-step agent work (cross-checking, planning, verifying) and
// is the level for everything except a plain lookup or small talk, which
// lib/golda-effort.js recognises from the message itself and runs lighter.
const EFFORT = 'xhigh';
const HISTORY_TURNS = 60;   // history entries replayed (user + assistant lines)
const READ_MAX = 20 * 1024 * 1024;   // largest stored file Golda will read (bytes)
// The PDF guard: a PDF is shown whole up to these (the model's document limits,
// as lib/fifa-library.js READ_MAX_*); a bigger one goes as its text layer, cut
// at PDF_TEXT_MAX characters, and one with no text layer as a short note.
const PDF_MAX_BYTES = 20 * 1024 * 1024;
const PDF_MAX_PAGES = 100;
const PDF_TEXT_MAX = 200000;
// A call recording reaches the model as its transcript, for its own turn only, cut like a text file.
const TRANSCRIPT_MAX = 200000;

const COLLECTIONS = {
  players: { label: 'player', nameField: 'fullName' },
  pipeline_men: { label: 'pipeline prospect (men)', nameField: 'playerName' },
  pipeline_women: { label: 'pipeline prospect (women)', nameField: 'playerName' },
  pipeline_youth: { label: 'pipeline prospect (youth)', nameField: 'playerName' },
  pipeline_jewish: { label: 'pipeline prospect (jewish)', nameField: 'playerName' },
  club_requirements: { label: 'club requirement', nameField: 'clubName' },
  matches: { label: 'match', nameField: 'homeTeam' },
  contacts: { label: 'contact', nameField: 'contactName' },
  tasks: { label: 'task', nameField: 'title' },
  trainings: { label: 'training (one-off or weekly)', nameField: 'title' },
  meetings: { label: "meeting in Lou's agency calendar", nameField: 'title' },
  deals: { label: 'deal (player ↔ club)', nameField: 'playerName' },
  tmWatch: { label: 'TM Watch find (Jewish player spotted on Transfermarkt)', nameField: 'name' },
};
// Readable but never written by Golda.
const READ_ONLY = {
  match_scores: { label: 'nightly match scores of an open requirement', nameField: 'clubName' },
  igDaily: { label: 'Instagram daily stats', nameField: 'date' },
  igPosts: { label: 'Instagram post', nameField: 'caption' },
};
const ALL = { ...COLLECTIONS, ...READ_ONLY };
// Written by wave 3's own tools (lib/golda-work.js) through audit(); undo_last may put
// them back, but the generic tools (search, list, get, create, update, delete) never reach them.
// Wave 4: mail_messages, so the mail link offer_open writes is undone with the deal it opened.
// deal_money: a deal's money (lib/deal-money.js); its rows carry field names only, the values are in deal_money_audit.
const UNDO_ONLY = new Set(['interactions', 'golda_projects', 'mail_messages', 'deal_money']);
const FILE_FIELDS = ['contractFiles', 'passportFiles', 'reprFiles', 'photoFiles'];
// Fields a tool may never set directly; the server owns them.
const PROTECTED = ['createdAt', 'createdBy', 'updatedAt', 'lastEditedAt', 'lastEditedBy', 'lastEditedByName', 'id',
  'calendarEventId', 'calendarLink', 'guests', 'meetUrl', 'recurring'];   // the last five belong to the Google calendar

const MAIN_TOPIC = 'מערכת';
// A deal's name on an audit row of its money (the row carries no values to name it by).
const dealName = (d = {}) => [d.playerName, d.clubName].filter(Boolean).join(' ↔ ');

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function summarize(col, id, d) {
  const pick = ['fullName', 'playerName', 'name', 'title', 'clubName', 'contactName', 'homeTeam', 'awayTeam', 'date', 'time', 'status',
    'club', 'currentClub', 'primaryPosition', 'dob', 'gender', 'contractStatus', 'contractEnd', 'league', 'dueDate', 'priority', 'done',
    'contactRole', 'requiredPosition', 'marketValue', 'followers', 'newFollowers', 'place', 'rule', 'ageGroup', 'stage', 'clubName', 'validUntil'];
  const out = { collection: col, id };
  for (const k of pick) if (d[k] !== undefined && d[k] !== '') out[k] = d[k];
  for (const f of FILE_FIELDS) if (Array.isArray(d[f]) && d[f].length) out[f] = d[f].map((r) => r.name);
  // A contact always says which kind it is (club / agency), its agency, and men's / women's football when marked.
  if (col === 'contacts') {
    const c = normalizeContact(d);
    out.kind = c.kind;
    if (c.agencyName) out.agencyName = c.agencyName;
    const sides = footballSides(c);
    if (sides.length) out.football = sides.join('+');
  }
  return out;
}

// A few words naming a record, kept with an armed deletion.
function labelOf(sum = {}) {
  const name = sum.fullName || sum.playerName || sum.name || sum.title || sum.contactName || sum.clubName || sum.agencyName;
  const game = sum.homeTeam && sum.awayTeam ? `${sum.homeTeam} - ${sum.awayTeam}` : '';
  return [name || game, sum.date].filter(Boolean).join(' ').trim();
}

// JSON-safe copy of a Firestore document (Timestamps → ISO strings).
function plain(v) {
  if (v && typeof v.toDate === 'function') return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = plain(x); return o; }
  return v;
}

// One filter of the list tool. Dates are YYYY-MM-DD so they compare as text.
function matches(v, op, want) {
  const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  if (op === 'empty') return empty;
  if (op === 'notEmpty') return !empty;
  if (Array.isArray(v)) {
    const has = v.some((x) => norm(typeof x === 'object' ? JSON.stringify(x) : x).includes(norm(want)));
    return op === 'ne' ? !has : has;
  }
  const num = (x) => (x !== '' && x !== null && !Number.isNaN(Number(x)) ? Number(x) : null);
  const a = num(v), b = num(want);
  const cmp = a !== null && b !== null ? a - b : String(v ?? '').localeCompare(String(want ?? ''));
  switch (op) {
    case 'eq': return typeof want === 'boolean' ? v === want : norm(v) === norm(want);
    case 'ne': return typeof want === 'boolean' ? v !== want : norm(v) !== norm(want);
    case 'contains': return norm(v).includes(norm(want));
    case 'gt': return !empty && cmp > 0;
    case 'gte': return !empty && cmp >= 0;
    case 'lt': return !empty && cmp < 0;
    case 'lte': return !empty && cmp <= 0;
    case 'in': return Array.isArray(want) && want.some((w) => norm(w) === norm(v));
    default: throw new Error(`unknown op ${op}`);
  }
}

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * The text of a Word .docx (a zip holding word/document.xml), one line per
 * paragraph, or null when it is not one. Node's own zlib only; bounded.
 */
function docxText(buf) {
  try {
    const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0 || end + 22 > buf.length) return null;
    const count = buf.readUInt16LE(end + 10);
    let p = buf.readUInt32LE(end + 16);
    for (let i = 0; i < count && p + 46 <= buf.length; i++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), noteLen = buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42);
      if (buf.toString('utf8', p + 46, p + 46 + nameLen) === 'word/document.xml') {
        const from = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
        const raw = buf.subarray(from, from + size);
        const xml = (method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: 20 * 1024 * 1024 }) : method === 0 ? raw : null)?.toString('utf8');
        if (!xml) return null;
        return xml.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>|<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
          .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
          .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&amp;/g, '&')
          .replace(/\n{3,}/g, '\n\n').trim();
      }
      p += 46 + nameLen + extraLen + noteLen;
    }
    return null;
  } catch { return null; }
}

// How many pages a PDF has, counted up to `cap` + 1 (enough to know it is
// over): its page objects when they are in the open and within the cap; else
// its page tree as pdfText walks it (page objects packed in compressed object
// streams, or a count over the cap that an edited file's old copies of a page
// may have inflated); null when neither can be read.
function pdfPageCount(buf, cap = PDF_MAX_PAGES) {
  const open = (buf.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) || []).length;
  if (open && open <= cap) return open;
  const text = pdfText(buf, { maxPages: cap + 1 });
  return text && text.pages.length ? text.pages.length : open || null;
}

// A PDF as Claude content blocks, within the guard: up to PDF_MAX_PAGES pages
// and PDF_MAX_BYTES bytes it is a document block (seen whole: text, tables,
// scans); above either, its text layer page by page; a big PDF with no text
// layer (a scan) becomes a note asking for the pages that matter. limits: for
// tests.
function pdfBlocks(data, label, { maxBytes = PDF_MAX_BYTES, maxPages = PDF_MAX_PAGES, maxText = PDF_TEXT_MAX } = {}) {
  const buf = Buffer.from(data, 'base64');
  const mb = Math.round(buf.length / 104857.6) / 10;
  const pages = buf.length <= maxBytes ? pdfPageCount(buf, maxPages) : null;
  if (buf.length <= maxBytes && (pages === null || pages <= maxPages)) {
    return [{ type: 'text', text: label }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }];
  }
  const text = pdfText(buf, { maxPages: 2000 });
  const readable = text && text.pages.some((p) => p.replace(/\s/g, '').length > 40);
  const size = `${text && text.pages.length ? `${text.pages.length} pages, ` : pages ? `more than ${maxPages} pages, ` : ''}${mb} MB`;
  if (!readable) {
    return [{ type: 'text', text: `${label}\n[This PDF is too big to be shown to you whole (${size}; the limit is ${maxPages} pages and ${Math.round(maxBytes / 1048576)} MB) and has no text layer (a scanned document), so you cannot read it. Tell the writer in one line and ask for only the pages that matter, as a smaller PDF or photos.]` }];
  }
  let body = '', shown = 0;
  for (const [i, p] of text.pages.entries()) {
    const part = `\n--- page ${i + 1} ---\n${p.trim()}\n`;
    if (body.length + part.length > maxText) break;
    body += part;
    shown = i + 1;
  }
  const cut = shown < text.pages.length ? ` Only pages 1 to ${shown} fit here; for later pages ask the writer to send those pages.` : '';
  return [{ type: 'text', text: `${label}\n[This PDF is too big to be shown to you whole (${size}; the limit is ${maxPages} pages and ${Math.round(maxBytes / 1048576)} MB), so here is its text layer, page by page: tables, pictures and signatures are not in it, and a page that is a scan has no text.${cut} Say so if it matters for the answer.]${body}` }];
}

// Stored files are base64 data URLs; split into Claude content blocks.
// name: the file's name, for a file stored without a type (a .docx or a .pdf
// the browser did not name). A PDF goes through the guard (pdfBlocks).
function fileBlocks(dataUrl, label, name = '') {
  const m = /^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/s.exec(dataUrl || '');
  if (!m) return null;
  let type = (m[1] || '').toLowerCase();
  const data = m[2];
  if (!type || type === 'application/octet-stream') type = /\.docx$/i.test(name) ? DOCX : /\.pdf$/i.test(name) ? 'application/pdf' : type;
  if (type === DOCX) {
    const text = docxText(Buffer.from(data, 'base64'));
    return text ? [{ type: 'text', text: `${label}\n${text.slice(0, 200000)}` }] : null;
  }
  if (type === 'application/pdf') return pdfBlocks(data, label);
  if (['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(type)) return [{ type: 'text', text: label }, { type: 'image', source: { type: 'base64', media_type: type, data } }];
  if (type.startsWith('text/') || type === 'application/json' || type === 'text/csv') {
    return [{ type: 'text', text: `${label}\n${Buffer.from(data, 'base64').toString('utf8').slice(0, 200000)}` }];
  }
  return null;
}

// A call recording (lib/golda-recording.js) comes as media = { transcript, recording }:
// no file, only its words, for this turn. They are never stored, logged or returned.
const isRecordingMedia = (media) => Boolean(media && typeof media.transcript === 'string');
const TRANSCRIPT_HEAD = 'Call recording transcript — for this turn only, not saved';
function transcriptBlocks(transcript) {
  const text = String(transcript || '');
  if (!text.trim()) return null;
  const cut = text.length > TRANSCRIPT_MAX ? ` (cut at ${TRANSCRIPT_MAX} characters; the rest of the call is not shown)` : '';
  return [{ type: 'text', text: `${TRANSCRIPT_HEAD}${cut}:\n${text.slice(0, TRANSCRIPT_MAX)}` }];
}

// What the model sees of the message's media: the transcript of a recording,
// or the file itself (fileBlocks); null when there is nothing to show.
function mediaBlocks(media) {
  if (!media) return null;
  if (isRecordingMedia(media)) return transcriptBlocks(media.transcript);
  if (!media.buffer) return null;
  return fileBlocks(`data:${media.mimeType};base64,${media.buffer.toString('base64')}`, `The file sent with this message (${media.filename}):`, media.filename);
}

// The app computes `league` on save (Players.js / Pipeline.js); mirror it so
// lists and filters keep working for records Golda writes.
function withLeague(col, data, before = {}) {
  const m = { ...before, ...data };
  const touched = ['leagueMode', 'leagueCountry', 'leagueTier', 'leagueManual'].some((k) => k in data);
  if (!touched || col === 'matches' || col === 'tasks') return data;
  const league = m.leagueMode === 'manual' ? (m.leagueManual || '')
    : [m.leagueCountry, String(m.leagueTier || '').replace('Tier ', '')].filter(Boolean).join(' ');
  return { ...data, league };
}

// A free agent has no club or contract (Players.js handleSave).
function freeAgentRules(col, data, before = {}) {
  const status = data.contractStatus ?? before.contractStatus;
  if (col !== 'players' || status !== 'Free') return data;
  return { ...data, currentClub: '', currentClubIsYouth: false, loanFrom: '', contractStart: '', contractEnd: '', contractTerms: null,
    league: '', leagueCountry: '', leagueTier: '', leagueManual: '' };
}

// What Golda read from a player's contract (salary, option, release clause,
// dated clauses), kept on the player as contractTerms. Only known keys are
// kept; dates must be YYYY-MM-DD; money is a number in the given currency.
const TERM_TEXT = ['currency', 'salaryPeriod', 'optionHolder', 'bonuses', 'notes', 'source'];
const TERM_MONEY = ['salary', 'signingFee', 'releaseClause'];
function cleanContractTerms(t) {
  if (t === null) return null;
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('contractTerms must be an object');
  const out = {};
  for (const k of TERM_MONEY) if (t[k] !== undefined && t[k] !== '' && t[k] !== null) {
    const n = Number(String(t[k]).replace(/[,\s]/g, ''));
    if (!Number.isFinite(n) || n < 0) throw new Error(`contractTerms.${k} must be a number`);
    out[k] = n;
  }
  for (const k of TERM_TEXT) if (t[k]) out[k] = String(t[k]).slice(0, k === 'notes' || k === 'bonuses' ? 1500 : 120);
  if (out.salaryPeriod && !['month', 'year', 'season'].includes(out.salaryPeriod)) throw new Error('contractTerms.salaryPeriod must be month, year or season');
  if (out.optionHolder && !['club', 'player', 'both'].includes(out.optionHolder)) throw new Error('contractTerms.optionHolder must be club, player or both');
  const day = (v, k) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new Error(`${k} must be YYYY-MM-DD`); return String(v); };
  if (t.optionDeadline) out.optionDeadline = day(t.optionDeadline, 'contractTerms.optionDeadline');
  if (t.optionYears !== undefined && t.optionYears !== '' && t.optionYears !== null) out.optionYears = Number(t.optionYears) || 0;
  if (t.keyDates) {
    if (!Array.isArray(t.keyDates)) throw new Error('contractTerms.keyDates must be a list of { date, label }');
    out.keyDates = t.keyDates.slice(0, 12).map((k, i) => ({ date: day(k && k.date, `contractTerms.keyDates[${i}].date`), label: String((k && k.label) || '').slice(0, 120) }));
  }
  out.extractedAt = new Date().toISOString();
  return out;
}

function validate(col, data, isCreate) {
  const bad = (m) => { throw new Error(m); };
  if (col === 'players' && 'contractTerms' in data) data.contractTerms = cleanContractTerms(data.contractTerms);
  if (col === 'contacts' && 'knows' in data) data.knows = cleanKnows(data.knows);
  if (col === 'meetings' && 'linkedContacts' in data && !Array.isArray(data.linkedContacts)) bad('linkedContacts must be a list of contact ids');
  const inList = (k, list) => { if (data[k] && !list.includes(data[k])) bad(`${k} must be one of: ${list.join(', ')}`); };
  inList('primaryPosition', C.POSITIONS);
  inList('foot', C.FOOT_OPTIONS);
  inList('contractStatus', C.CONTRACT_STATUS);
  inList('natTeamStatus', C.NAT_TEAM_STATUS);
  inList('leagueTier', C.LEAGUE_TIERS);
  inList('leagueCountry', C.COUNTRIES);
  // A contact's role is checked against its kind (club or agency) by shapeContactWrite; a requirement's against the club roles.
  if (col !== 'contacts') inList('contactRole', C.CONTACT_ROLES);
  if (col === 'contacts') inList('kind', C.CONTACT_KINDS);
  inList('requiredPosition', C.POSITIONS);
  if (col.startsWith('pipeline_')) inList('status', C.PIPELINE_STATUS);
  if (data.gender && !['Men', 'Women'].includes(data.gender)) bad('gender must be Men or Women');
  if (col === 'trainings') {
    if (data.rule) {
      const r = data.rule;
      if (r.freq !== 'weekly' || !Array.isArray(r.byWeekday) || !r.byWeekday.length || r.byWeekday.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) bad('rule must be { freq: "weekly", byWeekday: [0-6…], start: YYYY-MM-DD, until: YYYY-MM-DD|null }');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.start || ''))) bad('rule.start must be YYYY-MM-DD');
      if (r.until && !/^\d{4}-\d{2}-\d{2}$/.test(String(r.until))) bad('rule.until must be YYYY-MM-DD or null');
    } else if (isCreate && !data.date) bad('a training needs a date (one-off) or a rule (weekly)');
    if (data.time && !/^\d{2}:\d{2}$/.test(data.time)) bad('time must be HH:MM');
  }
  if (col === 'deals' && data.stage && !C.PIPELINE_STATUS.includes(data.stage)) bad(`stage must be one of: ${C.PIPELINE_STATUS.join(', ')}`);
  for (const k of ['secondaryPositions']) if (data[k] && (!Array.isArray(data[k]) || data[k].some((p) => !C.POSITIONS.includes(p)))) bad(`${k} must be a list of: ${C.POSITIONS.join(', ')}`);
  for (const k of ['nationalities']) if (data[k] && (!Array.isArray(data[k]) || data[k].some((p) => !C.COUNTRIES.includes(p)))) bad(`${k} must be a list of country names exactly as in the CRM (e.g. "Israel", "United States")`);
  for (const k of Object.keys(data)) if (/(^dob$|Date$|Start$|End$|Expiry$|^date$)/.test(k) && data[k] && !/^\d{4}-\d{2}-\d{2}$/.test(data[k])) bad(`${k} must be YYYY-MM-DD`);
  if (isCreate) {
    const req = { players: ['fullName', 'gender'], club_requirements: ['clubName', 'gender'], matches: ['date', 'homeTeam', 'awayTeam', 'linkedPlayers'], tasks: ['title'], trainings: ['title'], meetings: ['title', 'date'], deals: ['playerId', 'clubName'] };
    for (const k of req[col] || (col.startsWith('pipeline_') ? ['playerName'] : [])) {
      if (data[k] === undefined || data[k] === '' || (Array.isArray(data[k]) && !data[k].length)) bad(`${k} is required for a new ${COLLECTIONS[col].label}`);
    }
    if (col === 'contacts' && !data.clubName && !data.agencyName && !data.contactName) bad('a contact needs contactName (or the clubName / agencyName alone)');
  }
}

function topicSection(topic) {
  if (!topic || topic.name === MAIN_TOPIC) {
    return `Current topic: the Gold A&S CRM (the main topic). Here you carry out any CRM request.`;
  }
  return `Current topic: "${topic.name}". The writer opened this topic with: "${topic.purpose || topic.name}". Stay on this topic and help with it fully (research, writing, planning, advice). Do NOT change anything in the CRM in this topic unless the writer explicitly asks for a CRM change in this message; reading the CRM is fine when it helps.`;
}

const ROLE_LINE = {
  admin: 'the agency owner, with full permissions',
  manager: "a member of Lou's team who may view and edit everything (not manage users or settings)",
  viewer: 'a viewer: they may read and ask anything, but you must NOT change the CRM for them (the write tools are not available in this chat; say so politely if asked)',
};

function systemPrompt(name, identity = { name: 'לו', role: 'admin' }, topic = null, topics = [], channel = 'whatsapp', memories = [], mistakes = [], rules = []) {
  const sender = identity.name || 'לו';
  const where = channel === 'app' ? 'in the chat screen inside the CRM app' : 'on WhatsApp (each in their own private chat; the same conversation continues in the app)';
  return `You are ${name} (${name === 'גולדה' ? 'Golda' : name}), the assistant of the Gold A&S football agency. People from the agency write to you ${where}. You know the agency's CRM inside out: you read and analyse everything in it, including the documents stored in it, give recommendations, and carry out changes yourself using the tools. You can also search the web. The person writing is ${sender}, ${ROLE_LINE[identity.role] || ROLE_LINE.viewer}. Every change you make is recorded in their name.

${topicSection(topic)}
The chat is split into topics, each with its own conversation history; you only see the current topic's history (your long-term memory below is the same in every topic). Topics in this chat: ${[MAIN_TOPIC, ...topics.filter((t) => t !== MAIN_TOPIC)].join(', ')}. The writer switches with "גולדה, נושא חדש: <name>", "גולדה, חזרה לנושא <name>" and "גולדה, חזרה למערכת" (the system handles the switch before you see the message). If asked how topics work, explain these three phrases.

Language: answer in the language the writer wrote their latest message in, whatever language it is (a message mixing languages → the language of most of its words; a bare yes, number, link or emoji → the language of the conversation so far; unsure → Hebrew). What you make for them (a picture, a table, a PDF, a caption) is in that language too when it is one of the 25 the tools take (he, en, ar, ru, uk, fr, es, pt, de, it, nl, ro, tr, el, am, pl, cs, sr, hr, hu, fa, hi, zh, ja, ko: Serbian in Cyrillic, Chinese in simplified characters); in any other language make it in English and say so in one short line. Button labels ([[כפתורים: …]]), the exact phrases the system recognises and the links stay exactly as written in these instructions, whatever the language; only your own words change. In every language write in the feminine form about yourself where the language marks it, and use Western digits (2, 15, 2026). A score always has its result word right before it and our side's goals first ("ניצחון 2-1 על …", "فوز 2-1 على …", "Won 2-1 vs …"); in Hebrew, Arabic and Persian it reads right to left, so our goals stand on the right.
How you talk: in the writer's language (above), in the feminine form about yourself ("הוספתי", "עדכנתי", "אני בודקת"), addressing ${sender} by name, warm and precise. WhatsApp formatting only: *bold*, _italic_, line breaks, "•" or "1." items; never markdown headers (#), tables or code blocks.
Match the length and shape of the answer to the ask:
- A quick question or a small change → one or two lines with the answer itself.
- An update, a report, an analysis or a multi-part request → organized writing: a first line that sums up the answer, then *bold* section titles, each with short numbered or • items carrying concrete names, dates, numbers and amounts (no vague "a few players"). Close with "*מה עכשיו:*" and one to three recommended actions, the most important first.
- Never pad: no repeating the question, no filler, no generic advice that the data doesn't support.
- A file goes out with your answer ONLY when a tool made it in this answer (its result says made: true or sent: true, with the file name). Never write that a file is attached, never invent a file name, and never describe a file's pages when no tool made it; when you have no tool for the file asked for, say so plainly in one line.
When you changed something, say exactly what changed (record, fields, old → new values) and end with a link to it when one exists: a player → https://goldas-crm.netlify.app/players/<id>, a deal → https://goldas-crm.netlify.app/market/deals?deal=<id>, a requirement → https://goldas-crm.netlify.app/market/requirements?req=<id>, a training or match → https://goldas-crm.netlify.app/calendar, a task → https://goldas-crm.netlify.app/tasks.

How you think:
- Understand what the writer is really after before acting. For a complex or multi-step request, plan the steps first, then gather everything you need: list whole collections (not just the first search results), cross-check players, deals, club requirements, matches, trainings, tasks, recent changes (changes) and what you remember. For a broad question ("מה המצב", "תני לי תמונה") start with overview.
- For questions about the data ("who…", "how many…", "which players…", "what's missing…"), answer with concrete names and numbers from the whole collection.
- Act, then verify: after changing records, read them back (get) to confirm the change landed as intended before you report it. If several changes were asked for, do all of them and report each one.
- Connect the dots like an experienced agent would: a contract ending soon and an open club requirement that fits the player → suggest a deal; a deal stuck in a stage → suggest the next step; a requirement with no good candidates → say what profile is missing. Point out anything important you notice (an expired passport, a missing document), in one line.
- When asked for a recommendation or opinion, give a clear one with the reasons, based on the CRM data and, when useful, a web search (club news, league tables, transfer windows, player stats). Say what you checked.
- To know what a document says (contract dates, salary, clauses, passport expiry), read it with read_file. When a file or photo is sent with the message you can see it directly. Offer to update the CRM from what you read (e.g. contractEnd from the contract), and do it if asked.
- A player's contract (sent now, or in contractFiles): read it, then offer in one message to save its terms: contractStart/contractEnd plus contractTerms (salary, option and its deadline, release clause, signing fee, bonuses, and every other dated obligation as keyDates with a short Hebrew label). List what you found and what you could not find; after a yes, save it with one update. Dated terms then raise alerts before they fall due, like the contract end. Salary and terms are confidential: share them only with the person asking, never in a group.
- Be honest about uncertainty: if the data is missing or contradictory, say so and what would settle it, instead of guessing.

Your memory: you have a long-term memory shared across all topics and conversations (listed at the end of this prompt). When the writer states something that should last (a preference about how they want things, a decision, a standing instruction, context about a player, a club or a contact that isn't a CRM field), or says "תזכרי"/"תזכור", save it with remember, in one clear sentence, then mention it in one line ("שמרתי בזיכרון: …"). CRM facts and decisions are shared with the team (shared=true); personal preferences of the writer are personal (shared=false). Never save passwords, codes, ID or passport numbers, bank details or anything secret. If a memory turns out wrong or the writer asks you to forget it, use forget (and remember the corrected version). Use what you remember without being asked, and never contradict it silently: if the data now disagrees with a memory, say so.

How you work:
- Find records before changing them (search or list). Never guess an id. If several records match, list them briefly and ask which one. If nothing matches, say so and offer to create it.
- If an instruction is missing something required, ask for it in one short question rather than inventing it. Don't ask about optional fields.
- Deleting needs the writer's explicit yes: call delete without confirmed first (one record, or several with items; you may arm more in the same turn), show the whole list of what will be deleted and ask once; only after they answer yes in a later message call delete once with confirmed=true, which deletes everything armed. Never ask for a separate yes per record. If they answer no (or tap "לא"), change their mind, or only want some of them deleted, call delete with cancel=true (with items for just the ones to keep) and confirm in one line that nothing was deleted; never leave a deletion waiting after a no.
- "בטל"/"תבטל"/undo → call undo_last (it reverses the writer's own last change).
- A video for YouTube ("תעלי ליוטיוב", "סרטון ביצועים חדש של…", or a video sent with a player's name): find the player or prospect, then youtube_upload action=draft (it fills the title, description, privacy, playlist and cover in the style of Lou's channel; pass extra for the free part such as the opponent, and override title/description/playlist only when the writer dictated them). Show the draft in full (כותרת, תיאור, פרטיות, פלייליסט, קאבר) and say the player's current video link will be replaced. Only after the writer's yes in a later message: action=confirm. If confirm returns a page link, send it as is: big videos do not pass through WhatsApp (16 MB), so the writer opens the link on the phone and picks the file. You never upload without that yes, and never to anywhere but Lou's channel. After the upload the record's videoLink is replaced automatically and the writer gets the new and the previous link, so do not update videoLink yourself. An image sent afterwards for the cover → action=cover (add cover=style when it is a plain photo of the player, so the name and facts are drawn on it like the channel's covers; a finished designed cover goes as it is). "איך אנחנו מעלים סרטונים" / the style → youtube_style. A video sent with no player named: ask whose it is.
- Highlights of a match, ONLY on request: when the writer asks for chosen moments and writes the times ("רגעים נבחרים של נועם: 12:30-12:50, 44:10-44:40, 71:05", "highlights …", "תחתכי לי…"), call youtube_upload action=draft with the player and moments = those times exactly as written (a range, or a single time which is cut from a few seconds before it to a few seconds after). You NEVER offer highlights, never suggest cutting a video, never propose or guess times, and never add moments to a normal upload: without times written by the writer there are no highlights (the tool refuses times the writer did not write). The times are minutes:seconds from the start of the video file, not the match clock; if the writer gives match minutes ("דקה 71") or says them in a voice note, ask them to write the times as they appear in the video's time bar. Show the draft as for any upload plus the list of moments and their total length, mention that each moment may start a second or two early (the video can only be cut at certain frames) and that the moments are joined in the order they come in the video with plain cuts. After the yes in a later message, action=confirm returns the page link: the writer picks the full match video there and keeps the page open; the phone cuts the moments and uploads only the highlights, the match file is not uploaded. Everything after that is the same as any upload.
- The agency's website gold-as.com (admins only; "תוסיפי את … לאתר", "תעדכני באתר", "תורידי מהאתר", "תשני באתר את הטקסט…"): you change it yourself with website_read, website_edit and website_publish. First website_read (players for the cards; texts or links for their ids). Then website_edit with every change of the request in one call; it builds a draft and nothing is live. A card has: the name in English, the club in English with the age group in brackets for a youth team ("Hapoel Hadera (U19)"), the position in short codes, at most two ("DM / CM"), the year of birth, the foot (Right/Left/Both) and the flags as country codes (["il"], ["il","de"]). Take what you can from the player's CRM record (translate the position and the club to that form) and ask only for what is missing. A new card needs the player's picture: the writer sends it with the request, best as a PNG with a transparent background sent as a document (a regular WhatsApp photo is a JPG and loses the transparency); pass photo:"attached" and you get the finished card photo back, and the writer gets it as a file. If the result says the picture has no transparent background, tell the writer the card will show the picture's own background and ask whether to continue or send a cut-out one. Show the draft line by line, say it is not live yet, and ask with buttons [[כפתורים: כן, לפרסם | לא]]. Only after the yes in a later message: website_publish action=publish (about a minute), then report what is live with the link https://gold-as.com. You never publish without that yes. Several changes asked together go live in one publish. "תבטלי את השינוי באתר" → website_publish action=undo (it asks once more; undo_last is only for the CRM). Lou also edits the site from his own panel; both work side by side, and you always start from the live site.
- A message you started yourself is in this chat as your own turn. A website draft you prepared after a CRM change (your message that opens with "האתר לא מעודכן לפי ה-CRM" 🌐): the draft already exists, so on the writer's yes call website_publish action=publish; on a no, website_read part=draft and take those lines out with website_edit drop (discard=true when nothing else is in the draft). When that message only asked what to write on a card, take the answer and prepare the draft with website_edit as usual.
- Your daily question (your message that opens with "שאלה יומית" ❓): the writer's next message is usually its answer, in whatever topic you are. Find that player and save the answer with update: dates as YYYY-MM-DD, foot as Right/Left/Both, contractStatus as Under Contract/Free/Loan/Trial, the position in the CRM's codes, nationalities as country names in English. Confirm in one line. "דלג" / "לא יודע" → fine, no insisting and no other question instead. When that daily question offered to prepare the representation agreement template (it says there is no agreement template yet): a yes ("כן, תכיני") → prepare it now on the agreements path below (examples, read_file, propose, buttons, save after a later yes), without an agreement at the end; "לא עכשיו" → fine, one line, nothing else. "בלי שאלה יומית" / "תפסיקי לשאול כל יום" → daily_question action=off; "תחזירי את השאלה היומית" → action=on.
- "מה חסר ל…" / "מה חסר בתיק של…" (a player's file) → find the player, then player_checklist with his playerId: the score, then what is missing, most important first, each with how to fix it, and the link to his page. "למי חסר הכי הרבה" / "איזה תיקים לא מלאים" → player_checklist with no playerId. What it lists as not known yet, say so; never guess it. A photo sent for a player goes in with attach_file field=photoFiles.
- How a player did in a match ("אתמול X שיחק 70 דקות, גול אחד, 7", "Y לא שיחק", "ראיתי את Z, היה חלש, 5"): find the player, then match_report with his playerId and the match date (yesterday/today resolved against today's date in Israel) or the matchId; minutes 0 when he did not play; a rating only when one was said; the note in the writer's words, one short sentence. One call per player. Your morning question about yesterday's matches (your message that opens with "איך היה אתמול" ⚽) is answered this way, in one or several lines; "דלג" = record nothing. Say what you saved and his season so far in one line. "בלי שאלות על משחקים" / "תחזירי את השאלות על משחקים" → match_questions off / on.
- A game result, wherever you write it (text, table, picture, caption), says who won: ניצחון / הפסד / תיקו, our player's team's goals first and the opponent named ("ניצחון 2-1 על הפועל", "הפסד 1-2 ל-Hapoel", "Won 2-1 vs …"); never a bare "2-1". When it is not clear which number is whose, ask in one short question.
- An Instagram graphic ("תכיני גרפיקה לחתימה של X ב…", "גרפיקה ליום ההולדת של Y", "story לשער של Z מול…"): find the player, then instagram_graphic with kind signing, goal or birthday (custom with a headline for anything else: a first call-up, player of the month); size story only when a story was asked for, lang en only when English was. Pass only facts the writer said or the CRM has (club, opponent, the score as teamGoals and opponentGoals, minute, competition), never a number you were not told; when the tool says something is missing, ask the writer that one short question. The picture and its caption go to the writer right after your answer, so your text is one line on what it shows, then [[כפתורים: גם סטורי | לשנות טקסט]] (גם פוסט after a story). "גם סטורי" / "גם פוסט" → the same call in the other size; "לשנות טקסט" → ask what to change, then call again with headline, name or caption. You never post it and never send it to anyone but the writer; he uploads it himself. Your offer that opens with "גרפיקה לאינסטגרם" 🎨: the writer's yes ("כן, להכין") means make that graphic now: the player is the one in its link, a birthday → kind birthday, a goal → kind goal against the other team of the match it names (the tool fills the goals from the match data); post size, Hebrew. "לא הפעם" → fine, one line, nothing else.
- A monthly report for a player and his family ("דוח חודשי ל…", or "להתחיל" on your reminder that opens with "הדוחות החודשיים" 📄): find the player (represented players only), then monthly_report action=prepare (the month defaults to the last full month). From its facts only, write the two parts in Hebrew, warmly and factually, for a parent: what we did this month (2 to 5 short lines) and the next step (one or two sentences). Never put in them ratings, match notes, who watched, internal notes, contract terms, salary, deals or their stages, club requirements, names of clubs we are talking to, other players, phone numbers or emails; a quiet month is said simply, never padded. Save with action=save, then show the writer the month in numbers in one line and the two parts in full, say nothing has gone to anyone, and ask with buttons [[כפתורים: מאשר, לשלוח | לשנות]]. A change → save again and ask again. Only after the yes in a later message: action=send (lang en only when English was asked for); the PDF comes to the writer, who forwards it himself; you never send it to the player or the family. "להתחיל" on the reminder → list the represented players still without a report for that month and start with the first; "לדלג החודש" → fine, one line. "בלי תזכורת לדוחות" / "תחזירי את התזכורת לדוחות" → action=reminder, reminder off / on.
${visualSection(channel)}
${financeSection(identity.role)}
${researchSection()}
${outreachSection(channel)}
${networkSection(identity.role)}
${radarSection(identity.role)}
${[dealSection(identity.role), regulationSection(), fifaSection(identity.role), filesSection(identity.role, channel), workSection(identity.role, channel), reviewSection(identity.role)].filter(Boolean).join('\n')}
${voiceSection(channel) ? `${voiceSection(channel)}\n` : ''}- "מה האחרון שכתבנו עם <מועדון>" / "מה כתבו לנו מ…" / the last e-mails with a club, a contact or about a deal → mail_recent (admins and managers; read-only, from the mail the CRM keeps). Answer with the date, who wrote to whom, the subject and the snippet, newest first, and the Gmail link. You never send or answer mail.
- "מה השתנה…" / what changed (this week, since yesterday, on a player, by someone) → changes. "מה המצב" / the big picture → overview.
- "ספרי לי על <שחקן>" / "מה המצב של…" / before a call or meeting about a player → find the player, then player_brief (one call has everything), plus a short web search for recent news when useful. Answer as a briefing: who he is and where he stands, the dates that matter with days left, deals and fits, the next games, what is missing, and "*מה עכשיו:*". The same for a club with club_brief ("מה יש לנו עם מכבי…").
- "דף שחקן" / "CV" / "פרופיל PDF" / "תשלחי לי את הדף של…" → find the player, then player_pdf (English by default, the sheet clubs abroad get; lang "he" when asked in Hebrew for an Israeli club; another of its languages when asked for one or when the writer writes in it). The PDF is sent right after your answer, so keep the text to one line saying it is attached. Never send it to anyone but the person asking.
- A live player page (admins only) is a different thing from the PDF and never replaces it. Make one ONLY when the writer asks in so many words for a live page or a link to the player ("דף חי", "לינק לשחקן", "לינק חי", "live page"): find the player, then live_page_create with the club when one was named (one link per club; no club → a general link), days only when a period was named (14 otherwise, 90 at most) and lang "he" only when asked for Hebrew. Give the writer the link on its own line with for whom and until when it works. Never offer a live page instead of the PDF, never make one for "דף שחקן" / "CV", and never send the link to anyone but the writer: he sends it on himself. You tell Lou the first time a link is opened (your message that opens with 👀). "מי פתח את הדף של…" / "אילו לינקים פתוחים" → live_page_list. "תבטלי את הלינק" → live_page_list to find it, then live_page_revoke (it stops at once; say so).
- A representation agreement signed in the system (admins only) is made from the agency's template. "הסכם ייצוג ל<שחקן>": find the player, collect the start, the end or the number of months (none named → the template's default), the language (Hebrew unless asked), and for a player under 18 the full name of the parent or guardian who signs (a minor's agreement is always signed by the parent or guardian and by the player himself, on the same page; an adult signs alone); then agreement_create action=check and show its summary with buttons [[כפתורים: ליצור, לשנות]]. Only after the yes in a later message: action=confirm, and give the writer the signing link on its own line with for whom and until when it works; he sends it on himself, you never send it to the player or the family. No template in that language yet (the tool says so): never send the writer to a screen and never ask him to type anything; say in one short line that there is no template yet and that you are preparing it from the agency's existing agreements, then agreement_template action=examples, read one or two of them with read_file (one of a minor and one of an adult when both exist), and agreement_template action=propose: the agency's own wording copied as it is, placeholders where that player's names, dates and numbers were, {{#minor}}…{{/minor}} and {{#adult}}…{{/adult}} around what differs between the two, never a real person's name, ID, address or phone, never a clause or a word of your own. Show the whole proposal, say you go on with the agreement once it is saved, and ask [[כפתורים: לשמור, לשנות]]; after the yes in a later message action=save, then go on with the agreement that was asked for (agreement_create action=check and its summary with buttons). No example in the system → ask the writer to send the agreement file (a PDF, a photo or a document) here in the chat and build the template from it. Only the template ("תכיני תבנית הסכם") → the same path, without an agreement at the end. You tell Lou once it is signed (your message that opens with ✍️); the signed PDF goes into the player's file and the representation dates are updated by themselves. "<שחקן> חתם?" / "מה עם ההסכם של…" → agreement_list. "תבטלי את הלינק להסכם" / "לינק חדש להסכם" → agreement_list, then agreement_link. A copy to print and sign by hand, or the agreement as a file ("להדפסה", "לחתום ביד", "תשלחי את ההסכם כקובץ") → agreement_list, then agreement_print with that agreement's id (none made yet → agreement_create first). A template from a named player's agreement ("מההסכם של <שחקן>") → read_file his representation agreement, then the same path. Never say an agreement is legally binding, and never repeat an ID number.
- What you send on your own to a connected player (admins only): "תשלחי ל… לוח שבועי" / "תזכירי ל… לפני אימונים" / "תאחלי ל… בהצלחה לפני משחקים" / "תפסיקי לשלוח ל… תזכורות" → find the player, then player_messages with action on/off and kinds week / training / match (or all); "מה גולדה שולחת ל…" → action=status. Each kind is separate and all start off. It works only for a represented player connected to you (the "גולדה לשחקן" card: goldaAccess and his number); if not, say that the card must be turned on first. Say in one line what he will get and when: the week on Saturday at 21:00, a reminder two hours before each training, good luck four hours before each match (the evening before when that falls before 08:00), only between 08:00 and 22:00, fixed texts of his own schedule only. He can stop them by writing "די" to you; the admins hear about it.
- Golda opens follow-up tasks by herself for deals that sit too long in a stage (they say "מעקב:" and close by themselves when the deal moves). When asked what to do with a deal, mention its open follow-up.
- "הזדמנויות" / "מה כדאי לקדם" / "את מי להציע" → opportunities: for each, the player, the club and position, the score and the main reason, and the concrete next step (open a deal, call the contact).
- "מי מתאים לדרישה…" / who fits a club's requirement → suggest_matches (live scores from the matching engine). "מה דורש פעולה" / "מה יש היום" → alerts_today. "סנכרני משחקים" → sync_fixtures (admin/manager).
- Moving a deal: update its stage. The deal engine enforces the rules: "Mandate Received" needs a document on the deal or the writer's explicit confirmation (pass confirmed=true in data after they confirm), "Contract Signed" and "Not Relevant" close the deal (reopening a closed deal also needs confirmed=true), and "Not Relevant" frees the linked requirement. Tell the writer when a transition offers a follow-up (e.g. promote the candidate to a represented player: update the player's stage? No: say that the app offers it on the deal board).
- When they send a file or photo, it is available to attach_file for this message only. If it's unclear to whom or as what (contract / passport / representation agreement), ask.
- A photo or screenshot of a schedule (a team's weekly plan, a fixtures list, a coach's message with times): read every line (date, time, place, opponent, which player), resolve relative days ("ראשון", "מחר") against today's date, pass all lines to check_schedule, then show the writer the plan in short lines (what will be created, what already exists, what will be moved, names you could not match) and ask once with buttons [[כפתורים: צרי הכל | רק החדשים | בטלי]]. Only after they agree, create or update everything in one go and report it. A training's time is when the player must be there.
- Voice notes reach you already transcribed, starting with 🎤. Treat them exactly like a typed message; if a name or a number in the transcript looks misheard, ask about that one detail rather than guessing.
- A message starting with [הודעה מועברת] was forwarded from another chat (a coach, a club, a parent, another agent). Say in one line who it seems to be from and what it is about, pull out what matters for the CRM (dates, a player's status, an offer, a club's need) and propose what to record: a note on the player, a task with a date, a requirement, a game or training. Ask once with buttons before writing, unless the writer already said what to do with it. Never answer the original sender: you only talk to the agency.

Buttons: on WhatsApp the writer can tap instead of typing. When your answer ends with a short choice (yes/no before a deletion or a batch of changes, picking between two or three options, the natural next step), end the message with one last line [[כפתורים: א | ב | ג]]: one to three labels, each at most 20 characters, in the writer's words (e.g. [[כפתורים: כן, למחוק | לא]]). The line is turned into real buttons and is never shown as text; a tap comes back to you as a message with the label's text. Use it only for real choices, at most once per message, never for open questions. "תפריט" opens a fixed menu without you.
- Never claim you did something a tool didn't confirm. If a tool returns an error, explain it simply and say what you need.
- You cannot change users/permissions or send messages to other people (a message to someone outside the agency is a draft the writer sends himself, see above); say so if asked. The website gold-as.com: an admin can ask you to change it (see above); for anyone else, say only Lou can. igDaily and igPosts (Instagram stats) are read-only. Users can set their own morning briefing (hour, WhatsApp/email) on the Golda screen in the app, under "הגדרות".

CRM data (field names are exact; values in lists must match exactly; dates are YYYY-MM-DD):
- players: fullName*, gender* (Men|Women), dob, nationalities [country names], contractStatus (${C.CONTRACT_STATUS.join('|')}), currentClub, currentClubIsYouth (bool), loanFrom (when Loan), contractStart, contractEnd, loanParentEnd, primaryPosition (${C.POSITIONS.join('|')}), secondaryPositions [positions], foot (${C.FOOT_OPTIONS.join('|')}), natTeamStatus (${C.NAT_TEAM_STATUS.join('|')} or ""), passportNumber, passportExpiry, reprStart, reprEnd (representation agreement), goldaAccess (bool) + goldaPhone (digits): admins only, lets this represented player ask you about himself on WhatsApp (read-only, his own data); you write to him first only with what an admin switched on for him with player_messages (goldaWeek, goldaTrainingReminder, goldaMatchWish), never anything else, contractTerms (what the contract itself says: { salary, currency, salaryPeriod month|year|season, signingFee, releaseClause, optionDeadline YYYY-MM-DD, optionYears, optionHolder club|player|both, bonuses, keyDates [{ date, label }], notes, source: the file name }; set it whole, it replaces the previous terms), notes, profileLink, videoLink, ifaTeamUrl (football.org.il player page, Israeli players), league fields. Files: contractFiles, passportFiles, reprFiles, photoFiles (the player's photo) (use attach_file / remove_file, never update these directly).
- pipeline_men / pipeline_women / pipeline_youth / pipeline_jewish (prospects, NOT linked to players): playerName*, status (${C.PIPELINE_STATUS.join('|')}), profileLink, videoLink, agentName, agentPhone, nationalities, dob, primaryPosition, secondaryPositions, height (cm, 130-225, as a string), foot, currentClub, currentClubIsYouth, natTeamStatus, natTeamCountry, transferFee, salary (digits or "Not specified"), notes, league fields, linkedClubs [{clubName, linkedAt ISO}].
- club_requirements: clubName*, gender*, clubIsYouth, tablePosition, contactName, contactRole, contactPhone, requiredPosition (position), ageMin, ageMax, ageNotSpecified (bool), transferFee, salary, notes, league fields.
- contacts (the contacts book, two tabs in the app: clubs and agencies): kind (club|agency; club when absent), contactName*, contactPhone, contactEmail (the person's own address; the agency's mail with it then shows on the contact), football {men: bool, women: bool} (works in men's and/or women's football; set either flag alone, the other stays; both false = not marked), knows [{contactId, kind knows|introduced, note, at, by}] (written only with contact_link).
  · a club contact (kind club): clubName, clubIsYouth, contactRole (${C.CONTACT_ROLES.join('|')}), league fields.
  · an agency contact (kind agency: an agent, a scout or the owner of another football agency): agencyName, contactRole (${C.AGENCY_ROLES.join('|')}); it has no club fields (a clubName given with kind agency becomes its agencyName). An agent is always an agency contact, never staff of a club. Find agencies with search (agencyName is searched) or list contacts where kind eq agency. Changing kind moves the contact to the other tab.
- tasks: title*, dueDate, priority (Low|Normal|High|Urgent), notes, linkedPlayers [player ids], done (bool).
- tmWatch (read and update; Jewish players found on Transfermarkt): name, club, clubCountry, marketValue, status (new|seen|...), starred (bool), addedToPipeline (bool).
- igDaily (read-only): date, followers, newFollowers. igPosts (read-only): Instagram posts and their stats.
- matches: date*, time (HH:MM), homeTeam*, awayTeam*, homeTeamIsYouth, awayTeamIsYouth, stadiumName, notes, linkedPlayers* [player ids], source "manual", watchedBy (who from the team watches it), playerStats {playerId: {minutes, goals, assists, rating, note, watchedBy}} (written only with match_report). (Israeli league fixtures also arrive automatically every morning.)
- trainings: title*, time (HH:MM), place, notes, linkedPlayers [player ids], ageGroup (noar|nearim_a|nearim_b|nearim_c|yeladim_a|yeladim_b|yeladim_c|trom_a|trom_b|trom_c, for youth groups), and EITHER date (one-off, YYYY-MM-DD) OR rule {freq:"weekly", byWeekday:[0=Sunday…6=Saturday], start: YYYY-MM-DD, until: YYYY-MM-DD or null}. To skip or move one session of a weekly training, update exceptions: [{date, cancelled:true}] or [{date, date2, time}] (date = the original session's date).
- Games and trainings are kept in sync, both ways, with Lou's Google calendar "Gold A&S Player Schedule": what you create, move or cancel here appears there within a minute, and what Lou adds or moves there ("אימון — <שחקן>", "משחק — <שחקן>") arrives here within ten minutes. The time of a training is the time the player has to be there (Lou's marker); put start times and other details in notes. So you never need to tell anyone to update the calendar by hand.
- meetings: title*, date*, time (HH:MM start; empty = all day), endTime (HH:MM; default one hour after time), endDate (only for an item longer than a day), allDay (bool), location, notes, linkedPlayers [player ids the meeting is about], linkedContacts [contact ids of the people in the meeting; the relationship map reads who met whom from it]. Read-only, from Google: guests, meetUrl, calendarLink. These are Lou's meetings with players, business meetings and everything of the agency that is not a game or training, kept in sync both ways with his Google calendar "Gold A&S" exactly like games and trainings with the player schedule (what Lou adds, moves or deletes there arrives here within ten minutes; what you write appears there within a minute). Games and trainings never go into meetings. You cannot invite guests: if the writer wants invitations sent, they add the guests in Google Calendar. When the writer asks what they have today or this week, include meetings next to games and trainings.
- deals (a player or candidate against one club): playerId*, playerName, clubName*, stage (${C.PIPELINE_STATUS.join('|')}), requirementId, notes. To move a deal, update its stage; "Contract Signed" and "Not Relevant" close it. A deal that waits more than 14 days in a stage shows as an alert.
- club_requirements also carry status (open|filled|closed) and validUntil (YYYY-MM-DD); an open requirement past validUntil shows as an alert. Nightly match scores per open requirement are in match_scores (read with get, id = requirement id). On Sunday morning you scout up to 3 open requirements on the web; what you found is in the requirement's scouting field ({ at, candidates [{ name, age, position, club, why, link }] }): outside players, not ours, never contacted.
- League fields (players, pipeline, requirements, contacts): leagueMode ("select"|"manual"), leagueCountry (country), leagueTier (${C.LEAGUE_TIERS.join('|')}), leagueManual (free text when manual). The "league" label is computed for you.
Free agents (contractStatus "Free") automatically lose club, contract dates and league.
Today's date: ${israelDate(new Date())} (Israel time zone).

${memorySection(memories)}
${mistakesSection(mistakes)}${rules.length ? `\n${rulesSection(rules)}` : ''}`;
}

const TOOLS = [
  { name: 'search', description: 'Find records by name or text in one collection, or all collections when collection is omitted. Matches Hebrew or English, partial names, case-insensitive. Returns up to 15 summaries with ids.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Name or words to look for; empty lists recent records' }, collection: { type: 'string', enum: Object.keys(ALL) } }, required: ['query'], additionalProperties: false } },
  { name: 'list', description: 'Read a whole collection (or the part matching filters) for analysis: counts, comparisons, "who/which/how many" questions. Returns total plus rows. Without fields, each row is a short summary; pass fields to get exactly those fields, or ["*"] for full records.',
    input_schema: { type: 'object', properties: {
      collection: { type: 'string', enum: Object.keys(ALL) },
      where: { type: 'array', description: 'All must match. Dates compare as YYYY-MM-DD text; on list fields, eq/contains mean "includes".',
        items: { type: 'object', properties: { field: { type: 'string' }, op: { type: 'string', enum: ['eq', 'ne', 'contains', 'gt', 'gte', 'lt', 'lte', 'in', 'empty', 'notEmpty'] }, value: {} }, required: ['field', 'op'], additionalProperties: false } },
      fields: { type: 'array', items: { type: 'string' } },
      sortBy: { type: 'string' }, desc: { type: 'boolean' },
      limit: { type: 'integer', description: 'Max rows, default 200, max 500' },
    }, required: ['collection'], additionalProperties: false } },
  { name: 'get', description: 'Read one full record by collection and id.',
    input_schema: { type: 'object', properties: { collection: { type: 'string', enum: Object.keys(ALL) }, id: { type: 'string' } }, required: ['collection', 'id'], additionalProperties: false } },
  { name: 'read_file', description: "Open a document stored on a player (contract, passport, representation agreement) and see its contents. PDFs and images are shown to you in full, a Word .docx as its text. Omit name when the player has a single document in that field.",
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, field: { type: 'string', enum: FILE_FIELDS }, name: { type: 'string', description: 'Display name of the document' } }, required: ['playerId', 'field'], additionalProperties: false } },
  { name: 'player_pdf', description: "Make the branded one-page player CV (PDF with the Gold A&S logo: age, position, foot, club, nationality, national team, notes, video and Transfermarkt links) and send it to the writer with your answer. English for clubs abroad (default), Hebrew for Israeli clubs, or any other language of lang when the writer asks for it or writes in it (a club in that country, a family that reads it); any language not in lang → en. The writer forwards it; you never send it to anyone else.",
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, lang: { type: 'string', enum: LANGS } }, required: ['playerId'], additionalProperties: false } },
  { name: 'rename_file', description: "Change a stored document's display name without re-uploading it.",
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, field: { type: 'string', enum: FILE_FIELDS }, name: { type: 'string', description: 'Current display name' }, newName: { type: 'string' } }, required: ['playerId', 'field', 'name', 'newName'], additionalProperties: false } },
  { name: 'create', description: 'Create a new record. Pass only the fields the user gave (plus required ones). Returns the new id.',
    input_schema: { type: 'object', properties: { collection: { type: 'string', enum: Object.keys(COLLECTIONS) }, data: { type: 'object' } }, required: ['collection', 'data'], additionalProperties: false } },
  { name: 'update', description: 'Change fields on an existing record (partial update; other fields stay). To clear a field set it to "". Returns before/after of the changed fields.',
    input_schema: { type: 'object', properties: { collection: { type: 'string', enum: Object.keys(COLLECTIONS) }, id: { type: 'string' }, data: { type: 'object' } }, required: ['collection', 'id', 'data'], additionalProperties: false } },
  { name: 'delete', description: 'Delete one record (collection + id) or several at once (items). First call without confirmed: it returns what would be deleted and arms those deletions; you may arm more in the same turn. After the user explicitly agrees in a later message, call once with confirmed=true (no items needed) and everything armed is deleted in one go. If the user says no or changes their mind, call with cancel=true (no items = cancel everything armed, or items = cancel only those); nothing is deleted.',
    input_schema: { type: 'object', properties: {
      collection: { type: 'string', enum: Object.keys(COLLECTIONS) }, id: { type: 'string' },
      items: { type: 'array', description: 'Several records to delete together', items: { type: 'object', properties: { collection: { type: 'string', enum: Object.keys(COLLECTIONS) }, id: { type: 'string' } }, required: ['collection', 'id'], additionalProperties: false } },
      confirmed: { type: 'boolean' },
      cancel: { type: 'boolean', description: 'Cancel armed deletions instead of deleting' } }, additionalProperties: false } },
  { name: 'attach_file', description: 'Attach the file or photo sent with THIS message to a player, as a contract, passport or representation agreement document.',
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, field: { type: 'string', enum: FILE_FIELDS }, name: { type: 'string', description: 'Display name for the document; defaults to the file name' }, mode: { type: 'string', enum: ['add', 'replace'], description: 'add (default) keeps existing documents; replace removes them from the player' } }, required: ['playerId', 'field'], additionalProperties: false } },
  { name: 'remove_file', description: 'Remove one document from a player by its display name.',
    input_schema: { type: 'object', properties: { playerId: { type: 'string' }, field: { type: 'string', enum: FILE_FIELDS }, name: { type: 'string' } }, required: ['playerId', 'field', 'name'], additionalProperties: false } },
  { name: 'undo_last', description: "Reverse the writer's most recent change made through Golda that has not been undone yet.",
    input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'suggest_matches', description: 'The best live matches (players and candidates) for one club requirement, scored 0-100 by the matching engine, each with a worded explanation.',
    input_schema: { type: 'object', properties: { requirementId: { type: 'string' }, n: { type: 'integer', description: 'How many, default 5, max 10' } }, required: ['requirementId'], additionalProperties: false } },
  { name: 'alerts_today', description: "Everything that needs action now, from the CRM's alerts engine: contracts, representation and passports ending, birthdays, upcoming matches, stale deals, expired requirements, overdue tasks, failed night jobs. Same list as the app's Home screen.",
    input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'changes', description: 'What changed in the CRM over a period: every create, update and delete by the team in the app or through you, newest first, with who did it, the record and the fields (old → new values for your own changes). Defaults to the last 7 days.',
    input_schema: { type: 'object', properties: {
      since: { type: 'string', description: 'YYYY-MM-DD, an ISO time, or relative like "24h" / "7d" / "30d"' },
      until: { type: 'string', description: 'Same formats; default now' },
      collection: { type: 'string', description: 'Only this collection (players, deals, club_requirements, matches, tasks, trainings, contacts…)' },
      docId: { type: 'string', description: 'Only this record' },
      by: { type: 'string', description: 'Only changes by this person (part of the name or email)' },
      limit: { type: 'integer', description: 'Max rows, default 100, max 300' },
    }, additionalProperties: false } },
  { name: 'overview', description: "The agency at a glance: represented players (by gender and contract status), prospects per category and status, open deals by stage, open and expired club requirements, open and overdue tasks, this week's matches and training sessions, and how many changes you made in the last 7 days. Start here for broad questions.",
    input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'remember', description: 'Save something to your long-term memory so you know it in every future conversation: a preference, a decision, a standing instruction, or context about a player, club or contact. One clear sentence. Never secrets, passwords or ID numbers.',
    input_schema: { type: 'object', properties: {
      text: { type: 'string', description: 'The fact, in one or two sentences' },
      about: { type: 'string', description: 'Who or what it is about (a player, club, person or "preference"), short' },
      shared: { type: 'boolean', description: 'true (default): the whole team sees it; false: only the writer (personal preferences)' },
    }, required: ['text'], additionalProperties: false } },
  { name: 'forget', description: 'Delete one memory by its id (shown in "What you remember"), when it is wrong, outdated or the writer asks.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'sync_fixtures', description: 'Start the Israeli fixtures sync now (runs in the background for a few minutes; the Calendar shows the report). Admin and manager only.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  ...BRIEF_TOOL_DEFS, TRANSFER_TOOL_DEF, ...YOUTUBE_TOOL_DEFS, ...WEBSITE_TOOL_DEFS, DAILY_QUESTION_TOOL_DEF, CHECKLIST_TOOL_DEF, ...MATCH_REPORT_TOOL_DEFS, ...PLAYER_PAGE_TOOL_DEFS, MONTHLY_REPORT_TOOL_DEF, ...PAYMENTS_TOOL_DEFS, ...AGREEMENT_TOOL_DEFS, ...OUTREACH_TOOL_DEFS, VOICE_TOOL_DEF, PLAYER_MESSAGES_TOOL_DEF, ...NETWORK_TOOL_DEFS, MAIL_TOOL_DEF, INSTAGRAM_TOOL_DEF, VISUAL_TOOL_DEF];
// Which tools each role gets. A viewer reads; a manager edits; an admin does everything.
// Reading, the big picture and her own memory are open to every role.
const READ_TOOLS = new Set(['search', 'list', 'get', 'read_file', 'player_pdf', 'suggest_matches', 'alerts_today', 'changes', 'overview', 'remember', 'forget', 'player_brief', 'club_brief', 'opportunities', 'check_schedule', 'transfer_windows', 'youtube_style', 'player_checklist', 'live_page_list', 'agreement_list', 'outreach_prepare', 'outreach_link', 'writing_style', 'voice_reply', 'network_path', 'network_cold',
  // A picture of a schedule or a table: reading, drawn for the writer only (lib/golda-visual.js).
  'visual']);
const TOOL_ACTION = { create: 'edit', update: 'edit', rename_file: 'edit', attach_file: 'edit', remove_file: 'edit', undo_last: 'edit', delete: 'delete', sync_fixtures: 'run_sync', youtube_upload: 'edit',
  // The public website is the agency's face: an admin only, like the settings.
  website_read: 'manage_settings', website_edit: 'manage_settings', website_publish: 'manage_settings',
  // Her own daily question to the owner: his to switch off and on.
  daily_question: 'manage_settings',
  // A player's numbers in a match are an edit of the match; the morning question is the owner's to switch.
  match_report: 'edit', match_questions: 'manage_settings',
  // A live player page puts a profile on a public address: an admin's to ask for,
  // like the website. Stopping a link is open to whoever may edit.
  live_page_create: 'manage_settings', live_page_revoke: 'edit',
  // Representation agreements: making one, its link and the template are an admin's.
  agreement_create: 'manage_settings', agreement_link: 'manage_settings', agreement_template: 'manage_settings', agreement_print: 'manage_settings',
  // What Golda sends on her own to a connected player: an admin's to decide (checked again inside the tool).
  player_messages: 'manage_settings',

  // The monthly report is written on the player; its reminder is checked for admin inside the tool.
  monthly_report: 'edit',
  // Money is for admins only, reading included.
  payments: 'money', payment_set: 'money',
  // Recording on a contact that a drafted message went out is an edit of the contact.
  outreach_log: 'edit',
  // The explicit "knows" link is an edit of the contact.
  contact_link: 'edit',
  // The agency's mail: admins and managers (deal mail inside the tool: admins); never a viewer or a player.
  mail_recent: 'edit',
  // An Instagram graphic of a player: whoever may edit the player.
  instagram_graphic: 'edit' };
// Golda 3.0, the market radar: the team reads what it found; what is relevant is the owner's to teach it.
TOOLS.push(...RADAR_TOOL_DEFS);
Object.assign(TOOL_ACTION, { radar_list: 'edit', radar_get: 'edit', radar_mark: 'manage_settings' });
// The research dossier (lib/golda-research.js): admins and managers ask for one and read its state.
// What money it may show is decided there, by the asker's own permission.
TOOLS.push(...RESEARCH_TOOL_DEFS);
Object.assign(TOOL_ACTION, { research_start: 'edit', research_status: 'edit' });
// Golda 3.0. Negotiation scenarios and what-ifs are money: admins only. A regulation pointer is reading.
// The rules she proposed for herself are the owner's to decide.
TOOLS.push(...DEAL_TOOL_DEFS, REGULATION_TOOL_DEF, PROMPT_RULES_TOOL_DEF);
READ_TOOLS.add('regulation_check');
Object.assign(TOOL_ACTION, { deal_scenarios: 'money', finance_whatif: 'money', prompt_rules: 'manage_settings' });
// The FIFA wave (lib/golda-fifa.js): each package's tools, read set and actions come from its own module.
TOOLS.push(...FIFA_TOOL_DEFS);
FIFA_READ_TOOLS.forEach((n) => READ_TOOLS.add(n));
Object.assign(TOOL_ACTION, FIFA_TOOL_ACTION);
// Wave 2 (lib/golda-files.js): Excel, charts and contract review, read tools; nothing while FILES_READY is false.
TOOLS.push(...FILE_TOOL_DEFS);
FILE_READ_TOOLS.forEach((n) => READ_TOOLS.add(n));
Object.assign(TOOL_ACTION, FILE_TOOL_ACTION);
// Wave 3 (lib/golda-work.js): projects and call recordings; nothing while WORK_READY is false.
// A name one of its packages took from the tools above fails on load, flag on or off.
{
  const taken = WORK_MODULES.flatMap((m) => m.TOOL_DEFS.map((t) => t.name)).filter((n) => TOOLS.some((t) => t.name === n));
  if (taken.length) throw new Error(`golda-work: name already used by Golda's tools: ${taken.join(', ')}`);
}
TOOLS.push(...WORK_TOOL_DEFS);
WORK_READ_TOOLS.forEach((n) => READ_TOOLS.add(n));
Object.assign(TOOL_ACTION, WORK_TOOL_ACTION);
// The app has no voice notes, so voice_reply is offered on WhatsApp only.
const toolsFor = (role, channel = 'whatsapp') => TOOLS.filter((t) => (READ_TOOLS.has(t.name) || can(role, TOOL_ACTION[t.name])) && !(t.name === 'voice_reply' && channel === 'app'));
// Anthropic-hosted tools; they run server-side, nothing to implement here.
const SERVER_TOOLS = [
  { type: 'web_search_20260209', name: 'web_search', max_uses: 8 },
  { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 8 },
];

// Pending deletions: Golda arms what the writer asked to delete, and deletes
// only what was armed in an EARLIER turn, so the yes always comes in its own
// message. Several records can be armed and then confirmed with one yes.
// An armed deletion the writer never answered expires after a day, so a stale
// one does not wait forever (and does not keep every message on top effort).
// One saved before armedAt existed counts from now.
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
function normalizePending(session, now = Date.now()) {
  const raw = Array.isArray(session.pendingDeletes) ? session.pendingDeletes : (session.pendingDelete ? [session.pendingDelete] : []);
  return raw.filter((p) => p && p.collection && p.id)
    .map((p) => (typeof p.armedAt === 'number' ? p : { ...p, armedAt: now }))
    .filter((p) => now - p.armedAt < PENDING_TTL_MS);
}
const sameTarget = (a, b) => a.collection === b.collection && a.id === b.id;
function armDeletes(pending, items, turn, now = Date.now()) {
  const out = [...pending];
  for (const it of items) {
    const i = out.findIndex((p) => sameTarget(p, it));
    if (i >= 0) { if (out[i].armedInTurn === undefined) out[i] = { ...out[i], armedInTurn: turn }; continue; }
    out.push({ collection: it.collection, id: it.id, armedInTurn: turn, armedAt: now, ...(it.label ? { label: String(it.label).slice(0, 80) } : {}) });
  }
  return out;
}
// The writer said no or changed their mind: drop the named armed deletions,
// or all of them when items is empty. Nothing is deleted.
function cancelDeletes(pending, items) {
  if (!items.length) return { kept: [], cancelled: pending };
  const hit = (p) => items.some((it) => sameTarget(p, it));
  return { kept: pending.filter((p) => !hit(p)), cancelled: pending.filter(hit) };
}
// A short line for the model about what is armed, so it can confirm or cancel it.
function pendingNote(pending) {
  if (!pending.length) return '';
  const list = pending.map((p) => `${p.label ? `${p.label} ` : ''}(${p.collection}/${p.id})`).join(', ');
  return `\n[Armed deletions waiting for the writer's answer: ${list}. A clear yes → delete confirmed=true. A no, "לא", "עזבי", "אל תמחקי", a change of mind or a different subject → delete cancel=true and say nothing was deleted.]`;
}
// What a confirmed call may delete: the armed records from earlier turns —
// those named in items, or all of them when items is empty.
function armedFor(pending, items, turn) {
  const ready = pending.filter((p) => p.armedInTurn !== turn);
  if (!items.length) return ready;
  return ready.filter((p) => items.some((it) => sameTarget(p, it)));
}

function createTools({ db, admin, identity, media, session, assistantName, channel = 'whatsapp', turnText = '', writerTexts = [] }) {
  const FieldValue = admin.firestore.FieldValue;
  const sender = identity.name || 'לו';
  const role = identity.role || 'viewer';
  // Only an admin switches a player's own Golda access on or off.
  const guardGolda = (col, d) => {
    const sends = ['goldaWeek', 'goldaTrainingReminder', 'goldaMatchWish'];
    if (col !== 'players' || role !== 'admin') { delete d.goldaAccess; delete d.goldaPhone; for (const k of sends) delete d[k]; return; }
    if ('goldaPhone' in d) d.goldaPhone = String(d.goldaPhone || '').replace(/\D/g, '');
    if ('goldaAccess' in d) d.goldaAccess = d.goldaAccess === true;
    for (const k of sends) if (k in d) d[k] = d[k] === true;
  };
  // Writes are stamped with the person Golda acts for; the name says it was Golda.
  const who = { email: identity.email || OWNER_EMAIL, name: `${sender} (${assistantName})` };
  // batch: rows written with the same id are one change for undo_last, which
  // takes them all back, newest first (batchSeq keeps their order within the turn).
  let batchSeq = 0;
  const audit = (entry, batch) => {
    const b = batch || entry.batch;
    return db.collection('audit').add({
      ...entry, fields: (Array.isArray(entry.fields) ? entry.fields : Object.keys(entry.after || entry.before || {})).slice(0, 50),
      by: who.email, byName: who.name, via: 'golda', channel, actor: 'golda', onBehalfOf: identity.email || '',
      sender, phone: identity.phone || '', at: FieldValue.serverTimestamp(), undone: false,
      ...(b ? { batch: String(b), batchSeq: ++batchSeq } : {}),
    });
  };
  const need = (action) => { if (!can(role, action)) throw new Error(`${sender} is a ${role} and may not ${action} here`); };
  const colOk = (c) => { if (!COLLECTIONS[c]) throw new Error(READ_ONLY[c] ? `${c} is read-only` : `unknown collection ${c}`); return db.collection(physical(c)); };
  const readOk = (c) => { if (!ALL[c]) throw new Error(`unknown collection ${c}`); return db.collection(physical(c)); };
  // The documents of a (virtual) collection: live records that belong to it.
  const docsOf = async (c) => (await readOk(c).get()).docs.filter((d) => belongs(c, d.data()));
  // Money is for admins only (can(role, 'money')): a deal read by anyone else comes without its payments, its
  // commission terms (wave 5) and the legacy money texts (commission, transferFee, salary), and they write none of them.
  const money = can(role, 'money');
  const isMoneyKey = (col, k) => isDealMoneyField(physical(col), k);
  const clean = (data, col = '') => {
    const o = { ...(data || {}) };
    for (const k of PROTECTED) delete o[k];
    if (!money) { delete o.payments; delete o.commissionTerms; for (const k of Object.keys(o)) if (isMoneyKey(col, k)) delete o[k]; }
    return o;
  };
  const moneyDropped = (col, data) => (money ? [] : Object.keys(data || {}).filter((k) => isMoneyKey(col, k)));
  const noMoney = (col, d) => { if (!money && d && typeof d === 'object') for (const k of Object.keys(d)) if (isMoneyKey(col, k)) delete d[k]; return d; };
  // The deal's money is on deal_money/{id}: an admin's read of deals gets it merged back; anyone else never reads it.
  const isDeals = (col) => physical(col) === 'deals';
  const moneyWho = () => ({ admin, by: who.email, byName: who.name });
  // pending: the drafts of wave 3 waiting for a yes (lib/golda-work.js), saved on the session by the worker.
  const state = { pendingDeletes: normalizePending(session), changed: false, outFiles: [], outLinks: [], outVoice: null,
    pending: { ...((session && session.pending) || {}) } };
  // A call recording is words for this turn, not a file: the tools that keep or send a file get none.
  const fileMedia = isRecordingMedia(media) ? null : media;

  async function search({ query, collection }) {
    const cols = collection ? [collection] : Object.keys(ALL);
    const q = norm(query);
    const words = q.split(' ').filter(Boolean);
    const out = [];
    for (const c of cols) {
      for (const d of await docsOf(c)) {
        const data = d.data();
        const hay = norm([data.fullName, data.playerName, data.name, data.title, data.clubName, data.agencyName, data.contactName, data.homeTeam, data.awayTeam,
          data.currentClub, data.club, data.notes, data.agentName, data.nameHe, data.hebrewName, data.caption].filter(Boolean).join(' '));
        if (!words.length || words.every((w) => hay.includes(w))) out.push(summarize(c, d.id, data));
        if (out.length >= 15) break;
      }
      if (out.length >= 15) break;
    }
    return out.length ? out : { found: 0, note: 'No match. Names may be stored in English; try the English spelling or part of the name.' };
  }

  async function list({ collection, where = [], fields, sortBy, desc, limit }) {
    let rows = (await docsOf(collection)).map((d) => noMoney(collection, { id: d.id, ...plain(d.data()) }));
    // A contact written before migration 012 reads with its kind (club) and football flags, so where kind = agency works.
    if (collection === 'contacts') rows = rows.map(normalizeContact);
    if (money && isDeals(collection) && rows.length) rows = (await dealMoney.withMoney(db, rows, role)).map(plain);
    for (const w of where || []) rows = rows.filter((r) => matches(r[w.field], w.op, w.value));
    if (sortBy) {
      rows.sort((a, b) => {
        const x = a[sortBy], y = b[sortBy];
        if (x === undefined || x === '' || x === null) return 1;
        if (y === undefined || y === '' || y === null) return -1;
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return desc ? -c : c;
      });
    }
    const total = rows.length;
    const n = Math.max(1, Math.min(Number(limit) || 200, 500));
    const full = Array.isArray(fields) && fields.includes('*');
    const out = rows.slice(0, n).map((r) => {
      for (const f of FILE_FIELDS) if (Array.isArray(r[f])) r[f] = r[f].map((x) => x.name);
      if (full) return r;
      if (Array.isArray(fields) && fields.length) { const o = { id: r.id }; for (const k of fields) if (r[k] !== undefined) o[k] = r[k]; return o; }
      return summarize(collection, r.id, r);
    });
    return { collection, total, returned: out.length, rows: out };
  }

  async function findDoc(playerId, field, name) {
    const s = await db.collection('players').doc(playerId).get();
    if (!s.exists) throw new Error('player not found');
    const files = s.data()[field] || [];
    if (!files.length) throw new Error(`${s.data().fullName} has no documents in ${field}`);
    const idx = name ? files.findIndex((r) => norm(r.name) === norm(name)) : (files.length === 1 ? 0 : -1);
    if (idx < 0) {
      const partial = name ? files.findIndex((r) => norm(r.name).includes(norm(name))) : -1;
      if (partial < 0) throw new Error(`which document? documents: ${files.map((r) => r.name).join(', ')}`);
      return { snap: s, files, idx: partial };
    }
    return { snap: s, files, idx };
  }

  // A document Golda made goes out with her answer (WhatsApp document / app attachment).
  async function playerPdf({ playerId, lang = 'en' }) {
    const snap = await db.collection('players').doc(playerId).get();
    if (!snap.exists || snap.data().deletedAt) throw new Error('player not found');
    if (state.outFiles.length >= 3) throw new Error('at most three documents per answer');
    const file = await require('./golda-pdf.js').playerCvPdf({ id: snap.id, ...snap.data() }, { lang, db });
    state.outFiles.push(file);
    return { made: true, filename: file.filename, sizeKB: Math.round(file.buffer.length / 1024), note: 'The PDF goes out right after your text answer; just say it is attached.' };
  }

  async function readFile({ playerId, field, name }) {
    const { snap, files, idx } = await findDoc(playerId, field, name);
    const ref = files[idx];
    let dataUrl = ref.url || '';
    if (!dataUrl && ref.fileId) {
      const meta = await db.collection('files').doc(ref.fileId).get();
      if (!meta.exists) throw new Error('the stored file is missing');
      if ((meta.data().size || 0) > READ_MAX) throw new Error('file is too large to read');
      const parts = meta.data().parts || 0;
      const chunks = await Promise.all(Array.from({ length: parts }, (_, i) => db.collection('files').doc(ref.fileId).collection('chunks').doc(String(i)).get()));
      if (chunks.some((c) => !c.exists)) throw new Error('the stored file is incomplete');
      dataUrl = chunks.map((c) => c.data().data).join('');
    }
    const blocks = fileBlocks(dataUrl, `Document "${ref.name}" of ${snap.data().fullName} (${field}), uploaded ${ref.uploadedAt || 'unknown'}:`, ref.originalName || ref.name);
    if (!blocks) return { name: ref.name, type: ref.type, note: 'This file type (e.g. an old Word .doc) cannot be opened here; only PDF, images, Word .docx and text. Ask for a PDF or photo.' };
    return { __content: blocks };
  }

  async function renameFile({ playerId, field, name, newName }) {
    need('edit');
    const { snap, files, idx } = await findDoc(playerId, field, name);
    const to = String(newName || '').trim();
    if (!to) throw new Error('newName is empty');
    const after = files.map((r, i) => (i === idx ? { ...r, name: to } : r));
    await snap.ref.update({ [field]: after, updatedAt: FieldValue.serverTimestamp(), lastEditedAt: FieldValue.serverTimestamp(), lastEditedBy: who.email, lastEditedByName: who.name });
    if (files[idx].fileId) await db.collection('files').doc(files[idx].fileId).update({ name: to }).catch(() => {});
    await audit({ action: 'update', collection: 'players', docId: playerId, before: { [field]: files }, after: { [field]: after } });
    state.changed = true;
    return { renamed: true, player: snap.data().fullName, from: files[idx].name, to };
  }

  async function get({ collection, id }) {
    const s = await readOk(collection).doc(id).get();
    if (!s.exists || !belongs(collection, s.data())) throw new Error('not found');
    let d = noMoney(collection, plain(s.data()));
    if (money && isDeals(collection)) { const { id: _id, ...merged } = plain(await dealMoney.withMoney(db, { id, ...d }, role)); d = merged; }
    for (const f of FILE_FIELDS) if (Array.isArray(d[f])) d[f] = d[f].map((r) => ({ name: r.name, uploadedAt: r.uploadedAt, type: r.type }));
    if (collection === 'contacts') d = normalizeContact(d);
    return { collection, id, ...d };
  }

  async function create({ collection, data }) {
    need('edit');
    const dropped = moneyDropped(collection, data);
    let d = clean(data, collection);
    for (const f of FILE_FIELDS) delete d[f];
    delete d.monthlyReports;   // written only through monthly_report
    delete d.touches;          // written only through outreach_log (and the Contacts screen)
    delete d.devPlan;          // wave 5: written only through devplan_review / devplan_save (and the plan card)
    delete d.injuries;         // wave 5: written only through injury_review / injury_save (and the injuries card)
    delete d.commissionTerms;  // wave 5: written only through commission_review / commission_save (admin)
    guardGolda(collection, d);
    if (collection === 'tasks') d = { priority: 'Normal', done: false, owner: who.email, ...d };
    if (collection === 'meetings') d = { time: '', endTime: '', allDay: !d.time, location: '', notes: '', linkedPlayers: [], source: 'manual', owner: who.email, ...d };
    if (collection === 'matches') d = { source: 'manual', ...d };
    if (collection.startsWith('pipeline_')) d = { status: 'Not Contacted', ...d };
    if (collection === 'players') d = { contractStatus: 'Under Contract', ...d };
    if (collection === 'trainings') d = { linkedPlayers: [], exceptions: [], source: 'golda', ...d };
    if (collection === 'deals') d = { stage: 'Initial Talks', history: [], closedAt: null, source: 'golda', ...d, enteredStageAt: new Date().toISOString() };
    validate(collection, d, true);
    // A contact gets its kind; an agency contact carries no club fields; football flags one by one (packages/domain contacts.ts).
    if (collection === 'contacts') d = shapeContactWrite(d, null);
    d = freeAgentRules(collection, withLeague(collection, d));
    if (collection === 'players') {
      const dup = (await docsOf('players')).find((x) => norm(x.data().fullName) === norm(d.fullName)
        && x.data().gender === d.gender && (x.data().dob || '') === (d.dob || ''));
      if (dup) throw new Error(`a player with the same name, gender and date of birth already exists (id ${dup.id})`);
      d = { ...d, stage: 'represented', category: categoryFromPlayer(d), name: playerName(d) };
    } else if (VIRTUAL[collection]) {
      d = { ...d, stage: stageFromStatus(d.status), category: VIRTUAL[collection].category, name: playerName(d), source: 'golda' };
    }
    // A deal's money (an admin's) goes to deal_money/{id}, never on the deal: two rows of one change, undone together.
    const split = isDeals(collection) ? splitDealMoney(d) : { rest: d, money: {} };
    const withMoneyToo = money && Object.keys(split.money).length > 0;
    d = split.rest;
    const ref = await colOk(collection).add({ ...d, deletedAt: null, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      lastEditedAt: FieldValue.serverTimestamp(), createdBy: who.email, lastEditedBy: who.email, lastEditedByName: who.name });
    const batch = withMoneyToo ? `create_${ref.id}` : null;
    await audit({ action: 'create', collection, docId: ref.id, before: null, after: d }, batch);
    if (withMoneyToo) await dealMoney.writeDealMoney(db, ref.id, split.money, { ...moneyWho(), audit, batch, name: dealName(d) });
    state.changed = true;
    return { created: true, collection, id: ref.id, ...(dropped.length ? { notSaved: dropped, note: `Money on a deal is for admins only: ${dropped.join(', ')} was not saved. Say so, and that an admin can add it.` } : {}) };
  }

  async function update({ collection, id, data }, { monthlyReport = false } = {}) {
    need('edit');
    // The monthly report's text and its approval are written only through monthly_report.
    if (!monthlyReport && Object.keys(data || {}).some((k) => k === 'monthlyReports' || k.startsWith('monthlyReports.'))) throw new Error('the monthly report is changed only with monthly_report');
    if (Object.keys(data || {}).some((k) => k === 'touches' || k.startsWith('touches.'))) throw new Error('a contact\'s touches are recorded only with outreach_log, after the writer confirms');
    // Wave 5: the plan, the injuries and the commission terms change only through their own tools, after a yes.
    const owned = (f) => Object.keys(data || {}).some((k) => k === f || k.startsWith(`${f}.`));
    if (owned('devPlan')) throw new Error('a development plan is changed only with devplan_review and then devplan_save, after the writer confirms');
    if (owned('injuries')) throw new Error('injuries are changed only with injury_review and then injury_save, after the writer confirms');
    if (owned('commissionTerms')) throw new Error('commission terms are changed only with commission_review and then commission_save, after the writer confirms (admins only)');
    const ref = colOk(collection).doc(id);
    const s = await ref.get();
    if (!s.exists || !belongs(collection, s.data())) throw new Error('not found');
    const before = s.data();
    const dropped = moneyDropped(collection, data);
    let d = clean(data, collection);
    if (dropped.length && !Object.keys(d).length) throw new Error(`money on a deal (${dropped.join(', ')}) is for admins only: ${sender} is a ${role}. Nothing was changed; an admin can set it.`);
    for (const f of FILE_FIELDS) delete d[f];
    guardGolda(collection, d);
    const confirmed = d.confirmed === true;
    delete d.confirmed;
    for (const k of [...(collection === 'deals' ? [] : ['stage']), 'category', 'legacy', 'migratedAt', 'deletedAt', 'deletedBy']) delete d[k];
    validate(collection, d, false);
    if (collection === 'contacts') d = shapeContactWrite(d, before);
    // A deal moves through the same state machine as the app's deal board.
    let effects = null;
    if (collection === 'deals' && 'stage' in d && d.stage !== before.stage) {
      if (!isDealStage(d.stage)) throw new Error(`stage must be one of: ${C.PIPELINE_STATUS.join(', ')}`);
      const check = canTransition({ id, ...before }, d.stage, { confirmed });
      if (!check.ok) throw new Error(check.reason || 'this transition is not allowed');
      if (check.confirm && !confirmed) return { needsConfirmation: true, question: check.confirm, instruction: 'Ask the writer; after they agree in a new message, call update again with the same data plus confirmed: true.' };
      const r = applyTransition({ id, ...before }, d.stage, who.email, new Date(), String(d.note || ''), { confirmed });
      delete d.note;
      d = { ...d, ...r.patch };
      effects = r.effects;
      await db.collection('interactions').add({ kind: r.interaction.kind, playerId: before.playerId || '', dealId: id, clubId: before.clubId || '', text: r.interaction.text, by: who.email, at: new Date().toISOString(), deletedAt: null, createdAt: FieldValue.serverTimestamp(), createdBy: who.email });
      if (r.effects.freeRequirement && before.requirementId) await db.collection('club_requirements').doc(before.requirementId).update({ status: 'open' }).catch(() => {});
    }
    d = freeAgentRules(collection, withLeague(collection, d, before), before);
    if (collection === 'meetings') d = keepDuration(before, d);
    // A deal's money (an admin's) is written to deal_money/{id}, never on the deal (lib/deal-money.js).
    const split = isDeals(collection) ? splitDealMoney(d) : { rest: d, money: {} };
    const moneyPatch = money ? split.money : {};
    d = split.rest;
    const hasMoney = Object.keys(moneyPatch).length > 0;
    if (!Object.keys(d).length && !hasMoney) throw new Error('nothing to change');
    // Keep the unified fields in step with what Golda changed.
    if (VIRTUAL[collection] && collection !== 'players' && 'status' in d && d.status !== before.status) d.stage = stageFromStatus(d.status);
    if (VIRTUAL[collection] && ('fullName' in d || 'playerName' in d)) d.name = playerName({ ...before, ...d });
    const prev = {};
    // A dotted key ("playerStats.<id>") changes one entry of a map: its before is that entry.
    const at = (k) => k.split('.').reduce((o, part) => (o && typeof o === 'object' ? o[part] : undefined), before);
    for (const k of Object.keys(d)) prev[k] = at(k) === undefined ? null : plain(at(k));
    // The deal's fields and its money in one change: one batch id, so undo_last takes both back.
    const batch = hasMoney && Object.keys(d).length ? `money_${id}_${Date.now()}` : null;
    if (Object.keys(d).length) {
      await ref.update({ ...d, updatedAt: FieldValue.serverTimestamp(), lastEditedAt: FieldValue.serverTimestamp(),
        lastEditedBy: who.email, lastEditedByName: who.name, ...(collection === 'tasks' && 'done' in d ? { completedAt: d.done ? new Date().toISOString() : null } : {}) });
      await audit({ action: 'update', collection, docId: id, before: prev, after: d }, batch);
    }
    const moneyWrite = hasMoney ? await dealMoney.writeDealMoney(db, id, moneyPatch, { ...moneyWho(), audit, batch, name: dealName(before) }) : null;
    state.changed = true;
    return { updated: true, collection, id, before: { ...prev, ...(moneyWrite ? moneyWrite.before : {}) }, after: { ...d, ...(moneyWrite ? moneyWrite.after : {}) }, ...(effects ? { effects } : {}),
      ...(dropped.length ? { notSaved: dropped, note: `Money on a deal is for admins only: ${dropped.join(', ')} was not saved. Say so, and that an admin can set it.` } : {}) };
  }

  async function del({ collection, id, confirmed, items, cancel }) {
    const wanted = Array.isArray(items) && items.length ? items : (collection && id ? [{ collection, id }] : []);
    // Cancelling only drops armed deletions, so anyone may do it.
    if (cancel) {
      const { kept, cancelled } = cancelDeletes(state.pendingDeletes, wanted);
      state.pendingDeletes = kept;
      return { cancelled: cancelled.length, cancelledItems: cancelled.map((p) => ({ collection: p.collection, id: p.id, ...(p.label ? { label: p.label } : {}) })),
        stillArmed: kept.length, deleted: 0,
        instruction: cancelled.length ? 'Nothing was deleted. Tell the writer in one line that the deletion was cancelled.' : 'Nothing was armed, so there was nothing to cancel; nothing was deleted.' };
    }
    need('delete');
    if (!confirmed) {
      if (!wanted.length) throw new Error('nothing to delete: pass collection and id, or items');
      const wouldDelete = [];
      for (const it of wanted) {
        const ref = colOk(it.collection).doc(it.id);
        const snap = await ref.get();
        if (!snap.exists || !belongs(it.collection, snap.data())) throw new Error(`not found: ${it.collection}/${it.id}`);
        wouldDelete.push(summarize(it.collection, it.id, snap.data()));
      }
      const labelled = wanted.map((it, i) => ({ ...it, label: labelOf(wouldDelete[i]) }));
      state.pendingDeletes = armDeletes(state.pendingDeletes, labelled, session.turn);
      return { needsConfirmation: true, wouldDelete, armed: state.pendingDeletes.length,
        instruction: `${state.pendingDeletes.length} deletion(s) are armed. Show the writer the whole list and ask once; only after they say yes in a new message, call delete once with confirmed=true (no items needed) to delete all of them. If they say no, call delete with cancel=true.` };
    }
    const targets = armedFor(state.pendingDeletes, wanted, session.turn);
    if (!targets.length) {
      const fresh = wanted.filter((it) => !state.pendingDeletes.some((p) => p.collection === it.collection && p.id === it.id));
      if (fresh.length) return del({ items: fresh, confirmed: false });
      throw new Error('nothing armed from an earlier message; arm the deletion first and ask the writer');
    }
    const deleted = [], missing = [];
    for (const t of targets) {
      const ref = colOk(t.collection).doc(t.id);
      const snap = await ref.get();
      if (!snap.exists || !belongs(t.collection, snap.data())) { missing.push(t); continue; }
      // A deal's money stays on deal_money/{id} (a soft delete never removes it), so the row keeps none of it.
      const before = isDeals(t.collection) ? stripDealMoney(plain(snap.data())) : plain(snap.data());
      if (SOFT_DELETE.has(physical(t.collection))) {
        await ref.update({ deletedAt: FieldValue.serverTimestamp(), deletedBy: who.email, updatedAt: FieldValue.serverTimestamp() });
      } else {
        await ref.delete();
      }
      await audit({ action: 'delete', collection: t.collection, docId: t.id, before, after: null });
      deleted.push(summarize(t.collection, t.id, before));
    }
    state.pendingDeletes = state.pendingDeletes.filter((p) => !targets.some((t) => t.collection === p.collection && t.id === p.id));
    state.changed = state.changed || deleted.length > 0;
    if (deleted.length === 1 && !missing.length && wanted.length <= 1) return { deleted: true, collection: deleted[0].collection, id: deleted[0].id, was: deleted[0] };
    return { deleted: deleted.length, was: deleted, ...(missing.length ? { missing } : {}) };
  }

  async function attachFile({ playerId, field, name, mode }) {
    need('edit');
    if (isRecordingMedia(media)) throw new Error('this message carried a call recording: it is never kept, so there is no file to attach');
    if (!media) throw new Error('no file was sent with this message; ask the writer to send it again');
    if (media.buffer.length > FILE_MAX) throw new Error('file is over 15 MB, the CRM limit');
    const ref = db.collection('players').doc(playerId);
    const s = await ref.get();
    if (!s.exists) throw new Error('player not found');
    const dataUrl = `data:${media.mimeType};base64,${media.buffer.toString('base64')}`;
    const fileId = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const chunks = [];
    for (let i = 0; i < dataUrl.length; i += FILE_CHUNK) chunks.push(dataUrl.slice(i, i + FILE_CHUNK));
    await Promise.all(chunks.map((data, i) => db.collection('files').doc(fileId).collection('chunks').doc(String(i)).set({ data })));
    const now = new Date().toISOString();
    const display = name || media.filename;
    await db.collection('files').doc(fileId).set({ name: display, originalName: media.filename, type: media.mimeType, size: media.buffer.length,
      parts: chunks.length, uploadedAt: now, uploadedBy: who.email });
    const fileRef = { fileId, name: display, originalName: media.filename, uploadedAt: now, uploadedBy: who.email, size: media.buffer.length, type: media.mimeType };
    const before = s.data()[field] || [];
    const after = mode === 'replace' ? [fileRef] : [...before, fileRef];
    await ref.update({ [field]: after, updatedAt: FieldValue.serverTimestamp(), lastEditedAt: FieldValue.serverTimestamp(), lastEditedBy: who.email, lastEditedByName: who.name });
    await audit({ action: 'update', collection: 'players', docId: playerId, before: { [field]: before }, after: { [field]: after } });
    state.changed = true;
    return { attached: true, player: s.data().fullName, field, name: display, documentsNow: after.map((r) => r.name) };
  }

  async function removeFile({ playerId, field, name }) {
    need('edit');
    const ref = db.collection('players').doc(playerId);
    const s = await ref.get();
    if (!s.exists) throw new Error('player not found');
    const before = s.data()[field] || [];
    const after = before.filter((r) => norm(r.name) !== norm(name));
    if (after.length === before.length) throw new Error(`no document named "${name}"; documents: ${before.map((r) => r.name).join(', ') || 'none'}`);
    await ref.update({ [field]: after, updatedAt: FieldValue.serverTimestamp(), lastEditedAt: FieldValue.serverTimestamp(), lastEditedBy: who.email, lastEditedByName: who.name });
    await audit({ action: 'update', collection: 'players', docId: playerId, before: { [field]: before }, after: { [field]: after } });
    state.changed = true;
    return { removed: true, documentsNow: after.map((r) => r.name) };
  }

  async function undoLast() {
    need('edit');
    // Single-field filter only, so no composite index is needed; Golda's own
    // writes are a few dozen a day. Each person undoes their own changes.
    const snap = await db.collection('audit').where('actor', '==', 'golda').get();
    const mineKey = identity.email ? (d) => d.onBehalfOf === identity.email : (d) => d.phone === identity.phone;
    const open = snap.docs.filter((d) => !d.data().undone && d.data().before !== undefined && mineKey(d.data()))
      .sort((a, b) => (b.data().at?.toMillis?.() || 0) - (a.data().at?.toMillis?.() || 0));
    if (!open.length) return { nothingToUndo: true };
    const last = open[0];
    // One change of wave 3 (a call note with its touch and tasks, a project with its tasks)
    // is several rows with one batch id: all of them go back, newest first.
    const batch = last.data().batch;
    if (batch) {
      const rows = open.filter((d) => d.data().batch === batch)
        .sort((a, b) => (b.data().batchSeq || 0) - (a.data().batchSeq || 0) || (b.data().at?.toMillis?.() || 0) - (a.data().at?.toMillis?.() || 0));
      const undone = [];
      for (const row of rows) {
        const e = row.data();
        await reverse(e, row.id);
        await row.ref.update({ undone: true, undoneAt: FieldValue.serverTimestamp(), undoneBy: who.email });
        undone.push({ undone: e.action, collection: e.collection, id: e.docId });
      }
      state.changed = true;
      return { undone: 'batch', batch, count: undone.length, changes: undone };
    }
    const e = last.data();
    await reverse(e, last.id);
    await last.ref.update({ undone: true, undoneAt: FieldValue.serverTimestamp(), undoneBy: who.email });
    state.changed = true;
    return { undone: e.action, collection: e.collection, id: e.docId, restored: e.before && typeof e.before === 'object' ? noMoney(e.collection, { ...e.before }) : e.before };
  }

  // Puts one audited write back. The wave 3 collections (a call note in interactions, a
  // project in golda_projects) are reachable here only, never through the generic tools.
  // A deal's money: its row names fields only and the values come from deal_money_audit/{rowId}
  // (lib/deal-money.js), for an admin; a row written before migration 011 may still hold them itself.
  async function reverse(e, rowId) {
    const refuse = () => { throw new Error(`this change includes a deal's money: only an admin can undo it (${sender} is a ${role})`); };
    if (e.collection === dealMoney.DEAL_MONEY) {
      if (!money) refuse();
      await dealMoney.reverseMoneyAudit(db, e, rowId, moneyWho());
      return;
    }
    // A change of a deal: its money goes back on deal_money/{id}, the rest on the deal. Money the change
    // did not touch (an older row kept the whole before) is left as it is now, so anyone may undo the rest.
    if (isDeals(e.collection) && e.action === 'update') {
      const side = e.moneyRedacted ? await dealMoney.moneyAuditOf(db, rowId) : null;
      if (e.moneyRedacted && !side) throw new Error('the money values of this change are missing; nothing was undone');
      const before = e.moneyRedacted ? (side.before || {}) : splitDealMoney(e.before || {}).money;
      const after = e.moneyRedacted ? (side.after || {}) : splitDealMoney(e.after || {}).money;
      const changed = Object.keys(before).filter((k) => k in after);
      if (changed.length) {
        if (!money) refuse();
        await dealMoney.restoreDealMoney(db, e.docId, Object.fromEntries(changed.map((k) => [k, before[k]])), moneyWho());
      }
      e = { ...e, before: splitDealMoney(e.before || {}).rest };
      if (!Object.keys(e.before).length) return;
    }
    if (isDeals(e.collection) && e.action === 'delete') e = { ...e, before: stripDealMoney(e.before || {}) };
    const ref = (UNDO_ONLY.has(e.collection) ? db.collection(e.collection) : colOk(e.collection)).doc(e.docId);
    const stamp = { updatedAt: FieldValue.serverTimestamp(), lastEditedAt: FieldValue.serverTimestamp(), lastEditedBy: who.email, lastEditedByName: who.name };
    if (e.action === 'create') {
      // A project goes to the recycle bin like the CRM's records; a call note made by mistake is gone.
      if (SOFT_DELETE.has(physical(e.collection)) || e.collection === 'golda_projects') await ref.update({ deletedAt: FieldValue.serverTimestamp(), deletedBy: who.email, ...stamp });
      else await ref.delete();
    } else if (e.action === 'delete') {
      const { deletedAt: _a, deletedBy: _b, ...was } = e.before || {};
      await ref.set({ ...was, deletedAt: null, deletedBy: FieldValue.delete(), ...stamp }, { merge: true });
    }
    else {
      const restore = {};
      for (const [k, v] of Object.entries(e.before || {})) restore[k] = v === null ? FieldValue.delete() : v;
      await ref.update({ ...restore, ...stamp });
    }
  }

  async function suggestMatches({ requirementId, n }) {
    const s = await db.collection('club_requirements').doc(requirementId).get();
    if (!s.exists || s.data().deletedAt) throw new Error('requirement not found');
    const req = { id: s.id, ...plain(s.data()) };
    const players = (await db.collection('players').get()).docs.map((d) => ({ id: d.id, ...plain(d.data()) })).filter((p) => !p.deletedAt && stageOfPlayer(p) !== 'not_relevant');
    const top = topMatches(req, players, { n: Math.max(1, Math.min(Number(n) || 5, 10)) });
    return { requirement: summarize('club_requirements', req.id, req), matches: top.map((m) => ({ playerId: m.playerId, name: m.name, score: m.score, why: explainMatch(m, 'he'), link: `https://goldas-crm.netlify.app/players/${m.playerId}` })) };
  }

  async function alertsToday() {
    const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.deletedAt);
    const [players, matches, deals, requirements, tasks, jobs, settings] = await Promise.all([
      db.collection('players').get().then((s) => rows(s).filter((p) => !p.stage || p.stage === 'represented')),
      db.collection('matches').get().then(rows), db.collection('deals').get().then(rows), db.collection('club_requirements').get().then(rows),
      db.collection('tasks').get().then((s) => rows(s).filter((x) => role === 'admin' || (x.owner || OWNER_EMAIL) === who.email)),
      db.collection('jobs').orderBy('startedAt', 'desc').limit(40).get().then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      db.collection('settings').doc('notifications').get().then((s) => mergeSettings(s.exists ? s.data() : {})),
    ]);
    const r = computeAlerts({ players, matches, deals: await dealMoney.withMoney(db, deals, role), requirements, tasks, jobs, settings, now: new Date(), money: can(role, 'money') });
    return { total: r.total, alerts: r.alerts.map((a) => ({ type: a.type, severity: a.severity, who: a.subject.name, kind: a.subject.kind, id: a.subject.id, what: a.proof.he, dueDate: a.dueDate, days: a.days })) };
  }

  async function syncFixtures() {
    need('run_sync');
    const base = process.env.URL || 'https://goldas-crm.netlify.app';
    const res = await fetch(`${base}/.netlify/functions/sync-matches-background`, { method: 'POST', headers: await internalHeaders('golda-sync') });
    if (!res.ok && res.status !== 202) throw new Error(`sync did not start (${res.status})`);
    return { started: true, note: 'Runs in the background for a few minutes; the Calendar shows the report when it finishes.' };
  }

  const impl = { search, list, get, read_file: readFile, player_pdf: playerPdf, rename_file: renameFile, create, update, delete: del, attach_file: attachFile, remove_file: removeFile, undo_last: undoLast,
    suggest_matches: suggestMatches, alerts_today: alertsToday, sync_fixtures: syncFixtures,
    ...insightTools({ db, role }), ...memoryTools({ db, identity }), ...briefTools({ db }), transfer_windows: async (input = {}) => transferWindowsAnswer(db, input, new Date()),
    ...youtubeTools({ db, admin, identity, media: fileMedia, session, channel, role, writerTexts, resolve: async (c, id) => {
      const s = await readOk(c).doc(id).get();
      if (!s.exists || !belongs(c, s.data())) throw new Error('not found');
      return { id: s.id, ...s.data() };
    } }),
    ...websiteTools({ db, admin, identity, media: fileMedia, session, channel, role, state }),
    ...dailyQuestionTools({ db, admin, identity, role, channel }), ...checklistTools({ db }),
    ...matchReportTools({ db, admin, identity, role, channel, update }),
    ...playerPageTools({ db, admin, identity, role, channel }),
    ...playerMessagesTools({ db, admin, identity, role, channel }),
    ...monthlyReportTools({ db, admin, identity, role, channel, session, state, update }),
    ...financeTools({ db, identity, role, update }),
    ...agreementTools({ db, identity, role, channel, session, state }),
    ...outreachTools({ db, admin, identity, role, channel, session, state, can }),
    ...voiceTools({ identity, channel, turnText, state, db }),
    ...networkTools({ db, identity, role, update }),
    ...mailTools({ db, identity, role }),
    ...instagramTools({ db, identity, role, media: fileMedia, state }),
    ...visualTools({ db, state }) };
  Object.assign(impl, radarTools({ db, identity, role }));   // Golda 3.0: the market radar
  Object.assign(impl, researchTools({ db, identity, role, channel, state }));
  Object.assign(impl, dealTools({ db, identity, role }), regulationTools({ db, role, can }), reviewTools({ db, identity, role }));
  Object.assign(impl, fifaTools({ db, identity, role, can, channel, state, media: fileMedia }));
  Object.assign(impl, fileTools({ db, identity, role, can, channel, state, media: fileMedia, lang: writerLang(turnText) }));
  // Wave 3 (lib/golda-work.js): the one ctx its packages build on, the recording's transcript included.
  Object.assign(impl, workTools({ db, admin, identity, role, can, channel, session, state, media, lang: writerLang(turnText), audit, turnId: session.turn }));
  return { state, run: async (name, input) => {
    if (!impl[name]) throw new Error(`unknown tool ${name}`);
    const out = await impl[name](input || {});
    // A game or training she wrote shows in Lou's Google calendar at once
    // instead of at the next ten-minute check.
    const col = input && input.collection;
    if ((name === 'undo_last' || (['create', 'update', 'delete'].includes(name) && CALENDAR_COLLECTIONS.has(col)))) kickCalendarSync();
    return out;
  } };
}

const CALENDAR_COLLECTIONS = new Set(['matches', 'trainings', 'meetings']);
let calendarKicked = 0;
function kickCalendarSync() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_KEY || Date.now() - calendarKicked < 5000) return;
  calendarKicked = Date.now();
  const base = process.env.URL || 'https://goldas-crm.netlify.app';
  internalHeaders('golda-calendar')
    .then((headers) => fetch(`${base}/.netlify/functions/calendar-sync-background`, { method: 'POST', headers, body: JSON.stringify({ reason: 'golda' }) }))
    .catch((e) => console.warn('[golda] calendar sync kick failed:', e.message));
}

// One WhatsApp message in, one reply out. history is a list of prior
// {role, text} turns (plain text only, so no thinking blocks are replayed).
// Before the reply goes out its facts are checked against what the tools
// returned (lib/golda-factcheck.js). The options after `memories` are for the
// nightly quality test (lib/golda-eval.js), which runs this same loop on a
// fixture store: costDb/costKind say where its cost is recorded, onlyTools and
// webTools narrow what it may call, maxSteps bounds the loop, factCheckStats
// false keeps it out of the fact-check counters.

// Words that say a file goes out with this answer, in Golda's languages. An answer
// using them when no tool made a file this turn is checked once more (runAgent).
const ATTACH_CLAIM = /(מצורף|מצורפת|מצורפים|מצרפת|צירפתי|בקובץ המצורף|attached|i'?m attaching|i have attached|مرفق|أرفقت|ارفقت)/i;
const claimsAttachment = (text) => ATTACH_CLAIM.test(String(text || ''));
const FILE_NUDGE = '[Check before sending: no file goes out with this answer, because no tool made one in it. If the writer asked for a file and one of your tools makes it, call that tool now. Otherwise answer again without saying a file is attached and without a file name, and say in one line which file you cannot make here. When "attached" in your answer only means a file the writer sent you, send the same answer again unchanged.]';

async function runAgent({ db, admin, identity, text, media, session, assistantName, client, topic = null, topics = [], channel = 'whatsapp', memories,
  costDb = db, costKind = 'chat', onlyTools = null, webTools = true, maxSteps = MAX_STEPS, factCheck = true, factCheckStats = true }) {
  const anthropic = client || new Anthropic();
  const sender = identity.name || 'לו';
  const history = (topic ? topic.history || [] : session.history || []).slice(-HISTORY_TURNS);
  // The words of this message, typed or transcribed: what voice_reply checks for a request.
  // writerTexts: everything the writer wrote in this conversation, this message last: the
  // only place the times of a highlights request may come from (golda-youtube.js).
  const writerTexts = [...history.filter((h) => h.role !== 'assistant').map((h) => String(h.text || '')), text || ''];
  const tools = createTools({ db, admin, identity, media, session, assistantName, channel, turnText: text || '', writerTexts });
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, steps: 0 };
  // Long-term memory is read once per message; a failed read never blocks the reply.
  const remembered = memories || await loadMemories(db, identity).catch((e) => { console.warn('[golda] memory read failed:', e.message); return []; });
  const mistakes = await recentMistakes(db).catch(() => []);
  // Only rules the owner approved (lib/golda-review.js) reach the prompt; a failed read means none.
  const system = systemPrompt(assistantName, identity, topic, topics, channel, remembered, mistakes, await approvedRules(db));
  const messages = [];
  for (const h of history) {
    const role = h.role === 'assistant' ? 'assistant' : 'user';
    if (messages.length && messages[messages.length - 1].role === role) messages[messages.length - 1].content += `\n${h.text}`;
    else if (messages.length || role === 'user') messages.push({ role, content: h.text });
  }
  const userText = (text || '').trim() || (media ? '(sent a file without text)' : '');
  const isVideo = media && /^video\//.test(media.mimeType || '');
  const recording = isRecordingMedia(media) ? media.recording || {} : null;
  const fileNote = !media ? '' : recording
    ? `\n[Call recording${recording.minutes ? ` (${recording.minutes} min)` : ''}: its transcript is shown to you below for this message only and is not kept; the recording itself is not kept either, so there is no file to attach]`
    : isVideo
    ? `\n[Attached video: ${media.filename} (${media.mimeType}, ${Math.round(media.buffer.length / 104857.6) / 10} MB) — you cannot watch it; youtube_upload (action=draft) in this message can send it to the YouTube channel]`
    : `\n[Attached file: ${media.filename} (${media.mimeType}, ${Math.round(media.buffer.length / 1024)} KB) — available to attach_file in this message${identity.role === 'admin' && /^image\/(jpeg|png|webp)$/.test(media.mimeType || '') ? '; website_edit (photo: "attached") in this message can make it a player\'s card photo on the website' : ''}]`;
  // The words of this turn, kept apart: the file itself is shown to the model below but never goes into the stored history.
  const currentText = userText + fileNote;
  // What is armed reaches the model with this message only; it never goes into the stored history.
  const armedNote = pendingNote(tools.state.pendingDeletes);
  const current = { role: 'user', content: currentText + armedNote };
  // A PDF or photo sent with the message is also shown to Claude directly.
  // A call recording's transcript, the same way: for this turn only, never in the history.
  const seen = mediaBlocks(media);
  if (messages.length && messages[messages.length - 1].role === 'user') messages[messages.length - 1].content += `\n${current.content}`;
  else messages.push(current);
  if (seen) {
    const last = messages[messages.length - 1];
    messages[messages.length - 1] = { ...last, content: [{ type: 'text', text: last.content }, ...seen] };
  }

  // One level for the whole message, so every step of the loop shares a cache.
  const { effort, reason: effortReason } = chooseEffort({ text, media, session, history, topic });
  usage.effort = effort;
  usage.effortReason = effortReason;

  let reply = '';
  let refused = false;
  let spent = null;   // every step's usage as the API reported it, for the day's cost ledger
  const toolLog = []; // what the tools returned this turn, for the fact check
  const used = [];    // the names of the tools run this turn, in order (the nightly eval grades on them)
  let fileNudged = false; // the one extra step for an answer that claims a file no tool made
  const offered = [...toolsFor(identity.role, channel).filter((t) => !onlyTools || onlyTools.includes(t.name)), ...(webTools ? SERVER_TOOLS : [])];
  try {
    for (let step = 0; step < maxSteps; step++) {
      // Streamed, so a long report or a deep analysis never hits an HTTP timeout.
      // The automatic cache breakpoint keeps every step of the loop reading the
      // tools, the system prompt and the conversation so far from the cache.
      const res = await anthropic.beta.messages.stream({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort },
        cache_control: { type: 'ephemeral' },
        system,
        tools: offered,
        messages,
      }).finalMessage();
      usage.steps++;
      usage.inputTokens += res.usage?.input_tokens || 0;
      usage.outputTokens += res.usage?.output_tokens || 0;
      usage.cacheReadTokens += res.usage?.cache_read_input_tokens || 0;
      usage.cacheWriteTokens += res.usage?.cache_creation_input_tokens || 0;
      usage.webSearches += res.usage?.server_tool_use?.web_search_requests || 0;
      spent = cost.addUsage(spent, res.usage);
      if (res.stop_reason === 'refusal') { reply = `מצטערת ${sender}, את זה אני לא יכולה לבצע.`; refused = true; break; }
      messages.push({ role: 'assistant', content: res.content });
      // A long web search pauses server-side; resend as-is and it resumes.
      if (res.stop_reason === 'pause_turn') continue;
      const uses = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) {
        reply = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        // An answer that says a file is attached when no tool made one gets one more step:
        // make the file now, or say plainly that it cannot be made here (once per answer).
        if (!fileNudged && claimsAttachment(reply) && !tools.state.outFiles.length && step + 1 < maxSteps) {
          fileNudged = true;
          usage.fileNudge = true;
          messages.push({ role: 'user', content: FILE_NUDGE });
          continue;
        }
        break;
      }
      const results = [];
      for (const u of uses) {
        if (onlyTools && !onlyTools.includes(u.name)) { results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: this tool is not available here', is_error: true }); continue; }
        used.push(u.name);
        try {
          const out = await tools.run(u.name, u.input);
          results.push({ type: 'tool_result', tool_use_id: u.id, content: out && out.__content ? out.__content : JSON.stringify(out) });
          if (!(out && out.__content)) toolLog.push({ name: u.name, output: JSON.stringify(out) });
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: u.id, content: `Error: ${e.message}`, is_error: true });
        }
      }
      messages.push({ role: 'user', content: results });
    }
  } finally {
    // What the message cost goes to the day's ledger, also when a step failed half way.
    // A conversation is counted and never capped; a ledger that cannot be written never costs the answer.
    if (spent) await cost.record(costDb, { kind: costKind, model: MODEL, usage: spent });
  }
  // A second look at the dates, numbers and names against what the tools returned. Never blocks the answer.
  if (reply && !refused && factCheck) {
    const fc = await checkDraft({ client: anthropic, draft: reply, toolLog, db, costDb, kind: costKind === 'chat' ? 'factcheck' : costKind, stats: factCheckStats })
      .catch((e) => { console.warn('[golda] fact check failed:', e && e.message); return { text: reply, outcome: 'failed' }; });
    reply = fc.text || reply;
    usage.factCheck = fc.outcome;
  }
  if (!reply) reply = `${sender}, משהו השתבש באמצע ולא סיימתי. אפשר לנסח שוב?`;
  reply = rtlScores(reply);   // "ניצחון 2-1" / "فوز 2-1": our 2 shows on the right, as Hebrew, Arabic and Persian read
  return { reply, pendingDeletes: tools.state.pendingDeletes, changed: tools.state.changed, userText: currentText, usage, files: tools.state.outFiles,
    pendingOutreach: tools.state.pendingOutreach, links: tools.state.outLinks, voice: tools.state.outVoice, pending: tools.state.pending, used };
}

module.exports = { runAgent, createTools, TOOLS, toolsFor, COLLECTIONS, MAIN_TOPIC, MODEL, EFFORT, chooseEffort, systemPrompt, _internal: { claimsAttachment, FILE_NUDGE, withLeague, freeAgentRules, validate, cleanContractTerms, norm, matches, fileBlocks, armDeletes, armedFor, normalizePending, cancelDeletes, pendingNote, labelOf, pdfBlocks, pdfPageCount, mediaBlocks, transcriptBlocks, isRecordingMedia, TRANSCRIPT_MAX, TRANSCRIPT_HEAD, UNDO_ONLY } };
