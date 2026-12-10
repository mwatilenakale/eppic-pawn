/**
 * The valuator that only uses evidence (valuation roadmap phase 1).
 *
 * In place of "ask the model what it thinks this is worth": look up the
 * prices already on record for this item, research the web when there are
 * too few, and hand the playbook's formula only prices that can be checked.
 * With no evidence at all it returns nothing, and the approval message asks
 * Lukas for the amount — the same answer the system has always given when it
 * had no figure, and the one the approved standards require: the model's
 * unsupported opinion counts for nothing.
 *
 * Owner corrections are not handled here: `QuoteService` already checks the
 * price memory first and uses his figure when there is one.
 */

import type { Rules } from '../playbook/index.ts';
import type { Store } from '../store/index.ts';
import type { Valuator } from '../router.ts';
import type { MarketEstimate } from '../valuation.ts';
import type { EstimateInput } from './prompt.ts';
import type { MarketResearcher } from './research.ts';
import { Evidence, itemKey, toEstimates, weigh } from './evidence.ts';
import { MIN_COMPARABLES, RESEARCH_COOLDOWN_HOURS } from './standards.ts';

export class EvidenceValuator implements Valuator {
  readonly #evidence: Evidence;
  readonly #researcher: MarketResearcher | null;
  readonly #now: () => Date;
  readonly #pending = new Map<string, Promise<void>>();

  constructor(store: Store, _rules: Rules, researcher: MarketResearcher | null, now: () => Date = () => new Date()) {
    this.#evidence = new Evidence(store, now);
    this.#researcher = researcher;
    this.#now = now;
  }

  async estimate(input: EstimateInput): Promise<MarketEstimate[]> {
    if (!input.description.trim()) return [];
    const key = itemKey(input.categorySlug, input.description);

    let used = this.#usable(key, input.categorySlug);
    if (used.length < MIN_COMPARABLES && this.#mayResearch(key)) {
      await this.#research(input, key);
      used = this.#usable(key, input.categorySlug);
    }
    return toEstimates(used);
  }

  #usable(key: string, categorySlug: string) {
    return weigh(this.#evidence.fresh(key, categorySlug)).filter((entry) => !entry.setAside);
  }

  /** Not again within the cooldown: the same search finds the same pages, and costs the same. */
  #mayResearch(key: string): boolean {
    if (!this.#researcher) return false;
    const last = this.#evidence.lastResearched(key);
    return !last || this.#now().getTime() - last.getTime() > RESEARCH_COOLDOWN_HOURS * 3_600_000;
  }

  /** Two customers asking about the same phone at once share one search. */
  async #research(input: EstimateInput, key: string): Promise<void> {
    const running = this.#pending.get(key);
    if (running) return running;
    const task = (async () => {
      const result = await this.#researcher!.research(input, key);
      if (!result) return;
      const kept = this.#evidence.add(result.evidence);
      this.#evidence.noteResearched(key, result.evidence.length + result.rejected.length, kept);
      for (const { url, reason } of result.rejected) console.warn('[research] set aside', reason, url.slice(0, 120));
    })();
    this.#pending.set(key, task);
    try { await task; } finally { this.#pending.delete(key); }
  }
}
