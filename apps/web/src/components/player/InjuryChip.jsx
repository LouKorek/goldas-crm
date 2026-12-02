import React from 'react';
import { openInjuries, israelDate } from '@goldas/domain';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';

// A small tag beside a player's name in the squad list when there is an open
// injury, with the expected return in its title and its accessible name
// (wave 5, package B). Red while out. A phone shows no title, so the list's
// card also writes the return on its own line (injuryReturnText). Team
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

export default function InjuryChip({ player }) {
  if (!openInjuries(player).length) return null;
  const title = injuryReturnText(player);
  return (
    <span className="badge" role="img" title={title} aria-label={`${t('Out injured')} · ${title}`}
      style={{ background: 'var(--red-bg)', color: 'var(--red)', fontSize: 10.5, flexShrink: 0, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor', display: 'inline-block' }} />
      <span aria-hidden="true">{t('Out injured')}</span>
    </span>
  );
}
