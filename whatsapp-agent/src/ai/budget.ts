/**
 * What the AI is allowed to spend, and the gate that enforces it.
 *
 * The valuation AI costs money per question. Before this existed, nothing
 * counted the questions, nothing capped them, and the first anyone would have
 * known about a runaway loop was the invoice.
 *
 * Three ceilings, all read from `docs/playbook.md` section 9 so the owner
 * changes his own limits:
 *
 *   - **per day** and **per month**, the obvious ones;
 *   - **per hour**, which is the one that actually protects him. A daily cap
 *     alone still lets a bug spend the whole day's allowance in sixty
 *     seconds. An hourly limit means a loop costs pennies and appears in the
 *     log while there is still a day's budget left.
 *
 * The design choice that makes this safe to switch on: **refusing a call is
 * not an error.** The valuator already returns no estimate when it cannot
 * reach the model, and the agent already handles that by asking the owner for
 * the amount — the same thing it does with no API key at all. So a spent
 * budget degrades to "no suggestion", never to a blocked loan or a customer
 * turned away. That path was already tested before this module existed, which
 * is why the ceiling can be enforced hard rather than warned about.
 *
 * Model prices are recorded on each row as they were at the time, so a price
 * change later does not rewrite what the shop actually spent.
 */

import { randomUUID } from 'node:crypto';
import type { Store } from '../store/index.ts';
import type { Rules } from '../playbook/index.ts';

/**
 * Per million tokens, in micro-dollars. From OpenAI's published pricing.
 *
 * Matched longest-prefix-first, so a dated snapshot like `gpt-5-mini-2025-08-07`
 * picks up the `gpt-5-mini` entry rather than the `gpt-5` one — getting that
 * precedence backwards would under-count a cheap model as an expensive one and
 * trip the ceiling early.
 *
 * **These go out of date.** They are used for the ceiling and for reporting,
 * not for billing; OpenAI's own dashboard is the truth. An unknown model falls
 * back to the most expensive entry rather than to zero, because a model this
 * table has never seen should make the budget cautious, not blind.
 */
const PRICES: { prefix: string; inMicro: number; outMicro: number }[] = [
  // Voice notes. Priced on audio input, the dearer of its two input rates.
  { prefix: 'gpt-4o-mini-transcribe', inMicro: 3_000_000, outMicro: 5_000_000 },
  { prefix: 'gpt-4o-transcribe', inMicro: 6_000_000, outMicro: 10_000_000 },
  { prefix: 'whisper-1', inMicro: 6_000_000, outMicro: 0 },
  { prefix: 'gpt-5-nano', inMicro: 50_000, outMicro: 400_000 },
  { prefix: 'gpt-5-mini', inMicro: 250_000, outMicro: 2_000_000 },
  { prefix: 'gpt-5-pro', inMicro: 15_000_000, outMicro: 120_000_000 },
  { prefix: 'gpt-5', inMicro: 1_250_000, outMicro: 10_000_000 },
  { prefix: 'gpt-4.1-mini', inMicro: 400_000, outMicro: 1_600_000 },
  { prefix: 'gpt-4.1', inMicro: 2_000_000, outMicro: 8_000_000 },
  { prefix: 'gpt-4o-mini', inMicro: 150_000, outMicro: 600_000 },
  { prefix: 'gpt-4o', inMicro: 2_500_000, outMicro: 10_000_000 },
  { prefix: 'o3', inMicro: 2_000_000, outMicro: 8_000_000 },
];

const DEAREST = PRICES.reduce((worst, price) => (price.outMicro > worst.outMicro ? price : worst), PRICES[0]!);

export function priceFor(model: string): { inMicro: number; outMicro: number; known: boolean } {
  const matches = PRICES.filter((price) => model.startsWith(price.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length);
  const best = matches[0];
  return best ? { ...best, known: true } : { inMicro: DEAREST.inMicro, outMicro: DEAREST.outMicro, known: false };
}

export function costOf(model: string, promptTokens: number, completionTokens: number): number {
  const price = priceFor(model);
  return Math.round(
    (promptTokens * price.inMicro) / 1_000_000 + (completionTokens * price.outMicro) / 1_000_000,
  );
}

/**
 * `conversation` and `transcription` are the WhatsApp conversation AI. They
 * sit under the same ceilings as the valuation: one budget, one place to
 * change it, and a runaway conversation loop is caught by the same hourly
 * guard as a runaway valuation loop.
 */
export type Purpose = 'valuation' | 'studio' | 'research' | 'research-public' | 'research-refresh' | 'conversation' | 'transcription';

export interface Verdict {
  allowed: boolean;
  /** Plain-English reason, suitable for the owner's WhatsApp or the log. */
  reason: string;
}

export interface Usage {
  model: string;
  promptTokens: number;
  completionTokens: number;
  /** Web searches the call made, each billed on top of the tokens. */
  webSearches?: number;
}

/**
 * US$10 per 1,000 searches on OpenAI's price list (December 2026). Developers
 * report being billed more than the listed rate, so this is the floor the
 * budget counts, and the daily ceiling leaves room above it.
 */
export const WEB_SEARCH_MICRO_USD = 10_000;

export interface SpendReport {
  todayMicroUsd: number;
  monthMicroUsd: number;
  lastHourCalls: number;
  dailyCeilingMicroUsd: number;
  monthlyCeilingMicroUsd: number;
  hourlyCeilingCalls: number;
  refusedToday: number;
}

export class Budget {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #now: () => Date;

  constructor(store: Store, rules: Rules, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#rules = rules;
    this.#now = now;
  }

  /**
   * Which model to use. The playbook names both; `careful` is for an
   * unfamiliar or expensive item, `routine` for the fourth iPhone 11 this
   * week. A better model earns its cost on a car and does not on a phone the
   * shop has priced twenty times.
   */
  modelFor(job: 'routine' | 'careful'): string {
    const budget = this.#rules.playbook.aiBudget;
    return job === 'careful' ? budget.carefulModel : budget.routineModel;
  }

  /**
   * Asked before every call. Checks the hourly guard first: it is the cheapest
   * query and the one most likely to catch something going wrong.
   */
  check(purpose: Purpose): Verdict {
    const budget = this.#rules.playbook.aiBudget;
    const now = this.#now();

    const lastHour = this.#countSince(new Date(now.getTime() - 3_600_000));
    if (lastHour >= budget.callsPerHour) {
      return {
        allowed: false,
        reason:
          `${lastHour} AI questions in the last hour, and the limit is ${budget.callsPerHour}. ` +
          'Nothing is broken — amounts are being asked of you instead of suggested. ' +
          'If this was not expected, something is looping.',
      };
    }

    const today = this.#spentSince(this.#startOfDay(now));
    if (today >= budget.dailyMicroUsd) {
      return {
        allowed: false,
        reason:
          `Today's AI budget of ${dollars(budget.dailyMicroUsd)} is spent (${dollars(today)}). ` +
          'Amounts are being asked of you instead of suggested until midnight.',
      };
    }

    const month = this.#spentSince(this.#startOfMonth(now));
    if (month >= budget.monthlyMicroUsd) {
      return {
        allowed: false,
        reason:
          `This month's AI budget of ${dollars(budget.monthlyMicroUsd)} is spent (${dollars(month)}). ` +
          'Raise it in the playbook, section 9, or leave it — amounts are being asked of you instead.',
      };
    }

    // One call cannot be priced before it is made, so the remaining headroom
    // is reported rather than reserved. With the hourly guard in place the
    // worst overshoot is one call's worth, which on any model here is cents.
    return { allowed: true, reason: `${dollars(budget.dailyMicroUsd - today)} left today.` };
  }

  /** Records what a completed call actually cost. */
  record(purpose: Purpose, usage: Usage, options: { itemId?: string | null; actor?: string } = {}): number {
    const price = priceFor(usage.model);
    const cost = costOf(usage.model, usage.promptTokens, usage.completionTokens) + (usage.webSearches ?? 0) * WEB_SEARCH_MICRO_USD;

    this.#store.db
      .prepare(
        `INSERT INTO ai_spend (id, at, purpose, model, prompt_tokens, completion_tokens,
           cost_micro_usd, price_in_micro, price_out_micro, allowed, refusal, item_id, actor)
         VALUES (?,?,?,?,?,?,?,?,?,1,'',?,?)`,
      )
      .run(
        randomUUID(), this.#now().toISOString(), purpose, usage.model,
        usage.promptTokens, usage.completionTokens, cost, price.inMicro, price.outMicro,
        options.itemId ?? null, options.actor ?? 'agent',
      );

    this.#watchSpend();
    return cost;
  }

  /**
   * Told when today's spend crosses half, four-fifths and all of the daily
   * ceiling — once each per day, even across restarts. Set by the server to
   * a WhatsApp message to the owner, so a ceiling is never discovered only
   * as "the estimates stopped appearing".
   */
  onAlert: ((message: string) => void) | null = null;

  #watchSpend(): void {
    if (!this.onAlert) return;
    const budget = this.#rules.playbook.aiBudget;
    const now = this.#now();
    const today = this.#spentSince(this.#startOfDay(now));
    const day = this.#startOfDay(now).toISOString().slice(0, 10);
    for (const pct of [100, 80, 50]) {
      if (today * 100 < budget.dailyMicroUsd * pct) continue;
      const key = `${day}:${pct}`;
      const seen = this.#store.db
        .prepare("SELECT 1 FROM audit_log WHERE action = 'ai.budget_alert' AND entity_id = ?")
        .get(key);
      if (seen) return;
      this.#store.audit({ actor: 'agent', action: 'ai.budget_alert', entity: 'budget', entityId: key, details: { today, ceiling: budget.dailyMicroUsd } });
      const byPurpose = this.spendByPurpose().map((row) => `${row.purpose} ${dollars(row.microUsd)} (${row.calls})`).join(', ');
      this.onAlert(
        pct >= 100
          ? `*AI budget for today is used up* — ${dollars(today)} of ${dollars(budget.dailyMicroUsd)}. Until midnight the agent answers without the AI and asks you for amounts. Spent on: ${byPurpose}. The ceiling is in the playbook, section 9.`
          : `*AI spend today: ${pct}% of the daily budget* — ${dollars(today)} of ${dollars(budget.dailyMicroUsd)}. Spent on: ${byPurpose}.`,
      );
      return;
    }
  }

  /** Today's spend, by what it was for. */
  /** Today's spend on these purposes, for the shares within the daily ceiling. */
  spentTodayOn(purposes: Purpose[]): number {
    const marks = purposes.map(() => '?').join(',');
    const row = this.#store.db.prepare(
      `SELECT COALESCE(SUM(cost_micro_usd), 0) AS spent FROM ai_spend WHERE allowed = 1 AND at >= ? AND purpose IN (${marks})`,
    ).get(this.#startOfDay(this.#now()).toISOString(), ...purposes) as { spent: number };
    return row.spent;
  }

  /** The day's ceiling, for working out a share of it. */
  get dailyCeilingMicroUsd(): number {
    return this.#rules.playbook.aiBudget.dailyMicroUsd;
  }

  spendByPurpose(): { purpose: string; microUsd: number; calls: number }[] {
    return this.#store.db
      .prepare(
        'SELECT purpose, COALESCE(SUM(cost_micro_usd), 0) AS microUsd, COUNT(*) AS calls FROM ai_spend' +
          ' WHERE allowed = 1 AND at >= ? GROUP BY purpose ORDER BY microUsd DESC',
      )
      .all(this.#startOfDay(this.#now()).toISOString()) as { purpose: string; microUsd: number; calls: number }[];
  }

  /**
   * Records a call the gate refused. These rows are the more useful ones: a
   * ceiling set too low otherwise shows up only as "the suggestion stopped
   * appearing", with nothing to look at.
   */
  recordRefusal(purpose: Purpose, model: string, reason: string, options: { itemId?: string | null } = {}): void {
    this.#store.db
      .prepare(
        `INSERT INTO ai_spend (id, at, purpose, model, cost_micro_usd, allowed, refusal, item_id)
         VALUES (?,?,?,?,0,0,?,?)`,
      )
      .run(randomUUID(), this.#now().toISOString(), purpose, model, reason.slice(0, 500), options.itemId ?? null);

    this.#store.audit({
      actor: 'agent',
      action: 'ai.refused',
      entity: 'ai_spend',
      entityId: 'budget',
      details: { purpose, model, reason },
    });
  }

  /** What the owner sees when he asks what the AI has cost. */
  report(): SpendReport {
    const budget = this.#rules.playbook.aiBudget;
    const now = this.#now();
    return {
      todayMicroUsd: this.#spentSince(this.#startOfDay(now)),
      monthMicroUsd: this.#spentSince(this.#startOfMonth(now)),
      lastHourCalls: this.#countSince(new Date(now.getTime() - 3_600_000)),
      dailyCeilingMicroUsd: budget.dailyMicroUsd,
      monthlyCeilingMicroUsd: budget.monthlyMicroUsd,
      hourlyCeilingCalls: budget.callsPerHour,
      refusedToday: Number(
        (this.#store.db
          .prepare('SELECT COUNT(*) AS n FROM ai_spend WHERE allowed = 0 AND at >= ?')
          .get(this.#startOfDay(now).toISOString()) as { n: number }).n,
      ),
    };
  }

  #spentSince(from: Date): number {
    return Number(
      (this.#store.db
        .prepare('SELECT COALESCE(SUM(cost_micro_usd), 0) AS total FROM ai_spend WHERE allowed = 1 AND at >= ?')
        .get(from.toISOString()) as { total: number }).total,
    );
  }

  // Refusals count towards the hourly guard. A loop that is being refused is
  // still a loop, and it is the thing the guard exists to make visible.
  #countSince(from: Date): number {
    return Number(
      (this.#store.db
        .prepare('SELECT COUNT(*) AS n FROM ai_spend WHERE at >= ?')
        .get(from.toISOString()) as { n: number }).n,
    );
  }

  #startOfDay(now: Date): Date {
    return new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  }

  #startOfMonth(now: Date): Date {
    return new Date(`${now.toISOString().slice(0, 7)}-01T00:00:00.000Z`);
  }
}

/**
 * Money for a person to read.
 *
 * Two decimal places is wrong here and the first version did it anyway. A
 * valuation question on the routine model costs about 2,500 micro-dollars —
 * a quarter of a cent — so the ledger printed `US$0.00` against every row and
 * `US$0.00` as the average, which reads as "this is free" rather than as
 * "this is cheap". Those are different claims and only one of them is true.
 *
 * So small amounts get the precision they need to be non-zero, and amounts
 * big enough to matter to a budget get the two places a person expects.
 */
export function dollars(microUsd: number): string {
  const usd = microUsd / 1_000_000;
  if (usd === 0) return 'US$0.00';
  if (usd < 0.01) return `US$${usd.toFixed(4)}`;
  if (usd < 1) return `US$${usd.toFixed(3)}`;
  return `US$${usd.toFixed(2)}`;
}
