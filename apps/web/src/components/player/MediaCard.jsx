import React, { useCallback, useEffect, useRef, useState } from 'react';
import { t, isolate } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { toast, useConfirm } from 'components/ui/UI';
import { PlayerCard } from 'components/player/PlayerCard';
import { fetchMedia, hideMention, feedTime } from 'data/feed';

// "In the media" on the player page (wave 4, lib/golda-media.js): the pages
// Golda's daily media pass found about this player, newest first. Each title
// opens the page itself in a new tab; the site and the date come with it, the
// kind of page as a chip, and a rumour is marked as one. Someone who may edit
// can say a page is not about this player: it is hidden and never stored
// again. The card shows only when the player has mentions.

const TONE = {
  plain: { bg: 'var(--surface-3)', fg: 'var(--text-2)' },
  amber: { bg: 'var(--amber-bg)', fg: 'var(--amber)' },
  red: { bg: 'var(--red-bg)', fg: 'var(--red)' },
  // Transfer talk in the deal-stage badges' gold, so it never reads as the amber rumour chip.
  gold: { bg: 'var(--gold-dim)', fg: 'var(--gold)' },
};
// The kinds of the player_media contract; 'other' gets no chip.
const KIND = {
  news: ['News', 'plain'], interview: ['Interview', 'plain'], match: ['Match report', 'plain'],
  transfer: ['Transfer talk', 'gold'], injury: ['Injury', 'red'], rumour: ['Rumour', 'amber'],
};
const FIRST = 5;

// A day as the viewer reads it: a stored calendar day (YYYY-MM-DD) as it is,
// a moment in time as the day it was in the viewer's own time zone.
const day = (v) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
  const ms = feedTime(v);
  return ms ? fmtDate(new Date(ms)) : '';
};

const Mention = React.forwardRef(function Mention({ m, canEdit, busy, onHide, first }, ref) {
  const kind = KIND[m.kind];
  const c = kind ? TONE[kind[1]] : null;
  return (
    <div style={{ padding: first ? '0 0 10px' : '10px 0', borderTop: first ? 'none' : '1px solid var(--rule)', opacity: busy ? 0.6 : 1 }}>
      {/* The page's own title, as written, in its own bidi island: a Latin title reads left to right on a Hebrew or Arabic screen, while the card keeps one edge. */}
      <a ref={ref} href={m.url} target="_blank" rel="noopener noreferrer"
        style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)', textDecoration: 'none', overflowWrap: 'anywhere' }}>
        <bdi>{m.title || m.host}</bdi><span aria-hidden="true" style={{ color: 'var(--gold)', fontWeight: 400 }}>{'\u00a0'}↗</span>
      </a>
      {m.summary && <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 3, overflowWrap: 'anywhere' }}><bdi>{m.summary}</bdi></div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 6, fontSize: 11.5, color: 'var(--text-3)' }}>
        {kind && <span className="badge" style={{ background: c.bg, color: c.fg, whiteSpace: 'nowrap' }}>{t(kind[0])}</span>}
        {m.host && <bdi dir="ltr" style={{ overflowWrap: 'anywhere' }}>{m.host}</bdi>}
        {m.date && <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{day(m.date)}</span>}
        {canEdit && (
          // A quiet text action on every row, like "Open in Gmail" on the mail card: the titles stay the strongest thing in the card.
          <button type="button" className="tap-text" disabled={busy} onClick={() => onHide(m)}
            style={{ marginInlineStart: 'auto', background: 'none', border: 0, padding: 0, font: 'inherit', fontSize: 11.5, color: 'var(--text-2)', textDecoration: 'underline', textUnderlineOffset: 2, cursor: 'pointer' }}>
            {t('Not about this player')}
          </button>
        )}
      </div>
    </div>
  );
});

// The page's own heading, when the card itself is gone after its last mention left.
const focusPageHeading = () => {
  const h = typeof document !== 'undefined' ? document.querySelector('main h1, h1') : null;
  if (!h) return;
  if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
  h.focus();
};

/** The card; nothing at all while loading, on an error, or when the player has no mentions. */
export default function MediaCard({ playerId }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [all, setAll] = useState(false);
  const { confirm, dialog } = useConfirm();
  const links = useRef({});
  const focusNext = useRef(undefined);

  const load = useCallback(() => {
    let live = true;
    setData(null);
    fetchMedia(playerId)
      .then((d) => { if (live) setData(d); })
      .catch(() => { if (live) setData({ mentions: [], canEdit: false, lastRun: null }); });
    return () => { live = false; };
  }, [playerId]);
  useEffect(() => (playerId ? load() : undefined), [load, playerId]);

  // After a page is hidden, the focus goes to the title of the mention now in its
  // place, else the one above it, else the page's own heading.
  useEffect(() => {
    if (focusNext.current === undefined) return;
    const id = focusNext.current;
    focusNext.current = undefined;
    const el = id && links.current[id];
    if (el) el.focus(); else focusPageHeading();
  }, [data]);

  const onHide = async (m) => {
    const ok = await confirm(t('Hide "{title}"? Golda will not add this page to this player again.', { title: isolate(m.title || m.host || '') }),
      { title: t('Not about this player'), confirmLabel: t('Hide') });
    if (!ok) return;
    setBusy(m.id);
    try {
      await hideMention(m.id);
      const list = data?.mentions || [];
      const i = list.findIndex((x) => x.id === m.id);
      const next = list.filter((x) => x.id !== m.id);
      focusNext.current = (next[i] || next[i - 1] || {}).id || '';
      setData((d) => ({ ...d, mentions: d.mentions.filter((x) => x.id !== m.id) }));
      toast.success(t('Hidden. Golda will not show this page again.'));
    } catch { toast.error(t('Save failed.')); }
    setBusy('');
  };

  const mentions = data?.mentions || [];
  if (!mentions.length) return dialog || null;
  const shown = all ? mentions : mentions.slice(0, FIRST);
  return (
    <PlayerCard title={t('In the media')}>
      {shown.map((m, i) => <Mention key={m.id} ref={(el) => { if (el) links.current[m.id] = el; else delete links.current[m.id]; }} m={m} canEdit={data.canEdit} busy={busy === m.id} onHide={onHide} first={i === 0} />)}
      {(mentions.length > FIRST || data.lastRun) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '1px solid var(--rule)', paddingTop: 8, fontSize: 11.5, color: 'var(--text-3)' }}>
          {data.lastRun && <span>{t('Golda\'s last check: {date}', { date: day(data.lastRun) })}</span>}
          {mentions.length > FIRST && (
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginInlineStart: 'auto' }} onClick={() => setAll((v) => !v)}>
              {all ? t('Show fewer') : t('Show all {n}', { n: mentions.length })}
            </button>
          )}
        </div>
      )}
      {dialog}
    </PlayerCard>
  );
}
