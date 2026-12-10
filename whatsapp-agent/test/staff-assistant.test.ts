/**
 * Lukas and staff talking to the shop in their own words — and customers
 * looked after while a person has their conversation.
 *
 * Written from Lukas's own test on 10 December 2026: a customer was handed
 * over, he replied "OK, you can reply to the customer", and was told
 * "Nothing is waiting for a decision right now". The customer, meanwhile,
 * had answered "50k" twice and been asked the same question again.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { AgentRouter } from '../src/router.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { ConversationBrain } from '../src/brain/index.ts';
import { referenceFor } from '../src/reference.ts';
import { isNaturalSentence } from '../src/staff/natural.ts';
import { parseOwnerReply } from '../src/approval/index.ts';
import { parseRequestedAmount } from '../src/money.ts';

const rules = loadRules();
const OWNER = '+264811110000';
const STAFF = '+264811112222';
const NDAPEWA = '+264811000001';
const MARIA = '+264811000002';

let store: Store;
let transport: MemoryTransport;
let router: AgentRouter;
let counter = 0;
let clockNow = Date.parse('2026-12-10T08:00:00Z');

/** Stands in for OpenAI: answers by which question is being asked. */
class FakeOpenAi {
  staff: Record<string, unknown>[] = [];
  held: Record<string, unknown>[] = [];
  prompts: string[] = [];
  fetch = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body)) as { response_format: { json_schema: { name: string } }; messages: { content: unknown }[] };
    this.prompts.push(JSON.stringify(body.messages));
    const name = body.response_format.json_schema.name;
    let content: Record<string, unknown>;
    if (name === 'eppic_staff_turn') {
      content = { action: 'answer', case_ref: null, message_to_customer: null, verbatim: false, decision_command: null, book_command: null, reply_to_staff: null, reasoning: 'test', ...this.staff.shift() };
    } else if (name === 'eppic_held_turn') {
      content = { reply: null, summary_for_staff: '', photo: null, reasoning: 'test', ...this.held.shift() };
    } else {
      // Customer intake turns: no reading, the scripted agent carries on.
      return new Response('unavailable', { status: 500 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 500, completion_tokens: 80 } }), { status: 200 });
  };
}
let openai: FakeOpenAi | null = null;

function build(withAi = false): void {
  openai = withAi ? new FakeOpenAi() : null;
  const brain = openai
    ? new ConversationBrain({ apiKey: 'sk-test', rules, store, ownerName: 'Lukas Nakale', fetch: openai.fetch, model: 'gpt-5-mini' })
    : null;
  router = new AgentRouter({
    store, rules, transport, ownerPhone: OWNER, ownerName: 'Lukas Nakale', brain,
    clock: () => new Date(clockNow),
    valuator: { async estimate() { return [{ source: 'Marketplace', amountCents: 900_000 }]; } },
  });
}

beforeEach(() => {
  clockNow = Date.parse('2026-12-10T08:00:00Z');
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-assistant-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
    clock: () => new Date(clockNow++),
  });
  transport = new MemoryTransport();
  build();
});
afterEach(() => store.close());

const say = (phone: string, text: string) =>
  router.handle({ from: phone, messageId: `wamid.${++counter}`, type: 'text', text, timestamp: String(Math.floor(clockNow / 1000)) });
const lastTo = (phone: string) => transport.to(phone).at(-1) ?? '';
const held = (phone: string) => Boolean(store.activeConversation(store.customerByPhone(phone)!.id)!.held_reason);

/** A customer part-way through, then asking to negotiate — handed to a person. */
async function handedOver(phone: string, name: string): Promise<void> {
  await say(phone, 'hi');
  await say(phone, name);
  await say(phone, 'Samsung Galaxy S24');
  await say(phone, 'can you do 6000?');
  assert.ok(held(phone), 'set-up: handed over');
}

describe("Lukas's own test", () => {
  test('"OK, you can reply to the customer" hands the conversation back', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await say(OWNER, 'OK, you can reply to the customer.');

    assert.doesNotMatch(lastTo(OWNER), /Nothing is waiting/);
    assert.match(lastTo(OWNER), /back with Ndapewa/);
    assert.equal(held(NDAPEWA), false);
    // And the customer hears from the shop straight away, with the next thing it needed.
    assert.match(lastTo(NDAPEWA), /Thanks for waiting, Ndapewa — I can carry on/);
    assert.match(lastTo(NDAPEWA), /exactly what you have|make|model/i);
  });

  test('the same words never approve an application that happens to be pending', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    const customer = store.upsertCustomer(MARIA, 'Maria Amukoto');
    const item = store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'iPhone 14' });
    const pending = store.createApproval({ itemId: item.id, suggestedLoanCents: 300_000 });

    await say(OWNER, 'OK, you can reply to the customer.');
    assert.equal(store.approval(pending.id)!.status, 'pending');
    assert.equal(store.item(item.id)!.status !== 'approved', true);
  });

  test('a bare "ok" after a handover is an acknowledgement, after an approval request it is a yes', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    const customer = store.upsertCustomer(MARIA, 'Maria Amukoto');
    const item = store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'iPhone 14' });
    const pending = store.createApproval({ itemId: item.id, suggestedLoanCents: 300_000 });

    await say(OWNER, 'ok'); // the last thing he was sent was the handover
    assert.equal(store.approval(pending.id)!.status, 'pending');

    // Exactly as before when "ok" answers the request itself.
    store.recordStaffMessage({ userId: store.userByPhone(OWNER)!.id, direction: 'out', body: '*New pawn application*', kind: 'approval' });
    await say(OWNER, 'ok');
    assert.equal(store.approval(pending.id)!.status, 'approved');
  });

  test('"50k" is N$50,000 — recorded once, never asked again', () => {
    assert.equal(parseRequestedAmount('50k'), 5_000_000);
    assert.equal(parseRequestedAmount('N$50k'), 5_000_000);
    assert.equal(parseRequestedAmount('R50 000'), 5_000_000);
    assert.equal(parseRequestedAmount('about 50 thousand'), 5_000_000);
    assert.equal(parseRequestedAmount('1.5k'), 150_000);
    assert.equal(parseRequestedAmount('40 or 50k'), null, 'two figures are not picked between');
    assert.equal(parseRequestedAmount('not sure'), null);
  });

  test('"50k" at the last question submits the application', async () => {
    await say(NDAPEWA, 'hi');
    await say(NDAPEWA, 'Ndapewa Shikongo');
    await say(NDAPEWA, 'iPhone 15, 128GB, box included, battery health 95%');
    for (let turn = 0; turn < 45; turn += 1) {
      const last = lastTo(NDAPEWA);
      if (/how much are you hoping/i.test(last)) break;
      if (/photo/i.test(last)) await router.handle({ from: NDAPEWA, messageId: `p${++counter}`, type: 'image', mediaId: `m${counter}` });
      else await say(NDAPEWA, 'yes');
    }
    assert.match(lastTo(NDAPEWA), /how much are you hoping/i);
    await say(NDAPEWA, '50k');
    assert.match(lastTo(NDAPEWA), /sent your application/i);
    assert.match(lastTo(OWNER), /hoping for:\* N\$50,000\.00/);
  });
});

describe('the words that used to be read as commands', () => {
  test('sentences are told apart from commands', () => {
    for (const sentence of ['OK, you can reply to the customer', 'Take over the conversation again', 'Got it', 'Hold on, checking', 'Who is waiting?', 'yes please carry on', 'keep him waiting']) {
      assert.equal(isNaturalSentence(sentence), true, sentence);
    }
    for (const command of ['APPROVE WRHU 3000', 'approve 3000', 'SAY 0811234567 hello?', 'EXTEND THEN', 'RELEASE', 'BACK +264811000001', 'decline WRHU no proof', 'PAID K3P9 500']) {
      assert.equal(isNaturalSentence(command), false, command);
    }
    assert.equal(parseOwnerReply('OK, you can reply to the customer').action, 'help');
    assert.equal(parseOwnerReply('approve it at 3000').action, 'help', 'a figure in a sentence is never the suggested figure');
  });

  test('"take over the conversation again" does not accept a pending item category', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    const customer = store.upsertCustomer(MARIA, 'Maria Amukoto');
    const conversation = store.openConversation(customer.id, { step: 'asking-lukas' });
    const request = store.askAboutCategory({ customerId: customer.id, conversationId: conversation.id, description: 'a drone' });

    await say(OWNER, 'Take over the conversation again');
    assert.equal(store.pendingCategoryRequests().some((entry) => entry.id === request.id), true, 'still undecided');
  });

  test('"got it" does not mark an item as in the shop', async () => {
    const customer = store.upsertCustomer(MARIA, 'Maria Amukoto');
    const item = store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'iPhone 14', status: 'approved' });
    await say(OWNER, 'Got it');
    assert.equal(store.item(item.id)!.status, 'approved');
  });

  test('the commands still work exactly as before', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await say(OWNER, `BACK ${NDAPEWA}`);
    assert.equal(held(NDAPEWA), false);
    assert.match(lastTo(NDAPEWA), /Thanks for waiting/, 'BACK now carries on instead of going quiet');
  });
});

describe('which customer', () => {
  test('two waiting and nothing to tell them apart: it asks rather than guesses', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await handedOver(MARIA, 'Maria Amukoto');
    await say(OWNER, 'Show me all pending handovers'); // the last message is now not about either
    await say(OWNER, 'you can continue');

    assert.match(lastTo(OWNER), /Which customer do you mean\?/);
    assert.match(lastTo(OWNER), /Ndapewa/);
    assert.match(lastTo(OWNER), /Maria/);
    assert.equal(held(NDAPEWA), true);
    assert.equal(held(MARIA), true);

    await say(OWNER, 'carry on with Maria');
    assert.equal(held(MARIA), false);
    assert.equal(held(NDAPEWA), true, 'only the one he named');
  });

  test('a reply straight after being told about one customer means that customer', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await handedOver(MARIA, 'Maria Amukoto'); // the latest message to him is about Maria
    await say(OWNER, 'You can reply to her now');
    assert.equal(held(MARIA), false);
    assert.equal(held(NDAPEWA), true);
  });

  test('it remembers across a restart', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    build(); // a new process on the same database
    await say(OWNER, 'OK, you can reply to the customer.');
    assert.equal(held(NDAPEWA), false);
  });
});

describe('asking about cases', () => {
  test('pending handovers, and what is happening with one', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await say(OWNER, 'Show me all pending handovers');
    assert.match(lastTo(OWNER), /Waiting on a person — 1/);
    assert.match(lastTo(OWNER), /Ndapewa/);

    await say(OWNER, 'What is happening with this customer?');
    assert.match(lastTo(OWNER), /\*Ndapewa Shikongo\*/);
    assert.match(lastTo(OWNER), /Negotiating a figure/);
    assert.match(lastTo(OWNER), /can you do 6000/);
  });

  test('staff can hand a customer back too, but never decide', async () => {
    store.ensureUser({ name: 'Petrus Haufiku', phone: STAFF, role: 'inspector' });
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await say(STAFF, 'carry on with Ndapewa please');
    assert.equal(held(NDAPEWA), false);
    assert.match(lastTo(STAFF), /back with Ndapewa/);
  });
});

describe('while a person has the conversation', () => {
  test('a customer is acknowledged once, and everything is passed on', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    const before = transport.to(NDAPEWA).length;
    await say(NDAPEWA, 'I need 50k');
    await say(NDAPEWA, 'hello?');
    assert.equal(transport.to(NDAPEWA).length - before, 1);
    assert.match(transport.to(OWNER).join('\n'), /I need 50k/);
    assert.match(transport.to(OWNER).join('\n'), /hello\?/);
  });

  test('while a person is talking to them, the agent only passes things on', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await say(OWNER, `SAY ${NDAPEWA} Hi Ndapewa, Lukas here — let me check for you`);
    const before = transport.to(NDAPEWA).length;
    await say(NDAPEWA, 'ok thank you, I will wait');
    await say(NDAPEWA, 'it also has the box');
    assert.equal(transport.to(NDAPEWA).length, before, 'no second voice');
    assert.match(lastTo(OWNER), /it also has the box/);

    clockNow += 31 * 60 * 1000; // half an hour of nothing from him
    await say(NDAPEWA, 'are you still there?');
    assert.equal(transport.to(NDAPEWA).length, before + 1, 'then it acknowledges again');
  });

  test('a new trigger is passed on, not announced again', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    const owner = transport.to(OWNER).length;
    await say(NDAPEWA, 'let me talk to a real person');
    assert.equal(transport.to(OWNER).slice(owner).filter((message) => /Someone needs you/.test(message)).length, 0);
    assert.doesNotMatch(lastTo(NDAPEWA), /I've asked a member of our team to pick this up/);
  });
});

describe('with the AI', () => {
  beforeEach(() => build(true));

  test('"ask the customer for more information" drafts a question and sends it', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    openai!.staff.push({ action: 'ask_customer', case_ref: 'C1', message_to_customer: 'Could you tell me the storage size and whether the screen has any cracks?' });
    await say(OWNER, 'Ask the customer for more information about the phone');

    assert.match(lastTo(NDAPEWA), /storage size/);
    assert.match(lastTo(OWNER), /Sent to Ndapewa/);
    assert.equal(held(NDAPEWA), true, 'he is now talking to them, so the agent stays back');
  });

  test('a drafted message with a figure in it is not sent', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    const before = transport.to(NDAPEWA).length;
    openai!.staff.push({ action: 'ask_customer', case_ref: 'C1', message_to_customer: 'We can offer you N$4,000 for it.', verbatim: false });
    await say(OWNER, 'ask her if 4000 works');
    assert.equal(transport.to(NDAPEWA).length, before);
    assert.match(lastTo(OWNER), /rather not write that myself/);
  });

  test('a decision is offered back as the exact command, never carried out', async () => {
    const customer = store.upsertCustomer(MARIA, 'Maria Amukoto');
    const conversation = store.openConversation(customer.id, { step: 'submitted' });
    const item = store.createItem({ customerId: customer.id, conversationId: conversation.id, categorySlug: 'phones', description: 'iPhone 14' });
    const pending = store.createApproval({ itemId: item.id, conversationId: conversation.id, suggestedLoanCents: 300_000 });
    const ref = referenceFor(pending.id);
    openai!.staff.push({ action: 'decision', decision_command: `APPROVE ${ref} 3000` });

    await say(OWNER, 'give Maria three thousand, she is a good customer');
    assert.equal(store.approval(pending.id)!.status, 'pending');
    assert.match(lastTo(OWNER), new RegExp(`\\*APPROVE ${ref} 3000\\*`));
  });

  test('the AI picking a customer is not trusted when the message does not say which', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    await handedOver(MARIA, 'Maria Amukoto');
    await say(OWNER, 'BOOK'); // the last message to him is not about either
    openai!.staff.push({ action: 'resume', case_ref: 'C1' });
    await say(OWNER, 'go ahead and continue');
    assert.match(lastTo(OWNER), /Which customer do you mean\?/);
    assert.equal(held(NDAPEWA), true);
    assert.equal(held(MARIA), true);
  });

  test('the assistant is shown the cases, the pending decisions and the recent exchange — never a phone number', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    openai!.staff.push({ action: 'resume', case_ref: 'C1' });
    await say(OWNER, 'OK, you can reply to the customer.');
    const prompt = openai!.prompts.at(-1)!;
    assert.match(prompt, /Ndapewa/);
    assert.match(prompt, /Negotiating a figure/);
    assert.match(prompt, /Someone needs you/, 'it sees what it last told him');
    assert.doesNotMatch(prompt, /811000001/, 'no phone numbers');
    assert.equal(held(NDAPEWA), false);
  });

  test('a held customer gets a natural answer, and the AI never names the manager', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    openai!.held.push({ reply: 'Yes — we also take laptops, TVs and consoles. Our team member will come back to you about the phone.', summary_for_staff: 'Asked whether we take laptops' });
    await say(NDAPEWA, 'do you also take laptops?');
    assert.match(lastTo(NDAPEWA), /we also take laptops/);
    assert.match(lastTo(OWNER), /Asked whether we take laptops/);

    const before = transport.to(NDAPEWA).length;
    openai!.held.push({ reply: 'The manager will decide the price soon.' });
    await say(NDAPEWA, 'when will I know?');
    assert.equal(transport.to(NDAPEWA).length, before, 'refused by the guard, not sent');
  });

  test('a photo sent while held is read, kept and passed on', async () => {
    await handedOver(NDAPEWA, 'Ndapewa Shikongo');
    openai!.held.push({ reply: "Thanks for the photo — I've passed it to our team member.", photo: { kind: 'damage', shows: 'Crack across the bottom-left of the screen' } });
    await router.handle({ from: NDAPEWA, messageId: `p${++counter}`, type: 'image', mediaId: 'held-photo' });
    assert.match(lastTo(OWNER), /Crack across the bottom-left/);
    assert.match(lastTo(NDAPEWA), /passed it to our team member/);
  });
});
