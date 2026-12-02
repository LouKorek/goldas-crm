// Counted nouns in the languages whose nouns change with the number in front
// of them (ru uk pl cs sr hr), and the list separator of each language.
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

test('the list separator is native to each language', () => {
  assert.equal(i18n.listSep('zh'), '、');
  assert.equal(i18n.listSep('ja'), '、');
  assert.equal(i18n.listSep('ko'), ', ');
  assert.equal(i18n.listSep('ar'), '، ');
  assert.equal(i18n.listSep('ru'), ', ');
  assert.equal(['a', 'b', 'c'].join(i18n.listSep('ja')), 'a、b、c');
});
