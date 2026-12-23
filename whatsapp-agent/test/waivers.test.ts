/**
 * Waiving a document — playbook section 5.
 *
 * Lukas's rule, 21 October 2026, and the two ends of it are deliberately
 * different. The customer's end never moves: every document is always asked
 * for, always listed, and nobody is ever told they do not need it. His end
 * can: where he knows the person he may approve the file anyway, once, on the
 * record.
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
import { DashboardQuery } from '../src/dashboard/index.ts';
import { outstandingFor } from '../src/requirements.ts';
import { png } from './support/png-fixture.ts';
import { InspectionQueue } from '../src/inspection/queue.ts';
import { referenceFor } from '../src/reference.ts';

const rules = loadRules();
const OWNER = '+264811110000';
const CUSTOMER = '+264811000040';

let store: Store;
let transport: MemoryTransport;
let router: AgentRouter;
let dash: DashboardQuery;
let counter = 0;

beforeEach(() => {
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-waive-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  });
  transport = new MemoryTransport();
  router = new AgentRouter({
    store, rules, transport, ownerPhone: OWNER,
    valuator: { async estimate() { return [{ source: 'Marketplace', amountCents: 900_000 }]; } },
  });
  dash = new DashboardQuery(store, rules);
});

afterEach(() => store.close());

const say = (from: string, text?: string, mediaId?: string) => {
  if (mediaId) transport.media.set(mediaId, { content: png({ width: 2, height: 2 }), mimeType: 'image/png', extension: 'png' });
  return router.handle({ from, messageId: `m${++counter}`, type: mediaId ? 'image' : 'text', text, mediaId });
};

/**
 * Answers whatever was asked last until `done` matches. No receipt, so the
 * police declaration becomes the fallback (section 5) — and, unless `proof`
 * says otherwise, they have not been to the station either.
 */
async function answerUntil(done: RegExp, proof: 'receipt' | 'declaration' | 'none' = 'none'): Promise<void> {
  for (let turn = 0; turn < 45; turn += 1) {
    const last = transport.to(CUSTOMER).at(-1) ?? '';
    if (done.test(last)) return;
    if (/proof of ownership|proof that the item is yours/i.test(last) && proof !== 'receipt') await say(CUSTOMER, "I don't have a receipt for it");
    else if (/police declaration/i.test(last) && proof === 'none') await say(CUSTOMER, 'I have not been to the police station yet');
    else if (/photo|screenshot/i.test(last)) await say(CUSTOMER, undefined, `md${++counter}`);
    else if (/how much are you hoping/i.test(last)) await say(CUSTOMER, 'not sure');
    else if (/exactly what you have/i.test(last)) await say(CUSTOMER, 'iPhone 15, 128GB, box, battery 95%');
    else await say(CUSTOMER, 'yes');
  }
  assert.fail(`never reached ${done}`);
}

/**
 * An intake where the police declaration never arrives. Price first, then
 * the rest (Lukas, 10 December 2026): `price` stops when the application
 * reaches him; `all` has him approve, the customer go ahead, and the
 * documents — or their absence — come in.
 */
async function intakeWithoutTheDeclaration(through: 'price' | 'all' = 'price', proof: 'receipt' | 'declaration' | 'none' = 'none'): Promise<void> {
  await say(CUSTOMER, 'hi');
  await say(CUSTOMER, 'Aina Shipanga');
  await say(CUSTOMER, 'iPhone 15, 128GB, box included, battery health 95%');
  await answerUntil(/sent your application/i, proof);
  if (through === 'price') return;
  await say(OWNER, 'APPROVE');
  await say(CUSTOMER, 'Pawn it');
  // Every detail in (or said to be still needed), and asked office or collection.
  await answerUntil(/Which would you prefer/, proof);
}

/** The office, the second day offered, at 11 — inside the hours on any open day. */
/** The office is a walk-in (Lukas, 11 December 2026): the bring list comes with it. */
async function bookAVisit(): Promise<void> {
  await say(CUSTOMER, "I'll bring it in");
}

const itemId = () => (store.db.prepare('SELECT id FROM items LIMIT 1').get() as { id: string }).id;

/**
 * Approved, item in, inspected — the state the second gate decides from.
 *
 * These tests used to stop at `APPROVE`, because approval was the last gate
 * and waiving happened there. Lukas moved the agreement to the end of the
 * process on 30 October: approving in principle now happens before the item
 * is even in the shop, so a document still outstanding at that point is not
 * something he has decided about, it is something that has not happened
 * yet. A gap is only his call once the item has been seen — so that is
 * where the waiver is recorded, and where these tests now look.
 */
async function readyForTheGate(): Promise<string> {
  await intakeWithoutTheDeclaration('all');

  const approval = store.db
    .prepare("SELECT id FROM approvals WHERE status = 'approved' ORDER BY decided_at DESC LIMIT 1")
    .get() as { id: string };
  const reference = referenceFor(approval.id);

  await say(OWNER, `RECEIVED ${reference}`);
  const hire = store.ensureUser({ name: 'Petrus Haufiku', phone: '+264811112222', role: 'inspector' });
  const queue = new InspectionQueue(store, rules);
  const job = queue.waiting()[0]!;
  queue.claim(job.id, hire);
  queue.submit({
    jobId: job.id,
    user: hire,
    results: queue.worksheet(job.id).map((line) => ({ checkId: line.checkId, text: line.text, answer: 'pass' as const, note: '' })),
    findings: 'Checked, all good.',
  });
  return reference;
}

describe('the customer end never moves', () => {
  test('the document is still asked for, and said to be needed', async () => {
    await intakeWithoutTheDeclaration('all');
    const said = transport.to(CUSTOMER).join('\n');

    assert.match(said, /photo of the police declaration/i, 'it was asked');
    assert.match(said, /still needed/i, 'and never waived to their face');
    assert.doesNotMatch(said, /you don'?t need(?! an appointment)/i);
    assert.doesNotMatch(said, /not required/i);
  });

  test('and after approval they are still told to bring it', async () => {
    // The bring list comes with the agreed visit (process spec 01, step G).
    await intakeWithoutTheDeclaration('all');
    await bookAVisit();

    // Still told to bring proof — never told it is not needed. At this value
    // (N$9,000, over the N$5,000 line) the proof has to be the receipt or a
    // settlement letter, and a police declaration is said plainly not to be
    // enough on its own.
    const told = transport.to(CUSTOMER).at(-1)!;
    assert.match(told, /Your ID/);
    assert.match(told, /original receipt — or a settlement letter/i);
    assert.match(told, /police declaration is not enough/i);
  });

  test('an honest "I have not been to the police station" is not a theft report', async () => {
    await intakeWithoutTheDeclaration('all');

    // It used to escalate: the bare word "police" fired the ownership trigger,
    // so a customer doing exactly what the checklist asked was handed to Lukas
    // as a possible thief.
    assert.doesNotMatch(transport.to(OWNER).join('\n'), /Someone needs you/);
    assert.match(transport.to(OWNER).at(-1)!, /the remaining details are in/);
  });
});

/**
 * Playbook section 5: the police declaration is the fallback for a customer
 * who cannot prove ownership — never a second document on top of the proof.
 */
describe('what they are told to bring after approval', () => {
  async function intake(options: { proof: 'receipt' | 'declaration' | 'none'; marketCents: number }): Promise<string> {
    router = new AgentRouter({
      store, rules, transport, ownerPhone: OWNER,
      valuator: { async estimate() { return [{ source: 'Marketplace', amountCents: options.marketCents }]; } },
    });
    // The documents come after the figure, so what to bring is settled once
    // they are in — and said with the agreed visit (process spec 01, step G).
    await intakeWithoutTheDeclaration('all', options.proof);
    await bookAVisit();
    return transport.to(CUSTOMER).at(-1)!;
  }

  test('a customer who sent proof of ownership is not sent to the police', async () => {
    const told = await intake({ proof: 'receipt', marketCents: 400_000 });
    assert.match(told, /original of the proof of ownership you sent/i);
    assert.doesNotMatch(told, /police/i);
  });

  test('above the line, the receipt they sent is what they bring', async () => {
    const told = await intake({ proof: 'receipt', marketCents: 900_000 });
    assert.match(told, /original receipt \(or settlement letter\) you sent/i);
    assert.doesNotMatch(told, /police/i);
  });

  test('a customer with no proof who sent a declaration brings the declaration', async () => {
    const told = await intake({ proof: 'declaration', marketCents: 400_000 });
    assert.match(told, /police declaration of ownership you sent/i);
  });

  test('a customer with neither is told the proof first, the declaration only as the fallback', async () => {
    const told = await intake({ proof: 'none', marketCents: 400_000 });
    assert.match(told, /Proof of ownership — the receipt, invoice or proof of payment\. Only if you have none of those, a police declaration/i);
  });

  test('the ID is always on the list — and for a phone, no certified copy', async () => {
    const told = await intake({ proof: 'receipt', marketCents: 400_000 });
    assert.match(told, /Your ID, so we can match it to the photo you sent/);
    assert.doesNotMatch(told, /certified/i, 'clear photos are enough for ordinary items');
  });
});

describe('his end', () => {
  // Before he releases anything: documents are collected after the figure,
  // so the gap reaches him in the "details are in" message, ahead of the
  // inspection and the RELEASE that is the decision about it.
  test('the gap reaches him before he decides', async () => {
    await intakeWithoutTheDeclaration('all');
    const sent = transport.to(OWNER).at(-1)!;

    assert.match(sent, /Look at these first:/);
    assert.match(sent, /police declaration/i);
    assert.deepEqual(
      outstandingFor(store, rules, itemId()).documents.sort(),
      ['police declaration', 'proof of ownership'],
      'no receipt and no declaration is two gaps, not one',
    );
  });

  test('releasing records what he went ahead without, with his name on it', async () => {
    const reference = await readyForTheGate();
    await say(OWNER, `RELEASE ${reference}`);

    const waivers = store.waivers(itemId());
    assert.deepEqual(
      waivers.map((waiver) => waiver.label).sort(),
      ['police declaration', 'proof of ownership'],
    );

    const trail = store.auditTrail('item', itemId()).map((entry) => entry.action);
    assert.ok(trail.includes('requirements.waived'), `audited: ${trail.join(', ')}`);
  });

  test('and he is told plainly what he just did', async () => {
    const reference = await readyForTheGate();
    await say(OWNER, `RELEASE ${reference}`);

    const confirmation = transport.to(OWNER).join('\n');
    assert.match(confirmation, /And without/i);
    assert.match(confirmation, /police declaration/i);
    assert.match(confirmation, /your call/i);
  });

  test('approving in principle claims no decision about what is outstanding', async () => {
    // The old behaviour produced a sixteen-line "you approved this without"
    // list at approval time, naming every photo and fraud check as something
    // he had decided to go without — before the item was in the shop. A
    // warning that long is one nobody reads, and it was not true.
    await intakeWithoutTheDeclaration();
    await say(OWNER, 'APPROVE');

    assert.deepEqual(store.waivers(itemId()), [], 'nothing is waived at the first gate');
    const confirmation = transport.to(OWNER).at(-1)!;
    assert.doesNotMatch(confirmation, /approved this without/i);
    assert.match(confirmation, /still outstanding/i, 'counted, as the normal state of an application');
    assert.match(confirmation, /before you release/i);
  });

  test('a complete file produces no waiver and no note', async () => {
    await say(CUSTOMER, 'hi');
    await say(CUSTOMER, 'Aina Shipanga');
    await say(CUSTOMER, 'iPhone 15, 128GB, box included, battery 95%');
    for (let turn = 0; turn < 45; turn += 1) {
      const last = transport.to(CUSTOMER).at(-1) ?? '';
      if (/sent your application/i.test(last)) break;
      if (/photo/i.test(last)) await say(CUSTOMER, undefined, `md${++counter}`);
      else if (/how much are you hoping/i.test(last)) await say(CUSTOMER, 'not sure');
      else if (/exactly what you have/i.test(last)) await say(CUSTOMER, 'iPhone 15, 128GB, box');
      else await say(CUSTOMER, 'yes');
    }
    await say(OWNER, 'APPROVE');

    assert.deepEqual(store.waivers(itemId()), []);
    assert.doesNotMatch(transport.to(OWNER).at(-1)!, /approved this without/i);
  });

  test('it is about that item, not about that customer', async () => {
    await intakeWithoutTheDeclaration();
    await say(OWNER, 'APPROVE');

    // The same person comes back with something else. The waiver does not
    // follow them — the playbook is explicit that it does not carry.
    const second = store.createItem({
      customerId: store.customerByPhone(CUSTOMER)!.id,
      categorySlug: 'phones',
      variant: 'iphone',
      description: 'iPhone 12',
    });
    assert.deepEqual(store.waivedFor(second.id), [], 'the next loan starts clean');
  });
});

describe('the dashboard stops chasing it', () => {
  test('a waived document moves them to ready for the office', async () => {
    const before = dash.read();
    assert.equal(before.awaitingDecision.length, 0, 'nothing is pending before the intake runs');

    const reference = await readyForTheGate();
    await say(OWNER, `RELEASE ${reference}`);

    const after = dash.read();
    assert.equal(after.missingDocuments.length, 0, 'he decided; it is not a chase any more');
    assert.equal(after.readyForTheOffice.length, 1);
  });

  test('but it is shown, not hidden', async () => {
    const reference = await readyForTheGate();
    await say(OWNER, `RELEASE ${reference}`);

    const ready = dash.read().readyForTheOffice[0]!;
    assert.deepEqual(
      ready.waived.sort(),
      ['police declaration', 'proof of ownership'],
      'the gaps stay visible with his name on them',
    );
    assert.deepEqual(ready.missingDocuments, []);
  });

  test('declining waives nothing', async () => {
    await intakeWithoutTheDeclaration();
    await say(OWNER, 'DECLINE no paperwork');

    assert.deepEqual(store.waivers(itemId()), []);
  });
});
