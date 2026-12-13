/**
 * The valuation calculator (valuation roadmap phase 2; standards approved by
 * Lukas on 10 December 2026, sections 4–6).
 *
 * Deterministic: the same evidence and the same item give the same figures,
 * and every figure has a line of workings. No model is involved anywhere in
 * this file. The playbook's loan formula (section 3) is applied unchanged to
 * the market value worked out here.
 *
 * 1. Each price is brought back to the baseline: grade B, average mileage,
 *    sold rather than asked (×0.88 for an asking price), Namibian rather than
 *    South African (×1.05 for an SA car).
 * 2. Outliers beyond 2.5 median absolute deviations are set aside.
 * 3. Fair market value is the weighted median; the range is the weighted
 *    25th to 75th percentile. Weights are the source tier (own sale 1.0, your
 *    figure 0.9, Namibian 0.7, Facebook 0.6, South African 0.5), halved for a
 *    price past its freshness window.
 * 4. The item's own condition, battery, accessories and mileage adjust it.
 * 5. Confidence is scored from the evidence, not reported by a model.
 */

import type { Rules } from '../playbook/index.ts';
import { formatAmount, percentOf, round } from '../money.ts';
import type { EvidenceRow } from './evidence.ts';
import type { IdentityMatch } from './identity.ts';
import { adjustmentsFor, chargerCost, gradeFactor, lessCharger, mileageFactor, readAttributes, type ItemAttributes } from './condition.ts';
import {
  ASKING_TO_SOLD,
  GATE,
  MAX_EVIDENCE_PER_FIGURE,
  OUTLIER_MADS,
  RESALE_FACTOR,
  STALE_WEIGHT,
  TIER_WEIGHT,
  freshnessDays,
  quickSaleFactor,
  regionalFactor,
} from './standards.ts';

export interface Comparable {
  row: EvidenceRow;
  /** At the baseline (grade B, average mileage, sold, Namibian), in cents. */
  baselineCents: number;
  weight: number;
  fresh: boolean;
  setAside: string;
}

export interface Appraisal {
  categorySlug: string;
  identityMatch: IdentityMatch;
  comparables: Comparable[];
  used: Comparable[];
  /** For this item, after its adjustments. */
  marketValueCents: number;
  marketLowCents: number;
  marketHighCents: number;
  resaleCents: number;
  quickSaleCents: number;
  /** The playbook formula on the low end — the conservative figure the owner sees. */
  suggestedLoanCents: number;
  /** Indicative loan range: the formula on the low end and on the point value. */
  loanLowCents: number;
  loanHighCents: number;
  buyNowLowCents: number;
  buyNowHighCents: number;
  confidence: number;
  confidenceParts: { comparables: number; agreement: number; sources: number; identity: number };
  /** Why a range may not be shown, if it may not. */
  gateFailures: string[];
  workings: string[];
}

export interface AppraiseInput {
  categorySlug: string;
  identityMatch: IdentityMatch;
  rows: EvidenceRow[];
  item: ItemAttributes;
  /** The customer's description: says which kind of charger a laptop needs. */
  description?: string;
  rules: Rules;
  now: Date;
  /** The preliminary details still missing for this category (section 4). */
  missingDetails?: string[];
}

export function appraise(input: AppraiseInput): Appraisal | null {
  const { categorySlug, rows, item, rules, now } = input;
  const freshAfter = new Date(now.getTime() - freshnessDays(categorySlug) * 86_400_000).toISOString().slice(0, 10);

  const comparables = rows.map((row): Comparable => {
    const fresh = row.seen_on >= freshAfter;
    const base = baseline(row, now);
    return {
      row,
      baselineCents: base,
      weight: tierWeight(row) * (fresh ? 1 : STALE_WEIGHT),
      fresh,
      setAside: row.kind === 'new-retail' ? 'new retail price, not a second-hand one' : '',
    };
  });
  setAsideOutliers(comparables);
  const used = comparables.filter((entry) => !entry.setAside);
  if (used.length === 0) return null;

  const point = weightedPercentile(used, 0.5);
  const low = used.length >= 3 ? weightedPercentile(used, 0.25) : Math.min(...used.map((entry) => entry.baselineCents));
  const high = used.length >= 3 ? weightedPercentile(used, 0.75) : Math.max(...used.map((entry) => entry.baselineCents));

  const adjustments = adjustmentsFor(categorySlug, item, now, rules.playbook.accessories);
  const factor = adjustments.reduce((product, adjustment) => product * adjustment.factor, 1);
  const charger = chargerCost(categorySlug, input.description ?? '', item, rules.playbook.accessories);
  const marketValueCents = round(lessCharger(point * factor, charger.cents));
  const marketLowCents = round(lessCharger(low * factor, charger.cents));
  const marketHighCents = round(lessCharger(Math.max(high, point) * factor, charger.cents));

  const { discountFactor, divisor, buyNowMarkupPct, formula } = rules.playbook.loanSizing;
  const loanOn = (market: number) => round(round(market * discountFactor) / divisor);
  const loanLowCents = loanOn(marketLowCents);
  const loanHighCents = loanOn(marketValueCents);
  const buyNow = (loan: number) => loan + percentOf(loan, buyNowMarkupPct);

  const fresh = used.filter((entry) => entry.fresh);
  const confidenceParts = scoreConfidence(fresh, used, input.identityMatch);
  const confidence = confidenceParts.comparables + confidenceParts.agreement + confidenceParts.sources + confidenceParts.identity;

  const gateFailures: string[] = [];
  if (confidence < GATE.minConfidence) gateFailures.push(`confidence ${confidence} is under ${GATE.minConfidence}`);
  if (fresh.length < GATE.minComparables) gateFailures.push(`${fresh.length} recent comparable price${fresh.length === 1 ? '' : 's'}; ${GATE.minComparables} are needed`);
  if (!fresh.some((entry) => entry.row.tier <= 2)) gateFailures.push('no recent Namibian price or sale of our own');
  for (const missing of input.missingDetails ?? []) gateFailures.push(`missing: ${missing}`);

  const workings = [
    `${used.length} price${used.length === 1 ? '' : 's'} used (${fresh.length} recent)${comparables.length > used.length ? `, ${comparables.length - used.length} set aside` : ''}; asking prices ×${ASKING_TO_SOLD}, brought to grade B${categorySlug === 'cars' ? ' and average mileage' : ''}`,
    `weighted median ${formatAmount(round(point))}, range ${formatAmount(round(low))}–${formatAmount(round(Math.max(high, point)))}`,
    ...adjustments.map((adjustment) => `${adjustment.factor === 1 ? '' : `×${adjustment.factor} `}${adjustment.reason}`),
    ...(charger.cents ? [`less ${formatAmount(charger.cents)} for a replacement charger (${charger.label})`] : []),
    `fair market value ${formatAmount(marketValueCents)} (${formatAmount(marketLowCents)}–${formatAmount(marketHighCents)})`,
    `${formula} on the low end: ${formatAmount(marketLowCents)} × ${discountFactor} / ${divisor} = ${formatAmount(loanLowCents)}`,
    `confidence ${confidence}/100 (prices ${confidenceParts.comparables}, agreement ${confidenceParts.agreement}, sources ${confidenceParts.sources}, identity ${confidenceParts.identity})`,
  ];

  return {
    categorySlug,
    identityMatch: input.identityMatch,
    comparables,
    used,
    marketValueCents,
    marketLowCents,
    marketHighCents,
    resaleCents: round(marketValueCents * RESALE_FACTOR),
    quickSaleCents: round(marketValueCents * quickSaleFactor(categorySlug)),
    suggestedLoanCents: loanLowCents,
    loanLowCents,
    loanHighCents,
    buyNowLowCents: buyNow(loanLowCents),
    buyNowHighCents: buyNow(loanHighCents),
    confidence,
    confidenceParts,
    gateFailures,
    workings,
  };
}

/** A price as if it were a sold, grade-B, average-mileage, Namibian one. */
function baseline(row: EvidenceRow, now: Date): number {
  let value = row.price_cents;
  if (row.kind === 'asking') value *= ASKING_TO_SOLD;
  value *= regionalFactor(row.country, row.category_slug);
  if (row.kind !== 'new-retail') {
    const listed = readAttributes(`${row.condition} ${row.title}`);
    value /= gradeFactor(listed.gradeStated ? listed.grade : 'B');
    if (row.category_slug === 'cars' && row.mileage_km && row.model_year) value /= mileageFactor(row.mileage_km, row.model_year, now);
  }
  return round(value);
}

function tierWeight(row: EvidenceRow): number {
  if (row.kind === 'our-sale') return TIER_WEIGHT.ownSale;
  if (row.kind === 'owner-decision') return TIER_WEIGHT.ownerDecision;
  if (row.country === 'ZA') return TIER_WEIGHT.southAfrica;
  return /facebook/i.test(`${row.source_name} ${row.note} ${row.url ?? ''}`) ? TIER_WEIGHT.facebook : TIER_WEIGHT.namibia;
}

function setAsideOutliers(comparables: Comparable[]): void {
  const candidates = comparables.filter((entry) => !entry.setAside);
  if (candidates.length < 4) return;
  const median = plainMedian(candidates.map((entry) => entry.baselineCents));
  const mad = plainMedian(candidates.map((entry) => Math.abs(entry.baselineCents - median)));
  if (mad === 0) return;
  for (const entry of candidates) {
    if (Math.abs(entry.baselineCents - median) > OUTLIER_MADS * mad) entry.setAside = `far from the other prices (median ${formatAmount(median)})`;
  }
}

/** Section 6: prices, agreement, source quality and identity, out of 100. */
function scoreConfidence(fresh: Comparable[], used: Comparable[], match: IdentityMatch) {
  const n = fresh.length;
  const comparables = n === 0 ? 0 : n <= 2 ? 15 : n <= 5 ? 25 : 35;
  const values = (fresh.length >= 2 ? fresh : used).map((entry) => entry.baselineCents);
  let agreement = 0;
  if (values.length >= 2) {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
    const cv = sd / mean;
    agreement = Math.round(25 * Math.max(0, Math.min(1, (0.4 - cv) / 0.25)));
  }
  const sources = fresh.length === 0 ? 0 : Math.round(20 * fresh.filter((entry) => entry.row.tier <= 2).length / fresh.length);
  const identity = match === 'exact' ? 20 : match === 'model' ? 10 : 0;
  return { comparables, agreement, sources, identity };
}

function weightedPercentile(entries: Comparable[], p: number): number {
  const sorted = [...entries].sort((a, b) => a.baselineCents - b.baselineCents);
  const total = sorted.reduce((sum, entry) => sum + entry.weight, 0);
  let running = 0;
  for (const entry of sorted) {
    running += entry.weight;
    if (running >= total * p) return entry.baselineCents;
  }
  return sorted.at(-1)!.baselineCents;
}

function plainMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** The used prices, best first, labelled for the owner's message. */
export function evidenceLines(appraisal: Appraisal): { amountCents: number; source: string }[] {
  return [...appraisal.used]
    .sort((a, b) => a.row.tier - b.row.tier || b.row.seen_on.localeCompare(a.row.seen_on))
    .slice(0, MAX_EVIDENCE_PER_FIGURE)
    .map(({ row, baselineCents, fresh }) => {
      const shown = `${row.currency === 'ZAR' ? 'R' : 'N$'}${(row.price_cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
      const what = row.kind === 'our-sale' ? 'we sold for' : row.kind === 'owner-decision' ? 'you valued at' : 'asking';
      return {
        amountCents: baselineCents,
        source: `${what} ${shown} at ${row.source_name}${row.country === 'ZA' ? ' (SA)' : ''}, ${row.seen_on}${fresh ? '' : ' (older, half weight)'}${row.mileage_km ? `, ${row.mileage_km.toLocaleString('en-US')} km` : ''}${row.url ? ` ${row.url}` : ''}`,
      };
    });
}
