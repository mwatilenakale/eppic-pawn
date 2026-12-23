/**
 * /staff/<token>/prices: prices people have seen, and what the shop sold for
 * (valuation roadmap phase 1, approved by Lukas 10 December 2026).
 *
 * Two forms:
 *
 * - Anyone on staff can add a price they saw — a Facebook Marketplace post, a
 *   dealer's window, a price a customer showed them. Facebook is only ever
 *   entered here, never collected automatically: its terms forbid that.
 * - The owner records what a listed item actually sold for. That is the
 *   strongest evidence the shop has, and it takes the item off the shop page.
 *
 * Nothing on this page approves, prices or offers anything to a customer.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Store, User } from '../store/index.ts';
import type { Rules } from '../playbook/index.ts';
import { can } from '../staff/access.ts';
import { escapeHtml as esc } from '../html.ts';
import { sameOrigin } from './origin.ts';
import { page } from './pages.ts';
import { Evidence, itemKey, type NewEvidence } from '../valuator/evidence.ts';
import { TIER } from '../valuator/standards.ts';
import type { NightlyRefresh } from '../valuator/nightly-refresh.ts';
import { Benchmark } from '../valuator/benchmark.ts';
import { Sales, SaleError } from '../book/sale.ts';
import { businessDate } from '../business-date.ts';
import { formatAmount } from '../money.ts';

const SOURCES: Record<string, { label: string; tier: 2 | 3; country: 'NA' | 'ZA' }> = {
  facebook: { label: 'Facebook Marketplace (Namibia)', tier: TIER.facebook, country: 'NA' },
  'dealer-na': { label: 'Namibian dealer or shop', tier: TIER.namibia, country: 'NA' },
  'classified-na': { label: 'Namibian classifieds website', tier: TIER.namibia, country: 'NA' },
  'listing-za': { label: 'South African listing', tier: TIER.southAfrica, country: 'ZA' },
};

export async function pricesRequest(
  req: IncomingMessage, res: ServerResponse, url: URL, store: Store, rules: Rules, publicBaseUrl: string,
  refresh: NightlyRefresh | null = null,
): Promise<boolean> {
  const match = /^\/staff\/([A-Za-z0-9_-]{20,64})\/prices(?:\/(add|sold|clear|benchmark))?$/.exec(url.pathname);
  if (!match) return false;
  const token = match[1]!;
  const user = store.staffByToken(token);
  if (!user || !can(user, 'book.chase') || !['GET', 'POST'].includes(req.method ?? '')) {
    send(res, 404, 'Not found');
    return true;
  }

  if (req.method === 'GET') {
    if (match[2]) { send(res, 404, 'Not found'); return true; }
    send(res, 200, render(store, rules, user, token, url.searchParams.get('done') ?? '', refresh), true);
    return true;
  }

  if (!match[2] || req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    send(res, 400, 'Invalid form');
    return true;
  }
  let form: URLSearchParams;
  // A pasted list of past sales is longer than one price.
  try { form = new URLSearchParams((await body(req, match[2] === 'benchmark' ? 65_536 : 8192)).toString('utf8')); }
  catch { send(res, 413, 'Too much'); return true; }
  if (form.get('csrf') !== token || !sameOrigin(req, publicBaseUrl)) { send(res, 403, 'Invalid form'); return true; }

  const problem = match[2] === 'add' ? addPrice(store, rules, user, form)
    : match[2] === 'sold' ? recordSale(store, rules, user, form)
      : match[2] === 'benchmark' ? benchmarkAction(store, rules, user, form)
        : clearCategory(store, rules, user, form);
  if (problem) { send(res, 400, problem); return true; }
  res.writeHead(303, { location: `/staff/${token}/prices?done=${match[2]}` });
  res.end();
  return true;
}

function addPrice(store: Store, rules: Rules, user: User, form: URLSearchParams): string {
  const category = rules.category(form.get('category') ?? '');
  const item = (form.get('item') ?? '').trim();
  const source = SOURCES[form.get('source') ?? ''];
  const price = amountCents(form.get('price'));
  const where = (form.get('where') ?? '').trim();
  const link = (form.get('link') ?? '').trim();
  const seen = (form.get('seen') ?? '').trim() || businessDate();

  if (!category) return 'Choose a category.';
  if (item.length < 3) return 'Describe the item: make, model, storage or year.';
  if (!source) return 'Choose where the price was seen.';
  if (!price) return 'Give the price in N$ (or rand for a South African listing).';
  if (!where && !link) return 'Say where it was seen, or paste the link.';
  if (link && !/^https?:\/\/\S+$/.test(link)) return 'The link must start with http:// or https://.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(seen) || seen > businessDate()) return 'The date seen must be today or earlier.';

  const row: NewEvidence = {
    itemKey: itemKey(category.slug, item),
    categorySlug: category.slug,
    title: item,
    priceCents: price,
    currency: source.country === 'ZA' ? 'ZAR' : 'NAD',
    kind: 'asking',
    country: source.country,
    tier: source.tier,
    condition: (form.get('condition') ?? '').trim(),
    sourceName: where || source.label,
    url: link || null,
    seenOn: seen,
    capturedBy: user.id,
    note: `entered by ${user.name}; ${source.label}`,
  };
  if (new Evidence(store).add([row]) === 0) return 'That price is already recorded.';
  store.audit({ actor: user.id, action: 'evidence.entered', entity: 'item_key', entityId: row.itemKey, details: { price: formatAmount(price), source: source.label } });
  return '';
}

function recordSale(store: Store, rules: Rules, user: User, form: URLSearchParams): string {
  if (!can(user, 'approvals.decide')) return 'Only the owner records a sale.';
  const price = amountCents(form.get('price'));
  if (!price) return 'Give the price it sold for in N$.';
  try {
    new Sales(store, rules).markSold(form.get('sale') ?? '', user, price);
    return '';
  } catch (error) {
    return error instanceof SaleError ? error.message : 'Could not record that sale.';
  }
}

/**
 * The owner's switch for public ranges, one category at a time (roadmap
 * section 8): a category shows ranges to the public only once it has passed
 * its accuracy test and he has said so. Withdrawing it is immediate.
 */
function clearCategory(store: Store, rules: Rules, user: User, form: URLSearchParams): string {
  if (!can(user, 'approvals.decide')) return 'Only the owner clears a category for public ranges.';
  const category = rules.category(form.get('category') ?? '');
  if (!category) return 'Choose a category.';
  if (form.get('action') === 'withdraw') {
    store.db.prepare('DELETE FROM public_range_categories WHERE category_slug = ?').run(category.slug);
  } else {
    if (form.get('confirm') !== 'yes') return 'Tick the box to confirm the category passed its accuracy test.';
    // Not on his word alone: the latest benchmark run must have passed it.
    if (!new Benchmark(store, rules).passed(category.slug)) {
      return `${category.label} has not passed its accuracy test. Run the benchmark on this page; a category can be cleared once its latest run passes.`;
    }
    store.db.prepare('INSERT OR REPLACE INTO public_range_categories (category_slug, cleared_by, cleared_at, note) VALUES (?,?,?,?)')
      .run(category.slug, user.id, new Date().toISOString(), (form.get('note') ?? '').trim().slice(0, 300));
  }
  store.audit({ actor: user.id, action: form.get('action') === 'withdraw' ? 'valuation.range_withdrawn' : 'valuation.range_cleared', entity: 'category', entityId: category.slug });
  return '';
}

/**
 * The accuracy benchmark (valuator/benchmark.ts): run it, add real sale
 * prices one at a time or as a pasted list, withdraw one entered wrongly.
 * Owner only — these prices decide what the public is shown.
 */
function benchmarkAction(store: Store, rules: Rules, user: User, form: URLSearchParams): string {
  if (!can(user, 'approvals.decide')) return 'Only the owner manages the accuracy benchmark.';
  const benchmark = new Benchmark(store, rules);
  const action = form.get('action');
  if (action === 'run') { benchmark.run(user.id); return ''; }
  if (action === 'withdraw') return benchmark.withdrawCase(form.get('case') ?? '', user.id) ? '' : 'That price was not found.';
  if (action === 'add') {
    const result = benchmark.addCase({
      categorySlug: form.get('category') ?? '', description: form.get('item') ?? '', details: form.get('condition') ?? '',
      realCents: amountCents(form.get('price')) ?? 0, kind: form.get('kind') === 'sold-listing' ? 'sold-listing' : 'past-sale',
      happenedOn: (form.get('date') ?? '').trim(), source: form.get('source') ?? '',
    }, user.id);
    return 'problem' in result ? result.problem : '';
  }
  if (action === 'bulk') {
    const parsed = parsePastSales(rules, form.get('rows') ?? '');
    if (parsed.problems.length) return `Nothing was saved. Fix these lines and paste again:\n${parsed.problems.join('\n')}`;
    if (parsed.rows.length === 0) return 'Paste at least one line.';
    for (const row of parsed.rows) {
      const result = benchmark.addCase({ ...row, kind: 'past-sale', source: 'pasted list' }, user.id);
      if ('problem' in result) return `Stopped at "${row.description}": ${result.problem}`;
    }
    return '';
  }
  return 'Unknown action.';
}

/**
 * A pasted list of past sales, one per line — straight from a spreadsheet
 * (tab-separated) or typed with semicolons:
 *
 *     category; item; condition; price; date sold
 *     phones; iPhone 12 128GB; good, battery 86%; 6500; 2026-10-14
 *
 * Every line is checked before anything is saved.
 */
export function parsePastSales(rules: Rules, text: string): { rows: { categorySlug: string; description: string; details: string; realCents: number; happenedOn: string }[]; problems: string[] } {
  const rows: { categorySlug: string; description: string; details: string; realCents: number; happenedOn: string }[] = [];
  const problems: string[] = [];
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  lines.forEach((line, index) => {
    const cells = (line.includes('\t') ? line.split('\t') : line.split(';')).map((cell) => cell.trim());
    if (index === 0 && /^category$/i.test(cells[0] ?? '')) return;
    const [categoryText = '', description = '', details = '', priceText = '', date = ''] = cells;
    const word = categoryText.toLowerCase().replace(/s$/, '');
    const category = rules.category(categoryText.toLowerCase())
      ?? rules.categories.find((entry) => entry.slug.replace(/s$/, '') === word || entry.label.toLowerCase().startsWith(word));
    const price = amountCents(priceText);
    const at = `line ${index + 1}`;
    if (cells.length < 5) problems.push(`${at}: needs 5 parts: category; item; condition; price; date sold`);
    else if (!category) problems.push(`${at}: "${categoryText}" is not one of ${rules.categories.map((entry) => entry.slug).join(', ')}`);
    else if (!price) problems.push(`${at}: "${priceText}" is not a price`);
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) problems.push(`${at}: the date must look like 2026-10-14`);
    else rows.push({ categorySlug: category.slug, description, details, realCents: price, happenedOn: date });
  });
  return { rows, problems };
}

/** The benchmark card: the latest result per category, and the prices it is measured against. */
function benchmarkCard(store: Store, rules: Rules, token: string, hidden: string): string {
  const benchmark = new Benchmark(store, rules);
  const latest = benchmark.latest();
  const { cases, acceptedAsSuggested } = benchmark.cases();
  const options = rules.categories.map((category) => `<option value="${esc(category.slug)}">${esc(category.label)}</option>`).join('');
  const count = (slug: string) => cases.filter((entry) => entry.categorySlug === slug).length;
  const verdictText = { pass: 'passed', fail: 'not yet', insufficient: 'too few prices' } as const;
  const pct = (value: number | null) => value === null ? 'none' : `${value}%`;

  const table = latest ? `<p class="muted">Last run ${esc(latest.at.slice(0, 16).replace('T', ' '))} UTC.${acceptedAsSuggested ? ` ${acceptedAsSuggested} approval${acceptedAsSuggested === 1 ? '' : 's'} left out because the suggested figure was taken unchanged (it would test the engine against itself).` : ''}</p>
<div class="table-box" tabindex="0" aria-label="Accuracy test results"><table class="bench-table"><thead><tr><th>Category</th><th>Real prices</th><th>Median error</th><th>Over by 20%+</th><th>Coverage</th><th>Result</th></tr></thead><tbody>
${latest.categories.map((row) => `<tr><td>${esc(row.label)}</td><td>${row.eligible} of ${row.sampleNeeded}${row.tooOld ? ` (+${row.tooOld} too old)` : ''}</td>
<td>${pct(row.medianErrorPct)} <span class="muted">≤ ${row.thresholds.maxMedianErrorPct}%</span></td>
<td>${pct(row.overvaluationRatePct)} <span class="muted">≤ ${row.thresholds.maxOvervaluationRatePct}%</span></td>
<td>${pct(row.coveragePct)} <span class="muted">≥ ${row.thresholds.minCoveragePct}%</span></td>
<td><strong>${verdictText[row.verdict]}</strong>${row.reasons.length ? `<br><span class="muted">${esc(row.reasons.join('; '))}</span>` : ''}</td></tr>`).join('')}
</tbody></table></div>` : '<p>Not run yet.</p>';

  const entered = store.db.prepare('SELECT id, category_slug, description, real_cents, happened_on, kind FROM benchmark_cases WHERE withdrawn_at IS NULL ORDER BY created_at DESC LIMIT 15').all() as { id: string; category_slug: string; description: string; real_cents: number; happened_on: string; kind: string }[];

  return `<div class="card" id="benchmark"><h2>Accuracy test</h2>
<p>Before a category shows figures to the public, the engine is tested blind against prices that really happened: our own sales, your loan decisions, and past sales you enter here. A category can be cleared only when its latest run passes. Running it is free. It doesn't search.</p>
${table}
<p class="muted">Real prices on file: ${rules.categories.map((category) => `${esc(category.label.replace(/\s*\(.*\)$/, ''))} ${count(category.slug)}`).join(' · ')}.</p>
<form method="post" action="/staff/${esc(token)}/prices/benchmark">${hidden}<input type="hidden" name="action" value="run"><button class="btn btn-primary">Run the accuracy test now</button></form>

<h3 style="margin-top:var(--space-6)">Add a past sale</h3>
<form method="post" action="/staff/${esc(token)}/prices/benchmark">${hidden}<input type="hidden" name="action" value="add">
<label for="b-category">Category</label><select class="input" id="b-category" name="category" required>${options}</select>
<label for="b-item">Item (make, model, storage or engine, year)</label><input class="input" id="b-item" name="item" required maxlength="200" placeholder="iPhone 12 128GB">
<label for="b-condition">Condition when sold</label><input class="input" id="b-condition" name="condition" maxlength="200" placeholder="good, battery 86%, box">
<label for="b-price">What it sold for (N$)</label><input class="input" id="b-price" name="price" required inputmode="numeric" placeholder="6500">
<label for="b-date">Date sold</label><input class="input" id="b-date" name="date" type="date" required>
<label for="b-kind">What it was</label><select class="input" id="b-kind" name="kind"><option value="past-sale">Something we sold</option><option value="sold-listing">A listing we saw sell</option></select>
<label for="b-source">Where (or the link)</label><input class="input" id="b-source" name="source" maxlength="300">
<button class="btn btn-secondary">Save the sale</button></form>

<h3 style="margin-top:var(--space-6)">Or paste a list</h3>
<form method="post" action="/staff/${esc(token)}/prices/benchmark">${hidden}<input type="hidden" name="action" value="bulk">
<label for="b-rows">One sale per line, straight from a spreadsheet: category, item, condition, price, date sold</label>
<textarea class="input" id="b-rows" name="rows" rows="6" placeholder="phones&#9;iPhone 12 128GB&#9;good, battery 86%&#9;6500&#9;2026-10-14"></textarea>
<p class="muted">Columns separated by tabs (copied from Excel) or semicolons. Every line is checked before anything is saved.</p>
<button class="btn btn-secondary">Save the list</button></form>

${entered.length ? `<h3 style="margin-top:var(--space-6)">Entered recently</h3><ul class="plain">${entered.map((row) => `<li><form method="post" action="/staff/${esc(token)}/prices/benchmark" style="margin:0">${hidden}<input type="hidden" name="action" value="withdraw"><input type="hidden" name="case" value="${esc(row.id)}">
${esc(row.description)} (${esc(row.category_slug)}): ${esc(formatAmount(row.real_cents))}, ${esc(row.happened_on)} <button class="btn btn-ghost withdraw-btn" style="width:auto">Withdraw</button></form></li>`).join('')}</ul>` : ''}
</div>`;
}

/** What visitors are checking, and how often the database answered without a search. */
function demand(store: Store): string {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const totals = store.db.prepare(
    `SELECT COUNT(*) AS checks, SUM(research IN ('running','done')) AS searched, SUM(next_step IS NOT NULL) AS converted FROM value_checks WHERE at >= ?`,
  ).get(since) as { checks: number; searched: number | null; converted: number | null };
  const top = store.db.prepare(
    `SELECT p.label, COUNT(*) AS n FROM value_checks v JOIN products p ON p.key = v.product_key WHERE v.at >= ? GROUP BY v.product_key ORDER BY n DESC LIMIT 8`,
  ).all(since) as { label: string; n: number }[];
  if (!totals.checks) return '<p>No Value Checker use in the last 7 days.</p>';
  const served = totals.checks - (totals.searched ?? 0);
  return `<p>${totals.checks} checks in 7 days · ${served} answered from the database without a search (${Math.round(100 * served / totals.checks)}%) · ${totals.converted ?? 0} went on to pawn, sell or ask.</p>
${speed(store, since)}
<ul class="plain">${top.map((row) => `<li>${esc(row.label)}: ${row.n}</li>`).join('')}</ul>`;
}

/**
 * How long visitors waited for an answer, split by whether the database
 * already knew the item (process review T1). Checks from before this was
 * recorded have no `cache` and are left out rather than guessed.
 */
function speed(store: Store, since: string): string {
  const rows = store.db.prepare(
    'SELECT cache, duration_ms FROM value_checks WHERE at >= ? AND cache IS NOT NULL',
  ).all(since) as { cache: 'hit' | 'miss'; duration_ms: number | null }[];
  if (!rows.length) return '<p class="muted">Answer times: none recorded yet.</p>';
  const hits = rows.filter((row) => row.cache === 'hit').length;
  const line = (cache: 'hit' | 'miss', label: string): string => {
    const times = rows.filter((row) => row.cache === cache && row.duration_ms !== null).map((row) => row.duration_ms!);
    if (!times.length) return `<li>${label}: no answers seen yet</li>`;
    return `<li>${label}: median ${seconds(percentile(times, 50))}, slowest 1 in 10 over ${seconds(percentile(times, 90))} (${times.length} answered)</li>`;
  };
  return `<p>Hit rate ${Math.round(100 * hits / rows.length)}% (${hits} of ${rows.length} checks the database already knew).</p>
<ul class="plain">${line('hit', 'Known items')}${line('miss', 'Items that needed a search')}</ul>`;
}

/** Nearest-rank percentile of a non-empty list. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1))]!;
}

function seconds(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/** What last night's refresh did, and what is lined up for tonight. Read-only. */
function refreshCard(refresh: NightlyRefresh | null): string {
  if (!refresh) return '<div class="card"><h2>Overnight price refresh</h2><p>Off: there is no AI key, so nothing can be searched.</p></div>';
  const last = refresh.lastRun();
  const due = refresh.candidates();
  const usd = (micro: number) => `US$${(micro / 1e6).toFixed(2)}`;
  const why: Record<string, string> = {
    done: 'everything due was searched', 'no-money': 'the money the day left over ran out', limit: 'the nightly limit was reached', 'no-researcher': 'search is unavailable',
  };
  const lastText = !last ? '<p>It has not run yet. It runs each night between midnight and 02:00 (Windhoek), with money the day did not use.</p>'
    : `<p>Last run ${esc(last.day)}: ${last.searched.length} of ${last.due} due product${last.due === 1 ? '' : 's'} searched,
${last.searched.reduce((sum, row) => sum + row.kept, 0)} new prices, ${usd(last.spentMicroUsd)} of ${usd(last.allowanceMicroUsd)} available. Stopped because ${esc(why[last.stoppedBecause] ?? last.stoppedBecause)}.</p>
${last.searched.length ? `<ul class="plain">${last.searched.map((row) => `<li>${esc(row.label)}: ${row.kept} new price${row.kept === 1 ? '' : 's'}${row.outcome === 'done' ? '' : ` (${esc(row.outcome)})`}</li>`).join('')}</ul>` : ''}`;
  const dueText = due.length === 0 ? '<p class="muted">Nothing is due tonight: every product asked about twice or more has recent prices, or was searched too recently to search again.</p>'
    : `<p class="muted">Due tonight, most asked about first${due.length > 10 ? ` (first 10 of ${due.length})` : ''}:</p><ul class="plain">${due.slice(0, 10).map((row) =>
      `<li>${esc(row.product.label)}: ${row.freshPrices} recent price${row.freshPrices === 1 ? '' : 's'}${row.daysLeft ? `, out of date in ${row.daysLeft} day${row.daysLeft === 1 ? '' : 's'}` : ''}</li>`).join('')}</ul>
<p class="muted">Money available tonight if nothing more is spent today: ${usd(refresh.allowance())}.</p>`;
  return `<div class="card"><h2>Overnight price refresh</h2>${lastText}${dueText}</div>`;
}

/**
 * Phone comfort for this staff page only (theme.ts is shared with the
 * public site). The page never scrolls sideways: the benchmark table
 * scrolls inside its own box, keeping every column and figure intact, and
 * long words in lists wrap. Links and the small Withdraw button get a
 * 44px tap height. Dates and amounts use tabular figures so they line up.
 */
const STAFF_PRICES_CSS = `
html, body { overflow-x: clip; }
.back-link { display: inline-flex; align-items: center; min-height: 44px; padding: 6px 2px; }
.table-box { overflow-x: auto; -webkit-overflow-scrolling: touch; max-width: 100%; border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); }
.bench-table { width: 100%; min-width: 560px; border-collapse: collapse; font-size: 14px; text-align: left; font-variant-numeric: tabular-nums; }
.table-box .bench-table th, .table-box .bench-table td { padding: 8px 10px; vertical-align: top; overflow-wrap: anywhere; }
.table-box .bench-table th { white-space: nowrap; }
.withdraw-btn { width: auto; min-height: 44px; padding: 10px 14px; margin-left: 6px; }
.price-list li { overflow-wrap: anywhere; }
.price-amount { font-variant-numeric: tabular-nums; }
.price-date { font-variant-numeric: tabular-nums; }
a.source-link { display: inline-flex; align-items: center; min-height: 44px; padding: 4px 2px; }
@media (max-width: 420px) {
  .container { padding: var(--space-3); }
  .card { padding: var(--space-4); }
}
`;

function render(store: Store, rules: Rules, user: User, token: string, done: string, refresh: NightlyRefresh | null = null): string {
  const owner = can(user, 'approvals.decide');
  const hidden = `<input type="hidden" name="csrf" value="${esc(token)}">`;
  const onSale = owner ? new Sales(store, rules).onSale() : [];
  const passed = new Set(owner ? (new Benchmark(store, rules).latest()?.categories ?? []).filter((row) => row.verdict === 'pass').map((row) => row.categorySlug) : []);
  const latest = new Evidence(store).latest(40);
  const options = rules.categories.map((category) => `<option value="${esc(category.slug)}">${esc(category.label)}</option>`).join('');
  const sources = Object.entries(SOURCES).map(([value, source]) => `<option value="${value}">${esc(source.label)}</option>`).join('');

  return page('Prices', `
<style>${STAFF_PRICES_CSS}</style>
<p><a class="back-link" href="/staff/${esc(token)}">← Today</a></p>
<h1>Prices</h1>
<p>Real prices make the suggested loans better: what things are listed for, and what we sold them for. Nothing here is shown to a customer or approves anything.</p>
${done === 'add' ? '<p class="card"><strong>Saved.</strong> That price will be used for the next valuation of the same item.</p>' : ''}
${done === 'clear' ? '<p class="card"><strong>Saved.</strong></p>' : ''}
${done === 'sold' ? '<p class="card"><strong>Sale recorded.</strong> It is off the shop page and counts as our own evidence.</p>' : ''}

<form class="card" method="post" action="/staff/${esc(token)}/prices/add">${hidden}
<h2>Add a price you've seen</h2>
<label for="category">Category</label><select class="input" id="category" name="category" required>${options}</select>
<label for="item">Item (make, model, storage or engine, year)</label><input class="input" id="item" name="item" required maxlength="200" placeholder="iPhone 13 Pro 256GB">
<label for="condition">Condition as the seller described it</label><input class="input" id="condition" name="condition" maxlength="120" placeholder="used, good, battery 88%">
<label for="price">Price (N$, or rand for a South African listing)</label><input class="input" id="price" name="price" required inputmode="numeric" placeholder="7500">
<label for="source">Where</label><select class="input" id="source" name="source" required>${sources}</select>
<label for="where">Seller or place</label><input class="input" id="where" name="where" maxlength="120" placeholder="Facebook, Windhoek phones group">
<label for="link">Link (if there is one)</label><input class="input" id="link" name="link" type="url" maxlength="500">
<label for="seen">Date seen</label><input class="input" id="seen" name="seen" type="date" value="${businessDate()}">
<button class="btn btn-primary">Save the price</button>
</form>

${done === 'benchmark' ? '<p class="card"><strong>Saved.</strong> The accuracy test below shows the latest run.</p>' : ''}
${owner ? benchmarkCard(store, rules, token, hidden) : ''}
${owner ? `<div class="card"><h2>Public value ranges</h2>
<p>A category shows visitors a value range only after it has passed its accuracy test (median error 12–15% or less, overvaluing by more than 20% in no more than 5% of cases) and you clear it here. Until then visitors see the prices we've found and are offered a free valuation by our team.</p>
${rules.categories.map((category) => {
    const cleared = store.db.prepare('SELECT cleared_at FROM public_range_categories WHERE category_slug = ?').get(category.slug) as { cleared_at: string } | undefined;
    return `<form method="post" action="/staff/${esc(token)}/prices/clear">${hidden}<input type="hidden" name="category" value="${esc(category.slug)}">
<p><strong>${esc(category.label)}</strong>: ${cleared ? `showing ranges since ${esc(cleared.cleared_at.slice(0, 10))}` : 'ranges hidden'}</p>
${cleared ? '<input type="hidden" name="action" value="withdraw"><button class="btn btn-secondary">Hide ranges again</button>'
      : passed.has(category.slug)
        ? '<label class="choice"><input type="checkbox" name="confirm" value="yes"> This category passed its accuracy test</label><button class="btn btn-secondary">Show ranges</button>'
        : '<p class="muted">Can be cleared once it passes the accuracy test above.</p>'}
</form>`;
  }).join('')}</div>
<div class="card"><h2>Value Checker, last 7 days</h2>${demand(store)}</div>
${refreshCard(refresh)}` : ''}

${owner ? `<div class="card"><h2>Record a sale</h2>${onSale.length === 0 ? '<p>Nothing is listed for sale.</p>' : onSale.map((sale) => `
<form method="post" action="/staff/${esc(token)}/prices/sold">${hidden}<input type="hidden" name="sale" value="${esc(sale.id)}">
<p><strong>${esc(sale.description || 'Item')}</strong>: listed at ${sale.listed_price_cents ? formatAmount(sale.listed_price_cents) : 'no price'}</p>
<label for="sold-${esc(sale.id)}">Sold for (N$)</label><input class="input" id="sold-${esc(sale.id)}" name="price" required inputmode="numeric">
<button class="btn btn-secondary">Mark sold</button></form>`).join('')}</div>` : ''}

<h2>Latest prices on record</h2>
${latest.length === 0 ? '<p>None yet.</p>' : `<ul class="plain price-list">${latest.map((row) => `<li><span class="price-date">${esc(row.seen_on)}</span> · <strong class="price-amount">${row.currency === 'ZAR' ? 'R' : 'N$'}${(row.price_cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}</strong> ${esc(row.kind === 'our-sale' ? 'we sold' : row.kind)} · ${esc(row.title)} · ${row.url ? `<a class="source-link" href="${esc(row.url)}" rel="noopener noreferrer nofollow">${esc(row.source_name)}</a>` : esc(row.source_name)}</li>`).join('')}</ul>`}
`, rules.playbook.whatsapp);
}

/** "7500", "N$7,500", "7 500.00" → cents; anything else → 0. */
function amountCents(raw: string | null): number {
  const cleaned = (raw ?? '').replace(/n\$|r|\s|,/gi, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return 0;
  const cents = Math.round(Number(cleaned) * 100);
  return Number.isSafeInteger(cents) && cents >= 5_000 && cents <= 500_000_000 ? cents : 0;
}

async function body(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('body-limit');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function send(res: ServerResponse, status: number, text: string, html = false): void {
  res.writeHead(status, {
    'content-type': html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  res.end(text);
}
