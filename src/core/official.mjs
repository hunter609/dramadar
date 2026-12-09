// SERVER ONLY. Many Facebook/TikTok drama reels are ads for official short-drama apps and
// only contain a promo link ("Watch now: https://www.flickreels.net/landing_page/2537909").
// Those links identify the exact drama: we ask the app's public endpoints for its title.
import { findPromoLinks } from '../../public/core/platform.mjs';
import { decodeEntities, parseMeta, resolveUrl, safeFetch } from './resolve.mjs';

const TIMEOUT = 4000;

/** FlickReels landing pages are a client-side app; their data comes from this public API. */
async function flickreels(url, fetchImpl) {
  const id = new URL(url).pathname.match(/landing_page\/(\d{3,12})/)?.[1];
  if (!id) return null;
  const res = await fetchImpl('https://apiweb.flickreels.net/app/promotion/promotionInfo', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ channel_id: id, extra: { channel_id: id } }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  const d = json?.status_code === 1 ? json.data : null;
  if (!d?.playlet_title) return null;
  return {
    app: 'FlickReels',
    title: String(d.playlet_title).trim(),
    description: String(d.playlet_desc ?? '').slice(0, 1000),
    image: /^https:/.test(d.playlet_cover ?? '') ? d.playlet_cover : '',
    url,
  };
}

/** Other apps (ReelShort, DramaBox, ShortMax…) render Open Graph tags server-side. */
async function openGraph(url, app) {
  const { body, finalUrl } = await safeFetch(url, { timeoutMs: TIMEOUT });
  const m = parseMeta(body);
  const title = decodeEntities(m.title)
    .replace(new RegExp(`\\s*[-|–:]\\s*(${app}|watch.*|regarder.*|full.*episodes?.*)$`, 'i'), '')
    .trim();
  if (!title || title.toLowerCase() === app.toLowerCase()) return null;
  return { app, title, description: m.description.slice(0, 1000), image: /^https:/.test(m.image) ? m.image : '', url: finalUrl };
}

/** @returns {Promise<{app, title, description, image, url}[]>} at most 2, never throws */
export async function resolveOfficial(text, { fetchImpl = fetch } = {}) {
  const links = findPromoLinks(text).slice(0, 2);
  const settled = await Promise.allSettled(
    links.map(({ url, app }) => (app === 'FlickReels' ? flickreels(url, fetchImpl) : openGraph(url, app))),
  );
  const seen = new Set();
  return settled
    .map((s) => (s.status === 'fulfilled' ? s.value : null))
    .filter((o) => o && !seen.has(o.title.toLowerCase()) && seen.add(o.title.toLowerCase()));
}

/** resolveUrl + official app lookup: the full server-side answer for a link. */
export async function resolveLink(input, { fetchImpl } = {}) {
  const meta = await resolveUrl(input, { fetchImpl });
  meta.official = await resolveOfficial(`${meta.title}\n${meta.description}`, { fetchImpl: fetchImpl ?? fetch });
  return meta;
}
