// Small helpers shared by the API handlers.

export function json(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'access-control-allow-origin': '*', // public, read-only API: no cookies involved
      ...extraHeaders,
    },
  });
}

/**
 * Cache headers for GET responses. `netlify-cdn-cache-control` with `durable` makes Netlify's
 * CDN share one cached answer across all edge nodes: a viral link shared by thousands of
 * users costs a single function invocation per TTL. Browsers always revalidate.
 */
export function cdnCache(seconds) {
  return {
    'cache-control': 'public, max-age=0, must-revalidate',
    'netlify-cdn-cache-control': `public, durable, max-age=${seconds}, stale-while-revalidate=${seconds * 4}`,
  };
}

/** Errors (incl. 4xx) are cached briefly so a burst of bad requests doesn't hit the function. */
export const ERROR_CACHE = { 'cache-control': 'no-store', 'netlify-cdn-cache-control': 'public, max-age=30' };

/**
 * Defense in depth only: the real limit is enforced at Netlify's edge via `config.rateLimit`
 * (requests blocked there never invoke the function). This per-instance map catches abuse
 * when running elsewhere (local dev, other hosts).
 */
export function createRateLimiter({ windowMs = 60_000, max = 60 } = {}) {
  const hits = new Map();
  return (ip) => {
    if (!ip) return false;
    const now = Date.now();
    const entry = hits.get(ip);
    if (!entry || now - entry.start > windowMs) {
      if (hits.size > 10_000) hits.clear(); // bound memory
      hits.set(ip, { start: now, n: 1 });
      return false;
    }
    return ++entry.n > max;
  };
}

