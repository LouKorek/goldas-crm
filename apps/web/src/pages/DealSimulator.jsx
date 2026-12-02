// The deal simulator (route /fifa/simulator): window, training compensation,
// solidarity, documents and, for admins, the commission.
//
// SCAFFOLD (FIFA wave, plan 3.1): a placeholder until package D builds the
// screen. Nothing is read or saved here yet.
import React from 'react';
import { PageHeader, Empty } from 'components/ui/UI';
import { t } from 'lib/i18n';

export default function DealSimulator() {
  return (
    <div>
      <PageHeader title={t('Deal simulator')} />
      <Empty message={t('This screen is being built.')} />
    </div>
  );
}
