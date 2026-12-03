// The deals' money for a screen that shows it: a Map dealId → money document,
// or null. With money false (a manager, a viewer) data/dealMoney.js is never
// loaded and nothing listens; the screen merges with the domain's
// mergeDealMoney(deals, byId), which leaves the deals as they are on null.
import { useEffect, useState } from 'react';

export function useDealMoney(money) {
  const [byId, setById] = useState(null);
  useEffect(() => {
    if (!money) { setById(null); return undefined; }
    let live = true;
    let unsub = null;
    import('data/dealMoney').then((m) => {
      if (live) unsub = m.listenDealMoney(setById);
    }).catch((e) => console.error('deal money:', e));
    return () => { live = false; if (unsub) unsub(); };
  }, [money]);
  return money ? byId : null;
}
