/**
 * What we keep from an enquiry — playbook section 9, Lukas, 10 December 2026:
 * "if the contract is never signed, we will not need those pictures. We just
 * extract the information, we store the information, keep track of
 * conversations."
 *
 * Once an enquiry has ended — nothing said by either side for the number of
 * days the playbook gives (`enquiryPhotoDays`) — and the item has no signed
 * contract, the images are deleted from disk. Nothing else is:
 *
 * - the conversation stays, word for word;
 * - each photo's row stays: its kind, when it came, its digest, its size and
 *   what the AI read from it, with `discarded_at` saying the image is gone;
 * - an item with a loan (a signed contract) keeps every photo, identity
 *   documents included, because those are the loan record;
 * - an item waiting on the owner's decision is not an ended enquiry, however
 *   quiet the customer is: the silence is ours.
 *
 * Website application uploads follow the same rule, by the application's
 * last activity, and are kept if the applicant's phone number has a loan.
 *
 * No number in the playbook, nothing deleted.
 */

import { unlinkSync } from 'node:fs';
import type { Store } from './index.ts';
import type { Rules } from '../playbook/index.ts';
import { log, logError } from '../log.ts';

const DAY_MS = 86_400_000;

export interface RetentionResult {
  photos: number;
  uploads: number;
  bytes: number;
  days: number | null;
}

export class PhotoRetention {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #now: () => Date;

  constructor(store: Store, rules: Rules, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#rules = rules;
    this.#now = now;
  }

  /** Photos whose enquiry has ended, and whose image is still on disk. */
  due(): { photos: { id: string; media_path: string; bytes: number | null }[]; uploads: { id: string; media_path: string; bytes: number }[]; checks: { id: string; media_path: string; bytes: number }[] } {
    const days = this.#rules.playbook.enquiryPhotoDays;
    if (days === null) return { photos: [], uploads: [], checks: [] };
    const cutoff = new Date(this.#now().getTime() - days * DAY_MS).toISOString();
    const photos = this.#store.db.prepare(
      `SELECT p.id, p.media_path, p.bytes FROM item_photos p JOIN items i ON i.id = p.item_id
       WHERE p.discarded_at IS NULL AND p.created_at < ? AND i.updated_at < ?
         AND NOT EXISTS (SELECT 1 FROM loans l WHERE l.item_id = i.id)
         AND NOT EXISTS (SELECT 1 FROM contracts c WHERE c.item_id = i.id AND c.loan_id IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.item_id = i.id AND a.status = 'pending')
         AND NOT EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
                         WHERE c.customer_id = i.customer_id AND m.created_at >= ?)`,
    ).all(cutoff, cutoff, cutoff) as { id: string; media_path: string; bytes: number | null }[];
    const uploads = this.#store.db.prepare(
      `SELECT u.id, u.media_path, u.bytes FROM web_application_uploads u JOIN web_applications w ON w.id = u.application_id
       WHERE u.discarded_at IS NULL AND u.created_at < ? AND w.updated_at < ?
         AND NOT EXISTS (SELECT 1 FROM loans l JOIN customers c ON c.id = l.customer_id WHERE c.phone = w.phone)`,
    ).all(cutoff, cutoff) as { id: string; media_path: string; bytes: number }[];
    // Photos given with a website value check: the same schedule, kept while
    // the figure is still waiting on Lukas. The application asks for its own
    // item photos, and keeps them by its own rule above.
    const checks = this.#store.db.prepare(
      `SELECT p.id, p.media_path, p.bytes FROM value_check_photos p
       WHERE p.discarded_at IS NULL AND p.created_at < ?
         AND NOT EXISTS (SELECT 1 FROM value_reviews r WHERE r.check_id = p.check_id AND r.status = 'pending')`,
    ).all(cutoff) as { id: string; media_path: string; bytes: number }[];
    return { photos, uploads, checks };
  }

  /** Delete the images of ended enquiries. The records stay. */
  sweep(): RetentionResult {
    const days = this.#rules.playbook.enquiryPhotoDays;
    const { photos, uploads, checks } = this.due();
    const at = this.#now().toISOString();
    let bytes = 0;
    let deletedPhotos = 0;
    let deletedUploads = 0;
    for (const [table, rows] of [['item_photos', photos], ['web_application_uploads', uploads], ['value_check_photos', checks]] as const) {
      const mark = this.#store.db.prepare(`UPDATE ${table} SET discarded_at = ? WHERE id = ? AND discarded_at IS NULL`);
      for (const row of rows) {
        if (!removeFile(row.media_path)) continue;
        mark.run(at, row.id);
        bytes += row.bytes ?? 0;
        if (table === 'item_photos') deletedPhotos += 1; else deletedUploads += 1;
      }
    }
    if (deletedPhotos || deletedUploads) {
      this.#store.audit({ actor: 'system', action: 'media.enquiry_photos_deleted', entity: 'retention', entityId: at.slice(0, 10), details: { photos: deletedPhotos, uploads: deletedUploads, bytes, days } });
    }
    log('media.retention', { photos: deletedPhotos, uploads: deletedUploads, bytes, days: days ?? 'not set' });
    return { photos: deletedPhotos, uploads: deletedUploads, bytes, days };
  }

  /** Every few hours; the work is a query and a few deletes. */
  start(everyMs = 6 * 3_600_000): () => void {
    const tick = () => { try { this.sweep(); } catch (error) { logError('media.retention_failed', error); } };
    const first = setTimeout(tick, 60_000);
    const timer = setInterval(tick, everyMs);
    first.unref();
    timer.unref();
    return () => { clearTimeout(first); clearInterval(timer); };
  }
}

/** True once the file is gone — including when it already was. */
function removeFile(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    logError('media.retention_delete_failed', error);
    return false;
  }
}
