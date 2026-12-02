import React from 'react';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';

// One rule's source, as every FIFA screen shows it: the document, its edition
// and article, the day it was read, a badge for its status, and the link.
// A null source is the agency's own practice: no regulation is cited.

const TONE = {
  verified:   { background: 'var(--green-bg)', color: 'var(--green-ok)' },
  guidance:   { background: 'var(--blue-bg)', color: 'var(--blue)' },
  unverified: { background: 'var(--amber-bg)', color: 'var(--amber)' },
  not_read:   { background: 'var(--amber-bg)', color: 'var(--amber)' },
  practice:   { background: 'var(--surface-3)', color: 'var(--text-2)' },
};
const LABEL = {
  verified: 'Checked in the official text',
  guidance: 'FIFA Help Centre guidance, not the regulation',
  unverified: 'Not checked at the source',
  not_read: 'Not read',
  practice: 'Agency practice, no regulation',
};

export function StatusBadge({ status }) {
  const key = TONE[status] ? status : 'unverified';
  return <span className="badge" style={{ ...TONE[key], whiteSpace: 'nowrap', fontSize: 10.5 }}>{t(LABEL[key])}</span>;
}

/** A source in one line (wraps on a phone). */
export default function SourceLine({ source, compact }) {
  if (!source) return <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><StatusBadge status="practice" /></span>;
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 11, color: 'var(--text-3)' }}>
      <StatusBadge status={source.status} />
      <bdi dir="ltr">{[compact ? '' : source.document, source.edition, source.article].filter(Boolean).join(' · ')}</bdi>
      {source.readOn && <span>{t('Read on {date}', { date: fmtDate(source.readOn) })}</span>}
      {source.url && <a href={source.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold)', textDecoration: 'none' }}>{t('Source')} ↗</a>}
    </span>
  );
}
