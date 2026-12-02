import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PLAN_AREAS, GOAL_STATUSES, GOAL_PROGRESS, PLAN_LIMITS, PLAN_TEXT, cleanPlan, planSummary, israelDate, stageOfPlayer, playerName } from '@goldas/domain';
import { useRole } from 'lib/roleContext';
import { t, relDays, isolate } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { daysAway } from 'lib/alerts';
import { Field, DateInput, toast, useConfirm } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import { PlayerCard } from 'components/player/PlayerCard';
import { savePlan } from 'data/devPlan';
import { personName } from 'lib/db';

// The development plan on the player page (wave 5, idea 6, package A):
// goals by area with status, progress and target date, the last notes, and for
// an editor the small forms and "review with Golda". Represented players only.
// The plan lives on players/{id}.devPlan and is saved through data/devPlan.js
// (the engine Golda uses, so a rule the card breaks is refused the same way).
// A viewer reads the same card without a button. After a save, a cancel or a
// status change the focus goes back to the button that started it (or to "Add
// goal" when that one is gone), never to the page. A note shows its author's
// name, not the email.

const TONE = {
  green: { bg: 'var(--green-bg)', fg: 'var(--green-ok)' },
  amber: { bg: 'var(--amber-bg)', fg: 'var(--amber)' },
  brass: { bg: 'var(--brass-bg)', fg: 'var(--brass)' },
  red: { bg: 'var(--red-bg)', fg: 'var(--red)' },
  muted: { bg: 'var(--surface-3)', fg: 'var(--text-3)' },
  plain: { bg: 'var(--surface-3)', fg: 'var(--text-2)' },
};
const PLAN_STATUS = { active: ['Active', 'green'], paused: ['Paused', 'amber'], done: ['Completed', 'brass'] };
const AREA = { physical: 'Physical', technical: 'Technical', tactical: 'Tactical', mental: 'Mental', career: 'Career path' };
// A goal's status: green only while it goes well; achieved is brass like a finished project.
const GOAL = {
  open: ['Not started', 'plain'], on_track: ['On track', 'green'], at_risk: ['At risk', 'amber'],
  done: ['Achieved', 'brass'], dropped: ['Set aside', 'muted'],
};
// The bar's colour follows the goal's state.
const BAR = { at_risk: 'var(--amber)', done: 'var(--brass)', dropped: 'var(--border-2)' };
// Why the engine refused a draft (PlanError.code), as a sentence; anything else is a failed save.
const REFUSAL = {
  money: 'A plan keeps no amounts of money. Write it without the sum.',
  too_many_goals: 'A plan has at most 10 goals.',
  past_date: 'The target date has already passed.',
  bad_date: 'The date is not a real day.',
  too_long: 'The text is too long.',
  no_title: 'Write the goal.',
  no_text: 'Write the note.',
  not_represented: 'A development plan is for represented players only.',
};
const refusal = (e) => t(REFUSAL[e?.code] || 'Save failed.');
const NOTES_SHOWN = 3;
const STEP = 25;
const ORDER = { at_risk: 0, open: 1, on_track: 1, done: 2, dropped: 3 };

const Badge = ({ label, tone }) => {
  const c = TONE[tone] || TONE.plain;
  return <span className="badge" style={{ background: c.bg, color: c.fg, whiteSpace: 'nowrap' }}>{label}</span>;
};

/** Four steps of 25%: the share of the goal reached, in the goal's colour. */
function Progress({ value, status }) {
  const on = Math.round((Number(value) || 0) / STEP);
  const color = BAR[status] || 'var(--gold)';
  return (
    <span role="img" aria-label={t('Progress {n}%', { n: value })} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span style={{ display: 'inline-flex', gap: 3 }}>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} style={{ width: 16, height: 5, borderRadius: 2, background: i <= on ? color : 'var(--surface-3)', border: i <= on ? 'none' : '1px solid var(--border)' , boxSizing: 'border-box' }} />
        ))}
      </span>
      <span dir="ltr" style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-3)', minWidth: 30 }}>{value}%</span>
    </span>
  );
}

function GoalRow({ g, today, canEdit, onEdit, first, fk }) {
  const st = GOAL[g.status] || GOAL.open;
  const late = g.targetDate && g.targetDate < today && g.status !== 'done' && g.status !== 'dropped';
  const dim = g.status === 'dropped';
  return (
    <div style={{ padding: '9px 0', borderTop: first ? 'none' : '1px solid var(--rule)', opacity: dim ? 0.6 : 1 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)', overflowWrap: 'anywhere', textDecoration: dim ? 'line-through' : 'none' }}><bdi>{g.title}</bdi></span>
        <Badge label={t(st[0])} tone={st[1]} />
      </div>
      {g.measure && <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 2, overflowWrap: 'anywhere' }}><bdi>{g.measure}</bdi></div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 6, fontSize: 11.5, color: 'var(--text-3)' }}>
        <Progress value={g.progress} status={g.status} />
        {g.status === 'done' && g.doneAt
          ? <span>{t('Achieved on {date}', { date: fmtDate(g.doneAt) })}</span>
          : g.targetDate && (
            <span style={{ color: late ? 'var(--red)' : 'var(--text-3)', fontWeight: late ? 600 : 400 }}>
              {late ? t('Target date passed: {date}', { date: fmtDate(g.targetDate) }) : t('By {date}', { date: fmtDate(g.targetDate) })}
            </span>
          )}
        {canEdit && (
          <button type="button" className="tap-text" data-plan-focus={fk(`goal:${g.id}`)} onClick={() => onEdit(g)}
            style={{ marginInlineStart: 'auto', background: 'none', border: 0, padding: 0, font: 'inherit', fontSize: 11.5, color: 'var(--text-2)', textDecoration: 'underline', textUnderlineOffset: 2, cursor: 'pointer' }}>
            {t('Edit goal')}
          </button>
        )}
      </div>
    </div>
  );
}

/** The small form box under the goals: a border, a title, the fields, the buttons. */
function FormBox({ title, children, onCancel, onSave, saveLabel, busy, extra, error }) {
  const ref = useRef(null);
  // A refused save: back to the first field, so the person can fix the draft (it stays in the form).
  useEffect(() => { if (error) ref.current?.querySelector('input, select, textarea')?.focus(); }, [error]);
  return (
    <form ref={ref} onSubmit={(e) => { e.preventDefault(); onSave(); }}
      style={{ border: '1px solid var(--border)', background: 'var(--surface-1)', padding: '12px 12px 4px', marginTop: 10 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-1)', marginBottom: 10 }}>{title}</div>
      {children}
      {/* Why the last save was refused, beside the buttons; the draft stays in the form. */}
      {error && <div className="form-error" role="alert" style={{ marginBottom: 8 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{saveLabel || t('Save')}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onCancel}>{t('Cancel')}</button>
        {extra}
      </div>
    </form>
  );
}

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', columnGap: 12 };

function GoalForm({ goal, count, busy, error, onSave, onCancel, onRemove }) {
  const [f, setF] = useState(() => ({ area: goal?.area || 'technical', title: goal?.title || '', measure: goal?.measure || '', targetDate: goal?.targetDate || '', status: goal?.status || 'open', progress: goal?.progress ?? 0 }));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e && e.target ? e.target.value : e }));
  const save = () => onSave(goal
    ? { updateGoals: [{ id: goal.id, title: f.title, measure: f.measure, targetDate: f.targetDate, status: f.status, progress: Number(f.progress) }] }
    : { addGoals: [{ area: f.area, title: f.title, measure: f.measure, targetDate: f.targetDate }] });
  return (
    <FormBox title={goal ? t('Edit goal') : t('New goal')} busy={busy} error={error} onCancel={onCancel} onSave={save} saveLabel={t('Save goal')}
      extra={goal && <button type="button" className="btn btn-ghost btn-sm" style={{ marginInlineStart: 'auto', color: 'var(--red)' }} disabled={busy} onClick={() => onRemove(goal)}>{t('Remove goal')}</button>}>
      <div style={grid}>
        {!goal && (
          <Field label={t('Area')} required>
            <select value={f.area} onChange={set('area')}>{PLAN_AREAS.map((a) => <option key={a} value={a}>{t(AREA[a])}</option>)}</select>
          </Field>
        )}
        <Field label={t('The goal')} required>
          <input value={f.title} onChange={set('title')} maxLength={PLAN_TEXT.title} placeholder={t('For example: crosses with the left foot')} autoFocus />
        </Field>
        <Field label={t('How it is measured')}>
          <input value={f.measure} onChange={set('measure')} maxLength={PLAN_TEXT.measure} placeholder={t('For example: 8 full matches')} />
        </Field>
        <Field label={t('Target date')}>
          <DateInput value={f.targetDate} onChange={set('targetDate')} />
        </Field>
        {goal && (
          <Field label={t('Goal status')}>
            <select value={f.status} onChange={set('status')}>{GOAL_STATUSES.map((s) => <option key={s} value={s}>{t(GOAL[s][0])}</option>)}</select>
          </Field>
        )}
      </div>
      {goal && (
        <Field label={t('Progress')}>
          <div role="radiogroup" aria-label={t('Progress')} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {GOAL_PROGRESS.map((v) => (
              <button key={v} type="button" role="radio" aria-checked={Number(f.progress) === v} className="chip" dir="ltr"
                onClick={() => setF((x) => ({ ...x, progress: v }))}
                style={{ minWidth: 52, fontFamily: 'var(--font-mono)', fontSize: 11.5, ...(Number(f.progress) === v ? { background: 'var(--gold-dim)', borderColor: 'var(--gold)', color: 'var(--gold)' } : {}) }}>
                {v}%
              </button>
            ))}
          </div>
        </Field>
      )}
      {!goal && count >= PLAN_LIMITS.goals && <div className="form-error" style={{ marginBottom: 10 }}>{t('A plan has at most 10 goals.')}</div>}
    </FormBox>
  );
}

function NoteForm({ goals, review, busy, error, onSave, onCancel }) {
  const [text, setText] = useState('');
  const [goalId, setGoalId] = useState('');
  const live = goals.filter((g) => g.status !== 'dropped');
  const save = () => onSave(review
    ? { markReviewed: true, ...(text.trim() ? { note: { text } } : {}) }
    : { note: { text, ...(goalId ? { goalId } : {}) } });
  return (
    <FormBox title={review ? t('Mark the plan reviewed') : t('New note')} busy={busy} error={error} onCancel={onCancel} onSave={save}
      saveLabel={review ? t('Mark reviewed') : t('Save note')}>
      <Field label={review ? t('What came out of the review (optional)') : t('Note')} required={!review}
        hint={review ? t('The next review moves by the plan\'s rhythm.') : null}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={PLAN_TEXT.note} rows={3} style={{ minHeight: 72 }} autoFocus />
      </Field>
      {!review && live.length > 0 && (
        <Field label={t('About a goal (optional)')}>
          <select value={goalId} onChange={(e) => setGoalId(e.target.value)}>
            <option value="">{t('The whole plan')}</option>
            {live.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
          </select>
        </Field>
      )}
    </FormBox>
  );
}

/** The card; nothing for a candidate. */
export default function DevPlanCard({ player }) {
  const { canEdit } = useRole();
  const navigate = useNavigate();
  const { confirm, dialog } = useConfirm();
  const [form, setForm] = useState(null);     // { kind: 'goal' | 'note' | 'review', goal? }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');   // the refusal of the last save, shown in the open form
  const [backTo, setBackTo] = useState(null); // the focus key to return to when the form closes
  const [from, setFrom] = useState(null);     // the focus key of the button that opened the form
  const today = israelDate();
  const plan = useMemo(() => cleanPlan(player?.devPlan), [player?.devPlan]);
  const sum = useMemo(() => planSummary(plan, today), [plan, today]);
  const pid = player?.id;
  const fk = (k) => `${pid}:${k}`;
  useEffect(() => {
    if (form || busy || !backTo) return;
    const find = (k) => document.querySelector(`[data-plan-focus="${CSS.escape(fk(k))}"]`);
    const el = [backTo, 'add', 'start'].map(find).find((x) => x && !x.disabled);
    if (el) el.focus();
    setBackTo(null);
  }, [form, busy, backTo]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!player || stageOfPlayer(player) !== 'represented') return null;
  const name = playerName(player);

  const save = async (change, done, back) => {
    setBusy(true);
    setError('');
    try {
      await savePlan(player, change);
      setForm(null);
      setBackTo(back || from || 'add');
      toast.success(done || t('Plan saved.'));
    } catch (e) {
      setError(refusal(e));
      toast.error(refusal(e));
      // An action without a form (pause, resume, a removal) gives the focus back to its button.
      if (!form) setBackTo(back || 'add');
    }
    setBusy(false);
  };
  const openForm = (f, key) => {
    setError('');
    if (f) { setFrom(key || null); setForm(f); return; }
    setForm(null);
    setBackTo(from || 'add');
  };
  const onRemove = async (g) => {
    const ok = await confirm(t('Remove the goal "{title}" from the plan?', { title: isolate(g.title) }), { title: t('Remove goal'), confirmLabel: t('Remove') });
    // The removed goal's button is gone: "Add goal" takes the focus.
    if (ok) await save({ removeGoals: [g.id] }, undefined, 'add');
  };
  const askGolda = () => navigate('/golda', { state: { tab: 'chat', prefill: plan
    ? t("Let's review {name}'s development plan.", { name })
    : t('Build a development plan for {name}: ', { name }) } });

  const formEl = form && (form.kind === 'goal'
    ? <GoalForm key={form.goal?.id || 'new'} goal={form.goal} count={plan?.goals.length || 0} busy={busy} error={error} onSave={(c) => save(c)} onCancel={() => openForm(null)} onRemove={onRemove} />
    : <NoteForm goals={plan?.goals || []} review={form.kind === 'review'} busy={busy} error={error} onCancel={() => openForm(null)}
      onSave={(c) => save(c, c.markReviewed ? t('Reviewed. Next review {date}.', { date: fmtDate(nextAfterReview(plan, today)) }) : t('Note saved.'))} />);

  if (!plan) {
    return (
      <PlayerCard title={t('Development plan')}>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-2)' }}>{t('No development plan yet.')}</p>
        {canEdit && !form && (
          <>
            <p style={{ margin: '4px 0 10px', fontSize: 12, color: 'var(--text-3)' }}>{t('Goals with a measure and a target date, reviewed every {n} days.', { n: PLAN_LIMITS.defaultReviewDays })}</p>
            <button type="button" className="btn btn-secondary btn-sm" data-plan-focus={fk('start')} onClick={() => openForm({ kind: 'goal' }, 'start')}><Icon name="plus" size={11} /> {t('Start a plan')}</button>
          </>
        )}
        {formEl}
        {dialog}
      </PlayerCard>
    );
  }

  const ps = PLAN_STATUS[plan.status] || PLAN_STATUS.active;
  const lateDays = sum.daysToReview !== null && sum.daysToReview < 0 ? -sum.daysToReview : 0;
  const byArea = PLAN_AREAS.map((a) => [a, plan.goals.filter((g) => g.area === a)
    .sort((x, y) => (ORDER[x.status] ?? 1) - (ORDER[y.status] ?? 1) || (x.targetDate || '9').localeCompare(y.targetDate || '9'))]).filter(([, gs]) => gs.length);
  const notes = plan.notes.slice(0, NOTES_SHOWN);
  const goalTitle = (id) => plan.goals.find((g) => g.id === id)?.title;

  return (
    <PlayerCard title={t('Development plan')} action={<Badge label={t(ps[0])} tone={ps[1]} />}>
      {/* When the plan is looked at next, and whether that is now. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-2)', paddingBottom: 10, borderBottom: '1px solid var(--rule)' }}>
        {plan.status === 'active' && sum.reviewDue && <Badge label={t('Review due')} tone={lateDays > 14 ? 'red' : 'amber'} />}
        {plan.status === 'active' && plan.nextReview && (
          <span>{t('Next review {date}', { date: fmtDate(plan.nextReview) })}<span style={{ color: 'var(--text-3)' }}> · {relDays(daysAway(plan.nextReview))}</span></span>
        )}
        <span style={{ color: 'var(--text-3)' }}>{t('Every {n} days', { n: plan.reviewEveryDays })}</span>
        {plan.lastReviewAt && <span style={{ color: 'var(--text-3)' }}>{t('Last review {date}', { date: fmtDate(plan.lastReviewAt) })}</span>}
        {sum.goals > 0 && (
          <span style={{ marginInlineStart: 'auto', color: 'var(--text-2)', fontWeight: 600 }}>
            {t('{done} of {total} achieved', { done: sum.done, total: sum.goals })}
            {sum.atRisk > 0 && <span style={{ color: 'var(--amber)' }}> · {t('{n} at risk', { n: sum.atRisk })}</span>}
          </span>
        )}
      </div>

      {byArea.length === 0 && <p style={{ margin: '10px 0 0', fontSize: 12.5, color: 'var(--text-3)' }}>{t('No goals yet.')}</p>}
      {byArea.map(([area, goals]) => (
        <div key={area} style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: 'var(--gold)' }}>
            <span>{t(AREA[area])}</span>
            <span style={{ flex: 1, height: 1, background: 'var(--rule)' }} />
          </div>
          {goals.map((g, i) => <GoalRow key={g.id} g={g} today={today} canEdit={canEdit && !busy} first={i === 0} fk={fk} onEdit={(goal) => openForm({ kind: 'goal', goal }, `goal:${goal.id}`)} />)}
        </div>
      ))}

      {notes.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: 'var(--text-3)', marginBottom: 4 }}>
            <span>{t('Latest notes')}</span>
            <span style={{ flex: 1, height: 1, background: 'var(--rule)' }} />
          </div>
          {notes.map((n) => (
            <div key={n.id} style={{ display: 'flex', gap: 10, fontSize: 12.5, padding: '5px 0', color: 'var(--text-2)' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-3)', minWidth: 56, paddingTop: 2 }}>{fmtDate(n.at.slice(0, 10))}</span>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {n.review && <><Badge label={t('Review')} tone="plain" />{' '}</>}
                <bdi>{n.text}</bdi>
                <span style={{ color: 'var(--text-3)', fontSize: 11 }}>
                  {n.goalId && goalTitle(n.goalId) ? <> · <bdi>{goalTitle(n.goalId)}</bdi></> : null}
                  {n.by ? <> · {n.by === 'golda' ? t('Golda') : <bdi>{personName(n.by)}</bdi>}</> : null}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}

      {canEdit && !form && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--rule)' }}>
          <button type="button" className="btn btn-secondary btn-sm" data-plan-focus={fk('add')} disabled={busy || plan.goals.length >= PLAN_LIMITS.goals} onClick={() => openForm({ kind: 'goal' }, 'add')}
            title={plan.goals.length >= PLAN_LIMITS.goals ? t('A plan has at most 10 goals.') : undefined}><Icon name="plus" size={11} /> {t('Add goal')}</button>
          <button type="button" className="btn btn-secondary btn-sm" data-plan-focus={fk('note')} disabled={busy} onClick={() => openForm({ kind: 'note' }, 'note')}>{t('Add note')}</button>
          {plan.status === 'active' && (
            <button type="button" className={`btn ${sum.reviewDue ? 'btn-primary' : 'btn-secondary'} btn-sm`} data-plan-focus={fk('review')} disabled={busy} onClick={() => openForm({ kind: 'review' }, 'review')}><Icon name="check" size={11} /> {t('Mark reviewed')}</button>
          )}
          {plan.status === 'active'
            ? <button type="button" className="btn btn-ghost btn-sm" data-plan-focus={fk('status')} disabled={busy} onClick={() => save({ set: { status: 'paused' } }, t('The plan is paused.'), 'status')}>{t('Pause plan')}</button>
            : <button type="button" className="btn btn-ghost btn-sm" data-plan-focus={fk('status')} disabled={busy} onClick={() => save({ set: { status: 'active' } }, t('The plan is active again.'), 'status')}>{t('Resume plan')}</button>}
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginInlineStart: 'auto' }} onClick={askGolda}><Icon name="sparkle" size={11} /> {t('Review with Golda')}</button>
        </div>
      )}
      {formEl}
      {dialog}
    </PlayerCard>
  );
}

/** The next review after "mark reviewed" today (for the toast). */
function nextAfterReview(plan, today) {
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + (plan?.reviewEveryDays || PLAN_LIMITS.defaultReviewDays) * 864e5).toISOString().slice(0, 10);
}
