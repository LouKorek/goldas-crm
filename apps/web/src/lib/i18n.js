// The interface languages, one key. Every interface string goes through t():
// the key is the English text as written in the code, and each other
// language has a dictionary in src/i18n/<code>.js holding the same keys as
// he.js (a test checks every language listed in src/i18n/languages.js). A key
// without an entry falls back to English, so a forgotten string is visible,
// never a crash.
//
// Hebrew (RTL) is the default; the others are picked in the language
// switcher. Switching language reloads the page: module-level labels
// (navigation, column lists) are resolved once at load, and a reload is
// simpler and safer than making every constant reactive.
//
// Documents the server or the browser produces for people outside the app
// (PDFs, agreements, reports, Golda's messages) stay in Hebrew or English:
// srcLang() is the language such a document, or a he/en source, is asked for.
import LANGUAGES from '../i18n/languages.js';
import DYNAMIC from '../i18n/dynamic.js';

export { LANGUAGES };
export const LANGS = LANGUAGES.map((l) => l.code);
const BY_CODE = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));
/** Each language's name in its own language (the switcher shows these). */
export const LANG_NAMES = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.name]));
const DICTS = Object.fromEntries(LANGUAGES.filter((l) => l.dict).map((l) => [l.code, l.dict]));

/**
 * Fetch a language's dictionary (Hebrew is bundled; every other language is
 * its own file, read only by people who use it). The app awaits this before
 * its first render (src/index.jsx), so module-level labels resolve in the
 * right language. A failed fetch leaves the language on its English keys.
 */
export async function loadLanguage(code = lang) {
  const row = BY_CODE[code];
  if (!row || DICTS[code] || !row.load) return;
  try {
    const mod = await row.load();
    DICTS[code] = mod.default || mod;
    if (code === lang) REVERSE = null;
  } catch (e) {
    console.warn('[i18n] dictionary not loaded:', code, e && e.message);
  }
}
const KEY = 'lang';

function initialLang() {
  try {
    const saved = localStorage.getItem(KEY);
    if (LANGS.includes(saved)) return saved;
  } catch {}
  return 'he';
}

let lang = initialLang();

export const getLang = () => lang;
/** A language's direction, from its row in i18n/languages.js. */
export const langDir = (code) => BY_CODE[code]?.dir || 'ltr';
export const dir = () => langDir(lang);
export const isRtl = () => dir() === 'rtl';
/** The language a he/en source (a document, a domain text) is asked for. */
export const srcLang = () => (lang === 'he' ? 'he' : 'en');

/** Apply lang/dir to the document (called once at startup, before render). */
export function applyDocumentLang() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = dir();
  document.documentElement.dataset.lang = lang;
}

/** Persist the choice and reload so every label is re-resolved. */
export function setLang(next) {
  if (!LANGS.includes(next) || next === lang) return;
  try { localStorage.setItem(KEY, next); } catch {}
  lang = next;
  if (typeof window !== 'undefined') window.location.reload();
}

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

/**
 * Translate an interface string. `vars` fills {name} placeholders in both
 * languages, so a message can be built without string concatenation:
 *   t('{n} players found', { n: 3 })
 */
export function t(key, vars) {
  if (key === undefined || key === null) return '';
  const k = String(key);
  let out = k;
  const dict = DICTS[lang];
  if (dict) {
    const hit = dict[k] ?? dict[norm(k)];
    if (hit) {
      // Preserve the leading/trailing whitespace of JSX text fragments so
      // "Upcoming matches (" keeps its spacing against the expression next to it.
      const lead = k.match(/^\s*/)[0], tail = k.match(/\s*$/)[0];
      out = lead + hit + tail;
    }
  }
  const arabicScript = ARABIC_SCRIPT.has(lang);
  if (vars) for (const [name, v] of Object.entries(vars)) out = out.split(`{${name}}`).join(arabicScript ? arIsolate(v) : String(v));
  if (lang === 'ar') out = arCounts(out);
  else if (COUNTED[lang]) out = fixCounts(out, lang);
  return arabicScript ? out.replace(/(\d[\d,.]*%)/g, `${FSI}$1${PDI}`) : out;
}

// Mixed text in an Arabic-script screen (Arabic, Persian). After an Arabic
// letter, Western digits
// count as "Arabic numbers" for the Unicode bidi rules, and a currency sign,
// a plus, a dash or a percent next to them is then pushed to the wrong side
// ("₪40,000" shows as "40,000₪", the score "2-1" as "1-2"). Each filled-in
// value that is not Arabic and not a bare count (a name, an amount, a score,
// a date, a phone) goes in as its own island (first-strong isolate), and so
// does a percentage, so it reads exactly as it does on the Hebrew screen.
const FSI = '\u2068', PDI = '\u2069';
const ARABIC_SCRIPT = new Set(['ar', 'fa']);
/** One value as its own bidi island, in every language (for texts built outside t()). */
export const isolate = (v) => (v === undefined || v === null || v === '' ? '' : `${FSI}${v}${PDI}`);
const arIsolate = (v) => {
  const s = String(v);
  if (!s || /^\d+$/.test(s) || /[؀-ۿ]/.test(s)) return s;
  return `${FSI}${s}${PDI}`;
};

// Arabic counted nouns: 3-10 take the plural ("5 أيام"), 11 and up the
// singular ("12 يومًا"), 1 and 2 their own words ("يوم واحد", "يومين"). The
// dictionary writes every count in the plural; this picks the right form once
// the number is in. A range ("1–2 أسابيع") keeps the plural.
const AR_NOUNS = {
  'أيام': ['يوم واحد', 'يومين', 'يومًا'],
  'أسابيع': ['أسبوع واحد', 'أسبوعين', 'أسبوعًا'],
  'أشهر': ['شهر واحد', 'شهرين', 'شهرًا'],
  'سنوات': ['سنة واحدة', 'سنتين', 'سنة'],
  'ساعات': ['ساعة واحدة', 'ساعتين', 'ساعة'],
  'دقائق': ['دقيقة واحدة', 'دقيقتين', 'دقيقة'],
};
const AR_COUNT_RX = new RegExp(`(^|[^\\d–\\-])(\\d+) (${Object.keys(AR_NOUNS).join('|')})(?![\\u0600-\\u06FF])`, 'g');
export const arCounts = (s) => s.replace(AR_COUNT_RX, (all, pre, num, noun) => {
  const n = Number(num);
  const [one, two, many] = AR_NOUNS[noun];
  if (n === 1) return `${pre}${one}`;
  if (n === 2) return `${pre}${two}`;
  const r = n % 100;
  return r >= 3 && r <= 10 ? all : `${pre}${num} ${many}`;
});

// Counted nouns in the languages whose nouns change with the number in
// front of them (1 день, 2 дня, 5 дней, 21 день, 22 дня; 21 dni in Polish).
// Each row is one noun: its forms for the Intl.PluralRules categories one,
// few and the rest (many / other), i.e. the forms for 1, 2 and 5. The
// dictionary writes the form for 5 after the number ("через {n} дней", "{n}
// игроков"), and t() gives each number the form it takes; a range or a
// fraction ("2–4 недели", "1,5 дня") is left as written. A fourth word is the
// text the dictionary writes where a phrase needs another case: Russian
// ['неделю', 'недели', 'недель', 'неделю'] turns "через {n} неделю" into
// "через 1 неделю", "через 2 недели", "через 5 недель".
// A new language adds its rows under its code; it needs no other change.
const COUNT_ROWS = {
  ru: [
    ['день', 'дня', 'дней'], ['неделя', 'недели', 'недель'], ['неделю', 'недели', 'недель', 'неделю'],
    ['месяц', 'месяца', 'месяцев'], ['год', 'года', 'лет'], ['час', 'часа', 'часов'],
    ['минута', 'минуты', 'минут'], ['минуту', 'минуты', 'минут', 'минуту'], ['секунда', 'секунды', 'секунд'],
    ['секунду', 'секунды', 'секунд', 'секунду'], ['игрок', 'игрока', 'игроков'], ['матч', 'матча', 'матчей'],
    ['игра', 'игры', 'игр'], ['тренировка', 'тренировки', 'тренировок'], ['раз', 'раза', 'раз'],
    ['платёж', 'платежа', 'платежей'], ['сделка', 'сделки', 'сделок'], ['сообщение', 'сообщения', 'сообщений'],
    ['письмо', 'письма', 'писем'], ['контакт', 'контакта', 'контактов'], ['файл', 'файла', 'файлов'],
    ['уведомление', 'уведомления', 'уведомлений'], ['кандидат', 'кандидата', 'кандидатов'], ['строка', 'строки', 'строк'],
    ['строку', 'строки', 'строк', 'строку'], ['шаг', 'шага', 'шагов'], ['вызов', 'вызова', 'вызовов'],
    ['запуск', 'запуска', 'запусков'], ['задача', 'задачи', 'задач'], ['токен', 'токена', 'токенов'],
    ['диалог', 'диалога', 'диалогов'], ['гол', 'гола', 'голов'], ['ассист', 'ассиста', 'ассистов'],
    ['вопрос', 'вопроса', 'вопросов'], ['кредит', 'кредита', 'кредитов'], ['способ', 'способа', 'способов'],
    ['вариант', 'варианта', 'вариантов'], ['адрес', 'адреса', 'адресов'], ['домен', 'домена', 'доменов'],
    ['ролик', 'ролика', 'роликов'], ['представитель', 'представителя', 'представителей'], ['клуб', 'клуба', 'клубов'],
    ['встреча', 'встречи', 'встреч'], ['подопечный игрок', 'подопечных игрока', 'подопечных игроков'],
    ['открытый запрос', 'открытых запроса', 'открытых запросов'], ['новый', 'новых', 'новых'],
  ],
  uk: [
    ['день', 'дні', 'днів'], ['тиждень', 'тижні', 'тижнів'], ['місяць', 'місяці', 'місяців'],
    ['рік', 'роки', 'років'], ['година', 'години', 'годин'], ['годину', 'години', 'годин', 'годину'],
    ['хвилина', 'хвилини', 'хвилин'], ['хвилину', 'хвилини', 'хвилин', 'хвилину'], ['секунда', 'секунди', 'секунд'],
    ['секунду', 'секунди', 'секунд', 'секунду'], ['гравець', 'гравці', 'гравців'], ['матч', 'матчі', 'матчів'],
    ['гра', 'гри', 'ігор'], ['тренування', 'тренування', 'тренувань'], ['раз', 'рази', 'разів'],
    ['платіж', 'платежі', 'платежів'], ['угода', 'угоди', 'угод'], ['повідомлення', 'повідомлення', 'повідомлень'],
    ['лист', 'листи', 'листів'], ['контакт', 'контакти', 'контактів'], ['файл', 'файли', 'файлів'],
    ['сповіщення', 'сповіщення', 'сповіщень'], ['кандидат', 'кандидати', 'кандидатів'], ['рядок', 'рядки', 'рядків'],
    ['крок', 'кроки', 'кроків'], ['виклик', 'виклики', 'викликів'], ['запуск', 'запуски', 'запусків'],
    ['завдання', 'завдання', 'завдань'], ['токен', 'токени', 'токенів'], ['діалог', 'діалоги', 'діалогів'],
    ['гол', 'голи', 'голів'], ['асист', 'асисти', 'асистів'], ['запитання', 'запитання', 'запитань'],
    ['кредит', 'кредити', 'кредитів'], ['спосіб', 'способи', 'способів'], ['варіант', 'варіанти', 'варіантів'],
    ['адреса', 'адреси', 'адрес'], ['домен', 'домени', 'доменів'], ['ролик', 'ролики', 'роликів'],
    ['представник', 'представники', 'представників'], ['клуб', 'клуби', 'клубів'],
    ['зустріч', 'зустрічі', 'зустрічей'], ['підопічний гравець', 'підопічні гравці', 'підопічних гравців'],
    ['відкритий запит', 'відкриті запити', 'відкритих запитів'], ['новий', 'нові', 'нових'],
  ],
  pl: [
    ['dzień', 'dni', 'dni'], ['tydzień', 'tygodnie', 'tygodni'], ['miesiąc', 'miesiące', 'miesięcy'],
    ['rok', 'lata', 'lat'], ['godzina', 'godziny', 'godzin'], ['godzinę', 'godziny', 'godzin', 'godzinę'],
    ['minuta', 'minuty', 'minut'], ['minutę', 'minuty', 'minut', 'minutę'], ['sekunda', 'sekundy', 'sekund'],
    ['sekundę', 'sekundy', 'sekund', 'sekundę'], ['zawodnik', 'zawodników', 'zawodników'], ['mecz', 'mecze', 'meczów'],
    ['trening', 'treningi', 'treningów'], ['raz', 'razy', 'razy'], ['płatność', 'płatności', 'płatności'],
    ['transakcja', 'transakcje', 'transakcji'], ['wiadomość', 'wiadomości', 'wiadomości'], ['e-mail', 'e-maile', 'e-maili'],
    ['kontakt', 'kontakty', 'kontaktów'], ['plik', 'pliki', 'plików'], ['alert', 'alerty', 'alertów'],
    ['kandydat', 'kandydatów', 'kandydatów'], ['wiersz', 'wiersze', 'wierszy'], ['krok', 'kroki', 'kroków'],
    ['wywołanie', 'wywołania', 'wywołań'], ['uruchomienie', 'uruchomienia', 'uruchomień'], ['zadanie', 'zadania', 'zadań'],
    ['token', 'tokeny', 'tokenów'], ['rozmowa', 'rozmowy', 'rozmów'], ['gol', 'gole', 'goli'],
    ['asysta', 'asysty', 'asyst'], ['pytanie', 'pytania', 'pytań'], ['kredyt', 'kredyty', 'kredytów'],
    ['sposób', 'sposoby', 'sposobów'], ['wariant', 'warianty', 'wariantów'], ['adres', 'adresy', 'adresów'],
    ['domena', 'domeny', 'domen'], ['film', 'filmy', 'filmów'], ['klub', 'kluby', 'klubów'],
    ['spotkanie', 'spotkania', 'spotkań'], ['reprezentowany zawodnik', 'reprezentowanych zawodników', 'reprezentowanych zawodników'],
    ['otwarte zapytanie', 'otwarte zapytania', 'otwartych zapytań'], ['nowy', 'nowe', 'nowych'],
  ],
  cs: [
    ['den', 'dny', 'dní'], ['den', 'dny', 'dnů'], ['týden', 'týdny', 'týdnů'], ['měsíc', 'měsíce', 'měsíců'],
    ['rok', 'roky', 'let'], ['hodina', 'hodiny', 'hodin'], ['hodinu', 'hodiny', 'hodin', 'hodinu'],
    ['minuta', 'minuty', 'minut'], ['minutu', 'minuty', 'minut', 'minutu'], ['sekunda', 'sekundy', 'sekund'],
    ['hráč', 'hráči', 'hráčů'], ['zápas', 'zápasy', 'zápasů'], ['hra', 'hry', 'her'], ['trénink', 'tréninky', 'tréninků'],
    ['platba', 'platby', 'plateb'], ['obchod', 'obchody', 'obchodů'], ['zpráva', 'zprávy', 'zpráv'],
    ['e-mail', 'e-maily', 'e-mailů'], ['kontakt', 'kontakty', 'kontaktů'], ['soubor', 'soubory', 'souborů'],
    ['kandidát', 'kandidáti', 'kandidátů'], ['řádek', 'řádky', 'řádků'], ['krok', 'kroky', 'kroků'],
    ['gól', 'góly', 'gólů'], ['asistence', 'asistence', 'asistencí'], ['video', 'videa', 'videí'],
    ['otázka', 'otázky', 'otázek'], ['klub', 'kluby', 'klubů'],
  ],
  hr: [
    ['dan', 'dana', 'dana'], ['tjedan', 'tjedna', 'tjedana'], ['mjesec', 'mjeseca', 'mjeseci'],
    ['godina', 'godine', 'godina'], ['godinu', 'godine', 'godina', 'godinu'], ['sat', 'sata', 'sati'],
    ['minuta', 'minute', 'minuta'], ['minutu', 'minute', 'minuta', 'minutu'], ['sekunda', 'sekunde', 'sekundi'],
    ['igrač', 'igrača', 'igrača'], ['utakmica', 'utakmice', 'utakmica'], ['utakmicu', 'utakmice', 'utakmica', 'utakmicu'],
    ['igra', 'igre', 'igara'], ['trening', 'treninga', 'treninga'], ['uplata', 'uplate', 'uplata'],
    ['transakcija', 'transakcije', 'transakcija'], ['poruka', 'poruke', 'poruka'], ['kontakt', 'kontakta', 'kontakata'],
    ['datoteka', 'datoteke', 'datoteka'], ['obavijest', 'obavijesti', 'obavijesti'], ['kandidat', 'kandidata', 'kandidata'],
    ['redak', 'retka', 'redaka'], ['korak', 'koraka', 'koraka'], ['gol', 'gola', 'golova'],
    ['asistencija', 'asistencije', 'asistencija'], ['pitanje', 'pitanja', 'pitanja'], ['klub', 'kluba', 'klubova'],
  ],
  // Serbian in Cyrillic; the same rows in Latin script are added below.
  sr: [
    ['дан', 'дана', 'дана'], ['недеља', 'недеље', 'недеља'], ['недељу', 'недеље', 'недеља', 'недељу'],
    ['месец', 'месеца', 'месеци'], ['година', 'године', 'година'], ['годину', 'године', 'година', 'годину'],
    ['сат', 'сата', 'сати'], ['минут', 'минута', 'минута'], ['секунда', 'секунде', 'секунди'],
    ['секунду', 'секунде', 'секунди', 'секунду'], ['играч', 'играча', 'играча'], ['утакмица', 'утакмице', 'утакмица'],
    ['утакмицу', 'утакмице', 'утакмица', 'утакмицу'], ['игра', 'игре', 'игара'], ['тренинг', 'тренинга', 'тренинга'],
    ['уплата', 'уплате', 'уплата'], ['трансакција', 'трансакције', 'трансакција'], ['порука', 'поруке', 'порука'],
    ['контакт', 'контакта', 'контаката'], ['датотека', 'датотеке', 'датотека'], ['обавештење', 'обавештења', 'обавештења'],
    ['кандидат', 'кандидата', 'кандидата'], ['ред', 'реда', 'редова'], ['корак', 'корака', 'корака'],
    ['гол', 'гола', 'голова'], ['асистенција', 'асистенције', 'асистенција'], ['питање', 'питања', 'питања'],
    ['клуб', 'клуба', 'клубова'],
  ],
};
// Serbian Cyrillic to Serbian Latin, letter for letter.
const SR_LATIN = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'đ', е: 'e', ж: 'ž', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'ć', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'č', џ: 'dž', ш: 'š' };
COUNT_ROWS.sr = COUNT_ROWS.sr.concat(COUNT_ROWS.sr.map((row) => row.map((w) => [...w].map((c) => SR_LATIN[c] ?? c).join(''))));

// Languages with one form for 1 and one for every other number (Intl:
// one / other). Each row here is [singular, plural]: the dictionary writes the
// plural after a number ("{n} réunions") and 1 gets the singular ("1 réunion").
// A third word is the text the dictionary writes when it is neither: "done"
// is "terminé", and it counts tasks, so 1 terminée, 5 terminées. French puts 0
// with 1 ("0 réunion"), as French does; Portuguese 0 takes the plural (pluralIndex).
// A noun that is the same in both (mois, gol, Spieler, uur) needs no row.
const twoForms = (rows) => rows.map(([one, other, written]) => [one, other, other, written]);
// Romanian: 1 takes the singular, 0, 2–19 and 101–119 the plural ("19 zile"),
// 20 and up "de" and the plural ("20 de zile", "120 de zile"). The dictionary
// writes the plain plural.
const roForms = (rows) => rows.map(([one, other, written]) => [one, other, `de ${other}`, written ?? other]);
Object.assign(COUNT_ROWS, {
  fr: twoForms([
    ['jour', 'jours'], ['dernier jour', 'derniers jours'], ['semaine', 'semaines'], ['heure', 'heures'],
    ['minute', 'minutes'], ['seconde', 'secondes'], ['an', 'ans'], ['façon', 'façons'], ['match', 'matchs'],
    ['but', 'buts'], ['passe décisive', 'passes décisives'], ['ligne', 'lignes'], ['première ligne', 'premières lignes'],
    ['transaction', 'transactions'], ['transaction clôturée', 'transactions clôturées'], ['paiement', 'paiements'],
    ['message', 'messages'], ['message envoyé', 'messages envoyés'], ['adresse', 'adresses'], ['domaine', 'domaines'],
    ['appel', 'appels'], ['question', 'questions'], ['exécution', 'exécutions'], ['dernière exécution', 'dernières exécutions'],
    ['entraînement', 'entraînements'], ['vidéo', 'vidéos'], ['crédit', 'crédits'], ['conversation', 'conversations'],
    ['jeton', 'jetons'], ['fichier', 'fichiers'], ['contact', 'contacts'], ['joueur', 'joueurs'],
    ['joueur représenté', 'joueurs représentés'], ['réunion', 'réunions'], ['besoin', 'besoins'],
    ['besoin ouvert', 'besoins ouverts'], ['club', 'clubs'], ['candidat', 'candidats'], ['ouverte', 'ouvertes'],
    ['terminée', 'terminées', 'terminé'], ['suivi', 'suivis'], ['nouveau', 'nouveaux'],
  ]),
  es: twoForms([
    ['día', 'días'], ['semana', 'semanas'], ['hora', 'horas'], ['minuto', 'minutos'], ['segundo', 'segundos'],
    ['mes', 'meses'], ['año', 'años'], ['forma', 'formas'], ['vez', 'veces'], ['partido', 'partidos'], ['gol', 'goles'],
    ['asistencia', 'asistencias'], ['línea', 'líneas'], ['operación', 'operaciones'], ['operación cerrada', 'operaciones cerradas'],
    ['pago', 'pagos'], ['mensaje', 'mensajes'], ['correo enviado', 'correos enviados'], ['dirección', 'direcciones'],
    ['dominio', 'dominios'], ['llamada', 'llamadas'], ['pregunta', 'preguntas'], ['ejecución', 'ejecuciones'],
    ['entrenamiento', 'entrenamientos'], ['vídeo', 'vídeos'], ['crédito', 'créditos'], ['conversación', 'conversaciones'],
    ['token', 'tokens'], ['archivo', 'archivos'], ['jugador', 'jugadores'], ['jugador representado', 'jugadores representados'],
    ['reunión', 'reuniones'], ['necesidad', 'necesidades'], ['necesidad abierta', 'necesidades abiertas'], ['club', 'clubes'],
    ['candidato', 'candidatos'], ['abierta', 'abiertas'], ['hecha', 'hechas', 'hecho'], ['nuevo', 'nuevos'],
  ]),
  pt: twoForms([
    ['dia', 'dias'], ['semana', 'semanas'], ['hora', 'horas'], ['minuto', 'minutos'], ['segundo', 'segundos'],
    ['mês', 'meses'], ['ano', 'anos'], ['forma', 'formas'], ['vez', 'vezes'], ['jogo', 'jogos'], ['gol', 'gols'],
    ['assistência', 'assistências'], ['linha', 'linhas'], ['negociação', 'negociações'], ['negociação fechada', 'negociações fechadas'],
    ['pagamento', 'pagamentos'], ['mensagem', 'mensagens'], ['e-mail enviado', 'e-mails enviados'], ['endereço', 'endereços'],
    ['domínio', 'domínios'], ['chamada', 'chamadas'], ['pergunta', 'perguntas'], ['execução', 'execuções'],
    ['treino', 'treinos'], ['vídeo', 'vídeos'], ['crédito', 'créditos'], ['conversa', 'conversas'], ['token', 'tokens'],
    ['arquivo', 'arquivos'], ['jogador', 'jogadores'], ['jogador representado', 'jogadores representados'],
    ['reunião', 'reuniões'], ['demanda', 'demandas'], ['demanda aberta', 'demandas abertas'], ['clube', 'clubes'],
    ['candidato', 'candidatos'], ['aberta', 'abertas'], ['concluída', 'concluídas', 'concluído'],
    ['acompanhado', 'acompanhados'], ['novo', 'novos'], ['parada', 'paradas'],
  ]),
  it: twoForms([
    ['giorno', 'giorni'], ['settimana', 'settimane'], ['ora', 'ore'], ['minuto', 'minuti'], ['secondo', 'secondi'],
    ['mese', 'mesi'], ['anno', 'anni'], ['modo', 'modi'], ['volta', 'volte'], ['partita', 'partite'], ['riga', 'righe'],
    ['trattativa', 'trattative'], ['trattativa chiusa', 'trattative chiuse'], ['pagamento', 'pagamenti'],
    ['messaggio', 'messaggi'], ['e-mail inviata', 'e-mail inviate'], ['indirizzo', 'indirizzi'], ['dominio', 'domini'],
    ['chiamata', 'chiamate'], ['domanda', 'domande'], ['esecuzione', 'esecuzioni'], ['allenamento', 'allenamenti'],
    ['credito', 'crediti'], ['conversazione', 'conversazioni'], ['giocatore', 'giocatori'],
    ['giocatore assistito', 'giocatori assistiti'], ['riunione', 'riunioni'], ['richiesta', 'richieste'],
    ['richiesta aperta', 'richieste aperte'], ['candidato', 'candidati'], ['aperta', 'aperte'], ['fatta', 'fatte', 'fatto'],
    ['monitorato', 'monitorati'], ['nuovo', 'nuovi'], ['ferma', 'ferme'],
  ]),
  de: twoForms([
    ['Tag', 'Tage'], ['Tag', 'Tagen'], ['Woche', 'Wochen'], ['Stunde', 'Stunden'], ['Minute', 'Minuten'],
    ['Sekunde', 'Sekunden'], ['Monat', 'Monate'], ['Monat', 'Monaten'], ['Jahr', 'Jahre'], ['Jahr', 'Jahren'],
    ['Schreibweise', 'Schreibweisen'], ['Kandidat', 'Kandidaten'], ['Spiel', 'Spiele'], ['Tor', 'Tore'],
    ['Vorlage', 'Vorlagen'], ['Zeile', 'Zeilen'], ['Zahlung', 'Zahlungen'], ['Kontaktadresse', 'Kontaktadressen'],
    ['Vereinsdomain', 'Vereinsdomains'], ['Aufruf', 'Aufrufe'], ['Frage', 'Fragen'], ['Durchlauf', 'Durchläufe'],
    ['Spielervideo', 'Spielervideos'], ['Credit', 'Credits'], ['Gespräch', 'Gespräche'], ['Token', 'Tokens'],
    ['Nachricht', 'Nachrichten'], ['Training', 'Trainings'], ['Termin', 'Termine'], ['Deal', 'Deals'],
    ['Verein', 'Vereine'], ['Datei', 'Dateien'], ['vertretener Spieler', 'vertretene Spieler'],
    ['Anfrage', 'Anfragen'], ['offene Anfrage', 'offene Anfragen'], ['wartet zu lange', 'warten zu lange'],
  ]),
  nl: twoForms([
    ['dag', 'dagen'], ['week', 'weken'], ['minuut', 'minuten'], ['seconde', 'seconden'], ['maand', 'maanden'],
    ['manier', 'manieren'], ['kandidaat', 'kandidaten'], ['wedstrijd', 'wedstrijden'], ['doelpunt', 'doelpunten'],
    ['assist', 'assists'], ['regel', 'regels'], ['contactadres', 'contactadressen'], ['clubdomein', 'clubdomeinen'],
    ['aanroep', 'aanroepen'], ['vraag', 'vragen'], ['ronde', 'rondes'], ['spelersvideo', "spelersvideo's"],
    ['gesprek', 'gesprekken'], ['token', 'tokens'], ['bericht', 'berichten'], ['training', 'trainingen'],
    ['afspraak', 'afspraken'], ['deal', 'deals'], ['club', 'clubs'], ['speler', 'spelers'],
    ['vertegenwoordigde speler', 'vertegenwoordigde spelers'], ['aanvraag', 'aanvragen'], ['open aanvraag', 'open aanvragen'],
    ['wacht te lang', 'wachten te lang'],
  ]),
  ro: roForms([
    ['zi', 'zile'], ['săptămână', 'săptămâni'], ['oră', 'ore'], ['minut', 'minute'], ['secundă', 'secunde'],
    ['lună', 'luni'], ['an', 'ani'], ['fel', 'feluri'], ['dată', 'ori'], ['meci', 'meciuri'], ['gol', 'goluri'],
    ['pasă decisivă', 'pase decisive'], ['rând', 'rânduri'], ['tranzacție', 'tranzacții'], ['adresă', 'adrese'],
    ['domeniu', 'domenii'], ['întrebare', 'întrebări'], ['rulare', 'rulări'], ['antrenament', 'antrenamente'],
    ['videoclip', 'videoclipuri'], ['credit', 'credite'], ['conversație', 'conversații'], ['token', 'tokeni'],
    ['mesaj', 'mesaje'], ['jucător', 'jucători'], ['jucător reprezentat', 'jucători reprezentați'],
    ['întâlnire', 'întâlniri'], ['cerere', 'cereri'], ['cerere deschisă', 'cereri deschise'], ['club', 'cluburi'],
    ['candidat', 'candidați'], ['deschisă', 'deschise'], ['finalizată', 'finalizate', 'finalizat'],
    ['monitorizat', 'monitorizați'], ['nou', 'noi'],
  ]),
  // Greek: the form of the case the dictionary writes (nominative or
  // accusative: σε 1 ημέρα; genitive: καθυστέρηση 1 ημέρας). Where a masculine
  // noun's nominative and accusative differ, the one its strings need: a count
  // in a list or label (1 αγώνας, 1 υποψήφιος), a length of time (1 μήνα).
  el: twoForms([
    ['ημέρα', 'ημέρες'], ['ημέρας', 'ημερών'], ['εβδομάδα', 'εβδομάδες'], ['ώρα', 'ώρες'], ['ώρας', 'ωρών'],
    ['λεπτό', 'λεπτά'], ['δευτερόλεπτο', 'δευτερόλεπτα'], ['μήνα', 'μήνες'], ['χρόνος', 'χρόνια'], ['έτος', 'έτη'],
    ['έτους', 'ετών'], ['τρόπο', 'τρόπους'], ['υποψήφιος', 'υποψήφιοι'], ['υποψήφιος σημειώθηκε ως προβληθείς', 'υποψήφιοι σημειώθηκαν ως προβληθέντες'],
    ['φορά', 'φορές'], ['αγώνας', 'αγώνες'], ['γραμμή', 'γραμμές'], ['πληρωμή', 'πληρωμές'], ['διεύθυνση', 'διευθύνσεις'],
    ['τομέας', 'τομείς'], ['κλήση', 'κλήσεις'], ['ερώτηση', 'ερωτήσεις'], ['εκτέλεση', 'εκτελέσεις'],
    ['εκτέλεσης', 'εκτελέσεων'], ['συνομιλία', 'συνομιλίες'], ['μήνυμα', 'μηνύματα'], ['token', 'tokens'],
    ['συμφωνία', 'συμφωνίες'], ['παίκτης', 'παίκτες'], ['εκπροσωπούμενος παίκτης', 'εκπροσωπούμενοι παίκτες'],
    ['προπόνηση', 'προπονήσεις'], ['συνάντηση', 'συναντήσεις'], ['ανοιχτό αίτημα', 'ανοιχτά αιτήματα'],
    ['σύλλογος', 'σύλλογοι'], ['ανοιχτή', 'ανοιχτές'], ['ολοκληρώθηκε', 'ολοκληρώθηκαν', 'ολοκληρώθηκε'],
    ['νέος', 'νέοι'], ['περιμένει πολύ', 'περιμένουν πολύ'],
  ]),
  // Hindi: only the nouns that change (दिन, मैच, खिलाड़ी, संदेश do not). The
  // dictionary writes them in the direct case (1 महीना, 1 घंटा बाकी); an
  // oblique plural before a postposition gives the oblique singular (1 दिन में).
  hi: twoForms([
    ['महीना', 'महीने'], ['महीने', 'महीनों'], ['घंटा', 'घंटे'], ['घंटे', 'घंटों'], ['दिन', 'दिनों'],
    ['पंक्ति', 'पंक्तियाँ'], ['प्रश्न', 'प्रश्नों'], ['संपर्क पता', 'संपर्क पते'], ['फ़ाइल', 'फ़ाइलें'], ['ज़रूरत', 'ज़रूरतें'], ['खुली ज़रूरत', 'खुली ज़रूरतें'],
    ['भेजा गया संदेश', 'भेजे गए संदेश'], ['उम्मीदवार देखा गया', 'उम्मीदवार देखे गए'], ['नया', 'नए'],
    ['प्रतिनिधित्व वाला खिलाड़ी', 'प्रतिनिधित्व वाले खिलाड़ी'],
  ]),
  // Hebrew: 1 takes the singular ("בעוד 1 יום"), every other number the
  // plural the dictionary writes ("בעוד 2 ימים", "בעוד 14 ימים").
  he: twoForms([
    ['יום', 'ימים'], ['שבוע', 'שבועות'], ['חודש', 'חודשים'], ['שנה', 'שנים'], ['שעה', 'שעות'], ['דקה', 'דקות'],
  ]),
  // Amharic: a number may take the singular or the plural, and the dictionary
  // writes the plural; 1 (and 0) take the singular.
  am: twoForms([
    ['ቀን', 'ቀናት'], ['ሰዓት', 'ሰዓታት'], ['ሳምንት', 'ሳምንታት'], ['ወር', 'ወራት'], ['ዓመት', 'ዓመታት'], ['ደቂቃ', 'ደቂቃዎች'],
    ['መንገድ', 'መንገዶች'], ['ንቁ ማንቂያ', 'ንቁ ማንቂያዎች'], ['እጩ', 'እጩዎች'], ['ጨዋታ', 'ጨዋታዎች'], ['ግብ', 'ግቦች'],
    ['አሲስት', 'አሲስቶች'], ['መስመር', 'መስመሮች'], ['ስምምነት', 'ስምምነቶች'], ['የተዘጋ ስምምነት', 'የተዘጉ ስምምነቶች'],
    ['ክፍያ', 'ክፍያዎች'], ['ግንኙነት', 'ግንኙነቶች'], ['እርምጃ', 'እርምጃዎች'], ['መልእክት', 'መልእክቶች'], ['መልዕክት', 'መልዕክቶች'],
    ['የተላከ መልእክት', 'የተላኩ መልእክቶች'], ['የግንኙነት አድራሻ', 'የግንኙነት አድራሻዎች'], ['የክለብ ዶሜይን', 'የክለብ ዶሜይኖች'], ['ጥሪ', 'ጥሪዎች'], ['ጥያቄ', 'ጥያቄዎች'],
    ['ዙር', 'ዙሮች'], ['የተጫዋች ቪዲዮ', 'የተጫዋች ቪዲዮዎች'], ['ሥራ', 'ሥራዎች'], ['ውይይት', 'ውይይቶች'], ['ቶከን', 'ቶከኖች'],
    ['ፋይል', 'ፋይሎች'], ['ልምምድ', 'ልምምዶች'], ['ስብሰባ', 'ስብሰባዎች'], ['ተጫዋች', 'ተጫዋቾች'],
    ['የምንወክለው ተጫዋች', 'የምንወክላቸው ተጫዋቾች'], ['ፍላጎት', 'ፍላጎቶች'], ['ክፍት ፍላጎት', 'ክፍት ፍላጎቶች'], ['ክለብ', 'ክለቦች'],
  ]),
});

// code → { the word the dictionary writes: [form for one, few, the rest] }
const COUNTED = Object.fromEntries(Object.entries(COUNT_ROWS).map(([code, rows]) => [code,
  Object.fromEntries(rows.map(([one, few, rest, written]) => [written ?? rest, [one, few, rest]]))]));
const PLURAL_RULES = {};
const COUNT_RX = {};
/** Which of a noun's three forms ([one, few, the rest]) the number n takes in a language. */
// Intl puts 0 with 1 in Portuguese, but a count of zero takes the plural
// there ("0 dias", "0 jogadores").
const ZERO_TAKES_PLURAL = new Set(['pt']);
export const pluralIndex = (code, n) => {
  const a = Math.abs(Number(n));
  if (a === 0 && ZERO_TAKES_PLURAL.has(code)) return 2;
  PLURAL_RULES[code] ??= new Intl.PluralRules(code);
  const c = PLURAL_RULES[code].select(a);
  return c === 'one' ? 0 : c === 'few' ? 1 : 2;
};
/**
 * Give each counted noun of a text the form its number asks for, in the
 * language `code` (by default the interface language): "5 дней" stays,
 * "21 дней" becomes "21 день", "22 дней" "22 дня". Texts in a language
 * without rows come back unchanged.
 */
export function fixCounts(s, code = lang) {
  const nouns = COUNTED[code];
  if (!nouns || s === undefined || s === null) return s;
  COUNT_RX[code] ??= new RegExp(`(^|[^\\d.,–\\-/])(\\d+)([ \\u00a0])(${Object.keys(nouns).sort((a, b) => b.length - a.length).map(escRx).join('|')})(?![\\p{L}\\p{M}\\-])`, 'gu');
  return String(s).replace(COUNT_RX[code], (all, pre, num, gap, word) => `${pre}${num}${gap}${nouns[word][pluralIndex(code, num)]}`);
}

/** A unit shown under its number ("210" over "days"): the form that number takes in the interface language. */
export const unitFor = (n, key) => {
  const w = t(key);
  if (lang !== 'ar') {
    const counted = COUNTED[lang]?.[w];
    return counted ? counted[pluralIndex(lang, n)] : w;
  }
  const forms = AR_NOUNS[w];
  if (!forms) return w;
  const a = Math.abs(Number(n)), r = a % 100;
  if (a === 1) return forms[0].split(' ')[0];
  if (a === 2) return forms[1];
  return r >= 3 && r <= 10 ? w : forms[2];
};

/**
 * The comma between the items of a list of interface words: "، " in Arabic and Persian,
 * the ideographic comma "、" (no space after it) in Chinese and Japanese,
 * ", " everywhere else (Korean included).
 */
const LIST_SEP = { ar: '، ', fa: '، ', zh: '、', ja: '、' };
export const listSep = (code = lang) => LIST_SEP[code] ?? ', ';

/** Translate a stored value (status, role, position…) for display only. */
export const tv = (value) => (value === undefined || value === null || value === '' ? '' : t(String(value)));

/**
 * A { he, en } label of the shared domain (stages, age groups, alert texts…)
 * in the interface language: Hebrew from the label itself, Arabic from the
 * label's own `ar` when it has one, else from the dictionary by its English.
 */
export const tl = (o) => {
  if (o === undefined || o === null) return '';
  if (typeof o !== 'object') return tx(String(o));
  if (o[lang] !== undefined && o[lang] !== null) return o[lang];
  return tx(o.en ?? '');
};

// The keys of i18n/dynamic.js as patterns, the most specific (the most fixed
// text) first, so "Contract ends in {n} days" wins over "{n} days".
let PATTERNS = null;
const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function patterns() {
  if (PATTERNS) return PATTERNS;
  PATTERNS = DYNAMIC.map((k) => {
    const names = [];
    const src = k.split(/(\{\w+\})/).map((part) => {
      const m = /^\{(\w+)\}$/.exec(part);
      if (!m) return escRx(part);
      names.push(m[1]);
      // A count is digits only, so "{payment} {n} days late" cannot take the
      // payer's name into {n}; any other part is the shortest text that fits.
      return m[1] === 'n' || m[1] === 'age' ? '(\\d+)' : '(.+?)';
    }).join('');
    return { k, names, rx: new RegExp(`^${src}$`), weight: k.replace(/\{\w+\}/g, '').length };
  }).sort((a, b) => b.weight - a.weight);
  return PATTERNS;
}

/**
 * Translate an English text the domain built with numbers and names in it
 * ("Contract at Hapoel ends in 12 days"): a dictionary hit first, then the
 * shapes of i18n/dynamic.js, whose filled-in parts are translated the same way.
 */
export function tx(s, depth = 0) {
  if (s === undefined || s === null) return '';
  const str = String(s);
  const dict = DICTS[lang];
  if (!dict) return str;
  const hit = dict[str] ?? dict[norm(str)];
  if (hit) return hit;
  if (depth > 2) return str;
  for (const p of patterns()) {
    const m = p.rx.exec(str);
    if (!m) continue;
    return t(p.k, Object.fromEntries(p.names.map((n, i) => [n, tx(m[i + 1], depth + 1)])));
  }
  return str;
}

/**
 * A text for a document from the Arabic screen: reports and exports are drawn
 * in Hebrew or English (their fonts have no Arabic), so an Arabic interface
 * string goes back to its English key. Other languages pass through.
 */
let REVERSE = null;
export const docText = (s) => {
  if (srcLang() === lang || typeof s !== 'string' || !DICTS[lang]) return s;
  REVERSE ??= Object.fromEntries(Object.entries(DICTS[lang]).map(([k, v]) => [v, k]));
  return REVERSE[s] ?? REVERSE[s.trim()] ?? s;
};

/** Israeli formats: 12/10/26, ₪ / €; Arabic keeps Western digits and a 24-hour clock. */
/**
 * The Intl locale of the interface language, always with Western digits
 * (nu-latn), the Gregorian calendar (ca-gregory: Persian would otherwise get
 * the Persian calendar) and a 24-hour clock (hc-h23: Hindi and Amharic would
 * otherwise get AM/PM), so every language shows the same dates and hours.
 */
export const LOCALE_EXT = '-u-ca-gregory-hc-h23-nu-latn';
export const locale = () => `${BY_CODE[lang]?.locale || 'en-GB'}${LOCALE_EXT}`;

/**
 * Some formats (Arabic) put right-to-left marks between the parts of a date
 * ("02\u200f/12\u200f/26"), which turn the date around next to Latin text. The app shows
 * dates and numbers as one left-to-right run in every language, so the marks
 * are taken out.
 */
export const plainMarks = (s) => String(s).replace(/[\u200e\u200f\u061c]/g, '');

export const fmtNumber = (n) => (n === null || n === undefined || n === '' ? '' : plainMarks(Number(n).toLocaleString(locale())));

export const fmtLongDate = (d, opts = { weekday: 'long', day: 'numeric', month: 'long' }) => {
  const dt = d instanceof Date ? d : new Date(d);
  return isNaN(dt) ? String(d || '') : plainMarks(dt.toLocaleDateString(locale(), opts));
};

/** "October 2026" for a YYYY-MM month key, in the interface language. */
export const fmtMonth = (month, opts = { month: 'long', year: 'numeric' }) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  if (!m) return String(month ?? '');
  return plainMarks(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15)).toLocaleDateString(locale(), { ...opts, timeZone: 'UTC' }));
};

export const fmtDateTime = (d) => {
  const dt = d instanceof Date ? d : new Date(d);
  return isNaN(dt) ? '' : plainMarks(dt.toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }));
};

/** Relative label for a day offset: today / tomorrow / in N days / N days ago. */
export const relDays = (days) => {
  if (days === null || days === undefined) return '';
  if (days === 0) return t('Today');
  if (days === 1) return t('Tomorrow');
  if (days === -1) return t('Yesterday');
  if (days > 0) return t('in {n} days', { n: days });
  return t('{n} days ago', { n: -days });
};
