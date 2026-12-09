// GET/POST /api/find — full pipeline on the server. The web app does this work in the
// browser and only calls this as a FALLBACK (e.g. Dailymotion blocked on the user's network),
// so it is also usable as a public JSON API.
//   ?url=<social link>        identify from a TikTok/Facebook/YouTube/... link
//   ?q=<title>                search an exact title typed by the user
//   POST {text, source:"ocr"} identify from OCR text extracted in the browser
import { candidatesFromMeta, extractCandidates } from '../../public/core/extract.mjs';
import { resolveLink } from '../core/official.mjs';
import { findVideos, pickExactTitle } from '../../public/core/search.mjs';
import { UserError } from '../core/resolve.mjs';
import { cdnCache, createRateLimiter, ERROR_CACHE, json } from './http.mjs';

const LIMITS = { url: 2048, q: 200, text: 5000 };
const limited = createRateLimiter({ max: 30 });

async function readInput(req) {
  if (req.method === 'GET') {
    const p = new URL(req.url).searchParams;
    return { url: p.get('url') ?? '', q: p.get('q') ?? '', text: '', source: 'caption' };
  }
  if (req.method === 'POST') {
    const raw = await req.text();
    if (raw.length > 20_000) throw new UserError('too_large');
    let body;
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      throw new UserError('bad_json');
    }
    return {
      url: typeof body.url === 'string' ? body.url : '',
      q: typeof body.q === 'string' ? body.q : '',
      text: typeof body.text === 'string' ? body.text : '',
      source: body.source === 'ocr' ? 'ocr' : 'caption',
    };
  }
  throw new UserError('method_not_allowed');
}

export async function handleFind(req, { ip, fetchImpl } = {}) {
  if (limited(ip)) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '60' });

  let input;
  try {
    input = await readInput(req);
  } catch (err) {
    if (err.code === 'method_not_allowed') return json(405, { ok: false, error: err.code }, { allow: 'GET, POST' });
    return json(400, { ok: false, error: err.code ?? 'bad_request' });
  }

  const { url, q, text, source } = input;
  if (url.length > LIMITS.url || q.length > LIMITS.q || text.length > LIMITS.text) {
    return json(400, { ok: false, error: 'too_large' });
  }
  if (!url.trim() && !q.trim() && !text.trim()) return json(400, { ok: false, error: 'empty' }, ERROR_CACHE);

  try {
    let meta = null;
    let candidates;
    if (q.trim()) {
      candidates = extractCandidates(q, { source: 'manual' });
    } else if (url.trim()) {
      meta = await resolveLink(url, { fetchImpl });
      candidates = candidatesFromMeta(meta);
    } else {
      candidates = extractCandidates(text, { source });
    }

    const cache = req.method === 'GET' ? cdnCache(900) : { 'cache-control': 'no-store' };
    if (candidates.length === 0) {
      return json(200, { ok: true, meta, candidates: [], exactTitle: null, results: [], hint: 'no_title_found' }, cache);
    }

    const { results, failures, total } = await findVideos(candidates, { fetchImpl });
    if (failures === total) return json(502, { ok: false, error: 'search_unavailable', meta, candidates }, ERROR_CACHE);

    return json(200, {
      ok: true,
      meta,
      candidates,
      exactTitle: pickExactTitle(results, candidates),
      results,
      partial: failures > 0,
    }, failures > 0 ? ERROR_CACHE : cache);
  } catch (err) {
    if (err instanceof UserError) return json(400, { ok: false, error: err.code }, ERROR_CACHE);
    console.error('find failed:', err);
    return json(500, { ok: false, error: 'internal' });
  }
}
