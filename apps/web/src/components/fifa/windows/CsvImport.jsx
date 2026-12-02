// An admin loads FIFA's CSV (the "Download CSV" button of FIFA's transfer
// windows page): the server answers what would change, nothing is saved until
// "Save the import". Old dates are never overwritten; each row becomes a
// claim of the source "FIFA (TMS)" read on the day of the import.
import React, { useState } from 'react';
import { Modal, Field, toast } from 'components/ui/UI';
import { t } from 'lib/i18n';
import { previewWindowsCsv, commitWindowsCsv } from 'data/transferWindows';

const LINES = [
  ['rows', (n) => t('Rows: {n}', { n })],
  ['added', (n) => t('Added: {n}', { n })],
  ['changed', (n) => t('Changed: {n}', { n })],
  ['confirmed', (n) => t('Confirmed: {n}', { n })],
  ['removed', (n) => t("No longer in FIFA's file (kept): {n}", { n })],
  ['unknown', (n) => t('Names without a FIFA code: {n}', { n })],
  ['skipped', (n) => t('Rows not read: {n}', { n })],
];

export default function CsvImport({ onClose, onDone }) {
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const read = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setBusy(true);
    setPreview(null);
    try { setPreview(await previewWindowsCsv(await file.text())); }
    catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try { await commitWindowsCsv(preview.importId); toast.success(t('Saved.')); onDone(); }
    catch (err) { toast.error(err.message); }
    finally { setBusy(false); }
  };
  const s = (preview && preview.summary) || {};
  const footer = (
    <>
      <button type="button" className="btn btn-ghost" onClick={onClose}>{t('Cancel')}</button>
      <button type="button" className="btn btn-primary" disabled={!preview || busy} onClick={save}>{t('Save the import')}</button>
    </>
  );
  return (
    <Modal title={t('Import FIFA CSV')} onClose={onClose} footer={footer}>
      <div style={{ display: 'grid', gap: 12 }}>
        <Field label={t("Choose FIFA's CSV file")}>
          <input type="file" accept=".csv,text/csv" disabled={busy} onChange={read} />
        </Field>
        {preview && (
          <ul style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4, fontSize: 13 }}>
            {LINES.map(([k, say]) => <li key={k}>{say(s[k] || 0)}</li>)}
            {s.conflicts > 0 && <li style={{ color: 'var(--amber)' }}>{t('Sources disagree')}: <span className="bidi">{s.conflicts}</span></li>}
          </ul>
        )}
        {preview && preview.unknown && preview.unknown.length > 0 && (
          <div className="form-hint">{preview.unknown.join(' · ')}</div>
        )}
      </div>
    </Modal>
  );
}
