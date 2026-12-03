# ספר הפעלה (Runbooks) — Gold A&S CRM

מדריך למה עושים כשמשהו קורה. כל סעיף: מה רואים, מה בודקים, מה עושים.
הכלי הראשון תמיד הוא מסך **ניהול ← מערכת** באפליקציה (`/admin`): בריאות,
מכסות, גיבויים, יומן פעולות ושגיאות. רוב התקלות נפתרות משם בלי טרמינל.

## 1. איך המערכת בנויה (בקצרה)

| רכיב | איפה | הערות |
|---|---|---|
| אפליקציה | `apps/web` (Vite + React) | מתפרסמת ל-Netlify מ-`main`. כל מיזוג = פריסה אחת (~15 קרדיטים) |
| לוגיקה משותפת | `packages/domain` | הרשאות, מנועים (התראות, התאמות), קבוצות גיל, שלבי עסקה |
| פונקציות שרת | `netlify/functions` | מתוזמנות (`schedule`), עובדים ברקע (`*-background`), API לאפליקציה |
| נתונים | Firestore | ההרשאות נאכפות **בקוד** (`can()` / `withAuth` / `useRole`), לא ב-`firestore.rules` |
| גולדה | `lib/wa-agent.js`, `lib/golda-worker.js` | וואטסאפ וצ'אט באפליקציה, אותו תור, אותו יומן |

הגרסה הרצה מופיעה בכותרת מסך המערכת (10 התווים הראשונים של הקומיט), וזהו
גם `CACHE_NAME` של ה-service worker. אפשר לוודא פריסה דרך
`https://goldas-crm.netlify.app/sw.js`.

## 2. עבודות הלילה

| עבודה | מתי (UTC) | מה עושה | אם נכשלה |
|---|---|---|---|
| `nightly-engines` | 03:00 | מחשב התראות וציוני התאמה, שומר ב-`app_meta` | הרץ שוב מ"בריאות". אם נכשל פעמיים, פתח את השגיאה בשורה |
| `sync-matches` | 03:10 | משחקי השחקנים המיוצגים (מהשרת) | ראה סעיף 5 |
| `ig-watch` | 03:50 | אינסטגרם הסוכנות | טוקן `IG_ACCESS_TOKEN` פג? מחדשים ב-Meta |
| `tm-watch` | 04:30 | מועמדים מ-Transfermarkt (ScraperAPI) | ראה סעיף 4 |
| `send-alerts` | 06:00 | תקציר יומי באימייל למי שסימן, ואז התראות לטלפון על הדחוף (חוזה/ייצוג תוך שבוע, עסקה תקועה, משימה באיחור, תשלום באיחור למנהלים) | `GMAIL_APP_PASSWORD` תקין? בהערות הריצה: "phones: …" אומר כמה התראות יצאו ולכמה אנשים |
| `golda-briefing` | כל שעה ב-:30 | תדריך בוקר, התראות דחופות, התראות תפעול לאדמינים | ראה סעיף 6 |
| `golda-queue` | כל 10 דק' | ניסיונות חוזרים להודעות שנתקעו; בדיקה אם פגישה מתקרבת (הכנה של גולדה); בדיקה אם הודעה לשחקן מחובר צריכה לצאת | ראה סעיף 6 |
| `golda-player-sends` | נבדק כל 10 דק' (ב-`golda-queue`), רק 08:00–22:00 שעון ישראל | לשחקן מחובר לגולדה, לפי המתגים בכרטיס "גולדה לשחקן": הלוח השבועי (מוצ"ש 21:00), תזכורת לפני אימון, בהצלחה לפני משחק. נרשמת רק כשנשלחה, דולגה או נכשלה הודעה | ראה סעיף 6 |
| `gmail-sync` | כל 15 דק' (רק כשתיבת Gmail מחוברת) | מיילים עם אנשי הקשר והמועדונים שב-CRM נצמדים לרשומות (`mail_messages`) | ראה "Gmail" בסוף המסמך |
| `golda-radar` | כל 3 שעות ב-:10 (סורק רק 07:00–22:00 שעון ישראל) | רדאר השוק: גולדה מחפשת ברשת חדשות, פציעות, חילופי מאמנים והעברות שנוגעים לשחקנים ולמועדונים שב-CRM, ושומרת ממצאים עם מקור ב-`golda_radar`. לא שולחת כלום: הכרטיסים יוצאים מ-`golda-briefing`, עד 3 ביום | בהערות הריצה יש רק מספרים. "skipped: cost ceiling / radar share" = הגיעה לתקרת העלות (מסך מערכת ← מכסות). "radar scan failed" = הקריאה למודל נכשלה; הרץ שוב מ"בריאות". ראה סעיף 6 |
| `golda-media` | פעם ביום, מתוך ההתעוררות של `golda-radar` (רק 07:00–22:00 שעון ישראל) | מעקב התקשורת (גל 4): גולדה מחפשת ברשת עמודים מ-14 הימים האחרונים על 8 שחקנים מיוצגים בכל מעבר, ושומרת אזכורים עם מקור ב-`player_media`. לא שולחת כלום בעצמה: האזכורים נכנסים לתדריך הבוקר, לדף השחקן ולתדריך לפני פגישה | בהערות הריצה רק מספרים (כמה שחקנים, כמה עמודים נשמרו ולמה נדחו). "media skipped: the day's background cost ceiling is reached" = התקרה היומית מלאה; "media skipped: it has used its share" = המעבר לקח את 15% שלו מהתקרה (מסך מערכת ← מכסות). "הרץ עכשיו" במסך הבריאות מריץ מעבר גם אם כבר רץ היום. ראה סעיף 6 |
| `golda-research` | לפי בקשה ("תחקיר על…" לגולדה); תחקיר שנתקע 20 דקות נבדק ב-`golda-queue` | תחקיר עומק על שחקן, מועדון או איש מקצוע: כמה חיפושי רשת, ניקוי (כל ממצא עם מקור, השאר ב"לא מאומת"), PDF ממותג ושליחה למבקש בלבד. עד 3 ביום לאדם ואחד בכל פעם; תקרה של 1.5 דולר ו-10 דקות לתחקיר, ומעליה תקרת העלות היומית (`golda_cost`). נשמר ב-`golda_research`, הקובץ ב-`files` | סטטוס `failed` עם מילת מצב ב-`error`: `cap` (התקרה היומית: מחר, או להעלות במסך מערכת), `no_key`, `search_failed`, `pdf`, `gave_up` (שני ניסיונות). המבקש מקבל הודעה ויכול לבקש שוב. "הרץ עכשיו" ב"בריאות" מעיר תחקיר תקוע |
| `backup-weekly` | כל לילה 01:30 (רץ כשעבר שבוע) | גיבוי מלא ל-`backups/{id}/chunks`, בדיקה עצמית ועותק חיצוני | ראה סעיף 3 |

"הרץ עכשיו" במסך הבריאות מריץ את אותו הקוד שהתזמון מריץ, ומסומן `trigger: manual`
ב-`jobs`. כל ריצה נשמרת 60 יום.

**התראות תפעול אוטומטיות** (גולדה שולחת לאדמינים בוואטסאפ, פעם ביום לכל נושא):
עבודה שנכשלה פעמיים ברצף, מכסת ScraperAPI מעל 80%, סנכרון ההתאחדות
שקט 36 שעות, אין גיבוי תקין מ-8 הימים האחרונים.

## 3. גיבוי ושחזור

- **מתי:** `backup-weekly` מתעורר כל לילה ב-01:30 UTC ושואל את `ops-background`
  אם צריך גיבוי. גיבוי רץ כשהגיבוי התקין האחרון בן שבוע (6.5 ימים) או שאין
  כזה, כך שלילה שנכשל מקבל ניסיון נוסף בלילה שאחריו. "גבה עכשיו" במסך
  הגיבויים מריץ אחד מיידי. הקוד: `netlify/functions/lib/backup.js`.
- **למה כך:** עד 11/2026 הגיבוי רץ בתוך הפונקציה המתוזמנת עצמה, ו-Netlify
  קטע אותה אחרי כ-15 שניות (סטטוס 499, שלושה ניסיונות בלילה). פונקציה
  מתוזמנת רק מפעילה עבודת רקע; העבודה עצמה תמיד ב-`*-background`.
- **בדיקה עצמית:** בסוף כל גיבוי כל החלקים נקראים בחזרה, כל שורה מפוענחת,
  והמספרים מושווים למה שנכתב. גיבוי שעבר מסומן `verified: true` ("נבדק"
  במסך); גיבוי שנכשל בבדיקה מסומן `error` והעבודה נכשלת.
- **עותק מחוץ למסד הנתונים:** אחרי הבדיקה נשמר עותק דחוס ב-Netlify Blobs
  (חנות `crm-backups`, מפתח `YYYY-MM-DD_<id>.jsonl.gz`). כישלון בשמירת העותק
  נרשם ב-`offsiteError` ("בלי עותק חיצוני" במסך) ואינו מכשיל את הגיבוי.
- **כמה נשמרים:** 8 הגיבויים התקינים האחרונים. ניסיונות שנכשלו נמחקים אחרי
  יומיים ואינם דוחקים גיבויים תקינים החוצה.
- **התראה:** אם אין גיבוי תקין מ-8 הימים האחרונים, המנהלים מקבלים על כך שורה
  בהודעת התפעול של גולדה (פעם ביום).
- **שחזור רשומה אחת:** מסך גיבויים ← "שחזר" בשורת הגיבוי ← חיפוש לפי שם ←
  "שחזר". הרשומה, כל מה שמתחתיה והקבצים שלה שכבר לא קיימים חוזרים כפי שהיו
  בגיבוי. שאר המערכת לא משתנה.
- **שחזור מלא:** אותו חלון ← "שחזר הכל". קודם נבדק שהגיבוי שלם, ואז נעשה
  גיבוי של המצב הנוכחי (`reason: before-restore`). הנתונים העסקיים נכתבים
  כפי שהיו; מסמכי מערכת (חיבורים, הגדרות, יומן פעולות) נכתבים רק אם הם
  חסרים; שום דבר לא נמחק, ורשומות שנוספו אחרי הגיבוי נשארות.
- **אם מסד הנתונים ריק:** מסך הגיבויים מציג את העותקים החיצוניים, ו"שחזר
  הכל" משחזר מהעותק.
- כל שחזור רץ ברקע (`backup-restore-background`), מופיע בבריאות כ"שחזור
  מגיבוי" ומשאיר שורה ביומן הפעולות (`action: restore, via: backup`).
- **הורדה:** מסך גיבויים ← "הורד". הקובץ הוא JSON Lines (`jsonl-v1`), שורה
  לכל מסמך: `{ "p": "players/abc", "d": {...} }`.
- **שחזור ידני מקובץ (מוצא אחרון):** `node scripts/restore-backup.mjs <קובץ>
  --only=players,clubs` מדפיס מה ייכתב; `--apply` עם
  `FIREBASE_SERVICE_ACCOUNT_KEY` בסביבה כותב.
- **תצוגה מקדימה (deploy preview) עובדת על הנתונים האמיתיים:** שחזור שנלחץ
  שם כותב לייצור.
- מחיקה רכה: רוב האוספים נמחקים ל"סל המחזור" (`deletedAt`) ומטוהרים רק
  אחרי שנכללו בגיבוי. לפני שחזור, בדוק שאין פשוט מה לשחזר מהסל.
- **מסך הבריאות:** הריצה האחרונה של כל עבודה נשמרת גם ב-`app_meta/jobStatus`,
  כך שעבודה שבועית לא נעלמת כשעבודות שעתיות ממלאות את רשימת הריצות. ריצה
  שנשארה "רץ" יותר מ-20 דקות מוצגת "נקטע".

### הכסף של עסקה: הדרך חזרה (Deal money: the way back, הסבה 011)

- **מה ההסבה עושה:** `011-deal-money` מעבירה את הכסף של כל עסקה (`payments`,
  `commissionTerms`, `commission`, `transferFee`, `salary`) מ-`deals/{id}`
  ל-`deal_money/{id}`, ואת הערכים שבשורות היומן הישנות של עסקאות
  (`before`/`after`) ל-`deal_money_audit/{מזהה השורה}`; בשורה נשארים שמות
  השדות (`moneyRedacted`, `moneyFields`). היא רצה לבד אחרי פריסת הקוד
  (`deploy-succeeded` ← `migrate-background`), אחרי גיבוי (`reason:
  before-migration`), והבעלים מקבל את הדוח במייל. תוכנית יבשה לפני הפריסה:
  `GET /.netlify/functions/migrate?dry=1` (מנהל מערכת). ריצה שנייה לא כותבת
  כלום. מפתח שכבר היה ב-`deal_money` גובר, והסתירה מופיעה בדוח; הערך של
  העסקה שהפסיד נשמר ב-`deal_money_audit` כרשומת סתירה (`kind: 'conflict'`,
  `dealId`, `key`, `value`, `source`, `at`), כך ששום ערך לא הולך לאיבוד בשקט.
  אם הרשומה `migrations/011-deal-money` במצב `running` ועודכנה לפני פחות מ-15
  דקות, ריצה נוספת לא מתחילה (היא נכשלת עם "already running" ולא נוגעת בכלום).
- **איך יודעים שהיא רצה:** `migrations/011-deal-money` במצב `done` עם הדוח
  ("N עסקאות: הכסף עובר ל-deal_money..."). אחרי זה אין כסף על אף עסקה; מה
  שבכל זאת נכתב שם (לשונית של מנהל מערכת שנשארה פתוחה על הקוד הישן, שחזור
  ידני) מטופל בלילה (`nightly-engines`, `runMoneySweep`), ורק כשהרשומה במצב
  `done` (לא `error`, `reverted` או חסרה; אחרת הרשומה ב-`jobs` אומרת
  "skipped"):
  - כסף על עסקה עובר ל-`deal_money`. מפתח ששני הצדדים מחזיקים עם ערך שונה:
    מנצח הצד שנכתב אחרון (`updatedAt` של העסקה מול זה של מסמך הכסף; כשאחד
    מהם לא ידוע, `deal_money`), והערך שהפסיד נשמר ב-`deal_money_audit` כרשומת
    סתירה. אותו כלל ב-`writeDealMoney` כשכותבים כסף לעסקה שעוד יש עליה כסף.
  - שורות יומן של עסקה שעוד מחזיקות ערכי כסף (הלשונית הישנה כתבה אותן)
    מוסתרות כמו בהסבה: הערכים עוברים ל-`deal_money_audit`.
  - עסקה שנפתחה באפליקציה (`source: 'manual'`) בלי `transferFee` ו-`salary`
    בשום מקום (מנהל פתח אותה; רק הדפדפן של מנהל מערכת מעתיק אותם) מקבלת
    אותם מהשחקן, עם שורת יומן של שמות שדות.
  - לבדוק סתירות: ב-`deal_money_audit` המסמכים עם `kind: 'conflict'` (מזהה
    `conflict_<עסקה>_<שדה>_<hash>`). מנהל מערכת מחליט אם להחזיר ערך ידנית.
- **מתי חוזרים:** רק אם הקוד החדש לא עובד בייצור (מסך הכספים או התשלומים
  בעסקה ריקים למנהל מערכת, שגיאות בגולדה על כסף). אם רק חלק מהמסכים שבור,
  עדיף תיקון קדימה: הנתונים ב-`deal_money` שלמים.
- **הדרך חזרה, בסדר הזה:**
  1. **קודם הקוד.** ב-Netlify ← Deploys ← לפרסם את הפריסה שלפני השינוי (או
     revert ל-PR ופריסה). אם מחזירים את הנתונים לפני הקוד, הקוד החדש כותב
     שוב רק ל-`deal_money` והניקוי הלילי מעביר מחדש כל כסף שמצא על עסקה.
  2. **מיד אחר כך, תוכנית יבשה:**
     `FIREBASE_SERVICE_ACCOUNT_KEY='<json>' node scripts/reverse-deal-money.mjs`
     מדפיס כמה עסקאות וכמה שורות יומן יקבלו את הערכים בחזרה, ולא כותב.
  3. **הרצה:** אותה פקודה עם `--apply`. כל מסמך ב-`deal_money` מחזיר את הכסף
     שלו לעסקה שלו (עסקה שכבר לא קיימת מדולגת), כל שורת יומן שהוסתרה מקבלת
     את `before`/`after` מ-`deal_money_audit` ומאבדת את `moneyRedacted`
     ו-`moneyFields`, ו-`migrations/011-deal-money` עובר למצב `reverted`
     (עם `reverted: true`).
     הערכים של `deal_money` נכתבים על אלה שעל העסקה: שינוי בכסף שנעשה בקוד
     הישן בין שלב 1 לשלב 3 נדרס, ולכן מריצים את שלב 3 מיד, לפני שמישהו עורך
     תשלום. שינויי כסף שנעשו אחרי ההסבה בקוד החדש היו רשומים ביומן כשורות של
     `deal_money`; הקוד הישן לא יודע לבטל אותן (הערכים שלהן נשארים
     ב-`deal_money_audit`).
  4. `deal_money` ו-`deal_money_audit` נשארים כמו שהם. אין צורך למחוק אותם:
     הקוד הישן לא קורא אותם, והם העותק של מה שהיה. הרצה שנייה של הסקריפט לא
     מזיקה.
- **בפריסה הבאה של הקוד החדש** `011-deal-money` (במצב `reverted`, לא `done`)
  רצה שוב מעצמה, אחרי גיבוי, ומעבירה את הכסף מחדש. כיוון שהרשומה `reverted`,
  הערך שעל העסקה גובר על זה שנשאר ב-`deal_money` (מה שנערך בקוד הישן אחרי
  הדרך חזרה נשמר), ומפתח שהעסקה כבר אין לה (נמחק בקוד הישן) יוצא גם
  מ-`deal_money`. הערך הישן של `deal_money` נשמר ב-`deal_money_audit` כרשומת
  סתירה ומופיע בדוח. בסוף הריצה הדגל `reverted` נמחק והרשומה במצב `done`.
  הניקוי הלילי לא רץ כל עוד הרשומה לא `done`.
- **הגבול של השינוי:** ההרשאות נאכפות בקוד ולא בחוקי Firestore. האפליקציה של
  מנהל או צופה לא מאזינה ל-`deal_money` (`scripts/money-harness-check.mjs`
  בודק את זה על הדפים של סביבת הפיתוח), אבל משתמש מחובר שמריץ שאילתה בעצמו
  בכלי המפתחים עדיין יכול לקרוא אותו. בדיקה בייצור אחרי הפריסה: כמנהל,
  בכלי המפתחים ← Network, לפתוח את העסקאות והבית ולחפש `deal_money` בגוף
  הבקשות של Firestore (ערוץ ה-Listen): למנהל לא אמור להופיע, למנהל מערכת כן.

### אנשי קשר: מועדונים וסוכנויות, הדרך חזרה (Contacts: clubs and agencies, the way back, הסבה 012)

- **מה ההסבה עושה:** `012-contact-kinds` נותנת לכל איש קשר סוג (`kind`).
  איש קשר עם `contactRole: 'Agent'` עובר ללשונית הסוכנויות (`kind: 'agency'`):
  שם המועדון שלו נהיה `agencyName`, ו-`clubName`/`clubId` יוצאים מהרשומה
  (כך שעמוד מועדון, תקציר מועדון ורשימות המועדונים לא סופרים אותו כאיש צוות
  של המועדון) ונשמרים בה כ-`formerClubName`/`formerClubId`. כל השאר מקבלים
  `kind: 'club'`. כל רשומה שנכתבה מקבלת `kindMigratedBy: '012-contact-kinds'`.
  גם אנשי קשר בסל המחזור. גברים/נשים (`football`) לא מנוחש: נשאר לא מסומן.
  היא רצה לבד אחרי הפריסה, אחרי הגיבוי, כמו 011; תוכנית יבשה:
  `GET /.netlify/functions/migrate?dry=1`. ריצה שנייה לא כותבת כלום (רשומה
  שיש לה כבר סוג לא נוגעים בה).
- **איך יודעים שהיא רצה:** `migrations/012-contact-kinds` במצב `done` עם
  הדוח ("N סוכנים עוברים ללשונית הסוכנויות..."), ובמסך אנשי הקשר הסוכנים
  בלשונית "סוכנויות".
- **מתי חוזרים:** רק אם מחזירים את הקוד לגרסה שלפני הלשוניות (בגרסה הישנה
  סוכן בלי `clubName` מופיע בלי מועדון).
- **הדרך חזרה:** קודם הקוד (Netlify ← Deploys), ואז
  `FIREBASE_SERVICE_ACCOUNT_KEY='<json>' node scripts/reverse-contact-kinds.mjs`
  (תוכנית יבשה), ואותה פקודה עם `--apply`. כל רשומה שההסבה כתבה מאבדת את
  `kind` ו-`kindMigratedBy`, סוכן מקבל בחזרה את `clubName`/`clubId`
  מ-`formerClubName`/`formerClubId`, ו-`agencyName` יוצא אם הוא עדיין השם
  שההסבה נתנה (שם שהוקלד אחר כך נשאר). הרשומה `migrations/012-contact-kinds`
  עוברת ל-`reverted`, ובפריסה הבאה של הקוד החדש ההסבה רצה שוב. אנשי קשר
  שנוספו כסוכנויות אחרי ההסבה נשארים כמו שהם. הרצה שנייה לא מזיקה.

## 4. ScraperAPI (מכסה)

- משמש **רק** את `tm-watch`. סנכרון המשחקים לא צורך קרדיטים.
- המכסה מתאפסת ב-30 לחודש. מסך המכסות מראה שימוש/מגבלה ותאריך איפוס
  (מתוך `scraper-status`, המפתח לא נחשף).
- תקציב לריצה ורזרבה נערכים במסך המכסות (`app_meta/tmWatch`). הריצה עוצרת
  מעצמה כשנשארת רזרבה.
- אם נגמר: `tm-watch` ידלג עד האיפוס. אין מה לעשות מלבד לחכות או להגדיל
  תוכנית.

## 5. סנכרון ההתאחדות (IFA)

- **מהשרת, כל בוקר (מאוקטובר 2026):** `ifa-server-cron` (03:00 UTC = 05:00/06:00
  ישראל) מפעיל את `ifa-server-sync-background`, שקורא את לוח המשחקים של כל סגל
  ישראלי דרך Exa (`lib/ifa-exa.js`) ומפרסם דרך אותו ייבוא ואותן בדיקות של
  סנכרון הדפדפן. בלי `EXA_API_KEY` הקריאה דרך שרת ה-MCP הציבורי של Exa; עם
  המפתח (חינם, 10$ בחודש, כ-20 עמודים לריצה) דרך ה-API. התוצאה ב-
  `app_meta/ifaBrowserSync` (`stats.via` = `exa-api`/`exa-mcp`/`browser`) ובעבודה
  `ifa-server-sync` במסך בריאות. ריצה שסורבה = עבודה בשגיאה עם הסיבה.
- **מהמחשב של לו: הוחזר כגיבוי (6.11.2026).** בוטל ב-24.10 והוחזר לבחירת לו,
  כי רק דפדפן אמיתי מקבל את הדף החי. משימת Chrome "Gold A&S ifa sync" רצה
  ב-07:45 כשהמחשב דלוק (הנוסח: `docs/ifa-browser-sync-task.md`). ריצה שלה
  מסמנת `ifaBrowserSync.lastBrowserSuccessAt`, ובבוקר שאחריה השרת לא מפרסם
  (פחות מ-30 שעות), כדי שעותק ישן של Exa לא ידרוס נתונים חיים. יום שהמחשב כבוי
  השרת מפרסם כרגיל. `?force=1` מאלץ ריצת שרת. רק הדפדפן יכול *לזהות סגל*
  לשחקן חדש שהודבק לו קישור שחקן; השרת מדווח עליו `ifa-lookup-needs-browser`.
- **שני עותקים, נבחר החדש (6.11.2026):** האתר חוסם שרתים, לכן Exa מחזיר את
  העותק האחרון שהצליח לקרוא, והעותק העברי והאנגלי של אותו דף מתרעננים בזמנים
  שונים (חדרה, 2186: העברי נעצר ב-19.10 והראה משחק ב-7.11 שהוקדם ל-6.11). לכן
  השרת קורא גם את הדף האנגלי, וכשבו תוצאה מאוחרת יותר הוא מעביר את המשחקים
  העבריים לתאריכים ולשעות שלו (`applyNewerDates`; השמות נשארים בעברית). אם גם
  העותק החדש מבין השניים ישן (`isStaleCopy`), הקבוצה נרשמת ב-
  `ifaBrowserSync.staleCopies` וגולדה מתריעה (`ifastale`).
- השרת מפרסם משחקים עתידיים בלבד (היסטוריה כבר במערכת; מזהה המשחק מהטקסט הוא
  `תאריך|בית|חוץ`, והייבוא מזהה רשומה קיימת לפי זהות, ADR-13).
- אם גולדה הודיעה "סנכרון ההתאחדות לא פורסם X שעות": מסך ניהול ← בריאות ←
  `ifa-server-sync`: מה הסיבה? `refused` (Cloudflare / פחות מ-70% נקראו / פחות
  מ-5 משחקים / עונה ישנה) או שגיאת Exa. `?dryRun=1` מריץ את הבדיקות בלי לכתוב.

## 6. גולדה

- **לא עונה בוואטסאפ:** בדוק `wa_inbox` (מסך ניהול ← שגיאות לא יראה זאת).
  מצבים: `queued` → `processing` → `done` / `error` / `dropped`. התור
  (`golda-queue`) מנסה שוב עד 3 פעמים. אם `error`, הסיבה בשדה `error`.
- **טוקן Meta פג (`WA_TOKEN`):** ההודעות נכנסות אך השליחה נכשלת (401 מ-
  Graph). מחדשים טוקן משתמש-מערכת ב-Meta ומעדכנים ב-Netlify.
- **Webhook:** `deploy-succeeded` מוודא אחרי כל פריסה שה-callback ב-Meta מצביע
  לייצור (`ensureWebhookCallback`). ה-verify token הוא `WA_VERIFY_TOKEN`.
- **זהות:** מספר שולח מותאם ל-`app_users.whatsapp`; מי שאינו רשום נחסם. מספרים
  נוספים לכל אדם במסך הצוות.
- **הודעות שגולדה פותחת בעצמה, לבעלים בלבד (`lib/golda-nudge.js`):**
  - הכנה לפני פגישה (`lib/golda-meeting-brief.js`): `golda-queue` (כל 10 דקות)
    בודק אם יש פגישה עם שעה בעוד 10 עד 70 דקות, ומעיר את
    `golda-briefing-background` עם `{ task: 'meeting-briefs' }`. נשלחת פעם אחת
    לפגישה וליום (`app_meta/goldaMeetingBriefs.keys`), ושוב רק כשהשעה זזה ב-30
    דקות או יותר; נרשמת כעבודה `golda-meeting-brief` רק כשנשלחה או נכשלה. בלי
    מודל: התדריך נבנה מהרשומות, וכולל (כל חלק רק כשיש בו משהו) את המשתתפים כאנשי
    קשר עם התפקיד, המגע האחרון והמייל האחרון, את השחקנים והעסקאות הפתוחות, שתי
    השיחות האחרונות, הפרויקט, עד שני אזכורים בתקשורת והצעות ממייל שמחכות. מייל
    שמוצמד לעסקה והצעות ממייל רק למנהל מערכת. התדריך פג בתחילת הפגישה (לא מגיע
    אחריה); מחוץ לחלון 24 השעות יוצאת תבנית עם שורה אחת והכפתור מביא את השאר.
    משתתף שלא הותאם לאיש קשר: הכתובת לא בכרטיס של אף איש קשר, או שהשם מתאים
    ליותר מאחד; מוסיפים את הכתובת לכרטיס. פגישה בלי שחקן מקושר מקבלת תדריך קצר
    עם הצעה לקשר שחקן. לפי בקשה, לכל תפקיד ובשפה שלו: הכלי `meeting_brief`.
  - הצעות ממייל (גל 4, `lib/golda-offers.js`, מנהל מערכת בלבד): הסנכרון של
    Gmail מסמן הודעה נכנסת ממועדון או מאיש קשר של מועדון, מ-14 הימים האחרונים,
    שמזכירה שחקן שלנו ונקראת כמו הצעה (`mail_messages/{id}.offer`: ציון, מילים
    ומזהים, אף פעם לא טקסט). בריצה השעתית, ביום, לפני שאר ההודעות שלה, יוצא
    לבעלים כרטיס אחד עם שלושה כפתורים: להכין טיוטת עסקה, לא הצעה, להזכיר בעוד
    שבוע. לכל היותר אחד בשעה ושלושה ביום (`app_meta/goldaOffers`: day, sentToday,
    lastSentAt), ולא על גבי שאלה שלה שלא נענתה. "להכין" עובר לשיחה: היא קוראת את
    המייל שוב מ-Gmail לתור הזה בלבד, מראה בדיוק מה ייכתב, ופותחת או מעדכנת את
    העסקה רק אחרי "כן" בהודעה מאוחרת; "בטלי" מחזיר הכול. הצעה שלא מגיעה: המייל
    לא ממועדון או מאיש קשר שב-CRM (הסנכרון לא קורא כתובות לא מוכרות), לא מזכיר
    שחקן מיוצג או בתהליך, ישן מ-14 יום, או שהמילים לא עברו את הסף. "לא הצעה" (בכרטיס,
    בשיחה או במסך העסקאות) מפסיק להציע אותה; המייל נשאר. מייל שנמחק ב-Gmail:
    `mail_offers` עונה שאי אפשר לקרוא אותו, ושום דבר לא נכתב.
  - מעקב תקשורת (גל 4, `lib/golda-media.js`, העבודה `golda-media`): פעם ביום,
    באותה פונקציית רקע של הרדאר ועם נעילה משלה (`app_meta/goldaMedia.lockUntil`),
    8 שחקנים מיוצגים במעבר (קודם מי שיש לו עסקה פתוחה או פרויקט פעיל ולא נבדק
    יומיים, אחר כך לפי תור; `app_meta/goldaMedia.scanned`). קריאה אחת למודל עם
    חיפוש רשת, עד 8 דקות, סוג עלות `media` ולכל היותר 15% מהתקרה היומית. למודל
    נשלחים שם, מועדון ועמדה בלבד. נשמר רק עמוד עם כתובת שהחיפוש החזיר, מ-14
    הימים האחרונים, שמבהיר שזה השחקן שלנו; לא רשתות חברתיות ולא Transfermarkt.
    עמוד על אדם אחר: עורך לוחץ "לא על השחקן הזה" בדף השחקן, והעמוד לא נשמר שוב
    (נרשם ביומן הפעולות). אין הודעה נפרדת: האזכורים נכנסים לתדריך הבוקר (עד 5
    מ-24 השעות האחרונות), לדף השחקן, לתדריך לפני פגישה ולשיחה (`player_media`).
    לעצור: תקרה 0 במסך מערכת ← מכסות (עוצר את כל העבודה העצמאית של גולדה).
  - האתר עוקב אחרי ה-CRM (`lib/golda-site-follow.js`): בריצה השעתית, ביום
    ואחרי התדריך, שחקן מיוצג שהשתנה מול `app_meta/goldaSiteFollow.seen`
    מקבל טיוטה לאתר ושאלה "לפרסם?". שום דבר לא מתפרסם בלי "כן" בהודעה מאוחרת.
  - רדאר השוק (`lib/golda-radar.js`): הסריקה (`golda-radar`) בונה לבד את רשימת
    המעקב מה-CRM (מועדונים וליגות של השחקנים, של דרישות פתוחות ושל עסקאות
    פתוחות, ועוד ליגות הבכירות בישראל), כמה מועדונים בכל סריקה לפי תור, ושומרת
    רק ממצא שיש לו קישור למקור שהחיפוש עצמו החזיר ושנוגע לשחקן או למועדון שלנו.
    שום סכום ושום תנאי חוזה לא נשלחים למודל. בריצה השעתית, ביום, אחרי התדריך
    ורק בשעה שלא יצאה בה הודעה אחרת שלה, יוצא כרטיס אחד ("רדאר שוק" 📡) עם שלושה
    כפתורים, עד 3 ביום. "לא רלוונטי" ו"תזכירי בעוד שבוע" נענים בלי קריאה למודל
    ומעדכנים את `golda_radar/{id}.state` ואת מה שהיא למדה
    (`app_meta/goldaRadar.prefs`: סוג, מועדון וליגה שנדחו שוקעים, כאלה שביקשו
    עליהם פנייה עולים). "להכין פנייה" עובר לשיחה, שמנסחת טיוטה בלבד דרך
    `golda-outreach`; לו שולח בעצמו. הסריקה עוצרת בתקרת העלות היומית, ולא
    לוקחת לבדה יותר מחצי ממנה. לעצור את הרדאר לגמרי: תקרה 0 במסך מערכת ← מכסות
    (עוצר את כל העבודה העצמאית של גולדה).
  - זיכרון קשרים (`coldNudge` ב-`lib/golda-network.js`): באותה ריצה שעתית, בשעה
    שלא יצא בה כלום, לכל היותר פעם ביום: איש קשר שקשור לעסקה פתוחה או לדרישה
    פתוחה ולא דיברו איתו 60 יום, עם הצעה לנסח הודעה (טיוטה בלבד). אותו איש קשר
    לכל היותר פעם ב-30 יום (`app_meta/goldaColdContacts`). הסף במפת הקשרים
    באפליקציה (90 יום) לא השתנה.
  - **החריג היחיד: שחקן מחובר (`lib/golda-player-sends.js`).** שחקן מיוצג
    שאדמין חיבר לגולדה (מספר + מתג בכרטיס "גולדה לשחקן") מקבל רק מה שאדמין
    הפעיל לו, כל סוג במתג משלו (`players.goldaWeek`, `goldaTrainingReminder`,
    `goldaMatchWish`): הלוח לשבוע במוצאי שבת 21:00 (או ראשון בבוקר עד 12:00
    אם התפספס), תזכורת שעתיים לפני אימון, בהצלחה ארבע שעות לפני משחק (בערב
    שלפני ב-20:00 כשזה נופל לפני 08:00). `golda-queue` בודק כל 10 דקות ומעיר את
    `golda-briefing-background` עם `{ task: 'player-sends' }`. פעם אחת לכל אירוע
    ולכל שבוע (`app_meta/goldaPlayerSends`); השחקן והאימון/המשחק נקראים שוב
    רגע לפני השליחה, כך שאימון שבוטל לא מקבל תזכורת ואימון שזז מקבל תזכורת
    "שינוי". מחוץ לחלון 24 השעות יוצאת רק תבנית שנושאת את הטקסט (brief /
    digest), אף פעם hello_world, והטקסט המלא פג בתחילת האירוע. השחקן כותב
    "די" / "הפסיקי" / "stop" → שלושת המתגים כבים, היא מאשרת בשורה, והאדמינים
    מקבלים את זה בעדכונים משחקנים (`golda_player_notes`). כלי לאדמין:
    `player_messages`.
  - שאלה יומית (`lib/golda-daily-question.js`): פעם ביום בין 13:00 ל-19:00,
    על הפער החשוב ביותר בנתוני שחקן מיוצג. מצב ב-`app_meta/goldaDailyQuestion`;
    "בלי שאלה יומית" בוואטסאפ מכבה, "תחזירי את השאלה היומית" מדליק.
  - הצעת גרפיקה לאינסטגרם (`offerGraphics` ב-`lib/golda-instagram.js`): ללו
    בלבד, בין 10:00 ל-20:00, כשאף הודעה אחרת שלה לא יצאה באותה שעה. יום הולדת
    של שחקן מיוצג היום, או גול שלו במשחק של אתמול (`matches.playerStats`).
    כל אירוע פעם אחת, עד 3 ביום, אחת לשעה, עם כפתורים ובלי התמונה. מצב ב-
    `app_meta/goldaGraphicOffers`.
  - לא נשלחות שתיים באותה שעה, ולא בלילה.
- **רמז פציעה שגוי (גל 5, `lib/golda-injuries.js`):** רמז הוא אזכור מסוג פציעה
  בתקשורת מ-14 הימים האחרונים (`player_media`), או שלושה משחקים מקושרים ברצף
  בלי דקות, לשחקן בלי פציעה פתוחה. הוא לא כותב כלום לכרטיס השחקן. כשהוא שגוי:
  "לא פצוע" בכרטיס בוואטסאפ, בשורה בכרטיס הפציעות בדף השחקן (עורך), או בשיחה.
  זה שינוי מצב אחד (`app_meta/goldaInjuries.hints.{id}.state` = `dismissed`),
  ביומן הפעולות ועם ביטול, והרמז לא חוזר. "מאוחר יותר" דוחה אותו ב-7 ימים. כשהכתבה
  בכלל לא על השחקן: "לא על השחקן הזה" באזכור בדף השחקן, והעמוד לא נשמר שוב.
  כשנרשמה פציעה בטעות: "בטלי" מיד אחרי השמירה, או הסרה בכרטיס הפציעות; רמז שהפציעה
  שלו נמחקה חוזר לרשימה, אבל לא יוצא עליו כרטיס שוב. הכרטיס יוצא לבעלים בלבד, עד
  אחד בשעה ושניים ביום (`app_meta/goldaInjuries`: cardDay, cardsToday, lastCardAt),
  לא בשעות השקט, לא על גבי שאלה שלא נענתה ובלי התראה לטלפון.
  משחקים בלי דקות שהם החלטה של מאמן: "לא פצוע"; אין סף אחר לכוונן.
- **בתחזית העמלות אין סכום לעסקה (גל 5, `lib/golda-forecast.js`, מנהל מערכת
  בלבד):** לכל עסקה לפי הסדר: תשלומים מתוכננים שלא שולמו, אחרת תנאי העמלה
  (`deals/{id}.commissionTerms`), אחרת טקסט העמלה הישן. עסקה בלי אף אחד מהם
  ברשימת "אין סכום" עם הסיבה: `no_terms` (אין תשלומים ואין תנאים), `unclear_text`
  (הטקסט הישן לא נקרא כסכום או כאחוז), `no_salary` (אחוז מהשכר בלי שכר בעסקה),
  `no_fee` (אחוז מדמי העברה בלי דמי העברה). התיקון: בלוק העמלה בעסקה (או לבקש
  מגולדה: היא מראה ושומרת רק אחרי "כן"), או להוסיף את השכר או את דמי ההעברה
  לעסקה, או לתכנן תשלומים במסך הכספים. עסקה שלא מופיעה בכלל: השלב שלה מחוץ
  לשלושת התרחישים (למשל עסקה שנסגרה או שנדחתה), או שהתשלומים כבר שולמו כולם.
  תאריך שלא נקבע מסומן כמשוער (14 עד 120 יום לפי השלב); "תאריך סגירה צפוי"
  בבלוק מחליף אותו. המטבעות לא מתחברים לסכום אחד, בכוונה.
- **שינוי המשקלות של דירוג המועמדים (גל 5, המסך `/scouting/ranking`):** רק
  מנהל מערכת. בלוח המשקלות במסך: מספר בין 0 ל-100 לכל אחד משמונת הגורמים,
  "שמירה", והדירוג מחושב מחדש מיד לכל הצוות (`settings/prospectRank`, עם מי ומתי
  שמר). כל המשקלות באפס נדחים. "חזרה לברירת המחדל" מחזיר 20, 20, 15, 20, 10, 5, 5,
  5. משקלות ששואלים את גולדה בשיחה ("תדרגי בלי הגיל") הם לתשובה אחת ולא נשמרים.
  מסמך שנמחק או שלא נקרא: הדירוג חוזר לברירת המחדל ואומר זאת. שורה עם "מעט נתונים"
  לא מתוקנת במשקלות אלא בשדות החסרים שהיא מציגה (תאריך לידה, ליגה, חוזה, אזרחות,
  וידאו).
- **גרפיקה לאינסטגרם (`lib/golda-graphic.js`, הכלי `instagram_graphic`):**
  מי שמותר לו לערוך שחקן מבקש ("תכיני גרפיקה לחתימה של X"). התמונה מצוירת
  בשרת (resvg + jpeg-js, בלי מודל ובלי שירות חיצוני) מהתמונה של השחקן ב-CRM או
  מתמונה שנשלחה עם הבקשה, ובלי תמונה כרטיס מילים. פוסט 1080×1350 או סטורי
  1080×1920, עד 4.5MB. בוואטסאפ היא יוצאת כתמונה (ואם Meta מסרבת, כמסמך), ואחריה
  הכיתוב בהודעה נפרדת. באפליקציה הכיתוב מוצג עם כפתור "העתק". הקובץ נשמר ב-
  `files/{id}`, ובהיסטוריה של השיחה נשמרת רק ההפניה. גולדה לא מעלה לאינסטגרם
  ולא שולחת את התמונה לאף אחד אחר. הפונטים והסימן נכללים בפונקציות
  `whatsapp-agent-background` ו-`golda-chat-background` (`netlify.toml`).
- **עומק החשיבה (`lib/golda-effort.js`):** שאלת בירור קצרה רצה ב-`medium`,
  שיחת חולין ב-`low`, וכל השאר (שינוי, שיקול דעת, קובץ, הקלטה, אתר, יוטיוב,
  תשובה לשאלה שלה) ב-`xhigh`. הרמה נרשמת בשימוש של הריצה (`effort`).
- **מכסה יומית:** `GOLDA_DAILY_LIMIT` (ברירת מחדל 150 הודעות לאדם). השימוש
  של היום במסך המכסות.
- **ביטול פעולה:** מסך גולדה ← פעולות ← "בטל", או "בטלי" בוואטסאפ. כל שינוי
  של גולדה ב-`audit` עם `via: 'golda'` ועם `onBehalfOf`.
- **התדריך/התראה לא הגיעו (אוקטובר 2026):** וואטסאפ מאפשר לעסק לכתוב חופשי רק
  24 שעות אחרי ההודעה האחרונה של האדם ("חלון שירות"). מחוץ לחלון Meta מקבלת
  את ההודעה (200) ומכשילה אותה בסטטוס 131047. הטיפול ב-`lib/wa-outbox.js`:
  כל הודעה יזומה נרשמת ב-`wa_outbox` (`sent` → `delivered`/`read`, או `queued`
  כשהחלון סגור / נכשל ב-131047). כשהחלון סגור נשלחת תבנית התנעה אחת (לכל היותר
  אחת ל-12 שעות לאדם), והודעה כלשהי מהאדם (או לחיצה על כפתור התבנית) משחררת
  את מה שחיכה. `wa_contacts/{phone}`: `lastInbound`, `lastFailure`,
  `lastReengageAt`. מסך גולדה ← התדריך שלי ← "משלוח הודעות יזומות" מראה את
  המצב לאדם עצמו.
- **התבניות `golda_digest` ו-`golda_update`:** נוצרות/נבדקות אוטומטית
  (`lib/wa-templates.js`) בכל פריסה, ב-`whatsapp-setup?key=…&template=1`, וכל
  שעה מהתדריך כל עוד אחת ממתינה; המצב ב-`app_meta/whatsapp.templates`.
  `golda_digest` נושאת את העדכון עצמו (כותרת + שורת תמצית, `digestOf` ב-
  `lib/wa-outbox.js`; בלי שורות חדשות, עד 640 תווים) וכפתור לפירוט המלא, ונשלחת
  לכל עדכון; `golda_update` ("יש עדכון, לחץ") היא הגיבוי, לכל היותר אחת ל-12
  שעות. יצירה וקריאת הסטטוס דורשות `whatsapp_business_management` על `WA_TOKEN`;
  לטוקן הנוכחי אין אותה (`status: error`, `(#200) You do not have permission`),
  ולכן התבניות נוצרות **ידנית** דרך Graph API Explorer עם המשתמש של לו (JSON
  הרכיבים ב-`wa-templates.js`, `DIGEST`/`UPDATE`), על החשבון שממנו גולדה שולחת.
  השליחה לא תלויה בסטטוס: גולדה מנסה את `golda_digest`, ואם Meta עונה 132001 (לא
  קיימת / עדיין לא מאושרת) את `golda_update`, ורק אז `hello_world` (שקיימת רק על
  חשבון הבדיקה). הצלחה ראשונה נרשמת כ-`accounts["sent:<phone_id>"] = APPROVED`
  ב-`app_meta/whatsapp.templates`. תבנית ש-Meta דחתה/השהתה (REJECTED/PAUSED)
  מדולגת. הסיבה לכישלון ב-`wa_contacts.lastReengageError` ובהערות העבודה
  `golda-briefing`; מסך גולדה ← התדריך שלי מראה איזו תבנית נשלחה לאחרונה.
  דחייה (`rejected_reason`) דורשת שינוי נוסח ב-`wa-templates.js` ויצירה מחדש.
- **המפתח של השרת ל-Meta והמעבר למספר של גולדה (נובמבר 2026):** `WA_TOKEN`
  שולח הודעות בלבד. לניהול החשבון (סטטוס בדיקה, רישום מספר, תבניות) לו לוחץ
  פעם אחת "התחבר עם פייסבוק" במסך ניהול ← וואטסאפ (`meta-connect`, Facebook
  Login for Business על האפליקציה שלנו, תצורה `LOGIN_CONFIG_ID` ב-
  `lib/meta-auth.js` או `META_LOGIN_CONFIG_ID`). התצורה חייבת להיות מסוג
  WhatsApp Embedded Signup, כדי שבחלון של פייסבוק בוחרים את "Golda - Gold AS";
  תצורה מסוג General נותנת מפתח שלא רואה את החשבון (מצב `no_access`, ו-
  `reachesWaba: false` ב-`app_meta/metaConnect`). השרת מחליף את הקוד במפתח (עם
  `WA_APP_SECRET`), שומר אותו חתום ב-`app_secrets/meta` (לא נקרא מהאפליקציה),
  ותקציר בלי סודות ב-`app_meta/metaConnect`. העבודה `meta-onboard` (כל שעה ב-:45,
  `meta-onboard-cron`) רושמת את 055-295-9496 עם PIN שהשרת מייצר ושומר חתום, מנויה
  את האפליקציה על החשבון, יוצרת את התבניות שם, מעבירה את גולדה
  (`app_meta/whatsapp.primaryPhoneId`, `lib/wa-api.js` בוחר מספר ומפתח) ומודיעה
  ללו פעם אחת. כל עוד Meta בודקת את החשבון הרישום נדחה (#100) והמצב
  `waiting_for_meta`; אחרי שהמעבר הושלם בדיקה אחת ביום. מצב: מסך ניהול ←
  וואטסאפ, או `meta-connect?status=1` עם `x-sync-secret`.

## 7. אימייל (תקציר יומי)

- נשלח מ-Gmail של הסוכנות עם `GMAIL_APP_PASSWORD`. מי מקבל: `app_users.emailAlerts`.
- אם `send-alerts` נכשל ב-535: הסיסמה פגה (סיסמת אפליקציה חדשה ב-Google).

### התראות לטלפון (Web Push)

- כל משתמש מפעיל בעצמו במסך "התראות" ("התראות לטלפון" → הפעלה). באייפון רק מהאפליקציה שבמסך הבית (iOS 16.4+).
- יוצאות מ-`send-alerts` בבוקר (06:00 UTC), אחרי האימייל: רק ההתראות הקריטיות של חוזה, הסכם ייצוג, עסקה תקועה, משימה באיחור (לבעל המשימה) ותשלום באיחור (למנהלי מערכת). כל אחת פעם אחת לאדם (`app_meta/pushSent`). לא בין 22:00 ל-08:00.
- המכשירים ב-`push_subscriptions` (רק הפונקציות קוראות). מכשיר ששירות ההתראות אומר שאיננו (404/410) נמחק; משתמש שהושבת מאבד את מכשיריו בריצה הבאה.
- זוג המפתחות נוצר לבד בפעם הראשונה ב-`app_secrets/push`, החלק הפרטי חתום (`lib/seal.js`). מחיקת המסמך = מפתחות חדשים, וכל המכשירים צריכים להפעיל מחדש.
- "לא הגיע": במסך ההתראות "שליחת בדיקה". בהערות הריצה של `send-alerts` מופיע `phones: N sent to M people`.

## 8. גישה והרשאות

- תפקידים: admin / manager / viewer (`packages/domain/src/permissions.ts`).
  `scout` ו-`player` שמורים במודל לעתיד ואינם מעניקים דבר.
- הוספה/השבתה/הסרה במסך הצוות. השבתה (`active: false`) חוסמת כניסה בלי למחוק
  את הרשומה.
- הבעלים (`OWNER_EMAIL`) תמיד admin ואינו ניתן לשינוי מהמסך.
- דומיין חדש (תצוגה מקדימה) מתווסף ל-Firebase Auth אוטומטית ב-`deploy-succeeded`.

## 9. פריסות וקרדיטים של Netlify

- כל פריסת ייצור עולה כ-15 קרדיטים. לכן עבודה נאספת לענפים ונמזגת פעם אחת.
- המונה החודשי במסך המכסות (`app_meta/deploys`), נספר ב-`deploy-succeeded`.
- תצוגה מקדימה: `https://deploy-preview-<N>--goldas-crm.netlify.app`.
- אם נגמרו הקרדיטים: הפריסות נכשלות עד תחילת החודש; האפליקציה ממשיכה לרוץ.

## 10. שגיאות באפליקציה

- `ErrorBoundary` תופס קריסת רינדור ומציג מסך התאוששות; `window.onerror` ו-
  `unhandledrejection` נרשמים ל-`client_errors` (עד 5 לטעינת עמוד).
- מסך ניהול ← שגיאות: הודעה, מסך, גרסה, מי. אם הגרסה ישנה, המשתמש פשוט לא
  רענן; ה-service worker יחליף בטעינה הבאה.

## 11. בדיקות ו-CI

```
npm test                 # domain (vitest) + functions (node --test)
npm run typecheck
npm run build
node scripts/check-functions.mjs   # כל פונקציה נארזת כמו ב-Netlify
npm run e2e              # Playwright: מסך כניסה בעברית/RTL, manifest, sw, SPA fallback
```

CI (`.github/workflows/ci.yml`) מריץ את כולם על כל PR. מיזוג רק כשירוק.

## 12. משתני סביבה (Netlify)

| משתנה | למה |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_KEY` | חשבון שירות (JSON) לכל הפונקציות ולסקריפט השחזור |
| `OWNER_EMAIL` | הבעלים, תמיד admin |
| `ANTHROPIC_API_KEY` | גולדה |
| `GOLDA_DAILY_LIMIT` | מכסת הודעות לאדם ליום (150) |
| `WA_TOKEN`, `WA_PHONE_ID`, `WA_APP_ID`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `WA_WABA_IDS`, `WA_ALLOWED_NUMBERS`, `WA_ASSISTANT_NAME` | WhatsApp Cloud API |
| `SCRAPER_API_KEY` | TM Watch |
| `IG_ACCESS_TOKEN` | אינסטגרם הסוכנות |
| `GMAIL_APP_PASSWORD` | תקציר יומי |
| `CRM_SYNC_SECRET` | גישת סקריפטים ובדיקות מצב (`x-sync-secret`) |
| `META_LOGIN_CONFIG_ID` | (רשות) תצורת "התחבר עם פייסבוק"; ברירת המחדל בקוד (`lib/meta-auth.js`) |
| `EXA_API_KEY` | (רשות) קריאת ההתאחדות מהשרת דרך Exa API; בלעדיו שרת ה-MCP הציבורי |
| `WEBHOOK_SECRET` | חתימת אירועי Netlify ל-`deploy-succeeded` |
| `SEAL_KEY` | חתימת nonces פנימיים בין פונקציות |
| `URL` | מוגדר על ידי Netlify, כתובת האתר |

ערכים לא נכתבים לעולם בקוד, בצ'אט או ביומן.

## 13. תמונת מצב, חיתוכים וייצוא
- המסך: כרטיסייה "תמונת מצב" בבית. לוח אחד עם כל הגרפים; המסננים והתקופה
  בכתובת (`?f=stage:represented|category:youth&period=season`), אז קישור הוא
  תצוגה שמורה. לחיצה על אריח, פלח או עמודה מסננת את כל הלוח; לחיצה חוזרת
  מסירה. גרף חדש על הלוח: שורה ב-`BOARD` ב-`pages/Snapshot.jsx`
  (מקור, ממד, מדד, סוג גרף, מסנן קבוע אופציונלי). שורת המבט-על (מגמות,
  משפך, ציר זמן חוזים, מפות חום) מוגדרת ב-`OVERVIEW` באותו קובץ.
- תצוגות שמורות: אוסף `saved_views` ({ name, query }). "שמור תצוגה" בשורת
  הסינון שומר את הכתובת הנוכחית; לחיצה על השם מחילה אותה; ✕ מוחק (עורכים
  בלבד). שינוי שם: לעת עתה מוחקים ושומרים מחדש.
- ממד או מדד חדש: מוסיפים רשומה ל-`DIMENSIONS` / `MEASURES` ב-
  `packages/domain/src/engines/analytics.ts` (עם `sources` שבהם הוא תקף), ואז
  `npm run build -w @goldas/domain`. המסך, הסינון המהיר והייצוא מקבלים אותו לבד.
- ייצוא ממסך רשימה: `lib/exportView.js` בונה `listReport` ומוסר לבונים. ייצוא
  מהמסך "תמונת מצב": `exportAs` ב-`pages/Snapshot.jsx` בונה דוח מלא עם PNG של
  הגרפים (`toPng`). הדפסה פותחת חלון בלחיצה ואז מזריקה אליו PDF עם `autoPrint`;
  אם הדפדפן חסם חלונות קופצים, מורידים PDF ומדפיסים ממנו.
- בדיקה מקומית בלי Firestore: `apps/web/dev/harness.html?s=snapshot` (נתוני
  דוגמה), ו-`scripts/mobile-shots.mjs` לצילומי טלפון.
- עברית ב-PDF: `lib/pdfHebrew.js` (Heebo + סידור חזותי). טקסט הפוך בקובץ
  פירושו ש-`bidiVisual` לא זיהה את הריצה; מוסיפים מקרה לבדיקה שם.

## Google calendar sync ("Gold A&S Player Schedule")

What: `calendar-sync-cron` (every 10 min) calls `calendar-sync-background`, which keeps CRM
matches and trainings and Lou's Google calendar in step, both ways (rules in
`netlify/functions/lib/gcal-sync.js`). Golda's writes to matches/trainings trigger it at once.

Setup (once): the calendar is shared with the Firebase service account's `client_email`
("Make changes to events"), and the Google Calendar API is enabled on the `gold-as-crm`
project. Until then each run stores `state: needs_share | needs_api` and the email to share
with in `app_meta/calendarSync`.

Settings in `app_meta/calendarSync`: `enabled: false` stops it; `mode: "push"` makes it
CRM -> calendar only; `calendarId` points it at another calendar. Run it now with
`POST /.netlify/functions/calendar-sync-background {"force": true}` (admin / manager token).

Safety: a pass stops without touching anything when the CRM returns no games or trainings
while the calendar has synced events, or when more than 40 events would be removed.

## Live player pages (`/p/<token>`)

What: a private page of one player for one club, made only when an admin asks Golda for it
("דף חי", "לינק לשחקן", "live page"). The PDF sheet stays the answer to "דף שחקן" / "CV".
Golda gives the link to the person who asked and to nobody else; he sends it himself.
A link works 14 days unless he names a period, 90 at most.

What a link exposes (the allow-list is `publicPlayer` in `netlify/functions/lib/player-pages.js`,
nothing else leaves the server): name, age and year of birth, positions, foot, height,
nationalities, current club and league, national team status, the video link, the public
profile link, the first profile photo, this season's totals, and a CV built from those same
fields. Never: notes, contract, salary, documents, phone numbers, agent details, deals,
interactions, tasks. Adding a field to the page means adding it to `publicPlayer` and to the
key list in the test "a player record full of private fields" in
`netlify/functions/lib/__tests__/player-pages.test.js`.

Revoke a link (it stops at once, and cannot be brought back; make a new one instead):
- in the CRM: the player's page, card "Live links" ("לינקים חיים"), button "Revoke" ("חסימה"), editors only;
- by Golda: "בטלי את הלינק של <player> ל-<club>";
- by hand: in the collection `player_pages`, set `revokedAt` on the link's document to any
  number (the time in milliseconds). Deleting the document works too.
Deleting the player also closes his links: the page answers "not available".

Where things are stored: collection `player_pages`, one document per link, read and written
only by functions (`player-page`, `player-links`, Golda). The document id is the SHA-256 of
the token; the token itself is kept sealed (`tokenSealed`, `lib/seal.js`), so a database
export or a backup holds no working link. Openings: `opens` (total), `firstOpenAt`,
`lastOpenAt`, and `openLog`, the last 100 as `{ at, device }` where device is `phone` or
`desktop`. No IP address and no browser string is kept. An opening is counted when the
page's script asks for the data, so a link preview (WhatsApp) is not one; a reload within a
minute is not counted again; the CV download and the photo are not openings. A look from a
browser that is signed in to the CRM is not counted either (the page says so in a banner).

First-opening notice: the first counted opening sets `noticeState: "pending"` and calls
`player-page-notify-background`, which sends the owner one WhatsApp line. `golda-queue-cron`
picks up any link left `pending`. It is sent at most once per link: `sent`, `failed` and
`skipped` (no owner number) are final, and a link left at `sending` means a run died in the
middle; nothing retries it, on purpose. To send it again by hand set `noticeState` back to
`pending`.

A club says the link does not work: every bad case (unknown, expired, revoked, deleted
player) gives the same sentence on purpose. Look the link up on the player's card to see
which it was.

See it without a backend: `cd apps/web && npx vite --config vite.harness.config.js`, then
`/dev/app.html?path=/p/demo` (also `demo-he`, `demo-bare`, `demo-vimeo`, `demo-preview`,
`gone`, `broken`) and `/dev/app.html?path=/players/p1` for the card (`&role=viewer`,
`&theme=dark`).

## Representation agreements (`/sign/<token>`)

What: an admin makes a representation agreement for a player from the agency's template, in the
CRM (player page, card "Representation agreement" / "הסכם ייצוג") or through Golda
("הסכם ייצוג ל<שחקן>"). The signer opens a private link, reads the text, types the name and the
ID number, draws a signature and signs. The server builds the signed PDF, files it in the
player's representation documents, sets the representation's start and end on the player
through an audited change that can be undone from the Golda screen, and tells the owner once.
Nobody in the system claims the agreement is legally binding.

Template: Admin → "הסכמי ייצוג" ("Agreements"). One per language (he, en). Every save is a new
version; old versions stay under `agreement_templates/{lang}/versions/{n}`, and each agreement
keeps its own frozen text. Without a template, creating an agreement is refused with a sentence
that says where to make one. The agency signature (drawn once per admin, same tab) goes on the
agreements that admin creates; without it the PDF prints the agency's name and the creator's.

Links: 14 days by default, 30 at most, one use. A new link (CRM "New link" / Golda "לינק חדש
להסכם") kills the old one at once; "Revoke" / "חסימה" kills it for good. After 10 failed
submissions the link locks; give a new link. A dead, expired, revoked, locked or used link gets
the same neutral sentence on purpose; look at the card to see which. After signing, the signer
can download the signed PDF for 30 minutes from the same browser.

Filing: the signing request files at once. If the PDF or the file save fails, the agreement
stays "signed, filing failed" ("נחתם, התיוק נכשל"); the signature is never lost.
`golda-queue-cron` (every ten minutes) kicks `agreement-file-background`, which retries filings
left `pending` for over two minutes, `failed`, or stuck in `working` for over five, up to 12
tries (about two hours), and sends the owner notices. If the notice went out before filing
finished, a second notice says when the PDF is in the file. The file id is `agr_<agreement id>`,
so a retry never makes a second copy. After 12 tries: fix the cause (see `filingError`, a code
only) and press "Retry now" on the card (admins), which tries once more at once, whatever the count.

Where things are stored (functions only, the browser never reads them): `agreements`,
`agreement_links` (pointers by token hash), `agreement_templates`, `agreement_signatures`,
`agreement_drafts`. The shapes are listed at the top of `netlify/functions/lib/agreements.js`.
The ID numbers live only in `agreements/{id}.signers` and in the PDF: never in logs, audit
lines, Golda's memory or error reports. The PDF file itself sits in `files` like any upload.

See it without a backend: `cd apps/web && npx vite --config vite.harness.config.js`, then
`/dev/app.html?path=/sign/demo` (also `demo-minor`, `demo-en`, `signed`, `gone`),
`/dev/app.html?path=/players/p1` for the card and `/dev/app.html?path=/system/agreements`
(`&templates=none` for no template, `&theme=dark`).

## Gmail: the agency's mail on its records

What: once Lou connects the mailbox (System › Email, one button and Google's consent
screen), `gmail-sync-cron` (every 15 min) calls `gmail-sync-background`, which asks Gmail
only for mail to or from the addresses the CRM knows (a contact's `contactEmail`, a club's
`emailDomain`; never a free mail domain such as gmail.com) and keeps what matches in
`mail_messages`: ids, date, names and addresses, subject, Gmail's snippet, attachment
names, and the contact, club and deal links. No body text, no attachments. Rules and
matching in `netlify/functions/lib/mail-store.js`. The permission is `gmail.readonly` only.

Connection: the same Google OAuth client as YouTube (System › YouTube) and the same return
address (`youtube-connect`); a state starting `gmail-` is the Gmail one. The refresh token
is sealed in `app_secrets/gmail`; the status (address, last sync, how many linked, problem)
is in `app_meta/gmail`. The first connection reads back 90 days; an address added later to a
contact or a club is read back 90 days at its first run. Afterwards each run asks Gmail's
history whether anything arrived since the last one and searches only then.

The Gmail API is switched on by the server's own service account (on "connect" and when a
run finds it off, at most once a day). If it cannot (no role for it), System › Email says
so: enable "Gmail API" on the gold-as-crm project by hand.

Disconnect (System › Email) deletes the key, every stored message and the sync state. It
does not revoke the permission at Google, because the mailbox may be the YouTube account
and revoking the client there would cut YouTube too; to withdraw it fully, remove the app
in the Google account's security settings (and connect YouTube again if it was the same
account). `mail_messages` is left out of the backups on purpose.

Who sees it: admins and managers see a club's and a contact's mail; mail linked to a deal is
admin-only (it is the negotiation, like the deal's money); viewers see none. Golda's
`mail_recent` follows the same rule and is never available to the player role. A wrong link
is fixed on the record (move to another deal, take off the deal, "not agency mail"); the
fix is kept in the message's `override` and survives every sync.

Finding the addresses (`netlify/functions/lib/mail-addresses.js`): mail attaches only where
a contact has `contactEmail` or a club has `emailDomain`, so before each sync the same job
looks for the missing ones. It reads the mail Lou SENT in the last 365 days, metadata only
(the To/Cc/Bcc and Date headers; never a body, a subject or a snippet), and compares the
recipients' names with the names of the contacts that have no address. The list of
recipients is never stored; only what fits a CRM record is.

- Saved by itself: a contact's address when the recipient's name is the contact's full
  name (two words or more, any order, Hebrew or English), one contact has that name, one
  address carries it, and the address is not the mailbox's own, another contact's, a
  no-reply or a shared office box. A club's domain when it is the host of the club's own
  `website` (not a social or listing site, not a free mail domain, not shared by two clubs)
  and at least one sent mail went to it. The record gets `contactEmailSource: 'mailbox'` /
  `emailDomainSource: 'website'`, `…FilledAt`, and a line in `audit` (via `mail-addresses`).
- Anything less sure waits in `mail_suggestions` (`{ kind, targetId, value, reason, state }`)
  and shows in System › Email, "Addresses found", where an admin approves or dismisses it,
  approves all that stand alone, or removes a value the server saved. A dismissed
  suggestion and a removed value are remembered there (`dismissed`, `removed`) and never
  come back for that record.
- Pace: a new pass starts at most once a day; a pass reads at most 1,200 Gmail calls per
  run and goes on from its cursor in the next runs (every 15 min) until the year is read,
  then later passes read only the sent mail since the last one. A new contact or club
  without an address starts one more full-year pass. Timestamps and the cursor are in the
  private `mail_state/sync.fill`; `app_meta/gmail.found` holds two counts only. It does
  not run while the mailbox is not connected or the Gmail API is off, and a failure in it
  never stops the sync. Disconnect deletes the undecided suggestions; values already on
  records, and the dismissed/removed memory, stay.

## System status from outside (`/.netlify/functions/system-status`)

One small page that says how the system is doing, readable without signing in, so a check after a change needs nobody's computer:

`https://goldas-crm.netlify.app/.netlify/functions/system-status`

- `jobs`: each scheduled job's last run (ok or error, when, how long, whether one is running now, when it last failed).
- `mail`: whether the mailbox is connected and being read (`state`: `ok`, `no_addresses`, `needs_api`, `error`), how many contact addresses and club domains mail is read for, how many messages are kept, when it was last read, and two counts from the address search: `addressesFilled` (values the server saved by itself) and `suggestionsOpen` (waiting for a decision in System › Email). Three more say how far that search got, so "nothing found" can be told from "nothing to look for": `addressSearch` (`never`, `running`, `done`), `addressTargets` (contacts and clubs it looks for; 0 means every contact already has an address or there is none with a name) `sentRead` (sent messages read in the current pass; after the first day that is the daily pass, so it is the mail sent since the day before, usually a small number) and `sentReadYear` (sent messages the last pass over the whole year read; `null` until such a pass has finished and counted, `0` when the mailbox sent nothing in the year). Read `sentReadYear`, not `sentRead`, to judge an empty result: many messages read and nothing found means the mail was not sent to the CRM's contacts by name; few messages means this mailbox is hardly used for sending.
- `backup`: the latest backup and the latest good one (read back, copied outside the database, how many documents).
- `notifications`: how many devices take notifications.
- `cost`: what Golda's model calls cost today in US dollars (`todayUsd`), the day's ceiling for the work she does on her own (`capUsd`), and whether that ceiling is reached (`capped`).
- `whatsapp`: whether Golda is on her own number yet (`ownNumber`, `ownNumberAt`), when the server last asked Meta (`checkedAt`), and Meta's two words about the account (`businessVerification`, `accountReview`). Never the number itself.

It is open, so it holds states, times and counts only: no names, addresses, ids, file names or error texts. Every word in it comes from a fixed list in `lib/system-status.js`; anything else comes out as `unknown`, and `system-status.test.js` proves nothing private gets through. To add a fact, add it there as a number, a time, a yes/no or a word from a list, never as free text. The reason behind an `error` is in System › Health, for a signed-in admin. Netlify's edge keeps an answer for a minute.

## Golda's cost ledger and the daily ceiling (`lib/golda-cost.js`)

Every model call Golda makes ends with `record()`: the tokens and web searches the API reported are priced from the dated table at the top of `lib/golda-cost.js` and added to `golda_cost/{Israel date}` (sums of money and counts only: no message, name or prompt). The collection is read and written by functions only; System › Quotas shows it through the `golda-cost` function (admin only).

- **The ceiling** (`app_meta/goldaCost.capUsd`, 5 US dollars a day unless changed in System › Quotas, 0 to 100) applies to background work only: scouting, the radar, research, reviews, deal work. A conversation and a briefing are counted but never blocked. A background job asks `gate()` first and skips with a job note when the ceiling is reached; 0 switches background work off.
- **Golda tells the owner once**, in the day and after his briefing, on the day the ceiling is reached (`capNotice()`, wired into the hourly run in `golda-briefing.js`). Nothing is said at night, and a new day starts a new ledger.
- **Prices change.** The table carries the date it was read and its source. When Anthropic changes a price, or Golda moves to another model, update `PRICES` and `PRICES_AS_OF`; a model with no row is recorded at 0 and counted in `estimatedCalls`, never guessed. A turn the fallback model answered is priced at the requested model's rate.
- **A ledger that cannot be written never costs an answer**: the failure is logged (`[golda-cost]`) and the call goes on, so on such a day the meter reads low.

## Golda 3.0: the deal room, regulation pointers and her nightly self-review

**The deal room and what-ifs (`lib/golda-deal.js`, admins only).** `deal_scenarios` builds three scenarios (opening anchor, target, walk-away) from numbers on record only: the deal's salary, the salary in the club's requirement, the player's contract terms and what similar players of ours earn. A number the CRM does not have is listed as missing and never estimated; to fill it, save it on the deal or in the player's contract terms. A bare number in a deal or a requirement is read as euros per month, as the app shows it, and the answer says so. With the owner's own question one model call may word the reasoning (cost kind `deal`, skipped at the day's ceiling); a sentence with a number that is not in the facts is dropped. `finance_whatif` calculates a commission or a payment schedule and saves nothing; the arithmetic is in `packages/domain/src/engines/finance.ts`. A counter-offer is a draft through `outreach_prepare` / `outreach_link` that the owner sends himself.

**Regulation pointers (`lib/regulations.js`).** A dated table, like `lib/transfer-windows.js`. Each row has a status:

- `verified`: the statement was read on the regulator's own page on `readOn`, and the row carries the document, the article and the link.
- `unverified`: the document could not be opened from the build machine (FIFA's PDF library and the Israel FA's site refuse automated readers). Such a row states no rule: Golda says the topic was not checked and where to check it.

To verify or update a row, read the document, write the statement in `he`, fill `source` (document, article, readIn, url) and `readOn`, and set `status: 'verified'`; for the length of a representation agreement also fill `limitMonths`. A row read more than 180 days ago says so on its flag. FIFA's new RSTP takes effect on 1.1.2027: re-read the RSTP rows then. The suspension of the agent rules (fee cap, client pays, clearing house, dual representation) may end: re-read FIFA's agents news when it does. Israel is not in the windows table; add it to `lib/transfer-windows.js` with its source once the dates are read. Every flag ends with the line that it is a pointer and a lawyer should be asked; never remove it.

**Nightly self-review (`lib/golda-review.js`).** A step of the hourly `golda-briefing` run, once a night between 02:00 and 05:00 Israel time: for each answer marked 👎 in the last day that has no proposal yet (at most 5 a night, cost kind `review`, skipped at the day's ceiling) one model call proposes one short rule, written to `golda_prompt_proposals/{feedback id}` (functions only). A proposal that carries an address, a link, a long number or words copied from the conversation is dropped. The owner gets at most one proposal a day, between 09:00 and 20:00, in an hour when nothing else of hers went out, as a card with "לאשר" / "לדחות". Only approved rules enter her prompt, the ten newest. To take a rule out, tell her ("תבטלי את הכלל…") or set the document's `state` to `rejected`. `app_meta/goldaReview` holds the night it last ran and the day it last offered. The job's notes carry counts only.

**Eval cases (`netlify/functions/lib/__tests__/golda-evals.test.js`).** Hebrew requests run through the agent with a scripted model; they check the code's guardrails and run in CI with the other tests. Add a case there when a guardrail is added.

