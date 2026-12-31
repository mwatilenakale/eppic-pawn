/**
 * The website as a visitor meets it: landing page, pre-check form, and the
 * handoff to WhatsApp.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { normalizePhone } from '../src/whatsapp/webhook.ts';
import { buildServer } from '../src/server.ts';
import { precheckQuestions } from '../src/web/precheck.ts';

const rules = loadRules();

const config = {
  port: 0,
  whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
  ownerPhone: '+264811110000',
  ownerName: 'Lukas',
  publicBaseUrl: 'http://127.0.0.1',
  dbPath: ':memory:',
  mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-web-')),
  mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  anthropicApiKey: null,
  openaiApiKey: null,
  valuatorProvider: null,
};

let store: Store;
let base: string;
let built: ReturnType<typeof buildServer>;
const emailedLinks=new Map<string,string>();

before(async () => {
  store = new Store(':memory:', { mediaDirectory: config.mediaDirectory, mediaKey: config.mediaKey });
  built = buildServer(config, { transport: new MemoryTransport(), store, valuator: null, verificationMailer:async m=>{emailedLinks.set(m.to,m.url);} });
  await new Promise<void>((resolve) => built.server.listen(0, resolve));
  const { port } = built.server.address() as { port: number };
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  built.server.close();
  store.close();
});

const get = async (path: string) => {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, html: await response.text() };
};

const post = async (path: string, fields: Record<string, string>) => {
  let cookie = '';
  if(path==='/continue' && fields.step==='details') {
    const start=await fetch(base+path,{method:'POST',body:new URLSearchParams({precheck:fields.precheck!,option:fields.option!})});
    cookie=start.headers.get('set-cookie')?.split(';')[0] ?? '';
    const html=await start.text();
    fields={email:`customer+${fields.precheck}@example.test`,...fields,csrf:/name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? ''};
  }
  const response=await fetch(base+path,{method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded',cookie},body:new URLSearchParams(fields)});
  if(response.status===303) {
    const access=new URL(emailedLinks.get(fields.email!)!);
    const confirmation=await fetch(base+access.pathname), confirmationHtml=await confirmation.text();
    const verified=await fetch(base+access.pathname,{method:'POST',redirect:'manual',headers:{cookie:confirmation.headers.get('set-cookie')!.split(';')[0]!},body:new URLSearchParams({token:access.pathname.split('/').pop()!,csrf:/name="csrf" value="([^"]+)"/.exec(confirmationHtml)![1]!})});
    const next=await fetch(base+response.headers.get('location'),{headers:{cookie:verified.headers.get('set-cookie')?.split(';')[0] ?? ''}});
    return {status:next.status,html:await next.text()};
  }
  return {status:response.status,html:await response.text()};
};

describe('the landing page', () => {
  test('lists exactly the categories the playbook accepts', async () => {
    const { status, html } = await get('/');
    assert.equal(status, 200);

    // Cards show the short label — "Phones", not "Phones (iPhone and Android)" —
    // so the grid fits on a phone. The variant is asked on the next step.
    for (const category of rules.categories) {
      assert.match(html, new RegExp(category.label.replace(/\s*\(.*\)$/, '')));
      assert.match(html, new RegExp(`/value\\?category=${category.slug}`));
    }
    // Whole words. Unanchored, this matched "transcribed" in a stylesheet
    // comment and failed a page that offers no furniture whatsoever — the
    // point is that the shop does not advertise categories it will not take,
    // not that six letters never occur in that order.
    assert.doesNotMatch(html, /\b(furniture|beds?|fridges?)\b/i);
  });

  test('promotes collection with a quoted fee and no published amount', async () => {
    const {html}=await get('/');
    // Lukas's wording, 11 December 2026 (playbook section 12).
    assert.match(html,/Come to our shop, or we can come to you\./);
    assert.match(html,/We can assess and collect your item in the comfort of your own home within Windhoek\. A collection fee applies and is confirmed before booking\. Outside Windhoek\? Contact us to discuss possible arrangements\./);
    assert.doesNotMatch(html,/N\$\s?\d/);
  });

  // Lukas, 11 December 2026: "Publish the correct office details."
  test('publishes the office address and hours from the playbook', async () => {
    for (const path of ['/', '/visit']) {
      const {html}=await get(path);
      assert.match(html,/11 Delius Street, Windhoek West/);
      assert.match(html,/Monday–Saturday: 08:00–17:00/);
      assert.match(html,/Closed on Sundays and public holidays/);
      assert.doesNotMatch(html,/confirm the store address|Windhoek only/i);
    }
    assert.match((await get('/visit')).html,/Outside Windhoek\? Contact us to discuss possible arrangements/);
    assert.match((await get('/visit')).html,/You don(?:'|&#39;)t need an appointment/, 'the office takes walk-ins');
  });
  test('loads nothing from anywhere else', async () => {
    const { html } = await get('/');
    assert.doesNotMatch(html, /<script[^>]+src=/i);
    // The structured data names the shop's own origin and schema.org in its
    // JSON; neither is fetched. What must never appear is an asset pulled
    // from another server.
    assert.doesNotMatch(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, ''),
      /https?:\/\/(?!wa\.me)/i, 'no third-party assets');
  });

  test('says it is a pawn shop, above the fold and not only in the footer', async () => {
    const { html } = await get('/');
    const header = html.slice(0, html.indexOf('How it works'));
    assert.match(header, /pawn shop/i, 'a visitor must know what kind of business this is');
  });

  test('offers all three figures a visitor came for', async () => {
    const { html } = await get('/');
    const header = html.slice(0, html.indexOf('How it works'));
    assert.match(header, /second-hand market value/i, 'what the item is worth');
    assert.match(header, /borrow against it/i, 'what we would lend against it');
    assert.match(header, /estimated purchase offer/i, 'what we would pay for it');
  });

  // The signing gate is real and enforced in `sign()`: the agreement cannot be
  // signed until the item is in the shop and has been checked. The page used to
  // promise the opposite — "You sign on your phone, then bring the item in" —
  // which sent customers to a link that correctly refused them.
  test('does not promise signing before the item is in the shop', async () => {
    const { html } = await get('/');
    const steps = [...html.matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1]!);
    const bringsItIn = steps.findIndex((step) => /bring the item in/i.test(step));
    const signs = steps.findIndex((step) => /\bsign\b/i.test(step));

    assert.ok(bringsItIn >= 0, 'the page should say the item comes in');
    assert.ok(signs >= 0, 'the page should say when signing happens');
    assert.ok(signs > bringsItIn, 'signing must be described after the item arrives, not before');
    assert.doesNotMatch(html, /sign[^.]*then bring the item in/i);
  });
});

describe('the pre-check form', () => {
  // Process review T2: the Value Checker is the one way to a figure. An old
  // /apply link, bookmark or shared URL lands on it, category kept.
  test('old /apply links go to the Value Checker, category kept', async () => {
    for (const [from, to] of [['/apply', '/value'], ['/apply?category=phones', '/value?category=phones'],
      ['/apply?category=phones&variant=iphone', '/value?category=phones']] as const) {
      const response = await fetch(`${base}${from}`, { redirect: 'manual' });
      assert.equal(response.status, 303, from);
      assert.equal(response.headers.get('location'), to, from);
    }
  });
  /**
   * Playbook section 2, "Something else", from 21 October 2026. The page used
   * to answer "We don't take fridge" on its own authority. Whether the shop
   * takes something is Lukas's decision, and the site has no way to ask him —
   * so it says what it honestly can and points at the number where he does
   * get asked.
   */
  test('a category the playbook does not take is not refused outright', async () => {
    const { status, html } = await get('/apply?category=fridge');
    assert.equal(status, 404, 'still not a page we can price');

    assert.match(html, /don(&#39;|')t normally take fridge/);
    assert.match(html, /isn(&#39;|')t an automatic no/);
    assert.match(html, /ask our team/);
    assert.match(html, /wa\.me/, 'with a way to actually ask him');
    assert.match(html, /Consoles/, 'and the five it can price now');
  });
});

describe('submitting the pre-check', () => {
  test('an unpriced item can continue on the website or optional WhatsApp', async () => {
    const {status,html}=await post('/apply',{category:'tvs',description:'Samsung 55 inch Smart TV'});
    assert.equal(status,200);
    assert.match(html,/A person needs to value your item/);
    assert.match(html,/action="\/continue"/);
    assert.match(html,/WhatsApp is optional/);
    assert.doesNotMatch(html,/N\$\s?\d/);
  });
  test('quick estimates do not pretend technical questions were answered', async () => {
    const questions=precheckQuestions(rules,'tvs',null);
    const answers=Object.fromEntries(questions.map(q=>[q.id,'no']));
    await post('/apply',{category:'tvs',description:'Samsung smart TV',...answers});
    const row=store.db.prepare("SELECT answers FROM prechecks ORDER BY rowid DESC LIMIT 1").get() as {answers:string};
    assert.deepEqual(JSON.parse(row.answers),[]);
  });
  test('what the visitor typed cannot become markup', async () => {
    const { html } = await post('/apply', {
      category: 'laptops',
      description: '<script>alert("x")</script>',
    });
    assert.doesNotMatch(html, /<script>alert/, 'never rendered as markup');
    assert.match(html, /%3Cscript%3E/, 'it rides in the WhatsApp link, URL-encoded');
  });

  test('the pre-check is recorded as demand, with nothing that identifies anyone', async () => {
    const before = store.precheckCounts().reduce((total, row) => total + row.count, 0);
    await post('/apply', { category: 'consoles', description: 'PS5 disc edition' });

    const counts = store.precheckCounts();
    assert.equal(counts.reduce((total, row) => total + row.count, 0), before + 1);
    assert.ok(counts.some((row) => row.category_slug === 'consoles'));

    const row = store.db.prepare("SELECT * FROM prechecks WHERE category_slug = 'consoles'").get() as Record<string, unknown>;

    // Migration 18 added lead columns, because a visitor who chooses a figure
    // and gives their number is a lead worth keeping. The guarantee this test
    // protects is unchanged and now stated as what it always meant: a visitor
    // who only looked is still stored anonymously. Asserting the columns are
    // empty is stronger than asserting they do not exist — a column that is
    // never allowed to be filled is a column that cannot leak.
    for (const column of ['lead_name', 'lead_phone', 'chosen_at', 'chosen_option', 'chosen_amount_cents']) {
      assert.equal(row[column], null, `${column} must be empty until they choose and sign up`);
    }
    // Values only. The column *names* now contain "name" and "phone", which
    // is not personal data — the first version of this assertion serialised
    // the whole row and so caught its own headings.
    assert.doesNotMatch(JSON.stringify(Object.values(row)), /\+264|@|\b\d{9,}\b/i, 'no personal data is stored');
  });

  test('an unknown category on submit cannot trigger a valuation', async () => {
    const {status,html}=await post('/apply',{category:'a double bed'});
    assert.equal(status,400);
    assert.match(html,/choose a category/i);
  });});

function escapeForHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The staff dashboard route. An unknown token and a revoked one must be
 * indistinguishable from outside, so the page cannot be found by guessing.
 */
describe('the staff link', () => {
  test('a valid token gets the dashboard', async () => {
    const user = store.ensureUser({ name: 'Petrus Haufiku', phone: '+264811112222', role: 'inspector' });
    const { token } = store.issueStaffToken(user.id, 'counter phone');

    const response = await fetch(`${base}/staff/${token}`);
    assert.equal(response.status, 200);

    const html = await response.text();
    assert.match(html, /Waiting on Lukas/);
    assert.match(html, /Petrus/, 'greeted by name');
  });

  test('an unknown token, a revoked one and nonsense all look the same', async () => {
    const user = store.ensureUser({ name: 'Gone', phone: '+264811113333', role: 'inspector' });
    const { token, id } = store.issueStaffToken(user.id, 'lost phone');
    store.revokeStaffToken(id, store.owner()!.id);

    const statuses = await Promise.all(
      [token, 'x'.repeat(43), 'not-a-real-token-but-long-enough-here'].map(async (candidate) =>
        (await fetch(`${base}/staff/${candidate}`)).status,
      ),
    );
    assert.deepEqual(statuses, [404, 404, 404]);
  });

  test('the dashboard is not reachable without a token at all', async () => {
    for (const path of ['/staff', '/staff/', '/staff/short']) {
      assert.equal((await fetch(`${base}${path}`)).status, 404, `${path} should not resolve`);
    }
  });
});

/**
 * Answers survive being corrected, and the page does not claim research.
 *
 * Codex's website audit, findings E and D. The form re-rendered every radio
 * with "not sure" checked, so a customer corrected on their description got
 * eight answers silently reset — and re-submitting recorded "not sure"
 * against questions they had answered yes, which tells the shop something
 * untrue about the item rather than merely annoying the customer.
 */
describe('a corrected form keeps what the customer already said', () => {
  test('a description correction keeps the description without adding technical fields', async () => {
    const corrected=await post('/apply',{category:'phones',variant:'iphone',description:'iPhone 13 Pro, good condition'});
    assert.match(corrected.html,/please add its/i);
    assert.match(corrected.html,/value="iPhone 13 Pro, good condition"/);
    assert.doesNotMatch(corrected.html,/type="radio"/);
  });

  // Changed deliberately on 6 December 2026. "not sure" used to be
  // pre-checked, so every question a customer skipped arrived as an explicit
  // "not sure" — the shop being told they looked and could not tell, when
  // they had not read it. Those now arrive as `unanswered`, which is checked
  // in person identically; the difference is what the shop is told it was
  // told.
  //
  // The "but 'not sure' is still offered" half of this went when screening
  // was deferred past the estimate: the first page asks for a description,
  // not a checklist. What must stay true is that nothing on it is answered
  // for the customer, whatever it ends up asking.
  // The Value Checker, since T2 the only estimate form. "I have the box" and
  // "I have the charger" used to start ticked (Lukas, 11 December 2026: fix).
  test('a first visit pre-selects nothing at all', async () => {
    for (const category of rules.categories) {
      const { html } = await get(`/value?category=${category.slug}`);
      assert.equal(
        [...html.matchAll(/<input[^>]*\schecked/g)].length, 0,
        `${category.slug}: nothing is answered on the customer's behalf`,
      );
    }
    assert.match((await get('/value?category=phones')).html, /name="model"/, 'the page asks what the item is');
  });
});

/**
 * Choosing a figure, and only then being asked who you are.
 *
 * Lukas, 24 November 2026: *"Somebody must only sign up after they choose the
 * amounts. After the evaluator runs and gives numbers, after they choose the
 * number, then they must sign up to continue."*
 *
 * Before this the page showed every figure at once and offered a single
 * "Continue on WhatsApp" link, so the shop never learned which of the two
 * deals a visitor wanted, and learned nothing at all about anybody who did not
 * go on to send a message.
 */
describe('choosing a figure, then signing up', () => {
  // A remembered adjustment stands in for the valuator, which has no key in
  // these tests — the same path a reused price takes in production. Consoles
  // are cleared for public figures here: since phase 3 nothing is shown in a
  // category that has not passed its accuracy test.
  const priced = async () => {
    const { PriceMemory } = await import('../src/valuator/memory.ts');
    const owner = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
    store.db.prepare('INSERT OR IGNORE INTO public_range_categories (category_slug, cleared_by, cleared_at) VALUES (?,?,?)').run('consoles', owner.id, new Date().toISOString());
    new PriceMemory(store, rules).remember({
      key: { categorySlug: 'consoles', description: 'PS5 disc edition' },
      loanCents: 180_000, buyNowCents: 207_000, marketValueCents: 500_000, assessedValueCents: 375_000,
      note: 'fixture', adjustedBy: owner.id,
    });
    const { html } = await post('/apply', { category: 'consoles', description: 'PS5 disc edition' });
    return { html, precheckId: /name="precheck" value="([^"]+)"/.exec(html)?.[1] };
  };

  test('both figures are offered as a choice, and nothing is asked before one is made', async () => {
    const { html } = await priced();

    assert.match(html, /Which would you like/i);
    assert.match(html, /Pawn it, keep it/i);
    assert.match(html, /Sell it to us/i);
    assert.match(html, /N\$1,800\.00/, 'the loan figure is on its own button');
    assert.match(html, /N\$2,070\.00/, 'and the buy-outright figure on the other');

    // The promise the landing page makes, kept all the way to here.
    assert.doesNotMatch(html, /name="phone"/, 'no phone field before they choose');
    assert.doesNotMatch(html, /name="name"/, 'and no name field');
  });

  test('the choice comes before application guidance', async () => {
    const {html}=await priced();
    assert.ok(html.indexOf('Which would you like')<html.indexOf('What happens next?'));
    assert.doesNotMatch(html,/Assessed value/);
  });
  test('choosing asks for two things and no password', async () => {
    const { precheckId } = await priced();
    const { html } = await post('/continue', { precheck: precheckId!, option: 'sell' });

    assert.match(html, /N\$2,070\.00/, 'it says what they chose');
    assert.match(html, /name="name"/);
    assert.match(html, /name="phone"/);
    // The page says "no password" in words, so assert on the field, not the prose.
    assert.doesNotMatch(html, /type="password"/i);
    // Google hands back an email address, and every step after this happens on
    // WhatsApp. An email is the one identifier the business cannot use.
    assert.doesNotMatch(html, /accounts\.google|sign in with google/i);
  });

  test('a bad phone number is refused without losing the choice', async () => {
    const { precheckId } = await priced();
    const { html } = await post('/continue', { precheck: precheckId!, option: 'pawn', step: 'details', name: 'Maria', phone: 'nope' });

    assert.match(html, /doesn(?:'|&#39;)t look like a phone number\. Please type it like this/i);
    assert.match(html, /N\$1,800\.00/, 'still shows what they chose');
    assert.equal(store.leads().length, 0, 'and records nothing');
  });

  test('contact details create a private application without asserting identity', async () => {
    const {precheckId}=await priced();
    const {html}=await post('/continue',{precheck:precheckId!,option:'sell',step:'details',name:'Maria Shikongo',phone:'081 123 4567'});
    assert.match(html,/Thanks, Maria/);
    assert.match(html,/still an estimate/i);
    const app=store.db.prepare('SELECT * FROM web_applications WHERE precheck_id=? ORDER BY rowid DESC LIMIT 1').get(precheckId!)!;
    assert.equal(app.name,'Maria Shikongo');assert.equal(app.phone,'081 123 4567');
    assert.equal(app.email,`customer+${precheckId}@example.test`);assert.equal(app.option,'sell');assert.equal(app.amount_cents,207_000);
    assert.equal(store.precheck(precheckId!)?.lead_name,null,'does not overwrite a shared anonymous estimate with identity');
  });
  // The figure is read from the server's own record. A hidden field is
  // whatever the browser says it is, and a forged post must not be able to
  // file a lead at an invented number.
  test('the amount cannot be forged through the form', async () => {
    const { precheckId } = await priced();
    await post('/continue', {
      precheck: precheckId!, option: 'pawn', step: 'details', name: 'Forger', phone: '081 999 0000',
      amount: '99999999', amountCents: '99999999', chosen_amount_cents: '99999999', loanCents: '99999999',
    });

    assert.equal(store.db.prepare('SELECT amount_cents FROM web_applications WHERE precheck_id=? ORDER BY rowid DESC LIMIT 1').get(precheckId!)?.amount_cents, 180_000, 'the server decides what was offered');
  });

  test('a stale tab goes back to the start rather than breaking', async () => {
    const { status, html } = await post('/continue', { precheck: 'not-a-real-id', option: 'pawn' });
    assert.equal(status, 404);
    assert.match(html, /too old/i);
    assert.match(html, /What do you have/i);
  });
});

/**
 * Serving the shop's own domain.
 *
 * eppicpawnshop.com was registered on 5 December 2026. Three hostnames then
 * reach the same server — the apex, the www form, and the fly.dev name — and
 * all three have to work, because Meta is configured with one, customers
 * follow links built from another, and the owner's dashboard link may be on a
 * third while the domain is still propagating.
 *
 * The reason this is a test rather than an assumption: the obvious tidy-up —
 * a redirect from www to the apex at the DNS or CDN layer — answers a POST
 * with 301, and webhook senders do not follow redirects on a POST. Every
 * customer message would be dropped and the logs would show nothing arriving.
 * These assertions are what makes it safe to say "don't add a redirect, you
 * don't need one".
 */
describe('the shop\'s own domain', () => {
  const hosts = ['eppicpawnshop.com', 'www.eppicpawnshop.com', '127.0.0.1'];

  test('the landing page is served on every hostname that reaches it', async () => {
    for (const host of hosts) {
      const response = await fetch(`${base}/`, { headers: { host } });
      assert.equal(response.status, 200, `${host} must be served, not redirected`);
      assert.match(await response.text(), /pawn shop/i);
    }
  });

  test('nothing answers a request with a redirect', async () => {
    // A 301 here is the failure mode the guide warns about. Checked on the
    // webhook path above all, since that is the one that matters. (Not
    // /apply: since process review T2 that one old page path answers 303 to
    // /value on purpose, on every host alike.)
    for (const host of hosts) {
      for (const path of ['/', '/health', '/value']) {
        const response = await fetch(`${base}${path}`, { headers: { host }, redirect: 'manual' });
        assert.ok(
          response.status < 300 || response.status >= 400,
          `${host}${path} answered ${response.status}; a redirect here would break webhook POSTs`,
        );
      }
    }
  });

  test('health answers on every hostname, which is what the certificate check needs', async () => {
    for (const host of hosts) {
      const response = await fetch(`${base}/health`, { headers: { host } });
      assert.equal(response.status, 200);
      assert.equal((await response.text()).trim(), 'ok');
    }
  });
});

/**
 * The approved motion design, 6 December 2026.
 *
 * `docs/design/eppic-approved-motion.html` is an implementation standard, not
 * inspiration, so these assert the things a redesign could quietly lose: the
 * exact gold, the five keyframes at their own timings, original drawings
 * rather than emoji, and a still picture for anyone who has asked their
 * system for less motion.
 */
describe('the approved motion design', () => {
  // The pages somebody arrives on. The estimate, the sign-up and the private
  // application are deliberately not here: they lead with their own content,
  // not with a stage. See docs/design/visual-design-standard.md.
  // Since process review T2 the estimate pages are the Value Checker's.
  const pages = ['/', '/value', '/value?category=phones',
                 '/shop', '/collection', '/visit'];

  test('every public page carries the approved palette', async () => {
    for (const path of pages) {
      const { status, html } = await get(path);
      assert.equal(status, 200, `${path} did not answer`);
      assert.match(html, /--accent-gold: #f5aa24/, `${path} lost the approved gold`);
      assert.match(html, /--stage-glow: #2b2114/, `${path} lost the radial glow`);
    }
  });

  test('the five keyframes are present at the reference timings', async () => {
    const { html } = await get('/');
    for (const [selector, animation] of [
      ['.hero', 'emerge 1.2s ease both'],
      ['.ring', 'pulse 3s infinite'],
      ['.scan', 'scan 2.5s ease-in-out infinite'],
      ['.cardmove', 'float 3s ease-in-out infinite'],
      ['.parcel', 'arrive 2.8s ease-in-out infinite'],
    ] as const) {
      assert.ok(html.includes(`animation: ${animation}`), `${selector} is not animated as approved`);
    }
    for (const name of ['emerge', 'pulse', 'scan', 'arrive', 'float']) {
      assert.match(html, new RegExp(`@keyframes ${name} `), `@keyframes ${name} is missing`);
    }
  });

  test('each page gets its own illustration, and the right one', async () => {
    const marks: [string, RegExp][] = [
      ['/', /class="ring"/],
      ['/value', /class="scan"/],
      ['/value?category=phones', /class="scan"/],
      ['/shop', /class="cardmove"/],
      ['/collection', /class="parcel"/],
      ['/visit', /class="parcel"/],
    ];
    for (const [path, mark] of marks) {
      const { html } = await get(path);
      assert.match(html, mark, `${path} is missing its approved illustration`);
      assert.match(html, /<svg /, `${path} draws nothing`);
    }
  });

  test('the illustrations are drawn, not borrowed', async () => {
    for (const path of pages) {
      const { html } = await get(path);
      // No emoji anywhere: the category row used to be five pictures drawn by
      // whoever made the visitor's phone, in their colours rather than ours.
      assert.doesNotMatch(html, /\p{Extended_Pictographic}/u, `${path} still contains an emoji`);
      // And nothing is fetched from anywhere. The questions page carries one
      // inline script — the loading feedback on submit — which is part of the
      // document and costs no round trip; what must never appear is a script,
      // image, font or frame pulled off another server.
      assert.doesNotMatch(html, /<img|<iframe|@import/i, `${path} loads something`);
      assert.doesNotMatch(html, /<script[^>]+src=/i, `${path} loads an external script`);
      // The landing page's structured data names the shop's own origin and
      // schema.org inside its JSON, which is text, not a fetch.
      assert.doesNotMatch(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, ''),
        /https?:\/\/(?!wa\.me)/i, `${path} references an outside origin`);
    }
  });

  test('illustrations take their colour from tokens, never a literal', async () => {
    for (const path of pages) {
      const { html } = await get(path);
      const body = html.slice(html.indexOf('</style>'));
      assert.doesNotMatch(body, /#[0-9a-f]{3,8}\b/i, `${path} writes a raw hex into the markup`);
    }
  });

  test('a visitor who asked for less motion gets a still picture', async () => {
    const { html } = await get('/');
    const query = html.slice(html.indexOf('@media (prefers-reduced-motion: reduce)'));
    assert.match(query, /animation-iteration-count: 1 !important/);
    assert.match(query, /animation-duration: 0\.01ms !important/);
    // The scan line has a resting place, so stopping it does not drop it
    // wherever the flex row happened to leave it.
    assert.match(html, /\.scan \{[^}]*top: 55px/s);
  });

  test('every page has exactly one h1, and it is the stage', async () => {
    for (const path of pages) {
      const { html } = await get(path);
      const headings = [...html.matchAll(/<h1[^>]*>/g)];
      assert.equal(headings.length, 1, `${path} has ${headings.length} h1 headings, expected 1`);
      assert.match(headings[0]![0]!, /class="stage-title"/, `${path}'s h1 is not the stage`);
    }
  });

  test('the stage is a heading, not a decoration a screen reader skips', async () => {
    for (const [path, title] of [
      // Lukas's headline for page one, 11 December 2026; the illustration is unchanged.
      ['/', 'What is your item worth?'],
      ['/shop', 'Find your next favourite.'],
      ['/collection', 'We come to you.'],
    ] as const) {
      const { html } = await get(path);
      assert.ok(html.includes(`<h1 class="stage-title">${title}</h1>`), `${path} lost its approved headline`);
    }
  });
});

describe('the shop', () => {
  test('shows nothing when nothing has been authorised for sale', async () => {
    const { status, html } = await get('/shop');
    assert.equal(status, 200);
    assert.match(html, /Nothing in the window today/);
  });

  test('is reachable from every page, prominently', async () => {
    for (const path of ['/', '/value?category=phones', '/collection']) {
      const { html } = await get(path);
      assert.match(html, /<nav class="site-nav"/, `${path} has no navigation`);
      assert.match(html, /href="\/shop">Shop</, `${path} does not link to the shop`);
    }
  });

  // Process review, blueprint Q3: one step bar, the same words everywhere.
  test('the step bar marks where the customer is: item first, then its value', async () => {
    const active = (html: string) => html.match(/step-label active">([^<]+)</)?.[1];
    assert.equal(active((await get('/')).html), 'Your item');
    assert.equal(active((await get('/value')).html), 'Your item');
  });

  // Process review, blueprint Q6: four items, and every one resolves.
  test('the menu is Value an item, My item, Visit us, Shop, and every link works', async () => {
    const { html } = await get('/');
    const nav = html.match(/<nav class="site-nav"[\s\S]*?<\/nav>/)![0];
    const links = [...nav.matchAll(/href="([^"]+)">([^<]+)</g)].map((match) => [match[1], match[2]]);
    assert.deepEqual(links.map(([, label]) => label), ['Value an item', 'My item', 'Visit us', 'Shop']);
    for (const [href] of links) assert.equal((await get(href!)).status, 200, `${href} does not resolve`);
  });

  test("never lists an item that is still somebody else's", async () => {
    // The guard is in the query, not the page: `sellableItems()` reads only
    // authorisations that are approved *and* photographed. An item under a
    // live loan has no such row, so there is no path from this route to it.
    // Asserted here because the consequence of getting it wrong — a customer
    // finding their own television for sale while they are still paying for
    // it — is the worst thing the website could do.
    const { Sales } = await import('../src/book/sale.ts');
    const sellable = new Sales(store, rules).sellableItems();
    assert.deepEqual(sellable, [], 'an empty book should offer no stock');
    const { html } = await get('/shop');
    assert.doesNotMatch(html, /Reference [A-Z0-9]{4}/);
  });
});

describe('the collection service', () => {
  test('quotes the playbook fee and nothing else', async () => {
    const { status, html } = await get('/collection');
    assert.equal(status, 200);
    const { feeCents, largestItem } = rules.playbook.collectionService;
    const { formatAmount } = await import('../src/money.ts');
    assert.ok(html.includes(formatAmount(feeCents)), 'the page does not show the playbook fee');
    assert.ok(html.includes(largestItem.replace(/\*/g, '')), 'the page does not state the size ceiling');
  });

  test('says plainly that paying for a collection buys no decision', async () => {
    const { html } = await get('/collection');
    assert.match(html, /Collecting is not approving/);
    assert.match(html, /buys the journey, not the loan/);
    assert.match(html, /still decides/);
  });

  test('does not offer to collect a vehicle', async () => {
    const { html } = await get('/collection');
    assert.match(html, /We can(?:'|&#39;)t collect vehicles/);
  });
});

// Website review, 31 December 2026: what a customer meets before they have
// typed anything: a name at the top, a number they can tap, and a link that
// previews properly when shared.
describe('the first impression', () => {
  const chat = `https://wa.me/${normalizePhone(rules.playbook.whatsapp).replace('+', '')}`;

  test('every page names the shop at the top and links home', async () => {
    for (const path of ['/', '/value?category=phones', '/visit', '/shop', '/collection']) {
      const { html } = await get(path);
      const brand = html.indexOf('class="site-brand" href="/"');
      assert.ok(brand >= 0 && brand < html.indexOf('<nav class="site-nav"'), `${path} has no name above the menu`);
    }
  });

  test("the shop's WhatsApp number, from the playbook, can be tapped on every page", async () => {
    for (const path of ['/', '/value?category=phones', '/visit', '/shop', '/collection', '/privacy', '/terms']) {
      const { html } = await get(path);
      assert.ok(new RegExp(`<a href="${chat}(\\?text=[^"]*)?">${rules.playbook.whatsapp}</a>`).test(html), `${path} prints the number without a link`);
    }
  });

  test('a shared link shows the page title and what the shop does, with the pawn as its icon', async () => {
    const { html } = await get('/');
    assert.match(html, /<title>[^<]*What is your item worth\?<\/title>/);
    assert.match(html, /<meta name="description" content="Eppic Pawn Shop, Windhoek/);
    assert.match(html, /<link rel="icon" href="\/favicon.svg">/);
    const icon = await fetch(`${base}/favicon.svg`);
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/svg+xml');
    assert.match(await icon.text(), /^<svg [^>]*fill="#f5aa24"/);
  });

  test('the homepage says what the shop does, using the playbook categories', async () => {
    const { html } = await get('/');
    const lead = html.match(/Cash loans against ([^<]+), in /)?.[1] ?? '';
    for (const category of rules.categories) {
      const name = category.label.replace(/\s*\(.*\)$/, '');
      assert.match(lead, new RegExp(name, 'i'), `${name} is missing from "${lead}"`);
    }
  });

  test('the Visit page offers calling and WhatsApp as buttons', async () => {
    const { html } = await get('/visit');
    assert.match(html, /class="btn btn-secondary" href="tel:/);
    assert.match(html, new RegExp(`class="btn btn-secondary" href="${chat}">Message us on WhatsApp`));
  });
});

// Lukas, 23 December 2026: a short "Common questions" instead of a website
// chatbot, every answer from the playbook, and a WhatsApp link that opens
// with a message already typed.
describe('common questions', () => {
  test('is a page of its own, in the sitemap, linked from every footer', async () => {
    const { status } = await get('/questions');
    assert.equal(status, 200);
    assert.match((await get('/sitemap.xml')).html, /\/questions<\/loc>/);
    for (const path of ['/', '/value?category=phones', '/visit', '/shop']) {
      assert.match((await get(path)).html, /<a href="\/questions">Common questions<\/a>/, `${path} has no link`);
    }
  });

  test('answers from the playbook: categories, ID, proof threshold, hours, collection fee', async () => {
    const { html } = await get('/questions');
    for (const category of rules.categories) {
      assert.match(html, new RegExp(category.label.replace(/\s*\(.*\)$/, ''), 'i'), `${category.slug} missing`);
    }
    const threshold = `N$${(rules.playbook.proofOfPurchaseAboveCents / 100).toLocaleString('en-US')}`;
    assert.ok(html.includes(`For items worth ${threshold} or more`), 'proof threshold not from the playbook');
    assert.match(html, /Your ID: clear photos of it are enough/);
    assert.ok(html.includes(rules.playbook.shop.address.split(',')[0]!), 'address missing');
    assert.match(html, new RegExp(`N\\$${rules.playbook.collectionService.feeCents / 100}`), 'collection fee missing');
  });

  test('publishes no interest rate and promises no review time', async () => {
    const { html } = await get('/questions');
    const text = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, /\d+\s*%|interest/i, 'rates stay off the website until architecture section 0 is settled');
    assert.doesNotMatch(text, /within \d+ (minutes|hours)/i, 'the playbook promises no delivery time');
    assert.doesNotMatch(text, new RegExp(config.ownerName), 'customers are told "our team"');
    assert.match(text, /Nothing is agreed until you sign/);
  });

  test('the footer WhatsApp link opens with a message already typed', async () => {
    const { html } = await get('/');
    assert.match(html, /href="https:\/\/wa\.me\/\d+\?text=Hi%2C%20I%20have%20a%20question\."/);
  });
});
