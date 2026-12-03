// The navigation, defined once. The sidebar, the mobile index, the bottom
// bar and the global search all read this list, so a screen is added in one
// place. Eight areas, in the order the agency works: home, players, market,
// clubs, calendar, scouting, regulations, Golda, plus admin.
import { t } from './i18n';

export const AREAS = [
  {
    key: 'home', label: t('Home'), icon: 'home', path: '/home',
    items: [
      { label: t('Today'), path: '/home/today' },
      { label: t('Snapshot'), path: '/home/snapshot' },
    ],
  },
  {
    key: 'players', label: t('Players'), icon: 'players', path: '/players',
    items: [
      { label: t('Represented'), path: '/players' },
    ],
  },
  {
    key: 'market', label: t('Market'), icon: 'market', path: '/market/prospects',
    items: [
      { label: t('Candidates'), path: '/market/prospects', icon: 'players' },
      { label: t('Club Requirements'), path: '/market/requirements', icon: 'clipboard' },
      { label: t('Deals'), path: '/market/deals', icon: 'doc' },
      { label: t('Finance'), path: '/finance', icon: 'dashboard', adminOnly: true },
      { label: t('Commission forecast'), path: '/finance/forecast', icon: 'dashboard', adminOnly: true },
      // The four markets are scopes of the Candidates screen, not screens
      // of their own: one screen, with All/Men/Women/Youth/Jewish chips.
      // The computer's sub-menu leaves them to those chips; the phone's
      // "More" index and the search still list them as shortcuts.
      { label: t('Men'), path: '/pipeline/men', icon: 'men', scopeOf: '/market/prospects' },
      { label: t('Women'), path: '/pipeline/women', icon: 'women', scopeOf: '/market/prospects' },
      { label: t('Youth'), path: '/pipeline/youth', icon: 'youth', scopeOf: '/market/prospects' },
      { label: t('Jewish abroad'), path: '/pipeline/jewish', icon: 'star', scopeOf: '/market/prospects' },
    ],
  },
  {
    // Lou (6.11.2026): this area is the contacts book. Club pages stay
    // reachable from players, deals and search, just not as a menu list.
    // Lou (3.12.2026): people at a club and people at an agency are two tabs
    // of the one Contacts screen (routes /contacts/clubs, /contacts/agencies),
    // so they are scopes of it, like the markets of Candidates. `tab: true`:
    // they are tabs inside that screen, so the phone's "More" index lists
    // only the one entry, Contacts (Lou 3.12.2026: three rows looked messy).
    key: 'clubs', label: t('Contacts'), icon: 'clubs', path: '/contacts',
    items: [
      { label: t('Contacts'), path: '/contacts', icon: 'contacts' },
      { label: t('Clubs'), path: '/contacts/clubs', icon: 'clubs', scopeOf: '/contacts', tab: true },
      { label: t('Agencies'), path: '/contacts/agencies', icon: 'contacts', scopeOf: '/contacts', tab: true },
    ],
  },
  {
    key: 'calendar', label: t('Calendar'), icon: 'calendar', path: '/calendar',
    // One screen: matches and trainings together, filtered inside it.
    items: [{ label: t('Calendar'), path: '/calendar' }],
  },
  {
    key: 'scouting', label: t('Scouting'), icon: 'star', path: '/scouting/tm-watch',
    items: [
      { label: t('TM Watch'), path: '/scouting/tm-watch', icon: 'star' },
      { label: t('Prospect ranking'), path: '/scouting/ranking', icon: 'players' },
    ],
  },
  {
    // The FIFA wave: rules and dates from FIFA's own documents, each cited.
    // Reading is open to every role; edits are decided inside each screen.
    key: 'fifa', label: t('Regulations'), icon: 'doc', path: '/fifa/windows',
    items: [
      { label: t('Transfer windows'), path: '/fifa/windows', icon: 'calendar' },
      { label: t('Compensation calculator'), path: '/fifa/calculator', icon: 'dashboard' },
      { label: t('FIFA library'), path: '/fifa/library', icon: 'doc' },
      { label: t('National-team eligibility'), path: '/fifa/eligibility', icon: 'user' },
      { label: t('Deal simulator'), path: '/fifa/simulator', icon: 'market' },
    ],
  },
  {
    key: 'golda', label: t('Golda'), icon: 'chat', path: '/golda',
    items: [{ label: t('Golda'), path: '/golda' }],
  },
  {
    key: 'admin', label: t('Admin'), icon: 'settings', path: '/tasks',
    items: [
      { label: t('My Tasks'), path: '/tasks', icon: 'tasks' },
      { label: t('Notifications'), path: '/notifications', icon: 'bell' },
      // The agency's own Instagram account (followers, post impact).
      { label: t('Agency Instagram'), path: '/social', icon: 'social' },
      { label: t('Recycle Bin'), path: '/recycle', icon: 'trash' },
      { label: t('Team'), path: '/team', icon: 'team', adminOnly: true },
      { label: t('System'), path: '/admin', icon: 'settings', adminOnly: true },
      { label: t('Data Migrations'), path: '/admin/migrations', icon: 'refresh', adminOnly: true },
    ],
  },
];

/** The five destinations of the phone's bottom bar; "More" opens the index. */
export const BOTTOM = [
  { key: 'home', label: t('Home'), icon: 'home', path: '/home' },
  { key: 'players', label: t('Players'), icon: 'players', path: '/players' },
  { key: 'market', label: t('Market'), icon: 'market', path: '/market/prospects' },
  { key: 'golda', label: t('Golda'), icon: 'chat', path: '/golda' },
  { key: 'more', label: t('More'), icon: 'menu', path: '__more__' },
];

/** Flat list of every destination (for search and the mobile index). */
export const DESTINATIONS = AREAS.flatMap((a) => a.items.map((i) => ({ ...i, area: a.key, icon: i.icon || a.icon })));

/** Which area a pathname belongs to. */
export function areaOf(pathname) {
  if (pathname.startsWith('/home') || pathname === '/dashboard') return 'home';
  if (pathname.startsWith('/scouting') || pathname.startsWith('/pipeline/jewish/tm-watch')) return 'scouting';
  if (pathname.startsWith('/pipeline') || pathname.startsWith('/requirements') || pathname.startsWith('/market') || pathname.startsWith('/finance')) return 'market';
  if (pathname.startsWith('/players')) return 'players';
  if (pathname.startsWith('/matches') || pathname.startsWith('/calendar')) return 'calendar';
  if (pathname.startsWith('/clubs') || pathname.startsWith('/contacts')) return 'clubs';
  if (pathname.startsWith('/fifa')) return 'fifa';
  if (pathname.startsWith('/golda')) return 'golda';
  return 'admin';
}

export const visibleItems = (items, { isAdmin }) => items.filter((i) => !i.adminOnly || isAdmin);
