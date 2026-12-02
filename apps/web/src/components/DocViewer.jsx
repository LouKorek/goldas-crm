// Document viewer: the files attached to a record (contract, passport,
// representation agreement) opened inside the app. A stored file is a base64
// data URL reassembled from Firestore chunks; Chrome refuses to open such a
// URL in a new tab, so it is turned into a Blob URL and shown in a modal
// (an image inline, a PDF or text in an iframe) with a download button. A file
// the browser cannot show (an Excel Golda made, a Word document) gets a panel
// with its name, type and size and big Download / Share buttons instead of an
// empty frame. Used by the players list, the player page and Golda's chat.
import React, { useState, useEffect } from 'react';
import { resolveFileUrl } from 'lib/db';
import { t, locale, plainMarks, fmtLongDate } from 'lib/i18n';
import { Modal, toast } from 'components/ui/UI';

const EXT = (name) => (/\.([a-z0-9]{1,5})$/i.exec(String(name || '')) || [])[1]?.toLowerCase() || '';
const SHEET_TYPES = /spreadsheetml|ms-excel|text\/csv/;
const WORD_TYPES = /wordprocessingml|msword/;

/** What a stored file is, for its icon and label: sheet, word, image, pdf or file. */
export function fileKind(f) {
  const type = String(f?.type || '').toLowerCase();
  const ext = EXT(f?.name || f?.originalName);
  if (SHEET_TYPES.test(type) || ['xlsx', 'xls', 'csv'].includes(ext)) return 'sheet';
  if (WORD_TYPES.test(type) || ['docx', 'doc'].includes(ext)) return 'word';
  if (type.startsWith('image/')) return 'image';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  return 'file';
}

// How the viewer shows a file: a picture, a frame (PDF, plain text) or the download panel.
const showAs = (f) => {
  const type = String(f?.type || '').toLowerCase();
  const kind = fileKind(f);
  if (kind === 'image') return 'image';
  if (kind === 'pdf' || (type.startsWith('text/') && kind !== 'sheet')) return 'frame';
  return 'panel';
};

// The kind's glyph, on the app icon set's 16×16 grid and stroke (components/ui/Icons.jsx).
const G = { stroke: 'currentColor', strokeWidth: 1.5, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' };
const GLYPHS = {
  sheet: <><rect x="2.5" y="2.5" width="11" height="11" rx="1" {...G} /><path d="M2.5 6h11M2.5 9.5h11M6.5 6v7.5" {...G} /></>,
  word: <><path d="M4 2.5h5.2L12.5 5.8v7.7H4z" {...G} /><path d="M9.2 2.5v3.3h3.3M6 8.2l.8 3.3 1.2-2.4 1.2 2.4.8-3.3" {...G} /></>,
  image: <><rect x="2.5" y="3" width="11" height="10" rx="1" {...G} /><circle cx="6" cy="6.5" r="1.2" {...G} /><path d="M2.5 11.5l3.2-3 2.6 2.4 1.9-1.6 3.3 2.9" {...G} /></>,
  pdf: <><path d="M4 2.5h5.2L12.5 5.8v7.7H4z" {...G} /><path d="M9.2 2.5v3.3h3.3M6.2 8.6h3.6M6.2 11h3.6" {...G} /></>,
  file: <><path d="M4 2.5h5.2L12.5 5.8v7.7H4z" {...G} /><path d="M9.2 2.5v3.3h3.3" {...G} /></>,
};
/** A small icon for a file chip or the panel: a grid for a spreadsheet, a page for a document. */
export function FileGlyph({ file, kind, size = 14 }) {
  const k = kind || fileKind(file);
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>{GLYPHS[k] || GLYPHS.file}</svg>;
}

/**
 * "12 KB", "1.4 MB": the number in the interface language's format (Western
 * digits), the unit in Latin letters as file sizes are written everywhere.
 * Shown inside a left-to-right isolate, so "6 KB" reads the same on a Hebrew
 * or Arabic screen (ICU's own unit patterns for he/ar turn it around).
 */
export function fmtFileSize(bytes) {
  const n = Number(bytes);
  if (!(n > 0)) return '';
  const mb = n >= 1024 * 1024;
  const v = mb ? n / (1024 * 1024) : Math.max(1, Math.round(n / 1024));
  let num;
  try { num = plainMarks(new Intl.NumberFormat(locale(), { maximumFractionDigits: mb ? 1 : 0 }).format(v)); } catch { num = String(mb ? v.toFixed(1) : v); }
  return `${num} ${mb ? 'MB' : 'KB'}`;
}

const KIND_LABEL = { sheet: 'Excel spreadsheet', word: 'Word document', image: 'Photo', pdf: 'PDF document' };
const typeLabel = (f) => {
  const k = fileKind(f);
  if (KIND_LABEL[k]) return t(KIND_LABEL[k]);
  const ext = EXT(f?.name || f?.originalName);
  return ext ? t('{ext} file', { ext: ext.toUpperCase() }) : t('File');
};

export default function DocViewer({ files, title, onClose, onRename, initialIndex = 0 }) {
  const [idx, setIdx] = useState(Math.min(initialIndex, Math.max(0, (files?.length || 1) - 1)));
  const [renaming, setRenaming] = useState(null);   // draft name while editing
  const file = files?.[idx];
  const [url, setUrl] = useState(null);
  const [bytes, setBytes] = useState(0);            // the loaded file's size, when its reference has none
  const [loadingFile, setLoadingFile] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let objectUrl = null;
    setUrl(null);
    if (!file) return;
    setLoadingFile(true);
    resolveFileUrl(file)
      .then(async (dataUrl) => {
        if (!dataUrl) throw new Error('unavailable');
        // Convert to a Blob URL — Chrome blocks navigating/embedding raw data: URLs.
        const blob = await (await fetch(dataUrl)).blob();
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) { setUrl(objectUrl); setBytes(blob.size); } else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => { if (!cancelled) toast.error(t("Could not load this file.")); })
      .finally(() => { if (!cancelled) setLoadingFile(false); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [file]);
  // Share the file itself (WhatsApp, mail) where the browser allows it: phones mostly.
  const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const share = async () => {
    try {
      const blob = await (await fetch(url)).blob();
      const f = new File([blob], file.name || 'file', { type: file.type || blob.type });
      if (!navigator.canShare({ files: [f] })) { toast.error(t('Sharing is not available here.')); return; }
      await navigator.share({ files: [f], title: file.name });
    } catch (e) { if (e?.name !== 'AbortError') toast.error(t('Could not share this file.')); }
  };
  const saveName = async () => {
    const name = (renaming || '').trim();
    if (!name) return;
    try { await onRename(idx, name); setRenaming(null); toast.success(t("File renamed.")); }
    catch (e) { toast.error(e.message || 'Rename failed.'); }
  };
  return (
    <Modal title={title} onClose={onClose} wide viewOnly>
      {!files?.length ? (
        <p style={{color:'var(--text-3)'}}>{t("No documents uploaded yet.")}</p>
      ) : (
        <>
          {files.length > 1 && (
            <div style={{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}}>
              {files.map((f,i)=>(
                <button key={i} className={`chip${i===idx?' active':''}`} onClick={()=>{ setIdx(i); setRenaming(null); }}>
                  {f.name}
                </button>
              ))}
            </div>
          )}
          {file && (
            <div>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
                {renaming !== null ? (
                  <div style={{display:'flex',gap:6,flex:1,marginInlineEnd:8}}>
                    <input autoFocus value={renaming} onChange={e=>setRenaming(e.target.value)}
                      onKeyDown={e=>{ if (e.key==='Enter') saveName(); if (e.key==='Escape') setRenaming(null); }} />
                    <button className="btn btn-primary btn-sm" disabled={!renaming.trim()} onClick={saveName}>{t("Save")}</button>
                    <button className="btn btn-ghost btn-sm" onClick={()=>setRenaming(null)}>{t("Cancel")}</button>
                  </div>
                ) : (
                  <div style={{fontSize:12,color:'var(--text-3)',minWidth:0,overflowWrap:'anywhere'}}>
                    <bdi>{file.name}</bdi>{file.uploadedAt ? <> · <bdi>{fmtLongDate(file.uploadedAt, { day: '2-digit', month: '2-digit', year: 'numeric' })}</bdi></> : null}{file.uploadedBy ? <> · <bdi>{file.uploadedBy}</bdi></> : null}
                  </div>
                )}
                <div style={{display:'flex',gap:6,flexShrink:0}}>
                  {onRename && renaming === null && <button className="btn btn-secondary btn-sm" onClick={()=>setRenaming(file.name||'')}>{t("✎ Rename")}</button>}
                  {/* The panel below carries Download and Share itself. */}
                  {url && canShare && showAs(file) !== 'panel' && <button type="button" className="btn btn-secondary btn-sm" onClick={share}>{t("Share")}</button>}
                  {url && showAs(file) !== 'panel' && <a href={url} download={file.name} className="btn btn-primary btn-sm">{t("⬇ Download")}</a>}
                </div>
              </div>
              {loadingFile || !url ? (
                <div style={{padding:40,textAlign:'center',color:'var(--text-3)'}}>{loadingFile ? t('Loading file…') : t('File unavailable.')}</div>
              ) : showAs(file) === 'image' ? (
                <img src={url} alt={file.name} style={{width:'100%',borderRadius: 6,border:'1px solid var(--border)'}} />
              ) : showAs(file) === 'frame' ? (
                <iframe src={url} style={{width:'100%',height:480,borderRadius: 6,border:'1px solid var(--border)'}} title={file.name} />
              ) : (
                <FilePanel file={file} size={file.size || bytes} url={url} onShare={canShare ? share : null} />
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

// A file the browser cannot show (an Excel, a Word document): what it is, and the two ways to open it.
function FilePanel({ file, size, url, onShare }) {
  const kind = typeLabel(file), bytes = fmtFileSize(size);
  return (
    <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:12,textAlign:'center',padding:'32px 16px',borderRadius:6,border:'1px solid var(--border)',background:'var(--surface-2)'}}>
      <span style={{color:'var(--gold)',display:'inline-flex'}}><FileGlyph file={file} size={40} /></span>
      <div style={{minWidth:0,maxWidth:'100%'}}>
        <div dir="auto" style={{fontSize:15,fontWeight:600,color:'var(--text-1)',overflowWrap:'anywhere'}}>{file.name}</div>
        <div style={{fontSize:12,color:'var(--text-3)',marginTop:4}}>{kind}{bytes ? <> · <bdi dir="ltr">{bytes}</bdi></> : null}</div>
      </div>
      <p style={{margin:0,fontSize:13,color:'var(--text-2)',maxWidth:380}}>
        {fileKind(file) === 'sheet' ? t('This file opens in Excel or Google Sheets. Download it, or share it to another app.') : t('This file cannot be shown here. Download it, or share it to another app.')}
      </p>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',justifyContent:'center'}}>
        <a href={url} download={file.name} className="btn btn-primary">{t('⬇ Download')}</a>
        {onShare && <button type="button" className="btn btn-secondary" onClick={onShare}>{t('Share')}</button>}
      </div>
    </div>
  );
}
