import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCan } from 'lib/roleContext';
import { t, listSep, isolate } from 'lib/i18n';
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

const FIRST = 3;

// The day of the mail in the viewer's own time zone; a stored calendar day as it is.
const day = (v) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
  const ms = feedTime(v);
  return ms ? fmtDate(new Date(ms)) : '';
};

function Offer({ o, address, busy, onAsk, onDismiss, first }) {
  const players = o.players.join(listSep());
  const href = o.gmailUrl || (o.threadId || o.id ? gmailThreadUrl(address, o.threadId || o.id) : '');
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '9px 0', borderTop: first ? 'none' : '1px solid var(--rule)', opacity: busy ? 0.6 : 1 }}>
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <bdi style={{ fontWeight: 600, fontSize: 13.5 }}>{o.club || '—'}</bdi>
          {players && <bdi style={{ fontSize: 12.5, color: 'var(--text-2)' }}>{players}</bdi>}
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-3)', marginInlineStart: 'auto' }}>{day(o.at || o.date)}</span>
        </div>
        {/* The subject as the club wrote it, in its own bidi island: a Latin subject reads left to right on an RTL screen. */}
        <div title={o.subject || ''} style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          <bdi>{o.subject || t('(no subject)')}</bdi>{o.from ? <span style={{ color: 'var(--text-3)' }}> · <bdi>{o.from}</bdi></span> : null}
        </div>
      </div>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
        {href && <a className="btn btn-ghost btn-sm" href={href} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>{t('Open in Gmail')} ↗</a>}
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onAsk(o)}>{t('Ask Golda')}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDismiss(o)}>{t('Not an offer')}</button>
      </span>
    </div>
  );
}

/** The strip; nothing at all for a non-admin, while loading, on an error, or with no offer waiting. */
export default function MailOffers() {
  const money = useCan('money');
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [all, setAll] = useState(false);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(() => {
    let live = true;
    fetchMailOffers()
      .then((d) => { if (live) setData(d); })
      .catch(() => { if (live) setData({ offers: [], address: '' }); });
    return () => { live = false; };
  }, []);
  useEffect(() => (money ? load() : undefined), [load, money]);

  // Golda's chat with the request written in, not sent (pages/Golda.jsx reads state.prefill).
  const onAsk = (o) => navigate('/golda', { state: { tab: 'chat', prefill: t('Read the offer mail from {club} about {players} ("{subject}", {date}) and prepare a deal draft.', {
    club: o.club || '—', players: o.players.join(listSep()) || '—', subject: o.subject || t('(no subject)'), date: day(o.at || o.date),
  }) } });

  const onDismiss = async (o) => {
    const ok = await confirm(t('Mark "{subject}" as not an offer? Golda stops proposing it; the mail itself stays in Gmail.', { subject: isolate(o.subject || t('(no subject)')) }),
      { title: t('Not an offer'), confirmLabel: t('Not an offer') });
    if (!ok) return;
    setBusy(o.id);
    try {
      await dismissOffer(o.id);
      setData((d) => ({ ...d, offers: d.offers.filter((x) => x.id !== o.id) }));
      toast.success(t('Marked as not an offer.'));
    } catch { toast.error(t('Save failed.')); }
    setBusy('');
  };

  const offers = data?.offers || [];
  if (!money || !offers.length) return dialog || null;
  const shown = all ? offers : offers.slice(0, FIRST);
  return (
    <section className="card card-body" style={{ padding: '12px 16px', marginBottom: 14, borderInlineStart: '3px solid var(--gold)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
        <div className="section-label" style={{ marginBottom: 0 }}>{t('Offers from mail ({n})', { n: offers.length })}</div>
        <span style={{ flex: '1 1 220px', minWidth: 0, fontSize: 12, color: 'var(--text-3)' }}>{t('Mail that reads like an offer for one of our players. Nothing is opened until you say so.')}</span>
      </div>
      {shown.map((o, i) => <Offer key={o.id} o={o} address={data.address} busy={busy === o.id} onAsk={onAsk} onDismiss={onDismiss} first={i === 0} />)}
      {offers.length > FIRST && (
        <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 6, textAlign: 'end' }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll((v) => !v)}>{all ? t('Show fewer') : t('Show all {n}', { n: offers.length })}</button>
        </div>
      )}
      {dialog}
    </section>
  );
}
