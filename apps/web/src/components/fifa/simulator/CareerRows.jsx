import React from 'react';
import { t } from 'lib/i18n';
import { ChipGroup, DateInput, Field } from 'components/ui/UI';

// The player's registrations (the player passport), one card per row so they
// read at 400 px as well as on a desktop. Typed by the writer; never invented.
// The same rows as the training compensation calculator (CareerRow of
// engines/trainingRewards).

export const CATEGORIES = ['I', 'II', 'III', 'IV'];
const STATUSES = ['amateur', 'professional'];
const STATUS_LABEL = { amateur: 'Amateur', professional: 'Professional' };

export const blankRow = () => ({ club: '', association: '', from: '', to: '', status: 'professional', loan: false, category: '' });

export default function CareerRows({ rows, onChange }) {
  const set = (i, k) => (v) => onChange(rows.map((r, n) => (n === i ? { ...r, [k]: v } : r)));
  const remove = (i) => onChange(rows.filter((_, n) => n !== i));
  return (
    <div>
      {rows.length === 0 && <p className="form-hint" style={{ margin: '0 0 8px' }}>{t('No career rows yet. Add each club the player was registered with, from age 12.')}</p>}
      {rows.map((r, i) => (
        <div key={i} className="card card-body" style={{ padding: 10, marginBottom: 8 }}>
          <div className="form-grid-2">
            <Field label={t('Club')}>
              <input value={r.club} onChange={(e) => set(i, 'club')(e.target.value)} />
            </Field>
            <Field label={t('Association')}>
              <input value={r.association} onChange={(e) => set(i, 'association')(e.target.value.toUpperCase())} placeholder="ISR" dir="ltr" maxLength={3} />
            </Field>
            <Field label={t('From')}>
              <DateInput value={r.from} onChange={set(i, 'from')} />
            </Field>
            <Field label={t('Until')} hint={t('Empty while still there')}>
              <DateInput value={r.to} onChange={set(i, 'to')} />
            </Field>
          </div>
          <Field label={t('Status')}>
            <ChipGroup options={STATUSES} labels={STATUSES.map((s) => t(STATUS_LABEL[s]))} value={r.status} onChange={set(i, 'status')} required />
          </Field>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label={t('Training category')}>
              <ChipGroup options={CATEGORIES} labels={CATEGORIES} value={r.category} onChange={set(i, 'category')} />
            </Field>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, marginBottom: 14 }}>
              <input type="checkbox" checked={Boolean(r.loan)} onChange={(e) => set(i, 'loan')(e.target.checked)} /> {t('Loan')}
            </label>
            <span style={{ flex: 1 }} />
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginBottom: 14 }} onClick={() => remove(i)}>{t('Remove')}</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onChange([...rows, blankRow()])}>+ {t('Add a career row')}</button>
    </div>
  );
}
