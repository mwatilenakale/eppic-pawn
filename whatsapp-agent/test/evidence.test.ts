/**
 * Valuation roadmap phase 1 (approved by Lukas, 10 December 2026): figures
 * come from prices someone can check — never from the model's memory.
 */

import { test, describe, beforeEach, afterEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey, type User } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { Evidence, itemKey, weigh, toEstimates, type NewEvidence } from '../src/valuator/evidence.ts';
import { MarketResearcher, pageOf } from '../src/valuator/research.ts';
import { EvidenceValuator } from '../src/valuator/evidence-valuator.ts';
import { recallEstimate } from '../src/valuator/estimate-memory.ts';
import { Budget } from '../src/ai/budget.ts';
import { Sales, SaleError } from '../src/book/sale.ts';
import { suggestValuation } from '../src/valuation.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';

const rules = loadRules();
const NOW = new Date('2026-12-10T10:00:00Z');
const now = () => NOW;
let store: Store;

beforeEach(() => { store = new Store(':memory:'); });
afterEach(() => store.close());

/** The Responses API, answering with these listings and having "seen" these pages. */
function webSearch(listings: Record<string, unknown>[], seen: string[], calls: { n: number } = { n: 0 }) {
  return async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.n += 1;
    const sent = JSON.parse(String(init?.body)) as { tools: { type: string }[] };
    assert.equal(sent.tools[0]!.type, 'web_search');
    return new Response(JSON.stringify({
      output: [
        { type: 'web_search_call', action: { sources: seen.slice(0, 2).map((url) => ({ url })) } },
        { type: 'web_search_call', action: { sources: seen.slice(2).map((url) => ({ url })) } },
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ listings, note: '' }), annotations: [] }] },
      ],
      usage: { input_tokens: 12_000, output_tokens: 1_000 },
    }), { status: 200 });
  };
}

const listing = (over: Record<string, unknown> = {}) => ({
  title: 'iPhone 13 Pro 256GB', price: 7500, currency: 'NAD', kind: 'asking', url: 'https://kalaharideals.com/na/iphone-13-pro-256',
  seller: 'Kalahari Deals', country: 'NA', condition: 'used', listed_on: '2026-11-26', ...over,
});

const row = (over: Partial<NewEvidence> = {}): NewEvidence => ({
  itemKey: itemKey('phones', 'iPhone 13 Pro 256GB'), categorySlug: 'phones', title: 'iPhone 13 Pro 256GB', priceCents: 750_000,
  currency: 'NAD', kind: 'asking', country: 'NA', tier: 2, sourceName: 'Kalahari Deals', url: null, seenOn: '2026-12-01',
  capturedBy: 'test', ...over,
});

describe('the same item, however it is typed', () => {
  test('wording, spacing and condition words do not change the key', () => {
    const key = itemKey('phones', 'iPhone 13 Pro 256GB');
    assert.equal(itemKey('phones', 'iphone 13 pro 256 gb, good condition, box included'), key);
    assert.equal(itemKey('phones', 'My iPhone 13 Pro 256GB (Sierra Blue), used'), key);
  });

  test('a different model or storage is a different item', () => {
    assert.notEqual(itemKey('phones', 'iPhone 13 Pro Max 256GB'), itemKey('phones', 'iPhone 13 Pro 256GB'));
    assert.notEqual(itemKey('phones', 'iPhone 13 Pro 128GB'), itemKey('phones', 'iPhone 13 Pro 256GB'));
  });

  test('a damaged item is never priced from working ones, and "no cracks" is not damage', () => {
    assert.match(itemKey('phones', 'iPhone 13 Pro 256GB, cracked screen'), /\|damaged$/);
    assert.doesNotMatch(itemKey('phones', 'iPhone 13 Pro 256GB, no cracks, no scratches'), /damaged/);
    assert.equal(itemKey('phones', 'iPhone 13 Pro 256GB, no cracks'), itemKey('phones', 'iPhone 13 Pro 256GB'));
  });
});

describe('research keeps only what can be traced', () => {
  test('a link the search never returned is dropped — a made-up listing cannot get through', async () => {
    const seen = ['https://kalaharideals.com/na/iphone-13-pro-256', 'https://www.gumtree.co.za/a/iphone-13-pro'];
    const researcher = new MarketResearcher('sk-test', rules, { fetch: webSearch([
      listing(),
      listing({ url: 'https://invented.example/iphone', price: 12000 }),
      listing({ url: 'https://www.facebook.com/marketplace/item/1', price: 6000 }),
      listing({ url: 'https://gumtree.co.za/a/iphone-13-pro/', currency: 'ZAR', country: 'ZA', price: 6500, listed_on: '19/11/2026' }),
      listing({ url: 'https://kalaharideals.com/na/iphone-13-pro-256', price: 40, title: 'case' }),
      listing({ currency: 'other', price: 500 }),
    ], seen), now });
    const result = (await researcher.research({ categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro 256GB' }, 'k'))!;

    assert.deepEqual(result.evidence.map((e) => e.priceCents), [750_000, 650_000]);
    assert.deepEqual(result.rejected.map((r) => r.reason), [
      'link not among the pages the search returned',
      'Facebook — staff enter these by hand',
      'implausible price',
      'not priced in N$ or rand',
    ]);
    const za = result.evidence[1]!;
    assert.equal(za.currency, 'ZAR');
    assert.equal(za.tier, 3);
    assert.equal(za.seenOn, '2026-11-19', 'a day-first date is read');
    assert.match(za.note!, /converted 1:1/);
    assert.equal(result.evidence[0]!.tier, 2, 'Namibian listings outrank South African ones');
  });

  test('a page the model calls sold is stored as an asking price; a date in the future is not trusted', async () => {
    const researcher = new MarketResearcher('sk-test', rules, {
      fetch: webSearch([listing({ kind: 'sold', listed_on: '2027-03-01' })], ['https://kalaharideals.com/na/iphone-13-pro-256']), now,
    });
    const [evidence] = (await researcher.research({ categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro' }, 'k'))!.evidence;
    assert.equal(evidence!.kind, 'asking');
    assert.equal(evidence!.seenOn, '2026-12-10');
    assert.match(evidence!.note!, /says sold.*date not shown/);
  });

  test('the searches are paid for as well as the tokens', async () => {
    const budget = new Budget(store, rules);
    const researcher = new MarketResearcher('sk-test', rules, { fetch: webSearch([], ['https://a.example/x']), budget, model: 'gpt-5-mini' });
    await researcher.research({ categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro' }, 'k');
    // 12,000 in × $0.25/M + 1,000 out × $2/M = $0.005, plus 2 searches × $0.01.
    assert.equal(budget.report().todayMicroUsd, 25_000);
    assert.deepEqual(budget.spendByPurpose().map((p) => p.purpose), ['research']);
  });

  test('links are compared as pages, not as strings', () => {
    assert.equal(pageOf('https://www.Example.com/a/b/?utm=1#top'), pageOf('https://example.com/a/b'));
  });
});

describe('weighing the evidence', () => {
  test('asking prices take the approved 12% haircut; South African car prices add 5%; our own sale counts in full', () => {
    const evidence = new Evidence(store, now);
    evidence.add([row(), row({ kind: 'our-sale', tier: 1, sourceName: 'Eppic Pawn Shop', priceCents: 700_000 })]);
    evidence.add([row({ itemKey: 'cars|golf', categorySlug: 'cars', country: 'ZA', currency: 'ZAR', priceCents: 10_000_000, tier: 3 })]);
    const phones = weigh(evidence.fresh(itemKey('phones', 'iPhone 13 Pro 256GB'), 'phones'));
    assert.deepEqual(phones.map((e) => e.valueCents).sort(), [660_000, 700_000]);
    assert.equal(weigh(evidence.fresh('cars|golf', 'cars'))[0]!.valueCents, 9_240_000);
  });

  test('an outlier is set aside with its reason, and a new-retail price is never used', () => {
    const rows = [700_000, 720_000, 750_000, 730_000, 2_500_000].map((price, i) => row({ priceCents: price, sourceName: `s${i}` }));
    rows.push(row({ kind: 'new-retail', priceCents: 1_900_000, sourceName: 'iStore', tier: 3 }));
    const evidence = new Evidence(store, now);
    evidence.add(rows);
    const weighed = weigh(evidence.fresh(rows[0]!.itemKey, 'phones'));
    assert.match(weighed.find((e) => e.row.price_cents === 2_500_000)!.setAside, /far from the other prices/);
    assert.match(weighed.find((e) => e.row.kind === 'new-retail')!.setAside, /new retail/);
    assert.equal(toEstimates(weighed).length, 4);
  });

  test('the same listing twice is stored once', () => {
    const evidence = new Evidence(store, now);
    assert.equal(evidence.add([row({ url: 'https://x.example/1' })]), 1);
    assert.equal(evidence.add([row({ url: 'https://x.example/1' })]), 0);
    assert.equal(evidence.add([row({ sourceName: 'Access Namibia', seenOn: '2026-12-05' })]), 1);
    assert.equal(evidence.add([row({ sourceName: 'Access Namibia', seenOn: '2026-12-06' })]), 0, 'same seller, price and item within a fortnight');
    assert.equal(evidence.add([row({ sourceName: 'Access Namibia', seenOn: '2026-12-08', priceCents: 700_000 })]), 1, 'a new price is new evidence');
  });

  test('prices older than the category allows are kept, not used', () => {
    new Evidence(store, now).add([row({ seenOn: '2026-09-01' })]);
    assert.equal(new Evidence(store, now).fresh(row().itemKey, 'phones').length, 0, 'phones: 60 days');
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM market_evidence').get()!['n'], 1);
  });
});

describe('the valuator', () => {
  const input = { categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro 256GB, good condition' };

  test('researches when there is too little, and every figure says where it came from', async () => {
    const calls = { n: 0 };
    const seen = ['https://a.na/1', 'https://b.na/2', 'https://c.co.za/3'];
    const fetch = webSearch([
      listing({ url: seen[0], price: 7500, seller: 'A' }), listing({ url: seen[1], price: 7100, seller: 'B' }),
      listing({ url: seen[2], price: 6500, seller: 'C', country: 'ZA', currency: 'ZAR' }),
    ], seen, calls);
    const valuator = new EvidenceValuator(store, rules, new MarketResearcher('sk-test', rules, { fetch, now }), now);

    const estimates = await valuator.estimate(input);
    assert.equal(calls.n, 1);
    assert.equal(estimates.length, 3);
    assert.ok(estimates.some((e) => e.source === 'asking N$7,500 at A, 2026-11-26 → N$6,600.00 https://a.na/1'));
    assert.match(estimates.at(-1)!.source, /asking R6,500 at C \(SA\)/, 'Namibian prices first, South African after');

    const valuation = suggestValuation(estimates, rules);
    assert.equal(valuation.basis.amountCents, 572_000, 'the lowest checkable price, after the haircut');

    await valuator.estimate(input);
    assert.equal(calls.n, 1, 'three fresh prices on record: no second search');
  });

  test('finding nothing gives no figure — and the same search is not repeated within a day', async () => {
    const calls = { n: 0 };
    const valuator = new EvidenceValuator(store, rules, new MarketResearcher('sk-test', rules, { fetch: webSearch([], [], calls), now }), now);
    assert.deepEqual(await valuator.estimate(input), []);
    assert.deepEqual(await valuator.estimate(input), []);
    assert.equal(calls.n, 1);
  });

  test('without a researcher it still uses what staff and sales have recorded', async () => {
    new Evidence(store, now).add([row({ priceCents: 800_000 })]);
    const estimates = await new EvidenceValuator(store, rules, null, now).estimate(input);
    assert.deepEqual(estimates.map((e) => e.amountCents), [704_000]);
  });

  test('an old unsourced model guess is never reused as a figure', () => {
    store.recordMarketObservation(input, [{ source: 'AI estimate, low confidence: Facebook Marketplace', amountCents: 900_000 }]);
    assert.equal(recallEstimate(store, rules, input), null);
  });
});

describe('what the shop sold for', () => {
  let dir: string;
  let owner: User;
  let staff: User;
  let saleId: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'eppic-sold-'));
    store.close();
    store = new Store(join(dir, 'eppic.db'), { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
    owner = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
    staff = store.ensureUser({ name: 'Petrus', phone: '+264811112222', role: 'inspector' });
    saleId = listedItem(store, owner, staff);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('becomes our own evidence, and the item leaves the shop page', () => {
    const sales = new Sales(store, rules, now);
    sales.markSold(saleId, owner, 230_000);
    const [evidence] = new Evidence(store, now).latest();
    assert.equal(evidence!.kind, 'our-sale');
    assert.equal(evidence!.tier, 1);
    assert.equal(evidence!.price_cents, 230_000);
    assert.equal(evidence!.item_key, itemKey('tvs', 'Samsung 55" Smart TV'));
    assert.equal(sales.sellableItems().length, 0);
    assert.throws(() => sales.markSold(saleId, owner, 230_000), /already marked sold/);
  });

  test('only the owner records it', () => {
    assert.throws(() => new Sales(store, rules, now).markSold(saleId, staff, 230_000), SaleError);
  });
});

function listedItem(store: Store, owner: User, staff: User): string {
  const customer = store.upsertCustomer('+264811298765', 'Maria');
  const item = store.createItem({ customerId: customer.id, categorySlug: 'tvs', description: 'Samsung 55" Smart TV' });
  store.db.prepare(
    `INSERT INTO loans (id, customer_id, item_id, principal_cents, rate_pct, rate_rule, term_days, interest_cents, start_date,
       due_date, grace_ends_date, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(`loan-${item.id}`, customer.id, item.id, 300_000, 29, 'standard', 30, 87_000, '2026-10-01', '2026-10-31', '2026-11-04',
    'forfeited', '2026-10-01T08:00:00Z', '2026-10-01T08:00:00Z');
  const sales = new Sales(store, rules, now);
  const { authorization } = sales.ask(item.id, owner);
  sales.authorize(authorization.id, owner);
  store.addPhoto({ itemId: item.id, kind: 'item', content: Buffer.from('\x89PNG\r\n\x1a\nfake'), extension: 'png' });
  sales.photographsTaken(authorization.id, staff);
  sales.list(authorization.id, owner, 250_000);
  return authorization.id;
}

describe('the prices page', () => {
  const directory = mkdtempSync(join(tmpdir(), 'eppic-prices-'));
  const web = new Store(':memory:', { mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  const built = buildServer({
    port: 0, whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' }, ownerPhone: '+264811110000', ownerName: 'Lukas',
    publicBaseUrl: 'https://example.test', dbPath: ':memory:', mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex'),
    anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
  } as never, { store: web, transport: new MemoryTransport(), valuator: null });
  let base = '';
  let staffToken = '';
  before(async () => {
    await new Promise<void>((resolve) => built.server.listen(0, resolve));
    base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
    const staff = web.ensureUser({ name: 'Petrus', phone: '+264811112222', role: 'inspector' });
    staffToken = web.issueStaffToken(staff.id).token;
  });
  after(async () => { await built.shutdown(); web.close(); rmSync(directory, { recursive: true, force: true }); });
  const post = (path: string, fields: Record<string, string>, origin = 'https://example.test') => fetch(base + path, {
    method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields),
  });

  test('staff add a Facebook price they saw, and it is used for that item', async () => {
    const page = await fetch(`${base}/staff/${staffToken}/prices`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Add a price you've seen/);

    const saved = await post(`/staff/${staffToken}/prices/add`, {
      csrf: staffToken, category: 'phones', item: 'iPhone 13 Pro 256GB', price: 'N$7,200', source: 'facebook',
      where: 'Windhoek phones group', seen: '2026-12-01',
    });
    assert.equal(saved.status, 303);
    const [entered] = new Evidence(web).latest();
    assert.equal(entered!.price_cents, 720_000);
    assert.equal(entered!.source_name, 'Windhoek phones group');
    assert.equal(entered!.tier, 2);
    assert.equal(entered!.item_key, itemKey('phones', 'iPhone 13 Pro 256GB'));
  });

  test('another site cannot post to it, and staff cannot record a sale', async () => {
    assert.equal((await post(`/staff/${staffToken}/prices/add`, { csrf: staffToken }, 'https://evil.example')).status, 403);
    assert.equal((await post(`/staff/${staffToken}/prices/add`, { csrf: 'wrong' })).status, 403);
    const sold = await post(`/staff/${staffToken}/prices/sold`, { csrf: staffToken, sale: 'x', price: '2000' });
    assert.equal(sold.status, 400);
    assert.match(await sold.text(), /Only .* records a sale/);
    assert.equal((await fetch(`${base}/staff/not-a-real-token-at-all-xx/prices`)).status, 404);
  });
});
