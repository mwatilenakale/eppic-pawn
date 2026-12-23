/**
 * Valuation roadmap phase 2 and the public Value Checker (Lukas, 10 December
 * 2026): one engine, research once per product, adjustments in code, a US$2
 * day, and no figure without evidence.
 */

import { test, describe, beforeEach, afterEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { identify, sameProduct } from '../src/valuator/identity.ts';
import { chargerCost, readAttributes, mileageFactor } from '../src/valuator/condition.ts';
import { figuresFromVerified } from '../src/valuator/verified.ts';
import { appraise } from '../src/valuator/calculator.ts';
import { Evidence, type NewEvidence, type EvidenceRow } from '../src/valuator/evidence.ts';
import { MarketResearcher } from '../src/valuator/research.ts';
import { ValuationService } from '../src/valuator/service.ts';
import { EvidenceValuator } from '../src/valuator/evidence-valuator.ts';
import { QuoteService, valuationFrom } from '../src/valuator/quotes.ts';
import { Budget } from '../src/ai/budget.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { displayAmount, displayRange, reviewWaitStage } from '../src/web/value-checker.ts';
import { samePhone } from '../src/whatsapp/webhook.ts';
import { formatAmount } from '../src/money.ts';
import { percentile } from '../src/web/prices.ts';

const rules = loadRules();
const NOW = new Date('2026-12-10T10:00:00Z');
const now = () => NOW;
const PRO = identify('phones', 'iPhone 13 Pro 256GB');

let store: Store;
beforeEach(() => { store = new Store(':memory:'); });
afterEach(() => store.close());

const evidence = (over: Partial<NewEvidence> = {}): NewEvidence => ({
  itemKey: PRO.key, categorySlug: 'phones', title: 'iPhone 13 Pro 256GB', priceCents: 750_000, currency: 'NAD', kind: 'asking',
  country: 'NA', tier: 2, sourceName: `seller ${Math.random()}`, url: null, seenOn: '2026-12-01', capturedBy: 'test', condition: 'used, good', ...over,
});

function seed(rows: Partial<NewEvidence>[]): void {
  new Evidence(store, now).add(rows.map(evidence));
}

/** A web search that returns these listings, counting how often it is called. */
function search(listings: Record<string, unknown>[], calls = { n: 0 }, delayMs = 0) {
  return async (): Promise<Response> => {
    calls.n += 1;
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return new Response(JSON.stringify({
      output: [
        { type: 'web_search_call', action: { sources: listings.map((l) => ({ url: l['url'] })) } },
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ listings, note: '' }) }] },
      ],
      usage: { input_tokens: 20_000, output_tokens: 1_500 },
    }), { status: 200 });
  };
}
const listing = (i: number, over: Record<string, unknown> = {}) => ({
  title: 'iPhone 13 Pro 256GB', price: 7000 + i * 200, currency: 'NAD', kind: 'asking', url: `https://shop${i}.na/iphone`, seller: `Shop ${i}`,
  country: 'NA', condition: 'used', listed_on: '2026-12-05', mileage_km: null, year: null, ...over,
});

describe('one product, however it is typed', () => {
  const cases: [string, string, string][] = [
    ['phones', 'my iphone 13pro 256 gb, good condition', 'phones|apple|iphone 13 pro|256gb'],
    ['phones', 'Samsung Galaxy S23 Ultra 12GB 256GB', 'phones|samsung|galaxy s23 ultra|256gb'],
    ['laptops', 'MacBook Air M1 2020 8GB 256GB', 'laptops|apple|macbook air|m1|8gb|256gb'],
    ['tvs', 'Hisense 43 inch LED', 'tvs|hisense|43in|led'],
    ['consoles', 'PS5 digital edition', 'consoles|ps5|digital'],
    ['cars', '2015 VW Golf 7 1.4 TSI Comfortline, 140000km', 'cars|volkswagen|golf 7|1.4 tsi|2015'],
    ['cars', '2016 Polo Vivo 1.4 Trendline', 'cars|volkswagen|polo vivo|1.4|2016'],
  ];
  for (const [category, text, key] of cases) test(`${text} → ${key}`, () => assert.equal(identify(category, text).key, key));

  test('a listing for a different model or storage is not evidence for this one', () => {
    assert.equal(sameProduct(PRO, 'Apple iPhone 13 Pro Max 256GB'), false);
    assert.equal(sameProduct(PRO, 'iPhone 13 Pro 128GB'), false);
    assert.equal(sameProduct(PRO, 'iPhone 13 Pro | 256GB | Graphite'), true);
    assert.equal(sameProduct(PRO, 'iPhone 13 Pro'), true, 'a listing that leaves storage out is given the benefit');
  });

  test('research drops a listing for the wrong model', async () => {
    const researcher = new MarketResearcher('sk-test', rules, { fetch: search([listing(1), listing(2, { title: 'iPhone 13 Pro Max 256GB' })]), now });
    const result = (await researcher.research({ categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro 256GB' }, PRO))!;
    assert.equal(result.evidence.length, 1);
    assert.equal(result.rejected[0]!.reason, 'a different model, storage, engine or year');
  });
});

describe('a missing laptop charger costs a replacement (Lukas, 12 December 2026)', () => {
  const { accessories } = rules.playbook;
  const cost = (description: string, category = 'laptops') => chargerCost(category, description, { missingCharger: true }, accessories).cents;

  test('the price follows the kind of laptop, from the playbook; phones lose nothing', () => {
    assert.equal(cost('MacBook Air M1 8GB RAM 256GB'), 200_000);
    assert.equal(cost('Asus ROG Strix i7 16GB RAM 1TB'), 150_000);
    assert.equal(cost('Lenovo Legion 5 Ryzen 7'), 150_000);
    assert.equal(cost('Dell Latitude 5490 i5 8GB RAM 256GB'), 65_000);
    assert.equal(cost('HP Programmer Pro'), 65_000, '"rog" inside another word is not a gaming laptop');
    assert.equal(cost('iPhone 14 128GB', 'phones'), 0);
    assert.equal(chargerCost('laptops', 'MacBook Air', { missingCharger: false }, accessories).cents, 0);
    assert.equal(chargerCost('laptops', 'MacBook Air', {}, accessories).cents, 0);
  });

  const remembered = (marketValueCents: number, attributes: object, description = 'Dell Latitude 5490 i5 8GB RAM 256GB') => ({
    id: 'x', fingerprint: '', description, marketValueCents, assessedValueCents: null, loanCents: 100_000, buyNowCents: 125_000,
    suggestedLoanCents: null, note: '', adjustedBy: 'x', attributes: JSON.stringify(attributes), createdAt: '', expiresAt: '',
  });
  const now = new Date('2026-12-12T10:00:00Z');

  test('a verified figure moves by the amount, in both directions, and his loan by the formula', () => {
    const without = figuresFromVerified(remembered(400_000, { grade: 'B', missingCharger: false }), 'laptops', { grade: 'B', missingCharger: true }, rules, now)!;
    assert.equal(without.marketValueCents, 335_000);
    assert.equal(without.loanCents, 100_000 - 65_000 * 0.75 / 2, 'his loan, less what the charger is worth by the formula');
    const withOne = figuresFromVerified(remembered(335_000, { grade: 'B', missingCharger: true }), 'laptops', { grade: 'B', missingCharger: false }, rules, now)!;
    assert.equal(withOne.marketValueCents, 400_000);
    // Worse condition as well: the percentage first, then the charger.
    const worn = figuresFromVerified(remembered(400_000, { grade: 'B', missingCharger: false }), 'laptops', { grade: 'C', missingCharger: true }, rules, now)!;
    assert.equal(worn.marketValueCents, 400_000 * 0.85 - 65_000);
  });

  test('the engine takes it off after the condition, says so, and a laptop worth less than its charger is declined', () => {
    const row = (price: number) => ({ price_cents: price, kind: 'our-sale', country: 'NA', category_slug: 'laptops', condition: 'good', title: 'MacBook Air', tier: 1, seen_on: '2026-12-10', mileage_km: null, model_year: null, source_name: 'own sale', note: '', url: null }) as unknown as EvidenceRow;
    const run = (price: number) => appraise({ categorySlug: 'laptops', identityMatch: 'exact', rows: [row(price)], item: readAttributes('good, no charger'), description: 'MacBook Air M1', rules, now })!;
    const a = run(800_000);
    assert.equal(a.marketValueCents, 600_000);
    assert.ok(a.workings.some((line) => /less N\$2,000\.00 for a replacement charger \(MacBooks\)/.test(line)));
    const old = run(150_000);
    assert.ok(old.marketValueCents > 0);
    assert.equal(valuationFrom(old, rules).belowMinimum, true);
  });
});

describe('condition is read, not guessed', () => {
  test('grades, battery, accessories and mileage', () => {
    assert.equal(readAttributes('iPhone, cracked back').grade, 'D');
    assert.equal(readAttributes('no cracks, no scratches, works perfectly').grade, 'B');
    assert.equal(readAttributes('no cracks, no scratches').gradeStated, false);
    assert.equal(readAttributes('like new, battery health 91%').grade, 'A');
    assert.equal(readAttributes('battery health 91%').batteryPct, 91);
    assert.equal(readAttributes('no charger, no box').missingCharger, true);
    assert.equal(readAttributes('140 000 km').mileageKm, 140_000);
    assert.equal(readAttributes('140k km').mileageKm, 140_000);
  });

  test('mileage: ±5% per 20,000 km from about 20,000 a year, capped at ±20%', () => {
    // A 2015 car in December 2026 is 11½ years old: about 230,000 km expected.
    assert.equal(mileageFactor(230_000, 2015, NOW), 1);
    assert.equal(mileageFactor(190_000, 2015, NOW), 1.1);
    assert.equal(mileageFactor(500_000, 2015, NOW), 0.8);
    assert.equal(mileageFactor(10_000, 2015, NOW), 1.2);
  });
});

describe('the calculator', () => {
  const rows = (): EvidenceRow[] => new Evidence(store, now).usable(PRO.key, 'phones');

  test('a cracked listing is brought back to the baseline, and the customer\'s own condition adjusts it', () => {
    seed([{ priceCents: 750_000 }, { priceCents: 780_000 }, { priceCents: 450_000, condition: 'cracked screen' }]);
    const item = { ...readAttributes('fair, scratches, battery 82%, no charger, no box'), gradeStated: true };
    const a = appraise({ categorySlug: 'phones', identityMatch: 'exact', rows: rows(), item, rules, now: NOW })!;
    // 4,500 asking ×0.88 = 3,960, cracked ÷0.6 = 6,600; the others 6,600 and 6,864.
    assert.deepEqual(a.used.map((c) => c.baselineCents).sort(), [660_000, 660_000, 686_400]);
    // grade C ×0.85, battery under 85% ×0.9, no box ×0.97 — and no charger
    // costs a phone nothing (playbook section 3, "Box and charger").
    assert.equal(a.marketValueCents, Math.round(660_000 * 0.85 * 0.9 * 0.97));
    assert.ok(a.workings.some((line) => /no box/.test(line)));
    assert.ok(!a.workings.some((line) => /no charger/.test(line)), 'no deduction for a phone charger');
    assert.ok(a.workings.some((line) => /grade C/.test(line)));
    assert.ok(a.workings.some((line) => /battery 82%/.test(line)));
    assert.equal(a.suggestedLoanCents, Math.round(Math.round(a.marketLowCents * 0.75) / 2), 'playbook formula on the low end');
  });

  test('Namibian prices outweigh South African ones; stale prices count half; expired ones not at all', () => {
    seed([
      { priceCents: 800_000 }, { priceCents: 800_000, seenOn: '2026-11-20' },
      { priceCents: 600_000, country: 'ZA', currency: 'ZAR', tier: 3 }, { priceCents: 600_000, country: 'ZA', currency: 'ZAR', tier: 3, seenOn: '2026-11-21' },
      { priceCents: 610_000, country: 'ZA', currency: 'ZAR', tier: 3, seenOn: '2026-11-22' },
      { priceCents: 790_000, seenOn: '2026-09-01' }, // 100 days: stale, half weight
      { priceCents: 100_000, seenOn: '2026-06-01' }, // 190 days: expired
    ]);
    const a = appraise({ categorySlug: 'phones', identityMatch: 'exact', rows: rows(), item: readAttributes('good'), rules, now: NOW })!;
    assert.equal(a.used.length, 6, 'the expired price is not used');
    assert.equal(a.marketValueCents, 695_200, 'weighted median lands on the Namibian side: 7,900 × 0.88');
    assert.equal(a.used.find((c) => c.row.price_cents === 790_000)!.weight, 0.35);
  });

  test('confidence is scored from the evidence, and the gate says why it fails', () => {
    seed([{ priceCents: 750_000 }, { priceCents: 760_000 }, { priceCents: 770_000 }, { priceCents: 740_000 }]);
    const a = appraise({ categorySlug: 'phones', identityMatch: 'exact', rows: rows(), item: readAttributes('good'), rules, now: NOW, missingDetails: [] })!;
    assert.deepEqual(a.confidenceParts, { comparables: 25, agreement: 25, sources: 20, identity: 20 });
    assert.equal(a.confidence, 90);
    assert.deepEqual(a.gateFailures, []);

    const loose = appraise({ categorySlug: 'phones', identityMatch: 'loose', rows: rows().slice(0, 2), item: readAttributes(''), rules, now: NOW, missingDetails: ['battery health'] })!;
    assert.ok(loose.confidence < 70);
    assert.ok(loose.gateFailures.some((f) => /recent comparable/.test(f)));
    assert.ok(loose.gateFailures.includes('missing: battery health'));
  });

  test('no evidence, no figure', () => {
    assert.equal(appraise({ categorySlug: 'phones', identityMatch: 'exact', rows: [], item: readAttributes('good'), rules, now: NOW }), null);
  });
});

describe('research once, serve many', () => {
  const request = { categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro 256GB', origin: 'public' as const, research: 'wait' as const };

  test('ten visitors at once cause one search; the next thousand cause none', async () => {
    const calls = { n: 0 };
    const service = new ValuationService(store, rules, new MarketResearcher('sk-test', rules, { fetch: search([1, 2, 3, 4].map((i) => listing(i)), calls, 20), now }), null, now);
    const answers = await Promise.all(Array.from({ length: 10 }, () => service.value(request)));
    assert.equal(calls.n, 1);
    assert.ok(answers.every((answer) => answer.appraisal?.used.length === 4));
    for (let i = 0; i < 50; i += 1) await service.value({ ...request, description: 'iphone 13 pro 256 gb, good' });
    assert.equal(calls.n, 1, 'the same product, typed differently, is answered from the database');
    assert.equal((store.db.prepare('SELECT checks FROM products WHERE key = ?').get(PRO.key) as { checks: number }).checks, 60);
  });

  test('a search already running elsewhere is not started again', async () => {
    const calls = { n: 0 };
    const service = new ValuationService(store, rules, new MarketResearcher('sk-test', rules, { fetch: search([listing(1)], calls), now }), null, now);
    await service.value({ ...request, research: 'never' });
    store.db.prepare('UPDATE products SET research_started_at = ? WHERE key = ?').run(new Date().toISOString(), PRO.key);
    const answer = await service.value({ ...request, research: 'background' });
    assert.equal(answer.research, 'running');
    assert.equal(calls.n, 0);
  });

  test('past research\'s share of the day, known products are still valued and nothing is searched', async () => {
    const budget = new Budget(store, rules);
    const calls = { n: 0 };
    seed([{ priceCents: 750_000 }]);
    // Research has spent half of the US$2 day.
    budget.record('research', { model: 'gpt-5-mini', promptTokens: 0, completionTokens: 0, webSearches: 100 });
    const service = new ValuationService(store, rules, new MarketResearcher('sk-test', rules, { fetch: search([listing(1)], calls), budget, now }), budget, now);
    const answer = await service.value(request);
    assert.equal(answer.research, 'over-budget');
    assert.equal(calls.n, 0);
    assert.equal(answer.appraisal?.used.length, 1, 'what the database knows is still valued');
  });

  test('visitors get at most 30% of the day; the shop\'s own valuations the rest of research\'s half', async () => {
    const budget = new Budget(store, rules);
    budget.record('research-public', { model: 'gpt-5-mini', promptTokens: 0, completionTokens: 0, webSearches: 60 });
    const calls = { n: 0 };
    const service = new ValuationService(store, rules, new MarketResearcher('sk-test', rules, { fetch: search([listing(1)], calls), budget, now }), budget, now);
    assert.equal((await service.value(request)).research, 'over-budget');
    assert.equal((await service.value({ ...request, origin: 'whatsapp' })).research, 'done');
    assert.equal(calls.n, 1);
  });

  test('an empty search is not repeated within a day', async () => {
    const calls = { n: 0 };
    const service = new ValuationService(store, rules, new MarketResearcher('sk-test', rules, { fetch: search([], calls), now }), null, now);
    await service.value(request);
    await service.value(request);
    assert.equal(calls.n, 1);
  });
});

describe('public figures are rounded for display, and only for display', () => {
  test('rounded down to the step, never up', () => {
    assert.equal(displayAmount(967_912, 100), 'N$9,600', 'N$9,679.12 → N$9,600, not N$9,700');
    assert.equal(displayAmount(660_000, 100), 'N$6,600', 'an exact hundred stays');
    assert.equal(displayAmount(316_767, 50), 'N$3,150');
    assert.equal(displayAmount(247_500, 50), 'N$2,450');
    assert.equal(displayAmount(4_999, 50), 'N$0', 'below one step: shown as nothing, never inflated');
    assert.equal(displayAmount(-500, 50), 'N$0');
  });

  test('a range keeps its order, and collapses when both ends round together', () => {
    assert.equal(displayRange(660_000, 967_912, 100), 'N$6,600 – N$9,600');
    assert.equal(displayRange(967_912, 660_000, 100), 'N$6,600 – N$9,600');
    assert.equal(displayRange(660_010, 669_990, 100), 'N$6,600');
  });

  test('the shown loan never exceeds the calculated one', () => {
    for (let cents = 100_000; cents < 5_000_000; cents += 7_919) {
      const shown = Number(displayAmount(cents, 50).replace(/[N$,]/g, '')) * 100;
      assert.ok(shown <= cents && cents - shown < 5_000, `${cents} → ${shown}`);
    }
  });
});

describe('the WhatsApp approval uses the same engine', () => {
  test('workings, adjustments and every price behind the figure', async () => {
    seed([{ priceCents: 750_000 }, { priceCents: 780_000 }, { priceCents: 760_000 }]);
    const quotes = new QuoteService(store, rules, new EvidenceValuator(store, rules, null, null, now));
    const quote = (await quotes.quote({ categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro 256GB, good', details: 'battery 82%', origin: 'whatsapp' }))!;
    assert.ok(quote.valuation.workings.some((line) => /fair market value/.test(line)));
    assert.ok(quote.valuation.workings.some((line) => /battery 82%/.test(line)));
    assert.equal(quote.valuation.estimates.length, 3);
    assert.match(quote.valuation.basis.source, /low end of 3 prices/);
  });
});

describe('the public Value Checker', () => {
  const directory = mkdtempSync(join(tmpdir(), 'eppic-value-'));
  const web = new Store(':memory:', { mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  const calls = { n: 0 };
  const transport = new MemoryTransport();
  const OWNER = '+264811110000';
  let listings: Record<string, unknown>[] = [];
  const valuator = new EvidenceValuator(web, rules, new MarketResearcher('sk-test', rules, { fetch: (() => search(listings, calls)()) as never }), null);
  const built = buildServer({
    port: 0, whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' }, ownerPhone: '+264811110000', ownerName: 'Lukas',
    publicBaseUrl: 'https://example.test', dbPath: ':memory:', mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex'),
    anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
  } as never, { store: web, transport, valuator });
  let base = '';
  before(async () => {
    await new Promise<void>((resolve) => built.server.listen(0, resolve));
    base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
  });
  after(async () => { await built.shutdown(); web.close(); rmSync(directory, { recursive: true, force: true }); });

  let visitor = 0;
  const check = (fields: Record<string, string>, origin = 'https://example.test', ip = `10.0.0.${++visitor}`) => fetch(`${base}/value`, {
    method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip }, body: new URLSearchParams(fields),
  });
  const phone = { category: 'phones', model: 'iPhone 13 Pro', storage: '256GB', battery: '90', box: 'yes', charger: 'yes', grade: 'B' };
  const follow = async (response: Response) => {
    assert.equal(response.status, 303);
    return (await fetch(base + response.headers.get('location')!)).text();
  };

  test('the homepage leads with the value check', async () => {
    const home = await (await fetch(`${base}/`)).text();
    assert.match(home, /<h1 class="stage-title">What is your item worth\?<\/h1>/);
    assert.match(home, /Check its estimated second-hand market value, what you could borrow against it,\s+and our estimated purchase offer\./);
    assert.match(home, /Check my item’s value/);
    assert.match(home, /href="\/value\?category=phones"/);
    assert.match(home, /Come to our shop, or we can come to you\./);
    assert.match(home, /Outside Windhoek\? Contact us to discuss possible arrangements\.|discuss possible arrangements/);
    // The value check comes first; the office and collection after it.
    assert.ok(home.indexOf('Choose your item') < home.indexOf('Come to our shop, or we can come to you.'));
    const form = await (await fetch(`${base}/value?category=cars`)).text();
    assert.match(form, /Mileage \(km\)/);
    // Box and charger: Yes or No, neither chosen (Lukas, 11 December 2026).
    const phones = await (await fetch(`${base}/value?category=phones`)).text();
    assert.match(phones, /Do you have the box\?/);
    assert.match(phones, /Do you have the charger\?/);
    assert.doesNotMatch(phones, /name="(box|charger)" value="(yes|no)" required checked/, 'neither answer is chosen for them');
    assert.match(phones, /type="file"[^>]*accept="image\/jpeg,image\/png,image\/webp"/, 'photos are asked for');
    assert.doesNotMatch(phones, /ID|declaration/i.test('') ? /never/ : /name="(id|declaration|name|email)"/, 'no ID, declaration or contact details for an estimate');
    assert.match(phones, /data-busy=/, 'the button says it is checking, once');
  });

  test('box and charger must be answered; a failed check keeps every answer', async () => {
    const { box: _box, ...unanswered } = phone;
    const response = await check(unanswered);
    assert.equal(response.status, 400);
    const page = await response.text();
    assert.match(page, /Tell us whether you have the box: Yes or No\./);
    assert.match(page, /value="iPhone 13 Pro"/, 'the model they typed is still there');
    assert.match(page, /<option selected>256GB<\/option>/);
    assert.match(page, /name="charger" value="yes" required checked/);
  });

  test('a new figure goes to Lukas; the page shows the form and keeps the customer informed', async () => {
    listings = [1, 2, 3, 4].map((i) => listing(i));
    const first = await check(phone);
    const waiting = await follow(first);
    assert.ok(/Checking current prices/.test(waiting) || /checking your figure|review this when we're open/.test(waiting));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const page = await (await fetch(base + first.headers.get('location')!)).text();
    // One page: the form, filled in and editable, and the result under it.
    assert.match(page, /value="iPhone 13 Pro"/);
    assert.match(page, /Check again/);
    assert.ok(page.indexOf('Check again') < page.indexOf('id="result"'), 'the result is under the form');
    assert.match(page, /Our team is checking your figure|Our team will review this when we're open/);
    assert.doesNotMatch(page, /Estimated current market value/, 'no figure before Lukas');
    assert.doesNotMatch(page, /N\$\d/);
    assert.match(page, /Save the link to come back to it\. You don(?:'|&#39;)t have to use WhatsApp\./);
    assert.equal(calls.n, 1);

    // Lukas has it: the proposal, the commands, the buttons.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const id = /\/value\/([a-z0-9]{12})/.exec(first.headers.get('location')!)![1]!;
    const review = web.db.prepare('SELECT * FROM value_reviews WHERE check_id = ?').get(id) as { reference: string; proposed_loan_cents: number; status: string };
    assert.equal(review.status, 'pending');
    assert.ok(review.proposed_loan_cents > 0, 'the engine proposes; it decides nothing');
    const toOwner = transport.sent.filter((m) => samePhone(m.to, OWNER)).map((m) => m.body).join('\n');
    assert.match(toOwner, new RegExp(`Website value check ${review.reference}`));
    assert.match(toOwner, new RegExp(`\\*APPROVE ${review.reference}\\* to verify it`));
    assert.match(toOwner, /box: yes · charger: yes/);
    assert.equal((web.db.prepare('SELECT COUNT(*) AS n FROM price_adjustments').get() as { n: number }).n, 0, 'a proposal is never owner-verified knowledge');

    // Reloading never asks him twice.
    await fetch(base + first.headers.get('location')!);
    assert.equal((web.db.prepare('SELECT COUNT(*) AS n FROM value_reviews WHERE check_id = ?').get(id) as { n: number }).n, 1);

    const second = await check({ ...phone, grade: 'C' });
    await follow(second);
    assert.equal(calls.n, 1, 'a second visitor, same product: no search');

    // Process review T1: each check records whether the database knew the
    // item, and how long the visitor waited for an answer.
    const timing = (response: Response) => web.db.prepare('SELECT cache, duration_ms FROM value_checks WHERE id = ?')
      .get(/\/value\/([a-z0-9]{12})/.exec(response.headers.get('location')!)![1]!) as { cache: string; duration_ms: number | null };
    const miss = timing(first);
    const hit = timing(second);
    assert.equal(miss.cache, 'miss');
    assert.equal(hit.cache, 'hit');
    assert.ok(miss.duration_ms !== null && miss.duration_ms >= 0, 'the miss is timed once its answer is shown');
    assert.ok(hit.duration_ms !== null && hit.duration_ms >= 0, 'the hit is timed on its first page');
    await fetch(base + second.headers.get('location')!);
    assert.equal(timing(second).duration_ms, hit.duration_ms);
  });

  test("the owner's Prices page shows the hit rate and answer times", async () => {
    const owner = web.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
    const page = await (await fetch(`${base}/staff/${web.issueStaffToken(owner.id).token}/prices`)).text();
    assert.match(page, /Hit rate 50% \(1 of 2 checks the database already knew\)/);
    assert.match(page, /Known items: median \d+\.\d s, slowest 1 in 10 over \d+\.\d s \(1 answered\)/);
    assert.match(page, /Items that needed a search: median \d+\.\d s/);
  });

  test('the wait: WhatsApp offered after the first wait, explained after the second, at once when closed', () => {
    const asked = '2026-12-14T08:00:00.000Z'; // Monday 10:00 in Windhoek
    const at = (minutes: number) => new Date(Date.parse(asked) + minutes * 60_000);
    assert.deepEqual(reviewWaitStage(rules, asked, at(1)), { stage: 'checking', offerWhatsApp: false });
    assert.deepEqual(reviewWaitStage(rules, asked, at(3)), { stage: 'checking', offerWhatsApp: true });
    assert.deepEqual(reviewWaitStage(rules, asked, at(5)), { stage: 'explain', offerWhatsApp: true });
    // Sunday: closed, so no countdown to sit through.
    assert.deepEqual(reviewWaitStage(rules, '2026-12-13T10:00:00.000Z', new Date('2026-12-13T10:00:30.000Z')), { stage: 'closed', offerWhatsApp: true });
    assert.equal(rules.playbook.website.reviewWait.askPhoneAfterMinutes, 3, 'from the playbook');
    assert.equal(rules.playbook.website.reviewWait.explainAfterMinutes, 5);
  });

  test('Lukas verifies on WhatsApp: recorded, on the page, sent free to a customer who wrote, reused for the next', async () => {
    const response = await check({ ...phone, model: 'iPhone 14', storage: '128GB' });
    const location = response.headers.get('location')!;
    const id = /\/value\/([a-z0-9]{12})/.exec(location)![1]!;
    await fetch(base + location);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await fetch(base + location);
    const review = () => web.db.prepare('SELECT * FROM value_reviews WHERE check_id = ?').get(id) as { id: string; reference: string; status: string; loan_cents: number | null; decided_by: string | null; decided_at: string | null; phone: string | null; sent_at: string | null; created_at: string };
    const reference = review().reference;

    // Past the first wait, the page offers WhatsApp — optional.
    web.db.prepare('UPDATE value_reviews SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 4 * 60_000).toISOString(), review().id);
    const later = await (await fetch(base + location)).text();
    assert.match(later, /Get your result on WhatsApp/);
    const given = await fetch(`${base}/value/${id}/phone`, { method: 'POST', redirect: 'manual', headers: { origin: 'https://example.test', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ phone: '081 234 5678' }) });
    assert.equal(given.status, 303);
    assert.equal(review().phone, '+264812345678');
    const step = await (await fetch(base + location)).text();
    const wa = /href="(https:\/\/wa\.me\/[^"]+)"/.exec(step)![1]!.replace(/&amp;/g, '&');
    assert.match(decodeURIComponent(wa), new RegExp(`wa\\.me/264818131462\\?text=.*Value check ${reference}`));

    // They tap it and write: still being checked, said in the free window.
    const customer = '264812345678';
    const stamp = () => String(Math.floor(Date.now() / 1000));
    await built.router.handle({ from: customer, messageId: 'wamid.vc1', type: 'text', text: `Hi, please send my value check result here. Value check ${reference}`, timestamp: stamp() });
    const toCustomer = () => transport.sent.filter((m) => samePhone(m.to, customer));
    assert.match(toCustomer().at(-1)!.body, /still checking your figure/);

    // Lukas changes the pawn loan: verified at his figure, on the record.
    await built.router.handle({ from: OWNER, messageId: 'wamid.vc2', type: 'text', text: `APPROVE ${reference} 3000`, timestamp: stamp() });
    assert.equal(review().status, 'verified');
    assert.equal(review().loan_cents, 300_000);
    assert.ok(review().decided_by && review().decided_at, 'who and when');
    assert.match(toCustomer().at(-1)!.body, /Estimated current market value: \*N\$[\d,]+\.00\*/);
    assert.match(toCustomer().at(-1)!.body, /Estimated pawn loan: N\$3,000\.00/);
    assert.match(toCustomer().at(-1)!.body, /Estimated purchase offer: N\$3,750\.00/);
    assert.doesNotMatch(toCustomer().at(-1)!.body, /Lukas/, 'our team, never his name');
    assert.ok(toCustomer().every((m) => !m.template), 'never a paid template');
    assert.ok(review().sent_at);
    const memory = web.db.prepare('SELECT loan_cents, adjusted_by, attributes FROM price_adjustments ORDER BY rowid DESC LIMIT 1').get() as { loan_cents: number; adjusted_by: string; attributes: string };
    assert.equal(memory.loan_cents, 300_000, 'his figure is owner-verified knowledge');
    assert.match(memory.attributes, /"missingBox":false/);

    // The page shows it, with the answers still there, and it can be accepted.
    const verified = await (await fetch(base + location)).text();
    assert.match(verified, /Estimated current market value/);
    assert.match(verified, /N\$3,000\.00/);
    assert.match(verified, /Accept preliminary offer/);
    assert.match(verified, /value="iPhone 14"/);
    const accept = await fetch(`${base}/value/${id}/accept?option=pawn`, { redirect: 'manual' });
    assert.equal(accept.status, 200);
    const details = await accept.text();
    assert.match(details, /a loan against your .* at about N\$3,000\.00/);
    assert.match(details, /value="\+264812345678"/, 'the number already given is reused');

    // The next customer with the same phone, without its box, gets his figure
    // straight away — worked out for their condition (playbook section 3).
    const next = await follow(await check({ ...phone, model: 'iPhone 14', storage: '128GB', box: 'no' }));
    assert.match(next, /verified by our team, for the condition and accessories you gave/);
    const market = Number(/Estimated current market value<\/span>\s*<div[^>]*>N\$([\d,]+)\.00/.exec(next)![1]!.replace(/,/g, ''));
    const theirs = Number(/Estimated current market value: \*N\$([\d,]+)\.00/.exec(toCustomer().find((m) => /pawn loan/.test(m.body))!.body)![1]!.replace(/,/g, ''));
    assert.equal(market, Math.round(theirs * 0.97), 'less the playbook 3% for a missing box');
    // The N$3,000 loan he set by hand moves by the same 3%; it is not
    // recalculated away from the market value.
    const loan = Number(/Estimated pawn loan<span class="badge">Keep it<\/span><\/span><strong[^>]*>N\$([\d,]+)\.00/.exec(next)![1]!.replace(/,/g, ''));
    assert.equal(loan, 2_910);
    assert.equal(web.db.prepare('SELECT 1 FROM value_reviews WHERE check_id = (SELECT id FROM value_checks ORDER BY rowid DESC LIMIT 1)').get(), undefined, 'not sent to Lukas again');
  });

  test('a customer who never writes is never messaged; the figure waits on the page', async () => {
    const response = await check({ ...phone, model: 'Galaxy S22', storage: '256GB' });
    const location = response.headers.get('location')!;
    const id = /\/value\/([a-z0-9]{12})/.exec(location)![1]!;
    await fetch(base + location);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await fetch(base + location);
    const reference = (web.db.prepare('SELECT reference, id FROM value_reviews WHERE check_id = ?').get(id) as { reference: string; id: string });
    web.db.prepare('UPDATE value_reviews SET phone = ? WHERE id = ?').run('+264819999999', reference.id);
    const before = transport.sent.length;
    await built.router.handle({ from: OWNER, messageId: 'wamid.vc3', type: 'text', text: `APPROVE ${reference.reference} 2500`, timestamp: String(Math.floor(Date.now() / 1000)) });
    assert.equal((web.db.prepare('SELECT status FROM value_reviews WHERE id = ?').get(reference.id) as { status: string }).status, 'verified', transport.sent.slice(before).map((m) => m.body).join(' | '));
    assert.ok(transport.sent.slice(before).every((m) => !samePhone(m.to, '+264819999999')), 'outside the free window: nothing sent, nothing paid');
    assert.match(await (await fetch(base + location)).text(), /Accept preliminary offer/);
  });

  test('once the category is cleared, a passing item shows three figures at once — and acceptance', async () => {
    const owner = web.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
    web.db.prepare('INSERT INTO public_range_categories (category_slug, cleared_by, cleared_at) VALUES (?,?,?)').run('phones', owner.id, new Date().toISOString());
    const page = await follow(await check(phone));
    assert.match(page, /Estimated current market value/);
    assert.match(page, /Estimated pawn loan/);
    assert.match(page, /Estimated purchase offer/);
    assert.doesNotMatch(page.slice(page.indexOf('</style>')), /outright|Assessed value/i, 'purchase offer, never "outright"; assessed value stays internal');
    assert.match(page, /preliminary estimate, not an offer/);
    // The approved stage, and its h1 the page's only one.
    assert.equal([...page.matchAll(/<h1[^>]*>/g)].length, 1);
    assert.match(page, /<h1 class="stage-title">What is your item worth\?<\/h1>/);
    assert.match(page, /class="scan"/);

    // Display only: the page shows whole, rounded-down figures; the engine's
    // own answer for the same item keeps its exact cents, unchanged.
    const shown = /<div class="price-display price-large price-accent"[^>]*>([^<]+)</.exec(page)![1]!;
    assert.match(shown, /^N\$[\d,]+00( – N\$[\d,]+00)?$/);
    assert.doesNotMatch(page, /N\$[\d,]+\.\d{2}/, 'no cents on the public page');
    const exact = (await valuator.value({ categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro 256GB', details: 'battery 90%' }, 'public', 'never')).appraisal!;
    const low = Number(/^N\$([\d,]+)/.exec(shown)![1]!.replace(/,/g, '')) * 100;
    assert.ok(low <= exact.marketLowCents && exact.marketLowCents - low < 10_000, 'rounded down by less than N$100');
    assert.equal(exact.suggestedLoanCents, Math.round(Math.round(exact.marketLowCents * 0.75) / 2), 'the formula still runs on exact cents');

    // Accept: the contact form straight away, no second price search.
    const id = /\/value\/([a-z0-9]{12})\/accept/.exec(page)![1]!;
    const searchesBefore = (web.db.prepare('SELECT COUNT(*) AS n FROM market_evidence').get() as { n: number }).n;
    const go = await fetch(`${base}/value/${id}/accept?option=pawn`, { redirect: 'manual' });
    assert.equal(go.status, 200);
    const pawnForm = await go.text();
    assert.match(pawnForm, /a loan against your Apple iPhone 13 Pro 256GB at about N\$/, 'the recognised name, not the typed one');
    assert.match(pawnForm, /name="step" value="details"><input type="hidden" name="csrf"/);
    assert.equal((web.db.prepare('SELECT next_step FROM value_checks WHERE id = ?').get(id) as { next_step: string }).next_step, 'pawn');
    const stored = web.db.prepare('SELECT * FROM prechecks ORDER BY created_at DESC LIMIT 1').get() as { quote_loan_cents: number; quote_market_cents: number; category_slug: string };
    assert.equal(stored.category_slug, 'phones');
    assert.equal(stored.quote_loan_cents, exact.suggestedLoanCents, 'the engine\'s own figure, carried over');
    assert.equal(stored.quote_market_cents, exact.marketLowCents);
    assert.equal((web.db.prepare('SELECT COUNT(*) AS n FROM market_evidence').get() as { n: number }).n, searchesBefore, 'nothing was searched again');

    const sell = await fetch(`${base}/value/${id}/accept?option=sell`, { redirect: 'manual' });
    assert.equal(sell.status, 200);
    assert.match(await sell.text(), /to sell your Apple iPhone 13 Pro 256GB at about N\$/);
    const team = await fetch(`${base}/value/${id}/go/team`, { redirect: 'manual' });
    assert.match(decodeURIComponent(team.headers.get('location')!), /^https:\/\/wa\.me\/264818131462\?text=.*valuation for my iPhone 13 Pro 256GB\./);
  });

  test('nothing to accept before there is a figure', async () => {
    const owner = web.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
    const cleared = web.db.prepare("SELECT * FROM public_range_categories WHERE category_slug = 'phones'").get() as { cleared_by: string; cleared_at: string } | undefined;
    web.db.prepare("DELETE FROM public_range_categories WHERE category_slug = 'phones'").run();
    try {
      const page = await follow(await check({ ...phone, model: 'iPhone 12 mini' }));
      assert.doesNotMatch(page, /Accept preliminary offer/);
      const id = /\/value\/([a-z0-9]{12})/.exec(page)![1]!;
      const go = await fetch(`${base}/value/${id}/accept?option=pawn`, { redirect: 'manual' });
      assert.equal(go.status, 303);
      assert.match(go.headers.get('location')!, new RegExp(`/value/${id}#result`));
    } finally {
      web.db.prepare('INSERT OR IGNORE INTO public_range_categories (category_slug, cleared_by, cleared_at) VALUES (?,?,?)').run('phones', cleared?.cleared_by ?? owner.id, cleared?.cleared_at ?? new Date().toISOString());
    }
  });

  test('a cleared category still shows no figure for an item that fails the gate: it goes to Lukas', async () => {
    const page = await follow(await check({ ...phone, model: 'iPhone 13 Pro', battery: '' }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const settled = await (await fetch(base + /\/value\/[a-z0-9]{12}/.exec(page)![0])).text();
    assert.doesNotMatch(settled, /Estimated current market value/);
    assert.match(settled, /Our team is checking your figure|Our team will review this when we're open/);
  });

  test('nothing known and no search possible: Lukas is asked with no figure, and nothing is invented', async () => {
    listings = [];
    const page = await follow(await check({ category: 'consoles', model: 'Xbox One', grade: 'B' }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const settled = await (await fetch(base + /\/value\/[a-z0-9]{12}/.exec(page)![0])).text();
    assert.match(settled, /Our team is checking your figure|Our team will review this when we're open/);
    assert.doesNotMatch(settled, /N\$\d/);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.match(transport.sent.filter((m) => samePhone(m.to, OWNER)).map((m) => m.body).join('\n'), /\*No proposed figure\*/);
  });

  test('percentile is nearest-rank', () => {
    assert.equal(percentile([5], 90), 5);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
    assert.equal(percentile([10, 1, 9, 2, 8, 3, 7, 4, 6, 5], 90), 9);
    assert.equal(percentile([100, 200], 90), 200);
  });

  test('a visitor starts at most 3 searches a day, and checks at most 20 an hour', async () => {
    const before = calls.n;
    listings = [];
    for (let i = 0; i < 5; i += 1) await check({ category: 'tvs', model: `Brand${i}`, size: String(40 + i), panel: 'LED', grade: 'B' }, undefined, '10.9.9.9');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(calls.n - before, 3);
    for (let i = 5; i < 20; i += 1) await check({ category: 'tvs', model: 'Brand', size: '50', panel: 'LED', grade: 'B' }, undefined, '10.9.9.9');
    assert.equal((await check({ category: 'tvs', model: 'Brand', size: '50', panel: 'LED', grade: 'B' }, undefined, '10.9.9.9')).status, 429);
  });

  test('robots and other sites are turned away', async () => {
    assert.equal((await check({ ...phone, website: 'http://spam' })).status, 400);
    assert.equal((await check(phone, 'https://evil.example')).status, 403);
    assert.equal((await check({ ...phone, grade: '' })).status, 400);
  });

  // Phase 3, step 2 (Lukas, 10 December 2026): the same gate on /apply.
  const apply = async (description: string, extra: Record<string, string> = {}) => (await fetch(`${base}/apply`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ category: 'phones', variant: 'iphone', description, ...extra }),
  })).text();
  const latestPrecheck = () => web.db.prepare('SELECT quote_market_cents, quote_loan_cents, quote_buy_now_cents FROM prechecks ORDER BY rowid DESC LIMIT 1').get() as
    { quote_market_cents: number | null; quote_loan_cents: number | null; quote_buy_now_cents: number | null };
  const FULL = 'iPhone 13 Pro 256GB, good condition, battery 90%';

  test('/apply: a category not yet cleared shows no figure — the shop still keeps the engine\'s', async () => {
    const cleared = web.db.prepare('SELECT * FROM public_range_categories WHERE category_slug = ?').get('phones') as { category_slug: string; cleared_by: string; cleared_at: string; note: string | null };
    web.db.prepare('DELETE FROM public_range_categories WHERE category_slug = ?').run('phones');
    try {
      const html = await apply(FULL);
      assert.doesNotMatch(html, /N\$\s?\d/);
      assert.match(html, /Our team will value this one for you\. It(?:'|&#39;)s free/);
      const stored = latestPrecheck();
      assert.ok(stored.quote_market_cents! > 0, 'the engine\'s value is kept, for the proof of purchase rule');
      assert.equal(stored.quote_loan_cents, null);
      assert.equal(stored.quote_buy_now_cents, null);
    } finally {
      web.db.prepare('INSERT INTO public_range_categories (category_slug, cleared_by, cleared_at, note) VALUES (?,?,?,?)').run(cleared.category_slug, cleared.cleared_by, cleared.cleared_at, cleared.note ?? '');
    }
  });

  test('/apply: in a cleared category, a missing detail is asked for once, then it goes on without a figure', async () => {
    // The condition is given (the older iPhone check asks for that first);
    // the battery health, which the standards require for an iPhone, is not.
    const asked = await apply('iPhone 13 Pro 256GB, good condition');
    assert.match(asked, /please add the battery health to the description/);
    assert.match(asked, /name="details_asked" value="1"/);
    assert.doesNotMatch(asked, /N\$\s?\d/);

    const again = await apply('iPhone 13 Pro 256GB, good condition', { details_asked: '1' });
    assert.doesNotMatch(again, /please add the/, 'asked once, not in a loop');
    assert.doesNotMatch(again, /N\$\s?\d/);
    assert.match(again, /Our team will value this one/);
  });

  test('/apply: a cleared category and a passing item show the engine\'s own figures, exactly', async () => {
    const html = await apply(FULL);
    assert.match(html, /Estimated pawn loan/);
    const quote = (await new QuoteService(web, rules, valuator).quote({ categorySlug: 'phones', variant: 'iphone', description: FULL }))!;
    assert.equal(quote.publicGate.allowed, true);
    assert.ok(html.includes(formatAmount(quote.loanCents)), 'the loan the engine worked out');
    assert.ok(html.includes(formatAmount(quote.buyNowCents)));
    assert.equal(latestPrecheck().quote_loan_cents, quote.loanCents, 'and the figure the sign-up page will hold them to');
  });

  test('the WhatsApp approval figure does not depend on the gate', async () => {
    const quote = (await new QuoteService(web, rules, valuator).quote({ categorySlug: 'phones', variant: 'iphone', description: 'iPhone 13 Pro 256GB, good condition', origin: 'whatsapp' }))!;
    assert.equal(quote.publicGate.allowed, false, 'too little said for a public figure');
    assert.ok(quote.loanCents > 0, 'but the owner still sees the engine\'s suggestion');
  });
});
