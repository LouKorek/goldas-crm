// The transfer windows of every association, for the checklist and the
// simulator (package B's data, through data/transferWindows.js). Loaded once
// per page view. Until package B's function answers, or when it fails, the
// list is empty and every countdown says it is unknown: never a guessed date.
import { useEffect, useState } from 'react';
import { loadTransferWindows } from 'data/transferWindows';

let cache = null;

const asList = (r) => {
  if (Array.isArray(r)) return r;
  if (r && Array.isArray(r.associations)) return r.associations;
  return [];
};

/** → { associations: AssocWindows[], ready: boolean } */
export function useWindows() {
  const [associations, setAssociations] = useState(cache || []);
  const [ready, setReady] = useState(Boolean(cache));
  useEffect(() => {
    if (cache) return undefined;
    let live = true;
    (cache ? Promise.resolve(cache) : loadTransferWindows().then(asList).catch(() => []))
      .then((list) => { if (list.length) cache = list; if (live) { setAssociations(list); setReady(true); } });
    return () => { live = false; };
  }, []);
  return { associations, ready };
}
