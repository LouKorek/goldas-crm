import React, { useMemo, useState } from 'react';
import { CURRENCIES, SALARY_PERIODS, playerName } from '@goldas/domain';
import { t, tv } from 'lib/i18n';
import { ChipGroup, DateInput, Field } from 'components/ui/UI';
import CareerRows, { CATEGORIES } from './CareerRows';
import { MOVE_TYPES, MOVE_LABEL, PLAYER_STATUSES, PLAYER_STATUS_LABEL } from 'components/deals/TransferChecklist';

// The inputs of one scenario. The player comes from the CRM or is typed; the
// rest is the writer's. The commission fields are shown only to those who may
// see money (useCan('money')).

const PERIOD_LABEL = { month: 'a month', year: 'a year', season: 'a season' };
const GENDERS = ['Men', 'Women'];

function PlayerPick({ s, set, players }) {
  const [q, setQ] = useState('');
  const chosen = players.find((p) => p.id === s.playerId) || null;
  const list = useMemo(() => players.filter((p) => !p.deletedAt && playerName(p).toLowerCase().includes(q.toLowerCase())).slice(0, 10), [players, q]);
  if (chosen) {
    return (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>{playerName(chosen)}</strong>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ playerId: '', playerName: '' })}>{t('Change')}</button>
      </div>
    );
  }
  return (
    <>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search player…')} />
      {q && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6, maxHeight: 180, overflow: 'auto' }}>
          {list.map((p) => (
            <button key={p.id} type="button" className="btn btn-ghost btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => { set({ playerId: p.id, playerName: playerName(p) }); setQ(''); }}>
              {playerName(p)} <span style={{ color: 'var(--text-3)', fontSize: 11 }}>· {tv(p.primaryPosition)} · {p.currentClub || ''}</span>
            </button>
          ))}
        </div>
      )}
      <div className="form-hint" style={{ marginTop: 6 }}>{t('Or type a player who is not in the CRM:')}</div>
      <div className="form-grid-2" style={{ marginTop: 6 }}>
        <input value={s.playerName} onChange={(e) => set({ playerName: e.target.value })} placeholder={t('Player Name')} />
        <DateInput value={s.dob} onChange={(v) => set({ dob: v })} />
      </div>
      <div style={{ marginTop: 8 }}>
        <ChipGroup options={GENDERS} labels={[t('Men'), t('Women')]} value={s.gender} onChange={(v) => set({ gender: v })} required />
      </div>
    </>
  );
}

function Instalments({ rows, onChange }) {
  const set = (i, k) => (v) => onChange(rows.map((r, n) => (n === i ? { ...r, [k]: v } : r)));
  return (
    <div>
      {rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
          <input inputMode="decimal" value={r.amount} onChange={(e) => set(i, 'amount')(e.target.value)} placeholder={t('Amount')} style={{ flex: '1 1 120px' }} />
          <div style={{ flex: '1 1 140px' }}><DateInput value={r.dueOn} onChange={set(i, 'dueOn')} /></div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(rows.filter((_, n) => n !== i))}>{t('Remove')}</button>
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...rows, { amount: '', dueOn: '' }])}>+ {t('Add an instalment')}</button>
    </div>
  );
}

export default function ScenarioForm({ s, onChange, players, associations, money }) {
  const set = (patch) => onChange({ ...s, ...patch });
  const field = (k) => (v) => set({ [k]: v });
  const text = (k) => (e) => set({ [k]: e.target.value });
  return (
    <div className="card card-body" style={{ padding: 12, marginBottom: 14 }}>
      <div className="form-section-title">{t('The player')}</div>
      <Field label={t('Player')}><PlayerPick s={s} set={set} players={players} /></Field>

      <div className="form-section-title">{t('The move')}</div>
      <div className="form-grid-2">
        <Field label={t('New club')}>
          <input value={s.club} onChange={text('club')} placeholder={t('Club name')} />
        </Field>
        <Field label={t('Association')} hint={t('FIFA code of the new club\'s association, for example ISR')}>
          <input list="sim-assocs" value={s.association} onChange={(e) => set({ association: e.target.value.toUpperCase() })} placeholder="ISR" dir="ltr" />
          <datalist id="sim-assocs">{associations.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</datalist>
        </Field>
      </div>
      <Field label={t('Training category of the new club')} hint={t('Empty for an Israeli club whose category is unknown: both III and IV are shown.')}>
        <ChipGroup options={CATEGORIES} labels={CATEGORIES} value={s.category} onChange={field('category')} />
      </Field>
      <Field label={t('Move type')}>
        <ChipGroup options={MOVE_TYPES} labels={MOVE_TYPES.map((m) => t(MOVE_LABEL[m]))} value={s.moveType} onChange={field('moveType')} required />
      </Field>
      <Field label={t('Player status before the move')}>
        <ChipGroup options={PLAYER_STATUSES} labels={PLAYER_STATUSES.map((x) => t(PLAYER_STATUS_LABEL[x]))} value={s.playerStatus} onChange={field('playerStatus')} required />
      </Field>
      <div className="form-grid-2">
        <Field label={t('Expected registration')}>
          <DateInput value={s.expectedRegistration} onChange={field('expectedRegistration')} />
        </Field>
        <Field label={t('Former association')} hint={t('Empty: the last career row\'s')}>
          <input value={s.formerAssociation} onChange={(e) => set({ formerAssociation: e.target.value.toUpperCase() })} placeholder="GER" dir="ltr" maxLength={3} />
        </Field>
      </div>

      <div className="form-section-title">{t('Fee and contract')}</div>
      <div className="form-grid-2">
        <Field label={t('Transfer fee')}>
          <input inputMode="decimal" value={s.fee} onChange={text('fee')} placeholder="1,000,000" dir="ltr" />
        </Field>
        <Field label={t('Currency')}>
          <ChipGroup options={[...CURRENCIES]} labels={[...CURRENCIES]} value={s.currency} onChange={field('currency')} required />
        </Field>
      </div>
      <Field label={t('Instalments of the fee')} hint={t('Empty: paid at once')}>
        <Instalments rows={s.instalments} onChange={field('instalments')} />
      </Field>
      <div className="form-grid-2">
        <Field label={t('Salary')}>
          <input inputMode="decimal" value={s.salary} onChange={text('salary')} dir="ltr" />
        </Field>
        <Field label={t('Length in months')}>
          <input inputMode="numeric" value={s.contractMonths} onChange={text('contractMonths')} dir="ltr" />
        </Field>
      </div>
      <Field label={t('Salary period')}>
        <ChipGroup options={[...SALARY_PERIODS]} labels={SALARY_PERIODS.map((p) => t(PERIOD_LABEL[p]))} value={s.salaryPeriod} onChange={field('salaryPeriod')} required />
      </Field>
      {money && (
        <div className="form-grid-3">
          <Field label={t('Commission %')}>
            <input inputMode="decimal" value={s.commissionPercent} onChange={text('commissionPercent')} dir="ltr" />
          </Field>
          <Field label={t('Payments')}>
            <input inputMode="numeric" value={s.commissionCount} onChange={text('commissionCount')} dir="ltr" />
          </Field>
          <Field label={t('Every how many months')}>
            <input inputMode="numeric" value={s.commissionEveryMonths} onChange={text('commissionEveryMonths')} dir="ltr" />
          </Field>
        </div>
      )}

      <div className="form-section-title">{t('Career')}</div>
      <CareerRows rows={s.career} onChange={field('career')} />
    </div>
  );
}
