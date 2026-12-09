// BROWSER orchestration. Scales with users instead of servers: each visitor queries the
// CORS-enabled APIs (Dailymotion, TikTok/YouTube oEmbed) from their own connection.
// Our Netlify functions are only used for links browsers can't read (Facebook, Instagram…)
// and as a fallback if direct calls fail.
import { candidatesFromMeta, extractCandidates } from './extract.mjs';
import { detectPlatform, findPromoLinks, hasOembed, isTikTokShortDrama, oembed, parseUserUrl } from './platform.mjs';
import { findVideos, pickExactTitle } from './search.mjs';
import { normalize } from './text.mjs';

const CACHE_KEY = 'dramadar:cache:v1';
const CACHE_TTL = 6 * 3600 * 1000;
const CACHE_MAX = 20;

/* ---------- small localStorage cache: repeat searches cost nothing ---------- */

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}
function cacheGet(key) {
  const hit = readCache()[key];
  return hit && Date.now() - hit.at < CACHE_TTL ? hit.data : null;
}
function cacheSet(key, data) {
  const c = readCache();
  c[key] = { at: Date.now(), data };
  const keys = Object.keys(c).sort((a, b) => c[b].at - c[a].at);
  for (const k of keys.slice(CACHE_MAX)) delete c[k];
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    try { localStorage.removeItem(CACHE_KEY); } catch { /* private mode */ }
  }
}

/* ---------- server calls (fallback / non-CORS sites) ---------- */

async function api(path, params) {
  let res;
  try {
    res = await fetch(`${path}?${new URLSearchParams(params)}`, { headers: { accept: 'application/json' } });
  } catch {
    throw new Error('network');
  }
  const data = await res.json().catch(() => ({ ok: false, error: 'default' }));
  if (!res.ok || !data.ok) throw new Error(data.error || 'default');
  return data;
}

/* ---------- pipeline ---------- */

async function searchCandidates(candidates, meta) {
  if (!candidates.length) return { ok: true, meta, candidates: [], exactTitle: null, results: [], hint: 'no_title_found' };

  const { results, failures, total } = await findVideos(candidates).catch(() => ({ results: [], failures: 1, total: 1 }));
  if (failures === total) {
    // Direct Dailymotion calls failed (blocked network, extension…): let our server try.
    const data = await api('/api/find', { q: candidates[0].title });
    return { ...data, meta, candidates, viaServer: true };
  }
  return { ok: true, meta, candidates, exactTitle: pickExactTitle(results, candidates), results, partial: failures > 0 };
}

function remember(key, data) {
  if (data.ok && !data.partial && data.results?.length) {
    data.cacheKey = key;
    cacheSet(key, data);
  }
  return data;
}

export async function findFromQuery(q, { onStep } = {}) {
  const key = `q:${normalize(q)}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  onStep?.('stepSearch');
  return remember(key, await searchCandidates(extractCandidates(q, { source: 'manual' }), null));
}

export async function findFromText(text, { onStep } = {}) {
  onStep?.('stepIdentify');
  const candidates = extractCandidates(text, { source: 'ocr' });
  onStep?.('stepSearch');
  return searchCandidates(candidates, null);
}

export async function findFromUrl(input, { onStep } = {}) {
  const url = parseUserUrl(input).href; // throws UserError('invalid_url')
  const key = `u:${url}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  if (isTikTokShortDrama(url)) {
    return { ok: true, meta: { platform: 'tiktok', url }, candidates: [], exactTitle: null, results: [], hint: 'tiktok_shortdrama' };
  }

  onStep?.('stepRead');
  const platform = detectPlatform(url);
  let meta = null;
  if (hasOembed(platform)) meta = await oembed(platform, url).catch(() => null);
  if (!meta?.title || findPromoLinks(`${meta.title}\n${meta.description}`).length) {
    // No caption, or a promo link to an official app (exact title is looked up server-side).
    // Facebook/Instagram/X/short links: the server reads the page (cached on Netlify's CDN).
    meta = (await api('/api/resolve', { url })).meta;
  }

  onStep?.('stepIdentify');
  const candidates = candidatesFromMeta(meta);
  onStep?.('stepSearch');
  return remember(key, await searchCandidates(candidates, meta));
}

/**
 * Second pass, run after the first results are on screen: versions of the same drama in
 * other languages (translated titles). Mutates and returns `data`; updates the cache.
 */
export async function addAlternates(data, { preferred } = {}) {
  const title = data?.exactTitle;
  const hasAnchor = data?.results?.some((r) => !r.weak);
  if (!title || !hasAnchor || data.alternatesDone) return data;
  const { findAlternates } = await import('./alternates.mjs');
  const { results, translations } = await findAlternates(title, data.results, { preferred });
  const reference = data.results.find((r) => !r.weak).duration;
  for (const r of data.results) {
    r.sameLength ??= r.duration > 0 && Math.abs(r.duration - reference) <= Math.max(90, reference * 0.03);
  }
  data.results = [...data.results, ...results];
  data.translations = translations;
  data.alternatesDone = true;
  if (data.cacheKey) cacheSet(data.cacheKey, data);
  return data;
}
