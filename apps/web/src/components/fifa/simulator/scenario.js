// One scenario of the simulator as the form holds it (text fields), and the
// SimulationInput of engines/dealSimulator built from it. Nothing is saved.
import { playerName, toDateStr, dealChecklistInput, CURRENCIES } from '@goldas/domain';

const SEPARATORS = /[,\s]/g;
/** A number typed with separators ("1,000,000"), or null. */
export const num = (v) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(SEPARATORS, ''));
  return Number.isFinite(n) ? n : null;
};

export const blankScenario = () => ({
  playerId: '', playerName: '', dob: '', gender: 'Men',
  club: '', association: '', category: '', moveType: 'permanent', playerStatus: 'professional',
  fee: '', currency: 'EUR', instalments: [], expectedRegistration: '', formerAssociation: '',
  contractMonths: '', salary: '', salaryPeriod: 'month',
  commissionPercent: '', commissionCount: '', commissionEveryMonths: '',
  career: [],
});

/**
 * A scenario prefilled from a deal: the player, the club, the saved move and,
 * for a role with 'money' only (the deal's transfer fee is its money), a numeric fee.
 */
export function scenarioFromDeal(deal, { players = [], clubs = [], associations = [], today, money = false }) {
  const player = players.find((p) => p.id === deal.playerId) || null;
  const club = clubs.find((c) => c.id === deal.clubId) || null;
  const saved = deal.transferChecklist || {};
  const move = dealChecklistInput({ saved, dob: player && player.dob, playerCountry: player && player.leagueCountry, clubCountry: club && club.country, associations, today });
  const fee = money ? num(deal.transferFee) : null;
  return {
    ...blankScenario(),
    playerId: player ? player.id : '',
    playerName: player ? playerName(player) : (deal.playerName || ''),
    club: deal.clubName || (club && club.name) || '',
    association: move.association || '',
    category: club && ['I', 'II', 'III', 'IV'].includes(club.trainingCategory) ? club.trainingCategory : '',
    moveType: move.input.moveType,
    playerStatus: move.input.playerStatus,
    expectedRegistration: saved.expectedRegistration || '',
    fee: fee && fee > 0 ? String(fee) : '',
  };
}

/** The engine's input from a scenario of the form. */
export function toSimulationInput(s, { players = [], today, money }) {
  const player = players.find((p) => p.id === s.playerId) || null;
  const dob = player ? toDateStr(player.dob) : (s.dob || null);
  const gender = player ? player.gender : s.gender;
  const fee = num(s.fee);
  const salary = num(s.salary);
  const currency = CURRENCIES.includes(s.currency) ? s.currency : 'EUR';
  const instalments = (s.instalments || []).map((x) => ({ amount: num(x.amount), ...(x.dueOn ? { dueOn: x.dueOn } : {}) })).filter((x) => x.amount && x.amount > 0);
  return {
    player: {
      ...(player ? { id: player.id } : {}),
      name: player ? playerName(player) : s.playerName,
      ...(dob ? { dateOfBirth: dob } : {}),
      gender: gender === 'Women' ? 'female' : 'male',
    },
    destination: { club: s.club, association: String(s.association || '').trim().toUpperCase(), category: s.category || null },
    moveType: s.moveType,
    fee: fee && fee > 0 ? { amount: fee, currency, ...(instalments.length ? { instalments } : {}) } : null,
    expectedRegistration: s.expectedRegistration || null,
    contract: salary && salary > 0 ? { months: num(s.contractMonths) || undefined, salary, currency, salaryPeriod: s.salaryPeriod } : null,
    career: (s.career || []).filter((r) => r.club && r.association && r.from).map((r) => ({
      club: r.club, association: r.association.trim().toUpperCase(), from: r.from, to: r.to || '', status: r.status,
      ...(r.loan ? { loan: true } : {}), ...(r.category ? { category: r.category } : {}),
    })),
    today,
    money,
    formerAssociation: s.formerAssociation ? s.formerAssociation.trim().toUpperCase() : null,
    playerStatus: s.playerStatus,
    commission: money && num(s.commissionPercent) ? { percent: num(s.commissionPercent), count: num(s.commissionCount) || undefined, everyMonths: num(s.commissionEveryMonths) || undefined } : null,
  };
}
