// National-team eligibility (route /fifa/eligibility): the route and its
// conditions on the facts entered (RGAS arts 6 to 10).
//
// SCAFFOLD (FIFA wave, plan 3.1): a placeholder until package C builds the
// screen. Nothing is read or saved here yet.
import React from 'react';
import { PageHeader, Empty } from 'components/ui/UI';
import { t } from 'lib/i18n';

export default function Eligibility() {
  return (
    <div>
      <PageHeader title={t('National-team eligibility')} />
      <Empty message={t('This screen is being built.')} />
    </div>
  );
}
