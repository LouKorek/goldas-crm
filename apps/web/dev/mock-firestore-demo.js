// Video harness only (vite.video.config.js aliases 'firebase/firestore' here):
// an in-page Firestore over the demo book (dev/fixtures-demo.js). Reads,
// listeners, queries and writes all stay in this page's memory, so every
// screen that talks to Firestore directly (lib/db, data/dealMoney, data/golda,
// app_meta documents...) gets demo data and nothing ever reaches a server.
import { FIXTURES } from './fixtures-demo.js';
import { Timestamp } from './demo-timestamp.js';

export { Timestamp };

const DB = { __demo: true, type: 'firestore' };
const DELETE = { __op: 'delete' };
const SERVER_TS = { __op: 'serverTimestamp' };

// ── References ─────────────────────────────────────────────────────────────
const join = (parts) => parts.filter((p) => p !== undefined && p !== null && p !== '').map(String).join('/');
let autoId = 0;
const newId = () => `demo${Date.now().toString(36)}${(autoId++).toString(36)}`;

export const getFirestore = () => DB;
export const initializeFirestore = () => DB;
export const persistentLocalCache = () => ({});
export const persistentMultipleTabManager = () => ({});
export const memoryLocalCache = () => ({});
export const connectFirestoreEmulator = () => {};
export const enableIndexedDbPersistence = async () => {};

export function collection(parent, ...segments) {
  const base = parent && parent.type === 'doc' ? parent.path : '';
  const path = join([base, ...segments]);
  return { type: 'collection', path, id: path.split('/').pop(), firestore: DB };
}

export function doc(parent, ...segments) {
  let path;
  if (parent && parent.type === 'collection') path = join([parent.path, ...(segments.length ? segments : [newId()])]);
  else if (parent && parent.type === 'doc') path = join([parent.path, ...segments]);
  else path = join(segments);
  const parts = path.split('/');
  const id = parts.pop();
  return { type: 'doc', path, id, parentPath: parts.join('/'), firestore: DB };
}

export const where = (field, op, value) => ({ kind: 'where', field, op, value });
export const orderBy = (field, dir = 'asc') => ({ kind: 'orderBy', field, dir });
export const limit = (n) => ({ kind: 'limit', n });
export const limitToLast = (n) => ({ kind: 'limitToLast', n });
export const startAfter = () => ({ kind: 'noop' });
export const documentId = () => '__name__';

export function query(ref, ...constraints) {
  return { type: 'query', path: ref.path, constraints: [...(ref.constraints || []), ...constraints], firestore: DB };
}

// ── Values ─────────────────────────────────────────────────────────────────
export const serverTimestamp = () => SERVER_TS;
export const deleteField = () => DELETE;
export const increment = (n) => ({ __op: 'increment', n });
export const arrayUnion = (...items) => ({ __op: 'union', items });
export const arrayRemove = (...items) => ({ __op: 'remove', items });

const resolve = (current, v) => {
  if (v === SERVER_TS) return Timestamp.now();
  if (v && v.__op === 'increment') return (Number(current) || 0) + v.n;
  if (v && v.__op === 'union') return [...(Array.isArray(current) ? current : []), ...v.items.filter((x) => !(current || []).includes(x))];
  if (v && v.__op === 'remove') return (Array.isArray(current) ? current : []).filter((x) => !v.items.includes(x));
  if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && !(v instanceof Date)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (x !== DELETE) out[k] = resolve(current && current[k], x);
    return out;
  }
  return v;
};

const rowsOf = (colPath) => (FIXTURES[colPath] = FIXTURES[colPath] || []);
const findRow = (ref) => rowsOf(ref.parentPath).find((r) => String(r.id) === String(ref.id));

const field = (row, name) => {
  if (name === '__name__') return row.id;
  return String(name).split('.').reduce((o, k) => (o == null ? undefined : o[k]), row);
};
const cmpVal = (v) => (v instanceof Timestamp ? v.toMillis() : v instanceof Date ? v.getTime() : v);
const compare = (a, b) => {
  const x = cmpVal(a); const y = cmpVal(b);
  if (x === y) return 0;
  if (x === undefined || x === null) return -1;
  if (y === undefined || y === null) return 1;
  return x < y ? -1 : 1;
};

function matches(row, c) {
  const v = field(row, c.field);
  switch (c.op) {
    case '==': return cmpVal(v) === cmpVal(c.value);
    case '!=': return cmpVal(v) !== cmpVal(c.value);
    case '<': return v !== undefined && compare(v, c.value) < 0;
    case '<=': return v !== undefined && compare(v, c.value) <= 0;
    case '>': return v !== undefined && compare(v, c.value) > 0;
    case '>=': return v !== undefined && compare(v, c.value) >= 0;
    case 'in': return (c.value || []).some((x) => cmpVal(x) === cmpVal(v));
    case 'not-in': return !(c.value || []).some((x) => cmpVal(x) === cmpVal(v));
    case 'array-contains': return Array.isArray(v) && v.includes(c.value);
    case 'array-contains-any': return Array.isArray(v) && v.some((x) => (c.value || []).includes(x));
    default: return true;
  }
}

function runQuery(q) {
  let rows = [...rowsOf(q.path)];
  for (const c of q.constraints || []) {
    if (c.kind === 'where') rows = rows.filter((r) => matches(r, c));
  }
  const orders = (q.constraints || []).filter((c) => c.kind === 'orderBy');
  if (orders.length) {
    rows.sort((a, b) => {
      for (const o of orders) {
        const d = compare(field(a, o.field), field(b, o.field));
        if (d) return o.dir === 'desc' ? -d : d;
      }
      return 0;
    });
  }
  for (const c of q.constraints || []) {
    if (c.kind === 'limit') rows = rows.slice(0, c.n);
    if (c.kind === 'limitToLast') rows = rows.slice(-c.n);
  }
  return rows;
}

// ── Snapshots ──────────────────────────────────────────────────────────────
const copy = (row) => {
  const { id: _id, ...data } = row;
  return data;
};
function docSnap(ref, row) {
  return {
    id: ref.id, ref, metadata: { hasPendingWrites: false, fromCache: false },
    exists: () => !!row,
    data: () => (row ? copy(row) : undefined),
    get: (name) => (row ? field(row, name) : undefined),
  };
}
function querySnap(q) {
  const rows = runQuery(q);
  const docs = rows.map((r) => docSnap(doc(DB, q.path, String(r.id)), r));
  return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn) => docs.forEach(fn), docChanges: () => docs.map((d) => ({ type: 'added', doc: d })), metadata: { fromCache: false } };
}

// ── Listeners ──────────────────────────────────────────────────────────────
const listeners = new Map();   // collection path -> Set<fn>
const notify = (colPath) => setTimeout(() => (listeners.get(colPath) || new Set()).forEach((fn) => fn()), 0);

export function onSnapshot(ref, ...args) {
  const opts = args[0] && typeof args[0] === 'object' && !('next' in args[0]) && typeof args[0] !== 'function' ? args.shift() : null;
  void opts;
  const next = typeof args[0] === 'function' ? args[0] : args[0]?.next;
  const colPath = ref.type === 'doc' ? ref.parentPath : ref.path;
  const fire = () => {
    try { next(ref.type === 'doc' ? docSnap(ref, findRow(ref)) : querySnap(ref)); } catch (e) { console.error('[demo firestore]', e); }
  };
  const set = listeners.get(colPath) || new Set();
  set.add(fire);
  listeners.set(colPath, set);
  const id = setTimeout(fire, 0);
  return () => { clearTimeout(id); set.delete(fire); };
}

export const getDoc = async (ref) => docSnap(ref, findRow(ref));
export const getDocFromServer = getDoc;
export const getDocs = async (q) => querySnap(q.type === 'collection' ? query(q) : q);
export const getCountFromServer = async (q) => ({ data: () => ({ count: runQuery(q.type === 'collection' ? query(q) : q).length }) });

// ── Writes ─────────────────────────────────────────────────────────────────
function applyPatch(row, data, { dotted }) {
  const next = { ...row };
  for (const [k, v] of Object.entries(data || {})) {
    const parts = dotted ? k.split('.') : [k];
    let o = next;
    for (const p of parts.slice(0, -1)) o = (o[p] = { ...(o[p] || {}) });
    const last = parts[parts.length - 1];
    if (v === DELETE) delete o[last];
    else o[last] = resolve(o[last], v);
  }
  return next;
}

export async function setDoc(ref, data, options = {}) {
  const rows = rowsOf(ref.parentPath);
  const i = rows.findIndex((r) => String(r.id) === String(ref.id));
  const base = options.merge && i >= 0 ? rows[i] : { id: ref.id };
  const row = options.merge ? applyPatch(base, data, { dotted: false }) : { id: ref.id, ...resolve({}, data) };
  if (options.merge) {
    // merge: nested maps are merged, not replaced
    for (const [k, v] of Object.entries(data || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && !v.__op && base[k] && typeof base[k] === 'object') row[k] = { ...base[k], ...resolve(base[k], v) };
    }
  }
  FIXTURES[ref.parentPath] = i >= 0 ? rows.map((r, j) => (j === i ? row : r)) : [...rows, row];
  notify(ref.parentPath);
}

export async function updateDoc(ref, data) {
  const rows = rowsOf(ref.parentPath);
  const i = rows.findIndex((r) => String(r.id) === String(ref.id));
  if (i < 0) throw new Error(`No document to update: ${ref.path} (demo)`);
  FIXTURES[ref.parentPath] = rows.map((r, j) => (j === i ? applyPatch(r, data, { dotted: true }) : r));
  notify(ref.parentPath);
}

export async function addDoc(colRef, data) {
  const ref = doc(colRef);
  FIXTURES[colRef.path] = [...rowsOf(colRef.path), { id: ref.id, ...resolve({}, data) }];
  notify(colRef.path);
  return ref;
}

export async function deleteDoc(ref) {
  FIXTURES[ref.parentPath] = rowsOf(ref.parentPath).filter((r) => String(r.id) !== String(ref.id));
  notify(ref.parentPath);
}

export function writeBatch() {
  const ops = [];
  const b = {
    set: (ref, data, o) => { ops.push(() => setDoc(ref, data, o)); return b; },
    update: (ref, data) => { ops.push(() => updateDoc(ref, data)); return b; },
    delete: (ref) => { ops.push(() => deleteDoc(ref)); return b; },
    commit: async () => { for (const op of ops) await op(); },
  };
  return b;
}

export async function runTransaction(_db, fn) {
  const tx = {
    get: getDoc,
    set: (ref, d, o) => { setDoc(ref, d, o); return tx; },
    update: (ref, d) => { updateDoc(ref, d); return tx; },
    delete: (ref) => { deleteDoc(ref); return tx; },
  };
  return fn(tx);
}
