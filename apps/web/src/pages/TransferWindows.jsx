// Transfer windows (route /fifa/windows): each association's registration
// periods with their sources and a countdown.
//
// SCAFFOLD (FIFA wave, plan 3.1): a placeholder until package B builds the
// screen. Nothing is read or saved here yet.
import React from 'react';
import { PageHeader, Empty } from 'components/ui/UI';
import { t } from 'lib/i18n';

export default function TransferWindows() {
  return (
    <div>
      <PageHeader title={t('Transfer windows')} />
      <Empty message={t('This screen is being built.')} />
    </div>
  );
}
