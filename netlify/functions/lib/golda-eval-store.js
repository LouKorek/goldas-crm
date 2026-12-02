// An in-memory stand-in for Firestore, for the nightly quality test
// (lib/golda-eval.js). The test runs Golda's real agent code against a small
// made-up agency kept here, so it never reads or changes the live CRM.
//
//   memoryStore(seed) → a db with the parts of the Firestore API the agent's
//   read tools use: collection(path).doc(id).get/set/update/delete, sub-
//   collections, add, where (==, !=, <, <=, >, >=, in, array-contains),
//   orderBy, limit, runTransaction.
//   seed: { players: { p1: {...} }, 'a/b/c': { id: {...} } }
//
// Values are deep-copied in and out, so a tool can never change the seed by
// reference. Nothing here touches the network.
const DELETE = Symbol('delete');
const fieldValue = { serverTimestamp: () => new Date().toISOString(), delete: () => DELETE };

const copy = (v) => (v === undefined ? undefined : structuredClone(v));

function withChanges(base, patch) {
  const out = copy(base || {});
  for (const [k, v] of Object.entries(patch || {})) {
    const parts = k.split('.');
    let o = out;
    for (const p of parts.slice(0, -1)) { if (!o[p] || typeof o[p] !== 'object') o[p] = {}; o = o[p]; }
    const last = parts[parts.length - 1];
    if (v === DELETE) delete o[last]; else o[last] = copy(v);
  }
  return out;
}

const cmp = (a, b) => {
  const x = a instanceof Date ? a.getTime() : a, y = b instanceof Date ? b.getTime() : b;
  return x < y ? -1 : x > y ? 1 : 0;
};
const has = (v) => v !== undefined && v !== null;
function passes(d, [f, op, v]) {
  const x = String(f).split('.').reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), d);
  switch (op) {
    case '==': return x === v || (x instanceof Date && v instanceof Date && x.getTime() === v.getTime());
    case '!=': return has(x) && x !== v;
    case '<': return has(x) && cmp(x, v) < 0;
    case '<=': return has(x) && cmp(x, v) <= 0;
    case '>': return has(x) && cmp(x, v) > 0;
    case '>=': return has(x) && cmp(x, v) >= 0;
    case 'in': return Array.isArray(v) && v.includes(x);
    case 'array-contains': return Array.isArray(x) && x.includes(v);
    default: throw new Error(`memory store: the query operator ${op} is not supported`);
  }
}

function memoryStore(seed = {}) {
  const data = new Map();
  let n = 0;
  const col = (path) => { if (!data.has(path)) data.set(path, new Map()); return data.get(path); };
  for (const [path, docs] of Object.entries(seed || {})) for (const [id, v] of Object.entries(docs || {})) col(path).set(id, copy(v));

  const snapOf = (path, id) => { const v = col(path).get(id); return { id, exists: v !== undefined, data: () => copy(v), ref: doc(path, id) }; };
  function doc(path, id) {
    return {
      id,
      path: `${path}/${id}`,
      get: async () => snapOf(path, id),
      set: async (v, o) => { col(path).set(id, withChanges(o && o.merge ? col(path).get(id) : {}, v)); },
      update: async (v) => {
        if (!col(path).has(id)) throw new Error(`memory store: no document ${path}/${id} to update`);
        col(path).set(id, withChanges(col(path).get(id), v));
      },
      delete: async () => { col(path).delete(id); },
      collection: (sub) => collection(`${path}/${id}/${sub}`),
    };
  }
  function query(path, filters = [], order = [], max = null) {
    return {
      where: (f, op, v) => query(path, [...filters, [f, op, v]], order, max),
      orderBy: (f, dir = 'asc') => query(path, filters, [...order, [f, dir]], max),
      limit: (k) => query(path, filters, order, Number(k)),
      get: async () => {
        let rows = [...col(path)].filter(([, v]) => filters.every((x) => passes(v, x)));
        if (order.length) {
          rows.sort(([, a], [, b]) => {
            for (const [f, dir] of order) {
              const c = cmp(a[f], b[f]);
              if (c) return dir === 'desc' ? -c : c;
            }
            return 0;
          });
        }
        if (max !== null) rows = rows.slice(0, max);
        const docs = rows.map(([id]) => snapOf(path, id));
        return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
      },
    };
  }
  function collection(path) {
    return {
      ...query(path),
      doc: (id) => doc(path, id || `auto${++n}`),
      add: async (v) => { const id = `new${++n}`; col(path).set(id, withChanges({}, v)); return doc(path, id); },
    };
  }
  const runTransaction = async (fn) => fn({
    get: (ref) => ref.get(), set: (ref, v, o) => ref.set(v, o), update: (ref, v) => ref.update(v), delete: (ref) => ref.delete(),
  });
  /** Every document of a collection as plain data. */
  const all = (path) => [...col(path)].map(([id, v]) => ({ id, ...copy(v) }));
  return { collection, runTransaction, all, data };
}

/** The `admin` the agent's tools expect, with field values the store understands. */
const memoryAdmin = { firestore: { FieldValue: fieldValue } };

module.exports = { memoryStore, memoryAdmin };
