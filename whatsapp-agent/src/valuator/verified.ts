/**
 * An owner-verified figure, reused for the next customer with the same item
 * (playbook section 3, "Owner-verified valuations"; Lukas, 11 December 2026).
 *
 * The verified figure was for one item in one condition. The next customer's
 * may be better or worse, so the market value is taken back to the baseline
 * by the adjustments it was verified with, and brought forward by the new
 * item's own — the same adjustments the engine uses, from the same playbook
 * figures. The pawn loan and purchase offer move by the same proportion, so
 * a figure he set by hand is kept in proportion rather than replaced.
 *
 * Where the condition and accessories are the same, Lukas's exact figures are
 * used, including a loan or offer he set by hand.
 */

import { percentOf, round } from '../money.ts';
import type { Rules } from '../playbook/index.ts';
import { adjustmentsFor, type ItemAttributes } from './condition.ts';
import type { Figures } from './adjust.ts';
import type { RememberedPrice } from './memory.ts';

export function figuresFromVerified(
  remembered: RememberedPrice,
  categorySlug: string,
  attributes: Partial<ItemAttributes>,
  rules: Rules,
  now: Date,
): Figures | null {
  const exact: Figures | null = remembered.marketValueCents === null ? null : {
    marketValueCents: remembered.marketValueCents,
    assessedValueCents: remembered.assessedValueCents,
    loanCents: remembered.loanCents,
    buyNowCents: remembered.buyNowCents ?? remembered.loanCents + percentOf(remembered.loanCents, rules.playbook.loanSizing.buyNowMarkupPct),
  };
  if (!exact) return null;
  if (remembered.attributes === null) return exact;

  const before = JSON.parse(remembered.attributes) as Partial<ItemAttributes>;
  if (sameCondition(before, attributes)) return exact;

  const factor = (item: Partial<ItemAttributes>) => adjustmentsFor(categorySlug, { grade: 'B', gradeStated: true, ...item }, now, rules.playbook.accessories)
    .reduce((product, adjustment) => product * adjustment.factor, 1);
  // Every figure moves by the same playbook adjustment, so a loan or offer he
  // set by hand keeps its place against the market value instead of being
  // recalculated away.
  const ratio = factor(attributes) / factor(before);
  const scale = (cents: number | null) => (cents === null ? null : round(cents * ratio));
  return {
    marketValueCents: scale(exact.marketValueCents),
    assessedValueCents: scale(exact.assessedValueCents),
    loanCents: round(exact.loanCents * ratio),
    buyNowCents: round(exact.buyNowCents * ratio),
  };
}

/** The fields that change a figure, compared as the customer gave them. */
export function sameCondition(a: Partial<ItemAttributes>, b: Partial<ItemAttributes>): boolean {
  const key = (item: Partial<ItemAttributes>) => JSON.stringify([
    item.grade ?? 'B', item.batteryPct ?? null, Boolean(item.missingBox), Boolean(item.missingCharger), item.mileageKm ?? null, item.year ?? null,
  ]);
  return key(a) === key(b);
}
