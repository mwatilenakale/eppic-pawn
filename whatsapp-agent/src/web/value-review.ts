/**
 * A website value check that Lukas verifies before the customer sees a
 * figure (Lukas, 11 December 2026; playbook section 12, step 3).
 *
 * When no owner-verified valuation from the last 14 days fits the item, and
 * the category is not one he has cleared for automatic estimates, the figure
 * the engine proposes — or none, when it has no evidence — goes to him on
 * WhatsApp. He verifies it as it is, edits it, or declines. What he decided is
 * stored here (who, when, the amounts) and, for a verified figure, in the
 * price memory, so the next customer with the same item gets it straight
 * away. A model estimate he did not review is never written there.
 *
 * The commands are his usual ones, with this check's reference: *APPROVE REF*,
 * *APPROVE REF 3000* (the pawn loan, as on WhatsApp), *ADJUST REF market
 * 8000*, *DECLINE REF reason*. A bare "OK" never decides one of these: a
 * reference is always needed, so an acknowledgement cannot verify a figure.
 *
 * Nothing here sends anything. The router sends his messages and the
 * customer's, and sends a customer's only inside WhatsApp's 24-hour window —
 * a figure is never pushed as a paid message (Lukas, 11 December 2026).
 */

import { randomUUID } from 'node:crypto';
import type { Store, User } from '../store/index.ts';
import type { Rules } from '../playbook/index.ts';
import { can } from '../staff/access.ts';
import { formatAmount, percentOf, round } from '../money.ts';
import { referenceFor } from '../reference.ts';
import { parseOwnerReply } from '../approval/index.ts';
import { applyAdjustment, type Figures, type FigureEdits } from '../valuator/adjust.ts';
import { PriceMemory } from '../valuator/memory.ts';
import { describeAttributes, type ItemAttributes } from '../valuator/condition.ts';
import { normalizePhone, samePhone } from '../whatsapp/webhook.ts';

export interface ReviewRow {
  id: string;
  check_id: string;
  reference: string;
  status: 'pending' | 'verified' | 'declined';
  proposed_market_cents: number | null;
  proposed_loan_cents: number | null;
  proposed_buy_cents: number | null;
  market_cents: number | null;
  assessed_cents: number | null;
  loan_cents: number | null;
  buy_cents: number | null;
  note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  phone: string | null;
  sent_at: string | null;
  /** When the request reached Lukas; null if it has not. */
  owner_notified_at: string | null;
  /** Which parts reached Lukas (buttons/photos) since migration 36; null on older rows. */
  owner_delivery: string | null;
  created_at: string;
}

/** What of the request to Lukas has been delivered, recorded after each part. */
export interface OwnerDelivery {
  buttons: boolean;
  photosSent: number;
}

interface CheckFacts { id: string; category_slug: string; description: string; attributes: string; product_key: string }

export interface ReviewDecision {
  ownerMessage: string;
  review?: ReviewRow;
}

/** The reason he typed, as a sentence of its own: "too old" → "Too old." */
export function asSentence(note: string): string {
  const text = note.trim();
  return text.charAt(0).toUpperCase() + text.slice(1) + (/[.!?…]$/.test(text) ? '' : '.');
}

export class ValueReviews {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #now: () => Date;
  readonly #publicBaseUrl: string;

  constructor(store: Store, rules: Rules, options: { clock?: () => Date; publicBaseUrl?: string } = {}) {
    this.#store = store;
    this.#rules = rules;
    this.#now = options.clock ?? (() => new Date());
    this.#publicBaseUrl = (options.publicBaseUrl ?? '').replace(/\/$/, '');
  }

  forCheck(checkId: string): ReviewRow | null {
    return (this.#store.db.prepare('SELECT * FROM value_reviews WHERE check_id = ?').get(checkId) as ReviewRow | undefined) ?? null;
  }

  get(id: string): ReviewRow | null {
    return (this.#store.db.prepare('SELECT * FROM value_reviews WHERE id = ?').get(id) as ReviewRow | undefined) ?? null;
  }

  byReference(reference: string): ReviewRow | null {
    return (this.#store.db.prepare('SELECT * FROM value_reviews WHERE reference = ?').get(reference.toUpperCase()) as ReviewRow | undefined) ?? null;
  }

  /**
   * Verified figures not yet sent to this number on WhatsApp. The number is
   * compared after normalization, so the same number badly typed on the page
   * (a missing leading 0) is the same customer — and no other row is matched.
   */
  unsentFor(phone: string): ReviewRow[] {
    const wanted = normalizePhone(phone);
    const rows = this.#store.db.prepare("SELECT * FROM value_reviews WHERE phone IS NOT NULL AND status != 'pending' AND sent_at IS NULL ORDER BY created_at")
      .all() as unknown as ReviewRow[];
    return rows.filter((review) => samePhone(review.phone!, wanted));
  }

  /** Unsent figures for this number's checks, after the named one (by id). */
  unsentForExcept(phone: string, namedId: string): ReviewRow[] {
    return this.unsentFor(phone).filter((review) => review.id !== namedId);
  }

  /**
   * Opens the review for a check, once. A second call — a reload, a second
   * tab — returns the same review, so Lukas is never asked twice.
   */
  open(checkId: string, proposed: Figures | null): { review: ReviewRow; created: boolean } {
    const existing = this.forCheck(checkId);
    if (existing) return { review: existing, created: false };
    let id = randomUUID();
    // A reference must not be one Lukas could confuse with a pending application's.
    const taken = (reference: string) => Boolean(this.#store.db.prepare('SELECT 1 FROM value_reviews WHERE reference = ?').get(reference))
      || this.#store.pendingApprovals().some((approval) => referenceFor(approval.id) === reference);
    while (taken(referenceFor(id))) id = randomUUID();
    this.#store.db.prepare(
      `INSERT INTO value_reviews (id, check_id, reference, proposed_market_cents, proposed_loan_cents, proposed_buy_cents, created_at)
       VALUES (?,?,?,?,?,?,?)`,
    ).run(id, checkId, referenceFor(id), proposed?.marketValueCents ?? null, proposed?.loanCents ?? null, proposed?.buyNowCents ?? null, this.#now().toISOString());
    this.#store.audit({ actor: 'website', action: 'value_review.requested', entity: 'value_review', entityId: id, details: { checkId, proposed } });
    return { review: this.get(id)!, created: true };
  }

  /** The customer's WhatsApp number, given on the page after the wait. Optional. */
  setPhone(id: string, phone: string): void {
    this.#store.db.prepare('UPDATE value_reviews SET phone = ? WHERE id = ?').run(phone, id);
    this.#store.audit({ actor: 'website', action: 'value_review.phone_given', entity: 'value_review', entityId: id, details: {} });
  }

  /** Every check waiting on Lukas, oldest first. */
  pending(): ReviewRow[] {
    return this.#store.db.prepare("SELECT * FROM value_reviews WHERE status = 'pending' ORDER BY created_at").all() as unknown as ReviewRow[];
  }

  markOwnerNotified(id: string): void {
    this.#store.db.prepare('UPDATE value_reviews SET owner_notified_at = ? WHERE id = ?').run(this.#now().toISOString(), id);
  }

  /**
   * What of the request to Lukas has been delivered. NULL (a row from before
   * migration 36) is complete: it was sent whole or not at all, and is never
   * treated as missing parts.
   */
  ownerDelivery(review: ReviewRow): OwnerDelivery | null {
    if (review.owner_delivery === null || review.owner_delivery === undefined) return null;
    try {
      const parsed = JSON.parse(review.owner_delivery) as Partial<OwnerDelivery>;
      return {
        buttons: parsed.buttons === true,
        photosSent: Number.isSafeInteger(parsed.photosSent) && (parsed.photosSent as number) >= 0 ? (parsed.photosSent as number) : 0,
      };
    } catch {
      return { buttons: false, photosSent: 0 };
    }
  }

  recordOwnerDelivery(id: string, delivery: OwnerDelivery): void {
    this.#store.db.prepare('UPDATE value_reviews SET owner_delivery = ? WHERE id = ?')
      .run(JSON.stringify({ buttons: delivery.buttons, photosSent: delivery.photosSent }), id);
  }

  markSent(id: string): void {
    this.#store.db.prepare('UPDATE value_reviews SET sent_at = ? WHERE id = ? AND sent_at IS NULL').run(this.#now().toISOString(), id);
  }

  /** What Lukas verified, as the customer will see it. */
  figures(review: ReviewRow): Figures | null {
    if (review.status !== 'verified' || review.loan_cents === null || review.buy_cents === null) return null;
    return { marketValueCents: review.market_cents, assessedValueCents: review.assessed_cents, loanCents: review.loan_cents, buyNowCents: review.buy_cents };
  }

  check(review: ReviewRow): CheckFacts {
    return this.#store.db.prepare('SELECT id, category_slug, description, attributes, product_key FROM value_checks WHERE id = ?').get(review.check_id) as unknown as CheckFacts;
  }

  /** The item's name: the recognised product, else what the customer typed. */
  label(check: CheckFacts): string {
    const product = this.#store.db.prepare('SELECT label FROM products WHERE key = ?').get(check.product_key) as { label: string } | undefined;
    return product?.label ?? check.description;
  }

  link(review: ReviewRow): string {
    return `${this.#publicBaseUrl}/value/${review.check_id}`;
  }

  /** The request to Lukas. Names him freely: it goes to him alone. */
  ownerMessage(review: ReviewRow, photos: number): string {
    const check = this.check(review);
    const category = this.#rules.category(check.category_slug);
    const ref = review.reference;
    const proposed = review.proposed_loan_cents !== null
      ? [
          '*Proposed* (an estimate, not yet verified):',
          review.proposed_market_cents !== null ? `Market value: ${formatAmount(review.proposed_market_cents)}` : null,
          `Pawn loan: *${formatAmount(review.proposed_loan_cents)}*`,
          review.proposed_buy_cents !== null ? `Purchase offer: *${formatAmount(review.proposed_buy_cents)}*` : null,
        ].filter(Boolean).join('\n')
      : '*No proposed figure*: there are not enough recent prices for this item.';
    return [
      `*Website value check ${ref}* — ${this.label(check)}`,
      `${category?.label ?? check.category_slug} · ${describeAttributes(JSON.parse(check.attributes) as Partial<ItemAttributes>)}`,
      photos ? `${photos} photo${photos === 1 ? '' : 's'} from the customer follow.` : 'No photos given.',
      '',
      proposed,
      '',
      review.proposed_loan_cents !== null
        ? `*APPROVE ${ref}* to verify it · *APPROVE ${ref} 3000* for another pawn loan · *ADJUST ${ref} market 8000* · *DECLINE ${ref} reason*`
        : `*APPROVE ${ref} 3000* to set the pawn loan · *ADJUST ${ref} market 8000* · *DECLINE ${ref} reason*`,
      'The customer is waiting on the website and sees nothing until you reply. What you verify is reused for this item for ' +
        `${this.#rules.playbook.adjustmentMemoryDays} days.`,
    ].join('\n');
  }

  /** The figure for the customer, on WhatsApp. Never Lukas's name. */
  customerMessage(review: ReviewRow): string {
    const check = this.check(review);
    if (review.status === 'declined') {
      return `Our team has looked at your ${this.label(check)} (value check ${review.reference}) and can't make an offer on this one, sorry.` +
        (review.note ? ` ${asSentence(review.note)}` : '') +' You are welcome to check something else on our website.';
    }
    const figures = this.figures(review)!;
    const { minimumLoanCents } = this.#rules.playbook.loanSizing;
    // The page says the same: no figures, and nothing to accept.
    if (figures.loanCents < minimumLoanCents) {
      return `Our team has looked at your ${this.label(check)} (value check ${review.reference}). This one is too small for us, sorry: we don't take on loans under ${formatAmount(minimumLoanCents)}. ` +
        'If you have something worth more, you are welcome to check it on our website.';
    }
    return [
      `Your preliminary estimate for your ${this.label(check)} (value check ${review.reference}):`,
      '',
      figures.marketValueCents !== null ? `Estimated current market value: *${formatAmount(figures.marketValueCents)}*` : null,
      `Estimated pawn loan: ${formatAmount(figures.loanCents)}`,
      `Estimated purchase offer: ${formatAmount(figures.buyNowCents)}`,
      '',
      'This is preliminary: the final amount follows the inspection, the ownership check and approval.',
      `To accept it, open ${this.link(review)}`,
    ].filter((line) => line !== null).join('\n');
  }

  /**
   * His reply, if it is about a website check: a command with the reference
   * of one. Null for anything else, which goes on to the application
   * approvals exactly as before.
   */
  decide(text: string, owner: User): ReviewDecision | null {
    const reply = parseOwnerReply(text);
    if (reply.action === 'help') return null;
    if (!reply.reference) return this.#whichOne(text);
    const review = this.byReference(reply.reference);
    if (!review) return null;
    if (!can(owner, 'approvals.decide')) return { ownerMessage: 'Only Lukas can verify or decline a website figure.' };
    if (review.status !== 'pending') {
      // An application waiting under the same code is the one he means.
      if (this.#store.pendingApprovals().some((approval) => referenceFor(approval.id) === review.reference)) return null;
      return { ownerMessage: `${review.reference} was already ${review.status} — nothing changed.` };
    }
    const at = this.#now().toISOString();

    if (reply.action === 'decline') {
      this.#store.db.prepare("UPDATE value_reviews SET status = 'declined', note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'")
        .run(reply.note, owner.id, at, review.id);
      this.#store.audit({ actor: owner.id, action: 'value_review.declined', entity: 'value_review', entityId: review.id, details: { note: reply.note } });
      return { ownerMessage: `Declined ${review.reference}. The customer's page now says we can't make an offer.`, review: this.get(review.id)! };
    }

    const edits: FigureEdits = reply.action === 'adjust' ? reply.edits : reply.amountCents !== null ? { loan: reply.amountCents } : {};
    if (reply.action === 'adjust' && Object.keys(edits).length === 0) {
      return { ownerMessage: `I couldn't read a figure in that, so nothing was changed. Write amounts in full, e.g. *ADJUST ${review.reference} market 8000* or *ADJUST ${review.reference} 3500* for the pawn loan.` };
    }
    if (Object.values(edits).some((amount) => !Number.isSafeInteger(amount) || amount <= 0)) {
      return { ownerMessage: 'Every figure must be a positive amount. Nothing was changed.' };
    }
    const figures = this.#verifiedFigures(review, edits);
    if (!figures) {
      return { ownerMessage: `${review.reference} has no proposed figure. Reply *APPROVE ${review.reference} 3000* with the pawn loan, or *ADJUST ${review.reference} market 8000*.` };
    }
    this.#store.db.prepare(
      `UPDATE value_reviews SET status = 'verified', market_cents = ?, assessed_cents = ?, loan_cents = ?, buy_cents = ?,
         decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'`,
    ).run(figures.marketValueCents, figures.assessedValueCents, figures.loanCents, figures.buyNowCents, owner.id, at, review.id);
    const check = this.check(review);
    // Owner-verified knowledge (playbook section 3): his figure, with the
    // condition it was for. Only here — a proposal he never saw is not.
    new PriceMemory(this.#store, this.#rules, { clock: this.#now }).remember({
      key: { categorySlug: check.category_slug, variant: null, description: check.description },
      marketValueCents: figures.marketValueCents, assessedValueCents: figures.assessedValueCents,
      loanCents: figures.loanCents, buyNowCents: figures.buyNowCents, suggestedLoanCents: review.proposed_loan_cents,
      note: `verified on website check ${review.reference}`, adjustedBy: owner.id, attributes: check.attributes,
    });
    this.#store.audit({ actor: owner.id, action: 'value_review.verified', entity: 'value_review', entityId: review.id, details: { figures, edits } });
    const below = figures.loanCents < this.#rules.playbook.loanSizing.minimumLoanCents;
    return {
      ownerMessage: `Verified ${review.reference} — ${this.label(check)}\n` +
        `${figures.marketValueCents !== null ? `Market value: ${formatAmount(figures.marketValueCents)}\n` : ''}` +
        `Pawn loan: *${formatAmount(figures.loanCents)}* · Purchase offer: *${formatAmount(figures.buyNowCents)}*\n` +
        (below ? `That is under the ${formatAmount(this.#rules.playbook.loanSizing.minimumLoanCents)} minimum, so the customer is told it is too small for us.\n` : '') +
        'It is on the customer\'s page now, and goes to them on WhatsApp if they have written to us. ' +
        `Reused for this item for ${this.#rules.playbook.adjustmentMemoryDays} days on the website, and as the start of your WhatsApp suggestions for ${this.#rules.playbook.whatsappVerifiedDays}. This verifies an estimate; it approves no loan.`,
      review: this.get(review.id)!,
    };
  }

  /**
   * A decision with no reference while a website check is waiting. It could be
   * about the check, and an application must never be approved by a reply to
   * something else, so he is asked. A bare "OK" is left to the router, which
   * takes it only as the answer to an approval request.
   */
  #whichOne(text: string): ReviewDecision | null {
    if (/^\s*(yes|ok|okay|no)\s*[.!]*\s*$/i.test(text)) return null;
    const waiting = this.pending();
    if (waiting.length === 0) return null;
    const applications = this.#store.pendingApprovals().map((approval) => {
      const item = this.#store.item(approval.item_id);
      return `• ${referenceFor(approval.id)} — pawn application: ${item?.description || item?.category_slug || 'no description'}`;
    });
    return {
      ownerMessage: 'Which one? Nothing was changed. Send it again with the reference:\n' +
        [...waiting.map((review) => `• ${review.reference} — website value check: ${this.label(this.check(review))}`), ...applications].join('\n'),
    };
  }

  /**
   * The proposal with his edits carried down the chain (valuator/adjust.ts).
   * With no proposal, the figure he gave is the start of the chain: a market
   * value derives the rest; a pawn loan alone derives the market value back
   * up through the same playbook formula, so the page can show all three.
   */
  #verifiedFigures(review: ReviewRow, edits: FigureEdits): Figures | null {
    const { discountFactor, divisor, buyNowMarkupPct } = this.#rules.playbook.loanSizing;
    if (review.proposed_loan_cents !== null) {
      const proposed: Figures = {
        marketValueCents: review.proposed_market_cents,
        assessedValueCents: review.proposed_market_cents === null ? null : round(review.proposed_market_cents * discountFactor),
        loanCents: review.proposed_loan_cents,
        buyNowCents: review.proposed_buy_cents ?? review.proposed_loan_cents + percentOf(review.proposed_loan_cents, buyNowMarkupPct),
      };
      return applyAdjustment(proposed, edits, this.#rules);
    }
    const market = edits.market ?? (edits.loan !== undefined ? round(edits.loan * divisor / discountFactor) : undefined);
    if (market === undefined) return null;
    const start: Figures = { marketValueCents: null, assessedValueCents: null, loanCents: 0, buyNowCents: 0 };
    return applyAdjustment(start, { ...edits, market }, this.#rules);
  }
}

/** Whether WhatsApp's free 24-hour window is open to this number now. */
export function windowOpen(store: Store, phone: string, now: Date): boolean {
  const inbound = store.lastInboundAt(phone);
  const age = inbound ? now.getTime() - Date.parse(inbound.at) : NaN;
  return inbound?.source === 'meta' && age >= 0 && age < 24 * 3_600_000;
}
