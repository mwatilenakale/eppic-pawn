/**
 * What a search engine may read, and what it must never be handed.
 *
 * The shop wants to be found in Windhoek, so the public pages have to be
 * crawlable and listed. The same server also holds staff links a customer
 * could guess at, a person's own application, one person's value-check
 * result, a signing link, and the webhook Meta posts to. A sitemap that
 * named any of those would publish them; a robots file that allowed them
 * would invite the crawl. These tests keep the two lists apart, and keep
 * the facts in the structured data to the ones the playbook already prints
 * — with the owner's private number nowhere in any of it.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { buildServer } from '../src/server.ts';
import { BUSINESS } from '../src/contract/document.ts';
import {
  PUBLIC_PAGES,
  pawnShopJsonLd,
  robotsTxt,
  searchEnginesRequest,
  sitemapXml,
} from '../src/web/search-engines.ts';

const rules = loadRules();

const ORIGIN = 'https://www.eppicpawnshop.com';

const config = {
  port: 0,
  whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
  // The owner's private number, shaped like the playbook's own placeholder
  // for it. It must appear in none of the three outputs below.
  ownerPhone: '+264810000001',
  ownerName: 'Lukas',
  publicBaseUrl: ORIGIN,
  dbPath: ':memory:',
  mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-search-')),
  mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  anthropicApiKey: null,
  openaiApiKey: null,
  valuatorProvider: null,
};

let store: Store;
let base: string;
let built: ReturnType<typeof buildServer>;

before(async () => {
  store = new Store(':memory:', { mediaDirectory: config.mediaDirectory, mediaKey: config.mediaKey });
  built = buildServer(config, { transport: new MemoryTransport(), store, valuator: null });
  await new Promise<void>((resolve) => built.server.listen(0, resolve));
  const { port } = built.server.address() as { port: number };
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  built.server.close();
  store.close();
});

const get = async (path: string) => {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, headers: response.headers, body: await response.text() };
};

/** Addresses that belong to staff, to one customer, or to no page at all. */
const PRIVATE_PATHS = [
  '/staff/',
  '/staff/aaaaaaaaaaaaaaaaaaaa',
  '/staff/aaaaaaaaaaaaaaaaaaaa/applications',
  '/application/',
  '/application/login',
  '/application/12345678-1234-1234-1234-123456789abc',
  '/diagnostics/',
  '/c/',
  '/c/some-signing-token',
  '/value/abcdef123456',
  '/value/abcdef123456/accept',
  '/value/abcdef123456/go/pawn',
  '/value/abcdef123456/phone',
  '/webhook',
  '/webhooks/twilio',
  '/apply',
  '/continue',
  '/health',
] as const;

const PRIVATE_FRAGMENTS = [
  '/staff/',
  '/application/',
  '/diagnostics/',
  '/c/',
  '/value/',
  '/webhook',
  '/apply',
  '/continue',
  '/health',
] as const;

const jsonLd = (): Record<string, unknown> => {
  const block = pawnShopJsonLd(rules, ORIGIN);
  const json = /^<script type="application\/ld\+json">([\s\S]*)<\/script>$/.exec(block)?.[1];
  assert.ok(json, 'the block is a single ld+json script');
  return JSON.parse(json!) as Record<string, unknown>;
};

describe('robots.txt', () => {
  test('the public pages may be read, and each private address is named', async () => {
    const { status, headers, body } = await get('/robots.txt');
    assert.equal(status, 200);
    assert.match(headers.get('content-type') ?? '', /text\/plain/);
    assert.match(body, /^User-agent: \*$/m);
    assert.match(body, /^Allow: \/$/m, 'the public pages are allowed');

    for (const path of PRIVATE_PATHS) {
      assert.ok(body.includes(`Disallow: ${path}`) || body.includes(`Disallow: ${prefixOf(path)}`),
        `${path} should be kept out`);
    }
    for (const prefix of PRIVATE_FRAGMENTS) {
      assert.ok(body.includes(`Disallow: ${prefix}`), `${prefix} is named`);
    }
  });

  test('it names the sitemap on this deployment\'s own origin', async () => {
    const { body } = await get('/robots.txt');
    assert.ok(body.includes(`Sitemap: ${ORIGIN}/sitemap.xml`));
    assert.equal(robotsTxt(ORIGIN), body, 'the served file is the module\'s text');
  });

  test('POST is not answered with a document', async () => {
    const response = await fetch(`${base}/robots.txt`, { method: 'POST' });
    assert.equal(response.status, 404);
  });

  test('the owner\'s private number is not in it', async () => {
    const { body } = await get('/robots.txt');
    assert.doesNotMatch(body, /081-?000-?0001|\+264810000001|811111111|810000001/);
  });
});

/** The robots prefix that covers a private path: the first path segment. */
function prefixOf(path: string): string {
  return `${path.split('/').slice(0, 2).join('/')}/`;
}

describe('sitemap.xml', () => {
  test('lists exactly the public pages, on the configured origin', async () => {
    const { status, headers, body } = await get('/sitemap.xml');
    assert.equal(status, 200);
    assert.match(headers.get('content-type') ?? '', /xml/);
    assert.match(body, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
    assert.match(body, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);

    const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]!);
    assert.deepEqual(locs, PUBLIC_PAGES.map((path) => `${ORIGIN}${path}`));
    assert.equal(sitemapXml(ORIGIN), body, 'the served file is the module\'s text');
  });

  test('no private address is listed, under any spelling', async () => {
    const { body } = await get('/sitemap.xml');
    for (const path of PRIVATE_PATHS) {
      assert.ok(!body.includes(path), `${path} must not be in the sitemap`);
    }
    for (const fragment of PRIVATE_FRAGMENTS) {
      assert.ok(!body.includes(fragment), `${fragment} must not be in the sitemap`);
    }
    assert.doesNotMatch(body, /[0-9a-f]{12}/, 'no value-check id');
  });

  test('a trailing slash on the configured origin does not double one up', () => {
    const xml = sitemapXml(`${ORIGIN}/`);
    assert.ok(xml.includes(`<loc>${ORIGIN}/value</loc>`));
    assert.doesNotMatch(xml, /\/\/value/);
  });

  test('POST is not answered with a document', async () => {
    const response = await fetch(`${base}/sitemap.xml`, { method: 'POST' });
    assert.equal(response.status, 404);
  });
});

describe('the public pages themselves still answer', () => {
  test('every sitemap entry resolves, without a redirect', async () => {
    for (const path of PUBLIC_PAGES) {
      const response = await fetch(`${base}${path}`, { redirect: 'manual' });
      assert.equal(response.status, 200, `${path} should answer 200`);
    }
  });

  test('/health is untouched by the new routes', async () => {
    const { status, body } = await get('/health');
    assert.equal(status, 200);
    assert.equal(body.trim(), 'ok');
  });
});

describe('the PawnShop structured data', () => {
  test('is a PawnShop with the shop\'s published name and legal name', () => {
    const data = jsonLd();
    assert.equal(data['@context'], 'https://schema.org');
    assert.equal(data['@type'], 'PawnShop');
    assert.equal(data['name'], BUSINESS.tradingAs);
    assert.equal(data['legalName'], BUSINESS.name);
    assert.equal(data['url'], ORIGIN);
  });

  test('carries the playbook\'s street address, town and country', () => {
    const data = jsonLd();
    const address = data['address'] as Record<string, string>;
    assert.equal(address['@type'], 'PostalAddress');
    assert.equal(address['streetAddress'], '11 Delius Street, Windhoek West');
    assert.equal(address['addressLocality'], 'Windhoek');
    assert.equal(address['addressCountry'], 'NA');
    // Read from the loader, not restated: whatever the playbook says, the
    // block says, split the same way.
    assert.equal(
      `${address['streetAddress']}, ${address['addressLocality']}`,
      rules.playbook.shop.address,
    );
  });

  test('carries the playbook\'s opening hours, and no closed day', () => {
    const data = jsonLd();
    const hours = data['openingHoursSpecification'] as { dayOfWeek: string; opens: string; closes: string }[];
    assert.deepEqual(
      hours.map((entry) => [entry.dayOfWeek, entry.opens, entry.closes]),
      [
        ['Monday', '08:00', '17:00'],
        ['Tuesday', '08:00', '17:00'],
        ['Wednesday', '08:00', '17:00'],
        ['Thursday', '08:00', '17:00'],
        ['Friday', '08:00', '17:00'],
        ['Saturday', '08:00', '17:00'],
      ],
    );
    assert.ok(!hours.some((entry) => entry.dayOfWeek === 'Sunday'), 'Sunday is closed');
    // And it follows the loader, for a day the playbook opens or closes.
    for (const entry of hours) {
      const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(entry.dayOfWeek);
      assert.deepEqual([entry.opens, entry.closes], [rules.playbook.shop.hours[day]!.open, rules.playbook.shop.hours[day]!.close]);
    }
  });

  test('carries the shop\'s public number, in international form', () => {
    const data = jsonLd();
    assert.equal(data['telephone'], '+264818131462');
    assert.match(rules.playbook.whatsapp, /081-813-1462/, 'the playbook\'s own shop number');
  });

  test('the owner\'s private number and name are nowhere in it', () => {
    const block = pawnShopJsonLd(rules, ORIGIN);
    assert.doesNotMatch(block, /081-?000-?0001|\+264810000001|810000001|Lukas/i);
  });

  test('nothing is claimed that the project\'s files do not state', () => {
    const data = jsonLd();
    for (const field of ['geo', 'aggregateRating', 'review', 'priceRange', 'currenciesAccepted', 'founder', 'sameAs', 'email', 'image']) {
      assert.ok(!(field in data), `${field} would be an invented fact`);
    }
    assert.deepEqual(
      Object.keys(data).sort(),
      ['@context', '@type', 'address', 'legalName', 'name', 'openingHoursSpecification', 'telephone', 'url'],
    );
  });

  test('it is on the landing page, in the head, once — and on no other public page', async () => {
    const { body } = await get('/');
    const block = pawnShopJsonLd(rules, ORIGIN);
    assert.ok(body.includes(block), 'the landing page carries the block exactly as built');
    assert.equal(body.match(/application\/ld\+json/g)?.length, 1, 'once, not repeated');
    const head = body.slice(0, body.indexOf('</head>'));
    assert.ok(head.includes(block), 'the block is in the <head>');
    for (const path of PUBLIC_PAGES) {
      if (path === '/') continue;
      const { body: other } = await get(path);
      assert.doesNotMatch(other, /application\/ld\+json/, `${path} carries no structured data`);
    }
  });

  test('the block is compact, and the landing page stays under the 30.0 KB page budget', async () => {
    const block = pawnShopJsonLd(rules, ORIGIN);
    const json = /^<script type="application\/ld\+json">([\s\S]*)<\/script>$/.exec(block)?.[1];
    assert.ok(json);
    assert.doesNotMatch(json!, /\n/, 'printed without spaces, unlike the pretty form');
    assert.ok(!json!.includes('": '), 'no space after a key separator');
    const { body } = await get('/');
    assert.ok(Buffer.byteLength(body, 'utf8') < 30 * 1024, `landing page is ${Buffer.byteLength(body, 'utf8')} bytes`);
  });

  test('the landing page\'s Content-Security-Policy allows the block', async () => {
    const { headers } = await get('/');
    assert.match(headers.get('content-security-policy') ?? '', /script-src 'unsafe-inline'/,
      'the ld+json script element is covered by the page\'s script policy');
  });

  test('a "<" in a published fact cannot break out of the script block', () => {
    const fake = {
      playbook: {
        shop: { address: '1 <script>alert(1)</script> Street, Windhoek', hours: [] },
        whatsapp: '081-813-1462',
      },
    } as never;
    const block = pawnShopJsonLd(fake, ORIGIN);
    const json = /^<script type="application\/ld\+json">([\s\S]*)<\/script>$/.exec(block)?.[1];
    assert.ok(json, 'still a single ld+json script');
    assert.doesNotMatch(json!, /</, 'no raw "<" inside the JSON');
    assert.match(json!, /\\u003cscript/, 'the "<" is escaped');
    const data = JSON.parse(json!) as { address: { streetAddress: string } };
    assert.equal(data.address.streetAddress, '1 <script>alert(1)</script> Street', 'and it parses back to the same words');
  });
});

/** One customer's value-check result, made the way a visitor makes it. */
async function makeValueCheck(): Promise<string> {
  const response = await fetch(`${base}/value`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      category: 'phones', model: 'iPhone 13 Pro', storage: '256GB', grade: 'B', box: 'yes', charger: 'yes',
    }),
  });
  assert.equal(response.status, 303, 'the check redirects to its own result page');
  const location = response.headers.get('location') ?? '';
  const id = /\/value\/([a-z0-9]{12})/.exec(location)?.[1];
  assert.ok(id, `a result id in ${location}`);
  return id;
}

describe('X-Robots-Tag: noindex on pages that belong to one customer', () => {
  test('no public page carries it', async () => {
    for (const path of PUBLIC_PAGES) {
      const response = await fetch(`${base}${path}`, { redirect: 'manual' });
      assert.equal(response.status, 200, `${path} answers`);
      assert.equal(response.headers.get('x-robots-tag'), null, `${path} must stay indexable`);
    }
  });

  test('a value-check result page carries it, and so do its steps', async () => {
    const id = await makeValueCheck();
    for (const path of [`/value/${id}`, `/value/${id}/accept?option=pawn`, `/value/${id}/go/team`]) {
      const response = await fetch(`${base}${path}`, { redirect: 'manual' });
      assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/, `${path} is one customer's page`);
    }
    const unknown = await fetch(`${base}/value/abcdef123456`, { redirect: 'manual' });
    assert.match(unknown.headers.get('x-robots-tag') ?? '', /noindex/, 'even an unknown id under /value/ carries it');
  });

  test('the phone step carries it', async () => {
    const id = await makeValueCheck();
    const response = await fetch(`${base}/value/${id}/phone`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ phone: 'not a phone' }),
    });
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/, '/value/<id>/phone is one customer\'s step');
  });

  test('application pages carry it', async () => {
    for (const path of ['/application/login', '/application/12345678-1234-1234-1234-123456789abc']) {
      const { headers } = await get(path);
      assert.match(headers.get('x-robots-tag') ?? '', /noindex/, `${path} is one customer's page`);
    }
  });

  test('/continue carries it, on the page it renders and on its plain refusals', async () => {
    const post = (fields: Record<string, string>) => fetch(`${base}/continue`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    });
    const form = await post({ option: 'pawn', precheck: 'no-such-estimate' });
    assert.match(form.headers.get('x-robots-tag') ?? '', /noindex/, 'the sign-up page answer');
    const refused = await post({ precheck: 'x' });
    assert.match(refused.headers.get('x-robots-tag') ?? '', /noindex/, 'the plain refusal');
  });

  test('a signing page carries it', async () => {
    const { headers } = await get('/c/some-signing-token');
    assert.match(headers.get('x-robots-tag') ?? '', /noindex/, '/c/<token> is one customer\'s page');
  });
});

describe('the handler itself', () => {
  test('answers only the two addresses, and only for GET', () => {
    const respond = () => {};
    const response = { writeHead: respond, end: respond } as never;
    const request = (method: string) => ({ method }) as never;
    assert.equal(searchEnginesRequest(request('GET'), response, new URL('http://x/robots.txt'), ORIGIN), true);
    assert.equal(searchEnginesRequest(request('GET'), response, new URL('http://x/sitemap.xml'), ORIGIN), true);
    assert.equal(searchEnginesRequest(request('GET'), response, new URL('http://x/'), ORIGIN), false);
    assert.equal(searchEnginesRequest(request('POST'), response, new URL('http://x/robots.txt'), ORIGIN), false);
  });
});
