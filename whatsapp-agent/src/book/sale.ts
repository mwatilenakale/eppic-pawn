/**
 * Authorising a sale, and the photographs that have to come first.
 *
 * Lukas, 6 December 2026:
 *
 *   *"before taking pictures, you must first ask, is this item ready to be
 *   sold? Has been forfeited, grace period has passed, it's not paid for,
 *   should we sell this one? So once I approve sale, then it must drop tasks
 *   to ensure that proper pictures of the item is taken."*
 *
 * Four steps, in that order, and the order is the whole point:
 *
 *   1. **The lawful basis is asserted** — forfeited, grace passed, unpaid.
 *      Three separate confirmations, because they are three different claims.
 *   2. **He decides.** Nobody else can, enforced by capability and by trigger.
 *   3. **Staff photograph it.** A job, not an afterthought.
 *   4. **Then it can be listed.** Refused before the photographs exist.
 *
 * An item still under loan, still inside grace, or already paid off belongs to
 * the customer. The three questions exist so it cannot become stock by
 * accident, and they are asked before the commercial question rather than
 * alongside it — a shop that asks "shall we sell this?" first and checks
 * afterwards has already made the mistake.
 *
 * This module authorises. It does not sell: recording the money is the
 * ledger's job and goes through the existing entries rather than a parallel
 * set of books.
 */

import { randomUUID } from 'node:crypto';
import type { Store, User } from '../store/index.ts';
import type { Rules } from '../playbook/index.ts';
import { can } from '../staff/access.ts';
import { businessDate } from '../business-date.ts';
import { formatAmount } from '../money.ts';
import { Evidence, itemKey } from '../valuator/evidence.ts';
import { TIER } from '../valuator/standards.ts';

export class SaleError extends Error {}

export type SaleStatus = 'pending' | 'authorized' | 'declined' | 'withdrawn';

export interface SaleAuthorization {
  id: string;
  item_id: string;
  loan_id: string | null;
  forfeited: number;
  grace_passed: number;
  unpaid: number;
  status: SaleStatus;
  authorized_by: string | null;
  authorized_at: string | null;
  note: string;
  photo_task_at: string | null;
  photos_done_at: string | null;
  photos_done_by: string | null;
  listed_at: string | null;
  listed_price_cents: number | null;
  /** When it actually sold, and for how much (migration 25). */
  sold_at?: string | null;
  sold_price_cents?: number | null;
  created_at: string;
  updated_at: string;
}

/** What the shop can see about an item before anyone is asked anything. */
export interface SaleBasis {
  forfeited: boolean;
  gracePassed: boolean;
  unpaid: boolean;
  /** Plain sentences, for the message that asks him. */
  findings: string[];
  /** True when all three hold, so the question is worth asking at all. */
  sellable: boolean;
}

export class Sales {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #now: () => Date;

  constructor(store: Store, rules: Rules, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#rules = rules;
    this.#now = now;
  }

  /**
   * What the records say, before he is asked.
   *
   * Checked rather than taken on trust, because the point of asking him three
   * questions is defeated if the system cannot tell him the answers it already
   * knows. If the records disagree with the basis he is about to assert, he
   * should see that before he answers, not after.
   */
  basis(itemId: string): SaleBasis {
    const loan = this.#store.db
      .prepare('SELECT * FROM loans WHERE item_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(itemId) as Record<string, unknown> | undefined;

    const findings: string[] = [];

    if (!loan) {
      findings.push('No loan is recorded against this item, so there is nothing to forfeit.');
      return { forfeited: false, gracePassed: false, unpaid: false, findings, sellable: false };
    }

    const status = String(loan['status'] ?? '');
    const graceEnds = String(loan['grace_ends_date'] ?? '');
    const today = businessDate(this.#now());

    const forfeited = status === 'forfeited';
    const gracePassed = Boolean(graceEnds) && graceEnds < today;
    const unpaid = status !== 'paid';

    findings.push(forfeited
      ? 'The loan is recorded as forfeited.'
      : `The loan status is "${status}", not forfeited.`);
    findings.push(gracePassed
      ? `Grace ended on ${graceEnds}; today is ${today}.`
      : `Grace ${graceEnds ? `ends ${graceEnds}` : 'has no recorded end date'} — not yet passed (today is ${today}).`);
    findings.push(unpaid
      ? 'The loan is not recorded as paid.'
      : 'The loan is recorded as PAID — this item belongs to the customer.');

    return { forfeited, gracePassed, unpaid, findings, sellable: forfeited && gracePassed && unpaid };
  }

  /**
   * Put the question to him. Creates nothing sellable; only a pending ask.
   *
   * Deliberately allowed even when the basis does not hold, so the message he
   * receives can say so — a silent refusal would leave him wondering why an
   * item never came up for sale.
   */
  ask(itemId: string, actor: User): { authorization: SaleAuthorization; basis: SaleBasis; ownerMessage: string } {
    const item = this.#store.item(itemId);
    if (!item) throw new SaleError('No such item.');

    const existing = this.#liveFor(itemId);
    if (existing) {
      return {
        authorization: existing,
        basis: this.basis(itemId),
        ownerMessage: existing.status === 'authorized'
          ? `${item.description || 'That item'} is already authorised for sale.`
          : `${item.description || 'That item'} is already waiting on your decision.`,
      };
    }

    const basis = this.basis(itemId);
    const loan = this.#store.db
      .prepare('SELECT id FROM loans WHERE item_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(itemId) as { id: string } | undefined;

    const now = this.#now().toISOString();
    const row: SaleAuthorization = {
      id: randomUUID(), item_id: itemId, loan_id: loan?.id ?? null,
      forfeited: 0, grace_passed: 0, unpaid: 0,
      status: 'pending', authorized_by: null, authorized_at: null, note: '',
      photo_task_at: null, photos_done_at: null, photos_done_by: null,
      listed_at: null, listed_price_cents: null,
      created_at: now, updated_at: now,
    };

    this.#store.db
      .prepare(
        `INSERT INTO sale_authorizations (id, item_id, loan_id, status, created_at, updated_at)
         VALUES (?,?,?,'pending',?,?)`,
      )
      .run(row.id, row.item_id, row.loan_id, now, now);

    this.#store.audit({
      actor: actor.id, action: 'sale.asked', entity: 'sale_authorization', entityId: row.id,
      details: { itemId, sellable: basis.sellable },
    });

    const reference = row.id.slice(0, 4).toUpperCase();
    const ownerMessage = [
      `*Sell this one?* ${item.description || 'Item'}`,
      '',
      'Before it can be sold, three things have to be true:',
      ...basis.findings.map((finding) => `  • ${finding}`),
      '',
      basis.sellable
        ? `Reply *SELL OK ${reference}* to authorise the sale, or *SELL NO ${reference}* to keep it.`
        : '*The records do not support a sale yet.* Nothing has been authorised. '
          + `If you believe they are wrong, reply *SELL OK ${reference}* and say why — it will be recorded as your call.`,
      '',
      'Authorising does not list it. It creates a job for staff to photograph the item first.',
    ].join('\n');

    return { authorization: row, basis, ownerMessage };
  }

  /**
   * His decision. The only route by which an item becomes sellable, and the
   * step that creates the photograph job.
   */
  authorize(id: string, owner: User, note = ''): { authorization: SaleAuthorization; ownerMessage: string } {
    this.#requireOwner(owner);

    const row = this.get(id);
    if (!row) throw new SaleError('No such sale authorisation.');
    if (row.status === 'authorized') return { authorization: row, ownerMessage: 'Already authorised.' };
    if (row.status !== 'pending') throw new SaleError(`A ${row.status} authorisation cannot be authorised.`);

    const basis = this.basis(row.item_id);
    const now = this.#now().toISOString();

    // All three bases are recorded as asserted. Where the records disagree
    // with him, that disagreement is written down rather than smoothed over:
    // the register a dealer must be able to show should say what was claimed
    // and what the records said at the time.
    const overridden = !basis.sellable;

    this.#store.transaction(() => {
      this.#store.db
        .prepare(
          `UPDATE sale_authorizations SET forfeited = 1, grace_passed = 1, unpaid = 1,
             status = 'authorized', authorized_by = ?, authorized_at = ?, note = ?,
             photo_task_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(owner.id, now, note.trim(), now, now, id);

      this.#store.audit({
        actor: owner.id, action: 'sale.authorized', entity: 'sale_authorization', entityId: id,
        details: {
          itemId: row.item_id,
          recordsSupported: basis.sellable,
          overriddenAgainstRecords: overridden,
          findings: basis.findings,
          note: note.trim(),
        },
      });
    });

    const item = this.#store.item(row.item_id);
    const reference = id.slice(0, 4).toUpperCase();

    return {
      authorization: this.get(id)!,
      ownerMessage: [
        `Authorised: ${item?.description || 'the item'} may be sold.`,
        overridden
          ? '\n*Recorded as your call against the records*, which said:\n'
            + basis.findings.map((finding) => `  • ${finding}`).join('\n')
          : '',
        '',
        '*A job is now waiting for staff:* photograph this item properly before it goes on sale.',
        `It cannot be listed until those photographs are in. Reference *${reference}*.`,
      ].filter(Boolean).join('\n'),
    };
  }

  /** He says no. The item stays the customer's. */
  decline(id: string, owner: User, note = ''): SaleAuthorization {
    this.#requireOwner(owner);
    const row = this.get(id);
    if (!row) throw new SaleError('No such sale authorisation.');
    if (row.status !== 'pending') throw new SaleError(`A ${row.status} authorisation cannot be declined.`);

    const now = this.#now().toISOString();
    this.#store.db
      .prepare("UPDATE sale_authorizations SET status = 'declined', note = ?, updated_at = ? WHERE id = ?")
      .run(note.trim(), now, id);
    this.#store.audit({
      actor: owner.id, action: 'sale.declined', entity: 'sale_authorization', entityId: id,
      details: { itemId: row.item_id, note: note.trim() },
    });
    return this.get(id)!;
  }

  /** The photograph jobs waiting for staff — authorised, not yet photographed. */
  photoTasks(): (SaleAuthorization & { description: string })[] {
    return this.#store.db
      .prepare(
        `SELECT s.*, COALESCE(i.description, '') AS description
         FROM sale_authorizations s JOIN items i ON i.id = s.item_id
         WHERE s.status = 'authorized' AND s.photo_task_at IS NOT NULL AND s.photos_done_at IS NULL
         ORDER BY s.photo_task_at`,
      )
      .all() as unknown as (SaleAuthorization & { description: string })[];
  }

  /**
   * Staff confirm the photographs are taken. Not an approval — staff may do
   * this, as they may complete an inspection worksheet.
   */
  photographsTaken(id: string, actor: User): SaleAuthorization {
    if (!can(actor, 'inspections.work')) {
      throw new SaleError('Recording photographs is not something this number can do.');
    }
    const row = this.get(id);
    if (!row) throw new SaleError('No such sale authorisation.');
    if (row.status !== 'authorized') throw new SaleError('That item is not authorised for sale.');

    // At least one photograph has to actually exist. A tick box is not a
    // photograph, and a listing with no pictures is the thing this prevents.
    const photos = Number(
      (this.#store.db.prepare('SELECT COUNT(*) AS n FROM item_photos WHERE item_id = ?').get(row.item_id) as { n: number }).n,
    );
    if (photos === 0) {
      throw new SaleError('No photographs are stored against this item yet.');
    }

    const now = this.#now().toISOString();
    this.#store.db
      .prepare('UPDATE sale_authorizations SET photos_done_at = ?, photos_done_by = ?, updated_at = ? WHERE id = ?')
      .run(now, actor.id, now, id);
    this.#store.audit({
      actor: actor.id, action: 'sale.photographed', entity: 'sale_authorization', entityId: id,
      details: { itemId: row.item_id, photos },
    });
    return this.get(id)!;
  }

  /**
   * Put it on sale. Refused unless authorised and photographed — in code
   * here, and again by trigger in the schema.
   */
  list(id: string, owner: User, priceCents: number): SaleAuthorization {
    this.#requireOwner(owner);
    const row = this.get(id);
    if (!row) throw new SaleError('No such sale authorisation.');
    if (row.status !== 'authorized') throw new SaleError('That item is not authorised for sale.');
    if (!row.photos_done_at) throw new SaleError('That item has not been photographed yet.');
    if (!Number.isSafeInteger(priceCents) || priceCents <= 0) {
      throw new SaleError('A selling price in cents is required.');
    }

    const now = this.#now().toISOString();
    this.#store.db
      .prepare('UPDATE sale_authorizations SET listed_at = ?, listed_price_cents = ?, updated_at = ? WHERE id = ?')
      .run(now, priceCents, now, id);
    this.#store.audit({
      actor: owner.id, action: 'sale.listed', entity: 'sale_authorization', entityId: id,
      details: { itemId: row.item_id, priceCents, price: formatAmount(priceCents) },
    });
    return this.get(id)!;
  }

  /**
   * It sold, and for this much.
   *
   * The price the shop actually got is the best evidence there is of what
   * such an item is worth (valuation roadmap, tier 1), so it is recorded as
   * market evidence at the same time. It also takes the item off the shop
   * page. Owner only, like the listing it closes.
   */
  markSold(id: string, owner: User, priceCents: number): SaleAuthorization {
    this.#requireOwner(owner);
    const row = this.get(id);
    if (!row) throw new SaleError('No such sale authorisation.');
    if (row.status !== 'authorized' || !row.listed_at) throw new SaleError('Only a listed item can be marked sold.');
    if (row.sold_at) throw new SaleError('That item is already marked sold.');
    if (!Number.isSafeInteger(priceCents) || priceCents <= 0) throw new SaleError('A selling price in cents is required.');

    const now = this.#now();
    const item = this.#store.item(row.item_id);
    this.#store.db
      .prepare('UPDATE sale_authorizations SET sold_at = ?, sold_price_cents = ?, updated_at = ? WHERE id = ?')
      .run(now.toISOString(), priceCents, now.toISOString(), id);
    if (item) {
      new Evidence(this.#store, this.#now).add([{
        itemKey: itemKey(item.category_slug, item.description),
        categorySlug: item.category_slug,
        title: item.description,
        priceCents,
        currency: 'NAD',
        kind: 'our-sale',
        country: 'NA',
        tier: TIER.ownSale,
        sourceName: 'Eppic Pawn Shop',
        seenOn: businessDate(now),
        capturedBy: 'sale',
        itemId: item.id,
        note: row.listed_price_cents ? `listed at ${formatAmount(row.listed_price_cents)}` : '',
      }]);
    }
    this.#store.audit({
      actor: owner.id, action: 'sale.sold', entity: 'sale_authorization', entityId: id,
      details: { itemId: row.item_id, priceCents, price: formatAmount(priceCents) },
    });
    return this.get(id)!;
  }

  /** Listed and not yet sold, for the page where a sale is recorded. */
  onSale(): (SaleAuthorization & { description: string })[] {
    return this.sellableItems();
  }

  /** Items that may lawfully be shown in the shop. Nothing else, ever. */
  sellableItems(): (SaleAuthorization & { description: string })[] {
    return this.#store.db
      .prepare(
        `SELECT s.*, COALESCE(i.description, '') AS description
         FROM sale_authorizations s JOIN items i ON i.id = s.item_id
         WHERE s.status = 'authorized' AND s.listed_at IS NOT NULL AND s.sold_at IS NULL
         ORDER BY s.listed_at DESC`,
      )
      .all() as unknown as (SaleAuthorization & { description: string })[];
  }

  pending(): SaleAuthorization[] {
    return this.#store.db
      .prepare("SELECT * FROM sale_authorizations WHERE status = 'pending' ORDER BY created_at")
      .all() as unknown as SaleAuthorization[];
  }

  get(id: string): SaleAuthorization | null {
    return (this.#store.db.prepare('SELECT * FROM sale_authorizations WHERE id = ?').get(id) as SaleAuthorization | undefined) ?? null;
  }

  /** Resolves the short reference quoted in a WhatsApp reply. */
  byReference(reference: string): SaleAuthorization | null {
    const wanted = reference.trim().toUpperCase();
    return this.#store.db
      .prepare("SELECT * FROM sale_authorizations WHERE status IN ('pending','authorized')")
      .all()
      .map((row) => row as unknown as SaleAuthorization)
      .find((row) => row.id.slice(0, 4).toUpperCase() === wanted) ?? null;
  }

  #liveFor(itemId: string): SaleAuthorization | null {
    return (this.#store.db
      .prepare("SELECT * FROM sale_authorizations WHERE item_id = ? AND status IN ('pending','authorized') LIMIT 1")
      .get(itemId) as SaleAuthorization | undefined) ?? null;
  }

  #requireOwner(user: User): void {
    if (!user?.id || typeof user.id !== 'string' || !can(user, 'approvals.decide')) {
      // Said to staff, not customers: "our team" would include the person told no.
      throw new SaleError('Only the owner may authorise a sale.');
    }
  }
}
