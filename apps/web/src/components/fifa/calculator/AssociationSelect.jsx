// A select of the 211 FIFA associations, by the CRM's country names.
import React from 'react';
import { t } from 'lib/i18n';
import { ASSOCIATION_OPTIONS } from './bits';

export default function AssociationSelect({ value, onChange }) {
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('Choose a country')}</option>
      {ASSOCIATION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
