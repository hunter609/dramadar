// BROWSER. "Same drama, other languages": dubbed uploads usually carry a translated title
// ("Daddy's Little Healer" -> "Petite Guérisseuse de papa (Doublé)"), so searching the English
// title never finds them. We machine-translate the title (free, key-less, from the user's own
// connection) and search again. The original's duration is a strong cross-check: a dub of
// the same drama has (almost) the same length.
import { cleanTitle } from './extract.mjs';
import { detectLanguage } from './lang.mjs';
import { scoreVideo, searchDailymotion } from './search.mjs';
import { similarity, wordRe } from './text.mjs';

export const ALT_LANGS = ['fr', 'es', 'pt', 'hi', 'en'];
const MAX_TARGETS = 4;

const FR_HINT = wordRe("le|la|les|des|du|une|sous|mon|ma|mes|sa|ses|son|et|est|qui|pour|avec|dans|l['’]\\p{L}+|d['’]\\p{L}+");
const ES_HINT = wordRe('el|los|las|del|mi|mis|su|sus|y|una|con|para|que|es');
const PT_HINT = wordRe('o|os|as|do|da|dos|das|meu|minha|seu|sua|um|uma|com|para|não');

/** Rough source language of a short title (en by default). */
export function guessTitleLang(title) {
  const s = String(title);
  const script = detectLanguage(s);
  if (['hi', 'ar', 'ko', 'ja', 'zh', 'th'].includes(script)) return script;
  const count = (re) => (s.match(new RegExp(re.source, 'giu')) || []).length;
  const scores = { fr: count(FR_HINT) + (/[éèêàùçœ]/i.test(s) ? 1 : 0), es: count(ES_HINT) + (/[ñ¿¡]/.test(s) ? 2 : 0), pt: count(PT_HINT) + (/[ãõ]/.test(s) ? 2 : 0) };
  const [best, n] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return n >= 2 ? best : 'en';
}

async function getJson(url, timeoutMs = 4000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** MyMemory (documented free API), then Google's public web endpoint as a fallback. */
export async function translateTitle(text, from, to) {
  try {
    const d = await getJson(`https://api.mymemory.translated.net/get?${new URLSearchParams({ q: text, langpair: `${from}|${to}` })}`);
    const out = d?.responseData?.translatedText;
    if (d?.responseStatus === 200 && out && !/MYMEMORY WARNING|INVALID|QUERY LENGTH/i.test(out) && out.toLowerCase() !== text.toLowerCase()) return decode(out);
  } catch { /* fall through */ }
  try {
    const d = await getJson(`https://translate.googleapis.com/translate_a/single?${new URLSearchParams({ client: 'gtx', sl: from, tl: to, dt: 't', q: text })}`);
    const out = Array.isArray(d?.[0]) ? d[0].map((p) => p?.[0] ?? '').join('') : '';
    if (out && out.toLowerCase() !== text.toLowerCase()) return out;
  } catch { /* no translation */ }
  return null;
}

function decode(s) {
  return s.replace(/&#39;|&quot;|&amp;/g, (m) => ({ '&#39;': "'", '&quot;': '"', '&amp;': '&' })[m]);
}

const sameLength = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(90, b * 0.03);

/**
 * @param {string} title         exact title found for the clip
 * @param {object[]} results     current results (used for the reference duration and dedupe)
 * @param {{preferred?: string}} opts  UI language, searched first
 * @returns {Promise<{results: object[], translations: Record<string,string>}>} new results only
 */
export async function findAlternates(title, results, { preferred } = {}) {
  const source = guessTitleLang(title);
  const reference = results.find((r) => !r.weak)?.duration ?? 0;
  const have = new Set(results.map((r) => r.id));
  const targets = [preferred, ...ALT_LANGS].filter((l, i, a) => l && l !== source && ALT_LANGS.includes(l) && a.indexOf(l) === i).slice(0, MAX_TARGETS);

  const translations = {};
  const perLang = await Promise.allSettled(targets.map(async (lang) => {
    const translated = await translateTitle(title, source, lang);
    if (!translated) return [];
    translations[lang] = translated;
    const list = await searchDailymotion(translated, { longerThan: 10, limit: 20 });
    return list.flatMap((v) => {
      if (have.has(v.id)) return [];
      const sim = similarity(translated, cleanTitle(v.title) || v.title);
      const same = sameLength(v.duration, reference);
      // Translations are approximate: accept a looser match only when the length confirms it.
      if (!(sim >= 0.6 || (same && sim >= 0.34))) return [];
      const detected = detectLanguage(v.title, v.apiLanguage);
      if (detected !== lang && detected !== 'other') return []; // e.g. an English upload
      const { score } = scoreVideo(v, translated);
      const { apiLanguage, ...rest } = v;
      return [{ ...rest, lang, score: score + (same ? 15 : 0), similarity: Math.round(sim * 100) / 100, sameLength: same, isFull: true, viaTranslation: translated }];
    });
  }));

  const seen = new Set();
  const found = perLang
    .flatMap((s) => (s.status === 'fulfilled' ? s.value : []))
    .sort((a, b) => b.score - a.score)
    .filter((v) => !seen.has(v.id) && seen.add(v.id));
  return { results: found, translations };
}
