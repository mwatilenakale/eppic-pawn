/** One estimate engine for both front doors. This never approves a deal. */
import type { Rules } from '../playbook/index.ts';
import type { Store } from '../store/index.ts';
import type { Valuator } from '../router.ts';
import type { PrecheckQuote } from '../web/precheck.ts';
import { suggestValuation, type Valuation } from '../valuation.ts';
import { formatAmount, percentOf, round } from '../money.ts';
import { PriceMemory } from './memory.ts';
import type { EstimateInput } from './prompt.ts';
import { recallEstimate } from './estimate-memory.ts';
import { EvidenceValuator } from './evidence-valuator.ts';
import { evidenceLines, type Appraisal } from './calculator.ts';
import type { Origin } from './service.ts';

/**
 * Whether a figure may be shown to a member of the public (the /apply page),
 * by the same gate as the Value Checker — valuation roadmap, approved
 * standards: the category cleared by Lukas after its accuracy test, and the
 * item's own appraisal passing (confidence, comparables, details given).
 *
 * Internal only in its effect: the WhatsApp approval message and the staff
 * figures ignore it. What a customer is shown is the only thing it decides.
 */
export interface PublicGate {
  allowed: boolean;
  /** Why not, in plain words, for the log and the tests. */
  reasons: string[];
  /** Details the customer could add that would let it pass (only in a cleared category). */
  missing: string[];
  categoryCleared: boolean;
}

export interface ItemQuote extends PrecheckQuote { valuation: Valuation; publicGate: PublicGate }

/** Strip channel scaffolding, preserving every item attribute for research. */
export function describeItem(text: string): string {
  return text.trim()
    .replace(/^hello[,.]?\s*i filled in the pre-check on your website\.\s*i have:\s*/i, '')
    .replace(/\s*I know there is something to sort out first, but I would like to ask about it\.?$/i, '')
    .replace(/^(?:what is|what's)\s+(?:the\s+)?(?:value|price|worth)\s+of\s+(?:my\s+)?/i, '')
    .replace(/^(?:how much is|how much can i get for)\s+(?:my\s+)?/i, '')
    .replace(/\s+worth\??$/i, '')
    .replace(/[?.]+$/, '').trim();
}

/** These recognise item attributes, not business rates or acceptance rules. */
export function missingPhoneDetails(description: string): string[] {
  if (!/\biphone\s*\d+/i.test(description)) return [];
  const missing: string[] = [];
  if (!/\b\d+\s*(gb|tb)\b/i.test(description)) missing.push('storage size (GB or TB)');
  if (!/condition|working|damage|scratch|crack|broken|mint|excellent|good|fair|poor|battery|health/i.test(description)) {
    missing.push('condition, including battery health and any damage');
  }
  return missing;
}

export class QuoteService {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #valuator: Valuator | null;
  readonly #memory: PriceMemory;
  readonly #pending = new Map<string, Promise<ItemQuote | null>>();

  constructor(store: Store, rules: Rules, valuator: Valuator | null, memory = new PriceMemory(store, rules)) {
    this.#store = store;
    this.#rules = rules;
    this.#valuator = valuator;
    this.#memory = memory;
  }

  async quote(input: EstimateInput & { details?: string; origin?: Origin }): Promise<ItemQuote | null> {
    input = { ...input, description: describeItem(input.description) };
    const key = JSON.stringify([input.categorySlug, input.variant, input.description]);
    const pending = this.#pending.get(key);
    if (pending) return pending;
    const task = this.#quote(input);
    this.#pending.set(key, task);
    try { return await task; }
    finally { if (this.#pending.get(key) === task) this.#pending.delete(key); }
  }

  async #quote(input: EstimateInput & { details?: string; origin?: Origin }): Promise<ItemQuote | null> {
    if (!input.description.trim() || missingPhoneDetails(input.description).length) return null;
    const { divisor, discountFactor, buyNowMarkupPct, minimumLoanCents, formula } = this.#rules.playbook.loanSizing;
    const remembered = this.#memory.recall(input);
    // Cleared is a fact in the database, set by Lukas on the Prices page.
    const cleared = Boolean(this.#store.db.prepare('SELECT 1 FROM public_range_categories WHERE category_slug = ?').get(input.categorySlug));
    let valuation: Valuation;
    // Unless the engine says otherwise below: nothing tested, nothing shown.
    let publicGate: PublicGate = cleared
      ? { allowed: false, reasons: ['no accuracy-tested appraisal for this item'], missing: [], categoryCleared: true }
      : { allowed: false, reasons: ['category not cleared for public figures'], missing: [], categoryCleared: false };
    if (remembered) {
      // Lukas's own recent figure for this kind of item: the strongest evidence
      // there is, but still shown to the public only in a cleared category.
      if (cleared) publicGate = { allowed: true, reasons: [], missing: [], categoryCleared: true };
      const assessed = remembered.assessedValueCents ?? round(remembered.loanCents * divisor);
      const market = remembered.marketValueCents ?? round(assessed / discountFactor);
      const basis = { source: 'recent owner correction (still an estimate)', amountCents: market };
      valuation = {
        estimates: [basis], basis, assessedValueCents: assessed, suggestedLoanCents: remembered.loanCents,
        buyNowCents: remembered.buyNowCents ?? remembered.loanCents + percentOf(remembered.loanCents, buyNowMarkupPct),
        belowMinimum: remembered.loanCents < minimumLoanCents,
        loanToEstimatePct: remembered.loanCents / market * 100, formula,
        workings: [`Recent owner correction: ${formatAmount(market)} market value`,
          `${formatAmount(remembered.loanCents)} suggested loan — still needs approval`],
      };
    } else if (this.#valuator instanceof EvidenceValuator) {
      // Phase 2: the one engine, with condition and mileage adjusted and every
      // step in the workings. No cached figure is reused: the evidence itself
      // is the cache, and the item's own condition changes the answer.
      const answer = await this.#valuator.value(input, input.origin ?? 'website', 'wait');
      if (!answer.appraisal) return null;
      valuation = valuationFrom(answer.appraisal, this.#rules);
      const failures = answer.appraisal.gateFailures;
      publicGate = {
        allowed: answer.rangeAllowed,
        reasons: answer.categoryCleared ? failures : ['category not cleared for public figures', ...failures],
        missing: answer.categoryCleared ? failures.filter((reason) => reason.startsWith('missing: ')).map((reason) => reason.slice('missing: '.length)) : [],
        categoryCleared: answer.categoryCleared,
      };
    } else {
      // Stored model output is dated evidence, never an owner correction. Do
      // not copy it into price_adjustments or let repeated guesses gain authority.
      const history = this.#store.recentMarketObservations(input.categorySlug, input.variant);
      const cached = recallEstimate(this.#store, this.#rules, input);
      if (!cached && !this.#valuator) return null;
      const estimates = cached ?? await this.#valuator!.estimate({ ...input, history });
      if (estimates.length === 0) return null;
      valuation = suggestValuation(estimates, this.#rules);
      // Reusing an observation never renews its expiry.
      if (!cached) this.#store.recordMarketObservation(input, estimates);
    }
    return {
      marketValueCents: valuation.basis.amountCents, assessedValueCents: valuation.assessedValueCents,
      loanCents: valuation.suggestedLoanCents, buyNowCents: valuation.buyNowCents,
      fromAdjustment: Boolean(remembered), belowMinimum: valuation.belowMinimum, minimumLoanCents, valuation, publicGate,
    };
  }
}

/**
 * The playbook's formula on the low end of the appraised market value — the
 * same conservative start as "lowest market estimate" — with the appraisal's
 * workings first and every price behind it listed.
 */
export function valuationFrom(appraisal: Appraisal, rules: Rules): Valuation {
  const basis = { source: `fair market value, low end of ${appraisal.used.length} price${appraisal.used.length === 1 ? '' : 's'}`, amountCents: appraisal.marketLowCents };
  const formula = suggestValuation([basis], rules);
  return {
    ...formula,
    estimates: evidenceLines(appraisal),
    workings: [...appraisal.workings, ...formula.workings.slice(1)],
  };
}
