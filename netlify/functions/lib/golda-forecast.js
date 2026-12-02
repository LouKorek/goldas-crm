// Commission forecast (wave 5, idea 10, package D). Admin only (action 'money'):
// the tools, the prompt lines, the app's endpoint and the file.
//
//   { TOOL_DEFS, READ, ACTIONS, tools(ctx), section(role, channel), FORECAST_READY,   (lib/golda-work.js)
//     forecastFor, http }
//
//   forecastFor(db, { months, now })   loads the deals (players and clubs only for a deal with no name on it);
//                                      injects the lib/golda-deal.js readers → the @goldas/domain
//                                      forecastCommission result (arithmetic over stored deals, no model)
//   http(event, ctx)                   golda-feed ?kind=forecast
//                                        GET  &months=12[&dealId=…]   → the result, the window and the "later"
//                                                                       line ('money'; otherwise 403)
//                                        POST { dealId, terms }        ('money'; validated as commission_review does;
//                                                                       commissionTerms + the legacy commission text
//                                                                       in one audited write, via 'app'; terms: null clears)
//
// Tools (all 'money'; anyone else is told it is for an admin, with no figure):
//   commission_forecast  the forecast by month or quarter: totals per currency and scenario, the deals behind
//                        them (basis, assumed dates marked), the later line, the deals with no figure and why;
//                        file: true → one print-ready workbook of three sheets (by month, by quarter, by deal)
//                        in the writer's language, through the domain's buildWorkbook.
//   commission_review    checks the terms an admin gives for a deal, arms state.pending.commission and writes
//                        nothing; returns the terms as they will be saved and the forecast rows they make.
//   commission_save      in a LATER message, after the yes: one audited write (commissionTerms + the legacy
//                        commission text); one undo_last takes it back. Refused in the arming message.
//
// Payments are never written here. Currencies are never added together; scenarios are full sums,
// never multiplied by a chance. commissionTerms is stripped from deals for a role without 'money'
// (lib/wa-agent.js) and refused by the generic create / update.
//
// FORECAST_READY hides the package: while it is false TOOL_DEFS, READ and ACTIONS are empty,
// tools() gives none, section() adds no prompt line, forecastFor() answers an empty forecast and
// http() answers 404. The merge step flips it; the tests switch the runtime part on with
// _internal.flags.on.
const { can, forecastCommission, forecastLater, filterForecast, forecastSheets, forecastWindow, clampMonths,
  cleanCommissionTerms, commissionDisplay, commissionDisplayHe, emptyForecast, israelDate, formatMoney,
  buildWorkbook, workbookFileName, XLSX_MIME, STAGE_SCENARIO, SCENARIOS } = require('@goldas/domain');
const langs = require('./golda-langs.js');

const FORECAST_READY = true;
const flags = { on: FORECAST_READY };
const on = () => flags.on === true;

const HOUR = 36e5;
const TTL_MS = 24 * HOUR;          // a draft waits a day for its yes
const MAX_FILES = 3;               // files with one answer (lib/wa-agent.js)
const MAX_DEALS = 40;              // deal rows in one tool answer (the file has them all)
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const WHO_FOR = 'The commission forecast and commission terms are for an admin only.';

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const live = (x) => x && !x.deletedAt;
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const msOf = (now) => (now instanceof Date ? now.getTime() : Number(now) || Date.now());

// ── the words of the file, in the 25 languages Golda writes ─────────────────────
// [title, range, rule, byMonth, byQuarter, byDeal, period, currency, signed, likely, possible, player, club, stage,
//  scenario, amount, basis, assumed, note, payment, terms, legacy, no_terms, unclear_text, no_salary, no_fee, later,
//  undated, totalOf, quarter, Contract Signed, Draft Signed, Negotiation, Offered to Club, Mandate Received, Initial Talks]
const KEYS = ['title', 'range', 'rule', 'byMonth', 'byQuarter', 'byDeal', 'period', 'currency', 'signed', 'likely', 'possible', 'player', 'club', 'stage',
  'scenario', 'amount', 'basis', 'assumed', 'note', 'payment', 'terms', 'legacy', 'no_terms', 'unclear_text', 'no_salary', 'no_fee', 'later',
  'undated', 'totalOf', 'quarter'];
const STAGE_KEYS = ['Contract Signed', 'Draft Signed', 'Negotiation', 'Offered to Club', 'Mandate Received', 'Initial Talks'];
const TABLE = {
  he: ['תחזית עמלות', '{n} חודשים · {a} עד {b}', 'סכומים מלאים לכל תרחיש, כל מטבע בנפרד', 'לפי חודש', 'לפי רבעון', 'לפי עסקה', 'תקופה', 'מטבע', 'נחתם', 'סביר', 'אפשרי', 'שחקן', 'מועדון', 'שלב',
    'תרחיש', 'סכום', 'מקור', 'תאריך משוער', 'הערה', 'תשלום מתוכנן', 'תנאי עמלה', 'טקסט העמלה', 'לא הוגדרה עמלה', 'טקסט העמלה לא ברור', 'אין שכר בעסקה', 'אין דמי העברה בעסקה', 'אחרי התקופה',
    'בלי תאריך לתשלום', 'סה"כ {c}', 'רבעון {q} {y}', 'חוזה נחתם', 'טיוטה נחתמה', 'משא ומתן', 'הוצע למועדון', 'מנדט התקבל', 'שיחות ראשונות'],
  en: ['Commission forecast', '{n} months · {a} to {b}', 'Full sums per scenario, each currency on its own', 'By month', 'By quarter', 'By deal', 'Period', 'Currency', 'Signed', 'Likely', 'Possible', 'Player', 'Club', 'Stage',
    'Scenario', 'Amount', 'Basis', 'Assumed date', 'Note', 'Scheduled payment', 'Commission terms', 'Commission text', 'No commission set', 'Commission text unclear', 'No salary on the deal', 'No transfer fee on the deal', 'After the period',
    'No due date', 'Total {c}', 'Q{q} {y}', 'Contract Signed', 'Draft Signed', 'Negotiation', 'Offered to Club', 'Mandate Received', 'Initial Talks'],
  ar: ['توقعات العمولات', '{n} أشهر · من {a} إلى {b}', 'مبالغ كاملة لكل سيناريو، وكل عملة على حدة', 'حسب الشهر', 'حسب الربع', 'حسب الصفقة', 'الفترة', 'العملة', 'موقّعة', 'مرجّحة', 'ممكنة', 'اللاعب', 'النادي', 'المرحلة',
    'السيناريو', 'المبلغ', 'المصدر', 'تاريخ مقدَّر', 'ملاحظة', 'دفعة مجدولة', 'شروط العمولة', 'نص العمولة', 'لم تُحدَّد عمولة', 'نص العمولة غير واضح', 'لا راتب في الصفقة', 'لا رسوم انتقال في الصفقة', 'بعد الفترة',
    'بلا تاريخ استحقاق', 'مجموع {c}', 'الربع {q} {y}', 'وُقّع العقد', 'وُقّعت المسودة', 'مفاوضات', 'عُرض على نادٍ', 'تم استلام التفويض', 'محادثات أولية'],
  ru: ['Прогноз комиссионных', '{n} мес. · с {a} по {b}', 'Полные суммы по каждому сценарию, каждая валюта отдельно', 'По месяцам', 'По кварталам', 'По сделкам', 'Период', 'Валюта', 'Подписано', 'Вероятно', 'Возможно', 'Игрок', 'Клуб', 'Этап',
    'Сценарий', 'Сумма', 'Источник', 'Предполагаемая дата', 'Примечание', 'Плановый платёж', 'Условия комиссии', 'Текст комиссии', 'Комиссия не задана', 'Текст комиссии неясен', 'В сделке нет зарплаты', 'В сделке нет суммы трансфера', 'После периода',
    'Без срока оплаты', 'Итого {c}', '{q} кв. {y}', 'Контракт подписан', 'Черновик подписан', 'Переговоры', 'Предложен клубу', 'Мандат получен', 'Первые переговоры'],
  uk: ['Прогноз комісійних', '{n} міс. · з {a} по {b}', 'Повні суми за кожним сценарієм, кожна валюта окремо', 'За місяцями', 'За кварталами', 'За угодами', 'Період', 'Валюта', 'Підписано', 'Ймовірно', 'Можливо', 'Гравець', 'Клуб', 'Етап',
    'Сценарій', 'Сума', 'Джерело', 'Орієнтовна дата', 'Примітка', 'Запланований платіж', 'Умови комісії', 'Текст комісії', 'Комісію не задано', 'Текст комісії неясний', 'В угоді немає зарплати', 'В угоді немає суми трансферу', 'Після періоду',
    'Без терміну оплати', 'Разом {c}', '{q} кв. {y}', 'Контракт підписано', 'Чернетку підписано', 'Переговори', 'Запропоновано клубу', 'Мандат отримано', 'Перші переговори'],
  fr: ['Prévision des commissions', '{n} mois · de {a} à {b}', 'Sommes entières par scénario, chaque devise à part', 'Par mois', 'Par trimestre', 'Par opération', 'Période', 'Devise', 'Signé', 'Probable', 'Possible', 'Joueur', 'Club', 'Étape',
    'Scénario', 'Montant', 'Source', 'Date estimée', 'Note', 'Paiement prévu', 'Conditions de commission', 'Texte de la commission', 'Aucune commission fixée', 'Texte de la commission peu clair', 'Pas de salaire dans l’opération', 'Pas d’indemnité de transfert dans l’opération', 'Après la période',
    'Sans échéance', 'Total {c}', 'T{q} {y}', 'Contrat signé', 'Projet signé', 'Négociation', 'Proposé au club', 'Mandat reçu', 'Premiers échanges'],
  es: ['Previsión de comisiones', '{n} meses · de {a} a {b}', 'Importes completos por escenario, cada moneda por separado', 'Por mes', 'Por trimestre', 'Por operación', 'Período', 'Moneda', 'Firmado', 'Probable', 'Posible', 'Jugador', 'Club', 'Etapa',
    'Escenario', 'Importe', 'Origen', 'Fecha estimada', 'Nota', 'Pago programado', 'Condiciones de comisión', 'Texto de la comisión', 'Sin comisión definida', 'Texto de la comisión poco claro', 'La operación no tiene salario', 'La operación no tiene importe de traspaso', 'Después del período',
    'Sin fecha de pago', 'Total {c}', 'T{q} {y}', 'Contrato firmado', 'Borrador firmado', 'Negociación', 'Ofrecido al club', 'Mandato recibido', 'Primeras conversaciones'],
  pt: ['Previsão de comissões', '{n} meses · de {a} a {b}', 'Valores completos por cenário, cada moeda à parte', 'Por mês', 'Por trimestre', 'Por negócio', 'Período', 'Moeda', 'Assinado', 'Provável', 'Possível', 'Jogador', 'Clube', 'Etapa',
    'Cenário', 'Valor', 'Origem', 'Data estimada', 'Observação', 'Pagamento programado', 'Condições da comissão', 'Texto da comissão', 'Sem comissão definida', 'Texto da comissão pouco claro', 'O negócio não tem salário', 'O negócio não tem valor de transferência', 'Depois do período',
    'Sem data de vencimento', 'Total {c}', 'T{q} {y}', 'Contrato assinado', 'Minuta assinada', 'Negociação', 'Oferecido ao clube', 'Mandato recebido', 'Primeiras conversas'],
  de: ['Provisionsprognose', '{n} Monate · {a} bis {b}', 'Volle Summen je Szenario, jede Währung für sich', 'Nach Monat', 'Nach Quartal', 'Nach Deal', 'Zeitraum', 'Währung', 'Unterschrieben', 'Wahrscheinlich', 'Möglich', 'Spieler', 'Verein', 'Phase',
    'Szenario', 'Betrag', 'Grundlage', 'Angenommenes Datum', 'Notiz', 'Geplante Zahlung', 'Provisionsbedingungen', 'Provisionstext', 'Keine Provision festgelegt', 'Provisionstext unklar', 'Kein Gehalt im Deal', 'Keine Ablöse im Deal', 'Nach dem Zeitraum',
    'Ohne Fälligkeit', 'Summe {c}', 'Q{q} {y}', 'Vertrag unterschrieben', 'Entwurf unterschrieben', 'Verhandlung', 'Dem Verein angeboten', 'Mandat erhalten', 'Erste Gespräche'],
  it: ['Previsione delle commissioni', '{n} mesi · da {a} a {b}', 'Somme intere per scenario, ogni valuta a sé', 'Per mese', 'Per trimestre', 'Per trattativa', 'Periodo', 'Valuta', 'Firmato', 'Probabile', 'Possibile', 'Giocatore', 'Club', 'Fase',
    'Scenario', 'Importo', 'Fonte', 'Data stimata', 'Nota', 'Pagamento previsto', 'Condizioni di commissione', 'Testo della commissione', 'Nessuna commissione impostata', 'Testo della commissione poco chiaro', 'Nessuno stipendio nella trattativa', 'Nessun costo del cartellino nella trattativa', 'Dopo il periodo',
    'Senza scadenza', 'Totale {c}', 'T{q} {y}', 'Contratto firmato', 'Bozza firmata', 'Trattativa', 'Proposto al club', 'Mandato ricevuto', 'Primi contatti'],
  nl: ['Commissieprognose', '{n} maanden · {a} tot {b}', 'Volledige bedragen per scenario, elke valuta apart', 'Per maand', 'Per kwartaal', 'Per deal', 'Periode', 'Valuta', 'Getekend', 'Waarschijnlijk', 'Mogelijk', 'Speler', 'Club', 'Fase',
    'Scenario', 'Bedrag', 'Basis', 'Geschatte datum', 'Notitie', 'Geplande betaling', 'Commissievoorwaarden', 'Commissietekst', 'Geen commissie ingesteld', 'Commissietekst onduidelijk', 'Geen salaris in de deal', 'Geen transfersom in de deal', 'Na de periode',
    'Zonder vervaldatum', 'Totaal {c}', 'K{q} {y}', 'Contract getekend', 'Concept getekend', 'Onderhandeling', 'Aangeboden aan club', 'Mandaat ontvangen', 'Eerste gesprekken'],
  ro: ['Prognoza comisioanelor', '{n} luni · de la {a} la {b}', 'Sume întregi pe scenariu, fiecare monedă separat', 'Pe luni', 'Pe trimestre', 'Pe tranzacții', 'Perioadă', 'Monedă', 'Semnat', 'Probabil', 'Posibil', 'Jucător', 'Club', 'Etapă',
    'Scenariu', 'Sumă', 'Sursă', 'Dată estimată', 'Notă', 'Plată programată', 'Condiții de comision', 'Textul comisionului', 'Niciun comision stabilit', 'Textul comisionului e neclar', 'Tranzacția nu are salariu', 'Tranzacția nu are sumă de transfer', 'După perioadă',
    'Fără scadență', 'Total {c}', 'T{q} {y}', 'Contract semnat', 'Proiect semnat', 'Negociere', 'Oferit clubului', 'Mandat primit', 'Discuții inițiale'],
  tr: ['Komisyon tahmini', '{n} ay · {a} - {b}', 'Her senaryo için tam tutarlar, her para birimi ayrı', 'Aya göre', 'Çeyreğe göre', 'Anlaşmaya göre', 'Dönem', 'Para birimi', 'İmzalandı', 'Muhtemel', 'Olası', 'Oyuncu', 'Kulüp', 'Aşama',
    'Senaryo', 'Tutar', 'Kaynak', 'Tahmini tarih', 'Not', 'Planlı ödeme', 'Komisyon koşulları', 'Komisyon metni', 'Komisyon belirlenmedi', 'Komisyon metni belirsiz', 'Anlaşmada maaş yok', 'Anlaşmada bonservis bedeli yok', 'Dönemden sonra',
    'Vade tarihi yok', 'Toplam {c}', '{y} Ç{q}', 'Sözleşme imzalandı', 'Taslak imzalandı', 'Pazarlık', 'Kulübe önerildi', 'Yetki belgesi alındı', 'İlk görüşmeler'],
  el: ['Πρόβλεψη προμηθειών', '{n} μήνες · από {a} έως {b}', 'Πλήρη ποσά ανά σενάριο, κάθε νόμισμα χωριστά', 'Ανά μήνα', 'Ανά τρίμηνο', 'Ανά συμφωνία', 'Περίοδος', 'Νόμισμα', 'Υπογράφηκε', 'Πιθανό', 'Ενδεχόμενο', 'Παίκτης', 'Σύλλογος', 'Στάδιο',
    'Σενάριο', 'Ποσό', 'Πηγή', 'Εκτιμώμενη ημερομηνία', 'Σημείωση', 'Προγραμματισμένη πληρωμή', 'Όροι προμήθειας', 'Κείμενο προμήθειας', 'Δεν έχει οριστεί προμήθεια', 'Ασαφές κείμενο προμήθειας', 'Χωρίς μισθό στη συμφωνία', 'Χωρίς ποσό μεταγραφής στη συμφωνία', 'Μετά την περίοδο',
    'Χωρίς ημερομηνία πληρωμής', 'Σύνολο {c}', 'Τ{q} {y}', 'Υπογράφηκε συμβόλαιο', 'Υπογράφηκε προσχέδιο', 'Διαπραγμάτευση', 'Προτάθηκε σε σύλλογο', 'Λήφθηκε εντολή', 'Αρχικές συζητήσεις'],
  am: ['የኮሚሽን ትንበያ', '{n} ወራት · ከ{a} እስከ {b}', 'ለእያንዳንዱ ሁኔታ ሙሉ ድምር፣ እያንዳንዱ ገንዘብ ለብቻው', 'በወር', 'በሩብ ዓመት', 'በስምምነት', 'ጊዜ', 'ገንዘብ ዓይነት', 'ተፈርሟል', 'ሊሆን የሚችል', 'ምናልባት', 'ተጫዋች', 'ክለብ', 'ደረጃ',
    'ሁኔታ', 'መጠን', 'ምንጭ', 'የተገመተ ቀን', 'ማስታወሻ', 'የታቀደ ክፍያ', 'የኮሚሽን ውሎች', 'የኮሚሽን ጽሑፍ', 'ኮሚሽን አልተወሰነም', 'የኮሚሽን ጽሑፍ ግልጽ አይደለም', 'በስምምነቱ ደመወዝ የለም', 'በስምምነቱ የዝውውር ክፍያ የለም', 'ከጊዜው በኋላ',
    'የክፍያ ቀን የለውም', 'ጠቅላላ {c}', 'ሩብ {q} {y}', 'ውሉ ተፈርሟል', 'ረቂቁ ተፈርሟል', 'ድርድር', 'ለክለብ ቀርቧል', 'የውክልና ፈቃድ ተገኝቷል', 'የመጀመሪያ ውይይቶች'],
  pl: ['Prognoza prowizji', '{n} mies. · od {a} do {b}', 'Pełne kwoty dla każdego scenariusza, każda waluta osobno', 'Według miesięcy', 'Według kwartałów', 'Według transakcji', 'Okres', 'Waluta', 'Podpisane', 'Prawdopodobne', 'Możliwe', 'Zawodnik', 'Klub', 'Etap',
    'Scenariusz', 'Kwota', 'Podstawa', 'Szacowana data', 'Uwaga', 'Zaplanowana płatność', 'Warunki prowizji', 'Tekst prowizji', 'Nie ustalono prowizji', 'Niejasny tekst prowizji', 'Brak pensji w transakcji', 'Brak kwoty transferu w transakcji', 'Po okresie',
    'Bez terminu płatności', 'Razem {c}', '{q} kw. {y}', 'Kontrakt podpisany', 'Wstępna umowa podpisana', 'Negocjacje', 'Zaoferowany klubowi', 'Mandat otrzymany', 'Pierwsze rozmowy'],
  cs: ['Prognóza provizí', '{n} měs. · od {a} do {b}', 'Celé částky pro každý scénář, každá měna zvlášť', 'Podle měsíců', 'Podle čtvrtletí', 'Podle obchodu', 'Období', 'Měna', 'Podepsáno', 'Pravděpodobné', 'Možné', 'Hráč', 'Klub', 'Fáze',
    'Scénář', 'Částka', 'Podklad', 'Odhadované datum', 'Poznámka', 'Plánovaná platba', 'Podmínky provize', 'Text provize', 'Provize není nastavena', 'Text provize je nejasný', 'Obchod nemá plat', 'Obchod nemá přestupní částku', 'Po období',
    'Bez data splatnosti', 'Celkem {c}', '{q}. čtvrtletí {y}', 'Smlouva podepsána', 'Návrh podepsán', 'Vyjednávání', 'Nabídnut klubu', 'Mandát získán', 'První rozhovory'],
  sr: ['Prognoza provizija', '{n} mes. · od {a} do {b}', 'Pune sume po scenariju, svaka valuta posebno', 'Po mesecima', 'Po kvartalima', 'Po poslu', 'Period', 'Valuta', 'Potpisano', 'Verovatno', 'Moguće', 'Igrač', 'Klub', 'Faza',
    'Scenario', 'Iznos', 'Osnov', 'Procenjen datum', 'Napomena', 'Planirana uplata', 'Uslovi provizije', 'Tekst provizije', 'Provizija nije određena', 'Tekst provizije nije jasan', 'Posao nema platu', 'Posao nema obeštećenje', 'Posle perioda',
    'Bez roka plaćanja', 'Ukupno {c}', 'K{q} {y}', 'Ugovor potpisan', 'Nacrt potpisan', 'Pregovori', 'Ponuđen klubu', 'Mandat dobijen', 'Prvi razgovori'],
  hr: ['Prognoza provizija', '{n} mj. · od {a} do {b}', 'Pune svote po scenariju, svaka valuta zasebno', 'Po mjesecima', 'Po tromjesečjima', 'Po poslu', 'Razdoblje', 'Valuta', 'Potpisano', 'Vjerojatno', 'Moguće', 'Igrač', 'Klub', 'Faza',
    'Scenarij', 'Iznos', 'Osnova', 'Procijenjeni datum', 'Napomena', 'Planirana uplata', 'Uvjeti provizije', 'Tekst provizije', 'Provizija nije određena', 'Tekst provizije nije jasan', 'Posao nema plaću', 'Posao nema odštetu', 'Nakon razdoblja',
    'Bez roka plaćanja', 'Ukupno {c}', 'Q{q} {y}', 'Ugovor potpisan', 'Nacrt potpisan', 'Pregovori', 'Ponuđen klubu', 'Mandat dobiven', 'Prvi razgovori'],
  hu: ['Jutalékelőrejelzés', '{n} hónap · {a} – {b}', 'Teljes összegek forgatókönyvenként, minden pénznem külön', 'Havonta', 'Negyedévente', 'Ügyletenként', 'Időszak', 'Pénznem', 'Aláírva', 'Valószínű', 'Lehetséges', 'Játékos', 'Klub', 'Szakasz',
    'Forgatókönyv', 'Összeg', 'Alap', 'Becsült dátum', 'Megjegyzés', 'Ütemezett fizetés', 'Jutalékfeltételek', 'Jutalékszöveg', 'Nincs megadva jutalék', 'A jutalékszöveg nem egyértelmű', 'Az ügyletben nincs fizetés', 'Az ügyletben nincs átigazolási díj', 'Az időszak után',
    'Nincs esedékesség', 'Összesen {c}', '{y}. {q}. negyedév', 'Szerződés aláírva', 'Előszerződés aláírva', 'Tárgyalás', 'Klubnak felajánlva', 'Megbízás megkapva', 'Első egyeztetések'],
  fa: ['پیش‌بینی کمیسیون', '{n} ماه · از {a} تا {b}', 'مبالغ کامل برای هر سناریو، هر ارز جداگانه', 'بر اساس ماه', 'بر اساس فصل', 'بر اساس معامله', 'دوره', 'واحد پول', 'امضاشده', 'محتمل', 'ممکن', 'بازیکن', 'باشگاه', 'مرحله',
    'سناریو', 'مبلغ', 'مبنا', 'تاریخ تخمینی', 'یادداشت', 'پرداخت برنامه‌ریزی‌شده', 'شرایط کمیسیون', 'متن کمیسیون', 'کمیسیون تعیین نشده', 'متن کمیسیون روشن نیست', 'معامله حقوق ندارد', 'معامله مبلغ انتقال ندارد', 'پس از دوره',
    'بدون سررسید', 'جمع {c}', 'فصل {q} {y}', 'قرارداد امضا شد', 'پیش‌نویس امضا شد', 'مذاکره', 'به باشگاه پیشنهاد شد', 'وکالت‌نامه دریافت شد', 'گفت‌وگوهای اولیه'],
  hi: ['कमीशन पूर्वानुमान', '{n} महीने · {a} से {b} तक', 'हर परिदृश्य की पूरी राशि, हर मुद्रा अलग', 'महीने के अनुसार', 'तिमाही के अनुसार', 'डील के अनुसार', 'अवधि', 'मुद्रा', 'हस्ताक्षरित', 'संभावित', 'संभव', 'खिलाड़ी', 'क्लब', 'चरण',
    'परिदृश्य', 'राशि', 'आधार', 'अनुमानित तारीख', 'नोट', 'निर्धारित भुगतान', 'कमीशन की शर्तें', 'कमीशन का पाठ', 'कमीशन तय नहीं', 'कमीशन का पाठ अस्पष्ट', 'डील में वेतन नहीं', 'डील में ट्रांसफ़र फ़ीस नहीं', 'अवधि के बाद',
    'भुगतान की तारीख नहीं', 'कुल {c}', 'तिमाही {q} {y}', 'अनुबंध पर हस्ताक्षर', 'मसौदे पर हस्ताक्षर', 'बातचीत (मोलभाव)', 'क्लब को पेश किया गया', 'मैंडेट मिला', 'शुरुआती बातचीत'],
  zh: ['佣金预测', '{n}个月 · {a}至{b}', '各方案均为全额，各币种分开', '按月', '按季度', '按交易', '期间', '币种', '已签', '较可能', '可能', '球员', '俱乐部', '阶段',
    '方案', '金额', '依据', '估计日期', '备注', '计划付款', '佣金条款', '佣金文字', '未设佣金', '佣金文字不清楚', '交易无薪资', '交易无转会费', '期间之后',
    '无到期日', '{c}合计', '{y}年第{q}季度', '合同已签', '草约已签', '谈判中', '已推荐给俱乐部', '已获委托', '初步接触'],
  ja: ['コミッション予測', '{n}か月 · {a}〜{b}', 'シナリオごとの全額、通貨ごとに別々', '月別', '四半期別', '案件別', '期間', '通貨', '締結済み', '有望', '可能性あり', '選手', 'クラブ', 'ステージ',
    'シナリオ', '金額', '根拠', '推定日', 'メモ', '予定支払い', '手数料条件', '手数料の記載', '手数料未設定', '手数料の記載が不明確', '案件に年俸なし', '案件に移籍金なし', '期間後',
    '支払期日なし', '{c}合計', '{y}年第{q}四半期', '契約締結', '仮契約締結', '交渉中', 'クラブに提案済み', '代理委任を受領', '初期交渉'],
  ko: ['수수료 예측', '{n}개월 · {a}~{b}', '시나리오별 전액, 통화별 별도', '월별', '분기별', '거래별', '기간', '통화', '서명 완료', '유력', '가능', '선수', '구단', '단계',
    '시나리오', '금액', '근거', '추정 날짜', '메모', '예정된 지급', '수수료 조건', '수수료 문구', '수수료 미설정', '수수료 문구 불명확', '거래에 연봉 없음', '거래에 이적료 없음', '기간 이후',
    '지급 기한 없음', '{c} 합계', '{y}년 {q}분기', '계약 서명', '가계약 서명', '협상 중', '구단에 제안', '위임 계약 수령', '초기 협의'],
};
// A signed deal's commission dated before this month (no payments on record): not counted, as it may be paid.
const PAST = {
  he: 'נחתם לפני החודש: לא נספר (לא ידוע אם שולם)',
  en: 'Signed before this month: not counted (unknown if paid)',
  ar: 'وُقّعت قبل هذا الشهر: لم تُحتسب (لا يُعرف إن دُفعت)',
  ru: 'Подписано до этого месяца: не учтено (неизвестно, оплачено ли)',
  uk: 'Підписано до цього місяця: не враховано (невідомо, чи сплачено)',
  fr: 'Signé avant ce mois : non compté (paiement inconnu)',
  es: 'Firmado antes de este mes: no contado (no se sabe si se pagó)',
  pt: 'Assinado antes deste mês: não contado (não se sabe se foi pago)',
  de: 'Vor diesem Monat unterschrieben: nicht gezählt (unbekannt, ob bezahlt)',
  it: 'Firmato prima di questo mese: non conteggiato (non si sa se pagato)',
  nl: 'Getekend vóór deze maand: niet meegeteld (onbekend of betaald)',
  ro: 'Semnat înainte de luna aceasta: nu este numărat (nu se știe dacă s-a plătit)',
  tr: 'Bu aydan önce imzalandı: sayılmadı (ödenip ödenmediği bilinmiyor)',
  el: 'Υπογράφηκε πριν από αυτόν τον μήνα: δεν μετράει (άγνωστο αν πληρώθηκε)',
  am: 'ከዚህ ወር በፊት ተፈርሟል፦ አልተቆጠረም (መከፈሉ አይታወቅም)',
  pl: 'Podpisane przed tym miesiącem: nie liczone (nie wiadomo, czy zapłacono)',
  cs: 'Podepsáno před tímto měsícem: nezapočteno (není známo, zda bylo zaplaceno)',
  sr: 'Potpisano pre ovog meseca: nije uračunato (ne zna se da li je plaćeno)',
  hr: 'Potpisano prije ovog mjeseca: nije uračunato (ne zna se je li plaćeno)',
  hu: 'E hónap előtt aláírva: nincs beszámítva (nem tudni, kifizették-e)',
  fa: 'پیش از این ماه امضا شده: حساب نشد (معلوم نیست پرداخت شده یا نه)',
  hi: 'इस महीने से पहले हस्ताक्षरित: गिना नहीं गया (पता नहीं कि भुगतान हुआ या नहीं)',
  zh: '本月之前已签：未计入（不知是否已付）',
  ja: '今月より前に締結：計上せず（支払済みか不明）',
  ko: '이번 달 이전에 서명: 집계하지 않음 (지급 여부 알 수 없음)',
};
const WORDS = Object.fromEntries(Object.entries(TABLE).map(([lang, list]) => [lang, {
  ...Object.fromEntries(KEYS.map((k, i) => [k, list[i]])),
  past: PAST[lang] || PAST.en,
  stages: Object.fromEntries(STAGE_KEYS.map((k, i) => [k, list[KEYS.length + i]])),
}]));
const wordsOf = (lang) => WORDS[lang] || WORDS.en;

// ── the forecast over the stored deals ──────────────────────────────────────────

/** The text readers of the deal room (lib/golda-deal.js), loaded on use. */
const readers = () => {
  const { readFigure, readCommission } = require('./golda-deal.js');
  return { figure: readFigure, commission: readCommission };
};

/** Every live deal, with players and clubs only when a deal has no name of its own. */
async function loadDeals(db) {
  const deals = rows(await db.collection('deals').get()).filter(live);
  const needPlayers = deals.some((d) => !d.playerName && d.playerId);
  const needClubs = deals.some((d) => !d.clubName && d.clubId);
  const players = needPlayers ? rows(await db.collection('players').get()) : [];
  const clubs = needClubs ? rows(await db.collection('clubs').get()) : [];
  return { deals, players, clubs };
}

/** The forecast over the stored deals (an empty one while the package is hidden). */
async function forecastFor(db, { months, now } = {}) {
  if (!on()) return emptyForecast();
  const { deals, players, clubs } = await loadDeals(db);
  return forecastCommission(deals, { today: israelDate(new Date(msOf(now))), months: clampMonths(months), readers: readers(), players, clubs });
}

// ── the file ────────────────────────────────────────────────────────────────────

/** One print-ready workbook of the forecast in a language → { buffer, filename, mimeType }. */
async function forecastWorkbook(result, { lang, today, months }) {
  const W = wordsOf(lang);
  const L = langs.docWordsOf(lang);
  const win = forecastWindow(today, months);
  const monthLabel = (m) => langs.monthYear(m, lang);
  const quarterLabel = (q) => { const [y, n] = String(q).split('-Q'); return langs.fill(W.quarter, { q: n, y }); };
  const sheets = forecastSheets(result, {
    words: { ...W }, today, months: win.months, monthLabel, quarterLabel, stageLabel: (s) => W.stages[s] || s,
  });
  const agency = { he: 'Gold A&S · סוכנות כדורגל', en: 'GOLD A&S — FOOTBALL AGENCY' }[lang] || `Gold A&S · ${L.agency || 'Football Agency'}`;
  const subtitle = [langs.fill(W.range, { n: String(win.months), a: monthLabel(win.first), b: monthLabel(win.last) }), W.rule].join(' · ');
  const ExcelJS = require('exceljs');
  const wb = buildWorkbook(ExcelJS, {
    lang, rtl: langs.isRtl(lang), title: W.title, subtitle, madeOn: langs.dateLong(today, lang),
    words: { page: L.page, made: L.made, total: L.total, agency },
    sheets,
  });
  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), filename: workbookFileName(W.title, today), mimeType: XLSX_MIME };
}

// ── the tools ───────────────────────────────────────────────────────────────────

const DEFS = [
  { name: 'commission_forecast', description: 'The commission the agency can expect from its deals (admins only): arithmetic over stored deals, not a prediction. Per currency, three scenarios side by side as full sums: signed (Contract Signed), likely (Draft Signed, Negotiation), possible (Offered to Club, Mandate Received, Initial Talks). Source order per deal: unpaid scheduled payments, else the deal\'s commission terms, else its old commission text; deals with none are listed under noFigure with the reason; a signed deal whose commission (from its terms or text, no payments on record) falls before this month is not counted and is listed there as past (unknown whether it was paid). by: month or quarter (default quarter). scenario / dealId narrow it. file=true also makes one print-ready Excel (by month, by quarter, by deal) in the writer\'s language.',
    input_schema: { type: 'object', additionalProperties: false, properties: {
      months: { type: 'integer', minimum: 1, maximum: 24, description: 'Whole months from this month (default 12, at most 24). "Next quarter" from now → 3 or 6 as fits; say which months you used.' },
      by: { type: 'string', enum: ['month', 'quarter'] },
      scenario: { type: 'string', enum: ['signed', 'likely', 'possible'] },
      dealId: { type: 'string' },
      file: { type: 'boolean', description: 'true → the Excel goes out with the answer.' },
    } } },
  { name: 'commission_review', description: 'Checks commission terms an admin gives for one deal and arms them for a yes; writes nothing. Terms come only from what the admin says: kind percent (percent 0.1–50 of base salary, fee or salary_and_fee; years 1–5 for a salary) or fixed (amount); currency EUR, USD, ILS or GBP; expectedClose YYYY-MM-DD if he gives a date; a short note. Returns the terms as they will be saved, their display text and the forecast rows they make. Show them and wait for a yes in a LATER message, then commission_save. Without a draft it returns the draft that waits.',
    input_schema: { type: 'object', additionalProperties: false, properties: {
      draft: { type: 'object', additionalProperties: false, properties: {
        dealId: { type: 'string' },
        terms: { type: 'object', additionalProperties: false, properties: {
          kind: { type: 'string', enum: ['percent', 'fixed'] },
          percent: { type: 'number' },
          base: { type: 'string', enum: ['salary', 'fee', 'salary_and_fee'] },
          amount: { type: 'number' },
          currency: { type: 'string', enum: ['EUR', 'USD', 'ILS', 'GBP'] },
          years: { type: 'integer' },
          expectedClose: { type: 'string' },
          note: { type: 'string' },
        } },
      } },
    } } },
  { name: 'commission_save', description: 'After the admin said yes in a LATER message to the terms commission_review showed: saves them on the deal (the terms and the deal\'s commission text) as one change that undo_last takes back. cancel=true drops the draft. Refused for a draft armed in this same message.',
    input_schema: { type: 'object', additionalProperties: false, properties: { cancel: { type: 'boolean' } } } },
];
const TOOL_DEFS = FORECAST_READY ? DEFS : [];
const READ = [];
const ACTIONS_ON = { commission_forecast: 'money', commission_review: 'money', commission_save: 'money' };
const ACTIONS = FORECAST_READY ? ACTIONS_ON : {};

/** A row of the forecast as a tool shows it: the amount written out, the reason in the writer's language. */
const shownRow = (r, he) => ({
  dealId: r.dealId, player: r.player, club: r.club, stage: r.stage, scenario: r.scenario, month: r.month || null,
  amount: r.amount, currency: r.currency, text: formatMoney(r.amount, r.currency), basis: r.basis, dateAssumed: r.dateAssumed, why: he ? r.why.he : r.why.en,
});
const shownSums = (s) => ({ ...s, text: Object.fromEntries(SCENARIOS.map((k) => [k, formatMoney(s[k], s.currency)])) });

/** The tool implementations ({} while hidden). */
function tools(ctx) {
  if (!on()) return {};
  const { db, admin, identity = {}, role, state = {}, turnId, lang: writerLang = 'he' } = ctx;
  const FieldValue = admin && admin.firestore && admin.firestore.FieldValue;
  const stamp = () => (FieldValue && FieldValue.serverTimestamp ? FieldValue.serverTimestamp() : new Date().toISOString());
  const me = String(identity.email || '').toLowerCase();
  const byName = `${identity.name || 'לו'} (גולדה)`;
  const allowed = () => identity.role !== 'player' && can(role, 'money');
  const refusal = () => ({ refused: true, code: 'ADMIN_ONLY', note: `${WHO_FOR} Say so in one line; give no amount, no deal and no count.` });
  // ctx.now (tests and the eval): a time, or a function giving one; the real clock otherwise.
  const nowMs = () => (ctx.now ? msOf(typeof ctx.now === 'function' ? ctx.now() : ctx.now) : Date.now());
  const today = () => israelDate(new Date(nowMs()));
  const lang = langs.langOf(writerLang, 'he');
  const he = lang === 'he';
  if (!state.pending) state.pending = {};

  const readDeal = async (id) => {
    if (!id || !ID.test(String(id))) return null;
    const s = await db.collection('deals').doc(String(id)).get();
    return s.exists && live(s.data()) ? { id: s.id, ...s.data() } : null;
  };

  /** The rows a deal makes with these terms (its payments still win when it has them). */
  const rowsWith = (deal, terms) => {
    const r = forecastCommission([{ ...deal, commissionTerms: terms }], { today: today(), months: 24, readers: readers() });
    return { rows: [...r.rows, ...r.undated].map((x) => shownRow(x, he)), noFigure: r.noFigure.map((n) => n.reason) };
  };

  /** The pending draft, or null; an expired one is deleted. */
  function pendingDraft() {
    const p = state.pending.commission;
    if (!p) return null;
    if (!(nowMs() - (Number(p.at) || 0) < TTL_MS)) { delete state.pending.commission; return { expired: true }; }
    return p;
  }

  async function commissionForecast({ months, by = 'quarter', scenario, dealId, file } = {}) {
    if (!allowed()) return refusal();
    const n = clampMonths(months);
    const day = today();
    const win = forecastWindow(day, n);
    const all = await forecastFor(db, { months: n, now: nowMs() });
    const pick = SCENARIOS.includes(scenario) ? scenario : '';
    const result = pick || dealId ? filterForecast(all, { scenario: pick, dealId: dealId ? String(dealId) : '' }, day, n) : all;
    const later = forecastLater(result, day, n);
    const inWindow = result.rows.filter((r) => r.month <= win.last);
    const out = {
      period: { months: n, from: win.first, to: win.last, by: by === 'month' ? 'month' : 'quarter' },
      ...(pick ? { scenario: pick } : {}), ...(dealId ? { dealId: String(dealId) } : {}),
      totals: result.totals.map(shownSums),
      table: by === 'month' ? result.byMonth.map(shownSums) : result.byQuarter.map(shownSums),
      deals: inWindow.slice(0, MAX_DEALS).map((r) => shownRow(r, he)),
      ...(inWindow.length > MAX_DEALS ? { moreDeals: inWindow.length - MAX_DEALS } : {}),
      later: { count: later.count, totals: later.totals.map(shownSums) },
      undated: result.undated.map((r) => shownRow(r, he)),
      noFigure: result.noFigure,
      note: 'Arithmetic over the stored deals, not a prediction. Give signed, likely and possible apart, per currency, as these full sums; never one "expected" number, never add currencies or convert them. Say when a date is assumed. List the deals with no figure and offer to set their terms (commission_review).',
    };
    if (file === true) {
      const outFiles = state.outFiles || (state.outFiles = []);
      if (outFiles.length >= MAX_FILES) {
        out.file = { made: false, note: `${MAX_FILES} files already go with this answer; say the Excel comes in your next message and make it then.` };
      } else {
        const f = await forecastWorkbook(result, { lang, today: day, months: n });
        outFiles.push(f);
        out.file = { made: true, filename: f.filename, sheets: 3, note: 'The Excel goes out right after your text answer; say in one short line what it holds.' };
      }
    }
    return out;
  }

  async function commissionReview({ draft } = {}) {
    if (!allowed()) return refusal();
    if (!draft) {
      const p = pendingDraft();
      if (!p) return { pending: false };
      if (p.expired) return { pending: false, expired: true };
      return { pending: true, armedThisMessage: p.armedInTurn === turnId, draft: p.draft, display: commissionDisplay(p.draft.terms), displayHe: commissionDisplayHe(p.draft.terms) };
    }
    const problems = [];
    const deal = await readDeal(draft.dealId);
    if (!deal) problems.push('dealId: no such deal (find it with search or list deals)');
    const checked = cleanCommissionTerms(draft.terms);
    if (!checked.ok) problems.push(...checked.errors);
    if (problems.length) return { armed: false, problems, instruction: 'Nothing is armed. Ask the admin for what is missing or fix it, then call commission_review again with the whole draft.' };
    const terms = checked.terms;
    const preview = rowsWith(deal, terms);
    const hasPayments = Array.isArray(deal.payments) && deal.payments.length > 0;
    state.pending.commission = { draft: { dealId: deal.id, terms }, armedInTurn: turnId, at: nowMs() };
    return {
      armed: true,
      deal: { id: deal.id, player: deal.playerName || '', club: deal.clubName || '', stage: deal.stage || '', inForecast: !!STAGE_SCENARIO[deal.stage] },
      terms, display: commissionDisplay(terms), displayHe: commissionDisplayHe(terms),
      replaces: deal.commissionTerms ? { terms: deal.commissionTerms, display: commissionDisplay(deal.commissionTerms) } : null,
      commissionTextNow: deal.commission || '',
      forecastRows: preview.rows, ...(preview.noFigure.length ? { noFigure: preview.noFigure } : {}),
      ...(hasPayments ? { paymentsWin: 'The deal has scheduled payments: the forecast keeps using them; these terms are kept for when it has none.' } : {}),
      instruction: 'Show the deal, the terms in words and the rows they make, and ask. Only after his yes in a LATER message: commission_save. A change → commission_review again with the whole draft; "no" → commission_save cancel=true.',
    };
  }

  async function commissionSave({ cancel } = {}) {
    if (!allowed()) return refusal();
    const p = pendingDraft();
    if (!p) return { saved: false, note: 'No commission terms are waiting; make them with commission_review first.' };
    if (p.expired) return { saved: false, expired: true, note: 'The terms waited more than a day and were dropped; show them again with commission_review.' };
    if (p.armedInTurn === turnId) throw new Error('the commission terms were made in this same message: show them and save them only after the admin says yes in a later message');
    if (cancel === true) { delete state.pending.commission; return { saved: false, dropped: true }; }
    const deal = await readDeal(p.draft.dealId);
    if (!deal) throw new Error('the deal is gone; nothing was written');
    const checked = cleanCommissionTerms(p.draft.terms);
    if (!checked.ok) throw new Error(`the terms no longer pass: ${checked.errors.join('; ')}. Nothing was written.`);
    const terms = { ...checked.terms, by: me, at: new Date(nowMs()).toISOString() };
    const patch = { commissionTerms: terms, commission: commissionDisplay(terms) };
    const before = { commissionTerms: deal.commissionTerms === undefined ? null : deal.commissionTerms, commission: deal.commission === undefined ? null : deal.commission };
    const s = stamp();
    await db.collection('deals').doc(deal.id).update({ ...patch, updatedAt: s, lastEditedAt: s, lastEditedBy: me, lastEditedByName: byName });
    const batch = `commission_${turnId}`;
    await ctx.audit({ action: 'update', collection: 'deals', docId: deal.id, before, after: patch, name: deal.playerName || '', summary: `Commission terms: ${patch.commission}` }, batch);
    delete state.pending.commission;
    state.changed = true;
    const preview = rowsWith({ ...deal, ...patch }, terms);
    return { saved: true, dealId: deal.id, display: patch.commission, displayHe: commissionDisplayHe(terms), forecastRows: preview.rows, batch,
      note: 'Say it is saved in one line; "undo" → undo_last.' };
  }

  return { commission_forecast: commissionForecast, commission_review: commissionReview, commission_save: commissionSave };
}

/** The prompt lines of this package ('' while hidden; one line for a role without 'money'). */
function section(role, channel = 'whatsapp', { ready = on() } = {}) {
  if (!ready) return '';
  if (role === 'player') return '';
  if (!can(role, 'money')) return '- Commission forecast: it is for an admin only. If asked, say so in one line, with no amount, deal or count.';
  return [
    '- Commission forecast (commission_forecast): arithmetic over the stored deals, not a prediction. Always give the three scenarios apart, per currency, as full sums: signed, likely, possible; never one "expected" number, never multiply by a chance, never add or convert currencies. Mark the rows whose date is assumed (no expected close set). Name the months you used ("next quarter" → say which months). List the deals with no figure and why, and offer to set their terms. "In Excel" → file=true.',
    '- Commission terms (commission_review → commission_save): only from what the admin says (percent of salary, fee or both, or a fixed sum; currency; years; expected close). Never guess a percent or an amount. commission_review first, show the terms and the rows they make, and save with commission_save only after his yes in a LATER message. Payments are never written here.',
  ].join('\n');
}

// ── the app (golda-feed ?kind=forecast) ─────────────────────────────────────────

const bodyOf = (event) => { try { return JSON.parse(event.body || '{}') || {}; } catch { return null; } };

/**
 * GET ?months=12[&dealId=…] → { ...result, later, window: { first, last, months }, today } ('money'; else 403).
 * POST { dealId, terms } → { deal: { id, commissionTerms, commission }, rows } ('money'; else 403), audited via 'app';
 *   terms: null clears them (and the commission text when it is still their display form).
 * ctx.db / ctx.admin replace the database and firebase-admin (tests).
 */
async function http(event = {}, ctx = {}) {
  if (!on()) return json(404, { error: 'not found' });
  const user = (ctx.auth && ctx.auth.user) || {};
  if (!can(user.role, 'money')) return json(403, { error: 'Forbidden' });
  const fs = () => require('./firestore.js');
  const db = ctx.db || fs().getDb();
  const nowMs = msOf(ctx.now || Date.now());
  const today = israelDate(new Date(nowMs));
  if (event.httpMethod === 'GET') {
    const q = event.queryStringParameters || {};
    const months = clampMonths(q.months);
    const dealId = q.dealId && ID.test(String(q.dealId)) ? String(q.dealId) : '';
    const all = await forecastFor(db, { months, now: nowMs });
    const result = dealId ? filterForecast(all, { dealId }, today, months) : all;
    const win = forecastWindow(today, months);
    return json(200, { ...result, later: forecastLater(result, today, months), window: { first: win.first, last: win.last, months }, today });
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });
  const body = bodyOf(event);
  if (!body || !ID.test(String(body.dealId || ''))) return json(400, { error: 'bad request' });
  const ref = db.collection('deals').doc(String(body.dealId));
  const snap = await ref.get();
  if (!snap.exists || !live(snap.data())) return json(404, { error: 'not found' });
  const deal = { id: snap.id, ...snap.data() };
  let patch;
  if (body.terms === null) {
    if (!deal.commissionTerms) return json(200, { deal: { id: deal.id, commissionTerms: null, commission: deal.commission || '' }, rows: [] });
    const keepText = String(deal.commission || '') !== commissionDisplay(deal.commissionTerms);
    patch = { commissionTerms: null, ...(keepText ? {} : { commission: '' }) };
  } else {
    const checked = cleanCommissionTerms(body.terms);
    if (!checked.ok) return json(400, { error: 'invalid', errors: checked.errors });
    const terms = { ...checked.terms, by: String(user.email || '').toLowerCase(), at: new Date(nowMs).toISOString() };
    patch = { commissionTerms: terms, commission: commissionDisplay(terms) };
  }
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, deal[k] === undefined ? null : deal[k]]));
  const FieldValue = (ctx.admin || fs().admin).firestore.FieldValue;
  const at = FieldValue.serverTimestamp();
  await ref.update({ ...patch, updatedAt: at, lastEditedAt: at, lastEditedBy: user.email || '', lastEditedByName: user.name || '' });
  await db.collection('audit').add({
    action: 'update', collection: 'deals', docId: deal.id, before, after: patch, fields: Object.keys(patch), name: deal.playerName || '',
    summary: patch.commissionTerms ? `Commission terms: ${patch.commission}` : 'Commission terms cleared',
    by: user.email || '', byName: user.name || '', via: 'app', at: FieldValue.serverTimestamp(), undone: false,
  });
  const after = { ...deal, ...patch };
  const preview = forecastCommission([after], { today, months: 24, readers: readers() });
  return json(200, {
    deal: { id: deal.id, commissionTerms: after.commissionTerms || null, commission: after.commission || '' },
    rows: [...preview.rows, ...preview.undated], noFigure: preview.noFigure,
  });
}

module.exports = { TOOL_DEFS, READ, ACTIONS, tools, section, FORECAST_READY, forecastFor, http,
  _internal: { flags, DEFS, ACTIONS_ON, WORDS, KEYS, STAGE_KEYS, TTL_MS, forecastWorkbook, wordsOf } };
