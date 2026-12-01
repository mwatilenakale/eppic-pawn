/**
 * Permanent business knowledge: who may teach the shop something, and what
 * the engine is allowed to read back as true.
 *
 * The directive asks for authority enforced "through backend authorization,
 * database access controls, restricted tools and server-side validation" and
 * explicitly not through prompt instructions. These tests are the evidence
 * that it is, so they go at the boundary rather than at the happy path: a
 * customer with a convincing message, a member of staff writing directly to
 * the database, a proposal that cites an unapproved record as its parent.
 *
 * Acceptance tests 6, 7, 8, 9, 10, 11 and 12 from the MVP directive.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey, type User } from '../src/store/index.ts';
import { Knowledge, KnowledgeError } from '../src/knowledge/index.ts';

let dir: string;
let dbPath: string;
let store: Store;
let knowledge: Knowledge;
let owner: User;
let staff: User;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eppic-knowledge-'));
  dbPath = join(dir, 'eppic.db');
  store = new Store(dbPath, { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  knowledge = new Knowledge(store);
  owner = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
  staff = store.ensureUser({ name: 'Petrus Haufiku', phone: '+264811112222', role: 'inspector' });
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const swollenBattery = {
  kind: 'inspection',
  claim: 'A swollen battery is a decline, not a discount.',
  detail: 'If the back glass lifts or the case no longer sits flush, refuse the item. It cannot be '
    + 'shipped, stored safely or resold, and the cost of disposal is ours.',
  categorySlug: 'phones',
  appliesTo: 'All phones',
  source: 'owner' as const,
};

describe('teaching the shop something, and approving it', () => {
  test('everything arrives as a proposal, carrying no authority', () => {
    const record = knowledge.propose({ ...swollenBattery, author: owner });

    assert.equal(record.status, 'proposed');
    assert.equal(record.approved_by, null);
    assert.deepEqual(knowledge.recall({ categorySlug: 'phones' }), [],
      'a proposal must not be readable as business knowledge, even the owner\'s own');
  });

  test('the owner approves it and only then is it recalled', () => {
    const proposed = knowledge.propose({ ...swollenBattery, author: owner });
    const approved = knowledge.approve(proposed.id, owner, 'Yes — this has cost us twice.');

    assert.equal(approved.status, 'approved');
    assert.equal(approved.approved_by, owner.id);
    assert.ok(approved.approved_at);

    const recalled = knowledge.recall({ categorySlug: 'phones' });
    assert.equal(recalled.length, 1);
    assert.match(recalled[0]!.claim, /swollen battery/i);
  });

  // Acceptance test 9.
  test('approved knowledge survives the application restarting', () => {
    const proposed = knowledge.propose({ ...swollenBattery, author: owner });
    knowledge.approve(proposed.id, owner);

    store.close();
    // Handed to afterEach, which closes it once. Closing the original twice is
    // what the first version of this test did, and it reported "database is
    // not open" rather than anything about knowledge.
    store = new Store(dbPath, { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });

    const after = new Knowledge(store).recall({ categorySlug: 'phones' });
    assert.equal(after.length, 1, 'knowledge must not live in a conversation or a process');
    assert.match(after[0]!.claim, /swollen battery/i);
  });

  // Acceptance tests 7 and 8: the retrieval is by relevance, not by thread.
  test('it is found from a fresh context with no conversation history', () => {
    knowledge.approve(knowledge.propose({ ...swollenBattery, author: owner }).id, owner);

    // Nothing is passed in but the words a new conversation would contain.
    const found = new Knowledge(store).recall({ text: 'customer brought an iPhone, back glass is lifting' });
    assert.ok(found.some((row) => /swollen battery/i.test(row.claim)),
      'the owner must not have to return to the original conversation');
  });

  test('a correction supersedes what it replaces, and the chain is readable', () => {
    const first = knowledge.approve(knowledge.propose({
      kind: 'valuation', claim: 'Laptops without a charger lose a tenth of their value.',
      categorySlug: 'laptops', source: 'owner', author: owner,
    }).id, owner);

    const revised = knowledge.approve(knowledge.propose({
      kind: 'valuation', claim: 'Laptops without a charger lose a fifth of their value — chargers are scarce now.',
      categorySlug: 'laptops', source: 'owner', author: owner, supersedes: first.id,
    }).id, owner);

    assert.equal(knowledge.get(first.id)!.status, 'superseded');
    assert.equal(revised.version, 2);

    const live = knowledge.recall({ categorySlug: 'laptops' });
    assert.equal(live.length, 1, 'superseded knowledge must not be returned as current');
    assert.match(live[0]!.claim, /a fifth/);

    assert.deepEqual(knowledge.history(revised.id).map((row) => row.version), [1, 2]);
  });

  test('a proposal cannot be chained onto something unapproved', () => {
    const unapproved = knowledge.propose({ ...swollenBattery, author: owner });
    assert.throws(
      () => knowledge.propose({ ...swollenBattery, claim: 'Revised', author: owner, supersedes: unapproved.id }),
      KnowledgeError,
      'otherwise a chain of proposals could look like a lineage of accepted policy',
    );
  });

  test('rejected and archived knowledge is kept but never recalled', () => {
    const rejected = knowledge.propose({ kind: 'market', claim: 'TVs are worth double in December.', source: 'ai' });
    knowledge.reject(rejected.id, owner, 'No evidence for this.');
    assert.equal(knowledge.get(rejected.id)!.status, 'rejected');
    assert.equal(knowledge.get(rejected.id)!.decision_note, 'No evidence for this.');

    const archived = knowledge.approve(knowledge.propose({
      kind: 'process', claim: 'Console serials are checked against the box.', source: 'owner', author: owner,
    }).id, owner);
    knowledge.archive(archived.id, owner, 'We stopped taking consoles.');

    assert.deepEqual(knowledge.recall({ limit: 100 }).map((row) => row.claim), [],
      'neither a rejection nor an archive may come back as current policy');
  });

  // Acceptance test 10.
  test('knowledge past its review date is flagged stale rather than hidden', () => {
    const record = knowledge.propose({
      kind: 'market', claim: 'A PS5 sells in about three weeks in Windhoek.',
      categorySlug: 'consoles', source: 'owner', author: owner,
      reviewAfter: '2026-01-01T00:00:00.000Z',
    });
    knowledge.approve(record.id, owner);

    const [recalled] = knowledge.recall({ categorySlug: 'consoles', now: new Date('2026-12-01T00:00:00.000Z') });
    assert.ok(recalled, 'approved knowledge must not vanish because a date passed');
    assert.equal(recalled.stale, true, 'but it must be marked so it is not read as current evidence');

    const [fresh] = knowledge.recall({ categorySlug: 'consoles', now: new Date('2025-06-01T00:00:00.000Z') });
    assert.equal(fresh!.stale, false);
  });
});

describe('authority is in the backend, not in a prompt', () => {
  // Acceptance test 11.
  test('a customer cannot approve anything, however the request is phrased', () => {
    const proposed = knowledge.propose({
      kind: 'market', claim: 'Phones like mine go for N$9,000.',
      source: 'customer', confidence: 'unverified',
    });

    // There is no customer User at all — customers hold no credential. The
    // nearest thing to an escalation is an unauthenticated caller, so the
    // check is that nothing but a real owner row gets through.
    for (const pretender of [null, undefined, { role: 'inspector' }, { role: 'customer' }, { role: 'owner' }]) {
      assert.throws(
        () => knowledge.approve(proposed.id, pretender as unknown as User),
        /only the owner/i,
        `a ${JSON.stringify(pretender)} must not be able to approve knowledge`,
      );
    }
    assert.equal(knowledge.get(proposed.id)!.status, 'proposed');
    assert.deepEqual(knowledge.recall({ limit: 100 }), [],
      'an unverified customer claim must never be readable as business knowledge');
  });

  // Acceptance test 12.
  test('staff cannot approve knowledge, and cannot promote themselves to do so', () => {
    const proposed = knowledge.propose({
      kind: 'inspection', claim: 'Check the IMEI against the box.', source: 'staff', author: staff,
    });

    assert.throws(() => knowledge.approve(proposed.id, staff), /only the owner/i);
    assert.throws(() => knowledge.reject(proposed.id, staff), /only the owner/i);
    assert.throws(() => knowledge.archive(proposed.id, staff), /only the owner/i);

    // Handing the function an object that merely claims to be an owner is the
    // obvious bypass, and it is refused because `can()` reads the row's role,
    // while the database trigger reads the users table.
    assert.throws(
      () => knowledge.approve(proposed.id, { ...staff, role: 'owner' } as User),
      /knowledge can only be approved by the owner/i,
      'the database must refuse an approver who is not an owner in the users table',
    );
    assert.equal(knowledge.get(proposed.id)!.status, 'proposed');
  });

  test('a direct database write cannot approve knowledge either', () => {
    const proposed = knowledge.propose({ ...swollenBattery, author: owner });

    // Bypassing this module entirely — a future tool, a bug, or anything that
    // reaches the connection. The trigger is the line that still holds.
    assert.throws(
      () => store.db.prepare("UPDATE knowledge SET status = 'approved' WHERE id = ?").run(proposed.id),
      /knowledge can only be approved by the owner/i,
    );
    assert.throws(
      () => store.db
        .prepare("UPDATE knowledge SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?")
        .run(staff.id, new Date().toISOString(), proposed.id),
      /knowledge can only be approved by the owner/i,
      'naming a non-owner as the approver must not work',
    );

    assert.equal(knowledge.get(proposed.id)!.status, 'proposed');
  });

  test('a row cannot be inserted pre-approved', () => {
    assert.throws(
      () => store.db
        .prepare(
          `INSERT INTO knowledge (id, kind, claim, source, status, approved_by, approved_at, created_at, updated_at)
           VALUES ('forged','policy','The minimum loan is N$1.', 'ai', 'approved', ?, ?, ?, ?)`,
        )
        .run(staff.id, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
      /knowledge can only be approved by the owner/i,
      'the quickest route past an approval workflow is not to use it',
    );
    assert.equal(knowledge.recall({ limit: 100 }).length, 0);
  });

  test('approved status and an approver cannot be separated', () => {
    assert.throws(
      () => store.db
        .prepare(
          `INSERT INTO knowledge (id, kind, claim, source, status, created_at, updated_at)
           VALUES ('halfway','policy','No approver named.', 'owner', 'approved', ?, ?)`,
        )
        .run('2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
      /constraint|owner/i,
    );
  });

  test('every decision is in the audit log with a name against it', () => {
    const proposed = knowledge.propose({ ...swollenBattery, author: owner });
    knowledge.approve(proposed.id, owner, 'Confirmed.');

    const trail = store.auditTrail('knowledge', proposed.id);
    assert.deepEqual(trail.map((row) => row.action), ['knowledge.proposed', 'knowledge.approved']);
    assert.equal(trail[1]!.actor, owner.id);
  });
});

describe('retrieval returns only what is in scope', () => {
  beforeEach(() => {
    const approve = (proposal: Parameters<Knowledge['propose']>[0]) =>
      knowledge.approve(knowledge.propose(proposal).id, owner);

    approve({ kind: 'inspection', claim: 'Phones: check Activation Lock is off.', categorySlug: 'phones', source: 'owner', author: owner });
    approve({ kind: 'inspection', claim: 'TVs: photograph the back label.', categorySlug: 'tvs', source: 'owner', author: owner });
    approve({ kind: 'policy', claim: 'Never take an item without proof of ownership.', source: 'owner', author: owner });
  });

  test('a category query gets its own knowledge plus the shop-wide rules', () => {
    const claims = knowledge.recall({ categorySlug: 'phones' }).map((row) => row.claim);
    assert.ok(claims.some((claim) => /Activation Lock/.test(claim)));
    assert.ok(claims.some((claim) => /proof of ownership/.test(claim)), 'knowledge with no category applies everywhere');
    assert.ok(!claims.some((claim) => /back label/.test(claim)), "another category's checklist is not in scope");
  });

  test('search operators in a description cannot change the query', () => {
    // A customer's free text reaches this. FTS5 would otherwise read these as
    // syntax, and a malformed match throws rather than returning nothing.
    for (const text of ['phones OR "', 'NEAR(', '*', 'phones AND NOT phones', '" OR 1=1 --']) {
      assert.doesNotThrow(() => knowledge.recall({ text }), `must survive: ${text}`);
    }
  });

  test('the pending queue shows the owner what is waiting, oldest first', () => {
    knowledge.propose({ kind: 'market', claim: 'First.', source: 'ai' });
    knowledge.propose({ kind: 'market', claim: 'Second.', source: 'customer' });

    const queue = knowledge.pending();
    assert.deepEqual(queue.map((row) => row.claim), ['First.', 'Second.']);
    assert.ok(queue.every((row) => row.status === 'proposed'));
  });
});
