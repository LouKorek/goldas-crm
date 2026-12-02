// Offers from mail (wave 4, idea 4): does a mail's text read like an offer for a
// player? Pure, no I/O. Package A fills the tables (offer words in Hebrew,
// English and Arabic, and money patterns); the scaffold's version finds nothing.
// The server (lib/golda-offers.js signalFor) keeps only the words found and
// ids, never the text.

/** The word groups an offer is recognised by ('amount' is a money pattern). */
export type OfferHit = 'offer' | 'loan' | 'transfer' | 'salary' | 'fee' | 'contract' | 'trial' | 'amount';

/** offerSignal(text): how much the text reads like an offer, and which groups it hit. */
export interface OfferSignalResult {
  score: number;
  hits: OfferHit[];
}

export type OfferState = 'new' | 'proposed' | 'dismissed' | 'opened';

/** The `offer` field of a mail_messages document (plan 3.3): words and ids, never text. */
export interface MailOffer {
  score: number;
  hits: OfferHit[];
  playerIds: string[];        // at most 4
  clubId: string | null;
  contactIds: string[];
  state: OfferState;
  proposedAt?: number | null;
  decidedAt?: number | null;
  decidedBy?: string | null;
  dealId?: string | null;
  snoozeUntil?: number | null;
}

export const OFFER_LIMITS = {
  minScore: 3,
  maxAgeDays: 14,
  cardsPerDay: 3,
  bodyChars: 12000,
  notesChars: 600,
  tasks: 3,
} as const;

/** The scaffold's empty engine: no hit, score 0, whatever the text. */
export function offerSignal(text: string): OfferSignalResult {
  void text;
  return { score: 0, hits: [] };
}
