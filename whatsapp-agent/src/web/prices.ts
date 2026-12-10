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
): Promise<boolean> {
  const match = /^\/staff\/([A-Za-z0-9_-]{20,64})\/prices(?:\/(add|sold))?$/.exec(url.pathname);
  if (!match) return false;
  const token = match[1]!;
  const user = store.staffByToken(token);
  if (!user || !can(user, 'book.chase') || !['GET', 'POST'].includes(req.method ?? '')) {
    send(res, 404, 'Not found');
    return true;
  }

  if (req.method === 'GET') {
    if (match[2]) { send(res, 404, 'Not found'); return true; }
    send(res, 200, render(store, rules, user, token, url.searchParams.get('done') ?? ''), true);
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

  const problem = match[2] === 'add' ? addPrice(store, rules, user, form) : recordSale(store, rules, user, form);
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
  if (!can(user, 'approvals.decide')) return `Only ${rules.playbook.ownerLabel} records a sale.`;
  const price = amountCents(form.get('price'));
  if (!price) return 'Give the price it sold for in N$.';
  try {
    new Sales(store, rules).markSold(form.get('sale') ?? '', user, price);
    return '';
  } catch (error) {
    return error instanceof SaleError ? error.message : 'Could not record that sale.';
  }
}

function render(store: Store, rules: Rules, user: User, token: string, done: string): string {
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
