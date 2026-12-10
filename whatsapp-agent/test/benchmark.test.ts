/**
 * The accuracy benchmark — valuation roadmap phase 3, section 8 (approved by
 * Lukas, 10 December 2026). The engine is tested blind against prices that
 * really happened, per category, and a category may be cleared for public
 * figures only when its latest run passed.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Store } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { identify, type ProductIdentity } from '../src/valuator/identity.ts';
import { Evidence } from '../src/valuator/evidence.ts';
import { Benchmark, score, type CaseResult } from '../src/valuator/benchmark.ts';
import { NightlyRefresh } from '../src/valuator/nightly-refresh.ts';
import { ValuationService } from '../src/valuator/service.ts';
import { pricesRequest, parsePastSales } from '../src/web/prices.ts';

const rules = loadRules();
const NOW = new Date('2026-12-10T10:00:00Z');
const now = () => NOW;
const PS5 = identify('consoles', 'PlayStation 5 disc edition');

let store: Store;
let owner: string;
beforeEach(() => {
  store = new Store(':memory:');
  owner = store.ensureUser({ name: 'Owner', phone: '+264811110000', role: 'owner' }).id;
});
afterEach(() => store.close());

const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString().slice(0, 10);

/** Recent Namibian asking prices for a product. */
function listings(product: ProductIdentity, prices: number[], over: { itemId?: string; url?: (i: number) => string } = {}): void {
  new Evidence(store, now).add(prices.map((price, i) => ({
    itemKey: product.key, categorySlug: product.categorySlug, title: product.label, priceCents: price * 100, currency: 'NAD' as const,
    kind: 'asking' as const, country: 'NA' as const, tier: 2, sourceName: `Shop ${i}`, url: over.url?.(i) ?? `https://shop${i}.na/${i}`,
    seenOn: daysAgo(3 + i), capturedBy: 'test', condition: 'used', itemId: over.itemId ?? null,
  })));
}

function item(description: string, category = 'consoles'): string {
  const customer = store.upsertCustomer(`+2648100${Math.floor(Math.random() * 100000).toString().padStart(5, '0')}`, 'Customer');
  return store.createItem({ customerId: customer.id, categorySlug: category, description }).id;
}

const benchmark = () => new Benchmark(store, rules, now);

describe('the real prices it is tested against', () => {
  test('own sales, loan decisions and entered sales — one per item, and never the engine marking its own homework', () => {
    // An item we sold, which also had an approval: the sale wins.
    const sold = item('PlayStation 5 disc edition, good');
    store.db.prepare(`INSERT INTO sale_authorizations (id, item_id, created_at, updated_at, sold_price_cents, sold_at) VALUES ('s1', ?, ?, ?, 800000, ?)`).run(sold, NOW.toISOString(), NOW.toISOString(), daysAgo(10));
    const soldApproval = store.createApproval({ itemId: sold, suggestedLoanCents: 250_000 });
    store.db.prepare("UPDATE approvals SET status = 'approved', approved_loan_cents = 280000, decided_by = ?, decided_at = ? WHERE id = ?").run(owner, NOW.toISOString(), soldApproval.id);

    // Lukas changed the figure: his decision is a real price (loan × 2 ÷ 0.75).
    const changed = item('PlayStation 5 digital edition, good');
    const approval = store.createApproval({ itemId: changed, suggestedLoanCents: 200_000 });
    store.db.prepare("UPDATE approvals SET status = 'approved', approved_loan_cents = 240000, decided_by = ?, decided_at = ? WHERE id = ?").run(owner, NOW.toISOString(), approval.id);

    // He took the suggestion unchanged: left out, and counted.
    const accepted = item('Xbox Series X, good');
    const same = store.createApproval({ itemId: accepted, suggestedLoanCents: 300_000 });
    store.db.prepare("UPDATE approvals SET status = 'approved', approved_loan_cents = 300000, decided_by = ?, decided_at = ? WHERE id = ?").run(owner, NOW.toISOString(), same.id);

    // A loan from the Ledger import, with no approval behind it.
    const imported = item('Nintendo Switch OLED, good');
    const customer = store.db.prepare('SELECT customer_id FROM items WHERE id = ?').get(imported) as { customer_id: string };
    store.createLoan({ customerId: customer.customer_id, itemId: imported, principalCents: 150_000, ratePct: 30, rateRule: 'test', termDays: 30, interestCents: 45_000,
      startDate: daysAgo(20), dueDate: daysAgo(-10), graceEndsDate: daysAgo(-17), actor: owner });

    // A past sale Lukas entered.
    assert.ok('id' in benchmark().addCase({ categorySlug: 'consoles', description: 'PS5 Slim disc', details: 'good', realCents: 900_000, kind: 'past-sale', happenedOn: daysAgo(30) }, owner));

    const { cases, acceptedAsSuggested } = benchmark().cases();
    const by = (source: string) => cases.filter((entry) => entry.source === source);
    assert.deepEqual(by('own-sale').map((entry) => entry.realCents), [800_000], 'the sale, not its approval');
    assert.deepEqual(by('loan').map((entry) => entry.realCents).sort(), [400_000, 640_000], 'N$2,400 → N$6,400; N$1,500 → N$4,000');
    assert.equal(by('past-sale').length, 1);
    assert.equal(acceptedAsSuggested, 1);
    assert.equal(cases.length, 4);
  });

  test('an entered price is checked, and withdrawn rather than deleted', () => {
    const b = benchmark();
    assert.deepEqual(b.addCase({ categorySlug: 'boats', description: 'x', realCents: 100_000, kind: 'past-sale', happenedOn: daysAgo(1) }, owner), { problem: 'Choose a category.' });
    assert.ok('problem' in b.addCase({ categorySlug: 'consoles', description: 'PS5', realCents: 100_000, kind: 'past-sale', happenedOn: daysAgo(-5) }, owner), 'not in the future');
    const added = b.addCase({ categorySlug: 'consoles', description: 'PS5 disc', realCents: 700_000, kind: 'past-sale', happenedOn: daysAgo(5) }, owner) as { id: string };
    assert.equal(b.cases().cases.length, 1);
    assert.ok(b.withdrawCase(added.id, owner));
    assert.equal(b.cases().cases.length, 0);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM benchmark_cases').get() as { n: number }).n, 1, 'still on file');
  });

  test('a pasted list: from a spreadsheet or with semicolons, all checked before anything is saved', () => {
    const good = parsePastSales(rules, 'category\titem\tcondition\tprice\tdate\nphones\tiPhone 12 128GB\tgood, battery 86%\t6500\t2026-10-14\nconsole; PS5 disc; good; N$7,800; 2026-11-02');
    assert.deepEqual(good.problems, []);
    assert.deepEqual(good.rows.map((row) => [row.categorySlug, row.realCents, row.happenedOn]), [['phones', 650_000, '2026-10-14'], ['consoles', 780_000, '2026-11-02']]);
    const bad = parsePastSales(rules, 'phones; iPhone 12; good; lots; 2026-10-14\nboats; dinghy; ok; 5000; 2026-10-14\nphones; iPhone 11; good; 4000; 14/10/2026');
    assert.equal(bad.problems.length, 3);
    assert.match(bad.problems.join('\n'), /line 1: "lots" is not a price/);
    assert.match(bad.problems.join('\n'), /line 2: "boats" is not one of/);
    assert.match(bad.problems.join('\n'), /line 3: the date must look like/);
  });
});

describe('blind', () => {
  test('the engine cannot see a price that came from the item itself', () => {
    const sold = item('PlayStation 5 disc edition, good');
    // Three ordinary listings, plus the shop's own sale of this very item as tier-1 evidence.
    listings(PS5, [9000, 9200, 9400]);
    new Evidence(store, now).add([{ itemKey: PS5.key, categorySlug: 'consoles', title: PS5.label, priceCents: 300_000, currency: 'NAD', kind: 'our-sale', country: 'NA', tier: 1,
      sourceName: 'Eppic', url: null, seenOn: daysAgo(2), capturedBy: 'test', condition: 'good', itemId: sold }]);
    const result = benchmark().assess({ id: 'x', source: 'own-sale', categorySlug: 'consoles', description: 'PlayStation 5 disc edition, good', details: '', realCents: 300_000, happenedOn: daysAgo(2), itemId: sold, url: null });
    assert.equal(result.pricesUsed, 3, 'its own sale is hidden');
    assert.ok(result.fmvCents! > 700_000, 'so the answer comes from the market, not from the answer');
  });

  test('nor the very listing a sold-listing case came from', () => {
    listings(PS5, [9000, 9200, 9400, 5000], { url: (i) => i === 3 ? 'https://www.namcars.net/ps5-sold/?ref=1' : `https://shop${i}.na/${i}` });
    const result = benchmark().assess({ id: 'x', source: 'sold-listing', categorySlug: 'consoles', description: 'PS5 disc, good', details: '', realCents: 500_000, happenedOn: daysAgo(3), itemId: null, url: 'http://namcars.net/ps5-sold' });
    assert.equal(result.pricesUsed, 3);
  });

  test('a real price older than twice the freshness window is not compared with today\'s market', () => {
    listings(PS5, [9000, 9200, 9400]);
    const result = benchmark().assess({ id: 'x', source: 'past-sale', categorySlug: 'consoles', description: 'PS5 disc, good', details: '', realCents: 800_000, happenedOn: daysAgo(121), itemId: null, url: null });
    assert.equal(result.outcome, 'too-old');
  });
});

describe('scoring against the approved thresholds', () => {
  const result = (errorPct: number | null, outcome: CaseResult['outcome'] = 'covered'): CaseResult => ({
    id: 'x', source: 'past-sale', categorySlug: 'consoles', description: 'x', productKey: 'k', realCents: 100_000, happenedOn: '2026-12-01',
    outcome, fmvCents: errorPct === null ? null : 100_000 + errorPct * 1_000, errorPct, confidence: 80, gateFailures: [], pricesUsed: 3,
  });

  test('too few real prices: not a pass, whatever the errors', () => {
    const scored = score('consoles', 'Consoles', [result(1), result(-2)]);
    assert.equal(scored.verdict, 'insufficient');
    assert.match(scored.reasons[0]!, /2 of the 10 real prices needed/);
  });

  test('passes: median error within 12%, none overvalued by 20%+, coverage at least half', () => {
    const scored = score('consoles', 'Consoles', [...[-10, -5, -3, 2, 4, 6, 8, 11].map((e) => result(e)), result(null, 'gated'), result(null, 'no-evidence')]);
    assert.equal(scored.verdict, 'pass', scored.reasons.join('; '));
    assert.equal(scored.coveragePct, 80);
    assert.equal(scored.medianErrorPct, 5.5);
    assert.equal(scored.overvaluationRatePct, 0);
    assert.equal(scored.withinPct, 100);
  });

  test('fails on the error that loses money: overvaluing by more than 20%', () => {
    const scored = score('consoles', 'Consoles', [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((e) => result(e)), result(25)]);
    assert.equal(scored.verdict, 'fail');
    assert.match(scored.reasons.join(';'), /10% overvalued by more than 20% \(at most 5%\)/);
  });

  test('fails when the gate lets too few through, even if those few were right', () => {
    const scored = score('consoles', 'Consoles', [...[1, 2, 3, 4].map((e) => result(e)), ...Array.from({ length: 6 }, () => result(null, 'gated'))]);
    assert.equal(scored.verdict, 'fail');
    assert.match(scored.reasons.join(';'), /coverage 40% is under 50%/);
  });

  test('too-old prices are reported, not counted', () => {
    const scored = score('consoles', 'Consoles', [...Array.from({ length: 10 }, () => result(2)), result(null, 'too-old')]);
    assert.equal(scored.tooOld, 1);
    assert.equal(scored.eligible, 10);
  });
});

describe('a run, end to end', () => {
  /** Ten real PS5 sales close to what the engine makes of the market. */
  function tenSales(offsetPct: (i: number) => number): void {
    listings(PS5, [9000, 9100, 9200, 9300]);
    const fmv = benchmark().assess({ id: 'probe', source: 'past-sale', categorySlug: 'consoles', description: 'PlayStation 5 disc edition, good', details: '', realCents: 1, happenedOn: daysAgo(1), itemId: null, url: null });
    assert.equal(fmv.outcome, 'covered', `the probe passes the gate: ${fmv.gateFailures.join('; ')}`);
    for (let i = 0; i < 10; i += 1) {
      const real = Math.round(fmv.fmvCents! / (1 + offsetPct(i) / 100) / 100) * 100;
      benchmark().addCase({ categorySlug: 'consoles', description: 'PlayStation 5 disc edition', details: 'good', realCents: real, kind: 'past-sale', happenedOn: daysAgo(5 + i) }, owner);
    }
  }

  test('a category the engine gets right passes, and the run is kept', () => {
    tenSales((i) => [-6, -4, -2, 0, 1, 2, 3, 4, 5, 7][i]!);
    const run = benchmark().run(owner);
    const consoles = run.categories.find((row) => row.categorySlug === 'consoles')!;
    assert.equal(consoles.verdict, 'pass', consoles.reasons.join('; '));
    assert.equal(consoles.eligible, 10);
    assert.ok(benchmark().passed('consoles'));
    assert.equal(benchmark().passed('phones'), false, 'phones have no real prices yet');
    assert.equal(run.categories.find((row) => row.categorySlug === 'phones')!.verdict, 'insufficient');
    assert.equal(benchmark().latest()!.id, run.id);
  });

  test('a category it overvalues fails', () => {
    tenSales((i) => (i < 3 ? 30 : 2));
    assert.equal(benchmark().run(owner).categories.find((row) => row.categorySlug === 'consoles')!.verdict, 'fail');
    assert.equal(benchmark().passed('consoles'), false);
  });

  test('items it still needs prices for are queued for the overnight refresh', () => {
    benchmark().addCase({ categorySlug: 'consoles', description: 'Nintendo Switch OLED', details: 'good', realCents: 400_000, kind: 'past-sale', happenedOn: daysAgo(5) }, owner);
    const b = benchmark();
    b.run(owner);
    const needed = b.productsNeedingPrices();
    assert.equal(needed.length, 1);
    const refresh = new NightlyRefresh(store, new ValuationService(store, rules, null, null, now), null, now, () => b.productsNeedingPrices());
    assert.deepEqual(refresh.candidates().map((row) => row.product.key), needed, 'though nobody has asked about it');
  });
});

describe('clearing a category needs a pass', () => {
  test('the owner cannot clear a category that has not passed; once it has, he can', async () => {
    const token = store.issueStaffToken(owner).token;
    const server = createServer((req, res) => { void pricesRequest(req, res, new URL(req.url!, 'http://localhost'), store, rules, 'http://localhost'); });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    const post = (path: string, fields: Record<string, string>) => fetch(`${base}/staff/${token}/prices/${path}`, {
      method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost' },
      body: new URLSearchParams({ csrf: token, ...fields }),
    });
    try {
      let page = await (await fetch(`${base}/staff/${token}/prices`)).text();
      assert.match(page, /Accuracy test/);
      assert.match(page, /Not run yet/);
      assert.match(page, /Can be cleared once it passes the accuracy test/);
      assert.doesNotMatch(page, /Show ranges/, 'no button the server would refuse');

      const refused = await post('clear', { category: 'consoles', confirm: 'yes' });
      assert.equal(refused.status, 400);
      assert.match(await refused.text(), /has not passed its accuracy test/);
      assert.equal(store.db.prepare('SELECT 1 FROM public_range_categories').get(), undefined);

      // Ten good sales, through the paste box; then a run.
      listings(PS5, [9000, 9100, 9200, 9300]);
      const probe = new Benchmark(store, rules).assess({ id: 'p', source: 'past-sale', categorySlug: 'consoles', description: 'PlayStation 5 disc edition, good', details: '', realCents: 1, happenedOn: new Date().toISOString().slice(0, 10), itemId: null, url: null });
      const lines = Array.from({ length: 10 }, (_, i) => `consoles; PlayStation 5 disc edition; good; ${Math.round(probe.fmvCents! / 100 * (1 + (i - 5) / 100))}; ${new Date(Date.now() - (i + 2) * 86_400_000).toISOString().slice(0, 10)}`);
      assert.equal((await post('benchmark', { action: 'bulk', rows: lines.join('\n') })).status, 303);
      assert.equal((await post('benchmark', { action: 'run' })).status, 303);

      page = await (await fetch(`${base}/staff/${token}/prices`)).text();
      assert.match(page, /Consoles<\/td><td>10 of 10/);
      assert.match(page, /<strong>passed<\/strong>/);
      assert.match(page, /Show ranges/);
      assert.equal((await post('clear', { category: 'consoles', confirm: 'yes' })).status, 303);
      assert.ok(store.db.prepare("SELECT 1 FROM public_range_categories WHERE category_slug = 'consoles'").get());
    } finally {
      server.close();
    }
  });

  test('staff cannot run it or add prices to it', async () => {
    const staff = store.ensureUser({ name: 'Staff', phone: '+264811110001', role: 'inspector' });
    const token = store.issueStaffToken(staff.id).token;
    const server = createServer((req, res) => { void pricesRequest(req, res, new URL(req.url!, 'http://localhost'), store, rules, 'http://localhost'); });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    try {
      const response = await fetch(`${base}/staff/${token}/prices/benchmark`, {
        method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost' },
        body: new URLSearchParams({ csrf: token, action: 'run' }),
      });
      assert.equal(response.status, 400);
      assert.match(await response.text(), /Only the owner/);
      assert.doesNotMatch(await (await fetch(`${base}/staff/${token}/prices`)).text(), /Accuracy test/);
    } finally {
      server.close();
    }
  });
});
