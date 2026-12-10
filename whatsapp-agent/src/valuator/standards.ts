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
