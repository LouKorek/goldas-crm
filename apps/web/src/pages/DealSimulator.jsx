// The deal simulator (route /fifa/simulator; package D of the FIFA wave): one
// or two scenarios of a deal, card by card: the window, training compensation
// and solidarity (package A's engines), the totals as plain arithmetic, the
// documents, regulation pointers and, for admins only, the commission
// (engines/dealSimulator, the same function Golda's deal_simulate runs).
// Nothing is saved. ?deal=<id> opens it prefilled from a deal.
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { simulateDeal, trainingCompensation, solidarityContribution, periodStatus, checklistFor, israelDate, mergeDealMoney } from '@goldas/domain';
import { listenCollection, PATHS } from 'lib/db';
import { listenPlayers } from 'data/players';
import { listenDeals } from 'data/deals';
import { useCan } from 'lib/roleContext';
import { useDealMoney } from 'lib/useDealMoney';
import { t } from 'lib/i18n';
import { PageHeader, ChipGroup, ExportMenu, toast } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import ScenarioForm from 'components/fifa/simulator/ScenarioForm';
import SimCards from 'components/fifa/simulator/SimCards';
import { useWindows } from 'components/fifa/simulator/useWindows';
import { blankScenario, scenarioFromDeal, toSimulationInput } from 'components/fifa/simulator/scenario';
import { simulationRows, notesOf } from 'components/fifa/simulator/labels';

const NAMES = ['A', 'B'];

export default function DealSimulator() {
  const money = useCan('money');
  const { associations } = useWindows();
  const [params] = useSearchParams();
  const dealId = params.get('deal') || '';
  const [players, setPlayers] = useState([]);
  const [clubs, setClubs] = useState([]);
  const [dealRows, setDeals] = useState(null);
  // An admin's prefill takes the deal's fee from deal_money; it waits for it to load.
  const moneyById = useDealMoney(money && !!dealId);
  const deals = useMemo(() => (dealRows && (!money || moneyById) ? mergeDealMoney(dealRows, moneyById) : null), [dealRows, moneyById, money]);
  const [scenarios, setScenarios] = useState([blankScenario()]);
  const [active, setActive] = useState(0);
  const [prefilled, setPrefilled] = useState(false);
  const today = israelDate(new Date());

  useEffect(() => {
    const u = [listenPlayers({}, setPlayers), listenCollection(PATHS.CLUBS, setClubs), ...(dealId ? [listenDeals({}, setDeals)] : [])];
    return () => u.forEach((f) => f());
  }, [dealId]);
  const deal = dealId && deals ? deals.find((d) => d.id === dealId) || null : null;
  // Prefill once from the deal, when its player and club have loaded.
  useEffect(() => {
    if (prefilled || !deal || !players.length) return;
    setScenarios([scenarioFromDeal(deal, { players, clubs, associations, today, money })]);
    setPrefilled(true);
  }, [deal, players, clubs, associations, prefilled, today, money]);

  const deps = useMemo(() => ({ trainingCompensation, solidarityContribution, periodStatus, checklistFor, associations }), [associations]);
  const runs = useMemo(() => scenarios.map((s) => {
    const input = toSimulationInput(s, { players, today, money });
    return { input, sim: simulateDeal(input, deps) };
  }), [scenarios, players, today, money, deps]);

  const setScenario = (i) => (next) => setScenarios((list) => list.map((s, n) => (n === i ? next : s)));
  const compare = () => { setScenarios((list) => [list[0], { ...list[0] }]); setActive(1); };
  const dropB = () => { setScenarios((list) => [list[0]]); setActive(0); };

  const rows = runs.flatMap((r, i) => simulationRows(r.sim, r.input).map((x) => ({ scenario: NAMES[i], ...x })));
  const copy = async () => {
    const text = [
      t('Deal simulator'),
      ...runs.flatMap((r, i) => [
        '',
        `${t('Scenario {name}', { name: NAMES[i] })}: ${[r.input.player.name, r.input.destination.club, r.input.destination.association].filter(Boolean).join(' · ')}`,
        ...simulationRows(r.sim, r.input).map((x) => `${x.part}: ${x.line}`),
      ]),
      '',
      ...notesOf(runs[0].sim),
    ].join('\n');
    try { await navigator.clipboard.writeText(text); toast.success(t('Copied')); } catch { toast.error(t('Could not copy.')); }
  };

  const title = deal ? `${t('Deal simulator')} · ${deal.playerName} ↔ ${deal.clubName}` : t('Deal simulator');
  return (
    <div>
      <PageHeader title={title} subtitle={t('An estimate of one deal, card by card. Nothing is saved.')}
        action={<div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" style={{ height: 36 }} onClick={copy}><Icon name="copy" size={12} /><span className="btn-text">{t('Copy')}</span></button>
          <ExportMenu filename="deal-simulation" title={title} subtitle={t('An estimate of one deal, card by card. Nothing is saved.')}
            columns={[{ key: 'scenario', label: t('Scenario'), width: 10 }, { key: 'part', label: t('Part'), width: 28 }, { key: 'line', label: t('Result'), width: 70 }]}
            rows={rows} />
        </div>}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
          <ChipGroup options={scenarios.map((_, i) => String(i))} labels={scenarios.map((_, i) => t('Scenario {name}', { name: NAMES[i] }))} value={String(active)} onChange={(v) => setActive(Number(v))} required />
          {scenarios.length === 1
            ? <button type="button" className="btn btn-ghost btn-sm" onClick={compare}>+ {t('Compare with a second scenario')}</button>
            : <button type="button" className="btn btn-ghost btn-sm" onClick={dropB}>{t('Remove scenario B')}</button>}
        </div>
      </PageHeader>

      <div style={{ maxWidth: 860 }}>
        <ScenarioForm key={active} s={scenarios[active]} onChange={setScenario(active)} players={players} associations={associations} money={money} />
      </div>

      <div className={runs.length > 1 ? 'view-grid-2' : ''} style={runs.length > 1 ? {} : { maxWidth: 860 }}>
        {runs.map((r, i) => (
          <div key={i} style={{ minWidth: 0 }}>
            {runs.length > 1 && <div className="form-section-title">{t('Scenario {name}', { name: NAMES[i] })}</div>}
            <SimCards sim={r.sim} input={r.input} dealId={deal ? deal.id : ''} />
          </div>
        ))}
      </div>
      <div className="form-hint" style={{ maxWidth: 860, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {notesOf(runs[0].sim).map((n) => <span key={n}>{n}</span>)}
      </div>
    </div>
  );
}
