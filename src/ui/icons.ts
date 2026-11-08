// Sada ikon jako SVG <symbol>; vkládá se jednou do dokumentu a používá přes <use href="#i-…">.

import type { AbilityType, SectorType } from '../engine/types';

const S = (id: string, body: string) =>
  `<symbol id="i-${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</symbol>`;

const SPRITE = [
  // Schopnosti karet
  S('draft', '<path d="M3 12h11"/><path d="M10 7l5 5-5 5"/><path d="M19 5v14"/>'),
  S('slipBoost', '<path d="M4 6l6 6-6 6"/><path d="M11 6l6 6-6 6"/><path d="M20 9v6"/>'),
  S('doubleSlip', '<path d="M2 6l5 6-5 6"/><path d="M9 6l5 6-5 6"/><path d="M16 6l5 6-5 6"/>'),
  S('coolHand', '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>'),
  S('coolDiscard', '<path d="M10 4v12M4.8 7l10.4 6M4.8 13l10.4-6"/><path d="M14 20a6 6 0 0 0 6-6"/><path d="M20 18v-4h-4" transform="translate(0 0)"/>'),
  S('reduceStress', '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/><path d="M3 21L21 3" stroke-width="2.6"/>'),
  S('scrap', '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>'),
  S('limitUp', '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v3M12 20v3"/>'),
  S('accelerate', '<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l5-6"/><path d="M7 14h.01M9 10h.01M12 9h.01"/>'),
  S('salvage', '<path d="M4 12a8 8 0 0 1 14-5l2 2"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5l-2-2"/><path d="M4 20v-5h5"/>'),
  S('weather', '<path d="M7 18a4 4 0 0 1 0-8 6 6 0 0 1 11.5 1.5A3.5 3.5 0 0 1 18 18z"/>'),
  S('sponsor', '<path d="M12 2l3 6 6 .9-4.5 4.3 1 6.3L12 16.5 6.5 19.5l1-6.3L3 8.9 9 8z" fill="currentColor" stroke="none"/>'),
  // Karty a zdroje
  S('heat', '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-7 0 2 1 3 2 3 0-3 0-5 1-8z" fill="currentColor" stroke="none"/>'),
  S('plus', '<path d="M12 5v14M5 12h14" stroke-width="3"/>'),
  S('stress', '<path d="M13 2L5 13h6l-1 9 8-11h-6z" fill="currentColor" stroke="none"/>'),
  S('deck', '<rect x="6" y="3" width="12" height="16" rx="2"/><path d="M4 7v12a2 2 0 0 0 2 2h10"/>'),
  S('discard', '<rect x="5" y="5" width="12" height="16" rx="2" transform="rotate(-12 11 13)"/><path d="M15 3h3a2 2 0 0 1 2 2v12"/>'),
  S('gear', '<circle cx="6" cy="5" r="1.6"/><circle cx="12" cy="5" r="1.6"/><circle cx="18" cy="5" r="1.6"/><circle cx="6" cy="19" r="1.6"/><circle cx="12" cy="19" r="1.6"/><path d="M6 7v10M12 7v10M18 7v5H6"/>'),
  S('flag', '<path d="M5 21V4"/><path d="M5 4h13l-3 4 3 4H5"/>'),
  S('target', '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
  S('fit', '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  S('menu', '<path d="M4 6h16M4 12h16M4 18h16"/>'),
  S('log', '<path d="M5 4h14v16H5z"/><path d="M9 9h6M9 13h6M9 17h3"/>'),
  S('close', '<path d="M6 6l12 12M18 6L6 18"/>'),
  S('info', '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
  S('boost', '<path d="M6 12l6-6 6 6"/><path d="M6 19l6-6 6 6"/>'),
  S('adrenaline', '<path d="M2 12h4l2-6 4 12 2-6h8"/>'),
  S('play', '<path d="M7 4l12 8-12 8z" fill="currentColor"/>'),
  S('ff', '<path d="M3 5l8 7-8 7zM12 5l8 7-8 7z" fill="currentColor" stroke="none"/>'),
  // Speciality úseků
  S('wind', '<path d="M3 8h11a3 3 0 1 0-3-3"/><path d="M3 12h16a3 3 0 1 1-3 3"/><path d="M3 16h7"/>'),
  S('fog', '<path d="M3 8h18M5 12h14M3 16h18M7 20h10"/>'),
  S('gravel', '<circle cx="6" cy="7" r="1.6" fill="currentColor"/><circle cx="13" cy="5" r="1.2" fill="currentColor"/><circle cx="18" cy="9" r="1.8" fill="currentColor"/><circle cx="9" cy="13" r="1.4" fill="currentColor"/><circle cx="16" cy="15" r="1.3" fill="currentColor"/><circle cx="6" cy="18" r="1.7" fill="currentColor"/><circle cx="12" cy="19" r="1.1" fill="currentColor"/>'),
  S('tunnel', '<path d="M3 21V12a9 9 0 0 1 18 0v9"/><path d="M8 21v-8a4 4 0 0 1 8 0v8"/>'),
  S('cool', '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/>'),
  S('turbo', '<path d="M13 2L4 14h7l-1 8 9-12h-7z" fill="currentColor" stroke="none"/>'),
  S('wet', '<path d="M12 3c3 5 6 8 6 11a6 6 0 0 1-12 0c0-3 3-6 6-11z"/>'),
  S('fresh', '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>'),
].join('');

export function installIcons() {
  if (document.getElementById('icon-sprite')) return;
  const holder = document.createElement('div');
  holder.innerHTML = `<svg id="icon-sprite" xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true">${SPRITE}</svg>`;
  document.body.prepend(holder.firstElementChild!);
}

export function icon(id: AbilityType | SectorType | string, cls = 'ic'): string {
  return `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
}
