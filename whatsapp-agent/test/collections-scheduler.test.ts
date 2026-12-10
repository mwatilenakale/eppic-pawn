import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { Collections } from '../src/book/collections.ts';
import { CollectionsScheduler, businessHour } from '../src/book/collections-scheduler.ts';
import { collectionsCheck } from '../src/web/diagnostics.ts';
import { addDays, loanTerms, schedule } from '../src/valuation.ts';

const rules = loadRules(), PHONE = '+264811000555', OWNER = '+264811110000';
const TODAY = '2026-10-25';
// 12:00 Windhoek (UTC+2) is 10:00 UTC.
let now = new Date('2026-10-25T10:00:00Z');
const clock = () => now;
let store: Store;
beforeEach(() => { now = new Date('2026-10-25T10:00:00Z'); store = new Store(':memory:', { clock }); });
afterEach(() => store.close());

function loan(dueDate: string) {
  store.ensureUser({ name: 'Fixture Owner', phone: OWNER, role: 'owner' });
  const customer = store.upsertCustomer(PHONE, 'Scheduler Fixture');
  const item = store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'Synthetic phone' });
  const principalCents = rules.playbook.loanSizing.minimumLoanCents * 2, terms = loanTerms({ principalCents }, rules);
  const dates = schedule(addDays(dueDate, -terms.termDays), terms, rules);
  const row = store.createLoan({ customerId: customer.id, itemId: item.id, principalCents, ratePct: terms.ratePct, rateRule: terms.rule.id, termDays: terms.termDays, interestCents: terms.interestCents, ...dates, actor: store.owner()!.id });
  store.postLedgerEntry({ loanId: row.id, entryType: 'principal', amountCents: principalCents, actor: store.owner()!.id });
  store.postLedgerEntry({ loanId: row.id, entryType: 'interest', amountCents: terms.interestCents, actor: store.owner()!.id });
  return row;
}

function scheduler(raw = new MemoryTransport()) {
  return { raw, scheduler: new CollectionsScheduler(store, new Collections(store, rules, raw, { clock }), clock) };
}

test('business hours are Windhoek hours, not UTC', () => {
  assert.equal(businessHour(new Date('2026-10-25T22:30:00Z')), 0);
  assert.equal(businessHour(new Date('2026-10-25T07:00:00Z')), 9);
});

test('a run sends today\'s reminder and final notice once, and a second run sends nothing', async () => {
  const reminder = loan(addDays(TODAY, rules.playbook.collections.reminderDaysBeforeDue));
  const final = loan(addDays(TODAY, -rules.playbook.grace.defaultDays));
  const { raw, scheduler: job } = scheduler();
  const report = await job.run();
  assert.equal(report?.sent, 2);
  assert.equal(raw.sent.length, 2);
  assert.equal(store.collectionNotice(reminder.id, 'reminder')!.state, 'accepted');
  assert.equal(store.collectionNotice(final.id, 'final')!.state, 'accepted');
  const again = await job.run();
  assert.equal(again?.sent, 0);
  assert.equal(raw.sent.length, 2);
  assert.equal(store.loan(final.id)!.status, 'active', 'a notice never forfeits');
});

test('two schedulers ticking at once send each notice exactly once', async () => {
  loan(addDays(TODAY, -rules.playbook.grace.defaultDays));
  const raw = new MemoryTransport();
  const first = scheduler(raw).scheduler, second = scheduler(raw).scheduler;
  await Promise.all([first.run(), second.run(), first.run()]);
  assert.equal(raw.sent.length, 1);
});

test('nothing is sent at night, and no run is recorded', async () => {
  loan(addDays(TODAY, -rules.playbook.grace.defaultDays));
  now = new Date('2026-10-25T21:00:00Z'); // 23:00 Windhoek
  const { raw, scheduler: job } = scheduler();
  assert.equal(await job.run(), null);
  assert.equal(raw.sent.length, 0);
  assert.equal(job.lastRun(), null);
});

test('a final notice whose day passed while the process was down is never sent late, and is reported', async () => {
  loan(addDays(TODAY, -rules.playbook.grace.defaultDays - 1));
  const { raw, scheduler: job } = scheduler();
  const report = await job.run();
  assert.equal(report?.sent, 0);
  assert.equal(report?.missedFinal, 1);
  assert.equal(raw.sent.length, 0);
  const check = collectionsCheck(store, rules, clock);
  assert.equal(check.state, 'bad');
  assert.match(check.detail, /1 final notice missed/);
});

test('diagnostics turns red when today\'s run is missing, and green once it ran', async () => {
  const { scheduler: job } = scheduler();
  assert.equal(collectionsCheck(store, rules, clock).state, 'unknown');
  now = new Date('2026-10-24T10:00:00Z');
  await job.run();
  now = new Date('2026-10-25T10:00:00Z'); // the next day, 12:00 Windhoek: today's run is due
  const stale = collectionsCheck(store, rules, clock);
  assert.equal(stale.state, 'bad');
  assert.match(stale.detail, /no run on 2026-10-25/);
  await job.run();
  assert.equal(collectionsCheck(store, rules, clock).state, 'ok');
});

test('a failed send is counted, visible in diagnostics, and not retried', async () => {
  class Reject extends MemoryTransport {
    override async sendTemplate(): Promise<string> { throw new Error('Template missing'); }
    override async sendText(): Promise<string> { throw new Error('Template missing'); }
  }
  loan(addDays(TODAY, -rules.playbook.grace.defaultDays));
  const job = new CollectionsScheduler(store, new Collections(store, rules, new Reject(), { clock, onFailure: () => {} }), clock);
  assert.equal((await job.run())?.failed, 1);
  assert.equal((await job.run())?.failed, 0);
  assert.match(collectionsCheck(store, rules, clock).detail, /1 notice failed or interrupted/);
});
