/**
 * The overnight refresh (valuation roadmap phase 3, step 1): keep the prices
 * of the products people ask about fresh, with money the day did not use,
 * and never make a figure.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { identify, type ProductIdentity } from '../src/valuator/identity.ts';
import { Evidence, type NewEvidence } from '../src/valuator/evidence.ts';
import { MarketResearcher } from '../src/valuator/research.ts';
import { ValuationService } from '../src/valuator/service.ts';
import { NightlyRefresh } from '../src/valuator/nightly-refresh.ts';
import { Budget } from '../src/ai/budget.ts';
import { pricesRequest } from '../src/web/prices.ts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const rules = loadRules();
const NIGHT = new Date('2026-12-10T22:30:00Z'); // 00:30 in Windhoek
let clock = NIGHT;
const now = () => clock;

const PRO = identify('phones', 'iPhone 13 Pro 256GB');
const MINI = identify('phones', 'iPhone 13 mini 128GB');
const PS5 = identify('consoles', 'PlayStation 5 disc edition');

let store: Store;
let budget: Budget;
beforeEach(() => { clock = NIGHT; store = new Store(':memory:'); budget = new Budget(store, rules, now); });
afterEach(() => store.close());

const daysAgo = (days: number) => new Date(NIGHT.getTime() - days * 86_400_000).toISOString().slice(0, 10);

function prices(product: ProductIdentity, ages: number[]): void {
  new Evidence(store, now).add(ages.map((age, i): NewEvidence => ({
    itemKey: product.key, categorySlug: product.categorySlug, title: product.label, priceCents: 700_000 + i * 10_000, currency: 'NAD',
    kind: 'asking', country: 'NA', tier: 2, sourceName: `seller ${product.key} ${i}`, url: `https://old${i}.na/${encodeURIComponent(product.key)}`,
    seenOn: daysAgo(age), capturedBy: 'test', condition: 'used',
  })));
}

function asked(product: ProductIdentity, checks: number, visitors = 0): void {
  store.db.prepare('INSERT INTO products (key, category_slug, label, identity, created_at, checks) VALUES (?,?,?,?,?,?)')
    .run(product.key, product.categorySlug, product.label, JSON.stringify(product.fields), daysAgo(90), checks);
  for (let i = 0; i < visitors; i += 1) {
    store.db.prepare(`INSERT INTO value_checks (id, at, category_slug, description, attributes, product_key, client_hash, research, outcome)
      VALUES (?,?,?,?,'{}',?,?,'not-needed','prices')`).run(`${product.key}-${i}`, daysAgo(3), product.categorySlug, product.label, product.key, `visitor-${i}`);
  }
}

/** A web search that answers with fresh listings for whatever product was asked about. */
function search(calls: { n: number; asked: string[] }, empty = false) {
  return async (_url: unknown, init?: { body?: string }): Promise<Response> => {
    calls.n += 1;
    const body = JSON.parse(String(init?.body ?? '{}')) as { input?: unknown };
    const text = JSON.stringify(body.input ?? '');
    const title = text.includes('PlayStation') ? 'PlayStation 5 Disc Edition' : /mini/i.test(text) ? 'iPhone 13 mini 128GB' : 'iPhone 13 Pro 256GB';
    calls.asked.push(title);
    const listings = empty ? [] : [1, 2, 3].map((i) => ({
      title, price: 7000 + i * 300, currency: 'NAD', kind: 'asking', url: `https://new${i}-${calls.n}.na/item`, seller: `Shop ${i}`,
      country: 'NA', condition: 'used', listed_on: daysAgo(2), mileage_km: null, year: null,
    }));
    return new Response(JSON.stringify({
      output: [
        { type: 'web_search_call', action: { sources: listings.map((l) => ({ url: l.url })) } },
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ listings, note: '' }) }] },
      ],
      usage: { input_tokens: 20_000, output_tokens: 1_500 },
    }), { status: 200 });
  };
}

function setup(options: { empty?: boolean } = {}) {
  const calls = { n: 0, asked: [] as string[] };
  const researcher = new MarketResearcher('sk-test', rules, { fetch: search(calls, options.empty) as never, budget, now });
  const service = new ValuationService(store, rules, researcher, budget, now);
  return { calls, service, refresh: new NightlyRefresh(store, service, budget, now) };
}

describe('what is refreshed', () => {
  test('products asked about, whose prices are going stale — most demand first', () => {
    asked(PRO, 4, 3); prices(PRO, [50, 52, 55]); // phones go stale at 60 days; 50 is past 75% of it
    asked(MINI, 2); prices(MINI, [48, 49]); // already fewer than three recent
    asked(PS5, 9); prices(PS5, [5, 6, 7]); // fresh: not due
    const { refresh } = setup();
    const due = refresh.candidates();
    assert.deepEqual(due.map((row) => row.product.key), [PRO.key, MINI.key], 'visitors count most');
    assert.equal(due[0]!.daysLeft, 5);
    assert.equal(due[1]!.daysLeft, 0);
  });

  test('not: asked about once, a loose identity, or searched within the day', () => {
    asked(PRO, 1); prices(PRO, [50, 52, 55]);
    store.db.prepare('INSERT INTO products (key, category_slug, label, identity, created_at, checks) VALUES (?,?,?,?,?,?)')
      .run('phones|some phone', 'phones', 'some phone', '{}', daysAgo(90), 8);
    asked(MINI, 5); prices(MINI, [50, 51, 52]);
    store.db.prepare('UPDATE products SET researched_at = ? WHERE key = ?').run(new Date(NIGHT.getTime() - 3_600_000).toISOString(), MINI.key);
    assert.deepEqual(setup().refresh.candidates(), []);
  });

  test('a product whose last search found nothing waits a week', () => {
    asked(MINI, 5);
    store.db.prepare('UPDATE products SET researched_at = ? WHERE key = ?').run(new Date(NIGHT.getTime() - 3 * 86_400_000).toISOString(), MINI.key);
    store.db.prepare(`INSERT INTO audit_log (id, at, actor, action, entity, entity_id, details) VALUES ('a1', ?, 'agent', 'evidence.researched', 'item_key', ?, '{"found":0,"kept":0}')`)
      .run(new Date(NIGHT.getTime() - 3 * 86_400_000).toISOString(), MINI.key);
    assert.deepEqual(setup().refresh.candidates(), []);
    clock = new Date(NIGHT.getTime() + 5 * 86_400_000);
    assert.equal(setup().refresh.candidates().length, 1, 'after a week it is tried again');
  });
});

describe('what it may spend', () => {
  test('half the day at most, when the day has spent nothing', () => {
    assert.equal(setup().refresh.allowance(), 1_000_000);
  });

  test('only what the day left, less a reserve for a late customer', () => {
    budget.record('conversation', { model: 'gpt-5-mini', promptTokens: 0, completionTokens: 0, webSearches: 150 }); // US$1.50
    assert.equal(setup().refresh.allowance(), 200_000, 'US$2 × 85% − US$1.50');
  });

  test('nothing when the month is ahead of its pace', () => {
    // US$20 spent by the 10th: more than 10/31 of the US$60 month.
    clock = new Date('2026-12-01T10:00:00Z');
    budget.record('conversation', { model: 'gpt-5-mini', promptTokens: 0, completionTokens: 0, webSearches: 2_000 });
    clock = NIGHT;
    assert.equal(setup().refresh.allowance(), 0);
  });
});

describe('a night', () => {
  test('runs only in the last two hours of the budget day, and once', async () => {
    asked(PRO, 4, 2); prices(PRO, [50, 52, 55]);
    clock = new Date('2026-12-10T15:00:00Z');
    let { refresh, calls } = setup();
    assert.equal(refresh.due(), false, 'not during the day');

    clock = NIGHT;
    ({ refresh, calls } = setup());
    assert.equal(refresh.due(), true);
    const report = (await refresh.run())!;
    assert.equal(calls.n, 1);
    assert.deepEqual(report.searched.map((row) => [row.label, row.outcome, row.kept]), [[PRO.label, 'done', 3]]);
    assert.equal(report.stoppedBecause, 'done');
    assert.ok(report.spentMicroUsd > 0 && report.spentMicroUsd <= report.allowanceMicroUsd);
    assert.equal(budget.spentTodayOn(['research-refresh']), report.spentMicroUsd, 'charged to its own purpose');

    assert.equal(refresh.due(), false, 'done for tonight');
    assert.equal(await refresh.run(), null);
    assert.equal(calls.n, 1, 'no second search');
    assert.deepEqual(refresh.candidates(), [], 'and the product is fresh again');
    assert.equal(refresh.lastRun()!.searched.length, 1, 'the report is kept for the Prices page');
  });

  test('the next visitor is answered from the refreshed prices, without a search', async () => {
    asked(PRO, 4, 2); prices(PRO, [50, 52, 55]);
    const { refresh, service, calls } = setup();
    await refresh.run();
    const answer = await service.value({ categorySlug: 'phones', variant: null, description: 'iPhone 13 Pro 256GB', details: 'battery 90%, good', origin: 'public', research: 'wait' });
    assert.equal(answer.research, 'not-needed');
    assert.equal(calls.n, 1);
    assert.ok(answer.appraisal!.used.some((row) => row.row.url?.startsWith('https://new')));
  });

  test('stops when the spare money is gone, before starting a search it cannot afford', async () => {
    asked(PRO, 4, 2); prices(PRO, [50, 52, 55]);
    asked(MINI, 3); prices(MINI, [50, 51]);
    budget.record('conversation', { model: 'gpt-5-mini', promptTokens: 0, completionTokens: 0, webSearches: 165 }); // US$1.65 → US$0.05 left
    const { refresh, calls } = setup();
    const report = (await refresh.run())!;
    assert.equal(calls.n, 0);
    assert.equal(report.stoppedBecause, 'no-money');
    assert.equal(report.due, 2);
  });

  test('a search that finds nothing adds nothing — no figure is made', async () => {
    asked(MINI, 3); prices(MINI, [70, 72]);
    const { refresh, service } = setup({ empty: true });
    const report = (await refresh.run())!;
    assert.deepEqual(report.searched.map((row) => row.kept), [0]);
    assert.equal(new Evidence(store, now).usable(MINI.key, 'phones').length, 2, 'only the old prices');
    const answer = await service.value({ categorySlug: 'phones', variant: null, description: 'iPhone 13 mini 128GB', origin: 'public', research: 'never' });
    assert.equal(answer.rangeAllowed, false);
  });

  test('the owner sees last night and tonight on the Prices page', async () => {
    asked(PRO, 4, 2); prices(PRO, [50, 52, 55]);
    asked(MINI, 3); prices(MINI, [50, 51]);
    const { refresh } = setup();
    const owner = store.ensureUser({ name: 'Owner', phone: '+264811110000', role: 'owner' });
    const token = store.issueStaffToken(owner.id).token;
    const server = createServer((req, res) => {
      void pricesRequest(req, res, new URL(req.url!, 'http://localhost'), store, rules, 'http://localhost', refresh);
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    try {
      let html = await (await fetch(`${base}/staff/${token}/prices`)).text();
      assert.match(html, /Overnight price refresh/);
      assert.match(html, /It has not run yet/);
      assert.match(html, /Due tonight/);
      assert.match(html, /Apple iPhone 13 Pro 256GB: 3 recent prices, out of date in 5 days/);

      await refresh.run();
      html = await (await fetch(`${base}/staff/${token}/prices`)).text();
      const card = /Overnight price refresh<\/h2>([\s\S]*?)<\/div>/.exec(html)![1]!.replace(/\s+/g, ' ');
      assert.match(card, /Last run 2026-12-10: 2 of 2 due products searched, 6 new prices/);
      assert.match(card, /Nothing is due tonight/);
    } finally {
      server.close();
    }
  });

  test('listings for a different model are not kept for this one', async () => {
    asked(MINI, 3); prices(MINI, [70, 72]);
    const calls = { n: 0, asked: [] as string[] };
    // A search that answers every question with iPhone 13 Pro listings.
    const wrong = async (url: unknown, init?: { body?: string }) => search(calls)(url, { body: '{"input":"iPhone 13 Pro"}' });
    const service = new ValuationService(store, rules, new MarketResearcher('sk-test', rules, { fetch: wrong as never, budget, now }), budget, now);
    const report = (await new NightlyRefresh(store, service, budget, now).run())!;
    assert.equal(calls.n, 1);
    assert.deepEqual(report.searched.map((row) => row.kept), [0], 'a Pro is not a mini');
  });

  test('shares the lock: a product a visitor is searching is not searched twice', async () => {
    asked(PRO, 4, 2); prices(PRO, [50, 52, 55]);
    store.db.prepare('UPDATE products SET research_started_at = ? WHERE key = ?').run(new Date(NIGHT.getTime() - 30_000).toISOString(), PRO.key);
    const { refresh, calls } = setup();
    const report = (await refresh.run())!;
    assert.equal(calls.n, 0);
    assert.notEqual(report.searched[0]!.outcome, 'done');
  });
});
