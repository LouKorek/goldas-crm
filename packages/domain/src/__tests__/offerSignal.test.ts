// Offers from mail (wave 4, package A): the word and money tables in Hebrew,
// English and Arabic, quoted replies cut, and a newsletter and a bill kept
// below the threshold. Every mail here is invented.
import { describe, expect, it } from 'vitest';
import { offerSignal, cutQuoted, isOfferText, mentionsAmount, OFFER_LIMITS } from '../engines/offerSignal.js';

const { minScore } = OFFER_LIMITS;
// The scores the rule gives (plan 4): a word group alone, two groups, one group and an amount.
const ONE_GROUP = 2;
const TWO_GROUPS = 4;
const GROUP_AND_AMOUNT = 3;
// The limits of plan 3.3, as the contract writes them.
const CONTRACT_MIN_SCORE = 3;
const CONTRACT_MAX_AGE_DAYS = 14;
const CONTRACT_CARDS_PER_DAY = 3;
const CONTRACT_BODY_CHARS = 12000;
const CONTRACT_NOTES_CHARS = 600;
const CONTRACT_TASKS = 3;
const above = (text: string) => offerSignal(text).score >= minScore;

describe('offerSignal: offers in three languages', () => {
  const OFFERS: ReadonlyArray<readonly [string, string, string[]]> = [
    ['en: offer and loan', 'Dear agent, FC Imaginary would like to make an offer for Amir Fiktivi: a one-year loan with an option to buy.', ['offer', 'loan', 'contract']],
    ['en: fee with an amount', 'Our proposal for Dana Invented: transfer fee €250k, payable in two parts.', ['offer', 'transfer', 'fee', 'amount']],
    ['en: salary per month', 'We can pay a salary of 8,000 per month net for two seasons.', ['salary', 'amount']],
    ['he: offer, contract, salary', 'שלום לו, אנחנו מעוניינים להציע לאסף חוזה לשנתיים עם משכורת של 15,000 ש"ח לחודש.', ['offer', 'salary', 'contract', 'amount']],
    ['he: loan with a prefix', 'רצינו לבדוק את האפשרות של נועם בהשאלה לעונה הבאה, שכר 200 אלף לעונה.', ['loan', 'salary', 'amount']],
    ['ar: offer and loan', 'مرحبا، نود تقديم عرض لضم اللاعب على سبيل الإعارة لموسم واحد.', ['offer', 'loan', 'transfer']],
    ['ar: salary with an amount', 'الراتب 9000 يورو شهريا مع عقد لمدة سنتين.', ['salary', 'contract', 'amount']],
  ];
  it.each(OFFERS.map((row) => [...row]))('reaches the threshold: %s', (_what, text, hits) => {
    const r = offerSignal(text as string);
    expect(r.hits).toEqual(hits);
    expect(r.score).toBeGreaterThanOrEqual(minScore);
    expect(isOfferText(text as string)).toBe(true);
  });

  it('one group alone or an amount alone stays below', () => {
    expect(offerSignal('We would like Noam for a trial next week.')).toEqual({ score: ONE_GROUP, hits: ['trial'] });
    expect(offerSignal('שלום, מבקשים להביא את נועם למבחן בשבוע הבא')).toEqual({ score: ONE_GROUP, hits: ['trial'] });
    expect(offerSignal('The tickets were €40 each.')).toEqual({ score: 1, hits: ['amount'] });
    expect(above('See you on Thursday at the game, Lou.')).toBe(false);
  });

  it('two groups, or one group and an amount, are exactly the threshold rule', () => {
    expect(offerSignal('A loan for the season, with a trial week first.').score).toBe(TWO_GROUPS);
    expect(offerSignal('A loan for 300k.').score).toBe(GROUP_AND_AMOUNT);
  });

  it('words are whole words: no offer inside another word', () => {
    expect(offerSignal('The loanword and the offertory were discussed.').hits).toEqual([]);
    expect(offerSignal('ביקרנו בתערוכה במעֶרֶץ').hits).toEqual([]);
    expect(offerSignal('زرنا معرض الكتاب').hits).toEqual([]);
    expect(offerSignal('He ran 3 km in 10 mins.').hits).toEqual([]);
  });
});

describe('offerSignal: what is not an offer', () => {
  it('a transfer newsletter stays below the threshold', () => {
    const text = 'Transfer news this week: an invented striker signs a 3-year contract for a €2m fee.\nUnsubscribe | View in browser';
    const r = offerSignal(text);
    expect(r.hits).toEqual(['transfer', 'fee', 'contract', 'amount']);
    expect(r.score).toBeLessThan(minScore);
  });
  it('an invoice for an agent fee stays below the threshold', () => {
    const r = offerSignal('Invoice #4411 for services: agent fee €500, amount due by 30/11.');
    expect(r.score).toBeLessThan(minScore);
  });
  it('a Hebrew bill stays below the threshold', () => {
    expect(above('מצורפת חשבונית על דמי ההעברה, 1,200 ש"ח, לתשלום עד סוף החודש')).toBe(false);
  });
  it('an empty text scores nothing', () => {
    expect(offerSignal('')).toEqual({ score: 0, hits: [] });
  });
});

describe('quoted replies are cut first', () => {
  it('an old offer quoted under "On … wrote:" is not found again', () => {
    const text = 'Thanks Lou, we will talk on Sunday.\n\nOn Mon, 2 Nov 2026 at 10:00, Tal Invented <tal@fc-imaginary.example> wrote:\n> We offer a loan with a salary of 8000 per month';
    expect(offerSignal(text)).toEqual({ score: 0, hits: [] });
    expect(cutQuoted(text)).toBe('Thanks Lou, we will talk on Sunday.');
  });
  it('the header over two lines, as Gmail wraps it', () => {
    const text = 'Noted.\nOn Mon, 2 Nov 2026 at 10:00, Tal Invented\n<tal@fc-imaginary.example> wrote:\nOur offer: 300k transfer fee';
    expect(cutQuoted(text)).toBe('Noted.');
  });
  it('lines starting with ">" are dropped even without a header', () => {
    expect(offerSignal('Thanks for the call.\n> Our offer: 300k transfer fee').score).toBe(0);
  });
  it('the Hebrew and Arabic Gmail headers', () => {
    const he = 'תודה, נדבר.\n‫בתאריך יום ב׳, 2 בנוב׳ 2026 ב-10:00 מאת טל <tal@fc-imaginary.example>:‬\nהצעה: השאלה ו-300 אלף';
    expect(cutQuoted(he)).toBe('תודה, נדבר.');
    const ar = 'شكرا.\nفي الاثنين، 2 نوفمبر 2026 كتب طل <tal@fc-imaginary.example>:\nعرض إعارة';
    expect(cutQuoted(ar)).toBe('شكرا.');
  });
  it('an Outlook original message', () => {
    const text = 'See below.\n-----Original Message-----\nFrom: Tal\nWe offer a loan';
    expect(cutQuoted(text)).toBe('See below.');
    expect(cutQuoted('Ok.\nFrom: Tal Invented\nSent: Monday\nWe offer a loan')).toBe('Ok.');
  });
  it('a new offer above the quote is still found', () => {
    const text = 'New offer: a loan for 300k.\n\nOn Mon, 2 Nov 2026 at 10:00, Tal <tal@fc-imaginary.example> wrote:\n> hello';
    expect(above(text)).toBe(true);
  });
});

describe('mentionsAmount: money in a subject, a task title or a note', () => {
  // The forms the review found slipping past the old currency-only check.
  it.each([
    ['millions in words', 'Offer for Amir Fiktivi: 1.2 million'],
    ['a fee with a bare number', 'Proposal - fee 300,000'],
    ['Hebrew thousands', 'הצעה לנועם: 300 אלף'],
    ['mln', 'Transfer offer 2 mln'],
    ['a salary with a bare number', 'salary 8000 net'],
    ['a currency', 'Offer €250k'],
    ['Arabic', 'عرض 50 ألف للموسم'],
  ])('finds it: %s', (_what, text) => {
    expect(mentionsAmount(text)).toBe(true);
  });
  it.each([
    ['no number', 'Offer for Amir Fiktivi'],
    ['a season', 'Loan offer for the 2026/27 season'],
    ['a year next to an offer word', 'Transfer window 2026'],
    ['a date in a task', 'Answer FC Imaginary by 2026-12-05'],
    ['a number without a money word', 'Call Tal about the 300 tickets'],
    ['empty', ''],
  ])('leaves it: %s', (_what, text) => {
    expect(mentionsAmount(text)).toBe(false);
  });
});

describe('the limits are the contract', () => {
  it('OFFER_LIMITS', () => {
    expect({ ...OFFER_LIMITS }).toEqual({
      minScore: CONTRACT_MIN_SCORE, maxAgeDays: CONTRACT_MAX_AGE_DAYS, cardsPerDay: CONTRACT_CARDS_PER_DAY,
      bodyChars: CONTRACT_BODY_CHARS, notesChars: CONTRACT_NOTES_CHARS, tasks: CONTRACT_TASKS,
    });
  });
});
