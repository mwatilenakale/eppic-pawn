/**
 * One-tap approval (process review T7): Approve · Change figure · Decline
 * buttons under the approval message. A press is the typed command and
 * nothing more; typed commands are unchanged.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { AgentRouter, type Valuator } from '../src/router.ts';
import { CloudApiTransport, MemoryTransport, REPLY_BUTTON_TITLE_LIMIT } from '../src/whatsapp/transport.ts';
import { parseWebhookPayload } from '../src/whatsapp/webhook.ts';
import { askAmount, askReason, referenceOfAsk } from '../src/approval/buttons.ts';
import { referenceFor } from '../src/approval/index.ts';
import { approvalButtons, parseApprovalButton, readsAsReason, isBareAmount } from '../src/approval/buttons.ts';

const rules = loadRules();
const CUSTOMER = '+264811234567';
const OWNER = '+264811110000';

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
let now: number;

function build(): void {
  router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER, valuator, clock: () => new Date(now) });
}

beforeEach(() => {
  now = Date.now();
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-buttons-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  });
  transport = new MemoryTransport();
  build();
});

afterEach(() => store.close());

let counter = 0;
const fromCustomer = (text?: string) => ({
  from: CUSTOMER,
  messageId: `wamid.b${(counter += 1)}`,
  type: text ? ('text' as const) : ('image' as const),
  text,
  mediaId: text ? undefined : `media.${counter}`,
});
const press = (id: string, title = 'Approve') =>
  router.handle({ from: OWNER, messageId: `wamid.p${(counter += 1)}`, type: 'text', text: title, buttonId: id });
const ownerSays = (text: string) =>
  router.handle({ from: OWNER, messageId: `wamid.o${(counter += 1)}`, type: 'text', text });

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

/** Lukas wrote an hour ago: his 24-hour window is open. */
async function pendingWithWindowOpen(): Promise<{ id: string; reference: string }> {
  store.noteInbound(OWNER, new Date(now - 3_600_000).toISOString());
  await completeIntake();
  const approval = store.pendingApprovals()[0]!;
  return { id: approval.id, reference: referenceFor(approval.id) };
}

describe('one-tap approval buttons', () => {
  test('inside his window, three buttons follow the approval message and the photos', async () => {
    const { reference } = await pendingWithWindowOpen();
    assert.equal(transport.buttons.length, 1);
    const [message] = transport.buttons;
    assert.equal(message!.to, OWNER);
    assert.deepEqual(message!.buttons.map((b) => b.id), [`approve:${reference}`, `change:${reference}`, `decline:${reference}`]);
    assert.deepEqual(message!.buttons.map((b) => b.title), ['Approve', 'Change figure', 'Decline']);
    assert.ok(message!.buttons.every((b) => b.title.length <= REPLY_BUTTON_TITLE_LIMIT));
    assert.match(message!.body, /N\$3,750\.00/);
    // The typed commands are still in the message itself.
    assert.ok(transport.to(OWNER).some((body) => body.includes(`APPROVE ${reference}`)));
    // The customer heard no figure and no buttons.
    assert.doesNotMatch(transport.to(CUSTOMER).join('\n'), /N\$\s?\d/);
  });

  test('outside his window no buttons are sent, and the application still waits', async () => {
    await completeIntake();
    assert.equal(transport.buttons.length, 0);
    assert.equal(store.pendingApprovals().length, 1);
  });

  test('Approve is exactly APPROVE <ref>: same figure, same audit, customer told', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`approve:${reference}`);
    const decided = store.approval(id)!;
    assert.equal(decided.status, 'approved');
    assert.equal(decided.approved_loan_cents, 375_000);
    assert.equal(decided.decided_by, store.owner()!.id);
    assert.deepEqual(store.auditTrail('approval', id).map((row) => row.action), ['approval.requested', 'approval.approved']);
    assert.match(transport.to(CUSTOMER).at(-1)!, /N\$3,750\.00/);
  });

  test('Change figure asks the amount; the amount approves at that figure', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`change:${reference}`, 'Change figure');
    assert.equal(store.approval(id)!.status, 'pending', 'pressing decides nothing');
    assert.match(transport.to(OWNER).at(-1)!, /what figure/i);
    await ownerSays('N$2,800');
    const decided = store.approval(id)!;
    assert.equal(decided.status, 'approved');
    assert.equal(decided.approved_loan_cents, 280_000);
    assert.match(transport.to(CUSTOMER).at(-1)!, /N\$2,800\.00/);
  });

  test('after Change figure, anything but an amount decides nothing', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`change:${reference}`, 'Change figure');
    await ownerSays('let me think about it');
    assert.equal(store.approval(id)!.status, 'pending');
  });

  test('Decline asks the reason; the reason declines and reaches the customer', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`decline:${reference}`, 'Decline');
    assert.equal(store.approval(id)!.status, 'pending', 'pressing decides nothing');
    assert.match(transport.to(OWNER).at(-1)!, /reason/i);
    await ownerSays('Screen is too badly damaged');
    assert.equal(store.approval(id)!.status, 'declined');
    assert.match(transport.to(CUSTOMER).at(-1)!, /Screen is too badly damaged/);
  });

  test('CANCEL after Decline leaves it pending', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`decline:${reference}`, 'Decline');
    await ownerSays('cancel');
    assert.equal(store.approval(id)!.status, 'pending');
    assert.match(transport.to(OWNER).at(-1)!, /still waiting/);
  });

  test('a change of mind after Decline is never taken as the reason', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`decline:${reference}`, 'Decline');
    await ownerSays('wait, I meant to approve it');
    assert.notEqual(store.approval(id)!.status, 'declined');
  });

  test('the question expires: half an hour later an amount is not an approval', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`change:${reference}`, 'Change figure');
    now += 31 * 60 * 1000;
    await ownerSays('2800');
    assert.equal(store.approval(id)!.status, 'pending');
  });

  test('a press on an application already decided changes nothing', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await press(`approve:${reference}`);
    await press(`decline:${reference}`, 'Decline');
    assert.equal(store.approval(id)!.status, 'approved');
    assert.match(transport.to(OWNER).at(-1)!, /no longer waiting/);
  });

  test('an unknown button id is not read as its title', async () => {
    const { id } = await pendingWithWindowOpen();
    await press('approve:ZZZZ1', 'Approve');
    await press('something-else', 'Approve');
    assert.equal(store.approval(id)!.status, 'pending');
  });

  test("a customer's button press approves nothing", async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await router.handle({ from: CUSTOMER, messageId: 'wamid.cust-press', type: 'text', text: 'Approve', buttonId: `approve:${reference}` });
    assert.equal(store.approval(id)!.status, 'pending');
  });

  test('typed commands still work with the buttons outstanding', async () => {
    const { id, reference } = await pendingWithWindowOpen();
    await ownerSays(`APPROVE ${reference} 3000`);
    assert.equal(store.approval(id)!.approved_loan_cents, 300_000);
  });
});

describe('button helpers', () => {
  test('no suggested figure: no Approve button, Set figure instead', () => {
    const { buttons } = approvalButtons('ABCD', null);
    assert.deepEqual(buttons.map((b) => b.title), ['Set figure', 'Decline']);
  });

  test('parses only well-formed ids', () => {
    assert.deepEqual(parseApprovalButton('approve:AB2D'), { action: 'approve', reference: 'AB2D' });
    assert.equal(parseApprovalButton('approve:2ABC'), null);
    assert.equal(parseApprovalButton('approve:ABIO'), null);
    assert.equal(parseApprovalButton('release:ABCD'), null);
  });

  test('reasons and amounts', () => {
    assert.ok(isBareAmount('2800') && isBareAmount('N$ 2,800.00'));
    assert.ok(!isBareAmount('2800 please'));
    assert.ok(readsAsReason('Battery health too low'));
    assert.ok(!readsAsReason('ok approve it'));
    assert.ok(!readsAsReason('APPROVE ABCD'));
  });
});

describe('webhook and transport', () => {
  test('a button reply becomes a text event carrying the button id', () => {
    const [event] = parseWebhookPayload({ entry: [{ changes: [{ value: { messages: [{
      from: '264811110000', id: 'wamid.btn', timestamp: '1765360000', type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id: 'approve:ABCD', title: 'Approve' } },
    }] } }] }] });
    assert.equal(event!.type, 'text');
    assert.equal(event!.text, 'Approve');
    assert.equal(event!.buttonId, 'approve:ABCD');
    assert.equal(event!.from, OWNER);
  });

  test('sends an interactive button message the way Meta expects, once', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const cloud = new CloudApiTransport({
      token: 't', phoneNumberId: 'phone-1', retryDelayMs: 1,
      fetch: async (url, init) => { calls.push({ url: String(url), init: init! }); return Response.json({ messages: [{ id: 'wamid.btn' }] }); },
    });
    const id = await cloud.sendButtons({ to: OWNER, body: 'ABCD — approve?', buttons: [{ id: 'approve:ABCD', title: 'Approve' }] });
    assert.equal(id, 'wamid.btn');
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0]!.init.body as string), {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: OWNER, type: 'interactive',
      interactive: { type: 'button', body: { text: 'ABCD — approve?' }, action: { buttons: [{ type: 'reply', reply: { id: 'approve:ABCD', title: 'Approve' } }] } },
    });
  });
});

describe('the reference is read back from a question to Lukas', () => {
  test('in the new wording, and in the old one still stored from before 23 December', () => {
    assert.equal(referenceOfAsk(askAmount('ABCD')), 'ABCD');
    assert.equal(referenceOfAsk(askReason('ABCD')), 'ABCD');
    assert.equal(referenceOfAsk('ABCD — what figure should we offer? Reply with the amount only, e.g. 2800.'), 'ABCD');
    assert.equal(referenceOfAsk('Which one? Nothing was changed.'), null);
  });
});
