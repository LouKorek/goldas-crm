// The alerts the shell shows. One set of listeners for the whole app, shared
// by the bell badge and the Notifications screen, so the number on the bell
// and the list behind it always come from the same data and the same engine
// (the one Home and the daily email use). The screen no longer opens its own
// listeners, so it never shows "all clear" while its own copy is still loading.
import { useEffect, useState } from 'react';
import { listenCollection, PATHS } from './db';
import { listenPlayers } from '../data/players';
import { listenDeals } from '../data/deals';
import { DEFAULT_SETTINGS, loadSettings, unifiedAlerts, listenFifaFindings } from './alerts';
import { mergeDealMoney } from '@goldas/domain';

const SOURCES = ['players', 'matches', 'deals', 'requirements', 'tasks', 'jobs', 'findings'];
// money: payment alerts are in the set only for a reader who may see money (admins).
// The deals come without their money (listenDeals); for an admin the money is
// merged in from deal_money (data/dealMoney.js, loaded only then).
const state = { players: [], matches: [], deals: [], requirements: [], tasks: [], jobs: [], findings: [], settings: DEFAULT_SETTINGS, money: false };
let dealRows = [];
let moneyById = null;
let moneyUnsub = null;
let moneyGen = 0;
const seen = new Set();
const subscribers = new Set();
let unsub = null;
let email = '';
let snapshot = { result: unifiedAlerts({ ...state }), loaded: false, settings: DEFAULT_SETTINGS };

function recompute() {
  state.deals = state.money ? mergeDealMoney(dealRows, moneyById) : dealRows;
  let result;
  try { result = unifiedAlerts({ ...state }); } catch { result = { alerts: [], byType: {}, total: 0 }; }
  snapshot = { result, loaded: SOURCES.every((k) => seen.has(k)), settings: state.settings };
  subscribers.forEach((fn) => fn(snapshot));
}

function start(forEmail) {
  if (unsub && email === forEmail) return;
  stop();
  email = forEmail;
  const set = (k) => (rows) => { state[k] = rows; seen.add(k); recompute(); };
  const u = [
    listenPlayers({ stage: 'represented' }, set('players')),
    listenCollection(PATHS.MATCHES, set('matches')),
    listenDeals({}, (rows) => { dealRows = rows; seen.add('deals'); recompute(); }),
    listenCollection(PATHS.CLUB_REQUIREMENTS, set('requirements')),
    listenCollection(PATHS.TASKS, (rows) => set('tasks')(rows.filter((x) => x.owner === forEmail))),
    listenCollection('jobs', set('jobs')),
    // The open FIFA findings (fifa_update), from their mirror in app_meta.
    listenFifaFindings(set('findings')),
  ];
  loadSettings().then((s) => { state.settings = s; recompute(); }).catch(() => {});
  unsub = () => u.forEach((f) => { try { f(); } catch {} });
}

function stop() {
  if (unsub) unsub();
  unsub = null;
  seen.clear();
  stopMoney();
}

function startMoney() {
  if (moneyUnsub) return;
  const gen = ++moneyGen;
  moneyUnsub = () => {};
  import('data/dealMoney').then((m) => {
    if (gen !== moneyGen) return;
    moneyUnsub = m.listenDealMoney((byId) => { moneyById = byId; recompute(); });
  }).catch((e) => { if (gen === moneyGen) moneyUnsub = null; console.error('deal money:', e); });
}

function stopMoney() {
  moneyGen += 1;
  if (moneyUnsub) moneyUnsub();
  moneyUnsub = null;
  moneyById = null;
}

/** After the alert timing is saved, recount with the new settings at once. */
export function setAlertSettings(s) {
  state.settings = s;
  recompute();
}

/** { result: { alerts, byType, total }, loaded, settings } shared by the whole app. */
export function useAlerts(userEmail, { money = false } = {}) {
  const [snap, setSnap] = useState(snapshot);
  useEffect(() => {
    if (state.money !== money) { state.money = money; recompute(); }
    if (money && unsub) startMoney();
    if (!money) stopMoney();
  }, [money]);
  useEffect(() => {
    if (!userEmail) return undefined;
    subscribers.add(setSnap);
    start(userEmail);
    if (state.money) startMoney();
    setSnap(snapshot);
    return () => {
      subscribers.delete(setSnap);
      if (!subscribers.size) stop();
    };
  }, [userEmail]);
  return snap;
}

export function useAlertCount(userEmail, opts) {
  return useAlerts(userEmail, opts).result.total;
}
