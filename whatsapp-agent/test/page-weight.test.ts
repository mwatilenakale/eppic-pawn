/**
 * T-perf: the public pages stay light, and lighter than they were.
 *
 * Before (measured 13 December 2026, local server, `landingPage(rules, 'https://www.eppicpawnshop.com')`):
 * homepage 29,046 bytes of which the inline stylesheet was 21,703 (75%) and
 * 4,854 bytes of that was CSS comments no browser needs. `page()` now serves
 * the same stylesheet without its comments and formatting whitespace:
 * 15,311 bytes, homepage 22,315 bytes. This test pins the saving so the
 * comments cannot creep back onto the wire, and pins the exact strings the
 * approved-motion tests look for, which the minified sheet must keep.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRules } from '../src/playbook/index.ts';
import { THEME } from '../src/web/theme.ts';
import {
  landingPage,
  chooseCategoryPage,
  visitPage,
  shopPage,
  collectionPage,
} from '../src/web/pages.ts';
import { PAWN_MARK, PHONE_SCAN, SHOP_CARDS, COLLECTION_VAN, iconFor } from '../src/web/illustrations.ts';

const rules = loadRules();
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const styleOf = (html: string) => html.match(/<style>([\s\S]*?)<\/style>/)![1]!;

const needles = [
  '--accent-gold: #f5aa24',
  'animation: emerge 1.2s ease both',
  'animation: pulse 3s infinite',
  'animation: scan 2.5s ease-in-out infinite',
  'animation: float 3s ease-in-out infinite',
  'animation: arrive 2.8s ease-in-out infinite',
  '@keyframes emerge ',
  '@keyframes pulse ',
  '@keyframes scan ',
  '@keyframes arrive ',
  '@keyframes float ',
  'font-variant-numeric: tabular-nums',
  '@media (prefers-reduced-motion: reduce)',
  'animation-iteration-count: 1 !important',
  '.scan {',
];

test('the served stylesheet carries no CSS comments and is well under the raw theme', () => {
  const served = styleOf(landingPage(rules, 'https://www.eppicpawnshop.com'));
  assert.doesNotMatch(served, /\/\*/, 'comments are for readers of theme.ts, not for phones');
  assert.ok(bytes(served) < bytes(THEME) * 0.75, `served ${bytes(served)} vs raw ${bytes(THEME)}`);
  assert.ok(bytes(served) <= 16_000, `served stylesheet grew to ${bytes(served)} bytes`);
});

test('every public page keeps the pinned approved-motion strings', () => {
  for (const html of [
    landingPage(rules, 'https://www.eppicpawnshop.com'),
    visitPage(rules, false),
    shopPage([], rules.playbook.whatsapp),
    collectionPage(rules),
    chooseCategoryPage(rules),
  ]) {
    for (const needle of needles) assert.ok(html.includes(needle), `missing: ${needle}`);
    assert.match(html, /\.scan \{[^}]*top: 55px/s, 'reduced-motion resting place intact');
  }
});

test('the homepage is under the pre-change weight by a wide margin', () => {
  const html = landingPage(rules, 'https://www.eppicpawnshop.com');
  // 29,046 bytes before the change; the stylesheet alone accounted for the gap.
  assert.ok(bytes(html) < 24_000, `homepage is ${bytes(html)} bytes`);
});

test('no words, links or pictures were traded for the saving', () => {
  const html = landingPage(rules, 'https://www.eppicpawnshop.com');
  for (const category of rules.categories) {
    assert.ok(html.includes(`/value?category=${category.slug}`), `${category.slug} card link gone`);
  }
  for (const href of ['/', '/application/login', '/visit', '/shop', '/value', '/collection', '/privacy', '/terms', '/data-deletion']) {
    assert.ok(html.includes(`href="${href}"`), `link to ${href} gone`);
  }
  assert.ok(html.includes('<h1 class="stage-title">What is your item worth?</h1>'));
  assert.match(html, /class="ring"/);
  assert.equal((html.match(/<svg /g) ?? []).length, 1 + rules.categories.length, 'pawn + one icon per category');
});

test('illustrations serve no whitespace between elements', () => {
  for (const art of [PAWN_MARK, PHONE_SCAN, SHOP_CARDS, COLLECTION_VAN]) {
    assert.doesNotMatch(art, />\s+</, 'line breaks between SVG elements are dead bytes');
  }
  assert.match(PAWN_MARK, /class="hero"/);
  assert.match(PHONE_SCAN, /class="scan"/);
  assert.match(SHOP_CARDS, /class="cardmove"/);
  assert.match(COLLECTION_VAN, /class="parcel"/);
  for (const category of rules.categories) {
    assert.doesNotMatch(iconFor(category.slug), />\s+</);
    assert.match(iconFor(category.slug), /class="category-icon"/);
  }
});
