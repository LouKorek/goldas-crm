// The associations' windows: on the desktop a 12-month timeline, one bar row
// per association (closed, open, future) with today's line; on the phone one
// card per association. Both open the detail on a tap.
import React from 'react';
import { effectivePeriod, daysBetween, addMonths } from '@goldas/domain';
import { t, fmtMonth } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { stateLabel, stateTone, sourceLabel, range } from './windowText';

const MONTHS = 12;

function StateChip({ st }) {
  return <span className="badge" style={{ ...stateTone(st), borderInlineStartColor: 'currentColor' }}>{stateLabel(st)}</span>;
}

function Flags({ st, deals }) {
  const e = st && st.effective;
  return (
    <>
      {e && e.conflict && !e.resolved && <span className="badge" style={{ color: 'var(--amber)', background: 'var(--amber-bg)' }}>{t('Sources disagree')}</span>}
      {e && e.unofficialOnly && <span className="badge" style={{ color: 'var(--text-3)' }}>{t('Not officially verified')}</span>}
      {deals > 0 && <span className="badge" style={{ color: 'var(--gold)' }}>{t('Open deals: {n}', { n: deals })}</span>}
    </>
  );
}

/** The bars of one association's periods of the category, inside [start, end). */
function Track({ assoc, category, start, end, today }) {
  const span = daysBetween(start, end);
  const pos = (d) => Math.max(0, Math.min(100, (daysBetween(start, d) / span) * 100));
  const bars = (assoc.periods || []).filter((p) => p.category === category).map((p) => ({ p, e: effectivePeriod(p) }))
    .filter(({ e }) => e.opens && e.closes && e.closes >= start && e.opens < end);
  return (
    <div style={{ position: 'relative', height: 22, background: 'var(--surface-2)' }}>
      {bars.map(({ p, e }) => {
        const tone = e.closes < today ? 'var(--text-mute)' : e.opens > today ? 'var(--blue)' : 'var(--green-ok)';
        const from = pos(e.opens); const to = pos(e.closes);
        return <span key={p.id} title={`${range(e.opens, e.closes)} · ${sourceLabel(e.used && e.used.source)}`}
          style={{ position: 'absolute', top: 4, bottom: 4, insetInlineStart: `${from}%`, width: `${Math.max(0.8, to - from)}%`, background: tone, outline: e.conflict && !e.resolved ? '2px dashed var(--amber)' : 'none' }} />;
      })}
      <span aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, insetInlineStart: `${pos(today)}%`, width: 2, background: 'var(--red)' }} />
    </div>
  );
}

export default function WindowsList({ rows, category, today, onOpen }) {
  const start = `${addMonths(today.slice(0, 7), -2)}-01`;
  const end = `${addMonths(today.slice(0, 7), MONTHS - 2)}-01`;
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(today.slice(0, 7), i - 2));
  return (
    <>
      <div className="mobile-cards">
        {rows.map(({ assoc, st, deals }) => (
          <div key={assoc.code} className="m-card" onClick={() => onOpen(assoc.code)}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 14, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{assoc.name}</span>
              <StateChip st={st} />
            </div>
            {st.effective && (
              <div className="m-meta" style={{ marginTop: 6, flexWrap: 'wrap' }}>
                <span className="bidi">{range(st.effective.opens, st.effective.closes)}{st.effective.closesAt ? ` ${st.effective.closesAt}` : ''}</span>
                <span className="m-sub">{sourceLabel(st.effective.used && st.effective.used.source)} · {t('Read on {date}', { date: fmtDate(st.effective.used.readOn) })}</span>
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}><Flags st={st} deals={deals} /></div>
          </div>
        ))}
      </div>
      <div className="card desktop-table">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 200 }}>{t('Association')}</th>
                <th style={{ width: 190 }}>{t('Status')}</th>
                <th>
                  <div style={{ display: 'grid', gridTemplateColumns: `repeat(${MONTHS}, 1fr)` }}>
                    {months.map((m) => <span key={m} style={{ fontSize: 10, color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden' }}>{fmtMonth(m, { month: 'short' })}</span>)}
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ assoc, st, deals }) => (
                <tr key={assoc.code} onClick={() => onOpen(assoc.code)} style={{ cursor: 'pointer' }}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{assoc.name}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-3)' }}>{assoc.code} · {assoc.confederation}</div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}><StateChip st={st} /><Flags st={st} deals={deals} /></div>
                    {st.effective && <div className="bidi" style={{ fontSize: 11, color: 'var(--text-2)', marginTop: 3 }}>{range(st.effective.opens, st.effective.closes)}{st.effective.closesAt ? ` ${st.effective.closesAt}` : ''}</div>}
                  </td>
                  <td><Track assoc={assoc} category={category} start={start} end={end} today={today} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
