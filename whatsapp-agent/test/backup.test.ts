/**
 * Backing up a database that is in WAL mode while the server is running.
 *
 * Found on 30 November 2026 while verifying the production container. The
 * files on the live volume looked like this:
 *
 *     eppic.db         4,096 bytes
 *     eppic.db-wal   679,832 bytes
 *
 * Everything, the schema included, was in the write-ahead log. Copying
 * `eppic.db` — the obvious way to back up a single-file database — produced a
 * file that opened without error and then answered `no such table:
 * customers`. Somebody could keep those copies for a year and find out they
 * were empty on the day the shop needed them.
 *
 * These tests reproduce that state deliberately: a writer connection is left
 * open, which is what a running server is.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, copyFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';

/** A store with data in it, still open — i.e. a live server. */
function liveShop() {
  const dir = mkdtempSync(join(tmpdir(), 'eppic-backup-'));
  const dbPath = join(dir, 'eppic.db');
  const store = new Store(dbPath, { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });

  const owner = store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
  const customer = store.upsertCustomer('+264811234567', 'Maria Shikongo');
  const item = store.createItem({ customerId: customer.id, categorySlug: 'phones', variant: 'iphone', description: 'iPhone 13 Pro' });
  const approval = store.createApproval({ itemId: item.id, suggestedLoanCents: 375_000 });
  store.decideApproval({ approvalId: approval.id, status: 'approved', approvedLoanCents: 375_000, decidedBy: owner.id });

  return { dir, dbPath, store };
}

/** What `npm run backup` does. */
function backup(dbPath: string, target: string): void {
  const source = new DatabaseSync(dbPath, { readOnly: true });
  try {
    source.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    source.close();
  }
}

describe('backing up a live database', () => {
  test('copying eppic.db on its own loses the data — this is the trap', () => {
    const { dir, dbPath, store } = liveShop();
    try {
      const naive = join(dir, 'naive.db');
      copyFileSync(dbPath, naive);

      const copy = new DatabaseSync(naive, { readOnly: true });
      let worthless = false;
      try {
        copy.prepare('SELECT COUNT(*) AS n FROM customers').get();
      } catch {
        worthless = true;
      } finally {
        copy.close();
      }

      // Either the tables are missing outright, or the customer is. Both are
      // a useless backup; which one depends on when SQLite last checkpointed.
      if (!worthless) {
        const again = new DatabaseSync(naive, { readOnly: true });
        const found = Number((again.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n);
        again.close();
        worthless = found === 0;
      }
      assert.ok(worthless, 'a plain file copy of a WAL database must not be trusted as a backup');
    } finally {
      store.close();
    }
  });

  test('VACUUM INTO captures everything, with the server still running', () => {
    const { dir, dbPath, store } = liveShop();
    try {
      const target = join(dir, 'backup.db');
      backup(dbPath, target);
      assert.ok(existsSync(target));

      const copy = new DatabaseSync(target, { readOnly: true });
      try {
        assert.equal(
          (copy.prepare('PRAGMA integrity_check').get() as Record<string, unknown>)['integrity_check'],
          'ok',
        );
        assert.equal(
          Number((copy.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n), 1,
          'the customer written moments ago must be in the backup',
        );
        assert.equal(
          (copy.prepare('SELECT name FROM customers LIMIT 1').get() as { name: string }).name,
          'Maria Shikongo',
        );
        assert.equal(
          Number((copy.prepare("SELECT COUNT(*) AS n FROM approvals WHERE status = 'approved'").get() as { n: number }).n), 1,
        );
        assert.ok(
          Number((copy.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n) > 20,
          'the whole schema, not a fragment',
        );
      } finally {
        copy.close();
      }
    } finally {
      store.close();
    }
  });

  test('the backup is a database, not a journal — it opens with no sidecar files', () => {
    const { dir, dbPath, store } = liveShop();
    try {
      const target = join(dir, 'standalone.db');
      backup(dbPath, target);

      assert.ok(!existsSync(`${target}-wal`), 'a backup that needs its WAL alongside is the original problem again');
      assert.ok(!existsSync(`${target}-shm`));
      assert.ok(statSync(target).size > 0);
    } finally {
      store.close();
    }
  });

  test('a restored backup is a working database, writes included', () => {
    const { dbPath, store } = liveShop();
    const restoredDir = mkdtempSync(join(tmpdir(), 'eppic-restore-'));
    const restored = join(restoredDir, 'eppic.db');
    try {
      backup(dbPath, restored);
      store.close();

      // Opened the way the agent opens it, which runs the migrations: a
      // restore that then failed to migrate would be found here.
      const reopened = new Store(restored, { mediaDirectory: restoredDir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
      try {
        assert.equal(reopened.customerByPhone('+264811234567')?.name, 'Maria Shikongo');
        const fresh = reopened.upsertCustomer('+264811999888', 'After Restore');
        assert.ok(fresh.id, 'and the shop can carry on trading on it');
      } finally {
        reopened.close();
      }
    } catch (error) {
      store.close();
      throw error;
    }
  });
});
