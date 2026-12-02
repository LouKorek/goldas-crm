// Shared pieces of the training compensation and solidarity calculator
// (pages/FifaCalculator.jsx): the association list, empty rows and the
// translator the engine's rewardsText() takes.
import { ASSOCIATION_CATEGORIES, associationName, CLUB_CATEGORIES } from '@goldas/domain';
import { t } from 'lib/i18n';

/** Every FIFA association, by its CRM name: { value: code, label: "Israel (ISR)" }. */
export const ASSOCIATION_OPTIONS = Object.keys(ASSOCIATION_CATEGORIES)
  .map((code) => ({ value: code, label: `${associationName(code)} (${code})` }))
  .sort((a, b) => a.label.localeCompare(b.label));

export const CATEGORIES = CLUB_CATEGORIES;

/** The categories an association may use in the 2026 costs document. */
export const categoriesOf = (code) => (ASSOCIATION_CATEGORIES[code] ? ASSOCIATION_CATEGORIES[code].categories : CLUB_CATEGORIES);

let seq = 0;
/** An empty career row (the id only keys the list on the screen). */
export const emptyRow = () => ({ id: `r${++seq}`, club: '', association: '', from: '', to: '', status: 'amateur', loan: false, category: '' });

/** The career rows as the engine takes them. */
export const careerForEngine = (rows) => rows
  .filter((r) => r.club || r.association || r.from)
  .map((r) => ({
    club: r.club.trim(), association: r.association, from: r.from, to: r.to, status: r.status,
    ...(r.loan ? { loan: true } : {}), ...(r.category ? { category: r.category } : {}),
  }));

/** The t() of the screen in the shape rewardsText() takes. */
export const tr = (key, vars) => t(key, vars);
