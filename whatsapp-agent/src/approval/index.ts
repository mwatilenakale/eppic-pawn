/**
 * The approval workflow: one tier, and that tier is Lukas (architecture 2.4).
 *
 * The agent assembles what he needs to decide with — item, photos, answers,
 * flags, the in-person verification list and, where estimates exist, a
 * *suggested* figure with its working. Then it waits. Nothing here can move an
 * application forward without a reply from him, and the customer is never told
 * a number until that reply exists.
 */

import { formatAmount, parseAmount } from '../money.ts';
import { referenceFor } from '../reference.ts';
import { describeRequirements, outstandingIds, proofOfPurchaseFor, proofOfPurchaseForItem } from '../requirements.ts';
import type { Rules } from '../playbook/index.ts';
import type { Approval, Store, User } from '../store/index.ts';
import type { IntakeSubmission } from '../intake/agent.ts';
import { loanTerms, schedule, suggestValuation, type MarketEstimate, type Valuation } from '../valuation.ts';
import { PriceMemory, type RememberedPrice } from '../valuator/memory.ts';
import { conditionRecorded } from '../valuator/verified.ts';
import { measuredDetails, readAttributes } from '../valuator/condition.ts';
import { can } from '../staff/access.ts';
import { applyAdjustment, describeFigures, parseFigureEdits, type FigureEdits, type Figures } from '../valuator/adjust.ts';
import { businessDate } from '../business-date.ts';

export interface ApprovalRequest {
  approval: Approval;
  reference: string;
  ownerMessage: string;
  valuation: Valuation | null;
}

export type OwnerAction = 'approve' | 'decline' | 'adjust' | 'help';

export interface OwnerReply {
  action: OwnerAction;
  reference: string | null;
  amountCents: number | null;
  note: string | null;
  /** Which figures he named, for an ADJUST. */
  edits: FigureEdits;
}

export interface DecisionResult {
  /** What to send back to Lukas. */
  ownerMessage: string;
  /** What the customer is told, once there is a decision to tell them. */
  customerMessage?: string;
  /**
   * The same approval as step F of process spec 01 tells it: both figures,
   * and "pawn it, sell it, or think about it?". Sent instead of
   * `customerMessage` when a WhatsApp conversation is there to carry the
   * answer; the bring list then comes with the booked visit.
   */
  offerMessage?: string;
  customerPhone?: string;
  approval?: Approval;
}

const HELP =
  'Reply with one of:\n' +
  '• *APPROVE <ref>* — approve at the suggested amount\n' +
  '• *APPROVE <ref> <amount>* — approve at your own amount\n' +
  '• *DECLINE <ref> <reason>* — turn it down\n' +
  '• *ADJUST <ref> <amount>* — change the loan and remember it\n' +
  '• *ADJUST <ref> market 8000 buy 4500* — change any figure by name\n' +
  '• *AGREED <ref> <amount>* — after approving, record the figure you settled with the customer\n\n' +
  'The reference is the code in the application message, e.g. APPROVE A1B2 3000.\n' +
  'Figures you can name: *market*, *assessed*, *loan*, *buy*.\n\n' +
  'To look at the book instead:\n' +
  '• *BOOK* — what is out, what is coming in\n' +
  '• *DUE* — falling due this week\n' +
  '• *OVERDUE* — past grace, and what is in grace\n' +
  '• *CUSTOMER <name or number>* — one person’s history\n\n' +
  'When money moves on a loan that already exists:\n' +
  '• *PAID <ref>* — settled in full, item goes back\n' +
  '• *PAID <ref> <amount>* — a part payment\n' +
  '• *EXTEND <ref>* — another month, if section 8 allows it\n' +
  '• *SELL <ref>* — past grace, send it to market (*KEEP <ref>* undoes it)';

export { referenceFor };

/** How an approval message to the customer ends when nothing more is needed first. */
export const ARRANGE_A_TIME = '\n\nReply here to arrange a time.';

/**
 * How it ends when the rest of the details are still to come: price first,
 * then the remaining checks and documents once they say yes (Lukas,
 * 10 December 2026; process spec 01, step F).
 */
export const GO_AHEAD = '\n\nWould you like to pawn it, sell it, or think about it?';

/**
 * Step F (process spec 01): the approved figure, both ways. One question at
 * the end, answerable with one word or a tap. "About", and "subject to the
 * in-person check", because the visit can still change it — the AI never
 * approves, and a figure is never presented as final.
 */
export function offerText(input: { item: string; loanCents: number; sellCents: number; terms: { ratePct: number; termDays: number; totalDueCents: number; graceDays: number } }): string {
  const { terms } = input;
  return `Good news — your ${input.item} has passed preliminary screening. Our preliminary offer:\n\n` +
    `*Pawn it:* about ${formatAmount(input.loanCents)}. ${terms.ratePct}% over ${terms.termDays} days, so ${formatAmount(terms.totalDueCents)} to collect it, with a ${terms.graceDays}-day grace period. It's kept safe and comes back to you when you repay.\n\n` +
    `*Sell it:* about ${formatAmount(input.sellCents)}.\n\n` +
    'Both are subject to final checks and approval. If you go ahead, it can all be completed the same day once the checks and approval are done.' +
    GO_AHEAD;
}

export class ApprovalWorkflow {
  readonly #store: Store;
  readonly #rules: Rules;

  constructor(store: Store, rules: Rules) {
    this.#store = store;
    this.#rules = rules;
  }

  /**
   * Records a pending approval and composes the message to Lukas. A valuation
   * is included only when market estimates were supplied; without them the
   * message asks him for the amount rather than inventing one.
   */
  request(submission: IntakeSubmission, estimates: MarketEstimate[] = [], suggestion?: Valuation): ApprovalRequest {
    const valuation = suggestion ?? (estimates.length > 0 ? suggestValuation(estimates, this.#rules) : null);
    const stored = valuation
      ? this.#store.saveValuation({
          itemId: submission.item.id,
          estimates: valuation.estimates,
          assessedValueCents: valuation.assessedValueCents,
          suggestedLoanCents: valuation.suggestedLoanCents,
          formula: valuation.formula,
          workings: valuation.workings,
        })
      : null;

    const approval = this.#store.createApproval({
      itemId: submission.item.id,
      valuationId: stored?.id ?? null,
      conversationId: submission.conversationId,
      suggestedLoanCents: valuation?.suggestedLoanCents ?? null,
    });

    const reference = referenceFor(approval.id);
    return {
      approval,
      reference,
      valuation,
      ownerMessage: composeApprovalMessage(submission, valuation, reference, this.#rules),
    };
  }

  /** Applies a reply from Lukas. Anything it cannot read decides nothing. */
  handleOwnerReply(text: string, owner: User): DecisionResult {
    // Keep the decision, item status, overrides and audit in one commit. The
    // router sends WhatsApp messages only after this synchronous work returns.
    return this.#store.transaction(() => this.#applyOwnerReply(text, owner));
  }

  #applyOwnerReply(text: string, owner: User): DecisionResult {
    // The project's oldest constraint, enforced here rather than only at the
    // routing layer: pricing and accepting a loan is the owner's alone, and
    // no second caller may reach this by holding a User of the wrong kind.
    if (!can(owner, 'approvals.decide')) {
      return {
        ownerMessage:
          'Only Lukas can approve, adjust or decline an application. ' +
          'Everything else here is open to you — the queue, a customer, replying to someone.',
      };
    }

    const reply = parseOwnerReply(text);
    const pending = this.#store.pendingApprovals();

    if (reply.action === 'help') {
      return { ownerMessage: pending.length === 0 ? `Nothing is waiting for you right now.\n\n${HELP}` : HELP };
    }
    if (pending.length === 0) {
      return { ownerMessage: 'Nothing is waiting for a decision right now.' };
    }

    const approval = reply.reference
      ? pending.find((entry) => referenceFor(entry.id) === reply.reference)
      : pending.length === 1
        ? pending[0]
        : undefined;

    if (!approval) {
      if (!reply.reference && pending.length > 1) {
        return {
          ownerMessage:
            `${pending.length} applications are waiting — tell me which one:\n` +
            pending.map((entry) => `• ${referenceFor(entry.id)} — ${this.#describe(entry)}`).join('\n'),
        };
      }
      return { ownerMessage: `I can't find a pending application with reference ${reply.reference}.` };
    }

    if (reply.action === 'adjust') return this.#adjust(approval, reply, owner);
    return reply.action === 'approve' ? this.#approve(approval, reply, owner) : this.#decline(approval, reply, owner);
  }

  #approve(approval: Approval, reply: OwnerReply, owner: User): DecisionResult {
    const amountCents = reply.amountCents ?? approval.suggested_loan_cents;
    if (amountCents === null) {
      return {
        ownerMessage:
          `No suggested amount exists for ${referenceFor(approval.id)} — reply *APPROVE ${referenceFor(approval.id)} <amount>* with the figure you want to offer.`,
      };
    }

    // Validate before writing the decision or override. A bad amount used to
    // approve the row first and only then fail while calculating its terms.
    const minimum = this.#rules.playbook.loanSizing.minimumLoanCents;
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents < minimum) {
      return { ownerMessage: `The loan must be at least ${formatAmount(minimum)} under the playbook. Nothing was approved.` };
    }
    const terms = loanTerms({ principalCents: amountCents }, this.#rules);
    const sellCents = this.#sellFigure(approval, amountCents);
    const figures = this.#figuresFor(approval);

    if (approval.valuation_id && reply.amountCents !== null && reply.amountCents !== approval.suggested_loan_cents) {
      this.#store.recordValuationOverride(
        approval.valuation_id,
        reply.amountCents,
        reply.note ?? 'adjusted on approval',
        owner.id,
      );
    }

    const decided = this.#store.decideApproval({
      approvalId: approval.id,
      status: 'approved',
      approvedLoanCents: amountCents,
      decidedBy: owner.id,
      note: reply.note ?? undefined,
    });
    this.#store.updateItem(approval.item_id, { status: 'approved' });
    this.#remember(approval, { ...figures, loanCents: amountCents, buyNowCents: sellCents }, owner, 'approved on WhatsApp');

    // No waiver here any more.
    //
    // This used to record every outstanding requirement as waived, on the
    // reasoning that approving around a gap is his to do (playbook section 5)
    // and the dashboard should stop chasing him for it. That was right while
    // `APPROVE` was the last gate. It is wrong now that it is the first:
    // approving in principle happens before the item is even in the shop, so
    // of course the photos, the documents and the in-person checks are
    // outstanding — they have not happened yet, and he has not decided
    // anything about them.
    //
    // Driving the real flow showed what that looked like: one `approve`
    // produced a sixteen-line "you approved this without" list, including the
    // photo of the item and every fraud check. A warning that long is one
    // nobody reads, and it claimed a decision he had not made.
    //
    // The waiver belongs at the second gate, where the item has been seen and
    // a gap really is him deciding to go ahead without something. It is
    // recorded there — see `ReleaseGate.run` (docs/tasks/002).

    const item = this.#store.item(approval.item_id)!;
    const customer = this.#store.db
      .prepare('SELECT phone FROM customers WHERE id = ?')
      .get(item.customer_id) as { phone: string };

    // What is still to come, counted rather than listed: at this gate it is
    // the normal state of an application, not a warning.
    const stillToCome = outstandingIds(this.#store, this.#rules, approval.item_id).length;
    const waivedNote =
      stillToCome > 0
        ? `\n\n${stillToCome} thing${stillToCome === 1 ? '' : 's'} still outstanding — photos, documents and the ` +
          'in-person checks. You see the full list at the inspection, before you release the agreement.'
        : '';

    return {
      approval: decided,
      ownerMessage:
        `Approved ${referenceFor(approval.id)} at ${formatAmount(amountCents)}.\n` +
        `Terms from the playbook: ${terms.ratePct}% over ${terms.termDays} days — ${formatAmount(terms.totalDueCents)} due, ${terms.graceDays}-day grace.\n` +
        'The customer has been told, and told it is subject to the check. Nothing has been sent to sign: ' +
        'they bring the item in, it gets checked, you *RELEASE* it, and then they sign.' +
        waivedNote,
      customerPhone: customer.phone,
      customerMessage:
        `Good news — your application has been reviewed and we can offer ${formatAmount(amountCents)} on your ${item.description || 'item'}.\n\n` +
        `Terms: ${terms.ratePct}% over ${terms.termDays} days, so ${formatAmount(terms.totalDueCents)} to collect it, with a ${terms.graceDays}-day grace period.\n\n` +
        'This is subject to the in-person check when you bring the item in. Please bring:\n' +
        whatToBring(this.#store, this.#rules, approval.item_id).map((line) => `• ${line}`).join('\n') +
        ARRANGE_A_TIME,
      offerMessage: offerText({
        item: item.description || 'item', loanCents: amountCents, terms, sellCents,
      }),
    };
  }

  /**
   * What we would pay to buy it outright. The figure Lukas adjusted, if he
   * approved the loan he adjusted; otherwise the approved loan plus the
   * playbook's buy-now markup (section 3), so a sell figure is never below
   * what we would lend.
   */
  #sellFigure(approval: Approval, loanCents: number): number {
    const figures = this.#figuresFor(approval);
    if (figures.loanCents === loanCents && figures.buyNowCents > loanCents) return figures.buyNowCents;
    return loanCents + Math.round((loanCents * this.#rules.playbook.loanSizing.buyNowMarkupPct) / 100);
  }

  /**
   * Changes the figures without deciding anything. The application stays
   * pending — adjusting a price is not approving a loan — and what he decided
   * goes into the knowledge base so the next item of the same kind starts from
   * his number instead of a fresh guess (playbook section 3).
   */
  #adjust(approval: Approval, reply: OwnerReply, owner: User): DecisionResult {
    const reference = referenceFor(approval.id);
    if (Object.keys(reply.edits).length === 0) {
      return {
        ownerMessage:
          `Tell me what to change, e.g. *ADJUST ${reference} 3500* for the loan, ` +
          `or *ADJUST ${reference} market 8000 buy 4500*.`,
      };
    }

    if (Object.values(reply.edits).some((amount) => !Number.isSafeInteger(amount) || amount <= 0)) {
      return { ownerMessage: 'Every adjusted figure must be a positive amount. Nothing was changed.' };
    }

    const item = this.#store.item(approval.item_id)!;
    const current = this.#figuresFor(approval);
    const adjusted = applyAdjustment(current, reply.edits, this.#rules);

    this.#store.updateApprovalSuggestion(approval.id, adjusted.loanCents, owner.id);
    if (approval.valuation_id) {
      this.#store.recordValuationOverride(approval.valuation_id, adjusted.loanCents, 'adjusted by Lukas', owner.id);
    }

    // The website reuses only a figure whose condition is on record, and names
    // no variant; he is not told otherwise.
    const onWebsite = conditionRecorded(this.#remember(approval, adjusted, owner), item.category_slug) && item.variant === null;

    const { whatsappVerifiedDays, adjustmentMemoryDays } = this.#rules.playbook;
    return {
      ownerMessage:
        `Adjusted ${reference} — ${item.description || item.category_slug}\n\n` +
        `${describeFigures(adjusted, formatAmount)}\n\n` +
        `Remembered for ${whatsappVerifiedDays} days on WhatsApp${onWebsite ? ` and ${adjustmentMemoryDays} on the website` : ''}, so the next one like it starts here.\n` +
        `Still waiting on you: *APPROVE ${reference}* or adjust again.`,
    };
  }

  /**
   * The figures as they stand.
   *
   * An adjustment he already made outranks the original valuation, so a second
   * ADJUST builds on the first instead of silently reverting whatever he
   * changed last time — he corrects the market value, then the buy price, and
   * both stick.
   */
  #figuresFor(approval: Approval): Figures {
    const { discountFactor, buyNowMarkupPct } = this.#rules.playbook.loanSizing;
    const valuation = approval.valuation_id ? this.#store.valuation(approval.valuation_id) : null;
    const item = this.#store.item(approval.item_id)!;

    const loanCents = approval.suggested_loan_cents ?? valuation?.suggested_loan_cents ?? 0;
    const fromValuation: Figures = {
      marketValueCents: valuation ? Math.round(valuation.assessed_value_cents / discountFactor) : null,
      assessedValueCents: valuation?.assessed_value_cents ?? null,
      loanCents,
      buyNowCents: loanCents + Math.round((loanCents * buyNowMarkupPct) / 100),
    };

    // What he already changed on this application comes first, whichever
    // figure it was: a corrected purchase offer stands even where the loan
    // did not move.
    const adjusted = new PriceMemory(this.#store, this.#rules).forItem(item.id);
    if (adjusted) {
      return {
        marketValueCents: adjusted.marketValueCents ?? fromValuation.marketValueCents,
        assessedValueCents: adjusted.assessedValueCents ?? fromValuation.assessedValueCents,
        loanCents: approval.suggested_loan_cents ?? adjusted.loanCents,
        buyNowCents: adjusted.buyNowCents ?? fromValuation.buyNowCents,
      };
    }

    // Suggested from a figure he verified: that figure's own purchase offer
    // stands, not the standard markup.
    const verifiedBuy = valuation ? (JSON.parse(valuation.estimates) as MarketEstimate[])[0]?.buyNowCents : undefined;
    return verifiedBuy === undefined ? fromValuation : { ...fromValuation, buyNowCents: verifiedBuy };
  }

  /**
   * His figure for this item, kept for the next one like it (playbook section
   * 3, "Owner-verified valuations") — with the condition and accessories it
   * was for, so the next customer's is worked out for their own.
   */
  #remember(approval: Approval, figures: Figures, owner: User, note?: string): RememberedPrice {
    const item = this.#store.item(approval.item_id)!;
    const row = this.#store.db.prepare("SELECT results FROM inspections WHERE item_id = ? AND stage = 'remote' ORDER BY created_at DESC, rowid DESC")
      .get(item.id) as { results: string } | undefined;
    const answers = row ? JSON.parse(row.results) as unknown : [];
    const details = Array.isArray(answers) ? measuredDetails(answers as Parameters<typeof measuredDetails>[0]) : '';
    return new PriceMemory(this.#store, this.#rules).remember({
      key: { categorySlug: item.category_slug, variant: item.variant, description: item.description },
      marketValueCents: figures.marketValueCents,
      assessedValueCents: figures.assessedValueCents,
      loanCents: figures.loanCents,
      buyNowCents: figures.buyNowCents,
      suggestedLoanCents: approval.suggested_loan_cents,
      itemId: item.id,
      valuationId: approval.valuation_id,
      adjustedBy: owner.id,
      ...(note ? { note } : {}),
      attributes: JSON.stringify(readAttributes(`${item.description}; ${details}`)),
    });
  }

  #decline(approval: Approval, reply: OwnerReply, owner: User): DecisionResult {
    const decided = this.#store.decideApproval({
      approvalId: approval.id,
      status: 'declined',
      decidedBy: owner.id,
      note: reply.note ?? undefined,
    });
    this.#store.updateItem(approval.item_id, { status: 'declined' });

    const item = this.#store.item(approval.item_id)!;
    const customer = this.#store.db
      .prepare('SELECT phone FROM customers WHERE id = ?')
      .get(item.customer_id) as { phone: string };

    return {
      approval: decided,
      ownerMessage: `Declined ${referenceFor(approval.id)}${reply.note ? ` — ${reply.note}` : ''}. The customer has been told.`,
      customerPhone: customer.phone,
      customerMessage:
        `Thank you for your application. Unfortunately ${this.#rules.playbook.ownerLabel} is not able to take this item on at the moment` +
        (reply.note ? `: ${reply.note}.` : '.') +
        '\n\nYou are welcome to try again with something else — we take cars, phones, laptops, TVs and consoles.',
    };
  }

  #describe(approval: Approval): string {
    const item = this.#store.item(approval.item_id);
    return item ? `${item.category_slug}: ${item.description || 'no description'}` : 'unknown item';
  }
}

/**
 * Reads a reply from Lukas. Deliberately narrow: anything it does not clearly
 * recognise as an approve or a decline returns `help`, so an ambiguous message
 * can never be read as a decision.
 */
export function parseOwnerReply(text: string): OwnerReply {
  const trimmed = text.trim();
  const match = /^(approve|approved|yes|ok|okay|decline|declined|no|reject|adjust|change|set)\b\s*(.*)$/i.exec(trimmed);
  if (!match) return { action: 'help', reference: null, amountCents: null, note: null, edits: {} };

  const verb = match[1]!.toLowerCase();
  const action: OwnerAction = /^(decline|declined|no|reject)/.test(verb)
    ? 'decline'
    : /^(adjust|change|set)/.test(verb)
      ? 'adjust'
      : 'approve';
  let rest = match[2]!.trim();

  // "Yes", "OK" and "No" decide only when they stand alone or carry nothing
  // but a reference and a figure. "OK, you can reply to the customer" is an
  // instruction, not an approval — and with one application pending it used
  // to approve that application at the suggested figure.
  const casual = /^(yes|ok|okay|no)$/.test(verb);
  if (casual && rest && !/^([A-Za-z0-9]{4})?\s*((n\$\s?)?[\d][\d\s,.]*)?$/i.test(rest.replace(/^[\s,.:—-]+/, '').trim())) {
    return { action: 'help', reference: null, amountCents: null, note: null, edits: {} };
  }

  let reference: string | null = null;
  const referenceMatch = /^([A-Za-z0-9]{4})\b/.exec(rest);
  if (referenceMatch && !isAmount(referenceMatch[1]!)) {
    reference = referenceMatch[1]!.toUpperCase();
    rest = rest.slice(referenceMatch[0].length).trim();
  }

  // An ADJUST can name several figures at once, so its whole tail is read as
  // field/amount pairs rather than as one amount and a note.
  if (action === 'adjust') {
    const edits = parseFigureEdits(rest, parseAmount);
    return { action, reference, amountCents: edits.loan ?? null, note: null, edits };
  }

  let amountCents: number | null = null;
  const amountMatch = /^(n\$\s?)?-?[\d][\d\s,.]*/i.exec(rest);
  if (amountMatch) {
    amountCents = parseAmount(amountMatch[0]);
    // An explicit but unreadable figure is not permission to use the suggested
    // one. Ask again instead of converting a typo into a different offer.
    if (amountCents === null) return { action: 'help', reference, amountCents: null, note: null, edits: {} };
    rest = rest.slice(amountMatch[0].length).trim();
  }

  const note = rest.replace(/^[-—:]\s*/, '').trim() || null;
  // A figure in the note of an approval is a figure he meant: "approve it at
  // 3000" must not approve at the suggested amount with "it at 3000" as a
  // remark. Ask instead.
  if (action === 'approve' && note && /\d/.test(note)) {
    return { action: 'help', reference, amountCents: null, note: null, edits: {} };
  }
  return { action, reference, amountCents, note, edits: {} };
}

function isAmount(token: string): boolean {
  return /^\d+$/.test(token);
}

/** Section 3 takes the lowest estimate everywhere; so does the section 5 line. */
function lowestEstimate(valuation: Valuation | null): number | null {
  // The figure the formula started from; for an appraisal, the low end of
  // the market value rather than the cheapest single listing.
  if (valuation?.basis && valuation.basis.amountCents > 0) return valuation.basis.amountCents;
  const amounts = (valuation?.estimates ?? []).map((estimate) => estimate.amountCents).filter((amount) => amount > 0);
  return amounts.length > 0 ? Math.min(...amounts) : null;
}

/** The message Lukas actually receives on WhatsApp. */
export function composeApprovalMessage(
  submission: IntakeSubmission,
  valuation: Valuation | null,
  reference: string,
  rules: Rules,
): string {
  const { item, customer, plan, answers, flagged, missing, photoKinds, requestedAmountCents } = submission;
  const lines: string[] = [];

  lines.push(`*New pawn application — ${reference}*`);
  lines.push('');
  lines.push(`*Item:* ${item.description || '(not described)'}`);
  lines.push(`*Category:* ${item.category_slug}${item.variant ? ` / ${item.variant}` : ''}`);
  lines.push(`*Customer:* ${customer.name ?? 'name not given'} (${customer.phone})`);
  if (submission.statedName && submission.statedName !== customer.name) {
    lines.push(`⚠️ *Introduced themselves as ${submission.statedName}* — our record for this number says ${customer.name ?? 'no name'}. Check the ID.`);
  }
  if (requestedAmountCents !== null) lines.push(`*Customer is hoping for:* ${formatAmount(requestedAmountCents)}`);
  lines.push(`*Photos received:* ${photoKinds.length > 0 ? photoKinds.join(', ') : 'none'}`);
  if (submission.afterwards?.length) {
    const documents = submission.afterwards.filter((question) => question.source === 'documents').length;
    const checks = submission.afterwards.length - documents;
    lines.push(`*Asked once they accept your figure:* ${checks} more check${checks === 1 ? '' : 's'} and photo${checks === 1 ? '' : 's'}${documents ? `, and ${documents} document${documents === 1 ? '' : 's'} (ID, proof of ownership)` : ''}`);
  }
  if (submission.replacedItems?.length) lines.push(`*Changed their mind from:* ${submission.replacedItems.join('; ')} (withdrawn, not part of this application)`);
  if (submission.otherItems?.length) lines.push(`*Also mentioned (separate application to follow):* ${submission.otherItems.join('; ')}`);

  lines.push('');
  if (valuation) {
    const terms = loanTerms({ principalCents: valuation.suggestedLoanCents }, rules);
    // The dates quoted to a customer must match the ones the contract will
    // carry, so this uses the same business day the contract would.
    const dates = schedule(businessDate(), terms, rules);
    lines.push(valuation.verifiedOn
      ? `*Suggested loan (from your figure verified ${valuation.verifiedOn}, not an offer):*`
      : '*Suggested loan (your formula, not an offer):*');
    for (const step of valuation.workings) lines.push(`  ${step}`);
    lines.push(`  → ${terms.ratePct}% over ${terms.termDays} days = ${formatAmount(terms.totalDueCents)} due ${dates.dueDate}`);
    if (valuation.belowMinimum) {
      lines.push('');
      lines.push(
        `⚠️ *Under your ${formatAmount(rules.playbook.loanSizing.minimumLoanCents)} minimum.* ` +
          'The playbook declines these — same work as a big loan, and the interest does not cover it.',
      );
    }
    // Every price behind the figure, with its link, so it can be checked —
    // not only the one the formula started from.
    if (valuation.estimates.length > 1 || /low end of/.test(valuation.basis.source)) {
      lines.push('');
      lines.push(`*Prices behind this (${valuation.estimates.length}):*`);
      for (const estimate of valuation.estimates) lines.push(`  • ${formatAmount(estimate.amountCents)} — ${estimate.source}`);
    }
  } else {
    lines.push('*No market estimate yet* — no checkable prices were found. Reply with the amount you want to offer.');
  }

  // What is known, and how well. Nothing here has been verified in person
  // yet: a "yes" is the customer's word, a photo is a photo.
  const confirmed = answers.filter((answer) => answer.confirmed === true && answer.kind === 'confirm');
  lines.push('');
  lines.push(`*Customer says yes (their word, not yet verified):* ${confirmed.length} of ${answers.filter((a) => a.kind === 'confirm').length} checks`);
  lines.push(`*Verified in person:* nothing yet — that happens at the counter.`);

  if (flagged.length > 0) {
    lines.push('');
    lines.push('*⚠️ Flagged — not confirmed:*');
    for (const answer of flagged) lines.push(`  • ${shorten(answer.question)} → "${answer.response}"`);
  }

  if (missing.length > 0) {
    lines.push('');
    lines.push('*Still missing:*');
    for (const question of missing) lines.push(`  • ${shorten(question.ask)}`);
  }

  // Playbook section 5: above the threshold a declaration is not enough.
  //
  // Nothing here can read a photograph, so a receipt and a handwritten
  // declaration are indistinguishable to the system — this tells the one
  // person who can look, with the valuation in front of him. The threshold was
  // parsed out of the document and acted on nowhere until now.
  const proof = proofOfPurchaseFor(rules, lowestEstimate(valuation));
  if (proof.instruction) {
    lines.push('');
    lines.push('*⚠️ Check the paperwork yourself on this one:*');
    lines.push(`  ${proof.instruction}`);
  }

  if (plan.inPersonChecks.length > 0) {
    lines.push('');
    lines.push('*To verify in person (from the playbook):*');
    for (const check of plan.inPersonChecks) lines.push(`  • ${check.text}`);
  }

  lines.push('');
  lines.push(`Reply *APPROVE ${reference}*, *APPROVE ${reference} <amount>*, or *DECLINE ${reference} <reason>*.`);
  lines.push('Only estimates may have been shown. No final price or approval has been given.');

  return lines.join('\n');
}

/** Trims the "Reply *yes*..." tail off a question for the summary. */
function shorten(text: string): string {
  return text.split('\n')[0]!.replace(/^Can you confirm:\s*/i, '').trim();
}

/**
 * The documents to bring, worked out from what this customer has already sent.
 *
 * Playbook section 5: the police declaration is the *fallback* for somebody
 * who cannot prove they own the item — "sending somebody holding the original
 * receipt to a police station is friction for nothing." The approval message
 * used to tell every customer to bring one, including customers whose receipt
 * was already on file.
 *
 * And above the proof-of-purchase threshold the proof has to be the receipt
 * or a settlement letter; a declaration does not satisfy it, so it is not
 * offered as the way out there.
 *
 * Every applicable document is still listed (section 5, "Waiving a
 * document"): this only stops asking for one that does not apply.
 */
export function whatToBring(store: Store, rules: Rules, itemId: string): string[] {
  const kinds = new Set(store.photos(itemId).map((photo) => photo.kind));
  const highValue = proofOfPurchaseForItem(store, rules, itemId).required;
  // Clear photos of the ID are enough for ordinary items; a vehicle needs a
  // certified copy (playbook section 5, 11 December 2026). The ID itself is
  // there either way, so staff can match it to the customer.
  const vehicle = store.item(itemId)?.category_slug === 'cars';
  const lines = [vehicle
    ? 'Your original ID, and a certified copy of it'
    : kinds.has('id') ? 'Your ID, so we can match it to the photo you sent' : 'Your ID'];

  if (kinds.has('ownership')) {
    lines.push(highValue
      ? 'The original receipt (or settlement letter) you sent us a photo of'
      : 'The original of the proof of ownership you sent us a photo of');
  } else if (highValue) {
    lines.push('The original receipt — or a settlement letter if it was bought on credit. At this value a police declaration is not enough on its own');
  } else if (kinds.has('police-declaration')) {
    lines.push('The police declaration of ownership you sent us a photo of');
  } else {
    lines.push('Proof of ownership — the receipt, invoice or proof of payment. Only if you have none of those, a police declaration of ownership instead');
  }
  return lines;
}
