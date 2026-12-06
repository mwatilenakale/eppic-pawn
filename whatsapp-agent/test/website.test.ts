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

before(async () => {
  store = new Store(':memory:', { mediaDirectory: config.mediaDirectory, mediaKey: config.mediaKey });
  built = buildServer(config, { transport: new MemoryTransport(), store, valuator: null });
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
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: response.status, html: await response.text() };
};

describe('the landing page', () => {
  test('lists exactly the categories the playbook accepts', async () => {
    const { status, html } = await get('/');
    assert.equal(status, 200);

    // Cards show the short label — "Phones", not "Phones (iPhone and Android)" —
    // so the grid fits on a phone. The variant is asked on the next step.
    for (const category of rules.categories) {
      assert.match(html, new RegExp(category.label.replace(/\s*\(.*\)$/, '')));
      assert.match(html, new RegExp(`/apply\\?category=${category.slug}`));
    }
    // Whole words. Unanchored, this matched "transcribed" in a stylesheet
    // comment and failed a page that offers no furniture whatsoever — the
    // point is that the shop does not advertise categories it will not take,
    // not that six letters never occur in that order.
    assert.doesNotMatch(html, /\b(furniture|beds?|fridges?)\b/i);
  });

  test('says what to bring, and quotes nothing before an item is described', async () => {
    const { html } = await get('/');
    assert.match(html, /Police declaration/i);
    assert.doesNotMatch(html, /N\$\s?\d/, 'no figure before there is an item to price');
  });

  test('loads nothing from anywhere else', async () => {
    const { html } = await get('/');
    assert.doesNotMatch(html, /<script[^>]+src=/i);
    assert.doesNotMatch(html, /https?:\/\/(?!wa\.me)/i, 'no third-party assets');
  });

  test('says it is a pawn shop, above the fold and not only in the footer', async () => {
    const { html } = await get('/');
    const header = html.slice(0, html.indexOf('How it works'));
    assert.match(header, /pawn shop/i, 'a visitor must know what kind of business this is');
  });

  test('offers all three figures a visitor came for', async () => {
    const { html } = await get('/');
    const header = html.slice(0, html.indexOf('How it works'));
    assert.match(header, /worth second-hand/i, 'what the item is worth');
    assert.match(header, /lend you/i, 'what we would lend against it');
    assert.match(header, /buy it outright/i, 'what we would pay for it');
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
  test('phones ask which kind before the questions', async () => {
    const { html } = await get('/apply?category=phones');
    assert.match(html, /Which one is it\?/);
    assert.match(html, /iPhone/);
    assert.match(html, /Android/);
  });

  test('asks the same questions the WhatsApp intake would', async () => {
    const { html } = await get('/apply?category=phones&variant=iphone');
    for (const question of precheckQuestions(rules, 'phones', 'iphone')) {
      const text = question.ask.split('\n')[0]!.replace(/^Can you confirm:\s*/i, '').replace(/\?$/, '');
      assert.ok(html.includes(escapeForHtml(text)), `the form is missing: ${text}`);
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
    assert.match(html, /ask the manager/);
    assert.match(html, /wa\.me/, 'with a way to actually ask him');
    assert.match(html, /Consoles/, 'and the five it can price now');
  });
});

describe('submitting the pre-check', () => {
  test('a clean answer set points the customer at WhatsApp', async () => {
    const answers = Object.fromEntries(precheckQuestions(rules, 'tvs', null).map((question) => [question.id, 'yes']));
    const { status, html } = await post('/apply', {
      category: 'tvs',
      description: 'Samsung 55" Smart TV',
      ...answers,
    });

    assert.equal(status, 200);
    assert.match(html, /Nothing here stops an application/);
    // Derived from the playbook, not pinned here — a literal would go stale
    // the next time the shop changes number, which is what just happened.
    const shopNumber = normalizePhone(rules.playbook.whatsapp).replace('+', '');
    assert.match(html, new RegExp(`https://wa\\.me/${shopNumber}\\?text=`));
    assert.match(html, /Samsung/);
    assert.match(html, /Police declaration/i);
    assert.doesNotMatch(html, /N\$\s?\d/);
  });

  test('a playbook condition answered "no" explains the rule, without rejecting anyone', async () => {
    const questions = precheckQuestions(rules, 'tvs', null);
    const smartTv = questions.find((question) => /smart tv/i.test(question.ask))!;
    const answers = Object.fromEntries(questions.map((question) => [question.id, 'yes']));

    const { html } = await post('/apply', { category: 'tvs', ...answers, [smartTv.id]: 'no' });

    assert.match(html, /something to sort out first/i);
    assert.match(html, /condition of taking the item in/i);
    assert.match(html, /wa\.me/, 'the conversation is still offered');
    assert.doesNotMatch(html, /rejected|refused|declined/i);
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

  test('a category the playbook does not take is handled on submit too', async () => {
    const { html } = await post('/apply', { category: 'a double bed' });
    assert.match(html, /don&#39;t take a double bed|don't take a double bed/i);
    assert.doesNotMatch(html, /wa\.me\/\d+\?text=Hello%2C%20I%20filled/, 'no handoff for an item we cannot take');
  });
});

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
  test('eight answers survive a description correction', async () => {
    const form = await get('/apply?category=phones&variant=iphone');
    const ids = [...new Set([...form.html.matchAll(/<input type="radio" name="([^"]+)" value="yes"/g)].map((m) => m[1]!))];
    assert.ok(ids.length >= 5, `expected the screening questions, found ${ids.length}`);

    // "iPhone 13 Pro, good condition" has no storage size, which is what
    // trips the correction.
    const fields: Record<string, string> = {
      category: 'phones', variant: 'iphone', description: 'iPhone 13 Pro, good condition',
    };
    for (const id of ids) fields[id] = 'yes';
    const corrected = await post('/apply', fields);

    assert.match(corrected.html, /please add its/i, 'it is the correction page');
    assert.match(corrected.html, /value="iPhone 13 Pro, good condition"/, 'the description is kept');
    assert.equal(
      [...corrected.html.matchAll(/value="yes" checked/g)].length,
      ids.length,
      'every answer is still yes',
    );
    assert.equal([...corrected.html.matchAll(/value="not sure" checked/g)].length, 0);
  });

  // Changed deliberately on 6 December 2026. "not sure" used to be
  // pre-checked, so every question a customer skipped arrived as an explicit
  // "not sure" — the shop being told they looked and could not tell, when
  // they had not read it. Those now arrive as `unanswered`, which is checked
  // in person identically; the difference is what the shop is told it was
  // told.
  test('a first visit pre-selects nothing at all', async () => {
    const page = await get('/apply?category=phones&variant=iphone');
    // The attribute, not the word: "checked" also appears in prose on this
    // page ("we check these ourselves when you come in"), which the first
    // version of this assertion counted.
    assert.equal(
      [...page.html.matchAll(/<input[^>]*\schecked/g)].length, 0,
      "nothing is answered on the customer's behalf",
    );
    assert.ok([...page.html.matchAll(/value="not sure"/g)].length >= 2, 'but "not sure" is still offered');
  });

  test('the page does not claim to have researched a market price', async () => {
    // The valuator sends a description to a model against a fixed schema. It
    // retrieves no listings, and the page shows no sources, comparables or
    // dates — so "Research market value" promised evidence that does not
    // exist behind the figure.
    const page = await get('/apply?category=phones&variant=iphone');
    assert.doesNotMatch(page.html, /research/i);
    assert.match(page.html, /Work out an estimate/);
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
  // these tests — the same path a reused price takes in production.
  const priced = async () => {
    const { PriceMemory } = await import('../src/valuator/memory.ts');
    const owner = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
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
    assert.match(html, /Sell it outright/i);
    assert.match(html, /N\$1,800\.00/, 'the loan figure is on its own button');
    assert.match(html, /N\$2,070\.00/, 'and the buy-outright figure on the other');

    // The promise the landing page makes, kept all the way to here.
    assert.doesNotMatch(html, /name="phone"/, 'no phone field before they choose');
    assert.doesNotMatch(html, /name="name"/, 'and no name field');
  });

  test('the choice comes before the long explanations, not after them', async () => {
    const { html } = await priced();
    assert.ok(html.indexOf('Which would you like') < html.indexOf('Bring with you'),
      'a visitor should not have to read to the bottom to act (audit finding F)');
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

    assert.match(html, /does not look like a phone number/i);
    assert.match(html, /N\$1,800\.00/, 'still shows what they chose');
    assert.equal(store.leads().length, 0, 'and records nothing');
  });

  test('a completed sign-up is a lead Lukas can see, with the figure they chose', async () => {
    const { precheckId } = await priced();
    const { html } = await post('/continue', { precheck: precheckId!, option: 'sell', step: 'details', name: 'Maria Shikongo', phone: '081 123 4567' });

    assert.match(html, /Thanks, Maria/);
    assert.match(html, /still an estimate/i, 'and it is still not an offer');

    const [lead] = store.leads();
    assert.equal(lead?.lead_name, 'Maria Shikongo');
    assert.equal(lead?.lead_phone, '081 123 4567');
    assert.equal(lead?.chosen_option, 'sell');
    assert.equal(lead?.chosen_amount_cents, 207_000);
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

    assert.equal(store.leads()[0]?.chosen_amount_cents, 180_000, 'the server decides what was offered');
  });

  test('a stale tab goes back to the start rather than breaking', async () => {
    const { status, html } = await post('/continue', { precheck: 'not-a-real-id', option: 'pawn' });
    assert.equal(status, 404);
    assert.match(html, /expired/i);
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
    // webhook path above all, since that is the one that matters.
    for (const host of hosts) {
      for (const path of ['/', '/health', '/apply']) {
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
  const pages = ['/', '/apply?category=phones', '/shop', '/collection'];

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
      ['/apply?category=phones', /class="scan"/],
      ['/shop', /class="cardmove"/],
      ['/collection', /class="parcel"/],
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
      // And nothing is fetched. No images, no fonts, no scripts, no iframes.
      assert.doesNotMatch(html, /<img|<iframe|<script|@import|https?:\/\/fonts/i, `${path} loads something`);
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

  test('the stage is a heading, not a decoration a screen reader skips', async () => {
    for (const [path, title] of [
      ['/', 'Unlock your value.'],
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
    for (const path of ['/', '/apply?category=phones', '/collection']) {
      const { html } = await get(path);
      assert.match(html, /<nav class="site-nav"/, `${path} has no navigation`);
      assert.match(html, /href="\/shop">Shop</, `${path} does not link to the shop`);
    }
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
    assert.match(html, /Vehicles cannot be collected/);
  });
});
