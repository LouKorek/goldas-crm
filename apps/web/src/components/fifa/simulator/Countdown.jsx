import React from 'react';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import SourceLine from './SourceLine';

// The window countdown of a move (engines/transferChecklist checklistCountdown,
// on package B's periodStatus): days left or days to opening, the conflict
// flag when sources disagree (the countdown then uses the cautious date), the
// agency's suggested target, and how long the ITC answer may take.

export function countdownText(cd) {
  if (!cd) return t('No window dates for this association, so no countdown.');
  if (cd.state === 'open' && cd.closes) return t('Window closes in {n} days ({date})', { n: cd.daysLeft, date: fmtDate(cd.closes) });
  if (cd.state === 'closed' && cd.opens) return t('Window closed; it opens in {n} days ({date})', { n: cd.daysToOpen, date: fmtDate(cd.opens) });
  if (cd.state === 'after') return t('No open or coming window on record for this association.');
  return t('No window dates for this association, so no countdown.');
}

export default function Countdown({ cd, expected }) {
  const tone = cd && cd.state === 'open' && cd.daysLeft !== null && cd.daysLeft <= 7 ? 'var(--red)' : 'var(--text)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13, color: tone }}>{countdownText(cd)}</strong>
        {cd && cd.conflict && <span className="badge" style={{ background: 'var(--amber-bg)', color: 'var(--amber)', fontSize: 10.5 }}>{t('Sources disagree')}</span>}
      </div>
      {cd && cd.conflict && (
        <span className="form-hint">{cd.displayedCloses
          ? t('FIFA shows {date}; the countdown uses the cautious date.', { date: fmtDate(cd.displayedCloses) })
          : t('The countdown uses the cautious date.')}</span>
      )}
      {cd && cd.target && <span className="form-hint">{t('Suggested target: {date}. The agency\'s own buffer, not a rule.', { date: fmtDate(cd.target) })}</span>}
      {expected && cd && cd.expectedInside === false && <span className="form-hint" style={{ color: 'var(--red)' }}>{t('The expected registration date is outside this window.')}</span>}
      {cd && cd.itc && cd.state !== 'unknown' && (
        <span className="form-hint" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {t(cd.itc.note)}. <SourceLine source={cd.itc.source} compact />
        </span>
      )}
    </div>
  );
}
