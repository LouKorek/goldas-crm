// Harness only: the real lib/db with listenCollection served from fixtures.
export * from '../src/lib/db.js';
import { FIXTURES } from './fixtures.js';

const listeners = {};
// A listener asked with { includeDeleted: true } (the recycle bin) also gets the soft-deleted rows.
const emit = (path) => (listeners[path] || []).forEach((cb) => cb((FIXTURES[path] || []).filter((r) => cb.includeDeleted || !r.deletedAt)));

// Every collection this page listened to, in order (the money check reads it:
// scripts/money-harness-check.mjs).
window.__listened = window.__listened || [];
export const listenCollection = (path, callback, opts = {}) => {
  window.__listened.push(path);
  const cb = (rows) => callback(rows);
  cb.includeDeleted = !!opts.includeDeleted;
  (listeners[path] = listeners[path] || []).push(cb);
  setTimeout(() => emit(path), 0);
  return () => { listeners[path] = (listeners[path] || []).filter((x) => x !== cb); };
};

// Edits stay in this page's memory (never the real database), so the forms
// can be tried in the harness. A dotted key ("monthlyReports.2026-10") sets
// one entry of a map, like Firestore.
export const updateDoc_ = async (path, id, data) => {
  const rows = FIXTURES[path] || [];
  if (!rows.some((r) => r.id === id)) throw new Error('not found (harness)');
  FIXTURES[path] = rows.map((r) => {
    if (r.id !== id) return r;
    const next = { ...r };
    for (const [k, v] of Object.entries(data || {})) {
      const parts = k.split('.');
      let o = next;
      for (const p of parts.slice(0, -1)) o = (o[p] = { ...(o[p] || {}) });
      o[parts[parts.length - 1]] = v;
    }
    return next;
  });
  setTimeout(() => emit(path), 0);
};
