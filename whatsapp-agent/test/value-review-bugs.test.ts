/**
 * Behavioral bug hunt for the customer-facing value check.
 *
 * Suspects from reading value-review.ts, value-checker.ts, applications.ts
 * and router.ts against CLAUDE.md / playbook section 12:
 *
 * 1. Figure before approval — pending/declined/below-minimum must never show figures.
 * 2. Stuck waiting — pending page must refresh and always offer a way forward.
 * 3. Cross-customer leak — a stranger quoting a value-check code on WhatsApp
 *    must not be recorded as the recipient when no phone was given on the page.
 * 4. Answers lost — value-check attributes must reach the application.
 * 5. XSS — customer text rendered unescaped.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadRules } from '../src/playbook/index.ts';
import { Store, type User } from '../src/store/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { AgentRouter } from '../src/router.ts';
import { ValueReviews } from '../src/web/value-review.ts';

const rules = loadRules();
const OWNER = '+264811110000';
const CUSTOMER = '+264812345678';
const STRANGER = '+264819999999';

let store: Store;
let lukas: User;
let transport: MemoryTransport;
let router: AgentRouter;
let reviews: ValueReviews;
let n = 0;

beforeEach(() => {
  store = new Store(':memory:');
  transport = new MemoryTransport();
  router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER, publicBaseUrl: 'https://example.test', onError: () => {} });
  lukas = store.owner()!;
  reviews = new ValueReviews(store, rules, { publicBaseUrl: 'https://example.test' });
});
afterEach(() => store.close());

const say = (from: string, text: string) =>
  router.handle({ from: from.slice(1), messageId: `wamid.bug${n += 1}`, type: 'text', text, timestamp: String(Math.floor(Date.now() / 1000)) } as Parameters<AgentRouter['handle']>[0]);

function websiteCheck(loanCents = 375_000, description = 'iPhone 14 128GB', attributes = '{"grade":"B","gradeStated":true}') {
  const id = `check${n += 1}`;
  store.db.prepare('INSERT INTO value_checks (id, at, category_slug, description, attributes, product_key, client_hash) VALUES (?,?,?,?,?,?,?)')
    .run(id, new Date().toISOString(), 'phones', description, attributes, 'phones|x', 'h');
  return reviews.open(id, { marketValueCents: 1_000_000, assessedValueCents: 750_000, loanCents, buyNowCents: 468_750 }).review;
}

describe('Bug 1: figure shown before the owner approved it', () => {
  test('pending review figures() is null', () => {
    assert.equal(reviews.figures(websiteCheck()), null);
  });

  test('declined review figures() is null and message has no figures', () => {
    const review = websiteCheck();
    reviews.decide(`DECLINE ${review.reference} too old`, lukas);
    assert.equal(reviews.figures(reviews.get(review.id)!), null);
    assert.doesNotMatch(reviews.customerMessage(reviews.get(review.id)!), /N\$|Estimated pawn loan/);
    assert.match(reviews.customerMessage(reviews.get(review.id)!), / Too old\. You are welcome/);
  });

  test('below-minimum verified message shows no figure and no accept path', () => {
    const review = websiteCheck();
    reviews.decide(`APPROVE ${review.reference} 100`, lukas);
    const msg = reviews.customerMessage(reviews.get(review.id)!);
    assert.doesNotMatch(msg, /Estimated pawn loan:.*N\$\d/);
    assert.match(msg, /too small for us/);
  });

  test('verified review figures() returns the decided amounts', () => {
    const review = websiteCheck();
    reviews.decide(`APPROVE ${review.reference}`, lukas);
    const figs = reviews.figures(reviews.get(review.id)!);
    assert.equal(figs!.loanCents, 375_000);
  });
});

describe('Bug 2: customer stuck on the waiting page', () => {
  test('pending review is re-sent to the owner when he next writes (not lost)', async () => {
    const review = websiteCheck();
    // owner_notified_at is null: the first send never landed. His next message re-offers it.
    await say(OWNER, 'BOOK');
    const requests = transport.to(OWNER).filter((b) => b.startsWith(`*Website value check ${review.reference}`));
    assert.equal(requests.length, 1, 'unnotified pending review must be (re)sent when owner writes');
  });

  test('customer writing while pending is told it is still being checked, with the page link', async () => {
    const review = websiteCheck();
    reviews.setPhone(review.id, CUSTOMER);
    await say(CUSTOMER, `Hi, please send my value check result here. Value check ${review.reference}`);
    // Replies inside #valueCheckMessage go to event.from (no leading +).
    const told = transport.to(CUSTOMER.slice(1)).join('\n');
    assert.match(told, /still checking your figure/);
    assert.match(told, /example\.test\/value\//, 'must give the page link so they are not stuck');
  });
});

describe('Bug 3: one customer able to see / claim another\'s result', () => {
  test('stranger quoting the code when NO phone was given must not become the recipient', async () => {
    const review = websiteCheck();
    // Customer never typed a number on the page: phone is null.
    assert.equal(review.phone, null);
    await say(STRANGER, `Hi, please send my value check result here. Value check ${review.reference}`);
    assert.equal(reviews.get(review.id)!.phone, null,
      'a stranger quoting a 4-char code must not be recorded as the recipient');
    // And once the owner verifies, `unsentFor` must not hand the figure to the stranger.
    reviews.decide(`APPROVE ${review.reference}`, lukas);
    // Writing again must not deliver it either. Replies go to the number without its +.
    await say(STRANGER, `Value check ${review.reference}`);
    const told = [...transport.to(STRANGER), ...transport.to(STRANGER.slice(1))].join('\n');
    assert.match(told, /has no WhatsApp number/);
    assert.doesNotMatch(told, /Estimated pawn loan|N\$\d|example\.test\/value\//);
    assert.equal(reviews.unsentFor(STRANGER).length, 0, 'figure must not be queued for the stranger');
  });

  test('stranger quoting the code after the owner already verified gets nothing', async () => {
    const review = websiteCheck();
    reviews.decide(`APPROVE ${review.reference}`, lukas);
    // No phone ever given. Stranger quotes code.
    await say(STRANGER, `Value check ${review.reference}`);
    const told = [...transport.to(STRANGER), ...transport.to(STRANGER.slice(1))].join('\n');
    assert.match(told, /has no WhatsApp number/);
    assert.doesNotMatch(told, /Estimated pawn loan|N\$\d|example\.test\/value\//, 'stranger must not receive the figure');
    assert.equal(reviews.get(review.id)!.phone, null);
  });

  test('the legitimate customer who gave a number still gets it from another number format', async () => {
    const review = websiteCheck();
    reviews.setPhone(review.id, '+812345678'); // as typed, missing country code - normalized on store? setPhone stores raw
    await say(CUSTOMER, `Hi, please send my value check result here. Value check ${review.reference}`);
    assert.equal(reviews.get(review.id)!.phone, CUSTOMER);
  });
});

describe('Bug 4: answers lost between value check and application', () => {
  test('value-check attributes survive onto the precheck when accepting', async () => {
    const { buildServer } = await import('../src/server.ts');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { generateMediaKey } = await import('../src/store/index.ts');
    const dir = mkdtempSync(join(tmpdir(), 'eppic-bug4-'));
    const transport2 = new MemoryTransport();
    const emails = new Map<string, string>();
    const built = buildServer({
      port: 0,
      whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
      ownerPhone: OWNER, ownerName: 'Lukas', publicBaseUrl: 'https://example.test',
      dbPath: ':memory:', mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex'),
      anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
    }, { store, transport: transport2, valuator: null, verificationMailer: async (m) => { emails.set(m.to, m.url); } });
    await new Promise<void>((r) => built.server.listen(0, r));
    const base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
    try {
      // Cleared category + verified price memory absent => value check goes to review.
      // Instead, drive the accept path through a verified figure: remember one, then check.
      const { PriceMemory } = await import('../src/valuator/memory.ts');
      new PriceMemory(store, rules).remember({
        key: { categorySlug: 'phones', variant: null, description: 'iPhone 14 128GB' },
        marketValueCents: 1_000_000, assessedValueCents: 750_000, loanCents: 375_000, buyNowCents: 468_750,
        adjustedBy: lukas.id, attributes: JSON.stringify({ grade: 'B', gradeStated: true, batteryPct: 88, missingBox: true, missingCharger: false }),
      });
      store.db.prepare('INSERT OR IGNORE INTO public_range_categories (category_slug, cleared_by, cleared_at) VALUES (?,?,?)')
        .run('phones', lukas.id, new Date().toISOString());

      const form = new FormData();
      form.set('category', 'phones');
      form.set('model', 'iPhone 14');
      form.set('storage', '128GB');
      form.set('battery', '88');
      form.set('box', 'no');
      form.set('charger', 'yes');
      form.set('grade', 'B');
      form.set('token', 'bug4-token-1');
      const res = await fetch(base + '/value', { method: 'POST', redirect: 'manual', body: form, headers: { origin: 'https://example.test' } });
      const loc = res.headers.get('location')!;
      const pageHtml = await (await fetch(base + loc)).text();
      const checkId = /\/value\/([a-z0-9]{12})/.exec(loc)![1]!;
      const checkRow = store.db.prepare('SELECT * FROM value_checks WHERE id=?').get(checkId) as { form: string };
      assert.ok(JSON.parse(checkRow.form).model, 'typed model kept in stored form');

      // Accept pawn. With the full server wiring this renders the contact
      // form (200); without it, a redirect. Either way the precheck is recorded.
      const accept = await fetch(`${base}/value/${checkId}/accept?option=pawn`, { redirect: 'manual' });
      assert.ok([200, 303].includes(accept.status));
      const prechecks = store.db.prepare('SELECT * FROM prechecks ORDER BY created_at DESC LIMIT 1').get() as { answers: string; description: string } | undefined;
      assert.ok(prechecks, 'acceptance must record a precheck');
      const entered = JSON.parse(prechecks!.answers) as { questionId: string; attributes?: Record<string, unknown> }[];
      const vc = entered.find((a) => a.questionId === 'value-check');
      assert.ok(vc, 'precheck must carry the value-check answers');
      assert.equal(vc!.attributes!.batteryPct, 88, 'battery health must carry over');
      assert.equal(vc!.attributes!.missingBox, true, 'missing box must carry over');
      assert.equal(vc!.attributes!.missingCharger, false, 'missing charger must carry over');
      assert.equal(vc!.attributes!.grade, 'B', 'grade must carry over');
    } finally {
      await built.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Bug 5: XSS', () => {
  test('customer-typed model with markup is stored stripped of angle brackets', async () => {
    const { buildServer } = await import('../src/server.ts');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { generateMediaKey } = await import('../src/store/index.ts');
    const dir = mkdtempSync(join(tmpdir(), 'eppic-bug5-'));
    const built = buildServer({
      port: 0,
      whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
      ownerPhone: OWNER, ownerName: 'Lukas', publicBaseUrl: 'https://example.test',
      dbPath: ':memory:', mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex'),
      anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
    }, { store, transport: new MemoryTransport(), valuator: null });
    await new Promise<void>((r) => built.server.listen(0, r));
    const base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
    try {
      const form = new FormData();
      form.set('category', 'phones');
      form.set('model', '<script>alert(1)</script> iPhone');
      form.set('storage', '128GB');
      form.set('box', 'yes');
      form.set('charger', 'yes');
      form.set('grade', 'B');
      form.set('token', 'bug5-token-1');
      const res = await fetch(base + '/value', { method: 'POST', redirect: 'manual', body: form, headers: { origin: 'https://example.test' } });
      const loc = res.headers.get('location')!;
      const html = await (await fetch(base + loc)).text();
      assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/, 'typed markup must never reach the page live');
    } finally {
      await built.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
