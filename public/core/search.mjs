// Searches free, key-less video APIs and ranks results as "full version" candidates.
import { cleanTitle } from './extract.mjs';
import { detectLanguage } from './lang.mjs';
import { normalize, similarity, titleCase, tokens, wordRe } from './text.mjs';

const DM_API = 'https://api.dailymotion.com/videos';
const DM_FIELDS = 'id,title,duration,language,views_total,owner.screenname,thumbnail_360_url,created_time';
const FULL_RE = wordRe('full\\s+(movie|episodes?|drama|version|series)|complete|all\\s+episodes?|film\\s+complet|[ée]pisodes?\\s+complets?|pel[ií]cula\\s+completa|filme\\s+completo');
const MIN_SIMILARITY = 0.45;

async function fetchJson(url, { fetchImpl = fetch, timeoutMs = 4500 } = {}) {
  const res = await fetchImpl(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(url).host}`);
  return res.json();
}

/** One Dailymotion search. `longerThan` is in minutes (API filter). */
export async function searchDailymotion(query, { longerThan, limit = 30, fetchImpl } = {}) {
  const params = new URLSearchParams({
    search: query,
    fields: DM_FIELDS,
    limit: String(limit),
    sort: 'relevance',
    family_filter: 'true',
  });
  if (longerThan) params.set('longer_than', String(longerThan));
  const data = await fetchJson(`${DM_API}?${params}`, { fetchImpl });
  return (data.list ?? [])
    .filter((v) => typeof v.id === 'string' && /^[a-zA-Z0-9]+$/.test(v.id))
    .map((v) => ({
      id: `dm:${v.id}`,
      platform: 'dailymotion',
      title: String(v.title ?? ''),
      url: `https://www.dailymotion.com/video/${v.id}`,
      embedUrl: `https://geo.dailymotion.com/player.html?video=${v.id}`,
      thumbnail: safeHttps(v.thumbnail_360_url),
      duration: Number(v.duration) || 0,
      views: Number(v.views_total) || 0,
      channel: String(v['owner.screenname'] ?? ''),
      apiLanguage: v.language,
      createdAt: Number(v.created_time) || 0,
    }));
}

function safeHttps(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function scoreVideo(video, candidate) {
  const sim = similarity(candidate, cleanTitle(video.title) || video.title);
  let score = sim * 60;
  if (FULL_RE.test(video.title)) score += 12;
  const min = video.duration / 60;
  if (min >= 40) score += 18;
  else if (min >= 15) score += 12;
  else if (min >= 5) score += 4;
  else if (min < 3) score -= 20; // probably the same short clip
  score += Math.min(12, Math.log10(video.views + 1) * 2);
  return { score: Math.round(score * 10) / 10, similarity: Math.round(sim * 100) / 100 };
}

/** Build the list of API calls for the given candidates (bounded to stay under ~10s). */
export function planQueries(candidates) {
  const plan = [];
  const [first, second] = candidates;
  if (first) {
    plan.push({ q: first.title, longerThan: 10, candidate: first.title });
    plan.push({ q: first.title, candidate: first.title });
    plan.push({ q: `${first.title} hindi`, candidate: first.title });
    plan.push({ q: `${first.title} vf`, candidate: first.title });
    plan.push({ q: `${first.title} full movie`, candidate: first.title });
  }
  if (second) {
    plan.push({ q: second.title, longerThan: 10, candidate: second.title });
    plan.push({ q: second.title, candidate: second.title });
  }
  // A long caption hook ("Rejected by his family, the billionaire finally reveals…") is not a
  // title: also search its most distinctive words to surface plausible matches.
  const kw = first && keywords(first.title);
  if (kw) plan.push({ q: kw, longerThan: 20, candidate: kw, guess: true });
  return plan;
}

const FILLER = new Set(['par', 'sa', 'son', 'ses', 'comme', 'enfin', 'qui', 'que', 'pour', 'avec', 'dans', 'sur', 'est', 'elle', 'il', 'his', 'her', 'their', 'by', 'with', 'finally', 'who', 'that', 'from', 'after', 'when', 'was', 'were', 'has', 'have']);

/** 3-4 longest meaningful words of a long sentence, or null for short titles. */
export function keywords(title) {
  const words = tokens(title).filter((w) => !FILLER.has(w) && w.length > 3);
  if (tokens(title).length < 8 || words.length < 3) return null;
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 4).join(' ');
}

/**
 * Search all planned queries, merge, rank and annotate with language.
 * Failures of individual queries are tolerated (partial results are better than none).
 */
export async function findVideos(candidates, { fetchImpl } = {}) {
  const plan = planQueries(candidates);
  const settled = await Promise.allSettled(
    plan.map((p) => searchDailymotion(p.q, { longerThan: p.longerThan, fetchImpl }).then((list) => ({ p, list }))),
  );

  const byId = new Map();
  let failures = 0;
  for (const s of settled) {
    if (s.status !== 'fulfilled') {
      failures++;
      continue;
    }
    for (const v of s.value.list) {
      const { score, similarity: sim } = scoreVideo(v, s.value.p.candidate);
      const prev = byId.get(v.id);
      if (!prev || prev.score < score) {
        byId.set(v.id, {
          ...v,
          score,
          similarity: sim,
          matchedQuery: s.value.p.candidate,
          lang: detectLanguage(v.title, v.apiLanguage),
          isFull: FULL_RE.test(v.title) || v.duration >= 15 * 60,
          // Keyword matches are leads, not identifications: never shown as "best match".
          ...(s.value.p.guess ? { weak: true, score: score - 15 } : {}),
        });
      }
    }
  }

  // Re-uploads of the same video (same title, ~same length) are collapsed into the best one.
  const seen = new Map(); // normalized title -> durations already kept
  const all = [...byId.values()]
    .sort((a, b) => b.score - a.score)
    .filter((v) => {
      const key = normalize(v.title);
      const durations = seen.get(key) ?? [];
      if (durations.some((d) => Math.abs(d - v.duration) <= 90)) return false;
      seen.set(key, [...durations, v.duration]);
      return true;
    });
  const strong = all.filter((v) => v.similarity >= MIN_SIMILARITY);
  const results = (strong.length ? strong : all.slice(0, 6).map((v) => ({ ...v, weak: true }))).slice(0, 40);
  for (const v of results) delete v.apiLanguage;

  return { results, failures, total: plan.length };
}

/**
 * The "exact title": the cleaned title most often shared by the strongest results,
 * falling back to the best candidate.
 */
export function pickExactTitle(results, candidates) {
  const top = results.filter((r) => !r.weak && r.similarity >= 0.6).slice(0, 8);
  const counts = new Map();
  for (const r of top) {
    const t = cleanTitle(r.title);
    if (t.length < 3) continue;
    const key = t.toLowerCase();
    const entry = counts.get(key) ?? { title: t, n: 0, score: 0 };
    if (capitalWords(t) > capitalWords(entry.title)) entry.title = t; // prefer "Proper Case" variants
    entry.n++;
    entry.score += r.score;
    counts.set(key, entry);
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n || b.score - a.score)[0];
  const title = best && (best.n >= 2 || !candidates[0]) ? best.title : candidates[0]?.title ?? best?.title ?? null;
  return title && title === title.toLowerCase() ? titleCase(title) : title;
}

const capitalWords = (s) => (s.match(/(^|\s)\p{Lu}/gu) || []).length;
