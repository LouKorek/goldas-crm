// A deal is one candidate (or player) against one club. The stage machine
// lives in the domain package (engines/deals.ts); this file does the writes.
import { listenCollection, addDoc_, updateDoc_, PATHS, currentUserMeta } from 'lib/db';
import { clubKey, isDealStage, playerName, canTransition, applyTransition, categoryFromPlayer, can, stripDealMoney } from '@goldas/domain';
import { addInteraction } from './interactions';

/**
 * A deal stores its player's market as a copy taken when it opened, which goes
 * stale when the player's market changes (and older players had none). Every
 * screen reads the market from the live player instead, through this.
 */
export const withPlayerMarket = (deals, players) => {
  if (!deals) return deals;
  const byId = new Map((players || []).map((p) => [p.id, p]));
  return deals.map((d) => {
    const p = byId.get(d.playerId);
    const category = p ? p.category : (d.category || 'men');
    return category === d.category ? d : { ...d, category };
  });
};

/**
 * The deals, without their money: it lives in deal_money/{id} (data/dealMoney.js),
 * which a screen that shows it merges in (lib/useDealMoney.js). Money a deal still
 * carries from before migration 011 is dropped here for a role without 'money'
 * and kept for an admin (mergeDealMoney's fallback).
 */
export const listenDeals = (filter, callback) => {
  const { playerId, clubId, clubName, open } = filter || {};
  const key = clubName ? clubKey(clubName) : '';
  const money = can(currentUserMeta().role, 'money');
  return listenCollection(PATHS.DEALS, (rows) => {
    callback((money ? rows : rows.map(stripDealMoney)).filter((d) =>
      (!playerId || d.playerId === playerId) &&
      (!clubId || d.clubId === clubId) &&
      (!key || d.clubKey === key) &&
      (!open || !d.closedAt)));
  });
};

const entry = (stage, by, note = '') => ({ stage, at: new Date().toISOString(), by, note });

// The player's transfer fee and salary are a deal's money (isDealMoneyField):
// they go to deal_money/{id}, and only for a role with 'money'.
export const openDeal = async (player, club, stage, extra = {}) => {
  const { email, role } = currentUserMeta();
  const st = isDealStage(stage) ? stage : (isDealStage(player.status) ? player.status : 'Not Contacted');
  const ref = await addDoc_(PATHS.DEALS, stripDealMoney({
    playerId: player.id, playerName: playerName(player), category: categoryFromPlayer(player),
    clubId: club.clubId || club.id || '', clubName: club.clubName || club.name || '', clubKey: clubKey(club.clubName || club.name),
    stage: st, history: [entry(st, email, 'נפתח')], enteredStageAt: new Date().toISOString(),
    owner: email, source: 'manual', closedAt: null,
    requirementId: extra.requirementId || '', ...extra,
  }));
  if (can(role, 'money')) {
    const { openDealMoney } = await import('data/dealMoney');
    await openDealMoney(ref.id, { transferFee: player.transferFee || '', salary: player.salary || '' }, `${playerName(player)} ↔ ${club.clubName || club.name || ''}`)
      .catch((e) => console.warn('deal money write failed:', e?.message));
  }
  addInteraction({ kind: 'system', playerId: player.id, dealId: ref.id, clubId: club.clubId || club.id || '', text: `עסקה נפתחה מול ${club.clubName || club.name}`, by: email });
  return ref;
};

/** What the UI must ask before moving `deal` to `stage` (or why it cannot). */
export const checkTransition = (deal, stage, opts) => canTransition(deal, stage, opts);

/**
 * Move a deal to a stage through the state machine. Returns the engine's
 * effects so the screen can offer the follow-ups (promote, free requirement).
 */
export const advanceDeal = async (deal, stage, note = '', opts = {}) => {
  if (!isDealStage(stage) || stage === deal.stage) return null;
  const { email } = currentUserMeta();
  const r = applyTransition(deal, stage, email, new Date(), note, opts);
  await updateDoc_(PATHS.DEALS, deal.id, r.patch);
  addInteraction({ kind: r.interaction.kind, playerId: deal.playerId, dealId: deal.id, clubId: deal.clubId || '', text: r.interaction.text, by: email });
  if (r.effects.freeRequirement && deal.requirementId) {
    updateDoc_(PATHS.CLUB_REQUIREMENTS, deal.requirementId, { status: 'open' }).catch(() => {});
  }
  return r.effects;
};

export const closeDeal = (deal, note = '') => advanceDeal(deal, 'Not Relevant', note);

/** Reopen a closed deal into a stage of choice. */
export const reopenDeal = (deal, stage = 'Negotiation', note = 'נפתח מחדש') => advanceDeal(deal, stage, note, { confirmed: true });

/** Mirror a candidate's status onto their open deals (one read, best effort). */
export const syncDealsForPlayer = async (player, status) => {
  if (!isDealStage(status)) return;
  const { getDocs, collection, query, where } = await import('firebase/firestore');
  const { db } = await import('lib/firebase');
  const snap = await getDocs(query(collection(db, PATHS.DEALS), where('playerId', '==', player.id)));
  await Promise.all(snap.docs.map((d) => {
    const deal = stripDealMoney({ id: d.id, ...d.data() });
    if (deal.closedAt || deal.deletedAt) return null;
    return advanceDeal(deal, status, 'עודכן מסטטוס המועמד', { confirmed: true });
  }));
};

// ── Payments (admin only: the screens check can(role, 'money') first) ──
// A deal's payments are its money: they live in deal_money/{id} and are written
// by data/dealMoney.js (audited, field names only), loaded only when called.
const money = () => import('data/dealMoney');
export const addPayment = async (deal, raw) => (await money()).addPayment(deal, raw);
export const updatePayment = async (deal, id, patch) => (await money()).updatePayment(deal, id, patch);
export const deletePayment = async (deal, id) => (await money()).deletePayment(deal, id);
/** Mark a payment paid on `paidAt` (default today, Israel). An amount below the total makes it partial. */
export const markPaid = async (deal, id, opts) => (await money()).markPaid(deal, id, opts);

// ── The international transfer checklist (FIFA wave, package D) ──
// Saved on the deal itself (deal.transferChecklist) through the audited
// updateDoc_, which refuses a viewer (canEditNow). The rules and the items are
// in packages/domain/src/engines/transferChecklist.ts.

/** Save the move of the checklist: moveType, association, expectedRegistration, playerStatus, international, withPayment. */
export const saveChecklistMove = (deal, move) => {
  const before = deal.transferChecklist || {};
  return updateDoc_(PATHS.DEALS, deal.id, { transferChecklist: { ...before, ...move, items: before.items || {} } });
};

/** Tick or untick one item, with who and when. */
export const tickChecklistItem = (deal, id, done) => {
  const { email } = currentUserMeta();
  const before = deal.transferChecklist || {};
  const items = { ...(before.items || {}), [id]: { ...((before.items || {})[id] || {}), done, by: email, at: new Date().toISOString() } };
  return updateDoc_(PATHS.DEALS, deal.id, { transferChecklist: { ...before, items } });
};
