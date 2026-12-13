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
import { adjustmentsFor, chargerCost, lessCharger, type ItemAttributes } from './condition.ts';
import type { Figures } from './adjust.ts';
import type { RememberedPrice } from './memory.ts';

/**
 * Whether a verified figure says what condition it was for, well enough to be
 * worked out for somebody else's item without Lukas looking. Where it does
 * not, a damaged item would be shown the price of a good one, so the website
 * asks him instead.
 */
export function conditionRecorded(remembered: RememberedPrice, categorySlug: string): boolean {
  if (remembered.attributes === null) return false;
  const recorded = JSON.parse(remembered.attributes) as Partial<ItemAttributes>;
  return remembered.marketValueCents !== null && recorded.gradeStated === true && (categorySlug !== 'cars' || recorded.mileageKm !== undefined);
}

/**
 * Whether the new item says enough about itself for a verified figure to be
 * shown to the public: its condition, and whatever else moves the figure for
 * that kind of item. Silence is not a good condition.
 */
export function conditionGiven(categorySlug: string, item: Partial<ItemAttributes>): boolean {
  if (!item.gradeStated) return false;
  if (categorySlug === 'laptops') return item.missingCharger !== undefined;
  if (categorySlug === 'phones') return item.missingBox !== undefined;
  return categorySlug !== 'cars' || item.mileageKm !== undefined;
}

/**
 * What the verified item had and this one does not mention: its measurement,
 * its box and charger, and — where this one gives no grade at all — its grade.
 * Kept as it was: assuming the best instead would raise (or lower) the figure
 * on nothing more than silence (playbook section 3: storage, battery health,
 * damage and box availability are preserved when matching a previous item).
 * A value this item does state always wins.
 */
function keepUnstated(before: Partial<ItemAttributes>, given: Partial<ItemAttributes>): Partial<ItemAttributes> {
  // Only an explicit "not stated" inherits the grade: the condition reader
  // always sets the flag, and a caller that hands over a grade without the
  // flag meant that grade.
  const gradeUnstated = given.gradeStated === false && before.grade !== undefined;
  return {
    ...given,
    batteryPct: given.batteryPct ?? before.batteryPct,
    mileageKm: given.mileageKm ?? before.mileageKm,
    year: given.year ?? before.year,
    missingBox: given.missingBox ?? before.missingBox,
    missingCharger: given.missingCharger ?? before.missingCharger,
    ...(gradeUnstated ? { grade: before.grade, gradeStated: before.gradeStated ?? true } : {}),
  };
}

export function figuresFromVerified(
  remembered: RememberedPrice,
  categorySlug: string,
  given: Partial<ItemAttributes>,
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
  const attributes = keepUnstated(before, given);
  if (sameCondition(before, attributes)) return exact;

  const factor = (item: Partial<ItemAttributes>) => adjustmentsFor(categorySlug, { grade: 'B', gradeStated: true, ...item }, now, rules.playbook.accessories)
    .reduce((product, adjustment) => product * adjustment.factor, 1);
  // Condition is a percentage, so every figure moves by it and a loan or offer
  // he set by hand keeps its place against the market value. A missing laptop
  // charger is an amount: it is put back before the condition adjustments are
  // undone and taken off after the new ones, and the loan and offer move by
  // what that amount is worth through the playbook formula. Never by its share
  // of the market value, which on a cheap laptop would multiply the loan.
  const charger = (item: Partial<ItemAttributes>) => chargerCost(categorySlug, remembered.description, item, rules.playbook.accessories).cents;
  const market = exact.marketValueCents!;
  // Stopped at the N$1 floor, what the laptop was really worth is not known.
  const least = lessCharger(0, 1);
  if (charger(before) > 0 && market <= least) return null;
  const { discountFactor, divisor, buyNowMarkupPct } = rules.playbook.loanSizing;
  const ratio = factor(attributes) / factor(before);
  const amount = charger(before) * ratio - charger(attributes);
  const loanAmount = amount * discountFactor / divisor;
  const move = (cents: number, by: number) => Math.max(least, round(cents * ratio + by));
  const figures: Figures = {
    marketValueCents: move(market, amount),
    assessedValueCents: exact.assessedValueCents === null ? null : move(exact.assessedValueCents, amount * discountFactor),
    loanCents: move(exact.loanCents, loanAmount),
    buyNowCents: move(exact.buyNowCents, loanAmount * (1 + buyNowMarkupPct / 100)),
  };
  // We never lend or pay more than the thing is worth: he looks at it again.
  return Math.max(figures.loanCents, figures.buyNowCents) > figures.marketValueCents! ? null : figures;
}

/** The fields that change a figure, compared as the customer gave them. */
export function sameCondition(a: Partial<ItemAttributes>, b: Partial<ItemAttributes>): boolean {
  const key = (item: Partial<ItemAttributes>) => JSON.stringify([
    item.grade ?? 'B', item.batteryPct ?? null, Boolean(item.missingBox), Boolean(item.missingCharger), item.mileageKm ?? null, item.year ?? null,
  ]);
  return key(a) === key(b);
}
