// Turns noisy text (social caption, OCR output, user input) into likely drama titles.
import { normalize, splitCamel, stripNoise, tokens, wordRe } from './text.mjs';

// Hashtags that describe the genre/platform, never the title.
const GENERIC_TAGS = new Set(
  [
    'drama', 'dramas', 'shortdrama', 'shortdramas', 'minidrama', 'cdrama', 'kdrama', 'jdrama',
    'thaidrama', 'chinesedrama', 'koreandrama', 'turkishdrama', 'dramachina', 'dramakorea',
    'fyp', 'foryou', 'foryoupage', 'fy', 'fypシ', 'viral', 'trending', 'explore', 'reels',
    'reel', 'reelsfb', 'reelsinstagram', 'fbreels', 'facebookreels', 'shorts', 'short', 'tiktok',
    'movie', 'movies', 'film', 'films', 'series', 'serie', 'love', 'romance', 'romantic', 'ceo',
    'billionaire', 'revenge', 'cinderella', 'lovestory', 'couple', 'kiss', 'netflix', 'tv',
    'reelshort', 'dramabox', 'shortmax', 'goodshort', 'flextv', 'moboreels', 'dramawave',
    'netshort', 'fullepisode', 'fullmovie', 'episode', 'part1', 'part2', 'clip', 'clips',
    'recap', 'edit', 'edits', 'fanedit', 'hindi', 'english', 'francais', 'français', 'cute',
    'sad', 'funny', 'comedy', 'action', 'fantasy', 'foryourpage', 'pourtoi', 'xyzbca', 'capcut',
    'flickreels', 'asiandrama', 'cdramas', 'kdramas', 'chinesedramas', 'minidramas', 'newdrama', 'dramaclips',
    'dramalover', 'dramalovers', 'shortfilm', 'webseries', 'shortdramacinema', 'usa', 'uk', 'france', 'india',
  ].map((t) => t.toLowerCase()),
);

// Words that appear in captions/OCR but are UI or filler, not titles.
const UI_NOISE = /^(follow|suivre|like|likes|j'aime|share|partager|comment|comments|commentaires|reels?|send|envoyer|subscribe|s'abonner|more|plus|see more|voir plus|sponsored|sponsorisé|tiktok|facebook|instagram|youtube|dailymotion|make your day|original audio|son original|audio original|watch more|link in bio|lien en bio|part \d+|episode \d+|ep ?\d+)$/i;

// Suffixes/prefixes that decorate a title but are not part of it.
const DECORATION = [
  wordRe('full\\s+(movie|episodes?|drama|series|version)|complete\\s+(series|drama)|all\\s+episodes?', 'giu'),
  wordRe('(film|[ée]pisode|s[ée]rie)\\s+compl[eè]te?', 'giu'),
  wordRe('eng(lish)?\\s*sub(bed|titles?)?|engsub|vostfr|vf|vo|hd|4k|1080p|720p', 'giu'),
  wordRe('(hindi|english|french|spanish|tamil|telugu|urdu)\\s+(dubbed|dub|version)', 'giu'),
  wordRe('(in\\s+)?(hindi|हिंदी)', 'giu'),
  wordRe('doublage|dubbed|dublado|doblaje|dublaj', 'giu'),
  wordRe('(doubl[ée]e?\\s+)?en\\s+fran[cç]ais|fran[cç]ais', 'giu'),
  wordRe('(part|partie|parte|ep(isode)?|[ée]pisode)\\s*\\d+(\\s*[-–~]\\s*\\d+)?', 'giu'),
  wordRe('short\\s+drama|mini\\s+drama|drama\\s+chinois|chinese\\s+drama|korean\\s+drama|c-?drama|k-?drama', 'giu'),
  /\(\s*\d+\s*\/\s*\d+\s*\)/g,
  /#\S+/g,
];

export function cleanTitle(raw) {
  let s = stripNoise(raw);
  for (const re of DECORATION) s = s.replace(re, ' ');
  s = s.replace(/[[\](){}【】]/g, ' ');
  s = s.replace(/\s*[|•·–—:\-]+\s*$/g, '').replace(/^\s*[|•·–—:\-]+\s*/g, '');
  s = s.replace(/\s*[|•·]\s*/g, ' | ');
  // Keep the first segment if the title is "Name | Channel" style.
  const segments = s.split(' | ').map((x) => x.trim()).filter(Boolean);
  if (segments.length > 1) s = segments.sort((a, b) => tokens(b).length - tokens(a).length)[0];
  return s.replace(/\s+/g, ' ').replace(/^[\s"'“”«».,!?]+|[\s"'“”«»,!?]+$/g, '').trim();
}

// Call-to-action lines in promo captions ("Watch Series Now: Click", "Télécharge l'app").
const MARKETING = wordRe("regarder\\s+maintenant|regarde\\s+tout|watch\\s+(series\\s+)?(now|series|full|more|here|it|free)|click|cliquez?|t[ée]l[ée]charge[rz]?|download|install(ez|e)?|continue[rz]?\\s+l['’]histoire|continue\\s+the\\s+story|link\\s+in\\s+bio|lien\\s+en\\s+bio|recherche|search|synopsis|abonne[rz]?|follow\\s+(me|us|for)|gratuitement|for\\s+free|app");

// A candidate made only of these words is a platform slogan/UI text, not a title.
const PLATFORM_WORDS = new Set(['tiktok', 'facebook', 'instagram', 'youtube', 'dailymotion', 'reels', 'reel', 'video', 'videos', 'watch', 'make', 'your', 'day', 'log', 'login', 'sign', 'up', 'shorts']);

function isPlausibleTitle(s) {
  const n = normalize(s);
  if (n.length < 3 || n.length > 90) return false;
  if (UI_NOISE.test(s.trim())) return false;
  if (n.split(' ').every((w) => PLATFORM_WORDS.has(w))) return false;
  if (MARKETING.test(s)) return false;
  if (GENERIC_TAGS.has(n.replace(/ /g, ''))) return false; // app/brand names ("FlickReels", "Asian Drama")
  if (!n.includes(' ') && /\d/.test(n)) return false; // promo codes like "cpap27"
  const letters = (s.match(/\p{L}/gu) || []).length;
  if (letters / s.replace(/\s/g, '').length < 0.6) return false; // mostly digits/symbols = OCR junk
  const t = tokens(s);
  return t.length >= 1 && t.length <= 14;
}

/**
 * @param {string} text   caption, OCR text or user query
 * @param {{source?: 'caption'|'ocr'|'manual'}} [opts]
 * @returns {{title: string, confidence: number, reason: string}[]} best first, max 5
 */
export function extractCandidates(text, { source = 'caption' } = {}) {
  const raw = String(text ?? '').slice(0, 5000);
  const found = [];
  const add = (title, confidence, reason) => {
    const cleaned = cleanTitle(title);
    if (isPlausibleTitle(cleaned)) found.push({ title: cleaned, confidence, reason });
  };

  if (source === 'manual') {
    add(raw, 1, 'manual');
    return dedupe(found);
  }

  // 1. Explicit "Drama: X" / "Titre : X" / "Name - X".
  const explicit = /\b(?:drama(?:\s+name|\s+title)?|title|titre|nom(?:\s+du\s+drama)?|movie|film|s[ée]rie|series|name|nama|show)\s*[:：=\-–]\s*([^\n#|]{3,90})/gi;
  for (const m of raw.matchAll(explicit)) add(m[1], 0.95, 'explicit');

  // 2. Text inside quotes or Asian title brackets.
  const quoted = /[“"«《「『]([^”"»》」』\n]{3,80})[”"»》」』]/g;
  for (const m of raw.matchAll(quoted)) add(m[1], 0.85, 'quoted');

  // 3. Meaningful hashtags (camelCase ones split nicely).
  for (const m of raw.matchAll(/#([\p{L}\p{N}_]{4,60})/gu)) {
    const tag = m[1];
    if (GENERIC_TAGS.has(tag.toLowerCase())) continue;
    if (/^\p{Ll}+$/u.test(tag) && tag.length < 8) continue; // short lowercase tags are generic
    const split = splitCamel(tag);
    add(split, split.includes(' ') ? 0.7 : 0.55, 'hashtag');
  }

  // 4. Line-based: caption first line, or OCR lines.
  const lines = stripNoise(raw)
    .split(/\r?\n/)
    .map((l) => l.replace(/#\S+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (source === 'ocr') {
    // Titles are often split on two lines ("HIS BILLIONAIRE WIFE" / "WALKED AWAY"):
    // also consider consecutive uppercase lines joined together.
    const isUpper = (l) => {
      const letters = (l.match(/\p{L}/gu) || []).length;
      return letters > 2 && (l.match(/\p{Lu}/gu) || []).length / letters > 0.7;
    };
    const merged = [];
    for (let i = 0; i + 1 < lines.length; i++) {
      const joined = `${lines[i]} ${lines[i + 1]}`;
      if (isUpper(lines[i]) && isUpper(lines[i + 1]) && tokens(joined).length <= 9 && isPlausibleTitle(joined)) {
        merged.push(joined);
      }
    }
    merged.forEach((l) => add(l, 0.8, 'ocr-merged'));
    lines
      .filter(isPlausibleTitle)
      .map((l) => {
        const letters = (l.match(/\p{L}/gu) || []).length;
        const upper = (l.match(/\p{Lu}/gu) || []).length;
        const words = tokens(l).length;
        // Titles are usually short, often uppercase, 2-6 words.
        let score = 0.35;
        if (upper / Math.max(letters, 1) > 0.7) score += 0.2;
        if (words >= 2 && words <= 6) score += 0.15;
        if (words > 9) score -= 0.15;
        return { l, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .forEach(({ l, score }) => add(l, score, 'ocr'));
  } else {
    // Captions: first sentence before punctuation is often the title.
    const first = lines[0]?.split(/(?<=[.!?])\s|\s[-–|]\s/)[0];
    if (first) add(first, 0.5, 'caption');
    if (lines[1]) add(lines[1], 0.35, 'caption');
    // Whole text as a fallback query (cleaned), lower confidence.
    if (lines.length) add(lines.join(' ').slice(0, 90), 0.25, 'fulltext');
  }

  return dedupe(found);
}

function dedupe(list) {
  const seen = new Map();
  for (const c of list) {
    const key = normalize(c.title);
    const prev = seen.get(key);
    if (!prev || prev.confidence < c.confidence) seen.set(key, c);
  }
  return [...seen.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 5);
}

/**
 * Candidates for a resolved link. Titles from the official drama app (promo link in the
 * caption) are exact, so they come first.
 */
export function candidatesFromMeta(meta) {
  const official = (meta?.official ?? []).map((o) => ({ title: cleanTitle(o.title) || o.title, confidence: 0.99, reason: `official:${o.app}` }));
  const fromCaption = extractCandidates([meta?.title, meta?.description].filter(Boolean).join('\n'), { source: 'caption' });
  return dedupe([...official, ...fromCaption]);
}
