import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { listenCollection, PATHS, personName, currentUserMeta } from 'lib/db';
import { listenPlayers } from 'data/players';
import { listenContacts } from 'data/contacts';
import { loadWeights, saveWeights } from 'data/prospectRank';
import { PageHeader, Empty, Skeleton, ExportMenu, Modal, ChipGroup, toast } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import { useRole, useCan } from 'lib/roleContext';
import { t, tl, locale, plainMarks, listSep, isolate } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import {
  rankProspects, isOpenRequirement, israelDate, rankAge, categoryFromPlayer, stageOfPlayer,
  DEFAULT_RANK_WEIGHTS, RANK_FACTORS, RANK_LIMITS, RANK_WEIGHT_MAX, RANK_TOUCH_DAYS, POSITIONS, CATEGORIES,
  CATEGORY_LABELS, STAGE_LABELS,
} from '@goldas/domain';

// Scouting → Prospect ranking, /scouting/ranking (wave 5, idea 9, package C).
// The pipeline players (tracking, in process) ranked in the browser by the
// same engine Golda uses (@goldas/domain rankProspects): a plain weighted sum
// of stored fields, no model. Each row shows its score, a small bar per
// factor, its coverage and a low-data tag; a row opens "why this score" (every
// factor with value, weight, points and reason, and the missing fields with a
// link to edit the player). An admin moves the weights (settings/prospectRank,
// data/prospectRank.js) and sees the order move before saving. Filters:
// pipeline, position, max age, requirement. Phone: cards with the score and
// the top three factors. `.table-page`: on the computer only the table scrolls.
// Each row's score is a button that opens "why", so the keyboard reaches it; the
// desktop row also names its top three factors with their points, as the phone
// card does. When the saved weights cannot be read the screen says so and the
// admin cannot save over them.
// No money anywhere: a requirement is named by its club and position only.

const FACTOR_LABEL = {
  age: 'Age', level: 'Level', minutes: 'Minutes', need: 'Fit to requests',
  contract: 'Contract', progress: 'Pipeline progress', passport: 'Passport', profile: 'Profile',
};
const FACTOR_HINT = {
  age: 'Younger scores higher',
  level: 'League tier and national team',
  minutes: 'Share of the minutes this season',
  need: 'Best fit to an open club request',
  contract: 'A contract ending sooner scores higher',
  progress: 'In process, or contacted in the last 30 days',
  passport: 'EU or Israeli passport',
  profile: 'Video, profile link, position, height, foot',
};
const MISSING_LABEL = {
  dob: 'Date of birth', leagueTier: 'League tier', matches: 'Match minutes', contractEnd: 'Contract end',
  nationalities: 'Nationality', videoLink: 'Video', profileLink: 'Profile link', primaryPosition: 'Position',
  height: 'Height', foot: 'Foot',
};
const AGE_STEPS = [17, 19, 21, 23, 25];
// The refusals of saveWeights, shown in the screen's language; any other error is a plain failed save.
const SAVE_REFUSALS = ['Only an admin can change the ranking weights.', 'At least one weight must be above zero.'];
const TOUCH_KINDS = ['note', 'call', 'meeting', 'message'];
const TOP_FACTORS = 3;
const PERCENT = 100;
const ALL = 'all';

const fmt1 = (n) => plainMarks(Number(n || 0).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
// An island of its own, so the sign stays after the number on a right-to-left screen.
const pctText = (v) => plainMarks(new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(Number(v) || 0));
const pct = (v) => isolate(pctText(v));
const sameWeights = (a, b) => RANK_FACTORS.every((f) => Number(a?.[f]) === Number(b?.[f]));

/** The reason of one factor in the interface language, built from its facts. */
function reasonOf(f) {
  const x = f.facts || {};
  switch (f.factor) {
    case 'age': return x.age !== undefined ? t('Age {age}', { age: x.age }) : t('No date of birth');
    case 'level': {
      const nat = x.nat ? t(x.nat) : '';
      if (x.tier) return [t('League tier {tier}', { tier: x.tier }), nat].filter(Boolean).join(' · ');
      return nat ? `${t('League tier unknown')} · ${nat}` : t('No league tier and no national team');
    }
    case 'minutes': return x.matches ? t('{minutes} minutes in {n} matches this season', { minutes: x.minutes, n: x.matches }) : t('No matches this season');
    case 'need':
      if (x.fit === undefined) return t('No open request');
      if (!x.fit) return t('Fits no open request');
      return t("Fit {score} for {club}'s request ({position})", { score: x.score, club: isolate(x.club), position: x.position || t('Any position') });
    case 'contract':
      if (x.free) return t('Free agent');
      if (x.ended) return t('Contract ended');
      return x.months !== undefined ? t('Contract ends in {n} months', { n: x.months }) : t('No contract end date');
    case 'progress':
      if (x.stage === 'in_process') return x.status ? t('In process ({status})', { status: t(x.status) }) : t('In process');
      return x.touchDays !== undefined ? t('Tracking, contact {n} days ago', { n: x.touchDays }) : t('Tracking, no contact in the last {n} days', { n: RANK_TOUCH_DAYS });
    case 'passport':
      if (x.kind === 'eu') return t('EU passport ({country})', { country: t(x.country) });
      if (x.kind === 'israel') return t('Israeli');
      if (x.kind === 'jewish') return t('Eligible for Israeli citizenship (Jewish abroad)');
      return x.kind === 'other' ? t('{countries}: no EU or Israeli passport', { countries: x.countries }) : t('No nationality');
    case 'profile': return t('{present} of {of} profile fields', { present: x.present, of: x.of });
    default: return '';
  }
}

const FactorBars = ({ factors }) => (
  <div className="pr-bars" role="img" aria-label={factors.map((f) => `${t(FACTOR_LABEL[f.factor])} ${f.value === null ? t('Unknown') : pct(f.value)}`).join(listSep())}>
    {factors.map((f) => (
      <span key={f.factor} className={`pr-bar${f.value === null ? ' pr-bar--unknown' : ''}`}
        title={`${t(FACTOR_LABEL[f.factor])}: ${f.value === null ? t('Unknown') : `${pct(f.value)} · ${t('{points} points', { points: fmt1(f.points) })}`}`}>
        {f.value !== null && <i style={{ blockSize: `${Math.max(f.value * PERCENT, 4)}%` }} />}
      </span>
    ))}
  </div>
);

const ScoreCell = ({ row, big }) => (
  <div className="pr-score" style={big ? { minInlineSize: 72 } : undefined}>
    <b className="ltr" style={{ fontSize: big ? 22 : 15 }}>{fmt1(row.score)}</b>
    <span className="pr-meter"><i style={{ inlineSize: `${row.score}%` }} /></span>
  </div>
);

/** The factors that gave the most points, with their points: on the phone card and on the desktop row. */
const TopChips = ({ factors }) => factors.map((f) => (
  <span key={f.factor} className="pr-chip-points">{t(FACTOR_LABEL[f.factor])} <b className="ltr">{fmt1(f.points)}</b></span>
));

const LowData = () => <span className="pr-tag" title={t('Under half of the weight is known: fill the missing fields')}>{t('Low data')}</span>;

const Coverage = ({ row }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
    <span style={{ color: row.lowData ? 'var(--amber)' : 'var(--text-2)', fontWeight: 600 }}>{pct(row.coverage)}</span>
    {row.lowData && <LowData />}
  </div>
);

/** "Why this score": every factor with value, weight, points and reason, and the missing fields. */
function WhyModal({ row, player, canEdit, onClose }) {
  const navigate = useNavigate();
  const category = categoryFromPlayer(player);
  const edit = () => navigate(`/pipeline/${category}`, { state: { editId: row.id, back: true } });
  const known = row.factors.filter((f) => f.value !== null);
  const unknown = row.factors.filter((f) => f.value === null);
  return (
    <Modal title={t('Why this score')} onClose={onClose} viewOnly
      footer={(
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', inlineSize: '100%' }}>
          <Link to={`/players/${row.id}`} className="btn btn-ghost">{t('Open player card')}</Link>
          {canEdit && <button type="button" className="btn btn-primary" onClick={edit}><Icon name="edit" size={12} /> {t('Edit player')}</button>}
        </div>
      )}>
      <div className="pr-why-head">
        <div style={{ minInlineSize: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 17 }}>{row.name}</div>
          <div className="m-sub">{[tl(CATEGORY_LABELS[category]), tl(STAGE_LABELS[stageOfPlayer(player)]), player.primaryPosition].filter(Boolean).join(' · ')}</div>
        </div>
        <ScoreCell row={row} big />
      </div>
      <p className="form-hint" style={{ margin: '10px 0 14px' }}>
        {t('Score 0–100: the sum of the points of the known factors, by the weights.')}{' '}
        {t('Coverage {coverage}: the share of the weight that is known.', { coverage: pct(row.coverage) })}
        {row.lowData && <> <LowData /></>}
      </p>
      <div className="pr-why-list">
        {[...known].sort((a, b) => b.points - a.points).concat(unknown).map((f) => (
          <div key={f.factor} className={`pr-why-row${f.value === null ? ' pr-why-row--unknown' : ''}`}>
            <div className="pr-why-top">
              <span style={{ fontWeight: 600 }}>{t(FACTOR_LABEL[f.factor])}</span>
              <span className="ltr" style={{ fontWeight: 700 }}>{f.value === null ? '—' : t('{points} points', { points: fmt1(f.points) })}</span>
            </div>
            <div className="pr-why-mid">
              <span className="pr-meter pr-meter--wide">{f.value !== null && <i style={{ inlineSize: `${f.value * PERCENT}%` }} />}</span>
              <span className="m-sub" style={{ whiteSpace: 'nowrap' }}>
                {f.value === null ? t('Not counted') : t('Value {value} × weight {weight}', { value: pct(f.value), weight: f.weight })}
              </span>
            </div>
            <div className="m-sub" style={{ fontSize: 12 }}>{reasonOf(f)}</div>
          </div>
        ))}
      </div>
      {row.missing.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{t('Missing fields')}</div>
          <div className="chip-group">
            {row.missing.map((m) => <span key={m} className="chip" style={{ cursor: 'default' }}>{t(MISSING_LABEL[m] || m)}</span>)}
          </div>
          <p className="form-hint" style={{ marginTop: 6 }}>{t('Filling them in makes the score count more of the picture.')}</p>
        </div>
      )}
    </Modal>
  );
}

/** The admin's eight sliders: the list follows them before they are saved. */
function WeightsPanel({ draft, setDraft, info, onSave, onClose, saving }) {
  const total = RANK_FACTORS.reduce((s, f) => s + Number(draft[f] || 0), 0);
  const dirty = !sameWeights(draft, info.weights);
  // Weights that could not be read are not known to be the defaults: nothing is saved over them.
  const readFailed = !!info.error;
  return (
    <div className="card pr-weights" style={{ marginBottom: 12, padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <div style={{ fontWeight: 700 }}>{t('Ranking weights')}</div>
        <div className="m-sub" style={readFailed ? { color: 'var(--red)' } : undefined}>
          {readFailed ? t('The saved weights could not be read; the defaults are shown.')
            : info.saved && info.updatedAt ? t('Saved {date} by {who}', { date: fmtDate(info.updatedAt), who: isolate(personName(info.updatedBy)) }) : t('The defaults (not saved yet)')}
        </div>
      </div>
      <div className="pr-weight-grid">
        {RANK_FACTORS.map((f) => (
          <label key={f} className="pr-weight">
            <span className="pr-weight-top">
              <span style={{ fontWeight: 600 }}>{t(FACTOR_LABEL[f])}</span>
              <b className="ltr">{draft[f]}</b>
            </span>
            <input type="range" min={0} max={RANK_WEIGHT_MAX} step={1} value={draft[f]}
              aria-label={t(FACTOR_LABEL[f])}
              onChange={(e) => setDraft({ ...draft, [f]: Number(e.target.value) })} />
            <span className="m-sub">{t(FACTOR_HINT[f])}</span>
          </label>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        <span style={{ fontWeight: 600 }}>{t('Total {n}', { n: total })}</span>
        {total === 0 && <span style={{ color: 'var(--red)' }}>{t('At least one weight must be above zero.')}</span>}
        {dirty && total > 0 && <span className="m-sub">{t('The list shows these weights; they are not saved yet.')}</span>}
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-ghost" onClick={() => setDraft({ ...DEFAULT_RANK_WEIGHTS })}>{t('Back to defaults')}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={readFailed || !dirty || total === 0 || saving} onClick={onSave}>{saving ? t('Saving…') : t('Save')}</button>
      </div>
    </div>
  );
}

const STYLE = `
.pr-bars { display: inline-flex; align-items: flex-end; gap: 3px; block-size: 24px; }
.pr-bar { position: relative; inline-size: 7px; block-size: 24px; background: var(--surface-3); border-radius: 2px; overflow: hidden; }
.pr-bar i { position: absolute; inset-inline: 0; inset-block-end: 0; background: var(--gold); border-radius: 2px; }
.pr-bar--unknown { background: transparent; outline: 1px dashed var(--border-2); outline-offset: -1px; }
.pr-score { display: flex; flex-direction: column; gap: 4px; min-inline-size: 56px; }
.pr-meter { display: block; block-size: 4px; inline-size: 56px; background: var(--surface-3); border-radius: 2px; overflow: hidden; }
.pr-meter i { display: block; block-size: 100%; background: var(--gold); border-radius: 2px; }
.pr-meter--wide { inline-size: auto; flex: 1; }
.pr-tag { display: inline-block; font-size: 10.5px; font-weight: 700; padding: 1px 6px; border-radius: 4px; background: var(--amber-bg); color: var(--amber); white-space: nowrap; }
.pr-rank { display: inline-flex; align-items: center; justify-content: center; min-inline-size: 26px; block-size: 26px; border-radius: 13px; background: var(--surface-2); color: var(--text-2); font-weight: 700; font-size: 12px; padding-inline: 6px; }
.pr-rank--top { background: var(--gold-dim); color: var(--gold); }
.pr-why-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.pr-why-list { display: flex; flex-direction: column; border-block-start: 1px solid var(--border); }
.pr-why-row { display: flex; flex-direction: column; gap: 4px; padding-block: 9px; border-block-end: 1px solid var(--border); }
.pr-why-row--unknown { opacity: 0.72; }
.pr-why-top, .pr-why-mid { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.pr-weight-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px 20px; }
.pr-weight { display: flex; flex-direction: column; gap: 4px; }
.pr-weight-top { display: flex; justify-content: space-between; }
.pr-weight input[type=range] { inline-size: 100%; accent-color: var(--gold); }
.pr-why-btn { display: block; background: none; border: 0; padding: 6px 4px; margin: -6px -4px; font: inherit; color: inherit; cursor: pointer; border-radius: 4px; text-align: start; }
.pr-why-btn:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
.pr-factors { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.pr-factors-top { display: flex; flex-wrap: wrap; gap: 4px; max-inline-size: 340px; }
.pr-chip-points { display: inline-flex; gap: 4px; align-items: baseline; padding: 2px 7px; border: 1px solid var(--border); border-radius: 4px; font-size: 11px; color: var(--text-2); }
`;

export default function ProspectRanking() {
  const { canEdit } = useRole();
  const canWeigh = useCan('manage_settings');
  const today = israelDate();
  const [players, setPlayers] = useState(null);
  const [requirements, setRequirements] = useState([]);
  const [matches, setMatches] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [interactions, setInteractions] = useState([]);
  const [info, setInfo] = useState({ weights: { ...DEFAULT_RANK_WEIGHTS }, saved: false, updatedAt: '', updatedBy: '', error: false });
  // The list waits for the weights, so it does not sort once by the defaults and again by the saved ones.
  const [weightsReady, setWeightsReady] = useState(false);
  const weightsBtn = useRef(null);
  const backTo = useRef(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pipeline, setPipeline] = useState(ALL);
  const [position, setPosition] = useState('');
  const [maxAge, setMaxAge] = useState('');
  const [requirementId, setRequirementId] = useState('');
  const [openId, setOpenId] = useState(null);

  useEffect(() => listenPlayers({ notStage: 'represented' }, setPlayers), []);
  useEffect(() => listenCollection(PATHS.CLUB_REQUIREMENTS, setRequirements), []);
  useEffect(() => listenCollection(PATHS.MATCHES, setMatches), []);
  useEffect(() => listenContacts(setContacts), []);
  useEffect(() => listenCollection(PATHS.INTERACTIONS, setInteractions), []);
  useEffect(() => {
    let on = true;
    loadWeights().then((w) => { if (on) { setInfo(w); setWeightsReady(true); } });
    return () => { on = false; };
  }, []);

  const touches = useMemo(() => [
    ...contacts.flatMap((c) => (Array.isArray(c.touches) ? c.touches : []).filter((x) => x && x.playerId).map((x) => ({ playerId: x.playerId, at: x.at }))),
    ...interactions.filter((i) => i.playerId && TOUCH_KINDS.includes(i.kind)).map((i) => ({ playerId: i.playerId, at: i.at })),
  ], [contacts, interactions]);
  const openReqs = useMemo(() => requirements.filter((r) => isOpenRequirement(r, today))
    .sort((a, b) => String(a.clubName || '').localeCompare(String(b.clubName || ''))), [requirements, today]);
  const weights = draft || info.weights;
  const filter = useMemo(() => ({
    ...(pipeline !== ALL ? { pipeline } : {}), ...(position ? { position } : {}),
    ...(maxAge ? { maxAge: Number(maxAge) } : {}), ...(requirementId ? { requirementId } : {}),
  }), [pipeline, position, maxAge, requirementId]);
  const rows = useMemo(() => (players ? rankProspects(players, { weights, requirements, matchRows: matches, touches, today, filter }) : []),
    [players, weights, requirements, matches, touches, today, filter]);
  const byId = useMemo(() => new Map((players || []).map((p) => [p.id, p])), [players]);
  const reqLabel = (r) => `${r.clubName || '—'} · ${r.requiredPosition || t('Any position')}`;
  const chosenReq = requirementId ? openReqs.find((r) => r.id === requirementId) : null;
  const opened = openId ? rows.find((r) => r.id === openId) : null;
  const filtered = Object.keys(filter).length > 0;

  /** Back to the element that opened a panel or a dialog, once it closes. */
  const refocus = (el) => setTimeout(() => { if (el && el.isConnected) el.focus(); }, 0);
  const closeWeights = () => { setDraft(null); refocus(weightsBtn.current); };
  const openWhy = (id, el) => { backTo.current = el || null; setOpenId(id); };
  const closeWhy = () => {
    const id = openId;
    setOpenId(null);
    // The row's own button (desktop) or card (phone), whichever is on show.
    const el = [...document.querySelectorAll('[data-why]')].find((x) => x.getAttribute('data-why') === id && x.offsetParent !== null);
    refocus(el || backTo.current);
  };
  const save = async () => {
    setSaving(true);
    try {
      const saved = await saveWeights(draft);
      setInfo({ weights: saved, saved: true, updatedAt: new Date().toISOString(), updatedBy: currentUserMeta().email, error: false });
      closeWeights();
      toast.success(t('Weights saved'));
      loadWeights().then((w) => { if (!w.error) setInfo(w); });
    } catch (e) {
      console.error('saveWeights failed:', e?.message || e);
      toast.error(SAVE_REFUSALS.includes(e?.message) ? t(e.message) : t('Could not save the weights'));
    } finally { setSaving(false); }
  };

  const top = (row) => [...row.factors].filter((f) => f.value !== null).sort((a, b) => b.points - a.points).slice(0, TOP_FACTORS);
  const playerOf = (row) => byId.get(row.id) || {};
  const exportCols = [
    { key: 'rank', label: '#', pdfLabel: '#', numeric: true },
    { key: 'name', label: t('Player'), pdfLabel: 'Player' },
    { key: 'age', label: t('Age'), pdfLabel: 'Age', numeric: true },
    { key: 'position', label: t('Pos'), pdfLabel: 'Pos' },
    { key: 'club', label: t('Club'), pdfLabel: 'Club' },
    { key: 'pipeline', label: t('Market'), pdfLabel: 'Market' },
    { key: 'score', label: t('Score'), pdfLabel: 'Score', numeric: true },
    { key: 'coverage', label: t('Coverage'), pdfLabel: 'Coverage' },
    { key: 'lowData', label: t('Low data'), pdfLabel: 'Low data' },
    ...RANK_FACTORS.map((f) => ({ key: `f_${f}`, label: t(FACTOR_LABEL[f]), pdfLabel: FACTOR_LABEL[f], numeric: true })),
    { key: 'missing', label: t('Missing fields'), pdfLabel: 'Missing fields' },
  ];
  const exportRows = rows.map((r, i) => {
    const p = playerOf(r);
    return {
      rank: i + 1, name: r.name, age: rankAge(p.dob, today) ?? '', position: p.primaryPosition || '', club: p.currentClub || '',
      pipeline: tl(CATEGORY_LABELS[categoryFromPlayer(p)]), score: r.score, coverage: pctText(r.coverage), lowData: r.lowData ? t('Yes') : '',
      ...Object.fromEntries(r.factors.map((f) => [`f_${f.factor}`, f.value === null ? '' : f.points])),
      missing: r.missing.map((m) => t(MISSING_LABEL[m] || m)).join(listSep()),
    };
  });

  return (
    <div className="table-page">
      <style>{STYLE}</style>
      <PageHeader
        title={t('Prospect ranking')}
        subtitle={t('Candidates in tracking and in process, by a plain weighted sum of their stored fields. No model.')}
        action={(
          <div>
            {canWeigh && (
              <button ref={weightsBtn} type="button" className={`btn ${draft ? 'btn-secondary' : 'btn-ghost'} btn-sm`} style={{ height: 36 }}
                aria-expanded={!!draft} aria-label={t('Weights')} title={t('Weights')} onClick={() => (draft ? closeWeights() : setDraft({ ...info.weights }))}>
                <Icon name="sliders" size={13} /><span className="btn-text">{t('Weights')}</span>
              </button>
            )}
            <ExportMenu filename="Prospect ranking" title={t('Prospect ranking')}
              subtitle={[chosenReq && reqLabel(chosenReq), position, maxAge && t('Up to {n}', { n: maxAge }), pipeline !== ALL && tl(CATEGORY_LABELS[pipeline])].filter(Boolean).join('  ·  ')}
              columns={exportCols} rows={exportRows} />
          </div>
        )}
      >
        <div className="filter-bar" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <ChipGroup options={[ALL, ...CATEGORIES]} labels={[t('All'), ...CATEGORIES.map((c) => tl(CATEGORY_LABELS[c]))]} value={pipeline} onChange={setPipeline} required />
          <div className="filter-cell" style={{ minWidth: 140 }}>
            <select value={position} onChange={(e) => setPosition(e.target.value)} aria-label={t('Position')}>
              <option value="">{t('All positions')}</option>
              {POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div className="filter-cell" style={{ minWidth: 140 }}>
            <select value={maxAge} onChange={(e) => setMaxAge(e.target.value)} aria-label={t('Max age')}>
              <option value="">{t('Any age')}</option>
              {AGE_STEPS.map((a) => <option key={a} value={a}>{t('Up to {n}', { n: a })}</option>)}
            </select>
          </div>
          <div className="filter-cell" style={{ minWidth: 200, maxInlineSize: 280 }}>
            <select value={requirementId} onChange={(e) => setRequirementId(e.target.value)} aria-label={t('Requirement')}>
              <option value="">{t('All open requests')}</option>
              {openReqs.map((r) => <option key={r.id} value={r.id}>{reqLabel(r)}</option>)}
            </select>
          </div>
        </div>
      </PageHeader>

      <div className="form-hint" style={{ margin: '0 0 12px' }}>
        {chosenReq
          ? <>{t('Ranked for this request: only the players it takes, in its position.')}{' '}</>
          : null}
        {t('An unknown factor is left out and the others are rescaled; coverage shows how much was known.')}{' '}
        <span className="bidi">{t('Weights')}: {RANK_FACTORS.map((f) => `${t(FACTOR_LABEL[f])} ${weights[f]}`).join(' · ')}</span>
        {rows.length >= RANK_LIMITS.max && <> · {t('The top {n} are shown.', { n: RANK_LIMITS.max })}</>}
        {info.error && <div role="status" style={{ color: 'var(--red)', marginTop: 4 }}>{t('The saved weights could not be read; the defaults are shown.')}</div>}
      </div>

      {draft && canWeigh && (
        <WeightsPanel draft={draft} setDraft={setDraft} info={info} saving={saving} onSave={save} onClose={closeWeights} />
      )}

      {!players || !weightsReady ? <Skeleton rows={8} /> : !rows.length ? (
        <Empty message={filtered ? t('No candidate matches these filters.') : t('No candidates in tracking or in process.')} />
      ) : (
        <>
          <div className="mobile-cards">
            {rows.map((r, i) => {
              const p = playerOf(r);
              const age = rankAge(p.dob, today);
              return (
                <div key={r.id} className="m-card" role="button" tabIndex={0} data-why={r.id} aria-haspopup="dialog"
                  onClick={(e) => openWhy(r.id, e.currentTarget)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openWhy(r.id, e.currentTarget); } }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className={`pr-rank${i < TOP_FACTORS ? ' pr-rank--top' : ''}`}>{i + 1}</span>
                    <div style={{ flex: 1, minInlineSize: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
                      <div className="m-meta">
                        {age !== null && <span>{t('Age {age}', { age })}</span>}
                        {p.primaryPosition && <span style={{ color: 'var(--gold)', fontWeight: 600 }}>{p.primaryPosition}</span>}
                        {p.currentClub && <span>{p.currentClub}</span>}
                      </div>
                    </div>
                    <ScoreCell row={r} big />
                  </div>
                  <div className="m-meta" style={{ marginTop: 8 }}>
                    <TopChips factors={top(r)} />
                  </div>
                  <div className="m-meta" style={{ marginTop: 6 }}>
                    <span className="m-sub">{t('Coverage')} {pct(r.coverage)}</span>
                    {r.lowData && <LowData />}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="card desktop-table" style={{ padding: 0 }}>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ inlineSize: 44 }}>#</th>
                    <th>{t('Player')}</th>
                    <th>{t('Age')}</th>
                    <th>{t('Pos')}</th>
                    <th>{t('Club')}</th>
                    <th>{t('Score')}</th>
                    <th>{t('Factors')}</th>
                    <th>{t('Coverage')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const p = playerOf(r);
                    const age = rankAge(p.dob, today);
                    return (
                      <tr key={r.id} onClick={(e) => openWhy(r.id, e.currentTarget.querySelector('[data-why]'))} style={{ cursor: 'pointer' }} title={t('Why this score')}>
                        <td><span className={`pr-rank${i < TOP_FACTORS ? ' pr-rank--top' : ''}`}>{i + 1}</span></td>
                        <td>
                          <Link to={`/players/${r.id}`} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 600, color: 'var(--text-1)' }}>{r.name}</Link>
                          <div className="m-sub">{[tl(CATEGORY_LABELS[categoryFromPlayer(p)]), tl(STAGE_LABELS[stageOfPlayer(p)])].filter(Boolean).join(' · ')}</div>
                        </td>
                        <td className="ltr" style={{ textAlign: 'start' }}>{age ?? '—'}</td>
                        <td style={{ color: 'var(--gold)', fontWeight: 600 }}>{p.primaryPosition || '—'}</td>
                        <td><bdi>{p.currentClub || '—'}</bdi></td>
                        <td>
                          {/* The row's way in for the keyboard: the score opens "why this score". */}
                          <button type="button" className="pr-why-btn" data-why={r.id} aria-label={`${t('Why this score')}: ${r.name}, ${fmt1(r.score)}`}
                            aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); openWhy(r.id, e.currentTarget); }}>
                            <ScoreCell row={r} />
                          </button>
                        </td>
                        <td>
                          <div className="pr-factors">
                            <FactorBars factors={r.factors} />
                            <div className="pr-factors-top"><TopChips factors={top(r)} /></div>
                          </div>
                        </td>
                        <td><Coverage row={r} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {opened && <WhyModal row={opened} player={playerOf(opened)} canEdit={canEdit} onClose={closeWhy} />}
    </div>
  );
}
