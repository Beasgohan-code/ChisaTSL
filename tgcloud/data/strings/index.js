/** Generated string-pack index: eager English + lazy per-locale loaders. */

import EN from './en.js';

export const LOADERS = {
  "ar": () => import('./ar.js'),
  "as": () => import('./as.js'),
  "bg": () => import('./bg.js'),
  "bn": () => import('./bn.js'),
  "ckb": () => import('./ckb.js'),
  "cs": () => import('./cs.js'),
  "da": () => import('./da.js'),
  "de": () => import('./de.js'),
  "el": () => import('./el.js'),
  "en": () => import('./en.js'),
  "es": () => import('./es.js'),
  "fa": () => import('./fa.js'),
  "fi": () => import('./fi.js'),
  "fil": () => import('./fil.js'),
  "fr": () => import('./fr.js'),
  "gu": () => import('./gu.js'),
  "he": () => import('./he.js'),
  "hi": () => import('./hi.js'),
  "hu": () => import('./hu.js'),
  "id": () => import('./id.js'),
  "it": () => import('./it.js'),
  "ja": () => import('./ja.js'),
  "kn": () => import('./kn.js'),
  "ko": () => import('./ko.js'),
  "ml": () => import('./ml.js'),
  "mr": () => import('./mr.js'),
  "ms": () => import('./ms.js'),
  "my": () => import('./my.js'),
  "ne": () => import('./ne.js'),
  "nl": () => import('./nl.js'),
  "no": () => import('./no.js'),
  "or": () => import('./or.js'),
  "pa": () => import('./pa.js'),
  "pl": () => import('./pl.js'),
  "ps": () => import('./ps.js'),
  "pt": () => import('./pt.js'),
  "ro": () => import('./ro.js'),
  "ru": () => import('./ru.js'),
  "si": () => import('./si.js'),
  "sk": () => import('./sk.js'),
  "sv": () => import('./sv.js'),
  "sw": () => import('./sw.js'),
  "ta": () => import('./ta.js'),
  "te": () => import('./te.js'),
  "th": () => import('./th.js'),
  "tr": () => import('./tr.js'),
  "uk": () => import('./uk.js'),
  "ur": () => import('./ur.js'),
  "vi": () => import('./vi.js'),
  "zh": () => import('./zh.js'),
};

export const LANGUAGE_CODES = Object.freeze(["ar", "as", "bg", "bn", "ckb", "cs", "da", "de", "el", "en", "es", "fa", "fi", "fil", "fr", "gu", "he", "hi", "hu", "id", "it", "ja", "kn", "ko", "ml", "mr", "ms", "my", "ne", "nl", "no", "or", "pa", "pl", "ps", "pt", "ro", "ru", "si", "sk", "sv", "sw", "ta", "te", "th", "tr", "uk", "ur", "vi", "zh"]);

/** Native locale names taken from each pack's `name` key. */
export const LANGUAGE_NAMES = Object.freeze({
  "ar": "🇦🇪 Aʀᴀʙɪᴄ",
  "as": "🇮🇳 Assamese",
  "bg": "Български",
  "bn": "বাংলা",
  "ckb": "☀ Kᴜʀᴅɪsʜ",
  "cs": "Čeština",
  "da": "Dansk",
  "de": "Deutsch",
  "el": "Ελληνικά",
  "en": "🏴󠁧󠁢󠁥󠁮󠁧󠁿 English",
  "es": "Español",
  "fa": "فارسی",
  "fi": "Suomi",
  "fil": "Filipino",
  "fr": "Français",
  "gu": "ગુજરાતી",
  "he": "עברית",
  "hi": "🇮🇳 Hɪɴᴅɪ",
  "hu": "Magyar",
  "id": "Bahasa Indonesia",
  "it": "Italiano",
  "ja": "日本語",
  "kn": "ಕನ್ನಡ",
  "ko": "한국어",
  "ml": "മലയാളം",
  "mr": "मराठी",
  "ms": "Bahasa Melayu",
  "my": "🇲🇲 မြန်မာ",
  "ne": "नेपाली",
  "nl": "Nederlands",
  "no": "Norsk",
  "or": "ଓଡ଼ିଆ",
  "pa": "ਪੰਜਾਬੀ",
  "pl": "Polski",
  "ps": "پښتو",
  "pt": "Português",
  "ro": "Română",
  "ru": "Русский",
  "si": "සිංහල",
  "sk": "Slovenčina",
  "sv": "Svenska",
  "sw": "Kiswahili",
  "ta": "தமிழ்",
  "te": "తెలుగు",
  "th": "ไทย",
  "tr": "🇹🇷 Tᴜʀᴋɪsʜ",
  "uk": "Українська",
  "ur": "اردو",
  "vi": "Tiếng Việt",
  "zh": "中文",
});

const CACHE = new Map([['en', EN]]);

/** Load one locale pack, cached. Returns `null` for unknown locales. */
export async function packFor(code) {
  const key = String(code || 'en').toLowerCase();
  if (CACHE.has(key)) return CACHE.get(key);
  const loader = LOADERS[key];
  if (!loader) return null;
  const mod = await loader();
  const pack = mod?.default ?? {};
  CACHE.set(key, pack);
  return pack;
}

export function primePack(code, pack) {
  CACHE.set(String(code).toLowerCase(), pack);
}

export { EN as ENGLISH_PACK };
