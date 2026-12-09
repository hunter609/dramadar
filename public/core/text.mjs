// Text utilities shared by extraction and ranking. Pure functions, no I/O.

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'is', 'for',
  'de', 'la', 'le', 'les', 'des', 'du', 'et', 'un', 'une', 'en',
]);

/**
 * Word-bounded, case-insensitive Unicode regex. JS `\b` is ASCII-only and fails around
 * accented letters ("doublé", "épisode"), so we use letter lookarounds instead.
 */
export function wordRe(source, flags = 'iu') {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, flags);
}

/** Lowercase, strip diacritics, keep only letters/digits (any script). */
export function normalize(input) {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tokens(input) {
  return normalize(input)
    .split(' ')
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** Remove emojis, URLs and @mentions from free text. */
export function stripNoise(input) {
  return String(input ?? '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/(^|\s)@[\w.]+/g, ' ')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/[ \t]+/g, ' ');
}

function levenshteinAtMostOne(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Tolerant token equality: plural/possessive forms and one-letter typos (OCR). */
export function tokenMatch(a, b) {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) {
    return Math.abs(a.length - b.length) <= 2;
  }
  return a.length >= 5 && b.length >= 5 && levenshteinAtMostOne(a, b);
}

/**
 * How well `candidate` (what we look for) is covered by `title` (a video title).
 * Returns 0..1. Handles joined hashtags ("mybillionairehusband") via compact containment.
 */
export function similarity(candidate, title) {
  const q = tokens(candidate);
  const t = tokens(title);
  if (q.length === 0 || t.length === 0) return 0;

  const compactQ = q.join('');
  const compactT = t.join('');
  if (compactQ.length >= 6 && compactT.includes(compactQ)) return 1;

  let hits = 0;
  for (const qt of q) if (t.some((tt) => tokenMatch(qt, tt))) hits++;
  const coverage = hits / q.length;
  // Small penalty when the title is much longer than the query (generic matches).
  const precision = hits / Math.max(t.length, 1);
  return Math.min(1, coverage * 0.85 + precision * 0.15);
}

export function titleCase(s) {
  return s.replace(/\p{L}[\p{L}'’]*/gu, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

/** Split "TheBillionairesSecretWife" into "The Billionaires Secret Wife". */
export function splitCamel(s) {
  return s
    .replace(/_/g, ' ')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .trim();
}
