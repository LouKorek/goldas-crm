// The FIFA library (route /fifa/library): regulations and circulars by
// edition, and what changed.
//
// SCAFFOLD (FIFA wave, plan 3.1): a placeholder until package C builds the
// screen. Nothing is read or saved here yet.
import React from 'react';
import { PageHeader, Empty } from 'components/ui/UI';
import { t } from 'lib/i18n';

export default function FifaLibrary() {
  return (
    <div>
      <PageHeader title={t('FIFA library')} />
      <Empty message={t('This screen is being built.')} />
    </div>
  );
}
