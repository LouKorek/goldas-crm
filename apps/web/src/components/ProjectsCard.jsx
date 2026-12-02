import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCan } from 'lib/roleContext';
import { t } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { Empty, ErrorState, Skeleton, toast, useConfirm } from 'components/ui/UI';
import { PlayerCard } from 'components/player/PlayerCard';
import { fetchProjects, setProjectStatus, projectTime } from 'data/projects';

// Golda's projects (wave 3, data/projects.js): what she is working on over
// days, such as finding a player a club. On the player page it shows that
// player's projects in full (plan, clubs, last log lines) and only when he has
// one; on Golda's page, every project I may see, compact. Pause, continue and
// close are for whoever may edit (admin and manager); a viewer only reads.

// The project's state and each club's, as a badge in the app's token pairs.
// Green is only "going well" (an active project, an interested club); a
// finished project is brass, and a club that was written to or answered is
// plain until it says yes or no.
const TONE = {
  green: { bg: 'var(--green-bg)', fg: 'var(--green-ok)' },
  amber: { bg: 'var(--amber-bg)', fg: 'var(--amber)' },
  brass: { bg: 'var(--brass-bg)', fg: 'var(--brass)' },
  red: { bg: 'var(--red-bg)', fg: 'var(--red)' },
  muted: { bg: 'var(--surface-3)', fg: 'var(--text-3)' },
  plain: { bg: 'var(--surface-3)', fg: 'var(--text-2)' },
};
const STATUS = {
  active: ['Active', 'green'], paused: ['Paused', 'amber'], done: ['Completed', 'brass'], cancelled: ['Closed', 'muted'],
};
const CLUB_STATUS = {
  candidate: ['Candidate', 'muted'], contact_found: ['Contact found', 'plain'], drafted: ['Draft ready', 'plain'],
  contacted: ['Contacted', 'plain'], replied: ['Replied', 'plain'], interested: ['Interested', 'green'],
  declined: ['Declined', 'red'], dropped: ['Dropped', 'muted'],
};
// The four stages of a club search; a custom project's stages carry the writer's own titles.
const STAGE = { clubs: 'Suitable clubs', contacts: 'Contacts', outreach: 'Outreach drafts', followup: 'Follow-up and reminders' };
const stageName = (s) => (STAGE[s?.key] ? t(STAGE[s.key]) : s?.title || '');

const Badge = ({ label, tone }) => {
  const c = TONE[tone] || TONE.plain;
  return <span className="badge" style={{ background: c.bg, color: c.fg, whiteSpace: 'nowrap' }}>{label}</span>;
};
// The day in the viewer's own time zone (fmtDate of a Date reads its local day).
const day = (v) => { const ms = projectTime(v); return ms ? fmtDate(new Date(ms)) : ''; };

// Why the server refused a change (golda-projects.js), as a sentence; anything else is a failed save.
const REFUSAL = {
  limit_writer: 'Too many active projects for you; pause or close one first.',
  limit_agency: 'The agency already has the most active projects allowed; pause or close one first.',
  duplicate: 'A search for this player in this country is already open.',
  closed: 'This project is closed.',
  'not found': 'This project no longer exists.',
  not_found: 'This project no longer exists.',
};
const refusal = (e) => t(REFUSAL[e?.message] || 'Save failed.');

/** Four dots for the plan (done, in progress, still to do) and the stage it is at. */
function Stages({ stages }) {
  const list = Array.isArray(stages) ? stages : [];
  if (!list.length) return null;
  const at = list.findIndex((s) => s.status === 'doing') >= 0 ? list.findIndex((s) => s.status === 'doing') : list.findIndex((s) => s.status !== 'done');
  const where = at < 0 ? t('All stages done') : `${t('Stage {n} of {total}', { n: at + 1, total: list.length })}: ${stageName(list[at])}`;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: 12, color: 'var(--text-3)' }}>
      <span role="img" aria-label={where} style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
        {list.map((s, i) => (
          <span key={s.key || i} title={stageName(s)} style={{
            width: 8, height: 8, borderRadius: '50%', boxSizing: 'border-box',
            background: s.status === 'done' ? 'var(--gold)' : 'transparent',
            border: `1.5px solid ${s.status === 'todo' ? 'var(--border-2)' : 'var(--gold)'}`,
          }} />
        ))}
      </span>
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{where}</span>
    </div>
  );
}

function Project({ p, compact, canEdit, busy, onStatus, first }) {
  const st = STATUS[p.status] || [p.status || '', 'plain'];
  const clubs = Array.isArray(p.clubs) ? p.clubs : [];
  const log = (Array.isArray(p.log) ? p.log : []).slice().sort((a, b) => projectTime(b.at) - projectTime(a.at)).slice(0, compact ? 1 : 3);
  const reached = clubs.filter((c) => ['contacted', 'replied', 'interested', 'declined'].includes(c.status)).length;
  const open = p.status === 'active' || p.status === 'paused';
  return (
    <div style={{ padding: first ? '0 0 12px' : '12px 0', borderTop: first ? 'none' : '1px solid var(--rule)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
        <span style={{ flex: '1 1 160px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)', minWidth: 0, overflowWrap: 'anywhere' }}>{p.title}</span>
          <Badge label={t(st[0])} tone={st[1]} />
          {compact && p.playerId && p.playerName && (
            <Link to={`/players/${p.playerId}`} dir="auto" style={{ fontSize: 12, color: 'var(--gold)', textDecoration: 'none' }}>{p.playerName}</Link>
          )}
        </span>
        {canEdit && open && (
          <span style={{ display: 'inline-flex', gap: 6, marginInlineStart: 'auto', flexShrink: 0 }}>
            {p.status === 'active'
              ? <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onStatus(p, 'paused')}>{t('Pause')}</button>
              : <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onStatus(p, 'active')}>{t('Continue')}</button>}
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onStatus(p, 'cancelled')}>{t('Close project')}</button>
          </span>
        )}
      </div>
      <Stages stages={p.stages} />
      {compact ? (
        clubs.length > 0 && <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 4 }}>{t('Clubs: {n} · reached: {c}', { n: clubs.length, c: reached })}</div>
      ) : clubs.length > 0 && (
        <div style={{ marginTop: 8 }}>
          {clubs.map((c, i) => {
            const cs = CLUB_STATUS[c.status] || [c.status || '', 'plain'];
            const name = c.clubId ? <Link to={`/clubs/${c.clubId}`} dir="auto" style={{ color: 'inherit', textDecoration: 'none' }}>{c.name}</Link> : <bdi>{c.name}</bdi>;
            return (
              <div key={c.clubId || `${c.name}${i}`} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--rule)' }}>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  {name}{c.country ? <span style={{ color: 'var(--text-3)', fontSize: 11.5 }}> · {c.country}</span> : null}
                </span>
                {c.lastTouchAt ? <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{day(c.lastTouchAt)}</span> : null}
                <Badge label={t(cs[0])} tone={cs[1]} />
              </div>
            );
          })}
        </div>
      )}
      {log.length > 0 && (
        <div style={{ marginTop: 8 }}>
          {log.map((l, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, fontSize: 12.5, padding: '3px 0', color: 'var(--text-2)' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-3)', minWidth: 56, paddingTop: 2 }}>{day(l.at)}</span>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{l.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The projects card. With `playerId`: that player's projects, nothing at all
 * when he has none (or they cannot be read). Without: every project I may
 * see, compact, with a loading state, an error and an empty line.
 */
export default function ProjectsCard({ playerId = null, compact = false }) {
  const canEdit = useCan('edit');
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');
  const { confirm, dialog } = useConfirm();

  const load = useCallback(() => {
    let live = true;
    setError(null);
    setProjects(null);
    fetchProjects(playerId ? { playerId } : {})
      .then((list) => { if (live) setProjects(list); })
      .catch((e) => { if (live) { setError(e); setProjects([]); } });
    return () => { live = false; };
  }, [playerId]);
  useEffect(() => load(), [load]);

  const onStatus = async (p, status) => {
    if (status === 'cancelled') {
      const ok = await confirm(t('Close the project "{title}"? Golda stops working on it; what was already saved stays.', { title: p.title }), { title: t('Close project'), confirmLabel: t('Close project') });
      if (!ok) return;
    }
    setBusy(p.id);
    try {
      const res = await setProjectStatus(p.id, status);
      // The server's own view of the project after the change (its log line, a new end date
      // after "continue"), the same shape the list came in; the status alone when it sent none.
      setProjects((list) => (list || []).map((x) => (x.id === p.id ? { ...x, status, ...(res?.project || {}) } : x)));
      toast.success(status === 'paused' ? t('Project paused.') : status === 'active' ? t('Project continues.') : t('Project closed.'));
    } catch (e) { toast.error(refusal(e)); }
    setBusy('');
  };

  if (playerId && (!projects || error || !projects.length)) return null;
  // The loading, error and empty states stand on the page, as on Golda's Actions tab.
  if (!projects) return <Skeleton rows={3} />;
  if (error) return <ErrorState error={t('Could not load the projects.')} onRetry={load} />;
  if (!projects.length) return <Empty message={t('No projects yet. Ask Golda in the chat, for example: "Find Yossi a club in Cyprus".')} />;
  const list = projects.map((p, i) => <Project key={p.id} p={p} compact={compact} canEdit={canEdit} busy={busy === p.id} onStatus={onStatus} first={i === 0} />);
  // On Golda's Projects tab the tab already names it: a plain card, no title.
  if (compact) {
    return (
      <section className="card card-body" style={{ padding: '14px 16px' }}>
        {list}
        {dialog}
      </section>
    );
  }
  return (
    <PlayerCard title={t('Projects')}>
      {list}
      {dialog}
    </PlayerCard>
  );
}
