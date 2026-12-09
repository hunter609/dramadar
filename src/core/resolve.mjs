// SERVER ONLY. Fetches public metadata for links the browser cannot read itself
// (Facebook, Instagram, X, any web page): those sites send no CORS headers and only
// expose the caption to link-preview crawlers.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { cleanPlatformTitle, detectPlatform, hasOembed, isTikTokShortDrama, oembed, parseUserUrl, UserError } from '../../public/core/platform.mjs';

export { detectPlatform, parseUserUrl, UserError };

const MAX_HTML_BYTES = 1_500_000;
const MAX_REDIRECTS = 5;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PREVIEW_UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';

function isPrivateAddress(ip) {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::') return true;
    if (v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateAddress(mapped[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/** Blocks SSRF: the host must resolve only to public addresses. */
async function assertPublicHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new UserError('blocked_host');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (addrs.length === 0) throw new UserError('unreachable');
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new UserError('blocked_host');
}

/**
 * DNS lookup used *at connection time*: validating then letting fetch() resolve again would
 * allow DNS rebinding (public IP on check, 127.0.0.1 on connect). Pinning the check into the
 * socket's own lookup closes that gap.
 */
function guardedLookup(hostname, options, callback) {
  lookup(hostname, { all: true, family: options?.family || 0 }).then((addrs) => {
    if (!addrs.length) return callback(new UserError('unreachable'));
    if (addrs.some((a) => isPrivateAddress(a.address))) return callback(new UserError('blocked_host'));
    if (options?.all) return callback(null, addrs);
    return callback(null, addrs[0].address, addrs[0].family);
  }, () => callback(new UserError('unreachable')));
}

/** One GET with node:http(s) + guarded DNS. Resolves {status, location, body}. */
function pinnedGet(url, { headers, timeoutMs }) {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(url, { headers, lookup: guardedLookup, timeout: timeoutMs }, (res) => {
      const location = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && location) {
        res.resume();
        return resolve({ status: res.statusCode, location, body: '' });
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        chunks.push(c);
        if (size >= MAX_HTML_BYTES) res.destroy(); // cap: keep what we have
      });
      const done = () => resolve({ status: res.statusCode, location: null, body: Buffer.concat(chunks).toString('utf8') });
      res.on('end', done);
      res.on('close', done); // also fires after destroy()
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new UserError('unreachable')));
    req.on('error', reject);
  });
}

/** Test seam: same contract through an injected fetch (no network in unit tests). */
async function injectedGet(url, { headers, timeoutMs, fetchImpl }) {
  const res = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers });
  const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
  const body = location ? '' : (await res.text()).slice(0, MAX_HTML_BYTES);
  return { status: res.status, location, body };
}

/** GET with manual, re-validated redirects, guarded DNS and a body size cap. */
export async function safeFetch(url, { ua = BROWSER_UA, timeoutMs = 5000, fetchImpl } = {}) {
  const headers = { 'user-agent': ua, accept: 'text/html', 'accept-language': 'en-US,en;q=0.8,fr;q=0.6' };
  let current = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(current.hostname); // fast reject (IP literals, localhost names)
    const res = fetchImpl
      ? await injectedGet(current, { headers, timeoutMs, fetchImpl })
      : await pinnedGet(current, { headers, timeoutMs });
    if (res.location) {
      current = new URL(res.location, current);
      if (!['http:', 'https:'].includes(current.protocol)) throw new UserError('invalid_url');
      continue;
    }
    return { finalUrl: current.href, body: res.body };
  }
  throw new UserError('too_many_redirects');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Facebook sometimes leaves JavaScript escapes in its tags: "T\xe9l\xe9charge" -> "Télécharge". */
export function decodeJsEscapes(s) {
  return String(s)
    .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Extract Open Graph / Twitter / <title> metadata from HTML without a DOM. */
export function parseMeta(html) {
  const meta = {};
  for (const tag of html.matchAll(/<meta\s[^>]*>/gi)) {
    const t = tag[0];
    const key = t.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const content = t.match(/\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i);
    if (key && content && !(key in meta)) meta[key] = decodeJsEscapes(decodeEntities(content[1] ?? content[2])).trim();
  }
  const title = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1];
  return {
    title: meta['og:title'] || meta['twitter:title'] || (title ? decodeEntities(title).trim() : ''),
    description: meta['og:description'] || meta['twitter:description'] || meta.description || '',
    image: meta['og:image'] || meta['twitter:image'] || '',
  };
}

/** @returns {Promise<{platform, url, title, description, author, image}>} */
export async function resolveUrl(input, { fetchImpl } = {}) {
  const url = parseUserUrl(input);
  let platform = detectPlatform(url.href);
  const out = { platform, url: url.href, title: '', description: '', author: '', image: '' };
  if (isTikTokShortDrama(url.href)) return out; // title only rendered client-side

  if (hasOembed(platform)) {
    const o = await oembed(platform, url.href, { fetchImpl: fetchImpl ?? fetch }).catch(() => null);
    if (o) Object.assign(out, o, { description: '' });
    if (out.title && platform !== 'youtube') return out;
  }

  // The page itself: descriptions often hold the drama name.
  const ua = ['facebook', 'instagram', 'twitter', 'web'].includes(platform) ? PREVIEW_UA : BROWSER_UA;
  try {
    const { body, finalUrl } = await safeFetch(url.href, { ua, fetchImpl });
    out.url = finalUrl;
    out.platform = platform = detectPlatform(finalUrl);
    const m = parseMeta(body);
    let pageTitle = m.title;
    if (['facebook', 'instagram'].includes(platform) && pageTitle.includes(' | ')) {
      out.author ||= pageTitle.slice(pageTitle.lastIndexOf(' | ') + 3).trim();
      pageTitle = pageTitle.slice(0, pageTitle.lastIndexOf(' | '));
    }
    out.title ||= cleanPlatformTitle(pageTitle);
    const desc = cleanPlatformTitle(m.description);
    if (desc && desc !== out.title) out.description = desc.slice(0, 2000);
    if (!out.image && /^https:/.test(m.image)) out.image = m.image;
  } catch (err) {
    if (err instanceof UserError && err.code === 'blocked_host') throw err;
    // Network errors on the page are not fatal if oEmbed already gave us something.
  }
  return out;
}
