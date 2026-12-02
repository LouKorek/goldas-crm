// System › YouTube: is the server connected to Lou's channel, the one button
// that connects it (a single Google "Allow"), what Golda learned about how the
// channel's videos are titled, described and covered, and who may ask her to
// upload.
import React, { useEffect, useState } from 'react';
import { Skeleton, toast } from 'components/ui/UI';
import { t, fmtDateTime } from 'lib/i18n';
import { listenYouTube, listenYouTubeStyle, startYouTubeConnect, saveYouTubeClient, relearnYouTubeStyle, setManagersMayUpload } from 'data/youtube';

const Card = ({ children }) => <div className="card" style={{ padding: 16 }}>{children}</div>;
const PRIVACY = { public: 'Public', unlisted: 'Unlisted', private: 'Private' };
// The style's templates, in words a person reads: {name} | {positions} → שם | עמדות.
const WORDS = {
  name: 'name', firstName: 'first name', lastName: 'last name', position: 'position', positions: 'positions',
  club: 'club', age: 'age', birthYear: 'birth year', birthDate: 'date of birth', birthDateDMY: 'date of birth',
  birthDateDots: 'date of birth', foot: 'foot', footShort: 'foot', nationality: 'nationality', nationalityFlags: 'nationality and flag',
  flags: 'flag', height: 'height', heightM: 'height', heightCm: 'height', season: 'season', seasonLong: 'season',
  year: 'year', date: 'date', agency: 'agency', extra: 'free text',
};
const inWords = (template) => String(template || '').replace(/\{(\w+)\}/g, (m, k) => (WORDS[k] ? t(WORDS[k]) : m));
const AUDIENCE = { men: 'men', women: 'women', youth: 'youth', all: 'everyone' };

export default function YouTubeConnect() {
  const [d, setD] = useState(null);
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [playlists, setPlaylists] = useState(null);       // null: follow what is already allowed
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => listenYouTube(setD), []);
  useEffect(() => listenYouTubeStyle(setSt), []);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('yt') === 'ok') toast.success(t('YouTube is connected. Golda is learning the channel’s style.'));
    if (p.get('yt') === 'error') toast.error((t('Sign-in failed: ')) + (p.get('reason') || ''));
  }, []); // eslint-disable-line
  if (!d || !st) return <Skeleton rows={3} />;

  const withPlaylists = playlists ?? !!d.playlistsAllowed;
  const connect = async () => {
    setBusy(true);
    try { const { url } = await startYouTubeConnect(withPlaylists); window.location.assign(url); }
    catch (e) { toast.error(e.message); setBusy(false); }
  };
  const saveClient = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveYouTubeClient(clientId.trim(), clientSecret.trim());
      setClientId(''); setClientSecret('');
      toast.success(t('Saved.'));
    } catch (err) { toast.error(err.message); } finally { setSaving(false); }
  };
  const relearn = async () => {
    try { await relearnYouTubeStyle(); toast.success(t('Golda is reading the channel again. It takes about a minute.')); }
    catch (e) { toast.error(e.message); }
  };
  const managers = async (allow) => {
    try { await setManagersMayUpload(allow); } catch (e) { toast.error(e.message); }
  };
  const row = (k, v) => (v ? (
    <div style={{ display: 'grid', gridTemplateColumns: '120px minmax(0, 1fr)', gap: 8, fontSize: 13 }}>
      <span style={{ color: 'var(--text-3)' }}>{k}</span><span style={{ minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{v}</span>
    </div>
  ) : null);

  const s = st.style || {};
  const lists = (s.playlists || []).map((p) => `${p.title || ''} (${AUDIENCE[p.for] ? t(AUDIENCE[p.for]) : p.for})`).join(' · ');
  const state = d.connected
    ? t('Connected to {title}. Golda uploads to it from the server.', { title: d.channel?.title || t('the channel') })
    : d.clientReady
      ? (t('Not connected yet: one Google approval is needed.'))
      : (t('Not connected yet: the Google client details are missing (below).'));
  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 680 }}>
      <Card>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>{t('The YouTube channel')}</div>
        <div style={{ fontSize: 14, marginBottom: 12 }}>{state}</div>
        {d.clientReady && (
          <>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, marginBottom: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={withPlaylists} onChange={(e) => setPlaylists(e.target.checked)} style={{ accentColor: 'var(--gold)', marginTop: 2 }} />
              <span>
                {t('File every video in the channel’s playlist')}
                <span style={{ display: 'block', fontSize: 12, color: 'var(--text-3)' }}>
                  {t('Needs a wider permission, which Google shows as “Manage your YouTube account”. Without it Golda only uploads and reads.')}
                </span>
              </span>
            </label>
            {!d.connected ? (
              <button type="button" className="btn btn-primary" onClick={connect} disabled={busy} style={{ height: 40 }}>
                {busy ? (t('Opening Google…')) : (t('Connect YouTube'))}
              </button>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={connect} disabled={busy} style={{ height: 32 }}>
                {busy ? (t('Opening Google…')) : (t('Connect again'))}
              </button>
            )}
            {!d.connected && (
              <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8 }}>
                {t('A Google screen opens: pick the channel’s account and allow. If Google says the app is not verified, it is your own system: press Advanced, then Continue.')}
              </div>
            )}
          </>
        )}
        {d.lastError?.message && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 8 }}>{d.lastError.message}</div>}
      </Card>

      {d.connected && (
        <Card>
          <div style={{ display: 'grid', gap: 6 }}>
            {row(t('Connected'), d.connectedAt ? fmtDateTime(new Date(d.connectedAt)) : '')}
            {row(t('Connected by'), d.connectedBy)}
            {row(t('Playlists'), d.playlistsAllowed ? (t('Golda files videos in the playlist')) : (t('No permission: Golda does not file videos')))}
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginTop: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={!!d.managersMayUpload} onChange={(e) => managers(e.target.checked)} style={{ accentColor: 'var(--gold)' }} />
            <span>{t('Managers too may ask Golda to upload a video (unticked: admins only)')}</span>
          </label>
        </Card>
      )}

      {d.connected && (
        <Card>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{t('The style Golda learned from the channel')}</div>
          {st.learnedAt ? (
            <>
              <div style={{ fontSize: 14, marginBottom: 12 }}>{s.summaryHe || ''}</div>
              <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
                {row(t('Title'), inWords(s.title?.template))}
                {row(t('Description'), inWords(s.description?.template))}
                {row(t('Privacy'), (PRIVACY[s.privacy] ? t(PRIVACY[s.privacy]) : s.privacy))}
                {row(t('Playlist'), lists)}
                {row(t('Learned from'), t('{v} player videos', { v: st.playerVideos ?? st.fromVideos ?? 0 }))}
                {row(t('Last learned'), fmtDateTime(new Date(st.learnedAt)))}
              </div>
              {(st.examples || []).length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 8, marginBottom: 12 }}>
                  {st.examples.slice(0, 4).map((v) => (
                    <a key={v.id} href={`https://youtu.be/${v.id}`} target="_blank" rel="noreferrer" style={{ minWidth: 0, color: 'inherit', textDecoration: 'none', fontSize: 12 }}>
                      {v.cover && <img src={v.cover} alt="" loading="lazy" style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', display: 'block', marginBottom: 4 }} />}
                      <span style={{ display: 'block', overflowWrap: 'anywhere' }} dir="auto">{v.title}</span>
                    </a>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div style={{ fontSize: 14, marginBottom: 12 }}>{t('Golda is still reading the channel. It takes about a minute.')}</div>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={relearn} style={{ height: 32 }}>{t('Learn again from the channel')}</button>
          {st.problem && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 8 }}>{st.problem}</div>}
        </Card>
      )}

      <Card>
        <details open={!d.clientReady}>
          <summary style={{ fontWeight: 700, cursor: 'pointer' }}>{t('The Google client')}</summary>
          <div style={{ fontSize: 13, color: 'var(--text-3)', margin: '8px 0 12px' }}>
            {d.clientReady
              ? (t('Stored on the server, the secret sealed. Fill in again only to replace them.'))
              : (t('The client ID and secret from Google Cloud. The secret is sealed on the server and never shown again.'))}
          </div>
          <form onSubmit={saveClient} style={{ display: 'grid', gap: 8 }}>
            <input className="input" aria-label={t('Client ID')} placeholder={t('Client ID')} value={clientId} onChange={(e) => setClientId(e.target.value)} dir="ltr" autoComplete="off" required />
            <input className="input" type="password" aria-label={t('Client secret')} placeholder={t('Client secret')} value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} dir="ltr" autoComplete="off" required />
            <div>
              <button type="submit" className="btn btn-ghost btn-sm" disabled={saving} style={{ height: 32 }}>{saving ? (t('Saving…')) : (t('Save'))}</button>
            </div>
          </form>
        </details>
      </Card>
    </div>
  );
}
