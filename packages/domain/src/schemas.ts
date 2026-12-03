// Zod schemas for the records every layer writes. Firestore timestamps and
// server values are left loose (`unknown`) on purpose; the schemas guard the
// fields people and Golda fill, not the bookkeeping fields db.js adds.
import { z } from 'zod';
import { STAGES, CATEGORIES, DEAL_STAGES } from './stages.js';
import { POSITIONS, FOOT_OPTIONS, CONTRACT_STATUS, CONTACT_ROLES, CONTACT_KINDS, AGENCY_ROLES } from './constants.js';
import { AGE_GROUPS } from './ageGroups.js';
import { CURRENCIES, PAYER_KINDS } from './engines/finance.js';
import { KNOWS_KINDS } from './engines/network.js';
import { PLAN_AREAS, GOAL_STATUSES, PLAN_STATUSES, GOAL_PROGRESS, PLAN_LIMITS, PLAN_TEXT } from './engines/devPlan.js';
import { INJURY_TYPES, BODY_PARTS, INJURY_SIDES, INJURY_STATUSES, INJURY_SOURCES, INJURY_LIMITS, INJURY_NOTE_CHARS } from './engines/injuries.js';
import { COMMISSION_KINDS, COMMISSION_BASES, FORECAST_LIMITS } from './engines/commissionForecast.js';

const str = z.string().trim();
const optStr = str.optional().default('');
// A calendar day or empty: matches "2026-11-25" and "", rejects "25/11/2026".
// https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-11-25%0A25%2F11%2F2026
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional().default('');

export const fileRefSchema = z.object({
  fileId: str.optional(), url: str.optional(), name: optStr, originalName: optStr,
  type: optStr, size: z.number().optional(), uploadedAt: optStr, uploadedBy: optStr,
}).passthrough();

export const linkedClubSchema = z.object({ clubName: str, clubId: str.optional(), linkedAt: optStr }).passthrough();

export const ageGroupOverrideSchema = z.object({
  id: z.enum(AGE_GROUPS.map((g) => g.id) as [string, ...string[]]),
  season: z.number().int(),
});

// The monthly report's text for one month (packages/domain/src/engines/monthlyReport.ts).
export const monthlyReportEntrySchema = z.object({
  did: z.array(str).optional().default([]),
  next: optStr,
  status: z.enum(['draft', 'approved']).optional().default('draft'),
  by: optStr,
  at: optStr,
}).passthrough();

// Wave 5 (plan 3.3). Each is written only by its own tools and screens (the
// generic Golda create / update refuse them); the engines clean them on read.
// The development plan of a represented player (engines/devPlan.ts).
const progressStep = z.number().refine((n) => (GOAL_PROGRESS as readonly number[]).includes(n), 'progress is 0, 25, 50, 75 or 100');
export const planGoalSchema = z.object({
  id: str.min(1),
  area: z.enum(PLAN_AREAS),
  title: str.min(1).max(PLAN_TEXT.title),
  measure: str.max(PLAN_TEXT.measure).optional().default(''),
  targetDate: dateStr,
  status: z.enum(GOAL_STATUSES).optional().default('open'),
  progress: progressStep.optional().default(0),
  doneAt: dateStr.nullable(),
}).passthrough();
export const planNoteSchema = z.object({
  id: str.min(1),
  at: str.min(1),
  by: optStr,
  goalId: str.optional(),
  text: str.min(1).max(PLAN_TEXT.note),
  review: z.literal(true).optional(),
}).passthrough();
export const devPlanSchema = z.object({
  status: z.enum(PLAN_STATUSES).optional().default('active'),
  reviewEveryDays: z.number().int().min(PLAN_LIMITS.minReviewDays).max(PLAN_LIMITS.maxReviewDays).optional().default(PLAN_LIMITS.defaultReviewDays),
  nextReview: dateStr,
  lastReviewAt: str.nullable().optional(),
  goals: z.array(planGoalSchema).max(PLAN_LIMITS.goals).optional().default([]),
  notes: z.array(planNoteSchema).max(PLAN_LIMITS.notes).optional().default([]),
  createdAt: optStr, createdBy: optStr, updatedAt: optStr, updatedBy: optStr,
}).passthrough();

// One injury of a player (engines/injuries.ts); the list is newest first.
export const injurySchema = z.object({
  id: str.min(1),
  type: z.enum(INJURY_TYPES),
  bodyPart: z.enum(BODY_PARTS),
  side: z.enum(INJURY_SIDES).optional(),
  // A calendar day: matches "2026-11-25", rejects "25/11/2026".
  // https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-11-25%0A25%2F11%2F2026
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedReturn: dateStr,
  status: z.enum(INJURY_STATUSES),
  returnedAt: dateStr,
  source: z.enum(INJURY_SOURCES).optional().default('team'),
  sourceRef: z.object({ mediaId: str.optional(), matchId: str.optional(), url: str.optional() }).passthrough().optional(),
  note: str.max(INJURY_NOTE_CHARS).optional().default(''),
  createdAt: optStr, createdBy: optStr, updatedAt: optStr, updatedBy: optStr,
}).passthrough();

export const playerSchema = z.object({
  name: str.min(1),
  stage: z.enum(STAGES),
  category: z.enum(CATEGORIES),
  gender: z.enum(['Men', 'Women', '']).optional().default(''),
  nationalities: z.array(str).optional().default([]),
  dob: dateStr,
  primaryPosition: z.enum(POSITIONS).or(z.literal('')).optional().default(''),
  secondaryPositions: z.array(z.enum(POSITIONS)).optional().default([]),
  foot: z.enum(FOOT_OPTIONS).or(z.literal('')).optional().default(''),
  height: z.union([z.number(), str]).optional(),
  currentClub: optStr,
  currentClubId: optStr,
  currentClubIsYouth: z.boolean().optional().default(false),
  leagueCountry: optStr, leagueTier: optStr, leagueManual: optStr, leagueMode: optStr,
  natTeamStatus: optStr, natTeamCountry: optStr,
  contractStatus: z.enum(CONTRACT_STATUS).or(z.literal('')).optional().default(''),
  contractStart: dateStr, contractEnd: dateStr, reprStart: dateStr, reprEnd: dateStr,
  passportNumber: optStr, passportExpiry: dateStr,
  agentName: optStr, agentPhone: optStr,
  transferFee: optStr, salary: optStr,
  profileLink: optStr, videoLink: optStr, ifaTeamUrl: optStr,
  notes: optStr,
  source: z.enum(['manual', 'tm_watch', 'migration', 'golda']).optional().default('manual'),
  ageGroupOverride: ageGroupOverrideSchema.nullable().optional(),
  linkedClubs: z.array(linkedClubSchema).optional().default([]),
  contractFiles: z.array(fileRefSchema).optional().default([]),
  passportFiles: z.array(fileRefSchema).optional().default([]),
  reprFiles: z.array(fileRefSchema).optional().default([]),
  photoFiles: z.array(fileRefSchema).optional().default([]),
  /** The monthly report for the player and his family, by month ('YYYY-MM'). */
  monthlyReports: z.record(z.string(), monthlyReportEntrySchema).optional(),
  /** Wave 5: the development plan (devplan tools, the plan card). */
  devPlan: devPlanSchema.nullable().optional(),
  /** Wave 5: the injuries, newest first (injury tools, the injuries card). Team only. */
  injuries: z.array(injurySchema).max(INJURY_LIMITS.perPlayer).optional(),
  deletedAt: z.unknown().nullable().optional(),
}).passthrough();
export type Player = z.infer<typeof playerSchema>;

export const clubSchema = z.object({
  name: str.min(1),
  key: str.min(1),
  aliases: z.array(str).optional().default([]),
  country: optStr,
  leagueTier: optStr,
  logoUrl: optStr,
  logoFileId: optStr,
  website: optStr,
  // The club's e-mail domain ("club.co.il"): mail from or to any address at it
  // is the club's (lib/mail-store.js). Never a free mail domain (mail.ts).
  emailDomain: optStr,
  notes: optStr,
  deletedAt: z.unknown().nullable().optional(),
}).passthrough();
export type Club = z.infer<typeof clubSchema>;

export const teamSchema = z.object({
  name: str.min(1),
  kind: z.enum(['senior', 'youth', 'women', 'other']).default('senior'),
  ageGroupId: optStr,
  ifaTeamUrl: optStr,
}).passthrough();

// One payment on a deal (engines/finance.ts cleans and reads them).
export const paymentSchema = z.object({
  id: str.min(1),
  label: optStr,
  amount: z.number().positive(),
  currency: z.enum(CURRENCIES),
  // A calendar day: matches "2026-11-25", rejects "25/11/2026".
  // https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-11-25%0A25%2F11%2F2026
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payer: z.object({ kind: z.enum(PAYER_KINDS), name: optStr }),
  // A calendar day: matches "2026-11-25", rejects "2026-11-25T10:00".
  // https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&testString=2026-11-25%0A2026-11-25T10%3A00
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().default(null),
  paidAmount: z.number().positive().nullable().optional().default(null),
  note: optStr,
  createdBy: optStr,
  createdAt: optStr,
}).passthrough();
export type PaymentRecord = z.infer<typeof paymentSchema>;

// Wave 5: the structured commission terms of a deal (admin only; engines/commissionForecast.ts).
export const commissionTermsSchema = z.object({
  kind: z.enum(COMMISSION_KINDS),
  percent: z.number().min(FORECAST_LIMITS.percentMin).max(FORECAST_LIMITS.percentMax).optional(),
  base: z.enum(COMMISSION_BASES).optional(),
  amount: z.number().positive().optional(),
  currency: z.enum(CURRENCIES),
  years: z.number().int().min(FORECAST_LIMITS.yearsMin).max(FORECAST_LIMITS.yearsMax).optional().default(FORECAST_LIMITS.yearsDefault),
  expectedClose: dateStr,
  note: str.max(FORECAST_LIMITS.noteChars).optional().default(''),
  by: optStr,
  at: optStr,
}).passthrough();

export const dealStageEntrySchema = z.object({ stage: z.enum(DEAL_STAGES), at: str, by: optStr, note: optStr });

export const dealSchema = z.object({
  playerId: str.min(1),
  playerName: str,
  category: z.enum(CATEGORIES),
  clubId: optStr,
  clubName: str.min(1),
  stage: z.enum(DEAL_STAGES),
  history: z.array(dealStageEntrySchema).optional().default([]),
  enteredStageAt: optStr,
  transferFee: optStr, salary: optStr, commission: optStr,
  mandateFiles: z.array(fileRefSchema).optional().default([]),
  payments: z.array(paymentSchema).optional().default([]),
  /** Wave 5: admin only; written with the legacy `commission` text in one write (commission tools, the deal's commission block). */
  commissionTerms: commissionTermsSchema.nullable().optional(),
  owner: optStr,
  notes: optStr,
  source: z.enum(['manual', 'migration', 'golda']).optional().default('manual'),
  closedAt: z.unknown().nullable().optional(),
  deletedAt: z.unknown().nullable().optional(),
}).passthrough();
export type Deal = z.infer<typeof dealSchema>;

export const INTERACTION_KINDS = ['note', 'call', 'meeting', 'message', 'stage_change', 'promotion', 'system'] as const;
export const interactionSchema = z.object({
  kind: z.enum(INTERACTION_KINDS),
  playerId: optStr,
  dealId: optStr,
  clubId: optStr,
  text: str,
  by: optStr,
  at: str,
}).passthrough();

// A touch: one time the agency reached a contact (a WhatsApp message Lou sent
// from Golda's draft, a call, a meeting). Kept on the contact as `touches`,
// appended as they happen; the relationship map reads the same field.
export const TOUCH_CHANNELS = ['whatsapp', 'call', 'meeting', 'email', 'other'] as const;
export const touchSchema = z.object({
  id: str.min(1),
  at: str.min(1),                                   // ISO time
  channel: z.enum(TOUCH_CHANNELS),
  by: optStr,                                       // the team member's email
  playerId: optStr,
  dealId: optStr,
  note: optStr,                                     // one line: what it was about
}).passthrough();
export type Touch = z.infer<typeof touchSchema>;
// An explicit link from one contact to another (engines/network.ts): "knows"
// (they know each other) or "introduced" (this contact introduced the agency
// to the other one). Kept on one of the two contacts; the map reads it both ways.
export const contactKnowsSchema = z.object({
  contactId: str.min(1),
  kind: z.enum(KNOWS_KINDS).optional().default('knows'),
  note: optStr,
  at: optStr,
  by: optStr,
}).passthrough();
export type ContactKnows = z.infer<typeof contactKnowsSchema>;

// The roles of both kinds, each once: a club's (CONTACT_ROLES) and an agency's (AGENCY_ROLES).
const ANY_CONTACT_ROLE = [...new Set<string>([...CONTACT_ROLES, ...AGENCY_ROLES])] as [string, ...string[]];
// Men's / women's football: two independent flags; absent = not marked yet.
export const footballSchema = z.object({
  men: z.boolean().optional().default(false),
  women: z.boolean().optional().default(false),
}).strict();

// A contact is a person at a club (kind 'club', the default) or at an agency
// (kind 'agency', with agencyName and an agency role); contacts.ts.
export const contactSchema = z.object({
  kind: z.enum(CONTACT_KINDS).optional().default('club'),
  clubName: optStr, clubId: optStr, clubIsYouth: z.boolean().optional().default(false),
  agencyName: optStr,
  // Kept by migration 012 on a contact it moved from a club to an agency: the clubName it had.
  formerClubName: str.optional(),
  football: footballSchema.optional().default({ men: false, women: false }),
  contactName: str.min(1),
  contactRole: z.enum(ANY_CONTACT_ROLE).or(z.literal('')).optional().default(''),
  contactPhone: optStr,
  touches: z.array(touchSchema).optional().default([]),
  knows: z.array(contactKnowsSchema).optional().default([]),
  // The contact's own e-mail address: the agency's mail with it is linked to the contact.
  contactEmail: optStr,
  deletedAt: z.unknown().nullable().optional(),
}).passthrough().superRefine((c, ctx) => {
  const roles: readonly string[] = c.kind === 'agency' ? AGENCY_ROLES : CONTACT_ROLES;
  if (c.contactRole && !roles.includes(c.contactRole)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['contactRole'], message: `not a role of ${c.kind === 'agency' ? 'an agency' : 'a club'} contact` });
  }
});

const touchTime = (t: { at?: unknown } | null | undefined): number =>
  (t && typeof t.at === 'string' ? Date.parse(t.at) : NaN);

/** A contact's touches, newest first; entries without a readable time are left out. */
export function touchesOf(contact: { touches?: unknown } | null | undefined): Touch[] {
  const list = contact && Array.isArray(contact.touches) ? contact.touches : [];
  return (list as Touch[])
    .filter((t) => t && typeof t === 'object' && Number.isFinite(touchTime(t)))
    .sort((a, b) => touchTime(b) - touchTime(a));
}

/** The most recent touch of a contact, or null when there is none. */
export function lastTouch(contact: { touches?: unknown } | null | undefined): Touch | null {
  return touchesOf(contact)[0] || null;
}

export const auditSchema = z.object({
  action: z.enum(['create', 'update', 'delete', 'restore', 'purge', 'migrate']),
  collection: str,
  docId: str,
  by: optStr,
  byName: optStr,
  via: z.enum(['web', 'golda', 'server']).default('web'),
  at: z.unknown(),
  fields: z.array(str).optional(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
}).passthrough();

// ── Golda's projects (wave 3): golda_projects/{id} ─────────────────────────────
// A plan over days for one player (plan 3.3): stages, a club shortlist with a
// status per club, a short log and a budget. Reminders stay ordinary tasks,
// outreach stays the outreach drafts and deals stay deals. The engines that
// build and move a project are engines/projects (A) and engines/projectProgress (B).
export const PROJECT_KINDS = ['club_search', 'custom'] as const;
export const PROJECT_STATUSES = ['active', 'paused', 'done', 'cancelled'] as const;
export const PROJECT_STAGE_STATUSES = ['todo', 'doing', 'done'] as const;
/** The stages of a club search, in order. */
export const CLUB_SEARCH_STAGES = ['clubs', 'contacts', 'outreach', 'followup'] as const;
export const PROJECT_CLUB_SOURCES = ['crm', 'web'] as const;
export const PROJECT_CLUB_STATUSES = ['candidate', 'contact_found', 'drafted', 'contacted', 'replied', 'interested', 'declined', 'dropped'] as const;
export const PROJECT_WEB_STATES = ['none', 'queued', 'running', 'done', 'failed'] as const;

export const projectStageSchema = z.object({
  key: str.min(1),
  title: str.min(1),
  status: z.enum(PROJECT_STAGE_STATUSES),
  doneAt: z.string().nullable().optional().default(null),
}).passthrough();
export type ProjectStage = z.infer<typeof projectStageSchema>;

export const projectClubSchema = z.object({
  name: str.min(1),
  clubId: optStr,
  country: optStr,
  source: z.enum(PROJECT_CLUB_SOURCES),
  sourceUrl: optStr,
  why: optStr,
  status: z.enum(PROJECT_CLUB_STATUSES),
  contactId: optStr,
  lastTouchAt: z.string().nullable().optional().default(null),
  taskId: optStr,
}).passthrough();
export type ProjectClub = z.infer<typeof projectClubSchema>;

export const projectLogEntrySchema = z.object({ at: str.min(1), by: optStr, text: str.min(1) }).passthrough();
export type ProjectLogEntry = z.infer<typeof projectLogEntrySchema>;

export const projectSchema = z.object({
  kind: z.enum(PROJECT_KINDS),
  title: str.min(1),
  owner: str.min(1),                                // the writer's email
  status: z.enum(PROJECT_STATUSES),
  playerId: optStr,
  playerName: optStr,
  target: z.object({ country: optStr, league: optStr, notes: optStr }).passthrough().optional().default({}),
  stages: z.array(projectStageSchema).optional().default([]),
  clubs: z.array(projectClubSchema).max(12).optional().default([]),
  log: z.array(projectLogEntrySchema).max(50).optional().default([]),   // newest 50
  budget: z.object({ modelCalls: z.number().min(0).default(0), usd: z.number().min(0).default(0), webPasses: z.number().min(0).default(0) }).passthrough().optional()
    .default({ modelCalls: 0, usd: 0, webPasses: 0 }),
  web: z.object({ state: z.enum(PROJECT_WEB_STATES).default('none'), attempts: z.number().min(0).default(0), queuedAt: z.unknown().optional() }).passthrough().optional()
    .default({ state: 'none', attempts: 0 }),
  reported: z.object({ hash: optStr, at: z.unknown().optional() }).passthrough().nullable().optional(),
  lastChangeAt: z.unknown().optional(),
  lastQuietNoteAt: z.unknown().optional(),
  createdAt: z.unknown().optional(),
  createdBy: optStr,
  expiresAt: z.unknown().optional(),
  deletedAt: z.unknown().nullable().optional(),
}).passthrough();
export type Project = z.infer<typeof projectSchema>;
/** A project before it is opened (project_plan's draft): no bookkeeping fields yet. */
export const projectDraftSchema = projectSchema.omit({ createdAt: true, createdBy: true, expiresAt: true, deletedAt: true, reported: true, lastChangeAt: true, lastQuietNoteAt: true });
export type ProjectDraft = z.infer<typeof projectDraftSchema>;

// The changes applyUpdate (engines/projects) takes; `by` is the writer's email, for the log.
export interface ClubStatusChange { type: 'club'; club: string; status: typeof PROJECT_CLUB_STATUSES[number]; contactId?: string; taskId?: string; note?: string; by?: string }
export interface StageChange { type: 'stage'; key: string; status: typeof PROJECT_STAGE_STATUSES[number]; by?: string }
export interface NoteChange { type: 'note'; text: string; by?: string }
export interface StatusChange { type: 'status'; status: typeof PROJECT_STATUSES[number]; by?: string }
export type ProjectChange = ClubStatusChange | StageChange | NoteChange | StatusChange;
