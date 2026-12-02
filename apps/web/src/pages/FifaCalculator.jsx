// Training compensation and solidarity calculator (route /fifa/calculator):
// RSTP Annexes 4 and 5, an estimate with every rule cited.
//
// SCAFFOLD (FIFA wave, plan 3.1): a placeholder until package A builds the
// screen. Nothing is read or saved here yet.
import React from 'react';
import { PageHeader, Empty } from 'components/ui/UI';
import { t } from 'lib/i18n';

export default function FifaCalculator() {
  return (
    <div>
      <PageHeader title={t('Training compensation and solidarity')} />
      <Empty message={t('This screen is being built.')} />
    </div>
  );
}
