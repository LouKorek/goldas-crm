// Video harness stand-in for data/completeness: last night's match sync found
// every represented player's fixtures, so nothing is stuck.
export const listenSyncReport = (cb) => {
  const id = setTimeout(() => cb({ runAt: new Date(Date.now() - 6 * 3600e3).toISOString(), list: [] }), 50);
  return () => clearTimeout(id);
};
export const scoreTone = (score) => (score >= 80 ? 'var(--green-ok)' : score >= 50 ? 'var(--amber)' : 'var(--red)');
export const scoreBg = (score) => (score >= 80 ? 'var(--green-bg)' : score >= 50 ? 'var(--amber-bg)' : 'var(--red-bg)');
