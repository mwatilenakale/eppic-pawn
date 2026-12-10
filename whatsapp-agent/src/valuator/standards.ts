/**
 * The valuation standards Lukas approved on 10 December 2026
 * (docs/proposals/2026-12-10-valuation-engine-roadmap.md, sections 4–6,
 * "Approve all, start phase 1").
 *
 * They live here, in one place, rather than in the playbook, because agents
 * may not edit the playbook (AGENTS.md rule 0). The proposal suggests a
 * playbook section for them; when Lukas adds one, this module should read it
 * and these values become the fallback. The loan formula itself is untouched:
 * it is still read from playbook section 3, and these only decide which
 * market evidence goes into it.
 */

export const STANDARDS_APPROVED = 'Lukas, 10 December 2026 (valuation roadmap, approved in full)';

/** Asking prices are not selling prices: a 12% haircut until our own sales measure it (section 5). */
export const ASKING_TO_SOLD = 0.88;

/** South African prices in N$ terms (the rand is pegged 1:1); cars carry import costs (section 5). */
export function regionalFactor(country: 'NA' | 'ZA', categorySlug: string): number {
  if (country === 'NA') return 1;
  return categorySlug === 'cars' ? 1.05 : 1;
}

/** How long a price stays current (section 5). Older evidence is kept, not used, in phase 1. */
export function freshnessDays(categorySlug: string): number {
  switch (categorySlug) {
    case 'phones':
    case 'consoles':
      return 60;
    case 'cars':
      return 120;
    default:
      return 90;
  }
}

/** A price further than this many median absolute deviations from the median is set aside (section 5). */
export const OUTLIER_MADS = 2.5;

/** Below this many fresh comparables, research is run again before a figure is given (section 6). */
export const MIN_COMPARABLES = 3;

/** At most this many figures go into one suggestion, so the owner's message stays readable. */
export const MAX_EVIDENCE_PER_FIGURE = 8;

/** Searching again for the same item within this many hours finds the same pages; it is not repeated. */
export const RESEARCH_COOLDOWN_HOURS = 24;

/** Source tiers (section 5). Weights are used by the phase 2 calculator; stored now so history is complete. */
export const TIER = { ownSale: 1, ownerDecision: 1, namibia: 2, facebook: 2, southAfrica: 3, newRetail: 3 } as const;

/** Condition adjustments against grade B (approved section 4). */
export const CONDITION = {
  grade: { A: 1.05, B: 1.0, C: 0.85, D: 0.6 } as const,
  missingAccessoryPct: 3,
  batteryThresholdPct: 85,
  lowBatteryPct: 10,
};

/**
 * Mileage (approved section 4: ±5% per 20,000 km from what is expected for the
 * car's age, capped at ±20%). The expected 20,000 km a year is the one figure
 * the approval did not state; it is the common Southern African assumption
 * and is listed for Lukas to confirm.
 */
export const MILEAGE = { stepKm: 20_000, pctPerStep: 5, capPct: 20, expectedKmPerYear: 20_000 };

/** What each kind of evidence counts for in the weighted median (approved section 5). */
export const TIER_WEIGHT = { ownSale: 1.0, ownerDecision: 0.9, namibia: 0.7, facebook: 0.6, southAfrica: 0.5 } as const;

/** Older than its freshness window, a price counts at half weight; older than twice the window, it has expired. */
export const STALE_WEIGHT = 0.5;
export const EXPIRY_MULTIPLE = 2;

/** Realistic resale and quick-sale, as a share of fair market value (approved section 4, starting values). */
export const RESALE_FACTOR = 0.9;
export function quickSaleFactor(categorySlug: string): number {
  switch (categorySlug) {
    case 'phones':
    case 'consoles':
      return 0.75;
    case 'cars':
      return 0.8;
    default:
      return 0.7;
  }
}

/** The confidence gate for showing a range to the public or a customer (approved section 6). */
export const GATE = { minConfidence: 70, minComparables: 3 };

/**
 * How the US$2 a day is shared (Lukas, 10 December 2026: "retain the US$2
 * daily AI budget, with a US$60 monthly ceiling"). Research may use at most
 * half the day, so WhatsApp conversations are never starved by it; research
 * started by anonymous website visitors at most 30% of the day. A visitor
 * may start at most a few searches a day, however many checks they run.
 */
export const RESEARCH_SHARE = 0.5;
export const PUBLIC_RESEARCH_SHARE = 0.3;
export const PUBLIC_LIMITS = { checksPerHour: 20, researchPerDay: 3 };

/**
 * The overnight refresh (phase 3, step 1): keep the prices of products people
 * actually ask about fresh before they go stale, so the next visitor gets an
 * instant answer instead of a 30-second search, or none.
 *
 * - When: the last two hours of the budget day. The day resets at midnight
 *   UTC, 02:00 in Windhoek, so this is 00:00–02:00 Windhoek: the shop is
 *   closed, and whatever is still unspent really is spare.
 * - How much: only money the day did not use, less a reserve for a late
 *   WhatsApp customer, and never more than half the day. The month is kept
 *   on pace too: nothing is spent if the month has already used its share of
 *   the US$60 to date, so a 31st customer is never refused.
 * - Which products: asked about at least twice, with a recognisable identity,
 *   whose third-newest price passes 75% of its category's freshness window
 *   (or that already have fewer than three fresh). Most demand first.
 * - Not twice: the 24-hour cooldown and the database lock apply as for any
 *   search, and a product whose last search found nothing waits a week.
 */
export const REFRESH = {
  windowStartHourUtc: 22,
  maxShareOfDay: 0.5,
  reserveShareOfDay: 0.15,
  /** The most one search has cost in tests (gpt-5-mini, 6 searches); a search is not started without this much left. */
  searchCostMicroUsd: 80_000,
  minChecks: 2,
  refreshAtShareOfWindow: 0.75,
  demandDays: 30,
  emptyRetryDays: 7,
  maxProductsPerNight: 25,
  /** A product the accuracy test needs prices for ranks as if five people had asked. */
  benchmarkDemand: 5,
};

/**
 * The accuracy benchmark — roadmap section 8, approved in full by Lukas on
 * 10 December 2026. A category may show figures to the public only after
 * its latest run passes all three thresholds on at least its sample size.
 *
 * - median error: the median of |engine fair market value − real price| / real price;
 * - overvaluation: the share where the engine was more than 20% above the
 *   real price — the error that loses money;
 * - coverage: the share of real cases where the gate let a figure through.
 *
 * Errors are measured on the cases the gate let through, because those are
 * the figures a visitor would have seen.
 */
export const BENCHMARK = {
  sample: { phones: 20, laptops: 10, tvs: 10, consoles: 10, cars: 10 } as Record<string, number>,
  maxMedianErrorPct: { phones: 12, consoles: 12, laptops: 15, tvs: 15, cars: 15 } as Record<string, number>,
  overvaluedAbovePct: 20,
  maxOvervaluationRatePct: 5,
  minCoveragePct: 50,
  withinPct: 15,
};

/** A research lock older than this is from a request that died; it may be taken over. */
export const RESEARCH_LOCK_MINUTES = 3;
