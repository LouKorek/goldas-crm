// Training compensation and solidarity calculator (route /fifa/calculator):
// RSTP art. 20 with Annexe 4 and art. 21 with Annexe 5, an estimate with
// every rule cited. The numbers come from engines/trainingRewards.ts, the
// same functions Golda's tools call (lib/golda-training-rewards.js), so the
// screen and WhatsApp agree. Nothing is saved: the career is typed here (the
// CRM keeps no career history); a player from the CRM fills the date of birth
// and gender, a club from the CRM its country and, when set, its training
// category (clubs/{id}.trainingCategory). Readable by every role.
import React, { useEffect, useMemo, useState } from 'react';
import { trainingCompensation, solidarityContribution, rewardsText, formatMoney } from '@goldas/domain';
import { listenPlayers } from 'data/players';
import { listenCollection, PATHS } from 'lib/db';
import { fmtDate } from 'lib/constants';
import { t } from 'lib/i18n';
import { PageHeader, Field, DateInput, ExportMenu, toast } from 'components/ui/UI';
import CareerEditor from 'components/fifa/calculator/CareerEditor';
import MoveForm from 'components/fifa/calculator/MoveForm';
import TransferForm from 'components/fifa/calculator/TransferForm';
import { TcResultView, SolResultView } from 'components/fifa/calculator/Results';
import { emptyRow, careerForEngine, tr } from 'components/fifa/calculator/bits';

const EMPTY_MOVE = {
  type: 'first_professional', registrationDate: '', newClubId: '', newClubName: '', newAssociation: '', newCategory: '',
  formerCategory: '', eu: 'auto', contractOffer: 'unknown', trainingCompletedOn: '', terminated: false, reacquires: false, playerJustCause: false,
};
const EMPTY_TRANSFER = { fromAssociation: '', toAssociation: '', date: '', mode: 'agreed', amount: '', currency: 'EUR', instalments: [] };
const EU_OVERRIDE = { auto: null, yes: true, no: false };

const genderOf = (g) => (g === 'Women' ? 'female' : g === 'Men' ? 'male' : '');

export default function FifaCalculator() {
  const [tab, setTab] = useState('tc');
  const [players, setPlayers] = useState([]);
  const [clubs, setClubs] = useState([]);
  const [playerId, setPlayerId] = useState('');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState('male');
  const [career, setCareer] = useState(() => [emptyRow()]);
  const [move, setMove] = useState(EMPTY_MOVE);
  const [transfer, setTransfer] = useState(EMPTY_TRANSFER);

  useEffect(() => listenPlayers({}, setPlayers), []);
  useEffect(() => listenCollection(PATHS.CLUBS, (rows) => setClubs(rows.filter((c) => !c.deletedAt).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))))), []);

  const pickPlayer = (id) => {
    setPlayerId(id);
    const p = players.find((x) => x.id === id);
    if (!p) return;
    if (p.dob) setDob(p.dob);
    if (genderOf(p.gender)) setGender(genderOf(p.gender));
  };

  const rows = useMemo(() => careerForEngine(career), [career]);
  const ready = dob && rows.length > 0;
  const tcReady = ready && move.registrationDate && move.newAssociation;
  const solReady = ready && transfer.date && transfer.toAssociation && transfer.amount !== '';

  const tc = useMemo(() => (tcReady ? trainingCompensation({
    dateOfBirth: dob, gender, career: rows,
    move: {
      type: move.type, registrationDate: move.registrationDate,
      newClub: { name: move.newClubName, association: move.newAssociation, category: move.newCategory || null },
      formerClubCategory: move.formerCategory || null, terminatedWithoutJustCause: move.terminated, reacquiresAmateur: move.reacquires,
      contractOffer: move.contractOffer, trainingCompletedOn: move.trainingCompletedOn || undefined, playerTerminatedWithJustCause: move.playerJustCause,
    },
    euEea: EU_OVERRIDE[move.eu],
  }) : null), [tcReady, dob, gender, rows, move]);

  const sol = useMemo(() => {
    if (!solReady) return null;
    const last = [...rows].filter((r) => r.from && r.from < transfer.date).sort((a, b) => a.from.localeCompare(b.from)).pop();
    const instalments = transfer.instalments.filter((i) => i.amount !== '').map((i) => ({ amount: Number(i.amount), ...(i.paidOn ? { paidOn: i.paidOn } : {}) }));
    return solidarityContribution({
      dateOfBirth: dob, gender, career: rows,
      transfer: { fromAssociation: transfer.fromAssociation || (last && last.association) || '', toAssociation: transfer.toAssociation, date: transfer.date },
      compensation: { mode: transfer.mode, amount: Number(transfer.amount), currency: transfer.currency, ...(instalments.length ? { instalments } : {}) },
    });
  }, [solReady, dob, gender, rows, transfer]);

  const result = tab === 'tc' ? tc : sol;
  const player = players.find((p) => p.id === playerId);
  const title = tab === 'tc' ? t('Training compensation') : t('Solidarity contribution');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rewardsText(tab, result, { t: tr, date: fmtDate }));
      toast.success(t('Copied.'));
    } catch {
      toast.error(t('Could not copy.'));
    }
  };

  // The export: one row per club (each category when the new club's category is not known).
  const exportRows = !result || result.errors.length ? [] : tab === 'tc'
    ? (result.byCategory ? result.byCategory.map((b) => ({ ...b.result, label: t('Category {c}', { c: b.category }) })) : [result])
      .flatMap((r) => r.lines.map((l) => ({
        club: `${l.club} (${l.association})${r.label ? ` · ${r.label}` : ''}`,
        years: l.years.map((y) => `${y.year}: ${y.days}/${y.daysIn}`).join(', '),
        amount: l.nationalRules ? t('National rules, not computed') : formatMoney(l.amount, r.currency || ''),
      })))
    : result.lines.map((l) => ({ club: `${l.club} (${l.association})`, years: `${Math.round(l.share * 10000) / 100}%`, amount: l.entitled ? formatMoney(l.amount, result.currency || '') : t('Not counted') }));
  const exportColumns = [
    { key: 'club', label: t('Club') },
    { key: 'years', label: tab === 'tc' ? t('Years') : t('Share of the 5%') },
    { key: 'amount', label: t('Amount') },
  ];

  const actions = result && !result.errors.length ? (
    <>
      <button type="button" className="btn btn-secondary" onClick={copy}>{t('Copy as text')}</button>
      <ExportMenu filename={tab === 'tc' ? 'training-compensation' : 'solidarity'} title={title}
        subtitle={[player && player.name, t('Estimate only. Not a legal determination.')].filter(Boolean).join(' · ')}
        columns={exportColumns} rows={exportRows} />
    </>
  ) : null;

  return (
    <div>
      <PageHeader title={t('Training compensation and solidarity')} action={actions}
        tabs={[
          { label: t('Training compensation'), path: '/fifa/calculator', on: tab === 'tc', onClick: () => setTab('tc') },
          { label: t('Solidarity contribution'), path: '/fifa/calculator', on: tab === 'sol', onClick: () => setTab('sol') },
        ]} />

      <div className="card card-body" style={{ padding: 14, marginBottom: 18, borderInlineStart: '2px solid var(--gold-dk)' }}>
        <strong>{t('Estimate only. Not a legal determination.')}</strong>
      </div>

      <div className="card card-body" style={{ marginBottom: 18 }}>
        <div className="form-section-title">{t('The player')}</div>
        <div className="form-grid-3">
          <Field label={t('Player from the CRM')}>
            <select value={playerId} onChange={(e) => pickPlayer(e.target.value)}>
              <option value="">{t('Type the facts below')}</option>
              {players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={t('Date of birth')} required><DateInput value={dob} onChange={setDob} /></Field>
          <Field label={t('Gender')}>
            <select value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="male">{t('Men')}</option>
              <option value="female">{t('Women')}</option>
            </select>
          </Field>
        </div>
        <div className="form-section-title" style={{ marginTop: 6 }}>{t('Career')}</div>
        <CareerEditor rows={career} onChange={setCareer} />
      </div>

      <div className="card card-body" style={{ marginBottom: 18 }}>
        <div className="form-section-title">{tab === 'tc' ? t('The move') : t('The transfer')}</div>
        {tab === 'tc' ? <MoveForm move={move} onChange={setMove} clubs={clubs} /> : <TransferForm transfer={transfer} onChange={setTransfer} />}
      </div>

      <div className="form-section-title">{t('Result')}</div>
      {!result && <div className="form-hint" style={{ marginBottom: 18 }}>{t('Enter the facts above to see the result.')}</div>}
      {result && tab === 'tc' && <TcResultView r={result} />}
      {result && tab === 'sol' && <SolResultView r={result} />}
    </div>
  );
}
