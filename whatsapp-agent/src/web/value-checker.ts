/**
 * The public Value Checker (Lukas, 10 December 2026: "establish EPPIC as a
 * public asset valuation platform ... the homepage must prominently feature
 * a powerful, free public Value Checker").
 *
 * What a visitor gets depends on what the shop can honestly say:
 *
 * - **A range** — market value, what they could borrow, what we would pay
 *   outright — only when the category has passed its accuracy test and Lukas
 *   has cleared it, and this item passes the confidence gate (roadmap
 *   sections 6 and 8). Labelled non-binding.
 * - **The prices on record**, as asking prices seen online, with their links
 *   and dates, when there is evidence but no range may be shown yet. Facts,
 *   not a valuation.
 * - **Nothing made up**, when there is not enough evidence: the visitor is
 *   told so and offered a free valuation by the team.
 *
 * Every result offers the next step — borrow against it, sell it to us, or
 * ask the team — which is how a visitor becomes a customer.
 *
 * Cost control: the engine (service.ts) serves every product it already
 * knows from the database at no cost. A visitor may run 20 checks an hour
 * but start at most 3 new searches a day, and all visitors together at most
 * 30% of the day's AI budget. With the budget spent, known products are
 * still valued exactly as before.
 */

import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Rules } from '../playbook/index.ts';
import type { Store } from '../store/index.ts';
import { escapeHtml as esc } from '../html.ts';
import { page } from './pages.ts';
import { sameOrigin } from './origin.ts';
import type { ValuationService, ValuationAnswer } from '../valuator/service.ts';
import { GRADE_LABELS, type Grade, type ItemAttributes } from '../valuator/condition.ts';
import { PUBLIC_LIMITS } from '../valuator/standards.ts';
import { valuationFrom } from '../valuator/quotes.ts';
import { evaluatePrecheck } from './precheck.ts';
import { heroStage, PHONE_SCAN } from './illustrations.ts';

/** Above this many checks an hour from everyone together, the site answers from the database only. */
const SITE_CHECKS_PER_HOUR = 1_000;
/** How long the waiting page keeps refreshing before it says the search is taking too long. */
const WAIT_SECONDS = 150;

interface CheckRow {
  id: string;
  at: string;
  category_slug: string;
  description: string;
  attributes: string;
  product_key: string;
  client_hash: string;
  research: string;
  outcome: string;
}

export interface ValueCheckerOptions {
  store: Store;
  rules: Rules;
  service: ValuationService | null;
  /** A server secret, so a visitor's address is stored only as a daily, unlinkable hash. */
  secret: string;
  publicBaseUrl: string;
  now?: () => Date;
  /**
   * Opens the contact-details form for an estimate stored as a precheck — the
   * same form the old estimate page led to. Without it (a test that builds
   * only this module), Pawn and Sell fall back to the WhatsApp hand-off.
   */
  startApplication?: (res: ServerResponse, precheckId: string, option: 'pawn' | 'sell') => void;
}

export async function valueCheckerRequest(req: IncomingMessage, res: ServerResponse, url: URL, options: ValueCheckerOptions): Promise<boolean> {
  if (url.pathname !== '/value' && !url.pathname.startsWith('/value/')) return false;
  const { rules } = options;

  if (req.method === 'GET' && url.pathname === '/value') {
    const category = rules.category(url.searchParams.get('category') ?? '');
    send(res, 200, category ? formPage(rules, category.slug) : choosePage(rules));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/value') {
    await submit(req, res, options);
    return true;
  }

  const go = /^\/value\/([a-z0-9]{12})\/go\/(pawn|sell|team)$/.exec(url.pathname);
  if (req.method === 'GET' && go) {
    const check = load(options.store, go[1]!);
    if (!check) { send(res, 404, page('Not found', '<h1>That check has expired</h1><p><a href="/value">Check a value</a></p>', rules.playbook.whatsapp)); return true; }
    options.store.db.prepare('UPDATE value_checks SET next_step = ? WHERE id = ?').run(go[2]!, check.id);
    // Process review T2: Pawn and Sell open the application with this check
    // carried over — no second price search, and Sell stays on the website.
    if (go[2] !== 'team' && options.startApplication) {
      const precheckId = await precheckFrom(options, check);
      options.startApplication(res, precheckId, go[2] as 'pawn' | 'sell');
      return true;
    }
    // The recognised product name ("Apple iPhone 13 Pro 256GB"), not however the visitor typed it.
    const product = options.store.db.prepare('SELECT label FROM products WHERE key = ?').get(check.product_key) as { label: string } | undefined;
    res.writeHead(303, { location: nextStepLink(rules, check, go[2] as 'pawn' | 'sell' | 'team', product?.label) });
    res.end();
    return true;
  }

  const result = /^\/value\/([a-z0-9]{12})$/.exec(url.pathname);
  if (req.method === 'GET' && result) {
    const check = load(options.store, result[1]!);
    if (!check) { send(res, 404, page('Not found', '<h1>That check has expired</h1><p><a href="/value">Check a value</a></p>', rules.playbook.whatsapp)); return true; }
    send(res, 200, await resultPage(options, check));
    return true;
  }

  send(res, 404, page('Not found', '<h1>Not found</h1>', rules.playbook.whatsapp));
  return true;
}

/** The homepage block: the checker first, before anything about pawning. */
export function valueCheckerSection(rules: Rules): string {
  const cards = rules.categories.map((category) =>
    `<li><a class="category-card" href="/value?category=${encodeURIComponent(category.slug)}"><span class="category-name">${esc(shortLabel(category.label))}</span></a></li>`).join('');
  return `<div class="card card-highlight">
    <span class="label">Free Value Checker</span>
    <h2>What is it worth in Namibia today?</h2>
    <p class="lead">Free, no name or number needed. We compare your item with real prices on Namibian and South African listings, and with what items like it have actually sold for, and adjust for its condition.</p>
    <ul class="category-grid" style="margin-top:var(--space-4)">${cards}</ul>
  </div>`;
}

// --- the form -------------------------------------------------------------

function choosePage(rules: Rules): string {
  // The approved stage, as the old estimate pages had: since process review
  // T2 these are the only way to a figure. Its h1 is the page's one heading.
  return page('Free Value Checker', `<h2>Free Value Checker</h2><p class="lead">What would you like to value?</p>${valueCheckerSection(rules)}`, rules.playbook.whatsapp, 1, ESTIMATE_STAGE);
}

function formPage(rules: Rules, categorySlug: string, problem = ''): string {
  const category = rules.category(categorySlug)!;
  const grades = (Object.keys(GRADE_LABELS) as Grade[]).map((grade) =>
    `<label class="choice"><input type="radio" name="grade" value="${grade}" required> <strong>${grade}</strong> — ${esc(GRADE_LABELS[grade])}</label>`).join('');
  const one = singular(category.label);
  return page(`Value ${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${one}`, `
<p><a href="/value">← Something else</a></p>
<h2>Value ${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${esc(one)}</h2>
${problem ? `<p class="card" role="alert">${esc(problem)}</p>` : ''}
<form class="card" method="post" action="/value">
<input type="hidden" name="category" value="${esc(category.slug)}">
<div style="position:absolute;left:-10000px" aria-hidden="true"><label>Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label></div>
${FIELDS[category.slug] ?? FIELDS['other']!}
<fieldset><legend>Condition</legend>${grades}</fieldset>
<button class="btn btn-primary">Check the value</button>
<p class="muted">Free and non-binding. We never ask for your name or number to check a value.</p>
</form>`, rules.playbook.whatsapp, 1, ESTIMATE_STAGE);
}

const ESTIMATE_STAGE = heroStage(PHONE_SCAN, 'Discover your estimate.', 'Intelligent product assessment');

/** "Phones (iPhone and Android)" → "phone": for "Value a phone", "Check another phone". */
function singular(label: string): string {
  const short = shortLabel(label).toLowerCase();
  return short === 'tvs' ? 'TV' : short.replace(/s$/, '');
}

const text = (name: string, label: string, placeholder: string, required = true) =>
  `<label for="${name}">${label}</label><input class="input" id="${name}" name="${name}" maxlength="80" placeholder="${placeholder}"${required ? ' required' : ''}>`;
const number = (name: string, label: string, placeholder: string, required = true, max = 2_000_000) =>
  `<label for="${name}">${label}</label><input class="input" id="${name}" name="${name}" inputmode="numeric" pattern="[0-9 ,]*" maxlength="9" placeholder="${placeholder}"${required ? ' required' : ''} data-max="${max}">`;
const select = (name: string, label: string, options: string[], required = true) =>
  `<label for="${name}">${label}</label><select class="input" id="${name}" name="${name}"${required ? ' required' : ''}><option value="">Choose…</option>${options.map((option) => `<option>${esc(option)}</option>`).join('')}</select>`;
// Unticked to start (Lukas, 11 December 2026): nothing is answered on the
// customer's behalf. Left unticked, the box or charger counts as missing,
// so an estimate never comes out higher than what they told us.
const tick = (name: string, label: string) => `<label class="choice"><input type="checkbox" name="${name}" value="yes"> ${label}</label>`;

const FIELDS: Record<string, string> = {
  phones: [
    text('model', 'Make and model', 'iPhone 13 Pro, Samsung Galaxy S23…'),
    select('storage', 'Storage', ['32GB', '64GB', '128GB', '256GB', '512GB', '1TB']),
    number('battery', 'Battery health % (iPhone: Settings → Battery)', '88', false, 100),
    tick('box', 'I have the box'), tick('charger', 'I have the charger'),
  ].join(''),
  laptops: [
    text('model', 'Make and model', 'MacBook Air, Dell Latitude 5490…'),
    text('processor', 'Processor', 'M1, Intel i5, Ryzen 5…'),
    select('ram', 'Memory (RAM)', ['4GB', '8GB', '16GB', '32GB', '64GB']),
    select('storage', 'Storage', ['128GB', '256GB', '512GB', '1TB', '2TB']),
    number('year', 'Year (if you know it)', '2020', false, 2100),
    number('battery', 'Battery health % (if you know it)', '90', false, 100),
    tick('charger', 'I have the charger'),
  ].join(''),
  tvs: [
    text('model', 'Brand', 'Samsung, LG, Hisense…'),
    number('size', 'Screen size (inches)', '55', true, 120),
    select('panel', 'Screen type', ['LED', 'QLED', 'OLED', 'Not sure']),
  ].join(''),
  consoles: [
    select('model', 'Console', ['PlayStation 5 Disc', 'PlayStation 5 Digital', 'PlayStation 5 Pro', 'PlayStation 4', 'PlayStation 4 Pro', 'Xbox Series X', 'Xbox Series S', 'Xbox One', 'Nintendo Switch', 'Nintendo Switch OLED', 'Nintendo Switch Lite']),
    select('storage', 'Storage (if not standard)', ['Standard', '500GB', '825GB', '1TB', '2TB'], false),
  ].join(''),
  cars: [
    text('make', 'Make', 'Volkswagen, Toyota…'),
    text('model', 'Model', 'Golf 7, Hilux, Polo Vivo…'),
    text('engine', 'Engine', '1.4 TSI, 2.8 GD-6…'),
    number('year', 'Year', '2015', true, 2100),
    number('mileage', 'Mileage (km)', '140000', true),
    select('transmission', 'Gearbox', ['Manual', 'Automatic']),
  ].join(''),
  other: text('model', 'What is it?', 'Make and model'),
};

// --- submitting -----------------------------------------------------------

async function submit(req: IncomingMessage, res: ServerResponse, options: ValueCheckerOptions): Promise<void> {
  const { store, rules } = options;
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded' || !sameOrigin(req, options.publicBaseUrl)) {
    send(res, 403, page('Not allowed', '<h1>Please use the form on our website</h1><p><a href="/value">Value Checker</a></p>', rules.playbook.whatsapp));
    return;
  }
  let form: URLSearchParams;
  try { form = new URLSearchParams((await body(req, 4096)).toString('utf8')); }
  catch { send(res, 413, 'Too much'); return; }

  const category = rules.category(form.get('category') ?? '');
  if (!category) { send(res, 400, choosePage(rules)); return; }
  // A field no person can see: whatever fills it is not a person.
  if (form.get('website')) { send(res, 400, formPage(rules, category.slug, 'Please try again.')); return; }

  const read = readForm(category.slug, form);
  if (typeof read === 'string') { send(res, 400, formPage(rules, category.slug, read)); return; }

  const now = (options.now ?? (() => new Date()))();
  const client = clientHash(req, options.secret, now);
  const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
  const mine = (store.db.prepare('SELECT COUNT(*) AS n FROM value_checks WHERE client_hash = ? AND at >= ?').get(client, hourAgo) as { n: number }).n;
  if (mine >= PUBLIC_LIMITS.checksPerHour) {
    send(res, 429, page('Slow down', `<h1>That's a lot of checks</h1><p class="lead">You've checked ${mine} items in the last hour. Please try again a little later — or ask our team on WhatsApp.</p>`, rules.playbook.whatsapp));
    return;
  }
  const site = (store.db.prepare('SELECT COUNT(*) AS n FROM value_checks WHERE at >= ?').get(hourAgo) as { n: number }).n;
  const startOfDay = new Date(now); startOfDay.setUTCHours(0, 0, 0, 0);
  const searchesToday = (store.db.prepare("SELECT COUNT(*) AS n FROM value_checks WHERE client_hash = ? AND at >= ? AND research IN ('running','done')")
    .get(client, startOfDay.toISOString()) as { n: number }).n;
  // Past their share of new searches, a visitor still gets everything the database knows.
  const mode = !options.service ? 'never' : searchesToday >= PUBLIC_LIMITS.researchPerDay || site >= SITE_CHECKS_PER_HOUR ? 'never' : 'background';

  const id = randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(12, '0').slice(0, 12);
  let research = 'unavailable';
  let productKey = `${category.slug}|~`;
  if (options.service) {
    const answer = await options.service.value({ categorySlug: category.slug, variant: null, description: read.description, attributes: read.attributes, origin: 'public', research: mode });
    research = answer.research;
    productKey = answer.product.key;
  }
  store.db.prepare(
    `INSERT INTO value_checks (id, at, category_slug, description, attributes, product_key, client_hash, research, outcome, cache)
     VALUES (?,?,?,?,?,?,?,?,'pending',?)`,
  ).run(id, now.toISOString(), category.slug, read.description, JSON.stringify(read.attributes), productKey, client, research,
    research === 'not-needed' ? 'hit' : 'miss');
  res.writeHead(303, { location: `/value/${id}` });
  res.end();
}

interface FormRead { description: string; attributes: Partial<ItemAttributes> }

function readForm(categorySlug: string, form: URLSearchParams): FormRead | string {
  const field = (name: string) => (form.get(name) ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80);
  const numeric = (name: string, max: number): number | undefined => {
    const raw = field(name).replace(/[ ,]/g, '');
    if (!raw) return undefined;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 && value <= max ? Math.round(value) : NaN;
  };
  const grade = field('grade') as Grade;
  if (!['A', 'B', 'C', 'D'].includes(grade)) return 'Choose the condition.';
  const attributes: Partial<ItemAttributes> = { grade, gradeStated: true };

  let description: string;
  switch (categorySlug) {
    case 'phones': {
      if (field('model').length < 3) return 'Give the make and model.';
      description = `${field('model')} ${field('storage')}`;
      const battery = numeric('battery', 100);
      if (Number.isNaN(battery)) return 'Battery health is a percentage, 0 to 100.';
      if (battery !== undefined) attributes.batteryPct = battery;
      if (form.get('box') !== 'yes') attributes.missingBox = true;
      if (form.get('charger') !== 'yes') attributes.missingCharger = true;
      break;
    }
    case 'laptops': {
      if (field('model').length < 3) return 'Give the make and model.';
      const year = numeric('year', 2100);
      description = `${field('model')} ${field('processor')} ${field('ram')} RAM ${field('storage')}${year ? ` ${year}` : ''}`;
      const battery = numeric('battery', 100);
      if (battery !== undefined && !Number.isNaN(battery)) attributes.batteryPct = battery;
      if (form.get('charger') !== 'yes') attributes.missingCharger = true;
      break;
    }
    case 'tvs': {
      const size = numeric('size', 120);
      if (field('model').length < 2 || !size) return 'Give the brand and screen size.';
      description = `${field('model')} ${size}" ${field('panel') === 'Not sure' ? '' : field('panel')} TV`;
      break;
    }
    case 'consoles':
      if (!field('model')) return 'Choose the console.';
      description = `${field('model')}${field('storage') && field('storage') !== 'Standard' ? ` ${field('storage')}` : ''}`;
      break;
    case 'cars': {
      const year = numeric('year', 2100);
      const mileage = numeric('mileage', 2_000_000);
      if (!field('make') || !field('model')) return 'Give the make and model.';
      if (!year || year < 1980) return 'Give the year.';
      if (mileage === undefined || Number.isNaN(mileage)) return 'Give the mileage in kilometres.';
      description = `${year} ${field('make')} ${field('model')} ${field('engine')} ${field('transmission')}`;
      attributes.mileageKm = mileage;
      attributes.year = year;
      break;
    }
    default:
      if (field('model').length < 3) return 'Describe the item.';
      description = field('model');
  }
  return { description: description.replace(/\s+/g, ' ').trim(), attributes };
}

// --- the result -----------------------------------------------------------

async function resultPage(options: ValueCheckerOptions, check: CheckRow): Promise<string> {
  const { rules, store } = options;
  const now = (options.now ?? (() => new Date()))();
  const category = rules.category(check.category_slug);
  const attributes = JSON.parse(check.attributes) as Partial<ItemAttributes>;
  const answer = options.service
    ? await options.service.value({ categorySlug: check.category_slug, variant: null, description: check.description, attributes, origin: 'public', research: 'never', count: false })
    : null;
  const age = (now.getTime() - Date.parse(check.at)) / 1000;
  // The lock in the database is the truth: it is set before the search starts
  // and cleared when it ends, in whichever process ran it.
  const searching = Boolean(answer && options.service!.researching(answer.product.key));
  const waiting = searching && age < WAIT_SECONDS;

  const outcome = !answer?.appraisal ? (waiting ? 'researching' : 'insufficient') : answer.rangeAllowed ? 'range' : 'prices';
  store.db.prepare('UPDATE value_checks SET outcome = ?, low_cents = ?, high_cents = ?, confidence = ? WHERE id = ?').run(
    outcome,
    answer?.rangeAllowed ? answer.appraisal!.marketLowCents : null,
    answer?.rangeAllowed ? answer.appraisal!.marketHighCents : null,
    answer?.appraisal?.confidence ?? null,
    check.id,
  );
  // The first answer the visitor sees ends the wait; later reloads don't move it.
  if (outcome !== 'researching') {
    store.db.prepare('UPDATE value_checks SET duration_ms = ? WHERE id = ? AND duration_ms IS NULL')
      .run(Math.max(0, now.getTime() - Date.parse(check.at)), check.id);
  }

  const label = answer?.product.label ?? check.description;
  const head = `<p><a href="/value?category=${esc(check.category_slug)}">← Check another ${esc(singular(category?.label ?? 'items'))}</a></p>
<span class="label">Free Value Checker</span>
<h2>${esc(label)}</h2>
<p class="muted">${esc(describeItem(attributes))}</p>`;

  let main: string;
  if (waiting && outcome !== 'range') {
    main = `<div class="card" role="status"><h2>Checking current prices…</h2>
      <p class="lead">We haven't valued this exact item recently, so we're looking up current Namibian and South African prices now. This usually takes about 30 seconds — this page will update by itself.</p>
      <p class="muted">Next time anyone checks this item, the answer will be instant.</p></div>`;
  } else if (!answer?.appraisal) {
    const latest = answer ? store.db.prepare('SELECT MAX(seen_on) AS seen FROM market_evidence WHERE item_key = ?').get(answer.product.key) as { seen: string | null } : null;
    main = `<div class="card"><h2>We don't have enough recent prices for this exact item yet</h2>
      <p class="lead">Rather than guess, we'll have a member of our team value it for you — free, and without obligation.</p>
      ${latest?.seen ? `<p class="muted">The newest price we could find is from ${esc(latest.seen)} — too old to rely on for today's value.</p>` : ''}
      ${check.research === 'over-budget' || check.research === 'unavailable' ? '<p class="muted">Our automatic price search has reached its limit for today. Items we already know are still valued instantly; please try this one again tomorrow, or ask our team now.</p>' : ''}</div>`;
  } else if (answer.rangeAllowed) {
    main = rangeCard(answer);
  } else {
    main = pricesCard(answer);
  }

  const refresh = waiting ? '<meta http-equiv="refresh" content="4">' : '';
  return page(`${label} — value`, `${refresh}${head}${main}${nextSteps(check, answer)}`, rules.playbook.whatsapp, 2, ESTIMATE_STAGE);
}

/**
 * A figure as a visitor sees it: whole N$, rounded *down* to the step.
 *
 * Display only. A public estimate quoted to the cent claims a precision no
 * estimate has, so the page shows round numbers — and rounds down, so it never
 * shows more than the engine calculated. Nothing here feeds back: the
 * appraisal, the owner's approval message, the loan formula and its limits
 * all keep the exact cents.
 */
export function displayAmount(cents: number, stepNad: number): string {
  const nad = Math.max(0, Math.floor(cents / 100 / stepNad) * stepNad);
  return `N$${nad.toLocaleString('en-US')}`;
}

/** "N$6,600 – N$9,600", or one figure when both ends round to the same. */
export function displayRange(lowCents: number, highCents: number, stepNad: number): string {
  const low = displayAmount(Math.min(lowCents, highCents), stepNad);
  const high = displayAmount(Math.max(lowCents, highCents), stepNad);
  return low === high ? low : `${low} – ${high}`;
}

function rangeCard(answer: ValuationAnswer): string {
  const a = answer.appraisal!;
  // Market value to the nearest N$100 below; what we lend or pay to the N$50 below.
  return `<div class="card card-highlight">
    <span class="label">Estimated value in Namibia today</span>
    <div class="price-display price-large price-accent" style="margin:var(--space-2) 0 var(--space-6)">${esc(displayRange(a.marketLowCents, a.marketHighCents, 100))}</div>
    <div class="price-row"><span class="label">Borrow against it<span class="badge">Keep it</span></span><strong class="price-accent">${esc(displayRange(a.loanLowCents, a.loanHighCents, 50))}</strong></div>
    <div class="price-row"><span class="label">Sell it to us outright<span class="badge">Most cash</span></span><strong class="price-success">${esc(displayRange(a.buyNowLowCents, a.buyNowHighCents, 50))}</strong></div>
    <p class="muted" style="margin-top:var(--space-5)">Based on ${a.used.length} recent prices for this item, adjusted for the condition you gave. This is a non-binding estimate, not an offer: the final amount follows an inspection and ownership check.</p>
    ${evidenceList(answer, 'The prices behind it')}
  </div>`;
}

function pricesCard(answer: ValuationAnswer): string {
  const a = answer.appraisal!;
  const why = !answer.categoryCleared
    ? 'Our automatic ranges for this kind of item are still being tested for accuracy, so for now our team values each one personally — free.'
    : `We need a little more before we can give a reliable range: ${a.gateFailures.map((reason) => reason.replace(/^missing: /, '')).join('; ')}.`;
  return `<div class="card">
    <h2>What we've found</h2>
    <p class="lead">${esc(why)}</p>
    ${evidenceList(answer, 'Asking prices seen online (not our valuation)')}
  </div>`;
}

function evidenceList(answer: ValuationAnswer, title: string): string {
  const rows = [...answer.appraisal!.used]
    .sort((a, b) => a.row.tier - b.row.tier || b.row.seen_on.localeCompare(a.row.seen_on))
    .slice(0, 8);
  if (rows.length === 0) return '';
  return `<h3 style="margin-top:var(--space-5)">${esc(title)}</h3><ul class="plain">${rows.map(({ row }) => {
    const shown = `${row.currency === 'ZAR' ? 'R' : 'N$'}${(row.price_cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
    const what = row.kind === 'our-sale' ? 'sold by us' : 'asking';
    const where = row.url ? `<a href="${esc(row.url)}" rel="noopener noreferrer nofollow">${esc(row.source_name)}</a>` : esc(row.source_name);
    // A listing that showed no date carries the day it was found, and says so.
    const when = /date not shown/.test(row.note) ? `found ${row.seen_on}` : row.seen_on;
    const condition = row.condition && row.condition !== 'not stated' ? `<br><span class="muted">${esc(row.condition.slice(0, 90))}</span>` : '';
    return `<li style="display:block;margin-bottom:var(--space-3)"><strong>${esc(shown)}</strong> ${what} · ${where}${row.country === 'ZA' ? ' (South Africa)' : ''} · ${esc(when)}${condition}</li>`;
  }).join('')}</ul>`;
}

function nextSteps(check: CheckRow, answer: ValuationAnswer | null): string {
  const base = `/value/${check.id}/go`;
  return `<div class="card"><h2>Want cash for it?</h2>
    <p class="lead">${answer?.rangeAllowed ? 'Turn this estimate into an offer.' : 'Get a free, no-obligation valuation from our team.'}</p>
    <a class="btn btn-primary" href="${base}/pawn">Borrow against it</a>
    <a class="btn btn-secondary" href="${base}/sell">Sell it to us</a>
    <a class="btn btn-secondary" href="${base}/team">Ask our team on WhatsApp</a>
    <p class="muted">Pawn: you keep ownership and collect it when you repay. Sell: more cash now, and the item is ours.</p></div>`;
}

/**
 * The check, as the application's estimate record. Read from the evidence
 * already gathered (`research: 'never'`), so choosing Pawn or Sell never
 * starts a search. The figures are stored only where the visitor was allowed
 * to see a range — the same gate as the page they just read; otherwise the
 * application goes on "with pricing pending" and our team values it. The
 * engine's market value is kept either way: it sizes the proof of purchase
 * asked for, never a figure shown.
 */
async function precheckFrom(options: ValueCheckerOptions, check: CheckRow): Promise<string> {
  const { rules, store } = options;
  const attributes = JSON.parse(check.attributes) as Partial<ItemAttributes>;
  const answer = options.service
    ? await options.service.value({ categorySlug: check.category_slug, variant: null, description: check.description, attributes, origin: 'public', research: 'never', count: false })
    : null;
  const valuation = answer?.appraisal ? valuationFrom(answer.appraisal, rules) : null;
  const shown = answer?.rangeAllowed && valuation ? valuation : null;
  const { minimumLoanCents } = rules.playbook.loanSizing;
  const quote = shown ? {
    marketValueCents: shown.basis.amountCents, assessedValueCents: shown.assessedValueCents,
    loanCents: shown.suggestedLoanCents, buyNowCents: shown.buyNowCents,
    fromAdjustment: false, belowMinimum: shown.belowMinimum, minimumLoanCents,
  } : null;
  const description = answer?.product.label ?? check.description;
  const outcome = evaluatePrecheck(rules, {
    phase: 'estimate', category: check.category_slug, variant: null, description, answers: {},
    quote, marketValueCents: valuation?.basis.amountCents ?? null, withheld: Boolean(valuation && !quote),
  });
  const id = store.recordPrecheck({
    categorySlug: check.category_slug, variant: null, description, answers: outcome.answers, status: outcome.status,
    loanCents: outcome.quote?.loanCents ?? null, buyNowCents: outcome.quote?.buyNowCents ?? null,
  });
  store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(valuation?.basis.amountCents ?? null, id);
  return id;
}

function nextStepLink(rules: Rules, check: CheckRow, step: 'pawn' | 'sell' | 'team', label?: string): string {
  // Only for the team, or where the application cannot be opened here.
  const number = rules.playbook.whatsapp.replace(/\D/g, '').replace(/^0/, '264');
  const wants = step === 'sell' ? "I'd like to sell" : step === 'pawn' ? "I'd like to pawn" : "I'd like a valuation for";
  return `https://wa.me/${number}?text=${encodeURIComponent(`Hi, ${wants} my ${label || check.description}. (Value check ${check.id.slice(0, 6).toUpperCase()})`)}`;
}

function describeItem(attributes: Partial<ItemAttributes>): string {
  const parts: string[] = [];
  if (attributes.grade) parts.push(`Condition ${attributes.grade}: ${GRADE_LABELS[attributes.grade]}`);
  if (attributes.batteryPct !== undefined) parts.push(`battery ${attributes.batteryPct}%`);
  if (attributes.mileageKm !== undefined) parts.push(`${attributes.mileageKm.toLocaleString('en-US')} km`);
  if (attributes.missingBox) parts.push('no box');
  if (attributes.missingCharger) parts.push('no charger');
  return parts.join(' · ');
}

// --- plumbing ---------------------------------------------------------------

function load(store: Store, id: string): CheckRow | null {
  return (store.db.prepare('SELECT * FROM value_checks WHERE id = ?').get(id) as CheckRow | undefined) ?? null;
}

/**
 * The visitor's address as a keyed hash that changes every day: enough to
 * count their checks, not enough to identify them or follow them across days.
 * Behind Render's proxy the last X-Forwarded-For entry is the one the proxy
 * added, so a visitor cannot choose it.
 */
function clientHash(req: IncomingMessage, secret: string, now: Date): string {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  const address = forwarded.at(-1) ?? req.socket.remoteAddress ?? 'unknown';
  return createHmac('sha256', secret).update(`${now.toISOString().slice(0, 10)}|${address}`).digest('hex').slice(0, 32);
}

function shortLabel(label: string): string {
  return label.replace(/\s*\(.*\)$/, '');
}

function send(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self' https://wa.me; base-uri 'none'; frame-ancestors 'none'",
  });
  res.end(html);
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
