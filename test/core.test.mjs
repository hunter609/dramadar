import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, extractCandidates } from '../public/core/extract.mjs';
import { detectLanguage } from '../public/core/lang.mjs';
import { decodeEntities, detectPlatform, parseMeta, parseUserUrl, resolveUrl } from '../src/core/resolve.mjs';
import { cleanPlatformTitle } from '../public/core/platform.mjs';
import { findVideos, pickExactTitle, scoreVideo } from '../public/core/search.mjs';
import { normalize, similarity, splitCamel } from '../public/core/text.mjs';
import { handleFind } from '../src/server/find-handler.mjs';
import { handleResolve } from '../src/server/resolve-handler.mjs';

test('normalize strips accents and punctuation', () => {
  assert.equal(normalize("L'Épouse  du PDG !"), 'lepouse du pdg');
});

test('splitCamel splits hashtags', () => {
  assert.equal(splitCamel('TheBillionairesSecretWife'), 'The Billionaires Secret Wife');
});

test('similarity tolerates plurals, joined hashtags and OCR typos', () => {
  assert.ok(similarity('billionaire wife', "The Billionaire's Wife Full Movie") > 0.8);
  assert.equal(similarity('mybillionairehusband', 'My Billionaire Husband [Full Movie]'), 1);
  assert.ok(similarity('Unexpectd Marriage', 'Unexpected Marriage') > 0.8);
  assert.ok(similarity('billionaire wife', 'cooking pasta at home') < 0.2);
});

test('cleanTitle removes decorations in several languages', () => {
  assert.equal(cleanTitle('His Secret Wife [Full Movie] Hindi Dubbed'), 'His Secret Wife');
  assert.equal(cleanTitle('La Femme du PDG - Film Complet en Français'), 'La Femme du PDG');
  assert.equal(cleanTitle('Love After Divorce EP 1-80 | Eng Sub #shortdrama'), 'Love After Divorce');
});

test('extractCandidates: explicit title wins over hashtags', () => {
  const c = extractCandidates('OMG she slapped him 😱\nDrama: The CEO\'s Runaway Bride\n#fyp #drama #CeoRunawayBride');
  assert.equal(c[0].title, "The CEO's Runaway Bride");
  assert.ok(c.some((x) => x.title === 'Ceo Runaway Bride'));
});

test('extractCandidates: book-title brackets and generic hashtags', () => {
  const c = extractCandidates('《Fated To My Forbidden Alpha》 #reelshort #fyp #viral');
  assert.equal(c[0].title, 'Fated To My Forbidden Alpha');
  assert.ok(!c.some((x) => /reelshort|fyp/i.test(x.title)));
});

test('extractCandidates: OCR prefers short uppercase lines and drops UI noise', () => {
  const ocr = 'Follow\n12:45\nTHE BILLIONAIRE\'S SECRET HEIR\nwhy would you do this to me\nLike\n@user123';
  const c = extractCandidates(ocr, { source: 'ocr' });
  assert.equal(c[0].title, "THE BILLIONAIRE'S SECRET HEIR");
  assert.ok(!c.some((x) => /^(follow|like)$/i.test(x.title)));
});

test('extractCandidates ignores platform-only text', () => {
  assert.deepEqual(extractCandidates('TikTok - Make Your Day'), []);
});

test('detectLanguage', () => {
  assert.equal(detectLanguage('मेरी पत्नी Full Movie'), 'hi');
  assert.equal(detectLanguage('His Wife Full Movie Hindi Dubbed'), 'hi');
  assert.equal(detectLanguage('La femme du PDG doublé en français'), 'fr');
  assert.equal(detectLanguage('La esposa del CEO película completa'), 'es');
  assert.equal(detectLanguage('His Secret Wife Full Movie'), 'en');
  assert.equal(detectLanguage('xyz', 'tr'), 'tr');
});

test('parseUserUrl accepts shared text and rejects unsafe URLs', () => {
  assert.equal(parseUserUrl('Look at this https://vm.tiktok.com/ZMabc/ lol').hostname, 'vm.tiktok.com');
  assert.equal(parseUserUrl('www.facebook.com/reel/123').hostname, 'www.facebook.com');
  for (const bad of ['javascript:alert(1)', 'http://user:pw@x.com', 'http://example.com:8080/', 'localhost']) {
    assert.throws(() => parseUserUrl(bad), /invalid_url/, bad);
  }
});

test('detectPlatform', () => {
  assert.equal(detectPlatform('https://fb.watch/abc'), 'facebook');
  assert.equal(detectPlatform('https://youtu.be/abc'), 'youtube');
  assert.equal(detectPlatform('https://evil-tiktok.com/x'), 'web');
});

test('resolveUrl blocks private / metadata hosts (SSRF)', async () => {
  for (const u of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.1/', 'http://[::1]/', 'http://foo.localhost/']) {
    await assert.rejects(resolveUrl(u, { fetchImpl: () => { throw new Error('must not fetch'); } }), /blocked_host|invalid_url/, u);
  }
});

test('parseMeta + entities', () => {
  const html = '<title>x</title><meta content="Reel caption &amp; more &#x1F600;" property="og:description"><meta property="og:title" content=\'The &quot;Title&quot;\'>';
  const m = parseMeta(html);
  assert.equal(m.title, 'The "Title"');
  assert.equal(m.description, 'Reel caption & more 😀');
  assert.equal(decodeEntities('&#0;'), '&#0;');
});

test('scoreVideo prefers long, matching uploads over short clips', () => {
  const full = scoreVideo({ title: 'Secret Wife Full Movie', duration: 5400, views: 1000 }, 'Secret Wife');
  const clip = scoreVideo({ title: 'Secret Wife', duration: 60, views: 1000 }, 'Secret Wife');
  assert.ok(full.score > clip.score + 20);
});

function fakeDailymotion(list) {
  return async (url) => {
    const u = new URL(url);
    assert.equal(u.host, 'api.dailymotion.com');
    return new Response(JSON.stringify({ list }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('findVideos merges, dedupes re-uploads, filters weak matches', async () => {
  const fetchImpl = fakeDailymotion([
    { id: 'x1', title: 'Secret Wife Full Movie', duration: 5000, views_total: 10, language: 'en' },
    { id: 'x2', title: 'Secret Wife Full Movie', duration: 5010, views_total: 5, language: 'en' },
    { id: 'x3', title: 'Secret Wife Hindi Dubbed', duration: 4000, views_total: 5, language: 'en' },
    { id: 'x4', title: 'Football highlights', duration: 600, views_total: 999999 },
    { id: 'bad/id', title: 'Secret Wife', duration: 4000 },
  ]);
  const { results, failures } = await findVideos([{ title: 'Secret Wife' }], { fetchImpl });
  assert.equal(failures, 0);
  assert.deepEqual(results.map((r) => r.id).sort(), ['dm:x1', 'dm:x3']);
  assert.equal(results.find((r) => r.id === 'dm:x3').lang, 'hi');
  assert.equal(results[0].url, 'https://www.dailymotion.com/video/x1');
  assert.equal(pickExactTitle(results, [{ title: 'secret wife' }]), 'Secret Wife');
});

test('handleFind validates input and returns JSON', async () => {
  let res = await handleFind(new Request('http://x/api/find'));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'empty');

  res = await handleFind(new Request('http://x/api/find', { method: 'POST', body: '{bad' }));
  assert.equal(res.status, 400);

  res = await handleFind(new Request('http://x/api/find', { method: 'DELETE' }));
  assert.equal(res.status, 405);

  const fetchImpl = fakeDailymotion([{ id: 'x1', title: 'Secret Wife Full Movie', duration: 5000, views_total: 10 }]);
  res = await handleFind(new Request('http://x/api/find?q=Secret%20Wife'), { fetchImpl });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.exactTitle, 'Secret Wife');
  assert.equal(body.results[0].id, 'dm:x1');
  assert.match(res.headers.get('netlify-cdn-cache-control'), /max-age=900/);
});

test('handleFind reports search outage as 502', async () => {
  const fetchImpl = async () => new Response('down', { status: 503 });
  const res = await handleFind(new Request('http://x/api/find?q=Secret%20Wife'), { fetchImpl });
  assert.equal(res.status, 502);
});

test('OCR: a title split on two uppercase lines is merged', () => {
  const c = extractCandidates('Follow\nHIS BILLIONAIRE WIFE\nWALKED AWAY\nWhy did you leave me?', { source: 'ocr' });
  assert.equal(c[0].title, 'HIS BILLIONAIRE WIFE WALKED AWAY');
});

test('parseUserUrl strips tracking params so caches hit more often', () => {
  assert.equal(parseUserUrl('https://www.tiktok.com/@a/video/123?is_from_webapp=1&sender_device=pc&_t=x').href, 'https://www.tiktok.com/@a/video/123');
  assert.equal(parseUserUrl('https://www.youtube.com/watch?v=abc&si=zzz&feature=share').href, 'https://www.youtube.com/watch?v=abc');
  assert.equal(parseUserUrl('https://www.facebook.com/reel/987?mibextid=abc&rdid=1').href, 'https://www.facebook.com/reel/987');
});

test('cleanPlatformTitle removes Facebook counters and brand suffixes', () => {
  assert.equal(cleanPlatformTitle('1.2K views · 30 reactions | The CEO Bride #drama'), 'The CEO Bride #drama');
  assert.equal(cleanPlatformTitle('Secret Wife EP1 - YouTube'), 'Secret Wife EP1');
  assert.equal(cleanPlatformTitle('TikTok - Make Your Day'), '');
});

test('handleResolve: validation, SSRF refusal, CDN caching', async () => {
  let res = await handleResolve(new Request('http://x/api/resolve'));
  assert.equal(res.status, 400);
  res = await handleResolve(new Request('http://x/api/resolve?url=http://169.254.169.254/'));
  assert.equal((await res.json()).error, 'blocked_host');
  res = await handleResolve(new Request('http://x/api/resolve?url=x', { method: 'POST' }));
  assert.equal(res.status, 405);

  const html = '<meta property="og:title" content="Reel by Drama Hub | The Secret Heiress">';
  const fetchImpl = async () => new Response(html, { status: 200 });
  res = await handleResolve(new Request('http://x/api/resolve?url=https://example.com/v'), { fetchImpl });
  const body = await res.json();
  assert.equal(body.meta.title, 'The Secret Heiress');
  assert.match(res.headers.get('netlify-cdn-cache-control'), /durable, max-age=3600/);
});

// ---- Regression cases from real Facebook reels (FlickReels promo captions) ----
import { candidatesFromMeta } from '../public/core/extract.mjs';
import { findPromoLinks } from '../public/core/platform.mjs';
import { decodeJsEscapes } from '../src/core/resolve.mjs';
import { resolveOfficial } from '../src/core/official.mjs';
import { keywords } from '../public/core/search.mjs';

const FB_PROMO = `🔥Regarder maintenant : https://www.flickreels.net/landing_page/2537909
🌟Continue l’histoire ici !
👉🏻📲Télécharge l’app "FlickReels" : https://www.flickreels.net/app-landing_page/2537909
🔍 Recherche "cpap27" — regarde tout GRATUITEMENT !✨
——————————————
#FlickReels #Drama #CDrama #AsianDrama #ShortDrama`;

test('promo captions: marketing lines, promo codes and brand tags are not titles', () => {
  const titles = extractCandidates(FB_PROMO).map((c) => c.title.toLowerCase());
  for (const bad of ['regarder maintenant', 'cpap27', 'flickreels', 'asian drama', 'continue l’histoire ici']) {
    assert.ok(!titles.includes(bad), `${bad} in ${titles}`);
  }
  assert.deepEqual(extractCandidates('🔥 Watch Series Now: Click 🔗 https://x.y/z #ShortDrama #USA'), []);
});

test('findPromoLinks detects official drama apps only', () => {
  assert.deepEqual(findPromoLinks(FB_PROMO).map((l) => l.app), ['FlickReels', 'FlickReels']);
  assert.deepEqual(findPromoLinks('see https://evil-flickreels.net.attacker.com/x and http://www.reelshort.com/a'), []);
});

test('decodeJsEscapes fixes Facebook escapes', () => {
  assert.equal(decodeJsEscapes('T\xe9l\xe9charge \u00e9t\u00e9'), 'Télécharge été');
});

test('resolveOfficial reads the exact title from FlickReels', async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://apiweb.flickreels.net/app/promotion/promotionInfo');
    assert.equal(JSON.parse(init.body).channel_id, '2537909');
    return new Response(JSON.stringify({ status_code: 1, data: { playlet_title: 'Trois Beaux-Fils Rebelles sous Mon Contrôle(doublage)', playlet_cover: 'https://c/x.jpg' } }));
  };
  const official = await resolveOfficial(FB_PROMO, { fetchImpl });
  assert.equal(official.length, 1); // two links, same drama: deduped
  const c = candidatesFromMeta({ title: FB_PROMO, description: '', official });
  assert.equal(c[0].title, 'Trois Beaux-Fils Rebelles sous Mon Contrôle');
  assert.equal(c[0].reason, 'official:FlickReels');
});

test('keywords: long caption hooks get a keyword query, real titles do not', () => {
  assert.equal(keywords('His Secret Wife'), null);
  const kw = keywords('Rejeté par sa famille comme un pauvre le milliardaire révèle enfin sa vraie identité');
  assert.ok(kw.includes('milliardaire') && kw.split(' ').length === 4, kw);
});

test('alternates: source-language guess for titles', async () => {
  const { guessTitleLang } = await import('../public/core/alternates.mjs');
  assert.equal(guessTitleLang("Daddy's Little Healer"), 'en');
  assert.equal(guessTitleLang('Trois Beaux-Fils Rebelles sous Mon Contrôle'), 'fr');
  assert.equal(guessTitleLang('La esposa secreta del CEO y su hija'), 'es');
  assert.equal(guessTitleLang('मेरी पत्नी'), 'hi');
});

test('TikTok Short Drama episodes skip lookups and ask for a screenshot', async () => {
  const { isTikTokShortDrama } = await import('../public/core/platform.mjs');
  assert.ok(isTikTokShortDrama('https://www.tiktok.com/shortdrama/episode/7710614257448162322/1'));
  assert.ok(!isTikTokShortDrama('https://www.tiktok.com/@user/video/7710614257448162322'));
  const { resolveUrl } = await import('../src/core/resolve.mjs');
  const calls = [];
  const meta = await resolveUrl('https://www.tiktok.com/shortdrama/episode/7710614257448162322/1?is_from_webapp=1', {
    fetchImpl: async (u) => { calls.push(u); throw new Error('should not fetch'); },
  });
  assert.equal(meta.title, '');
  assert.equal(calls.length, 0);
});
