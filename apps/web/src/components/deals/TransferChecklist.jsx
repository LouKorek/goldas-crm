import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { checklistFor, checklistProgress, checklistCountdown, dealChecklistInput, periodStatus, israelDate } from '@goldas/domain';
import { saveChecklistMove, tickChecklistItem } from 'data/deals';
import { t, listSep } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { ChipGroup, DateInput, Field, toast } from 'components/ui/UI';
import Countdown from 'components/fifa/simulator/Countdown';
import SourceLine from 'components/fifa/simulator/SourceLine';
import { useWindows } from 'components/fifa/simulator/useWindows';

// The international transfer checklist of a deal (FIFA wave, package D), in
// the deal dialog: the documents and steps the move needs, each with its
// source and status (engines/transferChecklist), the ticks saved on the deal
// (deal.transferChecklist, through data/deals.js), and the countdown to the
// new association's window closing (package B's periodStatus). Everyone reads;
// ticking and setting up the move are edits.

export const MOVE_TYPES = ['permanent', 'loan', 'free', 'first_professional'];
export const MOVE_LABEL = { permanent: 'Permanent transfer', loan: 'Loan', free: 'Free transfer', first_professional: 'First professional contract' };
export const PLAYER_STATUSES = ['professional', 'amateur', 'out_of_contract'];
export const PLAYER_STATUS_LABEL = { professional: 'Professional', amateur: 'Amateur', out_of_contract: 'Out of contract' };
const ASSUMED_LABEL = { moveType: 'Move type', international: 'International move', association: 'Association' };
const YES_NO = ['yes', 'no'];

/** The window category of a player (B's WindowCategory). */
export const windowCategoryOf = (player) => (player && player.gender === 'Women' ? 'women' : 'men');

/** periodStatus guarded: before package B's engine is in, or with no data, the countdown is unknown. */
export function safeStatus(associations, association, category, today) {
  if (!association || !associations.length) return null;
  try { return periodStatus(associations, { association, category, today }); } catch { return null; }
}

function MoveForm({ deal, move, associations, onDone }) {
  const saved = deal.transferChecklist || {};
  const [f, setF] = useState({
    moveType: move.moveType, playerStatus: move.playerStatus, association: move.association || '',
    expectedRegistration: saved.expectedRegistration || '', international: move.international ? 'yes' : 'no',
    withPayment: typeof saved.withPayment === 'boolean' ? (saved.withPayment ? 'yes' : 'no') : '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true);
    try {
      await saveChecklistMove(deal, {
        moveType: f.moveType, playerStatus: f.playerStatus, association: f.association.trim().toUpperCase(),
        expectedRegistration: f.expectedRegistration || '', international: f.international === 'yes',
        ...(f.withPayment ? { withPayment: f.withPayment === 'yes' } : {}),
      });
      toast.success(t('Saved.'));
      onDone();
    } catch (e) { toast.error(e.message || t('Save failed.')); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 10, marginTop: 10 }}>
      <Field label={t('Move type')}>
        <ChipGroup options={MOVE_TYPES} labels={MOVE_TYPES.map((m) => t(MOVE_LABEL[m]))} value={f.moveType} onChange={set('moveType')} required />
      </Field>
      <Field label={t('International move')}>
        <ChipGroup options={YES_NO} labels={[t('Yes'), t('No')]} value={f.international} onChange={set('international')} required />
      </Field>
      <div className="form-grid-2">
        <Field label={t('Association')} hint={t('FIFA code of the new club\'s association, for example ISR')}>
          <input list="checklist-assocs" value={f.association} onChange={(e) => set('association')(e.target.value)} placeholder="ISR" dir="ltr" />
          <datalist id="checklist-assocs">{associations.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</datalist>
        </Field>
        <Field label={t('Expected registration')}>
          <DateInput value={f.expectedRegistration} onChange={set('expectedRegistration')} />
        </Field>
      </div>
      <Field label={t('Player status before the move')}>
        <ChipGroup options={PLAYER_STATUSES} labels={PLAYER_STATUSES.map((s) => t(PLAYER_STATUS_LABEL[s]))} value={f.playerStatus} onChange={set('playerStatus')} required />
      </Field>
      <Field label={t('Against payment')} hint={t('Empty: a permanent transfer counts as against payment, the others not.')}>
        <ChipGroup options={YES_NO} labels={[t('Yes'), t('No')]} value={f.withPayment} onChange={set('withPayment')} />
      </Field>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>{t('Cancel')}</button>
        <button className="btn btn-primary btn-sm" onClick={save} disabled={busy}>{busy ? t('Saving…') : t('Save')}</button>
      </div>
    </div>
  );
}

export default function TransferChecklist({ deal, player, club, canEdit }) {
  const { associations } = useWindows();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busyId, setBusyId] = useState('');
  const today = israelDate(new Date());
  const saved = deal.transferChecklist || null;

  const view = useMemo(() => {
    const move = dealChecklistInput({ saved, dob: player && player.dob, playerCountry: player && player.leagueCountry, clubCountry: club && club.country, associations, today });
    const items = checklistFor(move.input);
    const progress = checklistProgress(items, saved);
    const status = safeStatus(associations, move.association, windowCategoryOf(player), today);
    const countdown = checklistCountdown(status, today, move.input.expectedRegistration);
    return { move, items, progress, countdown };
  }, [saved, player, club, associations, today]);

  const ticks = (saved && saved.items) || {};
  const editable = canEdit && !deal.closedAt;
  const tick = async (id, done) => {
    setBusyId(id);
    try { await tickChecklistItem(deal, id, done); } catch (e) { toast.error(e.message || t('Save failed.')); }
    finally { setBusyId(''); }
  };
  const { move, items, progress, countdown } = view;

  return (
    <div className="card card-body" style={{ padding: 12, marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div className="section-label" style={{ flex: 1, margin: 0, minWidth: 160 }}>{t('Transfer documents')}</div>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--gold)' }}>{t('{done} of {total} done', { done: progress.done, total: progress.total })}</span>
        <Link to={`/fifa/simulator?deal=${deal.id}`} className="btn btn-secondary btn-sm" style={{ textDecoration: 'none' }}>{t('Simulate')}</Link>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen((v) => !v)}>{open ? t('Hide') : t('Show')}</button>
      </div>
      <div style={{ marginTop: 8 }}>
        <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginBottom: 4 }}>
          {[t(MOVE_LABEL[move.input.moveType]), move.input.international ? t('International move') : t('Inside one association'), move.association || t('Association unknown'),
            move.input.expectedRegistration ? `${t('Expected registration')} ${fmtDate(move.input.expectedRegistration)}` : '', move.input.minor ? t('Under 18') : ''].filter(Boolean).join(' · ')}
        </div>
        {move.input.international && <Countdown cd={countdown} expected={Boolean(move.input.expectedRegistration)} />}
      </div>
      {open && (
        <>
          {move.assumed.length > 0 && (
            <div className="form-hint" style={{ marginTop: 8 }}>
              {t('Not saved on the deal, taken by default: {list}', { list: move.assumed.map((a) => t(ASSUMED_LABEL[a])).join(listSep()) })}
            </div>
          )}
          {editable && !editing && <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => setEditing(true)}>{saved ? t('Edit the move') : t('Set up the move')}</button>}
          {editing && <MoveForm deal={deal} move={{ ...move.input, association: move.association }} associations={associations} onDone={() => setEditing(false)} />}
          <div style={{ marginTop: 8 }}>
            {items.map((i) => {
              const tk = ticks[i.id] || {};
              return (
                <label key={i.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', borderTop: '1px solid var(--rule)', fontSize: 12.5, cursor: editable ? 'pointer' : 'default' }}>
                  <input type="checkbox" checked={Boolean(tk.done)} disabled={!editable || busyId === i.id} onChange={(e) => tick(i.id, e.target.checked)} style={{ marginTop: 2, flex: '0 0 auto' }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ textDecoration: tk.done ? 'line-through' : 'none', color: tk.done ? 'var(--text-3)' : 'var(--text)' }}>{t(i.label)}</span>
                    {i.note && <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-2)' }}>{t(i.note)}</span>}
                    <span style={{ display: 'block', marginTop: 3 }}><SourceLine source={i.source} compact /></span>
                    {tk.done && tk.at && <span style={{ display: 'block', fontSize: 10.5, color: 'var(--text-3)', marginTop: 2 }}>{String(tk.by || '').split('@')[0]} · {fmtDate(tk.at.slice(0, 10))}</span>}
                  </span>
                </label>
              );
            })}
          </div>
          <div className="form-hint" style={{ marginTop: 6 }}>{t('A pointer to the rules, not a legal determination.')}</div>
        </>
      )}
    </div>
  );
}
