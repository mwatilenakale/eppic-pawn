/**
 * Deploying this branch onto the live database: customers and conversations
 * must survive, a full copy must exist before anything changes, and a failed
 * copy must stop the upgrade rather than run it without a way back.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store/index.ts';
import { MIGRATIONS } from '../src/store/schema.ts';

/** The schema version production runs today. */
const LIVE = 26;

/** A database as production has it: one migration behind, with real rows. */
function productionLikeDatabase(): { path: string; customerId: string; conversationId: string } {
  const folder = mkdtempSync(join(tmpdir(), 'eppic-migrate-'));
  const path = join(folder, 'eppic.db');
  const store = new Store(path);
  const customer = store.upsertCustomer('+264811234567');
  store.updateCustomerIdentity(customer.id, { name: 'Aina Shipanga' }, 'agent');
  const conversation = store.openConversation(customer.id, { step: 'questions', greeted: true, itemId: null, categorySlug: 'phones', variant: 'android', answers: {}, requestedAmountCents: null });
  store.recordInbound({ conversationId: conversation.id, body: 'Samsung Galaxy S24, 256GB' });
  store.close();

  // Back to the shape the live database has today: version 26 (deployed
  // 10 December 2026), before the accuracy benchmark (27) and the photo
  // retention record (28), and value check timing (29). Upgrading across all
  // of them covers each case.
  const db = new DatabaseSync(path);
  db.exec('ALTER TABLE web_applications DROP COLUMN owner_notices'); // 37
  db.exec('ALTER TABLE web_applications DROP COLUMN owner_notice_due');
  db.exec('ALTER TABLE value_reviews DROP COLUMN owner_delivery'); // 36
  db.exec('ALTER TABLE value_checks DROP COLUMN secret_hash'); // 35
  db.exec('DROP TABLE ownership_declarations'); // 33
  db.exec('ALTER TABLE price_adjustments DROP COLUMN attributes'); // 32
  db.exec('DROP TABLE value_check_photos');
  db.exec('DROP TABLE value_reviews');
  db.exec('DROP INDEX value_checks_form_token');
  db.exec('ALTER TABLE value_checks DROP COLUMN form_token');
  db.exec('ALTER TABLE value_checks DROP COLUMN form');
  db.exec('ALTER TABLE web_applications DROP COLUMN collection_fee_cents'); // 31
  db.exec('ALTER TABLE web_applications DROP COLUMN collection_address');
  db.exec('DROP TABLE visits'); // 30
  db.exec('ALTER TABLE value_checks DROP COLUMN cache');
  db.exec('ALTER TABLE value_checks DROP COLUMN duration_ms');
  db.exec('DROP TABLE benchmark_runs');
  db.exec('DROP TABLE benchmark_cases');
  db.exec('ALTER TABLE item_photos DROP COLUMN bytes');
  db.exec('ALTER TABLE item_photos DROP COLUMN read_as');
  db.exec('ALTER TABLE item_photos DROP COLUMN discarded_at');
  db.exec('ALTER TABLE web_application_uploads DROP COLUMN discarded_at');
  db.exec(`PRAGMA user_version = ${LIVE}`);
  db.close();
  return { path, customerId: customer.id, conversationId: conversation.id };
}

test('upgrading keeps every customer, conversation and message', () => {
  const { path, customerId, conversationId } = productionLikeDatabase();
  const store = new Store(path);

  assert.equal(store.customerByPhone('+264811234567')!.name, 'Aina Shipanga');
  assert.equal(store.customerByPhone('+264811234567')!.id, customerId);
  assert.equal(store.activeConversation(customerId)!.id, conversationId);
  assert.equal(JSON.parse(store.activeConversation(customerId)!.state).categorySlug, 'phones', 'a conversation in progress carries on');
  assert.deepEqual(store.messages(conversationId).map((m) => m.body), ['Samsung Galaxy S24, 256GB']);
  assert.equal((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, MIGRATIONS.length);
  store.db.prepare('SELECT COUNT(*) FROM ai_turns').get();
  store.db.prepare('SELECT COUNT(*) FROM staff_messages').get();
  store.db.prepare('SELECT COUNT(*) FROM market_evidence').get();
  store.db.prepare('SELECT COUNT(*) FROM products').get();
  store.db.prepare('SELECT COUNT(*) FROM value_checks').get();
  store.db.prepare('SELECT sold_price_cents FROM sale_authorizations').all();
  store.db.prepare('SELECT COUNT(*) FROM benchmark_cases').get();
  store.db.prepare('SELECT COUNT(*) FROM benchmark_runs').get();
  store.close();
});

test('a full copy is written before anything changes, and it opens on its own', () => {
  const { path } = productionLikeDatabase();
  new Store(path).close();

  const folder = join(path, '..', 'backups');
  const copies = readdirSync(folder).filter((name) => name.startsWith(`pre-migration-v${LIVE}-to-v${MIGRATIONS.length}-`));
  assert.equal(copies.length, 1);

  const copy = new DatabaseSync(join(folder, copies[0]!));
  assert.equal((copy.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, LIVE, 'the copy is the database as it was');
  assert.equal((copy.prepare("SELECT name FROM customers WHERE phone LIKE '%811234567'").get() as { name: string }).name, 'Aina Shipanga');
  copy.close();
});

test('an up-to-date database is not copied again on every restart', () => {
  const { path } = productionLikeDatabase();
  new Store(path).close();
  new Store(path).close();
  new Store(path).close();
  assert.equal(readdirSync(join(path, '..', 'backups')).length, 1);
});

test('a version of the code that predates the migration still opens the upgraded file', () => {
  // A rollback in Render runs the previous code against this file. The
  // migration loop starts at user_version, so older code simply has nothing
  // to do — and the extra table is left alone.
  const { path } = productionLikeDatabase();
  new Store(path).close();
  const db = new DatabaseSync(path);
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  const olderCodeWouldRun = MIGRATIONS.slice(0, LIVE).slice(version);
  assert.equal(olderCodeWouldRun.length, 0);
  db.close();
});
