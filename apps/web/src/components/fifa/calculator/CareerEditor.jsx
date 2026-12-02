// The player's career for the calculator: one card per registration (club,
// country, from, to, amateur or professional, loan, category). The same rows
// serve both tabs. The CRM keeps no career history, so it is typed here.
import React from 'react';
import { Field, DateInput } from 'components/ui/UI';
import { t } from 'lib/i18n';
import AssociationSelect from './AssociationSelect';
import { emptyRow, categoriesOf } from './bits';

export default function CareerEditor({ rows, onChange }) {
  const set = (id, patch) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const remove = (id) => onChange(rows.filter((r) => r.id !== id));
  return (
    <div>
      <div className="form-hint" style={{ marginTop: 0, marginBottom: 12 }}>
        {t('Every club from the calendar year of the 12th birthday, in date order, as in the player passport. A loan goes under the club he was loaned to.')}
      </div>
      {rows.map((r, i) => (
        <div key={r.id} className="card card-body" style={{ padding: 14, marginBottom: 12 }}>
          <div className="section-label" style={{ marginBottom: 8, justifyContent: 'space-between' }}>
            <span>{t('Club {n}', { n: i + 1 })}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(r.id)}>{t('Remove')}</button>
          </div>
          <div className="form-grid-2">
            <Field label={t('Club')}><input value={r.club} onChange={(e) => set(r.id, { club: e.target.value })} /></Field>
            <Field label={t('Country')}><AssociationSelect value={r.association} onChange={(v) => set(r.id, { association: v })} /></Field>
          </div>
          <div className="form-grid-2">
            <Field label={t('From')}><DateInput value={r.from} onChange={(v) => set(r.id, { from: v })} /></Field>
            <Field label={t('To')}><DateInput value={r.to} onChange={(v) => set(r.id, { to: v })} /></Field>
          </div>
          <div className="form-grid-3">
            <Field label={t('Status')}>
              <select value={r.status} onChange={(e) => set(r.id, { status: e.target.value })}>
                <option value="amateur">{t('Amateur')}</option>
                <option value="professional">{t('Professional')}</option>
              </select>
            </Field>
            <Field label={t('Training category')}>
              <select value={r.category} onChange={(e) => set(r.id, { category: e.target.value })}>
                <option value="">{t('Unknown')}</option>
                {categoriesOf(r.association).map((c) => <option key={c} value={c}>{t('Category {c}', { c })}</option>)}
              </select>
            </Field>
            <Field label={t('Loan')}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 38 }}>
                <input type="checkbox" checked={!!r.loan} onChange={(e) => set(r.id, { loan: e.target.checked })} />
                <span>{t('On loan')}</span>
              </label>
            </Field>
          </div>
        </div>
      ))}
      <button type="button" className="btn btn-secondary" onClick={() => onChange([...rows, emptyRow()])}>{t('Add a club')}</button>
    </div>
  );
}
