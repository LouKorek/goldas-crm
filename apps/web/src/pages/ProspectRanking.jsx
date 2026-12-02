import React from 'react';
import { PageHeader, Empty } from 'components/ui/UI';
import { t } from 'lib/i18n';

// Scouting → Prospect ranking, /scouting/ranking (wave 5, idea 9, package C).
// The pipeline players (tracking, in process) ranked in the browser by the
// same engine Golda uses (@goldas/domain rankProspects): a plain weighted sum
// of stored fields, each row with its coverage and "why this score". An admin
// moves the weights (settings/prospectRank, data/prospectRank.js).
//
// The scaffold's stub: the page header and the standard empty state until
// package C lands.
export default function ProspectRanking() {
  return (
    <div className="table-page">
      <PageHeader title={t('Prospect ranking')} />
      <Empty />
    </div>
  );
}
