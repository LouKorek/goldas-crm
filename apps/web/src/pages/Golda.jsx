import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { db } from 'lib/firebase';
import { useRole, useCan } from 'lib/roleContext';
import { t, tl, fmtDateTime } from 'lib/i18n';
import { PageHeader, Skeleton, Empty, ChipGroup, Field, toast, useConfirm } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import DocViewer, { FileGlyph, fmtFileSize } from 'components/DocViewer';
import { DEAL_STAGE_LABELS, isDealMoneyField, DEAL_MONEY_COLLECTION } from '@goldas/domain';
import {
  PHYSICAL, listenGoldaAudit, undoGoldaAction, sendToGolda, listenInboxMessage, listenGoldaThread, sessionKeyFor,
  listenMyUser, saveMyPrefs, listenMyDelivery, listenWhatsappMeta, sendGoldaFeedback, enableVoiceNotes, checkVoiceNotes,
  attachForGolda, goldaFileProblem, isGoldaAudio, GOLDA_FILE_ACCEPT,
} from 'data/golda';
import ProjectsCard from 'components/ProjectsCard';
import { footballLabel } from 'data/contacts';

// Golda's area, four tabs. "Chat" talks to the same Golda as WhatsApp (and
// shows the same conversation when the person's number is on their record).
// "Projects" lists the multi-day jobs she runs (a club search...), each with
// pause, continue and close. "Actions" is the paper trail: every change she
// made, with who asked and a one-click undo. "Settings" is the person's own
// morning briefing.

const TAB_KEY = 'golda-tab';

// In English; Hebrew and Arabic come from the dictionaries.
const COLLECTION_LABEL = {
  players: 'Players', pipeline_men: 'Candidates (men)', pipeline_women: 'Candidates (women)', pipeline_youth: 'Candidates (youth)',
  pipeline_jewish: 'Jewish', club_requirements: 'Club requirements', contacts: 'Contacts', matches: 'Matches',
  tasks: 'Tasks', clubs: 'Clubs', deals: 'Deals', trainings: 'Trainings', tmWatch: 'TM Watch', [DEAL_MONEY_COLLECTION]: 'Finance',
};
const FIELD_LABEL = {
  fullName: 'Name', playerName: 'Name', currentClub: 'Club', primaryPosition: 'Position', secondaryPositions: 'Other positions', dob: 'Date of birth',
  height: 'Height', foot: 'Foot', nationalities: 'Nationalities', contractEnd: 'Contract end', contractStatus: 'Contract status', reprEnd: 'Representation end',
  passportExpiry: 'Passport expiry', phone: 'Phone', contactPhone: 'Phone', email: 'Email', notes: 'Notes', status: 'Status',
  stage: 'Stage', category: 'Category', agentName: 'Agent', videoLink: 'Video', profileLink: 'Profile', contractFiles: 'Contract documents',
  passportFiles: 'Passport documents', reprFiles: 'Representation documents', photoFiles: 'Photo', title: 'Title', dueDate: 'Due date', done: 'Done',
  clubName: 'Club', agencyName: 'Agency name', kind: 'Kind', football: 'Men / Women', contactName: 'Contact', contactRole: 'Role', date: 'Date', time: 'Time', homeTeam: 'Home team',
  awayTeam: 'Away team', venue: 'Ground', salary: 'Salary', position: 'Position', linkedClubs: 'Linked clubs', place: 'Place',
  rule: 'Repeats', exceptions: 'Exceptions', validUntil: 'Valid until', enteredStageAt: 'Entered the stage', history: 'History',
  payments: 'Payments', commissionTerms: 'Commission', commission: 'Commission', transferFee: 'Transfer fee',
};
const HIDDEN_FIELDS = /^(updatedAt|lastEdited|createdAt|enteredStageAt|history|closedAt|name)$|^lastEdited/;
// Money on a deal is for admins only (can(role, 'money')): for anyone else its change shows none of these fields,
// and its undo is not offered (it would write them back). A change of a deal's money is its own row
// (collection deal_money, moneyRedacted) with field names only; its values are read by an admin's undo alone.
const isDealMoney = (a, k) => isDealMoneyField(PHYSICAL[a.collection] || a.collection, k);
const touchesMoney = (a) => a.collection === DEAL_MONEY_COLLECTION || !!a.moneyRedacted
  || [...Object.keys(a.after || {}), ...Object.keys(a.before || {}), ...(a.fields || [])].some((k) => isDealMoney(a, k));
// The record a row is about: a money row's is its deal (the row never makes a browser read deal_money).
const recordOf = (a) => (a.collection === DEAL_MONEY_COLLECTION ? 'deals' : PHYSICAL[a.collection] || a.collection);

const nameOf = (d) => d?.fullName || d?.playerName || d?.name || d?.title || d?.clubName || d?.agencyName || d?.contactName
  || (d?.homeTeam && d?.awayTeam ? `${d.homeTeam} – ${d.awayTeam}` : '') || '';

/** Where a record lives in the app, for the row's link. */
const linkFor = (a) => {
  const col = recordOf(a);
  if (col === 'players') return `/players/${a.docId}`;
  if (col === 'deals') return `/market/deals?deal=${a.docId}`;
  if (col === 'club_requirements') return `/market/requirements?req=${a.docId}`;
  if (col === 'tasks') return '/tasks';
  if (col === 'matches' || col === 'trainings') return '/calendar';
  if (col === 'clubs') return `/clubs/${a.docId}`;
  if (col === 'contacts') return '/contacts';
  return null;
};

const QUICK = [
  'מה דורש פעולה היום?',
  '3 הזדמנויות השבוע',
  'מי מתאים לדרישות המועדונים הפתוחות?',
  'אילו חוזים מסתיימים בחודשיים הקרובים?',
  'מה עשית ב-24 השעות האחרונות?',
];

export default function Golda() {
  const { email, name, canEdit } = useRole();
  const location = useLocation();
  const navigate = useNavigate();
  const [tab, setTab] = useState(() => location.state?.tab || localStorage.getItem(TAB_KEY) || 'chat');
  useEffect(() => { localStorage.setItem(TAB_KEY, tab); }, [tab]);
  const [me, setMe] = useState(null);
  useEffect(() => listenMyUser(email, setMe), [email]);

  return (
    <div className={tab === 'chat' ? 'table-page' : undefined}>
      <PageHeader title={t('Golda')} subtitle={t('The agency assistant. Talk to her here or on WhatsApp; every change she makes is recorded with who asked.')}>
        <div className="tabs" role="tablist" style={{ display: 'flex', gap: 0, borderBottom: '1px solid var(--border-2)', marginTop: 8 }}>
          {[['chat', t('Chat')], ['projects', t('Projects')], ['actions', t('Actions')], ['settings', t('My briefing')]].map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              style={{ background: 'none', border: 'none', borderBottom: tab === k ? '2px solid var(--gold)' : '2px solid transparent', color: tab === k ? 'var(--text-1)' : 'var(--text-3)', padding: '8px 14px', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer', marginBottom: -1 }}>
              {label}
            </button>
          ))}
        </div>
      </PageHeader>
      {tab === 'chat' && <Chat me={me} email={email} name={name} canAttach={canEdit} prefill={location.state?.prefill} onPrefilled={() => navigate(location.pathname, { replace: true, state: {} })} />}
      {tab === 'projects' && <ProjectsCard compact />}
      {tab === 'actions' && <Actions email={email} canEdit={canEdit} />}
      {tab === 'settings' && <Settings me={me} email={email} />}
    </div>
  );
}

// ── Chat ─────────────────────────────────────────────────────────
// The paper clip, on the app icon set's 16×16 grid and stroke (components/ui/Icons.jsx).
const Clip = () => (
  <svg width={15} height={15} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path d="M13 7.4 8.1 12.3a3.1 3.1 0 0 1-4.4-4.4l5.1-5.1a2.05 2.05 0 0 1 2.9 2.9L6.6 10.8a1 1 0 0 1-1.45-1.45l4.6-4.6" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// One file chip: its kind's icon and its name (a spreadsheet Golda made shows a grid).
// A call recording's audio is deleted once transcribed, so its chip says so and opens nothing.
function FileChip({ f, onClick }) {
  if (isGoldaAudio(f)) {
    return (
      <span className="chip" title={f.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', minWidth: 0, cursor: 'default', borderStyle: 'dashed', color: 'var(--text-3)' }}>
        <Icon name="phone" size={13} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{t('Call recording, not kept')}</span>
      </span>
    );
  }
  return (
    <button type="button" className="chip" onClick={onClick} title={f.name}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', minWidth: 0 }}>
      <FileGlyph file={f} />
      <span dir="auto" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{f.name}</span>
    </button>
  );
}

function Chat({ me, email, name, canAttach = false, prefill, onPrefilled }) {
  const key = useMemo(() => (me ? sessionKeyFor({ ...me, email }) : null), [me, email]);
  const [history, setHistory] = useState(null);
  const [pending, setPending] = useState([]);     // messages sent from here and not yet in the thread
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [rated, setRated] = useState({});        // answer id → 1 | -1 (my 👍/👎 this visit)
  const [docs, setDocs] = useState(null);        // documents Golda attached, open in the viewer
  // A file picked with the paper clip: saved at once, sent with the next message.
  // { key, name, type, size, state: 'uploading' | 'ready', ref }
  const [attached, setAttached] = useState(null);
  const endRef = useRef(null);
  const taRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => { if (key) return listenGoldaThread(key, setHistory); }, [key]);
  useEffect(() => { if (prefill) { setText(prefill); onPrefilled?.(); setTimeout(() => taRef.current?.focus(), 50); } }, [prefill]); // eslint-disable-line

  // Follow each sent message until the worker has answered (the thread then carries it).
  useEffect(() => {
    const unsubs = pending.filter((p) => !p.state || p.state === 'queued' || p.state === 'processing').map((p) => listenInboxMessage(p.id, (m) => {
      if (!m) return;
      setPending((list) => list.map((x) => (x.id === p.id ? { ...x, state: m.state, reply: m.reply, buttons: m.buttons, replyFiles: m.files, error: m.error } : x)));
    }));
    return () => unsubs.forEach((u) => u());
  }, [pending.map((p) => `${p.id}:${p.state}`).join('|')]); // eslint-disable-line

  // Once the thread shows the turn, the pending copy is redundant.
  useEffect(() => {
    if (!history) return;
    setPending((list) => list.filter((p) => !(p.state === 'done' && history.some((h) => h.role === 'user' && h.text === p.text && h.at >= p.sentAt - 1000))));
  }, [history]);

  const items = useMemo(() => {
    const out = (history || []).map((h, i) => ({ id: `h${i}`, role: h.role, text: h.text, at: h.at, channel: h.channel, buttons: h.buttons, files: h.files, answerId: h.role === 'assistant' ? h.id : null }));
    for (const p of pending) {
      out.push({ id: p.id, role: 'user', text: p.text, at: p.sentAt, mine: true, files: p.files });
      if (p.state === 'done' || p.state === 'error' || p.state === 'reply_pending') out.push({ id: `${p.id}_r`, role: 'assistant', text: p.reply || (t('Something went wrong.')), at: p.sentAt + 1, error: p.state === 'error', buttons: p.buttons, files: p.replyFiles, answerId: p.state === 'error' ? null : p.id });
      else out.push({ id: `${p.id}_typing`, role: 'assistant', typing: true, at: p.sentAt + 1 });
    }
    return out;
  }, [history, pending]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [items.length]);

  const pick = (file) => {
    if (!file) return;
    const problem = goldaFileProblem(file);
    if (problem === 'type') { toast.error(t('Golda reads PDF, Word, photo and call recording files.')); return; }
    if (problem === 'size') { toast.error(t('The file is too large: up to 15 MB.')); return; }
    if (problem === 'audio_size') { toast.error(t('The recording is too large: up to 14 MB (about 90 minutes). Send it in parts.')); return; }
    const key = `${Date.now()}_${file.name}`;
    setAttached({ key, name: file.name, type: file.type, size: file.size, state: 'uploading' });
    attachForGolda(file)
      .then((ref) => setAttached((a) => (a?.key === key ? { ...a, state: 'ready', ref } : a)))
      .catch(() => { setAttached((a) => (a?.key === key ? null : a)); toast.error(t('Could not attach the file.')); });
  };

  const send = async (msg) => {
    const body = String(msg ?? text).trim();
    const file = attached?.state === 'ready' ? attached.ref : null;
    if ((!body && !file) || sending || attached?.state === 'uploading') return;
    setSending(true); setText('');
    try {
      const id = await sendToGolda(body, file?.fileId);
      const files = file ? [{ fileId: file.fileId, name: file.name, type: file.type, size: file.size }] : undefined;
      setPending((list) => [...list, { id, text: body, files, sentAt: Date.now(), state: 'queued' }]);
      if (file) setAttached(null);
    } catch (e) {
      toast.error(e.message || t('Could not send.'));
      setText(body);
    } finally { setSending(false); taRef.current?.focus(); }
  };

  // 👍/👎 under an answer: it teaches Golda (the 👎 cases go into her prompt) and feeds the weekly recap.
  const rate = async (answerId, v) => {
    const next = rated[answerId] === v ? 0 : v;
    setRated((r) => ({ ...r, [answerId]: next }));
    try { await sendGoldaFeedback(answerId, next); if (next < 0) toast.success(t('Thanks, Golda will learn from this.')); } catch (e) {
      setRated((r) => ({ ...r, [answerId]: rated[answerId] || 0 }));
      toast.error(e.message || t('Could not send.'));
    }
  };

  if (!me || history === null) return <Skeleton rows={6} />;
  const first = (name || '').split(' ')[0];

  return (
    <div className="card fill-card" style={{ display: 'flex', flexDirection: 'column', height: 'min(72vh, 720px)', padding: 0 }}>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.length === 0 && (
          <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-3)', fontSize: 13, maxWidth: 420 }}>
            <div style={{ fontSize: 15, color: 'var(--text-1)', fontWeight: 600, marginBottom: 6 }}>{t("Hi {first}, I'm Golda.", { first })}</div>
            {t('Ask me about players, clubs and deals, or ask me to update something.')}
          </div>
        )}
        {items.map((m) => <Bubble key={m.id} m={m} rating={m.answerId ? rated[m.answerId] || 0 : 0} onRate={m.answerId ? (v) => rate(m.answerId, v) : null} onOpenFile={(f) => { const files = m.files.filter((x) => !isGoldaAudio(x)); setDocs({ files, idx: Math.max(0, files.indexOf(f)) }); }} />)}
        {(() => {
          // Golda's last answer may offer taps (the same buttons WhatsApp shows).
          const last = items[items.length - 1];
          if (!last || last.role !== 'assistant' || last.typing || !Array.isArray(last.buttons) || !last.buttons.length) return null;
          return (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {last.buttons.map((b) => <button key={b} type="button" className="chip" disabled={sending} onClick={() => send(b)}>{b}</button>)}
            </div>
          );
        })()}
        <div ref={endRef} />
      </div>
      {items.length < 4 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 16px 10px' }}>
          {QUICK.map((q) => <button key={q} type="button" className="chip" onClick={() => send(q)}>{q}</button>)}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); send(); }} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderTop: '1px solid var(--rule)' }}>
        {attached && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: 12, color: 'var(--text-3)' }}>
            <span className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', minWidth: 0, cursor: 'default' }}>
              {attached.state === 'uploading' ? <span className="spinner" style={{ width: 12, height: 12 }} aria-hidden="true" /> : isGoldaAudio(attached.ref || attached) ? <Icon name="phone" size={13} /> : <FileGlyph file={attached} />}
              <span dir="auto" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{attached.name}</span>
              <span style={{ flexShrink: 0, color: 'var(--text-3)' }}>{attached.state === 'uploading' ? t('Uploading...') : <bdi dir="ltr">{fmtFileSize(attached.size)}</bdi>}</span>
              <button type="button" onClick={() => setAttached(null)} aria-label={t('Remove')} title={t('Remove')}
                style={{ background: 'none', border: 'none', padding: 0, marginInlineStart: 2, cursor: 'pointer', color: 'inherit', display: 'inline-flex' }}>
                <Icon name="close" size={12} />
              </button>
            </span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          {canAttach && (
            <>
              <input ref={fileRef} type="file" accept={GOLDA_FILE_ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pick(f); }} />
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => fileRef.current?.click()} disabled={sending || attached?.state === 'uploading'}
                aria-label={t('Attach a file')} title={t('Attach a file (PDF, Word, photo or call recording)')} style={{ height: 42, flexShrink: 0 }}>
                <Clip />
              </button>
            </>
          )}
          <textarea ref={taRef} value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder={attached ? t('Add a few words, or just send') : t('Write to Golda…')}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            style={{ minHeight: 42, maxHeight: 140, resize: 'none', flex: 1, minWidth: 0 }} />
          <button type="submit" className="btn btn-primary" disabled={(!text.trim() && attached?.state !== 'ready') || sending || attached?.state === 'uploading'} style={{ height: 42, flexShrink: 0 }}>
            <Icon name="chat" size={12} /><span className="btn-text">{t('Send')}</span>
          </button>
        </div>
      </form>
      {/* Files stay inside the app: base64 data, turned into a Blob URL by the viewer, never opened in a new tab. */}
      {docs && <DocViewer files={docs.files} initialIndex={docs.idx} title={t('Attachments')} onClose={() => setDocs(null)} />}
    </div>
  );
}

// The ready caption of an Instagram graphic Golda made, with a copy button
// (on WhatsApp it comes as its own message for the same reason).
function GraphicCaption({ caption }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(caption); toast.success(t('Caption copied.')); } catch { toast.error(t('Could not copy the caption.')); }
  };
  return (
    <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 'var(--radius-md)', background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-3)' }}>{t('Caption for Instagram')}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={copy}><Icon name="copy" size={12} /><span className="btn-text">{t('Copy')}</span></button>
      </div>
      {/* Each line takes its own direction, as Instagram shows it (a Hebrew line, then "#GoldAS …" or "@handle" left to right). */}
      <div style={{ fontSize: 13, overflowWrap: 'anywhere', color: 'var(--text-1)' }}>
        {String(caption).split('\n').map((line, i) => <div key={i} dir="auto" style={{ textAlign: 'start', minHeight: '1.4em' }}>{line}</div>)}
      </div>
    </div>
  );
}

function Bubble({ m, rating = 0, onRate = null, onOpenFile = null }) {
  const mine = m.role === 'user';
  const thumb = (v, glyph, label) => (
    <button type="button" onClick={() => onRate(v)} aria-label={label} aria-pressed={rating === v} title={label}
      style={{ background: 'none', border: 'none', padding: '2px 4px', cursor: 'pointer', fontSize: 13, lineHeight: 1, opacity: rating === v ? 1 : 0.45, filter: rating === v ? 'none' : 'grayscale(1)' }}>{glyph}</button>
  );
  return (
    <div style={{ display: 'flex', justifyContent: mine ? 'flex-start' : 'flex-end' }}>
      <div style={{
        maxWidth: '82%', padding: '9px 12px', fontSize: 13.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
        background: mine ? 'var(--accent-fill)' : 'var(--surface-1)', border: `1px solid ${mine ? 'var(--accent-fill)' : 'var(--border)'}`,
        color: m.error ? 'var(--red)' : mine ? 'var(--on-accent)' : 'var(--text-1)',
        borderRadius: 14, [mine ? 'borderStartStartRadius' : 'borderStartEndRadius']: 4, boxShadow: 'var(--shadow-sm)',
      }}>
        {m.typing ? <Typing /> : <Rich text={m.text} />}
        {!m.typing && Array.isArray(m.files) && m.files.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: m.text ? 8 : 0, whiteSpace: 'normal' }}>
            {m.files.map((f, i) => <FileChip key={f.fileId || i} f={f} onClick={() => onOpenFile?.(f)} />)}
          </div>
        )}
        {!m.typing && Array.isArray(m.files) && m.files.filter((f) => f.graphic && f.caption).map((f, i) => <GraphicCaption key={f.fileId || i} caption={f.caption} />)}
        <div style={{ fontSize: 10, color: mine ? 'var(--on-accent)' : 'var(--text-3)', opacity: mine ? 0.75 : 1, marginTop: 4, textAlign: 'end' }}>
          {!mine && !m.typing && onRate && (
            <span style={{ float: 'inline-start', marginTop: -3 }}>
              {thumb(1, '👍', t('Good answer'))}{thumb(-1, '👎', t('Bad answer'))}
            </span>
          )}
          {m.at ? fmtDateTime(new Date(m.at)) : ''}{m.channel === 'whatsapp' && mine ? ' · WhatsApp' : ''}
        </div>
      </div>
    </div>
  );
}

function Typing() {
  return <span style={{ color: 'var(--text-3)', fontStyle: 'italic' }}>{t('Golda is typing…')}</span>;
}

/** WhatsApp-style text: *bold*, _italic_, and links that open the app in place. */
function Rich({ text }) {
  const parts = String(text || '').split(/(\*[^*\n]+\*|_[^_\n]+_|https?:\/\/\S+)/g);
  return parts.map((p, i) => {
    if (/^\*[^*\n]+\*$/.test(p)) return <strong key={i}>{p.slice(1, -1)}</strong>;
    if (/^_[^_\n]+_$/.test(p)) return <em key={i}>{p.slice(1, -1)}</em>;
    if (/^https?:\/\//.test(p)) {
      // A draft Golda prepared (lib/golda-outreach.js): opens the writer's own WhatsApp with the text ready.
      if (/^https:\/\/wa\.me\//.test(p)) {
        return <a key={i} href={p} target="_blank" rel="noreferrer" className="btn btn-primary" style={{ display: 'inline-flex', margin: '4px 0', height: 32, whiteSpace: 'nowrap' }}>{t('Open in WhatsApp')}</a>;
      }
      const m = /^https?:\/\/goldas-crm\.netlify\.app(\/[^\s)]*)/.exec(p);
      const label = p.replace(/^https?:\/\//, '').slice(0, 48);
      return m ? <Link key={i} to={m[1]} style={{ color: 'var(--gold)' }}>{label}</Link> : <a key={i} href={p} target="_blank" rel="noreferrer" style={{ color: 'var(--gold)' }}>{label}</a>;
    }
    return p;
  });
}

// ── Actions ───────────────────────────────────────────────────────
function Actions({ email, canEdit }) {
  const money = useCan('money');
  const [rows, setRows] = useState(null);
  const [names, setNames] = useState({});
  const [scope, setScope] = useState('all');
  const pending = useRef(new Set());
  const { confirm, dialog } = useConfirm();
  useEffect(() => listenGoldaAudit(setRows), []);
  const list = useMemo(() => (rows || []).filter((a) => scope === 'all' || a.onBehalfOf === email).slice(0, 200), [rows, scope, email]);

  // Resolve the names the rows themselves do not carry, once per record.
  useEffect(() => {
    const missing = list.filter((a) => !nameOf(a.after) && !nameOf(a.before) && !a.name && a.docId && a.collection
      && names[`${a.collection}/${a.docId}`] === undefined && !pending.current.has(`${a.collection}/${a.docId}`));
    if (!missing.length) return;
    missing.forEach(async (a) => {
      const key = `${a.collection}/${a.docId}`;
      pending.current.add(key);
      try {
        const snap = await getDoc(doc(db, recordOf(a), a.docId));
        setNames((n) => ({ ...n, [key]: snap.exists() ? (nameOf(snap.data()) || '') : null }));
      } catch { setNames((n) => ({ ...n, [key]: '' })); }
    });
  }, [list, names]);

  const ACTION = { create: t('created'), update: t('updated'), delete: t('deleted') };
  const label = (a) => {
    const own = nameOf(a.after) || nameOf(a.before) || a.name;
    if (own) return own;
    const cached = names[`${a.collection}/${a.docId}`];
    if (cached) return cached;
    if (cached === null) return t('Deleted record');
    return t('Record');
  };
  const collectionLabel = (c) => (COLLECTION_LABEL[c] ? t(COLLECTION_LABEL[c]) : c || '');
  const fieldLabel = (k) => (FIELD_LABEL[k] ? t(FIELD_LABEL[k]) : k);
  const fieldValue = (k, v) => {
    if (k === 'stage' && DEAL_STAGE_LABELS?.[v]) return tl({ he: DEAL_STAGE_LABELS[v], en: v });
    if (Array.isArray(v) && v.length && v[0]?.name) return t('{n} files', { n: v.length });
    if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? x?.name || x?.clubName || x?.stage || '' : String(x))).filter(Boolean).join(', ').slice(0, 60);
    // A contact's men's / women's football flags (contacts.football).
    if (k === 'football' && v && typeof v === 'object') return footballLabel({ football: v }) || '—';
    if (v && typeof v === 'object') return v.toDate ? fmtDateTime(v.toDate()) : '…';
    if (typeof v === 'boolean') return v ? (t('yes')) : (t('no'));
    return String(v ?? '').slice(0, 60);
  };

  const undo = async (a) => {
    const ok = await confirm(t('Undo "{v} · {n}"?', { v: ACTION[a.action] || a.action, n: label(a) }), { confirmLabel: t('Undo') });
    if (!ok) return;
    try { await undoGoldaAction(a); toast.success(t('Undone.')); }
    catch (e) { toast.error(e.message || t('Could not undo.')); }
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <ChipGroup options={['all', 'mine']} labels={[t('Everyone'), t('Mine')]} value={scope} onChange={setScope} required />
        <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{rows ? `${list.length}` : ''}</span>
      </div>
      {!rows ? <Skeleton rows={8} /> : list.length === 0 ? <Empty message={t('Golda made no changes yet.')} /> : (
        <div className="card" style={{ padding: 0 }}>
          {list.map((a) => {
            const to = linkFor(a);
            return (
              <div key={a.id} style={{ display: 'flex', gap: 12, padding: '10px 14px', borderBottom: '1px solid var(--rule)', alignItems: 'flex-start', opacity: a.undone ? 0.5 : 1 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: a.action === 'delete' ? 'var(--red)' : 'var(--gold)', minWidth: 46, paddingTop: 2 }}>{ACTION[a.action] || a.action}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>
                    {to && !a.undone && a.action !== 'delete' ? <Link to={to} style={{ color: 'inherit', textDecoration: 'none' }}>{label(a)}</Link> : label(a)}
                    <span style={{ color: 'var(--text-3)', fontWeight: 400, fontSize: 12 }}> · {collectionLabel(a.collection)}</span>
                    {a.undone && <span style={{ color: 'var(--text-3)', fontSize: 11.5 }}> · {t('undone')}</span>}
                  </div>
                  {money && a.collection === DEAL_MONEY_COLLECTION && Array.isArray(a.fields) && (
                    <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3 }}>{a.fields.map(fieldLabel).join(' · ')}</div>
                  )}
                  {a.action === 'update' && a.after && (
                    <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3, overflowWrap: 'anywhere' }}>
                      {Object.entries(a.after).filter(([k]) => !HIDDEN_FIELDS.test(k) && (money || !isDealMoney(a, k))).slice(0, 4)
                        .map(([k, v]) => `${fieldLabel(k)}: ${fieldValue(k, v)}`).join(' · ')}
                    </div>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-3)', textAlign: 'end', flexShrink: 0 }}>
                  <div>{fmtDateTime(a.at?.toDate?.())}</div>
                  <div>{a.sender || a.byName || ''}{a.channel === 'app' ? (t(' · in app')) : ''}</div>
                  {canEdit && !a.undone && (a.before !== undefined) && (money || !touchesMoney(a)) && (
                    <button type="button" className="btn btn-ghost" onClick={() => undo(a)} style={{ padding: '3px 8px', fontSize: 10, marginTop: 4 }}>{t('Undo')}</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {dialog}
    </div>
  );
}

// ── Settings ─────────────────────────────────────────────────────
const HOURS = Array.from({ length: 24 }, (_, i) => String(i));
function Settings({ me, email }) {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (me && !form) setForm({ whatsapp: me.whatsapp || '', channels: Array.isArray(me.channels) ? me.channels : ['email'], briefingHour: Number.isInteger(me.briefingHour) ? me.briefingHour : 7 });
  }, [me]); // eslint-disable-line
  if (!form) return <Skeleton rows={4} />;
  const save = async () => {
    setSaving(true);
    try { await saveMyPrefs(email, { ...form, whatsapp: normalizePhone(form.whatsapp) }); toast.success(t('Saved.')); }
    catch (e) { toast.error(e.message || t('Save failed.')); }
    finally { setSaving(false); }
  };
  const wa = form.channels.includes('whatsapp');
  return (
    <div className="card card-body" style={{ maxWidth: 560 }}>
      <p style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 0 }}>
        {t("Golda sends a short briefing every morning: today's games and trainings, what needs action and what she did. Urgent alerts (a contract ending within a week, a failed night job) go out as they appear.")}
      </p>
      <Field label={t('Channels')} hint={t('The daily email keeps going to whoever has email alerts on.')}>
        <ChipGroup multi options={['whatsapp', 'email']} labels={[t('WhatsApp'), t('Email')]} value={form.channels} onChange={(v) => setForm((f) => ({ ...f, channels: v }))} />
      </Field>
      <Field label={t('My WhatsApp number')} required={wa} hint={t('The number you write to Golda from. She recognises you by it and acts in your name.')}>
        <input value={form.whatsapp} inputMode="tel" dir="ltr" placeholder="0501234567" onChange={(e) => setForm((f) => ({ ...f, whatsapp: e.target.value }))} />
      </Field>
      <Field label={t('Briefing hour (Israel time)')}>
        <select value={String(form.briefingHour)} onChange={(e) => setForm((f) => ({ ...f, briefingHour: Number(e.target.value) }))} style={{ maxWidth: 140 }}>
          {HOURS.map((h) => <option key={h} value={h}>{h.padStart(2, '0')}:30</option>)}
        </select>
      </Field>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
        <button className="btn btn-primary" onClick={save} disabled={saving || (wa && !normalizePhone(form.whatsapp))}>{saving ? t('Saving…') : t('Save')}</button>
      </div>
      {wa && me?.whatsapp ? <Delivery phone={me.whatsapp} /> : null}
    </div>
  );
}

const HOUR = 3600000;
const WINDOW_H = 24;

/**
 * Why a briefing may not have arrived: WhatsApp lets Golda write freely only
 * for 24 hours after I last wrote to her. Afterwards she sends a short
 * template with a button; one tap (or any message) releases what waited.
 */
function Delivery({ phone }) {
  const [d, setD] = useState(null);
  const [meta, setMeta] = useState(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => listenMyDelivery(phone, setD), [phone]);
  useEffect(() => listenWhatsappMeta(setMeta), []);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(id); }, []);
  if (!d) return null;
  const c = d.contact || {};
  const last = c.lastInbound || 0;
  const left = last ? last + WINDOW_H * HOUR - now : 0;
  const open = left > HOUR;
  const all = meta?.templates || (meta?.template ? { [meta.template.name]: meta.template } : {});
  const stateOf = (tpl) => {
    if (!tpl) return t('not checked yet');
    const st = Object.values(tpl.accounts || {}).map((a) => a.status);
    if (st.includes('APPROVED')) return t('approved');
    if (st.includes('PENDING')) return t('awaiting Meta review');
    if (st.includes('REJECTED')) return t('rejected by Meta');
    return t('unavailable');
  };
  const digestOk = Object.values(all.golda_digest?.accounts || {}).some((a) => a.status === 'APPROVED');
  const updateOk = Object.values(all.golda_update?.accounts || {}).some((a) => a.status === 'APPROVED');
  const tplState = `${t('digest (content in the message)')}: ${stateOf(all.golda_digest)} · ${t('pointer')}: ${stateOf(all.golda_update)}${!digestOk && !updateOk ? (t(" · meanwhile Meta's hello_world is sent")) : ''}`;
  const hrs = Math.max(1, Math.round(left / HOUR));
  const Row = ({ label, children }) => (
    <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid var(--border-2)', fontSize: 13 }}>
      <span style={{ color: 'var(--text-3)' }}>{label}</span><span style={{ textAlign: 'end' }}>{children}</span>
    </div>
  );
  return (
    <div style={{ marginTop: 20 }} data-testid="golda-delivery">
      <h3 style={{ fontSize: 14, margin: '0 0 4px' }}>{t('Delivery of proactive messages')}</h3>
      <p style={{ fontSize: 12, color: 'var(--text-3)', margin: '0 0 8px' }}>
        {t("WhatsApp lets Golda write freely only for 24 hours after your last message to her. Then she sends an approved template: the update's summary with a button for the full text; one tap (or any message) releases it.")}
      </p>
      <Row label={t('Window')}>
        {!last ? (t('unknown yet (opens with your next message to Golda)'))
          : open ? <span style={{ color: 'var(--green-ok)' }}>{t('yes, about {hrs}h left', { hrs })}</span>
            : <span style={{ color: 'var(--amber)' }}>{t('closed. One message from you to Golda opens it')}</span>}
      </Row>
      <Row label={t('Waiting')}>{d.pending.length ? (t('{n} (sent when you write to Golda)', { n: d.pending.length })) : (t('none'))}</Row>
      {c.lastDelivered ? <Row label={t('Last delivered')}>{fmtDateTime(new Date(c.lastDelivered))}</Row> : null}
      {c.lastFailure?.at ? <Row label={t('Last failure')}>{fmtDateTime(new Date(c.lastFailure.at))}{c.lastFailure.code === 131047 ? (t(' · outside the 24h window')) : c.lastFailure.message ? ` · ${c.lastFailure.message}` : ''}</Row> : null}
      {c.lastReengageAt ? <Row label={t('Re-engagement sent')}>{fmtDateTime(new Date(c.lastReengageAt))}{c.lastReengageTemplate ? ` · ${c.lastReengageTemplate}` : ''}{c.lastReengageError ? ` · ${t('failed')}` : ''}</Row> : null}
      <Row label={t("Golda's templates")}>{tplState}</Row>
      <Row label={t('Voice notes')}>{speechState(meta?.speech)}</Row>
      {meta?.speech?.state && meta.speech.state !== 'ok' ? <VoiceFix state={meta.speech.state} /> : null}
    </div>
  );
}

/** One button that switches voice-note transcription on (admins). */
function VoiceFix({ state }) {
  const { isAdmin } = useRole();
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState(null);
  if (!isAdmin || !['needs_api', 'needs_billing', 'needs_permission', 'error'].includes(state)) return null;
  const run = async (fn) => {
    setBusy(true); setOut(null);
    try { setOut(await fn()); } catch (e) { setOut({ ok: false, message: e.message }); } finally { setBusy(false); }
  };
  return (
    <div style={{ padding: '8px 0', borderTop: '1px solid var(--border-2)', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(enableVoiceNotes)}>
          {busy ? (t('Switching on…')) : (t('Switch on voice notes'))}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => run(async () => { const r = await checkVoiceNotes(); return { ok: r.state === 'ok', message: r.state === 'ok' ? (t('Transcription works.')) : r.message || r.state }; })}>
          {t('Check again')}
        </button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
        {t('One Google window switches the transcription service on. Google gives 60 free minutes a month, then a few cents a minute.')}
      </div>
      {out && (
        <div style={{ fontSize: 12.5, color: out.ok ? 'var(--green-ok)' : 'var(--amber)' }}>
          {out.message}{out.link ? <> · <a href={out.link} target="_blank" rel="noreferrer" style={{ color: 'var(--gold)' }}>{t('Open Google')}</a></> : null}
        </div>
      )}
    </div>
  );
}

/** How the voice-note transcription service stands, from app_meta/whatsapp.speech. */
function speechState(sp) {
  if (!sp || !sp.state) return t('no voice note yet');
  const when = sp.at ? ` · ${fmtDateTime(new Date(sp.at))}` : '';
  if (sp.state === 'ok') return <span style={{ color: 'var(--green-ok)' }}>{t('on, Golda transcribes')}{when}</span>;
  const why = {
    needs_billing: t('billing must be enabled on the Google project'),
    needs_api: t('Google Speech-to-Text is not enabled yet'),
    needs_permission: t('no permission for the transcription service'),
  }[sp.state] || (t('a transient transcription error'));
  return <span style={{ color: 'var(--amber)' }}>{why}{when}</span>;
}

// An Israeli local number becomes international; anything else is kept as digits.
function normalizePhone(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0') && d.length === 10) return `972${d.slice(1)}`;
  return d.length >= 9 ? d : '';
}
