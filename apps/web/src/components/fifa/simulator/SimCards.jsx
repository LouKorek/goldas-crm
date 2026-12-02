import React from 'react';
import { Link } from 'react-router-dom';
import { t, tx } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import Countdown from './Countdown';
import SourceLine, { StatusBadge } from './SourceLine';
import { PART_LABEL, POINTER_LABEL, missingText, money, onExpectedText } from './labels';

// The cards of one simulated scenario (engines/dealSimulator simulateDeal).
// Each card shows its number with its source, or what is missing, or that it
// could not be computed: never a number of its own.

const row = { display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', padding: '5px 0', borderTop: '1px solid var(--rule)', fontSize: 12.5 };
const amount = { fontFamily: 'var(--font-mono)', fontWeight: 600 };

function Sources({ list }) {
  const shown = (list || []).filter(Boolean);
  if (!shown.length) return null;
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>{shown.map((s, i) => <SourceLine key={i} source={s} compact />)}</div>;
}

function Window({ d, input }) {
  return (
    <>
      <div style={{ fontSize: 12.5, marginBottom: 6 }}>{onExpectedText(d.onExpected.state, input.expectedRegistration)}</div>
      <Countdown cd={d.today} expected />
      <Sources list={d.onExpected.sources} />
    </>
  );
}

function Training({ d }) {
  return (
    <>
      {d.runs.map(({ category, result }) => (
        <div key={category} style={row}>
          <span style={{ flex: 1, minWidth: 120 }}>{t('Category {c}', { c: category })}</span>
          {result.due && result.total !== null
            ? <span style={amount}>{money(result.total, result.currency)}</span>
            : <span style={{ color: 'var(--text-3)' }}>{t('Not due')}{result.reason ? <> · <bdi dir="ltr">{result.reason}</bdi></> : null}</span>}
          {result.errors && result.errors.length > 0 && <span className="form-hint" style={{ width: '100%' }}>{result.errors.map((e) => tx(e)).join(' · ')}</span>}
          {result.lines && result.lines.length > 0 && (
            <span style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 2 }}>
              {result.lines.map((l, i) => (
                <span key={i} style={{ display: 'flex', gap: 8, fontSize: 11.5, color: 'var(--text-2)' }}>
                  <span style={{ flex: 1 }}>{l.club} · <bdi dir="ltr">{l.association}</bdi></span>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>{l.nationalRules ? t('National rules, not computed') : money(l.amount, result.currency)}</span>
                </span>
              ))}
            </span>
          )}
        </div>
      ))}
      {d.bothCategories && <div className="form-hint" style={{ marginTop: 6 }}>{t('The club\'s training category is not on record: Israeli clubs may be in category III or IV, so both are shown.')}</div>}
      <Sources list={d.runs[0] && d.runs[0].result.sources} />
    </>
  );
}

function Solidarity({ d }) {
  if (d.noCompensation) return <div style={{ fontSize: 12.5 }}>{t('No transfer fee, so no solidarity contribution.')}</div>;
  const r = d.result;
  return (
    <>
      <div style={{ ...row, borderTop: 'none' }}>
        <span style={{ flex: 1 }}>{t('{pot} of {base}; not allocated: {rest}', { pot: money(r.pot, r.currency), base: money(r.base, r.currency), rest: money(r.unallocated, r.currency) })}</span>
      </div>
      {(r.lines || []).map((l, i) => (
        <div key={i} style={row}>
          <span style={{ flex: 1, minWidth: 120 }}>{l.club} · <bdi dir="ltr">{l.association}</bdi></span>
          <span style={{ color: 'var(--text-3)', fontSize: 11 }}>{`${Math.round(l.share * 10000) / 100}%`}</span>
          <span style={amount}>{money(l.amount, r.currency)}</span>
        </div>
      ))}
      <Sources list={r.sources} />
    </>
  );
}

function Totals({ d }) {
  const sum = (parts, total) => (
    <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }}>
      <bdi dir="ltr" style={{ color: 'var(--text-2)', fontSize: 11.5 }}>{parts}</bdi>
      <span style={amount}>{total === null ? t('not added') : money(total, d.currency)}</span>
    </span>
  );
  return (
    <>
      {d.buyer.map((b, i) => (
        <div key={i} style={row}>
          <span style={{ flex: 1, minWidth: 150 }}>{b.category ? t('Buying club, category {c}', { c: b.category }) : t('Buying club')}</span>
          {sum(`${money(b.fee, d.currency)} + ${money(b.training, b.trainingCurrency || d.currency)} =`, b.total)}
        </div>
      ))}
      <div style={row}>
        <span style={{ flex: 1, minWidth: 150 }}>{t('Selling club')}</span>
        {sum(`${money(d.seller.fee, d.currency)} − ${money(d.seller.solidarity, d.currency)} =`, d.seller.total)}
      </div>
      <div className="form-hint" style={{ marginTop: 6 }}>{t('Amounts in different currencies are shown apart, never added or converted.')}</div>
    </>
  );
}

function Documents({ d, dealId }) {
  return (
    <>
      <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginBottom: 4 }}>
        {[d.international ? t('International move') : t('Inside one association'), d.minor ? t('Under 18') : ''].filter(Boolean).join(' · ')}
      </div>
      {d.items.map((i) => (
        <div key={i.id} style={row}>
          <span style={{ flex: 1, minWidth: 160 }}>{t(i.label)}{i.note && <span style={{ display: 'block', fontSize: 11, color: 'var(--text-3)' }}>{t(i.note)}</span>}</span>
          <StatusBadge status={i.status} />
        </div>
      ))}
      {dealId && <Link to={`/market/deals?deal=${dealId}`} style={{ display: 'inline-block', marginTop: 8, fontSize: 12, color: 'var(--gold)', textDecoration: 'none' }}>{t('Open the deal\'s checklist')} ↗</Link>}
    </>
  );
}

function Regulations({ d }) {
  return (
    <>
      {d.pointers.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--text-3)' }}>{t('No pointer for this scenario.')}</div>}
      {d.pointers.map((p) => (
        <div key={p.id} style={{ ...row, flexDirection: 'column', alignItems: 'stretch', gap: 3 }}>
          <span>{t(POINTER_LABEL[p.id] || p.id)}</span>
          <SourceLine source={p.source} compact />
        </div>
      ))}
      <div className="form-hint" style={{ marginTop: 6 }}>{t('For the agents\' and minors\' rules on this deal, ask Golda for a regulation check.')}</div>
    </>
  );
}

function Commission({ d }) {
  return (
    <>
      {d.results.map((r, i) => (r.ok ? (
        <div key={i} style={row}>
          <span style={{ flex: 1, minWidth: 140 }}>
            {`${r.percent}%`}
            <span style={{ display: 'block', fontSize: 11, color: 'var(--text-3)' }}>
              {[r.onFee !== null ? `${t('On the fee')} ${money(r.onFee, r.currency)}` : '', r.onSalary !== null ? `${t('On the salary')} ${money(r.onSalary, r.currency)}` : ''].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span style={amount}>{money(r.total, r.currency)}</span>
        </div>
      ) : <div key={i} className="form-hint">{missingText(r.missing)}</div>))}
      {d.schedule && d.schedule.ok && d.schedule.payments.map((p, i) => (
        <div key={`p${i}`} style={row}>
          <span style={{ flex: 1 }}>{fmtDate(p.dueDate)}</span>
          <span style={amount}>{money(p.amount, p.currency)}</span>
        </div>
      ))}
    </>
  );
}

const BODY = { window: Window, training: Training, solidarity: Solidarity, totals: Totals, documents: Documents, regulations: Regulations, commission: Commission };

export default function SimCards({ sim, input, dealId }) {
  return sim.cards.map((c) => {
    const Body = BODY[c.part];
    let content;
    if (c.error) content = <div className="form-hint">{t('Not computed: this part is not available yet, or an input was not accepted.')}</div>;
    else if (!c.ready) content = <div className="form-hint" style={{ color: 'var(--amber)' }}>{missingText(c.missing)}</div>;
    else content = <Body d={c.data} input={input} dealId={dealId} />;
    return (
      <div key={c.part} className="card card-body" style={{ padding: 12, marginBottom: 10 }}>
        <div className="section-label" style={{ marginBottom: 6 }}>{t(PART_LABEL[c.part])}</div>
        {content}
      </div>
    );
  });
}
