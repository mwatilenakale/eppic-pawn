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
  const match = /^\/staff\/([A-Za-z0-9_-]{20,64})\/prices(?:\/(add|sold|clear))?$/.exec(url.pathname);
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
  try { form = new URLSearchParams((await body(req, 8192)).toString('utf8')); }
  catch { send(res, 413, 'Too much'); return true; }
  if (form.get('csrf') !== token || !sameOrigin(req, publicBaseUrl)) { send(res, 403, 'Invalid form'); return true; }

  const problem = match[2] === 'add' ? addPrice(store, rules, user, form)
    : match[2] === 'sold' ? recordSale(store, rules, user, form)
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
    store.db.prepare('INSERT OR REPLACE INTO public_range_categories (category_slug, cleared_by, cleared_at, note) VALUES (?,?,?,?)')
      .run(category.slug, user.id, new Date().toISOString(), (form.get('note') ?? '').trim().slice(0, 300));
  }
  store.audit({ actor: user.id, action: form.get('action') === 'withdraw' ? 'valuation.range_withdrawn' : 'valuation.range_cleared', entity: 'category', entityId: category.slug });
  return '';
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
<ul class="plain">${top.map((row) => `<li>${esc(row.label)} — ${row.n}</li>`).join('')}</ul>`;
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
${last.searched.length ? `<ul class="plain">${last.searched.map((row) => `<li>${esc(row.label)} — ${row.kept} new price${row.kept === 1 ? '' : 's'}${row.outcome === 'done' ? '' : ` (${esc(row.outcome)})`}</li>`).join('')}</ul>` : ''}`;
  const dueText = due.length === 0 ? '<p class="muted">Nothing is due tonight: every product asked about twice or more has recent prices, or was searched too recently to search again.</p>'
    : `<p class="muted">Due tonight, most asked about first${due.length > 10 ? ` (first 10 of ${due.length})` : ''}:</p><ul class="plain">${due.slice(0, 10).map((row) =>
      `<li>${esc(row.product.label)} — ${row.freshPrices} recent price${row.freshPrices === 1 ? '' : 's'}${row.daysLeft ? `, stale in ${row.daysLeft} day${row.daysLeft === 1 ? '' : 's'}` : ''}</li>`).join('')}</ul>
<p class="muted">Money available tonight if nothing more is spent today: ${usd(refresh.allowance())}.</p>`;
  return `<div class="card"><h2>Overnight price refresh</h2>${lastText}${dueText}</div>`;
}

function render(store: Store, rules: Rules, user: User, token: string, done: string, refresh: NightlyRefresh | null = null): string {
  const owner = can(user, 'approvals.decide');
  const hidden = `<input type="hidden" name="csrf" value="${esc(token)}">`;
  const onSale = owner ? new Sales(store, rules).onSale() : [];
  const latest = new Evidence(store).latest(40);
  const options = rules.categories.map((category) => `<option value="${esc(category.slug)}">${esc(category.label)}</option>`).join('');
  const sources = Object.entries(SOURCES).map(([value, source]) => `<option value="${value}">${esc(source.label)}</option>`).join('');

  return page('Prices', `
<p><a href="/staff/${esc(token)}">← Today</a></p>
<h1>Prices</h1>
<p>Real prices — what things are listed for, and what we sold for — make the suggested loans better. Nothing here is shown to a customer or approves anything.</p>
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
<label for="where">Seller or place</label><input class="input" id="where" name="where" maxlength="120" placeholder="Facebook — Windhoek phones group">
<label for="link">Link (if there is one)</label><input class="input" id="link" name="link" type="url" maxlength="500">
<label for="seen">Date seen</label><input class="input" id="seen" name="seen" type="date" value="${businessDate()}">
<button class="btn btn-primary">Save the price</button>
</form>

${owner ? `<div class="card"><h2>Public value ranges</h2>
<p>A category shows visitors a value range only after it has passed its accuracy test (median error 12–15% or less, overvaluing by more than 20% in no more than 5% of cases) and you clear it here. Until then visitors see the prices we've found and are offered a free valuation by our team.</p>
${rules.categories.map((category) => {
    const cleared = store.db.prepare('SELECT cleared_at FROM public_range_categories WHERE category_slug = ?').get(category.slug) as { cleared_at: string } | undefined;
    return `<form method="post" action="/staff/${esc(token)}/prices/clear">${hidden}<input type="hidden" name="category" value="${esc(category.slug)}">
<p><strong>${esc(category.label)}</strong> — ${cleared ? `showing ranges since ${esc(cleared.cleared_at.slice(0, 10))}` : 'ranges hidden'}</p>
${cleared ? '<input type="hidden" name="action" value="withdraw"><button class="btn btn-secondary">Hide ranges again</button>'
      : '<label class="choice"><input type="checkbox" name="confirm" value="yes"> This category passed its accuracy test</label><button class="btn btn-secondary">Show ranges</button>'}
</form>`;
  }).join('')}</div>
<div class="card"><h2>Value Checker, last 7 days</h2>${demand(store)}</div>
${refreshCard(refresh)}` : ''}

${owner ? `<div class="card"><h2>Record a sale</h2>${onSale.length === 0 ? '<p>Nothing is listed for sale.</p>' : onSale.map((sale) => `
<form method="post" action="/staff/${esc(token)}/prices/sold">${hidden}<input type="hidden" name="sale" value="${esc(sale.id)}">
<p><strong>${esc(sale.description || 'Item')}</strong> — listed at ${sale.listed_price_cents ? formatAmount(sale.listed_price_cents) : 'no price'}</p>
<label for="sold-${esc(sale.id)}">Sold for (N$)</label><input class="input" id="sold-${esc(sale.id)}" name="price" required inputmode="numeric">
<button class="btn btn-secondary">Mark sold</button></form>`).join('')}</div>` : ''}

<h2>Latest prices on record</h2>
${latest.length === 0 ? '<p>None yet.</p>' : `<ul class="plain">${latest.map((row) => `<li>${esc(row.seen_on)} · <strong>${row.currency === 'ZAR' ? 'R' : 'N$'}${(row.price_cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}</strong> ${esc(row.kind === 'our-sale' ? 'we sold' : row.kind)} · ${esc(row.title)} · ${row.url ? `<a href="${esc(row.url)}" rel="noopener noreferrer nofollow">${esc(row.source_name)}</a>` : esc(row.source_name)}</li>`).join('')}</ul>`}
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
