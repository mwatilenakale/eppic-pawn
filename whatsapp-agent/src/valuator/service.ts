/**
 * One valuation engine for every door: WhatsApp, the website, the staff
 * portal and the public Value Checker (valuation roadmap, mandate item 7).
 *
 * How it stays cheap at volume (Lukas, 10 December 2026: "hundreds or
 * potentially thousands of valuation requests without requiring a paid AI
 * research call for every request", within US$2 a day):
 *
 * - Every request is reduced to a product (identity.ts). A product's evidence
 *   serves every later request for it, so the second, tenth and thousandth
 *   iPhone 13 Pro 256GB cost nothing.
 * - Research runs only when a product has too few recent prices, at most once
 *   per cooldown, under a lock held in the database — two visitors checking
 *   the same phone at the same moment share one search.
 * - Research has its own share of the day's budget, and research started by
 *   anonymous visitors a smaller share inside it, so the WhatsApp
 *   conversation is never starved.
 * - With the budget spent, everything already in the database is still
 *   valued exactly as before. Nothing is estimated to fill a gap.
 */

import type { Rules } from '../playbook/index.ts';
import type { Store } from '../store/index.ts';
import type { Budget } from '../ai/budget.ts';
import type { EstimateInput } from './prompt.ts';
import type { MarketResearcher, ResearchPurpose } from './research.ts';
import { Evidence } from './evidence.ts';
import { identify, KEY_FIELDS, type ProductIdentity } from './identity.ts';
import { readAttributes, type ItemAttributes } from './condition.ts';
import { appraise, type Appraisal } from './calculator.ts';
import {
  MIN_COMPARABLES,
  PUBLIC_RESEARCH_SHARE,
  RESEARCH_COOLDOWN_HOURS,
  RESEARCH_LOCK_MINUTES,
  RESEARCH_SHARE,
  freshnessDays,
} from './standards.ts';

export type Origin = 'whatsapp' | 'website' | 'staff' | 'public';

/** wait: research now and answer with it. background: answer now, research behind. never: database only. */
export type ResearchMode = 'wait' | 'background' | 'never';

/** What happened about research on this request. */
export type ResearchState = 'not-needed' | 'done' | 'running' | 'cooldown' | 'over-budget' | 'unavailable' | 'failed';

export interface ValuationRequest extends EstimateInput {
  origin: Origin;
  research: ResearchMode;
  /** Condition as the customer gave it, when known in structured form (the public form). */
  attributes?: Partial<ItemAttributes>;
  /** Anything else said about the item — answers to the intake questions, for battery and condition. */
  details?: string;
  /** False when re-reading a result page, so a refresh is not counted as demand. */
  count?: boolean;
}

export interface ValuationAnswer {
  product: ProductIdentity;
  item: ItemAttributes;
  appraisal: Appraisal | null;
  research: ResearchState;
  /** True when the category has been cleared for public ranges after its accuracy test. */
  categoryCleared: boolean;
  /** Whether a range may be shown to the public or a customer: cleared category, and the gate passed. */
  rangeAllowed: boolean;
}

export class ValuationService {
  readonly #store: Store;
  readonly #rules: Rules;
  readonly #researcher: MarketResearcher | null;
  readonly #budget: Budget | null;
  readonly #now: () => Date;
  readonly #evidence: Evidence;
  readonly #running = new Map<string, Promise<ResearchState>>();

  constructor(store: Store, rules: Rules, researcher: MarketResearcher | null, budget: Budget | null, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#rules = rules;
    this.#researcher = researcher;
    this.#budget = budget;
    this.#now = now;
    this.#evidence = new Evidence(store, now);
  }

  identify(categorySlug: string, description: string): ProductIdentity {
    return identify(categorySlug, description);
  }

  async value(request: ValuationRequest): Promise<ValuationAnswer> {
    const product = identify(request.categorySlug, request.description);
    if (request.count !== false) this.#register(product);
    else this.#ensure(product);
    const item = { ...readAttributes(`${request.description} ${request.details ?? ''}`), ...definedOnly(request.attributes ?? {}) };

    let research: ResearchState = 'not-needed';
    if (this.#needsResearch(product)) {
      if (request.research === 'never' || !this.#researcher) research = 'unavailable';
      else {
        const started = this.#startResearch(request, product);
        research = request.research === 'wait' ? await started : await Promise.race([started, Promise.resolve<ResearchState>('running')]);
      }
    }

    const appraisal = appraise({
      categorySlug: request.categorySlug,
      identityMatch: product.match,
      rows: this.#evidence.usable(product.key, request.categorySlug),
      item,
      description: request.description,
      rules: this.#rules,
      now: this.#now(),
      missingDetails: missingDetails(product, item),
    });
    const categoryCleared = this.isCleared(request.categorySlug);
    return {
      product, item, appraisal, research, categoryCleared,
      rangeAllowed: Boolean(appraisal && categoryCleared && appraisal.gateFailures.length === 0),
    };
  }

  /** Whether Lukas has cleared this category for public ranges after its accuracy test. */
  isCleared(categorySlug: string): boolean {
    return Boolean(this.#store.db.prepare('SELECT 1 FROM public_range_categories WHERE category_slug = ?').get(categorySlug));
  }

  /**
   * The overnight refresh's way in (nightly-refresh.ts): search for a product whose
   * prices are ageing, though it may still have enough. The cooldown and the
   * lock hold exactly as for a visitor's search; the money is the refresh's
   * own, checked by the caller against what the day left over.
   */
  async refresh(product: ProductIdentity): Promise<ResearchState> {
    if (!this.#researcher) return 'unavailable';
    const last = this.#lastResearched(product.key);
    if (last && this.#now().getTime() - last <= RESEARCH_COOLDOWN_HOURS * 3_600_000) return 'cooldown';
    this.#ensure(product);
    // 'background': if someone else holds the lock this answers 'running' at
    // once instead of waiting on them — their search refreshes it anyway.
    // The refresh still awaits its own search to the end.
    const request: ValuationRequest = { categorySlug: product.categorySlug, variant: null, description: product.label, origin: 'staff', research: 'background', count: false };
    return this.#startResearch(request, product, 'research-refresh');
  }

  /** When this product was last searched, from either record. */
  lastResearched(key: string): Date | null {
    const at = this.#lastResearched(key);
    return at ? new Date(at) : null;
  }

  /** Is research running for this product right now (another request's, perhaps in another process)? */
  researching(productKey: string): boolean {
    const row = this.#store.db.prepare('SELECT research_started_at FROM products WHERE key = ?').get(productKey) as { research_started_at: string | null } | undefined;
    return Boolean(row?.research_started_at && Date.parse(row.research_started_at) > this.#now().getTime() - RESEARCH_LOCK_MINUTES * 60_000);
  }

  #register(product: ProductIdentity): void {
    this.#store.db.prepare(
      `INSERT INTO products (key, category_slug, label, identity, created_at, checks) VALUES (?,?,?,?,?,1)
       ON CONFLICT(key) DO UPDATE SET checks = checks + 1`,
    ).run(product.key, product.categorySlug, product.label, JSON.stringify(product.fields), this.#now().toISOString());
  }

  #ensure(product: ProductIdentity): void {
    this.#store.db.prepare(
      'INSERT INTO products (key, category_slug, label, identity, created_at, checks) VALUES (?,?,?,?,?,0) ON CONFLICT(key) DO NOTHING',
    ).run(product.key, product.categorySlug, product.label, JSON.stringify(product.fields), this.#now().toISOString());
  }

  /** Too few recent prices, and not searched within the cooldown. */
  #needsResearch(product: ProductIdentity): boolean {
    const freshAfter = new Date(this.#now().getTime() - freshnessDays(product.categorySlug) * 86_400_000).toISOString().slice(0, 10);
    const recent = this.#evidence.usable(product.key, product.categorySlug)
      .filter((row) => row.seen_on >= freshAfter && row.kind !== 'new-retail').length;
    if (recent >= MIN_COMPARABLES) return false;
    const last = this.#lastResearched(product.key);
    return !last || this.#now().getTime() - last > RESEARCH_COOLDOWN_HOURS * 3_600_000;
  }

  #lastResearched(key: string): number | null {
    const row = this.#store.db.prepare('SELECT researched_at FROM products WHERE key = ?').get(key) as { researched_at: string | null } | undefined;
    const fromProduct = row?.researched_at ? Date.parse(row.researched_at) : null;
    const fromAudit = this.#evidence.lastResearched(key)?.getTime() ?? null;
    return Math.max(fromProduct ?? 0, fromAudit ?? 0) || null;
  }

  /** One search per product at a time — in this process by promise, across processes by the row lock. */
  #startResearch(request: ValuationRequest, product: ProductIdentity, purpose: ResearchPurpose = request.origin === 'public' ? 'research-public' : 'research'): Promise<ResearchState> {
    const running = this.#running.get(product.key);
    if (running) return running;

    if (purpose !== 'research-refresh' && !this.#withinShare(purpose)) return Promise.resolve('over-budget');

    const now = this.#now();
    const lock = this.#store.db.prepare(
      `UPDATE products SET research_started_at = ? WHERE key = ? AND (research_started_at IS NULL OR research_started_at < ?)`,
    ).run(now.toISOString(), product.key, new Date(now.getTime() - RESEARCH_LOCK_MINUTES * 60_000).toISOString());
    if (lock.changes !== 1) return request.research === 'wait' ? this.#waitForOther(product.key) : Promise.resolve('running');

    const task = (async (): Promise<ResearchState> => {
      try {
        const result = await this.#researcher!.research(request, product, purpose);
        if (!result) return this.#budget && !this.#budget.check(purpose).allowed ? 'over-budget' : 'failed';
        const kept = this.#evidence.add(result.evidence);
        this.#evidence.noteResearched(product.key, result.evidence.length + result.rejected.length, kept);
        for (const { url, reason } of result.rejected) console.warn('[research] set aside', reason, url.slice(0, 120));
        this.#store.db.prepare('UPDATE products SET researched_at = ?, research_count = research_count + 1 WHERE key = ?')
          .run(this.#now().toISOString(), product.key);
        return 'done';
      } catch (error) {
        console.error('[research]', error);
        return 'failed';
      } finally {
        this.#store.db.prepare('UPDATE products SET research_started_at = NULL WHERE key = ?').run(product.key);
        this.#running.delete(product.key);
      }
    })();
    this.#running.set(product.key, task);
    return task;
  }

  /** Research's share of the day, and the public's share within it. */
  #withinShare(purpose: 'research' | 'research-public'): boolean {
    if (!this.#budget) return true;
    const ceiling = this.#budget.dailyCeilingMicroUsd;
    if (this.#budget.spentTodayOn(['research', 'research-public']) >= ceiling * RESEARCH_SHARE) return false;
    if (purpose === 'research-public' && this.#budget.spentTodayOn(['research-public']) >= ceiling * PUBLIC_RESEARCH_SHARE) return false;
    return true;
  }

  async #waitForOther(key: string): Promise<ResearchState> {
    const deadline = this.#now().getTime() + 150_000;
    while (this.researching(key) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 2_000));
    return this.researching(key) ? 'running' : 'done';
  }
}

/**
 * The preliminary details the approved standards require before a range may
 * be shown (roadmap section 4). The identity fields come from the product
 * key; the rest from what was said about the item.
 */
export function missingDetails(product: ProductIdentity, item: ItemAttributes): string[] {
  const missing: string[] = [];
  if (product.match === 'loose') missing.push('the exact make and model');
  else for (const field of KEY_FIELDS[product.categorySlug] ?? []) if (!product.fields[field]) missing.push(FIELD_NAMES[field] ?? field);
  if (!item.gradeStated) missing.push('the condition');
  if (product.categorySlug === 'phones' && product.fields['brand'] === 'apple' && item.batteryPct === undefined) missing.push('battery health');
  if (product.categorySlug === 'cars' && item.mileageKm === undefined) missing.push('mileage');
  return missing;
}

const FIELD_NAMES: Record<string, string> = {
  brand: 'the brand', model: 'the model', storage: 'storage size', chip: 'the processor', ram: 'memory (RAM)',
  size: 'screen size', panel: 'panel type (LED, QLED, OLED)', edition: 'which edition', make: 'the make', engine: 'the engine', year: 'the year',
};

function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== '')) as Partial<T>;
}
