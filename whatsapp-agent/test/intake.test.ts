import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultRulesPaths, loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { IntakeAgent, type IntakeOutcome, type IntakeSubmission } from '../src/intake/agent.ts';
import { buildQuestionPlan, readConfirmation, OTHER } from '../src/intake/questions.ts';

test('mechanic context is one check rather than dependent sentence fragments', () => {
  const plan = buildQuestionPlan(loadRules(), 'cars');
  const mechanic = plan.inPersonChecks.filter((check) => /mechanic/i.test(check.text));
  assert.equal(mechanic.length, 1);
  assert.match(mechanic[0]!.text, /customer covers.*but he keeps.*to avoid.*he bears/s);
  assert.ok(!plan.inPersonChecks.some((check) => /^(but|to avoid|he bears)/i.test(check.text)));
});

test('fraud examples and load-test observations remain attached to their check', () => {
  const rules = loadRules();
  const phone = buildQuestionPlan(rules, 'phones', 'iphone');
  assert.equal(phone.inPersonChecks.filter((check) => /fraud patterns|cloned box|blacklisted post-loan/i.test(check.text)).length, 1);
  const consolePlan = buildQuestionPlan(rules, 'consoles');
  assert.ok(!consolePlan.inPersonChecks.some((check) => /^watching for/i.test(check.text)));
  assert.ok(consolePlan.inPersonChecks.some((check) => /stress test.*watching for.*disc-read/s.test(check.text)));
});

const rules = loadRules();
const CUSTOMER = '+264811234567';
const photo = () => Buffer.from('fake-jpeg-bytes');

let store: Store;
let agent: IntakeAgent;

beforeEach(() => {
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-intake-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  });
  agent = new IntakeAgent(store, rules);
});

afterEach(() => store.close());

/** Step F asks pawn or sell; a "yes" there is answered with the same question. */
const PAWN_OR_SELL = /\*pawn\* it|pawn it, sell it/i;
/** Every detail is in, and the customer is asked: the office, or we come to you (spec 01, step G). */
const atBooking = (outcome: IntakeOutcome) => outcome.replies.some((reply) => /Which would you prefer/.test(reply));

/**
 * Drives the conversation to completion, answering everything positively —
 * both phases: the price questions, then (our team having approved, and the
 * customer having said YES) the remaining checks and documents.
 */
function runFullIntake(opts: { category?: string; variant?: string; withoutDocument?: boolean } = {}): {
  transcript: { from: 'customer' | 'agent'; text: string }[];
  submission: IntakeSubmission;
  final: IntakeOutcome;
  photoKinds: string[];
} {
  const transcript: { from: 'customer' | 'agent'; text: string }[] = [];
  const say = (text?: string, media?: Buffer) => {
    transcript.push({ from: 'customer', text: text ?? '[photo]' });
    const outcome = agent.handle(CUSTOMER, { text, media: media ? { content: media } : undefined });
    for (const reply of outcome.replies) transcript.push({ from: 'agent', text: reply });
    return outcome;
  };
  const answer = () => {
    const last = transcript.filter((line) => line.from === 'agent').at(-1)!.text;
    return /police declaration/i.test(last) && opts.withoutDocument
      ? say("I haven't been to the police station yet")
      // "screenshot" matters: the detail photos the playbook asks for by name
      // are screenshots of a battery-health or system-information screen, and
      // a helper that only looked for the word "photo" answered those with
      // the item description instead of a picture.
      : /send (me )?a (clear )?photo|photo of|screenshot|send the/i.test(last)
      ? say(undefined, photo())
      : /how much are you hoping/i.test(last)
        ? say('3000')
        : /Reply \*yes\*/.test(last)
          ? say('yes')
          : say('iPhone 13 Pro, 256GB, good condition, small scratch on the back');
  };

  say('hi');
  say('Aina Shipanga');
  say(opts.category ?? 'phone');
  if (opts.variant) say(opts.variant);

  let submission: IntakeSubmission | undefined;
  for (let turn = 0; turn < 40 && !submission; turn += 1) submission = answer().submission;
  assert.ok(submission, 'intake did not complete');

  // Our team approves the figure; the customer chooses to pawn it (spec 01,
  // step F). The after phase ends when they are asked which day suits (step G).
  let final: IntakeOutcome = { replies: [] };
  if (agent.offerMade(submission.conversationId)) {
    final = say('pawn');
    for (let turn = 0; turn < 40 && !atBooking(final); turn += 1) final = answer();
    assert.ok(atBooking(final), 'the after phase did not complete');
  }
  return { transcript, submission, final, photoKinds: store.photos(submission.item.id).map((row) => row.kind) };
}

/**
 * Answers the name question, which every conversation from an unknown number
 * now starts with. Returns the reply so a test can assert on what follows it.
 */
function introduce(name = 'Aina Shipanga') {
  return agent.handle(CUSTOMER, { text: name });
}

/**
 * What a plan covers: each plain question's own words plus the internal
 * checks it stands for. The customer reads only the first; the second is
 * how a check is shown not to have been dropped.
 */
const covered = (plan: ReturnType<typeof buildQuestionPlan>) =>
  plan.questions.map((question) => [question.ask, ...(question.about ?? [])].join(' | ')).join('\n');
const customerReads = (plan: ReturnType<typeof buildQuestionPlan>) => plan.questions.map((question) => question.ask).join('\n');

describe('question plan', () => {
  test('asks the customer only what can be answered remotely', () => {
    const plan = buildQuestionPlan(rules, 'phones', 'iphone');
    const asked = covered(plan);

    assert.match(asked, /iCloud/i, 'the playbook screening question is covered');
    assert.match(asked, /Activation Lock/i, 'the architecture fraud check is covered');
    assert.doesNotMatch(asked, /watch for/i, 'a "watch for" pattern is a staff check, not a question');
  });

  // Lukas, 11 December 2026: WhatsApp uses the website's plain-question layer.
  test('the customer reads plain questions: no checklist wording, no duplicates, nothing staff check', () => {
    for (const [category, variant] of [['phones', 'iphone'], ['phones', 'android'], ['cars', null], ['laptops', null], ['tvs', null], ['consoles', null]] as const) {
      const plan = buildQuestionPlan(rules, category, variant);
      const reads = customerReads(plan);
      assert.doesNotMatch(reads, /Can you confirm|test call|Face ID check|MDM|Knox|enrolment|settlement letter|\(flags|borrower|certified copy of id/i, `${category}: checklist wording`);
      const asks = plan.questions.map((question) => question.ask);
      assert.equal(new Set(asks).size, asks.length, `${category}: a question asked twice`);
      assert.equal(plan.questions.filter((question) => /accounts and passwords/.test(question.ask)).length <= 1, true);
    }
    // What is not asked is still checked, by staff with the item in hand.
    const worksheet = buildQuestionPlan(rules, 'phones', 'iphone').inPersonChecks.map((check) => check.text).join('\n');
    assert.match(worksheet, /test call for speakers/);
    assert.match(worksheet, /Face ID check/);
  });

  test('the website asks exactly the questions WhatsApp asks', () => {
    // One layer, used by both: the web form's confirmations are the plan's.
    for (const category of ['phones', 'cars', 'laptops']) {
      const plan = buildQuestionPlan(rules, category, category === 'phones' ? 'iphone' : null);
      const confirms = plan.questions.filter((question) => question.kind === 'confirm');
      assert.ok(confirms.every((question) => question.covers && question.covers.length > 0), `${category}: every confirmation says which checks it covers`);
    }
  });

  // Lukas, 11 December 2026: which checks come before the price is the
  // playbook's, marked per line; the item photos and specifications always
  // come first; no ID or document is asked for an estimate.
  test('before the price: the item photos and specifications, and the checks the playbook marks', () => {
    const iphone = buildQuestionPlan(rules, 'phones', 'iphone');
    const before = iphone.questions.filter((question) => question.phase === 'price').map((question) => question.id);
    assert.deepEqual(before.sort(), [
      'item-description', 'photo-item', 'photo-battery', 'photo-model-screen', 'photo-imei', 'topic-accounts', 'topic-encumbrance',
      // The box: without it the figure is lower (section 3), so it is asked first.
      iphone.questions.find((question) => question.photoKind === 'box')!.id,
    ].sort());
    assert.ok(iphone.questions.filter((question) => question.source === 'documents').every((question) => question.phase === 'after'), 'no ID or document for an estimate');
    assert.doesNotMatch(customerReads(iphone), /before the price/i, 'the marker never reaches a customer');
    assert.doesNotMatch(iphone.inPersonChecks.map((check) => check.text).join('\n'), /before the price/i, 'nor the worksheet');
  });

  test('moving the marker in the playbook moves the question, with no code change', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eppic-marker-'));
    const paths = defaultRulesPaths();
    const edited = readFileSync(paths.playbook, 'utf8')
      // Both lines the finance question stands for (section 5 and the phone list).
      .replace('Not under finance [before the price]', 'Not under finance')
      .replace('not on an account or payment plan [before the price]', 'not on an account or payment plan');
    writeFileSync(join(dir, 'playbook.md'), edited);
    const moved = loadRules({ ...paths, playbook: join(dir, 'playbook.md') });
    const plan = buildQuestionPlan(moved, 'phones', 'iphone');
    assert.equal(plan.questions.find((question) => question.id === 'topic-encumbrance')!.phase, 'after');
    assert.equal(buildQuestionPlan(rules, 'phones', 'iphone').questions.find((question) => question.id === 'topic-encumbrance')!.phase, 'price');
  });

  test('a vehicle\'s ID request asks for the certified copy; a phone\'s does not', () => {
    const car = buildQuestionPlan(rules, 'cars').questions.find((question) => question.photoKind === 'id')!;
    const phone = buildQuestionPlan(rules, 'phones', 'iphone').questions.find((question) => question.photoKind === 'id')!;
    assert.match(car.ask, /certified copy/);
    assert.doesNotMatch(phone.ask, /certified/);
  });

  test('defers in-person-only checks to the verification list', () => {
    const cars = buildQuestionPlan(rules, 'cars');
    const deferred = cars.inPersonChecks.map((check) => check.text).join(' | ');
    assert.match(deferred, /mechanic/i);
    assert.match(deferred, /test drive/i);

    const consoles = buildQuestionPlan(rules, 'consoles');
    assert.match(consoles.inPersonChecks.map((check) => check.text).join(' | '), /20-30 minute/i);
  });

  test('asks for every document the playbook requires, except the signed agreement', () => {
    const plan = buildQuestionPlan(rules, 'phones', 'iphone');
    const photoKinds = plan.questions.filter((q) => q.kind === 'photo').map((q) => q.photoKind);
    assert.ok(photoKinds.includes('id'));
    assert.ok(photoKinds.includes('ownership'));
    assert.ok(photoKinds.includes('police-declaration'));
    assert.doesNotMatch(plan.questions.map((q) => q.ask).join(' '), /signed agreement/i);
  });

  test('reads answers the way customers type them', () => {
    assert.equal(readConfirmation('Yes'), 'yes');
    assert.equal(readConfirmation('ja'), 'yes');
    assert.equal(readConfirmation('nope'), 'no');
    assert.equal(readConfirmation('not sure'), 'unsure');
    assert.equal(readConfirmation('no box'), 'unsure');
    assert.equal(readConfirmation('it is a samsung'), null);
  });
});

describe('intake conversation', () => {
  test('a failed photo can be retried with the same WhatsApp message ID', () => {
    agent.handle(CUSTOMER, { text: 'phone' });
    agent.handle(CUSTOMER, { text: 'iphone' });
    agent.handle(CUSTOMER, { text: 'iPhone 13 Pro' });
    const conversation = store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
    const before = store.messages(conversation.id).length;
    const put = store.media!.put;
    store.media!.put = () => { throw new Error('disk unavailable'); };
    const incoming = { providerMessageId: 'wamid.retry-photo', media: { content: photo() } };

    assert.throws(() => agent.handle(CUSTOMER, incoming), /disk unavailable/);
    assert.equal(store.messages(conversation.id).length, before);
    store.media!.put = put;
    assert.ok(agent.handle(CUSTOMER, incoming).replies.length > 0);
    const state = JSON.parse(store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!.state) as { itemId: string };
    assert.equal(store.photos(state.itemId).length, 1);
    assert.deepEqual(agent.handle(CUSTOMER, incoming).replies, [], 'a successful retry is still deduplicated');
  });

  test('opens by offering exactly the categories the playbook accepts', () => {
    agent.handle(CUSTOMER, { text: 'hello' });
    const { replies } = introduce();
    for (const category of rules.categories) {
      assert.match(replies.join('\n'), new RegExp(category.label.replace(/[()]/g, '\\$&')));
    }
  });

  /**
   * Playbook section 2, "Something else", from 21 October 2026. The agent used
   * to answer "we don't take a double bed" on its own authority. It no longer
   * refuses anything: it asks once more in case it misheard, then puts the
   * question to Lukas. Deciding what the shop will take is his.
   */
  test('does not turn anything away on its own authority', () => {
    agent.handle(CUSTOMER, { text: 'hello' });
    introduce();

    const first = agent.handle(CUSTOMER, { text: 'a double bed' });
    assert.doesNotMatch(first.replies.join('\n'), /we don't take/i);
    assert.match(first.replies.join('\n'), /not quite sure what that is/i);

    const second = agent.handle(CUSTOMER, { text: 'a double bed' });
    assert.match(second.replies.join('\n'), /our team|gone across/i);
    assert.equal(store.item(''), null);
  });

  test('asks iPhone or Android before the phone checklist', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    const { replies } = agent.handle(CUSTOMER, { text: 'phone' });
    assert.match(replies[0]!, /iPhone or Android/i);
  });

  test('runs a full iPhone intake end to end', () => {
    const { submission, transcript, final, photoKinds } = runFullIntake({ category: 'phone', variant: 'iPhone' });

    assert.equal(submission.item.category_slug, 'phones');
    assert.equal(submission.item.variant, 'iphone');
    assert.match(submission.item.description, /iPhone 13 Pro/);
    assert.equal(submission.missing.length, 0);
    assert.equal(submission.requestedAmountCents, 300_000);
    // Price first: no ID before the figure, and the rest is listed as to come.
    assert.ok(!submission.photoKinds.includes('id'), 'no ID asked for before the figure');
    assert.ok(submission.afterwards!.some((question) => question.photoKind === 'id'));
    assert.ok(photoKinds.includes('id'), 'ID photo collected once they went ahead');
    assert.ok(photoKinds.includes('item'), 'item photo collected');
    assert.match(final.replies.join('\n'), /that's everything/i);
    assert.match(final.ownerMessages!.join('\n'), /went ahead, and the remaining details are in/);
    assert.ok(submission.plan.inPersonChecks.length > 0, 'staff checks passed on to Lukas');
    assert.ok(transcript.length > 10);
  });

  // Lukas, 10 and 11 December 2026: price first — the item photos and
  // specifications — then the ID and the rest once they accept.
  test('before the figure, only what prices it: the item photos, no lock checks, no ID or documents', () => {
    const { submission, transcript } = runFullIntake({ category: 'phone', variant: 'iPhone' });
    const beforeFigure = transcript.slice(0, transcript.findIndex((line) => /sent your application/i.test(line.text)) + 1)
      .filter((line) => line.from === 'agent').map((line) => line.text).join('\n');
    assert.match(beforeFigure, /photo of the item itself/i);
    assert.match(beforeFigure, /battery health/i);
    assert.match(beforeFigure, /IMEI/);
    assert.match(beforeFigure, /fully paid off/i);
    assert.doesNotMatch(beforeFigure, /Activation Lock|Find My|your ID|proof of ownership|police declaration/i);
    assert.ok(submission.afterwards!.length > 0);
  });

  test('a choice a week after the figure is just a choice, not "is this still about your phone?"', () => {
    const { submission } = (() => {
      agent.handle(CUSTOMER, { text: 'hi' });
      introduce();
      agent.handle(CUSTOMER, { text: 'phone' });
      agent.handle(CUSTOMER, { text: 'iPhone' });
      let outcome: IntakeOutcome = { replies: [] };
      for (let turn = 0; turn < 30 && !outcome.submission; turn += 1) {
        const last = store.messages(store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!.id).filter((m) => m.direction === 'out').at(-1)!.body;
        outcome = /screenshot|photo/i.test(last) ? agent.handle(CUSTOMER, { media: { content: photo() } })
          : /how much/i.test(last) ? agent.handle(CUSTOMER, { text: '3000' })
            : agent.handle(CUSTOMER, { text: /Reply \*yes\*/.test(last) ? 'yes' : 'iPhone 13 Pro, 256GB, good condition' });
      }
      return { submission: outcome.submission! };
    })();
    assert.ok(agent.offerMade(submission.conversationId));
    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    store.db.prepare('UPDATE messages SET created_at = ? WHERE conversation_id = ?').run(weekAgo, submission.conversationId);

    // A bare yes is not a choice between pawn and sell.
    assert.match(agent.handle(CUSTOMER, { text: 'yes' }).replies.join('\n'), /pawn\* it.*sell\* it/s);
    const reply = agent.handle(CUSTOMER, { text: 'pawn' }).replies.join('\n');
    assert.match(reply, /We'll pawn it\. A few last details now/);
    assert.doesNotMatch(reply, /still about/i);
  });

  test('a customer who says no to the figure is thanked, and asked nothing more', () => {
    const { submission } = (() => {
      agent.handle(CUSTOMER, { text: 'hi' });
      introduce();
      agent.handle(CUSTOMER, { text: 'phone' });
      agent.handle(CUSTOMER, { text: 'iPhone' });
      let outcome: IntakeOutcome = { replies: [] };
      for (let turn = 0; turn < 30 && !outcome.submission; turn += 1) {
        const last = store.messages(store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!.id).filter((m) => m.direction === 'out').at(-1)!.body;
        outcome = /screenshot|photo/i.test(last) ? agent.handle(CUSTOMER, { media: { content: photo() } })
          : /how much/i.test(last) ? agent.handle(CUSTOMER, { text: '3000' })
            : /Reply \*yes\*/.test(last) ? agent.handle(CUSTOMER, { text: 'yes' })
              : agent.handle(CUSTOMER, { text: 'iPhone 13 Pro, 256GB, good condition' });
      }
      return { submission: outcome.submission! };
    })();
    assert.ok(agent.offerMade(submission.conversationId));
    const thinking = agent.handle(CUSTOMER, { text: 'hmm let me think' });
    assert.match(thinking.replies[0]!, /whenever you're ready/);
    assert.notEqual(thinking.close, true, 'thinking about it keeps the figure open');
    const unclear = agent.handle(CUSTOMER, { text: 'hmm' });
    assert.match(unclear.replies[0]!, /pawn it, sell it, or think about it/);
    assert.equal(unclear.buttons?.length, 3);
    const no = agent.handle(CUSTOMER, { text: 'no thanks' });
    assert.match(no.replies[0]!, /No problem/);
    assert.equal(no.close, true);
    assert.ok(!store.photos(submission.item.id).some((row) => row.kind === 'id'));
  });

  test('never quotes a number to the customer', () => {
    const { transcript } = runFullIntake({ category: 'phone', variant: 'iPhone' });
    const agentSaid = transcript.filter((line) => line.from === 'agent').map((line) => line.text).join('\n');
    assert.doesNotMatch(agentSaid, /N\$\s?\d/, 'the agent must never put a figure in front of a customer');
    assert.match(agentSaid, /our team/i, 'the role, never the name');
  });

  test('deflects "how much can I get" without ever giving a figure', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    agent.handle(CUSTOMER, { text: 'phone' });
    agent.handle(CUSTOMER, { text: 'iPhone' });
    agent.handle(CUSTOMER, { text: 'iPhone 13 Pro 256GB' });
    const { replies } = agent.handle(CUSTOMER, { text: 'how much can I get for it?' });

    assert.match(replies.join('\n'), /can't give you an amount/i);
    assert.doesNotMatch(replies.join('\n'), /N\$\s?\d/);
  });

  test('records a "no" answer as a flag for Lukas rather than failing the item', () => {
    const transcriptAnswers = ['iPhone 13 Pro 256GB'];
    agent.handle(CUSTOMER, { text: 'hi' });
    agent.handle(CUSTOMER, { text: 'phone' });
    agent.handle(CUSTOMER, { text: 'iPhone' });

    let submission: IntakeSubmission | undefined;
    for (let turn = 0; turn < 40 && !submission; turn += 1) {
      const conversation = store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
      const last = store.messages(conversation.id).filter((m) => m.direction === 'out').at(-1)!.body;
      const outcome = /photo/i.test(last)
        ? agent.handle(CUSTOMER, { media: { content: photo() } })
        : /how much are you hoping/i.test(last)
          ? agent.handle(CUSTOMER, { text: 'not sure' })
          : /Reply \*yes\*/.test(last)
            ? agent.handle(CUSTOMER, { text: /accounts and passwords/i.test(last) ? 'no' : 'yes' })
            : agent.handle(CUSTOMER, { text: transcriptAnswers.shift() ?? 'yes' });
      submission = outcome.submission;
    }

    const flagged = submission!.flagged.map((answer) => answer.question).join(' | ');
    assert.match(flagged, /accounts and passwords/i, 'the unanswered-safely check is flagged');
    assert.equal(submission!.requestedAmountCents, null);
    assert.equal(submission!.item.status, 'awaiting-approval');
  });

  test('asks again when a photo request gets a text answer', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'laptop' });
    agent.handle(CUSTOMER, { text: 'Dell XPS 13, 2021, 16GB RAM' });
    const { replies } = agent.handle(CUSTOMER, { text: 'here it is' });
    assert.match(replies[0]!, /still need that as a photo/i);
  });

  /**
   * Playbook section 5, "Waiving a document".
   *
   * A required document used to block intake outright, which meant no
   * application could ever reach Lukas with one missing — and so his waiver
   * could never happen at all. He decides these one by one and cannot decide
   * about a file he never sees.
   */
  test('a document they genuinely do not have is carried to Lukas, not blocked', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'laptop' });
    agent.handle(CUSTOMER, { text: 'Dell XPS 13, 2021, 16GB RAM' });

    const { replies } = agent.handle(CUSTOMER, { text: "I don't have it yet" });

    assert.match(replies.join('\n'), /bring it with you/i);
    assert.match(replies.join('\n'), /still need it/i, 'the requirement does not move');
    assert.doesNotMatch(replies.join('\n'), /still need that as a photo/i, 'it moved on');
  });

  test('but it asks twice before accepting that', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'laptop' });
    agent.handle(CUSTOMER, { text: 'Dell XPS 13, 2021, 16GB RAM' });

    const first = agent.handle(CUSTOMER, { text: 'here it is' });
    assert.match(first.replies[0]!, /still need that as a photo/i);

    const second = agent.handle(CUSTOMER, { text: 'here it is' });
    assert.match(second.replies.join('\n'), /bring it with you/i, 'asking a fifth time produces nothing');
  });

  test('the gap reaches Lukas as outstanding', () => {
    const { final } = runFullIntake({ category: 'phone', variant: 'iPhone', withoutDocument: true });

    // Documents come after the figure now, so the gap reaches him in the
    // "details are in" message rather than the approval request.
    assert.match(
      final.ownerMessages!.join('\n'),
      /Look at these first:[\s\S]*police declaration of ownership/,
      'he is told which document is missing, so he can decide about it',
    );
  });

  test('a redelivered webhook message changes nothing', () => {
    agent.handle(CUSTOMER, { text: 'hi', providerMessageId: 'wamid.1' });
    const first = agent.handle(CUSTOMER, { text: 'phone', providerMessageId: 'wamid.2' });
    const replay = agent.handle(CUSTOMER, { text: 'phone', providerMessageId: 'wamid.2' });

    assert.ok(first.replies.length > 0);
    assert.deepEqual(replay.replies, []);
  });

  test('"restart" wipes the application and starts from the categories again', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    agent.handle(CUSTOMER, { text: 'phone' });
    const { replies } = agent.handle(CUSTOMER, { text: 'restart' });
    assert.match(replies.join('\n'), /starting again/i);

    const next = agent.handle(CUSTOMER, { text: 'TV' });
    assert.doesNotMatch(next.replies[0]!, /iPhone or Android/i);
  });

  test('after submitting, the customer is told it is with Lukas — not approved', () => {
    // Submitted, and our team has not replied yet.
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'phone' });
    agent.handle(CUSTOMER, { text: 'iPhone' });
    let outcome: IntakeOutcome = { replies: [] };
    for (let turn = 0; turn < 30 && !outcome.submission; turn += 1) {
      const last = store.messages(store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!.id).filter((m) => m.direction === 'out').at(-1)!.body;
      outcome = /screenshot|photo/i.test(last) ? agent.handle(CUSTOMER, { media: { content: photo() } })
        : /how much/i.test(last) ? agent.handle(CUSTOMER, { text: '3000' })
          : agent.handle(CUSTOMER, { text: /Reply \*yes\*/.test(last) ? 'yes' : 'iPhone 13 Pro, 256GB, good condition' });
    }
    assert.ok(outcome.submission);
    const { replies } = agent.handle(CUSTOMER, { text: 'any news?' });
    assert.match(replies[0]!, /with our team/i);
    assert.doesNotMatch(replies[0]!, /approved/i);
  });

  test('the remote inspection record keeps the answers and what is still outstanding', () => {
    const { submission } = runFullIntake({ category: 'phone', variant: 'iPhone' });
    const inspection = store.db
      .prepare('SELECT * FROM inspections WHERE item_id = ?')
      .get(submission.item.id) as { stage: string; results: string; outstanding: string; complete: number };

    assert.equal(inspection.stage, 'remote');
    assert.ok(JSON.parse(inspection.results).length > 0);
    assert.match(JSON.parse(inspection.outstanding).join(' | '), /IMEI|Activation Lock|fraud/i);
  });
});

/**
 * Knowing who you are talking to.
 *
 * All four of these were found by reading a real transcript rather than from a
 * failing assertion, which is why they are written down now.
 */
describe('who this is', () => {
  test('a new number is asked for a name, and it is kept', () => {
    const first = agent.handle(CUSTOMER, { text: 'hi' });
    assert.match(first.replies[0]!, /what is your name/i);

    introduce('aina shipanga');
    assert.equal(store.customerByPhone(CUSTOMER)!.name, 'Aina Shipanga');
  });

  test('the greeting is said once, not twice', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    const { replies } = introduce();

    const hellos = replies.join('\n').match(/this is Eppic Pawn Shop/g) ?? [];
    assert.equal(hellos.length, 0, 'they were greeted one message ago');
  });

  test('a returning number is greeted by name and never asked again', () => {
    runFullIntake({ category: 'phone', variant: 'iPhone' });
    const customer = store.customerByPhone(CUSTOMER)!;
    store.closeConversation(store.activeConversation(customer.id)!.id);

    const { replies } = agent.handle(CUSTOMER, { text: 'hi' });
    assert.match(replies[0]!, /Aina/);
    assert.doesNotMatch(replies.join('\n'), /what is your name/i);
  });

  test('"phone" is an item, not a person', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    const { replies } = agent.handle(CUSTOMER, { text: 'phone' });

    assert.match(replies[0]!, /your own name/i);
    assert.equal(store.customerByPhone(CUSTOMER)!.name, null, 'no customer called Phone');
  });

  test('it stops asking after two tries rather than blocking the conversation', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    agent.handle(CUSTOMER, { text: 'phone' });
    const { replies } = agent.handle(CUSTOMER, { text: '???' });

    // Two tries is enough: a nameless record is a small problem, an agent that
    // will not move on until it gets one is a much bigger one. And it kept the
    // phone they led with, so the item is not asked for a third time.
    assert.doesNotMatch(replies.join('\n'), /your own name/i);
    assert.match(replies.join('\n'), /iPhone or Android/i);
  });

  test('a second item replaces the first, rather than the first winning', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    agent.handle(CUSTOMER, { text: 'phone' });
    const { replies } = agent.handle(CUSTOMER, { text: 'laptop' });

    assert.match(replies.join('\n'), /processor, memory and storage/, "the laptop's description, not the phone's");
  });

  test('a name and an item in one message gives up both', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    const { replies } = agent.handle(CUSTOMER, { text: 'my name is Aina, I want to pawn my iPhone' });

    assert.equal(store.customerByPhone(CUSTOMER)!.name, 'Aina');
    // iPhone was named, so "iPhone or Android?" has already been answered.
    assert.doesNotMatch(replies.join('\n'), /iPhone or Android/i);
    assert.match(replies.join('\n'), /exactly what you have/i);
  });

  test('starting over does not make them a stranger again', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'phone' });

    const { replies } = agent.handle(CUSTOMER, { text: 'restart' });
    assert.doesNotMatch(replies.join('\n'), /what is your name/i);
    assert.match(replies.join('\n'), /Which one do you have/i);
  });
});

describe('"how much can I get?"', () => {
  test('the opening question is answered, not talked over', () => {
    const { replies } = agent.handle(CUSTOMER, { text: 'Hi, how much can I get for an iPhone 15?' });

    assert.match(replies.join('\n'), /can't give you a figure/i);
    assert.match(replies.join('\n'), /what is your name/i);
    assert.doesNotMatch(replies.join('\n'), /N\$\s?\d/);
  });

  test('and answered once, not again on the next message', () => {
    agent.handle(CUSTOMER, { text: 'Hi, how much can I get for an iPhone 15?' });
    const { replies } = introduce();

    assert.doesNotMatch(replies.join('\n'), /can't give you a figure/i, 'already answered');
    // The iPhone from the opening message is still known.
    assert.match(replies.join('\n'), /storage|condition/i);
  });

  test('an unknown item plus a price question is not a rejection', () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    const { replies } = agent.handle(CUSTOMER, { text: 'how much for a fridge?' });

    assert.doesNotMatch(replies.join('\n'), /don't take/i);
    assert.match(replies.join('\n'), /Which one do you have/i);
  });
});

describe('the finance check (the Spectra case)', () => {
  test('every customer is asked whether the item is on an account', () => {
    for (const category of rules.categories) {
      const plan = buildQuestionPlan(rules, category.slug);
      assert.match(covered(plan), /bought outright, not on an account/i, `${category.slug} never covers finance`);
      assert.match(customerReads(plan), /fully paid off, with no outstanding finance/i, `${category.slug} never asks about finance`);
    }
  });

  test('it is asked before any document is collected', () => {
    const questions = buildQuestionPlan(rules, 'phones', 'android').questions;
    const finance = questions.findIndex((question) => /fully paid off/i.test(question.ask));
    const firstDocument = questions.findIndex((question) => question.source === 'documents' && question.kind === 'photo');

    assert.ok(finance >= 0 && firstDocument >= 0);
    assert.ok(
      finance < firstDocument,
      'a "no, it is still on an account" must end the conversation before anyone photographs their ID',
    );
  });

  test('a requirement that is not a document is still asked, not dropped', () => {
    // The loader used to silently skip any section 5 line that matched no
    // photo pattern, which is how this check went missing in the first place.
    assert.match(covered(buildQuestionPlan(rules, 'laptops')), /bought outright/i);
  });

  test('a policy line is not turned into a question', () => {
    const asks = buildQuestionPlan(rules, 'phones', 'iphone').questions.map((question) => question.ask).join('\n');
    assert.doesNotMatch(asks, /required above|^policy/im, 'a threshold is a rule, not something to confirm');
  });

  test('Android is asked about financing locks specifically', () => {
    // Covered by the one plain question about locks, in the customer's words.
    const asks = covered(buildQuestionPlan(rules, 'phones', 'android'));

    assert.match(asks, /knox guard/i);
    assert.match(asks, /device administrator/i);
    assert.match(asks, /managed by your organisation/i);
  });

  test('an explanatory clause does not become its own question', () => {
    // "…, since an enrolled handset only asks for the financier's credentials"
    // is a reason, not a check. Splitting on it produced a nonsense question.
    const asks = buildQuestionPlan(rules, 'phones', 'android').questions.map((question) => question.ask).join('\n');
    assert.doesNotMatch(asks, /Can you confirm: (since|because)\b/i);
  });
});

/**
 * The description is what gets valued.
 *
 * Found by driving a car scenario where every prompt was answered "yes": Lukas
 * received an application reading "*Item:* yes" with a suggested loan of
 * N$1,612.50 against it, arrived at by asking the valuer what the word "yes"
 * is worth.
 */
describe('a description worth pricing', () => {
  const start = () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'car' });
  };

  test('a bare confirmation is not an item', () => {
    start();
    const { replies } = agent.handle(CUSTOMER, { text: 'yes' });

    assert.match(replies.join('\n'), /need a bit more than that/i);
    assert.deepEqual(store.db.prepare('SELECT * FROM items').all(), [], 'nothing was created to value');
  });

  test('nor is a sentence about something else', () => {
    start();
    agent.handle(CUSTOMER, { text: 'yes' });
    const { replies } = agent.handle(CUSTOMER, { text: 'I just need cash today' });
    assert.match(replies.join('\n'), /still not quite enough/i);
  });

  test('the second ask is worded differently from the first', () => {
    start();
    const first = agent.handle(CUSTOMER, { text: 'yes' }).replies.join('\n');
    const second = agent.handle(CUSTOMER, { text: 'sure' }).replies.join('\n');
    assert.notEqual(first, second, 'repeating a question verbatim reads as broken');
  });

  test('a real description gets through', () => {
    start();
    agent.handle(CUSTOMER, { text: 'Toyota Hilux 2016, 180000km, runs well' });

    const items = store.db.prepare('SELECT description FROM items').all() as { description: string }[];
    assert.equal(items.length, 1);
    assert.match(items[0]!.description, /Hilux/);
  });

  test('short is fine when it names a model', () => {
    // The bar is low on purpose: "ps5 1tb" is plenty to go and price.
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'console' });
    agent.handle(CUSTOMER, { text: 'ps5 1tb' });

    const items = store.db.prepare('SELECT description FROM items').all() as { description: string }[];
    assert.equal(items.length, 1, '"ps5 1tb" is a real answer and must not be rejected');
  });

  test('it gives up after three tries rather than trapping them', () => {
    start();
    agent.handle(CUSTOMER, { text: 'yes' });
    agent.handle(CUSTOMER, { text: 'sure' });
    const { replies } = agent.handle(CUSTOMER, { text: 'yes please' });

    assert.match(replies.join('\n'), /photo/i, 'the conversation moves on');
  });

  /**
   * Giving up must not turn the junk into the description. It used to: Lukas
   * received "*Item:* yes" with a suggested loan against it, because the
   * valuer had been asked what the word "yes" is worth.
   */
  test('what it gave up on is reported outstanding, not filed as an answer', () => {
    start();
    for (const junk of ['yes', 'sure', 'yes please']) agent.handle(CUSTOMER, { text: junk });

    // Photos still get collected, which creates the item with no description.
    let submission: IntakeSubmission | undefined;
    for (let turn = 0; turn < 40 && !submission; turn += 1) {
      const conversation = store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
      const last = store.messages(conversation.id).filter((m) => m.direction === 'out').at(-1)!.body;
      submission = (/photo/i.test(last)
        ? agent.handle(CUSTOMER, { media: { content: photo() } })
        : /how much are you hoping/i.test(last)
          ? agent.handle(CUSTOMER, { text: 'not sure' })
          : agent.handle(CUSTOMER, { text: 'yes' })
      ).submission;
    }

    assert.ok(submission, 'intake still completes');
    assert.equal(submission.item.description, '', 'nothing was invented to price');
    assert.match(
      submission.missing.map((question) => question.id).join(' '),
      /item-description/,
      'Lukas is told the description is still outstanding',
    );
  });
});

/**
 * The police declaration is a fallback — playbook section 5, 21 October 2026.
 *
 * It is only asked for where the customer cannot prove they own the item.
 * Sending somebody holding the original receipt to a police station is
 * friction for nothing, and it was being asked of everybody.
 */
describe('proof of ownership, and the declaration behind it', () => {
  const upToDocuments = () => {
    agent.handle(CUSTOMER, { text: 'hi' });
    introduce();
    agent.handle(CUSTOMER, { text: 'phone' });
    agent.handle(CUSTOMER, { text: 'iPhone' });

    // Everything up to the proof-of-ownership request.
    for (let turn = 0; turn < 40; turn += 1) {
      const conversation = store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
      const last = store.messages(conversation.id).filter((m) => m.direction === 'out').at(-1)!.body;
      if (/proof that the item is yours/i.test(last)) return;
      const outcome = /photo|screenshot/i.test(last) ? agent.handle(CUSTOMER, { media: { content: photo() } })
        : /exactly what you have/i.test(last) ? agent.handle(CUSTOMER, { text: 'iPhone 15, 128GB, good condition' })
          : /how much are you hoping/i.test(last) ? agent.handle(CUSTOMER, { text: '3000' })
            : agent.handle(CUSTOMER, { text: PAWN_OR_SELL.test(last) ? 'pawn' : 'yes' });
      // Documents come after the figure: our team approves, and the customer chooses to pawn it.
      if (outcome.submission) agent.offerMade(outcome.submission.conversationId);
    }
    assert.fail('never reached the proof-of-ownership request');
  };

  const everythingSaid = () => {
    const conversation = store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
    return store.messages(conversation.id).filter((m) => m.direction === 'out').map((m) => m.body).join('\n');
  };

  test('a receipt means the declaration is never asked for', () => {
    upToDocuments();
    agent.handle(CUSTOMER, { media: { content: photo() } });

    // The ownership question itself mentions the declaration as the fallback,
    // so this asserts on the request rather than the word.
    assert.doesNotMatch(
      everythingSaid(),
      /Please send a photo of the police declaration/i,
      'somebody with the receipt was sent to a police station',
    );
  });

  test('no receipt means the declaration is the fallback', () => {
    upToDocuments();
    agent.handle(CUSTOMER, { text: "I don't have a receipt for it" });

    assert.match(everythingSaid(), /Please send a photo of the police declaration/i);
  });

  test('it is asked second, not first', () => {
    upToDocuments();
    const said = everythingSaid();
    const ownership = said.search(/photo of your proof that the item is yours/i);
    const declaration = said.search(/Please send a photo of the police declaration/i);

    assert.ok(ownership >= 0, 'proof of ownership is asked');
    assert.ok(declaration === -1 || declaration > ownership, 'the fallback never comes first');
  });

  test('the question says what counts, and what to do without it', () => {
    upToDocuments();
    const asked = everythingSaid()
      .split('\n')
      .filter((line) => /proof that the item is yours|if you do not have any of those/i.test(line))
      .join('\n');

    assert.match(asked, /receipt/i);
    assert.match(asked, /proof of payment/i);
    assert.match(asked, /if you do not have any of those/i);
  });

  test('a complete application needs only one of the two', () => {
    upToDocuments();
    let final: IntakeOutcome = agent.handle(CUSTOMER, { media: { content: photo() } });
    for (let turn = 0; turn < 20 && !atBooking(final); turn += 1) {
      const conversation = store.activeConversation(store.customerByPhone(CUSTOMER)!.id)!;
      const last = store.messages(conversation.id).filter((m) => m.direction === 'out').at(-1)!.body;
      final = /photo/i.test(last)
        ? agent.handle(CUSTOMER, { media: { content: photo() } })
        : agent.handle(CUSTOMER, { text: 'yes' });
    }

    const said = store.db.prepare("SELECT body FROM messages WHERE direction = 'out' ORDER BY created_at DESC, rowid DESC LIMIT 3").all() as { body: string }[];
    assert.ok(atBooking(final), `intake completes without a police declaration; last said: ${said.map((row) => row.body.slice(0, 80)).join(' | ')}`);
    assert.doesNotMatch(final.ownerMessages!.join('\n'), /Still to come|Look at these first/, 'and nothing is reported outstanding');
    const item = store.db.prepare('SELECT id FROM items ORDER BY created_at DESC LIMIT 1').get() as { id: string };
    const kinds = store.photos(item.id).map((row) => row.kind);
    assert.ok(kinds.includes('ownership'));
    assert.ok(!kinds.includes('police-declaration'));
  });
});

/**
 * My own prose, asked of a customer.
 *
 * Writing an explanation into section 5 as bullets put two of its lines in
 * front of real customers as "Can you confirm: Lukas's end: he can approve
 * around it, once, on the record?". A `###` subsection is commentary.
 */
describe('commentary in the playbook is not a rule', () => {
  test('nothing from a subsection reaches the customer', () => {
    const asked = buildQuestionPlan(rules, 'phones', 'iphone').questions.map((question) => question.ask).join(' | ');

    assert.doesNotMatch(asked, /requirement stands/i);
    assert.doesNotMatch(asked, /approve around it/i);
    assert.doesNotMatch(asked, /\[decide\]/i);
    assert.doesNotMatch(asked, /Spectra lesson/i);
  });

  test('the real rules still come through', () => {
    assert.ok(rules.playbook.requirements.some((entry) => /^id\b/i.test(entry)));
    assert.ok(rules.playbook.requirements.some((entry) => /proof of ownership/i.test(entry)));
    assert.ok(rules.playbook.declarations.some((entry) => /bought outright/i.test(entry)));
    assert.equal(rules.playbook.declarations.length, 1, 'one confirmation, not three paragraphs of prose');
  });
});


/**
 * Which side of the counter a check belongs on.
 *
 * Found by printing every category's worksheet and reading it as the person
 * who has to sign it, which is what task 001 asked for. Two faults, opposite
 * directions, same root: the split was decided by whether a phrase happened
 * to appear in `IN_PERSON_ONLY`.
 *
 * The customer was asked, mandatorily, "Can you confirm: BIOS serial?",
 * "battery health?", "drive health?", "restart + battery-only test?" — none
 * of which a person can answer about their own laptop, and a "yes" to which
 * means nothing. Meanwhile the laptop worksheet had a single line on it, so
 * the bench checks were in the chat and not in the shop.
 */
describe('a check belongs to whoever can actually answer it', () => {
  const sheet = (slug: string, variant: string | null = null) =>
    buildQuestionPlan(rules, slug, variant).inPersonChecks.map((check) => check.text);
  const asked = (slug: string, variant: string | null = null) =>
    buildQuestionPlan(rules, slug, variant).questions.map((question) => question.ask).join('\n');

  test('a measurement is never put to the customer', () => {
    const laptops = asked('laptops');
    for (const nonsense of [/bios serial/i, /battery health/i, /drive health/i, /battery-only test/i, /exact model/i]) {
      assert.doesNotMatch(laptops, nonsense, 'the customer cannot answer this about their own machine');
    }
    assert.doesNotMatch(asked('consoles'), /serial and model verified against the box/i);
    assert.doesNotMatch(asked('phones', 'android'), /verified inside settings/i);
  });

  test('the measurements are on the worksheet instead, where somebody holds the thing', () => {
    const laptops = sheet('laptops');
    for (const bench of [/bios serial/i, /bitlocker/i, /battery health/i, /drive health/i, /battery-only test/i]) {
      assert.ok(laptops.some((line) => bench.test(line)), `missing from the laptop worksheet: ${bench}`);
    }
    // It had exactly one line before this change.
    assert.ok(laptops.length >= 8, `a laptop inspection is more than ${laptops.length} lines`);
  });

  test('a lock is asked early and checked again in the shop', () => {
    // Both halves matter. Asked remotely, a "no" ends it before the customer
    // has photographed their ID; checked in person, because the Spectra
    // handset was lost to an answer that was collected and believed.
    for (const [slug, variant, lock] of [
      ['laptops', null, /bios-locked laptops unlocked/i],
      ['tvs', null, /account\/login removed/i],
      ['phones', 'iphone', /activation lock/i],
      ['phones', 'android', /factory reset protection/i],
      ['phones', 'android', /knox guard/i],
    ] as [string, string | null, RegExp][]) {
      assert.match(covered(buildQuestionPlan(rules, slug, variant)), lock, `not asked: ${lock}`);
      assert.ok(sheet(slug, variant).some((line) => lock.test(line)), `not re-checked in person: ${lock}`);
    }
  });

  test('no check appears twice on one worksheet', () => {
    // The documents cross-reference each other — "20-30 minute load test
    // (already in the playbook)", "Smart TV only (per playbook)" — and a form
    // that asks the same thing twice teaches the person not to read it.
    for (const [slug, variant] of [['cars', null], ['phones', 'iphone'], ['phones', 'android'], ['laptops', null], ['tvs', null], ['consoles', null]] as [string, string | null][]) {
      const lines = sheet(slug, variant);
      assert.equal(new Set(lines).size, lines.length, `${slug} repeats a line verbatim`);
      assert.doesNotMatch(lines.join('\n'), /already in the playbook|per playbook/i, `${slug} keeps a cross-reference as its own line`);
    }
    const loadTests = sheet('consoles').filter((line) => /20-30 minute|demanding game/i.test(line));
    assert.equal(loadTests.length, 1, 'the console load test is one line, not two');
    const tvAccount = sheet('tvs').filter((line) => /account/i.test(line));
    assert.equal(tvAccount.length, 1, 'removing the TV account is one line, not two');
  });

  test('an unsettled rule carries its flag, not its raw marker', () => {
    const consoles = buildQuestionPlan(rules, 'consoles').inPersonChecks;
    const loadTest = consoles.find((check) => /demanding game/i.test(check.text))!;
    assert.doesNotMatch(loadTest.text, /\[decide/i, 'the page shows "(proposed rule)" from the flag instead');
    assert.ok(loadTest.text.startsWith('run a demanding game'), loadTest.text);
    assert.equal(loadTest.provisional, true, 'and the flag is still set, so the caveat is not lost');
  });

  test('a worksheet line is an instruction, not a question', () => {
    for (const [slug, variant] of [['cars', null], ['laptops', null], ['consoles', null]] as [string, string | null][]) {
      for (const line of sheet(slug, variant)) {
        assert.doesNotMatch(line, /^Can you confirm:/i, line);
      }
    }
  });
});

/**
 * The pictures Lukas asked for, 29 October 2026.
 *
 * "People are going to send multiple pictures about phones and so on. We need
 * to get those pictures... especially for the back of the TV. And some
 * pictures for the phones — screenshots showing battery life."
 *
 * Before this, every category asked for the same single "clear photo of the
 * item itself" and nothing else. Worse, a customer who sent four pictures of
 * a TV had the second one — the back label carrying the model and serial —
 * stored as the **box** photo, because the agent hands any incoming photo to
 * whichever photo question is pending. Nothing was lost and the labels were
 * wrong, which is the worse failure: the approval message and the "ready for
 * the office" list both count photos by kind, so an item with no box photo
 * looked complete.
 */
describe('detail photos are asked for by name', () => {
  const photoKinds = (slug: string, variant: string | null = null) =>
    buildQuestionPlan(rules, slug, variant).questions.filter((q) => q.kind === 'photo').map((q) => q.photoKind);

  test('the playbook supplies them per category', () => {
    assert.deepEqual(rules.detailPhotosFor('tvs').map((p) => p.kind), ['back-label', 'screen-on']);
    assert.deepEqual(rules.detailPhotosFor('laptops').map((p) => p.kind), ['specs-screen', 'underside-label']);
    assert.ok(rules.detailPhotosFor('phones').some((p) => p.kind === 'battery'), 'the battery screenshot he named');
    assert.match(rules.detailPhotosFor('tvs')[0]!.ask, /back of the TV/i);
    assert.match(rules.detailPhotosFor('phones').find((p) => p.kind === 'battery')!.ask, /battery health/i);
  });

  test('they are asked after the item photo and before the documents', () => {
    // The customer is still holding the item when asked about the item; the
    // ID and the receipt are a different errand.
    const kinds = photoKinds('tvs');
    assert.deepEqual(kinds.slice(0, 3), ['item', 'back-label', 'screen-on']);
    assert.ok(kinds.indexOf('back-label') < kinds.indexOf('id'));
    assert.ok(kinds.indexOf('screen-on') < kinds.indexOf('ownership'));
  });

  test('a one-off outside the five categories is asked for none', () => {
    // The agent cannot know what the details of an unfamiliar thing are, so
    // it takes the general photo and Lukas looks at it himself.
    assert.deepEqual(rules.detailPhotosFor(OTHER), []);
    const generic = ['item', 'box', 'id', 'ownership', 'police-declaration'];
    assert.deepEqual(photoKinds(OTHER).filter((kind) => !generic.includes(kind ?? '')), []);
  });

  test('the detail-photo subsection does not become screening checks', () => {
    // It is written in section 6 in exactly the shape the checklist parser
    // reads — a bold category heading with bullets under it. Without the cut
    // at the first `###`, "send a screenshot of the battery health screen"
    // becomes a worksheet line for the hire and a yes/no question to the
    // customer about a photo they had already sent.
    for (const slug of ['tvs', 'laptops', 'phones', 'consoles', 'cars']) {
      const checks = rules.checklistFor(slug).map((c) => c.text).join('\n');
      assert.doesNotMatch(checks, /screenshot|back-label|specs-screen|underside-label|odometer|vin-plate/i, slug);
    }
    const asked = buildQuestionPlan(rules, 'tvs').questions.filter((q) => q.kind === 'confirm').map((q) => q.ask).join('\n');
    assert.doesNotMatch(asked, /screenshot|back of the TV/i);
  });
});

describe('several pictures in a row', () => {
  let n = 0;
  const send = (text?: string, withPhoto = false) =>
    agent.handle(CUSTOMER, { text, providerMessageId: `wamid.burst-${++n}`,
      ...(withPhoto ? { media: { content: photo() } } : {}) });
  const kinds = () => {
    const item = store.db.prepare('SELECT id FROM items ORDER BY created_at DESC LIMIT 1').get() as { id: string };
    return store.photos(item.id).map((p) => p.kind);
  };

  const startATv = () => {
    send('hello');
    send('Aina');
    send('I want to pawn my TV');
    send('Samsung 55 inch 4K Smart TV, model UA55AU8000, good condition');
  };

  test('the back label is stored as the back label, not as the box', () => {
    startATv();
    // Before the figure: the item, then its detail photos in the playbook's
    // order (section 6). Each picture is filed as the one asked for.
    send(undefined, true);
    send(undefined, true);
    send(undefined, true);
    assert.deepEqual(kinds(), ['item', 'back-label', 'screen-on']);
    // The bug this replaces: the second picture became the box photo, so an
    // item with no box looked like an item with one.
    assert.ok(!kinds().includes('box'), 'no box photo was sent, so none is recorded');
  });

  test('pictures beyond the ones asked for are kept as extras, never relabelled', () => {
    startATv();
    for (let i = 0; i < 6; i += 1) send(undefined, true);
    const stored = kinds();
    // The three asked for before the figure, in order; the rest are extras.
    assert.deepEqual(stored.slice(0, 3), ['item', 'back-label', 'screen-on']);
    assert.ok(stored.slice(3).every((kind) => kind === 'extra'), stored.join(', '));
    assert.equal(stored.filter((kind) => kind === 'item').length, 1, 'only the picture asked for as the item becomes it');
  });

  test('an extra picture never leaves the customer without a prompt', () => {
    // The whole point. An earlier version of this acknowledged extras and
    // said nothing else, so a customer sending a burst was left with no idea
    // what was wanted next — worse than repeating a prompt they have read.
    startATv();
    for (let i = 0; i < 4; i += 1) send(undefined, true);
    for (let i = 0; i < 8; i += 1) {
      const out = send(undefined, true);
      assert.ok(out.replies.length > 0, 'something comes back');
      assert.match(out.replies.join('\n'), /Reply \*yes\*|send|photo of|hoping to borrow/i,
        `reply ${i} carries the pending question: ${out.replies.join(' | ')}`);
    }
  });

  test('extras are bounded, and the conversation still moves afterwards', () => {
    startATv();
    for (let i = 0; i < 40; i += 1) send(undefined, true);
    const extras = kinds().filter((kind) => kind === 'extra').length;
    assert.ok(extras <= 12, `kept ${extras} extras; a customer holding down send must not fill the disk`);
    const out = send(undefined, true);
    assert.match(out.replies.join('\n'), /plenty of pictures/i);
    assert.match(out.replies.join('\n'), /Reply \*yes\*|send|photo of|hoping to borrow/i, 'and still says what is needed');
  });
});

/**
 * "Not sure" is told where to look, once.
 *
 * Lukas, 30 October 2026: "If they are not sure, most of this can be
 * verified, or they can be guided how to check. If they still can't, then we
 * can just give an estimated value, and then we'll say we'll give a solid
 * amount when you come, after we've checked that particular thing."
 *
 * The hints are in playbook section 6 so he can reword them. Asked once more
 * and then carried — the same shape as a document the customer does not have
 * yet, because somebody who genuinely cannot tell is not helped by being
 * asked a third time.
 */
describe('a customer who does not know', () => {
  let n = 0;
  const send = (text?: string, withPhoto = false) =>
    agent.handle(CUSTOMER, { text, providerMessageId: `wamid.unsure-${++n}`,
      ...(withPhoto ? { media: { content: photo() } } : {}) });

  /** Drives the conversation to a named confirm question and stops there. */
  function upTo(pattern: RegExp, item = 'iPhone', description = 'iPhone 13 Pro, 256GB, good condition'): string {
    send('hello');
    send('Aina');
    send(item);
    let last = send(description);
    for (let turn = 0; turn < 30; turn += 1) {
      const asked = last.replies.join(' ');
      if (pattern.test(asked)) return asked;
      // Past the price phase: our team approves, and the "yes" below is the customer going ahead.
      if (last.submission) agent.offerMade(last.submission.conversationId);
      last = /send|screenshot|photo of/i.test(asked) ? send(undefined, true) : send(/how much are you hoping/i.test(asked) ? '3000' : PAWN_OR_SELL.test(asked) ? 'pawn' : 'yes');
    }
    throw new Error(`never reached ${pattern}`);
  }

  // One plain question about locks covers iCloud, Find My, the Apple ID and
  // Activation Lock, so a customer who is not sure gets every approved hint
  // for those checks at once (playbook section 6, "How to check").
  test('the first "not sure" gets the playbook hint and the question again', () => {
    upTo(/accounts and passwords/i);
    const reply = send('not sure').replies.join('\n');

    assert.match(reply, /here is how to check/i);
    assert.match(reply, /online activation/, 'the approved safe hint from playbook section 6');
    assert.match(reply, /informed consent/);
    assert.match(reply, /Find My/, 'each covered check brings its own hint');
    assert.match(reply, /accounts and passwords/, 'and the question again, so they can answer it');
    assert.match(reply, /check it for you when you bring the item in/i, 'and a way out');
  });

  test('the second "not sure" is carried, not asked a third time', () => {
    upTo(/accounts and passwords/i);
    send('not sure');
    const reply = send('not sure').replies.join('\n');

    assert.doesNotMatch(reply, /how to check/i, 'the same hint twice helps nobody');
    assert.doesNotMatch(reply, /accounts and passwords/, 'the conversation has moved on');
  });

  test('a question with no hint is carried straight away', () => {
    // No hint in the document means the question behaves exactly as it did
    // before any of this existed. A console's account and factory-reset
    // checks have no matching phrase in section 6's list.
    const asked = upTo(/accounts and passwords/i, 'console', 'PS5 disc edition, 825GB, two controllers');
    const plan = buildQuestionPlan(rules, 'consoles');
    const lock = plan.questions.find((question) => question.id === 'topic-accounts')!;
    assert.equal(
      rules.playbook.howToCheck.filter((hint) => [lock.ask, ...(lock.about ?? [])].join(' ').toLowerCase().includes(hint.phrase)).length,
      0,
      'the fixture only works while this question really has no hint',
    );
    assert.match(asked, /accounts and passwords/i);
    const reply = send('not sure').replies.join('\n');
    assert.doesNotMatch(reply, /how to check/i);
    assert.doesNotMatch(reply, /accounts and passwords/i, 'the conversation moves on');
  });
});

/**
 * Lukas changing the terms himself.
 *
 * He asked on 24 November 2026 how he would make the system require a new
 * document. That is a question a non-programmer should be able to answer by
 * editing his own document, and for confirmations he already could. For
 * documents he could not, and the failure was silent in the worst way: a new
 * line in section 5 reached the agreement under "what the customer provides",
 * no question was generated, so the dashboard had nothing outstanding to
 * chase and the agent never asked. A term the shop promised and never
 * collected.
 */
describe('a document added to the playbook is actually asked for', () => {
  const withRequirements = (extraDocument: string, extraConfirmation?: string) => {
    const source = readFileSync(defaultRulesPaths().playbook, 'utf8');
    let edited = source.replace(
      '- Police declaration of ownership: only if there is no proof of ownership',
      `- Police declaration of ownership: only if there is no proof of ownership\n- ${extraDocument}`,
    );
    if (extraConfirmation) {
      edited = edited.replace(
        '- Bought outright, not on an account or payment plan',
        `- Bought outright, not on an account or payment plan\n- ${extraConfirmation}`,
      );
    }
    const path = join(mkdtempSync(join(tmpdir(), 'eppic-terms-')), 'playbook.md');
    writeFileSync(path, edited);
    return loadRules({ playbook: path, architecture: defaultRulesPaths().architecture });
  };

  test('a new document gets its own photo request and its own kind', () => {
    const edited = withRequirements('Proof of address: a utility bill or a bank statement, under three months old');
    const photos = buildQuestionPlan(edited, 'phones', 'iphone').questions.filter((q) => q.kind === 'photo');

    const asked = photos.find((question) => question.photoKind === 'proof-of-address');
    assert.ok(asked, `no request was generated: ${photos.map((p) => p.photoKind).join(', ')}`);
    assert.match(asked.ask, /Please send a photo of your proof of address/);
    assert.match(asked.ask, /utility bill/, 'his own explanation reaches the customer');
    assert.equal(asked.optional, false, 'a document he listed is required, like the others');
  });

  test('the kind survives him rewording the explanation after the colon (or the old dash)', () => {
    // Otherwise photos already stored under the old kind would be orphaned.
    const first = withRequirements('Proof of address: a utility bill, under three months old');
    const second = withRequirements('Proof of address — a bank statement or a municipal bill, recent');
    const kindOf = (rules: ReturnType<typeof loadRules>) =>
      buildQuestionPlan(rules, 'phones', 'iphone').questions.find((q) => /address/i.test(q.ask))?.photoKind;

    assert.equal(kindOf(first), 'proof-of-address');
    assert.equal(kindOf(second), 'proof-of-address');
  });

  test('the hand-written entries still win, because they say more', () => {
    // The police declaration is skipped once proof of ownership is in, and
    // says "say so and I will ask instead". A derived ask cannot know that.
    const plan = buildQuestionPlan(rules, 'phones', 'iphone');
    const declaration = plan.questions.find((q) => q.photoKind === 'police-declaration')!;
    assert.equal(declaration.unlessPhoto, 'ownership');
    assert.match(plan.questions.find((q) => q.photoKind === 'ownership')!.ask, /say so and I will ask/i);
  });

  test('a new confirmation is asked with no code change at all', () => {
    const edited = withRequirements(
      'Proof of address — a utility bill',
      'The item has never been reported to an insurer as lost or stolen',
    );
    const plan = buildQuestionPlan(edited, 'phones', 'iphone');
    // Covered, and asked in the customer's words through the shared layer.
    assert.match(covered(plan), /The item has never been reported to an insurer/);
    assert.match(customerReads(plan), /free of any report as lost or stolen/);
  });

  test('a new document is chased on the dashboard until it arrives', () => {
    // The point of the fix: outstanding means outstanding, so the gap is
    // visible rather than quietly absent.
    const edited = withRequirements('Proof of address — a utility bill');
    const ids = buildQuestionPlan(edited, 'phones', 'iphone').questions.map((q) => q.id);
    assert.ok(ids.includes('document-proof-of-address'), ids.join(', '));
  });
});
