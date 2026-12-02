// The transfer for the solidarity contribution (Annexe 5): the two countries,
// the registration date, the compensation (agreed, or received with the 5%
// withheld) and its instalments.
import React from 'react';
import { Field, DateInput, NumberInput } from 'components/ui/UI';
import { t } from 'lib/i18n';
import AssociationSelect from './AssociationSelect';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'ILS', 'CHF'];

export default function TransferForm({ transfer, onChange }) {
  const set = (patch) => onChange({ ...transfer, ...patch });
  const setInst = (i, patch) => set({ instalments: transfer.instalments.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <div>
      <div className="form-grid-3">
        <Field label={t('Country of the club he leaves')} hint={t('Empty: the country of the last club in the career.')}>
          <AssociationSelect value={transfer.fromAssociation} onChange={(v) => set({ fromAssociation: v })} />
        </Field>
        <Field label={t('Country of the new club')}><AssociationSelect value={transfer.toAssociation} onChange={(v) => set({ toAssociation: v })} /></Field>
        <Field label={t('Registration date with the new club')}><DateInput value={transfer.date} onChange={(v) => set({ date: v })} /></Field>
      </div>
      <div className="form-grid-3">
        <Field label={t('The amount entered is')}>
          <select value={transfer.mode} onChange={(e) => set({ mode: e.target.value })}>
            <option value="agreed">{t('The agreed transfer compensation')}</option>
            <option value="received">{t('What the former club received (5% withheld)')}</option>
          </select>
        </Field>
        <Field label={t('Amount')}><NumberInput value={transfer.amount} onChange={(v) => set({ amount: v })} /></Field>
        <Field label={t('Currency')}>
          <select value={transfer.currency} onChange={(e) => set({ currency: e.target.value })}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      </div>
      <div className="section-label" style={{ marginBottom: 8 }}>{t('Instalments')}</div>
      <div className="form-hint" style={{ marginTop: 0, marginBottom: 10 }}>{t('Optional. Each instalment is split by the same shares, due 30 days after it is paid.')}</div>
      {transfer.instalments.map((x, i) => (
        <div key={x.id} className="form-grid-3" style={{ alignItems: 'end' }}>
          <Field label={t('Instalment {n}', { n: i + 1 })}><NumberInput value={x.amount} onChange={(v) => setInst(i, { amount: v })} /></Field>
          <Field label={t('Paid on')}><DateInput value={x.paidOn} onChange={(v) => setInst(i, { paidOn: v })} /></Field>
          <div className="form-field">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ instalments: transfer.instalments.filter((_, j) => j !== i) })}>{t('Remove')}</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn btn-secondary" onClick={() => set({ instalments: [...transfer.instalments, { id: `i${Date.now()}`, amount: '', paidOn: '' }] })}>{t('Add an instalment')}</button>
    </div>
  );
}
