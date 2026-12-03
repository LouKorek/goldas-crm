// Video harness stand-in for data/calendarSync: both Google calendars connected.
export const CALENDAR_URL = 'https://calendar.google.com/calendar/u/0/r';
export const CALENDAR_ID = 'player-cal';
export const AGENCY_CALENDAR_ID = 'agency-cal';
const SA = 'crm-sync@gold-as-demo.iam.gserviceaccount.com';
const later = (cb, v) => { const id = setTimeout(() => cb(v), 50); return () => clearTimeout(id); };
export const listenCalendarSync = (cb) => later(cb, { state: 'ok', serviceAccount: SA, lastCheckAt: Date.now() - 4 * 60e3, lastFullMs: Date.now() - 34 * 60e3, lastResult: { changed: true, items: 52, insert: 3, adopt: 1, import: 2, none: 46 } });
export const listenAgencyCalendar = (cb) => later(cb, { state: 'ok', lastCheckAt: Date.now() - 3 * 60e3, lastResult: { import: 2, none: 11 } });
export const runCalendarSync = async () => ({});
export const connectCalendar = async () => ({ ok: true, message: 'ok' });
