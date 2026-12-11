/**
 * The conversation AI, end to end through the router, with OpenAI replaced by
 * a scripted stand-in so every turn is predictable.
 *
 * What is protected here is not the model's judgement — that cannot be unit
 * tested — but everything around it: that what it reads is applied to the
 * right questions, that the same car stays the same car, that photos are
 * filed as what they show, that voice notes are heard, that a reply breaking a
 * rule never reaches a customer, and that when the AI is unavailable the shop
 * carries on exactly as before.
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
import { guardReply, redactForAi } from '../src/brain/guard.ts';
import { Budget } from '../src/ai/budget.ts';
import { IntakeAgent, type IntakeState } from '../src/intake/agent.ts';
import { parseWebhookPayload } from '../src/whatsapp/webhook.ts';
import { VOICE_FALLBACK } from '../src/whatsapp/media.ts';
import type { RawTurn } from '../src/brain/prompt.ts';

const rules = loadRules();
const CUSTOMER = '+264811234567';
const OWNER = '+264811110000';

interface Call { url: string; body: string; json: Record<string, unknown> | null }

/** OpenAI, played by the test: each chat call takes the next scripted turn. */
class FakeOpenAi {
  readonly calls: Call[] = [];
  readonly turns: (Partial<RawTurn> | Error)[] = [];
  transcript = 'I have a Toyota Hilux 2016, it is paid off';

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '[form]';
    this.calls.push({ url, body, json: typeof init?.body === 'string' ? JSON.parse(init.body) : null });

    if (url.endsWith('/audio/transcriptions')) {
      return new Response(JSON.stringify({ text: this.transcript, usage: { input_tokens: 50, output_tokens: 12 } }), { status: 200 });
    }
    const next = this.turns.shift();
    if (!next) throw new Error('no scripted turn left');
    if (next instanceof Error) return new Response(next.message, { status: 500 });
    const turn: RawTurn = {
      intent: 'item_info', customer_name: null, category: null, variant: null, item_description: null, answers: [],
      declined_photo_kinds: [], photo: null, requested_amount_nad: null, reply: '', reply_asks: '', reasoning: 'test',
      ...next,
    };
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(turn) } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100 },
    }), { status: 200 });
  };

  /** The prompt text of the most recent chat call. */
  lastPrompt(): string {
    const chat = this.calls.filter((call) => call.url.endsWith('/chat/completions')).at(-1)!;
    const messages = chat.json!['messages'] as { content: unknown }[];
    return JSON.stringify(messages);
  }

  chatCalls(): Call[] {
    return this.calls.filter((call) => call.url.endsWith('/chat/completions'));
  }
}

let store: Store;
let transport: MemoryTransport;
let openai: FakeOpenAi;
let router: AgentRouter;
let counter = 0;

function build(options: { budget?: Budget | null } = {}): void {
  const brain = new ConversationBrain({
    apiKey: 'sk-test', rules, store, budget: options.budget ?? null, ownerName: 'Lukas Nakale', fetch: openai.fetch, model: 'gpt-5-mini',
  });
  router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER, brain });
}

beforeEach(() => {
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-brain-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  });
  transport = new MemoryTransport();
  openai = new FakeOpenAi();
  build();
});

afterEach(() => store.close());

const say = (text: string) => router.handle({ from: CUSTOMER, messageId: `wamid.${(counter += 1)}`, type: 'text', text });
const photo = (caption?: string) =>
  router.handle({ from: CUSTOMER, messageId: `wamid.${(counter += 1)}`, type: 'image', mediaId: `media.${counter}`, text: caption });
const voice = () => {
  const id = `voice.${(counter += 1)}`;
  transport.media.set(id, { content: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(400, 1)]), mimeType: 'audio/ogg; codecs=opus', extension: 'ogg' });
  return router.handle({ from: CUSTOMER, messageId: `wamid.${counter}`, type: 'audio', mediaId: id });
};

const lastToCustomer = () => transport.to(CUSTOMER).at(-1) ?? '';
const state = (): IntakeState => {
  const customer = store.customerByPhone(CUSTOMER)!;
  return JSON.parse(store.activeConversation(customer.id)!.state) as IntakeState;
};
const turns = () => store.db.prepare('SELECT * FROM ai_turns ORDER BY rowid').all() as Record<string, string | number>[];

/** The opening of the car conversation every scenario below starts from. */
async function hiluxOpening(): Promise<void> {
  openai.turns.push({
    intent: 'item_info', customer_name: 'Johannes', category: 'cars',
    item_description: 'Toyota Hilux 2016 2.4 GD-6 double cab',
    // Price first: the mileage moves the price; the picture of the bakkie
    // itself waits until they have accepted a figure.
    reply: "Hi Johannes, welcome to Eppic! A 2016 Hilux double cab — nice. Could you send me a photo of the dashboard showing the mileage?",
    reply_asks: 'photo-odometer',
  });
  await say("Hi, I'm Johannes. I want to pawn my Toyota Hilux 2016 2.4 GD-6 double cab");
}

describe('the conversation is understood, not pattern-matched', () => {
  test('a name and a car in the opening message are both taken, and the AI answers', async () => {
    await hiluxOpening();

    assert.equal(store.customerByPhone(CUSTOMER)!.name, 'Johannes');
    assert.equal(state().answers['item-description']?.response, 'Toyota Hilux 2016 2.4 GD-6 double cab');
    assert.equal(state().categorySlug, 'cars');
    assert.equal(lastToCustomer(), "Hi Johannes, welcome to Eppic! A 2016 Hilux double cab — nice. Could you send me a photo of the dashboard showing the mileage?");
    assert.equal(turns()[0]!['reply_source'], 'ai');
  });

  test('later messages about the same car add to the same car', async () => {
    await hiluxOpening();
    const itemId = state().itemId!;

    openai.turns.push({
      intent: 'item_info', category: 'cars', item_description: 'Toyota Hilux 2016 2.4 GD-6 double cab, 182,000 km, small dent on the tailgate',
      reply: "182,000 km and a small dent on the tailgate — noted. When you're ready, send that photo of the dashboard.", reply_asks: 'photo-odometer',
    });
    await say('it has 182 000 km. small dent on the tailgate');

    assert.equal(state().itemId, itemId, 'still the same item');
    assert.match(store.item(itemId)!.description, /182,000 km.*dent/);
    assert.doesNotMatch(lastToCustomer(), /bring it with you/i, 'talking about the car is not refusing the photo');
    // And the AI was shown the car so far, so it could merge rather than restart.
    assert.match(openai.lastPrompt(), /ITEM SO FAR: Toyota Hilux 2016/);
  });

  test('one answer can settle several questions', async () => {
    await hiluxOpening();
    openai.turns.push({
      intent: 'answer', category: 'cars',
      answers: [
        { question_id: 'topic-encumbrance', answer: 'yes', customer_words: "it's fully paid off" },
        { question_id: 'topic-ownership', answer: 'yes', customer_words: 'registered in my name' },
      ],
      reply: 'Great, paid off and in your name. Now that photo of the dashboard, please.', reply_asks: 'photo-odometer',
    });
    await say("it's fully paid off and registered in my name");

    assert.equal(state().answers['topic-encumbrance']?.confirmed, true);
    assert.equal(state().answers['topic-ownership']?.confirmed, true);
  });

  test('a sentence that is not a name is not taken for one', async () => {
    openai.turns.push({ intent: 'greeting', reply: 'Hello! Welcome to Eppic Pawn Shop. What is your name?', reply_asks: 'name' });
    await say('hi');
    openai.turns.push({
      intent: 'item_info', customer_name: null, category: 'phones', item_description: 'phone, 256GB, good condition, with box',
      reply: "Thanks — I'll come back to the phone in a second. What's your name?", reply_asks: 'name',
    });
    await say('256GB, good condition, have the box');

    assert.equal(store.customerByPhone(CUSTOMER)!.name ?? null, null, 'not "GB"');
    assert.match(lastToCustomer(), /What's your name/);
  });
});

describe('a conversation that is moving is not "stuck"', () => {
  test('asking about price, then sending a different photo, does not hand the customer to the manager', async () => {
    await hiluxOpening();
    openai.turns.push({ intent: 'price_question', reply: 'Our team sets every amount. Could you send a photo of the dashboard?', reply_asks: 'photo-odometer' });
    await say('how much can I get?');
    openai.turns.push({ intent: 'answer', category: 'cars', photo: { kind: 'item', shows: 'a white Hilux double cab' },
      reply: 'Thanks for the picture of the bakkie. Could you also send the dashboard showing the mileage?', reply_asks: 'photo-odometer' });
    await photo();
    openai.turns.push({ intent: 'question', reply: 'Just the ignition on is enough. Send it whenever you can.', reply_asks: 'photo-odometer' });
    await say('with the engine running?');

    assert.equal(transport.to(OWNER).length, 0, 'nobody was asked to take over');
    assert.equal(lastToCustomer(), 'Just the ignition on is enough. Send it whenever you can.');
  });
});

describe('photographs are looked at', () => {
  test('a photo is filed as what it shows, even when something else was asked for', async () => {
    await hiluxOpening();
    openai.turns.push({
      intent: 'item_info', category: 'cars', photo: { kind: 'vin-plate', shows: 'VIN plate AHTFR22G106012345' },
      reply: 'Got the VIN plate. Could you also send the dashboard showing the mileage?', reply_asks: 'photo-odometer',
    });
    await photo();

    const kinds = store.photos(state().itemId!).map((p) => p.kind);
    assert.deepEqual(kinds, ['vin-plate']);
    assert.ok(state().answers['photo-vin-plate'], 'the VIN plate photo is answered');
    assert.ok(!state().answers['photo-odometer'], 'the dashboard is still to come');

    const chat = openai.chatCalls().at(-1)!;
    assert.match(chat.body, /data:image\/png;base64,/, 'the picture was sent to be read');
    // The transcript remembers what the photo showed, for the next turn.
    const messages = store.messages(state().itemId ? store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!.id : '');
    assert.ok(messages.some((m) => m.body.startsWith('[photo] VIN plate AHTFR22G106012345')));
  });

  // conversation-design.md item 7 and playbook section 9: evidence is read;
  // a picture of the item is not judged.
  test('a picture of the item itself cannot add condition to the description, and what it showed is kept', async () => {
    await hiluxOpening();
    openai.turns.push({
      intent: 'item_info', category: 'cars', photo: { kind: 'item', shows: 'a white Hilux double cab' },
      item_description: 'Toyota Hilux 2016 2.4 GD-6 double cab, excellent condition, no dents',
      reply: 'Thanks for the photo!', reply_asks: 'photo-odometer',
    });
    await photo();
    assert.equal(state().answers['item-description']?.response, 'Toyota Hilux 2016 2.4 GD-6 double cab', 'no condition from a picture');
    assert.ok(state().answers['photo-item'], 'still filed as the item photo');
    const [stored] = store.photos(state().itemId!);
    assert.equal(stored!.read_as, 'a white Hilux double cab', 'what it showed is kept with the record');
  });

  test('the prompt tells the AI to read printed facts and never judge condition from a photo', async () => {
    await hiluxOpening();
    assert.match(openai.lastPrompt(), /Never add condition or damage from a photo/);
    assert.match(openai.lastPrompt(), /never how good it looks/);
  });

  test('the wrong picture is not refused forever: the third goes in, flagged', async () => {
    await hiluxOpening();
    for (let i = 0; i < 3; i += 1) {
      openai.turns.push({ intent: 'other', photo: { kind: 'unrelated', shows: 'a dog' }, reply: 'Cute dog! Could you send a photo of the dashboard?', reply_asks: 'photo-odometer' });
      await photo();
    }
    const answer = state().answers['photo-odometer']!;
    assert.equal(answer.confirmed, null, 'flagged, not confirmed');
    assert.match(answer.response, /the AI read it as: a dog/);
  });

  test('a photo caption is heard', () => {
    const [event] = parseWebhookPayload({ entry: [{ changes: [{ value: { messages: [{
      from: '264811234567', id: 'wamid.cap', type: 'image', image: { id: 'm1', caption: 'my Hilux, 2016' },
    }] } }] }] });
    assert.equal(event!.text, 'my Hilux, 2016');
  });

  test('an ID photo is never shown to the AI', async () => {
    // Walk the scripted agent up to the ID document, then switch the AI on.
    const agent = new IntakeAgent(store, rules);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64');
    let replies = agent.handle(CUSTOMER, { text: 'hi' }).replies;
    replies = agent.handle(CUSTOMER, { text: 'Johannes Amukoto' }).replies;
    replies = agent.handle(CUSTOMER, { text: 'Toyota Hilux 2016, 180000 km' }).replies;
    for (let turn = 0; turn < 40 && !/your ID/i.test(replies.at(-1) ?? ''); turn += 1) {
      const last = replies.at(-1) ?? '';
      const outcome = /photo|screenshot/i.test(last)
        ? agent.handle(CUSTOMER, { media: { content: png, extension: 'png', mimeType: 'image/png' } })
        : agent.handle(CUSTOMER, { text: /how much are you hoping/i.test(last) ? '30000' : /pawn it, sell it/i.test(last) ? 'pawn' : 'yes' });
      replies = outcome.replies;
      // The ID comes after the figure: our team approves, and the customer chooses to pawn it.
      if (outcome.submission) { agent.offerMade(outcome.submission.conversationId); replies = ['Would you like to pawn it, sell it, or think about it?']; }
    }
    assert.match(replies.at(-1)!, /your ID/i);

    await photo();
    assert.equal(openai.chatCalls().length, 0, 'no call carried the ID photo');
    assert.equal(turns().at(-1)!['fallback_reason'], 'document photo not sent to AI');
    // (The ID may be the last detail asked for, which closes the case — so
    // look the item up rather than through the open conversation.)
    const item = store.db.prepare('SELECT id FROM items LIMIT 1').get() as { id: string };
    assert.ok(store.photos(item.id).some((p) => p.kind === 'id'), 'and it is still filed as the ID');
  });
});

describe('voice notes are heard', () => {
  test('a voice note is transcribed and understood like a message', async () => {
    openai.turns.push({
      intent: 'item_info', customer_name: null, category: 'cars', item_description: 'Toyota Hilux 2016',
      answers: [], reply: "A 2016 Hilux — great. Before we go on, what's your name?", reply_asks: 'name',
    });
    await voice();

    assert.ok(openai.calls.some((call) => call.url.endsWith('/audio/transcriptions')));
    assert.match(openai.lastPrompt(), /sent as a voice note \(transcribed\)/);
    assert.match(openai.lastPrompt(), /Toyota Hilux 2016, it is paid off/);
    assert.equal(lastToCustomer(), "A 2016 Hilux — great. Before we go on, what's your name?");
    const conversation = store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
    assert.ok(store.messages(conversation.id).some((m) => m.body === '[voice note] I have a Toyota Hilux 2016, it is paid off'));
  });

  test('without the AI, a voice note is still refused in words', async () => {
    router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER });
    await voice();
    assert.equal(lastToCustomer(), VOICE_FALLBACK);
  });
});

describe('the rules hold whatever the AI writes', () => {
  test('a reply with an amount of money is never sent', async () => {
    await hiluxOpening();
    openai.turns.push({ intent: 'price_question', reply: 'A Hilux like that could get you around N$45,000! Send a photo.', reply_asks: 'photo-odometer' });
    await say('how much will you give me?');

    assert.doesNotMatch(lastToCustomer(), /N\$|45,000/);
    assert.equal(turns().at(-1)!['reply_source'], 'script');
    assert.match(String(turns().at(-1)!['fallback_reason']), /guard: mentions an amount of money/);
  });

  test("the owner's name is never sent", async () => {
    await hiluxOpening();
    openai.turns.push({ intent: 'question', reply: 'Lukas will look at it personally. Send that photo when you can.', reply_asks: 'photo-odometer' });
    await say('who decides?');
    assert.doesNotMatch(lastToCustomer(), /Lukas/);
  });

  test('a reply asking for a document before its turn is replaced by the script', async () => {
    await hiluxOpening();
    openai.turns.push({ intent: 'answer', reply: 'Please send me a photo of your ID.', reply_asks: 'document-id' });
    await say('ok');
    // The item photos come first (Lukas, 11 December 2026); the ID only after the offer is accepted.
    assert.equal(turns().at(-1)!['fallback_reason'], 'asked document-id, next is photo-item');
    // The question actually put to them (the dashboard) stands.
    assert.match(lastToCustomer(), /photo of the dashboard/i);
  });

  test('a later item question may be asked first, and the answer lands on it', async () => {
    await hiluxOpening();
    openai.turns.push({ intent: 'question', reply: 'Is the bakkie fully paid off, with nothing owed to a bank?', reply_asks: 'topic-encumbrance' });
    await say('what do you need to know about it?');
    assert.equal(lastToCustomer(), 'Is the bakkie fully paid off, with nothing owed to a bank?');

    // The AI is unavailable for the answer: the script must still file "yes"
    // against the question that was asked, not the first one on its list.
    openai.turns.push(new Error('down'));
    await say('yes');
    assert.equal(state().answers['topic-encumbrance']?.confirmed, true);
    assert.ok(!state().answers['photo-odometer'], 'the photo is not marked as sent');
  });

  test('"I don\'t have the VIN photo" is recorded against the VIN plate, not what was asked', async () => {
    await hiluxOpening();
    openai.turns.push({ intent: 'answer', declined_photo_kinds: ['vin-plate'],
      reply: "No problem, bring the car and we'll check the VIN then. Could you send a photo of the dashboard?", reply_asks: 'photo-odometer' });
    await say("I don't have the vin photo now");
    assert.equal(state().answers['photo-vin-plate']?.confirmed, false);
    assert.ok(state().unusableAnswers?.includes('photo-vin-plate'), 'carried to the manager as outstanding');
    assert.ok(!state().answers['photo-odometer'], 'the dashboard photo is still asked for');
  });

  test('an application is submitted only by the state machine, in its own words', async () => {
    await hiluxOpening();
    // Nothing the AI says can submit: a reply claiming to have done so is ignored.
    openai.turns.push({ intent: 'other', reply: "Done, I've sent your application to the manager.", reply_asks: 'none' });
    await say('just submit it already');
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM approvals').get()!['n'], 0);
    assert.match(lastToCustomer(), /photo of the dashboard/i);
  });

  test('phone numbers and ID numbers are taken out before the AI sees them', async () => {
    openai.turns.push({ intent: 'other', reply: 'Thanks! What is your name?', reply_asks: 'name' });
    await say('call me on 0811234567, my ID is 85010112345');
    const prompt = openai.lastPrompt();
    assert.doesNotMatch(prompt, /0811234567|85010112345/);
    assert.match(prompt, /\[number removed\]/);
  });
});

describe('when the AI cannot help, the shop still answers', () => {
  test('an OpenAI failure falls back to the scripted reply', async () => {
    openai.turns.push(new Error('upstream exploded'));
    await say('hi');
    assert.match(lastToCustomer(), /what is your name/i);
    assert.equal(turns().at(-1)!['outcome'], 'error');
  });

  test('a spent budget falls back to the scripted reply and is recorded', async () => {
    const budget = new Budget(store, rules);
    build({ budget });
    const insert = store.db.prepare("INSERT INTO ai_spend (id, at, purpose, model, cost_micro_usd) VALUES (?, ?, 'conversation', 'gpt-5-mini', 0)");
    for (let i = 0; i < rules.playbook.aiBudget.callsPerHour; i += 1) insert.run(`spent-${i}`, new Date().toISOString());

    await say('hi');
    assert.equal(openai.chatCalls().length, 0, 'the call was never made');
    assert.match(lastToCustomer(), /what is your name/i);
    assert.equal(turns().at(-1)!['outcome'], 'refused');
  });

  test('a call that is made is counted against the budget', async () => {
    const budget = new Budget(store, rules);
    build({ budget });
    openai.turns.push({ intent: 'greeting', reply: 'Hello! What is your name?', reply_asks: 'name' });
    await say('hi');
    const spent = store.db.prepare("SELECT COUNT(*) AS n FROM ai_spend WHERE purpose = 'conversation' AND allowed = 1").get()!;
    assert.equal(spent['n'], 1);
  });
});

describe('the guard', () => {
  test('item facts with numbers pass', () => {
    for (const reply of ['A 2016 Hilux with 182,000 km — thanks!', 'Battery health 87% is good.', 'The 256GB one, got it.', 'A 55 inch Hisense, nice.']) {
      assert.equal(guardReply(reply).ok, true, reply);
    }
  });

  test('money, rates, approvals and links do not', () => {
    for (const reply of ['That is worth N$5,000', 'about NAD 3000', 'R 2500 maybe', '29% interest per month', 'Your loan is approved!',
      'We will lend you a good amount', 'See https://example.com', 'Please send your PIN']) {
      assert.equal(guardReply(reply).ok, false, reply);
    }
  });

  test('redaction keeps item facts and removes long numbers', () => {
    assert.equal(redactForAi('2016 Hilux, 182 000 km, 256GB'), '2016 Hilux, 182 000 km, 256GB');
    assert.equal(redactForAi('IMEI 356938035643809'), 'IMEI [number removed]');
    assert.equal(redactForAi('+264 81 123 4567'), '[number removed]');
  });
});

describe('every AI call counts against the one budget (playbook section 9)', () => {
  const estimates = JSON.stringify({ estimates: [{ source: 'Marketplace', amount_nad: 9000, condition: 'used' }], confidence: 'high', note: '' });
  const openAiValuation: typeof globalThis.fetch = async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: estimates } }], usage: { prompt_tokens: 800, completion_tokens: 200 } }), { status: 200 });

  test('an OpenAI valuation is recorded', async () => {
    const { OpenAiValuator } = await import('../src/valuator/openai.ts');
    const valuator = new OpenAiValuator('sk-test', rules, { budget: new Budget(store, rules), fetch: openAiValuation });
    assert.equal((await valuator.estimate({ description: 'iPhone 13 Pro 256GB', categorySlug: 'phones', variant: 'iphone' })).length, 1);
    const row = store.db.prepare("SELECT COUNT(*) AS n FROM ai_spend WHERE purpose = 'valuation' AND allowed = 1").get()!;
    assert.equal(row['n'], 1);
  });

  test('an Anthropic valuation is recorded, and stopped at the ceiling', async () => {
    const { ClaudeValuator } = await import('../src/valuator/index.ts');
    let calls = 0;
    const client = { messages: { create: async () => { calls += 1; return { content: [{ type: 'text', text: estimates }], usage: { input_tokens: 800, output_tokens: 200 } }; } } };
    const valuator = new ClaudeValuator(client, rules, { budget: new Budget(store, rules) });
    await valuator.estimate({ description: 'PS5 825GB', categorySlug: 'consoles', variant: null });
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM ai_spend WHERE purpose = 'valuation' AND allowed = 1").get()!['n'], 1);

    const insert = store.db.prepare("INSERT INTO ai_spend (id, at, purpose, model, cost_micro_usd) VALUES (?, ?, 'conversation', 'gpt-5-mini', 0)");
    for (let i = 0; i < rules.playbook.aiBudget.callsPerHour; i += 1) insert.run(`busy-${i}`, new Date().toISOString());
    assert.deepEqual(await valuator.estimate({ description: 'PS5 825GB', categorySlug: 'consoles', variant: null }), []);
    assert.equal(calls, 1, 'conversation calls and valuations share one ceiling');
  });

  test('the hourly ceiling is the one Lukas set', () => {
    assert.equal(rules.playbook.aiBudget.callsPerHour, 300);
    assert.equal(rules.playbook.aiBudget.dailyMicroUsd, 2_000_000);
  });
});
