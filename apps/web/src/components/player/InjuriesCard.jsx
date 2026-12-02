import React, { useEffect, useMemo, useState } from 'react';
import {
  injuriesOf, injuryState, repeatsOf, missedMatchesOf, israelDate, daysBetween, mentionsAmount,
  INJURY_TYPES, BODY_PARTS, INJURY_STATUSES, INJURY_LIMITS, INJURY_NOTE_CHARS,
} from '@goldas/domain';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { useRole } from 'lib/roleContext';
import { listenCollection, PATHS } from 'lib/db';
import { toast, useConfirm, Modal, Field, DateInput, ChipGroup } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import { PlayerCard, StatTile } from 'components/player/PlayerCard';
import { saveInjury, removeInjury, getHints, dismissHint } from 'data/injuries';

// Injuries on the player page (wave 5, idea 7, package B): the open injury on
// top (what, since, expected back, days out, matches missed, source), a
// late-return or repeat tag, the history, the hints from media or matches
// ("hint, not confirmed": log / not injured, editor only) and the
// add / edit / mark fit form. Health data: inside the team only.
// The list lives on players/{id}.injuries and is saved through data/injuries.js.
// A hint is never saved by itself: "Log injury" opens the form filled from it,
// and only the person's Save writes.

const TYPE = { muscle: 'Muscle', ligament: 'Ligament', fracture: 'Fracture', tendon: 'Tendon', concussion: 'Concussion', illness: 'Illness', surgery: 'Surgery', knock: 'Knock', other: 'Other' };
const PART = {
  hamstring: 'Hamstring', quad: 'Quadriceps', calf: 'Calf', groin: 'Groin', knee: 'Knee', ankle: 'Ankle', foot: 'Foot and toes', hip: 'Hip',
  back: 'Back and spine', shoulder: 'Shoulder', arm: 'Arm', hand: 'Hand and wrist', head: 'Head', other: 'Other body part',
};
const STATUS = { out: 'Out', rehab: 'In rehab', doubt: 'Doubtful', returned: 'Fit again' };
const SOURCE = { team: 'Our team', player: 'The player', club: 'The club', media: 'Media report', match: 'Match data', other: 'Other' };
const SIDE = { left: 'Left', right: 'Right' };
const OWN_SOURCES = ['team', 'player', 'club', 'other'];
const HISTORY_FIRST = 4;
const TONE = {
  red: { background: 'var(--red-bg)', color: 'var(--red)' },
  amber: { background: 'var(--amber-bg)', color: 'var(--amber)' },
  plain: { background: 'var(--surface-3)', color: 'var(--text-2)' },
};
const STATUS_TONE = { out: 'red', rehab: 'amber', doubt: 'amber', returned: 'plain' };

// A web page: http(s) only. Matches "https://club.example/news"; rejects "javascript:x" and "club.example".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%5C%2F%5C%2F%5CS%7B3%2C%7D%24&testString=https%3A%2F%2Fclub.example%2Fnews%0Ajavascript%3Ax
const WEB = /^https?:\/\/\S{3,}$/;
// Money in a note, as lib/golda-injuries.js refuses it: a currency sign or word, k/m after a number, a
// thousands separator. Matches "€200k", "300,000", "8000 shekels"; rejects "out 3 weeks" and "grade 2 tear".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5B%E2%82%AC%24%E2%82%AA%C2%A3%5D%7C%5Cd%5Cs*(k%7Cm)%5Cb&testString=%E2%82%AC200k%0Aout%203%20weeks
const MONEY = [/[€$₪£]/, /\d\s*(k|m)\b/i, /\b(euros?|dollars?|shekels?|eur|usd|ils|nis|gbp)\b/i, /(יורו|דולר|שקל|ש"ח|ש״ח|يورو|دولار|شيكل)/, /\d{1,3}(?:[,.'’]\d{3})+(?!\d)/];
const hasMoney = (s) => MONEY.some((re) => re.test(String(s || ''))) || mentionsAmount(String(s || ''));
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

const Badge = ({ tone = 'plain', children, title }) => (
  <span className="badge" title={title} style={{ ...TONE[tone], whiteSpace: 'nowrap', fontSize: 10.5 }}>{children}</span>
);
const what = (i) => `${t(TYPE[i.type] || 'Other')} · ${t(PART[i.bodyPart] || 'Other body part')}${i.side ? ` (${t(SIDE[i.side])})` : ''}`;
const quiet = { background: 'none', border: 0, padding: 0, font: 'inherit', fontSize: 12, color: 'var(--text-2)', textDecoration: 'underline', textUnderlineOffset: 2, cursor: 'pointer' };

/** Where the injury was reported, with its page when there is one. */
function SourceLine({ i }) {
  const url = i.sourceRef?.url;
  return (
    <span>
      {t('Source: {source}', { source: t(SOURCE[i.source] || 'Other') })}
      {url && WEB.test(url) && (
        <>{' · '}<a href={url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--text-2)' }}><bdi dir="ltr">{hostOf(url) || url}</bdi><span aria-hidden="true">{' '}↗</span></a></>
      )}
    </span>
  );
}

/** One open injury: the block on top. */
function OpenInjury({ i, today, late, missed, canEdit, onEdit, onBack, onRemove, busy }) {
  const daysOut = Math.max(0, daysBetween(i.date, today));
  const daysLate = late ? daysBetween(i.expectedReturn, today) : 0;
  return (
    <div style={{ border: '1px solid var(--border)', borderInlineStart: '3px solid var(--red)', padding: '12px 14px', background: 'var(--card)', opacity: busy ? 0.6 : 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--text-1)' }}>{what(i)}</span>
        <Badge tone={STATUS_TONE[i.status]}>{t(STATUS[i.status])}</Badge>
        {late && <Badge tone="red">{t('Past the expected return · days late: {n}', { n: daysLate })}</Badge>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(118px, 1fr))', gap: 8, marginTop: 10 }}>
        <StatTile compact label={t('Since')} value={fmtDate(i.date)} tone="var(--red)" />
        <StatTile compact label={t('Expected back')} value={i.expectedReturn ? fmtDate(i.expectedReturn) : '—'} sub={i.expectedReturn ? '' : t('Not set')} tone={late ? 'var(--red)' : 'var(--gold)'} toned={late} />
        <StatTile compact label={t('Days out')} value={daysOut} tone="var(--gold)" />
        <StatTile compact label={t('Matches missed')} value={missed} tone="var(--gold)" />
      </div>
      <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-3)' }}><SourceLine i={i} /></div>
      {i.note && <div style={{ marginTop: 6, fontSize: 13, color: 'var(--text-2)', lineHeight: 1.55, overflowWrap: 'anywhere' }}><bdi>{i.note}</bdi></div>}
      {canEdit && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onBack(i)}><Icon name="check" size={11} /> {t('Mark fit again')}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onEdit(i)}><Icon name="edit" size={11} /> {t('Edit')}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onRemove(i)} style={{ marginInlineStart: 'auto' }}><Icon name="trash" size={11} /> {t('Remove')}</button>
        </div>
      )}
    </div>
  );
}

/** One hint from media or matches: never a fact, never saved by itself. */
function HintRow({ h, canEdit, busy, onLog, onDismiss, first }) {
  return (
    <div style={{ padding: first ? '0 0 10px' : '10px 0', borderTop: first ? 'none' : '1px solid var(--rule)', opacity: busy ? 0.6 : 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
        <Badge tone="amber">{t('Hint, not confirmed')}</Badge>
        <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{h.kind === 'media' ? t('Media report') : t('Match data')}</span>
        {h.date && <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-3)' }}>{fmtDate(h.date)}</span>}
      </div>
      {h.kind === 'media'
        ? (h.url
          ? <a href={h.url} target="_blank" rel="noopener noreferrer" style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)', textDecoration: 'none', overflowWrap: 'anywhere' }}>
              <bdi>{h.title || h.host}</bdi><span aria-hidden="true" style={{ color: 'var(--gold)', fontWeight: 400 }}>{' '}↗</span>
            </a>
          : <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)', overflowWrap: 'anywhere' }}><bdi>{h.title || h.host}</bdi></div>)
        : <div style={{ fontSize: 13.5, color: 'var(--text-1)' }}>{t('No minutes in his last three matches (the last on {date})', { date: fmtDate(h.date) })}</div>}
      {h.kind === 'media' && h.host && <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 2 }}><bdi dir="ltr">{h.host}</bdi></div>}
      {canEdit && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onLog(h)}><Icon name="plus" size={11} /> {t('Log injury')}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDismiss(h)}>{t('Not injured')}</button>
        </div>
      )}
    </div>
  );
}

/** One earlier injury in the history. */
function PastRow({ i, missed, canEdit, busy, onEdit, onRemove, first }) {
  const end = i.returnedAt || '';
  return (
    <div style={{ padding: first ? '0 0 8px' : '8px 0', borderTop: first ? 'none' : '1px solid var(--rule)', display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', opacity: busy ? 0.6 : 1 }}>
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)' }}>{what(i)}</div>
        <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 2, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}><bdi dir="ltr">{fmtDate(i.date)} – {end ? fmtDate(end) : '…'}</bdi></span>
          {end && <span>{t('Days out: {n}', { n: Math.max(0, daysBetween(i.date, end)) })}</span>}
          {missed > 0 && <span>{t('Matches missed: {n}', { n: missed })}</span>}
          <span>{t(SOURCE[i.source] || 'Other')}</span>
        </div>
        {i.note && <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 3, overflowWrap: 'anywhere' }}><bdi>{i.note}</bdi></div>}
      </div>
      {canEdit && (
        <div style={{ display: 'flex', gap: 12 }}>
          <button type="button" className="tap-text" style={quiet} disabled={busy} onClick={() => onEdit(i)}>{t('Edit')}</button>
          <button type="button" className="tap-text" style={quiet} disabled={busy} onClick={() => onRemove(i)}>{t('Remove')}</button>
        </div>
      )}
    </div>
  );
}

/** The add / edit / mark fit form. `start` is the record to edit, or a new draft (maybe from a hint). */
function InjuryForm({ player, start, hint, back, onClose }) {
  const today = israelDate(new Date());
  const editing = !!start.id;
  const fixedSource = hint ? hint.kind : (['media', 'match'].includes(start.source) ? start.source : '');
  const [f, setF] = useState(() => ({
    type: start.type || '', bodyPart: start.bodyPart || '', side: start.side || '', date: start.date || '',
    expectedReturn: start.expectedReturn || '', status: start.status || 'out', returnedAt: start.returnedAt || (start.status === 'returned' ? today : ''),
    source: fixedSource || start.source || 'team', url: fixedSource ? '' : (start.sourceRef?.url || ''), note: start.note || '',
  }));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v, ...(k === 'status' && v === 'returned' && !x.returnedAt ? { returnedAt: today } : {}) }));
  const others = injuriesOf(player).filter((i) => i.id !== start.id);

  const errors = {};
  if (!f.type || !f.bodyPart) errors.what = t('Choose the type and the body part.');
  if (!f.date) errors.date = t('Write the date it happened.');
  else if (f.date > today) errors.date = t('The date cannot be in the future.');
  if (f.date && f.expectedReturn && f.expectedReturn < f.date) errors.expectedReturn = t('The expected return cannot be before the injury.');
  if (f.status === 'returned' && (!f.returnedAt || f.returnedAt < f.date || f.returnedAt > today)) errors.returnedAt = t('The return date must be between the injury and today.');
  if (f.note.length > INJURY_NOTE_CHARS) errors.note = t('Up to {n} characters.', { n: INJURY_NOTE_CHARS });
  else if (hasMoney(f.note)) errors.note = t('No amounts of money in an injury note.');
  if (f.url && !WEB.test(f.url.trim())) errors.url = t('The link must start with http:// or https://');
  if (!editing && f.date && f.bodyPart && others.some((i) => i.bodyPart === f.bodyPart && i.date === f.date)) errors.what = t('An injury of this body part on this date is already logged.');
  if (!editing && (Array.isArray(player.injuries) ? player.injuries.length : 0) >= INJURY_LIMITS.perPlayer) errors.limit = t('Up to {n} per player. Remove an old injury first.', { n: INJURY_LIMITS.perPlayer });
  const ok = !Object.keys(errors).length;
  // A missing field is named once Save was pressed; a wrong value as soon as it is written.
  const show = (k) => (tried || (k !== 'what' && k !== 'date') || (k === 'date' && f.date) ? errors[k] : '');

  const [first] = useState(() => JSON.stringify(f));
  const isDirty = JSON.stringify(f) !== first;
  const submit = async () => {
    setTried(true);
    if (!ok || busy) return;
    setBusy(true);
    const ref = hint
      ? (hint.kind === 'media' ? { mediaId: hint.id.slice('media:'.length), ...(hint.url ? { url: hint.url } : {}) } : { matchId: (hint.matchIds || [])[0] || hint.id.split(':').pop() })
      : fixedSource ? start.sourceRef : (f.url.trim() ? { url: f.url.trim() } : undefined);
    try {
      await saveInjury(player, {
        ...(editing ? { id: start.id } : {}),
        type: f.type, bodyPart: f.bodyPart, ...(f.side ? { side: f.side } : {}), date: f.date,
        ...(f.expectedReturn ? { expectedReturn: f.expectedReturn } : {}), status: f.status,
        ...(f.status === 'returned' ? { returnedAt: f.returnedAt } : {}),
        source: fixedSource || f.source, ...(ref ? { sourceRef: ref } : {}), note: f.note.replace(/\s+/g, ' ').trim(),
      });
      toast.success(t('Injury saved.'));
      onClose();
    } catch {
      toast.error(t('Save failed.'));
      setBusy(false);
    }
  };

  const title = [[hint, 'Log injury from a hint'], [back, 'Mark fit again'], [editing, 'Edit injury']].find(([on]) => on)?.[1] || 'Log injury';
  return (
    <Modal title={t(title)} onClose={onClose} isDirty={isDirty} onSave={submit}
      footer={<><button type="button" className="btn btn-ghost" onClick={onClose}>{t('Cancel')}</button><button type="button" className="btn btn-primary" onClick={submit} disabled={busy || (tried && !ok)}>{busy ? t('Saving…') : t('Save')}</button></>}>
      <div style={{ display: 'grid', gap: 12 }}>
        {hint && (
          <div style={{ fontSize: 12.5, padding: '10px 12px', border: '1px solid var(--border)', borderInlineStart: '3px solid var(--amber)', background: 'var(--surface-2)', lineHeight: 1.6 }}>
            <div style={{ fontWeight: 600, color: 'var(--text-1)' }}>{t('Hint, not confirmed')}</div>
            <div style={{ color: 'var(--text-2)' }}>
              {hint.kind === 'media' ? <bdi>{hint.title || hint.host}</bdi> : t('No minutes in his last three matches (the last on {date})', { date: fmtDate(hint.date) })}
            </div>
            <div style={{ color: 'var(--text-3)', marginTop: 2 }}>{t('Nothing is saved until you check the details and press Save.')}</div>
          </div>
        )}
        <div className="form-grid-2">
          <Field label={t('Type')} required>
            <select value={f.type} onChange={(e) => set('type')(e.target.value)}>
              <option value="">{t('Choose…')}</option>
              {INJURY_TYPES.map((k) => <option key={k} value={k}>{t(TYPE[k])}</option>)}
            </select>
          </Field>
          <Field label={t('Body part')} required error={show('what')}>
            <select value={f.bodyPart} onChange={(e) => set('bodyPart')(e.target.value)}>
              <option value="">{t('Choose…')}</option>
              {BODY_PARTS.map((k) => <option key={k} value={k}>{t(PART[k])}</option>)}
            </select>
          </Field>
        </div>
        <Field label={t('Side')} hint={t('Only when it was said.')}>
          <ChipGroup options={['left', 'right']} labels={[t('Left'), t('Right')]} value={f.side} onChange={set('side')} />
        </Field>
        <div className="form-grid-2">
          <Field label={t('Date it happened')} required error={show('date')}><DateInput value={f.date} onChange={set('date')} /></Field>
          <Field label={t('Expected back')} hint={t('Only as the club or the player said it.')} error={show('expectedReturn')}><DateInput value={f.expectedReturn} onChange={set('expectedReturn')} /></Field>
        </div>
        <Field label={t('Status')}>
          <ChipGroup options={[...INJURY_STATUSES]} labels={INJURY_STATUSES.map((s) => t(STATUS[s]))} value={f.status} onChange={set('status')} required />
        </Field>
        {f.status === 'returned' && (
          <Field label={t('Fit again on')} required error={show('returnedAt')}><DateInput value={f.returnedAt} onChange={set('returnedAt')} /></Field>
        )}
        {fixedSource
          ? <Field label={t('Source')}><div style={{ fontSize: 13, color: 'var(--text-2)', padding: '6px 0' }}>{t(SOURCE[fixedSource])}{(hint?.url || start.sourceRef?.url) && <> · <bdi dir="ltr">{hostOf(hint?.url || start.sourceRef?.url)}</bdi></>}</div></Field>
          : (
            <div className="form-grid-2">
              <Field label={t('Source')}>
                <select value={f.source} onChange={(e) => set('source')(e.target.value)}>
                  {OWN_SOURCES.map((k) => <option key={k} value={k}>{t(SOURCE[k])}</option>)}
                </select>
              </Field>
              <Field label={t('Link to the report')} error={show('url')}>
                <input type="url" dir="ltr" value={f.url} onChange={(e) => set('url')(e.target.value)} placeholder="https://" maxLength={300} />
              </Field>
            </div>
          )}
        <Field label={t('Note')} hint={t('Up to {n} characters. No amounts of money.', { n: INJURY_NOTE_CHARS })} error={show('note')}>
          <textarea rows={3} value={f.note} maxLength={INJURY_NOTE_CHARS} onChange={(e) => set('note')(e.target.value)} />
        </Field>
        {errors.limit && <div className="form-error" role="alert">{errors.limit}</div>}
      </div>
    </Modal>
  );
}

/** The card. A viewer sees it only when there is an injury or a hint; an editor always, to log one. */
export default function InjuriesCard({ player }) {
  const { canEdit } = useRole();
  const pid = player?.id;
  const [hints, setHints] = useState([]);
  const [hintsEdit, setHintsEdit] = useState(false);
  const [matches, setMatches] = useState([]);
  const [form, setForm] = useState(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState('');
  const { confirm, dialog } = useConfirm();

  useEffect(() => {
    if (!pid) return undefined;
    let live = true;
    getHints(pid).then((d) => { if (live) { setHints(d.hints.filter((h) => h.playerId === pid)); setHintsEdit(d.canEdit); } })
      .catch(() => { if (live) setHints([]); });
    return () => { live = false; };
  }, [pid, player?.injuries]);
  useEffect(() => (pid
    ? listenCollection(PATHS.MATCHES, (rows) => setMatches((rows || []).filter((m) => (Array.isArray(m.linkedPlayers) && m.linkedPlayers.includes(pid)) || (m.playerStats && m.playerStats[pid]))))
    : undefined), [pid]);

  const today = israelDate(new Date());
  const list = useMemo(() => injuriesOf(player), [player]);
  const st = useMemo(() => injuryState(player, today), [player, today]);
  const rep = useMemo(() => repeatsOf(player, today), [player, today]);
  const missedOf = (i) => missedMatchesOf(player, i, matches, today);
  const lateIds = new Set(st.lateReturn.map((i) => i.id));
  const past = list.filter((i) => i.status === 'returned');
  const mayEdit = canEdit === true;

  if (!pid) return null;
  if (!list.length && !hints.length && !canEdit) return dialog || null;

  const onRemove = async (i) => {
    const ok = await confirm(t('Remove this injury ({what}, {date})? It leaves the player\'s history.', { what: what(i), date: fmtDate(i.date) }),
      { title: t('Remove injury'), confirmLabel: t('Remove') });
    if (!ok) return;
    setBusy(i.id);
    try { await removeInjury(player, i.id); toast.success(t('Injury removed.')); } catch { toast.error(t('Save failed.')); }
    setBusy('');
  };
  const onDismiss = async (h) => {
    setBusy(h.id);
    try {
      await dismissHint(h.id);
      setHints((x) => x.filter((y) => y.id !== h.id));
      toast.success(t('Noted: not injured. Golda will not suggest it again.'));
    } catch { toast.error(t('Save failed.')); }
    setBusy('');
  };
  const onLog = (h) => {
    // A run of matches without minutes: the injury most likely came before the first of them.
    const run = (h.matchIds || []).map((id) => matches.find((m) => m.id === id)).filter(Boolean).map((m) => String(m.date || '').slice(0, 10)).sort();
    setForm({ start: { date: h.kind === 'match' && run[0] ? run[0] : h.date, status: 'out' }, hint: h });
  };

  const repeatText = rep && (rep.part
    ? t('Same body part twice or more in 12 months: {part}', { part: t(PART[rep.part] || 'Other body part') })
    : t('Injuries in the last 12 months: {n}', { n: rep.count }));
  const shownPast = all ? past : past.slice(0, HISTORY_FIRST);
  const subhead = { fontSize: 11, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '.02em', margin: '14px 0 8px' };

  return (
    <PlayerCard title={t('Injuries')}
      note={!list.length && !hints.length ? t('No injury logged.') : (!st.open.length && list.length ? t('Fit: no open injury.') : '')}
      action={mayEdit && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm({ start: { date: today, status: 'out' } })}><Icon name="plus" size={11} /> {t('Log injury')}</button>}>
      {(list.length > 0 || hints.length > 0) && (
        <div>
          {rep && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <Badge tone="amber">{t('Repeat injury')}</Badge>
              <span style={{ fontSize: 12.5, color: 'var(--text-2)' }}>{repeatText}</span>
            </div>
          )}
          {st.open.length > 0 && (
            <div style={{ display: 'grid', gap: 10 }}>
              {st.open.map((i) => (
                <OpenInjury key={i.id} i={i} today={today} late={lateIds.has(i.id)} missed={missedOf(i)} canEdit={mayEdit} busy={busy === i.id}
                  onEdit={(x) => setForm({ start: x })} onBack={(x) => setForm({ start: { ...x, status: 'returned', returnedAt: today }, back: true })} onRemove={onRemove} />
              ))}
            </div>
          )}
          {hints.length > 0 && (
            <>
              <div style={{ ...subhead, marginTop: st.open.length || rep ? 14 : 0 }}>{t('Hints from media and matches')}</div>
              {hints.map((h, n) => <HintRow key={h.id} h={h} first={n === 0} canEdit={mayEdit && hintsEdit} busy={busy === h.id} onLog={onLog} onDismiss={onDismiss} />)}
            </>
          )}
          {past.length > 0 && (
            <>
              <div style={{ ...subhead, marginTop: st.open.length || hints.length || rep ? 14 : 0 }}>{t('Earlier injuries')}</div>
              {shownPast.map((i, n) => <PastRow key={i.id} i={i} first={n === 0} missed={missedOf(i)} canEdit={mayEdit} busy={busy === i.id} onEdit={(x) => setForm({ start: x })} onRemove={onRemove} />)}
              {past.length > HISTORY_FIRST && (
                <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 8, display: 'flex' }}>
                  <button type="button" className="btn btn-ghost btn-sm" style={{ marginInlineStart: 'auto' }} onClick={() => setAll((v) => !v)}>
                    {all ? t('Show fewer') : t('Show all {n}', { n: past.length })}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {form && <InjuryForm player={player} start={form.start} hint={form.hint} back={form.back} onClose={() => setForm(null)} />}
      {dialog}
    </PlayerCard>
  );
}
