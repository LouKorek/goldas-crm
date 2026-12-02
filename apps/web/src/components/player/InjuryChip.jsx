import React from 'react';
import { openInjuries, israelDate } from '@goldas/domain';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';

// A small tag beside a player's name in the squad list when he has an open
// injury, with the expected return date as its title (wave 5, package B).
// Red while he is out; the title says when he is expected back, or that the
// date has passed. Team screens only: never on a public page.
export default function InjuryChip({ player }) {
  const open = openInjuries(player);
  if (!open.length) return null;
  const today = israelDate(new Date());
  // The return the team waits for: the latest expected date among the open ones.
  const back = open.map((i) => i.expectedReturn).filter(Boolean).sort().pop() || '';
  const title = !back
    ? t('Injured: no expected return set')
    : back < today
      ? t('Injured: was expected back on {date}', { date: fmtDate(back) })
      : t('Injured: expected back on {date}', { date: fmtDate(back) });
  return (
    <span className="badge" title={title} aria-label={title}
      style={{ background: 'var(--red-bg)', color: 'var(--red)', fontSize: 9.5, flexShrink: 0, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor', display: 'inline-block' }} />
      {t('Out injured')}
    </span>
  );
}
