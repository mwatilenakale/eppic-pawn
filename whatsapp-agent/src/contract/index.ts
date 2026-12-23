/**
 * Issuing contracts (architecture 2.5, playbook section 7).
 *
 * A contract exists only for an application Lukas approved, is filled from that
 * approval's amount and the playbook's rules, and is signed online before
 * handover — replacing the manual Loan-ID lookup step. The document is stored
 * exactly as the customer saw it, with its digest, so what was signed can be
 * proved later.
 */

import { randomBytes } from 'node:crypto';
import { formatAmount } from '../money.ts';
import type { Rules } from '../playbook/index.ts';
import { ContractError, type Contract, type Store } from '../store/index.ts';
import { inflateSync } from 'node:zlib';
import { addDays } from '../valuation.ts';
import { buildContract, type ContractDocument } from './document.ts';
import { businessDate } from '../business-date.ts';

export * from './document.ts';
export { signingPage, signedPage, contractErrorPage } from './page.ts';

/** A signature bigger than this is not a signature. */
const MAX_SIGNATURE_BYTES = 1_000_000;

/**
 * Below this alpha a pixel is not a mark.
 *
 * Not zero, because the pad draws with a round cap and anti-aliases, so the
 * faintest edge of a stroke is a handful of alpha. A stray almost-invisible
 * pixel should not count as a signature either, so this sits just above the
 * noise floor rather than at it.
 */
const MIN_VISIBLE_ALPHA = 8;

/** How long a signing link stays valid. */
const DEFAULT_VALID_DAYS = 7;

export interface SignedContract {
  contract: Contract;
  loanId: string;
  customerPhone: string;
  customerMessage: string;
  ownerMessage: string;
}

export interface IssuedContract {
  contract: Contract;
  document: ContractDocument;
  signingUrl: string;
  customerMessage: string;
  ownerMessage: string;
}

export interface ContractServiceOptions {
  /** Public origin the signing link is built from, e.g. https://eppic.example. */
  baseUrl: string;
  validDays?: number;
  clock?: () => Date;
}

export class ContractService {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #options: Required<ContractServiceOptions>;

  constructor(store: Store, rules: Rules, options: ContractServiceOptions) {
    this.#store = store;
    this.#rules = rules;
    this.#options = {
      validDays: DEFAULT_VALID_DAYS,
      clock: () => new Date(),
      ...options,
    };
  }

  /**
   * Generates the contract for an approved application. Re-issuing voids the
   * previous unsigned contract rather than leaving two live links.
   */
  issueForApproval(approvalId: string, options: { referral?: boolean; actor: string }): IssuedContract {
    const approval = this.#store.approval(approvalId);
    if (!approval) throw new ContractError(`No such approval: ${approvalId}`);
    if (approval.status !== 'approved' || approval.approved_loan_cents === null) {
      throw new ContractError('A contract can only be issued for an approved application');
    }

    const existing = this.#store.contractsForApproval(approvalId);
    if (existing.some((contract) => contract.status === 'signed')) {
      throw new ContractError('This application already has a signed contract');
    }
    for (const contract of existing.filter((entry) => entry.status === 'pending')) {
      this.#store.voidContract(contract.id, 'replaced by a re-issued contract', options.actor);
    }

    const item = this.#store.item(approval.item_id)!;
    const customer = this.#store.db
      .prepare('SELECT * FROM customers WHERE id = ?')
      .get(item.customer_id) as unknown as { id: string; phone: string; name: string | null; id_number: string | null };

    // The date printed on the agreement, and the date the term runs from.
    // Existing signed contracts keep whatever they were issued with — their
    // bodies are immutable by trigger and are not rewritten here.
    const today = businessDate(this.#options.clock());
    const number = this.#store.nextContractNumber(Number(today.slice(0, 4)));

    const document = buildContract(
      {
        number,
        customer,
        item,
        principalCents: approval.approved_loan_cents,
        referral: options.referral,
        startDate: today,
      },
      this.#rules,
    );

    const token = randomBytes(24).toString('base64url');
    const contract = this.#store.createContract({
      approvalId,
      customerId: customer.id,
      itemId: item.id,
      number,
      token,
      principalCents: document.terms.principalCents,
      ratePct: document.terms.ratePct,
      rateRule: document.terms.rule.id,
      termDays: document.terms.termDays,
      interestCents: document.terms.interestCents,
      totalDueCents: document.terms.totalDueCents,
      startDate: document.schedule.startDate,
      dueDate: document.schedule.dueDate,
      graceEndsDate: document.schedule.graceEndsDate,
      bodyHtml: document.html,
      expiresAt: `${addDays(today, this.#options.validDays)}T23:59:59Z`,
      actor: options.actor,
    });

    const signingUrl = this.signingUrl(token);

    return {
      contract,
      document,
      signingUrl,
      customerMessage: this.#customerMessage(document, signingUrl),
      ownerMessage:
        `Contract ${number} is ready for ${customer.name ?? customer.phone}: ${formatAmount(document.terms.principalCents)} at ${document.terms.ratePct}% over ${document.terms.termDays} days.\n` +
        'They have been sent the signing link. The item is already with you and the check is done, so the loan ' +
        'starts the moment they sign.',
    };
  }

  signingUrl(token: string): string {
    return `${this.#options.baseUrl.replace(/\/$/, '')}/c/${token}`;
  }

  /** The contract behind a signing link, if the link is still usable. */
  openForSigning(token: string): Contract {
    const contract = this.#store.contractByToken(token);
    if (!contract) throw new ContractError('No contract matches that link');
    if (contract.status === 'void') throw new ContractError(`Contract ${contract.number} was cancelled`);
    if (contract.status === 'signed') return contract;
    if (this.#options.clock().toISOString() > contract.expires_at) {
      // A customer reads this one, so it says the role (playbook header).
      throw new ContractError(
        `The signing link for contract ${contract.number} is too old. Please message us on WhatsApp for a new one`,
      );
    }
    return contract;
  }

  /**
   * Records the signature and starts the loan.
   *
   * This is the point the money becomes real: the loan row is written and the
   * ledger is opened with the principal and the term's interest, so the balance
   * is what the contract says is due. Everything is refused rather than
   * half-applied — a bad signature leaves no loan behind.
   */
  sign(token: string, submission: { name: string; idNumber: string; signatureDataUrl: string }): SignedContract {
    const contract = this.openForSigning(token);
    if (contract.status === 'signed') throw new ContractError(`Contract ${contract.number} is already signed`);

    // The item has to be in the shop before anyone signs.
    //
    // Lukas, 30 October 2026: "They can't sign until the item has been
    // received, so when they sign it is assumed that the item has been
    // received by our staff and is in the possession of the pawn shop."
    //
    // This is what makes everything below correct. Signing creates the loan,
    // posts the principal and the interest, and starts the clock, and the
    // agreement tells the customer the loan starts at handover — all true
    // together only if signing cannot happen first. Nothing enforced it, so a
    // customer could open the link at home and start owing interest on an
    // item still in their kitchen (Codex's website audit, finding A).
    if (!this.#store.item(contract.item_id)?.received_at) {
      throw new ContractError(
        'This agreement can only be signed at the shop, once the item is with us. Bring it in and you can sign here.',
      );
    }

    const name = submission.name.trim();
    const idNumber = submission.idNumber.trim();
    if (name.length < 3) throw new ContractError('Please enter your full name as it appears on your ID');
    if (idNumber.length < 4) throw new ContractError('Please enter your ID number');

    const image = readSignatureImage(submission.signatureDataUrl);
    if (!image) throw new ContractError('Please sign in the box before submitting');

    // Handoff: the loan, ledger, signature record and audit must succeed
    // together. In particular, a full media disk must not leave an unsigned
    // contract owing money, or make a retry create a second loan.
    return this.#store.transaction(() => this.#completeSigning(contract, name, idNumber, image));
  }

  #completeSigning(contract: Contract, name: string, idNumber: string, image: Buffer): SignedContract {
    const item = this.#store.item(contract.item_id)!;
    const loan = this.#store.createLoan({
      customerId: contract.customer_id,
      itemId: contract.item_id,
      approvalId: contract.approval_id,
      principalCents: contract.principal_cents,
      ratePct: contract.rate_pct,
      rateRule: contract.rate_rule,
      termDays: contract.term_days,
      interestCents: contract.interest_cents,
      startDate: contract.start_date,
      dueDate: contract.due_date,
      graceEndsDate: contract.grace_ends_date,
      actor: contract.customer_id,
    });

    // A pawn loan's interest is fixed for the term, not accrued daily, so both
    // sides of what is owed are posted at the start. Positive = owed by the
    // customer; repayments are posted negative.
    this.#store.postLedgerEntry({
      loanId: loan.id,
      entryType: 'principal',
      amountCents: contract.principal_cents,
      memo: `Contract ${contract.number}`,
      actor: contract.customer_id,
    });
    this.#store.postLedgerEntry({
      loanId: loan.id,
      entryType: 'interest',
      amountCents: contract.interest_cents,
      memo: `${contract.rate_pct}% over ${contract.term_days} days`,
      actor: contract.customer_id,
    });

    const signed = this.#store.signContract({
      contractId: contract.id,
      name,
      idNumber,
      image,
      loanId: loan.id,
      actor: contract.customer_id,
    });
    this.#store.updateItem(item.id, { status: 'pledged' });

    const customerPhone = (
      this.#store.db.prepare('SELECT phone FROM customers WHERE id = ?').get(contract.customer_id) as { phone: string }
    ).phone;

    return {
      contract: signed,
      loanId: loan.id,
      customerPhone,
      customerMessage:
        `Contract ${contract.number} is signed. Thank you, ${name}.\n\n` +
        `Collect ${formatAmount(contract.principal_cents)} from the counter. ` +
        `${formatAmount(contract.total_due_cents)} is due by ${contract.due_date}, with a grace period to ${contract.grace_ends_date}.`,
      ownerMessage:
        `✍️ ${name} signed contract ${contract.number} (${formatAmount(contract.principal_cents)} on ${item.description || 'the item'}).\n` +
        `ID given: ${idNumber}\n` +
        `The loan is open: ${formatAmount(contract.total_due_cents)} due ${contract.due_date}. Verify the in-person checks before handing over the money.`,
    };
  }

  #customerMessage(document: ContractDocument, signingUrl: string): string {
    return [
      `Your agreement is ready: contract ${document.number}.`,
      '',
      `Loan: ${formatAmount(document.terms.principalCents)}`,
      `To repay: ${formatAmount(document.terms.totalDueCents)} by ${document.schedule.dueDate} (${document.terms.ratePct}% over ${document.terms.termDays} days)`,
      `Grace period: ${document.terms.graceDays} days, until ${document.schedule.graceEndsDate}`,
      '',
      // Not "before you come in" any more. The agreement is released after
      // the physical check (playbook section 7), so by the time this arrives
      // the customer is at the counter with the item already handed over.
      'Read it and sign here:',
      signingUrl,
      '',
      // Deliberately not "your month starts when you sign". It should, and
      // it nearly does now that release happens with the customer at the
      // counter — but the dates are still fixed when the contract is issued,
      // so on the rare release-tonight-sign-tomorrow it would be false.
      // Reported in docs/website-audit.md, finding A, and not ours to decide.
      'The dates and the amount to repay are on the agreement above.',
    ].join('\n');
  }
}


/** Reads the PNG the signature pad produced, rejecting anything else. */
function readSignatureImage(dataUrl: string): Buffer | null {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec((dataUrl ?? '').trim());
  if (!match) return null;

  const image = Buffer.from(match[1]!, 'base64');
  if (image.length === 0 || image.length > MAX_SIGNATURE_BYTES) return null;
  // PNG magic number — the pad produces one; anything else is not from it.
  if (!image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return null;
  // And something has to have been drawn on it. See `hasInk`.
  if (!hasInk(image)) return null;
  return image;
}

/**
 * Is there anything actually drawn on this?
 *
 * Found by Codex's website audit, 30 October 2026, and confirmed: the checks
 * above are checks on the *format*, so a fully transparent PNG passed them,
 * created the loan and posted N$3,750 principal with N$1,087.50 interest. The
 * shop would have held a signed agreement with nothing on it.
 *
 * It is reachable through ordinary use, not only by a crafted request. The
 * pad's resize handler assigns `canvas.width`, which by specification clears
 * the canvas, and it did not reset the "signed" flag — so a customer who
 * rotated their phone after signing submitted a blank image and got a
 * thank-you page. That half is fixed in `page.ts` too, but the client is not
 * where this belongs: the browser is untrusted, and a signature is the one
 * thing in this system a person is later held to.
 *
 * So the bytes are decoded here. Only the subset `canvas.toDataURL()` emits is
 * accepted — 8 bits per channel, RGB or RGBA, no interlacing — and anything
 * else is refused rather than guessed at, because an image this function
 * cannot read is not an image it can vouch for.
 */
function hasInk(png: Buffer): boolean {
  try {
    let width = 0, height = 0, channels = 0;
    const data: Buffer[] = [];

    // Walk the chunks. Length, type, payload, CRC — repeat to IEND.
    for (let at = 8; at + 8 <= png.length; ) {
      const length = png.readUInt32BE(at);
      const type = png.toString('ascii', at + 4, at + 8);
      const body = png.subarray(at + 8, at + 8 + length);
      if (at + 12 + length > png.length) return false;

      if (type === 'IHDR') {
        width = body.readUInt32BE(0);
        height = body.readUInt32BE(4);
        const depth = body[8], colour = body[9], interlace = body[12];
        if (depth !== 8 || interlace !== 0) return false;
        if (colour === 6) channels = 4;
        else if (colour === 2) channels = 3;
        else return false;
      } else if (type === 'IDAT') {
        data.push(body);
      } else if (type === 'IEND') break;

      at += 12 + length;
    }

    if (width <= 0 || height <= 0 || channels === 0 || data.length === 0) return false;
    const raw = inflateSync(Buffer.concat(data));
    const stride = width * channels;
    if (raw.length < (stride + 1) * height) return false;

    // Un-filter, one scanline at a time, keeping the previous line for the
    // filters that refer to it. Doing this properly matters: a transparent
    // image can still have non-zero bytes on the wire, so looking at the raw
    // deflate output without reversing the filters would be a guess.
    const previous = Buffer.alloc(stride);
    const current = Buffer.alloc(stride);
    for (let row = 0; row < height; row += 1) {
      const start = row * (stride + 1);
      const filter = raw[start]!;
      raw.copy(current, 0, start + 1, start + 1 + stride);

      for (let i = 0; i < stride; i += 1) {
        const left = i >= channels ? current[i - channels]! : 0;
        const up = previous[i]!;
        const upLeft = i >= channels ? previous[i - channels]! : 0;
        let add = 0;
        if (filter === 1) add = left;
        else if (filter === 2) add = up;
        else if (filter === 3) add = (left + up) >> 1;
        else if (filter === 4) {
          // Paeth: whichever of the three neighbours the gradient is nearest.
          const estimate = left + up - upLeft;
          const dLeft = Math.abs(estimate - left);
          const dUp = Math.abs(estimate - up);
          const dUpLeft = Math.abs(estimate - upLeft);
          add = dLeft <= dUp && dLeft <= dUpLeft ? left : dUp <= dUpLeft ? up : upLeft;
        } else if (filter !== 0) return false;
        current[i] = (current[i]! + add) & 0xff;
      }

      for (let x = 0; x < width; x += 1) {
        const pixel = x * channels;
        // RGBA: anything not fully transparent is a mark. RGB: anything not
        // white, since a pad with no alpha channel comes back as white paper.
        if (channels === 4) {
          if (current[pixel + 3]! > MIN_VISIBLE_ALPHA) return true;
        } else if (current[pixel]! < 250 || current[pixel + 1]! < 250 || current[pixel + 2]! < 250) {
          return true;
        }
      }

      current.copy(previous);
    }

    return false;
  } catch {
    // Unreadable is not signed.
    return false;
  }
}
