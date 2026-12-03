import React from 'react';
import { openInjuries, israelDate } from '@goldas/domain';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';

// A small tag beside a player's name in the squad list when there is an open
// injury, with the expected return in its title and its accessible name
// (wave 5, package B). Red "Out injured" while an open injury is out or in
// rehab; amber "Doubtful" when every open injury is only doubtful (the player
// may still play). A phone shows no title, so the list's card also writes the
// return on its own line (injuryReturnText), in the chip's colour. Team
// screens only: never on a public page.

/** The expected return of the open injuries: the latest date among them, '' when none is set. */
const returnOf = (open) => open.map((i) => i.expectedReturn).filter(Boolean).sort().pop() || '';

/** "Expected back on …" / "was expected back on …" / no date set; '' when there is no open injury. */
export function injuryReturnText(player, { withoutDate = true } = {}) {
  const open = openInjuries(player);
  if (!open.length) return '';
  const back = returnOf(open);
  if (!back) return withoutDate ? t('Injured: no expected return set') : '';
  return back < israelDate(new Date())
    ? t('Injured: was expected back on {date}', { date: fmtDate(back) })
    : t('Injured: expected back on {date}', { date: fmtDate(back) });
}

/** 'doubt' when every open injury is only doubtful, 'out' when any is out or in rehab, '' when none is open. */
export function injuryLevel(player) {
  const open = openInjuries(player);
  if (!open.length) return '';
  return open.every((i) => i.status === 'doubt') ? 'doubt' : 'out';
}
const LEVEL = {
  out: { label: 'Out injured', bg: 'var(--red-bg)', color: 'var(--red)' },
  doubt: { label: 'Doubtful', bg: 'var(--amber-bg)', color: 'var(--amber)' },
};
/** The text colour of the player's injury level (for the return line under the name). */
export const injuryColor = (player) => LEVEL[injuryLevel(player)]?.color || 'var(--red)';

export default function InjuryChip({ player }) {
  const level = LEVEL[injuryLevel(player)];
  if (!level) return null;
  const title = injuryReturnText(player);
  return (
    <span className="badge" role="img" title={title} aria-label={`${t(level.label)} · ${title}`}
      style={{ background: level.bg, color: level.color, fontSize: 10.5, flexShrink: 0, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor', display: 'inline-block' }} />
      <span aria-hidden="true">{t(level.label)}</span>
    </span>
  );
}
