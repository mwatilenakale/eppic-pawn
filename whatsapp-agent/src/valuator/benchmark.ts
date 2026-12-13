/**
 * The accuracy benchmark — valuation roadmap phase 3, section 8.
 *
 * Before the public sees a figure for a kind of item, the engine has to have
 * been right about that kind of item, measured against prices that really
 * happened. This runs the engine blind on every such price the shop has and
 * scores it per category against the approved thresholds (standards.ts,
 * BENCHMARK). The owner can clear a category for public figures only when its
 * latest run passed (web/prices.ts).
 *
 * Where the real prices come from:
 *
 * - **Our own sales**: a sold price recorded for a forfeited item.
 * - **Lukas's lending decisions**: an approved loan, or a loan imported from
 *   the Ledger, read back through the playbook formula to the value he put on
 *   the item (loan × divisor ÷ discount factor). An approval where he took
 *   the suggested figure unchanged is left out and counted: it would measure
 *   the engine against itself.
 * - **Past sales and sold listings he enters** on the Prices page — the
 *   forfeit sale prices the roadmap asked him for.
 *
 * What makes it blind and fair:
 *
 * - No price that came from the item itself is visible to the engine while it
 *   values that item (its own sale, its own approval, the very listing).
 * - A real price older than twice its category's freshness window is not
 *   compared with today's market, and is counted as too old.
 * - One item counts once: its own sale if it has one, else its loan.
 *
 * It costs nothing to run: no search, only the database.
 */

import { randomUUID } from 'node:crypto';
import type { Store } from '../store/index.ts';
import type { Rules } from '../playbook/index.ts';
import { Evidence, type EvidenceRow } from './evidence.ts';
import { identify } from './identity.ts';
import { readAttributes } from './condition.ts';
import { appraise } from './calculator.ts';
import { missingDetails } from './service.ts';
import { BENCHMARK, EXPIRY_MULTIPLE, freshnessDays } from './standards.ts';

export type CaseSource = 'own-sale' | 'loan' | 'past-sale' | 'sold-listing';

export interface BenchmarkCase {
  /** Stable across runs: the source table's own id. */
  id: string;
  source: CaseSource;
  categorySlug: string;
  description: string;
  details: string;
  realCents: number;
  happenedOn: string;
  /** The item in our own book, whose own prices must be hidden from the engine. */
  itemId: string | null;
  /** A link the real price came from, whose listing must be hidden too. */
  url: string | null;
}

export type CaseOutcome = 'covered' | 'gated' | 'no-evidence' | 'too-old';

export interface CaseResult {
  id: string;
  source: CaseSource;
  categorySlug: string;
  description: string;
  productKey: string;
  realCents: number;
  happenedOn: string;
  outcome: CaseOutcome;
  fmvCents: number | null;
  /** (engine − real) / real, in percent; positive is an overvaluation. */
  errorPct: number | null;
  confidence: number | null;
  gateFailures: string[];
  pricesUsed: number;
}

export interface CategoryResult {
  categorySlug: string;
  label: string;
  sampleNeeded: number;
  /** Cases in the comparison window — the denominator for coverage. */
  eligible: number;
  covered: number;
  tooOld: number;
  noEvidence: number;
  medianErrorPct: number | null;
  withinPct: number | null;
  overvaluationRatePct: number | null;
  coveragePct: number;
  verdict: 'pass' | 'fail' | 'insufficient';
  reasons: string[];
  thresholds: { maxMedianErrorPct: number; maxOvervaluationRatePct: number; minCoveragePct: number };
}

export interface BenchmarkRun {
  id: string;
  at: string;
  actor: string;
  categories: CategoryResult[];
  cases: CaseResult[];
  /** Left out, and why: approvals that only took the engine's own figure. */
  acceptedAsSuggested: number;
}

export interface NewCase {
  categorySlug: string;
  description: string;
  details?: string;
  realCents: number;
  kind: 'past-sale' | 'sold-listing';
  happenedOn: string;
  source?: string;
}

const DAY_MS = 86_400_000;

export class Benchmark {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #now: () => Date;

  constructor(store: Store, rules: Rules, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#rules = rules;
    this.#now = now;
  }

  /** A real price Lukas enters. Returns the problem, or null. */
  addCase(input: NewCase, addedBy: string): { id: string } | { problem: string } {
    const category = this.#rules.category(input.categorySlug);
    if (!category) return { problem: 'Choose a category.' };
    const description = input.description.replace(/\s+/g, ' ').trim();
    if (description.length < 3 || description.length > 200) return { problem: 'Describe the item: make, model, storage or engine, year.' };
    if (!Number.isInteger(input.realCents) || input.realCents < 1_000 || input.realCents > 100_000_000_00) return { problem: 'Give the price it really sold for, in N$.' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.happenedOn) || Date.parse(input.happenedOn) > this.#now().getTime() + DAY_MS) return { problem: 'Give the date it sold — not in the future.' };
    const product = identify(category.slug, description);
    const id = randomUUID();
    this.#store.db.prepare(
      `INSERT INTO benchmark_cases (id, category_slug, description, details, product_key, real_cents, kind, happened_on, source, added_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, category.slug, description, (input.details ?? '').trim().slice(0, 200), product.key, input.realCents, input.kind,
      input.happenedOn, (input.source ?? '').trim().slice(0, 300), addedBy, this.#now().toISOString());
    this.#ensureProduct(category.slug, description);
    this.#store.audit({ actor: addedBy, action: 'benchmark.case_added', entity: 'benchmark_case', entityId: id, details: { category: category.slug, description, realCents: input.realCents, kind: input.kind } });
    return { id };
  }

  /** Withdrawn, not deleted: a run that used it can still be explained. */
  withdrawCase(id: string, actor: string): boolean {
    const changed = this.#store.db.prepare('UPDATE benchmark_cases SET withdrawn_at = ? WHERE id = ? AND withdrawn_at IS NULL').run(this.#now().toISOString(), id).changes === 1;
    if (changed) this.#store.audit({ actor, action: 'benchmark.case_withdrawn', entity: 'benchmark_case', entityId: id, details: {} });
    return changed;
  }

  /** Every real price there is to test against, one per item. */
  cases(): { cases: BenchmarkCase[]; acceptedAsSuggested: number } {
    const { divisor, discountFactor } = this.#rules.playbook.loanSizing;
    const implied = (loanCents: number) => Math.round(loanCents * divisor / discountFactor);
    const byItem = new Map<string, BenchmarkCase>();

    const sales = this.#store.db.prepare(
      `SELECT s.id, s.item_id, s.sold_price_cents, COALESCE(s.sold_at, s.updated_at) AS sold_at, i.category_slug, i.description
       FROM sale_authorizations s JOIN items i ON i.id = s.item_id WHERE s.sold_price_cents > 0`,
    ).all() as { id: string; item_id: string; sold_price_cents: number; sold_at: string; category_slug: string; description: string }[];
    for (const row of sales) {
      byItem.set(row.item_id, { id: `sale:${row.id}`, source: 'own-sale', categorySlug: row.category_slug, description: row.description, details: '', realCents: row.sold_price_cents, happenedOn: row.sold_at.slice(0, 10), itemId: row.item_id, url: null });
    }

    let acceptedAsSuggested = 0;
    const approvals = this.#store.db.prepare(
      `SELECT a.id, a.item_id, a.approved_loan_cents, a.suggested_loan_cents, COALESCE(a.decided_at, a.created_at) AS decided_at, i.category_slug, i.description
       FROM approvals a JOIN items i ON i.id = a.item_id WHERE a.status = 'approved' AND a.approved_loan_cents > 0`,
    ).all() as { id: string; item_id: string; approved_loan_cents: number; suggested_loan_cents: number | null; decided_at: string; category_slug: string; description: string }[];
    for (const row of approvals) {
      if (byItem.has(row.item_id)) continue;
      if (row.suggested_loan_cents !== null && row.suggested_loan_cents === row.approved_loan_cents) { acceptedAsSuggested += 1; continue; }
      byItem.set(row.item_id, { id: `approval:${row.id}`, source: 'loan', categorySlug: row.category_slug, description: row.description, details: '', realCents: implied(row.approved_loan_cents), happenedOn: row.decided_at.slice(0, 10), itemId: row.item_id, url: null });
    }

    // Loans with no approval behind them: the Ledger import, his own decisions.
    const loans = this.#store.db.prepare(
      `SELECT l.id, l.item_id, l.principal_cents, l.start_date, i.category_slug, i.description
       FROM loans l JOIN items i ON i.id = l.item_id WHERE l.approval_id IS NULL AND l.principal_cents > 0`,
    ).all() as { id: string; item_id: string; principal_cents: number; start_date: string; category_slug: string; description: string }[];
    for (const row of loans) {
      if (byItem.has(row.item_id)) continue;
      byItem.set(row.item_id, { id: `loan:${row.id}`, source: 'loan', categorySlug: row.category_slug, description: row.description, details: '', realCents: implied(row.principal_cents), happenedOn: row.start_date.slice(0, 10), itemId: row.item_id, url: null });
    }

    const entered = this.#store.db.prepare(
      'SELECT id, category_slug, description, details, real_cents, kind, happened_on, source FROM benchmark_cases WHERE withdrawn_at IS NULL',
    ).all() as { id: string; category_slug: string; description: string; details: string; real_cents: number; kind: 'past-sale' | 'sold-listing'; happened_on: string; source: string }[];
    const cases = [...byItem.values()].filter((entry) => entry.description.trim() && this.#rules.category(entry.categorySlug));
    for (const row of entered) {
      cases.push({ id: `case:${row.id}`, source: row.kind, categorySlug: row.category_slug, description: row.description, details: row.details, realCents: row.real_cents, happenedOn: row.happened_on, itemId: null, url: /^https?:\/\//.test(row.source) ? row.source : null });
    }
    return { cases, acceptedAsSuggested };
  }

  /** Value one real case blind, as the engine would have for a visitor. */
  assess(entry: BenchmarkCase, now = this.#now()): CaseResult {
    const product = identify(entry.categorySlug, entry.description);
    const base: CaseResult = {
      id: entry.id, source: entry.source, categorySlug: entry.categorySlug, description: entry.description, productKey: product.key,
      realCents: entry.realCents, happenedOn: entry.happenedOn, outcome: 'no-evidence', fmvCents: null, errorPct: null, confidence: null, gateFailures: [], pricesUsed: 0,
    };
    const window = freshnessDays(entry.categorySlug) * EXPIRY_MULTIPLE;
    if (Date.parse(entry.happenedOn) < now.getTime() - window * DAY_MS) return { ...base, outcome: 'too-old' };

    const hidden = (row: EvidenceRow) => (entry.itemId !== null && row.item_id === entry.itemId) || (entry.url !== null && row.url !== null && samePage(row.url, entry.url));
    const rows = new Evidence(this.#store, () => now).usable(product.key, entry.categorySlug).filter((row) => !hidden(row));
    const item = readAttributes(`${entry.description} ${entry.details}`);
    const appraisal = appraise({
      categorySlug: entry.categorySlug, identityMatch: product.match, rows, item, description: entry.description, rules: this.#rules, now,
      missingDetails: missingDetails(product, item),
    });
    if (!appraisal) return base;
    const errorPct = round1((appraisal.marketValueCents - entry.realCents) / entry.realCents * 100);
    return {
      ...base,
      outcome: appraisal.gateFailures.length === 0 ? 'covered' : 'gated',
      fmvCents: appraisal.marketValueCents, errorPct, confidence: appraisal.confidence,
      gateFailures: appraisal.gateFailures, pricesUsed: appraisal.used.length,
    };
  }

  /** Run every case, score every category, and keep the result. */
  run(actor: string): BenchmarkRun {
    const now = this.#now();
    const { cases, acceptedAsSuggested } = this.cases();
    for (const entry of cases) this.#ensureProduct(entry.categorySlug, entry.description);
    const results = cases.map((entry) => this.assess(entry, now));
    const categories = this.#rules.categories.map((category) => score(category.slug, category.label, results.filter((row) => row.categorySlug === category.slug)));
    const run: BenchmarkRun = { id: randomUUID(), at: now.toISOString(), actor, categories, cases: results, acceptedAsSuggested };
    this.#store.db.prepare('INSERT INTO benchmark_runs (id, at, actor, results) VALUES (?,?,?,?)').run(run.id, run.at, actor, JSON.stringify(run));
    this.#store.audit({
      actor, action: 'benchmark.run', entity: 'benchmark_run', entityId: run.id,
      details: Object.fromEntries(categories.map((row) => [row.categorySlug, `${row.verdict} (${row.covered}/${row.eligible})`])),
    });
    return run;
  }

  latest(): BenchmarkRun | null {
    const row = this.#store.db.prepare('SELECT results FROM benchmark_runs ORDER BY at DESC, rowid DESC LIMIT 1').get() as { results: string } | undefined;
    return row ? JSON.parse(row.results) as BenchmarkRun : null;
  }

  /** Did this category pass in the latest run? The condition for clearing it. */
  passed(categorySlug: string): boolean {
    return this.latest()?.categories.find((row) => row.categorySlug === categorySlug)?.verdict === 'pass';
  }

  /** The products the benchmark needs prices for, for the overnight refresh to fill. */
  productsNeedingPrices(): string[] {
    const latest = this.latest();
    if (!latest) return [];
    return [...new Set(latest.cases.filter((row) => row.outcome === 'no-evidence' || row.outcome === 'gated').map((row) => row.productKey))];
  }

  /** So the overnight refresh can find a benchmark item it has never been asked about. */
  #ensureProduct(categorySlug: string, description: string): void {
    const product = identify(categorySlug, description);
    this.#store.db.prepare(
      'INSERT INTO products (key, category_slug, label, identity, created_at, checks) VALUES (?,?,?,?,?,0) ON CONFLICT(key) DO NOTHING',
    ).run(product.key, product.categorySlug, product.label, JSON.stringify(product.fields), this.#now().toISOString());
  }
}

/** One category's result against its thresholds. */
export function score(categorySlug: string, label: string, results: CaseResult[]): CategoryResult {
  const thresholds = {
    maxMedianErrorPct: BENCHMARK.maxMedianErrorPct[categorySlug] ?? 15,
    maxOvervaluationRatePct: BENCHMARK.maxOvervaluationRatePct,
    minCoveragePct: BENCHMARK.minCoveragePct,
  };
  const sampleNeeded = BENCHMARK.sample[categorySlug] ?? 10;
  const eligible = results.filter((row) => row.outcome !== 'too-old');
  const covered = eligible.filter((row) => row.outcome === 'covered');
  const errors = covered.map((row) => row.errorPct!);
  const absolute = errors.map(Math.abs).sort((a, b) => a - b);
  const medianErrorPct = absolute.length ? round1(median(absolute)) : null;
  const withinPct = errors.length ? round1(errors.filter((error) => Math.abs(error) <= BENCHMARK.withinPct).length / errors.length * 100) : null;
  const overvaluationRatePct = errors.length ? round1(errors.filter((error) => error > BENCHMARK.overvaluedAbovePct).length / errors.length * 100) : null;
  const coveragePct = eligible.length ? round1(covered.length / eligible.length * 100) : 0;

  const reasons: string[] = [];
  let verdict: CategoryResult['verdict'];
  if (eligible.length < sampleNeeded) {
    verdict = 'insufficient';
    reasons.push(`${eligible.length} of the ${sampleNeeded} real prices needed`);
  } else {
    if (coveragePct < thresholds.minCoveragePct) reasons.push(`coverage ${coveragePct}% is under ${thresholds.minCoveragePct}%`);
    if (medianErrorPct === null) reasons.push('no figure got through the gate to measure');
    else if (medianErrorPct > thresholds.maxMedianErrorPct) reasons.push(`median error ${medianErrorPct}% is over ${thresholds.maxMedianErrorPct}%`);
    if (overvaluationRatePct !== null && overvaluationRatePct > thresholds.maxOvervaluationRatePct) {
      reasons.push(`${overvaluationRatePct}% overvalued by more than ${BENCHMARK.overvaluedAbovePct}% (at most ${thresholds.maxOvervaluationRatePct}%)`);
    }
    verdict = reasons.length ? 'fail' : 'pass';
  }
  return {
    categorySlug, label, sampleNeeded, eligible: eligible.length, covered: covered.length,
    tooOld: results.length - eligible.length, noEvidence: eligible.filter((row) => row.outcome === 'no-evidence').length,
    medianErrorPct, withinPct, overvaluationRatePct, coveragePct, verdict, reasons, thresholds,
  };
}

function median(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function samePage(a: string, b: string): boolean {
  const norm = (url: string) => url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  return norm(a) === norm(b);
}
