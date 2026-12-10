/**
 * The overnight refresh — valuation roadmap, phase 3, step 1.
 *
 * The Value Checker answers instantly, for nothing, whenever a product has
 * three or more recent prices. When those prices age out, the next visitor
 * waits half a minute for a search, or, with the day's public share spent,
 * gets no answer at all. That is backwards for the products people ask
 * about most.
 *
 * So, as pricing services do for their catalogue, the shop refreshes ahead of
 * demand: at the end of each budget day it takes the most-asked-about
 * products whose prices are going stale and searches for them again, with
 * money the day did not use. The rules are in standards.ts (REFRESH).
 *
 * It never makes a figure. A refresh only adds prices, through the same
 * search, the same source checks and the same evidence table as a visitor's
 * search; a product it cannot find prices for stays without a figure.
 */

import type { Store } from '../store/index.ts';
import type { Budget } from '../ai/budget.ts';
import { Evidence } from './evidence.ts';
import { identify, type ProductIdentity } from './identity.ts';
import type { ResearchState, ValuationService } from './service.ts';
import { MIN_COMPARABLES, REFRESH, RESEARCH_COOLDOWN_HOURS, freshnessDays } from './standards.ts';

export interface RefreshCandidate {
  product: ProductIdentity;
  /** Distinct visitors in the demand window, plus WhatsApp and website asks. */
  demand: number;
  freshPrices: number;
  /** Days until the product falls below three fresh prices; 0 when it already has. */
  daysLeft: number;
}

export interface RefreshReport {
  day: string;
  startedAt: string;
  finishedAt: string;
  considered: number;
  due: number;
  searched: { key: string; label: string; outcome: ResearchState; kept: number }[];
  spentMicroUsd: number;
  allowanceMicroUsd: number;
  stoppedBecause: 'done' | 'no-money' | 'limit' | 'no-researcher';
}

const DAY_MS = 86_400_000;

export class NightlyRefresh {
  readonly #store: Store;
  readonly #service: ValuationService;
  readonly #budget: Budget | null;
  readonly #now: () => Date;
  readonly #evidence: Evidence;
  #running: Promise<RefreshReport | null> | null = null;

  readonly #benchmarkKeys: () => string[];

  /** `benchmarkKeys`: products the accuracy test still needs prices for (Benchmark.productsNeedingPrices). */
  constructor(store: Store, service: ValuationService, budget: Budget | null, now: () => Date = () => new Date(), benchmarkKeys: () => string[] = () => []) {
    this.#benchmarkKeys = benchmarkKeys;
    this.#store = store;
    this.#service = service;
    this.#budget = budget;
    this.#now = now;
    this.#evidence = new Evidence(store, now);
  }

  /** Products worth refreshing tonight, most-asked-about first. */
  candidates(): RefreshCandidate[] {
    const now = this.#now();
    const since = new Date(now.getTime() - REFRESH.demandDays * DAY_MS).toISOString();
    // Products the accuracy test needs prices for count as asked about: a
    // category cannot be tested, or cleared, on items nobody has priced.
    const benchmark = new Set(this.#benchmarkKeys());
    const rows = (this.#store.db.prepare(
      `SELECT p.key, p.category_slug, p.label, p.checks,
              (SELECT COUNT(DISTINCT client_hash) FROM value_checks v WHERE v.product_key = p.key AND v.at >= ?) AS visitors
       FROM products p`,
    ).all(since) as { key: string; category_slug: string; label: string; checks: number; visitors: number }[])
      .filter((row) => row.checks >= REFRESH.minChecks || benchmark.has(row.key));

    const out: RefreshCandidate[] = [];
    for (const row of rows) {
      // Only a product the identity reader recognises in full: a loose key
      // would search for "some phone" and the checks could not tell a
      // listing for another model apart.
      const product = identify(row.category_slug, row.label);
      if (product.key !== row.key || product.match === 'loose') continue;

      const window = freshnessDays(row.category_slug);
      const fresh = this.#evidence.usable(row.key, row.category_slug)
        .filter((price) => price.kind !== 'new-retail' && Date.parse(price.seen_on) >= now.getTime() - window * DAY_MS)
        .map((price) => Date.parse(price.seen_on))
        .sort((a, b) => b - a);
      const third = fresh[MIN_COMPARABLES - 1];
      // Prices carry a date, not a time: count calendar days, rounding up.
      const daysLeft = third === undefined ? 0 : Math.max(0, Math.ceil((third + window * DAY_MS - now.getTime()) / DAY_MS));
      const due = third === undefined || now.getTime() - third >= window * REFRESH.refreshAtShareOfWindow * DAY_MS;
      if (!due) continue;

      const last = this.#service.lastResearched(row.key);
      if (last && now.getTime() - last.getTime() <= RESEARCH_COOLDOWN_HOURS * 3_600_000) continue;
      if (last && this.#lastKept(row.key) === 0 && now.getTime() - last.getTime() < REFRESH.emptyRetryDays * DAY_MS) continue;

      // Visitors count three times: they are the public demand this exists
      // for. Every ask (WhatsApp, website, staff) counts once, capped so one
      // old favourite cannot hold the top place forever.
      out.push({ product, demand: row.visitors * 3 + Math.min(row.checks, 20) + (benchmark.has(row.key) ? REFRESH.benchmarkDemand : 0), freshPrices: fresh.length, daysLeft });
    }
    return out.sort((a, b) => b.demand - a.demand || a.daysLeft - b.daysLeft || a.product.key.localeCompare(b.product.key));
  }

  /**
   * What tonight may spend, in micro-dollars: the least of what the day left
   * (less the reserve), the refresh's own cap, and what keeps the month on
   * pace for its ceiling.
   */
  allowance(): number {
    if (!this.#budget) return 0;
    const report = this.#budget.report();
    const now = this.#now();
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const day = report.dailyCeilingMicroUsd * (1 - REFRESH.reserveShareOfDay) - report.todayMicroUsd;
    const own = report.dailyCeilingMicroUsd * REFRESH.maxShareOfDay - this.#budget.spentTodayOn(['research-refresh']);
    const month = report.monthlyCeilingMicroUsd * (now.getUTCDate() / daysInMonth) - report.monthMicroUsd;
    return Math.max(0, Math.floor(Math.min(day, own, month)));
  }

  /** Inside tonight's window, and not yet run for this budget day? */
  due(): boolean {
    const now = this.#now();
    return now.getUTCHours() >= REFRESH.windowStartHourUtc && !this.lastRun(now.toISOString().slice(0, 10));
  }

  lastRun(day?: string): RefreshReport | null {
    const row = (day
      ? this.#store.db.prepare("SELECT details FROM audit_log WHERE action = 'evidence.refresh_run' AND entity_id = ? ORDER BY at DESC LIMIT 1").get(day)
      : this.#store.db.prepare("SELECT details FROM audit_log WHERE action = 'evidence.refresh_run' ORDER BY at DESC LIMIT 1").get()) as { details: string } | undefined;
    return row ? JSON.parse(row.details) as RefreshReport : null;
  }

  /** One night's refresh. Searches one product at a time; a second call while it runs gets the same run. */
  run(): Promise<RefreshReport | null> {
    this.#running ??= this.#run().finally(() => { this.#running = null; });
    return this.#running;
  }

  async #run(): Promise<RefreshReport | null> {
    const startedAt = this.#now();
    const day = startedAt.toISOString().slice(0, 10);
    // Claimed before any search, so a second process (or a restart mid-run)
    // does not run the same night twice.
    if (this.lastRun(day)) return null;
    const candidates = this.candidates();
    const allowance = this.allowance();
    const report: RefreshReport = {
      day, startedAt: startedAt.toISOString(), finishedAt: '', considered: 0, due: candidates.length,
      searched: [], spentMicroUsd: 0, allowanceMicroUsd: allowance, stoppedBecause: 'done',
    };
    this.#store.audit({ actor: 'agent', action: 'evidence.refresh_run', entity: 'refresh', entityId: day, details: report });

    const spentBefore = this.#budget?.spentTodayOn(['research-refresh']) ?? 0;
    for (const candidate of candidates) {
      if (report.searched.length >= REFRESH.maxProductsPerNight) { report.stoppedBecause = 'limit'; break; }
      report.spentMicroUsd = (this.#budget?.spentTodayOn(['research-refresh']) ?? 0) - spentBefore;
      if (allowance - report.spentMicroUsd < REFRESH.searchCostMicroUsd) { report.stoppedBecause = 'no-money'; break; }
      report.considered += 1;
      const before = this.#evidence.usable(candidate.product.key, candidate.product.categorySlug).length;
      const outcome = await this.#service.refresh(candidate.product);
      if (outcome === 'unavailable') { report.stoppedBecause = 'no-researcher'; break; }
      const after = this.#evidence.usable(candidate.product.key, candidate.product.categorySlug).length;
      report.searched.push({ key: candidate.product.key, label: candidate.product.label, outcome, kept: Math.max(0, after - before) });
      if (outcome === 'over-budget') { report.stoppedBecause = 'no-money'; break; }
    }
    report.spentMicroUsd = (this.#budget?.spentTodayOn(['research-refresh']) ?? 0) - spentBefore;
    report.finishedAt = this.#now().toISOString();
    this.#store.audit({ actor: 'agent', action: 'evidence.refresh_run', entity: 'refresh', entityId: day, details: report });
    console.log(
      `[eppic] ${report.finishedAt} event=valuation.refresh day=${day} due=${report.due} searched=${report.searched.length} ` +
      `prices_added=${report.searched.reduce((sum, row) => sum + row.kept, 0)} spent_usd=${(report.spentMicroUsd / 1e6).toFixed(3)} ` +
      `allowance_usd=${(allowance / 1e6).toFixed(3)} stopped=${report.stoppedBecause}`,
    );
    return report;
  }

  /**
   * Checks every ten minutes whether tonight's run is due. The timer does not
   * keep the process alive. Returns a function that stops it.
   */
  start(everyMs = 10 * 60_000): () => void {
    const tick = () => { if (this.due()) void this.run().catch((error) => console.error('[refresh]', error)); };
    const timer = setInterval(tick, everyMs);
    timer.unref();
    tick();
    return () => clearInterval(timer);
  }

  #lastKept(key: string): number | null {
    const row = this.#store.db.prepare(
      "SELECT details FROM audit_log WHERE action = 'evidence.researched' AND entity_id = ? ORDER BY at DESC LIMIT 1",
    ).get(key) as { details: string } | undefined;
    return row ? Number((JSON.parse(row.details) as { kept?: number }).kept ?? 0) : null;
  }
}
