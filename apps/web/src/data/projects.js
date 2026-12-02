// Golda's projects (wave 3): a multi-day job such as finding a player a club,
// with its plan, its club shortlist and a short log. The browser never reads
// golda_projects itself: it goes through the signed-in golda-projects
// function, which applies the permissions (a non-admin sees the projects he
// owns and those of players he can see) and audits every change.
import { callFunctionJson } from 'lib/api';

/** A time the server sent (ISO text, milliseconds or a serialized Timestamp) as milliseconds, or 0. */
export const projectTime = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const n = Date.parse(v); return Number.isNaN(n) ? 0 : n; }
  const s = v._seconds ?? v.seconds;
  return typeof s === 'number' ? s * 1000 : 0;
};

/** The projects I may see, or one player's: resolves with an array (latest change first). */
export const fetchProjects = async ({ playerId } = {}) => {
  const data = await callFunctionJson('golda-projects', { query: playerId ? { playerId } : undefined });
  const list = Array.isArray(data?.projects) ? data.projects : [];
  return list.filter((p) => p && p.id && !p.deletedAt)
    .sort((a, b) => projectTime(b.lastChangeAt || b.createdAt) - projectTime(a.lastChangeAt || a.createdAt));
};

/** Pause ('paused'), continue ('active') or close ('cancelled') a project. */
export const setProjectStatus = (id, status) =>
  callFunctionJson('golda-projects', { method: 'POST', body: { id, status } });
