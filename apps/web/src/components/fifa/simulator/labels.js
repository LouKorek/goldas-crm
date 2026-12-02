// The labels of the simulator's cards, missing inputs and pointers (English
// keys, shown through t()), and the same simulation as plain lines for "Copy
// as text" and the PDF export.
import { formatMoney } from '@goldas/domain';
import { t, tx, listSep } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { countdownText } from './Countdown';

export const PART_LABEL = {
  window: 'Transfer Window', training: 'Training compensation (estimate)', solidarity: 'Solidarity contribution (5%)',
  totals: 'Totals', documents: 'Documents', regulations: 'Regulation pointers', commission: 'Agency commission',
};
export const MISSING_LABEL = {
  'player.dateOfBirth': 'Date of birth', career: 'Career', expectedRegistration: 'Expected registration',
  'destination.association': 'Association', 'destination.category': 'Training category of the new club', fee: 'Transfer fee',
  formerAssociation: 'Former association', 'commission.percent': 'Commission %', 'fee or contract.salary': 'Transfer fee or salary',
  'contract.currency': 'Currency', 'contract.months': 'Length in months',
};
export const POINTER_LABEL = {
  minor_international: 'International transfer of a player under 18',
  minor_contract: 'Contract length for a player under 18',
  minor_unknown: 'Date of birth unknown: the rules on minors were not checked',
  player_share_21bis: 'Player participation in transfer fees (for contracts concluded from 1 January 2027)',
};
export const missingText = (list) => t('Missing: {list}', { list: list.map((k) => t(MISSING_LABEL[k] || k)).join(listSep()) });
export const money = (n, currency) => (n === null || n === undefined ? '—' : formatMoney(n, currency));

/** Where the window stands on the expected registration day. */
export function onExpectedText(state, date) {
  if (state === 'open') return t('Inside an open window on {date}', { date: fmtDate(date) });
  if (state === 'closed' || state === 'after') return t('Outside the window on {date}', { date: fmtDate(date) });
  return t('No window dates on record for {date}', { date: fmtDate(date) });
}

/** One card as lines of text. */
function cardLines(c, input) {
  if (c.error) return [t('Not computed: this part is not available yet, or an input was not accepted.')];
  if (!c.ready) return [missingText(c.missing)];
  const d = c.data;
  if (c.part === 'window') return [onExpectedText(d.onExpected.state, input.expectedRegistration), countdownText(d.today)];
  if (c.part === 'training') {
    return [
      ...d.runs.map((r) => `${t('Category {c}', { c: r.category })}: ${r.result.due && r.result.total !== null ? money(r.result.total, r.result.currency) : t('Not due')}${r.result.reason ? ` (${r.result.reason})` : ''}`),
      ...(d.bothCategories ? [t('The club\'s training category is not on record: Israeli clubs may be in category III or IV, so both are shown.')] : []),
    ];
  }
  if (c.part === 'solidarity') {
    if (d.noCompensation) return [t('No transfer fee, so no solidarity contribution.')];
    const r = d.result;
    return [t('{pot} of {base}; not allocated: {rest}', { pot: money(r.pot, r.currency), base: money(r.base, r.currency), rest: money(r.unallocated, r.currency) })];
  }
  if (c.part === 'totals') {
    return [
      ...d.buyer.map((b) => `${b.category ? t('Buying club, category {c}', { c: b.category }) : t('Buying club')}: ${money(b.fee, d.currency)} + ${money(b.training, b.trainingCurrency || d.currency)} = ${b.total === null ? t('not added') : money(b.total, d.currency)}`),
      `${t('Selling club')}: ${money(d.seller.fee, d.currency)} − ${money(d.seller.solidarity, d.currency)} = ${d.seller.total === null ? t('not added') : money(d.seller.total, d.currency)}`,
    ];
  }
  if (c.part === 'documents') return d.items.map((i) => t(i.label));
  if (c.part === 'regulations') return d.pointers.map((p) => `${t(POINTER_LABEL[p.id] || p.id)} (${[p.source.edition, p.source.article].filter(Boolean).join(', ')})`);
  if (c.part === 'commission') {
    return [
      ...d.results.map((r) => (r.ok ? `${money(r.total, r.currency)} (${r.percent}%)` : missingText(r.missing))),
      ...(d.schedule && d.schedule.ok ? d.schedule.payments.map((p) => `${fmtDate(p.dueDate)}: ${money(p.amount, p.currency)}`) : []),
    ];
  }
  return [];
}

/** Every card of one scenario as { part, line } rows. */
export function simulationRows(sim, input) {
  return sim.cards.flatMap((c) => cardLines(c, input).map((line) => ({ part: t(PART_LABEL[c.part]), line })));
}

/** The notes of a simulation in the interface language (the engines' notes are English keys). */
export const notesOf = (sim) => [...sim.notes, ...sim.assumptions].map((n) => tx(n));
