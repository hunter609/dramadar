import { applyI18n, getLang, initLang, setLang, t, UI_LANGS } from './i18n.js';
import { flag } from './flags.js';
import { detectPlatform } from './core/platform.mjs';
import { addAlternates, findFromQuery, findFromText, findFromUrl } from './core/pipeline.mjs';

const $ = (sel) => document.querySelector(sel);
const MAX_FILE = 300 * 1024 * 1024;
const HISTORY_KEY = 'dramadar:history';
const LANG_ORDER = ['en', 'fr', 'hi', 'es', 'pt', 'ar', 'id', 'tr', 'ko', 'zh', 'ja', 'th', 'vi', 'other'];
const EXAMPLES = ['His Billionaire Wife Walked Away', 'Fated to My Forbidden Alpha', 'https://www.dailymotion.com/video/xc358ba'];
const PLATFORM_LABEL = { tiktok: 'TikTok', youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram', dailymotion: 'Dailymotion', twitter: 'X', bilibili: 'Bilibili', web: 'Web' };

const state = { data: null, lang: 'all' };

/* Preferred *watching* language, independent from the interface language
   (e.g. French interface, but Hindi dubs). Empty = follow the interface. */
const WATCH_KEY = 'dramadar:watch-lang';
const WATCH_LANGS = ['fr', 'en', 'hi', 'es', 'pt'];
function getWatchLang() {
  try {
    const v = localStorage.getItem(WATCH_KEY);
    if (WATCH_LANGS.includes(v)) return v;
  } catch { /* private mode */ }
  return getLang();
}

/** Tiny DOM builder. Text is always set via textContent: no HTML injection from API data. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- feedback: steps, errors, toast ---------- */

function showSteps(keys) {
  $('#status').hidden = false;
  $('#steps').replaceChildren(...keys.map((k) => h('li', { 'data-step': k }, t(k))));
  setProgress(0.05);
}
function stepActive(key) {
  let reached = false;
  for (const li of $('#steps').children) {
    if (li.dataset.step === key) {
      li.className = 'active';
      reached = true;
    } else li.className = reached ? '' : 'done';
  }
}
function setProgress(p) {
  $('#progressBar').style.width = `${Math.round(Math.min(1, Math.max(0, p)) * 100)}%`;
}
function hideStatus() {
  $('#status').hidden = true;
  $('#preview').hidden = true;
}
function showMessage(text, kind = 'error') {
  const box = $('#error');
  box.textContent = text;
  box.className = kind === 'info' ? 'error info' : 'error';
  box.hidden = false;
}
function showError(code) {
  const key = `errors.${code}`;
  showMessage(t(key) === key ? t('errors.default') : t(key));
}
let toastTimer;
function toast(text, ms = 1800) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t('copied'));
  } catch { /* clipboard denied */ }
}

/* ---------- flows ---------- */

const looksLikeUrl = (s) => /https?:\/\/\S+/i.test(s) || /^www\./i.test(s.trim()) || /^[\w-]+(\.[\w-]+)+\/\S*$/.test(s.trim());

/**
 * Runs one search. A newer search makes older ones stale: their results are ignored
 * (a run token instead of aborting, since requests are spread across several APIs).
 */
let runId = 0;
async function run(task) {
  const id = ++runId;
  const isCurrent = () => id === runId;
  $('#error').hidden = true;
  $('#imageSearch').hidden = true;
  $('#searchBtn').disabled = true;
  try {
    const data = await task(isCurrent);
    if (data && isCurrent()) {
      render(data);
      loadAlternates(data, isCurrent);
    }
  } catch (err) {
    if (isCurrent()) {
      hideStatus();
      const code = err.code || err.message;
      showError(code);
      if (code === 'ocr_empty' && lastImage) showImageSearch();
    }
  } finally {
    if (isCurrent()) $('#searchBtn').disabled = false;
  }
}

function onStepFor(isCurrent) {
  const order = [...$('#steps').children].map((li) => li.dataset.step);
  return (step) => {
    if (!isCurrent()) return;
    stepActive(step);
    setProgress(0.15 + (order.indexOf(step) / Math.max(order.length, 1)) * 0.8);
  };
}

function scrollToStatus() {
  $('#status').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
}

function searchInput(raw) {
  const value = raw.trim();
  if (!value) {
    $('#query').focus();
    return showError('empty');
  }
  const isUrl = looksLikeUrl(value);
  updateAddress(isUrl ? { url: value } : { q: value });
  return run(async (isCurrent) => {
    showSteps(isUrl ? ['stepRead', 'stepIdentify', 'stepSearch'] : ['stepSearch']);
    scrollToStatus();
    const onStep = onStepFor(isCurrent);
    return isUrl ? findFromUrl(value, { onStep }) : findFromQuery(value, { onStep });
  });
}

async function searchFile(file) {
  if (!file) return;
  const isImage = file.type.startsWith('image/');
  const isVideo = file.type.startsWith('video/');
  if (!isImage && !isVideo) return showError('unsupported_file');
  if (file.size > MAX_FILE) return showError('file_too_large');

  lastImage = isImage ? file : null;
  return run(async (isCurrent) => {
    showSteps(isVideo ? ['stepFrames', 'stepOcr', 'stepIdentify', 'stepSearch'] : ['stepOcr', 'stepIdentify', 'stepSearch']);
    stepActive(isVideo ? 'stepFrames' : 'stepOcr');
    scrollToStatus();
    const { ocrImage, ocrVideo } = await import('./ocr.js');

    let text;
    const preview = $('#preview');
    const progress = (p) => { if (isCurrent()) setProgress(0.1 + p * 0.6); };
    try {
      if (isImage) {
        const objectUrl = URL.createObjectURL(file);
        preview.onload = () => URL.revokeObjectURL(objectUrl);
        preview.src = objectUrl;
        preview.hidden = false;
        text = await ocrImage(file, progress);
      } else {
        const out = await ocrVideo(file, (p) => {
          if (isCurrent()) stepActive('stepOcr');
          progress(p);
        });
        text = out.text;
        if (out.preview && isCurrent()) {
          preview.src = out.preview;
          preview.hidden = false;
          lastImage = await (await fetch(out.preview)).blob().catch(() => null);
        }
      }
    } catch (err) {
      throw new Error(err.message === 'unsupported_file' ? 'unsupported_file' : 'ocr_failed');
    }
    if (!text || (text.match(/\p{L}/gu) || []).length < 3) throw new Error('ocr_empty');
    return findFromText(text, { onStep: onStepFor(isCurrent) });
  });
}

/* ---------- rendering ---------- */

const fmtDuration = (s) => {
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(Math.floor(s % 60)).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};
const fmtViews = (n) => new Intl.NumberFormat(getLang(), { notation: 'compact' }).format(n);

function render(data) {
  state.data = data;
  state.lang = 'all';
  hideStatus();

  if (!data.candidates?.length) {
    $('#result').hidden = true;
    showError(data.hint || 'no_title_found');
    return;
  }

  const meta = data.meta;
  $('#sourceMeta').replaceChildren(
    ...(meta
      ? [
          meta.image ? h('img', { src: meta.image, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' }) : null,
          h('span', {}, `${t('from')} · ${PLATFORM_LABEL[meta.platform] ?? meta.platform}${meta.author ? ` · ${meta.author}` : ''}`),
          // Exact title confirmed by the official app behind the promo link.
          ...(meta.official ?? []).filter((o) => /^https:\/\//.test(o.url)).map((o) =>
            h('a', { class: 'chip official', href: o.url, target: '_blank', rel: 'noopener noreferrer' }, `✓ ${t('official')} ${o.app} ↗`)),
        ]
      : []),
  );

  const exact = data.exactTitle || data.candidates[0].title;
  $('#exactTitle').value = exact;
  $('#exactTitle').dataset.size = exact.length > 48 ? 'xl' : exact.length > 28 ? 'l' : '';
  $('#candidates').replaceChildren(
    ...data.candidates
      .filter((c) => c.title.toLowerCase() !== exact.toLowerCase())
      .map((c) => h('button', { class: 'chip', type: 'button', onclick: () => searchInput(c.title) }, c.title)),
  );

  renderSpotlight();
  renderTabs();
  renderCards();
  renderElsewhere(exact);
  addHistory(exact);

  const uncertain = data.results.length > 0 && data.results.every((r) => r.weak);
  $('#titleKicker').textContent = uncertain ? t('clueTitle') : t('exactTitle');
  if (data.partial) showMessage(t('partial'), 'info');
  else if (uncertain) showMessage(t('weakHint'), 'info');
  $('#result').hidden = false;
  $('#result').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
}

function bestResult() {
  const top = state.data?.results?.[0];
  return top && !top.weak ? top : null;
}

/** Big "found it" banner: blurred poster of the best match + one-tap watch. */
function renderSpotlight() {
  const best = bestResult();
  const bg = $('#spotlightBg');
  bg.style.backgroundImage = best?.thumbnail ? `url("${encodeURI(best.thumbnail)}")` : '';
  $('#bestCta').replaceChildren(...(best
    ? [
        h('a', { class: 'primary', href: best.url, target: '_blank', rel: 'noopener noreferrer' },
          `▶  ${t('watchBest')}`, h('span', { class: 'badge' }, fmtDuration(best.duration))),
        h('button', { class: 'ghost', type: 'button', onclick: () => openPlayer(best) }, t('preview')),
        // Viewer's own language first: "Regarder en français" even if the clip was English.
        ...preferredVersion(best),
      ]
    : []));
  renderAltLangs();
}

/** "français" / "French": the language name in the UI's own language, mid-sentence form. */
function languageName(code) {
  try {
    return new Intl.DisplayNames([getLang()], { type: 'language' }).of(code) ?? code;
  } catch {
    return t(`langs.${code}`);
  }
}

/** Best version in the UI language, when the overall best match is in another language. */
function preferredVersion(best) {
  const lang = getWatchLang();
  if (best.lang === lang) return [];
  const mine = state.data.results.find((r) => r.lang === lang && !r.weak);
  return mine
    ? [h('a', { class: 'ghost lang-cta', href: mine.url, target: '_blank', rel: 'noopener noreferrer' }, `▶ ${t('watchIn')} ${languageName(lang)}`)]
    : [];
}

/** "Also available in: Français · Español…" — one chip per language, jumps to that tab. */
function renderAltLangs() {
  const box = $('#altLangs');
  const data = state.data;
  if (!bestResult()) return box.replaceChildren();
  const counts = {};
  for (const r of data.results) if (!r.weak) counts[r.lang] = (counts[r.lang] || 0) + 1;
  const langs = LANG_ORDER.filter((l) => counts[l] && l !== 'other');
  box.replaceChildren(
    h('span', { class: 'alt-label' }, `🌍 ${t('alsoIn')}`),
    ...langs.map((l) => h('button', {
      class: 'chip lang-chip', type: 'button',
      onclick: () => {
        state.lang = l;
        renderTabs();
        renderCards();
        $('#langTabs').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
      },
    }, `${t(`langs.${l}`)} `, h('span', { class: 'count' }, counts[l]))),
    ...(data.alternatesDone ? [] : [h('span', { class: 'alt-loading' }, t('altSearching'))]),
  );
}

/** Second pass (other languages), rendered when it arrives. Failures are silent. */
async function loadAlternates(data, isCurrent) {
  if (!bestResult()) return;
  try {
    await addAlternates(data, { preferred: getWatchLang() });
  } catch { /* keep first results */ }
  data.alternatesDone = true;
  if (!isCurrent() || state.data !== data) return;
  renderSpotlight();
  renderTabs();
  renderCards();
}

function renderTabs() {
  const counts = {};
  for (const r of state.data.results) counts[r.lang] = (counts[r.lang] || 0) + 1;
  const langs = LANG_ORDER.filter((l) => counts[l]);
  const tab = (id, label, n) =>
    h('button', {
      class: 'tab', type: 'button', 'aria-pressed': String(state.lang === id),
      onclick: () => { state.lang = id; renderTabs(); renderCards(); },
    }, label, h('span', { class: 'count' }, n));
  $('#langTabs').replaceChildren(tab('all', t('all'), state.data.results.length), ...langs.map((l) => tab(l, t(`langs.${l}`), counts[l])));
}

function renderCards() {
  const all = state.data.results;
  const list = state.lang === 'all' ? all : all.filter((r) => r.lang === state.lang);
  const bestId = bestResult()?.id;
  const empty = $('#emptyLang');
  empty.hidden = list.length > 0;
  empty.textContent = all.length ? t('emptyLang') : t('noResults');
  $('#cards').replaceChildren(...list.map((r, i) => card(r, r.id === bestId, i)));
}

function card(r, isBest, index) {
  const li = h('li', { class: `card${isBest ? ' best' : ''}` },
    h('button', { class: 'thumb', type: 'button', 'aria-label': `${t('preview')} : ${r.title}`, onclick: () => openPlayer(r) },
      r.thumbnail ? h('img', { src: r.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
      h('span', { class: 'dur' }, fmtDuration(r.duration)),
      h('span', { class: 'play', 'aria-hidden': 'true' }, '▶'),
    ),
    h('div', { class: 'card-body' },
      h('div', { class: 'badges' },
        isBest ? h('span', { class: 'badge best' }, t('best')) : null,
        h('span', { class: 'badge' }, t(`langs.${r.lang}`)),
        r.isFull ? h('span', { class: 'badge full' }, t('full')) : null,
        r.weak ? h('span', { class: 'badge weak' }, t('weak')) : null,
        r.sameLength && !isBest ? h('span', { class: 'badge same', title: t('sameLengthHint') }, `${t('sameLength')} ✓`) : null,
      ),
      h('h3', { title: r.title }, r.title),
      h('p', { class: 'sub' }, `${r.channel || 'Dailymotion'} · ${fmtViews(r.views)} ${t('views')}`),
      h('div', { class: 'actions' },
        h('a', { class: 'primary watch', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, `${t('watch')} ↗`),
        h('button', { class: 'icon-btn', type: 'button', title: t('copy'), 'aria-label': t('copy'), onclick: () => copy(r.url) },
          svgIcon('M9 9h11v11H9zM5 15V5a2 2 0 0 1 2-2h8')),
        navigator.share ? h('button', {
          class: 'icon-btn', type: 'button', title: t('share'), 'aria-label': t('share'),
          onclick: () => navigator.share({ title: r.title, url: r.url }).catch(() => {}),
        }, svgIcon('M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v13M7 8l5-5 5 5')) : null,
      ),
    ),
  );
  li.style.setProperty('--i', String(Math.min(index, 12)));
  return li;
}

function svgIcon(d) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function openPlayer(r) {
  const id = r.id.startsWith('dm:') ? r.id.slice(3) : null;
  if (!id || !/^[a-zA-Z0-9]+$/.test(id)) return window.open(r.url, '_blank', 'noopener');
  $('#playerTitle').textContent = r.title;
  $('#playerOpen').href = r.url;
  $('#playerFrame').replaceChildren(h('iframe', {
    src: `https://geo.dailymotion.com/player.html?video=${id}`,
    title: r.title,
    allow: 'autoplay; fullscreen; picture-in-picture',
    referrerpolicy: 'strict-origin-when-cross-origin',
  }));
  $('#player').showModal();
}

function closePlayer() {
  $('#playerFrame').replaceChildren(); // stops playback
  if ($('#player').open) $('#player').close();
}

function renderElsewhere(title) {
  const q = encodeURIComponent(title);
  const links = [
    ['Dailymotion', `https://www.dailymotion.com/search/${q}/videos`],
    ['YouTube', `https://www.youtube.com/results?search_query=${q}+full+movie`],
    ['Google', `https://www.google.com/search?q=${q}+full+drama`],
    ['Bing Vidéos', `https://www.bing.com/videos/search?q=${q}+full+drama`],
    ['ReelShort', `https://www.google.com/search?q=site%3Areelshort.com+${q}`],
    ['DramaBox', `https://www.google.com/search?q=site%3Adramaboxdb.com+${q}`],
    ['MyDramaList', `https://mydramalist.com/search?q=${q}`],
    ['Hindi', `https://www.dailymotion.com/search/${encodeURIComponent(`${title} hindi`)}/videos`],
    ['VF', `https://www.dailymotion.com/search/${encodeURIComponent(`${title} vf`)}/videos`],
  ];
  $('#elsewhere').replaceChildren(...links.map(([name, href]) =>
    h('a', { class: 'chip', href, target: '_blank', rel: 'noopener noreferrer' }, `${name} ↗`)));
}

/* ---------- history (localStorage only, no account) ---------- */

function readHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, 12) : [];
  } catch {
    return [];
  }
}
function addHistory(title) {
  const list = [title, ...readHistory().filter((x) => x.toLowerCase() !== title.toLowerCase())].slice(0, 12);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* quota/private */ }
  renderHistory();
}
function renderHistory() {
  const list = readHistory();
  $('#historyBox').hidden = list.length === 0;
  $('#history').replaceChildren(...list.map((title) =>
    h('button', { class: 'chip', type: 'button', onclick: () => { $('#query').value = title; updateBadge(); searchInput(title); } }, title)));
}

/* ---------- live platform badge ---------- */

function updateBadge() {
  const value = $('#query').value.trim();
  const badge = $('#platformBadge');
  let kind = 'none';
  if (value) {
    try {
      kind = looksLikeUrl(value) ? detectPlatform(value.match(/https?:\/\/\S+/)?.[0] ?? `https://${value}`) : 'title';
    } catch {
      kind = 'none';
    }
  }
  badge.dataset.platform = kind;
  $('#platformName').textContent = kind === 'title' ? t('titleMode') : PLATFORM_LABEL[kind] ?? '';
}

/* ---------- address bar (shareable links) ---------- */

function updateAddress(params) {
  const url = new URL(location.href);
  url.search = new URLSearchParams(params).toString();
  history.replaceState(null, '', url);
}

/* ---------- wiring ---------- */

function renderExamples() {
  const box = $('#examples');
  box.replaceChildren(h('span', {}, t('tryIt')), ...EXAMPLES.map((ex) => h('button', {
    type: 'button',
    onclick: () => { $('#query').value = ex; updateBadge(); searchInput(ex); },
  }, ex.startsWith('http') ? t('exampleLink') : ex)));
}

function wire() {
  $('#finder').addEventListener('submit', (e) => {
    e.preventDefault();
    searchInput($('#query').value);
  });
  $('#query').addEventListener('input', updateBadge);
  $('#refine').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#exactTitle').value.trim();
    if (v) {
      $('#query').value = v;
      updateBadge();
      searchInput(v);
    }
  });
  $('#copyTitle').addEventListener('click', () => copy($('#exactTitle').value));

  $('#pasteBtn').addEventListener('click', pasteFromClipboard);
  $('#imageSearch').addEventListener('click', (e) => {
    const engine = e.target.closest('[data-engine]')?.dataset.engine;
    if (engine) searchByImage(engine);
  });

  const fileInput = $('#file');
  $('#drop').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    searchFile(fileInput.files[0]);
    fileInput.value = '';
  });

  // Drop anywhere on the page: full-screen overlay while dragging a file.
  const overlay = $('#dropOverlay');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  document.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; overlay.hidden = false; } });
  document.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; overlay.hidden = true; } });
  document.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    depth = 0;
    overlay.hidden = true;
    if (!hasFiles(e)) return;
    e.preventDefault();
    searchFile(e.dataTransfer.files[0]);
  });

  // Paste anywhere: an image (Ctrl+V on a screenshot) is analyzed directly; a link outside the field is searched.
  document.addEventListener('paste', (e) => {
    const file = [...(e.clipboardData?.files ?? [])].find((f) => /^(image|video)\//.test(f.type));
    if (file) {
      e.preventDefault();
      searchFile(file);
      return;
    }
    const text = e.clipboardData?.getData('text') ?? '';
    if (document.activeElement?.tagName !== 'INPUT' && looksLikeUrl(text)) {
      e.preventDefault();
      $('#query').value = text.trim();
      updateBadge();
      searchInput(text);
    }
  });

  // "/" focuses the search field, like on most search sites.
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !$('#player').open) {
      e.preventDefault();
      $('#query').focus();
    }
  });

  $('#closePlayer').addEventListener('click', closePlayer);
  $('#player').addEventListener('close', () => $('#playerFrame').replaceChildren());
  $('#player').addEventListener('click', (e) => { if (e.target === $('#player')) closePlayer(); });

  $('#clearHistory').addEventListener('click', () => {
    try { localStorage.removeItem(HISTORY_KEY); } catch { /* ignore */ }
    renderHistory();
  });

  $('#watchLang').addEventListener('change', (e) => {
    try {
      if (e.target.value) localStorage.setItem(WATCH_KEY, e.target.value);
      else localStorage.removeItem(WATCH_KEY);
    } catch { /* private mode */ }
    // Search the newly preferred language too if the current results don't cover it.
    const data = state.data;
    if (data?.results?.length && !data.results.some((r) => r.lang === getWatchLang() && !r.weak)) {
      data.alternatesDone = false;
      renderAltLangs();
      loadAlternates(data, () => state.data === data);
    } else if (data?.candidates?.length) {
      renderSpotlight();
    }
  });

  wireLangMenu();
}

/* ---------- image search (screenshots without text) ---------- */

// A frame showing only the actors has nothing for OCR to read. Reverse image search
// (Google Lens, Bing) often recognizes the drama from the scene itself. Browsers can't
// upload a local image to another site for us, so we copy it and the user pastes it there.
let lastImage = null;
let lastPng = null; // prepared in advance: the click must open the tab quickly
let thumbUrl = '';
const IMAGE_ENGINES = {
  lens: 'https://lens.google.com/',
  bing: 'https://www.bing.com/visualsearch',
};

function showImageSearch() {
  if (thumbUrl) URL.revokeObjectURL(thumbUrl);
  thumbUrl = URL.createObjectURL(lastImage);
  $('#imageSearchThumb').src = thumbUrl;
  $('#imageSearch').hidden = false;
  lastPng = toPng(lastImage).catch(() => null);
}

/** Clipboards only take PNG images: re-encode anything else through a canvas. */
async function toPng(blob) {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'));
}

async function searchByImage(engine) {
  let copied = false;
  const png = await lastPng;
  if (png && navigator.clipboard?.write && window.ClipboardItem) {
    // Capped: past a few seconds the browser would block the new tab (user activation expires).
    const write = navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => true, () => false);
    copied = await Promise.race([write, new Promise((r) => setTimeout(() => r(false), 1500))]);
  }
  window.open(IMAGE_ENGINES[engine], '_blank', 'noopener');
  toast(t(copied ? 'imgCopied' : 'imgCopyFail'), 6000);
}

/* ---------- paste button ---------- */

// On phones, reading the clipboard pops up a system permission dialog (and Android
// refuses to show it at all while a chat bubble or any overlay is on screen).
// So on touch devices we only read it when permission was already granted;
// otherwise we focus the field: the keyboard offers the copied link in one tap.
async function canReadClipboard() {
  if (!navigator.clipboard?.readText) return false;
  if (!matchMedia('(pointer: coarse)').matches) return true;
  try {
    return (await navigator.permissions.query({ name: 'clipboard-read' })).state === 'granted';
  } catch {
    return false;
  }
}

function pasteManually() {
  const input = $('#query');
  input.focus();
  input.select();
  toast(t('pasteHint'), 4500);
}

async function pasteFromClipboard() {
  if (!(await canReadClipboard())) return pasteManually();
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) return pasteManually();
    $('#query').value = text;
    updateBadge();
    searchInput(text);
  } catch {
    pasteManually(); // permission denied or dialog blocked
  }
}

/* ---------- language menu (flags) ---------- */

function setMenuOpen(open) {
  $('#langList').hidden = !open;
  $('#langToggle').setAttribute('aria-expanded', String(open));
  if (open) ($('#langList [aria-current="true"]') ?? $('#langList button'))?.focus();
}

function renderLangMenu() {
  const current = UI_LANGS.find((l) => l.code === getLang()) ?? UI_LANGS[0];
  $('#langCurrent').replaceChildren(flag(current.flag), h('span', { class: 'code' }, current.code.toUpperCase()));
  $('#langToggle').setAttribute('aria-label', `${current.name} – Language / Langue`);
  $('#langList').replaceChildren(...UI_LANGS.map((l) => h('li', {},
    h('button', {
      type: 'button', lang: l.code, 'aria-current': String(l.code === current.code),
      onclick: () => {
        setLang(l.code);
        refreshLang();
        setMenuOpen(false);
        $('#langToggle').focus();
      },
    }, flag(l.flag), h('span', { class: 'native' }, l.name), h('span', { class: 'code' }, l.code.toUpperCase()),
    h('span', { class: 'check', 'aria-hidden': 'true' }, l.code === current.code ? '✓' : '')),
  )));
}

function wireLangMenu() {
  $('#langToggle').addEventListener('click', () => setMenuOpen($('#langList').hidden));
  // Close on outside click / Escape; arrow keys move between languages.
  document.addEventListener('click', (e) => {
    if (!$('#langMenu').contains(e.target)) setMenuOpen(false);
  });
  $('#langMenu').addEventListener('keydown', (e) => {
    const items = [...$('#langList').querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      setMenuOpen(false);
      $('#langToggle').focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if ($('#langList').hidden) return setMenuOpen(true);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  });
}

function refreshLang() {
  applyI18n();
  renderLangMenu();
  $('#copyTitle').setAttribute('aria-label', t('copyTitle'));
  $('#copyTitle').title = t('copyTitle');
  renderWatchLang();
  renderExamples();
  updateBadge();
  if (state.data?.candidates?.length) {
    renderSpotlight();
    renderTabs();
    renderCards();
  }
}

function renderWatchLang() {
  let saved = '';
  try { saved = localStorage.getItem(WATCH_KEY) ?? ''; } catch { /* private mode */ }
  $('#watchLang').replaceChildren(
    h('option', { value: '' }, t('watchAuto')),
    ...WATCH_LANGS.map((l) => h('option', { value: l }, t(`langs.${l}`))),
  );
  $('#watchLang').value = WATCH_LANGS.includes(saved) ? saved : '';
  $('#watchLang').closest('label').title = t('watchPref');
}

/** Handles ?url=, ?q= (shareable links) and the PWA share target (?text=&title=&url=). */
function startFromAddress() {
  const p = new URLSearchParams(location.search);
  const shared = [p.get('url'), p.get('text'), p.get('title')].filter(Boolean).join(' ');
  const link = shared.match(/https?:\/\/\S+/)?.[0];
  const input = link || p.get('q') || shared;
  if (input) {
    $('#query').value = input;
    updateBadge();
    searchInput(input);
  }
}

initLang();
refreshLang();
wire();
renderHistory();
startFromAddress();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
