/**
 * Memory that knows when it is out of date.
 *
 * From Lukas's live test, 10 December 2026: he introduced himself as James and
 * was called Lukas; he asked to pawn a 2015 Golf 7 TSI and the application
 * that reached the owner was for a 2016 Polo Vivo from an earlier
 * conversation. And a customer asking for a loan on an iPhone was handed to
 * a person. These are those conversations, and their relatives.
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
import { Budget } from '../src/ai/budget.ts';
import { OpenAiValuator } from '../src/valuator/openai.ts';
import type { RawTurn } from '../src/brain/prompt.ts';

const rules = loadRules();
const OWNER = '+264811110000';
const CUSTOMER = '+264811000077';

type Turn = Partial<RawTurn> & { item_change?: string; needs_person?: { reason: string; why: string } | null };

/** OpenAI, scripted per message; a neutral reading when nothing is queued. */
class FakeOpenAi {
  turns: Turn[] = [];
  fetch = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body)) as { response_format: { json_schema: { name: string } } };
    const name = body.response_format.json_schema.name;
    let content: Record<string, unknown>;
    if (name === 'eppic_turn') {
      content = {
        intent: 'answer', customer_name: null, category: null, variant: null, item_description: null, answers: [],
        declined_photo_kinds: [], photo: null, requested_amount_nad: null, item_change: 'none', needs_person: null,
        reply: '', reply_asks: '', reasoning: 'test', ...this.turns.shift(),
      };
    } else if (name === 'eppic_held_turn') {
      content = { reply: null, summary_for_staff: '', photo: null, reasoning: 'test' };
    } else {
      content = { action: 'clarify', case_ref: null, message_to_customer: null, verbatim: false, decision_command: null, book_command: null, reply_to_staff: 'Which one?', reasoning: 'test' };
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 400, completion_tokens: 60 } }), { status: 200 });
  };
}

let store: Store;
let transport: MemoryTransport;
let router: AgentRouter;
let openai: FakeOpenAi;
let counter = 0;

function build(withAi = true): void {
  openai = new FakeOpenAi();
  const brain = withAi ? new ConversationBrain({ apiKey: 'sk-test', rules, store, ownerName: 'Lukas Nakale', fetch: openai.fetch, model: 'gpt-5-mini' }) : null;
  router = new AgentRouter({
    store, rules, transport, ownerPhone: OWNER, ownerName: 'Lukas Nakale', brain,
    valuator: { async estimate() { return [{ source: 'Marketplace', amountCents: 9_000_000 }]; } },
  });
}

beforeEach(() => {
  store = new Store(':memory:', { mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-case-')), mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  transport = new MemoryTransport();
  build();
});
afterEach(() => store.close());

const say = (text: string, turn?: Turn) => {
  if (turn) openai.turns.push(turn);
  return router.handle({ from: CUSTOMER, messageId: `m${++counter}`, type: 'text', text });
};
const photo = () => router.handle({ from: CUSTOMER, messageId: `p${++counter}`, type: 'image', mediaId: `img${counter}` });
const last = () => transport.to(CUSTOMER).at(-1) ?? '';
const conversation = () => store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
const state = () => JSON.parse(conversation().state) as { step: string; knownName: string | null; categorySlug: string | null; itemId: string | null; pendingItem?: unknown };
const items = () => store.db.prepare('SELECT description, status FROM items ORDER BY created_at, rowid').all() as { description: string; status: string }[];

/** A car application started for a Polo Vivo, mid-questions. */
async function poloInProgress(): Promise<void> {
  await say('hi');
  await say('Lukas', { customer_name: 'Lukas' });
  await say('I want to pawn my 2016 Polo Vivo', { category: 'cars', item_description: 'VW Polo Vivo 2016', intent: 'item_info' });
  assert.equal(state().categorySlug, 'cars', 'set-up');
}

/** Answers whatever is asked until the application is sent. */
async function finish(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) {
    const asked = last();
    if (/sent your application/i.test(asked)) return;
    if (/photo/i.test(asked)) await photo();
    else if (/how much are you hoping/i.test(asked)) await say('50k');
    else if (/shall I put that down/i.test(asked)) await say('yes');
    else if (/exactly what you have|make|model/i.test(asked) && !/\?$/.test(asked.trim()) === false) await say('yes');
    else await say('yes');
  }
  assert.fail(`never submitted; last asked: ${last()}`);
}

describe('who the customer is', () => {
  test('"I\'m James" mid-conversation is used from then on, and fixes the record', async () => {
    await poloInProgress();
    await say("By the way, I'm James, not Lukas", { customer_name: 'James', intent: 'correction' });

    assert.equal(state().knownName, 'James');
    assert.equal(store.customerByPhone(CUSTOMER)!.name, 'James', 'nothing depends on the old name yet, so the record is corrected');
    assert.match(transport.to(CUSTOMER).join('\n'), /James/);
  });

  test('a customer with history keeps the name on file, and the difference goes to the owner', async () => {
    const customer = store.upsertCustomer(CUSTOMER, 'Lukas Shipanga');
    store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'iPhone 11', status: 'redeemed' });
    await poloInProgress();
    await say("I'm James", { customer_name: 'James', intent: 'correction' });

    assert.equal(store.customerByPhone(CUSTOMER)!.name, 'Lukas Shipanga', 'the person who signed before stays on file');
    assert.equal(state().knownName, 'James', 'but the conversation uses what they said');
    await finish();
    assert.match(transport.to(OWNER).join('\n'), /Introduced themselves as James.*Lukas Shipanga.*Check the ID/s);
  });
});

describe('which item', () => {
  test('a different item replaces the old one completely — the Golf is never submitted as the Polo', async () => {
    await poloInProgress();
    await say('Actually I want to pawn my 2015 Golf 7 TSI for 50k instead', {
      intent: 'correction', item_change: 'replace', category: 'cars', item_description: 'VW Golf 7 TSI 2015', requested_amount_nad: 50000,
    });

    assert.match(transport.to(CUSTOMER).slice(-3).join('\n'), /leave the VW Polo Vivo 2016 and do the VW Golf 7 TSI 2015 instead/);
    await finish();

    const owner = transport.to(OWNER).join('\n');
    assert.match(owner, /\*Item:\* VW Golf 7 TSI 2015/);
    assert.match(owner, /hoping for:\* N\$50,000\.00/, 'the 50k said with the Golf was kept');
    assert.doesNotMatch(owner, /\*Item:\*[^\n]*Polo/);
    assert.match(owner, /Changed their mind from:\* VW Polo Vivo 2016 \(withdrawn/);
    assert.deepEqual(items().map((item) => item.status), ['withdrawn', 'awaiting-approval'], 'the Polo is kept, as withdrawn');
  });

  test('"instead or as well?" is asked when it cannot be told, and the answer is followed', async () => {
    await poloInProgress();
    await say('I also have a Golf 7', { item_change: 'unclear', category: 'cars', item_description: 'VW Golf 7' });
    assert.match(last(), /Golf 7\* ?instead of\*|instead of\* the VW Polo Vivo 2016, or \*as well\*/);
    await say('instead');
    assert.equal(items()[0]!.status, 'withdrawn');
    assert.equal(state().pendingItem ?? null, null);
  });

  test('a second item is kept for afterwards, never mixed in', async () => {
    await poloInProgress();
    await say('I want to pawn my PS5 too', { item_change: 'additional', category: 'consoles', item_description: 'PlayStation 5' });
    assert.match(last(), /PlayStation 5 as well.*finish the VW Polo Vivo 2016 first/s);
    assert.equal(state().categorySlug, 'cars');
    await finish();
    assert.match(transport.to(OWNER).join('\n'), /Also mentioned \(separate application to follow\):\* PlayStation 5/);
    assert.match(transport.to(OWNER).join('\n'), /\*Item:\* VW Polo Vivo 2016/);
  });

  test('a new item after submitting starts its own application; the one waiting is untouched', async () => {
    await poloInProgress();
    await finish();
    const first = conversation().id;
    const pending = store.pendingApprovals();
    assert.equal(pending.length, 1);

    await say('Can I also pawn my 2015 Golf 7?', { item_change: 'additional', category: 'cars', item_description: 'VW Golf 7 2015' });
    assert.notEqual(conversation().id, first, 'a new application');
    assert.equal(state().categorySlug, 'cars');
    assert.equal(store.pendingApprovals().length, 1, 'the first is still waiting, unchanged');
    assert.equal(store.item(pending[0]!.item_id)!.description, 'VW Polo Vivo 2016');
  });
});

describe('coming back after days', () => {
  test('the old item is asked about, not assumed', async () => {
    await poloInProgress();
    store.db.prepare("UPDATE messages SET created_at = '2026-11-20T10:00:00.000Z'").run();
    await say('hi');
    assert.match(last(), /Welcome back, Lukas\. Last time we spoke on this number it was about a VW Polo Vivo 2016\. Shall we carry on with that, or is this about something else\?/);

    await say('something new');
    assert.equal(items()[0]!.status, 'withdrawn');
    assert.equal(state().categorySlug, null);
    assert.match(last(), /start again/);
  });

  test('a clear new item after the gap needs no question', async () => {
    await poloInProgress();
    store.db.prepare("UPDATE messages SET created_at = '2026-11-20T10:00:00.000Z'").run();
    await say('I want to pawn my 2015 Golf 7 TSI', { item_change: 'replace', category: 'cars', item_description: 'VW Golf 7 TSI 2015' });
    assert.equal(items()[0]!.status, 'withdrawn');
    assert.match(transport.to(CUSTOMER).slice(-3).join('\n'), /do the VW Golf 7 TSI 2015 instead/);
  });

  test('carrying on picks up the question where it was', async () => {
    await poloInProgress();
    const asking = last();
    store.db.prepare("UPDATE messages SET created_at = '2026-11-20T10:00:00.000Z'").run();
    await say('hello');
    await say('yes carry on');
    assert.match(last(), /carry on with the VW Polo Vivo 2016/);
    assert.ok(last().includes(asking.split('\n').at(-1)!.slice(0, 30)), 'and asks the same open question');
  });

  // Lukas's live test, 23 December 2026: back after days with an Acer in
  // progress, he named an iPhone and got the same question forever.
  for (const withAi of [true, false]) {
    const mode = withAi ? 'with the AI' : 'without the AI';

    async function acerThenAway(): Promise<void> {
      build(withAi);
      await say('hi');
      if (withAi) {
        await say('Lukas', { customer_name: 'Lukas' });
        await say('Acer Aspire 5', { category: 'laptops', item_description: 'Acer Aspire 5', intent: 'item_info' });
      } else {
        await say('Lukas Nakale');
        await say('Acer Aspire 5');
        await say('Acer Aspire 5, i5, 8GB, 256GB, charger included');
      }
      assert.equal(state().categorySlug, 'laptops', 'set-up');
      assert.match(items()[0]?.description ?? '', /Acer Aspire 5/, 'set-up: the item is described');
      store.db.prepare("UPDATE messages SET created_at = '2026-11-20T10:00:00.000Z'").run();
      await say('hi');
      assert.match(last(), /it was about an Acer Aspire 5\. Shall we carry on with that, or is this about something else\?/);
    }

    test(`${mode}: a new item after the gap starts that item`, async () => {
      await acerThenAway();
      await say('iPhone 11, 128gb', withAi ? { category: 'phones', item_description: 'iPhone 11, 128GB' } : undefined);
      const said = transport.to(CUSTOMER).slice(-3).join('\n');
      assert.match(said, /We'll leave the Acer Aspire 5 and do the iPhone 11 instead/);
      assert.equal(items()[0]!.status, 'withdrawn');
      assert.equal(state().categorySlug, 'phones', 'and carries on with phone questions');
      assert.doesNotMatch(last(), /Shall we carry on/);
    });

    test(`${mode}: the old item named again means carry on`, async () => {
      await acerThenAway();
      await say('the Acer');
      assert.match(last(), /carry on with the Acer Aspire 5/);
      assert.equal(state().categorySlug, 'laptops');
      assert.equal(items()[0]!.status, 'intake');
    });

    test(`${mode}: an unclear reply gets 1 or 2, and 1 carries on`, async () => {
      await acerThenAway();
      const welcome = last();
      await say('hmm');
      assert.notEqual(last(), welcome, 'never the same question twice');
      assert.match(last(), /Reply 1 to carry on with the Acer Aspire 5, or 2 for something new/);
      await say('1');
      assert.match(last(), /carry on with the Acer Aspire 5/);
      assert.equal(state().categorySlug, 'laptops');
    });

    test(`${mode}: an unclear reply gets 1 or 2, and 2 starts something new`, async () => {
      await acerThenAway();
      await say('hmm');
      await say('2');
      assert.match(last(), /start again/);
      assert.equal(items()[0]!.status, 'withdrawn');
      assert.equal(state().categorySlug, null);
    });

    test(`${mode}: an answer with only figures is not a new item`, async () => {
      await acerThenAway();
      await say('182 000 km');
      assert.equal(items()[0]!.status, 'intake', 'the Acer is kept');
      assert.match(last(), /Reply 1 to carry on/);
    });

    test(`${mode}: "Hi" in the middle of a conversation re-asks the open question`, async () => {
      build(withAi);
      await say('hi');
      if (withAi) {
        await say('Lukas', { customer_name: 'Lukas' });
        await say('Acer Aspire 5', { category: 'laptops', item_description: 'Acer Aspire 5', intent: 'item_info' });
      } else {
        await say('Lukas Nakale');
        await say('Acer Aspire 5');
        await say('Acer Aspire 5, i5, 8GB, 256GB, charger included');
      }
      const open = last().split('\n').filter(Boolean).at(-1)!;
      if (!withAi) assert.match(open, /photo/i, 'set-up: a photo is being asked for, as on 12 December');
      await say('Hi');
      assert.match(last(), /^Hi Lukas! /);
      assert.ok(last().includes(open.slice(0, 40)), `the open question again: ${last()}`);
      assert.doesNotMatch(last(), /still need that as a photo/);
    });
  }
});

describe('a person only when one is needed', () => {
  test('"can you do a loan on my iPhone?" is a customer, not a negotiation', async () => {
    await say('hi');
    await say('James', { customer_name: 'James' });
    await say('Can you do a loan on my iPhone 13?', { category: 'phones', item_description: 'iPhone 13', needs_person: null });
    assert.equal(conversation().held_reason, '');
    assert.doesNotMatch(transport.to(OWNER).join('\n'), /Someone needs you/);
  });

  test('without the AI the keyword rule still applies', async () => {
    build(false);
    await say('hi');
    await say('James Shipanga');
    await say('can you do 6000?');
    assert.notEqual(conversation().held_reason, '');
  });

  test('the AI hands over when a person really is needed', async () => {
    await say('hi');
    await say('James', { customer_name: 'James' });
    await say('I paid last week but you still say I owe — this is the third time I ask', { needs_person: { reason: 'existing-loan', why: 'Disputes a repayment' } });
    assert.match(conversation().held_reason, /Disputes a repayment/);
  });

  test('theft is always a person, whatever the AI thinks', async () => {
    await say('hi');
    await say('James', { customer_name: 'James' });
    await say('honestly the phone is stolen', { needs_person: null });
    assert.notEqual(conversation().held_reason, '');
  });
});

describe('telling the customer the truth about what is outstanding', () => {
  test('"that\'s everything I need" only when it is', async () => {
    build(false);
    await say('hi');
    await say('Aina Shipanga');
    await say('iPhone 15, 128GB, box included, battery health 95%');
    const answerUntil = async (done: RegExp) => {
      for (let turn = 0; turn < 45; turn += 1) {
        const asked = last();
        if (done.test(asked)) return;
        if (/proof of ownership/i.test(asked)) await say("I don't have it with me");
        else if (/police declaration/i.test(asked)) await say('not yet');
        else if (/photo|screenshot/i.test(asked)) await photo();
        else if (/how much are you hoping/i.test(asked)) await say('not sure');
        else await say('yes');
      }
      assert.fail(`never reached ${done}`);
    };

    // Price first: enough to price it is not "everything".
    await answerUntil(/sent your application/i);
    assert.doesNotMatch(last(), /everything I need/);
    assert.match(last(), /what I need to price it/);
    assert.match(last(), /last few details/);
    // The website's step bar, in the same words (process review T3).
    assert.match(last(), /_Step 3 of 5: our team checks\._$/);

    // They go ahead, and cannot produce the proof: still not "everything".
    await router.handle({ from: OWNER, messageId: `o${++counter}`, type: 'text', text: 'APPROVE' });
    await say('Pawn it');
    await answerUntil(/Which would you prefer/);
    // The details message comes just before the choice of office or collection.
    const details = transport.to(CUSTOMER).at(-3)!;
    assert.doesNotMatch(details, /that's everything/);
    assert.match(details, /Still needed before anything can be agreed/);
    assert.match(details, /proof that the item is yours \(receipt, invoice or proof of payment\)\. Only if you have none: a police declaration/);
  });
});

describe('spending', () => {
  test('the owner is told at half the daily budget, once', () => {
    const budget = new Budget(store, rules);
    const alerts: string[] = [];
    budget.onAlert = (message) => alerts.push(message);
    const half = Math.ceil(rules.playbook.aiBudget.dailyMicroUsd / 2);
    // gpt-5-mini output tokens are the dearest part; push enough to cross half.
    for (let i = 0; i < 400 && alerts.length === 0; i += 1) budget.record('conversation', { model: 'gpt-5-mini', promptTokens: 2000, completionTokens: 2000 });
    assert.equal(alerts.length, 1);
    assert.match(alerts[0]!, /50% of the daily budget/);
    assert.match(alerts[0]!, /conversation/);
    budget.record('conversation', { model: 'gpt-5-mini', promptTokens: 10, completionTokens: 10 });
    assert.equal(alerts.length, 1, 'not again for the same line');
    assert.ok(budget.report().todayMicroUsd >= half);
  });

  test('cars and unfamiliar items get the careful model, the rest the routine one', () => {
    const budget = new Budget(store, rules);
    const saved = process.env['OPENAI_MODEL'];
    delete process.env['OPENAI_MODEL'];
    try {
      const valuator = new OpenAiValuator('sk-test', rules, { budget });
      assert.equal(valuator.modelFor({ categorySlug: 'cars' }), rules.playbook.aiBudget.carefulModel);
      assert.equal(valuator.modelFor({ categorySlug: 'other' }), rules.playbook.aiBudget.carefulModel);
      assert.equal(valuator.modelFor({ categorySlug: 'phones' }), rules.playbook.aiBudget.routineModel);
    } finally {
      if (saved !== undefined) process.env['OPENAI_MODEL'] = saved;
    }
  });
});
