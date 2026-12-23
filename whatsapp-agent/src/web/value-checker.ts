/**
 * The public Value Checker — the first thing the website does (Lukas, 11
 * December 2026: "Make page one primarily a value-check engine"; playbook
 * section 12).
 *
 * One page. The form and the result stay together: the result appears under
 * the customer's own answers, which they can change and check again.
 *
 * Where a figure comes from, in order (playbook section 12, step 3):
 *
 * 1. **Owner-verified** — a figure Lukas verified for the same item in the
 *    last 14 days (section 3), worked out again for this item's condition
 *    and accessories (valuator/verified.ts). Shown at once.
 * 2. **A cleared category** — the engine's estimate, shown at once, only for
 *    a category Lukas has cleared after its accuracy test and an item that
 *    passes the confidence gate (CLAUDE.md).
 * 3. **Otherwise, Lukas first.** The engine's proposed figure — or none —
 *    goes to him on WhatsApp (web/value-review.ts) and the page keeps the
 *    customer informed while he decides: after the playbook's first wait it
 *    offers to send the result on WhatsApp, after the second it says the
 *    estimate follows once reviewed, and outside opening hours it says so at
 *    once. The page itself keeps the request and the result, so WhatsApp is
 *    never required.
 *
 * Only three figures are ever shown: estimated current market value (the
 * largest), estimated pawn loan and estimated purchase offer. Assessed value
 * stays internal. No figure is invented: with no evidence and no verified
 * figure, the customer is told our team is checking it.
 *
 * Cost control: the engine serves every product it already knows from the
 * database at no cost. A visitor may run 20 checks an hour but start at most
 * 3 new searches a day (valuator/standards.ts, PUBLIC_LIMITS).
 */

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Rules } from '../playbook/index.ts';
import type { Store } from '../store/index.ts';
import { escapeHtml as esc } from '../html.ts';
import { formatAmount } from '../money.ts';
import { page, officeDetails } from './pages.ts';
import { sameOrigin } from './origin.ts';
import type { ValuationService, ValuationAnswer } from '../valuator/service.ts';
import { GRADE_LABELS, type Grade, type ItemAttributes } from '../valuator/condition.ts';
import { PUBLIC_LIMITS } from '../valuator/standards.ts';
import { valuationFrom } from '../valuator/quotes.ts';
import { PriceMemory } from '../valuator/memory.ts';
import { conditionRecorded, figuresFromVerified } from '../valuator/verified.ts';
import type { Figures } from '../valuator/adjust.ts';
import { evaluatePrecheck } from './precheck.ts';
import { VALUE_CHECK_ANSWERS } from './applications.ts';
import { heroStage, PHONE_SCAN } from './illustrations.ts';
import { ValueReviews, asSentence, type ReviewRow } from './value-review.ts';
import { openNow } from '../visits/calendar.ts';
import { normalizePhone, samePhone } from '../whatsapp/webhook.ts';
import { evidenceFormat } from '../whatsapp/media.ts';
import { noindexHeaders } from './search-engines.ts';

/** What is stored for a check's cookie secret: only its SHA-256, as in applications.ts. */
function secretDigest(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}
function checkCookieName(id: string): string {
  return `__Host-eppic-${id}`;
}
function checkCookie(req: IncomingMessage, id: string): string {
  const name = checkCookieName(id);
  return (req.headers.cookie ?? '').split(';').map(s => s.trim()).find(s => s.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}
/**
 * The cookie a check's redirect sets: Secure, HttpOnly, SameSite=Lax,
 * limited to this check by its name. The applications.ts pattern, with
 * Lax instead of Strict so a saved link opened from elsewhere still works.
 */
function checkCookieHeader(id: string, secret: string): string {
  return `${checkCookieName(id)}=${secret}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`;
}
function sameSecret(stored: string | null, presented: string): boolean {
  if (!stored || !/^[a-f0-9]{64}$/.test(presented)) return false;
  const expected = Buffer.from(secretDigest(presented));
  const actual = Buffer.from(stored);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Above this many checks an hour from everyone together, the site answers from the database only. */
const SITE_CHECKS_PER_HOUR = 1_000;

/**
 * The hourly per-visitor check limit, shared with the older `/apply` endpoint
 * (server.ts), so one visitor cannot get around it by switching forms. Read
 * from the same PUBLIC_LIMITS the Value Checker enforces — never restated.
 */
export const visitorChecksPerHour = PUBLIC_LIMITS.checksPerHour;
/** How long the page keeps refreshing while a price search runs, before going on without it. */
const WAIT_SECONDS = 150;
/** Item photos given with a check: how many, and how large. */
const PHOTOS = { most: 3, bytes: 5_000_000 };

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
  form: string;
  secret_hash: string | null;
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
   * Opens the contact-details form for an accepted preliminary offer, with
   * the phone number already given (if any). Without it (a test that builds
   * only this module), acceptance falls back to the WhatsApp hand-off.
   */
  startApplication?: (res: ServerResponse, precheckId: string, option: 'pawn' | 'sell', phone?: string) => void;
  /** Sends a new review to Lukas on WhatsApp. Without it the review is recorded and waits. */
  notifyOwner?: (reviewId: string) => Promise<void>;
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

  const notFound = () => send(res, 404, page('Not found', '<h1>That check has expired</h1><p><a href="/value">Check a value</a></p>', rules.playbook.whatsapp), true);

  const accept = /^\/value\/([a-z0-9]{12})\/accept$/.exec(url.pathname);
  // /go/pawn and /go/sell are the links of the page before this one; still answered for open tabs.
  const go = /^\/value\/([a-z0-9]{12})\/go\/(pawn|sell|team)$/.exec(url.pathname);
  if (req.method === 'GET' && (accept || go)) {
    const check = load(options.store, (accept ?? go)![1]!);
    if (!check) { notFound(); return true; }
    const step = accept ? (url.searchParams.get('option') === 'sell' ? 'sell' : 'pawn') : go![2] as 'pawn' | 'sell' | 'team';
    const figures = await shownFigures(options, check);
    // Under the playbook minimum the result page hides the accept form; the
    // same guard here keeps a saved link from opening the sign-up. No row is
    // written and the customer lands back on that page, which explains it.
    // This covers accept and go/pawn, go/sell and go/team alike.
    if (figures && figures.loanCents < rules.playbook.loanSizing.minimumLoanCents) {
      redirect(res, `/value/${check.id}#result`, true);
      return true;
    }
    // The team hand-off worked from a saved link even before any figure,
    // and still does. It is not an acceptance and writes no precheck.
    if (step === 'team') {
      options.store.db.prepare('UPDATE value_checks SET next_step = ? WHERE id = ?').run(step, check.id);
      redirect(res, nextStepLink(rules, check, 'team'), true);
      return true;
    }
    // Nothing to accept until there is a figure: back to the page, which says why.
    if (!figures) { redirect(res, `/value/${check.id}#result`, true); return true; }
    options.store.db.prepare('UPDATE value_checks SET next_step = ? WHERE id = ?').run(step, check.id);
    if (options.startApplication) {
      const precheckId = recordAcceptance(options, check, figures);
      options.startApplication(res, precheckId, step, reviews(options).forCheck(check.id)?.phone ?? undefined);
      return true;
    }
    redirect(res, nextStepLink(rules, check, step), true);
    return true;
  }

  const phone = /^\/value\/([a-z0-9]{12})\/phone$/.exec(url.pathname);
  if (req.method === 'POST' && phone) {
    const check = load(options.store, phone[1]!);
    if (!check) { notFound(); return true; }
    await givePhone(req, res, options, check);
    return true;
  }

  const result = /^\/value\/([a-z0-9]{12})$/.exec(url.pathname);
  if (req.method === 'GET' && result) {
    const check = load(options.store, result[1]!);
    if (!check) { notFound(); return true; }
    send(res, 200, await resultPage(options, check), true);
    return true;
  }

  send(res, 404, page('Not found', '<h1>Not found</h1>', rules.playbook.whatsapp), true);
  return true;
}

/** The homepage block: one card per category, straight into the check. */
export function valueCheckerSection(rules: Rules): string {
  const cards = rules.categories.map((category) =>
    `<li><a class="category-card" href="/value?category=${encodeURIComponent(category.slug)}"><span class="category-name">${esc(shortLabel(category.label))}</span></a></li>`).join('');
  return `<div class="card card-highlight">
    <span class="label">Free value check</span>
    <h2>What would you like to value?</h2>
    <p class="lead">Choose your item. You'll see its estimated current market value, what you could borrow against it,
    and our estimated purchase offer — free, and without obligation. No ID or documents are needed for an estimate.</p>
    <ul class="category-grid" style="margin-top:var(--space-4)">${cards}</ul>
  </div>`;
}

// --- the form -------------------------------------------------------------

function choosePage(rules: Rules): string {
  return page('Free value check', `<h2>What is your item worth?</h2><p class="lead">Check its estimated second-hand market value, what you could borrow against it, and our estimated purchase offer.</p>${valueCheckerSection(rules)}`, rules.playbook.whatsapp, 1, ESTIMATE_STAGE);
}

/**
 * Disables the button and says the check is running, so a second tap is not
 * a second check. The server enforces the same with the form's token; this
 * is the visible half. Allowed by its hash in the page's policy, nothing else.
 *
 * It also reloads a page that is waiting for a figure, but never over what
 * somebody is typing, choosing or sending, and never while the keyboard user
 * is anywhere in the form: a reload there would throw their place away and
 * the screen reader's live announcement with it.
 */
const SUBMIT_SCRIPT = "var busy=false;document.querySelectorAll('form[data-once]').forEach(function(f){f.addEventListener('submit',function(){busy=true;var b=f.querySelector('button[type=submit]');if(b){b.disabled=true;b.textContent=b.getAttribute('data-busy')||'Checking…';}var s=f.querySelector('[data-status]');if(s){s.hidden=false;}});});"
  + "var e=document.querySelector('[aria-invalid=true]');if(e){e.focus();}"
  + "var r=document.querySelector('[data-refresh]');if(r){document.addEventListener('input',function(){busy=true;var p=r.querySelector('[data-paused]');if(p){p.hidden=false;}});setInterval(function(){var a=document.activeElement;if(!busy&&!(a&&a.closest&&a.closest('form'))){var u=r.getAttribute('data-page');if(location.pathname===u){location.reload();}else{location.replace(u);}}},Number(r.getAttribute('data-refresh'))*1000);}";
const SUBMIT_SCRIPT_HASH = `'sha256-${createHash('sha256').update(SUBMIT_SCRIPT).digest('base64')}'`;

/** "as new — no marks" → "As new: no marks". The letter is ours; a customer picks words. */
const plainGrade = (grade: Grade) => {
  const label = GRADE_LABELS[grade].replace(' — ', ': ');
  return label.charAt(0).toUpperCase() + label.slice(1);
};

/** The form, with the customer's answers in it when they are checking again or something failed. */
function form(rules: Rules, categorySlug: string, values: Record<string, string> = {}, problem = '', wrong = ''): string {
  const category = rules.category(categorySlug)!;
  const one = singular(category.label);
  const grades = (Object.keys(GRADE_LABELS) as Grade[]).map((grade) =>
    `<label class="choice"><input type="radio" name="grade" value="${grade}" required${values['grade'] === grade ? ' checked' : ''}> <span>${esc(plainGrade(grade))}</span></label>`).join('');
  const fields = (FIELDS[category.slug] ?? FIELDS['other']!)(values);
  // Only the field the message is about is marked; a general problem marks none.
  const mark = (html: string) => wrong ? html.replaceAll(` name="${wrong}"`, ` name="${wrong}" aria-invalid="true" aria-describedby="form-error"`) : html;
  return `<form class="card" method="post" action="/value" enctype="multipart/form-data" data-once>
<h2>${values['model'] || values['make'] ? 'Your answers' : `Value ${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${esc(one)}`}</h2>
${problem ? `<p class="verification-banner" role="alert" aria-live="assertive" id="form-error">${esc(problem)}</p>` : ''}
<input type="hidden" name="category" value="${esc(category.slug)}">
<input type="hidden" name="token" value="${esc(randomUUID())}">
<div style="position:absolute;left:-10000px" aria-hidden="true"><label>Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label></div>
${mark(`${fields}
<fieldset><legend>Condition</legend>${grades}</fieldset>
<label for="photos">Photos of the item (optional, up to ${PHOTOS.most})</label>
<input class="input" id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple>`)}
<p class="muted">Photos help our team check your figure. Never photograph an ID, a password or a code for this.</p>
<button class="btn btn-primary" type="submit" data-busy="Checking your item…">${values['model'] || values['make'] ? 'Check again' : 'Check my item’s value'}</button>
<p class="muted" data-status hidden role="status">Checking your item — this can take up to a minute. Please keep this page open.</p>
<p class="muted">Free and non-binding. No ID, documents or contact details are needed for an estimate.</p>
</form>`;
}

function formPage(rules: Rules, categorySlug: string, problem = '', values: Record<string, string> = {}, wrong = ''): string {
  const category = rules.category(categorySlug)!;
  const one = singular(category.label);
  return page(`Value ${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${one}`, `
<p><a class="back" href="/value">← Something else</a></p>
${form(rules, categorySlug, values, problem, wrong)}<script>${SUBMIT_SCRIPT}</script>`, rules.playbook.whatsapp, 1, ESTIMATE_STAGE);
}

const ESTIMATE_STAGE = heroStage(PHONE_SCAN, 'What is your item worth?', 'Free value check');

/** "Phones (iPhone and Android)" → "phone": for "Value a phone". */
function singular(label: string): string {
  const short = shortLabel(label).toLowerCase();
  return short === 'tvs' ? 'TV' : short.replace(/s$/, '');
}

type Values = Record<string, string>;
const attr = (value: string | undefined) => (value ? ` value="${esc(value)}"` : '');
const text = (name: string, label: string, placeholder: string, required = true) => (v: Values) =>
  `<label for="${name}">${label}</label><input class="input" id="${name}" name="${name}" maxlength="80" placeholder="${placeholder}"${attr(v[name])}${required ? ' required' : ''}>`;
const number = (name: string, label: string, placeholder: string, required = true, max = 2_000_000) => (v: Values) =>
  `<label for="${name}">${label}</label><input class="input" id="${name}" name="${name}" inputmode="numeric" pattern="[0-9 ,]*" maxlength="9" placeholder="${placeholder}"${attr(v[name])}${required ? ' required' : ''} data-max="${max}">`;
const select = (name: string, label: string, options: string[], required = true) => (v: Values) =>
  `<label for="${name}">${label}</label><select class="input" id="${name}" name="${name}"${required ? ' required' : ''}><option value="">Choose…</option>${options.map((option) => `<option${v[name] === option ? ' selected' : ''}>${esc(option)}</option>`).join('')}</select>`;
/**
 * Box and charger: Yes or No, neither chosen (Lukas, 11 December 2026). An
 * answer is required, so nothing is assumed on the customer's behalf.
 */
const yesNo = (name: string, label: string) => (v: Values) =>
  `<fieldset><legend>${label}</legend>${['yes', 'no'].map((answer) =>
    `<label class="choice"><input type="radio" name="${name}" value="${answer}" required${v[name] === answer ? ' checked' : ''}> ${answer === 'yes' ? 'Yes' : 'No'}</label>`).join('')}</fieldset>`;

const all = (...parts: ((v: Values) => string)[]) => (v: Values) => parts.map((part) => part(v)).join('');

const FIELDS: Record<string, (v: Values) => string> = {
  phones: all(
    text('model', 'Make and model', 'iPhone 13 Pro, Samsung Galaxy S23…'),
    select('storage', 'Storage', ['32GB', '64GB', '128GB', '256GB', '512GB', '1TB']),
    number('battery', 'Battery health % (iPhone: Settings → Battery)', '88', false, 100),
    yesNo('box', 'Do you have the box?'), yesNo('charger', 'Do you have the charger?'),
  ),
  laptops: all(
    text('model', 'Make and model', 'MacBook Air, Dell Latitude 5490…'),
    text('processor', 'Processor', 'M1, Intel i5, Ryzen 5…'),
    select('ram', 'Memory (RAM)', ['4GB', '8GB', '16GB', '32GB', '64GB']),
    select('storage', 'Storage', ['128GB', '256GB', '512GB', '1TB', '2TB']),
    number('year', 'Year (if you know it)', '2020', false, 2100),
    number('battery', 'Battery health % (if you know it)', '90', false, 100),
    yesNo('charger', 'Do you have the charger?'),
  ),
  tvs: all(
    text('model', 'Brand', 'Samsung, LG, Hisense…'),
    number('size', 'Screen size (inches)', '55', true, 120),
    select('panel', 'Screen type', ['LED', 'QLED', 'OLED', 'Not sure']),
  ),
  consoles: all(
    select('model', 'Console', ['PlayStation 5 Disc', 'PlayStation 5 Digital', 'PlayStation 5 Pro', 'PlayStation 4', 'PlayStation 4 Pro', 'Xbox Series X', 'Xbox Series S', 'Xbox One', 'Nintendo Switch', 'Nintendo Switch OLED', 'Nintendo Switch Lite']),
    select('storage', 'Storage (if not standard)', ['Standard', '500GB', '825GB', '1TB', '2TB'], false),
  ),
  cars: all(
    text('make', 'Make', 'Volkswagen, Toyota…'),
    text('model', 'Model', 'Golf 7, Hilux, Polo Vivo…'),
    text('engine', 'Engine', '1.4 TSI, 2.8 GD-6…'),
    number('year', 'Year', '2015', true, 2100),
    number('mileage', 'Mileage (km)', '140000', true),
    select('transmission', 'Gearbox', ['Manual', 'Automatic']),
  ),
  other: text('model', 'What is it?', 'Make and model'),
};

/** The fields a form may carry, so a stored form holds nothing else. */
const FORM_FIELDS = ['model', 'storage', 'battery', 'box', 'charger', 'processor', 'ram', 'year', 'size', 'panel', 'make', 'engine', 'mileage', 'transmission', 'grade'];

// --- submitting -----------------------------------------------------------

interface Posted { fields: URLSearchParams; photos: File[] }

async function readPosted(req: IncomingMessage): Promise<Posted | 'too-large' | 'bad-type'> {
  const type = req.headers['content-type'] ?? '';
  const kind = type.split(';')[0];
  if (kind === 'application/x-www-form-urlencoded') {
    try { return { fields: new URLSearchParams((await body(req, 4096)).toString('utf8')), photos: [] }; }
    catch { return 'too-large'; }
  }
  if (kind !== 'multipart/form-data') return 'bad-type';
  let raw: Buffer;
  try { raw = await body(req, PHOTOS.most * PHOTOS.bytes + 65_536); }
  catch { return 'too-large'; }
  const data = await new Request('https://localhost', { method: 'POST', headers: { 'content-type': type }, body: new Blob([new Uint8Array(raw)]) }).formData();
  const fields = new URLSearchParams();
  const photos: File[] = [];
  for (const [name, value] of data.entries()) {
    if (typeof value === 'string') fields.append(name, value);
    else if (name === 'photos' && value.size > 0) photos.push(value);
  }
  return { fields, photos };
}

async function submit(req: IncomingMessage, res: ServerResponse, options: ValueCheckerOptions): Promise<void> {
  const { store, rules } = options;
  if (!sameOrigin(req, options.publicBaseUrl)) {
    send(res, 403, page('Not allowed', '<h1>Please use the form on our website</h1><p><a href="/value">Value Checker</a></p>', rules.playbook.whatsapp));
    return;
  }
  const posted = await readPosted(req);
  if (posted === 'bad-type') { send(res, 403, page('Not allowed', '<h1>Please use the form on our website</h1><p><a href="/value">Value Checker</a></p>', rules.playbook.whatsapp)); return; }
  if (posted === 'too-large') { send(res, 413, page('Too large', `<h1>Those photos are too large</h1><p class="lead">Please send up to ${PHOTOS.most} photos of up to 5 MB each. Use your browser's Back button — your answers are still in the form.</p>`, rules.playbook.whatsapp)); return; }
  const form = posted.fields;

  const category = rules.category(form.get('category') ?? '');
  if (!category) { send(res, 400, choosePage(rules)); return; }
  const values = keep(form);
  // A field no person can see: whatever fills it is not a person.
  if (form.get('website')) { send(res, 400, formPage(rules, category.slug, 'Please try again.', values)); return; }

  // A second tap on the same form is the same check (playbook section 12).
  const token = (form.get('token') ?? '').slice(0, 64);
  if (token) {
    const earlier = store.db.prepare('SELECT id FROM value_checks WHERE form_token = ?').get(token) as { id: string } | undefined;
    if (earlier) {
      // On a double tap the browser drops the first answer, and its cookie with
      // it, so this one carries a new secret. Only the form itself has the token.
      const secret = randomBytes(32).toString('hex');
      store.db.prepare('UPDATE value_checks SET secret_hash = ? WHERE id = ?').run(secretDigest(secret), earlier.id);
      res.setHeader('set-cookie', checkCookieHeader(earlier.id, secret));
      redirect(res, `/value/${earlier.id}#result`, true); return;
    }
  }

  const read = readForm(category.slug, form);
  if ('problem' in read) { send(res, 400, formPage(rules, category.slug, read.problem, values, read.field)); return; }
  if (posted.photos.length > PHOTOS.most) { send(res, 400, formPage(rules, category.slug, `Please choose up to ${PHOTOS.most} photos.`, values, 'photos')); return; }
  const photos: { content: Buffer; format: NonNullable<ReturnType<typeof evidenceFormat>> }[] = [];
  for (const photo of posted.photos) {
    const content = Buffer.from(await photo.arrayBuffer());
    const format = evidenceFormat(content);
    if (photo.size > PHOTOS.bytes || !format || format.type !== 'image') {
      send(res, 400, formPage(rules, category.slug, 'Photos must be JPEG, PNG or WebP pictures of up to 5 MB each. Your answers are still here — choose the photos again.', values, 'photos'));
      return;
    }
    photos.push({ content, format });
  }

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
    try {
      const answer = await options.service.value({ categorySlug: category.slug, variant: null, description: read.description, attributes: read.attributes, origin: 'public', research: mode });
      research = answer.research;
      productKey = answer.product.key;
    } catch {
      // Their answers are kept: the same form comes back, filled in.
      send(res, 503, formPage(rules, category.slug, 'Something went wrong on our side while checking. Your answers are still here — please try again.', values));
      return;
    }
  }
  const secret = randomBytes(32).toString('hex');
  res.setHeader('set-cookie', checkCookieHeader(id, secret));
  store.transaction(() => {
    store.db.prepare(
      `INSERT INTO value_checks (id, at, category_slug, description, attributes, product_key, client_hash, research, outcome, cache, form, form_token, secret_hash)
       VALUES (?,?,?,?,?,?,?,?,'pending',?,?,?,?)`,
    ).run(id, now.toISOString(), category.slug, read.description, JSON.stringify(read.attributes), productKey, client, research,
      research === 'not-needed' ? 'hit' : 'miss', JSON.stringify(values), token || null, secretDigest(secret));
    for (const photo of photos) {
      if (!store.media) break;
      const blob = store.media.put(photo.content, photo.format.extension);
      store.db.prepare('INSERT INTO value_check_photos (id, check_id, media_path, mime_type, bytes, sha256, created_at) VALUES (?,?,?,?,?,?,?)')
        .run(randomUUID(), id, blob.path, photo.format.mimeType, blob.bytes, blob.sha256, now.toISOString());
    }
  });
  redirect(res, `/value/${id}#result`, true);
}

/** The answers worth keeping, as typed: shown again in the form. */
function keep(form: URLSearchParams): Record<string, string> {
  const values: Record<string, string> = {};
  for (const name of FORM_FIELDS) {
    const value = (form.get(name) ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80);
    if (value) values[name] = value;
  }
  return values;
}

interface FormRead { description: string; attributes: Partial<ItemAttributes> }

/** What is wrong, and the one field it is about. */
interface FormProblem { problem: string; field: string }

function readForm(categorySlug: string, form: URLSearchParams): FormRead | FormProblem {
  const field = (name: string) => (form.get(name) ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80);
  const numeric = (name: string, max: number): number | undefined => {
    const raw = field(name).replace(/[ ,]/g, '');
    if (!raw) return undefined;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 && value <= max ? Math.round(value) : NaN;
  };
  const yesNo = (name: string): boolean | null => field(name) === 'yes' ? true : field(name) === 'no' ? false : null;
  const grade = field('grade') as Grade;
  if (!['A', 'B', 'C', 'D'].includes(grade)) return { problem: 'Choose the condition.', field: 'grade' };
  const attributes: Partial<ItemAttributes> = { grade, gradeStated: true };

  let description: string;
  switch (categorySlug) {
    case 'phones': {
      if (field('model').length < 3) return { problem: 'Give the make and model.', field: 'model' };
      description = `${field('model')} ${field('storage')}`;
      const battery = numeric('battery', 100);
      if (Number.isNaN(battery)) return { problem: 'Battery health is a percentage, 0 to 100.', field: 'battery' };
      if (battery !== undefined) attributes.batteryPct = battery;
      const box = yesNo('box'), charger = yesNo('charger');
      if (box === null) return { problem: 'Tell us whether you have the box: Yes or No.', field: 'box' };
      if (charger === null) return { problem: 'Tell us whether you have the charger: Yes or No.', field: 'charger' };
      attributes.missingBox = !box;
      attributes.missingCharger = !charger;
      break;
    }
    case 'laptops': {
      if (field('model').length < 3) return { problem: 'Give the make and model.', field: 'model' };
      const year = numeric('year', 2100);
      description = `${field('model')} ${field('processor')} ${field('ram')} RAM ${field('storage')}${year ? ` ${year}` : ''}`;
      const battery = numeric('battery', 100);
      if (battery !== undefined && !Number.isNaN(battery)) attributes.batteryPct = battery;
      const charger = yesNo('charger');
      if (charger === null) return { problem: 'Tell us whether you have the charger: Yes or No.', field: 'charger' };
      attributes.missingCharger = !charger;
      break;
    }
    case 'tvs': {
      const size = numeric('size', 120);
      if (field('model').length < 2 || !size) return { problem: 'Give the brand and screen size.', field: field('model').length < 2 ? 'model' : 'size' };
      description = `${field('model')} ${size}" ${field('panel') === 'Not sure' ? '' : field('panel')} TV`;
      break;
    }
    case 'consoles':
      if (!field('model')) return { problem: 'Choose the console.', field: 'model' };
      description = `${field('model')}${field('storage') && field('storage') !== 'Standard' ? ` ${field('storage')}` : ''}`;
      break;
    case 'cars': {
      const year = numeric('year', 2100);
      const mileage = numeric('mileage', 2_000_000);
      if (!field('make') || !field('model')) return { problem: 'Give the make and model.', field: field('make') ? 'model' : 'make' };
      if (!year || year < 1980) return { problem: 'Give the year.', field: 'year' };
      if (mileage === undefined || Number.isNaN(mileage)) return { problem: 'Give the mileage in kilometres.', field: 'mileage' };
      description = `${year} ${field('make')} ${field('model')} ${field('engine')} ${field('transmission')}`;
      attributes.mileageKm = mileage;
      attributes.year = year;
      break;
    }
    default:
      if (field('model').length < 3) return { problem: 'Describe the item.', field: 'model' };
      description = field('model');
  }
  return { description: description.replace(/\s+/g, ' ').trim(), attributes };
}

// --- where the figure comes from -------------------------------------------

type Source =
  | { kind: 'verified'; figures: Figures }
  | { kind: 'range'; answer: ValuationAnswer }
  | { kind: 'researching' }
  | { kind: 'review'; review: ReviewRow };

function reviews(options: ValueCheckerOptions): ValueReviews {
  return new ValueReviews(options.store, options.rules, { clock: options.now, publicBaseUrl: options.publicBaseUrl });
}

async function sourceFor(options: ValueCheckerOptions, check: CheckRow, openReview: boolean): Promise<Source> {
  const { rules, store } = options;
  const now = (options.now ?? (() => new Date()))();
  const attributes = JSON.parse(check.attributes) as Partial<ItemAttributes>;

  // Once Lukas has been asked, his answer is this check's answer.
  const asked = reviews(options).forCheck(check.id);
  if (asked) return { kind: 'review', review: asked };

  const remembered = new PriceMemory(store, rules, { clock: () => now })
    .recall({ categorySlug: check.category_slug, variant: null, description: check.description }, {
      // Only a figure that says what condition it was for; any other goes to him.
      conditioned: true, usable: (price) => conditionRecorded(price, check.category_slug),
    });
  const verified = remembered ? figuresFromVerified(remembered, check.category_slug, attributes, rules, now) : null;
  if (verified) return { kind: 'verified', figures: verified };

  const answer = options.service
    ? await options.service.value({ categorySlug: check.category_slug, variant: null, description: check.description, attributes, origin: 'public', research: 'never', count: false })
    : null;
  if (answer?.appraisal && answer.rangeAllowed) return { kind: 'range', answer };
  // A search for this exact item is running: wait for it, so Lukas gets a figure to verify.
  const age = (now.getTime() - Date.parse(check.at)) / 1000;
  if (answer && options.service!.researching(answer.product.key) && age < WAIT_SECONDS) return { kind: 'researching' };
  if (!openReview) return { kind: 'researching' };

  const valuation = answer?.appraisal ? valuationFrom(answer.appraisal, rules) : null;
  const proposed: Figures | null = valuation ? {
    marketValueCents: valuation.basis.amountCents, assessedValueCents: valuation.assessedValueCents,
    loanCents: valuation.suggestedLoanCents, buyNowCents: valuation.buyNowCents,
  } : null;
  const { review, created } = reviews(options).open(check.id, proposed);
  if (created && options.notifyOwner) {
    // Fire and forget: the page must not wait on WhatsApp. A failed send is
    // logged by the router, and the review still waits for him.
    void options.notifyOwner(review.id).catch(() => {});
  }
  return { kind: 'review', review };
}

/** The figures the customer may accept, if any. */
async function shownFigures(options: ValueCheckerOptions, check: CheckRow): Promise<Figures | null> {
  const source = await sourceFor(options, check, false);
  if (source.kind === 'verified') return source.figures;
  if (source.kind === 'review') return reviews(options).figures(source.review);
  if (source.kind === 'range') {
    const valuation = valuationFrom(source.answer.appraisal!, options.rules);
    return { marketValueCents: valuation.basis.amountCents, assessedValueCents: valuation.assessedValueCents, loanCents: valuation.suggestedLoanCents, buyNowCents: valuation.buyNowCents };
  }
  return null;
}

// --- the page ---------------------------------------------------------------

async function resultPage(options: ValueCheckerOptions, check: CheckRow, phoneProblem = '', phoneTyped = ''): Promise<string> {
  const { rules, store } = options;
  const now = (options.now ?? (() => new Date()))();
  const source = await sourceFor(options, check, true);
  const label = (store.db.prepare('SELECT label FROM products WHERE key = ?').get(check.product_key) as { label: string } | undefined)?.label ?? check.description;

  const outcome = source.kind === 'review' ? `review-${source.review.status}` : source.kind;
  store.db.prepare('UPDATE value_checks SET outcome = ? WHERE id = ?').run(outcome, check.id);
  if (source.kind === 'range') {
    const a = source.answer.appraisal!;
    store.db.prepare('UPDATE value_checks SET low_cents = ?, high_cents = ?, confidence = ? WHERE id = ?').run(a.marketLowCents, a.marketHighCents, a.confidence, check.id);
  }
  // The first answer the visitor sees ends the wait; later reloads don't move it.
  if (source.kind !== 'researching') {
    store.db.prepare('UPDATE value_checks SET duration_ms = ? WHERE id = ? AND duration_ms IS NULL').run(Math.max(0, now.getTime() - Date.parse(check.at)), check.id);
  }

  let main: string;
  let refresh = 0;
  const minimum = rules.playbook.loanSizing.minimumLoanCents;
  if (source.kind === 'researching') {
    refresh = 4;
    main = `<div class="card"><h3>Checking current prices…</h3>
      <p class="lead">We haven't valued this exact item recently, so we're looking up recent second-hand prices now. This usually takes about 30 seconds — this page updates by itself.</p></div>`;
  } else if (source.kind === 'verified') {
    main = source.figures.loanCents < minimum ? tooSmall(rules) : figuresCard(source.figures, 'Worked out from a recent valuation verified by our team, for the condition and accessories you gave.') + acceptCard(check, rules);
  } else if (source.kind === 'range') {
    main = valuationFrom(source.answer.appraisal!, rules).suggestedLoanCents < minimum ? tooSmall(rules) : rangeCard(source.answer) + acceptCard(check, rules);
  } else {
    const review = source.review;
    const figures = reviews(options).figures(review);
    if (review.status === 'declined') {
      main = `<div class="card"><h3>Our team can't make an offer on this one</h3><p class="lead">${review.note ? esc(asSentence(review.note)) : 'Thank you for checking.'} You're welcome to check something else.</p><a class="btn btn-secondary" href="/value">Check another item</a></div>`;
    } else if (figures) {
      main = figures.loanCents < minimum ? tooSmall(rules) : figuresCard(figures, 'Reviewed by our team for the details you gave.') + acceptCard(check, rules);
    } else {
      refresh = 20;
      main = waitingCard(options, check, review, now, phoneProblem, phoneTyped);
    }
  }

  const values = JSON.parse(check.form || '{}') as Record<string, string>;
  const body = `<p><a class="back" href="/value">← Something else</a></p>
${form(rules, check.category_slug, values)}
<section id="result" tabindex="-1"${refresh ? ` data-refresh="${refresh}" data-page="/value/${check.id}"` : ''}>
<span class="label">Your result</span>
<h2>${esc(label)}</h2>
<div aria-live="polite">${main}</div>
${refresh ? '<p class="muted" data-paused hidden>We\'ve stopped updating this page so you don\'t lose what you typed. Refresh it to see your result.</p>' : ''}
</section>
<script>${SUBMIT_SCRIPT}</script>`;
  // The script reloads the page, and stops once somebody is working in a form.
  // It asks for the page by name: after a refused phone number this is the
  // answer to a POST, and a plain reload would send that form again. Without
  // scripts, the browser's own refresh does it.
  const head = refresh ? `<noscript><meta http-equiv="refresh" content="${refresh};url=/value/${check.id}"></noscript>` : '';
  return page(`${label} — value`, `${head}${body}`, rules.playbook.whatsapp, 2, ESTIMATE_STAGE);
}

/**
 * Lukas has not answered yet (playbook section 12, "Owner review wait"). No
 * countdown promises anything: the page says what is happening, offers
 * WhatsApp after the first wait, and after the second says the estimate
 * follows once reviewed. Outside opening hours, all of that at once.
 */
/**
 * Where the wait has got to: closed (explain at once), checking, or past the
 * playbook's second wait (explain); and whether to offer WhatsApp yet.
 */
export function reviewWaitStage(rules: Rules, requestedAt: string, now: Date): { stage: 'closed' | 'checking' | 'explain'; offerWhatsApp: boolean } {
  const { askPhoneAfterMinutes, explainAfterMinutes } = rules.playbook.website.reviewWait;
  const minutes = (now.getTime() - Date.parse(requestedAt)) / 60_000;
  if (!isOpen(rules, now)) return { stage: 'closed', offerWhatsApp: true };
  return { stage: minutes < explainAfterMinutes ? 'checking' : 'explain', offerWhatsApp: minutes >= askPhoneAfterMinutes };
}

function waitingCard(options: ValueCheckerOptions, check: CheckRow, review: ReviewRow, now: Date, phoneProblem = '', phoneTyped = ''): string {
  const { rules } = options;
  const { stage, offerWhatsApp } = reviewWaitStage(rules, review.created_at, now);
  const link = `${options.publicBaseUrl.replace(/\/$/, '')}/value/${check.id}`;
  const lines: string[] = [];
  if (stage === 'closed') {
    lines.push(`<h3>Our team will review this when we're open</h3>
      <p class="lead">We're closed right now, so your figure is reviewed once we open. Nothing is decided automatically, and we won't guess a number.</p>`);
  } else if (stage === 'checking') {
    lines.push(`<h3>Our team is checking your figure</h3>
      <p class="lead">We haven't valued this exact item recently, so a member of our team is checking it now. This page updates by itself.</p>`);
  } else {
    lines.push(`<h3>Your estimate will follow once reviewed</h3>
      <p class="lead">Our team hasn't finished reviewing it yet. ${review.phone ? "We'll send it on WhatsApp, and it will appear here," : 'It will appear here'} as soon as it has been — there's no need to keep this page open.</p>`);
  }
  if (offerWhatsApp) lines.push(review.phone ? whatsappStep(rules, review, 4) : phoneForm(check, phoneProblem, phoneTyped));
  lines.push(`<p class="muted">Your result stays on this page: <a href="/value/${check.id}">${esc(link)}</a>. Save the link to come back to it — WhatsApp is optional.</p>`);
  if (stage === 'closed') lines.push(`<h4>Our hours</h4>${officeDetails(rules)}`);
  return `<div class="card">${lines.join('\n')}</div>`;
}

function phoneForm(check: CheckRow, problem = '', phoneTyped = ''): string {
  return `<form method="post" action="/value/${check.id}/phone" data-once>
    <h4>Get your result on WhatsApp</h4>
    <p>No need to keep this page open. Leave your WhatsApp number and we'll send your estimate there once it has been reviewed. Optional.</p>
    ${problem ? `<p class="verification-banner" role="alert" aria-live="assertive" id="phone-error">${esc(problem)}</p>` : ''}
    <label for="whatsapp">WhatsApp number</label>
    <input class="input" id="whatsapp" name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="24" placeholder="081 123 4567" required${problem ? ' aria-invalid="true" aria-describedby="phone-error"' : ''}${problem ? ` value="${esc(phoneTyped)}"` : ''}>
    <button class="btn btn-secondary" type="submit" data-busy="Saving…">Send my result on WhatsApp</button>
  </form>`;
}

/**
 * WhatsApp lets a business message someone free only within 24 hours of
 * their last message to it, so the customer sends one first. Nothing is ever
 * sent as a paid message (Lukas, 11 December 2026).
 */
function whatsappStep(rules: Rules, review: ReviewRow, heading = 3): string {
  const number = rules.playbook.whatsapp.replace(/\D/g, '').replace(/^0/, '264');
  const href = `https://wa.me/${number}?text=${encodeURIComponent(`Hi, please send my value check result here. Value check ${review.reference}`)}`;
  return `<h${heading}>One last step for WhatsApp</h${heading}>
    <p>Tap below and send us the message that appears. WhatsApp only lets us reply to someone who has written to us, so your result can then come straight to you.</p>
    <a class="btn btn-secondary" href="${esc(href)}">Open WhatsApp</a>`;
}

async function givePhone(req: IncomingMessage, res: ServerResponse, options: ValueCheckerOptions, check: CheckRow): Promise<void> {
  const { rules } = options;
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded' || !sameOrigin(req, options.publicBaseUrl)) {
    send(res, 403, page('Not allowed', '<h1>Please use the form on our website</h1>', rules.playbook.whatsapp), true);
    return;
  }
  let form: URLSearchParams;
  try { form = new URLSearchParams((await body(req, 1024)).toString('utf8')); }
  catch { send(res, 413, 'Too much', true); return; }
  const review = reviews(options).forCheck(check.id);
  if (!review) { redirect(res, `/value/${check.id}#result`, true); return; }
  const typed = (form.get('phone') ?? '').trim();
  if (!/^[\d\s+()-]{7,24}$/.test(typed) || !/^\d{7,15}$/.test(typed.replace(/\D/g, ''))) {
    send(res, 400, await resultPage(options, check, `That doesn't look like a phone number. Please type it like this: 081 123 4567.`, typed), true);
    return;
  }
  const number = normalizePhone(typed);
  // The first number may be given by anyone holding the link: a customer
  // who saved it opens it on another phone. Replacing a different number
  // needs this browser's check cookie; without it nothing changes and the
  // customer returns to the result page. A check made before the cookie
  // existed has no secret, and its number is kept once set. The WhatsApp
  // router's own repair of a badly typed number is separate and untouched.
  if (review.phone !== null && !samePhone(number, review.phone)) {
    if (!sameSecret(check.secret_hash, checkCookie(req, check.id))) {
      redirect(res, `/value/${check.id}#result`, true);
      return;
    }
  }
  reviews(options).setPhone(review.id, number);
  redirect(res, `/value/${check.id}#result`, true);
}

function isOpen(rules: Rules, now: Date): boolean {
  return openNow(rules.playbook.shop, now);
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

const PRELIMINARY = 'This is a preliminary estimate, not an offer: the final amount follows the inspection, the ownership check and approval, and may go up or down.';

/** The three figures, market value largest (playbook section 12). */
function threeFigures(market: string | null, loan: string, buy: string, basis: string): string {
  return `<div class="card card-highlight">
    ${market ? `<span class="label">Estimated current market value</span>
    <div class="price-display price-large price-accent" style="margin:var(--space-2) 0 var(--space-6)">${esc(market)}</div>` : ''}
    <div class="price-row"><span class="label">Estimated pawn loan<span class="badge">Keep it</span></span><strong class="price-accent">${esc(loan)}</strong></div>
    <div class="price-row"><span class="label">Estimated purchase offer<span class="badge">Most cash</span></span><strong class="price-success">${esc(buy)}</strong></div>
    <p class="muted" style="margin-top:var(--space-5)">${esc(basis)} ${PRELIMINARY}</p>
  </div>`;
}

function figuresCard(figures: Figures, basis: string): string {
  return threeFigures(figures.marketValueCents !== null ? formatAmount(figures.marketValueCents) : null, formatAmount(figures.loanCents), formatAmount(figures.buyNowCents), basis);
}

function rangeCard(answer: ValuationAnswer): string {
  const a = answer.appraisal!;
  // Market value to the nearest N$100 below; what we lend or pay to the N$50 below.
  return threeFigures(displayRange(a.marketLowCents, a.marketHighCents, 100), displayRange(a.loanLowCents, a.loanHighCents, 50),
    displayRange(a.buyNowLowCents, a.buyNowHighCents, 50),
    `Estimated from ${a.used.length} recent second-hand prices for this item, adjusted for the condition you gave.`);
}

function tooSmall(rules: Rules): string {
  return `<div class="card"><h3>This one is too small for us</h3>
    <p class="lead">We don't take on loans under ${esc(formatAmount(rules.playbook.loanSizing.minimumLoanCents))} — a small loan is the same work as a big one. If you have something worth more, we'd gladly look at it.</p>
    <a class="btn btn-secondary" href="/value">Check another item</a></div>`;
}

/**
 * Accepting moves to the next stage; it approves nothing (playbook section 12,
 * steps 4–5). Pawn or sell, then name, phone and email, then documents.
 */
function acceptCard(check: CheckRow, rules: Rules): string {
  return `<form class="card" method="get" action="/value/${check.id}/accept">
    <h3>Happy with this?</h3>
    <fieldset><legend>How would you like to go ahead?</legend>
      <label class="choice"><input type="radio" name="option" value="pawn" required checked> Pawn it — borrow against it and keep ownership</label>
      <label class="choice"><input type="radio" name="option" value="sell" required> Sell it to us — more cash now</label>
    </fieldset>
    <button class="btn btn-primary" type="submit">Accept preliminary offer</button>
    <p class="muted">Next we ask for your name, phone and email, then your ID and proof of ownership. Accepting does not guarantee the final amount or approve the transaction — the item still has its final inspection and ${esc(rules.playbook.ownerLabel)}'s approval.</p>
  </form>`;
}

/**
 * The accepted figures, as the application's estimate record. Read back from
 * the server's own figures, never from the page.
 */
function recordAcceptance(options: ValueCheckerOptions, check: CheckRow, figures: Figures): string {
  const { rules, store } = options;
  const { minimumLoanCents } = rules.playbook.loanSizing;
  const quote = {
    marketValueCents: figures.marketValueCents ?? 0, assessedValueCents: figures.assessedValueCents ?? 0,
    loanCents: figures.loanCents, buyNowCents: figures.buyNowCents,
    fromAdjustment: false, belowMinimum: figures.loanCents < minimumLoanCents, minimumLoanCents,
  };
  const description = (store.db.prepare('SELECT label FROM products WHERE key = ?').get(check.product_key) as { label: string } | undefined)?.label ?? check.description;
  const outcome = evaluatePrecheck(rules, {
    phase: 'estimate', category: check.category_slug, variant: null, description, answers: {},
    quote, marketValueCents: figures.marketValueCents, withheld: false,
  });
  const id = store.recordPrecheck({
    // What the figure rests on goes with it, for whoever inspects the item.
    categorySlug: check.category_slug, variant: null, description, status: outcome.status,
    answers: [...outcome.answers, { questionId: VALUE_CHECK_ANSWERS, attributes: JSON.parse(check.attributes) as Partial<ItemAttributes> }],
    loanCents: figures.loanCents, buyNowCents: figures.buyNowCents,
  });
  store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(figures.marketValueCents, id);
  return id;
}

function nextStepLink(rules: Rules, check: CheckRow, step: 'pawn' | 'sell' | 'team'): string {
  // Only for the team, or where the application cannot be opened here.
  const number = rules.playbook.whatsapp.replace(/\D/g, '').replace(/^0/, '264');
  const wants = step === 'sell' ? "I'd like to sell" : step === 'pawn' ? "I'd like to pawn" : "I'd like a valuation for";
  return `https://wa.me/${number}?text=${encodeURIComponent(`Hi, ${wants} my ${check.description}. (Value check ${check.id.slice(0, 6).toUpperCase()})`)}`;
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
export function clientHash(req: IncomingMessage, secret: string, now: Date): string {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  const address = forwarded.at(-1) ?? req.socket.remoteAddress ?? 'unknown';
  return createHmac('sha256', secret).update(`${now.toISOString().slice(0, 10)}|${address}`).digest('hex').slice(0, 32);
}

function shortLabel(label: string): string {
  return label.replace(/\s*\(.*\)$/, '');
}

function redirect(res: ServerResponse, location: string, privatePage = false): void {
  res.writeHead(303, { ...(privatePage ? noindexHeaders() : {}), location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end();
}

/**
 * Answers a value-check page. The public check itself (`/value`) goes out
 * without a robots header and stays indexable; one customer's result page
 * (`/value/<id>`) and its steps go out with `X-Robots-Tag: noindex`, so a
 * shared link cannot become a search result (`web/search-engines.ts`).
 */
function send(res: ServerResponse, status: number, html: string, privatePage = false): void {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    ...(privatePage ? noindexHeaders() : {}),
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src ${SUBMIT_SCRIPT_HASH}; img-src 'self' data:; form-action 'self' https://wa.me; base-uri 'none'; frame-ancestors 'none'`,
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
  return Buffer.from(Buffer.concat(chunks));
}
