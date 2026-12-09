// Round flag icons as inline SVG. Emoji flags (🇫🇷) render as plain letters on Windows,
// so we draw them. Constant markup only: no external data ever reaches innerHTML here.
const SVG = {
  fr: '<rect width="60" height="60" fill="#fff"/><rect width="20" height="60" fill="#002654"/><rect x="40" width="20" height="60" fill="#CE1126"/>',
  gb: '<rect width="60" height="60" fill="#012169"/><path d="M0 0L60 60M60 0L0 60" stroke="#fff" stroke-width="12"/><path d="M0 0L60 60M60 0L0 60" stroke="#C8102E" stroke-width="4"/><path d="M30 0v60M0 30h60" stroke="#fff" stroke-width="20"/><path d="M30 0v60M0 30h60" stroke="#C8102E" stroke-width="12"/>',
  es: '<rect width="60" height="60" fill="#AA151B"/><rect y="15" width="60" height="30" fill="#F1BF00"/>',
  in: '<rect width="60" height="60" fill="#fff"/><rect width="60" height="20" fill="#FF9933"/><rect y="40" width="60" height="20" fill="#138808"/><circle cx="30" cy="30" r="7" fill="none" stroke="#000080" stroke-width="1.6"/><circle cx="30" cy="30" r="1.8" fill="#000080"/><path d="M30 23v14M23 30h14M25 25l10 10M35 25L25 35" stroke="#000080" stroke-width=".8"/>',
};

/** <span class="flag"> with a round SVG flag. */
export function flag(region) {
  const span = document.createElement('span');
  span.className = 'flag';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 60 60" xmlns="http://www.w3.org/2000/svg">${SVG[region] ?? ''}</svg>`;
  return span;
}
