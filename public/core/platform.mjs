// Link handling shared by browser and server: validation, platform detection,
// tracking-param stripping (better cache hits) and CORS-enabled oEmbed lookups.

export class UserError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export const PLATFORMS = [
  ['tiktok', /(^|\.)tiktok\.com$/],
  ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/],
  ['facebook', /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/],
  ['instagram', /(^|\.)instagram\.com$/],
  ['dailymotion', /(^|\.)(dailymotion\.com|dai\.ly)$/],
  ['twitter', /(^|\.)(twitter\.com|x\.com)$/],
  ['bilibili', /(^|\.)(bilibili\.com|bilibili\.tv|b23\.tv)$/],
];

export function detectPlatform(url) {
  const host = new URL(url).hostname.toLowerCase();
  return PLATFORMS.find(([, re]) => re.test(host))?.[0] ?? 'web';
}

// Query params that only track the sharer; removing them makes the same video share one cache entry.
const TRACKING = /^(utm_.*|fbclid|gclid|igsh|igshid|mibextid|rdid|share_url|sfnsn|s|si|is_from_webapp|sender_device|sender_web_id|_r|_t|t|feature|ref|refsrc|app|from|checksum|sec_user_id|share_app_id|share_link_id|tt_from|u_code|user_id|web_id|embed_source|_rdr|_nc_.*)$/i;
// Params that identify the video itself and must be kept.
const KEEP = { youtube: ['v'], facebook: ['v', 'story_fbid', 'id'], dailymotion: [], tiktok: [], instagram: [], twitter: [], bilibili: [], web: null };

/** Validates user input (may contain surrounding text) and returns a clean URL, or throws. */
export function parseUserUrl(input) {
  const trimmed = String(input ?? '').trim();
  const match = trimmed.match(/https?:\/\/[^\s<>"']+/i);
  const candidate = match ? match[0] : trimmed;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
  } catch {
    throw new UserError('invalid_url');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new UserError('invalid_url');
  if (url.username || url.password) throw new UserError('invalid_url');
  if (url.port && !['80', '443'].includes(url.port)) throw new UserError('invalid_url');
  if (!url.hostname.includes('.')) throw new UserError('invalid_url');
  return canonicalize(url);
}

function canonicalize(url) {
  const platform = detectPlatform(url.href);
  const keep = KEEP[platform];
  for (const key of [...url.searchParams.keys()]) {
    const drop = keep ? !keep.includes(key) : TRACKING.test(key);
    if (drop) url.searchParams.delete(key);
  }
  url.hash = '';
  if (platform !== 'web') url.protocol = 'https:';
  url.searchParams.sort();
  return url;
}

const OEMBED = {
  tiktok: 'https://www.tiktok.com/oembed',
  youtube: 'https://www.youtube.com/oembed',
  dailymotion: 'https://www.dailymotion.com/services/oembed',
};

export const hasOembed = (platform) => platform in OEMBED;

/**
 * TikTok "Short Drama" episode pages (tiktok.com/shortdrama/episode/<id>/<n>) load the
 * series name with JavaScript only, and oEmbed has no caption for them: no public way
 * to read the title, so we skip the lookups and ask for a screenshot instead.
 */
export const isTikTokShortDrama = (url) => /^https:\/\/(www\.|m\.)?tiktok\.com\/shortdrama\//i.test(String(url));

// Official short-drama apps whose promo links reveal the exact title (see src/core/official.mjs).
const DRAMA_APPS = [
  ['FlickReels', /(^|\.)flickreels\.(net|com)$/],
  ['ReelShort', /(^|\.)reelshort\.com$/],
  ['DramaBox', /(^|\.)(dramabox(db|app)?\.com)$/],
  ['ShortMax', /(^|\.)shortmax\.(app|com)$/],
  ['GoodShort', /(^|\.)goodshort\.com$/],
  ['NetShort', /(^|\.)netshort\.com$/],
  ['DramaWave', /(^|\.)dramawave\.(com|app)$/],
  ['MoboReels', /(^|\.)moboreels\.com$/],
  ['FlexTV', /(^|\.)flextv\.cc$/],
];

/** Promo links to official drama apps found in a caption. */
export function findPromoLinks(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/https?:\/\/[^\s<>"'()]+/gi)) {
    try {
      const url = new URL(m[0].replace(/[.,;!?…]+$/, ''));
      const app = DRAMA_APPS.find(([, re]) => re.test(url.hostname.toLowerCase()))?.[0];
      if (app && url.protocol === 'https:' && !out.some((o) => o.url === url.href)) out.push({ app, url: url.href });
    } catch { /* not a URL */ }
  }
  return out;
}

/** "https://www.dailymotion.com/video/x8abc" or "https://dai.ly/x8abc" -> "x8abc". */
export function dailymotionId(url) {
  const u = new URL(url);
  const m = u.hostname.endsWith('dai.ly') ? u.pathname.match(/^\/([a-zA-Z0-9]+)/) : u.pathname.match(/\/video\/([a-zA-Z0-9]+)/);
  return m ? m[1] : null;
}

/** oEmbed lookup. All three endpoints send CORS headers, so this runs in the browser too. */
export async function oembed(platform, url, { fetchImpl = fetch, timeoutMs = 4500 } = {}) {
  if (!OEMBED[platform]) return null;
  // Dailymotion's oEmbed has no CORS headers, but its Data API does (and needs no key).
  const dmId = platform === 'dailymotion' && dailymotionId(url);
  if (dmId) {
    const res = await fetchImpl(`https://api.dailymotion.com/video/${dmId}?fields=title,description,owner.screenname,thumbnail_360_url`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return null;
    const d = await res.json().catch(() => null);
    return d && {
      platform, url,
      title: cleanPlatformTitle(String(d.title ?? '')),
      description: String(d.description ?? '').slice(0, 2000),
      author: String(d['owner.screenname'] ?? ''),
      image: /^https:/.test(d.thumbnail_360_url ?? '') ? d.thumbnail_360_url : '',
    };
  }
  const res = await fetchImpl(`${OEMBED[platform]}?format=json&url=${encodeURIComponent(url)}`, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data) return null;
  return {
    platform,
    url,
    title: cleanPlatformTitle(String(data.title ?? '')),
    description: '',
    author: String(data.author_name ?? ''),
    image: /^https:/.test(data.thumbnail_url ?? '') ? data.thumbnail_url : '',
  };
}

// Login/consent walls and brand slogans return useless titles: treat them as empty.
const GENERIC_TITLE = /^(facebook|instagram|tiktok|youtube|dailymotion|x|twitter|log ?in|connexion|se connecter|watch|reels?|before you continue.*|avant d'accéder.*|tiktok\s*-\s*make your day|.*log in or sign up.*|.*connectez-vous.*)$/i;

export function cleanPlatformTitle(title) {
  let t = String(title).trim();
  t = t.replace(/\s*[-|–]\s*(YouTube|TikTok|Facebook|Instagram|Dailymotion|Vidéo Dailymotion)\s*$/i, '');
  // Facebook: "123 views · 4 reactions | caption", "Reel by Page Name | caption".
  t = t.replace(/^(?:[\d.,]+\s*[KkMm]?\s*(?:views|vues|reactions|réactions|likes)\s*[·|]\s*)+/i, '');
  t = t.replace(/^(?:reel|video|vidéo)\s+(?:by|de|par)\s+[^|·]+[|·]\s*/i, '');
  return GENERIC_TITLE.test(t) ? '' : t;
}
