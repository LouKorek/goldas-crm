// Counted nouns in the languages whose nouns change with the number in front
// of them (ru uk pl cs sr hr; 1 against the rest in fr es pt it de nl el hi am;
// ro with "de" from 20), and the list separator of each language.
// The dictionary writes a noun after a number in its form for 5; lib/i18n.js
// gives each number its own form (COUNT_ROWS). Run: npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';

const i18n = await import('../../lib/i18n.js');

const NUMBERS = [1, 2, 5, 21, 22, 25, 111];
// Which of a noun's three forms (for 1, for 2, for 5) each number above takes.
const PATTERN = {
  ru: [0, 1, 2, 0, 1, 2, 2],
  uk: [0, 1, 2, 0, 1, 2, 2],
  pl: [0, 1, 2, 2, 1, 2, 2], // 21 dni, 22 dni, 21 lat, 22 lata
  cs: [0, 1, 2, 2, 2, 2, 2], // 21 dní, 22 dní
  sr: [0, 1, 2, 0, 1, 2, 2],
  hr: [0, 1, 2, 0, 1, 2, 2],
};
// Per language: the noun as the dictionary writes it, then its forms for 1, 2 and 5.
// Days, weeks, months, years, hours, minutes, players, matches.
const NOUNS = {
  ru: [
    ['дней', 'день', 'дня', 'дней'], ['недель', 'неделя', 'недели', 'недель'],
    ['месяцев', 'месяц', 'месяца', 'месяцев'], ['лет', 'год', 'года', 'лет'],
    ['часов', 'час', 'часа', 'часов'], ['минут', 'минута', 'минуты', 'минут'],
    ['игроков', 'игрок', 'игрока', 'игроков'], ['матчей', 'матч', 'матча', 'матчей'],
  ],
  uk: [
    ['днів', 'день', 'дні', 'днів'], ['тижнів', 'тиждень', 'тижні', 'тижнів'],
    ['місяців', 'місяць', 'місяці', 'місяців'], ['років', 'рік', 'роки', 'років'],
    ['годин', 'година', 'години', 'годин'], ['хвилин', 'хвилина', 'хвилини', 'хвилин'],
    ['гравців', 'гравець', 'гравці', 'гравців'], ['матчів', 'матч', 'матчі', 'матчів'],
  ],
  pl: [
    ['dni', 'dzień', 'dni', 'dni'], ['tygodni', 'tydzień', 'tygodnie', 'tygodni'],
    ['miesięcy', 'miesiąc', 'miesiące', 'miesięcy'], ['lat', 'rok', 'lata', 'lat'],
    ['godzin', 'godzina', 'godziny', 'godzin'], ['minut', 'minuta', 'minuty', 'minut'],
    ['zawodników', 'zawodnik', 'zawodników', 'zawodników'], ['meczów', 'mecz', 'mecze', 'meczów'],
  ],
  cs: [
    ['dní', 'den', 'dny', 'dní'], ['týdnů', 'týden', 'týdny', 'týdnů'],
    ['měsíců', 'měsíc', 'měsíce', 'měsíců'], ['let', 'rok', 'roky', 'let'],
    ['hodin', 'hodina', 'hodiny', 'hodin'], ['minut', 'minuta', 'minuty', 'minut'],
    ['hráčů', 'hráč', 'hráči', 'hráčů'], ['zápasů', 'zápas', 'zápasy', 'zápasů'],
  ],
  sr: [
    ['дана', 'дан', 'дана', 'дана'], ['недеља', 'недеља', 'недеље', 'недеља'],
    ['месеци', 'месец', 'месеца', 'месеци'], ['година', 'година', 'године', 'година'],
    ['сати', 'сат', 'сата', 'сати'], ['минута', 'минут', 'минута', 'минута'],
    ['играча', 'играч', 'играча', 'играча'], ['утакмица', 'утакмица', 'утакмице', 'утакмица'],
    // Serbian in Latin script works the same way.
    ['meseci', 'mesec', 'meseca', 'meseci'], ['nedelja', 'nedelja', 'nedelje', 'nedelja'],
  ],
  hr: [
    ['dana', 'dan', 'dana', 'dana'], ['tjedana', 'tjedan', 'tjedna', 'tjedana'],
    ['mjeseci', 'mjesec', 'mjeseca', 'mjeseci'], ['godina', 'godina', 'godine', 'godina'],
    ['sati', 'sat', 'sata', 'sati'], ['minuta', 'minuta', 'minute', 'minuta'],
    ['igrača', 'igrač', 'igrača', 'igrača'], ['utakmica', 'utakmica', 'utakmice', 'utakmica'],
  ],
};

for (const [code, nouns] of Object.entries(NOUNS)) {
  test(`${code}: a counted noun takes the form its number asks for`, () => {
    for (const [written, ...forms] of nouns) {
      NUMBERS.forEach((n, i) => {
        const want = forms[PATTERN[code][i]];
        assert.equal(i18n.fixCounts(`— ${n} ${written} —`, code), `— ${n} ${want} —`, `${code}: ${n} ${written}`);
        assert.equal(i18n.fixCounts(`${n} ${written}`, code), `${n} ${want}`, `${code}: ${n} ${written} (no-break space)`);
      });
    }
  });
}

test('the plural category index follows Intl.PluralRules', () => {
  for (const [code, pattern] of Object.entries(PATTERN)) {
    assert.deepEqual(NUMBERS.map((n) => i18n.pluralIndex(code, n)), pattern, code);
  }
});

test('a range, a fraction, a longer word or an unknown language is left as written', () => {
  assert.equal(i18n.fixCounts('2–4 недель', 'ru'), '2–4 недель');
  assert.equal(i18n.fixCounts('1,5 дней', 'ru'), '1,5 дней');
  assert.equal(i18n.fixCounts('3 днейка', 'ru'), '3 днейка');
  assert.equal(i18n.fixCounts('21 days', 'en'), '21 days');
  assert.equal(i18n.fixCounts('21 dni', 'xx'), '21 dni');
  // A case form the dictionary writes on purpose (accusative) keeps its own row.
  assert.equal(i18n.fixCounts('через 21 неделю', 'ru'), 'через 21 неделю');
  assert.equal(i18n.fixCounts('через 2 неделю', 'ru'), 'через 2 недели');
  assert.equal(i18n.fixCounts('через 5 неделю', 'ru'), 'через 5 недель');
  // Two-word rows.
  assert.equal(i18n.fixCounts('22 подопечных игроков', 'ru'), '22 подопечных игрока');
  assert.equal(i18n.fixCounts('1 reprezentowanych zawodników', 'pl'), '1 reprezentowany zawodnik');
});

for (const [code, sample] of [
  ['ru', ['через 21 день', 'через 22 дня', 'через 111 дней', 'Контракт заканчивается через 1 день', '21 год']],
  ['uk', ['через 21 день', 'через 22 дні', 'через 111 днів', 'Контракт закінчується через 1 день', '21 рік']],
  ['pl', ['za 21 dni', 'za 22 dni', 'za 111 dni', 'Kontrakt kończy się za 1 dzień', '21 lat']],
]) {
  test(`${code}: t(), tx() and unitFor() give each number its form`, async () => {
    await i18n.loadLanguage(code);
    i18n.setLang(code);
    assert.equal(i18n.getLang(), code);
    assert.equal(i18n.dir(), 'ltr');
    assert.equal(i18n.t('in {n} days', { n: 21 }), sample[0]);
    assert.equal(i18n.t('in {n} days', { n: 22 }), sample[1]);
    assert.equal(i18n.t('in {n} days', { n: 111 }), sample[2]);
    assert.equal(i18n.tx('Contract ends in 1 days'), sample[3]);
    assert.equal(`21 ${i18n.unitFor(21, 'yrs')}`, sample[4]);
  });
}

// Languages with a singular for 1 and a plural for every other number. Per
// language: the noun as the dictionary writes it, its form for 1, its form for
// the rest (2, 5, 21).
const TWO_FORMS = {
  fr: [['jours', 'jour', 'jours'], ['réunions', 'réunion', 'réunions'], ['passes décisives', 'passe décisive', 'passes décisives'], ['terminé', 'terminée', 'terminées']],
  es: [['días', 'día', 'días'], ['veces', 'vez', 'veces'], ['operaciones cerradas', 'operación cerrada', 'operaciones cerradas'], ['meses', 'mes', 'meses']],
  pt: [['dias', 'dia', 'dias'], ['reuniões', 'reunião', 'reuniões'], ['e-mails enviados', 'e-mail enviado', 'e-mails enviados'], ['meses', 'mês', 'meses']],
  it: [['giorni', 'giorno', 'giorni'], ['volte', 'volta', 'volte'], ['richieste aperte', 'richiesta aperta', 'richieste aperte'], ['partite', 'partita', 'partite']],
  de: [['Tage', 'Tag', 'Tage'], ['Tagen', 'Tag', 'Tagen'], ['Monaten', 'Monat', 'Monaten'], ['offene Anfragen', 'offene Anfrage', 'offene Anfragen'], ['Nachrichten', 'Nachricht', 'Nachrichten']],
  nl: [['dagen', 'dag', 'dagen'], ['maanden', 'maand', 'maanden'], ['wedstrijden', 'wedstrijd', 'wedstrijden'], ["spelersvideo's", 'spelersvideo', "spelersvideo's"]],
  el: [['ημέρες', 'ημέρα', 'ημέρες'], ['ημερών', 'ημέρας', 'ημερών'], ['αγώνες', 'αγώνας', 'αγώνες'], ['εκπροσωπούμενοι παίκτες', 'εκπροσωπούμενος παίκτης', 'εκπροσωπούμενοι παίκτες']],
  hi: [['महीने', 'महीना', 'महीने'], ['दिनों', 'दिन', 'दिनों'], ['पंक्तियाँ', 'पंक्ति', 'पंक्तियाँ'], ['नए', 'नया', 'नए']],
  am: [['ቀናት', 'ቀን', 'ቀናት'], ['ስምምነቶች', 'ስምምነት', 'ስምምነቶች'], ['ክፍያዎች', 'ክፍያ', 'ክፍያዎች'], ['የተላኩ መልእክቶች', 'የተላከ መልእክት', 'የተላኩ መልእክቶች']],
};
for (const [code, nouns] of Object.entries(TWO_FORMS)) {
  test(`${code}: 1 takes the singular, 2, 5 and 21 the plural`, () => {
    for (const [written, one, other] of nouns) {
      for (const n of [1, 2, 5, 21]) {
        const want = n === 1 ? one : other;
        assert.equal(i18n.fixCounts(`— ${n} ${written} —`, code), `— ${n} ${want} —`, `${code}: ${n} ${written}`);
        assert.equal(i18n.fixCounts(`${n} ${written}`, code), `${n} ${want}`, `${code}: ${n} ${written} (no-break space)`);
      }
    }
  });
}

test('zero: French and Hindi take the singular (Intl), Portuguese the plural', () => {
  assert.equal(i18n.fixCounts('0 réunions', 'fr'), '0 réunion');
  assert.equal(i18n.fixCounts('0 dias', 'pt'), '0 dias');
  assert.equal(i18n.fixCounts('0 días', 'es'), '0 días');
  assert.equal(i18n.fixCounts('0 Tage', 'de'), '0 Tage');
});

test('ro: 1 singular, 2–19 and 101–119 the plural, 20 and up "de" and the plural', () => {
  const want = { 1: ['zi', 'meci', 'pasă decisivă'], 2: ['zile', 'meciuri', 'pase decisive'], 19: ['zile', 'meciuri', 'pase decisive'], 20: ['de zile', 'de meciuri', 'de pase decisive'], 101: ['zile', 'meciuri', 'pase decisive'], 120: ['de zile', 'de meciuri', 'de pase decisive'] };
  for (const [n, forms] of Object.entries(want)) {
    ['zile', 'meciuri', 'pase decisive'].forEach((written, i) => {
      assert.equal(i18n.fixCounts(`${n} ${written}`, 'ro'), `${n} ${forms[i]}`, `ro: ${n} ${written}`);
    });
  }
  // A text that already says "de" is left alone.
  assert.equal(i18n.fixCounts('90 de zile', 'ro'), '90 de zile');
  assert.equal(i18n.fixCounts('în 20 de zile', 'ro'), 'în 20 de zile');
});

for (const [code, key, vars, want] of [
  ['fr', 'in {n} days', { n: 1 }, 'dans 1 jour'],
  ['es', 'in {n} days', { n: 1 }, 'en 1 día'],
  ['pt', 'in {n} days', { n: 1 }, 'em 1 dia'],
  ['it', 'in {n} days', { n: 1 }, 'tra 1 giorno'],
  ['de', 'in {n} days', { n: 1 }, 'in 1 Tag'],
  ['nl', 'in {n} days', { n: 1 }, 'over 1 dag'],
  ['ro', 'in {n} days', { n: 1 }, 'în 1 zi'],
  ['ro', 'in {n} days', { n: 20 }, 'în 20 de zile'],
  ['el', 'in {n} days', { n: 1 }, 'σε 1 ημέρα'],
  ['hi', 'One line per row, up to {n} lines.', { n: 1 }, 'हर बात के लिए एक पंक्ति, अधिकतम 1 पंक्ति।'],
  ['am', '{n} payments', { n: 1 }, '1 ክፍያ'],
]) {
  test(`${code}: t('${key}') with n=${vars.n}`, async () => {
    await i18n.loadLanguage(code);
    i18n.setLang(code);
    assert.equal(i18n.t(key, vars), want);
  });
}

test('a label built as "<n> <word>" reads right with and without a number', async () => {
  await i18n.loadLanguage('fr');
  i18n.setLang('fr');
  assert.equal(i18n.t('meetings'), 'réunions');
  assert.equal(i18n.fixCounts(`1 ${i18n.t('meetings')}`), '1 réunion');
  assert.equal(i18n.fixCounts(`3 ${i18n.t('meetings')}`), '3 réunions');
  assert.equal(i18n.unitFor(1, 'days'), 'jour');
  assert.equal(i18n.unitFor(210, 'days'), 'jours');
  await i18n.loadLanguage('ro');
  i18n.setLang('ro');
  assert.equal(i18n.t('days'), 'zile');
  assert.equal(i18n.unitFor(1, 'days'), 'zi');
  assert.equal(i18n.unitFor(210, 'days'), 'zile'); // 210: 10 left over, so no "de"
  assert.equal(i18n.unitFor(220, 'days'), 'de zile');
  assert.equal(`25 ${i18n.unitFor(25, 'yrs')}`, '25 de ani');
});

test('tr, hu, fa: the dictionary writes the singular after a number', async () => {
  for (const [code, key] of [['tr', 'candidates across all markets'], ['hu', 'candidates across all markets'], ['fa', 'candidates across all markets']]) {
    await i18n.loadLanguage(code);
    i18n.setLang(code);
    assert.equal(i18n.fixCounts(`5 ${i18n.t(key)}`), `5 ${i18n.t(key)}`);
  }
  await i18n.loadLanguage('tr');
  i18n.setLang('tr');
  assert.equal(i18n.t('candidates across all markets'), 'aday, tüm pazarlarda');
});

test('the list separator is native to each language', () => {
  assert.equal(i18n.listSep('zh'), '、');
  assert.equal(i18n.listSep('ja'), '、');
  assert.equal(i18n.listSep('ko'), ', ');
  assert.equal(i18n.listSep('ar'), '، ');
  assert.equal(i18n.listSep('ru'), ', ');
  assert.equal(['a', 'b', 'c'].join(i18n.listSep('ja')), 'a、b、c');
});

test('he: 1 takes the singular ("בעוד 1 יום"), 2 and up the plural', async () => {
  await i18n.loadLanguage('he');
  i18n.setLang('he');
  assert.equal(i18n.t('in {n} days', { n: 1 }), 'בעוד 1 יום');
  assert.equal(i18n.t('in {n} days', { n: 2 }), 'בעוד 2 ימים');
  assert.equal(i18n.t('in {n} days', { n: 14 }), 'בעוד 14 ימים');
  assert.equal(i18n.t('Opens in {n} days', { n: 1 }), 'נפתח בעוד 1 יום');
  assert.equal(i18n.t('Open: closes in {n} days', { n: 1 }), 'פתוח: נסגר בעוד 1 יום');
  assert.equal(i18n.t('Window closes in {n} days ({date})', { n: 1, date: '10/02/27' }), 'החלון נסגר בעוד 1 יום (10/02/27)');
  assert.equal(i18n.t('{n} days', { n: 1 }), '1 יום');
  assert.equal(i18n.fixCounts('לפני 1 שבועות, 3 חודשים', 'he'), 'לפני 1 שבוע, 3 חודשים');
});
