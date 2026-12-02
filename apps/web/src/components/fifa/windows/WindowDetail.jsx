// One association's windows: every period of every category with all its
// claims (source, dates, hour, read date, link), the open deals there, and,
// for those who may edit, "Add or correct a date" (a source is required).
// Admins choose which source a period uses when the sources disagree.
import React, { useState } from 'react';
import { effectivePeriod, currentClaims, periodStatus } from '@goldas/domain';
import { Modal, Field, ChipGroup, DateInput, toast } from 'components/ui/UI';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { addWindowClaim, resolveWindow } from 'data/transferWindows';
import { CATEGORIES, SOURCES, categoryLabel, sourceLabel, stateLabel, stateTone, range } from './windowText';

const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;   // "23:59" yes, "24:00" no

function Claim({ c }) {
  return (
    <div style={{ fontSize: 12, padding: '6px 0', borderTop: '1px solid var(--rule)' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <strong>{sourceLabel(c.source)}</strong>
        <span className="bidi">{range(c.opens, c.closes)}{c.closesAt ? ` ${c.closesAt}` : ''}</span>
        <span style={{ color: 'var(--text-3)' }}>{t('Read on {date}', { date: fmtDate(c.readOn) })}</span>
        {c.url && <a href={c.url} target="_blank" rel="noreferrer">{t('Link')}</a>}
      </div>
      {c.note && <div style={{ color: 'var(--text-2)', marginTop: 2 }}>{c.note}</div>}
    </div>
  );
}

function Period({ assoc, p, isAdmin, onChanged }) {
  const e = effectivePeriod(p);
  const [busy, setBusy] = useState(false);
  const choose = async (use, clear = false) => {
    setBusy(true);
    try { await resolveWindow({ association: assoc.code, periodId: p.id, use, clear }); toast.success(t('Saved.')); onChanged(); }
    catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  };
  const claims = currentClaims(p.claims || []);
  return (
    <div style={{ padding: '10px 0', borderTop: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong className="bidi">{range(e.opens, e.closes)}{e.closesAt ? ` ${e.closesAt}` : ''}</strong>
        <span className="badge" style={{ color: 'var(--text-2)' }}>{sourceLabel(e.used && e.used.source)}</span>
        {e.conflict && !e.resolved && <span className="badge" style={{ color: 'var(--amber)', background: 'var(--amber-bg)' }}>{t('Sources disagree')}</span>}
        {e.resolved && <span className="badge" style={{ color: 'var(--blue)' }}>{t('Chosen by an admin')}</span>}
        {e.unofficialOnly && <span className="badge" style={{ color: 'var(--text-3)' }}>{t('Not officially verified')}</span>}
      </div>
      {e.closesAt && e.closesAtFrom && <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{t('Closing hour from: {source}', { source: sourceLabel(e.closesAtFrom) })}</div>}
      {e.conflict && e.countdown && <div className="bidi" style={{ fontSize: 12, color: 'var(--amber)', marginTop: 4 }}>{t('The countdown uses the cautious dates: {from} to {to}', { from: fmtDate(e.countdown.opens), to: fmtDate(e.countdown.closes) })}</div>}
      <div style={{ marginTop: 6 }}>
        {claims.map((c) => (
          <div key={`${c.source}${c.readOn}`} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}><Claim c={c} /></div>
            {isAdmin && e.conflict && !(e.resolved && e.used && e.used.source === c.source) && (
              <button type="button" className="btn btn-ghost" disabled={busy} style={{ marginTop: 4, fontSize: 11 }} onClick={() => choose(c.source)}>{t('Use this source')}</button>
            )}
          </div>
        ))}
        {isAdmin && e.resolved && <button type="button" className="btn btn-ghost" disabled={busy} style={{ fontSize: 11, marginTop: 4 }} onClick={() => choose(null, true)}>{t('Undo the choice')}</button>}
      </div>
    </div>
  );
}

const EMPTY = { category: 'men', source: 'association', opens: '', closes: '', closesAt: '', url: '', document: '', note: '' };

function ClaimForm({ assoc, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v && v.target ? v.target.value : v }));
  const hourOk = !f.closesAt || (HOUR.test(f.closesAt) && f.source !== 'fifa_tool');
  const ready = f.opens && f.closes && f.opens <= f.closes && hourOk
    && (f.source === 'unofficial' ? (f.url || f.note || f.document) : /^https:\/\//.test(f.url))
    && (f.source !== 'association' || f.document.trim());
  const save = async () => {
    setBusy(true);
    try { await addWindowClaim({ association: assoc.code, ...f }); toast.success(t('Saved.')); setF(EMPTY); onSaved(); }
    catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div className="form-hint">{t('A claim needs its source and the link where it was read.')}</div>
      <Field label={t('Category')}><ChipGroup options={CATEGORIES} labels={CATEGORIES.map(categoryLabel)} value={f.category} onChange={set('category')} required /></Field>
      <Field label={t('Source')} required><ChipGroup options={SOURCES} labels={SOURCES.map(sourceLabel)} value={f.source} onChange={set('source')} required /></Field>
      <div className="form-grid-2">
        <Field label={t('Opens on')} required><DateInput value={f.opens} onChange={set('opens')} /></Field>
        <Field label={t('Closes on')} required><DateInput value={f.closes} onChange={set('closes')} /></Field>
      </div>
      {f.source !== 'fifa_tool' && <Field label={t('Closing hour')} error={hourOk ? '' : 'HH:MM'}><input dir="ltr" inputMode="numeric" placeholder="23:59" value={f.closesAt} onChange={set('closesAt')} /></Field>}
      <Field label={t('Link')} required={f.source !== 'unofficial'}><input dir="ltr" type="url" placeholder="https://" value={f.url} onChange={set('url')} /></Field>
      {f.source === 'association' && <Field label={t('Publication name')} required><input value={f.document} onChange={set('document')} /></Field>}
      <Field label={t('Note')}><input value={f.note} onChange={set('note')} /></Field>
      <div><button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={save}>{t('Save')}</button></div>
    </div>
  );
}

export default function WindowDetail({ assoc, all, today, deals = [], canEdit, isAdmin, onClose, onChanged }) {
  const [adding, setAdding] = useState(false);
  return (
    <Modal title={assoc.name} onClose={onClose} viewOnly wide>
      <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{assoc.code} · {assoc.confederation}</div>
      {CATEGORIES.map((cat) => {
        const periods = (assoc.periods || []).filter((p) => p.category === cat)
          .sort((a, b) => String(effectivePeriod(a).opens).localeCompare(String(effectivePeriod(b).opens)));
        if (!periods.length) return null;
        const st = periodStatus(all, { association: assoc.code, category: cat, today });
        const season = (assoc.seasons && assoc.seasons[cat]) || null;
        return (
          <section key={cat} style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <h3 className="form-section-title" style={{ margin: 0 }}>{categoryLabel(cat)}</h3>
              <span className="badge" style={stateTone(st)}>{stateLabel(st)}</span>
            </div>
            {season && <div className="bidi" style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 4 }}>{t('Season: {from} to {to}', { from: fmtDate(season.from), to: fmtDate(season.to) })}</div>}
            {periods.map((p) => <Period key={p.id} assoc={assoc} p={p} isAdmin={isAdmin} onChanged={onChanged} />)}
            {(st.state === 'closed' || st.state === 'after') && <div className="form-hint" style={{ marginTop: 6 }}>{t('Only the exceptions of RSTP art. 6(3) allow a registration outside a window.')}</div>}
          </section>
        );
      })}
      {deals.length > 0 && (
        <section style={{ marginTop: 16 }}>
          <h3 className="form-section-title">{t('Open deals: {n}', { n: deals.length })}</h3>
          {deals.map((d) => <div key={d.id} style={{ fontSize: 13, padding: '4px 0' }}>{[d.playerName, d.clubName, t(d.stage)].filter(Boolean).join(' · ')}</div>)}
        </section>
      )}
      {canEdit && (
        <section style={{ marginTop: 16 }}>
          {adding ? <ClaimForm assoc={assoc} onSaved={() => { setAdding(false); onChanged(); }} />
            : <button type="button" className="btn btn-ghost" onClick={() => setAdding(true)}>{t('Add or correct a date')}</button>}
        </section>
      )}
    </Modal>
  );
}
