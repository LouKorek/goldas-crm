// System › Google calendar: are Lou's two calendars connected ("Gold A&S
// Player Schedule" two-way with games and trainings, "Gold A&S" meetings for
// Golda and the Calendar screen), what the sync did last, and the one button
// that connects whatever is not connected yet.
import React, { useEffect, useState } from 'react';
import { Skeleton, toast } from 'components/ui/UI';
import { t, locale, plainMarks } from 'lib/i18n';
import { listenCalendarSync, listenAgencyCalendar, connectCalendar, runCalendarSync, CALENDAR_URL, CALENDAR_ID, AGENCY_CALENDAR_ID } from 'data/calendarSync';

const Card = ({ children }) => <div className="card" style={{ padding: 16 }}>{children}</div>;
const ago = (ms) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (m < 1) return t('just now');
  if (m < 60) return t('{m} min ago', { m });
  const h = Math.round(m / 60);
  if (h < 48) return t('{h} h ago', { h });
  return plainMarks(new Date(ms).toLocaleString(locale()));
};

const AG_COUNTS = [['insert', 'added to the calendar'], ['import', 'imported'], ['push', 'updated in the calendar'],
  ['pull', 'updated in the CRM'], ['cancel_meeting', 'deleted in the calendar'], ['remove_event', 'removed from the calendar'], ['revive', 'restored']];

const STATES = {
  ok: 'Connected. Games and trainings sync both ways every 10 minutes, and right after Golda changes something.',
  needs_share: 'Not connected yet: the calendar has to be shared with the server once.',
  needs_api: 'Not connected yet: the calendar has to be shared with the server once.',
  error: 'The last sync failed.',
};
const COUNTS = [['insert', 'added'], ['push', 'updated in the calendar'], ['pull', 'updated in the CRM'],
  ['adopt', 'linked to an existing event'], ['import', 'imported'], ['deleted_in_calendar', 'cancelled in the calendar'], ['remove', 'removed']];

export default function CalendarSync() {
  const [d, setD] = useState(null);
  const [ag, setAg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  useEffect(() => listenCalendarSync(setD), []);
  useEffect(() => listenAgencyCalendar(setAg), []);
  // The service account's address arrives with the first run: ask for one.
  useEffect(() => {
    if (d && !d.serviceAccount && !asked) { setAsked(true); runCalendarSync(true).catch(() => {}); }
  }, [d, asked]);
  if (!d || !ag) return <Skeleton rows={3} />;
  const state = d.state || 'needs_share';
  const agState = ag.state || 'needs_share';
  const agOk = agState === 'ok';
  const connected = state === 'ok';
  const missing = [!connected && CALENDAR_ID, !agOk && AGENCY_CALENDAR_ID].filter(Boolean);
  const serviceAccount = d.serviceAccount || ag.serviceAccount;
  const label = STATES[state] || STATES.error;
  const r = d.lastResult || {};
  const connect = async () => {
    setBusy(true);
    try {
      const res = await connectCalendar({ serviceAccount, needsApi: state === 'needs_api' || agState === 'needs_api', calendarIds: missing });
      (res.ok ? toast.success : toast.error)(res.message);
    } catch (e) {
      if (!/popup-closed|cancelled-popup/.test(String(e.code || e.message))) toast.error(e.message);
    } finally { setBusy(false); }
  };
  const syncNow = async () => {
    try { await runCalendarSync(true); toast.success(t('Sync started.')); } catch (e) { toast.error(e.message); }
  };
  const row = (k, v) => (v ? (
    <div style={{ display: 'grid', gridTemplateColumns: '120px minmax(0, 1fr)', gap: 8, fontSize: 13 }}>
      <span style={{ color: 'var(--text-3)' }}>{k}</span><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{v}</span>
    </div>
  ) : null);
  const ar = ag.lastResult || {};
  const agCounts = AG_COUNTS.filter(([k]) => ar[k]).map(([k, e]) => `${ar[k]} ${t(e)}`).join(' · ') || (ar.changed === false ? (t('nothing to update')) : '');
  const counts = COUNTS.filter(([k]) => r[k]).map(([k, e]) => `${r[k]} ${t(e)}`).join(' · ') || (r.changed === false ? (t('nothing to update')) : '');
  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 680 }}>
      {missing.length > 0 && (
        <Card>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{t('Connect the calendars')}</div>
          <div style={{ fontSize: 14, marginBottom: 12 }}>
            {missing.length > 1 ? t('One press connects both calendars: the player schedule and the agency calendar.') : t('One press connects the calendar that is not connected yet.')}
          </div>
          <button type="button" className="btn btn-primary" onClick={connect} disabled={busy || !serviceAccount} style={{ height: 40 }}>
            {busy ? (t('Connecting…')) : !serviceAccount ? (t('Preparing…')) : (missing.length > 1 ? t('Connect the calendars') : t('Connect the calendar'))}
          </button>
          {serviceAccount && (
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8 }}>
              {t('A Google window opens: pick your account and allow. If Google says the app is not verified, it is your own system: press Advanced, then Continue.')}
            </div>
          )}
        </Card>
      )}
      <Card>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Gold A&amp;S Player Schedule</div>
        <div style={{ fontSize: 14, marginBottom: 12 }}>{t(label)}</div>
        {connected && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={syncNow} style={{ height: 32 }}>{t('Sync now')}</button>
            <a className="btn btn-ghost btn-sm" href={CALENDAR_URL} target="_blank" rel="noreferrer" style={{ height: 32, textDecoration: 'none' }}>{t('Open the calendar')}</a>
          </div>
        )}
        {state === 'error' && d.problem?.hint && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 8 }}>{d.problem.hint}</div>}
      </Card>
      {connected && (
        <Card>
          <div style={{ display: 'grid', gap: 6 }}>
            {row(t('Last checked'), d.lastCheckAt ? ago(d.lastCheckAt) : '')}
            {row(t('Last full pass'), d.lastFullMs ? ago(d.lastFullMs) : '')}
            {row(t('In the calendar'), r.items != null ? (t('{items} games and trainings in the next 60 days', { items: r.items })) : '')}
            {row(t('Last pass'), counts)}
          </div>
        </Card>
      )}
      <Card>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Gold A&amp;S</div>
        <div style={{ fontSize: 14, marginBottom: agOk ? 10 : 0 }}>
          {agOk ? (t('Connected. Meetings sync both ways: what you add, move or delete in the calendar reaches the CRM and Golda within 10 minutes; what is done in the CRM or through Golda reaches the calendar within a minute.'))
            : agState === 'error' ? (t('The last sync failed.'))
              : (t('Not connected yet.'))}
        </div>
        {agOk && (
          <div style={{ display: 'grid', gap: 6 }}>
            {row(t('Last checked'), ag.lastCheckAt ? ago(ag.lastCheckAt) : '')}
            {row(t('Last full pass'), ag.lastFullMs ? ago(ag.lastFullMs) : '')}
            {row(t('Meetings'), ag.lastResult?.meetings != null ? (t('{meetings} in the CRM', { meetings: ag.lastResult.meetings })) : '')}
            {row(t('Last pass'), agCounts)}
          </div>
        )}
        {agState === 'error' && ag.problem?.hint && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 8 }}>{ag.problem.hint}</div>}
      </Card>
    </div>
  );
}
