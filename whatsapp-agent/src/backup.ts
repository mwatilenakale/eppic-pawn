/**
 * `npm run backup` — one consistent file holding the whole loan book.
 *
 * This exists because of something found while verifying the Fly deployment
 * on 30 November 2026. The database runs in WAL mode (`PRAGMA journal_mode =
 * WAL`, store/index.ts), and on a live container the files looked like this:
 *
 *     eppic.db         4,096 bytes
 *     eppic.db-wal   618,032 bytes
 *     eppic.db-shm    32,768 bytes
 *
 * Almost everything was in the write-ahead log, not in `eppic.db`. So the
 * obvious way to back this up — copy `eppic.db` — produces a nearly empty
 * file that opens without complaint. Somebody would keep those copies for
 * months and discover they were worthless on the day they needed them. For a
 * pawn shop's loan book that is the whole business.
 *
 * `VACUUM INTO` is the fix: SQLite's own operation, which writes a single
 * fully-formed database containing the committed state, including everything
 * still in the WAL. It takes a read lock rather than stopping the server, so
 * this is safe to run while customers are messaging. The result is smaller
 * than the original — it is written without free pages — and is a file you
 * can copy anywhere and open directly.
 *
 * It is deliberately not a `.sql` dump: a dump has to be replayed, and the
 * ledger's triggers refuse the kind of writes a replay performs. A restore
 * here is "put this file where the old one was", which is a procedure
 * somebody can follow under pressure.
 */

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';

function timestamp(now = new Date()): string {
  return now.toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');
}

function human(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function main(): void {
  const dbPath = resolve(process.env['EPPIC_DB_PATH'] ?? 'data/eppic.db');

  if (!existsSync(dbPath)) {
    console.error(`\nNo database at ${dbPath}.`);
    console.error('Nothing has been written yet, or EPPIC_DB_PATH points somewhere else.\n');
    process.exit(1);
  }

  // Default next to the database, so a volume snapshot picks the backup up
  // too, but overridable for writing straight to a mounted disk or a sync
  // folder.
  const outDir = resolve(process.env['EPPIC_BACKUP_DIR'] ?? join(dirname(dbPath), 'backups'));
  mkdirSync(outDir, { recursive: true });

  const target = join(outDir, `eppic-${timestamp()}.db`);
  if (existsSync(target)) {
    console.error(`\n${target} already exists. Not overwriting it.\n`);
    process.exit(1);
  }

  const source = new DatabaseSync(dbPath, { readOnly: true });
  try {
    // Quoted and parameterless: VACUUM INTO takes a literal, not a binding.
    // The path is ours, not user input, but the quote-doubling keeps it
    // correct for a directory with an apostrophe in it.
    source.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    source.close();
  }

  // A backup nobody checked is a rumour. Open the result, confirm SQLite
  // considers it sound, and prove a known table is really in there.
  const copy = new DatabaseSync(target, { readOnly: true });
  let loans = 0;
  let integrity = 'unknown';
  try {
    integrity = String((copy.prepare('PRAGMA integrity_check').get() as Record<string, unknown>)?.['integrity_check'] ?? 'unknown');
    loans = Number((copy.prepare('SELECT COUNT(*) AS n FROM loans').get() as { n: number }).n);
  } finally {
    copy.close();
  }

  if (integrity !== 'ok') {
    console.error(`\nThe backup failed its integrity check: ${integrity}`);
    console.error(`Do not rely on ${target}.\n`);
    process.exit(1);
  }

  const live = statSync(dbPath).size;
  const walPath = `${dbPath}-wal`;
  const wal = existsSync(walPath) ? statSync(walPath).size : 0;

  console.log(`\nBacked up to ${target}`);
  console.log(`  ${human(statSync(target).size)}, integrity ok, ${loans} loan${loans === 1 ? '' : 's'}\n`);
  console.log(`  Source was ${human(live)} in eppic.db plus ${human(wal)} still in the write-ahead log.`);
  console.log('  Copying eppic.db on its own would have missed that second part,');
  console.log('  which is why this uses VACUUM INTO rather than a file copy.\n');
  console.log('To restore: stop the agent, put this file where EPPIC_DB_PATH points,');
  console.log('delete any -wal and -shm files beside it, and start the agent again.\n');
  console.log('Keep a copy somewhere that is not this machine.\n');
}

main();
