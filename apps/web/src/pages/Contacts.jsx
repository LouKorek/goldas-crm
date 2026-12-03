import React, { useState, useEffect } from 'react';
import { useSearchParams, useParams, useNavigate, useLocation } from 'react-router-dom';
import { deleteDoc_, restoreDoc_, PATHS } from 'lib/db';
import { COUNTRIES, formatPhone } from 'lib/constants';
import { Modal, Field, ChipGroup, SearchInput, PageHeader, Empty, useConfirm,
         PhoneActions, RowActions, ActionBtn, ExportMenu, toast } from 'components/ui/UI';
import Icon from 'components/ui/Icons';
import { ClubLogoOrAvatar, U19 } from './Requirements';
import { useRole } from 'lib/roleContext';
import { t } from 'lib/i18n';
import ContactTouches, { lastTouchLine } from 'components/ContactTouches';
import ContactNetwork from 'components/contacts/ContactNetwork';
import { normalizeEmail, contactRolesFor, roleFitsKind, contactMatches, footballOf } from '@goldas/domain';
import RecordMail from 'components/mail/RecordMail';
import { listenContacts, addContact, updateContact, orgOf, footballLabel } from 'data/contacts';

const EMPTY = { kind: 'club', clubName: '', agencyName: '', clubIsYouth: false, leagueMode: 'select', leagueCountry: '', leagueTier: '', leagueManual: '', league: '', contactName: '', contactRole: '', contactPhone: '', contactEmail: '', football: { men: false, women: false } };

// Two tabs, one screen (PR #61: one destination = one component): people at a
// club and people at an agency, as routes /contacts/clubs and /contacts/agencies.
// /contacts opens the tab last chosen in this browser, keeping its query
// (?view=map&club=…) and the state a search hit passes.
const TAB_KEY = 'contacts-tab';
const TABS = { clubs: 'club', agencies: 'agency' };
const rememberedTab = () => {
  try { const v = localStorage.getItem(TAB_KEY); return TABS[v] ? v : 'clubs'; } catch { return 'clubs'; }
};

export default function Contacts() {
  const { tab: tabParam } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const tab = TABS[tabParam] ? tabParam : rememberedTab();
  const kind = TABS[tab];
  useEffect(() => {
    if (tabParam !== tab) navigate({ pathname: `/contacts/${tab}`, search: location.search }, { replace: true, state: location.state });
  }, [tabParam, tab, navigate, location.search, location.state]);
  useEffect(() => { if (TABS[tabParam]) { try { localStorage.setItem(TAB_KEY, tabParam); } catch { /* private window */ } } }, [tabParam]);

  const [items, setItems]   = useState([]);
  const [search, setSearch] = useState('');
  const [youthScope, setYouthScope] = useState('');  // '' | 'Youth' | 'Senior' (the clubs tab)
  const [footballScope, setFootballScope] = useState('');  // '' | 'men' | 'women'
  const [modal, setModal]   = useState(null);   // 'add' | { edit }
  const [touchesOf, setTouchesOf] = useState(null);   // the id of the contact whose touches are open
  const [touchDirty, setTouchDirty] = useState(false);  // a note typed in the touches window and not added yet
  const [form, setForm]     = useState(EMPTY);
  const [isDirty, setIsDirty] = useState(false);
  const { confirm, dialog } = useConfirm();
  const { canEdit } = useRole();
  // The list or the relationship map (?view=map), one destination.
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'map' ? 'map' : 'list';
  const setView = (v) => { const p = new URLSearchParams(); if (v === 'map') p.set('view', 'map'); setParams(p, { replace: true }); };

  useEffect(() => listenContacts(setItems), []);

  const f = (k) => form[k];
  const s = (k) => (v) => { setForm(p => ({ ...p, [k]: v })); setIsDirty(true); };

  const league = form.leagueMode === 'manual'
    ? form.leagueManual
    : (form.leagueCountry && form.leagueTier ? `${form.leagueCountry} ${form.leagueTier.replace('Tier ', '')}` : '');

  const openAdd  = () => { setForm({ ...EMPTY, kind }); setIsDirty(false); setModal('add'); };
  const openEdit = (c) => { setForm({ ...EMPTY, ...c, football: footballOf(c) }); setIsDirty(false); setModal({ edit: c }); };
  // A copy keeps the club (or the agency), not the person: the e-mail address belongs to one contact.
  const openDup  = (c) => { const rest = { ...c }; delete rest.id; setForm({ ...EMPTY, ...rest, football: footballOf(c), contactEmail: '' }); setIsDirty(false); setModal('add'); };

  // Switching the kind in the form: an agency takes the club's name when it has none of its own,
  // and a role that the other kind does not have is cleared (the domain refuses it on save).
  const setKind = (next) => {
    setForm((p) => ({
      ...p, kind: next,
      agencyName: next === 'agency' ? (p.agencyName || p.clubName || '') : p.agencyName,
      contactRole: roleFitsKind(p.contactRole, next) ? p.contactRole : '',
    }));
    setIsDirty(true);
  };
  const toggleFootball = (side) => { setForm((p) => ({ ...p, football: { ...footballOf(p), [side]: !footballOf(p)[side] } })); setIsDirty(true); };
  const isAgencyForm = form.kind === 'agency';

  const save = async () => {
    const org = isAgencyForm ? form.agencyName : form.clubName;
    if (!String(org || '').trim() && !form.contactName.trim()) {
      toast.error(isAgencyForm ? t('Add at least an agency or a contact name.') : t("Add at least a club or a contact name."));
      return;
    }
    // The address links the contact's mail (lib/mail-store.js), so it is kept in one form and on one contact.
    const emailRaw = String(form.contactEmail || '').trim();
    const contactEmail = emailRaw ? normalizeEmail(emailRaw) : '';
    if (emailRaw && !contactEmail) { toast.error(t('That does not look like an e-mail address.')); return; }
    const same = contactEmail && items.find((c) => normalizeEmail(c.contactEmail) === contactEmail && c.id !== modal?.edit?.id);
    if (same) { toast.error(t('"{name}" already has this e-mail address.', { name: same.contactName || orgOf(same) })); return; }
    const data = { ...form, contactEmail, league: isAgencyForm ? '' : league };
    try {
      if (modal === 'add') {
        await addContact(data);
        toast.success(t("Contact added."));
      } else {
        await updateContact(modal.edit.id, data, modal.edit);
        toast.success(t("Contact updated."));
      }
      setModal(null);
      // A contact saved into the other kind is found in the other tab.
      if (form.kind !== kind) navigate(`/contacts/${form.kind === 'agency' ? 'agencies' : 'clubs'}`);
    } catch (e) {
      toast.error(String(e?.message || '').startsWith('contactRole') ? t('The role does not fit this kind of contact.') : t("Could not save. Please try again."));
    }
  };

  const remove = async (c) => {
    const ok = await confirm(`Delete contact "${c.contactName || orgOf(c)}"?`, { title: t("Delete contact") });
    if (!ok) return;
    try {
      await deleteDoc_(PATHS.CONTACTS, c.id);
      toast.success(t("Contact deleted."), { undo: () => restoreDoc_(PATHS.CONTACTS, c.id) });
    } catch (e) {
      toast.error(t("Could not delete. Please try again."));
    }
  };

  // The touches window follows the live record, so a touch added there shows at once.
  const touchContact = touchesOf ? items.find((c) => c.id === touchesOf) : null;
  // The last touch under the contact, opening the whole list (read-only for a viewer).
  const TouchChip = ({ c }) => {
    const line = lastTouchLine(c);
    if (!line) return null;
    return (
      <button type="button" className="tap-text" onClick={() => setTouchesOf(c.id)} title={t('Touches')}
        style={{ background: 'none', border: 0, padding: 0, marginTop: 3, fontSize: 11, color: 'var(--text-2)',
          cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: 3, textAlign: 'start' }}>
        {`${t('Last touch')}: ${line}`}
      </button>
    );
  };
  const touchAction = (c) => <ActionBtn icon="clock" tone="blue" title={t('Touches')} onClick={() => setTouchesOf(c.id)} />;

  const term = search.trim().toLowerCase();
  const tabItems = items.filter((c) => c.kind === kind);
  const filtered = tabItems.filter(c => {
    if (!contactMatches(c, { kind, football: footballScope, term })) return false;
    if (kind === 'club' && youthScope === 'Youth'  && !c.clubIsYouth) return false;
    if (kind === 'club' && youthScope === 'Senior' &&  c.clubIsYouth) return false;
    return true;
  });
  const orgHeader = kind === 'agency' ? t('Agency') : t('Club');

  return (
    <div className="table-page">
      <PageHeader
        title={t("Contacts")}
        subtitle={`${tabItems.length} ${tabItems.length === 1 ? t('contact') : t('contacts')}`}
        tabs={view === 'list' ? [{ label: t('Clubs'), path: '/contacts/clubs', on: tab === 'clubs' }, { label: t('Agencies'), path: '/contacts/agencies', on: tab === 'agencies' }] : undefined}
        action={
          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            {canEdit && <button className="btn btn-primary" onClick={openAdd} style={{height:36}}><Icon name="plus" size={12} /><span className="btn-text">{t("Add Contact")}</span></button>}
            {view === 'list' && <ExportMenu
              filename="Contacts"
              title={t("Contacts")}
              subtitle={[kind === 'agency' ? t('Agencies') : t('Clubs'), term ? `search: "${term}"` : ''].filter(Boolean).join(' · ')}
              columns={[
                { key: 'org',            label: '🔰',   pdfLabel: kind === 'agency' ? 'Agency' : 'Club',
                  format: (v, r) => v ? `${v}${r.clubIsYouth ? ' (U19)' : ''}${r.league ? `  ·  ${r.league}` : ''}` : '' },
                { key: 'contactName',    label: '👤',   pdfLabel: 'Contact' },
                { key: 'contactRole',    label: t("Role"), pdfLabel: 'Role', format: (v) => (v ? t(v) : '') },
                { key: 'footballLabel',  label: t('Men / Women'), pdfLabel: 'Men / Women' },
                { key: 'contactPhone',   label: '📞',   pdfLabel: 'Phone' },
              ]}
              rows={filtered.map((c) => ({ ...c, org: orgOf(c), footballLabel: footballLabel(c) }))}
            />}
          </div>
        }
      >

      <div className="filter-bar" style={{ marginTop: 14, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div role="group" aria-label={t('View')} style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          <button type="button" className={`chip${view === 'list' ? ' active' : ''}`} aria-pressed={view === 'list'} onClick={() => setView('list')}>{t('List')}</button>
          <button type="button" className={`chip${view === 'map' ? ' active' : ''}`} aria-pressed={view === 'map'} onClick={() => setView('map')}>{t('Relationship map')}</button>
        </div>
        <div style={{ flex: '1 1 240px', maxWidth: 360 }}>
          <SearchInput value={search} onChange={setSearch} placeholder={kind === 'agency' ? t('Search agency, name, role...') : t("Search club, name, role...")} />
        </div>
        {view === 'list' && kind === 'club' && <select value={youthScope} onChange={e => setYouthScope(e.target.value)} style={{ width: 'auto', minWidth: 170, height: 38, padding: '0 10px', flexShrink: 0 }}>
          <option value="">{t("Group: All")}</option>
          <option value="Youth">{t("Youth")}</option>
          <option value="Senior">{t("Senior")}</option>
        </select>}
        {view === 'list' && <select value={footballScope} onChange={e => setFootballScope(e.target.value)} aria-label={t('Men / Women')} style={{ width: 'auto', minWidth: 170, height: 38, padding: '0 10px', flexShrink: 0 }}>
          <option value="">{t("Football: All")}</option>
          <option value="men">{t("Men")}</option>
          <option value="women">{t("Women")}</option>
        </select>}
      </div>
      </PageHeader>

      {view === 'map' ? (
        <ContactNetwork contacts={items} search={search} onEdit={openEdit} params={params} setParams={setParams} />
      ) : filtered.length === 0 ? (
        <Empty
          message={tabItems.length === 0 ? (kind === 'agency' ? t('No agency contacts yet. Add the first one.') : t('No contacts yet. Add the first one.')) : t('No matching contacts.')}
          action={canEdit && tabItems.length === 0 ? <button className="btn btn-primary" onClick={openAdd}>{t("+ Add Contact")}</button> : null}
        />
      ) : (
        <>
        <div className="mobile-cards">
          {filtered.map(c => {
            // The card is headed by the club or agency, in full; a contact with
            // neither (an agent with no agency yet) is headed by the person.
            const org = orgOf(c);
            const title = org || c.contactName || t('Unknown');
            const person = org ? c.contactName : '';
            const sub = [kind === 'club' ? c.league : '', footballLabel(c)].filter(Boolean).join(' · ');
            return (
            <div key={c.id} className="m-card">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <ClubLogoOrAvatar name={title} size={32} noLogo={kind === 'agency' || !org} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <span style={{ fontWeight: 600, fontSize: 14.5, minWidth: 0, overflowWrap: 'anywhere' }}>{title}</span>
                    {c.clubIsYouth && <U19 />}
                  </div>
                  {sub && <div style={{ marginTop: 2 }}><span className="m-sub">{sub}</span></div>}
                </div>
              </div>
              {(person || c.contactRole) && (
                <div className="m-meta" style={{ marginTop: 8 }}>
                  {person && <span style={{ color: 'var(--text)', fontWeight: 500 }}>{person}</span>}
                  {c.contactRole && <span className="m-sub">{t(c.contactRole)}</span>}
                </div>
              )}
              <TouchChip c={c} />
              {(c.contactPhone || canEdit) && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  {c.contactPhone ? (
                    <div className="m-meta">
                      <span className="ltr">{formatPhone(c.contactPhone)}</span>
                      <PhoneActions phone={c.contactPhone} />
                    </div>
                  ) : <span />}
                  {canEdit && <RowActions onDelete={() => remove(c)} onEdit={() => openEdit(c)} onDuplicate={() => openDup(c)}>{touchAction(c)}</RowActions>}
                </div>
              )}
            </div>
            );
          })}
        </div>
        <div className="card desktop-table" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 100, paddingInlineEnd: 20 }}></th>
                  <th style={{ width: '30%', textAlign: 'center' }}>{orgHeader}</th>
                  <th style={{ width: '30%', textAlign: 'center' }}>{t("Contact")}</th>
                  <th style={{ width: 130, textAlign: 'center' }}>{t('Men / Women')}</th>
                  <th style={{ width: 210, textAlign: 'center' }}>{t("Phone")}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(c => (
                  <tr key={c.id}>
                    <td style={{ paddingInlineEnd: 20 }}>
                      {canEdit && <RowActions onDelete={() => remove(c)} onEdit={() => openEdit(c)} onDuplicate={() => openDup(c)}>{touchAction(c)}</RowActions>}
                    </td>
                    <td style={{ textAlign: 'start', paddingInlineStart: 24 }}>
                      {orgOf(c) ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start' }}>
                          <ClubLogoOrAvatar name={orgOf(c)} size={26} noLogo={kind === 'agency'} />
                          <div style={{ textAlign: 'start' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontWeight: 500, maxWidth: 280, overflowWrap: 'anywhere' }}>{orgOf(c)}</span>
                              {c.clubIsYouth && <U19 />}
                            </div>
                            {c.league && <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 1 }}>{c.league}</div>}
                          </div>
                        </div>
                      ) : <span style={{ color: 'var(--text-3)' }}>—</span>}
                    </td>
                    <td style={{ textAlign: 'start', paddingInlineStart: 24 }}>
                      {(c.contactName || c.contactRole) ? (
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 500 }}>{c.contactName || '—'}</div>
                          {c.contactRole && <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{t(c.contactRole)}</div>}
                          <TouchChip c={c} />
                        </div>
                      ) : <><span style={{ color: 'var(--text-3)' }}>—</span><div><TouchChip c={c} /></div></>}
                    </td>
                    <td style={{ textAlign: 'center', fontSize: 12 }}>
                      {footballLabel(c) || <span style={{ color: 'var(--text-3)' }}>—</span>}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {c.contactPhone ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12, justifyContent: 'center' }}>
                          <span className="ltr" style={{ fontSize: 12 }}>{formatPhone(c.contactPhone)}</span>
                          <PhoneActions phone={c.contactPhone} />
                        </div>
                      ) : <span style={{ color: 'var(--text-3)' }}>—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {modal && (
        <Modal
          title={modal === 'add' ? t('Add Contact') : `${t('Edit')}: ${modal?.edit?.contactName || orgOf(modal?.edit) || t('Contact')}`}
          onClose={() => setModal(null)} isDirty={isDirty} onSave={save}
          footer={<>
            <button className="btn btn-ghost" onClick={() => setModal(null)}>{t("Cancel")}</button>
            <button className="btn btn-primary" onClick={save}>{t("Save")}</button>
          </>}
        >
          <Field label={t('Kind')}>
            <div role="group" aria-label={t('Kind')} style={{ display: 'flex', gap: 8 }}>
              <button type="button" className={`chip${!isAgencyForm ? ' active' : ''}`} aria-pressed={!isAgencyForm} onClick={() => setKind('club')}>{t('Club')}</button>
              <button type="button" className={`chip${isAgencyForm ? ' active' : ''}`} aria-pressed={isAgencyForm} onClick={() => setKind('agency')}>{t('Agency')}</button>
            </div>
          </Field>
          {isAgencyForm ? (
            <Field label={t('Agency name')}>
              <input value={f('agencyName') || ''} onChange={e => s('agencyName')(e.target.value)} placeholder={t('Agency name')} />
            </Field>
          ) : (<>
            <Field label={t("Club Name")}>
              <input value={f('clubName')} onChange={e => s('clubName')(e.target.value)} placeholder={t("Club name")} />
              <button type="button" className={`chip${form.clubIsYouth ? ' active' : ''}`}
                onClick={() => s('clubIsYouth')(!form.clubIsYouth)}
                style={{ fontSize: 11, padding: '4px 10px', marginTop: 6 }}>{t("Youth Team")}</button>
            </Field>
            <Field label={t("League")}>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button type="button" className={`chip${form.leagueMode === 'select' ? ' active' : ''}`} onClick={() => s('leagueMode')('select')}>{t("By Country + Tier")}</button>
                <button type="button" className={`chip${form.leagueMode === 'manual' ? ' active' : ''}`} onClick={() => s('leagueMode')('manual')}>{t("Manual")}</button>
              </div>
              {form.leagueMode === 'select' ? (
                <div className="form-grid-2">
                  <select value={f('leagueCountry')} onChange={e => s('leagueCountry')(e.target.value)}>
                    <option value="">{t("Country...")}</option>
                    {COUNTRIES.map(co => <option key={co}>{co}</option>)}
                  </select>
                  <ChipGroup options={['1st', '2nd', '3rd', '4th', '5th+']} value={f('leagueTier')} onChange={s('leagueTier')} />
                </div>
              ) : (
                <input value={f('leagueManual')} onChange={e => s('leagueManual')(e.target.value)} placeholder={t("e.g. Premier League")} />
              )}
              {league && (
                <div className="form-hint">{t("League:")} <strong>{league}</strong></div>
              )}
            </Field>
          </>)}
          <Field label={t("Contact Name")}>
            <input value={f('contactName')} onChange={e => s('contactName')(e.target.value)} placeholder={t("Full name")} />
          </Field>
          <Field label={t("Role")}>
            <select value={f('contactRole')} onChange={e => s('contactRole')(e.target.value)}>
              <option value="">{t("Select role...")}</option>
              {/* An agent belongs on the agencies tab: the club form offers 'Agent' only to a contact that already has it. */}
              {contactRolesFor(form.kind).filter(r => form.kind === 'agency' || r !== 'Agent' || form.contactRole === 'Agent').map(r => <option key={r} value={r}>{t(r)}</option>)}
            </select>
          </Field>
          <Field label={t('Men / Women')} hint={t('Mark either, both or none.')}>
            <div role="group" aria-label={t('Men / Women')} style={{ display: 'flex', gap: 8 }}>
              {['men', 'women'].map((side) => {
                const on = footballOf(form)[side];
                return <button key={side} type="button" className={`chip${on ? ' active' : ''}`} aria-pressed={on} onClick={() => toggleFootball(side)}>{t(side === 'men' ? 'Men' : 'Women')}</button>;
              })}
            </div>
          </Field>
          <Field label={t("Phone")} hint={t("With country code, e.g. +972...")}>
            <input value={f('contactPhone')} onChange={e => s('contactPhone')(e.target.value.replace(/[^0-9+]/g, ''))} placeholder="+972..." />
          </Field>
          <Field label={t('E-mail address')} hint={t('The CRM shows the agency\'s mail with this address on the contact and its club.')}>
            <input type="email" value={f('contactEmail') || ''} onChange={e => s('contactEmail')(e.target.value)} placeholder={isAgencyForm ? 'name@agency.com' : 'name@club.com'} dir="ltr" autoComplete="off" />
          </Field>
          {modal.edit && <RecordMail kind="contact" id={modal.edit.id} />}
        </Modal>
      )}

      {touchContact && (
        <Modal title={`${t('Touches')}: ${touchContact.contactName || touchContact.clubName || ''}`} onClose={() => { setTouchesOf(null); setTouchDirty(false); }} viewOnly={!canEdit} isDirty={touchDirty}>
          <ContactTouches contact={touchContact} canEdit={canEdit} onDirty={setTouchDirty} />
        </Modal>
      )}

      {dialog}
    </div>
  );
}
