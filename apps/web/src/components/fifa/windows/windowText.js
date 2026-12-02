// Labels and colours shared by the transfer windows screen's parts. The
// engine (engines/registrationPeriods in @goldas/domain) decides the state;
// these only say it in the interface language.
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';

export const CATEGORIES = ['men', 'women', 'amateur'];
export const categoryLabel = (c) => ({ men: t("Men's professional"), women: t("Women's professional"), amateur: t('Amateur') }[c] || c);

export const SOURCES = ['fifa_tool', 'association', 'unofficial'];
export const sourceLabel = (s) => ({ fifa_tool: t('FIFA (TMS)'), association: t("Association's publication"), unofficial: t('Unofficial source') }[s] || s);

/** The state chip's words for a periodStatus result. */
export function stateLabel(st) {
  if (!st || st.state === 'unknown') return t('No dates on record');
  if (st.state === 'open') return st.daysLeft === 0 ? t('Open: closes today') : t('Open: closes in {n} days', { n: st.daysLeft });
  if (st.state === 'closed') return t('Opens in {n} days', { n: st.daysToOpen });
  return t('Closed: no next window on record');
}

/** Text and background colours of the state chip (more than 14 days neutral, 14 to 4 warning, 3 to 0 critical). */
export function stateTone(st) {
  if (!st || st.state === 'unknown' || st.state === 'after') return { color: 'var(--text-3)', background: 'var(--surface-2)' };
  if (st.state === 'closed') return { color: 'var(--blue)', background: 'var(--blue-bg)' };
  if (st.urgency === 'critical') return { color: 'var(--red)', background: 'var(--red-bg)' };
  if (st.urgency === 'warning') return { color: 'var(--amber)', background: 'var(--amber-bg)' };
  return { color: 'var(--green-ok)', background: 'var(--green-bg)' };
}

export const range = (opens, closes) => `${fmtDate(opens)} – ${fmtDate(closes)}`;
