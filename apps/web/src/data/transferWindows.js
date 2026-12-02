// Transfer windows (FIFA wave, package B). Everything goes through the
// signed-in function netlify/functions/fifa-windows.js; the browser never
// reads the fifa_windows collection itself. The server checks the role of
// each write again (a claim: edit; the CSV and a decision: manage_settings).
import { callFunctionJson } from 'lib/api';

/** Every association's windows with the claims behind each date, the open findings, the last changes and the open deals per association. */
export const loadTransferWindows = () => callFunctionJson('fifa-windows');

const post = (body) => callFunctionJson('fifa-windows', { method: 'POST', body });

/** One dated claim with its source: { association, category, source, opens, closes, closesAt, url, document, note }. */
export const addWindowClaim = (claim) => post({ action: 'claim', ...claim });

/** FIFA's CSV as text: answers the summary and an importId; nothing is saved yet. */
export const previewWindowsCsv = (csv) => post({ action: 'preview', csv });

/** Saves a previewed import. */
export const commitWindowsCsv = (importId) => post({ action: 'commit', importId });

/** An admin chooses which source a period uses ({ association, periodId, use }), or clears the choice ({ clear: true }). */
export const resolveWindow = (body) => post({ action: 'resolve', ...body });
