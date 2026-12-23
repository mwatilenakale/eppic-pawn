/**
 * AGREED — the figure Lukas settled with a customer after a haggle
 * (playbook section 3, "Haggling comes back to Lukas"; plan T6).
 *
 * The gap it closes: *APPROVE* only works while a figure is pending, and a
 * number typed in a *SAY* message is deliberately just words. So a customer
 * who agreed N$2,800 on WhatsApp arrived at the shop with N$2,500 on file, and
 * the agreement issued at *RELEASE* carried the old number.
 *
 * What this does, and nothing more:
 * - owner only, through the same `approvals.decide` line as APPROVE/RELEASE;
 * - only on an application already approved whose agreement is not issued —
 *   a pending one is priced with *APPROVE <ref> <amount>*, and a signed or
 *   issued agreement is not changed by a chat message;
 * - rewrites the approved figure with an audit row (`approval.revised`), so
 *   *RELEASE* and the contract carry it. The ledger is not touched: no loan
 *   exists yet at this point, and nothing here can create one.
 * - sends the customer nothing. He agreed it with them himself; repeating a
 *   figure to them is his call, via *SAY*.
 */

import type { Rules } from '../playbook/index.ts';
import type { Store, User } from '../store/index.ts';
import { referenceFor } from '../reference.ts';
import { can } from '../staff/access.ts';
import { formatAmount, parseAmount } from '../money.ts';

export interface AgreedCommand {
  reference: string | null;
  /** Null when no figure was given, or it could not be read. */
  amountCents: number | null;
  note: string;
}

const AGREED = /^(agreed|agree)\b/i;

/** `AGREED A1B2 2800 he'll bring the box` — reference, figure, optional note. */
export function parseAgreedCommand(text: string): AgreedCommand | null {
  const trimmed = text.trim();
  if (!AGREED.test(trimmed)) return null;

  const rest = trimmed.replace(AGREED, '').replace(/^[\s,:—-]+/, '');
  const reference = /^([A-Z][A-Z2-9]{3})\b/.exec(rest.toUpperCase());
  const afterReference = (reference ? rest.slice(reference[1]!.length) : rest).replace(/^[\s,:—-]+/, '');

  // Only a figure at the front is the figure, and never a percentage.
  const figure = /^(?:n\$|nad)?\s*(\d[\d\s.,]*)(?!\s*%)\b/i.exec(afterReference);
  const amountCents = figure ? parseAmount(figure[1]!.trim()) : null;

  return {
    reference: reference ? reference[1]! : null,
    amountCents,
    note: (figure ? afterReference.slice(figure[0].length) : afterReference).replace(/^[\s,:—-]+/, '').trim(),
  };
}

export class AgreedFigure {
  readonly #store: Store;
  readonly #rules: Rules;

  constructor(store: Store, rules: Rules) {
    this.#store = store;
    this.#rules = rules;
  }

  run(command: AgreedCommand, actor: User): { ownerMessage: string } {
    return this.#store.transaction(() => this.#run(command, actor));
  }

  #run(command: AgreedCommand, actor: User): { ownerMessage: string } {
    if (!can(actor, 'approvals.decide')) {
      return {
        ownerMessage:
          `Only ${this.#rules.playbook.ownerLabel} can record an agreed figure. ` +
          "A number in a *SAY* message is only a message. It doesn't change any application or loan.",
      };
    }

    if (!command.reference || command.amountCents === null) {
      return {
        ownerMessage:
          'Reply *AGREED <ref> <amount>* with the reference and the figure you settled on, e.g. *AGREED A1B2 2800*. ' +
          'Nothing was changed.',
      };
    }

    const rows = this.#store.db
      .prepare("SELECT id, status, approved_loan_cents FROM approvals WHERE status IN ('pending', 'approved')")
      .all() as unknown as { id: string; status: string; approved_loan_cents: number | null }[];
    const approval = rows.find((row) => referenceFor(row.id) === command.reference);
    const ref = command.reference;

    if (!approval) return { ownerMessage: `No open application matches ${ref}. Nothing was changed.` };

    if (approval.status === 'pending') {
      return {
        ownerMessage:
          `${ref} is still waiting for your decision. Reply *APPROVE ${ref} <amount>* ` +
          'to approve it at the figure you agreed. Nothing was changed.',
      };
    }

    const issued = this.#store.db
      .prepare("SELECT 1 FROM contracts WHERE approval_id = ? AND status <> 'void' LIMIT 1")
      .get(approval.id);
    if (issued) {
      return {
        ownerMessage:
          `${ref} already has an agreement, so its figure was not changed here. ` +
          'An issued agreement is not rewritten by a message.',
      };
    }

    const minimum = this.#rules.playbook.loanSizing.minimumLoanCents;
    if (!Number.isSafeInteger(command.amountCents) || command.amountCents < minimum) {
      return {
        ownerMessage: `The loan must be at least ${formatAmount(minimum)} under the playbook. Nothing was changed.`,
      };
    }

    const was = approval.approved_loan_cents;
    if (was === command.amountCents) {
      return { ownerMessage: `${ref} is already on file at ${formatAmount(was)}. Nothing was changed.` };
    }

    this.#store.reviseApproval(
      approval.id,
      command.amountCents,
      actor.id,
      command.note ? `agreed with the customer: ${command.note}` : 'agreed with the customer',
    );

    return {
      ownerMessage:
        `Recorded: ${ref} is now ${formatAmount(command.amountCents)}` +
        (was !== null ? ` (was ${formatAmount(was)})` : '') +
        ', agreed with the customer.\n\n' +
        'Still subject to the in-person check. The customer was not messaged and no money moved. ' +
        `*RELEASE ${ref}* after the check issues the agreement at this figure.`,
    };
  }
}
