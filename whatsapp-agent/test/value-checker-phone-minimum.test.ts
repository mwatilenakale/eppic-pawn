/**
 * A saved value-check link must not let a stranger replace the WhatsApp
 * number, nor accept a figure under the playbook minimum (Lukas,
 * 11 December 2026; playbook section 12).
 *
 * The first number may still be given by anyone with the link — customers
 * open a saved link on another phone — but replacing a different number
 * needs the check's own browser cookie, set when the check was submitted.
 * A check made before the cookie existed keeps working with its number.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { ValueReviews } from '../src/web/value-review.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';

const rules = loadRules();
const OWNER = '+264811110000';

describe('value-check phone swap and minimum acceptance', () => {
  const directory = mkdtempSync(join(tmpdir(), 'eppic-vc-phone-'));
  const web = new Store(':memory:', { mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  const built = buildServer({
    port: 0, whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' }, ownerPhone: OWNER, ownerName: 'Lukas',
    publicBaseUrl: 'https://example.test', dbPath: ':memory:', mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex'),
    anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
  } as never, { store: web, transport: new MemoryTransport(), valuator: null });
  const reviews = new ValueReviews(web, rules, { publicBaseUrl: 'https://example.test' });
  let base = '';
  let visitor = 0;
  let n = 0;

  before(async () => {
    await new Promise<void>((resolve) => built.server.listen(0, resolve));
    base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
  });
  after(async () => { await built.shutdown(); web.close(); rmSync(directory, { recursive: true, force: true }); });

  const formFields = () => ({
    category: 'phones', model: 'iPhone 14', storage: '128GB', battery: '90', box: 'yes', charger: 'yes', grade: 'B',
    token: `phone-min-token-${n += 1}`,
  });

  async function submitCheck() {
    const ip = `10.1.0.${visitor += 1}`;
    const res = await fetch(`${base}/value`, {
      method: 'POST', redirect: 'manual',
      headers: { origin: 'https://example.test', 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip },
      body: new URLSearchParams(formFields()),
    });
    assert.equal(res.status, 303);
    const location = res.headers.get('location')!;
    const id = /\/value\/([a-z0-9]{12})/.exec(location)![1]!;
    return { res, id, location };
  }

  function waitingReview(id: string) {
    // A review the owner has not decided, so the page offers WhatsApp.
    const review = reviews.open(id, { marketValueCents: 1_000_000, assessedValueCents: 750_000, loanCents: 375_000, buyNowCents: 468_750 }).review;
    web.db.prepare('UPDATE value_reviews SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 4 * 60_000).toISOString(), review.id);
    return reviews.get(review.id)!;
  }

  const givePhone = (id: string, phone: string, cookie?: string) => fetch(`${base}/value/${id}/phone`, {
    method: 'POST', redirect: 'manual',
    headers: { origin: 'https://example.test', 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams({ phone }),
  });

  test('submitting a check sets the per-check cookie and stores only its hash', async () => {
    const { res, id } = await submitCheck();
    const setCookie = res.headers.get('set-cookie') ?? '';
    assert.match(setCookie, new RegExp(`__Host-eppic-${id}=[a-f0-9]{64}`));
    assert.match(setCookie, /HttpOnly/, 'Secure, HttpOnly, SameSite=Lax per the task');
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=Lax/);
    const row = web.db.prepare('SELECT secret_hash FROM value_checks WHERE id = ?').get(id) as { secret_hash: string | null };
    assert.ok(row.secret_hash && /^[a-f0-9]{64}$/.test(row.secret_hash), 'only the hash is stored');
    const cookieValue = /__Host-eppic-[^=]+=([^;]+)/.exec(setCookie)![1]!;
    assert.notEqual(row.secret_hash, cookieValue, 'the secret itself is never stored');
  });

  test('the first number may be given by anyone with the link; replacing it without the cookie changes nothing', async () => {
    const { id } = await submitCheck();
    const review = waitingReview(id);
    // Another phone entirely (no cookie): the customer's saved link works.
    const first = await givePhone(id, '081 234 5678');
    assert.equal(first.status, 303);
    assert.equal(reviews.get(review.id)!.phone, '+264812345678', 'first number given without a cookie');

    // A stranger holding the same link tries to replace it with their own.
    const swap = await givePhone(id, '082 999 9999');
    assert.equal(swap.status, 303);
    assert.match(swap.headers.get('location') ?? '', new RegExp(`/value/${id}#result`), 'sent back to the result page');
    assert.equal(reviews.get(review.id)!.phone, '+264812345678', 'number unchanged without the check cookie');
  });

  test('replacing the number with the check cookie works, and the same number needs no cookie', async () => {
    const { res, id } = await submitCheck();
    const review = waitingReview(id);
    const setCookie = res.headers.get('set-cookie') ?? '';
    const cookie = /(__Host-eppic-[^;]+)/.exec(setCookie)![1]!;
    await givePhone(id, '081 234 5678');
    assert.equal(reviews.get(review.id)!.phone, '+264812345678');

    // Same number again, no cookie: not a replacement with a different one.
    const same = await givePhone(id, '0812345678');
    assert.equal(same.status, 303);
    assert.equal(reviews.get(review.id)!.phone, '+264812345678');

    // The browser that submitted the check holds the cookie: it may replace.
    const swapped = await givePhone(id, '082 345 6789', cookie);
    assert.equal(swapped.status, 303);
    assert.equal(reviews.get(review.id)!.phone, '+264823456789', 'replaced with the cookie');
  });

  test('a check made before the cookie existed keeps its number once set', async () => {
    const { id } = await submitCheck();
    const review = waitingReview(id);
    await givePhone(id, '081 234 5678');
    web.db.prepare('UPDATE value_checks SET secret_hash = NULL WHERE id = ?').run(id);
    // No secret to check against, so nobody can prove the link is theirs.
    const again = await givePhone(id, '083 456 7890');
    assert.equal(again.status, 303);
    assert.equal(reviews.get(review.id)!.phone, '+264812345678', 'an older link cannot be taken over either');
  });

  test('a second tap on the same form still leaves the browser with a working cookie', async () => {
    const fields = new URLSearchParams(formFields());
    const post = () => fetch(`${base}/value`, {
      method: 'POST', redirect: 'manual', body: fields,
      headers: { origin: 'https://example.test', 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '10.1.9.9' },
    });
    const first = await post();
    const second = await post();
    assert.equal(first.headers.get('location'), second.headers.get('location'), 'one check, not two');
    const id = /\/value\/([a-z0-9]{12})/.exec(second.headers.get('location')!)![1]!;
    const review = waitingReview(id);
    await givePhone(id, '081 234 5678');
    await givePhone(id, '082 345 6789', /(__Host-eppic-[^;]+)/.exec(second.headers.get('set-cookie') ?? '')?.[1]);
    assert.equal(reviews.get(review.id)!.phone, '+264823456789');
  });

  test('the router repair of a badly typed number still works from WhatsApp', async () => {
    const { id } = await submitCheck();
    const review = waitingReview(id);
    // GIVEN on the page without the country code (as the buggy format allowed).
    reviews.setPhone(review.id, '+812345678');
    const customer = '264812345678';
    const stamp = String(Math.floor(Date.now() / 1000));
    await built.router.handle({ from: customer, messageId: `wamid.repair${n += 1}`, type: 'text', text: `Hi, please send my value check result here. Value check ${review.reference}`, timestamp: stamp });
    assert.equal(reviews.get(review.id)!.phone, '+264812345678', 'router put the badly typed number right');
  });

  test('below the playbook minimum, accept and go write no row and return to the result page', async () => {
    const { id } = await submitCheck();
    const owner = web.ensureUser({ name: 'Lukas', phone: OWNER, role: 'owner' });
    const review = waitingReview(id);
    const lukas = web.owner() ?? owner;
    // Verified at a loan under the minimum: the page shows tooSmall, no form.
    const below = rules.playbook.loanSizing.minimumLoanCents - 100;
    reviews.decide(`APPROVE ${review.reference} ${below / 100}`, lukas);
    assert.equal(reviews.get(review.id)!.status, 'verified');

    const page = await (await fetch(`${base}/value/${id}`)).text();
    assert.match(page, /too small for us/);
    assert.doesNotMatch(page, /Accept preliminary offer/);

    const prechecksBefore = (web.db.prepare('SELECT COUNT(*) AS n FROM prechecks').get() as { n: number }).n;
    for (const path of [`/value/${id}/accept?option=pawn`, `/value/${id}/accept?option=sell`, `/value/${id}/go/pawn`, `/value/${id}/go/sell`, `/value/${id}/go/team`]) {
      const res = await fetch(base + path, { redirect: 'manual' });
      assert.equal(res.status, 303, path);
      assert.match(res.headers.get('location') ?? '', new RegExp(`/value/${id}#result`), path);
    }
    assert.equal((web.db.prepare('SELECT COUNT(*) AS n FROM prechecks').get() as { n: number }).n, prechecksBefore, 'no acceptance recorded');
    const row = web.db.prepare('SELECT next_step FROM value_checks WHERE id = ?').get(id) as { next_step: string | null };
    assert.equal(row.next_step, null, 'next_step not written below the minimum');
  });

  test('at or above the minimum, accept still opens the sign-up and saved links still work', async () => {
    const { id } = await submitCheck();
    const owner = web.ensureUser({ name: 'Lukas', phone: OWNER, role: 'owner' });
    const review = waitingReview(id);
    const lukas = web.owner() ?? owner;
    reviews.decide(`APPROVE ${review.reference}`, lukas);
    const res = await fetch(`${base}/value/${id}/accept?option=pawn`, { redirect: 'manual' });
    assert.ok([200, 303].includes(res.status), `accept above minimum: ${res.status}`);
    const row = web.db.prepare('SELECT next_step FROM value_checks WHERE id = ?').get(id) as { next_step: string | null };
    assert.equal(row.next_step, 'pawn');
    assert.ok((web.db.prepare('SELECT COUNT(*) AS n FROM prechecks WHERE description LIKE ?').get('%iPhone 14%') as { n: number }).n >= 1, 'precheck recorded above the minimum');
  });

  test('the team hand-off from a saved link still works with no figure yet', async () => {
    const { id } = await submitCheck();
    const before = (web.db.prepare('SELECT COUNT(*) AS n FROM prechecks').get() as { n: number }).n;
    const res = await fetch(`${base}/value/${id}/go/team`, { redirect: 'manual' });
    assert.match(res.headers.get('location') ?? '', /^https:\/\/wa\.me\//);
    assert.equal((web.db.prepare('SELECT COUNT(*) AS n FROM prechecks').get() as { n: number }).n, before, 'team hand-off records no precheck');
  });
});
