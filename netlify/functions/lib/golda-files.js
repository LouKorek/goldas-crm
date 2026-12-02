// The registry of Golda's file tools (wave 2): an Excel of CRM data, a chart
// as a picture, and the review of a contract she was sent. Each package keeps
// its tool in its own module, which exports the same shape as the FIFA wave's
// (lib/golda-fifa.js):
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel) }
//
//   TOOL_DEFS  the tool definitions offered to the model
//   READ       names open to every role (reading); all three are read tools:
//              they read the CRM or a file and make a file or an answer, and
//              write no agency data. Money inside them is checked in the tool
//              with can(role, 'money').
//   ACTIONS    { name: action } for the rest, checked with can(role, action)
//   tools(ctx) the implementations, ctx = { db, identity, role, can, channel, state, media, lang }
//              state.outFiles takes { buffer, filename, mimeType, graphic?, caption? }
//              (three files an answer at most); media is the file sent with this
//              message; lang is the writer's language guessed from the message's
//              letters (writerLang), the default when the model passes none.
//   section(role, channel)  the lines this package adds to the prompt ('' for none)
//
// lib/wa-agent.js wires this file once; a package changes only its own
// module, never this file or wa-agent.js. FILES_READY switches the three tools
// on (the wave 2 merge did): with it false they are checked on load but
// hidden, so no definition reaches the model, no implementation can be run and
// no prompt line is added. The player's own Golda (lib/golda-player.js) gets
// none of these tools.
const { LANGS } = require('./golda-langs.js');

const FILES_READY = true;

const MODULES = [
  require('./golda-excel.js'),              // A: Excel of CRM data
  require('./golda-chart.js'),              // B: charts
  require('./golda-contract-review.js'),    // C: contract review
];

const ALL_DEFS = MODULES.flatMap((m) => m.TOOL_DEFS);
const ALL_READ = MODULES.flatMap((m) => m.READ);
const ALL_ACTION = Object.assign({}, ...MODULES.map((m) => m.ACTIONS));

// A name defined twice, a tool that is neither read nor guarded by an action,
// a name another registry already has, or a definition the model cannot take
// is a mistake in a package module: fail on load, not in a chat.
{
  const names = ALL_DEFS.map((t) => t.name);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length) throw new Error(`golda-files: tool defined twice: ${twice.join(', ')}`);
  const open = names.filter((n) => !ALL_READ.includes(n) && !ALL_ACTION[n]);
  if (open.length) throw new Error(`golda-files: tool with no permission: ${open.join(', ')}`);
  const { FIFA_TOOL_DEFS } = require('./golda-fifa.js');
  const taken = names.filter((n) => FIFA_TOOL_DEFS.some((t) => t.name === n));
  if (taken.length) throw new Error(`golda-files: name already used by the FIFA tools: ${taken.join(', ')}`);
  const bad = ALL_DEFS.filter((t) => !/^[a-z][a-z0-9_]*$/.test(t.name) || !t.description || !t.input_schema || t.input_schema.type !== 'object');
  if (bad.length) throw new Error(`golda-files: malformed definition: ${bad.map((t) => t.name).join(', ')}`);
}

const FILE_TOOL_DEFS = FILES_READY ? ALL_DEFS : [];
const FILE_READ_TOOLS = FILES_READY ? ALL_READ : [];
const FILE_TOOL_ACTION = FILES_READY ? ALL_ACTION : {};

/** Every package's implementations, for createTools in lib/wa-agent.js ({} while hidden). */
function fileTools(ctx) {
  if (!FILES_READY) return {};
  return Object.assign({}, ...MODULES.map((m) => m.tools(ctx)));
}

/** The prompt lines of every package, for this role and channel ('' while hidden or none is built). */
function filesSection(role, channel = 'whatsapp') {
  if (!FILES_READY) return '';
  return MODULES.map((m) => m.section(role, channel)).filter(Boolean).join('\n');
}

// The writer's language from the letters of the message: a script that only
// one of the 25 languages writes in names it; Arabic letters are Persian when
// a letter only Persian uses is there, Cyrillic is Ukrainian with a letter only
// Ukrainian uses; Han with kana is Japanese. Latin letters → English (the
// model passes the exact language as lang); no letters → `fallback`.
const SCRIPTS = [
  ['he', /[֐-׿]/g],
  ['ar', /[؀-ۿݐ-ݿ]/g],
  ['ru', /[Ѐ-ӿ]/g],
  ['el', /[Ͱ-Ͽἀ-῿]/g],
  ['am', /[ሀ-᎟]/g],
  ['hi', /[ऀ-ॿ]/g],
  ['ko', /[가-힯ᄀ-ᇿ]/g],
  ['ja', /[぀-ヿ]/g],
  ['zh', /[一-鿿]/g],
  ['en', /[A-Za-zÀ-ɏ]/g],
];
function writerLang(text, fallback = 'he') {
  const s = String(text || '');
  let best = null, most = 0;
  for (const [lang, re] of SCRIPTS) {
    const n = (s.match(re) || []).length;
    if (n > most) { best = lang; most = n; }
  }
  if (!best) return fallback;
  if (best === 'ar' && /[\u067E\u0686\u0698\u06AF\u06A9\u06CC]/.test(s)) return 'fa';   // پ چ ژ گ ک ی
  if (best === 'ru' && /[\u0456\u0457\u0454\u0491\u0406\u0407\u0404\u0490]/.test(s)) return 'uk';   // і ї є ґ
  if (best === 'zh' && /[぀-ヿ]/.test(s)) return 'ja';
  return LANGS.includes(best) ? best : fallback;
}

module.exports = { FILES_READY, FILE_TOOL_DEFS, FILE_READ_TOOLS, FILE_TOOL_ACTION, fileTools, filesSection, writerLang, MODULES };
