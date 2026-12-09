// Guess the audio/subtitle language of a video from its title (+ the API's own guess).
import { wordRe } from './text.mjs';

export const LANGS = ['en', 'fr', 'hi', 'es', 'pt', 'ar', 'id', 'tr', 'ko', 'zh', 'ja', 'th', 'vi', 'other'];

const RULES = [
  // Scripts first: unambiguous.
  ['hi', /[ऀ-ॿ]/],
  ['ar', /[؀-ۿ]/],
  ['ko', /[가-힯]/],
  ['ja', /[぀-ヿ]/],
  ['th', /[฀-๿]/],
  ['zh', /[一-鿿]/],
  // Explicit language words.
  ['hi', wordRe('hindi|bollywood')],
  ['fr', wordRe('vf|vostfr|fran[cç]ais|french|doubl[ée]e?|film\\s+complet|[ée]pisode\\s+complet|s[ée]rie\\s+compl[eè]te')],
  ['es', wordRe('espa[nñ]ol|spanish|doblad[oa]|latino|pel[ií]cula\\s+completa')],
  ['pt', wordRe('dublado|portugu[eê]s|legendado|filme\\s+completo')],
  ['id', wordRe('sub\\s*indo|indonesia|bahasa')],
  ['tr', wordRe('t[uü]rk[cç]e|turkish|t[uü]rk\\s+dizi')],
  ['vi', wordRe('vietsub|thuy[eế]t\\s+minh|vietnamese')],
  ['ar', wordRe('arabic|mudablaj')],
  ['en', wordRe('english|eng\\s*sub|engsub')],
];

const ENGLISH_HINT = wordRe('full\\s+movie|full\\s+episodes?|the|his|her|my|ceo|wife|husband');

export function detectLanguage(title, apiLanguage) {
  const s = String(title ?? '');
  for (const [lang, re] of RULES) if (re.test(s)) return lang;
  const api = String(apiLanguage ?? '').toLowerCase().slice(0, 2);
  if (api && LANGS.includes(api)) return api;
  // Plain latin titles with English words ("Full Movie") are almost always English.
  if (ENGLISH_HINT.test(s)) return 'en';
  return 'other';
}
