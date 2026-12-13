/**
 * WhatsApp's suggestion to Lukas starts from his own recent verified figure
 * (playbook section 3, "On WhatsApp"; Lukas, 12 December 2026).
 *
 * The rule has three parts that must each hold: it uses his figure, it shows
 * the date he gave it, and it never uses one older than the playbook allows.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadRules } from '../src/playbook/index.ts';
import { Store } from '../src/store/index.ts';
import { PriceMemory } from '../src/valuator/memory.ts';
import { invalidatePrice } from '../src/valuator/refresh.ts';
import { fingerprint } from '../src/valuator/memory.ts';
import { QuoteService } from '../src/valuator/quotes.ts';
import { ApprovalWorkflow } from '../src/approval/index.ts';
import { measuredDetails } from '../src/valuator/condition.ts';
import { figuresFromVerified } from '../src/valuator/verified.ts';
import type { IntakeSubmission } from '../src/intake/agent.ts';

const rules = loadRules();
const DAY = 86_400_000;
const days = rules.playbook.whatsappVerifiedDays;

let store: Store;
let lukas: string;
let researched: number;
let quotes: QuoteService;

beforeEach(() => {
  store = new Store(':memory:');
  lukas = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' }).id;
  researched = 0;
  quotes = new QuoteService(store, rules, { async estimate() { researched += 1; return [{ source: 'fresh research', amountCents: 500_000 }]; } });
});
afterEach(() => store.close());

/** As the website records it: no variant, the form's words, and the condition it was for. */
function verify(ageDays: number, attributes: Record<string, unknown> = { grade: 'B', gradeStated: true, missingBox: false, missingCharger: false }, description = 'iPhone 14 128GB') {
  return new PriceMemory(store, rules, { clock: () => new Date(Date.now() - ageDays * DAY) }).remember({
    key: { categorySlug: 'phones', variant: null, description },
    marketValueCents: 1_000_000, assessedValueCents: 750_000, loanCents: 300_000, buyNowCents: 400_000,
    adjustedBy: lukas, attributes: JSON.stringify(attributes),
  });
}
const onWhatsApp = (details = '', description = 'my iphone 14, 128 gb, good condition') =>
  quotes.quote({ categorySlug: 'phones', variant: 'iphone', description, details, origin: 'whatsapp' });

describe('a recent verified figure starts the WhatsApp suggestion', () => {
  test('matched on the product, not the wording, with the date he verified it', async () => {
    const figure = verify(20);
    const quote = (await onWhatsApp())!;

    assert.equal(quote.loanCents, 300_000);
    assert.equal(quote.buyNowCents, 400_000, 'the purchase offer he set, not the standard markup');
    assert.equal(researched, 0);
    const date = new Date(figure.createdAt).toLocaleDateString('en-GB', { timeZone: 'Africa/Windhoek', day: 'numeric', month: 'long', year: 'numeric' });
    assert.equal(quote.valuation.verifiedOn, date);
    assert.match(quote.valuation.workings[0]!, new RegExp(`verified ${date}`));
  });

  test('the age limit comes from the playbook, and one day over it is not used', async () => {
    assert.equal(days, 30, 'Lukas, 12 December 2026');
    verify(days - 1);
    assert.equal((await onWhatsApp())!.loanCents, 300_000);

    store.close();
    store = new Store(':memory:');
    lukas = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' }).id;
    quotes = new QuoteService(store, rules, { async estimate() { researched += 1; return [{ source: 'fresh research', amountCents: 500_000 }]; } });
    verify(days + 1);
    const quote = (await onWhatsApp())!;
    assert.equal(researched, 1);
    assert.equal(quote.valuation.verifiedOn, undefined);
  });

  test('the website keeps its own, shorter limit', async () => {
    assert.ok(rules.playbook.adjustmentMemoryDays < days);
    verify(rules.playbook.adjustmentMemoryDays + 1);
    const memory = new PriceMemory(store, rules);
    assert.equal(memory.recall({ categorySlug: 'phones', variant: null, description: 'iPhone 14 128GB' }, { conditioned: true }), null);
    assert.equal((await onWhatsApp())!.loanCents, 300_000);
  });

  test('"no box" instead of the photo lowers the figure by the playbook rule', async () => {
    verify(3);
    const details = measuredDetails([{ question: 'Please send a photo of the box (or reply "no box" if you do not have it).', response: 'no box' }]);
    assert.equal(details, 'no box');
    const quote = (await onWhatsApp(details))!;
    const keep = 1 - rules.playbook.accessories.missingBoxPhonesPct / 100;
    assert.equal(quote.marketValueCents, Math.round(1_000_000 * keep));
    assert.equal(quote.loanCents, Math.round(300_000 * keep));
    assert.ok(quote.valuation.workings.some((line) => /This one: .*no box/.test(line)));
  });

  test('a box the customer has not mentioned is kept as the verified one was, and said', async () => {
    verify(3);
    const quote = (await onWhatsApp())!;
    assert.ok(quote.valuation.workings.some((line) => /Box not mentioned — kept as on the verified one: with (the )?box/.test(line)));
  });

  test('silence keeps the verified box, charger and grade — and never lowers one that had them', async () => {
    const now = new Date();
    const remembered = (marketValueCents: number, attributes: Record<string, unknown>, description = 'Dell Latitude 5490') => ({
      id: 'x', fingerprint: '', description, marketValueCents, assessedValueCents: Math.round(marketValueCents * 0.75),
      loanCents: 100_000, buyNowCents: 125_000, suggestedLoanCents: null, note: '', adjustedBy: 'x',
      attributes: JSON.stringify(attributes), createdAt: '', expiresAt: '',
    });
    // Phone verified without its box at N$9,700 (N$10,000 less 3%): silence
    // must not put it back to N$10,000. (Task example, through the helper.)
    const noBox = figuresFromVerified(
      remembered(970_000, { grade: 'B', gradeStated: true, missingBox: true }, 'iPhone 14 128GB'),
      'phones', { grade: 'B', gradeStated: true }, rules, now)!;
    assert.equal(noBox.marketValueCents, 970_000, 'no box stated: the verified no-box figure stands');
    // ...and one verified WITH its box must not lose the box amount either.
    const withBox = figuresFromVerified(
      remembered(1_000_000, { grade: 'B', gradeStated: true, missingBox: false }, 'iPhone 14 128GB'),
      'phones', { grade: 'B', gradeStated: true }, rules, now)!;
    assert.equal(withBox.marketValueCents, 1_000_000);
    // Laptop verified without its charger: silence must not add it back.
    const noCharger = figuresFromVerified(
      remembered(335_000, { grade: 'B', gradeStated: true, missingCharger: true }),
      'laptops', { grade: 'B', gradeStated: true }, rules, now)!;
    assert.equal(noCharger.marketValueCents, 335_000);
    // ...nor take a charger away from one verified with it.
    const withCharger = figuresFromVerified(
      remembered(400_000, { grade: 'B', gradeStated: true, missingCharger: false }),
      'laptops', { grade: 'B', gradeStated: true }, rules, now)!;
    assert.equal(withCharger.marketValueCents, 400_000);
    // Phone verified grade D: silence must not rise to the grade B price.
    const damaged = figuresFromVerified(
      remembered(600_000, { grade: 'D', gradeStated: true }, 'iPhone 14 128GB'),
      'phones', { grade: 'B', gradeStated: false }, rules, now)!;
    assert.equal(damaged.marketValueCents, 600_000, 'no grade stated: kept at grade D');
    // ...and a stated grade B on a verified D still wins, as does a stated box.
    const statedB = figuresFromVerified(
      remembered(600_000, { grade: 'D', gradeStated: true }, 'iPhone 14 128GB'),
      'phones', { grade: 'B', gradeStated: true }, rules, now)!;
    assert.equal(statedB.marketValueCents, Math.round(600_000 / 0.6), 'a stated grade wins over the verified one');
    const statedBox = figuresFromVerified(
      remembered(970_000, { grade: 'B', gradeStated: true, missingBox: false }, 'iPhone 14 128GB'),
      'phones', { grade: 'B', gradeStated: true, missingBox: true }, rules, now)!;
    assert.equal(statedBox.marketValueCents, Math.round(970_000 * (1 - rules.playbook.accessories.missingBoxPhonesPct / 100)));
  });

  test('through QuoteService on WhatsApp: a verified no-box phone does not rise when the box is not mentioned', async () => {
    // Verified at N$9,700: N$10,000 less the playbook's 3% for a missing box.
    new PriceMemory(store, rules, { clock: () => new Date(Date.now() - 3 * DAY) }).remember({
      key: { categorySlug: 'phones', variant: null, description: 'iPhone 14 128GB' },
      marketValueCents: 970_000, assessedValueCents: 727_500, loanCents: 291_000, buyNowCents: 388_000,
      adjustedBy: lukas, attributes: JSON.stringify({ grade: 'B', gradeStated: true, missingBox: true }),
    });
    const quote = (await onWhatsApp())!;
    assert.equal(quote.marketValueCents, 970_000, 'stays at the verified N$9,700, not back to N$10,000');
    assert.ok(quote.valuation.workings.some((line) => /Box not mentioned — kept as on the verified one: no box/.test(line)));
    assert.ok(!quote.valuation.workings.some((line) => /taken as included|condition not stated, assumed/.test(line)), 'no workings line may claim the silent box was taken as included');
  });

  test('through QuoteService on WhatsApp: silence does not lower a figure verified with its box', async () => {
    verify(3, { grade: 'B', gradeStated: true, missingBox: false });
    const quote = (await onWhatsApp())!;
    assert.equal(quote.marketValueCents, 1_000_000);
    assert.equal(quote.loanCents, 300_000);
  });

  test('through QuoteService on WhatsApp: a stated condition still wins over the verified one', async () => {
    verify(3, { grade: 'D', gradeStated: true, missingBox: false });
    const quote = (await onWhatsApp('', 'my iphone 14, 128 gb, good condition'))!;
    assert.equal(quote.marketValueCents, Math.round(1_000_000 / 0.6));
  });

  test('through QuoteService on WhatsApp: workings say the grade was kept, not assumed', async () => {
    // A description with no grade word at all: readAttributes gives an assumed
    // B, and the workings must say the verified grade was kept instead.
    verify(3, { grade: 'D', gradeStated: true, missingBox: false });
    const quote = (await onWhatsApp('', 'my iphone 14, 128 gb, battery 91%'))!;
    assert.equal(quote.marketValueCents, 1_000_000, 'kept at the verified grade D, not assumed B');
    assert.ok(quote.valuation.workings.some((line) => /Condition not stated — kept at grade D, as on the verified one/.test(line)));
    assert.ok(!quote.valuation.workings.some((line) => /condition not stated, assumed/.test(line)));
  });

  test('another storage size, or one the customer left out, is not the same item', async () => {
    verify(3);
    assert.equal((await onWhatsApp('', 'iPhone 14, 256GB, good condition'))!.valuation.verifiedOn, undefined);
    assert.equal(new PriceMemory(store, rules).recentVerified({ categorySlug: 'phones', variant: 'iphone', description: 'iPhone 14 good condition' }), null);
  });

  test('a price he has invalidated is not revived', async () => {
    verify(3);
    invalidatePrice(store, fingerprint({ categorySlug: 'phones', variant: null, description: 'iPhone 14 128GB' }), lukas, 'new model released');
    assert.equal((await onWhatsApp())!.valuation.verifiedOn, undefined);
  });

  test('his newest figure wins, whichever channel it came from', async () => {
    verify(10);
    new PriceMemory(store, rules, { clock: () => new Date(Date.now() - 2 * DAY) }).remember({
      key: { categorySlug: 'phones', variant: 'iphone', description: 'my iphone 14, 128 gb, good condition' },
      loanCents: 260_000, adjustedBy: lukas,
    });
    assert.equal((await onWhatsApp())!.loanCents, 260_000);
  });
});

describe('the approval message', () => {
  test('carries the date, and stays a suggestion until he replies', async () => {
    verify(5);
    const customer = store.upsertCustomer('+264811234567', 'Test Customer');
    const item = store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'my iphone 14, 128 gb, good condition' });
    const conversation = store.openConversation(customer.id, {});
    const submission = {
      customer, item, conversationId: conversation.id, plan: { questions: [], inPersonChecks: [] },
      answers: [], flagged: [], missing: [], photoKinds: [], requestedAmountCents: null,
    } as unknown as IntakeSubmission;
    const quote = (await onWhatsApp())!;
    const workflow = new ApprovalWorkflow(store, rules);
    const request = workflow.request(submission, [], quote.valuation);

    assert.match(request.ownerMessage, new RegExp(`Suggested loan \\(from your figure verified ${quote.valuation.verifiedOn}, not an offer\\)`));
    assert.equal(store.approval(request.approval.id)!.status, 'pending');

    const approved = workflow.handleOwnerReply(`APPROVE ${request.reference}`, store.owner()!);
    assert.match(approved.offerMessage!, /N\$4,000\.00/, 'the purchase offer he verified reaches the customer');
  });
});
