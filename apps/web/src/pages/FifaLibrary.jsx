// The FIFA library (route /fifa/library): FIFA's regulations, circulars and
// guides by edition, which one is in force, whether the agency read it, the
// file itself, and what the weekly watch of FIFA's lists found.
//
// Everything is read and written through the fifa-library function
// (data/fifaLibrary.js). Every role reads; editors add a document or a file
// and mark what was read; admins take a document out. Titles, editions and
// notes are FIFA's English names and stay as they are (dir="ltr").
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadFifaLibrary, addFifaDocument, markFifaRead, markFifaFinding, compareFifaEdition, deleteFifaDocument } from 'data/fifaLibrary';
import { uploadFile } from 'lib/db';
import { fmtDate } from 'lib/constants';
import { useCan } from 'lib/roleContext';
import { t } from 'lib/i18n';
import { PageHeader, ChipGroup, SearchInput, Empty, Skeleton, ErrorState, Modal, Field, DateInput, NumberInput, LinkIcon, toast, useConfirm } from 'components/ui/UI';
import DocViewer from 'components/DocViewer';

const TOPICS = ['transfers', 'training', 'minors', 'agents', 'eligibility', 'windows', 'disciplinary', 'procedure', 'governance', 'national'];
const TOPIC_LABEL = {
  transfers: t('Transfers'), training: t('Training compensation'), minors: t('Minors'), agents: t('Agents'),
  eligibility: t('National-team eligibility'), windows: t('Transfer windows'), disciplinary: t('Disciplinary'),
  procedure: t('Procedure'), governance: t('Governance'), national: t('National team'),
};
const KINDS = ['regulation', 'circular', 'costs', 'guide', 'commentary'];
const KIND_LABEL = { regulation: t('Regulations'), circular: t('Circular'), costs: t('Training costs'), guide: t('Guide'), commentary: t('Commentary') };
const STATE_BADGE = {
  current: { label: t('In force'), bg: 'var(--green-bg)', fg: 'var(--green-ok)' },
  upcoming: { label: t('Upcoming'), bg: 'var(--amber-bg)', fg: 'var(--gold)' },
  superseded: { label: t('Superseded'), bg: 'var(--surface-3)', fg: 'var(--text-3)' },
};
const READ_LABEL = { full: t('Read in full'), part: t('Read in part'), no: t('Not read yet') };
const SCREEN_LABEL = { '/fifa/calculator': t('Compensation calculator'), '/fifa/eligibility': t('National-team eligibility'), '/fifa/windows': t('Transfer windows') };
const RESULT_LABEL = { same: t('Same wording'), differs: t('The wording changed'), cannot: t('Could not be compared') };
const PDF_MAX = 15 * 1024 * 1024;

const pill = (bg, fg) => ({ background: bg, color: fg, borderRadius: 6, padding: '2px 9px', fontSize: 10.5, fontWeight: 600, whiteSpace: 'nowrap' });
const en = { dir: 'ltr', lang: 'en' };

/** One finding of the weekly watch, with what it touches. */
function FindingRow({ f, canEdit, onState }) {
  return (
    <div style={{ padding: '10px 0', borderTop: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div {...en} style={{ fontWeight: 600, fontSize: 13.5, textAlign: 'start' }}>{f.title}</div>
          {f.detail && <div {...en} style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2, overflowWrap: 'anywhere', textAlign: 'start' }}>{f.detail}</div>}
          {(f.touches || []).length > 0 && (
            <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>{t('Touches:')}</span>
              {f.touches.map((x, i) => (
                x.kind === 'screen'
                  ? <Link key={i} to={x.path} style={{ color: 'var(--gold)' }}>{SCREEN_LABEL[x.path] || x.path}</Link>
                  : <span key={i}>{x.kind === 'deals' ? t('{n} open deals', { n: x.count }) : t('{n} players', { n: x.count })}{x.names && x.names.length ? ` (${x.names.join(', ')})` : ''}</span>
              ))}
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>{fmtDate(String(f.createdAt || '').slice(0, 10))}</div>
        </div>
        {canEdit && (
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => onState(f, 'seen')}>{t('Mark seen')}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => onState(f, 'dismissed')}>{t('Dismiss')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** One edition of a document. */
function DocRow({ d, canEdit, canDelete, hasOlder, onOpen, onRead, onFile, onCompare, onDelete }) {
  const badge = STATE_BADGE[d.state] || STATE_BADGE.superseded;
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--border)' }}>
      <div style={{ flex: 1, minWidth: 210 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span {...en} style={{ fontWeight: 600, fontSize: 13.5 }}>{d.edition || '—'}</span>
          <span style={pill(badge.bg, badge.fg)}>{badge.label}</span>
          <span style={pill('var(--surface-3)', d.read === 'no' ? 'var(--amber)' : 'var(--text-2)')}>{READ_LABEL[d.read] || READ_LABEL.no}{d.read !== 'no' && d.readOn ? ` · ${fmtDate(d.readOn)}` : ''}</span>
          {d.circularNo ? <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{t('Circular no. {n}', { n: d.circularNo })}</span> : null}
        </div>
        <div className="m-meta" style={{ marginTop: 6, fontSize: 12 }}>
          {d.inForceFrom && <span>{t('In force from {date}', { date: fmtDate(d.inForceFrom) })}</span>}
          {d.pages ? <span>{t('{n} pages', { n: d.pages })}</span> : null}
          {!d.file && <span style={{ color: 'var(--text-3)' }}>{t('No file in the library')}</span>}
        </div>
        {d.readNote && <div {...en} style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 4, textAlign: 'start' }}>{d.readNote}</div>}
      </div>
      <div className="action-btns" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {d.file && <button className="btn btn-secondary btn-sm" onClick={() => onOpen(d)}>{t('Open')}</button>}
        {(d.pdfUrl || d.pageUrl) && <LinkIcon url={d.pdfUrl || d.pageUrl} emoji="↗" label={t("FIFA's page")} />}
        {hasOlder && <button className="btn btn-ghost btn-sm" onClick={() => onCompare(d)}>{t('Compare with the previous edition')}</button>}
        {canEdit && !d.file && <button className="btn btn-ghost btn-sm" onClick={() => onFile(d)}>{t('Add the PDF')}</button>}
        {canEdit && <button className="btn btn-ghost btn-sm" onClick={() => onRead(d)}>{t('Mark read')}</button>}
        {canDelete && <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={() => onDelete(d)}>{t('Delete')}</button>}
      </div>
    </div>
  );
}

/** A PDF picked from the computer, stored with the app's own uploadFile. */
function PdfPicker({ file, onChange }) {
  return (
    <div>
      <input type="file" accept="application/pdf,.pdf" onChange={(e) => {
        const f = e.target.files && e.target.files[0];
        if (f && f.size > PDF_MAX) { toast.error(t('The file is over 15 MB.')); e.target.value = ''; return; }
        onChange(f || null);
      }} />
      {file && <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 4 }}>{file.name}</div>}
    </div>
  );
}

/** Add a document, or the PDF of a row the library already lists. */
function AddDialog({ row, onClose, onSaved }) {
  const [f, setF] = useState({ title: '', edition: '', kind: 'regulation', circularNo: null, issuedOn: '', inForceFrom: '', topics: [], pageUrl: '', pdfUrl: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    if (!row && !f.title.trim()) { toast.error(t('A document needs a title.')); return; }
    if (row && !file) { toast.error(t('Choose the PDF first.')); return; }
    setBusy(true);
    try {
      const stored = file ? await uploadFile(file, 'fifa_documents', file.name) : null;
      const fields = row ? { id: row.id } : { ...f, circularNo: f.circularNo || null };
      await addFifaDocument({ ...fields, ...(stored ? { file: stored } : {}) });
      toast.success(t('Saved.'));
      onSaved();
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  const footer = (
    <>
      <button className="btn btn-ghost" onClick={onClose}>{t('Cancel')}</button>
      <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? t('Reading the PDF…') : t('Save')}</button>
    </>
  );
  return (
    <Modal title={row ? t('Add the PDF') : t('Add a document')} onClose={onClose} footer={footer}>
      {row ? (
        <div {...en} style={{ marginBottom: 12, fontSize: 13, textAlign: 'start' }}>{row.title}, {row.edition}</div>
      ) : (
        <>
          <Field label={t('Title')} required><input dir="ltr" value={f.title} onChange={(e) => set('title')(e.target.value)} /></Field>
          <Field label={t('Edition')}><input dir="ltr" value={f.edition} onChange={(e) => set('edition')(e.target.value)} /></Field>
          <Field label={t('Type')}><ChipGroup options={KINDS} labels={KINDS.map((k) => KIND_LABEL[k])} value={f.kind} onChange={set('kind')} required /></Field>
          {f.kind === 'circular' && <Field label={t('Circular number')}><NumberInput value={f.circularNo} onChange={set('circularNo')} /></Field>}
          <Field label={t('Issued on')}><DateInput value={f.issuedOn} onChange={set('issuedOn')} /></Field>
          <Field label={t('In force from')}><DateInput value={f.inForceFrom} onChange={set('inForceFrom')} /></Field>
          <Field label={t('Topics')}><ChipGroup multi options={TOPICS} labels={TOPICS.map((k) => TOPIC_LABEL[k])} value={f.topics} onChange={set('topics')} /></Field>
          <Field label={t("FIFA's page")}><input dir="ltr" type="url" value={f.pageUrl} onChange={(e) => set('pageUrl')(e.target.value)} /></Field>
          <Field label={t('Link to the PDF')}><input dir="ltr" type="url" value={f.pdfUrl} onChange={(e) => set('pdfUrl')(e.target.value)} /></Field>
        </>
      )}
      <Field label={t('PDF')} hint={t('Up to 15 MB. Its text is read so Golda can quote it.')}><PdfPicker file={file} onChange={setFile} /></Field>
    </Modal>
  );
}

/** Whether a document was read, and how much. */
function ReadDialog({ row, onClose, onSaved }) {
  const [read, setRead] = useState(row.read || 'no');
  const [note, setNote] = useState(row.readNote || '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await markFifaRead(row.id, read, note); toast.success(t('Saved.')); onSaved(); } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Modal title={t('Mark read')} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" onClick={save} disabled={busy}>{t('Save')}</button></>}>
      <div {...en} style={{ marginBottom: 12, fontSize: 13, textAlign: 'start' }}>{row.title}, {row.edition}</div>
      <div style={{ marginBottom: 12 }}><ChipGroup options={['full', 'part', 'no']} labels={['full', 'part', 'no'].map((k) => READ_LABEL[k])} value={read} onChange={setRead} required /></div>
      <Field label={t('Note')}><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

/** The relied-on passages against the previous edition. */
function CompareDialog({ row, onClose }) {
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { compareFifaEdition(row.id).then(setRes, setErr); }, [row.id]);
  return (
    <Modal title={t('Compare with the previous edition')} onClose={onClose} wide viewOnly>
      <div {...en} style={{ marginBottom: 12, fontSize: 13, textAlign: 'start' }}>{row.title}: {res && res.previousEdition ? `${res.previousEdition} → ` : ''}{row.edition}</div>
      {err ? <ErrorState error={err} /> : !res ? <Skeleton rows={4} /> : !res.previous ? (
        <Empty message={t('No earlier edition of this document is in the library.')} />
      ) : (
        <div>
          {res.results.every((r) => r.result === 'cannot') && <p style={{ fontSize: 13, color: 'var(--text-2)' }}>{t('Both editions need a stored PDF with text.')}</p>}
          {res.results.map((r) => (
            <div key={r.ref} style={{ padding: '10px 0', borderTop: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span {...en} style={{ fontWeight: 600 }}>{r.ref}</span>
                <span style={r.result === 'same' ? pill('var(--green-bg)', 'var(--green-ok)') : r.result === 'differs' ? pill('var(--amber-bg)', 'var(--gold)') : pill('var(--surface-3)', 'var(--text-3)')}>{RESULT_LABEL[r.result]}</span>
              </div>
              {r.result === 'differs' && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 8, marginTop: 8 }}>
                  {[[t('Before'), r.before], [t('After'), r.after]].map(([label, text]) => (
                    <div key={label} style={{ background: 'var(--surface-3)', borderRadius: 6, padding: 10 }}>
                      <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 4 }}>{label}</div>
                      <div {...en} style={{ fontSize: 12, whiteSpace: 'pre-wrap', textAlign: 'start' }}>{text}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          <p style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 12 }}>{t('Compared word by word, ignoring numbering and page layout. Read the passage itself before relying on it.')}</p>
        </div>
      )}
    </Modal>
  );
}

export default function FifaLibrary() {
  const canEdit = useCan('edit');
  const canDelete = useCan('manage_settings');
  const { confirm, dialog } = useConfirm();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState('');
  const [openOlder, setOpenOlder] = useState({});
  const [viewing, setViewing] = useState(null);
  const [adding, setAdding] = useState(null);     // true for a new document, a row to add its PDF
  const [reading, setReading] = useState(null);
  const [comparing, setComparing] = useState(null);

  const load = () => loadFifaLibrary().then((d) => { setData(d); setError(null); }, setError);
  useEffect(() => { load(); }, []);

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const docs = (data && data.documents) || [];
    const by = new Map();
    docs.forEach((d) => { if (!by.has(d.docKey)) by.set(d.docKey, []); by.get(d.docKey).push(d); });
    return [...by.values()]
      .filter((rows) => rows.some((d) => (!topic || (d.topics || []).includes(topic))
        && (!term || `${d.title} ${d.edition} ${d.circularNo || ''}`.toLowerCase().includes(term))))
      .map((rows) => ({ key: rows[0].docKey, rows, head: rows.find((d) => d.state === 'current') || rows[0] }))
      .sort((a, b) => a.head.title.localeCompare(b.head.title));
  }, [data, search, topic]);

  const onFinding = async (f, state) => {
    try { await markFifaFinding(f.id, state); setData((d) => ({ ...d, findings: d.findings.filter((x) => x.id !== f.id) })); } catch (e) { toast.error(e.message); }
  };
  const onDelete = async (d) => {
    if (!(await confirm(t('Take "{title}, {edition}" out of the library?', { title: d.title, edition: d.edition })))) return;
    try { await deleteFifaDocument(d.id); toast.success(t('Deleted')); load(); } catch (e) { toast.error(e.message); }
  };
  const saved = () => { setAdding(null); setReading(null); load(); };

  const docs = (data && data.documents) || [];
  const findings = (data && data.findings) || [];
  const watch = (data && data.watch) || [];
  const lastCheck = watch.map((w) => w.lastCheckedAt).filter(Boolean).sort().pop();
  const unreadable = watch.filter((w) => w.lastCheckedAt && !w.lastOk);

  return (
    <div>
      {dialog}
      <PageHeader
        title={t('FIFA library')}
        subtitle={data ? t('{n} documents · {m} read in full', { n: docs.length, m: docs.filter((d) => d.read === 'full').length }) : null}
        action={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {canEdit && <button className="btn btn-primary btn-sm" style={{ height: 36 }} onClick={() => setAdding(true)}>{t('Add a document')}</button>}
            <div style={{ height: 36, display: 'flex', alignItems: 'center' }}>
              <SearchInput value={search} onChange={setSearch} placeholder={t('Search title or circular number')} />
            </div>
          </div>
        }
      >
        <div className="filter-bar" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
          <ChipGroup options={['', ...TOPICS]} labels={[t('All topics'), ...TOPICS.map((k) => TOPIC_LABEL[k])]} value={topic} onChange={(v) => setTopic(v ?? '')} required />
        </div>
        <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--text-3)' }}>
          {lastCheck ? t("FIFA's lists last checked {date}", { date: fmtDate(lastCheck.slice(0, 10)) }) : t("FIFA's lists have not been checked yet. The check runs every week.")}
          {unreadable.map((w) => <span key={w.id} style={{ color: 'var(--amber)' }}> · {t('Could not read: {name}', { name: w.name })}</span>)}
        </div>
      </PageHeader>

      {error ? <ErrorState error={error} onRetry={load} /> : !data ? <Skeleton rows={6} /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {findings.length > 0 && (
            <div className="card card-body" style={{ padding: '12px 16px', borderInlineStart: '3px solid var(--gold)' }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{t('What changed ({n})', { n: findings.length })}</div>
              {findings.map((f) => <FindingRow key={f.id} f={f} canEdit={canEdit} onState={onFinding} />)}
            </div>
          )}
          {groups.length === 0 ? <Empty message={t('No document matches.')} /> : groups.map(({ key, rows, head }) => {
            const older = rows.filter((d) => d.state === 'superseded');
            const shown = rows.filter((d) => d.state !== 'superseded');
            const visible = openOlder[key] ? rows : (shown.length ? shown : rows.slice(0, 1));
            return (
              <div key={key} className="card card-body" style={{ padding: '12px 16px' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <a {...en} href={head.pageUrl || head.pdfUrl || undefined} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--text-1)', textDecoration: 'none', textAlign: 'start' }}>{head.title}</a>
                  <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{KIND_LABEL[head.kind] || ''}</span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                  {(head.topics || []).map((k) => <span key={k} style={pill('var(--surface-3)', 'var(--text-2)')}>{TOPIC_LABEL[k] || k}</span>)}
                </div>
                <div style={{ marginTop: 6 }}>
                  {visible.map((d) => (
                    <DocRow key={d.id} d={d} canEdit={canEdit} canDelete={canDelete}
                      hasOlder={rows.some((x) => x.id !== d.id && String(x.inForceFrom || x.issuedOn || '') < String(d.inForceFrom || d.issuedOn || ''))}
                      onOpen={setViewing} onRead={setReading} onFile={(r) => setAdding(r)} onCompare={setComparing} onDelete={onDelete} />
                  ))}
                </div>
                {older.length > 0 && shown.length > 0 && (
                  <button className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => setOpenOlder((o) => ({ ...o, [key]: !o[key] }))}>
                    {openOlder[key] ? t('Hide earlier editions') : t('Earlier editions ({n})', { n: older.length })}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {viewing && <DocViewer files={[viewing.file]} title={`${viewing.title}, ${viewing.edition}`} onClose={() => setViewing(null)} />}
      {adding && <AddDialog row={adding === true ? null : adding} onClose={() => setAdding(null)} onSaved={saved} />}
      {reading && <ReadDialog row={reading} onClose={() => setReading(null)} onSaved={saved} />}
      {comparing && <CompareDialog row={comparing} onClose={() => setComparing(null)} />}
    </div>
  );
}
