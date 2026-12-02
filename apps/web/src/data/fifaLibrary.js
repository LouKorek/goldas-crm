// The FIFA library (FIFA wave, package C). Everything goes through the
// signed-in function netlify/functions/fifa-library.js; the browser never
// reads the fifa_documents collection itself. The PDF itself is stored with
// the existing uploadFile (lib/db.js) before the document is registered.
import { callFunctionJson } from 'lib/api';

const post = (body) => callFunctionJson('fifa-library', { method: 'POST', body });

/** The library rows, the open findings and the watch's last read: { today, documents, findings, watch }. */
export const loadFifaLibrary = () => callFunctionJson('fifa-library');

/**
 * Registers a document, or adds a file to an existing row (id). `file` is what
 * uploadFile answered; the server reads the PDF's text from it.
 */
export const addFifaDocument = (fields) => post({ action: 'add', ...fields }).then((r) => r.document);

/** Whether a document was read: read is full | part | no. */
export const markFifaRead = (id, read, readNote = '') => post({ action: 'markRead', id, read, readNote });

/** A finding of the weekly watch: open | seen | done | dismissed. */
export const markFifaFinding = (id, state) => post({ action: 'finding', id, state });

/** The relied-on passages against the previous edition: { results: [{ ref, result, before, after }] }. */
export const compareFifaEdition = (id) => post({ action: 'compare', id });

/** Takes a document out of the library (admins). */
export const deleteFifaDocument = (id) => post({ action: 'delete', id });
