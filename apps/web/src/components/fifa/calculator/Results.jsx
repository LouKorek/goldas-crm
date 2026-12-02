// The calculator's results: the total, one row per club (a card on the
// phone, a table on the desktop), and "How this was calculated" with every
// source (document, edition, article and page, link, status), the
// assumptions, the notes and the closing line. Every sentence the engine
// returns is a dictionary key.
import React from 'react';
import { formatMoney, TR_TEXT, TR_CLOSING } from '@goldas/domain';
import { fmtDate } from 'lib/constants';
import { t, fmtNumber } from 'lib/i18n';

function Kpi({ label, value, sub, tone }) {
  return (
    <div className="kpi-card">
      {sub && <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{sub}</div>}
      <div className="kpi-value" style={tone ? { color: tone } : undefined}>{value}</div>
      <div className="kpi-label">{label}</div>
    </div>
  );
}


/** The errors that stop a number, each in words. */
export function Problems({ errors }) {
  return (
    <div className="card card-body" style={{ padding: 14 }}>
      <div className="section-label" style={{ marginBottom: 8 }}>{t('Nothing was calculated')}</div>
      {errors.map((e) => <div key={e} className="form-error" style={{ marginTop: 4 }}>{t(TR_TEXT[e] || e)}</div>)}
    </div>
  );
}

/** The sources, the assumptions, the notes and the closing line. */
export function HowCalculated({ r }) {
  return (
    <div className="card card-body" style={{ padding: 14, marginTop: 18 }}>
      <div className="section-label" style={{ marginBottom: 8 }}>{t('How this was calculated')}</div>
      <ul style={{ margin: 0, paddingInlineStart: 18, lineHeight: 1.6 }}>
        {r.sources.map((s) => (
          <li key={`${s.document}|${s.edition}|${s.article}`} style={{ overflowWrap: 'anywhere' }}>
            <a href={s.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold)' }}>{s.document}</a>
            <bdi>{`, ${s.edition}${s.article ? `, ${s.article}` : ''}`}</bdi>
            <span style={{ color: 'var(--text-3)', fontSize: 12 }}> · {s.status === 'guidance' ? t('guidance, not the regulation') : t('Checked in the document')} · {t('read on {date}', { date: fmtDate(s.readOn) })}</span>
          </li>
        ))}
      </ul>
      {r.assumptions.length > 0 && (<>
        <div className="section-label" style={{ marginTop: 14, marginBottom: 8 }}>{t('Assumptions:')}</div>
        <ul style={{ margin: 0, paddingInlineStart: 18, lineHeight: 1.6 }}>{r.assumptions.map((a) => <li key={a}>{t(a)}</li>)}</ul>
      </>)}
      {r.notes.length > 0 && (<>
        <div className="section-label" style={{ marginTop: 14, marginBottom: 8 }}>{t('Notes:')}</div>
        <ul style={{ margin: 0, paddingInlineStart: 18, lineHeight: 1.6 }}>{r.notes.map((n) => <li key={n}>{t(n)}</li>)}</ul>
      </>)}
      <div className="form-hint" style={{ marginTop: 14 }}>{t(TR_CLOSING)}</div>
    </div>
  );
}

const yearsText = (l) => (l.years.length ? `${l.years[0].year}–${l.years[l.years.length - 1].year}` : '—');

/** One training compensation result (one category). */
function TcBlock({ r, title }) {
  const money = (n) => formatMoney(n, r.currency || '');
  const lineAmount = (l) => (l.nationalRules ? t('National rules, not computed') : money(l.amount));
  return (
    <div style={{ marginBottom: 18 }}>
      {title && <div className="form-section-title" style={{ marginBottom: 12 }}>{title}</div>}
      {r.reason && <div className="card card-body" style={{ padding: 14, marginBottom: 12 }}>{t(TR_TEXT[r.reason] || r.reason)}</div>}
      {r.total !== null && r.lines.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 12 }}>
          <Kpi label={t('Estimated total')} value={money(r.total)} tone={r.total ? 'var(--gold)' : undefined} />
          {r.payBy && <Kpi label={t('Pay by (outside the Clearing House)')} value={fmtDate(r.payBy)} />}
          {r.baseRate !== null && r.baseRate !== undefined && <Kpi label={t('Yearly rate from the 16th birthday year')} value={money(r.baseRate)} sub={r.euEea ? t('EU/EEA rule applied') : undefined} />}
        </div>
      )}
      {r.lines.length > 0 && (<>
        <div className="mobile-cards">
          {r.lines.map((l) => (
            <div key={`${l.club}|${l.association}`} className="m-card" style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 14, flex: 1, minWidth: 0 }}>{l.club} <bdi style={{ color: 'var(--text-3)' }}>({l.association})</bdi></span>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{lineAmount(l)}</span>
              </div>
              <div className="m-meta" style={{ marginTop: 6 }}>
                {l.years.map((y) => <span key={y.year}>{y.year}: {fmtNumber(y.days)}/{fmtNumber(y.daysIn)} × {money(y.rate)}</span>)}
                {l.note && <span className="m-sub">{t(l.note)}</span>}
                {l.underClearingHouseMinimum && <span className="m-sub">{t('Under EUR 100: discarded in the Clearing House')}</span>}
              </div>
            </div>
          ))}
        </div>
        <div className="card desktop-table" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>{t('Club')}</th><th>{t('Years')}</th><th>{t('Days and rate')}</th><th>{t('Amount')}</th></tr>
              </thead>
              <tbody>
                {r.lines.map((l) => (
                  <tr key={`${l.club}|${l.association}`}>
                    <td>{l.club} <bdi style={{ color: 'var(--text-3)' }}>({l.association})</bdi>
                      {l.note && <div style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'normal' }}>{t(l.note)}</div>}
                      {l.underClearingHouseMinimum && <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{t('Under EUR 100: discarded in the Clearing House')}</div>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{yearsText(l)}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-2)' }}>
                      {l.years.map((y) => <div key={y.year}>{y.year}: {fmtNumber(y.days)}/{fmtNumber(y.daysIn)} × {money(y.rate)} = {money(y.amount)}</div>)}
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>{lineAmount(l)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>)}
    </div>
  );
}

export function TcResultView({ r }) {
  if (r.errors.length) return <Problems errors={r.errors} />;
  return (
    <div>
      {r.byCategory
        ? r.byCategory.map((b) => <TcBlock key={b.category} r={b.result} title={t('If the new club is in category {category}:', { category: b.category })} />)
        : <TcBlock r={r} />}
      <HowCalculated r={r} />
    </div>
  );
}

export function SolResultView({ r }) {
  if (r.errors.length) return <Problems errors={r.errors} />;
  const money = (n) => formatMoney(n, r.currency || '');
  const pct = (share) => `${fmtNumber(Math.round(share * 10000) / 100)}%`;
  return (
    <div>
      {r.reason && <div className="card card-body" style={{ padding: 14, marginBottom: 12 }}>{t(TR_TEXT[r.reason] || r.reason)}</div>}
      {!r.reason && (<>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 12 }}>
          <Kpi label={t('Compensation')} value={money(r.base || 0)} />
          <Kpi label={t('Solidarity contribution (5%)')} value={money(r.pot || 0)} tone="var(--gold)" />
          {r.unallocated > 0 && <Kpi label={t('Not allocated')} value={money(r.unallocated)} />}
        </div>
        <div className="mobile-cards">
          {r.lines.map((l) => (
            <div key={`${l.club}|${l.association}`} className="m-card" style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 14, flex: 1, minWidth: 0 }}>{l.club} <bdi style={{ color: 'var(--text-3)' }}>({l.association})</bdi></span>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{l.entitled ? money(l.amount) : t('Not counted')}</span>
              </div>
              <div className="m-meta" style={{ marginTop: 6 }}><span>{t('Share of the 5%')}: {pct(l.share)}</span></div>
            </div>
          ))}
        </div>
        <div className="card desktop-table" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>{t('Club')}</th><th>{t('Share of the 5%')}</th><th>{t('Amount')}</th></tr></thead>
              <tbody>
                {r.lines.map((l) => (
                  <tr key={`${l.club}|${l.association}`}>
                    <td>{l.club} <bdi style={{ color: 'var(--text-3)' }}>({l.association})</bdi></td>
                    <td>{pct(l.share)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>{l.entitled ? money(l.amount) : t('Not counted')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {r.instalments.some((i) => i.dueBy) && (
          <div className="card card-body" style={{ padding: 14, marginTop: 12 }}>
            <div className="section-label" style={{ marginBottom: 8 }}>{t('When to pay')}</div>
            {r.instalments.map((i, n) => (
              <div key={`${n}-${i.dueBy}`} style={{ marginBottom: 6 }}>
                {t('Instalment {n}', { n: n + 1 })}: {money(i.amount)} · {i.dueBy ? t('Pay by {date} outside the Clearing House.', { date: fmtDate(i.dueBy) }) : t('No payment date entered')}
              </div>
            ))}
          </div>
        )}
      </>)}
      <HowCalculated r={r} />
    </div>
  );
}
