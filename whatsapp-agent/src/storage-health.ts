/**
 * Is the database actually being kept?
 *
 * This exists because of a failure that took three days to name. The site
 * stopped remembering a customer's estimate between one page and the next,
 * and every explanation offered — the AI budget, the valuation model, the
 * merge that had just happened — was wrong. The real answer was that the
 * container writes to `/var/lib/eppic` and nothing was mounted there, so
 * every restart began with an empty database. Nothing logged it, because
 * from the inside an empty database and a new one look identical.
 *
 * So the system now says so itself. On each boot it reads the stamp it left
 * last time; if there is none, this database has never been booted before.
 * One line in the log answers the question outright:
 *
 *   storage.check  firstSeen=2026-12-09T08:14:02Z  boots=1  customers=0
 *
 * `boots=1` on a service that has been deployed a dozen times means the disk
 * is not persistent. `boots=14` means it is. That is the whole idea; there
 * is no cleverness in it, and it needed none.
 */

import { statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface StorageHealth {
  /** When this database file was first opened by the agent, ever. */
  firstSeenAt: string;
  /** How many times the agent has started against this same file. */
  boots: number;
  /** True when this boot created the stamp — a database with no history. */
  brandNew: boolean;
  /** Rows that a wipe would destroy, as a blunt but honest signal. */
  rows: { customers: number; loans: number; prechecks: number; staff: number };
  /** Where the file lives, so a surprising path is visible. */
  databasePath: string;
  /**
   * The verdict, in words, for a log line and the diagnostics page.
   *
   * Deliberately cautious: a first boot is *expected* on a new deployment, so
   * it is reported as unknown rather than as a fault. Only the combination of
   * a fresh stamp and existing records is impossible, and repeated first
   * boots are what the operator sees over time.
   */
  verdict: 'persistent' | 'first-boot' | 'suspect';
  explanation: string;
}

const STAMP_TABLE = `
  CREATE TABLE IF NOT EXISTS storage_stamp (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    first_seen TEXT NOT NULL,
    boots      INTEGER NOT NULL DEFAULT 0
  )`;

/**
 * Reads the stamp, counts what is there, and writes the stamp back.
 *
 * Created outside the migration list on purpose. A migration is a change to
 * the shape of the business's data and belongs in that numbered sequence;
 * this is a note the process leaves itself about its own disk, and it must
 * work even on a database whose migrations have not run yet.
 */
export function checkStorage(
  db: DatabaseSync,
  databasePath: string,
  options: { count?: boolean; now?: Date } = {},
): StorageHealth {
  // `count: false` reads the stamp without advancing it. The diagnostics
  // page calls this on every load, and a boot counter that climbs each time
  // somebody looks at it measures curiosity rather than restarts — which
  // would quietly destroy the one signal the whole file exists to give.
  const { count: advance = true, now = new Date() } = options;
  db.exec(STAMP_TABLE);

  const existing = db.prepare('SELECT first_seen, boots FROM storage_stamp WHERE id = 1').get() as
    | { first_seen: string; boots: number }
    | undefined;

  const brandNew = !existing;
  const firstSeenAt = existing?.first_seen ?? now.toISOString();
  const boots = advance ? (existing?.boots ?? 0) + 1 : (existing?.boots ?? 0);

  if (advance) {
    db.prepare(
      `INSERT INTO storage_stamp (id, first_seen, boots) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET boots = excluded.boots`,
    ).run(firstSeenAt, boots);
  }

  const rows = {
    customers: count(db, 'customers'),
    loans: count(db, 'loans'),
    prechecks: count(db, 'prechecks'),
    staff: count(db, 'users'),
  };

  const total = rows.customers + rows.loans + rows.prechecks + rows.staff;

  let verdict: StorageHealth['verdict'];
  let explanation: string;
  if (brandNew && total > 0) {
    // Records with no stamp: the table was added after the data, which is
    // the ordinary case the first time this ships. Says so rather than
    // crying wolf.
    verdict = 'persistent';
    explanation = `This database already holds ${total} records, so it survived at least one restart before the stamp existed.`;
  } else if (brandNew) {
    verdict = 'first-boot';
    explanation =
      'This database was created just now and is empty. That is correct for a first deployment. ' +
      'If this line says the same thing after the next restart, nothing is being kept and the disk is not persistent.';
  } else if (boots > 1 && total === 0) {
    verdict = 'persistent';
    explanation = `The file survived ${boots - 1} earlier restart${boots === 2 ? '' : 's'}; it is simply empty.`;
  } else {
    verdict = 'persistent';
    explanation = `The file has survived ${boots - 1} earlier restart${boots === 2 ? '' : 's'} holding ${total} records.`;
  }

  return { firstSeenAt, boots, brandNew, rows, databasePath, verdict, explanation };
}

function count(db: DatabaseSync, table: string): number {
  try {
    return Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  } catch {
    // A table the migrations have not created yet is not an error here.
    return 0;
  }
}

/**
 * Whether the database's directory looks like a mounted volume.
 *
 * On Render a persistent disk is a separate filesystem, so its block count
 * differs from the root filesystem's. Equal numbers mean the data is sitting
 * on the container's own ephemeral layer and will not outlive it.
 *
 * Best-effort, and reported as "unknown" rather than guessed: container
 * runtimes vary, and a wrong confident answer here would be worse than no
 * answer at all. The boot counter above is the reliable signal; this one
 * catches the problem before a restart has had to prove it.
 */
export function looksLikeMountedDisk(databasePath: string): boolean | null {
  try {
    const here = statfsSync(dirname(databasePath));
    const root = statfsSync('/');
    if (typeof here.blocks !== 'number' || typeof root.blocks !== 'number') return null;
    return here.blocks !== root.blocks || here.bsize !== root.bsize;
  } catch {
    return null;
  }
}
