/**
 * Three router bugs, each tested where it bites:
 *
 * 1. Two "Change figure" questions open (checks A and B), then a bare amount:
 *    it must change nothing and ask which one. One open question works as before.
 *    Loan applications share the mechanism, so both kinds are covered.
 * 2. A customer with two verified figures for the same number who names one
 *    check gets that one first, then the other — never another number's.
 * 3. A website check sent to the owner: if the buttons or photos fail, only
 *    the missing parts go again when he next writes — the text is never
 *    repeated, and a restart loses nothing.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey, type User } from '../src/store/index.ts';
import { MemoryTransport, type OutboundMessage } from '../src/whatsapp/transport.ts';
import { AgentRouter } from '../src/router.ts';
import { ValueReviews } from '../src/web/value-review.ts';
import { ApprovalWorkflow, referenceFor } from '../src/approval/index.ts';
import { suggestValuation } from '../src/valuation.ts';
import type { IntakeSubmission } from '../src/intake/agent.ts';

const rules = loadRules();
const OWNER = '+264811110000';
const CUSTOMER = '+264812345678';
const OTHER_CUSTOMER = '+264819999999';

/** A transport that can refuse buttons or images, as Meta would outside the window. */
class Flaky extends MemoryTransport {
  refuseButtons = false;
  refuseImages = false;
  failImageOnCall = -1;
  private imageCalls = 0;
  override async sendButtons(message: Parameters<MemoryTransport['sendButtons']>[0]): Promise<string> {
    if (this.refuseButtons) throw new Error('buttons refused');
    return super.sendButtons(message);
  }
  override async sendImage(message: Parameters<MemoryTransport['sendImage']>[0]): Promise<string> {
    this.imageCalls += 1;
    if (this.refuseImages || this.imageCalls === this.failImageOnCall) throw new Error('image refused');
    return super.sendImage(message);
  }
}

let store: Store;
let lukas: User;
let transport: Flaky;
let router: AgentRouter;
let reviews: ValueReviews;
let now: number;
let n = 0;
let dir = '';

beforeEach(() => {
  now = Date.now();
  dir = mkdtempSync(join(tmpdir(), 'eppic-router-bugs-'));
  store = new Store(':memory:', {
    mediaDirectory: dir,
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
    clock: () => new Date(now),
  });
  transport = new Flaky();
  router = new AgentRouter({
    store, rules, transport, ownerPhone: OWNER, publicBaseUrl: 'https://example.test',
    clock: () => new Date(now), onError: () => {},
  });
  lukas = store.owner()!;
  reviews = new ValueReviews(store, rules, { clock: () => new Date(now), publicBaseUrl: 'https://example.test' });
});
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

const say = (from: string, text: string, extra: Record<string, unknown> = {}) =>
  router.handle({ from: from.slice(1), messageId: `wamid.r${n += 1}`, type: 'text', text, timestamp: String(Math.floor(now / 1000)), ...extra } as Parameters<AgentRouter['handle']>[0]);

const press = (buttonId: string, title: string) =>
  router.handle({ from: OWNER.slice(1), messageId: `wamid.p${n += 1}`, type: 'text', text: title, timestamp: String(Math.floor(now / 1000)), buttonId } as Parameters<AgentRouter['handle']>[0]);

function websiteCheck(description = 'iPhone 14 128GB', loanCents = 375_000) {
  const id = `check${n += 1}`;
  store.db.prepare('INSERT INTO value_checks (id, at, category_slug, description, attributes, product_key, client_hash) VALUES (?,?,?,?,?,?,?)')
    .run(id, new Date(now).toISOString(), 'phones', description, '{"grade":"B","gradeStated":true}', 'phones|x', 'h');
  return reviews.open(id, { marketValueCents: 1_000_000, assessedValueCents: 750_000, loanCents, buyNowCents: 468_750 }).review;
}

function application(description = 'iPhone 13 128GB, good condition') {
  const customer = store.upsertCustomer('+264817654321', 'Test Customer');
  const item = store.createItem({ customerId: customer.id, categorySlug: 'phones', description });
  const submission = {
    customer, item, conversationId: null, plan: { questions: [], inPersonChecks: [] },
    answers: [], flagged: [], missing: [], photoKinds: [], requestedAmountCents: null,
  } as unknown as IntakeSubmission;
  const basis = { source: 'your figure', amountCents: 800_000, buyNowCents: 400_000 };
  const valuation = { ...suggestValuation([basis], rules), estimates: [basis], suggestedLoanCents: 300_000, buyNowCents: 400_000 };
  const workflow = new ApprovalWorkflow(store, rules, );
  return { workflow, item, ...workflow.request(submission, [], valuation) };
}

const ownerTexts = () => transport.sent.filter((m) => m.to === OWNER).map((m) => m.body);
const customerTexts = (phone = CUSTOMER.slice(1)) => transport.sent.filter((m) => m.to.endsWith(phone.replace(/^\+/, ''))).map((m) => m.body);

describe('1. more than one open question: change nothing, ask which one', () => {
  test('two website checks: a bare amount after both Change figure presses decides neither', async () => {
    const a = websiteCheck('iPhone 14 128GB');
    const b = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure');
    await press(`change:${b.reference}`, 'Change figure');
    const before = ownerTexts().length;
    await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'pending');
    assert.equal(reviews.get(b.id)!.status, 'pending');
    const reply = ownerTexts().at(-1)!;
    assert.match(reply, /^Which one\? Nothing was changed\./);
    assert.match(reply, new RegExp(`• ${a.reference} — what figure should we offer\\? Reply \\*APPROVE ${a.reference} <amount>\\*\\.`));
    assert.match(reply, new RegExp(`• ${b.reference} — what figure should we offer\\? Reply \\*APPROVE ${b.reference} <amount>\\*\\.`));
    assert.equal(before, ownerTexts().length - 1, 'exactly the Which one? reply was added');
    // And named, it goes through as before.
    await say(OWNER, `APPROVE ${b.reference} 3000`);
    assert.equal(reviews.get(b.id)!.status, 'verified');
    assert.equal(reviews.get(b.id)!.loan_cents, 300_000);
    assert.equal(reviews.get(a.id)!.status, 'pending');
  });

  test('two loan applications: a bare amount after both Change figure presses decides neither', async () => {
    const one = application('iPhone 13 128GB, good condition');
    const two = application('Samsung Galaxy S23 128GB, good condition');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${one.reference}`, 'Change figure');
    await press(`change:${two.reference}`, 'Change figure');
    await say(OWNER, '3000');
    assert.equal(store.approval(one.approval.id)!.status, 'pending');
    assert.equal(store.approval(two.approval.id)!.status, 'pending');
    const reply = ownerTexts().at(-1)!;
    assert.match(reply, /^Which one\? Nothing was changed\./);
    assert.match(reply, new RegExp(one.reference));
    assert.match(reply, new RegExp(two.reference));
    await say(OWNER, `APPROVE ${one.reference} 3000`);
    assert.equal(store.approval(one.approval.id)!.status, 'approved');
    assert.equal(store.approval(two.approval.id)!.status, 'pending');
  });

  test('one open question still works exactly as before (website check)', async () => {
    const review = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${review.reference}`, 'Change figure');
    await say(OWNER, '2900');
    assert.equal(reviews.get(review.id)!.status, 'verified');
    assert.equal(reviews.get(review.id)!.loan_cents, 290_000);
  });

  test('one open question still works exactly as before (loan application)', async () => {
    const loan = application();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${loan.reference}`, 'Change figure');
    await say(OWNER, '2800');
    assert.equal(store.approval(loan.approval.id)!.status, 'approved');
    assert.equal(store.approval(loan.approval.id)!.approved_loan_cents, 280_000);
  });

  test('an amount question and a reason question open together: a bare amount decides neither', async () => {
    const a = websiteCheck('iPhone 14 128GB');
    const b = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure');
    await press(`decline:${b.reference}`, 'Decline');
    await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'pending');
    assert.equal(reviews.get(b.id)!.status, 'pending');
    const reply = ownerTexts().at(-1)!;
    assert.match(reply, /^Which one\? Nothing was changed\./);
    assert.match(reply, new RegExp(`• ${a.reference} — what figure should we offer\\?`));
    assert.match(reply, new RegExp(`• ${b.reference} — what is the reason\\? Reply \\*DECLINE ${b.reference} <reason>\\*\\.`));
    // A bare reason is equally homeless while both are open.
    await say(OWNER, 'Screen is too badly damaged');
    assert.equal(reviews.get(a.id)!.status, 'pending');
    assert.equal(reviews.get(b.id)!.status, 'pending');
    assert.match(ownerTexts().at(-1)!, /^Which one\? Nothing was changed\./);
  });

  test('the same question pressed twice is one question: a bare amount still applies', async () => {
    const a = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure');
    await press(`change:${a.reference}`, 'Change figure');
    await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'verified');
    assert.equal(reviews.get(a.id)!.loan_cents, 300_000);
  });

  test('a question that has expired (past ASK_OPEN_MS) does not make the open one ambiguous', async () => {
    const a = websiteCheck('iPhone 14 128GB');
    const b = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure');
    now += 31 * 60 * 1000;
    await press(`change:${b.reference}`, 'Change figure');
    await say(OWNER, '3100');
    assert.equal(reviews.get(a.id)!.status, 'pending', 'expired question: nothing applied to A');
    assert.equal(reviews.get(b.id)!.status, 'verified', 'the one still-open question took the amount');
    assert.equal(reviews.get(b.id)!.loan_cents, 310_000);
  });
});

describe('2. a named check: that figure first, then the other unsent ones for the same number', () => {
  test('named verified figure first, then the second unsent one; nothing to another number', async () => {
    // Created first but verified second-check named is the later one: order must
    // be named first even though the other was created earlier.
    const first = websiteCheck('iPhone 14 128GB');
    const named = websiteCheck('Samsung Galaxy S23 128GB');
    const otherNumbers = websiteCheck('Sony headphones');
    reviews.setPhone(first.id, CUSTOMER);
    reviews.setPhone(named.id, CUSTOMER);
    reviews.setPhone(otherNumbers.id, OTHER_CUSTOMER);
    reviews.decide(`APPROVE ${first.reference}`, lukas);
    reviews.decide(`APPROVE ${named.reference}`, lukas);
    reviews.decide(`APPROVE ${otherNumbers.reference}`, lukas);

    await say(CUSTOMER, `Hi, value check ${named.reference} please`);
    const sent = customerTexts();
    const namedIndex = sent.findIndex((body) => body.includes(named.reference));
    const firstIndex = sent.findIndex((body) => body.includes(first.reference));
    assert.ok(namedIndex >= 0, 'the named figure was sent');
    assert.ok(firstIndex > namedIndex, 'the other unsent figure for the same number followed');
    assert.equal(reviews.get(named.id)!.sent_at !== null, true);
    assert.equal(reviews.get(first.id)!.sent_at !== null, true);
    assert.equal(reviews.get(otherNumbers.id)!.sent_at, null, "another number's figure was not sent");
    assert.doesNotMatch(customerTexts(OTHER_CUSTOMER.slice(1)).join('\n'), /Estimated pawn loan/);
  });

  test('without naming one, every unsent verified figure for that number goes, in creation order', async () => {
    const first = websiteCheck('iPhone 14 128GB');
    const second = websiteCheck('Samsung Galaxy S23 128GB');
    reviews.setPhone(first.id, CUSTOMER);
    reviews.setPhone(second.id, CUSTOMER);
    reviews.decide(`APPROVE ${first.reference}`, lukas);
    reviews.decide(`APPROVE ${second.reference}`, lukas);
    await say(CUSTOMER, 'Please send my value check results here');
    const sent = customerTexts().filter((body) => body.includes('value check'));
    assert.equal(sent.length, 2);
    assert.match(sent[0]!, new RegExp(first.reference));
    assert.match(sent[1]!, new RegExp(second.reference));
    assert.ok(reviews.get(first.id)!.sent_at);
    assert.ok(reviews.get(second.id)!.sent_at);
  });

  test('a figure stored under a badly typed number is this customer’s when named, and only theirs', async () => {
    const mine = websiteCheck('iPhone 14 128GB');
    const theirs = websiteCheck('Samsung Galaxy S23 128GB');
    // As typed on the page: missing the country code (missing leading 0 + code).
    reviews.setPhone(mine.id, '812345678');
    reviews.setPhone(theirs.id, OTHER_CUSTOMER);
    reviews.decide(`APPROVE ${mine.reference}`, lukas);
    reviews.decide(`APPROVE ${theirs.reference}`, lukas);
    // Naming it: the same ending is recognised and the number put right.
    await say(CUSTOMER, `Hi, please send my value check result here. Value check ${mine.reference}`);
    assert.ok(reviews.get(mine.id)!.sent_at, 'the same number, corrected, received it');
    assert.equal(reviews.get(theirs.id)!.sent_at, null);
    assert.doesNotMatch(customerTexts(OTHER_CUSTOMER.slice(1)).join('\n'), /Estimated pawn loan/);
  });
});

/** A real PNG header, enough for evidenceFormat to accept it as an image. */
function pngBytes(seed: number): Buffer {
  const head = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(head, 0);
  head.write('IHDR', 12, 'ascii');
  head.writeUInt32BE(1, 16);
  head.writeUInt32BE(1, 20);
  head[24] = 8;
  return Buffer.concat([head, Buffer.from([seed])]);
}

function addValuePhoto(checkId: string, seed: number): void {
  const stored = store.media!.put(pngBytes(seed), 'png');
  store.db.prepare('INSERT INTO value_check_photos (id, check_id, media_path, mime_type, bytes, sha256, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(`photo${seed}-${n += 1}`, checkId, stored.path, 'image/png', stored.bytes, stored.sha256, new Date(now).toISOString());
}

describe('3. the request to the owner: only the missing parts are sent again', () => {
  test('buttons fail: text once, buttons sent when he next writes, text not repeated', async () => {
    const review = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    transport.refuseButtons = true;
    await router.valueReviewOpened(review.id);
    assert.ok(reviews.get(review.id)!.owner_notified_at, 'text arrived');
    assert.equal(ownerTexts().filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length, 1);
    assert.equal(transport.buttons.length, 0);

    transport.refuseButtons = false;
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, 1, 'the buttons went when he next wrote');
    assert.equal(
      ownerTexts().filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length, 1,
      'the text was not sent again',
    );
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, 1, 'delivered parts are not repeated');
  });

  test('a photo fails midway: only the remaining photos go again, buttons and sent photos not repeated', async () => {
    const review = websiteCheck();
    addValuePhoto(review.check_id, 1);
    addValuePhoto(review.check_id, 2);
    addValuePhoto(review.check_id, 3);
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    transport.failImageOnCall = 2; // first photo lands, second is refused
    await router.valueReviewOpened(review.id);
    assert.equal(transport.images.length, 1);
    assert.equal(transport.buttons.length, 1);
    const textCount = ownerTexts().filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length;

    await say(OWNER, 'BOOK');
    assert.equal(transport.images.length, 3, 'photos 2 and 3 followed; photo 1 was not resent');
    assert.equal(transport.buttons.length, 1, 'the buttons were not resent');
    assert.equal(ownerTexts().filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length, textCount, 'the text was not repeated');
    await say(OWNER, 'BOOK');
    assert.equal(transport.images.length, 3, 'nothing repeated once complete');
  });

  test('after a restart, delivered parts survive: a fresh router sends only what is missing', async () => {
    const review = websiteCheck();
    addValuePhoto(review.check_id, 1);
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    transport.refuseButtons = true;
    await router.valueReviewOpened(review.id);
    assert.equal(transport.buttons.length, 0);
    assert.equal(transport.images.length, 1, 'the photo still went first time; only the buttons are missing');

    // A restart: a brand new router over the same store, with a fresh transport.
    const transport2 = new Flaky();
    const router2 = new AgentRouter({
      store, rules, transport: transport2, ownerPhone: OWNER, publicBaseUrl: 'https://example.test',
      clock: () => new Date(now), onError: () => {},
    });
    await router2.handle({ from: OWNER.slice(1), messageId: `wamid.restart${n += 1}`, type: 'text', text: 'BOOK', timestamp: String(Math.floor(now / 1000)) } as Parameters<AgentRouter['handle']>[0]);
    const toOwner2 = transport2.sent.filter((m) => m.to === OWNER).map((m) => m.body);
    assert.equal(toOwner2.filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length, 0, 'text not repeated after restart');
    assert.equal(transport2.buttons.length, 1, 'the missing buttons went after restart');
    assert.equal(transport2.images.length, 0, 'the photo already delivered first time was not resent');
  });

  test('a row from before the delivery column (owner_notified_at set, delivery NULL) is complete and never resent', async () => {
    const review = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await router.valueReviewOpened(review.id);
    // Simulate the old row: notified, but no delivery record (as pre-migration-35 rows are).
    store.db.prepare('UPDATE value_reviews SET owner_delivery = NULL WHERE id = ?').run(review.id);
    const buttonsBefore = transport.buttons.length;
    const textsBefore = ownerTexts().filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length;
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, buttonsBefore, 'old rows are not treated as missing parts');
    assert.equal(ownerTexts().filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length, textsBefore);
  });

  test('outside his window the text goes as a template and nothing is marked; inside, the parts follow once', async () => {
    const review = websiteCheck();
    // No recent inbound from the owner: window closed.
    await router.valueReviewOpened(review.id);
    assert.equal(transport.templates.length, 1);
    assert.equal(reviews.get(review.id)!.owner_notified_at, null);
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, 1);
    assert.equal(transport.templates.length, 1, 'the template was not repeated either');
    assert.equal(
      ownerTexts().filter((b) => b.startsWith(`*Website value check ${review.reference}`)).length, 2,
      'the request text went once (as the template); only the BOOK answer itself also matches after',
    );
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, 1);
  });
});

describe('4. found in review: an answered question is closed, and a double failure is sent again', () => {
  test('an answered question is closed: the next one is not ambiguous', async () => {
    const a = websiteCheck('iPhone 14 128GB'); const b = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure'); now += 1000; await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'verified');
    now += 60000; await press(`change:${b.reference}`, 'Change figure'); now += 1000; await say(OWNER, '3500');
    assert.equal(reviews.get(b.id)!.loan_cents, 350_000, ownerTexts().at(-1));
  });
  test('cancel closes the question: a later bare amount decides nothing', async () => {
    const a = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure'); now += 1000; await say(OWNER, 'cancel'); now += 60000; await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'pending', ownerTexts().at(-1));
  });
  test('buttons and first photo both fail: both are sent when he next writes', async () => {
    const a = websiteCheck(); addValuePhoto(a.check_id, 1);
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    transport.refuseButtons = true; transport.refuseImages = true;
    await router.valueReviewOpened(a.id);
    transport.refuseButtons = false; transport.refuseImages = false;
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, 1); assert.equal(transport.images.length, 1);
  });
  test('cancel with several open questions closes all of them and says so', async () => {
    const a = websiteCheck('iPhone 14 128GB'); const b = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure'); now += 1000;
    await press(`change:${b.reference}`, 'Change figure'); now += 1000;
    await say(OWNER, 'cancel');
    // The cancel-all reply is somewhere in what he was sent (after it, the
    // resend of the still-pending approvals follows, as it should).
    const reply = ownerTexts().find((t) => /all open questions cancelled/.test(t))!;
    assert.ok(reply, 'the cancel-all reply was sent');
    assert.match(reply, new RegExp(a.reference));
    assert.match(reply, new RegExp(b.reference));
    now += 1000; await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'pending', 'a later bare amount decides nothing on A');
    assert.equal(reviews.get(b.id)!.status, 'pending', 'a later bare amount decides nothing on B');
    // Both were really closed (not merely shadowed by a "Which one?"): asking
    // again about B alone is answerable without ambiguity.
    now += 1000; await press(`change:${b.reference}`, 'Change figure'); now += 1000;
    await say(OWNER, '3500');
    assert.equal(reviews.get(b.id)!.loan_cents, 350_000, 'a fresh question on B after cancel-all applies');
    assert.equal(reviews.get(a.id)!.status, 'pending');
  });
  test('cancel-all survives a restart: a fresh router treats both as closed', async () => {
    const a = websiteCheck('iPhone 14 128GB'); const b = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure'); now += 1000;
    await press(`change:${b.reference}`, 'Change figure'); now += 1000;
    await say(OWNER, 'cancel'); now += 1000;
    const transport2 = new Flaky();
    const router2 = new AgentRouter({
      store, rules, transport: transport2, ownerPhone: OWNER, publicBaseUrl: 'https://example.test',
      clock: () => new Date(now), onError: () => {},
    });
    await router2.handle({ from: OWNER.slice(1), messageId: `wamid.restart-cancelall${n += 1}`, type: 'text', text: '3000', timestamp: String(Math.floor(now / 1000)) } as Parameters<AgentRouter['handle']>[0]);
    assert.equal(reviews.get(a.id)!.status, 'pending', 'after restart the amount decided nothing on A');
    assert.equal(reviews.get(b.id)!.status, 'pending', 'after restart the amount decided nothing on B');
    const askedWhich = transport2.sent.some((m: { body: string }) => /Which one\?/.test(m.body));
    assert.equal(askedWhich, false, 'after restart there was no open question left to disambiguate');
  });
  test('a declined question is closed: a later sentence is not read as a new reason', async () => {
    const a = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`decline:${a.reference}`, 'Decline'); now += 1000;
    await say(OWNER, 'Screen is too badly damaged'); now += 1000;
    assert.equal(reviews.get(a.id)!.status, 'declined');
    await say(OWNER, 'Not worth it at all');
    const after = ownerTexts().join('\n');
    // The second sentence decided nothing new, and the decline message was not repeated.
    assert.equal(after.match(/Declined/g)?.length ?? 0, 1);
    assert.equal(reviews.get(a.id)!.status, 'declined');
  });
  test('after a restart, a cancelled question stays closed', async () => {
    const a = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure'); now += 1000;
    await say(OWNER, 'cancel'); now += 1000;
    // A restart: a brand new router over the same store.
    const transport2 = new Flaky();
    const router2 = new AgentRouter({
      store, rules, transport: transport2, ownerPhone: OWNER, publicBaseUrl: 'https://example.test',
      clock: () => new Date(now), onError: () => {},
    });
    await router2.handle({ from: OWNER.slice(1), messageId: `wamid.restart-cancel${n += 1}`, type: 'text', text: '3000', timestamp: String(Math.floor(now / 1000)) } as Parameters<AgentRouter['handle']>[0]);
    assert.equal(reviews.get(a.id)!.status, 'pending', 'the amount after a restart decided nothing');
  });
  test('an answered question no longer blocks the resend of an undelivered review', async () => {
    const answered = websiteCheck('iPhone 14 128GB');
    const undelivered = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    transport.refuseButtons = true;
    await router.valueReviewOpened(undelivered.id);
    transport.refuseButtons = false;
    await press(`change:${answered.reference}`, 'Change figure'); now += 1000;
    await say(OWNER, '3000');
    assert.equal(reviews.get(answered.id)!.status, 'verified');
    now += 1000; await say(OWNER, 'BOOK');
    assert.ok(transport.buttons.some((m) => m.body.includes(undelivered.reference)), 'the missing buttons went after the question was answered');
  });
  test('a transport that cannot send images completes a check with photos and does not retry it', async () => {
    const a = websiteCheck(); addValuePhoto(a.check_id, 1);
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    // An image-less transport, as Twilio's is: sendImage simply absent.
    class NoImages extends MemoryTransport {
      // @ts-expect-error deliberate: an image-less transport
      override sendImage = undefined;
    }
    const noImages = new NoImages();
    const router2 = new AgentRouter({
      store, rules, transport: noImages, ownerPhone: OWNER, publicBaseUrl: 'https://example.test',
      clock: () => new Date(now), onError: () => {},
    });
    await router2.valueReviewOpened(a.id);
    const afterFirst = reviews.get(a.id)!.owner_delivery;
    assert.ok(afterFirst, 'delivery recorded even though images cannot be sent');
    const parsed = JSON.parse(afterFirst) as { buttons: boolean; photosSent: number };
    assert.equal(parsed.buttons, true);
    assert.equal(parsed.photosSent, 1);
    // A later message does not retry: nothing more is recorded or sent.
    await router2.handle({ from: OWNER.slice(1), messageId: `wamid.noimg${n += 1}`, type: 'text', text: 'BOOK', timestamp: String(Math.floor(now / 1000)) } as Parameters<AgentRouter['handle']>[0]);
    assert.equal(reviews.get(a.id)!.owner_delivery, afterFirst);
  });
});

describe('5. a bare answer counts only straight after the question', () => {
  const ask = async (verb: 'change' | 'decline') => {
    const a = websiteCheck();
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`${verb}:${a.reference}`, verb);
    now += 1000;
    store.recordStaffMessage({ userId: lukas.id, direction: 'out', body: 'A customer asks: how much for the TV?', kind: 'forward' });
    now += 1000;
    return a;
  };
  test('a number typed after another message does not approve the price', async () => {
    const a = await ask('change');
    await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'pending');
  });
  test('a sentence typed after another message does not decline the check', async () => {
    const a = await ask('decline');
    await say(OWNER, 'We open at nine tomorrow');
    assert.equal(reviews.get(a.id)!.status, 'pending');
  });
  test('after "Which one?" a bare number stays unclear, even when one question has run out', async () => {
    const a = websiteCheck('iPhone 14 128GB'); const b = websiteCheck('Samsung Galaxy S23 128GB');
    store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
    await press(`change:${a.reference}`, 'Change figure'); now += 10 * 60_000;
    await press(`change:${b.reference}`, 'Change figure'); now += 1000;
    await say(OWNER, '3000'); now += 21 * 60_000;
    await say(OWNER, '3000');
    assert.equal(reviews.get(a.id)!.status, 'pending');
    assert.equal(reviews.get(b.id)!.status, 'pending');
  });
});
