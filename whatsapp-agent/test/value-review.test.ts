/**
 * Website value checks and Lukas's replies, where the two kinds of decision
 * meet: what he answers about a website figure must never decide an
 * application, and the other way round. From the review of 12 December 2026.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadRules } from '../src/playbook/index.ts';
import { Store, type User } from '../src/store/index.ts';
import { MemoryTransport, type OutboundMessage } from '../src/whatsapp/transport.ts';
import { AgentRouter } from '../src/router.ts';
import { ApprovalWorkflow, referenceFor } from '../src/approval/index.ts';
import { ValueReviews } from '../src/web/value-review.ts';
import { PriceMemory } from '../src/valuator/memory.ts';
import { QuoteService } from '../src/valuator/quotes.ts';
import { chargerCost, measuredDetails, readAttributes } from '../src/valuator/condition.ts';
import { conditionRecorded, figuresFromVerified } from '../src/valuator/verified.ts';
import { DashboardQuery } from '../src/dashboard/index.ts';
import { buildQuestionPlan } from '../src/intake/questions.ts';
import { visitCopy } from '../src/visits/index.ts';
import { suggestValuation } from '../src/valuation.ts';
import type { IntakeSubmission } from '../src/intake/agent.ts';

const rules = loadRules();
const OWNER = '+264811110000';
const CUSTOMER = '+264812345678';

/** Refuses messages to one number, as Meta does outside the window. */
class FlakyTransport extends MemoryTransport {
  refuse = '';
  override async sendText(message: OutboundMessage): Promise<string> {
    if (message.to === this.refuse) throw new Error('refused');
    return super.sendText(message);
  }
  override async sendTemplate(message: Parameters<MemoryTransport['sendTemplate']>[0]): Promise<string> {
    if (message.to === this.refuse) throw new Error('refused');
    return super.sendTemplate(message);
  }
}

let store: Store;
let lukas: User;
let transport: FlakyTransport;
let router: AgentRouter;
let reviews: ValueReviews;
let n = 0;

beforeEach(() => {
  store = new Store(':memory:');
  transport = new FlakyTransport();
  router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER, publicBaseUrl: 'https://example.test', onError: () => {} });
  lukas = store.owner()!;
  reviews = new ValueReviews(store, rules, { publicBaseUrl: 'https://example.test' });
});
afterEach(() => store.close());

const say = (from: string, text: string, extra: Record<string, unknown> = {}) =>
  router.handle({ from: from.slice(1), messageId: `wamid.${n += 1}`, type: 'text', text, timestamp: String(Math.floor(Date.now() / 1000)), ...extra } as Parameters<AgentRouter['handle']>[0]);

function websiteCheck(loanCents = 375_000) {
  const id = `check${n += 1}`;
  store.db.prepare('INSERT INTO value_checks (id, at, category_slug, description, attributes, product_key, client_hash) VALUES (?,?,?,?,?,?,?)')
    .run(id, new Date().toISOString(), 'phones', 'iPhone 14 128GB', '{"grade":"B","gradeStated":true}', 'phones|x', 'h');
  return reviews.open(id, { marketValueCents: 1_000_000, assessedValueCents: 750_000, loanCents, buyNowCents: 468_750 }).review;
}

function application(description = 'iPhone 13 128GB, good condition', categorySlug = 'phones', answers: unknown[] = []) {
  const customer = store.upsertCustomer('+264817654321', 'Test Customer');
  const item = store.createItem({ customerId: customer.id, categorySlug, description });
  store.saveInspection({ itemId: item.id, stage: 'remote', results: answers });
  const submission = {
    customer, item, conversationId: null, plan: { questions: [], inPersonChecks: [] },
    answers, flagged: [], missing: [], photoKinds: [], requestedAmountCents: null,
  } as unknown as IntakeSubmission;
  const basis = { source: 'your figure', amountCents: 800_000, buyNowCents: 400_000 };
  const valuation = { ...suggestValuation([basis], rules), estimates: [basis], suggestedLoanCents: 300_000, buyNowCents: 400_000 };
  const workflow = new ApprovalWorkflow(store, rules);
  return { workflow, item, ...workflow.request(submission, [], valuation) };
}

describe('a reply is only ever about the thing it names', () => {
  test('no reference while a website check waits: asked which, and nothing is approved', async () => {
    const pawn = application();
    const review = websiteCheck();
    for (const text of ['APPROVE 3000', 'APPROVE', 'DECLINE too old', 'ADJUST 3500']) {
      await say(OWNER, text);
      const reply = transport.to(OWNER).at(-1)!;
      // The unnotified check is sent to him after his message; the question is before it.
      const asked = transport.to(OWNER).find((body) => body.startsWith('Which one?'));
      assert.ok(asked ?? reply.startsWith('Which one?'), text);
      assert.match(asked!, new RegExp(`${review.reference}[\\s\\S]*${pawn.reference}`));
    }
    assert.equal(store.approval(pawn.approval.id)!.status, 'pending');
    assert.equal(store.approval(pawn.approval.id)!.suggested_loan_cents, 300_000);
    assert.equal(reviews.get(review.id)!.status, 'pending');

    await say(OWNER, `APPROVE ${pawn.reference}`);
    assert.equal(store.approval(pawn.approval.id)!.status, 'approved', 'named, it goes through');
  });

  test('an ADJUST with a figure that cannot be read changes nothing', () => {
    const review = websiteCheck();
    for (const text of [`ADJUST ${review.reference} market 8k`, `ADJUST ${review.reference} market 8k buy 4000`, `ADJUST ${review.reference}`]) {
      assert.match(reviews.decide(text, lukas)!.ownerMessage, /nothing was changed/, text);
      assert.equal(reviews.get(review.id)!.status, 'pending');
    }
    assert.match(reviews.decide(`ADJUST ${review.reference} market 8000`, lukas)!.ownerMessage, /Verified/);
  });

  test('a decided website check never swallows the reply to an application with the same code', () => {
    const pawn = application();
    const review = websiteCheck();
    store.db.prepare("UPDATE value_reviews SET reference = ?, status = 'verified' WHERE id = ?").run(pawn.reference, review.id);
    assert.equal(reviews.decide(`APPROVE ${pawn.reference}`, lukas), null);
  });

  test('a new application never takes a code a website check has used', () => {
    const used = new Set(Array.from({ length: 5 }, () => websiteCheck().reference));
    for (let i = 0; i < 20; i += 1) assert.ok(!used.has(referenceFor(application().approval.id)));
  });
});

describe('what he sets is what the customer is offered', () => {
  test('a changed purchase offer stands when the loan did not move', () => {
    const { workflow, reference } = application();
    assert.match(workflow.handleOwnerReply(`ADJUST ${reference} buy 3500`, lukas).ownerMessage, /Buy outright: \*N\$3,500\.00\*/);
    assert.match(workflow.handleOwnerReply(`APPROVE ${reference}`, lukas).offerMessage!, /Sell it:\* about N\$3,500\.00/);
  });

  test('an approval is remembered, with the condition and accessories it was for', async () => {
    const { workflow, reference } = application('iPhone 13 128GB, good condition', 'phones', [
      { question: 'Please send a photo of the box (or reply "no box" if you do not have it).', response: 'no box', confirmed: null },
    ]);
    workflow.handleOwnerReply(`APPROVE ${reference} 3500`, lukas);
    const found = new PriceMemory(store, rules).recentVerified({ categorySlug: 'phones', description: 'my iphone 13 128gb' })!;
    assert.equal(found.loanCents, 350_000);
    assert.equal((JSON.parse(found.attributes!) as { missingBox?: boolean }).missingBox, true);
  });

  test('under the minimum, WhatsApp says too small and offers nothing to accept', () => {
    const review = websiteCheck();
    reviews.decide(`APPROVE ${review.reference} 300`, lukas);
    const message = reviews.customerMessage(reviews.get(review.id)!);
    assert.match(message, /too small for us/);
    assert.doesNotMatch(message, /N\$300|To accept/);
  });
});

describe('a figure never gets lost on the way', () => {
  test('a request that did not reach Lukas is listed, and goes again when he next writes', async () => {
    const review = websiteCheck();
    transport.refuse = OWNER;
    await router.valueReviewOpened(review.id);
    assert.equal(reviews.get(review.id)!.owner_notified_at, null);
    assert.equal(new DashboardQuery(store, rules).read().awaitingValueCheck[0]!.reference, review.reference);

    transport.refuse = '';
    await say(OWNER, 'BOOK');
    const requests = () => transport.to(OWNER).filter((body) => body.startsWith(`*Website value check ${review.reference}`)).length;
    assert.equal(requests(), 1);
    await say(OWNER, 'BOOK');
    assert.equal(requests(), 1, 'once is enough');
  });

  test('a customer writing from another number than they typed still gets it', async () => {
    const review = websiteCheck();
    reviews.setPhone(review.id, '+812345678');
    await say(CUSTOMER, `Hi, please send my value check result here. Value check ${review.reference}`);
    assert.equal(reviews.get(review.id)!.phone, CUSTOMER);
    await say(OWNER, `APPROVE ${review.reference}`);
    assert.match(transport.to(CUSTOMER).at(-1)!, /Estimated pawn loan/);
  });

  test('somebody else quoting the code gets nothing and changes nothing', async () => {
    const review = websiteCheck();
    reviews.setPhone(review.id, CUSTOMER);
    await say('+264819999999', `Value check ${review.reference}`);
    assert.equal(reviews.get(review.id)!.phone, CUSTOMER);
    const told = transport.sent.filter((message) => message.to.endsWith('819999999')).map((message) => message.body).join('\n');
    assert.match(told, /different number/);
    assert.doesNotMatch(told, /iPhone|N\$|example\.test/);
  });

  test('outside his window the words go as a template, and the buttons follow once he writes', async () => {
    const review = websiteCheck();
    await router.valueReviewOpened(review.id);
    assert.equal(transport.templates.length, 1);
    assert.equal(transport.buttons.length, 0);
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, 1);
    await say(OWNER, 'BOOK');
    assert.equal(transport.buttons.length, 1);
  });

  test('an answer in the middle of an application is still heard', async () => {
    await say(CUSTOMER, 'Hi');
    const review = websiteCheck();
    reviews.setPhone(review.id, CUSTOMER);
    reviews.decide(`APPROVE ${review.reference}`, lukas);
    // Replies go to the number as Meta gave it, the figure to the stored one.
    const toThem = () => transport.sent.filter((message) => message.to.endsWith(CUSTOMER.slice(1))).map((message) => message.body);
    const before = toThem().length;
    await say(CUSTOMER, 'I want to pawn my iPhone 13');
    const after = toThem().slice(before);
    assert.match(after[0]!, /Estimated pawn loan/, 'the figure');
    assert.ok(after.length > 1, 'and the intake answers them');
    const heard = store.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE body = 'I want to pawn my iPhone 13'").get() as { n: number };
    assert.equal(heard.n, 1, 'recorded once');
  });
});

describe('his figure, worked out for a different item', () => {
  const remember = (categorySlug: string, description: string, attributes: Record<string, unknown> | null) =>
    new PriceMemory(store, rules).remember({
      key: { categorySlug, variant: null, description }, marketValueCents: 10_000_000, assessedValueCents: 7_500_000,
      loanCents: 3_750_000, buyNowCents: 4_687_500, adjustedBy: lukas.id, attributes: attributes && JSON.stringify(attributes),
    });
  const quotes = () => new QuoteService(store, rules, { estimate: async () => [{ source: 'fresh', amountCents: 1_000_000 }] });

  test('mileage or battery he is not told is kept as it was, and said', async () => {
    const car = '2015 Volkswagen Golf 7 1.4 TSI Manual';
    const found = remember('cars', car, { grade: 'B', gradeStated: true, mileageKm: 400_000, year: 2015 });
    assert.equal(figuresFromVerified(found, 'cars', { grade: 'B', gradeStated: true, year: 2015 }, rules, new Date())!.marketValueCents, 10_000_000);
    const quote = (await quotes().quote({ categorySlug: 'cars', variant: null, description: 'VW Golf 7 1.4 TSI 2015, good condition', origin: 'whatsapp' }))!;
    assert.equal(quote.marketValueCents, 10_000_000, 'silence never raises the figure');
    assert.ok(quote.valuation.workings.some((line) => /Mileage not stated/.test(line)));

    const phone = remember('phones', 'iPhone 13 128GB', { grade: 'B', gradeStated: true, batteryPct: 70 });
    assert.equal(figuresFromVerified(phone, 'phones', { grade: 'B', gradeStated: true }, rules, new Date())!.loanCents, 3_750_000);
  });

  test('a different year is a different laptop, and the verified one is named', async () => {
    remember('laptops', 'MacBook Pro i5 8GB RAM 256GB 2020', { grade: 'B', gradeStated: true, missingCharger: false });
    const ask = (description: string) => quotes().quote({ categorySlug: 'laptops', variant: null, description, origin: 'whatsapp' });
    assert.equal((await ask('MacBook Pro i5 8GB RAM 256GB 2012 good'))!.valuation.verifiedOn, undefined);
    const unstated = (await ask('MacBook Pro i5 8GB RAM 256GB good'))!;
    assert.ok(unstated.valuation.verifiedOn);
    assert.ok(unstated.valuation.workings.some((line) => /Verified for: MacBook Pro i5 8GB RAM 256GB 2020/.test(line)));
    assert.ok(unstated.valuation.workings.some((line) => /Year not stated — the verified one was 2020/.test(line)));
  });

  test('a charger never multiplies the loan, and nothing is offered above the value', () => {
    const laptop = (marketValueCents: number, loanCents: number, attributes: Record<string, unknown>) => new PriceMemory(store, rules).remember({
      key: { categorySlug: 'laptops', variant: null, description: 'MacBook Air i5 8GB RAM 128GB 2013' }, marketValueCents,
      assessedValueCents: Math.round(marketValueCents * 0.75), loanCents, buyNowCents: Math.round(loanCents * 1.25), adjustedBy: lukas.id, attributes: JSON.stringify(attributes),
    });
    const now = new Date();
    const without = { grade: 'B' as const, gradeStated: true, missingCharger: true };
    const withOne = { ...without, missingCharger: false };
    const figures = figuresFromVerified(laptop(50_000, 100_000, without), 'laptops', withOne, rules, now)!;
    assert.equal(figures.marketValueCents, 250_000);
    assert.equal(figures.loanCents, 175_000, 'his N$1,000 and what a N$2,000 charger adds by the formula');
    assert.equal(figuresFromVerified(laptop(100, 100_000, without), 'laptops', withOne, rules, now), null, 'at the N$1 floor the real value is not known');
    assert.equal(figuresFromVerified(laptop(250_000, 240_000, withOne), 'laptops', without, rules, now), null, 'never a loan above the value');
  });

  test('the first question is not read as a battery or a mileage', () => {
    for (const [slug, variant, response] of [['phones', 'iphone', 'iPhone 13 Pro 128GB, good condition'], ['cars', null, '2015 VW Golf 7 1.4 TSI, good condition']] as const) {
      const question = buildQuestionPlan(rules, slug, variant).questions.find((entry) => entry.id === 'item-description')!;
      assert.equal(measuredDetails([{ question: question.ask, response }]), '');
      assert.equal(measuredDetails([{ questionId: question.id, question: 'reworded: battery or mileage', response }]), '');
    }
  });

  test('a curly apostrophe is still a no', () => {
    const box = 'Please send a photo of the box (or reply "no box" if you do not have it).';
    assert.equal(measuredDetails([{ question: box, response: 'I don’t have it' }]), 'no box');
    assert.equal(readAttributes('Dell Latitude, I don’t have the charger').missingCharger, true);
  });

  test('a newer figure without its condition does not hide the good one behind it', () => {
    const key = { categorySlug: 'consoles', variant: null, description: 'PlayStation 5 Digital' };
    const good = remember('consoles', key.description, { grade: 'B', gradeStated: true });
    remember('consoles', key.description, { grade: 'B', gradeStated: false });
    assert.equal(new PriceMemory(store, rules).recall(key, { conditioned: true, usable: (price) => conditionRecorded(price, 'consoles') })!.id, good.id);
  });

  test('the public pre-check never assumes a good condition from silence', async () => {
    remember('laptops', 'MacBook Air i5 8GB RAM 128GB 2013', { grade: 'D', gradeStated: true, missingCharger: true });
    const quote = (await quotes().quote({ categorySlug: 'laptops', variant: null, description: 'MacBook Air i5 8GB RAM 128GB 2013' }))!;
    assert.equal(quote.fromAdjustment, false);
  });

  test('a figure without its condition is not one the website may reuse', () => {
    assert.equal(conditionRecorded(remember('consoles', 'PlayStation 5 Digital', null), 'consoles'), false);
    assert.equal(conditionRecorded(remember('consoles', 'PlayStation 5 Digital', { ...readAttributes('PlayStation 5 Digital') }), 'consoles'), false, 'assumed is not stated');
    assert.equal(conditionRecorded(remember('consoles', 'PlayStation 5 Digital', { grade: 'B', gradeStated: true }), 'consoles'), true);
    assert.equal(conditionRecorded(remember('cars', '2015 Golf', { grade: 'B', gradeStated: true }), 'cars'), false, 'a car needs its mileage');
  });
});

describe('the laptop charger', () => {
  const { accessories } = rules.playbook;
  const cost = (description: string) => chargerCost('laptops', description, { missingCharger: true }, accessories);

  test('recognised however the laptop is spelled', () => {
    const mac = cost('MacBook Air M1').cents;
    const ordinary = cost('Dell Latitude 5490').cents;
    for (const text of ['Mac Book Pro', 'MacbookPro 2020', 'apple mac book']) assert.equal(cost(text).cents, mac, text);
    for (const text of ['Asus ROG14', 'Lenovo Legion5', 'HP Omen']) assert.equal(cost(text).cents, cost('gaming laptop').cents, text);
    assert.equal(cost('HP ProBook 450').cents, ordinary);
    assert.ok(mac > ordinary);
  });

  test('asked Yes or No on WhatsApp, and the answer reaches the figure', () => {
    const question = buildQuestionPlan(rules, 'laptops').questions.find((entry) => entry.id === 'charger')!;
    assert.equal(question.phase, 'price');
    const said = (confirmed: boolean | null) => readAttributes(measuredDetails([{ question: question.ask, response: 'x', confirmed }])).missingCharger;
    assert.deepEqual([said(false), said(true), said(null)], [true, false, undefined]);
    assert.ok(!buildQuestionPlan(rules, 'phones', 'iphone').questions.some((entry) => entry.id === 'charger'), 'it changes nothing for a phone');
  });
});

test('only an item we would collect is offered collection', () => {
  assert.match(visitCopy.walkInAgain('here', '8 to 5', 'AB12', true), /come to me/);
  assert.doesNotMatch(visitCopy.walkInAgain('here', '8 to 5', 'AB12', false), /come to/);
});
