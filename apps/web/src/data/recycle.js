// The recycle bin: everything soft-deleted in the last 30 days, across the
// collections that support it, with restore and (admin) permanent delete.
import { listenCollection, restoreDoc_, purgeDoc_, SOFT_DELETE } from 'lib/db';
import { playerName, contactOrgName } from '@goldas/domain';

// The kind of each soft-deleted collection, as an English interface key: the
// recycle bin shows it through t(), in the interface language.
export const RECYCLE_LABELS = {
  players: 'Player', clubs: 'Club', deals: 'Deal', club_requirements: 'Requirement',
  contacts: 'Contact', matches: 'Match', tasks: 'Task', trainings: 'Training', meetings: 'Meeting',
};

export const recycleTitle = (path, r) => {
  switch (path) {
    case 'players': return playerName(r);
    case 'clubs': return r.name;
    case 'deals': return `${r.playerName} ↔ ${r.clubName}`;
    case 'club_requirements': return `${r.clubName || ''} · ${r.requiredPosition || ''}`;
    // An agency contact shows its agency (migration 012), a club contact its club.
    case 'contacts': return `${r.contactName || ''} (${contactOrgName(r)})`;
    case 'matches': return `${r.homeTeam || ''} – ${r.awayTeam || ''} ${r.date || ''}`;
    case 'tasks': return r.title || r.text || '';
    case 'meetings': return `${r.title || ''} ${r.date || ''}`;
    default: return r.name || r.title || r.id;
  }
};

export const listenRecycleBin = (callback) => {
  const paths = [...SOFT_DELETE];
  const state = {};
  const emit = () => callback(paths.flatMap((p) => (state[p] || []).map((r) => ({ ...r, _path: p }))));
  const unsubs = paths.map((p) => listenCollection(p, (rows) => { state[p] = rows.filter((r) => r.deletedAt); emit(); }, { includeDeleted: true }));
  return () => unsubs.forEach((u) => u());
};

export const restoreItem = (item) => restoreDoc_(item._path, item.id);
// A purged deal's money document goes with it (admins only purge, and they have 'money'; the
// nightly sweep deletes any money document left without its deal).
export const purgeItem = async (item) => {
  await purgeDoc_(item._path, item.id);
  if (item._path === 'deals') {
    const { purgeDealMoney } = await import('data/dealMoney');
    await purgeDealMoney(item.id).catch((e) => console.warn('deal money purge failed:', e?.message));
  }
};
