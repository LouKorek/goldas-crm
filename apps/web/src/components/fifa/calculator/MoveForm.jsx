// The move for training compensation (Annexe 4): first professional
// registration or international transfer, the new club (from the CRM or
// typed) with its association and category, and the questions that change
// the result: termination, amateur status, the EU/EEA contract offer.
import React from 'react';
import { associationOfCountry } from '@goldas/domain';
import { Field, DateInput } from 'components/ui/UI';
import { t } from 'lib/i18n';
import AssociationSelect from './AssociationSelect';
import { categoriesOf, CATEGORIES } from './bits';

const Check = ({ checked, onChange, label }) => (
  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12, lineHeight: 1.4 }}>
    <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} />
    <span>{label}</span>
  </label>
);

export default function MoveForm({ move, onChange, clubs }) {
  const set = (patch) => onChange({ ...move, ...patch });
  const pickClub = (id) => {
    const club = clubs.find((c) => c.id === id);
    if (!club) { set({ newClubId: '' }); return; }
    set({
      newClubId: id, newClubName: club.name || '',
      newAssociation: associationOfCountry(club.country) || move.newAssociation,
      newCategory: club.trainingCategory || '',
    });
  };
  return (
    <div>
      <div className="form-grid-2">
        <Field label={t('The move')}>
          <select value={move.type} onChange={(e) => set({ type: e.target.value })}>
            <option value="first_professional">{t('First registration as a professional')}</option>
            <option value="international_transfer">{t('Transfer of a professional to another country')}</option>
          </select>
        </Field>
        <Field label={t('Registration date with the new club')}><DateInput value={move.registrationDate} onChange={(v) => set({ registrationDate: v })} /></Field>
      </div>
      <div className="form-grid-2">
        <Field label={t('New club from the CRM')}>
          <select value={move.newClubId} onChange={(e) => pickClub(e.target.value)}>
            <option value="">{t('Type it below')}</option>
            {clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t('New club')}><input value={move.newClubName} onChange={(e) => set({ newClubName: e.target.value, newClubId: '' })} /></Field>
      </div>
      <div className="form-grid-2">
        <Field label={t('Country of the new club')}><AssociationSelect value={move.newAssociation} onChange={(v) => set({ newAssociation: v, newCategory: '' })} /></Field>
        <Field label={t('Training category of the new club')}>
          <select value={move.newCategory} onChange={(e) => set({ newCategory: e.target.value })}>
            <option value="">{t('Unknown')}</option>
            {categoriesOf(move.newAssociation).map((c) => <option key={c} value={c}>{t('Category {c}', { c })}</option>)}
          </select>
        </Field>
      </div>
      <div className="form-grid-2">
        <Field label={t('Training category of the former club')}>
          <select value={move.formerCategory} onChange={(e) => set({ formerCategory: e.target.value })}>
            <option value="">{t('As in the career')}</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{t('Category {c}', { c })}</option>)}
          </select>
        </Field>
        <Field label={t('EU/EEA rule (Annexe 4 art. 6)')}>
          <select value={move.eu} onChange={(e) => set({ eu: e.target.value })}>
            <option value="auto">{t('By the two countries')}</option>
            <option value="yes">{t('Apply it')}</option>
            <option value="no">{t('Do not apply it')}</option>
          </select>
        </Field>
      </div>
      <div className="form-grid-2">
        <Field label={t('Former club\'s contract offer (EU/EEA)')} hint={t('In writing, at least 60 days before the contract expired.')}>
          <select value={move.contractOffer} onChange={(e) => set({ contractOffer: e.target.value })}>
            <option value="unknown">{t('Unknown')}</option>
            <option value="offered">{t('Offered')}</option>
            <option value="not_offered">{t('Not offered')}</option>
          </select>
        </Field>
        <Field label={t('Training completed on')} hint={t('Only if training ended before the year of the 21st birthday.')}>
          <DateInput value={move.trainingCompletedOn} onChange={(v) => set({ trainingCompletedOn: v })} />
        </Field>
      </div>
      <Check checked={move.terminated} onChange={(v) => set({ terminated: v })} label={t('The former club terminated the contract without just cause')} />
      <Check checked={move.reacquires} onChange={(v) => set({ reacquires: v })} label={t('The professional becomes an amateur again on this transfer')} />
      <Check checked={move.playerJustCause} onChange={(v) => set({ playerJustCause: v })} label={t('The player terminated the contract with just cause')} />
    </div>
  );
}
