/**
 * The approved illustrations, transcribed from `docs/design/eppic-approved-motion.html`.
 *
 * That file is the standard, not a mood board (Lukas, 6 December 2026). Every
 * path, radius and co-ordinate below is the one in it; the only change is that
 * the hard-coded hexes became the theme's custom properties, so the palette
 * still lives in exactly one place — which is `theme.ts`'s own first rule, and
 * which keeps the two from drifting apart the first time a shade changes.
 *
 * Four marks, one per page the reference covers:
 *
 *   `PAWN_MARK`       landing      a chess pawn inside a breathing ring
 *   `PHONE_SCAN`      assessment   a handset under a sweeping scan line
 *   `SHOP_CARDS`      shop         two product cards, one picked out in gold
 *   `COLLECTION_VAN`  collection   a van arriving on a ground line
 *
 * Nothing here is an emoji, an icon font or a stock graphic. The page loads no
 * images at all: these are inline SVG, so they cost one round trip of nothing,
 * recolour with the theme and stay sharp on any screen.
 */

import { escapeHtml } from '../html.ts';

/**
 * The brand mark: a pawn. The ring around it is a sibling element rather than
 * part of the drawing, because it pulses on its own timing while the pawn
 * itself only enters once.
 */
/*
 * The markup is served as written, so whitespace between elements is bytes
 * on a slow connection and nothing else — there is no rendering difference
 * between the lines below and the same elements on one line. Every path,
 * radius and co-ordinate is unchanged; only the line breaks went.
 */
export const PAWN_MARK = `<div class="ring"></div><svg class="hero" width="80" height="90" viewBox="0 0 80 90" role="img" aria-label="The Eppic pawn"><circle cx="40" cy="20" r="13" fill="var(--accent-gold)"/><path d="M30 36H50L48 47Q49 60 62 72H18Q31 60 32 47Z" fill="var(--accent-gold)"/><rect x="14" y="74" width="52" height="9" rx="3" fill="var(--accent-gold)"/></svg>`;

/** A handset with the scan line passing over it, for the assessment. */
export const PHONE_SCAN = `<svg width="70" height="100" viewBox="0 0 70 100" role="img" aria-label="An item being assessed"><rect x="12" y="3" width="46" height="94" rx="8" fill="var(--illus-body)" stroke="var(--accent-gold)" stroke-width="2"/><rect x="17" y="12" width="36" height="72" rx="3" fill="var(--illus-screen)"/><circle cx="35" cy="90" r="3" fill="var(--accent-gold)"/></svg><div class="scan"></div>`;

/** Two listings, the nearer one picked out in gold. */
export const SHOP_CARDS = `<svg class="cardmove" width="140" height="100" viewBox="0 0 140 100" role="img" aria-label="Items for sale"><rect x="5" y="12" width="60" height="80" rx="8" fill="var(--illus-body)" stroke="var(--illus-edge)"/><rect x="75" y="5" width="60" height="80" rx="8" fill="var(--illus-body)" stroke="var(--accent-gold)"/><rect x="19" y="24" width="32" height="35" rx="4" fill="var(--illus-edge)"/><rect x="88" y="18" width="32" height="30" rx="3" fill="var(--illus-edge)"/><path d="M17 70H52M87 61H122" stroke="var(--accent-gold)" stroke-width="4"/></svg>`;

/** The collection van, arriving. */
export const COLLECTION_VAN = `<svg class="parcel" width="130" height="90" viewBox="0 0 130 90" role="img" aria-label="A vehicle collecting an item"><rect x="12" y="20" width="68" height="46" rx="5" fill="var(--accent-gold)"/><path d="M80 36H105L120 52V66H80Z" fill="var(--accent-gold-deep)"/><path d="M87 40H102L111 51H87Z" fill="var(--illus-body)"/><circle cx="34" cy="69" r="10" fill="var(--illus-tyre)" stroke="var(--illus-rim)" stroke-width="3"/><circle cx="102" cy="69" r="10" fill="var(--illus-tyre)" stroke="var(--illus-rim)" stroke-width="3"/><path d="M0 82H130" stroke="var(--illus-edge)"/></svg>`;

/**
 * The page header the reference draws: the glowing stage, the illustration,
 * the line and the line under it.
 *
 * The heading is an `<h1>` here where the reference used a styled `<div>` —
 * same size and weight, but a page needs a real heading for a screen reader
 * and for search. The illustration is marked `aria-hidden` when it carries no
 * meaning the words do not already give.
 */
/**
 * `compact` is for the value-check form: on a phone the full stage pushed the
 * form's first field to the bottom of the first screen, so there it is
 * shorter. Same art, same words, same desktop size.
 */
export function heroStage(art: string, title: string, sub: string, compact = false): string {
  return `<div class="stage${compact ? ' stage-compact' : ''}"><div class="art">${art}</div><h1 class="stage-title">${escapeHtml(title)}</h1><p class="stage-sub">${escapeHtml(sub)}</p></div>`;
}

/**
 * Category marks, in the same hand as the four above.
 *
 * These replaced emoji. An emoji is drawn by whoever made the phone — the car
 * is blue on an iPhone and red on a Pixel, the console is a controller nobody
 * sells any more, and none of them are the shop's gold. Five small line
 * drawings cost nothing and are the same picture for everybody.
 */
const CATEGORY_ART: Record<string, string> = {
  cars: `<path d="M4 22v-4l3-1 3-5h16l3 5 3 1v4"/><path d="M4 22h4M14 22h8M28 22h4"/><circle cx="11" cy="22" r="3"/><circle cx="25" cy="22" r="3"/><path d="M10 16h16"/>`,
  phones: `<rect x="11" y="3" width="14" height="30" rx="3"/><path d="M15 7h6M18 29h.01"/>`,
  laptops: `<rect x="7" y="8" width="22" height="15" rx="2"/><path d="M4 27h28l-2-4H6z"/>`,
  tvs: `<rect x="4" y="7" width="28" height="18" rx="2"/><path d="M13 30h10M18 25v5"/>`,
  consoles: `<path d="M12 12h12a8 8 0 0 1 8 8 4 4 0 0 1-7 2.6L23 21H13l-2 1.6A4 4 0 0 1 4 20a8 8 0 0 1 8-8Z"/><path d="M10 17v4M8 19h4M24 18h.01M27 21h.01"/>`,
};

/** Anything outside the five: a plain box. */
const CATEGORY_FALLBACK = `<path d="M5 12l13-6 13 6v13l-13 6-13-6z"/><path d="M5 12l13 6 13-6M18 18v13"/>`;

export function iconFor(slug: string): string {
  const art = CATEGORY_ART[slug] ?? CATEGORY_FALLBACK;
  return `<svg class="category-icon" width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${art}</svg>`;
}
