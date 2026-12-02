// The FIFA library (FIFA wave, package C). Everything goes through the
// signed-in function netlify/functions/fifa-library.js; the browser never
// reads the fifa_documents collection itself. The PDF itself is stored with
// the existing uploadFile (lib/db.js) before the document is registered.
//
// SCAFFOLD (plan 3.1): the module exists so the screen has its data layer;
// package C writes the calls. Nothing calls it yet.
import { callFunctionJson } from 'lib/api';

/** The library rows and the open findings. */
export const loadFifaLibrary = () => callFunctionJson('fifa-library');
