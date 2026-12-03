// The contacts book in the browser: people at a club and people at an agency
// (packages/domain/src/contacts.ts, migration 012). This is the one listener on
// contacts/{id}: every record comes through normalizeContact(), so each screen
// sees kind ('club' when absent), agencyName and the football flags
// ({ men, women }, both false when not marked) without filling them itself.
// Writes that touch the kind go through shapeContactWrite(), so an agency
// contact never keeps a club and a role always fits its kind.
import { listenCollection, addDoc_, updateDoc_, PATHS } from 'lib/db';
import { normalizeContact, shapeContactWrite, isClubContact, contactOrgName, footballSides } from '@goldas/domain';
import { t } from 'lib/i18n';

/** Every contact, normalized; `opts` is listenCollection's ({ includeDeleted }). */
export const listenContacts = (callback, opts) =>
  listenCollection(PATHS.CONTACTS, (rows) => callback(rows.map(normalizeContact)), opts);

/** The contacts that work at a club (what a club page, a club option list or a club search counts). */
export const clubContactsOf = (rows) => (rows || []).filter(isClubContact);

/** The organisation shown beside a contact: the agency's name, or the club's. */
export const orgOf = contactOrgName;

/** "גברים", "נשים" or "גברים · נשים" (in the interface language); '' when not marked. */
export const footballLabel = (c) => footballSides(c).map((k) => t(k === 'men' ? 'Men' : 'Women')).join(' · ');

/** A new contact; throws the domain's message when the role does not fit the kind. */
export const addContact = (data) => addDoc_(PATHS.CONTACTS, shapeContactWrite(data, null));

/** A change to a stored contact (`before` is the record as read). */
export const updateContact = (id, data, before) => updateDoc_(PATHS.CONTACTS, id, shapeContactWrite(data, before));
