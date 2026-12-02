// Offers from mail (wave 4, idea 4): does a mail's text read like an offer for a
// player? Pure, no I/O. The server (lib/golda-offers.js signalFor) keeps only
// the word groups found and ids, never the text.
//
// How it reads a text:
//   1. Quoted replies are cut first (lines starting with ">", and everything
//      after "On … wrote:", its Hebrew and Arabic forms, or an Outlook
//      "Original Message" / "From: … Sent:" header), so an old offer quoted in
//      a long thread is not found again.
//   2. The offer word groups are looked for in English, Hebrew and Arabic
//      (offer, loan, transfer, salary, fee, contract, trial), and money: a
//      number with a currency (€ $ ₪ £, euro, ש"ח, يورو…), with k / m /
//      thousand / million, or "per month" / "לעונה" / "شهريا".
//   3. Score: 2 for each word group found, 1 for money. Two different groups
//      (4) or one group and an amount (3) reach OFFER_LIMITS.minScore (3); a
//      group alone (2) or an amount alone (1) does not.
//   4. A newsletter (unsubscribe, view in browser…) or a bill (invoice,
//      receipt, order…) loses 5 for each of the two kinds it shows, so a
//      transfer roundup or an agent-fee invoice stays below the threshold.
// Hebrew and Arabic glue short words to the front of a word ("בהשאלה",
// "والعرض") and have no \b, so their words are matched after an optional
// prefix, at the start of a word.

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

/** The score a text needs to count as an offer: two word groups, or one and an amount. */
const MIN_SCORE = 3;
/** A mail older than this is never proposed (the first 90-day read stays silent). */
const MAX_AGE_DAYS = 14;
/** Offer cards a day, in the owner's hourly chain. */
const CARDS_PER_DAY = 3;
/** The most of a mail's body read again for the turn that builds a draft. */
const BODY_CHARS = 12000;
/** The longest note a deal draft from mail carries. */
const NOTES_CHARS = 600;
/** The most tasks a deal draft from mail carries. */
const MAX_TASKS = 3;

export const OFFER_LIMITS = {
  minScore: MIN_SCORE,
  maxAgeDays: MAX_AGE_DAYS,
  cardsPerDay: CARDS_PER_DAY,
  bodyChars: BODY_CHARS,
  notesChars: NOTES_CHARS,
  tasks: MAX_TASKS,
} as const;

/** What one word group, money and a newsletter or bill weigh. */
const WORD_POINTS = 2;
const AMOUNT_POINTS = 1;
const NOISE_POINTS = 5;

// Letters only (no digits): what may not stand right before or after a word.
const L = '\\p{L}';
/**
 * English words, whole words, any case.
 * en(['loans?']) matches "a Loan until June" and "loans"; rejects "reloaned" and "loanword".
 * Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3C!%5B%24%7BL%7D%5D)(%3F%3A%24%7Bwords.join('%7C')%7D)(%3F!%5B%24%7BL%7D%5D)&flags=iu&testString=a%20Loan%20until%20June%0Aloans%0Areloaned%0Aloanword
 */
const en = (words: string[]): RegExp => new RegExp(`(?<![${L}])(?:${words.join('|')})(?![${L}])`, 'iu');
/**
 * Hebrew stems at the start of a word, after up to three glued prefix letters (ו ה ב ל מ ש כ).
 * he(['השאלה']) matches "בהשאלה לעונה" and "והשאלה"; rejects "שאלה" and "אהשאלה" (a letter that is no prefix).
 * Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3C!%5B%24%7BL%7D%5D)%5B%D7%95%D7%94%D7%91%D7%9C%D7%9E%D7%A9%D7%9B%5D%7B0%2C3%7D(%3F%3A%24%7Bstems.join('%7C')%7D)&flags=u&testString=%D7%91%D7%94%D7%A9%D7%90%D7%9C%D7%94%20%D7%9C%D7%A2%D7%95%D7%A0%D7%94%0A%D7%95%D7%94%D7%A9%D7%90%D7%9C%D7%94%0A%D7%A9%D7%90%D7%9C%D7%94%0A%D7%90%D7%94%D7%A9%D7%90%D7%9C%D7%94
 */
const he = (stems: string[]): RegExp => new RegExp(`(?<![${L}])[והבלמשכ]{0,3}(?:${stems.join('|')})`, 'u');
/**
 * Arabic stems at the start of a word, after و / ف, then ب / ل / ك, then the article.
 * ar(['عرض']) matches "والعرض" and "بعرض"; rejects "معرض" (an exhibition: م is no prefix).
 * Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3C!%5B%24%7BL%7D%5D)(%3F%3A%5B%D9%88%D9%81%5D)%3F(%3F%3A%5B%D8%A8%D9%84%D9%83%5D)%3F(%3F%3A%D8%A7%D9%84)%3F(%3F%3A%24%7Bstems.join('%7C')%7D)&flags=u&testString=%D9%88%D8%A7%D9%84%D8%B9%D8%B1%D8%B6%0A%D8%A8%D8%B9%D8%B1%D8%B6%0A%D9%85%D8%B9%D8%B1%D8%B6
 */
const ar = (stems: string[]): RegExp => new RegExp(`(?<![${L}])(?:[وف])?(?:[بلك])?(?:ال)?(?:${stems.join('|')})`, 'u');

const GROUPS: ReadonlyArray<readonly [OfferHit, RegExp[]]> = [
  ['offer', [
    en(['offers?', 'offering', 'offered', 'proposals?', 'propose', 'bids?', 'make an approach']),
    he(['הצעה', 'הצעת', 'הצעות', 'להציע', 'מציעים', 'מציעה']),
    ar(['عرض', 'عروض', 'اقتراح', 'نقترح', 'نعرض']),
  ]],
  ['loan', [
    en(['loans?', 'loaned', 'on-loan']),
    he(['השאלה', 'השאלת', 'להשאיל', 'מושאל']),
    ar(['إعارة', 'اعارة', 'معار']),
  ]],
  ['transfer', [
    en(['transfers?', 'transferring', 'signing', 'to sign', 'purchase', 'buy him', 'acquire', 'acquisition']),
    he(['העברה', 'העברת', 'רכישה', 'רכישת', 'לרכוש', 'להחתים', 'החתמה', 'החתמת']),
    ar(['انتقال', 'صفقة', 'التعاقد', 'تعاقد', 'شراء', 'ضم']),
  ]],
  ['salary', [
    en(['salary', 'salaries', 'wages?', 'net per (?:month|season|year)', 'gross per (?:month|season|year)']),
    he(['משכורת', 'שכר']),
    ar(['راتب', 'رواتب', 'أجر']),
  ]],
  ['fee', [
    en(['fees?', 'compensation', 'buy-?out', 'release clause', 'sell-on']),
    he(['דמי העברה', 'דמי שחרור', 'תמורה', 'פיצוי', 'סכום העברה']),
    ar(['رسوم', 'تعويض', 'مقابل مالي', 'الشرط الجزائي', 'شرط جزائي']),
  ]],
  ['contract', [
    en(['contracts?', 'pre-?contract', 'agreement', 'years? deal', 'option to (?:buy|extend)']),
    he(['חוזה', 'הסכם', 'אופציה']),
    ar(['عقد', 'العقد', 'اتفاقية']),
  ]],
  ['trial', [
    en(['trials?', 'try-?outs?', 'test period']),
    he(['מבחן', 'מבחנים', 'טרייל', 'תקופת ניסיון']),
    ar(['تجربة', 'معايشة', 'اختبار']),
  ]],
];

// Money: a number and a currency, k / m / thousand / million, or a period of pay.
const NUM = '\\d[\\d.,\\s]*\\d|\\d';
const CURRENCY_WORDS = 'eur|euros?|usd|dollars?|gbp|pounds?|nis|ils|shekels?|chf|ש"ח|ש״ח|שקלים|שקל|יורו|דולר|يورو|دولار|شيكل|جنيه';
const AMOUNT: RegExp[] = [
  // A currency sign before a number: matches "€250,000" and "$ 40"; rejects "€ per month" (no number).
  // Try it: https://regex101.com/?flavor=javascript&regex=%5B%E2%82%AC%24%E2%82%AA%C2%A3%5D%5Cs%3F%5Cd&flags=u&testString=%E2%82%AC250%2C000%0A%24%2040%0A%E2%82%AC%20per%20month
  /[€$₪£]\s?\d/u,
  // A number before a currency: matches "250.000 EUR", "40 000€" and "8,000 ש"ח"; rejects "250 euroleague".
  // Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3A%24%7BNUM%7D)%5C%5Cs%3F(%3F%3A%5B%E2%82%AC%24%E2%82%AA%C2%A3%5D%7C(%3F%3A%24%7BCURRENCY_WORDS%7D)(%3F!%5B%24%7BL%7D%5D))&flags=iu&testString=250.000%20EUR%0A40%20000%E2%82%AC%0A8%2C000%20%D7%A9%0A%3B%20rejects%20
  new RegExp(`(?:${NUM})\\s?(?:[€$₪£]|(?:${CURRENCY_WORDS})(?![${L}]))`, 'iu'),
  // A currency word before a number: matches "EUR 300k" and "יורו 5000"; rejects "euro zone".
  // Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3A%24%7BCURRENCY_WORDS%7D)%5C%5Cs%3F(%3F%3A%24%7BNUM%7D)&flags=iu&testString=EUR%20300k%0A%D7%99%D7%95%D7%A8%D7%95%205000%0Aeuro%20zone
  new RegExp(`(?:${CURRENCY_WORDS})\\s?(?:${NUM})`, 'iu'),
  // Thousands and millions: matches "300k", "1.2m", "2 million" and "50 אלף"; rejects "3 km" and "10 mins".
  // Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3A%24%7BNUM%7D)%5C%5Cs%3F(%3F%3Ak%7Cm%7Cmln%7Cmio%7Cmillion%7Cthousand%7C%D7%90%D7%9C%D7%A3%7C%D7%9E%D7%99%D7%9C%D7%99%D7%95%D7%9F%7C%D8%A3%D9%84%D9%81%7C%D8%A7%D9%84%D9%81%7C%D9%85%D9%84%D9%8A%D9%88%D9%86)(%3F!%5B%24%7BL%7D%5D)&flags=iu&testString=300k%0A1.2m%0A2%20million%0A50%20%D7%90%D7%9C%D7%A3%0A3%20km%0A10%20mins
  new RegExp(`(?:${NUM})\\s?(?:k|m|mln|mio|million|thousand|אלף|מיליון|ألف|الف|مليون)(?![${L}])`, 'iu'),
  // A period of pay in English: matches "8000 per month" and "90,000 a season"; rejects "3 per match".
  // Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3A%24%7BNUM%7D)%5C%5Cs%3F(%3F%3Aper%7Ca%7C%2F)%5C%5Cs%3F(%3F%3Amonth%7Cseason%7Cyear%7Cweek)(%3F!%5B%24%7BL%7D%5D)&flags=iu&testString=8000%20per%20month%0A90%2C000%20a%20season%0A3%20per%20match
  new RegExp(`(?:${NUM})\\s?(?:per|a|/)\\s?(?:month|season|year|week)(?![${L}])`, 'iu'),
  // A period of pay in Hebrew: matches "15000 לחודש" and "200 אלף לעונה" ("אלף לעונה" by the line above); rejects "5 בחוץ".
  // Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3A%24%7BNUM%7D)%5C%5Cs%3F(%3F%3A%D7%9C%7C%D7%91)(%3F%3A%D7%97%D7%95%D7%93%D7%A9%7C%D7%A2%D7%95%D7%A0%D7%94%7C%D7%A9%D7%A0%D7%94)&flags=u&testString=15000%20%D7%9C%D7%97%D7%95%D7%93%D7%A9%0A200%20%D7%90%D7%9C%D7%A3%20%D7%9C%D7%A2%D7%95%D7%A0%D7%94%0A%D7%90%D7%9C%D7%A3%20%D7%9C%D7%A2%D7%95%D7%A0%D7%94%0A5%20%D7%91%D7%97%D7%95%D7%A5
  new RegExp(`(?:${NUM})\\s?(?:ל|ב)(?:חודש|עונה|שנה)`, 'u'),
  // A period of pay in Arabic: matches "9000 شهريا" and "50 ألف للموسم"; rejects "3 أهداف".
  // Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3A%24%7BNUM%7D)%5C%5Cs%3F(%3F%3A%D8%B4%D9%87%D8%B1%D9%8A%7C%D9%81%D9%8A%20%D8%A7%D9%84%D8%B4%D9%87%D8%B1%7C%D8%A8%D8%A7%D9%84%D8%B4%D9%87%D8%B1%7C%D9%84%D9%84%D9%85%D9%88%D8%B3%D9%85%7C%D8%B3%D9%86%D9%88%D9%8A)&flags=u&testString=9000%20%D8%B4%D9%87%D8%B1%D9%8A%D8%A7%0A50%20%D8%A3%D9%84%D9%81%20%D9%84%D9%84%D9%85%D9%88%D8%B3%D9%85%0A3%20%D8%A3%D9%87%D8%AF%D8%A7%D9%81
  new RegExp(`(?:${NUM})\\s?(?:شهري|في الشهر|بالشهر|للموسم|سنوي)`, 'u'),
];

// A newsletter, and a bill: each kind it shows takes NOISE_POINTS off.
const NOISE: RegExp[][] = [
  [en(['unsubscribe', 'view (?:it )?in (?:your )?browser', 'newsletter', 'manage (?:your )?preferences', 'mailing list']), he(['להסרה מרשימת', 'הסרה מרשימת', 'ניוזלטר', 'לביטול המנוי']), ar(['إلغاء الاشتراك', 'النشرة'])],
  [en(['invoices?', 'receipts?', 'order (?:number|confirmation)', 'amount due', 'payment due', 'billing']), he(['חשבונית', 'קבלה מס', 'אישור הזמנה', 'לתשלום עד']), ar(['فاتورة', 'إيصال', 'وصل'])],
];

// Bidi marks Gmail puts around Hebrew and Arabic reply headers.
const MARKS = '[\\s\\u200e\\u200f\\u202a-\\u202e]*';
/** Cut points: where a quoted earlier message starts. */
const QUOTE_HEADERS: RegExp[] = [
  // Gmail and Apple Mail, sometimes over two lines: matches "On Mon, 2 Nov 2026 at 10:00, Tal <t@x.example> wrote:"; rejects "We wrote: on Monday".
  // Try it: https://regex101.com/?flavor=javascript&regex=%5E%5B%20%5Ct%5D*On%5Cb%5B%5E%5Cn%5D%7B0%2C300%7D(%3F%3A%5Cn%5B%5E%5Cn%5D%7B0%2C200%7D)%3F%5Cbwrote%3A%5B%20%5Ct%5D*%24&flags=im&testString=On%20Mon%2C%202%20Nov%202026%20at%2010%3A00%2C%20Tal%20%3Ct%40x.example%3E%20wrote%3A%0AWe%20wrote%3A%20on%20Monday
  /^[ \t]*On\b[^\n]{0,300}(?:\n[^\n]{0,200})?\bwrote:[ \t]*$/im,
  // Gmail in Hebrew: matches "בתאריך יום ב׳, 2 בנוב׳ 2026 ב-10:00 מאת טל <t@x.example>:"; rejects "בתאריך 2/11 נפגשנו".
  // Try it: https://regex101.com/?flavor=javascript&regex=%5E%24%7BMARKS%7D%D7%91%D7%AA%D7%90%D7%A8%D7%99%D7%9A%5C%5Cb%5B%5E%5C%5Cn%5D%7B0%2C300%7D(%3F%3A%5C%5Cn%5B%5E%5C%5Cn%5D%7B0%2C200%7D)%3F%3A%24%7BMARKS%7D%24&flags=mu&testString=%D7%91%D7%AA%D7%90%D7%A8%D7%99%D7%9A%20%D7%99%D7%95%D7%9D%20%D7%91%D7%B3%2C%202%20%D7%91%D7%A0%D7%95%D7%91%D7%B3%202026%20%D7%91-10%3A00%20%D7%9E%D7%90%D7%AA%20%D7%98%D7%9C%20%3Ct%40x.example%3E%3A%0A%D7%91%D7%AA%D7%90%D7%A8%D7%99%D7%9A%202%2F11%20%D7%A0%D7%A4%D7%92%D7%A9%D7%A0%D7%95
  new RegExp(`^${MARKS}בתאריך\\s[^\\n]{0,300}(?:\\n[^\\n]{0,200})?:${MARKS}$`, 'mu'),
  // A Hebrew "… wrote:" line: matches "טל כתב:"; rejects "טל כתב לנו אתמול".
  // Try it: https://regex101.com/?flavor=javascript&regex=%5E%5B%5E%5Cn%5D%7B0%2C200%7D%D7%9B%D7%AA%D7%91(%3F%3A%D7%94)%3F%3A%5B%20%5Ct%5D*%24&flags=mu&testString=%E2%80%A6%20wrote%3A%0A%D7%98%D7%9C%20%D7%9B%D7%AA%D7%91%3A%0A%D7%98%D7%9C%20%D7%9B%D7%AA%D7%91%20%D7%9C%D7%A0%D7%95%20%D7%90%D7%AA%D7%9E%D7%95%D7%9C
  /^[^\n]{0,200}כתב(?:ה)?:[ \t]*$/mu,
  // Gmail in Arabic: matches "في الاثنين، 2 نوفمبر 2026 كتب طل <t@x.example>:"; rejects "في الموسم القادم".
  // Try it: https://regex101.com/?flavor=javascript&regex=%5E%24%7BMARKS%7D%D9%81%D9%8A%5C%5Cs%5B%5E%5C%5Cn%5D%7B0%2C300%7D%D9%83%D8%AA%D8%A8%5B%5E%5C%5Cn%5D%7B0%2C200%7D%3A%24%7BMARKS%7D%24&flags=mu&testString=%D9%81%D9%8A%20%D8%A7%D9%84%D8%A7%D8%AB%D9%86%D9%8A%D9%86%D8%8C%202%20%D9%86%D9%88%D9%81%D9%85%D8%A8%D8%B1%202026%20%D9%83%D8%AA%D8%A8%20%D8%B7%D9%84%20%3Ct%40x.example%3E%3A%0A%D9%81%D9%8A%20%D8%A7%D9%84%D9%85%D9%88%D8%B3%D9%85%20%D8%A7%D9%84%D9%82%D8%A7%D8%AF%D9%85
  new RegExp(`^${MARKS}في\\s[^\\n]{0,300}كتب[^\\n]{0,200}:${MARKS}$`, 'mu'),
  // A forwarded or original message line: matches "-----Original Message-----"; rejects "Original message below".
  // Try it: https://regex101.com/?flavor=javascript&regex=%5E%5B%20%5Ct%5D*-%7B2%2C%7D%5Cs*(%3F%3AOriginal%20Message%7CForwarded%20message%7C%D7%94%D7%95%D7%93%D7%A2%D7%94%20%D7%9E%D7%A7%D7%95%D7%A8%D7%99%D7%AA%7C%D7%94%D7%95%D7%93%D7%A2%D7%94%20%D7%A9%D7%94%D7%95%D7%A2%D7%91%D7%A8%D7%94%7C%D8%A7%D9%84%D8%B1%D8%B3%D8%A7%D9%84%D8%A9%20%D8%A7%D9%84%D8%A3%D8%B5%D9%84%D9%8A%D8%A9)%5Cs*-%7B2%2C%7D&flags=imu&testString=-----Original%20Message-----%0AOriginal%20message%20below
  /^[ \t]*-{2,}\s*(?:Original Message|Forwarded message|הודעה מקורית|הודעה שהועברה|الرسالة الأصلية)\s*-{2,}/imu,
  // Outlook's rule, then From: matches "________________________________\nFrom: Tal"; rejects "____ notes".
  // Try it: https://regex101.com/?flavor=javascript&regex=%5E%5B%20%5Ct%5D*_%7B8%2C%7D%5B%20%5Ct%5D*%5Cn%5B%20%5Ct%5D*(%3F%3AFrom%7C%D7%9E%D7%90%D7%AA%7C%D9%85%D9%86)%3A&flags=imu&testString=________________________________%5CnFrom%3A%20Tal%0A____%20notes
  /^[ \t]*_{8,}[ \t]*\n[ \t]*(?:From|מאת|من):/imu,
  // Outlook's header block: matches "From: Tal\nSent: Monday"; rejects "From: Tal\nHello".
  // Try it: https://regex101.com/?flavor=javascript&regex=%5E%5B%20%5Ct%5D*From%3A%5B%5E%5Cn%5D*%5Cn%5B%20%5Ct%5D*(%3F%3ASent%7CDate)%3A&flags=im&testString=From%3A%20Tal%5CnSent%3A%20Monday%0AFrom%3A%20Tal%5CnHello
  /^[ \t]*From:[^\n]*\n[ \t]*(?:Sent|Date):/im,
];
// A quoted line: matches "> we offer 200k"; rejects "we offer > 200k".
// Try it: https://regex101.com/?flavor=javascript&regex=%5E%5B%20%5Ct%5D*%3E&flags=&testString=%3E%20we%20offer%20200k%0Awe%20offer%20%3E%20200k
const QUOTED_LINE = /^[ \t]*>/;
// Windows and old Mac line ends: matches "\r\n" and "\r"; rejects "\n".
// Try it: https://regex101.com/?flavor=javascript&regex=%5Cr%5Cn%3F&flags=g&testString=%5Cr%5Cn%0A%5Cr%0A%5Cn
const LINE_END = /\r\n?/g;

/**
 * The text without its quoted replies: lines starting with ">" are dropped and
 * everything after the first reply header ("On … wrote:" and its forms) is cut.
 */
export function cutQuoted(text: string): string {
  const t = String(text ?? '').replace(LINE_END, '\n');
  const cut = QUOTE_HEADERS.map((re) => re.exec(t)).reduce((at, m) => (m && m.index < at ? m.index : at), t.length);
  return t.slice(0, cut).split('\n').filter((line) => !QUOTED_LINE.test(line)).join('\n').trim();
}

/** offerSignal(text) → { score, hits }: the groups found (in the order of OfferHit) and their score. */
export function offerSignal(text: string): OfferSignalResult {
  const t = cutQuoted(text);
  if (!t) return { score: 0, hits: [] };
  const words: OfferHit[] = GROUPS.filter(([, res]) => res.some((re) => re.test(t))).map(([g]) => g);
  const amount = AMOUNT.some((re) => re.test(t));
  const noise = NOISE.filter((res) => res.some((re) => re.test(t))).length;
  const score = Math.max(0, words.length * WORD_POINTS + (amount ? AMOUNT_POINTS : 0) - noise * NOISE_POINTS);
  return { score, hits: amount ? [...words, 'amount'] : words };
}

// A number with thousands separators: matches "300,000", "1.200.000" and "300 000"; rejects "12.05.2026" and "1.5".
// Try it: https://regex101.com/?flavor=javascript&regex=%5Cd%7B1%2C3%7D(%3F%3A%5B%2C.'%E2%80%99%20%5D%5Cd%7B3%7D)%2B(%3F!%5Cd)&flags=u&testString=300%2C000%0A1.200.000%0A300%20000%0A12.05.2026%0A1.5
const THOUSANDS = /\d{1,3}(?:[,.'’ ]\d{3})+(?!\d)/u;
// A plain number of three digits or more that is not part of a date or a time: matches "300" and "250000"; rejects "2026-12-05" and "10:30".
// Try it: https://regex101.com/?flavor=javascript&regex=(%3F%3C!%5B%5Cd%2F.%3A-%5D)%5Cd%7B3%2C%7D(%3F!%5B%5Cd%2F%3A-%5D)&flags=gu&testString=300%0A250000%0A2026-12-05%0A10%3A30
const PLAIN = /(?<![\d/.:-])\d{3,}(?![\d/:-])/gu;
const YEAR = /^(?:19|20)\d{2}$/;
/** The word groups that make a bare number next to them read as money. */
const MONEY_GROUPS: ReadonlyArray<OfferHit> = ['offer', 'transfer', 'salary', 'fee'];

/**
 * mentionsAmount(text): does the text name an amount of money? Any money pattern
 * of offerSignal ("€250k", "1.2 million", "300 אלף", "2 mln", "8000 per month"),
 * or a number of three digits or more (not a year, a date or a time) in a text
 * with a word of the offer, transfer, salary or fee groups ("fee 300,000",
 * "salary 8000"). Quoted replies are NOT cut: this guards what is shown or kept
 * (a subject, a task title, a note), so the whole text counts. Used where agency
 * money must stay out of a line (lib/golda-offers.js, lib/golda-calls.js).
 */
export function mentionsAmount(text: string): boolean {
  const t = String(text ?? '');
  if (!t) return false;
  if (AMOUNT.some((re) => re.test(t))) return true;
  const words = GROUPS.filter(([g, res]) => MONEY_GROUPS.includes(g) && res.some((re) => re.test(t))).length > 0;
  if (!words) return false;
  if (THOUSANDS.test(t)) return true;
  return [...t.matchAll(PLAIN)].some((m) => !YEAR.test(m[0]));
}

/** True when a text reaches the offer threshold. */
export const isOfferText = (text: string): boolean => offerSignal(text).score >= OFFER_LIMITS.minScore;
