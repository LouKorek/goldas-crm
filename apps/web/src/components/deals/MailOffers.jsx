import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCan } from 'lib/roleContext';
import { t, listSep, isolate, isRtl } from 'lib/i18n';
import { fmtDate } from 'lib/constants';
import { toast, useConfirm } from 'components/ui/UI';
import { fetchMailOffers, dismissOffer, feedTime } from 'data/feed';
import { gmailThreadUrl } from 'data/mail';

// "Offers from mail" above the deals board (wave 4, lib/golda-offers.js): an
// inbound mail from a club or a club's contact that names one of our players
// and reads like an offer. Admin only, like every mail on a deal: the server
// sends an empty list to anyone else, and the strip is not even asked for
// without 'money'. Nothing is opened from here: "Ask Golda" opens her chat
// with the request written but not sent, and she shows a draft first.
// Newest first (data/feed.js); the phone shows two rows before "Show all",
// a wider screen three.

const PHONE = '(max-width: 768px)';
const FIRST_PHONE = 2;
const FIRST_DESK = 3;

const usePhone = () => {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(PHONE).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(PHONE);
    const on = (e) => setPhone(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
};

// The day of the mail in the viewer's own time zone; a stored calendar day as it is.
const day = (v) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
  const ms = feedTime(v);
  return ms ? fmtDate(new Date(ms)) : '';
};

// The page's own heading, when the strip itself is gone after the last row left.
const focusPageHeading = () => {
  const h = typeof document !== 'undefined' ? document.querySelector('main h1, h1') : null;
  if (!h) return;
  if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
  h.focus();
};

const Offer = React.forwardRef(function Offer({ o, address, busy, onAsk, onDismiss, first }, ref) {
  const players = o.players.join(listSep());
  const href = o.gmailUrl || (o.threadId || o.id ? gmailThreadUrl(address, o.threadId || o.id) : '');
  const subject = o.subject || t('(no subject)');
  return (
    <div ref={ref} tabIndex={-1} role="group" aria-label={[o.club, subject].filter(Boolean).join(' · ')}
      style={{ display: 'flex', alignItems: 'center', gap: '6px 10px', flexWrap: 'wrap', padding: '9px 0', borderTop: first ? 'none' : '1px solid var(--rule)', opacity: busy ? 0.6 : 1 }}>
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <bdi style={{ fontWeight: 600, fontSize: 13.5 }}>{o.club || '—'}</bdi>
          {players && <bdi style={{ fontSize: 12.5, color: 'var(--text-2)' }}>{players}</bdi>}
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-3)', marginInlineStart: 'auto' }}>{day(o.at || o.date)}</span>
        </div>
        {/* The subject as the club wrote it, with its own direction (a Latin subject reads left to right on an RTL screen and keeps its start), up to two lines, on the screen's own edge like the club and the sender. */}
        <div dir="auto" title={o.subject || ''}
          style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 2, textAlign: isRtl() ? 'right' : 'left', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {subject}
        </div>
        {o.from && <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><bdi title={o.from}>{o.from}</bdi></div>}
      </div>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flexShrink: 0 }}>
        {/* A quiet text link like the mail card's (components/mail/RecordMail.jsx): two buttons per row, not three. */}
        {href && <a className="tap-text" href={href} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11.5, color: 'var(--gold)', textDecoration: 'none', whiteSpace: 'nowrap' }}>{t('Open in Gmail')}{' '}↗</a>}
        <span style={{ display: 'inline-flex', gap: 6 }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onAsk(o)}>{t('Ask Golda')}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDismiss(o)}>{t('Not an offer')}</button>
        </span>
      </span>
    </div>
  );
});

const Heading = React.forwardRef(function Heading({ n }, ref) {
  // The count the way the deal board's columns show theirs: the label, then the number in gold.
  return (
    <div ref={ref} tabIndex={-1} className="section-label" style={{ marginBottom: 0, display: 'inline-flex', alignItems: 'baseline', gap: 6 }}>
      <span>{t('Offers from mail')}</span>
      {n != null && <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--gold)' }}>{n}</span>}
    </div>
  );
});

/** The strip; nothing at all for a non-admin, while loading, or with no offer waiting; one quiet line when it could not load. */
export default function MailOffers() {
  const money = useCan('money');
  const navigate = useNavigate();
  const phone = usePhone();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [all, setAll] = useState(false);
  const { confirm, dialog } = useConfirm();
  const rows = useRef({});
  const heading = useRef(null);
  const focusNext = useRef(undefined);

  const load = useCallback(() => {
    let live = true;
    fetchMailOffers()
      .then((d) => { if (live) setData(d); })
      .catch(() => { if (live) setData({ offers: [], address: '', failed: true }); });
    return () => { live = false; };
  }, []);
  useEffect(() => (money ? load() : undefined), [load, money]);

  // After a row leaves, the focus goes to the row now in its place, else the one
  // above it, else the strip's heading, else the page's own heading.
  useEffect(() => {
    if (focusNext.current === undefined) return;
    const id = focusNext.current;
    focusNext.current = undefined;
    const el = (id && rows.current[id]) || heading.current;
    if (el) el.focus(); else focusPageHeading();
  }, [data]);

  // Golda's chat with the request written in, not sent (pages/Golda.jsx reads state.prefill).
  const onAsk = (o) => navigate('/golda', { state: { tab: 'chat', prefill: t('Read the offer mail from {club} about {players} ("{subject}", {date}) and prepare a deal draft.', {
    club: o.club || '—', players: o.players.join(listSep()) || '—', subject: o.subject || t('(no subject)'), date: day(o.at || o.date),
  }) } });

  const offers = data?.offers || [];
  const first = phone ? FIRST_PHONE : FIRST_DESK;
  const shown = all ? offers : offers.slice(0, first);

  const onDismiss = async (o) => {
    const ok = await confirm(t('Mark "{subject}" as not an offer? Golda stops proposing it; the mail itself stays in Gmail.', { subject: isolate(o.subject || t('(no subject)')) }),
      { title: t('Not an offer'), confirmLabel: t('Mark as not an offer') });
    if (!ok) return;
    setBusy(o.id);
    try {
      await dismissOffer(o.id);
      const i = shown.findIndex((x) => x.id === o.id);
      const next = offers.filter((x) => x.id !== o.id);
      // The row that takes its place (the next one shown, or the first hidden one moving up), else the one above.
      focusNext.current = (next[i] || next[i - 1] || {}).id || '';
      setData((d) => ({ ...d, offers: d.offers.filter((x) => x.id !== o.id) }));
      toast.success(t('Marked as not an offer.'));
    } catch { toast.error(t('Save failed.')); }
    setBusy('');
  };

  if (!money) return dialog || null;
  if (data?.failed) {
    return (
      <section className="card card-body" style={{ padding: '10px 16px', marginBottom: 14, borderInlineStart: '3px solid var(--rule)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <Heading ref={heading} />
          <span role="status" style={{ fontSize: 12, color: 'var(--text-3)' }}>{t('Could not load the offers from mail.')}</span>
        </div>
      </section>
    );
  }
  if (!offers.length) return dialog || null;
  return (
    <section className="card card-body" style={{ padding: '12px 16px', marginBottom: 14, borderInlineStart: '3px solid var(--gold)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
        <Heading ref={heading} n={offers.length} />
        <span style={{ flex: '1 1 220px', minWidth: 0, fontSize: 12, color: 'var(--text-3)' }}>{t('Mail that reads like an offer for one of our players. No deal is opened until you say so.')}</span>
      </div>
      {shown.map((o, i) => (
        <Offer key={o.id} ref={(el) => { if (el) rows.current[o.id] = el; else delete rows.current[o.id]; }}
          o={o} address={data.address} busy={busy === o.id} onAsk={onAsk} onDismiss={onDismiss} first={i === 0} />
      ))}
      {offers.length > first && (
        <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 6, textAlign: 'end' }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll((v) => !v)}>{all ? t('Show fewer') : t('Show all {n}', { n: offers.length })}</button>
        </div>
      )}
      {dialog}
    </section>
  );
}
