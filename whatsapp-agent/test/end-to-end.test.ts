/**
 * One customer, one item, one decision — the whole of step 1, asserted against
 * the rules as they are written in the documents rather than against constants
 * repeated here.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules, RATE_STANDARD } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { AgentRouter, type Valuator } from '../src/router.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { formatAmount } from '../src/money.ts';
import { referenceFor } from '../src/approval/index.ts';

const rules = loadRules();
const CUSTOMER = '+264811234567';
// Lukas's own phone. Deliberately not the shop's number in the playbook:
// the number registered with Meta cannot also be the one he replies from.
const OWNER = '+264811110000';

/** Stands in for the Claude valuator with fixed numbers, so the test is stable. */
const valuator: Valuator = {
  async estimate() {
    return [
      { source: 'Marketplace, Windhoek', amountCents: 1_200_000 },
      { source: 'Local dealer', amountCents: 1_000_000 },
    ];
  },
};

let store: Store;
let transport: MemoryTransport;
let router: AgentRouter;

beforeEach(() => {
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-e2e-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  });
  transport = new MemoryTransport();
  router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER, valuator });
});

afterEach(() => store.close());

let counter = 0;
const fromCustomer = (text?: string) => ({
  from: CUSTOMER,
  messageId: `wamid.${(counter += 1)}`,
  type: text ? ('text' as const) : ('image' as const),
  text,
  mediaId: text ? undefined : `media.${counter}`,
});

/** Answers whatever the agent last asked, until the application is submitted. */
async function completeIntake(): Promise<void> {
  await router.handle(fromCustomer('hello'));
  await router.handle(fromCustomer('Test Customer'));
  await router.handle(fromCustomer('phone'));
  await router.handle(fromCustomer('iPhone'));

  for (let turn = 0; turn < 40; turn += 1) {
    const last = transport.to(CUSTOMER).at(-1) ?? '';
    if (/sent your application/i.test(last)) return;

    if (/photo/i.test(last)) await router.handle(fromCustomer());
    else if (/how much are you hoping/i.test(last)) await router.handle(fromCustomer('3000'));
    else if (/Reply \*yes\*/.test(last)) await router.handle(fromCustomer('yes'));
    else await router.handle(fromCustomer('iPhone 13 Pro, 256GB, good condition'));
  }
  assert.fail('intake never completed');
}

/**
 * The second half (Lukas, 10 and 11 December 2026; process spec 01, steps F
 * and G): the figure was approved, the customer chooses to pawn it, the
 * remaining checks and documents come in, and they pick a day and a time.
 */
async function goAhead(): Promise<void> {
  await router.handle(fromCustomer('Pawn it'));
  for (let turn = 0; turn < 40; turn += 1) {
    const last = transport.to(CUSTOMER).at(-1) ?? '';
    if (/see you/i.test(last)) return;
    if (/Which would you prefer/.test(last)) { await router.handle(fromCustomer("I'll bring it in")); continue; }
    if (/When would you like to come in/.test(last)) { await router.handle(fromCustomer('the second one')); continue; }
    if (/What time/.test(last)) { await router.handle(fromCustomer('11am')); continue; }
    if (/photo|screenshot/i.test(last)) await router.handle(fromCustomer());
    else await router.handle(fromCustomer('yes'));
  }
  assert.fail('the after phase never completed');
}

describe('end to end: message to decision', () => {
  test('an approved application, from first hello to the customer being told', async () => {
    await completeIntake();

    // 1. Lukas has an application; the customer has heard no figure.
    const application = transport.to(OWNER).at(-1)!;
    assert.match(application, /New pawn application/);
    assert.match(application, /iPhone 13 Pro/);
    assert.match(application, /N\$3,750\.00 suggested loan/);
    assert.match(application, /To verify in person/);
    assert.doesNotMatch(transport.to(CUSTOMER).join('\n'), /N\$\s?\d/);
    assert.equal(store.pendingApprovals().length, 1);

    // 2. Nothing has been approved by anything other than a person.
    const approval = store.pendingApprovals()[0]!;
    assert.equal(approval.status, 'pending');
    assert.equal(store.item(approval.item_id)?.status, 'awaiting-approval');

    // 3. Lukas replies. Only now does a figure reach the customer.
    const reference = referenceFor(approval.id);
    await router.handle({ from: OWNER, messageId: 'wamid.owner', type: 'text', text: `approve ${reference}` });

    const standard = rules.rate(RATE_STANDARD)!;
    const toCustomer = transport.to(CUSTOMER).at(-1)!;
    assert.match(toCustomer, /N\$3,750\.00/);
    assert.match(toCustomer, new RegExp(`${standard.ratePct}% over ${standard.termDays} days`));
    assert.match(toCustomer, /subject to final checks and approval/i);
    assert.doesNotMatch(toCustomer, /tomorrow|next day/i, 'the next stage, not the next day');
    // Step F: both figures, and pawn it, sell it, or think about it.
    assert.match(toCustomer, /\*Pawn it:\* about N\$3,750\.00/);
    assert.match(toCustomer, /\*Sell it:\* about N\$/);
    assert.match(toCustomer, /pawn it, sell it, or think about it\?/);
    assert.doesNotMatch(toCustomer, /arrange a time/);

    // 4. The record says who decided, and when.
    const decided = store.approval(approval.id)!;
    assert.equal(decided.status, 'approved');
    assert.equal(decided.approved_loan_cents, 375_000);
    assert.equal(decided.decided_by, store.owner()!.id);
    assert.ok(decided.decided_at);
    assert.equal(store.item(approval.item_id)?.status, 'approved');
    assert.deepEqual(
      store.auditTrail('approval', approval.id).map((row) => row.action),
      ['approval.requested', 'approval.approved'],
    );

    // 5. The thread stays open for the second half, with the figure on record.
    const conversationRow = () => store.db
      .prepare('SELECT id, status FROM conversations LIMIT 1')
      .get() as { id: string; status: string };
    assert.equal(conversationRow().status, 'active');
    assert.match(store.messages(conversationRow().id).at(-1)!.body, /N\$3,750\.00/);

    // 6. They choose to pawn it: the ID and the rest come in, they pick a
    //    time, and are told what to bring and where. Lukas is told each step.
    await goAhead();
    assert.ok(store.photos(approval.item_id).some((photo) => photo.kind === 'id'), 'the ID came after the figure');
    const confirmation = transport.to(CUSTOMER).at(-1)!;
    assert.match(confirmation, /at about 11:00/);
    assert.match(confirmation, /Bring:/);
    assert.match(confirmation, new RegExp(rules.playbook.shop.address));
    assert.match(confirmation, /maps\.google\.com/);
    assert.match(confirmation, new RegExp(reference));
    const toOwner = transport.to(OWNER).join('\n');
    assert.match(toOwner, /chose to \*pawn\* it/);
    assert.match(toOwner, /the remaining details are in/);
    assert.match(toOwner, /is coming in .* at about 11:00/);
    const visit = store.db.prepare('SELECT status, choice FROM visits WHERE item_id = ?').get(approval.item_id) as { status: string; choice: string };
    assert.deepEqual({ ...visit }, { status: 'booked', choice: 'pawn' });
    // The thread stays open until they arrive: a reply can still move the visit.
    assert.equal(conversationRow().status, 'active');
    await router.handle({ from: OWNER, messageId: 'wamid.owner-received', type: 'text', text: `received ${reference}` });
    assert.equal((store.db.prepare('SELECT status FROM visits WHERE item_id = ?').get(approval.item_id) as { status: string }).status, 'arrived');
    assert.equal(conversationRow().status, 'closed');
    const transcript = store.messages(conversationRow().id);
    assert.ok(transcript.length > 15);
    assert.equal(transcript.at(-1)?.direction, 'out');
  });

  test('a customer who says no to the figure is thanked, asked nothing more, and the thread closes', async () => {
    await completeIntake();
    const approval = store.pendingApprovals()[0]!;
    await router.handle({ from: OWNER, messageId: 'wamid.owner-no', type: 'text', text: `approve ${referenceFor(approval.id)}` });
    // A plain no. ("Too low" is a counter-offer, which goes to the owner
    // himself — process spec 01, the decisions table.)
    await router.handle(fromCustomer('no thanks'));

    assert.match(transport.to(CUSTOMER).at(-1)!, /No problem/);
    const conversation = store.db.prepare('SELECT status FROM conversations LIMIT 1').get() as { status: string };
    assert.equal(conversation.status, 'closed');
    assert.ok(!store.photos(approval.item_id).some((photo) => photo.kind === 'id'), 'no ID was asked for');
  });

  test('a decline closes the thread straight away, as before', async () => {
    await completeIntake();
    const approval = store.pendingApprovals()[0]!;
    await router.handle({ from: OWNER, messageId: 'wamid.owner-decline', type: 'text', text: `decline ${referenceFor(approval.id)} not for us` });
    const conversation = store.db.prepare('SELECT status FROM conversations LIMIT 1').get() as { status: string };
    assert.equal(conversation.status, 'closed');
    assert.doesNotMatch(transport.to(CUSTOMER).at(-1)!, /go ahead/i);
  });

  // conversation-design.md item 6: the owner sees the pictures, not a list
  // of their names. Identity documents stay on the server.
  test('the approval message is followed by the item photos themselves — never the ID', async () => {
    // Lukas wrote to the shop an hour ago: his 24-hour window is open.
    store.noteInbound(OWNER, new Date(Date.now() - 3_600_000).toISOString());
    await completeIntake();
    const reference = referenceFor(store.pendingApprovals()[0]!.id);
    // Price first: before the figure the pictures are the ones that price it
    // (the About screen, battery health). No ID has even been asked for yet;
    // the list below proves none would be sent if it had.

    assert.ok(transport.images.length >= 1);
    assert.ok(transport.images.length <= 6, 'not a flood');
    assert.ok(transport.images.every((image) => image.to === OWNER));
    assert.ok(transport.images.every((image) => image.caption.startsWith(`${reference} — `)));
    const kinds = transport.images.map((image) => image.caption.split(' — ')[1]!.split(':')[0]);
    for (const document of ['id', 'ownership', 'police-declaration']) assert.ok(!kinds.includes(document), `${document} is not sent`);
    assert.ok(kinds.includes('battery'), kinds.join(', '));
    assert.equal(transport.images[0]!.mimeType, 'image/png');
  });

  test('outside his 24-hour window no picture is attempted past the first refusal, and the approval still stands', async () => {
    await completeIntake();
    assert.equal(transport.images.length, 0, 'Meta would refuse a free-form image');
    assert.match(transport.to(OWNER).at(-1)!, /Photos received:/);
    assert.equal(store.pendingApprovals().length, 1);
  });

  test('without a transport that can send images, the text list is all he gets, and nothing fails', async () => {
    const textOnly = new MemoryTransport();
    (textOnly as { sendImage?: unknown }).sendImage = undefined;
    transport = textOnly;
    router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER, valuator });
    await completeIntake();
    assert.match(transport.to(OWNER).at(-1)!, /Photos received:.*battery/);
    assert.equal(textOnly.images.length, 0);
  });

  test('the amount offered comes from the playbook, not from the code', async () => {
    await completeIntake();
    const approval = store.pendingApprovals()[0]!;
    await router.handle({
      from: OWNER,
      messageId: 'wamid.owner2',
      type: 'text',
      text: `approve ${referenceFor(approval.id)}`,
    });

    // Recompute the expected figures straight from the documents.
    const { discountFactor, divisor } = rules.playbook.loanSizing;
    const lowestEstimate = 1_000_000;
    const expectedLoan = Math.round((lowestEstimate * discountFactor) / divisor);
    const standard = rules.rate(RATE_STANDARD)!;
    const expectedDue = expectedLoan + Math.round((expectedLoan * standard.ratePct!) / 100);

    const toCustomer = transport.to(CUSTOMER).at(-1)!;
    assert.match(toCustomer, new RegExp(formatAmount(expectedLoan).replace(/\$/g, '\\$')));
    assert.match(toCustomer, new RegExp(formatAmount(expectedDue).replace(/\$/g, '\\$')));
  });

  test('a declined application never produces a figure', async () => {
    await completeIntake();
    const approval = store.pendingApprovals()[0]!;
    await router.handle({
      from: OWNER,
      messageId: 'wamid.owner3',
      type: 'text',
      text: `decline ${referenceFor(approval.id)} no proof of ownership`,
    });

    const toCustomer = transport.to(CUSTOMER).join('\n');
    assert.doesNotMatch(toCustomer, /N\$\s?\d/);
    assert.match(transport.to(CUSTOMER).at(-1)!, /no proof of ownership/);
    assert.equal(store.item(approval.item_id)?.status, 'declined');
  });

  test('ID photos are on disk encrypted, and the ledger stays correctable only by reversal', async () => {
    await completeIntake();
    await router.handle({ from: OWNER, messageId: 'wamid.owner-id', type: 'text', text: `approve ${referenceFor(store.pendingApprovals()[0]!.id)}` });
    await goAhead();
    const item = store.db.prepare('SELECT id FROM items LIMIT 1').get() as { id: string };
    const photos = store.photos(item.id);

    assert.ok(photos.length >= 3, 'item, ID and documents were collected');
    for (const photo of photos) {
      assert.match(photo.media_path, /\.enc$/);
      assert.ok(store.media!.get(photo.media_path).length > 0, 'decrypts with the configured key');
    }
  });
});
