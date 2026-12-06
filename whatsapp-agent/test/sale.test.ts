/**
 * Authorising a sale.
 *
 * Lukas, 6 December 2026: *"before taking pictures, you must first ask, is
 * this item ready to be sold? Has been forfeited, grace period has passed,
 * it's not paid for, should we sell this one? So once I approve sale, then it
 * must drop tasks to ensure that proper pictures of the item is taken."*
 *
 * The order is the safety property, so these tests attack the order: listing
 * without photographs, listing without authorisation, selling a paid-off item,
 * staff authorising themselves, and a direct database write.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey, type User } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { Sales, SaleError } from '../src/book/sale.ts';

const rules = loadRules();
let dir: string;
let store: Store;
let sales: Sales;
let owner: User;
let staff: User;
let itemId: string;

/** A forfeited loan whose grace has passed and which was never paid. */
function forfeitedItem(options: { status?: string; graceEnds?: string } = {}): string {
  const customer = store.upsertCustomer(`+2648112${Math.floor(Math.random() * 90000)}`, 'Maria');
  const item = store.createItem({ customerId: customer.id, categorySlug: 'tvs', description: 'Samsung 55" Smart TV' });
  // Columns read from the live schema rather than guessed: the first version
  // of this fixture invented a `total_due_cents` column that does not exist.
  store.db.prepare(
    `INSERT INTO loans (id, customer_id, item_id, principal_cents, rate_pct, rate_rule, term_days,
       interest_cents, start_date, due_date, grace_ends_date, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    `loan-${item.id}`, customer.id, item.id, 300_000, 29, 'standard', 30, 87_000,
    '2026-10-01', '2026-10-31', options.graceEnds ?? '2026-11-04',
    options.status ?? 'forfeited', '2026-10-01T08:00:00Z', '2026-10-01T08:00:00Z',
  );
  return item.id;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eppic-sale-'));
  store = new Store(join(dir, 'eppic.db'), { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  sales = new Sales(store, rules, () => new Date('2026-12-06T10:00:00Z'));
  owner = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
  staff = store.ensureUser({ name: 'Petrus', phone: '+264811112222', role: 'inspector' });
  itemId = forfeitedItem();
});

afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

const photograph = (id: string) => {
  store.addPhoto({ itemId: id, kind: 'item', content: Buffer.from('\x89PNG\r\n\x1a\nfake'), extension: 'png' });
};

describe('the three questions come before the commercial one', () => {
  test('the records are read and reported before he is asked', () => {
    const { basis, ownerMessage } = sales.ask(itemId, owner);

    assert.equal(basis.sellable, true);
    assert.equal(basis.forfeited, true);
    assert.equal(basis.gracePassed, true);
    assert.equal(basis.unpaid, true);
    assert.match(ownerMessage, /forfeited/i);
    assert.match(ownerMessage, /Grace ended on 2026-11-04/);
    assert.match(ownerMessage, /not recorded as paid/i);
    assert.match(ownerMessage, /SELL OK/);
    assert.match(ownerMessage, /does not list it/i, 'he is told authorising is not listing');
  });

  test('a paid-off item is reported as the customer\'s, and no sale is supported', () => {
    const paid = forfeitedItem({ status: 'paid' });
    const { basis, ownerMessage } = sales.ask(paid, owner);

    assert.equal(basis.sellable, false);
    assert.equal(basis.unpaid, false);
    assert.match(ownerMessage, /belongs to the customer/i);
    assert.match(ownerMessage, /records do not support a sale/i);
  });

  test('an item still inside its grace period is not sellable', () => {
    const inGrace = forfeitedItem({ graceEnds: '2027-01-15' });
    const { basis } = sales.ask(inGrace, owner);
    assert.equal(basis.gracePassed, false);
    assert.equal(basis.sellable, false);
  });

  test('an item with no loan at all cannot be sold', () => {
    const customer = store.upsertCustomer('+264811999111', 'Nobody');
    const loose = store.createItem({ customerId: customer.id, categorySlug: 'phones', description: 'iPhone' });
    const { basis } = sales.ask(loose.id, owner);
    assert.equal(basis.sellable, false);
    assert.match(basis.findings.join(' '), /nothing to forfeit/i);
  });

  test('asking twice does not create a second live authorisation', () => {
    const first = sales.ask(itemId, owner);
    const again = sales.ask(itemId, owner);
    assert.equal(again.authorization.id, first.authorization.id);
    assert.equal(sales.pending().length, 1);
  });
});

describe('authorising creates a photograph job, not a listing', () => {
  test('authorisation records all three bases and opens the job', () => {
    const { authorization } = sales.ask(itemId, owner);
    const { authorization: authorized, ownerMessage } = sales.authorize(authorization.id, owner, 'Market gone.');

    assert.equal(authorized.status, 'authorized');
    assert.equal(authorized.authorized_by, owner.id);
    assert.equal(authorized.forfeited, 1);
    assert.equal(authorized.grace_passed, 1);
    assert.equal(authorized.unpaid, 1);
    assert.ok(authorized.photo_task_at, 'the photograph job exists');
    assert.equal(authorized.listed_at, null, 'and nothing is listed');
    assert.match(ownerMessage, /job is now waiting for staff/i);
    assert.match(ownerMessage, /cannot be listed until those photographs are in/i);
  });

  test('the job appears for staff, and leaves once photographed', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.authorize(authorization.id, owner);

    assert.equal(sales.photoTasks().length, 1);
    assert.match(sales.photoTasks()[0]!.description, /Samsung/);

    photograph(itemId);
    sales.photographsTaken(authorization.id, staff);
    assert.equal(sales.photoTasks().length, 0);
  });

  test('photographs cannot be ticked off without a photograph existing', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.authorize(authorization.id, owner);
    assert.throws(() => sales.photographsTaken(authorization.id, staff), /No photographs are stored/i);
  });

  test('authorising against the records is allowed and recorded as his call', () => {
    // He may know something the records do not. What must not happen is the
    // disagreement being smoothed over.
    const paid = forfeitedItem({ status: 'paid' });
    const { authorization } = sales.ask(paid, owner);
    const { ownerMessage } = sales.authorize(authorization.id, owner, 'Customer agreed in person.');

    assert.match(ownerMessage, /Recorded as your call against the records/i);
    const trail = store.auditTrail('sale_authorization', authorization.id);
    const entry = trail.find((row) => row.action === 'sale.authorized');
    const details = JSON.parse(String(entry!.details));
    assert.equal(details.overriddenAgainstRecords, true);
    assert.ok(Array.isArray(details.findings), 'what the records said is kept');
  });
});

describe('nothing is listed out of order', () => {
  test('an unauthorised item cannot be listed', () => {
    const { authorization } = sales.ask(itemId, owner);
    assert.throws(() => sales.list(authorization.id, owner, 200_000), /not authorised/i);
  });

  test('an authorised but unphotographed item cannot be listed', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.authorize(authorization.id, owner);
    assert.throws(() => sales.list(authorization.id, owner, 200_000), /not been photographed/i);
    assert.deepEqual(sales.sellableItems(), []);
  });

  test('the full sequence works, and only then is it sellable', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.authorize(authorization.id, owner);
    photograph(itemId);
    sales.photographsTaken(authorization.id, staff);
    const listed = sales.list(authorization.id, owner, 250_000);

    assert.ok(listed.listed_at);
    assert.equal(listed.listed_price_cents, 250_000);
    assert.equal(sales.sellableItems().length, 1);
  });

  test('the database refuses a listing out of order even bypassing this module', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.authorize(authorization.id, owner);

    // Straight at the connection — a future tool, or a bug.
    assert.throws(
      () => store.db.prepare('UPDATE sale_authorizations SET listed_at = ? WHERE id = ?')
        .run('2026-12-06T10:00:00Z', authorization.id),
      /cannot be listed before it is authorized and photographed/i,
    );
  });

  test('a declined item never becomes sellable', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.decline(authorization.id, owner, 'Customer is coming to pay.');
    assert.equal(sales.get(authorization.id)!.status, 'declined');
    assert.throws(() => sales.authorize(authorization.id, owner), SaleError);
    assert.deepEqual(sales.sellableItems(), []);
    assert.deepEqual(sales.photoTasks(), []);
  });
});

describe('only the owner authorises a sale', () => {
  test('staff cannot authorise, decline or list', () => {
    const { authorization } = sales.ask(itemId, owner);
    for (const attempt of [
      () => sales.authorize(authorization.id, staff),
      () => sales.decline(authorization.id, staff),
      () => sales.list(authorization.id, staff, 200_000),
    ]) {
      assert.throws(attempt, /only the manager may authorise a sale/i);
    }
    assert.equal(sales.get(authorization.id)!.status, 'pending');
  });

  test('an object merely claiming to be the owner is refused', () => {
    const { authorization } = sales.ask(itemId, owner);
    assert.throws(
      () => sales.authorize(authorization.id, { ...staff, role: 'owner' } as User),
      /a sale can only be authorized by the owner/i,
      'the database checks the users table, not the object handed in',
    );
  });

  test('a direct database write cannot authorise a sale', () => {
    const { authorization } = sales.ask(itemId, owner);
    assert.throws(
      () => store.db.prepare("UPDATE sale_authorizations SET status = 'authorized' WHERE id = ?").run(authorization.id),
      /a sale can only be authorized by the owner/i,
    );
    assert.throws(
      () => store.db.prepare(
        "UPDATE sale_authorizations SET status = 'authorized', authorized_by = ?, authorized_at = ? WHERE id = ?",
      ).run(staff.id, '2026-12-06T10:00:00Z', authorization.id),
      /a sale can only be authorized by the owner/i,
      'naming a non-owner does not work either',
    );
    assert.equal(sales.get(authorization.id)!.status, 'pending');
  });

  test('staff may record photographs, as they may complete a worksheet', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.authorize(authorization.id, owner);
    photograph(itemId);
    assert.doesNotThrow(() => sales.photographsTaken(authorization.id, staff));
  });

  test('every step is in the audit log with a name against it', () => {
    const { authorization } = sales.ask(itemId, owner);
    sales.authorize(authorization.id, owner);
    photograph(itemId);
    sales.photographsTaken(authorization.id, staff);
    sales.list(authorization.id, owner, 250_000);

    const actions = store.auditTrail('sale_authorization', authorization.id).map((row) => row.action);
    assert.deepEqual(actions, ['sale.asked', 'sale.authorized', 'sale.photographed', 'sale.listed']);
  });
});
