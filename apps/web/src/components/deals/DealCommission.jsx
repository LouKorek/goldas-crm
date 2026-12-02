// The deal's commission terms in the deal drawer (wave 5, idea 10, package D):
// admin only (Deals.jsx renders it under `money`), the terms and the forecast
// row they make, and a small form (percent or fixed, base, currency, years,
// expected close) saved through data/forecast.js saveTerms (golda-feed), where
// the server checks 'money', validates again and audits the write. The deal's
// commission text follows the terms there, so older screens keep reading it.
// A forecast that fails to load says so (with a retry), never "nothing left to
// come"; errors show in the screen's language; the form takes the focus when it
// opens, asks before a typed change is dropped, and gives the focus back after.
import React, { useEffect, useRef, useState } from 'react';
import { CURRENCIES, COMMISSION_BASES, FORECAST_LIMITS, STAGE_SCENARIO, cleanCommissionTerms, formatMoney } from '@goldas/domain';
import { getForecast, saveTerms } from 'data/forecast';
import { t, getLang, fmtMonth } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { PALETTE } from 'lib/charts/Charts';
import { Modal, Field, DateInput, ChipGroup, useConfirm, toast } from 'components/ui/UI';

const COLOR = { signed: PALETTE[2], likely: PALETTE[0], possible: PALETTE[1] };
const LABEL = { signed: 'Signed', likely: 'Likely', possible: 'Possible' };
const BASIS = { payment: 'Scheduled payment', terms: 'Commission terms', legacy: 'Commission text' };
const REASON = { no_terms: 'No commission set', unclear_text: 'Commission text unclear', no_salary: 'No salary on the deal', no_fee: 'No transfer fee on the deal', past: 'Signed before this month: not counted (unknown if paid)' };
const BASE_LABEL = { salary: 'Salary', fee: 'Transfer fee', salary_and_fee: 'Salary and transfer fee' };
const YEARS = Array.from({ length: FORECAST_LIMITS.yearsMax }, (_, i) => String(i + 1));
const FORECAST_MONTHS = 24;

/** The terms in words, in the screen's language: "10% of salary · 3 years", "€15,000". */
export function termsText(terms) {
  if (!terms || !terms.kind) return '';
  if (terms.kind === 'fixed') return typeof terms.amount === 'number' ? formatMoney(terms.amount, terms.currency) : '';
  const p = terms.percent;
  const what = terms.base === 'fee' ? t('{p}% of the transfer fee', { p })
    : terms.base === 'salary_and_fee' ? t('{p}% of salary and transfer fee', { p })
      : t('{p}% of salary', { p });
  const years = Number(terms.years) > 1 && terms.base !== 'fee' ? ` · ${t('{n} contract years', { n: terms.years })}` : '';
  return `${what}${years}`;
}

const blank = () => ({ kind: 'percent', percent: '', base: 'salary', amount: '', currency: 'EUR', years: '1', expectedClose: '', note: '' });
const fromTerms = (x) => ({
  kind: x.kind, percent: x.percent != null ? String(x.percent) : '', base: x.base || 'salary', amount: x.amount != null ? String(x.amount) : '',
  currency: x.currency || 'EUR', years: String(x.years || 1), expectedClose: x.expectedClose || '', note: x.note || '',
});
const num = (v) => (String(v).trim() === '' ? undefined : Number(String(v).replace(/[,\s]/g, '')));
/** A server error in the screen's language: its own text when the dictionaries know it, else "Save failed." (details to the console). */
const saveError = (e) => {
  const m = e?.message || '';
  console.error('commission terms save failed:', m || e);
  return m && t(m) !== m ? t(m) : t('Save failed.');
};

function TermsModal({ deal, onClose, onSaved }) {
  const [start] = useState(() => (deal.commissionTerms ? fromTerms(deal.commissionTerms) : blank()));
  const [f, setF] = useState(start);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const dirty = JSON.stringify(f) !== JSON.stringify(start);
  // Cancel, the X, Escape and a swipe all ask here (in the page) before a typed change is dropped.
  const { confirm: ask, dialog: askDialog } = useConfirm();
  const requestClose = async () => {
    if (dirty && !(await ask(t('Discard unsaved changes?'), { confirmLabel: t('Discard') }))) return;
    onClose();
  };
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const raw = {
    kind: f.kind, currency: f.currency, note: f.note, ...(f.expectedClose ? { expectedClose: f.expectedClose } : {}),
    ...(f.kind === 'percent' ? { percent: num(f.percent), base: f.base, years: f.base === 'fee' ? 1 : Number(f.years) } : { amount: num(f.amount), years: 1 }),
  };
  const check = cleanCommissionTerms(raw);
  const bad = (word) => !check.ok && check.errors.some((e) => e.startsWith(word));
  const save = async () => {
    setTried(true);
    if (!check.ok) return;
    setBusy(true);
    try {
      const out = await saveTerms(deal.id, check.terms);
      toast.success(t('Commission terms saved.'));
      onSaved(out);
      onClose();
    } catch (e) { toast.error(saveError(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={deal.commissionTerms ? t('Edit commission terms') : t('Set commission terms')} onClose={requestClose} onSave={save} footer={<>
      <button className="btn btn-ghost" onClick={requestClose}>{t('Cancel')}</button>
      <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? t('Saving…') : t('Save')}</button>
    </>}>
      <Field label={t('Kind')} required>
        <ChipGroup options={['percent', 'fixed']} labels={[t('Percent'), t('Fixed sum')]} value={f.kind} onChange={set('kind')} required />
      </Field>
      {f.kind === 'percent' ? (<>
        <div className="form-grid-2">
          <Field label={t('Percent')} required error={tried && bad('percent') ? t('Enter a percent from {a} to {b}.', { a: FORECAST_LIMITS.percentMin, b: FORECAST_LIMITS.percentMax }) : ''}>
            <input inputMode="decimal" value={f.percent} onChange={(e) => set('percent')(e.target.value)} placeholder="10" autoFocus />
          </Field>
          <Field label={t('Contract years')} hint={f.base === 'fee' ? t('A transfer fee counts once.') : t('One sum for each year of salary.')}>
            <select value={f.base === 'fee' ? '1' : f.years} onChange={(e) => set('years')(e.target.value)} disabled={f.base === 'fee'} style={{ width: '100%' }}>
              {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
        </div>
        <Field label={t('Percent of')} required>
          <ChipGroup options={[...COMMISSION_BASES]} labels={COMMISSION_BASES.map((b) => t(BASE_LABEL[b]))} value={f.base} onChange={set('base')} required />
        </Field>
      </>) : (
        <Field label={t('Amount')} required error={tried && bad('amount') ? t('Enter an amount above 0.') : ''}>
          <input inputMode="decimal" value={f.amount} onChange={(e) => set('amount')(e.target.value)} placeholder="15,000" autoFocus />
        </Field>
      )}
      <Field label={t('Currency')} required>
        <ChipGroup options={[...CURRENCIES]} labels={[...CURRENCIES]} value={f.currency} onChange={set('currency')} required />
      </Field>
      <div className="form-grid-2">
        <Field label={t('Expected close')} hint={t('Empty = a date assumed from the stage')}>
          <DateInput value={f.expectedClose} onChange={set('expectedClose')} />
        </Field>
        <Field label={t('Note')} error={tried && bad('note') ? t('At most {n} characters.', { n: FORECAST_LIMITS.noteChars }) : ''}>
          <input value={f.note} maxLength={FORECAST_LIMITS.noteChars} onChange={(e) => set('note')(e.target.value)} />
        </Field>
      </div>
      {check.ok && <div className="form-hint">{t('Saved as')}: <b>{termsText(check.terms)}</b></div>}
      {askDialog}
    </Modal>
  );
}

function Dot({ s }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 2, background: COLOR[s] }} />{t(LABEL[s])}
    </span>
  );
}

const pill = (text, tone = 'var(--text-3)') => (
  <span className="badge" style={{ fontSize: 10.5, color: tone, background: 'var(--surface-3, var(--surface-2))', border: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{text}</span>
);

export default function DealCommission({ deal }) {
  const [rows, setRows] = useState(null);
  const [none, setNone] = useState([]);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const editBtn = useRef(null);
  const backToEdit = () => setTimeout(() => { if (editBtn.current?.isConnected) editBtn.current.focus(); }, 0);
  const { confirm, dialog } = useConfirm();
  const terms = deal.commissionTerms || null;
  const inForecast = Boolean(STAGE_SCENARIO[deal.stage]);
  // What the server reads for this deal: refreshed whenever one of its inputs changes.
  const inputs = JSON.stringify([terms, deal.payments, deal.stage, deal.salary, deal.transferFee, deal.commission, deal.enteredStageAt]);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!inForecast) { setRows([]); setNone([]); return undefined; }
    setRows(null);
    getForecast(FORECAST_MONTHS, { dealId: deal.id })
      .then((d) => { if (alive) { setRows([...d.rows, ...d.undated]); setNone(d.noFigure); } })
      // A failed read is not "nothing left to come": the block says it could not load.
      .catch((e) => { console.error('deal forecast load failed:', e?.message || e); if (alive) { setRows([]); setNone([]); setFailed(true); } });
    return () => { alive = false; };
  }, [deal.id, inputs, inForecast, reload]);

  const clear = async () => {
    const ok = await confirm(t('Clear the commission terms of this deal?'));
    if (!ok) { backToEdit(); return; }
    try { await saveTerms(deal.id, null); toast.success(t('Commission terms cleared.')); } catch (e) { toast.error(saveError(e)); }
    backToEdit();
  };
  const lang = getLang();
  const why = (r) => (lang === 'he' ? r.why?.he : lang === 'en' ? r.why?.en : '');
  const hasPayments = Array.isArray(deal.payments) && deal.payments.length > 0;

  return (
    <div className="card card-body" style={{ padding: 12, marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <div className="section-label" style={{ flex: 1, margin: 0 }}>{t('Commission terms')}</div>
        {terms && <button className="btn btn-ghost btn-sm" onClick={clear}>{t('Clear')}</button>}
        <button ref={editBtn} className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>{terms ? t('Edit') : `+ ${t('Set terms')}`}</button>
      </div>

      {terms ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', fontSize: 13 }}>
          <span style={{ fontWeight: 600 }}>{termsText(terms)}</span>
          {terms.kind === 'percent' && <span style={{ color: 'var(--text-3)', fontSize: 12 }}>{terms.currency}</span>}
          {terms.expectedClose && <span style={{ color: 'var(--text-3)', fontSize: 12 }}>{t('Expected close')} {fmtDate(terms.expectedClose)}</span>}
          {terms.note && <span style={{ color: 'var(--text-3)', fontSize: 12, flexBasis: '100%' }}><bdi>{terms.note}</bdi></span>}
        </div>
      ) : (
        <p style={{ color: 'var(--text-3)', fontSize: 12.5, margin: 0 }}>
          {t('No commission terms on this deal yet. Set them to include it in the commission forecast.')}
          {deal.commission ? <> {t('Commission text: {x}', { x: deal.commission })}</> : null}
        </p>
      )}

      <div style={{ marginTop: 10, borderTop: '1px solid var(--rule)', paddingTop: 8 }}>
        <div style={{ fontSize: 11, color: 'var(--text-3)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 4 }}>{t('In the commission forecast')}</div>
        {!inForecast ? <div className="form-hint" style={{ margin: 0 }}>{t('Not in the forecast at this stage.')}</div>
          : rows === null ? <div className="skeleton" style={{ height: 22, borderRadius: 4 }} aria-busy="true" />
            : failed ? (
              <div role="alert" style={{ fontSize: 12.5, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--red)' }}>{t('Could not load the data. Check the connection and try again.')}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReload((n) => n + 1)}>{t('Try again')}</button>
              </div>
            )
            : rows.length === 0 ? (
              <div style={{ fontSize: 12.5, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {none[0] ? pill(t(REASON[none[0].reason]), 'var(--amber)') : <span style={{ color: 'var(--text-3)' }}>{t('Nothing left to come.')}</span>}
              </div>
            ) : rows.map((r, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '5px 0', fontSize: 12.5, borderTop: i ? '1px solid var(--rule)' : 'none' }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, minWidth: 86 }}>{formatMoney(r.amount, r.currency)}</span>
                <span style={{ minWidth: 90 }}>{r.month ? fmtMonth(r.month) : '—'}</span>
                <Dot s={r.scenario} />
                <span style={{ color: 'var(--text-2)' }}>{t(BASIS[r.basis])}</span>
                {r.dateAssumed && pill(t('Assumed date'), 'var(--amber)')}
                {!r.month && pill(t('No due date'), 'var(--amber)')}
                {why(r) && <span style={{ flexBasis: '100%', fontSize: 11, color: 'var(--text-3)' }}>{why(r)}</span>}
              </div>
            ))}
        {terms && hasPayments && <div className="form-hint" style={{ marginTop: 6 }}>{t('The scheduled payments of this deal are used for the forecast; these terms are kept for when it has none.')}</div>}
      </div>

      {editing && <TermsModal deal={deal} onClose={() => { setEditing(false); backToEdit(); }} onSaved={(out) => { if (out && Array.isArray(out.rows)) { setRows(out.rows); setNone(out.noFigure || []); setFailed(false); } }} />}
      {dialog}
    </div>
  );
}
