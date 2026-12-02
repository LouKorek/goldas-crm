// Transfer windows (route /fifa/windows): each association's registration
// periods with the source behind every date and a countdown. The dates are
// the ones each association entered in FIFA's system (FIFA's CSV), plus the
// claims people added with their source; when the sources disagree the
// countdown uses the cautious dates. Reading is for every role; a claim needs
// edit; the CSV import and choosing a source need manage_settings.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { periodStatus, israelDate, FIFA_WINDOWS_PAGE } from '@goldas/domain';
import { PageHeader, ChipGroup, SearchInput, Empty, Skeleton, ErrorState } from 'components/ui/UI';
import { useRole, useCan } from 'lib/roleContext';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { loadTransferWindows } from 'data/transferWindows';
import { CATEGORIES, categoryLabel } from 'components/fifa/windows/windowText';
import WindowsList from 'components/fifa/windows/WindowsList';
import WindowDetail from 'components/fifa/windows/WindowDetail';
import CsvImport from 'components/fifa/windows/CsvImport';

const ALL = 'all';

/** The newest day FIFA's dates were read, over every association. */
const latestFifaRead = (associations) => associations
  .flatMap((a) => (a.periods || []).flatMap((p) => (p.claims || []).filter((c) => c.source === 'fifa_tool').map((c) => c.readOn || '')))
  .reduce((max, d) => (d > max ? d : max), '');

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();   // "Curaçao" -> "curacao"

export default function TransferWindows() {
  const { canEdit, isAdmin } = useRole();
  const canManage = useCan('manage_settings');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [category, setCategory] = useState('men');
  const [confed, setConfed] = useState(ALL);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [myDeals, setMyDeals] = useState(false);
  const [search, setSearch] = useState('');
  const [openCode, setOpenCode] = useState(null);
  const [importing, setImporting] = useState(false);
  const today = israelDate();

  const load = useCallback(() => {
    setError(null);
    loadTransferWindows().then(setData).catch(setError);
  }, []);
  useEffect(() => { load(); }, [load]);

  const associations = useMemo(() => (data && data.associations) || [], [data]);
  const deals = (data && data.deals) || {};
  const confeds = useMemo(() => [ALL, ...[...new Set(associations.map((a) => a.confederation).filter(Boolean))].sort()], [associations]);

  const rows = useMemo(() => {
    const q = fold(search.trim());
    return associations
      .filter((a) => (a.periods || []).some((p) => p.category === category))
      .filter((a) => confed === ALL || a.confederation === confed)
      .filter((a) => !q || fold(a.name).includes(q) || fold(a.code).includes(q) || (a.countries || []).some((c) => fold(c).includes(q)))
      .map((a) => ({ assoc: a, st: periodStatus(associations, { association: a.code, category, today }), deals: (deals[a.code] || []).length }))
      .filter((r) => !onlyOpen || r.st.state === 'open')
      .filter((r) => !myDeals || r.deals > 0)
      .sort((x, y) => (y.deals > 0) - (x.deals > 0) || x.assoc.name.localeCompare(y.assoc.name));
  }, [associations, deals, category, confed, onlyOpen, myDeals, search, today]);

  const fifaRead = latestFifaRead(associations);
  const findings = (data && data.findings) || [];
  const opened = openCode && associations.find((a) => a.code === openCode);

  return (
    // .table-page: on the computer only the table scrolls, with frozen headers,
    // like every other one-table screen (theme.css).
    <div className="table-page">
      <PageHeader
        title={t('Transfer windows')}
        action={canManage ? <button type="button" className="btn btn-ghost" onClick={() => setImporting(true)}>{t('Import FIFA CSV')}</button> : null}
      >
        {/* No inline align-items: on the phone the filters stack full width (index.css). */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <ChipGroup options={CATEGORIES} labels={CATEGORIES.map(categoryLabel)} value={category} onChange={setCategory} required />
          <div className="chip-group">
            <button type="button" className={`chip${onlyOpen ? ' active' : ''}`} aria-pressed={onlyOpen} onClick={() => setOnlyOpen((v) => !v)}>{t('Only open')}</button>
            <button type="button" className={`chip${myDeals ? ' active' : ''}`} aria-pressed={myDeals} onClick={() => setMyDeals((v) => !v)}>{t('My deals')}</button>
          </div>
          <div style={{ minWidth: 200 }}>
            <select value={confed} onChange={(e) => setConfed(e.target.value)} aria-label={t('All confederations')} style={{ height: 36, width: '100%' }}>
              {confeds.map((c) => <option key={c} value={c}>{c === ALL ? t('All confederations') : c}</option>)}
            </select>
          </div>
          <SearchInput value={search} onChange={setSearch} />
        </div>
      </PageHeader>

      <div className="form-hint" style={{ margin: '0 0 12px' }}>
        {fifaRead && <>{t("Dates as entered by each association in FIFA's system. Read from FIFA's transfer windows page on {date}.", { date: fmtDate(fifaRead) })}{' '}</>}
        {t('FIFA assumes no responsibility for the accuracy of the dates the associations enter.')}{' '}
        <a href={(data && data.page) || FIFA_WINDOWS_PAGE} target="_blank" rel="noreferrer">{t("FIFA's transfer windows page")}</a>
        {data && data.fromSeed && fifaRead && <> · {t("No import yet: these are the dates of FIFA's CSV of {date}.", { date: fmtDate(fifaRead) })}</>}
        {isAdmin && findings.length > 0 && <> · <span style={{ color: 'var(--amber)' }}>{t('To check: {n}', { n: findings.length })}</span></>}
      </div>

      {error ? <ErrorState error={error} onRetry={load} />
        : !data ? <Skeleton rows={8} />
          : !rows.length ? <Empty message={t('No dates on record')} />
            : <WindowsList rows={rows} category={category} today={today} onOpen={setOpenCode} />}

      {opened && (
        <WindowDetail assoc={opened} all={associations} today={today} deals={deals[opened.code] || []}
          canEdit={canEdit} isAdmin={canManage} onClose={() => setOpenCode(null)} onChanged={load} />
      )}
      {importing && <CsvImport onClose={() => setImporting(false)} onDone={() => { setImporting(false); load(); }} />}
    </div>
  );
}
