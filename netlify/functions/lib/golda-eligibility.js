// Golda's national-team eligibility tool (package C of the FIFA wave): it
// runs eligibilityCheck from the shared domain for a player and a target
// association and returns the route, each condition as met, not met or
// cannot be checked, and the sources. Never "eligible" or "not eligible".
//
// The CRM holds a player's nationalities and date of birth only. How each
// nationality was obtained, places of birth, residence and national-team
// matches come from the writer; what is missing is asked for, never guessed.
// Registered through lib/golda-fifa.js.
const { eligibilityCheck, israelDate, playerName } = require('@goldas/domain');
const { DISCLAIMER } = require('./regulations.js');

const HOWS = ['birth', 'descent', 'naturalisation', 'marriage', 'other'];
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const strs = (v) => (Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean) : []);

/**
 * The engine's input from the player's record and the facts the writer gave:
 * { facts, needs, fromRecord }. needs lists what must be asked before a check
 * means anything (the target, how each nationality was obtained).
 */
function factsFor(player, input = {}, today = israelDate(new Date())) {
  const p = player || {};
  const needs = [];
  const target = String(input.target || '').trim();
  if (!target) needs.push('the association he would play for (target)');
  const typed = Array.isArray(input.nationalities) ? input.nationalities : [];
  const fromRecord = strs(p.nationalities);
  const nationalities = (typed.length ? typed : fromRecord).map((n) => (typeof n === 'string' ? { association: n } : n))
    .map((n) => ({ association: String(n.association || n.country || '').trim(), how: HOWS.includes(n.how) ? n.how : null, ...(isDay(n.since) ? { since: n.since } : {}) }))
    .filter((n) => n.association);
  const unknownHow = nationalities.filter((n) => !n.how).map((n) => n.association);
  if (unknownHow.length) needs.push(`how each nationality was obtained (birth, descent, naturalisation, marriage): ${unknownHow.join(', ')}`);
  const facts = {
    today,
    target,
    dateOfBirth: isDay(input.dateOfBirth) ? input.dateOfBirth : (isDay(p.dob) ? p.dob : undefined),
    nationalities: nationalities.map((n) => ({ ...n, how: n.how || 'other' })),
    ...(input.birthplace ? { birthplace: String(input.birthplace) } : {}),
    ...(strs(input.parentsBirthplaces).length ? { parentsBirthplaces: strs(input.parentsBirthplaces) } : {}),
    ...(strs(input.grandparentsBirthplaces).length ? { grandparentsBirthplaces: strs(input.grandparentsBirthplaces) } : {}),
    ...(Array.isArray(input.residence) ? { residence: input.residence.filter((r) => r && r.association && isDay(r.from) && isDay(r.to)) } : {}),
    ...(Array.isArray(input.matches) ? { matches: input.matches.filter((m) => m && m.association && isDay(m.date)).map((m) => ({ ...m, level: m.level === 'A' ? 'A' : 'youth', official: m.official !== false })) } : {}),
    ...(Number.isInteger(input.previousChanges) ? { previousChanges: input.previousChanges } : {}),
    ...(input.stateless ? { stateless: true } : {}),
    ...(input.neverGrantedNationality ? { neverGrantedNationality: true } : {}),
    ...(input.targetAdmittedLater ? { targetAdmittedLater: true } : {}),
    ...(input.lostNationality ? { lostNationality: true } : {}),
  };
  return { facts, needs, fromRecord: { nationalities: fromRecord, dob: p.dob || '', natTeamStatus: p.natTeamStatus || '', natTeamCountry: p.natTeamCountry || '' } };
}

const RULE = 'Use the tool\'s own words: "on the facts entered, the conditions of art. … appear met", "condition … is not met on the facts entered", "condition … cannot be checked on the facts entered: … is missing". Never say he is eligible or not eligible, or that he may or may not play. Cite each source as returned (document, edition, article, link); a source with status guidance is FIFA\'s commentary, not the regulation, and is said that way. Say the assumptions. When needs is not empty, ask for those facts and do not run the check from memory. End with the closing line.';

const TOOL_DEFS = [
  { name: 'eligibility_check', description: 'National-team eligibility conditions (FIFA Statutes May 2024, Regulations Governing the Application of the Statutes, arts 6 to 10) for a player (playerId, optional) and a target association, on the facts entered. The record gives his nationalities and date of birth; the writer gives how each nationality was obtained (nationalities: [{association, how: birth|descent|naturalisation|marriage|other, since}]), birthplace, parentsBirthplaces, grandparentsBirthplaces, residence ([{association, from, to, daysPerYear}]), national-team matches ([{association, level: A|youth, official, date, competition, finalTournament}]), previousChanges. Returns the route (art. 6, 7, 8, 9 or a letter of art. 10(2)), each condition as met, not met or cannot be checked (with the missing fact), whether a request to the FIFA Football Tribunal is part of it, notes, assumptions and sources. When needs is not empty, the check was not run: ask for those facts.',
    input_schema: { type: 'object', properties: {
      playerId: { type: 'string' }, target: { type: 'string' },
      nationalities: { type: 'array', items: { type: 'object' } }, birthplace: { type: 'string' },
      parentsBirthplaces: { type: 'array', items: { type: 'string' } }, grandparentsBirthplaces: { type: 'array', items: { type: 'string' } },
      residence: { type: 'array', items: { type: 'object' } }, matches: { type: 'array', items: { type: 'object' } },
      previousChanges: { type: 'integer' }, dateOfBirth: { type: 'string' }, stateless: { type: 'boolean' },
    }, additionalProperties: true } },
];
// Reading for every role.
const READ = ['eligibility_check'];
const ACTIONS = {};

function tools(ctx) {
  const { db } = ctx || {};
  return {
    eligibility_check: async (input = {}) => {
      let player = null;
      if (input.playerId) {
        const snap = await db.collection('players').doc(String(input.playerId)).get();
        if (!snap.exists || snap.data().deletedAt) throw new Error('player not found');
        player = { id: snap.id, ...snap.data() };
      }
      const today = israelDate(new Date());
      const { facts, needs, fromRecord } = factsFor(player, input, today);
      const about = player ? { player: playerName(player), playerId: player.id, fromRecord } : {};
      if (needs.length) return { ...about, needs, note: 'The check was not run: ask for these facts. Do not fill them from memory or the web.', disclaimer: DISCLAIMER };
      const r = eligibilityCheck(facts);
      return {
        ...about,
        target: facts.target,
        route: r.route,
        outcome: r.outcome,
        wording: r.wording,
        conditions: r.conditions.map((c) => ({ article: c.article, text: c.text, state: c.state, ...(c.missing ? { missing: c.missing } : {}) })),
        tribunalRequest: r.tribunalRequest,
        tiedTo: r.tiedTo,
        notes: r.notes,
        assumptions: [...r.assumptions, ...(Array.isArray(input.matches) ? [] : ['No national-team matches were entered: none is assumed. Ask whether he has played for any national team.'])],
        sources: r.sources,
        rule: RULE,
        disclaimer: DISCLAIMER,
      };
    },
  };
}

/** Her lines about this tool in the system prompt. */
function section(role) {
  void role;
  return '- National-team eligibility ("יכול לשחק בנבחרת ישראל?", "מה צריך כדי לעבור לנבחרת אחרת"): eligibility_check with the playerId and the target association, plus the facts the writer gave (how each nationality was obtained, places of birth of the player, his parents and grandparents, years lived there, national-team matches). If it returns needs, ask for them. Use only its own words ("on the facts entered, the conditions of art. … appear met"); never say he is or is not eligible. Cite the article and edition as returned, say the assumptions, and end with the closing line.';
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, factsFor };
