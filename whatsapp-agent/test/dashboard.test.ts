/**
 * The dashboard — the three lists Lukas asked for by name: what is
 * outstanding today, what documents are still missing, and who has been
 * through the pre-screen with everything uploaded and is now only expected to
 * walk into the office.
 *
 * The hard property is the last one. "Ready for the office" sends somebody
 * across Windhoek, so a row on it must mean there is genuinely nothing left
 * to chase.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey, type User } from '../src/store/index.ts';
import { AgentRouter } from '../src/router.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { ContractService } from '../src/contract/index.ts';
import { DashboardQuery } from '../src/dashboard/index.ts';
import { dashboardPage } from '../src/web/dashboard.ts';
import { InspectionQueue } from '../src/inspection/queue.ts';
import { VisitBook } from '../src/visits/index.ts';

const rules = loadRules();
const OWNER = '+264811110000';

let store: Store;
let transport: MemoryTransport;
let router: AgentRouter;
let dash: DashboardQuery;
let lukas: User;
let staff: User;
let counter = 0;

beforeEach(() => {
  const media = {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-dash-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  };
  store = new Store(':memory:', media);
  transport = new MemoryTransport();
  router = new AgentRouter({
    store, rules, transport, ownerPhone: OWNER,
    valuator: { async estimate() { return [{ source: 'Marketplace', amountCents: 900_000 }]; } },
    contracts: new ContractService(store, rules, { baseUrl: 'https://eppic.na' }),
  });
  dash = new DashboardQuery(store, rules);
  lukas = store.owner()!;
  staff = store.ensureUser({ name: 'Petrus Haufiku', phone: '+264811112222', role: 'inspector' });
});

afterEach(() => store.close());

const say = (from: string, text?: string, mediaId?: string) =>
  router.handle({ from, messageId: `m${++counter}`, type: mediaId ? 'image' : 'text', text, mediaId });

/** A customer who answers everything properly, through to submission. */
async function completeIntake(phone: string, name: string, item: string): Promise<void> {
  await say(phone, 'hi');
  await say(phone, name);
  await say(phone, item);
  for (let turn = 0; turn < 45; turn += 1) {
    const last = transport.to(phone).at(-1) ?? '';
    if (/sent your application/i.test(last)) return;
    if (/photo/i.test(last)) await say(phone, undefined, `md${++counter}`);
    else if (/how much are you hoping/i.test(last)) await say(phone, 'not sure');
    else if (/exactly what you have/i.test(last)) await say(phone, item);
    else await say(phone, 'yes');
  }
}

/** Gives the item and the description, then stops. Documents outstanding. */
async function startedButStalled(phone: string, name: string, item: string): Promise<void> {
  await say(phone, 'hi');
  await say(phone, name);
  await say(phone, item);
  await say(phone, item);
}

describe('what is outstanding today', () => {
  test('an empty day reads as empty, not as broken', () => {
    const today = dash.read();

    assert.deepEqual(today.awaitingDecision, []);
    assert.deepEqual(today.readyForTheOffice, []);
    assert.deepEqual(today.missingDocuments, []);
    assert.equal(today.today.started, 0);
    assert.equal(today.book.activeLoans, 0);
  });

  test('a submitted application is waiting on Lukas, with its reference', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed, battery 95%');
    const today = dash.read();

    assert.equal(today.awaitingDecision.length, 1);
    assert.equal(today.awaitingDecision[0]!.customerName, 'Aina Shipanga');
    assert.match(today.awaitingDecision[0]!.description, /iPhone 15/);
    assert.match(today.awaitingDecision[0]!.reference!, /^[A-Z][A-Z0-9]{3}$/, 'quotable back at him');
    assert.equal(today.today.started, 1);
  });

  test('a smartwatch waiting on his yes or no shows separately', async () => {
    await say('+264811000035', 'hello');
    await say('+264811000035', 'Johannes Amutenya');
    await say('+264811000035', 'an Apple Watch Series 9, boxed');
    await say('+264811000035', 'an Apple Watch Series 9, boxed');

    const today = dash.read();
    assert.equal(today.awaitingCategoryAnswer.length, 1);
    assert.match(today.awaitingCategoryAnswer[0]!.description, /Apple Watch/);
    assert.equal(today.awaitingCategoryAnswer[0]!.customerName, 'Johannes Amutenya');
  });

  test('a thread the agent stepped back from shows who has it', async () => {
    await say('+264811000036', 'hi');
    await say('+264811000036', 'Frans Uushona');
    await say('+264811000036', "I can't pay my loan this month, can I extend?");

    let today = dash.read();
    assert.equal(today.waitingOnAPerson.length, 1);
    assert.equal(today.waitingOnAPerson[0]!.heldByName, null, 'escalated, nobody on it yet');

    await say(OWNER, 'TAKE +264811000036');
    today = dash.read();
    assert.equal(today.waitingOnAPerson[0]!.heldByName, 'Lukas');
  });

  test('inspections waiting in the shop are counted', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed');
    const itemId = (store.db.prepare('SELECT id FROM items LIMIT 1').get() as { id: string }).id;
    new InspectionQueue(store, rules).open({ itemId, actor: lukas.id });

    assert.deepEqual(dash.read().inspections, { waiting: 1, inHand: 0 });
  });
});

describe('ready for the office', () => {
  test('approved with everything in means exactly that', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed, battery 95%');
    await say(OWNER, 'APPROVE');
    // Price first: they choose to pawn it, and the documents come in after the
    // figure, until they are asked which day suits.
    await say('+264811000031', 'Pawn it');
    for (let turn = 0; turn < 30 && !/Which would you prefer/.test(transport.to('+264811000031').at(-1) ?? ''); turn += 1) {
      if (/photo|screenshot/i.test(transport.to('+264811000031').at(-1) ?? '')) await say('+264811000031', undefined, `md${++counter}`);
      else await say('+264811000031', 'yes');
    }

    const today = dash.read();
    assert.equal(today.readyForTheOffice.length, 1);
    assert.equal(today.readyForTheOffice[0]!.customerName, 'Aina Shipanga');
    assert.deepEqual(today.readyForTheOffice[0]!.missingDocuments, []);
    assert.equal(today.readyForTheOffice[0]!.unansweredQuestions, 0);
    assert.equal(today.awaitingDecision.length, 0, 'it moved off his list');
  });

  test('not yet approved is not ready, however complete', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed');
    assert.deepEqual(dash.read().readyForTheOffice, [], 'nothing is ready before he says so');
  });

  test('declined never appears', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed');
    await say(OWNER, 'DECLINE too old');

    const today = dash.read();
    assert.deepEqual(today.readyForTheOffice, []);
    assert.deepEqual(today.awaitingDecision, []);
    assert.equal(today.today.decided, 1);
  });

  /**
   * The whole point of the list. Telling somebody to come in when a document
   * is still outstanding is a wasted trip across Windhoek.
   */
  test('an approved item with a document outstanding is NOT ready', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed');
    await say(OWNER, 'APPROVE');

    const itemId = (store.db.prepare('SELECT id FROM items LIMIT 1').get() as { id: string }).id;
    store.db.prepare("DELETE FROM item_photos WHERE item_id = ? AND kind = 'id'").run(itemId);

    const today = dash.read();
    assert.deepEqual(today.readyForTheOffice, [], 'a missing ID keeps them at home');
    assert.equal(today.missingDocuments.length, 1);
    assert.match(today.missingDocuments[0]!.missingDocuments.join(' '), /copy of ID/);
  });
});

describe('still missing documents', () => {
  test('a stalled application lists what is outstanding', async () => {
    await startedButStalled('+264811000033', 'Maria Kandjou', 'MacBook Pro 2021 M1, 512GB');
    const today = dash.read();

    assert.equal(today.missingDocuments.length, 1);
    const line = today.missingDocuments[0]!;
    assert.match(line.missingDocuments.join(' '), /copy of ID/);
    assert.match(line.missingDocuments.join(' '), /proof of ownership/);
    // Playbook section 5, and Lukas on 11 December 2026: the declaration is
    // only for somebody with no proof. Nobody has said so here, so nobody is
    // chased for it.
    assert.doesNotMatch(line.missingDocuments.join(' '), /police declaration/);
    assert.ok(line.unansweredQuestions > 0);
  });

  /**
   * `items.declared_details` is only written when intake completes, so reading
   * only that column reported every question outstanding for somebody who had
   * answered most of them.
   */
  test('answers given mid-conversation already count', async () => {
    await startedButStalled('+264811000033', 'Maria Kandjou', 'MacBook Pro 2021 M1, 512GB');
    const before = dash.read().missingDocuments[0]!.unansweredQuestions;

    // The item photo and the two laptop detail photos the playbook asks for
    // by name (the system-information screenshot and the underside label),
    // then the confirmations. Price first: the documents wait until they
    // have accepted a figure.
    await say('+264811000033', undefined, `md${++counter}`);
    await say('+264811000033', undefined, `md${++counter}`);
    await say('+264811000033', undefined, `md${++counter}`);
    await say('+264811000033', 'yes');
    await say('+264811000033', 'yes');

    const after = dash.read().missingDocuments[0]!;
    assert.ok(after.unansweredQuestions < before, `${after.unansweredQuestions} should be fewer than ${before}`);
    assert.match(after.missingDocuments.join(' '), /ID/, 'still to come, and said so');
  });

  test('a description the agent gave up on is outstanding, not an answer', async () => {
    await say('+264811000037', 'hi');
    await say('+264811000037', 'Lucia Mbango');
    await say('+264811000037', 'laptop');
    for (const junk of ['yes', 'sure', 'yes please']) await say('+264811000037', junk);
    await say('+264811000037', undefined, `md${++counter}`);

    const line = dash.read().missingDocuments.find((deal) => deal.customerName === 'Lucia Mbango');
    assert.ok(line, 'somebody stuck on the description must still be visible');
    assert.match(line.missingDocuments.join(' '), /a description/);
    assert.equal(line.description, '(not described yet)', 'nothing was invented to price');
  });
});

describe('the page itself', () => {
  test('renders the lists, and nothing third-party', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed, battery 95%');
    const html = dashboardPage(dash.read(), staff.name, true);

    assert.match(html, /Waiting on Lukas/);
    assert.match(html, /Ready for the office/);
    assert.match(html, /Still missing documents/);
    assert.match(html, /Aina Shipanga/);
    assert.match(html, /iPhone 15/);

    // Same rule as the public site: the page loads nothing from anywhere else.
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /https?:\/\/(?!127\.0\.0\.1)/, 'no external asset or font');
    assert.match(html, /noindex/, 'a staff page is not for search engines');
  });

  test('the totals are behind the capability, not the template', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed');

    const withTotals = dashboardPage(dash.read(), staff.name, true);
    const without = dashboardPage(dash.read(), staff.name, false);

    assert.match(withTotals, /out on loan/i);
    assert.doesNotMatch(without, /out on loan/i, 'restoring the restriction is one flag, not a rewrite');
  });

  test('an empty day renders without blowing up', () => {
    const html = dashboardPage(dash.read(), staff.name, true);
    assert.match(html, /Nothing is waiting on a decision/);
  });
});

describe('reading the dashboard cannot change anything', () => {
  test('it writes nothing at all', async () => {
    await completeIntake('+264811000031', 'Aina Shipanga', 'iPhone 15, 128GB, boxed');

    const snapshot = () =>
      ['items', 'approvals', 'loans', 'ledger_entries', 'conversations', 'category_requests', 'audit_log']
        .map((table) => `${table}:${JSON.stringify(store.db.prepare(`SELECT * FROM ${table}`).all())}`)
        .join('|');

    const before = snapshot();
    dash.read();
    dash.read();
    assert.equal(snapshot(), before, 'a refresh must not move an application along');
  });
});

// Spec 02 step A: staff see who is coming today, and where.
describe('expected today', () => {
  // Monday 14 December 2026, 10:00 in Windhoek.
  const now = new Date('2026-12-14T08:00:00Z');

  test('lists today\'s office visits and collections by time, and not tomorrow\'s', () => {
    const visits = new VisitBook(store, () => now);
    const customer = store.upsertCustomer('+264817770001', 'Selma Visit');
    const phone = store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'iPhone 13' });
    const tv = store.createItem({ customerId: customer.id, categorySlug: 'tvs', description: 'Samsung 55"' });
    const later = store.createItem({ customerId: customer.id, categorySlug: 'laptops', description: 'Dell XPS' });
    visits.book({ itemId: tv.id, conversationId: null, approvalId: null, choice: 'sell', at: new Date('2026-12-14T13:00:00Z'),
      place: 'collection', address: '5 Nelson Mandela Ave', feeCents: 7_000 });
    visits.book({ itemId: phone.id, conversationId: null, approvalId: null, choice: 'pawn', at: new Date('2026-12-14T10:00:00Z') });
    visits.book({ itemId: later.id, conversationId: null, approvalId: null, choice: 'pawn', at: new Date('2026-12-15T10:00:00Z') });

    const expected = new DashboardQuery(store, rules, { clock: () => now }).read().expectedToday;
    assert.deepEqual(expected.map((visit) => [visit.description, visit.time, visit.place]), [
      ['iPhone 13', '12:00', 'office'],
      ['Samsung 55"', '15:00', 'collection'],
    ]);

    visits.arrived(phone.id, 'staff');
    const page = dashboardPage(new DashboardQuery(store, rules, { clock: () => now }).read(), 'Petrus', false);
    assert.match(page, /Expected today/);
    assert.match(page, /12:00 · arrived/);
    assert.match(page, /Collection at 5 Nelson Mandela Ave · fee N\$70\.00, agreed/);
    assert.match(page, /Staff check-in: RECEIVED/);
    assert.doesNotMatch(page, /Not automatic yet/, 'loan reminders are sent on schedule now');
  });
});
