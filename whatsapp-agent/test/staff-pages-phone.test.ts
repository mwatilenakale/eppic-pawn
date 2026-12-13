/**
 * The staff pages on a phone (390x844): no sideways scroll of the page,
 * wide tables scroll inside their own box, what needs an answer today
 * comes first, tap targets are at least 44px high, and dates and money
 * stay readable. Every figure, link, form and permission check is the
 * page's own — this only pins the presentation around them.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey, type User } from '../src/store/index.ts';
import { DashboardQuery } from '../src/dashboard/index.ts';
import { dashboardPage } from '../src/web/dashboard.ts';
import { pricesRequest } from '../src/web/prices.ts';
import { Benchmark } from '../src/valuator/benchmark.ts';
import { Evidence } from '../src/valuator/evidence.ts';
import { identify } from '../src/valuator/identity.ts';
import type { Dashboard } from '../src/dashboard/index.ts';

const rules = loadRules();
const hex = (n: number) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-' + String(n).padStart(12, '0');

let store: Store;
let owner: User;
let dash: Dashboard;

beforeEach(() => {
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-phone-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  });
  owner = store.ensureUser({ name: 'Lukas Sample', phone: '+264811110000', role: 'owner' });
  // A made-up day: something waiting on Lukas, one failed message, a loan
  // in the book — enough to see the ordering and the money/date formatting.
  const base = new DashboardQuery(store, rules).read();
  dash = {
    ...base,
    inboundNeedingReview: { failed: 1, unfinished: 1 },
    awaitingDecision: [{
      itemId: hex(1), reference: 'K7Q2', customerName: 'Aina Shipanga', customerPhone: '+264 81 234 5678',
      description: 'Toyota Corolla Quest 1.8 Exclusive, 2019, 142,000 km, manual', category: 'Cars',
      waitingHours: 5, missingDocuments: ['copy of ID'], unansweredQuestions: 2, waived: [], photos: ['battery'],
    }],
    today: { ...base.today, date: '2026-12-13', started: 4 },
    book: { ...base.book, outOnLoanCents: 185_450_00, activeLoans: 23 },
    dueThisWeek: [{
      loan: {
        id: hex(11), customer_id: hex(511), item_id: hex(911), principal_cents: 3750_00, rate_pct: 29,
        rate_rule: 'standard', term_days: 30, interest_cents: 1087_50, start_date: '2026-11-13',
        due_date: '2026-12-17', grace_ends_date: '2026-12-21', status: 'active',
      },
      customer: { id: hex(511), phone: '+264810000000', name: 'Aina Shipanga', id_number: null, created_at: '2026-01-01' },
      owedCents: 3750_00, daysPastDue: -4, daysPastGrace: 0,
    }],
  };
});

afterEach(() => store.close());

describe('dashboard on a phone', () => {
  test('unhandled messages come before the day list, not after the book', () => {
    const html = dashboardPage(dash, 'Lukas Sample', true);
    const failedAt = html.indexOf('Messages that did not go through');
    const todayAt = html.indexOf('<h1>Today</h1>');
    const bookAt = html.indexOf('The book');
    assert.ok(failedAt > -1, 'the failed-message warning is shown');
    assert.ok(failedAt < todayAt, 'it is ahead of everything that needs an answer');
    assert.ok(failedAt < bookAt);
  });

  test('a quiet day shows no warning section at all', () => {
    const quiet = { ...dash, inboundNeedingReview: { failed: 0, unfinished: 0 } };
    const html = dashboardPage(quiet, 'Lukas Sample', true);
    assert.doesNotMatch(html, /Messages that did not go through/);
    assert.match(html, /<h1>Today<\/h1>/);
  });

  test('the page guards against sideways scroll and small tap targets', () => {
    const html = dashboardPage(dash, 'Lukas Sample', true, '/staff/token/inspect');
    assert.match(html, /overflow-x: clip/, 'the page itself never scrolls sideways');
    assert.match(html, /min-height: 44px/, 'links on the page get a 44px tap height');
    assert.match(html, /queue-link/, 'the inspection queue link keeps its href');
    assert.match(html, /href="\/staff\/token\/inspect"/);
  });

  test('money and due dates in the book are marked tabular and kept whole', () => {
    const html = dashboardPage(dash, 'Lukas Sample', true);
    assert.match(html, /class="row-when amount">N\$3,750\.00</);
    assert.match(html, /<span class="date">2026-12-17<\/span>/);
    assert.match(html, /font-variant-numeric: tabular-nums/);
    assert.match(html, /white-space: nowrap/, 'a date never breaks across lines');
  });

  test('no figure or permission changed: the totals still gate on the flag', () => {
    const withTotals = dashboardPage(dash, 'Lukas Sample', true);
    const without = dashboardPage(dash, 'Lukas Sample', false);
    assert.match(withTotals, /N\$185,450\.00/);
    assert.doesNotMatch(without, /out on loan/i);
    assert.match(without, /Waiting on Lukas/);
    assert.match(without, /Aina Shipanga/);
  });
});

describe('prices on a phone', () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl = '';
  let token = '';

  beforeEach(async () => {
    token = store.issueStaffToken(owner.id).token;
    // One benchmark run with a figure in every column, so the table that
    // must not squeeze columns is really there.
    const now = () => new Date('2026-12-13T10:00:00Z');
    const ps5 = identify('consoles', 'PlayStation 5 disc edition');
    const daysAgo = (d: number) => new Date(now().getTime() - d * 86_400_000).toISOString().slice(0, 10);
    new Evidence(store, now).add([9000, 9100, 9200, 9300].map((p, i) => ({
      itemKey: ps5.key, categorySlug: 'consoles', title: ps5.label, priceCents: p * 100, currency: 'NAD' as const,
      kind: 'asking' as const, country: 'NA' as const, tier: 2 as const, sourceName: `Shop ${i}`, url: `https://shop${i}.na/${i}`,
      seenOn: daysAgo(3 + i), capturedBy: 'test', condition: 'used',
    })));
    const bm = new Benchmark(store, rules, now);
    const probe = bm.assess({ id: 'p', source: 'past-sale', categorySlug: 'consoles', description: 'PlayStation 5 disc edition, good', details: '', realCents: 1, happenedOn: daysAgo(1), itemId: null, url: null });
    assert.ok(probe.fmvCents, 'the probe prices a PS5 from the seeded listings');
    for (let i = 0; i < 10; i += 1) {
      const off = [-6, -4, -2, 0, 1, 2, 3, 4, 5, 7][i]!;
      const real = Math.round(probe.fmvCents / (1 + off / 100) / 100) * 100;
      bm.addCase({ categorySlug: 'consoles', description: 'PlayStation 5 disc edition', details: 'good', realCents: real, kind: 'past-sale', happenedOn: daysAgo(5 + i) }, owner.id);
    }
    bm.addCase({ categorySlug: 'phones', description: 'iPhone 13 128GB', details: 'good, battery 88%', realCents: 650_000, kind: 'past-sale', happenedOn: daysAgo(6) }, owner.id);
    bm.run(owner.id);
    new Evidence(store, now).add([{
      itemKey: 'sample-car', categorySlug: 'cars', title: 'Toyota Corolla Quest 2019', priceCents: 215_000_00,
      currency: 'NAD' as const, kind: 'asking' as const, country: 'NA' as const, tier: 2 as const, sourceName: 'Example dealer',
      url: 'https://example.na/corolla', seenOn: daysAgo(1), capturedBy: 'test', condition: '142,000 km',
    }]);

    server = createServer((req, res) => {
      void pricesRequest(req, res, new URL(req.url!, 'http://localhost'), store, rules, 'http://localhost');
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const fetchPage = async () => (await fetch(`${baseUrl}/staff/${token}/prices`)).text();

  test('the benchmark table scrolls inside its own box, figures intact', async () => {
    const html = await fetchPage();
    assert.match(html, /class="table-box"/, 'the table sits in a scrollable box');
    assert.match(html, /class="bench-table"/);
    assert.match(html, /min-width: 560px/, 'columns keep their width and scroll instead of squeezing');
    assert.match(html, /<th>Category<\/th><th>Real prices<\/th><th>Median error<\/th><th>Over by 20%\+<\/th><th>Coverage<\/th><th>Result<\/th>/);
    assert.match(html, /Consoles<\/td><td>10 of 10<\/td>/, 'the same figures as before');
    assert.match(html, /overflow-x: auto/);
    assert.doesNotMatch(html, /style="overflow-x:auto"/, 'no bare inline overflow wrapper left');
  });

  test('page links and the Withdraw button are 44px tap targets, forms unchanged', async () => {
    const html = await fetchPage();
    assert.match(html, /class="back-link" href="\/staff\/[^"]+"/, 'the back link keeps its destination');
    assert.match(html, /\.back-link \{[^}]*min-height: 44px/);
    assert.match(html, /\.source-link \{[^}]*min-height: 44px/);
    assert.match(html, /class="btn btn-ghost withdraw-btn"/);
    assert.match(html, /\.withdraw-btn \{[^}]*min-height: 44px/);
    assert.doesNotMatch(html, /min-height:0/, 'no tap target is shrunk below the minimum');
    // The forms, fields and permissions around them are untouched.
    for (const name of ['category', 'item', 'condition', 'price', 'source', 'where', 'link', 'seen']) {
      assert.match(html, new RegExp(`name="${name}"`), `the add-price form still has its ${name} field`);
    }
    assert.match(html, /action="\/staff\/[^"]+\/prices\/add"/);
    assert.match(html, /action="\/staff\/[^"]+\/prices\/benchmark"/);
    assert.match(html, /name="csrf"/);
  });

  test('dates and money in the latest prices are tabular and whole', async () => {
    const html = await fetchPage();
    assert.match(html, /class="price-date">\d{4}-\d{2}-\d{2}<\/span>/);
    assert.match(html, /class="price-amount">N\$215,000<\/strong>/);
    assert.match(html, /\.price-amount \{ font-variant-numeric: tabular-nums/);
    assert.match(html, /class="source-link" href="https:\/\/example\.na\/corolla"/);
  });

  test('staff who are not the owner still get no owner-only cards', async () => {
    const staff = store.ensureUser({ name: 'Petrus', phone: '+264811112222', role: 'inspector' });
    const staffToken = store.issueStaffToken(staff.id).token;
    server.close();
    server = createServer((req, res) => {
      void pricesRequest(req, res, new URL(req.url!, 'http://localhost'), store, rules, 'http://localhost');
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
    const html = await fetch(`${baseUrl}/staff/${staffToken}/prices`).then((r) => r.text());
    assert.doesNotMatch(html, /Accuracy test/);
    assert.doesNotMatch(html, /Public value ranges/);
    assert.match(html, /Add a price you've seen/);
  });
});
