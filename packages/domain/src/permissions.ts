// Permissions are enforced in code (web, functions, Golda), never in
// firestore.rules. Every check in the system goes through can().

export const ROLES = ['admin', 'manager', 'viewer'] as const;
export type Role = typeof ROLES[number];

export const ACTIONS = [
  'read',             // view any record
  'edit',             // create / update records, attach files
  'delete',           // soft-delete a record (recycle bin)
  'restore',          // restore from the recycle bin
  'purge',            // permanently delete, clear a whole collection
  'run_sync',         // trigger syncs / watches (IFA, TM, IG)
  'manage_users',     // Team screen: add / remove / change roles
  'manage_settings',  // app-wide settings, integrations, backups
  'view_audit',       // read the audit log
  'money',            // see and edit money: payments on deals, the Finance screen, payment alerts
] as const;
export type Action = typeof ACTIONS[number];

const MATRIX: Record<Role, ReadonlySet<Action>> = {
  admin:   new Set<Action>(ACTIONS),
  manager: new Set<Action>(['read', 'edit', 'delete', 'restore', 'run_sync', 'view_audit']),
  viewer:  new Set<Action>(['read']),
};

/**
 * Roles the model reserves for later and nothing grants yet: a scout who
 * only adds candidates, and a player who sees their own portal. Until a
 * matrix row exists they normalise to viewer, so storing one is harmless.
 */
export const FUTURE_ROLES = ['scout', 'player'] as const;
export type FutureRole = typeof FUTURE_ROLES[number];

export const isRole = (v: unknown): v is Role => (ROLES as readonly string[]).includes(String(v));

/** Normalises anything stored as a role into a known Role (unknown -> viewer). */
export const normalizeRole = (v: unknown): Role => (isRole(v) ? v : 'viewer');

export const can = (role: unknown, action: Action): boolean =>
  MATRIX[normalizeRole(role)].has(action);

/**
 * A deal's money (wave 5): its payments, its commission terms and the legacy
 * texts commission, transferFee and salary. Only a role with 'money' reads or
 * writes them; every reader (Golda's tools, the changes log, the Actions log)
 * leaves them out for anyone else.
 */
export const DEAL_MONEY_FIELDS = ['payments', 'commissionTerms', 'commission', 'transferFee', 'salary'] as const;

/**
 * Whether `key` of a record in `collection` is a deal's money. A dotted key
 * ("payments.0") counts by its first part. Every key of a deal_money document
 * (and of its audit sidecar, deal_money_audit) counts: that whole record is money.
 */
export const isDealMoneyField = (collection: unknown, key: unknown): boolean =>
  collection === 'deal_money' || collection === 'deal_money_audit'
  || (collection === 'deals' && (DEAL_MONEY_FIELDS as readonly string[]).includes(String(key ?? '').split('.')[0]));

export const roleLabel = (role: unknown, lang: 'he' | 'en' = 'he'): string => {
  const r = normalizeRole(role);
  const he: Record<Role, string> = { admin: 'מנהל מערכת', manager: 'מנהל', viewer: 'צופה' };
  const en: Record<Role, string> = { admin: 'Admin', manager: 'Manager', viewer: 'Viewer' };
  return (lang === 'he' ? he : en)[r];
};
