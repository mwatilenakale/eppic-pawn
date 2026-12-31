/**
 * What a search engine may read, and where the shop says it lives.
 *
 * Three small things, all built from facts the project already publishes:
 * `GET /robots.txt`, `GET /sitemap.xml`, and the schema.org `PawnShop`
 * structured data that the landing page carries in its head. A page that
 * belongs to one customer is kept out of search results twice over: it is
 * absent from both files above, and its responses carry
 * `X-Robots-Tag: noindex` (see `noindexHeaders`).
 *
 * Nothing here is a business rule a page does not already state. The name is
 * `BUSINESS` in `contract/document.ts`, the legal name, trading name and
 * town. The street address, the opening hours and the shop's WhatsApp number
 * are read from `docs/playbook.md` through the loader, exactly as
 * `web/pages.ts` reads them for the office-details block. Change them there
 * and every one of these answers changes with them.
 *
 * The owner's private number is never in here. It is not a parameter, so it
 * cannot be passed in by accident either: the only telephone number this
 * module will ever emit is `rules.playbook.whatsapp`, the shop's own number
 * printed on the flyer and the contract (playbook header).
 *
 * No coordinates, no ratings, no reviews, no prices, no licence claim. None
 * of those facts are in the project's files, so none of them are invented.
 * The playbook records that pawnbrokers do not need a microlending licence
 * (section 1); schema.org has no honest field for that sentence and a wrong
 * guess is worse than an omitted one, so it is not stated here.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { BUSINESS } from '../contract/document.ts';
import { escapeHtml } from '../html.ts';
import type { Rules } from '../playbook/index.ts';

/**
 * The pages a stranger may find, in the order a visitor meets them.
 *
 * Every path here is answered for a logged-out visitor in `server.ts` or in
 * the checker's own module: the landing page and the value check, the office
 * and collection pages, the shop window, and the three legal pages Meta
 * requires to be public.
 *
 * Anything addressed to one person is deliberately absent and also kept out
 * by `robots.txt` below: staff links (`/staff/…`), a customer's own
 * application (`/application/…`), one person's value-check result
 * (`/value/<id>` and its `/accept`, `/go/…`, `/phone` steps), a signing link
 * (`/c/<token>`), the diagnostics page, the old `/apply` estimate form (it
 * redirects to `/value`), and both webhook addresses. Listing a private
 * address in a sitemap would hand it to every crawler that reads the file,
 * so the exclusion is in the list, not left to taste.
 */
export const PUBLIC_PAGES: readonly string[] = [
  '/',
  '/value',
  '/visit',
  '/questions',
  '/shop',
  '/collection',
  '/privacy',
  '/terms',
  '/data-deletion',
];

/**
 * Paths no crawler needs, one per line, longest reach first.
 *
 * The tokenised prefixes come first so the written order also reads as the
 * obvious attack routes: staff, applications, signing links, diagnostics.
 * `/value/` keeps the check itself (`/value`) crawlable while keeping one
 * customer's result and its steps out. `/apply`, `/continue` and `/health`
 * are not pages at all — a form endpoint, a successor to it, and a probe —
 * so they are named rather than left to be fetched as if they were content.
 */
const DISALLOWS: readonly string[] = [
  '/staff/',
  '/application/',
  '/diagnostics/',
  '/c/',
  '/value/',
  '/webhook',
  '/webhooks/',
  '/apply',
  '/continue',
  '/health',
];

/** The site's own origin, the way `web/origin.ts` reads the configured URL. */
function originOf(publicBaseUrl: string): string {
  return new URL(publicBaseUrl).origin;
}

/** A name and address safe to write into XML text or an XML attribute. */
function xmlText(value: string): string {
  return escapeHtml(value);
}

/**
 * `robots.txt` for `User-agent: *`: the public pages may be read, everything
 * addressed to staff or to one customer may not, and the sitemap is named so
 * a crawler that reads only this file still finds it.
 *
 * There is no `Allow:` list to write: `Allow: /` is the robots default once
 * the disallows above are read, and naming the public pages again would
 * restate the sitemap, which is the list that has to stay true.
 */
export function robotsTxt(publicBaseUrl: string): string {
  const sitemap = `${originOf(publicBaseUrl)}/sitemap.xml`;
  const lines = [
    'User-agent: *',
    'Allow: /',
    ...DISALLOWS.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${sitemap}`,
    '',
  ];
  return lines.join('\n');
}

/**
 * `sitemap.xml`: the public pages only, on this deployment's own origin.
 *
 * Built from `config.publicBaseUrl` exactly as the rest of the site builds
 * its links (`new URL(publicBaseUrl).origin`, applications.ts), so a
 * deployment behind `www.eppicpawnshop.com` names that host and one behind
 * the render.com name names that one. No `lastmod`: the project keeps no
 * per-page change date, and stamping today on every crawl would be a claim.
 */
export function sitemapXml(publicBaseUrl: string): string {
  const origin = originOf(publicBaseUrl);
  const urls = PUBLIC_PAGES
    .map((path) => `  <url><loc>${xmlText(`${origin}${path}`)}</loc></url>`)
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * The opening hours as schema.org day-of-week specifications, read from the
 * playbook header: one entry per day the shop is open, `undefined` days
 * omitted, which is also how Sunday and public holidays stay out — the
 * playbook's closed days are simply not listed as open.
 *
 * Weekday 0 is Sunday in the loader's array; schema.org names days by name,
 * so the name is taken from the same index the pages use.
 */
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

function openingHours(rules: Rules): { '@type': 'OpeningHoursSpecification'; dayOfWeek: string; opens: string; closes: string }[] {
  return rules.playbook.shop.hours.flatMap((hours, day) =>
    hours === null
      ? []
      : [{
          '@type': 'OpeningHoursSpecification' as const,
          dayOfWeek: DAY_NAMES[day]!,
          opens: hours.open,
          closes: hours.close,
        }],
  );
}

/**
 * `X-Robots-Tag: noindex`, for every response that belongs to one customer.
 *
 * `robots.txt` and the sitemap keep crawlers away from these addresses, but
 * neither stops a search engine that was handed the link some other way —
 * a shared URL, a bookmarked result page — from indexing it under the
 * customer's own words. The header is the answer that travels with the
 * response itself, so the existing response helpers add it there:
 * the value checker's result page and its steps, the application pages,
 * `/continue`, and the signing pages. Public pages never carry it: a
 * `noindex` the shop did not mean would hide the shop.
 */
export function noindexHeaders(): { 'x-robots-tag': string } {
  return { 'x-robots-tag': 'noindex' };
}

/**
 * The shop's street address as schema.org wants it: house number and street,
 * the suburb the playbook names, then the town and country.
 *
 * The playbook writes "11 Delius Street, Windhoek West, Windhoek." — street,
 * suburb, town. Splitting on the last comma keeps that reading without
 * hard-coding the street or the suburb here: if the shop moves, the
 * playbook line is the only edit.
 */
function postalAddress(rules: Rules): {
  '@type': 'PostalAddress';
  streetAddress: string;
  addressLocality: string;
  addressCountry: string;
} {
  const parts = rules.playbook.shop.address.split(',').map((part) => part.trim()).filter(Boolean);
  const locality = parts.at(-1) ?? BUSINESS.place.split(',')[0]!;
  const street = parts.length > 1 ? parts.slice(0, -1).join(', ') : parts[0]!;
  return {
    '@type': 'PostalAddress',
    streetAddress: street,
    addressLocality: locality,
    addressCountry: 'NA',
  };
}

/**
 * The shop's telephone number in the international form schema.org expects
 * (`+264…`), from the same playbook number the pages print.
 *
 * `081-813-1462` is the shop's own number (playbook header); normalising it
 * here is formatting, not a new fact. A number written with its country code
 * already on it — `+264 81 …` or `26481…` — is left as digits.
 */
function telephone(rules: Rules): string {
  const raw = rules.playbook.whatsapp.replace(/[^\d+]/g, '');
  if (raw.startsWith('+')) return raw;
  if (raw.startsWith('264') && raw.length >= 11) return `+${raw}`;
  if (raw.startsWith('0')) return `+264${raw.slice(1)}`;
  return `+264${raw}`;
}

/**
 * Structured data for a local business: schema.org `PawnShop`, built only
 * from facts this project already publishes.
 *
 * Sources, so a reviewer never has to guess where a field came from:
 *
 * - `name` — `BUSINESS.tradingAs` in `contract/document.ts` ("Eppic Pawn
 *   Shop"), the name on every page and the flyer. The legal name
 *   (`BUSINESS.name`) is carried as `legalName`.
 * - `address` — the playbook header's address line, via the loader.
 * - `openingHoursSpecification` — the playbook header's hours table, via
 *   the loader; closed days are omitted.
 * - `telephone` — the shop's WhatsApp number, normalised (above).
 * - `url` — this deployment's own origin, as the sitemap builds it.
 *
 * Deliberately absent, because the project's files do not state them:
 * coordinates, ratings, reviews, prices, a licence, social profiles and a
 * founder. In particular the owner's name and private number never appear —
 * customers are told "our team", never a name (playbook header).
 *
 * **Where this goes:** as a `<script type="application/ld+json">` block in
 * the `<head>` of the landing page only (`landingPage` in `web/pages.ts`) —
 * the page a Windhoek searcher lands on. `page()` there takes it as a
 * parameter, so no other page can carry it by accident.
 *
 * Printed without spaces, because the landing page has a 30.0 KB budget
 * (`npm run page-budget`) and no reader of this block needs the indent.
 *
 * Every `<` in the JSON is written as the six characters `\u003c`. The
 * facts above come from the playbook, and a `<` in one would otherwise
 * meet the `</script>` the block ends with: the browser would close the
 * script early and print the rest as content. The JSON still parses
 * back to the same words, because `\u003c` is the escape `JSON.parse`
 * itself reads.
 */
export function pawnShopJsonLd(rules: Rules, publicBaseUrl: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'PawnShop',
    name: BUSINESS.tradingAs,
    legalName: BUSINESS.name,
    url: originOf(publicBaseUrl),
    telephone: telephone(rules),
    address: postalAddress(rules),
    openingHoursSpecification: openingHours(rules),
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/** Writes a plain document with the cache headers a crawler-friendly file wants. */
function sendDocument(response: ServerResponse, contentType: string, body: string): void {
  response.writeHead(200, {
    'content-type': contentType,
    'cache-control': 'public, max-age=3600',
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

/**
 * The browser-tab icon: the landing page's pawn in the brand gold. A file of
 * its own rather than inline on every page, so a phone fetches it once and
 * keeps it, and no page grows by it. Raw hex because an icon cannot read the
 * theme's custom properties.
 */
export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 90" fill="#f5aa24"><circle cx="40" cy="20" r="13"/><path d="M30 36h20l-2 11q1 13 14 25H18q13-12 14-25z"/><rect x="14" y="74" width="52" height="9" rx="3"/></svg>`;

/**
 * Answers `GET /robots.txt`, `GET /sitemap.xml` and `GET /favicon.svg`, or returns false when
 * the path is neither. Mounted in `server.ts` right after `/health`, ahead
 * of every page and webhook route, so neither address can be shadowed by a
 * later handler.
 *
 * A non-GET request to either address is not answered here, so it falls
 * through to the site's own 404 rather than being served a document.
 */
export function searchEnginesRequest(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  publicBaseUrl: string,
): boolean {
  if (request.method !== 'GET') return false;
  if (url.pathname === '/robots.txt') {
    sendDocument(response, 'text/plain; charset=utf-8', robotsTxt(publicBaseUrl));
    return true;
  }
  if (url.pathname === '/sitemap.xml') {
    sendDocument(response, 'application/xml; charset=utf-8', sitemapXml(publicBaseUrl));
    return true;
  }
  if (url.pathname === '/favicon.svg') {
    response.writeHead(200, {
      'content-type': 'image/svg+xml',
      'cache-control': 'public, max-age=604800',
      'x-content-type-options': 'nosniff',
      // Opened on its own, the picture may run nothing and load nothing.
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    });
    response.end(FAVICON_SVG);
    return true;
  }
  return false;
}
