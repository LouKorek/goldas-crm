// The commission forecast screen, /finance/forecast (wave 5, idea 10, package D).
// Admin only (the route is guarded like /finance, and the screen checks
// useCan('money') itself). Range and month / quarter switch, a table per
// currency with the three scenarios side by side (never added across
// currencies, never multiplied by a chance), the deals behind it with assumed
// dates marked, the "no figure" list and the Excel export. A dashboard that
// scrolls as one page, like Finance (not `.table-page`): with the KPIs, the
// chart and the tabs above it, a frozen table had no room left on a laptop.
// Data through data/forecast.js (golda-feed ?kind=forecast): the server sums,
// with the deal room's own readers of the money texts.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { formatMoney, forecastSheets, quarterOf, addMonths, buildWorkbook, workbookFileName, XLSX_MIME, STAGE_SCENARIO, SCENARIOS } from '@goldas/domain';
import { getForecast } from 'data/forecast';
import { useCan } from 'lib/roleContext';
import { t, getLang, fmtMonth, isRtl } from 'lib/i18n';
import { PALETTE } from 'lib/charts/Charts';
import { PageHeader, Empty, Skeleton, ErrorState, ChipGroup, toast } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import { BRAND, downloadBlob, todayStamp } from 'lib/report/report';

const RANGES = ['6', '12', '24'];
const DEFAULT_RANGE = '12';
const TABS = ['periods', 'deals', 'none'];
// Signed, likely, possible: green, gold, blue, the same in both themes.
const COLOR = { signed: PALETTE[2], likely: PALETTE[0], possible: PALETTE[1] };
const LABEL = { signed: 'Signed', likely: 'Likely', possible: 'Possible' };
const BASIS = { payment: 'Scheduled payment', terms: 'Commission terms', legacy: 'Commission text' };
const REASON = { no_terms: 'No commission set', unclear_text: 'Commission text unclear', no_salary: 'No salary on the deal', no_fee: 'No transfer fee on the deal', past: 'Signed before this month: not counted (unknown if paid)' };
const PHONE = '(max-width: 768px)';
const THOUSAND = 1000;
const MILLION = 1000000;

const usePhone = () => {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = (e) => setPhone(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
};

/** The width of a box, followed as it changes (the chart fills its card). */
const useWidth = () => {
  const [el, ref] = useState(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, width];
};

/** €1.2m, €45k, €900: the chart's labels, short enough for a phone. */
const compact = (v, cur) => {
  const a = Math.abs(v);
  if (a >= MILLION) return `${formatMoney(Math.round((v / MILLION) * 10) / 10, cur)}m`;
  if (a >= THOUSAND) return `${formatMoney(Math.round(v / THOUSAND), cur)}k`;
  return formatMoney(v, cur);
};
const monthShort = (m) => fmtMonth(m, { month: 'short', year: '2-digit' });
const quarterLabel = (q) => { const [y, n] = String(q).split('-Q'); return t('Q{q} {y}', { q: n, y }); };
const dealLink = (id) => `/market/deals?deal=${encodeURIComponent(id)}`;
const plus = (a, b) => Math.round((a + b) * 100) / 100;
/** The cumulative views of one period: signed, signed + likely, all three. */
const tiers = (s) => ({ signed: s.signed, base: plus(s.signed, s.likely), all: plus(plus(s.signed, s.likely), s.possible) });
/** A row's own explanation, where the server wrote it in the screen's language (Hebrew or English). */
const whyOf = (r) => { const l = getLang(); return l === 'he' ? r.why?.he : l === 'en' ? r.why?.en : ''; };

function Kpi({ label, value, sub, color }) {
  return (
    // The card stacks bottom-up (column-reverse): label, figure, then the line under it.
    <div className="kpi-card">
      {sub && <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{sub}</div>}
      <div className="kpi-value" style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {color && <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: color, flex: '0 0 auto' }} />}
        {label}
      </div>
    </div>
  );
}

function Tag({ children, tone = 'var(--text-3)' }) {
  return <span className="badge" style={{ fontSize: 10.5, color: tone, background: 'var(--surface-3, var(--surface-2))', border: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{children}</span>;
}

function ScenarioDot({ s }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: COLOR[s] }} />{t(LABEL[s])}
    </span>
  );
}

const AXIS_FONT = 10;
const VALUE_FONT = 9.5;
const LABEL_GAP = 8;
const FONT = 'Heebo, Arial, sans-serif';
let measureCtx;
/** The drawn width of a label (a canvas measures it in the chart's font; a rough estimate without one). */
const textWidth = (s, size) => {
  try {
    measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
    if (measureCtx) { measureCtx.font = `${size}px ${FONT}`; return measureCtx.measureText(String(s)).width; }
  } catch { /* no canvas: estimate */ }
  return String(s).length * size * 0.62;
};

/** Stacked columns: one a period, signed at the bottom, then likely, then possible; one currency. */
function StackedColumns({ periods, currency, width, height, rtl }) {
  const padT = 16, padB = 30, padS = 46;
  const innerW = width - padS - 8, innerH = height - padT - padB;
  const max = Math.max(1, ...periods.map((p) => p.signed + p.likely + p.possible));
  const n = periods.length || 1;
  const slot = innerW / n, bw = Math.max(6, Math.min(40, slot * 0.62));
  const ordered = rtl ? [...periods].reverse() : periods;
  const x0 = rtl ? 8 : padS;
  // The figures of the axis are written left to right in every language, on the side the reading starts.
  const tickX = rtl ? width - padS + 6 : padS - 6;
  const ticks = [0, 0.5, 1];
  // Every how many periods a name fits under the axis: from the widest name and the width of a slot,
  // so it holds for long month names (Arabic), 24 months and a phone alike.
  const widest = Math.max(...periods.map((p) => textWidth(p.label, AXIS_FONT)), 1);
  const every = Math.max(1, Math.ceil((widest + LABEL_GAP) / slot));
  // A name near the edge is moved in so it is never cut.
  const clampX = (cx, w) => Math.min(Math.max(cx, w / 2 + 2), width - w / 2 - 2);
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t('Commission by period')} style={{ display: 'block', fontFamily: FONT }}>
      {ticks.map((f) => {
        const y = padT + innerH - f * innerH;
        return (
          <g key={f}>
            <line x1={x0} x2={x0 + innerW} y1={y} y2={y} stroke="var(--border)" strokeDasharray={f ? '2 3' : ''} />
            <text x={tickX} y={y + 3.5} textAnchor={rtl ? 'start' : 'end'} fill="var(--text-3)" fontSize={10} style={{ fontVariantNumeric: 'tabular-nums', direction: 'ltr', unicodeBidi: 'plaintext' }}>{f ? compact(max * f, currency) : '0'}</text>
          </g>
        );
      })}
      {ordered.map((p, j) => {
        const x = x0 + j * slot + (slot - bw) / 2;
        let y = padT + innerH;
        const parts = SCENARIOS.map((s) => {
          const h = (p[s] / max) * innerH;
          y -= h;
          return { s, y, h };
        });
        const total = p.signed + p.likely + p.possible;
        const i = periods.indexOf(p);
        const totalText = total > 0 ? compact(total, currency) : '';
        // The sum above a column only where it fits its slot; the column's title always has it.
        const showTotal = totalText && textWidth(totalText, VALUE_FONT) <= slot - 2;
        const labelW = textWidth(p.label, AXIS_FONT);
        return (
          <g key={p.key}>
            <title>{`${p.label}: ${SCENARIOS.map((s) => `${t(LABEL[s])} ${formatMoney(p[s], currency)}`).join(' · ')}`}</title>
            {parts.filter((q) => q.h > 0).map((q) => <rect key={q.s} x={x} y={q.y} width={bw} height={Math.max(q.h, 1.5)} fill={COLOR[q.s]} rx={1.5} />)}
            {showTotal && <text x={x + bw / 2} y={padT + innerH - (total / max) * innerH - 4} textAnchor="middle" fill="var(--text-2)" fontSize={VALUE_FONT} style={{ fontVariantNumeric: 'tabular-nums' }}>{totalText}</text>}
            {i % every === 0 && <text x={clampX(x + bw / 2, labelW)} y={height - padB + 15} textAnchor="middle" fill="var(--text-3)" fontSize={AXIS_FONT}>{p.label}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** The workbook of the screen: the same three sheets as Golda's file, in the screen's language. */
async function exportWorkbook(data, months) {
  const lang = getLang();
  const words = {
    byMonth: t('By month'), byQuarter: t('By quarter'), byDeal: t('By deal'), period: t('Period'), currency: t('Currency'),
    signed: t('Signed'), likely: t('Likely'), possible: t('Possible'), player: t('Player'), club: t('Club'), stage: t('Stage'),
    scenario: t('Scenario'), amount: t('Amount'), basis: t('Basis'), assumed: t('Assumed date'), note: t('Note'),
    payment: t(BASIS.payment), terms: t(BASIS.terms), legacy: t(BASIS.legacy),
    no_terms: t(REASON.no_terms), unclear_text: t(REASON.unclear_text), no_salary: t(REASON.no_salary), no_fee: t(REASON.no_fee), past: t(REASON.past),
    later: t('After the period'), undated: t('No due date'), totalOf: t('Total {c}'),
  };
  const sheets = forecastSheets(data, {
    words, today: data.today, months, monthLabel: (m) => fmtMonth(m), quarterLabel, stageLabel: (s) => t(s),
  });
  const { default: ExcelJS } = await import('exceljs');
  const win = data.window || { first: '', last: '', months };
  const title = t('Commission forecast');
  const range = t('{n} months · {a} to {b}', { n: win.months, a: fmtMonth(win.first), b: fmtMonth(win.last) });
  const wb = buildWorkbook(ExcelJS, {
    lang, rtl: isRtl(), title, subtitle: `${range} · ${t('Full sums per scenario, each currency on its own')}`,
    madeOn: new Date().toLocaleDateString(lang === 'he' ? 'he-IL' : lang, { day: 'numeric', month: 'long', year: 'numeric' }),
    words: { page: t('Page {p} of {n}'), made: t('Made {d}'), total: t('Total'), agency: lang === 'he' ? BRAND.nameHe : BRAND.name },
    sheets,
  });
  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: XLSX_MIME }), workbookFileName(title, todayStamp()));
}

export default function CommissionForecast() {
  const money = useCan('money');
  const navigate = useNavigate();
  const phone = usePhone();
  const [range, setRange] = useState(DEFAULT_RANGE);
  const [by, setBy] = useState('month');
  const [currency, setCurrency] = useState('');
  const [tab, setTab] = useState('periods');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const months = Number(range);

  const load = useCallback(() => {
    setError(null);
    setData(null);
    getForecast(months).then(setData, (e) => { console.error('forecast load failed:', e?.message || e); setError(e || true); });
  }, [months]);
  useEffect(() => { if (money) load(); }, [money, load]);

  const currencies = useMemo(() => {
    if (!data) return [];
    const seen = [...data.totals.map((x) => x.currency), ...data.rows.map((r) => r.currency), ...data.undated.map((r) => r.currency)];
    return [...new Set(seen)];
  }, [data]);
  // Until one is picked, the currency most of the forecast's rows are in (sums of two currencies are never compared).
  const cur = useMemo(() => {
    if (currencies.includes(currency)) return currency;
    const rowsOf = (c) => [...(data?.rows || []), ...(data?.undated || [])].filter((r) => r.currency === c).length;
    return currencies.reduce((best, c) => (!best || rowsOf(c) > rowsOf(best) ? c : best), '');
  }, [currencies, currency, data]);
  const [chartRef, chartWidth] = useWidth();

  const win = data?.window;
  const periods = useMemo(() => {
    if (!data || !win || !cur) return [];
    const list = data[by === 'month' ? 'byMonth' : 'byQuarter'].filter((x) => x.currency === cur);
    // Every period of the window, the empty ones too, so the chart keeps the calendar's rhythm.
    const monthList = Array.from({ length: win.months }, (_, i) => addMonths(win.first, i));
    const keys = by === 'month' ? monthList : [...new Set(monthList.map(quarterOf))];
    return keys.map((k) => {
      const hit = list.find((x) => (by === 'month' ? x.month : x.quarter) === k) || { signed: 0, likely: 0, possible: 0 };
      return { key: k, label: by === 'month' ? monthShort(k) : quarterLabel(k), long: by === 'month' ? fmtMonth(k) : quarterLabel(k), signed: hit.signed, likely: hit.likely, possible: hit.possible };
    });
  }, [data, win, cur, by]);

  const total = data?.totals.find((x) => x.currency === cur) || { signed: 0, likely: 0, possible: 0 };
  const others = (key) => (data?.totals || []).filter((x) => x.currency !== cur && tiers(x)[key]).map((x) => formatMoney(tiers(x)[key], x.currency)).join(' · ');
  const also = (key) => (others(key) ? t('Also: {x}', { x: others(key) }) : '');

  const deals = useMemo(() => {
    if (!data || !win) return [];
    const mine = (r) => r.currency === cur;
    return [
      ...data.rows.filter((r) => mine(r) && r.month <= win.last).map((r) => ({ ...r, tag: '' })),
      ...data.rows.filter((r) => mine(r) && r.month > win.last).map((r) => ({ ...r, tag: 'later' })),
      ...data.undated.filter(mine).map((r) => ({ ...r, tag: 'undated' })),
    ];
  }, [data, win, cur]);
  const laterMine = data?.later?.totals.find((x) => x.currency === cur);

  if (!money) return <Navigate to="/home" replace />;

  const runExport = async () => {
    if (!data || busy) return;
    setBusy(true);
    try { await exportWorkbook(data, months); } catch (e) { console.error('forecast export failed:', e?.message || e); toast.error(t('Export failed.')); } finally { setBusy(false); }
  };

  const counts = { periods: periods.filter((p) => tiers(p).all > 0).length, deals: deals.length, none: data?.noFigure.length || 0 };
  const tabLabel = { periods: by === 'month' ? t('By month') : t('By quarter'), deals: t('Deals'), none: t('No figure') };
  const subtitle = win ? t('{n} months · {a} to {b}', { n: win.months, a: fmtMonth(win.first), b: fmtMonth(win.last) }) : '';

  const header = (
    <PageHeader title={t('Commission forecast')} subtitle={subtitle}
      action={(
        <button type="button" className="btn btn-ghost" onClick={runExport} disabled={!data || busy || (!data.rows.length && !data.noFigure.length)}
          title={t('Excel')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="download" size={13} />{busy ? t('Exporting…') : t('Export')}
        </button>
      )}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <ChipGroup options={RANGES} labels={RANGES.map((n) => t('{n} months', { n }))} value={range} onChange={setRange} required />
        <ChipGroup options={['month', 'quarter']} labels={[t('By month'), t('By quarter')]} value={by} onChange={setBy} required />
        {currencies.length > 1 && <ChipGroup options={currencies} labels={currencies} value={cur} onChange={setCurrency} required />}
      </div>
    </PageHeader>
  );

  if (error) return <div className="forecast-page">{header}<ErrorState error={t('Could not load the data. Check the connection and try again.')} onRetry={load} /></div>;
  if (!data) return <div className="forecast-page">{header}<Skeleton rows={6} /></div>;
  if (!data.rows.length && !data.undated.length && !data.noFigure.length) {
    return (
      <div className="forecast-page">
        {header}
        <Empty message={t('No deals in the forecast stages yet.')} action={<Link className="btn btn-primary" to="/market/deals">{t('Go to deals')}</Link>} />
      </div>
    );
  }

  const amount = (v) => <span style={{ fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(v, cur)}</span>;
  const dim = (v) => (v ? amount(v) : <span style={{ color: 'var(--text-3)' }}>—</span>);
  const sum = periods.reduce((s, p) => ({ signed: plus(s.signed, p.signed), likely: plus(s.likely, p.likely), possible: plus(s.possible, p.possible) }), { signed: 0, likely: 0, possible: 0 });

  // The chart belongs to the periods view: the deals and "no figure" lists start right under the KPIs.
  const chart = counts.periods > 0 && (
    <div className="card card-body" style={{ padding: 14, marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <div className="section-label" style={{ margin: 0, flex: 1 }}>{t('Commission by period')} · {cur}</div>
        {SCENARIOS.map((s) => <span key={s} style={{ fontSize: 11.5, color: 'var(--text-2)' }}><ScenarioDot s={s} /></span>)}
      </div>
      <div ref={chartRef}>
        {chartWidth > 0 && <StackedColumns periods={periods} currency={cur} width={Math.max(280, chartWidth)} height={phone ? 190 : 200} rtl={isRtl()} />}
      </div>
    </div>
  );

  const periodsView = (
    <>
      {chart}
      <div className="mobile-cards">
        {periods.filter((p) => tiers(p).all > 0).map((p) => (
          <div key={p.key} className="m-card">
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
              <span style={{ fontWeight: 600, fontSize: 14, flex: 1 }}>{p.long}</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{formatMoney(tiers(p).all, cur)}</span>
            </div>
            <div className="m-meta" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px' }}>
              {SCENARIOS.map((s) => <React.Fragment key={s}><ScenarioDot s={s} /><span style={{ textAlign: 'end' }}>{dim(p[s])}</span></React.Fragment>)}
            </div>
          </div>
        ))}
        {!counts.periods && <Empty message={t('Nothing falls in this period.')} />}
      </div>
      <div className="card desktop-table" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('Period')}</th>
                {SCENARIOS.map((s) => <th key={s} style={{ textAlign: 'end' }}><ScenarioDot s={s} /></th>)}
                <th style={{ textAlign: 'end' }}>{t('Signed + likely')}</th>
                <th style={{ textAlign: 'end' }}>{t('All scenarios')}</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.key} style={tiers(p).all ? undefined : { color: 'var(--text-3)' }}>
                  <td style={{ whiteSpace: 'nowrap' }}>{p.long}</td>
                  {SCENARIOS.map((s) => <td key={s} style={{ textAlign: 'end' }}>{dim(p[s])}</td>)}
                  <td style={{ textAlign: 'end' }}>{dim(tiers(p).base)}</td>
                  <td style={{ textAlign: 'end', fontWeight: 600 }}>{dim(tiers(p).all)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr style={{ fontWeight: 700, borderTop: '2px solid var(--border-2)' }}>
                <td>{t('Total')} · {cur}</td>
                {SCENARIOS.map((s) => <td key={s} style={{ textAlign: 'end' }}>{amount(sum[s])}</td>)}
                <td style={{ textAlign: 'end' }}>{amount(tiers(sum).base)}</td>
                <td style={{ textAlign: 'end' }}>{amount(tiers(sum).all)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </>
  );

  const tagOf = (r) => (r.tag === 'later' ? <Tag>{t('After the period')}</Tag> : r.tag === 'undated' ? <Tag tone="var(--amber)">{t('No due date')}</Tag> : null);
  const assumed = (r) => (r.dateAssumed ? <Tag tone="var(--amber)">{t('Assumed date')}</Tag> : null);
  const dealsView = deals.length === 0 ? <Empty message={t('Nothing falls in this period.')} /> : (
    <>
      <div className="mobile-cards">
        {deals.map((r, i) => (
          <Link key={`${r.dealId}-${i}`} to={dealLink(r.dealId)} className="m-card" style={{ color: 'inherit', textDecoration: 'none', display: 'block' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 14, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><bdi>{r.player}</bdi> ↔ <bdi>{r.club}</bdi></span>
              <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{formatMoney(r.amount, r.currency)}</span>
            </div>
            <div className="m-meta" style={{ marginTop: 6 }}>
              <span>{r.month ? fmtMonth(r.month) : '—'}</span>
              <ScenarioDot s={r.scenario} />
              <span>{t(BASIS[r.basis])}</span>
              {assumed(r)}{tagOf(r)}
            </div>
            {whyOf(r) && <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 4 }}>{whyOf(r)}</div>}
          </Link>
        ))}
      </div>
      <div className="card desktop-table" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('Month')}</th><th>{t('Deal')}</th><th>{t('Stage')}</th><th>{t('Scenario')}</th>
                <th style={{ textAlign: 'end' }}>{t('Amount')}</th><th>{t('Basis')}</th>
              </tr>
            </thead>
            <tbody>
              {deals.map((r, i) => (
                <tr key={`${r.dealId}-${i}`} onClick={() => navigate(dealLink(r.dealId))} style={{ cursor: 'pointer' }}>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.month ? fmtMonth(r.month) : '—'}</td>
                  <td style={{ minWidth: 220 }}>
                    <Link to={dealLink(r.dealId)} onClick={(e) => e.stopPropagation()} style={{ color: 'inherit' }}><bdi>{r.player}</bdi> ↔ <bdi>{r.club}</bdi></Link>
                    {whyOf(r) && <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{whyOf(r)}</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{t(r.stage)}</td>
                  <td><ScenarioDot s={r.scenario} /></td>
                  <td style={{ textAlign: 'end', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>{formatMoney(r.amount, r.currency)}</td>
                  <td><span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>{t(BASIS[r.basis])}{assumed(r)}{tagOf(r)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );

  const noneView = data.noFigure.length === 0 ? <Empty message={t('Every deal in the forecast has a figure.')} /> : (
    <>
      <div className="mobile-cards">
        {data.noFigure.map((n) => (
          <Link key={n.dealId} to={dealLink(n.dealId)} className="m-card" style={{ color: 'inherit', textDecoration: 'none', display: 'block' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 14, flex: 1, minWidth: 0 }}><bdi>{n.player}</bdi> ↔ <bdi>{n.club}</bdi></span>
              <span style={{ color: 'var(--gold)', fontSize: 12, whiteSpace: 'nowrap' }}>{t('Set terms')} ›</span>
            </div>
            <div className="m-meta" style={{ marginTop: 6 }}>
              <span>{t(n.stage)}</span>
              {STAGE_SCENARIO[n.stage] && <ScenarioDot s={STAGE_SCENARIO[n.stage]} />}
              <Tag tone="var(--amber)">{t(REASON[n.reason])}</Tag>
            </div>
          </Link>
        ))}
      </div>
      <div className="card desktop-table" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>{t('Deal')}</th><th>{t('Stage')}</th><th>{t('Scenario')}</th><th>{t('Why')}</th><th /></tr></thead>
            <tbody>
              {data.noFigure.map((n) => (
                <tr key={n.dealId} onClick={() => navigate(dealLink(n.dealId))} style={{ cursor: 'pointer' }}>
                  <td><Link to={dealLink(n.dealId)} onClick={(e) => e.stopPropagation()} style={{ color: 'inherit' }}><bdi>{n.player}</bdi> ↔ <bdi>{n.club}</bdi></Link></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{t(n.stage)}</td>
                  <td>{STAGE_SCENARIO[n.stage] ? <ScenarioDot s={STAGE_SCENARIO[n.stage]} /> : '—'}</td>
                  <td><Tag tone="var(--amber)">{t(REASON[n.reason])}</Tag></td>
                  <td style={{ textAlign: 'end', whiteSpace: 'nowrap' }}><Link to={dealLink(n.dealId)} onClick={(e) => e.stopPropagation()} style={{ color: 'var(--gold)' }}>{t('Set terms')} ›</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );

  return (
    // The page scrolls as one, like Finance: the tables grow to their rows under the KPIs and the chart.
    <div className="forecast-page">
      {header}

      {/* Three across on a computer, one under the other on a phone (two across left the third alone). */}
      <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(3, minmax(0, 1fr))', gap: phone ? 8 : 12, marginBottom: 14 }}>
        <Kpi label={t('Signed')} value={formatMoney(tiers(total).signed, cur)} color={COLOR.signed} sub={also('signed')} />
        <Kpi label={t('Signed + likely')} value={formatMoney(tiers(total).base, cur)} color={COLOR.likely} sub={also('base')} />
        <Kpi label={t('All scenarios')} value={formatMoney(tiers(total).all, cur)} color={COLOR.possible} sub={also('all')} />
      </div>

      <div className="form-hint" style={{ margin: '0 0 10px' }}>
        {t('Full sums per scenario, each currency on its own: nothing is multiplied by a chance of closing and currencies are never added together.')}
        {' '}{t('Signed: Contract Signed. Likely: Draft Signed and Negotiation. Possible: Offered to Club, Mandate Received and Initial Talks.')}
        {data.later.count > 0 && laterMine && <> · {t('After the period: {x}', { x: SCENARIOS.filter((s) => laterMine[s]).map((s) => `${t(LABEL[s])} ${formatMoney(laterMine[s], cur)}`).join(' · ') || '—' })}</>}
      </div>

      {/* Three views of one list: toggle buttons (aria-pressed), not a half-made tabs pattern. */}
      <div style={{ marginBottom: 10, overflowX: 'auto', flex: '0 0 auto' }}>
        <div className="chip-group" role="group" aria-label={t('Commission forecast')} style={{ flexWrap: 'nowrap' }}>
          {TABS.map((k) => (
            <button key={k} type="button" aria-pressed={tab === k} className={`chip${tab === k ? ' active' : ''}`} onClick={() => setTab(k)} style={{ flex: '0 0 auto' }}>
              {tabLabel[k]}<span className="chip-count">{counts[k]}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === 'periods' ? periodsView : tab === 'deals' ? dealsView : noneView}
    </div>
  );
}
