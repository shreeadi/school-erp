/**
 * Notification texts in every supported language. Pure data and string work,
 * so it can be unit-tested without a database.
 *
 * Placeholders are {name}. Dates are passed as Date and formatted for the
 * reader's language; money is passed already formatted (₹1,250.00).
 */

export const LOCALES = ['en', 'hi', 'ta', 'kn', 'mr'] as const;
export type Locale = (typeof LOCALES)[number];

export const CATEGORIES = ['ANNOUNCEMENT', 'ATTENDANCE', 'HOMEWORK', 'RESULTS', 'LEAVE', 'FEES', 'LIBRARY', 'PAYROLL', 'SYSTEM'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
export type Channel = (typeof CHANNELS)[number];

type Text = { title: string; body: string };
type Template = { category: Category } & Record<Locale, Text>;

export const TEMPLATES = {
  'announcement.published': {
    category: 'ANNOUNCEMENT',
    en: { title: 'Notice: {title}', body: '{body}' },
    hi: { title: 'सूचना: {title}', body: '{body}' },
    ta: { title: 'அறிவிப்பு: {title}', body: '{body}' },
    kn: { title: 'ಸೂಚನೆ: {title}', body: '{body}' },
    mr: { title: 'सूचना: {title}', body: '{body}' },
  },
  'attendance.absent': {
    category: 'ATTENDANCE',
    en: { title: '{student} is absent today', body: '{student} was marked absent on {date}. If this is unexpected, please contact the class teacher.' },
    hi: { title: '{student} आज अनुपस्थित है', body: '{student} को {date} को अनुपस्थित दर्ज किया गया। यदि यह अपेक्षित नहीं है, तो कृपया कक्षा शिक्षक से संपर्क करें।' },
    ta: { title: '{student} இன்று வரவில்லை', body: '{date} அன்று {student} வருகையின்மை எனப் பதிவு செய்யப்பட்டது. இது எதிர்பாராதது என்றால், வகுப்பு ஆசிரியரைத் தொடர்பு கொள்ளவும்.' },
    kn: { title: '{student} ಇಂದು ಗೈರುಹಾಜರಾಗಿದ್ದಾರೆ', body: '{date} ರಂದು {student} ಗೈರುಹಾಜರಿ ಎಂದು ದಾಖಲಾಗಿದೆ. ಇದು ಅನಿರೀಕ್ಷಿತವಾಗಿದ್ದರೆ ದಯವಿಟ್ಟು ತರಗತಿ ಶಿಕ್ಷಕರನ್ನು ಸಂಪರ್ಕಿಸಿ.' },
    mr: { title: '{student} आज गैरहजर आहे', body: '{date} रोजी {student} गैरहजर म्हणून नोंदवले गेले. हे अपेक्षित नसल्यास कृपया वर्गशिक्षकांशी संपर्क साधा.' },
  },
  'homework.assigned': {
    category: 'HOMEWORK',
    en: { title: 'New {subject} homework', body: '{title}. Due on {due}.' },
    hi: { title: '{subject} का नया गृहकार्य', body: '{title}। जमा करने की तिथि {due}।' },
    ta: { title: 'புதிய {subject} வீட்டுப்பாடம்', body: '{title}. சமர்ப்பிக்க வேண்டிய நாள் {due}.' },
    kn: { title: 'ಹೊಸ {subject} ಮನೆಕೆಲಸ', body: '{title}. ಸಲ್ಲಿಸಬೇಕಾದ ದಿನಾಂಕ {due}.' },
    mr: { title: '{subject} चा नवीन गृहपाठ', body: '{title}. जमा करण्याची तारीख {due}.' },
  },
  'results.published': {
    category: 'RESULTS',
    en: { title: '{exam} results are out', body: 'Results of {exam} for {student} are now available.' },
    hi: { title: '{exam} के परिणाम घोषित', body: '{student} के {exam} के परिणाम अब उपलब्ध हैं।' },
    ta: { title: '{exam} முடிவுகள் வெளியாகின', body: '{student} அவர்களின் {exam} முடிவுகள் இப்போது கிடைக்கின்றன.' },
    kn: { title: '{exam} ಫಲಿತಾಂಶ ಪ್ರಕಟವಾಗಿದೆ', body: '{student} ಅವರ {exam} ಫಲಿತಾಂಶ ಈಗ ಲಭ್ಯವಿದೆ.' },
    mr: { title: '{exam} चे निकाल जाहीर', body: '{student} चे {exam} चे निकाल आता उपलब्ध आहेत.' },
  },
  'leave.student_approved': {
    category: 'LEAVE',
    en: { title: 'Leave approved for {student}', body: 'The leave from {from} to {to} was approved.' },
    hi: { title: '{student} की छुट्टी स्वीकृत', body: '{from} से {to} तक की छुट्टी स्वीकृत हो गई है।' },
    ta: { title: '{student} அவர்களின் விடுப்பு அனுமதிக்கப்பட்டது', body: '{from} முதல் {to} வரையிலான விடுப்பு அனுமதிக்கப்பட்டது.' },
    kn: { title: '{student} ಅವರ ರಜೆ ಮಂಜೂರಾಗಿದೆ', body: '{from} ರಿಂದ {to} ವರೆಗಿನ ರಜೆ ಮಂಜೂರಾಗಿದೆ.' },
    mr: { title: '{student} ची रजा मंजूर', body: '{from} ते {to} पर्यंतची रजा मंजूर झाली आहे.' },
  },
  'leave.student_rejected': {
    category: 'LEAVE',
    en: { title: 'Leave not approved for {student}', body: 'The leave from {from} to {to} was not approved. {note}' },
    hi: { title: '{student} की छुट्टी अस्वीकृत', body: '{from} से {to} तक की छुट्टी स्वीकृत नहीं हुई। {note}' },
    ta: { title: '{student} அவர்களின் விடுப்பு நிராகரிக்கப்பட்டது', body: '{from} முதல் {to} வரையிலான விடுப்பு அனுமதிக்கப்படவில்லை. {note}' },
    kn: { title: '{student} ಅವರ ರಜೆ ತಿರಸ್ಕೃತವಾಗಿದೆ', body: '{from} ರಿಂದ {to} ವರೆಗಿನ ರಜೆ ಮಂಜೂರಾಗಿಲ್ಲ. {note}' },
    mr: { title: '{student} ची रजा नामंजूर', body: '{from} ते {to} पर्यंतची रजा मंजूर झाली नाही. {note}' },
  },
  'leave.staff_approved': {
    category: 'LEAVE',
    en: { title: 'Your leave is approved', body: 'Your {type} from {from} to {to} was approved.' },
    hi: { title: 'आपकी छुट्टी स्वीकृत', body: '{from} से {to} तक आपकी {type} स्वीकृत हो गई है।' },
    ta: { title: 'உங்கள் விடுப்பு அனுமதிக்கப்பட்டது', body: '{from} முதல் {to} வரையிலான உங்கள் {type} அனுமதிக்கப்பட்டது.' },
    kn: { title: 'ನಿಮ್ಮ ರಜೆ ಮಂಜೂರಾಗಿದೆ', body: '{from} ರಿಂದ {to} ವರೆಗಿನ ನಿಮ್ಮ {type} ಮಂಜೂರಾಗಿದೆ.' },
    mr: { title: 'तुमची रजा मंजूर', body: '{from} ते {to} पर्यंतची तुमची {type} मंजूर झाली आहे.' },
  },
  'leave.staff_rejected': {
    category: 'LEAVE',
    en: { title: 'Your leave was not approved', body: 'Your {type} from {from} to {to} was not approved. {note}' },
    hi: { title: 'आपकी छुट्टी अस्वीकृत', body: '{from} से {to} तक आपकी {type} स्वीकृत नहीं हुई। {note}' },
    ta: { title: 'உங்கள் விடுப்பு நிராகரிக்கப்பட்டது', body: '{from} முதல் {to} வரையிலான உங்கள் {type} அனுமதிக்கப்படவில்லை. {note}' },
    kn: { title: 'ನಿಮ್ಮ ರಜೆ ತಿರಸ್ಕೃತವಾಗಿದೆ', body: '{from} ರಿಂದ {to} ವರೆಗಿನ ನಿಮ್ಮ {type} ಮಂಜೂರಾಗಿಲ್ಲ. {note}' },
    mr: { title: 'तुमची रजा नामंजूर', body: '{from} ते {to} पर्यंतची तुमची {type} मंजूर झाली नाही. {note}' },
  },
  'fees.receipt': {
    category: 'FEES',
    en: { title: 'Payment received: {amount}', body: 'We received {amount} for {student} ({invoice}). Receipt {receipt}.' },
    hi: { title: 'भुगतान प्राप्त: {amount}', body: '{student} ({invoice}) के लिए {amount} प्राप्त हुए। रसीद {receipt}।' },
    ta: { title: 'கட்டணம் பெறப்பட்டது: {amount}', body: '{student} ({invoice}) க்கான {amount} பெறப்பட்டது. ரசீது {receipt}.' },
    kn: { title: 'ಪಾವತಿ ಸ್ವೀಕರಿಸಲಾಗಿದೆ: {amount}', body: '{student} ({invoice}) ಗಾಗಿ {amount} ಸ್ವೀಕರಿಸಲಾಗಿದೆ. ರಸೀದಿ {receipt}.' },
    mr: { title: 'रक्कम मिळाली: {amount}', body: '{student} ({invoice}) साठी {amount} मिळाले. पावती {receipt}.' },
  },
  'fees.due_soon': {
    category: 'FEES',
    en: { title: 'Fees due on {due}', body: '{amount} is due for {student} ({invoice}) on {due}.' },
    hi: { title: '{due} को शुल्क देय', body: '{student} ({invoice}) के लिए {amount} {due} को देय है।' },
    ta: { title: '{due} அன்று கட்டணம் செலுத்த வேண்டும்', body: '{student} ({invoice}) க்கான {amount} {due} அன்று செலுத்த வேண்டும்.' },
    kn: { title: '{due} ರಂದು ಶುಲ್ಕ ಪಾವತಿಸಬೇಕು', body: '{student} ({invoice}) ಗಾಗಿ {amount} {due} ರಂದು ಪಾವತಿಸಬೇಕು.' },
    mr: { title: '{due} रोजी शुल्क देय', body: '{student} ({invoice}) साठी {amount} {due} रोजी देय आहे.' },
  },
  'fees.overdue': {
    category: 'FEES',
    en: { title: 'Fees overdue for {student}', body: '{amount} for {invoice} was due on {due}. Please pay at the earliest to avoid further late fees.' },
    hi: { title: '{student} का शुल्क बकाया', body: '{invoice} के {amount} {due} को देय थे। आगे विलंब शुल्क से बचने के लिए कृपया शीघ्र भुगतान करें।' },
    ta: { title: '{student} அவர்களின் கட்டணம் நிலுவையில் உள்ளது', body: '{invoice} க்கான {amount} {due} அன்று செலுத்த வேண்டியது. கூடுதல் தாமதக் கட்டணத்தைத் தவிர்க்க விரைவில் செலுத்தவும்.' },
    kn: { title: '{student} ಅವರ ಶುಲ್ಕ ಬಾಕಿ ಇದೆ', body: '{invoice} ಗಾಗಿ {amount} {due} ರಂದು ಪಾವತಿಸಬೇಕಿತ್ತು. ಹೆಚ್ಚಿನ ತಡ ಶುಲ್ಕ ತಪ್ಪಿಸಲು ಬೇಗ ಪಾವತಿಸಿ.' },
    mr: { title: '{student} चे शुल्क थकले आहे', body: '{invoice} साठी {amount} {due} रोजी देय होते. अधिक विलंब शुल्क टाळण्यासाठी कृपया लवकर भरा.' },
  },
  'fees.billed': {
    category: 'FEES',
    en: { title: 'New charge: {invoice}', body: '{amount} has been added to the fees of {student}, due on {due}.' },
    hi: { title: 'नया शुल्क: {invoice}', body: '{student} के शुल्क में {amount} जोड़े गए हैं, देय तिथि {due}।' },
    ta: { title: 'புதிய கட்டணம்: {invoice}', body: '{student} அவர்களின் கட்டணத்தில் {amount} சேர்க்கப்பட்டது, செலுத்த வேண்டிய நாள் {due}.' },
    kn: { title: 'ಹೊಸ ಶುಲ್ಕ: {invoice}', body: '{student} ಅವರ ಶುಲ್ಕಕ್ಕೆ {amount} ಸೇರಿಸಲಾಗಿದೆ, ಪಾವತಿ ದಿನಾಂಕ {due}.' },
    mr: { title: 'नवीन शुल्क: {invoice}', body: '{student} च्या शुल्कात {amount} जोडले आहेत, देय तारीख {due}.' },
  },
  'library.due_soon': {
    category: 'LIBRARY',
    en: { title: 'Library book due {due}', body: '"{book}" borrowed by {borrower} is due back on {due}.' },
    hi: { title: 'पुस्तकालय की पुस्तक {due} को लौटानी है', body: '{borrower} द्वारा ली गई "{book}" {due} को लौटानी है।' },
    ta: { title: 'நூலக புத்தகம் {due} அன்று திருப்பித் தர வேண்டும்', body: '{borrower} எடுத்த "{book}" {due} அன்று திருப்பித் தர வேண்டும்.' },
    kn: { title: 'ಗ್ರಂಥಾಲಯ ಪುಸ್ತಕ {due} ರಂದು ಹಿಂದಿರುಗಿಸಬೇಕು', body: '{borrower} ಪಡೆದ "{book}" {due} ರಂದು ಹಿಂದಿರುಗಿಸಬೇಕು.' },
    mr: { title: 'ग्रंथालयाचे पुस्तक {due} रोजी परत करायचे आहे', body: '{borrower} यांनी घेतलेले "{book}" {due} रोजी परत करायचे आहे.' },
  },
  'library.overdue': {
    category: 'LIBRARY',
    en: { title: 'Library book overdue', body: '"{book}" borrowed by {borrower} was due on {due}. A fine of {fine} has built up so far.' },
    hi: { title: 'पुस्तकालय की पुस्तक की अवधि समाप्त', body: '{borrower} द्वारा ली गई "{book}" {due} को लौटानी थी। अब तक {fine} जुर्माना हो चुका है।' },
    ta: { title: 'நூலக புத்தகம் தாமதமாகிவிட்டது', body: '{borrower} எடுத்த "{book}" {due} அன்று திருப்பித் தர வேண்டியது. இதுவரை {fine} அபராதம் ஆகியுள்ளது.' },
    kn: { title: 'ಗ್ರಂಥಾಲಯ ಪುಸ್ತಕ ತಡವಾಗಿದೆ', body: '{borrower} ಪಡೆದ "{book}" {due} ರಂದು ಹಿಂದಿರುಗಿಸಬೇಕಿತ್ತು. ಇದುವರೆಗೆ {fine} ದಂಡವಾಗಿದೆ.' },
    mr: { title: 'ग्रंथालयाचे पुस्तक मुदत संपली', body: '{borrower} यांनी घेतलेले "{book}" {due} रोजी परत करायचे होते. आतापर्यंत {fine} दंड झाला आहे.' },
  },
  'payroll.payslip': {
    category: 'PAYROLL',
    en: { title: 'Payslip for {month}', body: 'Your payslip for {month} is ready. Net pay {net}.' },
    hi: { title: '{month} की वेतन पर्ची', body: '{month} की आपकी वेतन पर्ची तैयार है। शुद्ध वेतन {net}।' },
    ta: { title: '{month} சம்பளச் சீட்டு', body: '{month} க்கான உங்கள் சம்பளச் சீட்டு தயார். நிகர சம்பளம் {net}.' },
    kn: { title: '{month} ವೇತನ ಚೀಟಿ', body: '{month} ತಿಂಗಳ ನಿಮ್ಮ ವೇತನ ಚೀಟಿ ಸಿದ್ಧವಾಗಿದೆ. ನಿವ್ವಳ ವೇತನ {net}.' },
    mr: { title: '{month} ची वेतन चिठ्ठी', body: '{month} ची तुमची वेतन चिठ्ठी तयार आहे. निव्वळ वेतन {net}.' },
  },
  'system.test': {
    category: 'SYSTEM',
    en: { title: 'Test message from {school}', body: 'Notifications are working. You can change which messages you get under Notifications.' },
    hi: { title: '{school} से परीक्षण संदेश', body: 'सूचनाएँ काम कर रही हैं। आप सूचनाएँ पृष्ठ पर चुन सकते हैं कि कौन से संदेश मिलें।' },
    ta: { title: '{school} இலிருந்து சோதனைச் செய்தி', body: 'அறிவிப்புகள் செயல்படுகின்றன. எந்தச் செய்திகளைப் பெற வேண்டும் என்பதை அறிவிப்புகள் பக்கத்தில் மாற்றலாம்.' },
    kn: { title: '{school} ಇಂದ ಪರೀಕ್ಷಾ ಸಂದೇಶ', body: 'ಅಧಿಸೂಚನೆಗಳು ಕೆಲಸ ಮಾಡುತ್ತಿವೆ. ಯಾವ ಸಂದೇಶಗಳು ಬೇಕು ಎಂಬುದನ್ನು ಅಧಿಸೂಚನೆಗಳ ಪುಟದಲ್ಲಿ ಬದಲಾಯಿಸಬಹುದು.' },
    mr: { title: '{school} कडून चाचणी संदेश', body: 'सूचना काम करत आहेत. कोणते संदेश मिळावेत ते सूचना पानावर बदलू शकता.' },
  },
} as const satisfies Record<string, Template>;

export type TemplateKey = keyof typeof TEMPLATES;
export type Params = Record<string, string | number | Date | null | undefined>;

/** "en-IN", "hi", "ta-IN" → a supported locale, else English. */
export function toLocale(value: string | null | undefined): Locale {
  const base = (value ?? '').toLowerCase().split(/[-_]/)[0];
  return (LOCALES as readonly string[]).includes(base) ? (base as Locale) : 'en';
}

/** A date-only value (stored as midnight UTC) in the reader's language, e.g. "15 Dec 2026" or "15 दिस॰ 2026". */
export function formatDateFor(d: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(`${locale}-IN-u-nu-latn`, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

/** Fills {placeholders}; unknown placeholders become empty, and runs of spaces left behind are tidied. */
export function fill(text: string, params: Params, locale: Locale): string {
  return text
    .replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = params[k];
      if (v === null || v === undefined) return '';
      return v instanceof Date ? formatDateFor(v, locale) : String(v);
    })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function render(key: TemplateKey, locale: Locale, params: Params): Text & { category: Category } {
  const t = TEMPLATES[key];
  const text = t[locale] ?? t.en;
  return { category: t.category, title: clip(fill(text.title, params, locale), 200), body: clip(fill(text.body, params, locale), 2000) };
}

export function clip(s: string, max: number) {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * Phone numbers as E.164. Indian numbers are often stored as 10 digits, so a
 * bare 10-digit number gets +91. Returns null when it cannot be a phone number.
 */
export function toE164(raw: string | null | undefined, defaultCountry = '91'): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+${defaultCountry}${digits}`;
  if (digits.length === 12 && digits.startsWith(defaultCountry)) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+${defaultCountry}${digits.slice(1)}`;
  return null;
}

/** The plain-text message an SMS or WhatsApp carries: title, body and link, kept under one long SMS. */
export function shortText(title: string, body: string, url?: string | null, max = 480): string {
  const tail = url ? ` ${url}` : '';
  return `${clip(`${title}: ${body}`, Math.max(40, max - tail.length))}${tail}`;
}

export interface NotificationSettings {
  /** Channels the school uses at all. */
  channels: Record<Channel, boolean>;
  /** Which outbound channels each category goes to (the in-app inbox always gets everything). */
  routing: Record<Category, Channel[]>;
  /** Daily reminders for fees and library books. */
  reminders: { enabled: boolean; feeDaysBefore: number; libraryDaysBefore: number };
}

export const DEFAULT_ROUTING: Record<Category, Channel[]> = {
  ANNOUNCEMENT: ['EMAIL'],
  ATTENDANCE: ['SMS', 'WHATSAPP', 'EMAIL'],
  HOMEWORK: [],
  RESULTS: ['EMAIL', 'WHATSAPP'],
  LEAVE: ['EMAIL'],
  FEES: ['EMAIL', 'SMS', 'WHATSAPP'],
  LIBRARY: ['EMAIL'],
  PAYROLL: ['EMAIL'],
  SYSTEM: ['EMAIL', 'SMS', 'WHATSAPP'],
};

/** Reads settings.notifications with safe defaults (email and SMS on, WhatsApp off until the school turns it on). */
export function parseNotificationSettings(raw: unknown): NotificationSettings {
  const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const ch = (n.channels && typeof n.channels === 'object' ? n.channels : {}) as Record<string, unknown>;
  const routing = {} as Record<Category, Channel[]>;
  for (const c of CATEGORIES) {
    const r = n.routing?.[c];
    routing[c] = Array.isArray(r) ? CHANNELS.filter((x) => r.includes(x)) : [...DEFAULT_ROUTING[c]];
  }
  const rem = (n.reminders && typeof n.reminders === 'object' ? n.reminders : {}) as Record<string, unknown>;
  const days = (v: unknown, d: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 30 ? v : d);
  return {
    channels: { EMAIL: ch.EMAIL !== false, SMS: ch.SMS !== false, WHATSAPP: ch.WHATSAPP === true },
    routing,
    reminders: { enabled: rem.enabled !== false, feeDaysBefore: days(rem.feeDaysBefore, 3), libraryDaysBefore: days(rem.libraryDaysBefore, 1) },
  };
}
