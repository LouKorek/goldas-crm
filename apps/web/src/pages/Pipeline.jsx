import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams, Link, useLocation, useNavigate } from 'react-router-dom';
import { listenCollection, updateDoc_, deleteDoc_, restoreDoc_, PATHS } from 'lib/db';
import { listenPlayers, addPlayer, updatePlayer, promoteToRepresented } from 'data/players';
import { listenContacts, clubContactsOf } from 'data/contacts';
import { openDeal, closeDeal, listenDeals } from 'data/deals';
import { POSITIONS, FOOT_OPTIONS, NAT_TEAM_STATUS, natTeamStatusOf, PIPELINE_STATUS, PIPELINE_STATUS_COLORS,
         COUNTRIES, calcAge, fmtDate, isEuropean, formatPhone, flagEmoji } from 'lib/constants';
import { Modal, Field, ChipGroup, CountrySelect, DateInput, SortTh, SearchInput,
         FilterBar, PageHeader, Empty, Spinner, ExportMenu, useConfirm,
         PhoneActions, NumberInput, RowActions, ActionBtn } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import { toast } from 'components/ui/UI';
import { useRole } from 'lib/roleContext';
import { t, tv, tl, locale } from 'lib/i18n';
import { DEAL_STAGE_LABELS, CATEGORY_LABELS, resolveAgeGroup, isYouthAge } from '@goldas/domain';
import AgeGroupField from 'components/ui/AgeGroupField';

// ── Nationality flags (matches the Represented screen) ────────────
const CC = {'Afghanistan':'AFG','Albania':'ALB','Algeria':'ALG','Argentina':'ARG','Armenia':'ARM','Australia':'AUS','Austria':'AUT','Azerbaijan':'AZE','Bahrain':'BHR','Belgium':'BEL','Bolivia':'BOL','Bosnia and Herzegovina':'BIH','Brazil':'BRA','Bulgaria':'BUL','Cameroon':'CMR','Canada':'CAN','Chile':'CHI','China':'CHN','Colombia':'COL','Congo':'CGO','Costa Rica':'CRC','Croatia':'CRO','Cyprus':'CYP','Czech Republic':'CZE','Denmark':'DEN','DR Congo':'COD','Ecuador':'ECU','Egypt':'EGY','El Salvador':'SLV','England':'ENG','Estonia':'EST','Ethiopia':'ETH','Finland':'FIN','France':'FRA','Gabon':'GAB','Georgia':'GEO','Germany':'GER','Ghana':'GHA','Greece':'GRE','Guatemala':'GUA','Honduras':'HON','Hungary':'HUN','Iceland':'ISL','India':'IND','Indonesia':'IDN','Iran':'IRN','Iraq':'IRQ','Ireland':'IRL','Israel':'ISR','Italy':'ITA','Ivory Coast':'CIV','Jamaica':'JAM','Japan':'JPN','Jordan':'JOR','Kazakhstan':'KAZ','Kenya':'KEN','Kosovo':'XKX','Kuwait':'KUW','Latvia':'LAT','Lebanon':'LIB','Libya':'LBA','Lithuania':'LTU','Luxembourg':'LUX','Malaysia':'MAS','Mali':'MLI','Malta':'MLT','Mexico':'MEX','Moldova':'MDA','Morocco':'MAR','Netherlands':'NED','New Zealand':'NZL','Nigeria':'NGR','North Macedonia':'MKD','Northern Ireland':'NIR','Norway':'NOR','Oman':'OMA','Pakistan':'PAK','Palestine':'PLE','Panama':'PAN','Paraguay':'PAR','Peru':'PER','Philippines':'PHI','Poland':'POL','Portugal':'POR','Qatar':'QAT','Romania':'ROU','Russia':'RUS','Rwanda':'RWA','Saudi Arabia':'KSA','Scotland':'SCO','Senegal':'SEN','Serbia':'SRB','Slovakia':'SVK','Slovenia':'SVN','South Africa':'RSA','South Korea':'KOR','Spain':'ESP','Sri Lanka':'SRI','Sudan':'SDN','Sweden':'SWE','Switzerland':'SUI','Syria':'SYR','Tanzania':'TAN','Thailand':'THA','Tunisia':'TUN','Turkey':'TUR','Uganda':'UGA','Ukraine':'UKR','United Arab Emirates':'UAE','United Kingdom':'GBR','United States':'USA','Uruguay':'URU','Uzbekistan':'UZB','Venezuela':'VEN','Vietnam':'VIE','Wales':'WAL','Zimbabwe':'ZIM'};
const cc = (n) => CC[n] || (n||'').slice(0,3).toUpperCase();

function NatFlags({ nats=[] }) {
  if (!nats.length) return <span style={{color:'var(--text-3)'}}>—</span>;
  return (
    <div style={{display:'flex',gap:4,flexWrap:'wrap',width:76}}>
      {nats.filter(Boolean).map(n=>(
        <span key={n} title={n} style={{background:'var(--surface-3)',borderRadius: 6,padding:'2px 5px',fontSize:10,fontWeight:700,color:'var(--text-2)',border:'1px solid var(--border)',letterSpacing: 0,cursor:'default'}}>{cc(n)}</span>
      ))}
    </div>
  );
}

const CAT = { men:'Men', women:'Women', youth:'Youth', jewish:'Jewish abroad' };
// The market's scopes. "All" is /market/prospects; each market has its own
// route. Every way into the market (rail, sub-menu, phone "More", these
// chips, search) lands on this one screen, so a market always looks the same.
export const SCOPES = ['all', 'men', 'women', 'youth', 'jewish'];
export const scopePath = (c) => (!c || c === 'all' ? '/market/prospects' : `/pipeline/${c}`);
const stageLabel = (s) => (DEAL_STAGE_LABELS[s] ? tl({ he: DEAL_STAGE_LABELS[s], en: s }) : s);

export const AgeGroupChip = ({ player, size = 9 }) => {
  if (!player?.dob || !isYouthAge(player.dob)) return null;
  const g = resolveAgeGroup(player);
  if (!g) return null;
  return <span title={t('Age group')} style={{ background: 'var(--blue-bg)', border: '1px solid var(--blue-bg)', color: 'var(--blue)', fontSize: size, fontWeight: 700, padding: '1px 5px', whiteSpace: 'nowrap' }}>{tl(g)}{player.ageGroupOverride ? ' ✎' : ''}</span>;
};

const MarketTag = ({ p }) => <span style={{ fontSize: 10, fontWeight: 700, color: CAT_COLOR[p.category] || 'var(--text-3)', whiteSpace: 'nowrap' }}>{tl(CATEGORY_LABELS[p.category]) || p.category}</span>;
const CAT_EMOJI = { men:'🏃', women:'🏃‍♀️', youth:'🌱', jewish:'✡️' };
const CAT_COLOR = { men:'var(--green-ok)', women:'var(--pink)', youth:'var(--blue)', jewish:'var(--purple)' };


const EMPTY = {
  status:'Not Contacted', playerName:'', profileLink:'', videoLink:'',
  agentName:'', agentPhone:'', nationalities:[], dob:'',
  primaryPosition:'', secondaryPositions:[], height:'', foot:'',
  currentClub:'', currentClubIsYouth:false, leagueCountry:'', leagueTier:'',
  leagueManual:'', leagueMode:'select',
  natTeamStatus:'', natTeamCountry:'', transferFee:'', salary:'', notes:'',
};

// ── Player Card ──────────────────────────────────────────────────
// The exact block Lou pastes into WhatsApp and email. Lines that have no
// value are dropped entirely rather than printed with a dash, so a sparse
// record still reads as a finished card.
const FOOT_LETTER = { Right: 'R', Left: 'L', Both: 'B' };

// youtu.be/ID and any watch URL carrying extra params both collapse to the
// canonical form; the scheme is kept because messengers need it to linkify.
function videoUrl(raw) {
  const v = (raw || '').trim();
  if (!v) return '';
  const id = v.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{6,})/);
  if (id) return `https://youtube.com/watch?v=${id[1]}`;
  return /^https?:\/\//.test(v) ? v : `https://${v}`;
}

// Transfermarkt goes in bare — no scheme, no www.
const bareUrl = (raw) => (raw || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '');

function nationalTeamLine(player) {
  const country = player.natTeamCountry || (player.nationalities || [])[0] || '';
  const st = natTeamStatusOf(player.natTeamStatus);
  if (!country || !st) return '';
  const former = st.startsWith('Former') ? 'Former ' : '';
  const youth  = st.endsWith('Youth') ? ' Youth' : '';
  return `${former}${country}${youth}`;
}

function buildCard(player, category) {
  const runner = category === 'women' ? '\u{1F3C3}\u200D\u2640\uFE0F' : '\u{1F3C3}\u200D\u2642\uFE0F';

  const nats = (player.nationalities || []).filter(Boolean)
    .map(n => `${n}${flagEmoji(n) ? ` ${flagEmoji(n)}` : ''}`).join(' ');

  const age = calcAge(player.dob);
  const dob = player.dob
    ? new Date(player.dob).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : '';

  const league = player.leagueMode === 'manual'
    ? (player.leagueManual || '')
    : [player.leagueCountry, (player.leagueTier || '').replace('Tier ', '')].filter(Boolean).join(' ');
  const club = player.currentClub
    ? `${player.currentClub}${league ? ` (${league})` : ''}`
    : 'Free Agent';

  const positions = [player.primaryPosition, ...(player.secondaryPositions || [])]
    .filter(Boolean).join(' / ');

  const heightM = player.height ? `${(Number(player.height) / 100).toFixed(2)}m` : '';
  const natTeam = nationalTeamLine(player);
  const video   = videoUrl(player.videoLink);
  const profile = bareUrl(player.profileLink);

  const facts = [
    nats       && `\u{1F30D} ${nats}`,
    dob        && `\u{1F5D3}\uFE0F ${dob}${age ? ` (${age})` : ''}`,
    `\u{1F530} ${club}`,
    natTeam    && `\u{1F3DF}\uFE0F ${natTeam}`,
    positions  && `\u{1F4CD} ${positions}`,
    heightM    && `\u{1F4CF} ${heightM}`,
    player.foot && `\u{1F9B5} ${FOOT_LETTER[player.foot] || player.foot}`,
  ].filter(Boolean);

  return [
    `*${player.playerName || ''}* ${runner}`,
    '',
    ...facts,
    ...(video   ? ['', `\u{1F4FC} ${video}`] : []),
    ...(profile ? ['', `\u{1F464} ${profile}`] : []),
  ].join('\n');
}

function PlayerCardModal({ player, category, onClose }) {
  const card = buildCard(player, category);
  const [copied, setCopied] = useState(false);
  const [pdfing, setPdfing] = useState(false);
  // Only offered where the OS can actually take a file — desktop browsers
  // would otherwise show a button that silently downloads instead.
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    let alive = true;
    import('lib/playerCv').then(m => { if (alive) setCanShare(m.canSharePdf()); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const copy = () => {
    navigator.clipboard.writeText(card).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  };
  const pdf = async (share) => {
    setPdfing(true);
    try {
      const mod = await import('lib/playerCv');
      await mod.exportPlayerCv(player, category, { share });
    } catch (e) { toast.error(t("Could not build the PDF.")); }
    finally { setPdfing(false); }
  };

  return (
    <Modal title={t("Player Card")} onClose={onClose} footer={<>
      {canShare && (
        <button className="btn btn-ghost" onClick={() => pdf(true)} disabled={pdfing}>{t("Share PDF")}</button>
      )}
      <button className="btn btn-ghost" onClick={() => pdf(false)} disabled={pdfing}>
        {pdfing ? 'Building…' : 'Export PDF'}
      </button>
      <button className="btn btn-primary" onClick={copy}>{copied ? 'Copied!' : 'Copy Card'}</button>
    </>}>
      <pre style={{
        background: 'var(--surface-3)', border: '1px solid var(--border)', borderRadius: 6,
        color: 'var(--text-1)', fontFamily: 'monospace', fontSize: 13, lineHeight: 1.7,
        padding: 16, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      }}>{card}</pre>
    </Modal>
  );
}


// ─── Linked clubs ────────────────────────────────────────────────
// Inline cell shown for the four club-related pipeline statuses
// (Offered, Negotiation, Draft Signed, Contract Signed). Lets the
// user link any number of clubs (sourced from the Contacts collection
// with duplicates collapsed), mark a previously-linked club as no
// longer relevant (moves it to a Previous Clubs sub-section, keeping
// the audit trail), and re-activate it later.
const CLUB_RELATED_STATUSES = new Set([
  'Offered to Club', 'Negotiation', 'Draft Signed', 'Contract Signed',
]);

function LinkedClubsCell({ player, path, clubOptions, canEdit }) {
  const [open, setOpen]     = useState(false);
  const [adding, setAdding] = useState('');
  const [showPrev, setShowPrev] = useState(false);
  const btnRef    = useRef(null);
  const popRef    = useRef(null);
  const [pos, setPos] = useState({ top: 0, insetInlineStart: 0 });

  const linked   = Array.isArray(player.linkedClubs)   ? player.linkedClubs   : [];
  const previous = Array.isArray(player.previousClubs) ? player.previousClubs : [];

  // Position the popover under the trigger, clamped to viewport.
  useEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const popW = 280;
    let left = r.left;
    if (left + popW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - popW - 8);
    setPos({ top: r.bottom + 6, left });
  }, [open]);

  // Click-outside / Escape → close.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (popRef.current?.contains(e.target)) return;
      if (btnRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('touchstart', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('touchstart', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Hide the cell entirely for non-club statuses — keeps the row tidy.
  if (!CLUB_RELATED_STATUSES.has(player.status)) {
    return <span style={{ color: 'var(--text-mute)', fontSize: 10 }}>—</span>;
  }

  const persist = async (next) => {
    try { await updateDoc_(path, player.id, next); }
    catch (e) { toast.error(e.message || 'Could not save linked clubs.'); }
  };
  // A linked club is a deal: linking opens one, marking it not relevant closes it.
  const dealOpen  = (clubName) => openDeal(player, { clubName }, player.status).catch(() => {});
  const dealClose = (clubName) => new Promise((resolve) => {
    const un = listenDeals({ playerId: player.id, clubName, open: true }, async (ds) => {
      un(); await Promise.all(ds.map((d) => closeDeal(d, 'המועדון סומן כלא רלוונטי').catch(() => {}))); resolve();
    });
  });

  const addClub = async (name) => {
    const trimmed = (name || '').trim();
    if (!trimmed) return;
    // Refuse duplicates against currently linked (case-insensitive).
    if (linked.some(c => (c.clubName || '').toLowerCase() === trimmed.toLowerCase())) {
      toast.error(`${trimmed} is already linked.`); return;
    }
    // If it's in Previous Clubs, move it back to Linked instead of duplicating.
    const prevIdx = previous.findIndex(c => (c.clubName || '').toLowerCase() === trimmed.toLowerCase());
    if (prevIdx !== -1) {
      const moved = { clubName: previous[prevIdx].clubName, linkedAt: new Date().toISOString() };
      await persist({
        linkedClubs:   [...linked, moved],
        previousClubs: previous.filter((_, i) => i !== prevIdx),
      });
      dealOpen(moved.clubName);
    } else {
      await persist({
        linkedClubs: [...linked, { clubName: trimmed, linkedAt: new Date().toISOString() }],
      });
      dealOpen(trimmed);
    }
    setAdding('');
  };

  const markNotRelevant = async (idx) => {
    const c = linked[idx];
    if (!c) return;
    await persist({
      linkedClubs:   linked.filter((_, i) => i !== idx),
      previousClubs: [...previous, { ...c, markedAt: new Date().toISOString() }],
    });
    dealClose(c.clubName);
  };

  const reactivate = async (idx) => {
    const c = previous[idx];
    if (!c) return;
    if (linked.some(l => (l.clubName || '').toLowerCase() === (c.clubName || '').toLowerCase())) {
      toast.error(`${c.clubName} is already linked.`); return;
    }
    await persist({
      linkedClubs:   [...linked, { clubName: c.clubName, linkedAt: new Date().toISOString() }],
      previousClubs: previous.filter((_, i) => i !== idx),
    });
    dealOpen(c.clubName);
  };

  const remove = async (idx, which) => {
    if (which === 'linked') {
      const c = linked[idx];
      await persist({ linkedClubs: linked.filter((_, i) => i !== idx) });
      if (c) dealClose(c.clubName);
    } else {
      await persist({ previousClubs: previous.filter((_, i) => i !== idx) });
    }
  };

  // Suggestions exclude clubs already linked.
  const suggestions = clubOptions.filter(
    c => !linked.some(l => (l.clubName || '').toLowerCase() === c.toLowerCase())
  );

  return (
    <>
      <button ref={btnRef} type="button"
        onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
        title={`${linked.length} linked${previous.length ? ` · ${previous.length} previous` : ''}`}
        style={{
          background: linked.length ? 'var(--green-bg)' : 'var(--amber-bg)',
          border: `1px solid ${linked.length ? 'var(--green-bg)' : 'var(--amber-bg)'}`,
          color: linked.length ? 'var(--green-ok)' : 'var(--gold)',
          borderRadius: 6, padding: '3px 8px', fontSize: 10, fontWeight: 700,
          cursor: 'pointer', whiteSpace: 'nowrap', lineHeight: 1.3,
        }}>
        {linked.length}{previous.length ? ` · ${previous.length}↩` : ''}
      </button>

      {open && (
        <div ref={popRef}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed', top: pos.top, left: pos.left,
            width: 280, maxHeight: '70vh', overflowY: 'auto',
            background: 'var(--surface-2)', border: '1px solid var(--border-2)',
            borderRadius: 6, boxShadow: '0 14px 40px rgba(0,0,0,0.55)',
            padding: 12, zIndex: 200, fontSize: 12,
          }}>
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <strong style={{ fontSize: 12, color: 'var(--gold)' }}>{t("Linked Clubs")}</strong>
            <button type="button" onClick={() => setOpen(false)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-2)', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: 4 }}>×</button>
          </div>

          {/* Add club */}
          {canEdit && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                <select value={adding} onChange={e => setAdding(e.target.value)}
                  style={{ flex: 1, minWidth: 0, fontSize: 11, height: 30, padding: '0 6px' }}>
                  <option value="">{t("— Select from contacts —")}</option>
                  {suggestions.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <button type="button" onClick={() => addClub(adding)}
                  disabled={!adding}
                  style={{
                    flexShrink: 0, height: 30, padding: '0 10px', borderRadius: 6,
                    background: adding ? 'var(--gold)' : 'var(--surface-3)',
                    color: adding ? 'var(--on-accent)' : 'var(--text-3)',
                    border: 'none', cursor: adding ? 'pointer' : 'not-allowed',
                    fontSize: 11, fontWeight: 700,
                  }}>{t("Link")}</button>
              </div>
              <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
                {t("Not in the list? Add the club in Contacts first.")}
              </div>
            </div>
          )}

          {/* Currently linked clubs */}
          {linked.length === 0 ? (
            <div style={{ color: 'var(--text-3)', fontStyle: 'italic', padding: '4px 0' }}>
              {t("No clubs linked yet.")}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
              {linked.map((c, i) => (
                <div key={i} style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  background: 'var(--green-bg)', borderRadius: 6, padding: '5px 8px',
                  border: '1px solid var(--green-bg)',
                }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-1)' }}>
                    {c.clubName}
                  </span>
                  {canEdit && (
                    <>
                      <button type="button" onClick={() => markNotRelevant(i)}
                        title={t("Move to Previous Clubs (no longer relevant)")}
                        style={{
                          flexShrink: 0, padding: '2px 6px', fontSize: 10, fontWeight: 600,
                          background: 'rgba(229,181,71,0.15)', color: 'var(--amber)',
                          border: '1px solid rgba(229,181,71,0.3)', borderRadius: 6,
                          cursor: 'pointer', whiteSpace: 'nowrap',
                        }}>{t("Not relevant")}</button>
                      <button type="button" onClick={() => remove(i, 'linked')}
                        title={t("Remove entirely")}
                        style={{
                          flexShrink: 0, padding: '2px 6px', fontSize: 11,
                          background: 'transparent', color: 'var(--text-3)',
                          border: 'none', cursor: 'pointer',
                        }}>×</button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Previous clubs */}
          {previous.length > 0 && (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 6 }}>
              <button type="button" onClick={() => setShowPrev(v => !v)}
                style={{
                  width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  background: 'transparent', border: 'none', color: 'var(--text-3)', cursor: 'pointer',
                  padding: '4px 0', fontSize: 11, fontStyle: 'italic',
                }}>
                <span>{t("Previous clubs (")}{previous.length})</span>
                <span>{showPrev ? '▲' : '▼'}</span>
              </button>
              {showPrev && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6, opacity: 0.85 }}>
                  {previous.map((c, i) => (
                    <div key={i} style={{
                      display: 'flex', alignItems: 'center', gap: 6,
                      background: 'var(--red-bg)', borderRadius: 6, padding: '5px 8px',
                      border: '1px dashed var(--red-bg)',
                    }}>
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-2)', textDecoration: 'line-through', textDecorationColor: 'var(--red-bg)' }}>
                        {c.clubName}
                      </span>
                      {canEdit && (
                        <>
                          <button type="button" onClick={() => reactivate(i)}
                            title={t("Move back to Linked")}
                            style={{
                              flexShrink: 0, padding: '2px 6px', fontSize: 10, fontWeight: 600,
                              background: 'var(--green-bg)', color: 'var(--green-ok)',
                              border: '1px solid var(--green-bg)', borderRadius: 6,
                              cursor: 'pointer', whiteSpace: 'nowrap',
                            }}>{t("Reactivate")}</button>
                          <button type="button" onClick={() => remove(i, 'previous')}
                            title={t("Remove from history")}
                            style={{
                              flexShrink: 0, padding: '2px 6px', fontSize: 11,
                              background: 'transparent', color: 'var(--text-3)',
                              border: 'none', cursor: 'pointer',
                            }}>×</button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

export default function Pipeline({ category = null }) {
  const all = !category;
  const path     = PATHS.PLAYERS;   // one collection; this screen shows the category's candidates

  // TM Watch badge (Jewish screen only) — count of new Transfermarkt candidates.
  const [tmNew, setTmNew] = useState(0);
  useEffect(() => {
    if (category !== 'jewish') { setTmNew(0); return; }
    return listenCollection(PATHS.TM_WATCH, (d) => setTmNew(d.filter(x => x.status === 'new').length));
  }, [category]);
  const label    = all ? t('Candidates') : t(CAT[category]);
  const color    = CAT_COLOR[category];

  const [items, setItems]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal]   = useState(null);
  const [form, setForm]     = useState(EMPTY);
  const [cardFor, setCardFor] = useState(null);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({});
  const [sort, setSort]     = useState({ field:'primaryPosition', dir:'asc' });
  const [view, setView] = useState(() => { try { return localStorage.getItem('market-view') || 'table'; } catch { return 'table'; } });
  useEffect(() => { try { localStorage.setItem('market-view', view); } catch { /* private mode */ } }, [view]);
  const { confirm, dialog } = useConfirm();
  const { canEdit, isAdmin } = useRole();
  const [searchParams] = useSearchParams();

  // Apply a status filter coming from the URL (e.g. from a Dashboard drill-down
  // click — /pipeline/men?status=Mandate%20Received). Runs whenever the
  // category or query string changes.
  useEffect(() => {
    const s = searchParams.get('status');
    if (s) setFilters(f => ({ ...f, status: s }));
  }, [category, searchParams]);

  useEffect(() => {
    setLoading(true);
    return listenPlayers({ category: category || undefined, notStage: 'represented' }, (data) => {
      setItems(data); setLoading(false);
    });
  }, [category]);

  // Contacts feed the LinkedClubsCell dropdown — deduplicated by clubName
  // (case-insensitive, trimmed) and sorted alphabetically.
  const [contacts, setContacts] = useState([]);
  // Club contacts only: an agency's name is not a club to link a player to.
  useEffect(() => listenContacts((rows) => setContacts(clubContactsOf(rows))), []);
  const clubOptions = useMemo(() => {
    const seen = new Map();
    contacts.forEach(c => {
      const name = (c.clubName || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, name);
    });
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [contacts]);

  const s = (k) => (v) => { setForm(p => ({...p,[k]:v})); setIsDirty(true); };
  const f = (k) => form[k] ?? '';

  const league = form.leagueMode==='manual' ? form.leagueManual
    : (form.leagueCountry&&form.leagueTier ? `${form.leagueCountry} ${form.leagueTier.replace('Tier ','')}` : '');

  const openAdd  = () => { setForm({...EMPTY, category: category || 'men'}); setModal('add'); setIsDirty(false); };
  // Legacy 'None' is dropped on the way into the form, so simply
  // re-saving a candidate clears it for good.
  const openEdit = (p) => { setForm({...EMPTY,...p,natTeamStatus:natTeamStatusOf(p.natTeamStatus)}); setModal({edit:p}); setIsDirty(false); };

  // Router state from search / Player 360: { add }, { editId }, { focus }.
  const location = useLocation();
  const navigate = useNavigate();
  // { back: true } means the form was opened from the player's card: once it
  // closes (saved or cancelled) we go back to that card instead of leaving
  // the user on this list, which they never asked for.
  const backOnClose = useRef(false);
  const closeModal = () => {
    setModal(null);
    if (backOnClose.current) { backOnClose.current = false; navigate(-1); }
  };
  useEffect(() => {
    const st = location.state;
    if (!st) return;
    const clear = () => navigate(location.pathname + location.search, { replace: true, state: null });
    if (st.add && canEdit) { openAdd(); clear(); }
    else if ((st.editId || st.focus) && items.length) {
      const p = items.find((x) => x.id === (st.editId || st.focus));
      if (p) { if (st.editId && canEdit) { backOnClose.current = !!st.back; openEdit(p); } else setSearch(p.playerName || ''); clear(); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, items.length]);

  const validate = () => {
    if (!form.playerName.trim()) return 'Player name is required.';
    if (form.height) {
      const h = parseInt(form.height, 10);
      if (isNaN(h) || h < 130 || h > 225) return 'Height must be between 130 and 225 cm.';
    }
    const existing = items.filter(p => modal?.edit?.id !== p.id);
    if (existing.some(p => p.playerName.trim().toLowerCase() === form.playerName.trim().toLowerCase() && p.dob === form.dob && p.primaryPosition === form.primaryPosition))
      return 'An identical player already exists. Please change at least one detail.';
    return null;
  };

  const save = async () => {
    const err = validate();
    if (err) { toast.error(err); return; }
    setSaving(true);
    try {
      const data = {...form, league};
      if (modal==='add') {
        await addPlayer(data, { category: form.category || category || 'men', stage: 'tracking' });
        toast.success(`"${form.playerName}" added!`);
      } else {
        await updatePlayer(modal.edit.id, data, modal.edit);
        toast.success(t("Updated."));
      }
      closeModal();
    } catch(e) {
      toast.error(e.message || "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const del = async (p) => {
    const ok = await confirm(`Delete "${p.playerName}"?`);
    if (!ok) return;
    await deleteDoc_(path, p.id);
    toast.success(t("Moved to the recycle bin."), { undo: () => restoreDoc_(path, p.id) });
  };

  // Candidate -> represented in one click; the record keeps everything.
  const promote = async (p) => {
    const ok = await confirm(`Make "${p.playerName}" a represented player? The record moves to the Represented screen with all its details.`, { confirmLabel: t("Promote") });
    if (!ok) return;
    try { await promoteToRepresented(p); toast.success(`${p.playerName} is now represented.`); }
    catch (e) { toast.error(e.message || 'Could not promote.'); }
  };

  // Sort order: Position → Name
  let data = items.filter(p => {
    if (p.deletedAt) return false;
    // A market shows all its candidates, as it always did; "Hide not
    // relevant" is an opt-in (hiding them by default emptied whole markets).
    if (filters.hideGone && p.stage === 'not_relevant') return false;
    if (search && !`${p.playerName} ${p.currentClub} ${p.primaryPosition} ${p.agentName}`.toLowerCase().includes(search.toLowerCase())) return false;
    if (filters.status && p.status !== filters.status) return false;
    if (filters.position && p.primaryPosition !== filters.position) return false;
    return true;
  });
  data = data.sort((a,b) => {
    const av = a[sort.field]||'', bv = b[sort.field]||'';
    return sort.dir==='asc' ? (av>bv?1:-1) : (av<bv?1:-1);
  });

  return (
    <div className="table-page">
      <PageHeader
        title={label}
        subtitle={all ? `${data.length} ${t('candidates across all markets')}` : `${data.length} ${t('players in this category')}`}
        action={
          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            {category==='jewish'&&(
              <Link to="/scouting/tm-watch" className="btn btn-secondary btn-sm"
                style={{height:36,textDecoration:'none',position:'relative'}}>
                <Icon name="social" size={12} /><span className="btn-text">{t("TM Watch")}</span>
                {tmNew>0&&<span style={{position:'absolute',top:-6,insetInlineEnd: -6,background:'var(--red)',color:'#fff',borderRadius: 6,fontSize:10,fontWeight:700,minWidth:17,height:17,display:'flex',alignItems:'center',justifyContent:'center',padding:'0 4px'}}>{tmNew}</span>}
              </Link>
            )}
            {canEdit && <button className="btn btn-primary" onClick={openAdd} style={{height:36}}><Icon name="plus" size={12} /><span className="btn-text">{t("Add Player")}</span></button>}
            <ExportMenu
              filename={label}
              title={label}
              subtitle={[
                search && `search: "${search}"`,
                filters.status && `status: ${filters.status}`,
                filters.position && `position: ${filters.position}`,
              ].filter(Boolean).join('  ·  ')}
              columns={[
                { key: 'playerName',         label: '🏃‍♂️',   pdfLabel: 'Player' },
                { key: 'dob',                label: '🗓️',     pdfLabel: 'DOB' },
                { key: 'nationalities',      label: '🌎',     pdfLabel: 'Nationalities' },
                { key: 'primaryPosition',    label: '📍',     pdfLabel: 'Position' },
                { key: 'secondaryPositions', label: '📌',     pdfLabel: 'Secondary',
                  format: (v) => Array.isArray(v) ? v.join(', ') : (v || '') },
                { key: 'foot',               label: '🦵',     pdfLabel: 'Foot' },
                { key: 'currentClub',        label: '🔰',     pdfLabel: 'Club',
                  format: (v, r) => v ? `${v}${r.league ? `  ·  ${r.league}` : ''}` : '' },
                { key: 'status',             label: '🚦',     pdfLabel: 'Status' },
                { key: 'linkedClubs',        label: '🏢',     pdfLabel: 'Linked Clubs',
                  format: (v) => Array.isArray(v) ? v.map(c => c.clubName).filter(Boolean).join(', ') : '' },
                { key: 'previousClubs',      label: '↩',      pdfLabel: 'Previous Clubs',
                  format: (v) => Array.isArray(v) ? v.map(c => c.clubName).filter(Boolean).join(', ') : '' },
                { key: 'agentName',          label: '👤',     pdfLabel: 'Agent' },
                { key: 'transferFee',        label: '💰',     pdfLabel: 'Fee' },
                { key: 'salary',             label: '💵',     pdfLabel: 'Salary' },
                { key: 'natTeamStatus',      label: '🏟️',     pdfLabel: 'National Team',
                  format: (v) => natTeamStatusOf(v) },
                { key: 'profileLink',        label: '🧑‍💼',   pdfLabel: 'Profile',
                  format: (v) => v ? { text: t("Profile"), url: v.startsWith('http') ? v : 'https://' + v } : '' },
                { key: 'videoLink',          label: '📹',     pdfLabel: 'Video',
                  format: (v) => v ? { text: t("Video"),   url: v.startsWith('http') ? v : 'https://' + v } : '' },
              ]}
              rows={data}
            />
            <div style={{height:36,display:'flex',alignItems:'center'}}>
              <SearchInput value={search} onChange={setSearch} placeholder={t("Search...")} />
            </div>
          </div>
        }
      >
        <div className="market-toolbar">
          <div className="mt-scopes"><ChipGroup options={SCOPES} labels={SCOPES.map(c => c==='all' ? t('All') : t(CAT[c]))} value={category||'all'}
            onChange={(c) => navigate(scopePath(c) + location.search)} required /></div>
          <div className="mt-view"><ChipGroup options={['table','board']} labels={[t('Table'),t('Board')]} value={view} onChange={setView} required /></div>
          <FilterBar filters={filters} setFilters={setFilters} options={[
            { key:'status', label:t("Status"), values:PIPELINE_STATUS },
            { key:'position', label:t("Position"), values:POSITIONS },
          ]} />
          <button type="button" className={`chip mt-gone${filters.hideGone ? ' active' : ''}`} onClick={() => setFilters((x) => ({ ...x, hideGone: !x.hideGone }))}>{t('Hide not relevant')}</button>
        </div>
      </PageHeader>

      {loading ? (
        <div style={{display:'flex',justifyContent:'center',padding:60}}><Spinner size={36}/></div>
      ) : data.length === 0 ? (
        <Empty  message={search||Object.values(filters).some(Boolean)?t('No players match your search.'):(all?t('No candidates match.'):t('No players in this category yet.'))}
          action={canEdit&&!search&&!Object.values(filters).some(Boolean)&&<button className="btn btn-primary" onClick={openAdd}><Icon name="plus" size={12} /><span className="btn-text">{t("Add Player")}</span></button>} />
      ) : view === 'board' ? (
        <div style={{ display: 'grid', gridAutoFlow: 'column', gridAutoColumns: 'minmax(210px, 1fr)', gap: 12, overflowX: 'auto', paddingBottom: 12 }}>
          {PIPELINE_STATUS.map((st) => {
            const col = data.filter((p) => (p.status || 'Not Contacted') === st);
            if (!col.length && st === 'Not Relevant') return null;
            return (
              <div key={st}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginBottom: 8, paddingBottom: 6, borderBottom: '2px solid var(--border-2)' }}>
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{stageLabel(st)}</span><span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--gold)' }}>{col.length}</span>
                </div>
                {col.map((p) => (
                  <button key={p.id} type="button" className="card" onClick={() => setCardFor(p)} style={{ display: 'block', width: '100%', textAlign: 'start', padding: '9px 11px', marginBottom: 8, cursor: 'pointer', borderInlineStart: `3px solid ${CAT_COLOR[p.category] || 'var(--gold)'}`, background: 'var(--card)', color: 'inherit', font: 'inherit' }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{p.playerName}</div>
                    <div className="bidi" style={{ fontSize: 11.5, color: 'var(--text-2)', marginTop: 2 }}>{[tv(p.primaryPosition), p.dob ? calcAge(p.dob) : null, p.currentClub].filter(Boolean).join(' · ')}</div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 4, alignItems: 'center' }}>{all && <MarketTag p={p} />}<AgeGroupChip player={p} /></div>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <>
        <div className="mobile-cards">
          {data.map(p=>{
            const pIsEU=isEuropean(p.nationalities||[]);
            const dobDisplay=p.dob?`${fmtDate(p.dob)} (${calcAge(p.dob)})`:'';
            const sc=PIPELINE_STATUS_COLORS[p.status]||{bg:'var(--surface-3)',text:'var(--text-2)'};
            return (
              <div key={p.id} className="m-card" onClick={()=>setCardFor(p)}>
                <div style={{display:'flex',alignItems:'flex-start',gap:8}}>
                  <div style={{flex:1,minWidth:0}}>
                    <span style={{fontWeight:600,fontSize:14.5}}>{p.playerName}</span>
                    {p.height&&<span className="m-sub" style={{marginInlineStart:6}}>{p.height} {t("cm")}</span>}
                    {all&&<span style={{marginInlineStart:6}}><MarketTag p={p} /></span>}
                  </div>
                  {p.status&&<span style={{background:sc.bg,color:sc.text,borderRadius: 6,fontSize:10,fontWeight:600,lineHeight:1.25,padding:'3px 8px',flexShrink:0,textAlign:'center',maxWidth:110}}>{stageLabel(p.status)}</span>}
                </div>
                <div className="m-meta" style={{marginTop:5}}>
                  {p.primaryPosition&&<span style={{color:'var(--gold)',fontWeight:600}}>{p.primaryPosition}</span>}
                  {Array.isArray(p.secondaryPositions)&&p.secondaryPositions.length>0&&<span className="m-sub">({p.secondaryPositions.join(', ')})</span>}
                  {dobDisplay&&<span>{dobDisplay}</span>}
                  {p.category==='youth'&&<AgeGroupChip player={p} />}
                  {p.foot&&<span>{tv(p.foot)}</span>}
                  <span className="badge" style={{background:pIsEU?'var(--blue-bg)':'var(--red-bg)',color:pIsEU?'var(--blue)':'var(--red)',fontSize:9.5}}>{t(pIsEU?'EU':'Non-EU')}</span>
                </div>
                <div className="m-meta" style={{marginTop:5}}>
                  <bdi style={{fontWeight:500,color:'var(--text-1)'}}>{p.currentClub||t('Free')}</bdi>
                  {p.currentClubIsYouth&&<span style={{background:'var(--green-bg)',border:'1px solid var(--green-bg)',borderRadius: 6,color:'var(--green-ok)',fontSize:9,fontWeight:700,padding:'1px 5px'}}>U19</span>}
                  {p.league&&<span className="m-sub">{p.league}</span>}
                  {(p.transferFee&&p.transferFee!=='Not specified')&&<span>€{Number(p.transferFee).toLocaleString(locale())}</span>}
                  {(p.salary&&p.salary!=='Not specified')&&<span>{t('{money}/mo', { money: `€${Number(p.salary).toLocaleString(locale())}` })}</span>}
                </div>
                {(p.agentName||p.agentPhone)&&(
                  <div className="m-meta" style={{marginTop:5}} onClick={e=>e.stopPropagation()}>
                    <span>{p.agentName||'—'}</span>
                    {p.agentPhone&&<span className="m-sub ltr">{formatPhone(p.agentPhone)}</span>}
                    {p.agentPhone&&<PhoneActions phone={p.agentPhone} />}
                  </div>
                )}
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginTop:9}}>
                  <div style={{display:'flex',alignItems:'center',gap:8}} onClick={e=>e.stopPropagation()}>
                    <NatFlags nats={p.nationalities} />
                    <LinkedClubsCell player={p} path={path} clubOptions={clubOptions} canEdit={canEdit} />
                  </div>
                  <span onClick={e=>e.stopPropagation()}>
                    <RowActions
                      onEdit={canEdit?()=>openEdit(p):undefined}
                      onDelete={canEdit?()=>del(p):undefined}
                      profileUrl={p.profileLink}
                      videoUrl={p.videoLink}
                    >{canEdit && <ActionBtn icon="star" tone="gold" title={t("Promote to Represented")} onClick={()=>promote(p)} />}</RowActions>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="card desktop-table" style={{padding:0}}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{width:66}}></th>
                  <SortTh label={t("Name")} field="playerName"      sort={sort} setSort={setSort} />
                  {all && <SortTh label={t("Market")} field="category" sort={sort} setSort={setSort} />}
                  <SortTh label={t("Born")}  field="dob"             sort={sort} setSort={setSort} />
                  <th style={{textAlign:'center'}}>{t("Nat")}</th>
                  <SortTh label={t("Pos")}  field="primaryPosition" sort={sort} setSort={setSort} />
                  <th style={{textAlign:'center'}}>{t("2nd")}</th>
                  <SortTh label={t("Foot")}  field="foot"            sort={sort} setSort={setSort} />
                  <th>{t("Club")}</th>
                  <SortTh label={t("Status")}  field="status"          sort={sort} setSort={setSort} />
                  <th style={{textAlign:'center'}} title={t("Linked Clubs")}>{t("Clubs")}</th>
                  <th style={{textAlign:'center'}}>{t("Agent")}</th>
                  <th style={{textAlign:'center'}}>{t("Fee")}</th>
                  <th style={{textAlign:'center'}}>{t("Salary")}</th>
                  <SortTh label="NT"  field="natTeamStatus"   sort={sort} setSort={setSort} />
                </tr>
              </thead>
              <tbody>
                {data.map(p => {
                  const pIsEU       = isEuropean(p.nationalities||[]);
                  const footShort   = p.foot==='Right'?'R':p.foot==='Left'?'L':p.foot==='Both'?'RL':'—';
                  const dobDisplay  = p.dob?`${fmtDate(p.dob)} (${calcAge(p.dob)})`:'—';
                  return (
                  <tr key={p.id}
                    onClick={()=>setCardFor(p)}
                    style={{cursor:'pointer'}}
                    onMouseEnter={e=>e.currentTarget.style.background='var(--amber-bg)'}
                    onMouseLeave={e=>e.currentTarget.style.background=''}
                  >
                    {/* Actions — icons arranged 2-over-2; row click opens the player card */}
                    <td onClick={e => e.stopPropagation()}>
                      <RowActions
                          onEdit={canEdit?()=>openEdit(p):undefined}
                          onDelete={canEdit?()=>del(p):undefined}
                          profileUrl={p.profileLink}
                          videoUrl={p.videoLink}
                        >{canEdit && <ActionBtn icon="star" tone="gold" title={t("Promote to Represented")} onClick={()=>promote(p)} />}</RowActions>
                    </td>
                    {/* Name */}
                    <td>
                      <span style={{fontWeight:600}}>{p.playerName}</span>
                      {p.height && <div className="bidi" style={{fontSize:11,color:'var(--text-3)'}}>{p.height} {t("cm")}</div>}
                    </td>
                    {all && <td><MarketTag p={p} /></td>}
                    {/* DOB + age */}
                    <td style={{fontSize:11,color:'var(--text-2)'}}>{dobDisplay}{p.category==='youth'&&<div style={{marginTop:2}}><AgeGroupChip player={p} /></div>}</td>
                    {/* Nationalities + EU */}
                    <td>
                      <NatFlags nats={p.nationalities} />
                      <div style={{marginTop:3}}>
                        <span className="badge" style={{background:pIsEU?'var(--blue-bg)':'var(--red-bg)',color:pIsEU?'var(--blue)':'var(--red)',fontSize:10}}>
                          {t(pIsEU?'EU':'Non-EU')}
                        </span>
                      </div>
                    </td>
                    {/* Primary position */}
                    <td style={{fontWeight:500,textAlign:'center'}}>{p.primaryPosition||'—'}</td>
                    {/* Secondary positions */}
                    <td style={{fontSize:11,color:'var(--text-3)',textAlign:'center'}}>{Array.isArray(p.secondaryPositions)&&p.secondaryPositions.length>0?p.secondaryPositions.join(', '):'—'}</td>
                    {/* Foot */}
                    <td style={{fontWeight:500,fontSize:11,textAlign:'center'}}>{footShort}</td>
                    {/* Club */}
                    <td>
                      <div style={{display:'flex',alignItems:'center',gap:5}}>
                        <bdi style={{fontWeight:500}}>{p.currentClub||t('Free')}</bdi>
                        {p.currentClubIsYouth&&<span style={{background:'var(--green-bg)',border:'1px solid var(--green-bg)',borderRadius: 6,color:'var(--green-ok)',fontSize:9,fontWeight:700,padding:'1px 5px'}}>U19</span>}
                      </div>
                      <div style={{fontSize:11,color:'var(--text-3)',display:'flex',alignItems:'center',gap:4}}>
                        {p.league||''}
                        {p.currentClubIsYouth&&<span style={{background:'var(--green-bg)',border:'1px solid var(--green-bg)',borderRadius: 6,color:'var(--green-ok)',fontSize:8,fontWeight:700,padding:'0 4px'}}>U19</span>}
                      </div>
                    </td>
                    {/* Status — wraps to two lines to keep the column narrow */}
                    <td>
                      {p.status && (() => {
                        const c = PIPELINE_STATUS_COLORS[p.status] || { bg:'var(--surface-3)', text:'var(--text-2)' };
                        return (
                          <span style={{display:'inline-block',background:c.bg,color:c.text,borderRadius: 6,fontSize:10,fontWeight:600,lineHeight:1.2,padding:'3px 7px',whiteSpace:'normal',wordBreak:'keep-all',textAlign:'center',maxWidth:72}}>
                            {stageLabel(p.status)}
                          </span>
                        );
                      })()}
                    </td>
                    {/* Linked clubs (only visible for the 4 club-related
                        statuses; otherwise renders a dash) */}
                    <td onClick={e => e.stopPropagation()} style={{textAlign:'center'}}>
                      <LinkedClubsCell player={p} path={path} clubOptions={clubOptions} canEdit={canEdit} />
                    </td>
                    {/* Agent — compact: name, small number, small action icons (matches the name column size) */}
                    <td>
                      <div style={{fontWeight:500,fontSize:13,whiteSpace:'nowrap'}}>{p.agentName||'—'}</div>
                      {p.agentPhone && (<>
                        <div style={{fontSize:11,color:'var(--text-3)',whiteSpace:'nowrap',marginTop:2}}><span className="ltr">{formatPhone(p.agentPhone)}</span></div>
                        <div style={{marginTop:3}}><PhoneActions phone={p.agentPhone} /></div>
                      </>)}
                    </td>
                    {/* Transfer fee */}
                    <td style={{color:'var(--text-2)',fontSize:12}}>
                      {p.transferFee && p.transferFee!=='Not specified' ? `€${Number(p.transferFee).toLocaleString(locale())}` : (p.transferFee||'—')}
                    </td>
                    {/* Salary */}
                    <td style={{color:'var(--text-2)',fontSize:12}}>
                      <span className="bidi">{p.salary && p.salary!=='Not specified' ? t('{money}/mo', { money: `€${Number(p.salary).toLocaleString(locale())}` }) : (p.salary||'—')}</span>
                    </td>
                    {/* National team */}
                    <td style={{fontSize:12,color:'var(--text-3)'}}>{natTeamStatusOf(p.natTeamStatus)||'—'}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {/* Add/Edit Modal */}
      {modal && (
        <Modal
          title={modal==='add'?`${t('Add Player')} · ${all ? t(CAT[form.category||'men']) : label}`:`${t('Edit')}: ${form.playerName}`}
          onClose={closeModal} wide isDirty={isDirty} onSave={save}
          footer={<>
            <button className="btn btn-ghost" onClick={closeModal}>{t("Cancel")}</button>
            <button className="btn btn-primary" onClick={save} disabled={saving}
             >
              {saving?<><span className="spinner" style={{width:14,height:14}}/> {t("Saving...")}</>:t('Save Player')}
            </button>
          </>}
        >
          <div className="form-section-title">{t("Status & Basic Info")}</div>
          {modal==='add' && all && (
            <Field label={t("Market")}>
              <ChipGroup options={SCOPES.slice(1)} labels={SCOPES.slice(1).map(c => t(CAT[c]))} value={form.category||'men'} onChange={s('category')} required />
            </Field>
          )}
          <Field label={t("Status")}>
            <ChipGroup options={PIPELINE_STATUS} value={f('status')} onChange={s('status')} />
          </Field>
          <div className="form-grid-2">
            <Field label={t("Player Name")} required>
              <input value={f('playerName')} onChange={e=>s('playerName')(e.target.value)} placeholder={t("Full name")} />
            </Field>
            <Field label={t("Height (cm)")}>
              <input type="number" min={130} max={225} value={f('height')} onChange={e=>s('height')(e.target.value.replace(/[^0-9]/g,'').slice(0,3))} placeholder={t("130–225 cm")} />
            </Field>
          </div>
          <div className="form-grid-2">
            <Field label={t("Profile Link")}>
              <input value={f('profileLink')} onChange={e=>s('profileLink')(e.target.value)} placeholder={t("Transfermarkt, Wyscout...")} />
            </Field>
            <Field label={t("Video Link")}>
              <input value={f('videoLink')} onChange={e=>s('videoLink')(e.target.value)} placeholder={t("YouTube, highlights...")} />
            </Field>
          </div>

          <hr className="divider" />
          <div className="form-section-title">{t("Player Details")}</div>
          <div className="form-grid-3">
            <Field label={t("Date of Birth")}>
              <DateInput value={f('dob')} onChange={s('dob')} />
            </Field>
            <AgeGroupField dob={f('dob')} value={form.ageGroupOverride} onChange={s('ageGroupOverride')} />
            <Field label={t("Primary Position")}>
              <select value={f('primaryPosition')} onChange={e=>s('primaryPosition')(e.target.value)}>
                <option value="">{t("Select...")}</option>
                {POSITIONS.map(p=><option key={p}>{p}</option>)}
              </select>
            </Field>
            <Field label={t("Strong Foot")}>
              <ChipGroup options={FOOT_OPTIONS} value={f('foot')} onChange={s('foot')} />
            </Field>
          </div>
          <Field label={t("Secondary Positions")}>
            <ChipGroup options={POSITIONS} value={f('secondaryPositions')} onChange={s('secondaryPositions')} multi />
          </Field>
          <Field label={t("Nationalities")}>
            <CountrySelect value={f('nationalities')} onChange={s('nationalities')} />
          </Field>
          <Field label={t("National Team Status")}>
            <ChipGroup options={NAT_TEAM_STATUS} value={f('natTeamStatus')} onChange={s('natTeamStatus')} />
            {natTeamStatusOf(f('natTeamStatus')) && (
              <div style={{ marginTop: 8 }}>
                <CountrySelect value={f('natTeamCountry')} onChange={s('natTeamCountry')}
                  placeholder={t("National team country (defaults to first nationality)")} />
              </div>
            )}
          </Field>

          <hr className="divider" />
          <div className="form-section-title">{t("Club & League")}</div>
          <Field label={t("Current Club")}>
            <input value={f('currentClub')} onChange={e=>s('currentClub')(e.target.value)} placeholder={t("Club name or Free Agent")} />
            <button type="button" className={`chip${form.currentClubIsYouth?' active':''}`}
              onClick={()=>s('currentClubIsYouth')(!form.currentClubIsYouth)}
              style={{fontSize:11,padding:'4px 10px',marginTop:6}}>{t("Youth Team")}</button>
          </Field>
          <Field label={t("League")}>
            <div style={{display:'flex',gap:8,marginBottom:8}}>
              <button type="button" className={`chip${form.leagueMode==='select'?' active':''}`} onClick={()=>s('leagueMode')('select')}>{t("By Country + Tier")}</button>
              <button type="button" className={`chip${form.leagueMode==='manual'?' active':''}`} onClick={()=>s('leagueMode')('manual')}>{t("Manual")}</button>
            </div>
            {form.leagueMode==='select' ? (
              <div className="form-grid-2">
                <select value={f('leagueCountry')} onChange={e=>s('leagueCountry')(e.target.value)}>
                  <option value="">{t("Country...")}</option>
                  {COUNTRIES.map(c=><option key={c}>{c}</option>)}
                </select>
                <ChipGroup options={['1st','2nd','3rd','4th','5th+']} value={f('leagueTier')} onChange={s('leagueTier')} />
              </div>
            ) : (
              <input value={f('leagueManual')} onChange={e=>s('leagueManual')(e.target.value)} placeholder={t("e.g. Premier League")} />
            )}
            {league && <div className="form-hint">{t("League:")} <strong>{league}</strong></div>}
          </Field>

          <hr className="divider" />
          <div className="form-section-title">{t("Agent & Transfer")}</div>
          <div className="form-grid-2">
            <Field label={t("Agent Name")}>
              <input value={f('agentName')} onChange={e=>s('agentName')(e.target.value)} placeholder={t("Agent name")} />
            </Field>
            <Field label={t("Agent Phone")}>
              <input value={f('agentPhone')} onChange={e=>s('agentPhone')(e.target.value.replace(/[^0-9+]/g,''))} placeholder="+972..." />
            </Field>
          </div>
          <div className="form-grid-2">
            <Field label={t("Transfer Fee Demand (€)")}>
              <NumberInput value={f('transferFee')} onChange={s('transferFee')} placeholder="e.g. 500,000" allowNotSpecified />
            </Field>
            <Field label={t("Salary Demand (€/month)")}>
              <NumberInput value={f('salary')} onChange={s('salary')} placeholder="e.g. 8,000" allowNotSpecified />
            </Field>
          </div>
          <Field label={t("Notes")}>
            <textarea value={f('notes')} onChange={e=>s('notes')(e.target.value)} placeholder={t("Additional notes...")} rows={3} />
          </Field>
        </Modal>
      )}

      {/* Player Card Modal */}
      {cardFor && <PlayerCardModal player={cardFor} category={cardFor.category || category || 'men'} onClose={()=>setCardFor(null)} />}

      {dialog}
    </div>
  );
}
