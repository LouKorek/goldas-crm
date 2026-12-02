// Transfer windows (FIFA wave, package B). Everything goes through the
// signed-in function netlify/functions/fifa-windows.js; the browser never
// reads the fifa_windows collection itself.
//
// SCAFFOLD (plan 3.1): the module exists so the screen has its data layer;
// package B writes the calls. Nothing calls it yet.
import { callFunctionJson } from 'lib/api';

/** Every association's windows, with the claims behind each date. */
export const loadTransferWindows = () => callFunctionJson('fifa-windows');
