// GET /api/resolve?url=<link>  ->  { ok, meta: {platform, url, title, description, author, image} }
// Only needed for sites the browser can't read directly (Facebook, Instagram, X, web pages).
import { resolveLink } from '../core/official.mjs';
import { UserError } from '../core/resolve.mjs';
import { cdnCache, createRateLimiter, ERROR_CACHE, json } from './http.mjs';

const limited = createRateLimiter({ max: 60 });

export async function handleResolve(req, { ip, fetchImpl } = {}) {
  if (req.method !== 'GET') return json(405, { ok: false, error: 'method_not_allowed' }, { allow: 'GET' });
  if (limited(ip)) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '60' });

  const url = new URL(req.url).searchParams.get('url') ?? '';
  if (!url.trim()) return json(400, { ok: false, error: 'empty' }, ERROR_CACHE);
  if (url.length > 2048) return json(400, { ok: false, error: 'too_large' }, ERROR_CACHE);

  try {
    const meta = await resolveLink(url, { fetchImpl });
    // Empty captions may be transient (login wall): cache them for less time.
    return json(200, { ok: true, meta }, cdnCache(meta.title || meta.description || meta.official.length ? 3600 : 300));
  } catch (err) {
    if (err instanceof UserError) return json(400, { ok: false, error: err.code }, ERROR_CACHE);
    console.error('resolve failed:', err);
    return json(502, { ok: false, error: 'unreachable' }, ERROR_CACHE);
  }
}
