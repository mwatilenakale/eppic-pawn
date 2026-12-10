/**
 * Task 008: what calls `Collections` (book/collections.ts), now that the
 * hosting question is settled: one always-on Render process with a disk.
 *
 * - **A missed day is a missed day.** Each tick asks `Collections` for what is
 *   due *today*, in Windhoek. A final notice whose day passed while the
 *   process was down is never sent; it shows as missed, for a person to deal
 *   with.
 * - **Exactly once.** `Collections.send` reserves each notice in
 *   `collection_notices` before sending, so a restart, a second process or a
 *   double tick cannot send it twice. This class adds no state of its own.
 * - **Visible when it does not run.** Every run writes a `collections.run`
 *   audit row for the business day; diagnostics reads it and turns red when
 *   today's sending hours have started and there is no row.
 * - **Notifications only.** Nothing here approves, extends, sells or forfeits.
 *
 * Notices go out only between SEND_FROM_HOUR and SEND_UNTIL_HOUR, Windhoek
 * time, so nobody gets a final notice at midnight. These hours are when the
 * job runs, not a business rule. Once the playbook's opening hours are parsed
 * (execution plan T4), they should come from there.
 */

import type { Store } from '../store/index.ts';
import type { Collections, CollectionNotice } from './collections.ts';
import { businessDate, BUSINESS_TIMEZONE } from '../business-date.ts';
import { log, logError } from '../log.ts';

export const SEND_FROM_HOUR = 9;
export const SEND_UNTIL_HOUR = 18;

const HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TIMEZONE, hour: '2-digit', hourCycle: 'h23' });

export interface CollectionsRun {
  day: string;
  at: string;
  sent: number;
  failed: number;
  skipped: number;
  missedFinal: number;
}

/** The hour of the day in Windhoek, 0–23. */
export function businessHour(at: Date): number {
  return Number(HOUR.format(at));
}

export class CollectionsScheduler {
  readonly #store: Store;
  readonly #collections: Collections;
  readonly #now: () => Date;
  #running: Promise<CollectionsRun | null> | null = null;

  constructor(store: Store, collections: Collections, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#collections = collections;
    this.#now = now;
  }

  /** Inside today's sending hours? */
  inHours(at = this.#now()): boolean {
    const hour = businessHour(at);
    return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
  }

  /** The latest run, or the latest run on a given business day. */
  lastRun(day?: string): CollectionsRun | null {
    const row = (day
      ? this.#store.db.prepare("SELECT details FROM audit_log WHERE action = 'collections.run' AND entity_id = ? ORDER BY at DESC LIMIT 1").get(day)
      : this.#store.db.prepare("SELECT details FROM audit_log WHERE action = 'collections.run' ORDER BY at DESC LIMIT 1").get()) as { details: string } | undefined;
    return row ? JSON.parse(row.details) as CollectionsRun : null;
  }

  /** Send what is due today. Outside sending hours, does nothing. A second call while one runs gets the same run. */
  run(): Promise<CollectionsRun | null> {
    this.#running ??= this.#run().finally(() => { this.#running = null; });
    return this.#running;
  }

  async #run(): Promise<CollectionsRun | null> {
    const now = this.#now();
    if (!this.inHours(now)) return null;
    const due: CollectionNotice[] = [...this.#collections.reminders(), ...this.#collections.finalNotices()];
    const report: CollectionsRun = { day: businessDate(now), at: now.toISOString(), sent: 0, failed: 0, skipped: 0, missedFinal: this.#collections.missedFinalNotices().length };
    // One at a time: a handful of loans a day, and a failure must not stop the rest.
    for (const notice of due) {
      try {
        const result = await this.#collections.send(notice);
        if (result.state === 'accepted') report.sent += 1;
        else if (result.state === 'failed') report.failed += 1;
        else report.skipped += 1;
      } catch (error) {
        report.failed += 1;
        logError('collections.send_failed', error);
      }
    }
    this.#store.audit({ actor: 'system', action: 'collections.run', entity: 'collections', entityId: report.day, details: report });
    if (due.length || report.missedFinal) log('collections.run', { ...report });
    return report;
  }

  /** Checks every fifteen minutes. The timer does not keep the process alive. Returns a function that stops it. */
  start(everyMs = 15 * 60_000): () => void {
    const tick = () => { void this.run().catch((error) => logError('collections.run_failed', error)); };
    const first = setTimeout(tick, 60_000);
    const timer = setInterval(tick, everyMs);
    first.unref();
    timer.unref();
    return () => { clearTimeout(first); clearInterval(timer); };
  }
}
