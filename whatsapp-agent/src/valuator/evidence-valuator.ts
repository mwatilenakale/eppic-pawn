/**
 * The valuator that only uses evidence (valuation roadmap phases 1 and 2).
 *
 * A thin door onto the one ValuationService: the WhatsApp approval, the
 * website estimate, loan extensions and the public Value Checker all ask the
 * same engine and get the same answer for the same item.
 *
 * With no evidence it returns nothing, and the approval message asks Lukas
 * for the amount — the model's unsupported opinion counts for nothing.
 */

import type { Rules } from '../playbook/index.ts';
import type { Store } from '../store/index.ts';
import type { Budget } from '../ai/budget.ts';
import type { Valuator } from '../router.ts';
import type { MarketEstimate } from '../valuation.ts';
import type { EstimateInput } from './prompt.ts';
import type { MarketResearcher } from './research.ts';
import { ValuationService, type Origin, type ResearchMode, type ValuationAnswer } from './service.ts';
import { evidenceLines } from './calculator.ts';

export class EvidenceValuator implements Valuator {
  readonly service: ValuationService;

  constructor(store: Store, rules: Rules, researcher: MarketResearcher | null, budgetOrNow?: Budget | null | (() => Date), now?: () => Date) {
    const budget = typeof budgetOrNow === 'function' ? null : budgetOrNow ?? null;
    const clock = typeof budgetOrNow === 'function' ? budgetOrNow : now ?? (() => new Date());
    this.service = new ValuationService(store, rules, researcher, budget, clock);
  }

  /** The full answer, for callers that show workings (the approval message, the Value Checker). */
  value(input: EstimateInput & { details?: string }, origin: Origin = 'whatsapp', research: ResearchMode = 'wait'): Promise<ValuationAnswer> {
    return this.service.value({ ...input, origin, research });
  }

  /** The prices behind the figure, for older callers that take a list (loan extensions, check-ai). */
  async estimate(input: EstimateInput): Promise<MarketEstimate[]> {
    if (!input.description.trim()) return [];
    const answer = await this.value(input);
    return answer.appraisal ? evidenceLines(answer.appraisal) : [];
  }
}
