// The languages Golda's pictures and documents are made in, and their fixed
// words. Lou chose 25: Hebrew, English, Arabic, Russian, Ukrainian, French,
// Spanish, Portuguese, German, Italian, Dutch, Romanian, Turkish, Greek,
// Amharic, Polish, Czech, Serbian, Croatian, Hungarian, Persian, Hindi,
// Chinese, Japanese and Korean. She answers a writer in any language; what she
// MAKES (a week board, a table, an Instagram post and its caption, the CV, the
// monthly report) comes in one of these, and in English for any other.
//
// Only interface words live here: labels, day and month names, the words of a
// result ("Won 2-1 vs …"), a caption's fixed phrases and its hashtags. Nothing
// here is a fact about anyone. Day and month names come from Intl (the ICU
// data Node carries), always with Western digits and the Gregorian calendar;
// Hebrew and English keep their hand-written forms.
//
// Choices worth knowing:
//   pt   Brazilian Portuguese ("gol", "contratação").
//   sr   Latin script (sr-Latn-RS), as the web interface writes Serbian;
//        what people write is recognised in Latin and in Cyrillic.
//        Croatian, its neighbour, is its own entry.
//   zh   Simplified Chinese.
//   ar, fa  right to left, like Hebrew; Western digits.
//   Languages whose nouns change by case (ru, uk, pl, cs, sr, hr, el, am)
//        never put the opponent after a preposition, which would need a case
//        ending we cannot form for any club name: "Победа 2-1, соперник: X".

const LANGS = ['he', 'en', 'ar', 'ru', 'uk', 'fr', 'es', 'pt', 'de', 'it', 'nl', 'ro', 'tr', 'el', 'am', 'pl', 'cs', 'sr', 'hr', 'hu', 'fa', 'hi', 'zh', 'ja', 'ko'];
const RTL = new Set(['he', 'ar', 'fa']);
const NAMES = {
  he: 'Hebrew', en: 'English', ar: 'Arabic', ru: 'Russian', uk: 'Ukrainian', fr: 'French', es: 'Spanish', pt: 'Portuguese (Brazil)', de: 'German',
  it: 'Italian', nl: 'Dutch', ro: 'Romanian', tr: 'Turkish', el: 'Greek', am: 'Amharic', pl: 'Polish', cs: 'Czech', sr: 'Serbian (Latin script)',
  hr: 'Croatian', hu: 'Hungarian', fa: 'Persian', hi: 'Hindi', zh: 'Chinese (Simplified)', ja: 'Japanese', ko: 'Korean',
};
// The locale Intl formats a language's dates in: Western digits, Gregorian calendar.
const LOCALE = { pt: 'pt-BR', sr: 'sr-Latn-RS', zh: 'zh-CN' };
const localeOf = (lang) => `${LOCALE[lang] || lang}-u-nu-latn-ca-gregory`;

/** A language code we make things in; anything else → `fallback` ('en' unless said). */
const langOf = (l, fallback = 'en') => {
  const s = String(l || '').trim().toLowerCase().slice(0, 2);
  return LANGS.includes(s) ? s : fallback;
};
const isRtl = (lang) => RTL.has(lang);

// ── words that agree with a number ───────────────────────────────────────────

const _plural = {};
/** forms { one, few, many, other, two, zero } with {n}; the right one for n in the language. */
function plural(lang, n, forms) {
  if (typeof forms === 'string') return forms.replace('{n}', n);
  const rules = _plural[lang] || (_plural[lang] = new Intl.PluralRules(localeOf(lang)));
  const cat = rules.select(n);
  return String(forms[cat] ?? forms.other ?? forms.one).replace('{n}', n);
}
const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v[k] ?? ''));

// ── dates through Intl ───────────────────────────────────────────────────────

const _fmt = {};
function fmt(lang, opts) {
  const key = `${lang}|${JSON.stringify(opts)}`;
  return _fmt[key] || (_fmt[key] = new Intl.DateTimeFormat(localeOf(lang), { timeZone: 'UTC', ...opts }));
}
// Intl puts narrow and thin spaces and direction marks in its output; our fonts
// draw a plain space, and our own layout gives the direction. Ukrainian's apostrophe letter (ʼ) is drawn as ’.
const tidy = (s) => String(s).replace(/\u02BC/g, '’').replace(/[   ]/g, ' ').replace(/[‎‏؜]/g, '').replace(/(^|[^\d])0(\d)/g, '$1$2').trim();
const utc = (d) => { const [y, m, dd] = String(d).split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)); };
const upperFirst = (s) => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);

const _days = {};
/** Sunday … Saturday in the language, as a heading (capitalised where the language has capitals). */
function dayNames(lang) {
  if (_days[lang]) return _days[lang];
  const f = fmt(lang, { weekday: 'long' });
  // 2026-12-06 was a Sunday.
  return (_days[lang] = Array.from({ length: 7 }, (_, i) => upperFirst(tidy(f.format(new Date(Date.UTC(2026, 11, 6 + i)))))));
}

/** "6–12 декабря 2026" / "2026年12月6日–12日": a range of days, said the language's way. */
function dateRange(from, to, lang) {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  if (lang === 'zh' || lang === 'ja') {
    const one = (y, m, d) => `${y}年${m}月${d}日`;
    if (from === to) return one(y1, m1, d1);
    if (y1 === y2 && m1 === m2) return `${one(y1, m1, d1)}–${d2}日`;
    if (y1 === y2) return `${one(y1, m1, d1)}–${m2}月${d2}日`;
    return `${one(y1, m1, d1)}–${one(y2, m2, d2)}`;
  }
  if (lang === 'cs') {
    // Intl writes a Czech range in numbers only; the month's name reads better.
    const dm = (d) => tidy(fmt('cs', { day: 'numeric', month: 'long' }).format(utc(d)));   // "12. prosince"
    if (from === to) return `${dm(from)} ${y1}`;
    if (y1 === y2 && m1 === m2) return `${d1}.–${dm(to)} ${y1}`;
    if (y1 === y2) return `${dm(from)} – ${dm(to)} ${y1}`;
    return `${dm(from)} ${y1} – ${dm(to)} ${y2}`;
  }
  const f = fmt(lang, { day: 'numeric', month: 'long', year: 'numeric' });
  return tidy(from === to ? f.format(utc(from)) : f.formatRange(utc(from), utc(to)));
}

/** A day with its month and year, e.g. for "as of …" and a PDF's footer: "2 декабря 2026 г.". */
const dateLong = (d, lang) => tidy(fmt(lang, { day: 'numeric', month: 'long', year: 'numeric' }).format(utc(d)));
/** A month and its year: "декабрь 2026 г.". */
const monthYear = (month, lang) => tidy(fmt(lang, { month: 'long', year: 'numeric' }).format(utc(`${month}-01`)));
/** A short day and month for a table: "6 дек.", "12月6日". */
const dayMonth = (d, lang) => tidy(fmt(lang, { day: 'numeric', month: 'short' }).format(utc(d)));

// ── the words of a result ───────────────────────────────────────────────────

// Each: [win, loss, draw] words, and how a result is said with and without the opponent.
//   with(k, word, score, opp) → the whole phrase; alone(k, word, score) the same without the opponent.
const label = (sep, name) => (k, w, s, o) => `${w} ${s}${sep} ${name} ${o}`;
const RESULT = {
  ar: { w: ['فوز', 'خسارة', 'تعادل'], with: (k, w, s, o) => `${w} ${s} ${['على', 'أمام', 'مع'][k]} ${o}` },
  fa: { w: ['پیروزی', 'شکست', 'تساوی'], with: (k, w, s, o) => `${w} ${s} ${['مقابل', 'مقابل', 'با'][k]} ${o}` },
  ru: { w: ['Победа', 'Поражение', 'Ничья'], with: label(',', 'соперник:') },
  uk: { w: ['Перемога', 'Поразка', 'Нічия'], with: label(',', 'суперник:') },
  fr: { w: ['Victoire', 'Défaite', 'Match nul'], with: (k, w, s, o) => `${w} ${s} contre ${o}` },
  es: { w: ['Victoria', 'Derrota', 'Empate'], with: (k, w, s, o) => `${w} ${s} ante ${o}` },
  pt: { w: ['Vitória', 'Derrota', 'Empate'], with: (k, w, s, o) => `${w} por ${s} contra ${o}`, alone: (k, w, s) => `${w} por ${s}` },
  de: { w: ['Sieg', 'Niederlage', 'Unentschieden'], with: (k, w, s, o) => `${w} ${s} gegen ${o}` },
  it: { w: ['Vittoria', 'Sconfitta', 'Pareggio'], with: (k, w, s, o) => `${w} ${s} contro ${o}` },
  nl: { w: ['Winst', 'Verlies', 'Gelijkspel'], with: (k, w, s, o) => `${w} ${s} tegen ${o}` },
  ro: { w: ['Victorie', 'Înfrângere', 'Egal'], with: (k, w, s, o) => `${w} ${s} cu ${o}` },
  tr: { w: ['Galibiyet', 'Mağlubiyet', 'Beraberlik'], with: (k, w, s, o) => `${o} ${k === 2 ? 'ile' : 'karşısında'} ${s} ${w.toLocaleLowerCase('tr')}` },
  el: { w: ['Νίκη', 'Ήττα', 'Ισοπαλία'], with: label(',', 'αντίπαλος:') },
  am: { w: ['ድል', 'ሽንፈት', 'አቻ'], with: (k, w, s, o) => `${w} ${s}፣ ተጋጣሚ፦ ${o}` },
  pl: { w: ['Wygrana', 'Porażka', 'Remis'], with: label(',', 'rywal:') },
  cs: { w: ['Výhra', 'Prohra', 'Remíza'], with: label(',', 'soupeř:') },
  sr: { w: ['Pobeda', 'Poraz', 'Nerešeno'], with: label(',', 'protivnik:') },
  hr: { w: ['Pobjeda', 'Poraz', 'Neriješeno'], with: label(',', 'protivnik:') },
  hu: { w: ['Győzelem', 'Vereség', 'Döntetlen'], with: (k, w, s, o) => `${w} ${s} ${o} ellen` },
  hi: { w: ['जीत', 'हार', 'ड्रॉ'], with: (k, w, s, o) => `${o} ${k === 2 ? 'के साथ' : 'के खिलाफ'} ${s} से ${w}`, alone: (k, w, s) => `${s} से ${w}` },
  zh: { w: ['获胜', '告负', '战平'], with: (k, w, s, o) => `${s} ${['战胜', '负于', '战平'][k]} ${o}`, alone: (k, w, s) => `${s} ${w}` },
  ja: { w: ['勝利', '敗戦', '引き分け'], with: (k, w, s, o) => `${o}${k === 2 ? 'と' : 'に'}${s}で${w}`, alone: (k, w, s) => `${s}で${w}` },
  ko: { w: ['승리', '패배', '무승부'], with: (k, w, s, o) => `${o} 상대로 ${s} ${w}`, alone: (k, w, s) => `${s} ${w}` },
};
// Other forms of the same words people write ("выиграли", "a gagné"), so a
// result that already says who won is recognised (golda-visual's bare-result check).
const RESULT_MORE = {
  he: ['ניצחון', 'הפסד', 'תיקו', 'ניצח', 'הפסיד'],
  en: ['won', 'lost', 'drew', 'win', 'loss', 'draw', 'beat', 'victory', 'defeat'],
  ar: ['فاز', 'خسر', 'تعادل', 'انتصار', 'هزيمة'],
  fa: ['برد', 'باخت', 'مساوی'],
  ru: ['побед', 'поражени', 'ничь', 'выиграл', 'проиграл', 'сыграл вничью'],
  uk: ['перемог', 'поразк', 'нічи', 'виграл', 'програл'],
  fr: ['victoire', 'défaite', 'nul', 'gagn', 'perdu'],
  es: ['victoria', 'derrota', 'empate', 'gan', 'perdi', 'empat'],
  pt: ['vitória', 'derrota', 'empate', 'venceu', 'perdeu', 'empatou'],
  de: ['sieg', 'niederlage', 'unentschieden', 'gewonnen', 'verloren', 'remis'],
  it: ['vittoria', 'sconfitta', 'pareggio', 'vinto', 'perso', 'pareggiato'],
  nl: ['winst', 'verlies', 'gelijkspel', 'gewonnen', 'verloren', 'gelijk'],
  ro: ['victorie', 'înfrângere', 'infrangere', 'egal', 'câștig', 'pierdut'],
  tr: ['galibiyet', 'mağlubiyet', 'beraberlik', 'kazand', 'kaybett', 'yenildi', 'yendi'],
  el: ['νίκη', 'ήττα', 'ισοπαλία', 'κέρδισ', 'έχασ'],
  am: ['ድል', 'ሽንፈት', 'አቻ', 'አሸነፈ', 'ተሸነፈ'],
  pl: ['wygran', 'zwycięstw', 'porażk', 'remis', 'przegra'],
  cs: ['výhr', 'vyhrál', 'prohr', 'remíz'],
  sr: ['pobed', 'poraz', 'nerešen', 'pobedi', 'izgubi', 'побед', 'пораз', 'нерешен', 'победи', 'изгуби'],
  hr: ['pobjed', 'poraz', 'neriješen', 'pobijedi', 'izgubi'],
  hu: ['győz', 'vereség', 'döntetlen', 'nyert', 'kikapott'],
  hi: ['जीत', 'हार', 'ड्रॉ', 'बराबरी'],
  zh: ['获胜', '战胜', '告负', '负于', '战平', '胜', '负', '平局'],
  ja: ['勝利', '敗戦', '敗北', '引き分け', '勝ち', '負け'],
  ko: ['승리', '패배', '무승부', '이겼', '졌'],
};
// Words that put a team after a game ("against X", "X के खिलाफ"): a score next
// to one of them is a game result.
const GAME_MORE = {
  he: ['נגד', 'מול'], en: ['vs', 'against', 'v'], ar: ['ضد', 'أمام', 'مع', 'على'], fa: ['مقابل', 'برابر'],
  ru: ['против', 'соперник'], uk: ['проти', 'суперник'], fr: ['contre'], es: ['contra', 'ante', 'vs'], pt: ['contra'],
  de: ['gegen'], it: ['contro'], nl: ['tegen'], ro: ['cu', 'contra'], tr: ['karşı', 'rakip'], el: ['εναντίον', 'κόντρα', 'αντίπαλος'],
  am: ['ተጋጣሚ', 'ጋር'], pl: ['przeciw', 'rywal', 'z'], cs: ['proti', 'soupeř'], sr: ['protiv', 'protivnik', 'против', 'противник'], hr: ['protiv', 'protivnik'],
  hu: ['ellen', 'ellenfél'], hi: ['खिलाफ', 'विरुद्ध'], zh: ['对阵', '对'], ja: ['対', '戦'], ko: ['상대', '대'],
};
const RESULT_COLUMN_WORDS = ['תוצא', 'result', 'score', 'نتيجة', 'نتیجه', 'результат', 'счёт', 'счет', 'рахунок', 'résultat', 'score', 'resultado',
  'marcador', 'placar', 'ergebnis', 'risultato', 'uitslag', 'rezultat', 'scor', 'skor', 'sonuç', 'αποτέλεσμα', 'σκορ', 'ውጤት', 'wynik', 'výsledek',
  'skóre', 'резултат', 'rezultat', 'eredmény', 'परिणाम', 'स्कोर', '比分', '结果', 'スコア', '結果', '스코어', '결과'];

// ── per language: the pictures' and documents' words ────────────────────────

// Plural helpers for the many languages that only tell one from many.
const om = (one, other) => ({ one, other });

/**
 * WORDS[lang]:
 *   board      game, training, today, free, cont, week, agenda, agency, players, vs, home, away, more,
 *              games, trainings, nothing, rows, asOf, trainingTitle
 *   graphic    newSigning, signed [m, f], goal [1, 2, 3], birthday, turns (plural forms, {n})
 *   caption    functions, see buildCaption in golda-graphic.js
 *   tags       [football, signing, goal, birthday]
 *   doc        the CV and the monthly report
 */
const W = {};

W.ar = {
  game: 'مباراة', training: 'تدريب', today: 'اليوم', free: 'يوم حر', cont: 'تابع', week: 'جدول الأسبوع', agenda: 'الجدول', agency: 'كل الوكالة',
  players: { zero: '{n} لاعبين', one: 'لاعب واحد', two: 'لاعبان', few: '{n} لاعبين', many: '{n} لاعبًا', other: '{n} لاعب' }, vs: 'ضد {o}', home: 'على أرضنا', away: 'خارج الأرض',
  more: 'و{n} آخرون', games: { zero: '{n} مباريات', one: 'مباراة واحدة', two: 'مباراتان', few: '{n} مباريات', many: '{n} مباراة', other: '{n} مباراة' },
  trainings: { zero: '{n} تدريبات', one: 'تدريب واحد', two: 'تدريبان', few: '{n} تدريبات', many: '{n} تدريبًا', other: '{n} تدريب' },
  nothing: 'لا مباريات ولا تدريبات', rows: { zero: '{n} صفوف', one: 'صف واحد', two: 'صفان', few: '{n} صفوف', many: '{n} صفًا', other: '{n} صف' }, asOf: 'بتاريخ {d}', trainingTitle: 'تدريب',
  newSigning: 'توقيع جديد', signed: ['وقّع!', 'وقّعت!'], goal: ['هدف!', 'ثنائية!', 'هاتريك!'], birthday: 'عيد ميلاد سعيد',
  turns: { m: { few: '{n} أعوام', other: '{n} عامًا' }, f: { few: '{n} أعوام', other: '{n} عامًا' } },
  tags: ['#كرة_القدم', '#توقيع', '#هدف', '#عيد_ميلاد'],
};
W.fa = {
  game: 'بازی', training: 'تمرین', today: 'امروز', free: 'روز آزاد', cont: 'ادامه', week: 'برنامه هفته', agenda: 'برنامه', agency: 'کل آژانس',
  players: '{n} بازیکن', vs: 'مقابل {o}', home: 'خانه', away: 'خارج از خانه', more: 'و {n} نفر دیگر', games: '{n} بازی', trainings: '{n} تمرین',
  nothing: 'نه بازی، نه تمرین', rows: '{n} ردیف', asOf: 'تا {d}', trainingTitle: 'تمرین',
  newSigning: 'قرارداد جدید', signed: ['قرارداد بست!', 'قرارداد بست!'], goal: ['گل!', 'دبل!', 'هت‌تریک!'], birthday: 'تولدت مبارک',
  turns: { m: '{n} ساله شد', f: '{n} ساله شد' },
  tags: ['#فوتبال', '#قرارداد', '#گل', '#تولد'],
};
W.ru = {
  game: 'МАТЧ', training: 'ТРЕНИРОВКА', today: 'СЕГОДНЯ', free: 'Свободный день', cont: 'продолж.', week: 'НЕДЕЛЯ', agenda: 'РАСПИСАНИЕ', agency: 'Всё агентство',
  players: { one: '{n} игрок', few: '{n} игрока', many: '{n} игроков', other: '{n} игрока' }, vs: 'Соперник: {o}', home: 'дома', away: 'в гостях', more: 'и ещё {n}',
  games: { one: '{n} матч', few: '{n} матча', many: '{n} матчей', other: '{n} матча' }, trainings: { one: '{n} тренировка', few: '{n} тренировки', many: '{n} тренировок', other: '{n} тренировки' },
  nothing: 'Ни матчей, ни тренировок', rows: { one: '{n} строка', few: '{n} строки', many: '{n} строк', other: '{n} строки' }, asOf: 'на {d}', trainingTitle: 'Тренировка',
  newSigning: 'НОВЫЙ КОНТРАКТ', signed: ['ПОДПИСАЛ!', 'ПОДПИСАЛА!'], goal: ['ГОЛ!', 'ДУБЛЬ!', 'ХЕТ-ТРИК!'], birthday: 'С ДНЁМ РОЖДЕНИЯ',
  turns: { one: '{n} ГОД', few: '{n} ГОДА', many: '{n} ЛЕТ', other: '{n} ГОДА' },
  tags: ['#футбол', '#трансфер', '#гол', '#деньрождения'],
};
W.uk = {
  game: 'МАТЧ', training: 'ТРЕНУВАННЯ', today: 'СЬОГОДНІ', free: 'Вільний день', cont: 'продовж.', week: 'ТИЖДЕНЬ', agenda: 'РОЗКЛАД', agency: 'Уся агенція',
  players: { one: '{n} гравець', few: '{n} гравці', many: '{n} гравців', other: '{n} гравця' }, vs: 'Суперник: {o}', home: 'вдома', away: 'на виїзді', more: 'і ще {n}',
  games: { one: '{n} матч', few: '{n} матчі', many: '{n} матчів', other: '{n} матчу' }, trainings: { one: '{n} тренування', few: '{n} тренування', many: '{n} тренувань', other: '{n} тренування' },
  nothing: 'Ні матчів, ні тренувань', rows: { one: '{n} рядок', few: '{n} рядки', many: '{n} рядків', other: '{n} рядка' }, asOf: 'станом на {d}', trainingTitle: 'Тренування',
  newSigning: 'НОВИЙ КОНТРАКТ', signed: ['ПІДПИСАВ!', 'ПІДПИСАЛА!'], goal: ['ГОЛ!', 'ДУБЛЬ!', 'ХЕТ-ТРИК!'], birthday: 'З ДНЕМ НАРОДЖЕННЯ',
  turns: { one: '{n} РІК', few: '{n} РОКИ', many: '{n} РОКІВ', other: '{n} РОКУ' },
  tags: ['#футбол', '#трансфер', '#гол', '#деньнародження'],
};
W.fr = {
  game: 'MATCH', training: 'ENTRAÎNEMENT', today: "AUJOURD'HUI", free: 'Journée libre', cont: 'suite', week: 'LA SEMAINE', agenda: 'PROGRAMME', agency: "Toute l'agence",
  players: om('{n} joueur', '{n} joueurs'), vs: 'contre {o}', home: 'domicile', away: 'extérieur', more: 'et {n} autres',
  games: om('{n} match', '{n} matchs'), trainings: om('{n} entraînement', '{n} entraînements'), nothing: 'Ni match ni entraînement',
  rows: om('{n} ligne', '{n} lignes'), asOf: 'au {d}', trainingTitle: 'Entraînement',
  newSigning: 'NOUVELLE SIGNATURE', signed: ['SIGNÉ', 'SIGNÉE'], goal: ['BUT', 'DOUBLÉ', 'TRIPLÉ'], birthday: 'JOYEUX ANNIVERSAIRE',
  turns: om('{n} AN', '{n} ANS'),
  tags: ['#football', '#transfert', '#but', '#anniversaire'],
};
W.es = {
  game: 'PARTIDO', training: 'ENTRENAMIENTO', today: 'HOY', free: 'Día libre', cont: 'cont.', week: 'LA SEMANA', agenda: 'CALENDARIO', agency: 'Toda la agencia',
  players: om('{n} jugador', '{n} jugadores'), vs: 'contra {o}', home: 'local', away: 'visitante', more: 'y {n} más',
  games: om('{n} partido', '{n} partidos'), trainings: om('{n} entrenamiento', '{n} entrenamientos'), nothing: 'Sin partidos ni entrenamientos',
  rows: om('{n} fila', '{n} filas'), asOf: 'al {d}', trainingTitle: 'Entrenamiento',
  newSigning: 'NUEVO FICHAJE', signed: ['FICHADO', 'FICHADA'], goal: ['GOL', 'DOBLETE', 'TRIPLETE'], birthday: 'FELIZ CUMPLEAÑOS',
  turns: om('{n} AÑO', '{n} AÑOS'),
  tags: ['#fútbol', '#fichaje', '#gol', '#cumpleaños'],
};
W.pt = {
  game: 'JOGO', training: 'TREINO', today: 'HOJE', free: 'Dia livre', cont: 'cont.', week: 'A SEMANA', agenda: 'AGENDA', agency: 'Toda a agência',
  players: om('{n} jogador', '{n} jogadores'), vs: 'contra {o}', home: 'em casa', away: 'fora', more: 'e mais {n}',
  games: om('{n} jogo', '{n} jogos'), trainings: om('{n} treino', '{n} treinos'), nothing: 'Sem jogos nem treinos',
  rows: om('{n} linha', '{n} linhas'), asOf: 'em {d}', trainingTitle: 'Treino',
  newSigning: 'NOVA CONTRATAÇÃO', signed: ['CONTRATADO', 'CONTRATADA'], goal: ['GOL', 'DOBLETE', 'HAT-TRICK'], birthday: 'FELIZ ANIVERSÁRIO',
  turns: om('{n} ANO', '{n} ANOS'),
  tags: ['#futebol', '#contratação', '#gol', '#aniversário'],
};
W.de = {
  game: 'SPIEL', training: 'TRAINING', today: 'HEUTE', free: 'Freier Tag', cont: 'Forts.', week: 'DIE WOCHE', agenda: 'TERMINE', agency: 'Die ganze Agentur',
  players: om('{n} Spieler', '{n} Spieler'), vs: 'gegen {o}', home: 'Heim', away: 'Auswärts', more: 'und {n} weitere',
  games: om('{n} Spiel', '{n} Spiele'), trainings: om('{n} Training', '{n} Trainings'), nothing: 'Keine Spiele, kein Training',
  rows: om('{n} Zeile', '{n} Zeilen'), asOf: 'Stand {d}', trainingTitle: 'Training',
  newSigning: 'NEUZUGANG', signed: ['UNTERSCHRIEBEN', 'UNTERSCHRIEBEN'], goal: ['TOR', 'DOPPELPACK', 'HATTRICK'], birthday: 'ALLES GUTE ZUM GEBURTSTAG',
  turns: om('{n} JAHR', '{n} JAHRE'),
  tags: ['#fußball', '#transfer', '#tor', '#geburtstag'],
};
W.it = {
  game: 'PARTITA', training: 'ALLENAMENTO', today: 'OGGI', free: 'Giorno libero', cont: 'segue', week: 'LA SETTIMANA', agenda: 'CALENDARIO', agency: "Tutta l'agenzia",
  players: om('{n} giocatore', '{n} giocatori'), vs: 'contro {o}', home: 'casa', away: 'trasferta', more: 'e altri {n}',
  games: om('{n} partita', '{n} partite'), trainings: om('{n} allenamento', '{n} allenamenti'), nothing: 'Nessuna partita né allenamento',
  rows: om('{n} riga', '{n} righe'), asOf: 'al {d}', trainingTitle: 'Allenamento',
  newSigning: 'NUOVO ACQUISTO', signed: ['FIRMATO', 'FIRMATA'], goal: ['GOL', 'DOPPIETTA', 'TRIPLETTA'], birthday: 'BUON COMPLEANNO',
  turns: om('{n} ANNO', '{n} ANNI'),
  tags: ['#calcio', '#calciomercato', '#gol', '#compleanno'],
};
W.nl = {
  game: 'WEDSTRIJD', training: 'TRAINING', today: 'VANDAAG', free: 'Vrije dag', cont: 'vervolg', week: 'DE WEEK', agenda: 'PROGRAMMA', agency: 'Het hele bureau',
  players: om('{n} speler', '{n} spelers'), vs: 'tegen {o}', home: 'thuis', away: 'uit', more: 'en {n} meer',
  games: om('{n} wedstrijd', '{n} wedstrijden'), trainings: om('{n} training', '{n} trainingen'), nothing: 'Geen wedstrijden of trainingen',
  rows: om('{n} rij', '{n} rijen'), asOf: 'per {d}', trainingTitle: 'Training',
  newSigning: 'NIEUWE AANWINST', signed: ['GETEKEND', 'GETEKEND'], goal: ['DOELPUNT', 'DUBBELSLAG', 'HATTRICK'], birthday: 'GEFELICITEERD',
  turns: om('{n} JAAR', '{n} JAAR'),
  tags: ['#voetbal', '#transfer', '#doelpunt', '#verjaardag'],
};
W.ro = {
  game: 'MECI', training: 'ANTRENAMENT', today: 'AZI', free: 'Zi liberă', cont: 'cont.', week: 'SĂPTĂMÂNA', agenda: 'PROGRAM', agency: 'Toată agenția',
  players: { one: '{n} jucător', few: '{n} jucători', other: '{n} de jucători' }, vs: 'cu {o}', home: 'acasă', away: 'deplasare', more: 'și încă {n}',
  games: { one: '{n} meci', few: '{n} meciuri', other: '{n} de meciuri' }, trainings: { one: '{n} antrenament', few: '{n} antrenamente', other: '{n} de antrenamente' },
  nothing: 'Fără meciuri și antrenamente', rows: { one: '{n} rând', few: '{n} rânduri', other: '{n} de rânduri' }, asOf: 'la {d}', trainingTitle: 'Antrenament',
  newSigning: 'TRANSFER NOU', signed: ['A SEMNAT', 'A SEMNAT'], goal: ['GOL', 'DUBLĂ', 'HAT-TRICK'], birthday: 'LA MULȚI ANI',
  turns: { one: '{n} AN', few: '{n} ANI', other: '{n} DE ANI' },
  tags: ['#fotbal', '#transfer', '#gol', '#lamultiani'],
};
W.tr = {
  game: 'MAÇ', training: 'ANTRENMAN', today: 'BUGÜN', free: 'Boş gün', cont: 'devam', week: 'HAFTA', agenda: 'PROGRAM', agency: 'Tüm ajans',
  players: '{n} oyuncu', vs: 'Rakip: {o}', home: 'iç saha', away: 'deplasman', more: 've {n} kişi daha', games: '{n} maç', trainings: '{n} antrenman',
  nothing: 'Maç ya da antrenman yok', rows: '{n} satır', asOf: '{d} itibarıyla', trainingTitle: 'Antrenman',
  newSigning: 'YENİ TRANSFER', signed: ['İMZALADI', 'İMZALADI'], goal: ['GOL', 'ÇİFT GOL', 'HAT-TRICK'], birthday: 'İYİ Kİ DOĞDUN',
  turns: '{n} YAŞINDA',
  tags: ['#futbol', '#transfer', '#gol', '#doğumgünü'],
};
W.el = {
  game: 'ΑΓΩΝΑΣ', training: 'ΠΡΟΠΟΝΗΣΗ', today: 'ΣΗΜΕΡΑ', free: 'Ελεύθερη μέρα', cont: 'συνέχεια', week: 'Η ΕΒΔΟΜΑΔΑ', agenda: 'ΠΡΟΓΡΑΜΜΑ', agency: 'Όλο το πρακτορείο',
  players: om('{n} παίκτης', '{n} παίκτες'), vs: 'Αντίπαλος: {o}', home: 'εντός', away: 'εκτός', more: 'και {n} ακόμη',
  games: om('{n} αγώνας', '{n} αγώνες'), trainings: om('{n} προπόνηση', '{n} προπονήσεις'), nothing: 'Ούτε αγώνες ούτε προπονήσεις',
  rows: om('{n} γραμμή', '{n} γραμμές'), asOf: 'στις {d}', trainingTitle: 'Προπόνηση',
  newSigning: 'ΝΕΑ ΜΕΤΑΓΡΑΦΗ', signed: ['ΥΠΕΓΡΑΨΕ', 'ΥΠΕΓΡΑΨΕ'], goal: ['ΓΚΟΛ', 'ΔΥΑΡΑ', 'ΧΑΤ-ΤΡΙΚ'], birthday: 'ΧΡΟΝΙΑ ΠΟΛΛΑ',
  turns: om('{n} ΧΡΟΝΟΣ', '{n} ΧΡΟΝΙΑ'),
  tags: ['#ποδόσφαιρο', '#μεταγραφή', '#γκολ', '#γενέθλια'],
};
W.am = {
  game: 'ጨዋታ', training: 'ልምምድ', today: 'ዛሬ', free: 'ነጻ ቀን', cont: 'ቀጣይ', week: 'የሳምንቱ ፕሮግራም', agenda: 'ፕሮግራም', agency: 'መላው ኤጀንሲ',
  players: '{n} ተጫዋቾች', vs: 'ተጋጣሚ፦ {o}', home: 'በሜዳው', away: 'ከሜዳው ውጭ', more: 'እና ሌሎች {n}', games: '{n} ጨዋታ', trainings: '{n} ልምምድ',
  nothing: 'ጨዋታም ልምምድም የለም', rows: '{n} ረድፎች', asOf: 'እስከ {d}', trainingTitle: 'ልምምድ',
  newSigning: 'አዲስ ፊርማ', signed: ['ፈረመ!', 'ፈረመች!'], goal: ['ጎል!', 'ሁለት ጎሎች!', 'ሀትሪክ!'], birthday: 'መልካም ልደት',
  turns: '{n} ዓመት',
  tags: ['#እግርኳስ', '#ፊርማ', '#ጎል', '#ልደት'],
};
W.pl = {
  game: 'MECZ', training: 'TRENING', today: 'DZIŚ', free: 'Dzień wolny', cont: 'cd.', week: 'TYDZIEŃ', agenda: 'TERMINARZ', agency: 'Cała agencja',
  players: { one: '{n} zawodnik', few: '{n} zawodników', many: '{n} zawodników', other: '{n} zawodnika' }, vs: 'Rywal: {o}', home: 'u siebie', away: 'na wyjeździe', more: 'i {n} więcej',
  games: { one: '{n} mecz', few: '{n} mecze', many: '{n} meczów', other: '{n} meczu' }, trainings: { one: '{n} trening', few: '{n} treningi', many: '{n} treningów', other: '{n} treningu' },
  nothing: 'Brak meczów i treningów', rows: { one: '{n} wiersz', few: '{n} wiersze', many: '{n} wierszy', other: '{n} wiersza' }, asOf: 'stan na {d}', trainingTitle: 'Trening',
  newSigning: 'NOWY TRANSFER', signed: ['PODPISAŁ!', 'PODPISAŁA!'], goal: ['GOL!', 'DUBLET!', 'HAT-TRICK!'], birthday: 'WSZYSTKIEGO NAJLEPSZEGO',
  turns: { one: '{n} ROK', few: '{n} LATA', many: '{n} LAT', other: '{n} ROKU' },
  tags: ['#piłkanożna', '#transfer', '#gol', '#urodziny'],
};
W.cs = {
  game: 'ZÁPAS', training: 'TRÉNINK', today: 'DNES', free: 'Volný den', cont: 'pokrač.', week: 'TÝDEN', agenda: 'PROGRAM', agency: 'Celá agentura',
  players: { one: '{n} hráč', few: '{n} hráči', many: '{n} hráče', other: '{n} hráčů' }, vs: 'Soupeř: {o}', home: 'doma', away: 'venku', more: 'a dalších {n}',
  games: { one: '{n} zápas', few: '{n} zápasy', many: '{n} zápasu', other: '{n} zápasů' }, trainings: { one: '{n} trénink', few: '{n} tréninky', many: '{n} tréninku', other: '{n} tréninků' },
  nothing: 'Žádné zápasy ani tréninky', rows: { one: '{n} řádek', few: '{n} řádky', many: '{n} řádku', other: '{n} řádků' }, asOf: 'k {d}', trainingTitle: 'Trénink',
  newSigning: 'NOVÁ POSILA', signed: ['PODEPSAL!', 'PODEPSALA!'], goal: ['GÓL!', 'DVA GÓLY!', 'HATTRICK!'], birthday: 'VŠE NEJLEPŠÍ',
  turns: { one: '{n} ROK', few: '{n} ROKY', many: '{n} ROKU', other: '{n} LET' },
  tags: ['#fotbal', '#přestup', '#gól', '#narozeniny'],
};
W.sr = {
  game: 'UTAKMICA', training: 'TRENING', today: 'DANAS', free: 'Slobodan dan', cont: 'nast.', week: 'NEDELJA', agenda: 'RASPORED', agency: 'Cela agencija',
  players: { one: '{n} igrač', few: '{n} igrača', other: '{n} igrača' }, vs: 'Protivnik: {o}', home: 'kod kuće', away: 'u gostima', more: 'i još {n}',
  games: { one: '{n} utakmica', few: '{n} utakmice', other: '{n} utakmica' }, trainings: { one: '{n} trening', few: '{n} treninga', other: '{n} treninga' },
  nothing: 'Nema utakmica ni treninga', rows: { one: '{n} red', few: '{n} reda', other: '{n} redova' }, asOf: 'na dan {d}', trainingTitle: 'Trening',
  newSigning: 'NOVO POJAČANJE', signed: ['POTPISAO!', 'POTPISALA!'], goal: ['GOL!', 'DVA GOLA!', 'HET-TRIK!'], birthday: 'SREĆAN ROĐENDAN',
  turns: { one: '{n} GODINA', few: '{n} GODINE', other: '{n} GODINA' },
  tags: ['#fudbal', '#transfer', '#gol', '#rođendan'],
};
W.hr = {
  game: 'UTAKMICA', training: 'TRENING', today: 'DANAS', free: 'Slobodan dan', cont: 'nast.', week: 'TJEDAN', agenda: 'RASPORED', agency: 'Cijela agencija',
  players: { one: '{n} igrač', few: '{n} igrača', other: '{n} igrača' }, vs: 'Protivnik: {o}', home: 'kod kuće', away: 'u gostima', more: 'i još {n}',
  games: { one: '{n} utakmica', few: '{n} utakmice', other: '{n} utakmica' }, trainings: { one: '{n} trening', few: '{n} treninga', other: '{n} treninga' },
  nothing: 'Nema utakmica ni treninga', rows: { one: '{n} redak', few: '{n} retka', other: '{n} redaka' }, asOf: 'na dan {d}', trainingTitle: 'Trening',
  newSigning: 'NOVO POJAČANJE', signed: ['POTPISAO!', 'POTPISALA!'], goal: ['GOL!', 'DVA GOLA!', 'HAT-TRICK!'], birthday: 'SRETAN ROĐENDAN',
  turns: { one: '{n} GODINA', few: '{n} GODINE', other: '{n} GODINA' },
  tags: ['#nogomet', '#transfer', '#gol', '#rođendan'],
};
W.hu = {
  game: 'MECCS', training: 'EDZÉS', today: 'MA', free: 'Szabadnap', cont: 'folyt.', week: 'A HÉT', agenda: 'PROGRAM', agency: 'Az egész ügynökség',
  players: '{n} játékos', vs: 'Ellenfél: {o}', home: 'hazai', away: 'idegenben', more: 'és még {n}', games: '{n} meccs', trainings: '{n} edzés',
  nothing: 'Nincs meccs és edzés', rows: '{n} sor', asOf: '{d} állapot', trainingTitle: 'Edzés',
  newSigning: 'ÚJ IGAZOLÁS', signed: ['ALÁÍRT', 'ALÁÍRT'], goal: ['GÓL', 'DUPLA', 'MESTERHÁRMAS'], birthday: 'BOLDOG SZÜLETÉSNAPOT',
  turns: '{n} ÉVES',
  tags: ['#foci', '#igazolás', '#gól', '#születésnap'],
};
W.hi = {
  game: 'मैच', training: 'ट्रेनिंग', today: 'आज', free: 'खाली दिन', cont: 'जारी', week: 'इस हफ़्ते', agenda: 'कार्यक्रम', agency: 'पूरी एजेंसी',
  players: '{n} खिलाड़ी', vs: '{o} के खिलाफ', home: 'घरेलू', away: 'बाहर', more: 'और {n}', games: '{n} मैच', trainings: '{n} ट्रेनिंग',
  nothing: 'न मैच, न ट्रेनिंग', rows: '{n} पंक्तियाँ', asOf: '{d} तक', trainingTitle: 'ट्रेनिंग',
  newSigning: 'नया अनुबंध', signed: ['हस्ताक्षर किए!', 'हस्ताक्षर किए!'], goal: ['गोल!', 'दो गोल!', 'हैट्रिक!'], birthday: 'जन्मदिन मुबारक',
  turns: '{n} साल',
  tags: ['#फुटबॉल', '#अनुबंध', '#गोल', '#जन्मदिन'],
};
W.zh = {
  game: '比赛', training: '训练', today: '今天', free: '休息日', cont: '续', week: '本周安排', agenda: '日程', agency: '全体经纪团队',
  players: '{n}名球员', vs: '对阵 {o}', home: '主场', away: '客场', more: '等{n}人', games: '{n}场比赛', trainings: '{n}次训练',
  nothing: '没有比赛和训练', rows: '{n}行', asOf: '截至{d}', trainingTitle: '训练',
  newSigning: '正式签约', signed: ['签约！', '签约！'], goal: ['进球！', '梅开二度！', '帽子戏法！'], birthday: '生日快乐',
  turns: '{n}岁',
  tags: ['#足球', '#签约', '#进球', '#生日快乐'],
};
W.ja = {
  game: '試合', training: '練習', today: '今日', free: '予定なし', cont: '続き', week: '今週の予定', agenda: 'スケジュール', agency: 'エージェンシー全体',
  players: '{n}選手', vs: '対 {o}', home: 'ホーム', away: 'アウェー', more: 'ほか{n}名', games: '試合{n}', trainings: '練習{n}',
  nothing: '試合・練習なし', rows: '{n}行', asOf: '{d}現在', trainingTitle: '練習',
  newSigning: '新加入', signed: ['契約締結', '契約締結'], goal: ['ゴール！', '2ゴール！', 'ハットトリック！'], birthday: 'お誕生日おめでとう',
  turns: '{n}歳',
  tags: ['#サッカー', '#移籍', '#ゴール', '#誕生日'],
};
W.ko = {
  game: '경기', training: '훈련', today: '오늘', free: '일정 없음', cont: '계속', week: '이번 주 일정', agenda: '일정', agency: '에이전시 전체',
  players: '선수 {n}명', vs: 'vs {o}', home: '홈', away: '원정', more: '외 {n}명', games: '경기 {n}', trainings: '훈련 {n}',
  nothing: '경기·훈련 없음', rows: '{n}행', asOf: '{d} 기준', trainingTitle: '훈련',
  newSigning: '신규 영입', signed: ['계약 완료', '계약 완료'], goal: ['골!', '멀티골!', '해트트릭!'], birthday: '생일 축하합니다',
  turns: '{n}세',
  tags: ['#축구', '#영입', '#골', '#생일'],
};

// ── captions ────────────────────────────────────────────────────────────────
// Each: signing(name, club, f) → [lines]; goal(name, f, n, opp, minute) → line;
// result(r) → line; birthday(name, f, age) → [lines]. `age` is the age phrase or ''.
const CAPTION = {
  ar: {
    signing: (n, c) => [`ألف مبروك ${n} على التوقيع${c ? ` مع ${c}` : ''}!`, 'نتمنى لك كل التوفيق في المرحلة القادمة.'],
    goal: (n, f, k, o, m) => `${n} ${f ? 'تسجّل' : 'يسجّل'} ${['هدفًا', 'ثنائية', 'هاتريك'][k - 1]}${o ? ` في مرمى ${o}` : ''}${m ? ` في الدقيقة ${m}` : ''}!`,
    result: (r) => `النتيجة: ${r}`,
    birthday: (n, f, a) => [`عيد ميلاد سعيد يا ${n}!${a ? ` ${a}.` : ''}`, 'نتمنى لك عامًا مليئًا بالصحة والنجاح، داخل الملعب وخارجه.'],
  },
  fa: {
    signing: (n, c) => [`به ${n} برای قرارداد${c ? ` با ${c}` : ''} تبریک می‌گوییم!`, 'برای ادامه راه آرزوی موفقیت داریم.'],
    goal: (n, f, k, o, m) => `${['گل', 'دبل', 'هت‌تریک'][k - 1]} ${n}${o ? ` مقابل ${o}` : ''}${m ? ` در دقیقه ${m}` : ''}!`,
    result: (r) => `نتیجه: ${r}`,
    birthday: (n, f, a) => [`${n}، تولدت مبارک!${a ? ` ${a}.` : ''}`, 'سالی پر از سلامتی و موفقیت، در زمین و بیرون از آن.'],
  },
  ru: {
    signing: (n, c) => [`${n}: поздравляем с подписанием контракта${c ? ` с клубом ${c}` : ''}!`, 'Желаем больших успехов на новом этапе.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? (f ? 'забила' : 'забил') : (f ? 'оформила' : 'оформил')}${k === 2 ? ' дубль' : k === 3 ? ' хет-трик' : ''}${m ? ` (${m}')` : ''}!${o ? ` Соперник: ${o}.` : ''}`,
    result: (r) => `Итог: ${r}`,
    birthday: (n, f, a) => [`${n}, с днём рождения${a ? ` — ${a}` : ''}!`, 'Желаем отличного года на поле и за его пределами.'],
  },
  uk: {
    signing: (n, c) => [`${n}: вітаємо з підписанням контракту${c ? ` з клубом ${c}` : ''}!`, 'Бажаємо великих успіхів на новому етапі.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? (f ? 'забила' : 'забив') : (f ? 'оформила' : 'оформив')}${k === 2 ? ' дубль' : k === 3 ? ' хет-трик' : ''}${m ? ` (${m}')` : ''}!${o ? ` Суперник: ${o}.` : ''}`,
    result: (r) => `Підсумок: ${r}`,
    birthday: (n, f, a) => [`${n}, з днем народження${a ? ` — ${a}` : ''}!`, 'Бажаємо чудового року на полі й поза ним.'],
  },
  fr: {
    signing: (n, c) => [`Félicitations à ${n} pour sa signature${c ? ` avec ${c}` : ''} !`, 'Nous lui souhaitons beaucoup de succès pour la suite.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'a marqué' : k === 2 ? 'a signé un doublé' : 'a signé un triplé'}${o ? ` contre ${o}` : ''}${m ? ` (${m}e minute)` : ''} !`,
    result: (r) => `Résultat : ${r}`,
    birthday: (n, f, a) => [`Joyeux anniversaire, ${n}${a ? ` : ${a}` : ''} !`, 'Une excellente année à toi, sur le terrain et en dehors.'],
  },
  es: {
    signing: (n, c) => [`¡Enhorabuena a ${n} por su fichaje${c ? ` con ${c}` : ''}!`, 'Le deseamos mucho éxito en esta nueva etapa.'],
    goal: (n, f, k, o, m) => `¡${n} ${k === 1 ? 'marcó' : k === 2 ? 'marcó un doblete' : 'marcó un triplete'}${o ? ` ante ${o}` : ''}${m ? ` en el minuto ${m}` : ''}!`,
    result: (r) => `Resultado: ${r}`,
    birthday: (n, f, a) => [`¡Feliz cumpleaños, ${n}${a ? `: ${a}` : ''}!`, 'Te deseamos un gran año, dentro y fuera del campo.'],
  },
  pt: {
    signing: (n, c) => [`Parabéns a ${n} pela assinatura${c ? ` com o ${c}` : ''}!`, 'Desejamos muito sucesso nesta nova etapa.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'marcou' : k === 2 ? 'marcou duas vezes' : 'marcou um hat-trick'}${o ? ` contra ${o}` : ''}${m ? ` aos ${m} minutos` : ''}!`,
    result: (r) => `Resultado: ${r}`,
    birthday: (n, f, a) => [`Feliz aniversário, ${n}${a ? `: ${a}` : ''}!`, 'Desejamos um ótimo ano, dentro e fora de campo.'],
  },
  de: {
    signing: (n, c) => [`Herzlichen Glückwunsch, ${n}, zur Unterschrift${c ? ` bei ${c}` : ''}!`, 'Wir wünschen viel Erfolg auf dem weiteren Weg.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'trifft' : k === 2 ? 'schnürt einen Doppelpack' : 'erzielt einen Hattrick'}${o ? ` gegen ${o}` : ''}${m ? ` (${m}. Minute)` : ''}!`,
    result: (r) => `Ergebnis: ${r}`,
    birthday: (n, f, a) => [`Alles Gute zum Geburtstag, ${n}${a ? ` – ${a}` : ''}!`, 'Ein großartiges Jahr auf und neben dem Platz.'],
  },
  it: {
    signing: (n, c) => [`Congratulazioni a ${n} per la firma${c ? ` con ${c}` : ''}!`, 'Gli auguriamo grandi successi in questa nuova avventura.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'segna' : k === 2 ? 'firma una doppietta' : 'firma una tripletta'}${o ? ` contro ${o}` : ''}${m ? ` al ${m}'` : ''}!`,
    result: (r) => `Risultato: ${r}`,
    birthday: (n, f, a) => [`Buon compleanno, ${n}${a ? `: ${a}` : ''}!`, 'Ti auguriamo un grande anno, dentro e fuori dal campo.'],
  },
  nl: {
    signing: (n, c) => [`Gefeliciteerd, ${n}, met je handtekening${c ? ` bij ${c}` : ''}!`, 'Veel succes in dit nieuwe hoofdstuk.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'scoort' : k === 2 ? 'scoort twee keer' : 'scoort een hattrick'}${o ? ` tegen ${o}` : ''}${m ? ` (${m}e minuut)` : ''}!`,
    result: (r) => `Uitslag: ${r}`,
    birthday: (n, f, a) => [`Gefeliciteerd met je verjaardag, ${n}${a ? `: ${a}` : ''}!`, 'Een geweldig jaar gewenst, op en naast het veld.'],
  },
  ro: {
    signing: (n, c) => [`Felicitări, ${n}, pentru semnătura${c ? ` cu ${c}` : ''}!`, 'Îți dorim mult succes în noua etapă.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'a marcat' : k === 2 ? 'a reușit o dublă' : 'a reușit un hat-trick'}${o ? ` cu ${o}` : ''}${m ? ` în minutul ${m}` : ''}!`,
    result: (r) => `Rezultat: ${r}`,
    birthday: (n, f, a) => [`La mulți ani, ${n}${a ? `: ${a}` : ''}!`, 'Îți dorim un an minunat, pe teren și în afara lui.'],
  },
  tr: {
    signing: (n, c) => [`${n}, ${c ? `${c} ile ` : ''}imza attı, tebrikler!`, 'Yeni dönemde başarılar dileriz.'],
    goal: (n, f, k, o, m) => `${n}${o ? `, ${o} karşısında` : ''}${m ? ` ${m}. dakikada` : ''} ${k === 1 ? 'gol attı' : k === 2 ? 'iki gol attı' : 'hat-trick yaptı'}!`,
    result: (r) => `Sonuç: ${r}`,
    birthday: (n, f, a) => [`İyi ki doğdun, ${n}${a ? `: ${a}` : ''}!`, 'Sahada ve saha dışında harika bir yıl dileriz.'],
  },
  el: {
    signing: (n, c) => [`${n}: συγχαρητήρια για την υπογραφή${c ? ` με ${c}` : ''}!`, 'Ευχόμαστε κάθε επιτυχία στο νέο ξεκίνημα.'],
    goal: (n, f, k, o, m) => `${n}: ${k === 1 ? 'γκολ' : k === 2 ? 'δύο γκολ' : 'χατ-τρικ'}${m ? ` στο ${m}'` : ''}!${o ? ` Αντίπαλος: ${o}.` : ''}`,
    result: (r) => `Αποτέλεσμα: ${r}`,
    birthday: (n, f, a) => [`Χρόνια πολλά, ${n}${a ? `: ${a}` : ''}!`, 'Ευχόμαστε μια υπέροχη χρονιά, μέσα και έξω από το γήπεδο.'],
  },
  am: {
    signing: (n, c) => [`${n}፣ ${c ? `ከ${c} ጋር ` : ''}ለፈረምከው/ሽው ውል እንኳን ደስ አለህ/ሽ!`, 'በአዲሱ ምዕራፍ መልካም ስኬት እንመኛለን።'],
    goal: (n, f, k, o, m) => `${n} ${['ጎል', 'ሁለት ጎሎች', 'ሀትሪክ'][k - 1]} ${f ? 'አስቆጠረች' : 'አስቆጠረ'}${m ? ` (${m}')` : ''}!${o ? ` ተጋጣሚ፦ ${o}።` : ''}`,
    result: (r) => `ውጤት፦ ${r}`,
    birthday: (n, f, a) => [`መልካም ልደት፣ ${n}${a ? `፣ ${a}` : ''}!`, 'በሜዳም ከሜዳ ውጭም መልካም ዓመት እንዲሆንልህ/ሽ እንመኛለን።'],
  },
  pl: {
    signing: (n, c) => [`${n}: gratulacje z okazji podpisania kontraktu${c ? ` z klubem ${c}` : ''}!`, 'Życzymy wielu sukcesów w nowym rozdziale.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? (f ? 'strzeliła gola' : 'strzelił gola') : k === 2 ? (f ? 'strzeliła dwa gole' : 'strzelił dwa gole') : (f ? 'skompletowała hat-tricka' : 'skompletował hat-tricka')}${m ? ` (${m}')` : ''}!${o ? ` Rywal: ${o}.` : ''}`,
    result: (r) => `Wynik: ${r}`,
    birthday: (n, f, a) => [`${n}, wszystkiego najlepszego z okazji urodzin${a ? ` — ${a}` : ''}!`, 'Wspaniałego roku na boisku i poza nim.'],
  },
  cs: {
    signing: (n, c) => [`${n}: gratulujeme k podpisu smlouvy${c ? ` s klubem ${c}` : ''}!`, 'Přejeme hodně úspěchů v nové kapitole.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? (f ? 'skórovala' : 'skóroval') : k === 2 ? (f ? 'dala dva góly' : 'dal dva góly') : (f ? 'dala hattrick' : 'dal hattrick')}${m ? ` (${m}')` : ''}!${o ? ` Soupeř: ${o}.` : ''}`,
    result: (r) => `Výsledek: ${r}`,
    birthday: (n, f, a) => [`${n}, všechno nejlepší k narozeninám${a ? ` — ${a}` : ''}!`, 'Skvělý rok na hřišti i mimo něj.'],
  },
  sr: {
    signing: (n, c) => [`${n}: čestitamo na potpisu ugovora${c ? ` sa klubom ${c}` : ''}!`, 'Želimo mnogo uspeha u novom poglavlju.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'je postigao gol' : k === 2 ? 'je postigao dva gola' : 'je postigao het-trik'}${m ? ` (${m}')` : ''}!${o ? ` Protivnik: ${o}.` : ''}`.replace('postigao', (s) => (f ? 'postigla' : s)),
    result: (r) => `Rezultat: ${r}`,
    birthday: (n, f, a) => [`${n}, srećan rođendan${a ? ` — ${a}` : ''}!`, 'Želimo sjajnu godinu na terenu i van njega.'],
  },
  hr: {
    signing: (n, c) => [`${n}: čestitamo na potpisu ugovora${c ? ` s klubom ${c}` : ''}!`, 'Želimo puno uspjeha u novom poglavlju.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'je postigao gol' : k === 2 ? 'je postigao dva gola' : 'je postigao hat-trick'}${m ? ` (${m}')` : ''}!${o ? ` Protivnik: ${o}.` : ''}`.replace('postigao', (s) => (f ? 'postigla' : s)),
    result: (r) => `Rezultat: ${r}`,
    birthday: (n, f, a) => [`${n}, sretan rođendan${a ? ` — ${a}` : ''}!`, 'Želimo sjajnu godinu na terenu i izvan njega.'],
  },
  hu: {
    signing: (n, c) => [`Gratulálunk, ${n}, az aláíráshoz${c ? ` (${c})` : ''}!`, 'Sok sikert kívánunk az új fejezethez.'],
    goal: (n, f, k, o, m) => `${n} ${k === 1 ? 'gólt szerzett' : k === 2 ? 'duplázott' : 'mesterhármast szerzett'}${m ? ` (${m}. perc)` : ''}!${o ? ` Ellenfél: ${o}.` : ''}`,
    result: (r) => `Eredmény: ${r}`,
    birthday: (n, f, a) => [`Boldog születésnapot, ${n}${a ? ` – ${a.toLocaleLowerCase('hu')}` : ''}!`, 'Remek évet kívánunk a pályán és azon kívül.'],
  },
  hi: {
    signing: (n, c) => [`${n} को ${c ? `${c} के साथ ` : ''}अनुबंध पर हस्ताक्षर करने की बधाई!`, 'आगे के सफ़र के लिए ढेरों शुभकामनाएँ।'],
    goal: (n, f, k, o, m) => `${n} ने ${o ? `${o} के खिलाफ ` : ''}${m ? `${m}वें मिनट में ` : ''}${['गोल किया', 'दो गोल किए', 'हैट्रिक लगाई'][k - 1]}!`,
    result: (r) => `नतीजा: ${r}`,
    birthday: (n, f, a) => [`जन्मदिन मुबारक, ${n}${a ? ` (${a})` : ''}!`, 'मैदान पर और मैदान के बाहर, आपका साल शानदार रहे।'],
  },
  zh: {
    signing: (n, c) => [`祝贺${n}${c ? `与${c}` : ''}正式签约！`, '祝新的征程一切顺利。'],
    goal: (n, f, k, o, m) => `${n}${o ? `对阵${o}时` : ''}${m ? `第${m}分钟` : ''}${['破门得分', '梅开二度', '上演帽子戏法'][k - 1]}！`,
    result: (r) => `比分：${r}`,
    birthday: (n, f, a) => [`祝${n}${a ? `${a}` : ''}生日快乐！`, '祝新的一年在场上场下都精彩。'],
  },
  ja: {
    signing: (n, c) => [`${n}選手、${c ? `${c}との` : ''}契約締結おめでとうございます！`, '新たな挑戦での活躍を期待しています。'],
    goal: (n, f, k, o, m) => `${n}選手が${o ? `${o}戦で` : ''}${m ? `${m}分に` : ''}${['ゴール', '2ゴール', 'ハットトリック'][k - 1]}！`,
    result: (r) => `結果：${r}`,
    birthday: (n, f, a) => [`${n}選手、${a ? `${a}の` : ''}お誕生日おめでとうございます！`, 'ピッチ内外で素晴らしい一年になりますように。'],
  },
  ko: {
    signing: (n, c) => [`${n} 선수, ${c ? `${c}와(과)의 ` : ''}계약을 축하합니다!`, '새로운 도전을 응원합니다.'],
    goal: (n, f, k, o, m) => `${n} 선수 ${o ? `${o} 상대로 ` : ''}${m ? `${m}분 ` : ''}${['골!', '멀티골!', '해트트릭!'][k - 1]}`,
    result: (r) => `결과: ${r}`,
    birthday: (n, f, a) => [`${n} 선수, ${a ? `${a} ` : ''}생일 축하합니다!`, '경기장 안팎에서 멋진 한 해가 되길 바랍니다.'],
  },
};

// ── the CV, the monthly report and every other file Golda makes ─────────────
// footer: the agency line under every page; page: "page {p} of {n}"; made: "made {d}".
// page and made are in all 25 languages (the owner's rule: page number and date
// in every footer), and so are the words the files of wave 2 share (an Excel
// sheet, a chart): total, rows ("{n} rows", by plural), source, paid, expected,
// late, minutes, month, stage; these are the app's own words for the same
// things (apps/web/src/i18n). he and en carry only those: their CV and report
// are the app's own (lib/golda-pdf.js), so cvPdf and reportPdf never take them.
const DOC = {
  he: {
    page: 'עמוד {p} מתוך {n}', made: 'הופק ב-{d}',
    total: 'סה"כ', rows: { one: 'שורה אחת', other: '{n} שורות' }, source: 'מקור', paid: 'שולם', expected: 'צפוי', late: 'באיחור',
    minutes: 'דקות', month: 'חודש', stage: 'שלב',
  },
  en: {
    page: 'Page {p} of {n}', made: 'Made {d}',
    total: 'Total', rows: { one: '{n} row', other: '{n} rows' }, source: 'Source', paid: 'Paid', expected: 'Expected', late: 'Late',
    minutes: 'Minutes', month: 'Month', stage: 'Stage',
  },
  ar: {
    agency: 'وكالة كرة قدم', player: 'لاعب', age: 'العمر', height: 'الطول', foot: 'القدم', position: 'المركز', nationality: 'الجنسية', dob: 'تاريخ الميلاد',
    club: 'النادي الحالي', freeAgent: 'لاعب حر', natTeam: 'المنتخب', mainPos: 'المركز الأساسي', otherPos: 'مراكز أخرى', prefFoot: 'القدم المفضلة',
    profile: 'الملف', notes: 'ملاحظات الكشافة', video: 'شاهد اللقطات', tm: 'الملف في Transfermarkt', agent: 'وكيل معتمد من FIFA',
    foot_: { Right: 'اليمنى', Left: 'اليسرى', Both: 'كلتاهما' }, cat: { men: 'رجال', women: 'سيدات', youth: 'ناشئون', jewish: 'يهود' },
    season: 'موسم', apps: { zero: '{n} مباريات', one: 'مباراة واحدة', two: 'مباراتان', few: '{n} مباريات', many: '{n} مباراة', other: '{n} مباراة' }, min: 'دقيقة',
    goals: { zero: '{n} أهداف', one: 'هدف واحد', two: 'هدفان', few: '{n} أهداف', many: '{n} هدفًا', other: '{n} هدف' },
    assists: { zero: '{n} تمريرات حاسمة', one: 'تمريرة حاسمة', two: 'تمريرتان حاسمتان', few: '{n} تمريرات حاسمة', many: '{n} تمريرة حاسمة', other: '{n} تمريرة حاسمة' },
    natCur: '{c}', natFormer: '{c} (سابقًا)', natYouth: '{c} (فئات عمرية)', natFormerYouth: '{c} (فئات عمرية، سابقًا)',
    page: 'صفحة {p} من {n}', made: 'أُعدّ في {d}',
    title: 'التقرير الشهري', numbers: 'الشهر بالأرقام', mApps: 'مباريات', mMinutes: 'دقائق', mGoals: 'أهداف', mAssists: 'تمريرات حاسمة', soFar: 'حتى نهاية الشهر',
    matches: 'مباريات الشهر', date: 'التاريخ', match: 'المباراة', competition: 'المسابقة', colMin: 'د', colG: 'أهداف', colA: 'تمريرات',
    more: 'و{n} مباريات أخرى هذا الشهر', noMatches: 'لم تُسجَّل له مباريات لدينا هذا الشهر.', did: 'ما قمنا به هذا الشهر', next: 'الخطوة التالية', closing: 'دائمًا إلى جانبكم، فريق Gold A&S',
    total: 'المجموع', rows: { zero: '{n} صفوف', one: 'صف واحد', two: 'صفّان', few: '{n} صفوف', many: '{n} صفًا', other: '{n} صف' }, source: 'المصدر', paid: 'مدفوعة', expected: 'المتوقع', late: 'متأخرة',
    minutes: 'الدقائق', month: 'شهر', stage: 'المرحلة',
  },
  fa: {
    agency: 'آژانس فوتبال', player: 'بازیکن', age: 'سن', height: 'قد', foot: 'پا', position: 'پست', nationality: 'ملیت', dob: 'تاریخ تولد',
    club: 'باشگاه فعلی', freeAgent: 'بازیکن آزاد', natTeam: 'تیم ملی', mainPos: 'پست اصلی', otherPos: 'پست‌های دیگر', prefFoot: 'پای تخصصی',
    profile: 'مشخصات', notes: 'یادداشت‌های استعدادیابی', video: 'تماشای ویدیو', tm: 'صفحه Transfermarkt', agent: 'ایجنت دارای مجوز FIFA',
    foot_: { Right: 'راست', Left: 'چپ', Both: 'هر دو' }, cat: { men: 'مردان', women: 'زنان', youth: 'نوجوانان', jewish: 'یهودی' },
    season: 'فصل', apps: '{n} بازی', min: 'دقیقه', goals: '{n} گل', assists: '{n} پاس گل',
    natCur: '{c}', natFormer: '{c} (سابق)', natYouth: '{c} (رده‌های پایه)', natFormerYouth: '{c} (رده‌های پایه، سابق)',
    page: 'صفحه {p} از {n}', made: 'تهیه‌شده در {d}',
    title: 'گزارش ماهانه', numbers: 'ماه در یک نگاه', mApps: 'بازی', mMinutes: 'دقیقه', mGoals: 'گل', mAssists: 'پاس گل', soFar: 'تا پایان ماه',
    matches: 'بازی‌های این ماه', date: 'تاریخ', match: 'بازی', competition: 'رقابت', colMin: 'دقیقه', colG: 'گل', colA: 'پاس',
    more: 'و {n} بازی دیگر در این ماه', noMatches: 'این ماه بازی‌ای از او نزد ما ثبت نشده است.', did: 'کارهای ما در این ماه', next: 'قدم بعدی', closing: 'همیشه در کنار شما، تیم Gold A&S',
    total: 'جمع', rows: '{n} ردیف', source: 'منبع', paid: 'پرداخت‌شده', expected: 'مورد انتظار', late: 'معوق',
    minutes: 'دقیقه', month: 'ماه', stage: 'مرحله',
  },
  ru: {
    agency: 'Футбольное агентство', player: 'Игрок', age: 'Возраст', height: 'Рост', foot: 'Нога', position: 'Позиция', nationality: 'Гражданство', dob: 'Дата рождения',
    club: 'Текущий клуб', freeAgent: 'Свободный агент', natTeam: 'Сборная', mainPos: 'Основная позиция', otherPos: 'Другие позиции', prefFoot: 'Рабочая нога',
    profile: 'Профиль', notes: 'Заметки скаутов', video: 'Смотреть видео', tm: 'Профиль Transfermarkt', agent: 'Лицензированный агент FIFA',
    foot_: { Right: 'Правая', Left: 'Левая', Both: 'Обе' }, cat: { men: 'Мужчины', women: 'Женщины', youth: 'Молодёжь', jewish: 'Еврейская лига' },
    season: 'Сезон', apps: { one: '{n} матч', few: '{n} матча', many: '{n} матчей', other: '{n} матча' }, min: 'мин',
    goals: { one: '{n} гол', few: '{n} гола', many: '{n} голов', other: '{n} гола' }, assists: { one: '{n} передача', few: '{n} передачи', many: '{n} передач', other: '{n} передачи' },
    natCur: '{c}', natFormer: '{c} (ранее)', natYouth: '{c} (молодёжная)', natFormerYouth: '{c} (молодёжная, ранее)',
    page: 'Стр. {p} из {n}', made: 'Составлено {d}',
    title: 'Ежемесячный отчёт', numbers: 'Месяц в цифрах', mApps: 'Матчи', mMinutes: 'Минуты', mGoals: 'Голы', mAssists: 'Передачи', soFar: 'на конец месяца',
    matches: 'Матчи месяца', date: 'Дата', match: 'Матч', competition: 'Турнир', colMin: 'Мин', colG: 'Голы', colA: 'Пер.',
    more: 'и ещё матчей в этом месяце: {n}', noMatches: 'В этом месяце у нас не записано его матчей.', did: 'Что мы сделали в этом месяце', next: 'Следующий шаг', closing: 'Всегда рядом, команда Gold A&S',
    total: 'Итого', rows: { one: '{n} строка', few: '{n} строки', many: '{n} строк', other: '{n} строки' }, source: 'Источник', paid: 'Оплачено', expected: 'Ожидается', late: 'Просрочено',
    minutes: 'Минуты', month: 'Месяц', stage: 'Этап',
  },
  uk: {
    agency: 'Футбольна агенція', player: 'Гравець', age: 'Вік', height: 'Зріст', foot: 'Нога', position: 'Позиція', nationality: 'Громадянство', dob: 'Дата народження',
    club: 'Поточний клуб', freeAgent: 'Вільний агент', natTeam: 'Збірна', mainPos: 'Основна позиція', otherPos: 'Інші позиції', prefFoot: 'Робоча нога',
    profile: 'Профіль', notes: 'Нотатки скаутів', video: 'Дивитися відео', tm: 'Профіль Transfermarkt', agent: 'Ліцензований агент FIFA',
    foot_: { Right: 'Права', Left: 'Ліва', Both: 'Обидві' }, cat: { men: 'Чоловіки', women: 'Жінки', youth: 'Молодь', jewish: 'Єврейська ліга' },
    season: 'Сезон', apps: { one: '{n} матч', few: '{n} матчі', many: '{n} матчів', other: '{n} матчу' }, min: 'хв',
    goals: { one: '{n} гол', few: '{n} голи', many: '{n} голів', other: '{n} гола' }, assists: { one: '{n} передача', few: '{n} передачі', many: '{n} передач', other: '{n} передачі' },
    natCur: '{c}', natFormer: '{c} (раніше)', natYouth: '{c} (молодіжна)', natFormerYouth: '{c} (молодіжна, раніше)',
    page: 'Стор. {p} з {n}', made: 'Складено {d}',
    title: 'Щомісячний звіт', numbers: 'Місяць у цифрах', mApps: 'Матчі', mMinutes: 'Хвилини', mGoals: 'Голи', mAssists: 'Передачі', soFar: 'на кінець місяця',
    matches: 'Матчі місяця', date: 'Дата', match: 'Матч', competition: 'Турнір', colMin: 'Хв', colG: 'Голи', colA: 'Пер.',
    more: 'і ще матчів цього місяця: {n}', noMatches: 'Цього місяця в нас не записано його матчів.', did: 'Що ми зробили цього місяця', next: 'Наступний крок', closing: 'Завжди поруч, команда Gold A&S',
    total: 'Разом', rows: { one: '{n} рядок', few: '{n} рядки', many: '{n} рядків', other: '{n} рядка' }, source: 'Джерело', paid: 'Сплачено', expected: 'Очікується', late: 'Прострочено',
    minutes: 'Хвилини', month: 'Місяць', stage: 'Етап',
  },
  fr: {
    agency: 'Agence de football', player: 'Joueur', age: 'Âge', height: 'Taille', foot: 'Pied', position: 'Poste', nationality: 'Nationalité', dob: 'Date de naissance',
    club: 'Club actuel', freeAgent: 'Libre', natTeam: 'Sélection nationale', mainPos: 'Poste principal', otherPos: 'Autres postes', prefFoot: 'Pied fort',
    profile: 'Profil', notes: 'Notes de scouting', video: 'Voir les vidéos', tm: 'Profil Transfermarkt', agent: 'Agent licencié FIFA',
    foot_: { Right: 'Droit', Left: 'Gauche', Both: 'Les deux' }, cat: { men: 'Hommes', women: 'Femmes', youth: 'Jeunes', jewish: 'Juifs' },
    season: 'Saison', apps: om('{n} match', '{n} matchs'), min: 'min', goals: om('{n} but', '{n} buts'), assists: om('{n} passe décisive', '{n} passes décisives'),
    natCur: '{c}', natFormer: '{c} (ancien)', natYouth: '{c} (jeunes)', natFormerYouth: '{c} (jeunes, ancien)',
    page: 'Page {p} sur {n}', made: 'Établi le {d}',
    title: 'Rapport mensuel', numbers: 'Le mois en chiffres', mApps: 'Matchs', mMinutes: 'Minutes', mGoals: 'Buts', mAssists: 'Passes déc.', soFar: 'à la fin du mois',
    matches: 'Les matchs du mois', date: 'Date', match: 'Match', competition: 'Compétition', colMin: 'Min', colG: 'Buts', colA: 'Passes',
    more: 'et {n} autres matchs ce mois-ci', noMatches: 'Aucun de ses matchs n’a été enregistré ce mois-ci.', did: 'Ce que nous avons fait ce mois-ci', next: 'La prochaine étape', closing: 'Toujours à vos côtés, l’équipe Gold A&S',
    total: 'Total', rows: { one: '{n} ligne', other: '{n} lignes' }, source: 'Source', paid: 'Payé', expected: 'Attendu', late: 'En retard',
    minutes: 'Minutes', month: 'Mois', stage: 'Étape',
  },
  es: {
    agency: 'Agencia de fútbol', player: 'Jugador', age: 'Edad', height: 'Altura', foot: 'Pie', position: 'Posición', nationality: 'Nacionalidad', dob: 'Fecha de nacimiento',
    club: 'Club actual', freeAgent: 'Agente libre', natTeam: 'Selección', mainPos: 'Posición principal', otherPos: 'Otras posiciones', prefFoot: 'Pie hábil',
    profile: 'Perfil', notes: 'Notas de scouting', video: 'Ver vídeos', tm: 'Perfil en Transfermarkt', agent: 'Agente con licencia FIFA',
    foot_: { Right: 'Derecho', Left: 'Izquierdo', Both: 'Ambos' }, cat: { men: 'Masculino', women: 'Femenino', youth: 'Juveniles', jewish: 'Judíos' },
    season: 'Temporada', apps: om('{n} partido', '{n} partidos'), min: 'min', goals: om('{n} gol', '{n} goles'), assists: om('{n} asistencia', '{n} asistencias'),
    natCur: '{c}', natFormer: '{c} (anterior)', natYouth: '{c} (categorías inferiores)', natFormerYouth: '{c} (categorías inferiores, anterior)',
    page: 'Página {p} de {n}', made: 'Elaborado el {d}',
    title: 'Informe mensual', numbers: 'El mes en cifras', mApps: 'Partidos', mMinutes: 'Minutos', mGoals: 'Goles', mAssists: 'Asistencias', soFar: 'hasta fin de mes',
    matches: 'Los partidos del mes', date: 'Fecha', match: 'Partido', competition: 'Competición', colMin: 'Min', colG: 'Goles', colA: 'Asist.',
    more: 'y {n} partidos más este mes', noMatches: 'Este mes no tenemos registrados partidos suyos.', did: 'Lo que hicimos este mes', next: 'El próximo paso', closing: 'Siempre a vuestro lado, el equipo de Gold A&S',
    total: 'Total', rows: { one: '{n} fila', other: '{n} filas' }, source: 'Fuente', paid: 'Pagado', expected: 'Previsto', late: 'Atrasado',
    minutes: 'Minutos', month: 'Mes', stage: 'Etapa',
  },
  pt: {
    agency: 'Agência de futebol', player: 'Jogador', age: 'Idade', height: 'Altura', foot: 'Pé', position: 'Posição', nationality: 'Nacionalidade', dob: 'Data de nascimento',
    club: 'Clube atual', freeAgent: 'Sem clube', natTeam: 'Seleção', mainPos: 'Posição principal', otherPos: 'Outras posições', prefFoot: 'Pé preferido',
    profile: 'Perfil', notes: 'Notas de observação', video: 'Ver vídeos', tm: 'Perfil no Transfermarkt', agent: 'Agente licenciado pela FIFA',
    foot_: { Right: 'Direito', Left: 'Esquerdo', Both: 'Ambos' }, cat: { men: 'Masculino', women: 'Feminino', youth: 'Base', jewish: 'Judeus' },
    season: 'Temporada', apps: om('{n} jogo', '{n} jogos'), min: 'min', goals: om('{n} gol', '{n} gols'), assists: om('{n} assistência', '{n} assistências'),
    natCur: '{c}', natFormer: '{c} (anteriormente)', natYouth: '{c} (base)', natFormerYouth: '{c} (base, anteriormente)',
    page: 'Página {p} de {n}', made: 'Gerado em {d}',
    title: 'Relatório mensal', numbers: 'O mês em números', mApps: 'Jogos', mMinutes: 'Minutos', mGoals: 'Gols', mAssists: 'Assistências', soFar: 'até o fim do mês',
    matches: 'Os jogos do mês', date: 'Data', match: 'Jogo', competition: 'Competição', colMin: 'Min', colG: 'Gols', colA: 'Assist.',
    more: 'e mais {n} jogos neste mês', noMatches: 'Não temos jogos dele registrados neste mês.', did: 'O que fizemos neste mês', next: 'O próximo passo', closing: 'Sempre ao seu lado, a equipe Gold A&S',
    total: 'Total', rows: { one: '{n} linha', other: '{n} linhas' }, source: 'Origem', paid: 'Pago', expected: 'Previsto', late: 'Atrasado',
    minutes: 'Minutos', month: 'Mês', stage: 'Etapa',
  },
  de: {
    agency: 'Fußballagentur', player: 'Spieler', age: 'Alter', height: 'Größe', foot: 'Fuß', position: 'Position', nationality: 'Nationalität', dob: 'Geburtsdatum',
    club: 'Aktueller Verein', freeAgent: 'Vereinslos', natTeam: 'Nationalteam', mainPos: 'Hauptposition', otherPos: 'Weitere Positionen', prefFoot: 'Starker Fuß',
    profile: 'Profil', notes: 'Scouting-Notizen', video: 'Videos ansehen', tm: 'Transfermarkt-Profil', agent: 'FIFA-lizenzierter Spielervermittler',
    foot_: { Right: 'Rechts', Left: 'Links', Both: 'Beidfüßig' }, cat: { men: 'Herren', women: 'Frauen', youth: 'Jugend', jewish: 'Jüdisch' },
    season: 'Saison', apps: om('{n} Spiel', '{n} Spiele'), min: 'Min.', goals: om('{n} Tor', '{n} Tore'), assists: om('{n} Vorlage', '{n} Vorlagen'),
    natCur: '{c}', natFormer: '{c} (ehemals)', natYouth: '{c} (Nachwuchs)', natFormerYouth: '{c} (Nachwuchs, ehemals)',
    page: 'Seite {p} von {n}', made: 'Erstellt am {d}',
    title: 'Monatsbericht', numbers: 'Der Monat in Zahlen', mApps: 'Spiele', mMinutes: 'Minuten', mGoals: 'Tore', mAssists: 'Vorlagen', soFar: 'bis Monatsende',
    matches: 'Die Spiele des Monats', date: 'Datum', match: 'Spiel', competition: 'Wettbewerb', colMin: 'Min.', colG: 'Tore', colA: 'Vorl.',
    more: 'und {n} weitere Spiele in diesem Monat', noMatches: 'In diesem Monat sind bei uns keine Spiele von ihm erfasst.', did: 'Was wir diesen Monat getan haben', next: 'Der nächste Schritt', closing: 'Immer an Ihrer Seite, Ihr Gold A&S Team',
    total: 'Gesamt', rows: { one: '{n} Zeile', other: '{n} Zeilen' }, source: 'Quelle', paid: 'Bezahlt', expected: 'Erwartet', late: 'Überfällig',
    minutes: 'Minuten', month: 'Monat', stage: 'Phase',
  },
  it: {
    agency: 'Agenzia calcistica', player: 'Giocatore', age: 'Età', height: 'Altezza', foot: 'Piede', position: 'Ruolo', nationality: 'Nazionalità', dob: 'Data di nascita',
    club: 'Club attuale', freeAgent: 'Svincolato', natTeam: 'Nazionale', mainPos: 'Ruolo principale', otherPos: 'Altri ruoli', prefFoot: 'Piede preferito',
    profile: 'Profilo', notes: 'Note di scouting', video: 'Guarda i video', tm: 'Profilo Transfermarkt', agent: 'Agente con licenza FIFA',
    foot_: { Right: 'Destro', Left: 'Sinistro', Both: 'Entrambi' }, cat: { men: 'Maschile', women: 'Femminile', youth: 'Giovanili', jewish: 'Ebraico' },
    season: 'Stagione', apps: om('{n} partita', '{n} partite'), min: 'min', goals: om('{n} gol', '{n} gol'), assists: om('{n} assist', '{n} assist'),
    natCur: '{c}', natFormer: '{c} (in passato)', natYouth: '{c} (giovanili)', natFormerYouth: '{c} (giovanili, in passato)',
    page: 'Pagina {p} di {n}', made: 'Redatto il {d}',
    title: 'Report mensile', numbers: 'Il mese in numeri', mApps: 'Partite', mMinutes: 'Minuti', mGoals: 'Gol', mAssists: 'Assist', soFar: 'a fine mese',
    matches: 'Le partite del mese', date: 'Data', match: 'Partita', competition: 'Competizione', colMin: 'Min', colG: 'Gol', colA: 'Assist',
    more: 'e altre {n} partite questo mese', noMatches: 'Questo mese non abbiamo registrato sue partite.', did: 'Cosa abbiamo fatto questo mese', next: 'Il prossimo passo', closing: 'Sempre al vostro fianco, il team Gold A&S',
    total: 'Totale', rows: { one: '{n} riga', other: '{n} righe' }, source: 'Fonte', paid: 'Pagato', expected: 'Previsto', late: 'In ritardo',
    minutes: 'Minuti', month: 'Mese', stage: 'Fase',
  },
  nl: {
    agency: 'Voetbalbureau', player: 'Speler', age: 'Leeftijd', height: 'Lengte', foot: 'Voet', position: 'Positie', nationality: 'Nationaliteit', dob: 'Geboortedatum',
    club: 'Huidige club', freeAgent: 'Transfervrij', natTeam: 'Nationaal team', mainPos: 'Hoofdpositie', otherPos: 'Andere posities', prefFoot: 'Voorkeursvoet',
    profile: 'Profiel', notes: 'Scoutingnotities', video: "Bekijk video's", tm: 'Transfermarkt-profiel', agent: 'Door FIFA gelicentieerd zaakwaarnemer',
    foot_: { Right: 'Rechts', Left: 'Links', Both: 'Tweebenig' }, cat: { men: 'Heren', women: 'Vrouwen', youth: 'Jeugd', jewish: 'Joods' },
    season: 'Seizoen', apps: om('{n} wedstrijd', '{n} wedstrijden'), min: 'min', goals: om('{n} doelpunt', '{n} doelpunten'), assists: om('{n} assist', '{n} assists'),
    natCur: '{c}', natFormer: '{c} (voorheen)', natYouth: '{c} (jeugd)', natFormerYouth: '{c} (jeugd, voorheen)',
    page: 'Pagina {p} van {n}', made: 'Opgesteld op {d}',
    title: 'Maandrapport', numbers: 'De maand in cijfers', mApps: 'Wedstrijden', mMinutes: 'Minuten', mGoals: 'Doelpunten', mAssists: 'Assists', soFar: 'tot het einde van de maand',
    matches: 'De wedstrijden van de maand', date: 'Datum', match: 'Wedstrijd', competition: 'Competitie', colMin: 'Min', colG: 'Goals', colA: 'Assists',
    more: 'en nog {n} wedstrijden deze maand', noMatches: 'Deze maand zijn er bij ons geen wedstrijden van hem vastgelegd.', did: 'Wat we deze maand deden', next: 'De volgende stap', closing: 'Altijd aan jullie zijde, het Gold A&S-team',
    total: 'Totaal', rows: { one: '{n} rij', other: '{n} rijen' }, source: 'Bron', paid: 'Betaald', expected: 'Verwacht', late: 'Te laat',
    minutes: 'Minuten', month: 'Maand', stage: 'Fase',
  },
  ro: {
    agency: 'Agenție de fotbal', player: 'Jucător', age: 'Vârstă', height: 'Înălțime', foot: 'Picior', position: 'Post', nationality: 'Naționalitate', dob: 'Data nașterii',
    club: 'Clubul actual', freeAgent: 'Liber de contract', natTeam: 'Echipa națională', mainPos: 'Post principal', otherPos: 'Alte posturi', prefFoot: 'Piciorul de bază',
    profile: 'Profil', notes: 'Note de scouting', video: 'Vezi videoclipuri', tm: 'Profil Transfermarkt', agent: 'Agent licențiat FIFA',
    foot_: { Right: 'Drept', Left: 'Stâng', Both: 'Ambele' }, cat: { men: 'Masculin', women: 'Feminin', youth: 'Juniori', jewish: 'Evrei' },
    season: 'Sezon', apps: { one: '{n} meci', few: '{n} meciuri', other: '{n} de meciuri' }, min: 'min',
    goals: { one: '{n} gol', few: '{n} goluri', other: '{n} de goluri' }, assists: { one: '{n} pasă decisivă', few: '{n} pase decisive', other: '{n} de pase decisive' },
    natCur: '{c}', natFormer: '{c} (anterior)', natYouth: '{c} (tineret)', natFormerYouth: '{c} (tineret, anterior)',
    page: 'Pagina {p} din {n}', made: 'Întocmit la {d}',
    title: 'Raport lunar', numbers: 'Luna în cifre', mApps: 'Meciuri', mMinutes: 'Minute', mGoals: 'Goluri', mAssists: 'Pase decisive', soFar: 'la sfârșitul lunii',
    matches: 'Meciurile lunii', date: 'Data', match: 'Meci', competition: 'Competiție', colMin: 'Min', colG: 'Gol.', colA: 'Pase',
    more: 'și încă {n} meciuri luna aceasta', noMatches: 'Luna aceasta nu avem înregistrate meciuri ale lui.', did: 'Ce am făcut luna aceasta', next: 'Următorul pas', closing: 'Mereu alături de voi, echipa Gold A&S',
    total: 'Total', rows: { one: '{n} rând', few: '{n} rânduri', other: '{n} de rânduri' }, source: 'Sursă', paid: 'Plătit', expected: 'Așteptat', late: 'Întârziat',
    minutes: 'Minute', month: 'Lună', stage: 'Etapă',
  },
  tr: {
    agency: 'Futbol Ajansı', player: 'Oyuncu', age: 'Yaş', height: 'Boy', foot: 'Ayak', position: 'Mevki', nationality: 'Uyruk', dob: 'Doğum tarihi',
    club: 'Mevcut kulüp', freeAgent: 'Serbest oyuncu', natTeam: 'Milli takım', mainPos: 'Ana mevki', otherPos: 'Diğer mevkiler', prefFoot: 'Kullandığı ayak',
    profile: 'Profil', notes: 'Scout notları', video: 'Videoları izle', tm: 'Transfermarkt profili', agent: 'FIFA lisanslı menajer',
    foot_: { Right: 'Sağ', Left: 'Sol', Both: 'İki ayak' }, cat: { men: 'Erkekler', women: 'Kadınlar', youth: 'Altyapı', jewish: 'Yahudi' },
    season: 'Sezon', apps: '{n} maç', min: 'dk', goals: '{n} gol', assists: '{n} asist',
    natCur: '{c}', natFormer: '{c} (eski)', natYouth: '{c} (genç)', natFormerYouth: '{c} (genç, eski)',
    page: 'Sayfa {p} / {n}', made: 'Hazırlanma: {d}',
    title: 'Aylık rapor', numbers: 'Rakamlarla ay', mApps: 'Maç', mMinutes: 'Dakika', mGoals: 'Gol', mAssists: 'Asist', soFar: 'ay sonu itibarıyla',
    matches: 'Ayın maçları', date: 'Tarih', match: 'Maç', competition: 'Turnuva', colMin: 'Dk', colG: 'Gol', colA: 'Asist',
    more: 've bu ay {n} maç daha', noMatches: 'Bu ay kayıtlarımızda onun bir maçı yok.', did: 'Bu ay yaptıklarımız', next: 'Sonraki adım', closing: 'Her zaman yanınızda, Gold A&S ekibi',
    total: 'Toplam', rows: '{n} satır', source: 'Kaynak', paid: 'Ödendi', expected: 'Beklenen', late: 'Gecikmiş',
    minutes: 'Dakika', month: 'Ay', stage: 'Aşama',
  },
  el: {
    agency: 'Ποδοσφαιρικό πρακτορείο', player: 'Παίκτης', age: 'Ηλικία', height: 'Ύψος', foot: 'Πόδι', position: 'Θέση', nationality: 'Εθνικότητα', dob: 'Ημερομηνία γέννησης',
    club: 'Τρέχουσα ομάδα', freeAgent: 'Ελεύθερος', natTeam: 'Εθνική ομάδα', mainPos: 'Κύρια θέση', otherPos: 'Άλλες θέσεις', prefFoot: 'Δυνατό πόδι',
    profile: 'Προφίλ', notes: 'Σημειώσεις σκάουτινγκ', video: 'Δείτε βίντεο', tm: 'Προφίλ Transfermarkt', agent: 'Αδειούχος ατζέντης FIFA',
    foot_: { Right: 'Δεξί', Left: 'Αριστερό', Both: 'Και τα δύο' }, cat: { men: 'Άνδρες', women: 'Γυναίκες', youth: 'Νέοι', jewish: 'Εβραίοι' },
    season: 'Σεζόν', apps: om('{n} αγώνας', '{n} αγώνες'), min: 'λεπτά', goals: om('{n} γκολ', '{n} γκολ'), assists: om('{n} ασίστ', '{n} ασίστ'),
    natCur: '{c}', natFormer: '{c} (πρώην)', natYouth: '{c} (μικρές εθνικές)', natFormerYouth: '{c} (μικρές εθνικές, πρώην)',
    page: 'Σελίδα {p} από {n}', made: 'Συντάχθηκε στις {d}',
    title: 'Μηνιαία αναφορά', numbers: 'Ο μήνας σε αριθμούς', mApps: 'Αγώνες', mMinutes: 'Λεπτά', mGoals: 'Γκολ', mAssists: 'Ασίστ', soFar: 'μέχρι το τέλος του μήνα',
    matches: 'Οι αγώνες του μήνα', date: 'Ημ/νία', match: 'Αγώνας', competition: 'Διοργάνωση', colMin: 'Λεπ.', colG: 'Γκολ', colA: 'Ασίστ',
    more: 'και {n} ακόμη αγώνες αυτόν τον μήνα', noMatches: 'Αυτόν τον μήνα δεν έχουν καταγραφεί αγώνες του.', did: 'Τι κάναμε αυτόν τον μήνα', next: 'Το επόμενο βήμα', closing: 'Πάντα στο πλευρό σας, η ομάδα της Gold A&S',
    total: 'Σύνολο', rows: { one: '{n} γραμμή', other: '{n} γραμμές' }, source: 'Πηγή', paid: 'Πληρώθηκε', expected: 'Αναμενόμενο', late: 'Καθυστερεί',
    minutes: 'Λεπτά', month: 'Μήνας', stage: 'Στάδιο',
  },
  am: {
    agency: 'የእግር ኳስ ኤጀንሲ', player: 'ተጫዋች', age: 'ዕድሜ', height: 'ቁመት', foot: 'እግር', position: 'ቦታ', nationality: 'ዜግነት', dob: 'የትውልድ ቀን',
    club: 'የአሁኑ ክለብ', freeAgent: 'ነጻ ተጫዋች', natTeam: 'ብሔራዊ ቡድን', mainPos: 'ዋና ቦታ', otherPos: 'ሌሎች ቦታዎች', prefFoot: 'ተመራጭ እግር',
    profile: 'መገለጫ', notes: 'የስካውት ማስታወሻዎች', video: 'ቪዲዮዎችን ይመልከቱ', tm: 'የTransfermarkt መገለጫ', agent: 'በFIFA ፈቃድ ያለው ወኪል',
    foot_: { Right: 'ቀኝ', Left: 'ግራ', Both: 'ሁለቱም' }, cat: { men: 'ወንዶች', women: 'ሴቶች', youth: 'ወጣቶች', jewish: 'አይሁድ' },
    season: 'የውድድር ዘመን', apps: '{n} ጨዋታ', min: 'ደቂቃ', goals: '{n} ጎል', assists: '{n} አሲስት',
    natCur: '{c}', natFormer: '{c} (የቀድሞ)', natYouth: '{c} (ወጣቶች)', natFormerYouth: '{c} (ወጣቶች፣ የቀድሞ)',
    page: 'ገጽ {p} ከ{n}', made: 'የተዘጋጀበት ቀን፦ {d}',
    title: 'ወርሃዊ ሪፖርት', numbers: 'ወሩ በቁጥሮች', mApps: 'ጨዋታዎች', mMinutes: 'ደቂቃዎች', mGoals: 'ጎሎች', mAssists: 'አሲስቶች', soFar: 'እስከ ወሩ መጨረሻ',
    matches: 'የወሩ ጨዋታዎች', date: 'ቀን', match: 'ጨዋታ', competition: 'ውድድር', colMin: 'ደቂቃ', colG: 'ጎል', colA: 'አሲስት',
    more: 'እና በዚህ ወር ሌሎች {n} ጨዋታዎች', noMatches: 'በዚህ ወር የእሱ ጨዋታ አልተመዘገበም።', did: 'በዚህ ወር የሠራነው', next: 'ቀጣዩ እርምጃ', closing: 'ሁልጊዜ ከጎናችሁ፣ የGold A&S ቡድን',
    total: 'ጠቅላላ', rows: '{n} ረድፍ', source: 'ምንጭ', paid: 'ተከፍሏል', expected: 'የሚጠበቅ', late: 'ዘግይቷል',
    minutes: 'ደቂቃዎች', month: 'ወር', stage: 'ደረጃ',
  },
  pl: {
    agency: 'Agencja piłkarska', player: 'Zawodnik', age: 'Wiek', height: 'Wzrost', foot: 'Noga', position: 'Pozycja', nationality: 'Obywatelstwo', dob: 'Data urodzenia',
    club: 'Obecny klub', freeAgent: 'Wolny zawodnik', natTeam: 'Reprezentacja', mainPos: 'Pozycja główna', otherPos: 'Inne pozycje', prefFoot: 'Lepsza noga',
    profile: 'Profil', notes: 'Notatki skautów', video: 'Zobacz wideo', tm: 'Profil Transfermarkt', agent: 'Agent z licencją FIFA',
    foot_: { Right: 'Prawa', Left: 'Lewa', Both: 'Obie' }, cat: { men: 'Mężczyźni', women: 'Kobiety', youth: 'Młodzież', jewish: 'Żydowska' },
    season: 'Sezon', apps: { one: '{n} mecz', few: '{n} mecze', many: '{n} meczów', other: '{n} meczu' }, min: 'min',
    goals: { one: '{n} gol', few: '{n} gole', many: '{n} goli', other: '{n} gola' }, assists: { one: '{n} asysta', few: '{n} asysty', many: '{n} asyst', other: '{n} asysty' },
    natCur: '{c}', natFormer: '{c} (dawniej)', natYouth: '{c} (młodzieżowa)', natFormerYouth: '{c} (młodzieżowa, dawniej)',
    page: 'Strona {p} z {n}', made: 'Sporządzono {d}',
    title: 'Raport miesięczny', numbers: 'Miesiąc w liczbach', mApps: 'Mecze', mMinutes: 'Minuty', mGoals: 'Gole', mAssists: 'Asysty', soFar: 'do końca miesiąca',
    matches: 'Mecze miesiąca', date: 'Data', match: 'Mecz', competition: 'Rozgrywki', colMin: 'Min', colG: 'Gole', colA: 'Asysty',
    more: 'i jeszcze meczów w tym miesiącu: {n}', noMatches: 'W tym miesiącu nie mamy zapisanych jego meczów.', did: 'Co zrobiliśmy w tym miesiącu', next: 'Następny krok', closing: 'Zawsze przy Was, zespół Gold A&S',
    total: 'Razem', rows: { one: '{n} wiersz', few: '{n} wiersze', many: '{n} wierszy', other: '{n} wiersza' }, source: 'Źródło', paid: 'Zapłacono', expected: 'Oczekiwane', late: 'Po terminie',
    minutes: 'Minuty', month: 'Miesiąc', stage: 'Etap',
  },
  cs: {
    agency: 'Fotbalová agentura', player: 'Hráč', age: 'Věk', height: 'Výška', foot: 'Noha', position: 'Pozice', nationality: 'Státní občanství', dob: 'Datum narození',
    club: 'Současný klub', freeAgent: 'Volný hráč', natTeam: 'Reprezentace', mainPos: 'Hlavní pozice', otherPos: 'Další pozice', prefFoot: 'Silnější noha',
    profile: 'Profil', notes: 'Poznámky skautů', video: 'Zhlédnout videa', tm: 'Profil na Transfermarktu', agent: 'Agent s licencí FIFA',
    foot_: { Right: 'Pravá', Left: 'Levá', Both: 'Obě' }, cat: { men: 'Muži', women: 'Ženy', youth: 'Mládež', jewish: 'Židovská' },
    season: 'Sezóna', apps: { one: '{n} zápas', few: '{n} zápasy', many: '{n} zápasu', other: '{n} zápasů' }, min: 'min',
    goals: { one: '{n} gól', few: '{n} góly', many: '{n} gólu', other: '{n} gólů' }, assists: { one: '{n} asistence', few: '{n} asistence', many: '{n} asistence', other: '{n} asistencí' },
    natCur: '{c}', natFormer: '{c} (dříve)', natYouth: '{c} (mládež)', natFormerYouth: '{c} (mládež, dříve)',
    page: 'Strana {p} z {n}', made: 'Vypracováno {d}',
    title: 'Měsíční zpráva', numbers: 'Měsíc v číslech', mApps: 'Zápasy', mMinutes: 'Minuty', mGoals: 'Góly', mAssists: 'Asistence', soFar: 'ke konci měsíce',
    matches: 'Zápasy měsíce', date: 'Datum', match: 'Zápas', competition: 'Soutěž', colMin: 'Min', colG: 'Góly', colA: 'Asist.',
    more: 'a další zápasy tento měsíc: {n}', noMatches: 'Tento měsíc u nás nemá zapsané žádné zápasy.', did: 'Co jsme tento měsíc udělali', next: 'Další krok', closing: 'Vždy na vaší straně, tým Gold A&S',
    total: 'Celkem', rows: { one: '{n} řádek', few: '{n} řádky', many: '{n} řádku', other: '{n} řádků' }, source: 'Zdroj', paid: 'Zaplaceno', expected: 'Očekáváno', late: 'Po splatnosti',
    minutes: 'Minuty', month: 'Měsíc', stage: 'Fáze',
  },
  sr: {
    agency: 'Fudbalska agencija', player: 'Igrač', age: 'Godine', height: 'Visina', foot: 'Noga', position: 'Pozicija', nationality: 'Državljanstvo', dob: 'Datum rođenja',
    club: 'Trenutni klub', freeAgent: 'Slobodan igrač', natTeam: 'Reprezentacija', mainPos: 'Glavna pozicija', otherPos: 'Ostale pozicije', prefFoot: 'Bolja noga',
    profile: 'Profil', notes: 'Skautske beleške', video: 'Pogledaj snimke', tm: 'Profil na Transfermarkt-u', agent: 'Agent sa FIFA licencom',
    foot_: { Right: 'Desna', Left: 'Leva', Both: 'Obe' }, cat: { men: 'Muškarci', women: 'Žene', youth: 'Omladina', jewish: 'Jevrejska' },
    season: 'Sezona', apps: { one: '{n} utakmica', few: '{n} utakmice', other: '{n} utakmica' }, min: 'min',
    goals: { one: '{n} gol', few: '{n} gola', other: '{n} golova' }, assists: { one: '{n} asistencija', few: '{n} asistencije', other: '{n} asistencija' },
    natCur: '{c}', natFormer: '{c} (ranije)', natYouth: '{c} (mlada reprezentacija)', natFormerYouth: '{c} (mlada reprezentacija, ranije)',
    page: 'Strana {p} od {n}', made: 'Sastavljeno {d}',
    title: 'Mesečni izveštaj', numbers: 'Mesec u brojkama', mApps: 'Utakmice', mMinutes: 'Minuti', mGoals: 'Golovi', mAssists: 'Asistencije', soFar: 'do kraja meseca',
    matches: 'Utakmice meseca', date: 'Datum', match: 'Utakmica', competition: 'Takmičenje', colMin: 'Min', colG: 'Gol.', colA: 'Asist.',
    more: 'i još utakmica ovog meseca: {n}', noMatches: 'Ovog meseca kod nas nema zabeleženih njegovih utakmica.', did: 'Šta smo uradili ovog meseca', next: 'Sledeći korak', closing: 'Uvek uz vas, tim Gold A&S',
    total: 'Ukupno', rows: { one: '{n} red', few: '{n} reda', other: '{n} redova' }, source: 'Izvor', paid: 'Plaćeno', expected: 'Očekivano', late: 'Kasni',
    minutes: 'Minuti', month: 'Mesec', stage: 'Faza',
  },
  hr: {
    agency: 'Nogometna agencija', player: 'Igrač', age: 'Dob', height: 'Visina', foot: 'Noga', position: 'Pozicija', nationality: 'Državljanstvo', dob: 'Datum rođenja',
    club: 'Trenutačni klub', freeAgent: 'Slobodan igrač', natTeam: 'Reprezentacija', mainPos: 'Glavna pozicija', otherPos: 'Ostale pozicije', prefFoot: 'Bolja noga',
    profile: 'Profil', notes: 'Skautske bilješke', video: 'Pogledaj snimke', tm: 'Profil na Transfermarktu', agent: 'Agent s FIFA licencom',
    foot_: { Right: 'Desna', Left: 'Lijeva', Both: 'Obje' }, cat: { men: 'Muškarci', women: 'Žene', youth: 'Mladi', jewish: 'Židovska' },
    season: 'Sezona', apps: { one: '{n} utakmica', few: '{n} utakmice', other: '{n} utakmica' }, min: 'min',
    goals: { one: '{n} gol', few: '{n} gola', other: '{n} golova' }, assists: { one: '{n} asistencija', few: '{n} asistencije', other: '{n} asistencija' },
    natCur: '{c}', natFormer: '{c} (prije)', natYouth: '{c} (mlada reprezentacija)', natFormerYouth: '{c} (mlada reprezentacija, prije)',
    page: 'Stranica {p} od {n}', made: 'Sastavljeno {d}',
    title: 'Mjesečno izvješće', numbers: 'Mjesec u brojkama', mApps: 'Utakmice', mMinutes: 'Minute', mGoals: 'Golovi', mAssists: 'Asistencije', soFar: 'do kraja mjeseca',
    matches: 'Utakmice mjeseca', date: 'Datum', match: 'Utakmica', competition: 'Natjecanje', colMin: 'Min', colG: 'Gol.', colA: 'Asist.',
    more: 'i još utakmica ovog mjeseca: {n}', noMatches: 'Ovog mjeseca kod nas nema zabilježenih njegovih utakmica.', did: 'Što smo napravili ovog mjeseca', next: 'Sljedeći korak', closing: 'Uvijek uz vas, tim Gold A&S',
    total: 'Ukupno', rows: { one: '{n} redak', few: '{n} retka', other: '{n} redaka' }, source: 'Izvor', paid: 'Plaćeno', expected: 'Očekivano', late: 'Kasni',
    minutes: 'Minute', month: 'Mjesec', stage: 'Faza',
  },
  hu: {
    agency: 'Futballügynökség', player: 'Játékos', age: 'Életkor', height: 'Magasság', foot: 'Láb', position: 'Poszt', nationality: 'Állampolgárság', dob: 'Születési dátum',
    club: 'Jelenlegi klub', freeAgent: 'Szabadon igazolható', natTeam: 'Válogatott', mainPos: 'Fő poszt', otherPos: 'Egyéb posztok', prefFoot: 'Erősebb láb',
    profile: 'Profil', notes: 'Megfigyelői jegyzetek', video: 'Videók megtekintése', tm: 'Transfermarkt-profil', agent: 'FIFA-licences ügynök',
    foot_: { Right: 'Jobb', Left: 'Bal', Both: 'Mindkettő' }, cat: { men: 'Férfi', women: 'Női', youth: 'Utánpótlás', jewish: 'Zsidó' },
    season: 'Idény', apps: '{n} meccs', min: 'perc', goals: '{n} gól', assists: '{n} gólpassz',
    natCur: '{c}', natFormer: '{c} (korábban)', natYouth: '{c} (utánpótlás)', natFormerYouth: '{c} (utánpótlás, korábban)',
    page: '{p}. oldal / {n}', made: 'Készült: {d}',
    title: 'Havi jelentés', numbers: 'A hónap számokban', mApps: 'Meccsek', mMinutes: 'Percek', mGoals: 'Gólok', mAssists: 'Gólpasszok', soFar: 'a hónap végéig',
    matches: 'A hónap meccsei', date: 'Dátum', match: 'Meccs', competition: 'Sorozat', colMin: 'Perc', colG: 'Gól', colA: 'Gp.',
    more: 'és még {n} meccs ebben a hónapban', noMatches: 'Ebben a hónapban nincs nálunk rögzített meccse.', did: 'Amit ebben a hónapban tettünk', next: 'A következő lépés', closing: 'Mindig Önök mellett, a Gold A&S csapata',
    total: 'Összesen', rows: '{n} sor', source: 'Forrás', paid: 'Kifizetve', expected: 'Várt', late: 'Késésben',
    minutes: 'Percek', month: 'Hónap', stage: 'Szakasz',
  },
  hi: {
    agency: 'फुटबॉल एजेंसी', player: 'खिलाड़ी', age: 'उम्र', height: 'कद', foot: 'पैर', position: 'पोज़िशन', nationality: 'राष्ट्रीयता', dob: 'जन्म तिथि',
    club: 'मौजूदा क्लब', freeAgent: 'फ्री एजेंट', natTeam: 'राष्ट्रीय टीम', mainPos: 'मुख्य पोज़िशन', otherPos: 'अन्य पोज़िशन', prefFoot: 'पसंदीदा पैर',
    profile: 'प्रोफ़ाइल', notes: 'स्काउटिंग नोट्स', video: 'वीडियो देखें', tm: 'Transfermarkt प्रोफ़ाइल', agent: 'FIFA लाइसेंस प्राप्त एजेंट',
    foot_: { Right: 'दायाँ', Left: 'बायाँ', Both: 'दोनों' }, cat: { men: 'पुरुष', women: 'महिला', youth: 'युवा', jewish: 'यहूदी' },
    season: 'सीज़न', apps: '{n} मैच', min: 'मिनट', goals: '{n} गोल', assists: '{n} असिस्ट',
    natCur: '{c}', natFormer: '{c} (पूर्व)', natYouth: '{c} (युवा टीम)', natFormerYouth: '{c} (युवा टीम, पूर्व)',
    page: 'पृष्ठ {p} / {n}', made: 'तैयार किया गया: {d}',
    title: 'मासिक रिपोर्ट', numbers: 'महीना आँकड़ों में', mApps: 'मैच', mMinutes: 'मिनट', mGoals: 'गोल', mAssists: 'असिस्ट', soFar: 'महीने के अंत तक',
    matches: 'इस महीने के मैच', date: 'तारीख', match: 'मैच', competition: 'प्रतियोगिता', colMin: 'मिनट', colG: 'गोल', colA: 'असिस्ट',
    more: 'और इस महीने {n} मैच और', noMatches: 'इस महीने हमारे पास उनका कोई मैच दर्ज नहीं है।', did: 'इस महीने हमने क्या किया', next: 'अगला कदम', closing: 'हमेशा आपके साथ, Gold A&S टीम',
    total: 'कुल', rows: { one: '{n} पंक्ति', other: '{n} पंक्तियाँ' }, source: 'स्रोत', paid: 'भुगतान हुआ', expected: 'अपेक्षित', late: 'देर से',
    minutes: 'मिनट', month: 'महीना', stage: 'चरण',
  },
  zh: {
    agency: '足球经纪公司', player: '球员', age: '年龄', height: '身高', foot: '惯用脚', position: '位置', nationality: '国籍', dob: '出生日期',
    club: '现效力俱乐部', freeAgent: '自由球员', natTeam: '国家队', mainPos: '主要位置', otherPos: '其他位置', prefFoot: '惯用脚',
    profile: '球员资料', notes: '球探笔记', video: '观看集锦', tm: 'Transfermarkt 资料', agent: 'FIFA 持证经纪人',
    foot_: { Right: '右脚', Left: '左脚', Both: '双脚' }, cat: { men: '男子', women: '女子', youth: '青年', jewish: '犹太' },
    season: '赛季', apps: '{n}场', min: '分钟', goals: '{n}球', assists: '{n}次助攻',
    natCur: '{c}', natFormer: '{c}（曾入选）', natYouth: '{c}（青年队）', natFormerYouth: '{c}（青年队，曾入选）',
    page: '第{p}页，共{n}页', made: '制作日期：{d}',
    title: '月度报告', numbers: '本月数据', mApps: '出场', mMinutes: '分钟', mGoals: '进球', mAssists: '助攻', soFar: '截至月底',
    matches: '本月比赛', date: '日期', match: '比赛', competition: '赛事', colMin: '分钟', colG: '进球', colA: '助攻',
    more: '本月另有{n}场比赛', noMatches: '本月我们没有记录到他的比赛。', did: '本月我们做了什么', next: '下一步', closing: '始终在您身边，Gold A&S 团队',
    total: '合计', rows: '{n}行', source: '来源', paid: '已付', expected: '预计', late: '逾期',
    minutes: '出场时间', month: '月', stage: '阶段',
  },
  ja: {
    agency: 'サッカーエージェンシー', player: '選手', age: '年齢', height: '身長', foot: '利き足', position: 'ポジション', nationality: '国籍', dob: '生年月日',
    club: '所属クラブ', freeAgent: 'フリー', natTeam: '代表', mainPos: '主なポジション', otherPos: 'その他のポジション', prefFoot: '利き足',
    profile: 'プロフィール', notes: 'スカウトメモ', video: '動画を見る', tm: 'Transfermarkt プロフィール', agent: 'FIFA 公認エージェント',
    foot_: { Right: '右', Left: '左', Both: '両足' }, cat: { men: '男子', women: '女子', youth: 'ユース', jewish: 'ユダヤ' },
    season: 'シーズン', apps: '{n}試合', min: '分', goals: '{n}得点', assists: '{n}アシスト',
    natCur: '{c}', natFormer: '{c}（元代表）', natYouth: '{c}（年代別）', natFormerYouth: '{c}（年代別・元代表）',
    page: '{p} / {n} ページ', made: '作成日：{d}',
    title: '月次レポート', numbers: '今月の数字', mApps: '試合', mMinutes: '出場時間', mGoals: '得点', mAssists: 'アシスト', soFar: '月末時点',
    matches: '今月の試合', date: '日付', match: '試合', competition: '大会', colMin: '分', colG: '得点', colA: 'アシスト',
    more: 'ほか今月{n}試合', noMatches: '今月、記録された試合はありません。', did: '今月の取り組み', next: '次のステップ', closing: 'いつもおそばに、Gold A&S チーム',
    total: '合計', rows: '{n}行', source: '出典', paid: '入金済み', expected: '予定', late: '遅延',
    minutes: '出場時間', month: '月', stage: 'ステージ',
  },
  ko: {
    agency: '축구 에이전시', player: '선수', age: '나이', height: '신장', foot: '주발', position: '포지션', nationality: '국적', dob: '생년월일',
    club: '현 소속 클럽', freeAgent: '자유계약 선수', natTeam: '국가대표', mainPos: '주 포지션', otherPos: '기타 포지션', prefFoot: '주발',
    profile: '프로필', notes: '스카우팅 노트', video: '영상 보기', tm: 'Transfermarkt 프로필', agent: 'FIFA 공인 에이전트',
    foot_: { Right: '오른발', Left: '왼발', Both: '양발' }, cat: { men: '남자', women: '여자', youth: '유소년', jewish: '유대인' },
    season: '시즌', apps: '{n}경기', min: '분', goals: '{n}골', assists: '{n}도움',
    natCur: '{c}', natFormer: '{c} (전 대표)', natYouth: '{c} (연령별 대표)', natFormerYouth: '{c} (연령별 대표, 전)',
    page: '{p} / {n} 페이지', made: '작성일: {d}',
    title: '월간 리포트', numbers: '숫자로 보는 한 달', mApps: '경기', mMinutes: '출전 시간', mGoals: '골', mAssists: '도움', soFar: '월말 기준',
    matches: '이달의 경기', date: '날짜', match: '경기', competition: '대회', colMin: '분', colG: '골', colA: '도움',
    more: '이달 {n}경기 더', noMatches: '이번 달 기록된 경기가 없습니다.', did: '이번 달 우리가 한 일', next: '다음 단계', closing: '언제나 곁에서, Gold A&S 팀',
    total: '합계', rows: '{n}행', source: '출처', paid: '입금 완료', expected: '예정', late: '지연',
    minutes: '출전 시간', month: '월', stage: '단계',
  },
};

/** The picture words of a language (he and en live in their own modules). */
const wordsOf = (lang) => W[lang] || null;
const docWordsOf = (lang) => DOC[lang] || null;
const captionOf = (lang) => CAPTION[lang] || null;

/** "Won 2-1 vs X" in a language other than he/en; '' for an unknown language. */
function resultPhrase(lang, k, score, opp) {
  const r = RESULT[lang];
  if (!r) return '';
  const w = r.w[k];
  if (!opp) return r.alone ? r.alone(k, w, score) : `${w} ${score}`;
  return r.with(k, w, score, opp);
}

// A word in a script that writes spaces between words gets an edge on its left,
// so "victory" is not found inside another word; a stem may go on to the right.
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SPACED = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;
function wordsRe(lists, { whole = [] } = {}) {
  const parts = [];
  for (const [lang, words] of Object.entries(lists)) {
    for (const w of words) {
      const e = escRe(w);
      if (!SPACED.test(w)) { parts.push(e); continue; }
      parts.push(whole.includes(lang) ? `(?<![\\p{L}])${e}(?![\\p{L}])` : `(?<![\\p{L}])${e}`);
    }
  }
  return new RegExp(parts.join('|'), 'iu');
}
const RESULT_WORD = wordsRe({ ...RESULT_MORE, ...Object.fromEntries(Object.entries(RESULT).map(([l, r]) => [`${l}_`, r.w])) }, { whole: ['en'] });
const GAME_WORD = wordsRe(GAME_MORE, { whole: ['en', 'ro', 'pl', 'ar', 'am', 'ja', 'ko', 'zh', 'es', 'el'] });
const RESULT_COLUMN = new RegExp(RESULT_COLUMN_WORDS.map(escRe).join('|'), 'iu');

module.exports = {
  LANGS, RTL, NAMES, langOf, isRtl, localeOf, plural, fill, dayNames, dateRange, dateLong, monthYear, dayMonth, tidy,
  wordsOf, docWordsOf, captionOf, resultPhrase, RESULT, RESULT_WORD, GAME_WORD, RESULT_COLUMN, W, DOC, CAPTION,
};
