/**
 * Condition, mileage, battery and accessories: the adjustments Lukas
 * approved (valuation roadmap section 4, 10 December 2026), calculated in
 * code — never by the model.
 *
 * Every market price is first brought back to the baseline (grade B, light
 * wear; average mileage for its age), the way a motor-trade guide states one
 * value for "average condition, average mileage" and adjusts from there. The
 * customer's item is then adjusted from that baseline. Each step is a line in
 * the workings, with its reason.
 */

import { CONDITION, MILEAGE } from './standards.ts';
import type { Playbook } from '../playbook/index.ts';

export type Grade = 'A' | 'B' | 'C' | 'D';

export interface ItemAttributes {
  grade: Grade;
  /** Whether the grade was stated or assumed (B, when nothing was said). */
  gradeStated: boolean;
  batteryPct?: number;
  missingCharger?: boolean;
  missingBox?: boolean;
  mileageKm?: number;
  year?: number;
}

export const GRADE_LABELS: Record<Grade, string> = {
  A: 'as new — no marks',
  B: 'light wear — small marks only',
  C: 'visible wear — scratches, scuffs or dents',
  D: 'damaged but working — cracks or faults',
};

/** Reads what a customer or a listing says about condition. */
export function readAttributes(text: string): ItemAttributes {
  const lower = ` ${text.toLowerCase()} `
    // "no cracks" is the opposite of damage.
    .replace(/\b(no|not|without|zero|never|free of)\s+(any\s+)?(crack\w*|damage\w*|broken|scratch\w*|dents?|scuffs?|marks?|water)/g, ' ');
  const grade: Grade | null =
    /\b(crack\w*|broken|damaged|faulty|not working|dead pixels?|water damage|smashed|shattered|doesn'?t work)\b/.test(lower) ? 'D'
      : /\b(fair|worn|scratch\w*|scuff\w*|dents?|dented|signs of (heavy )?use|rough)\b/.test(lower) ? 'C'
        : /\b(brand new|new in box|sealed|like new|as new|mint|flawless|pristine|excellent)\b/.test(lower) ? 'A'
          : /\b(good|very good|neat|clean|light wear|minor marks|used)\b/.test(lower) ? 'B'
            : null;

  const battery = /battery(?:\s*health)?\s*(?:is|of|at|:)?\s*(\d{2,3})\s*%/.exec(lower)?.[1] ?? /(\d{2,3})\s*%\s*battery/.exec(lower)?.[1];
  const mileage = /(\d{1,3}(?:[ ,.]\d{3})+|\d+(?:\.\d+)?)\s*(k)?\s*(?:km|kms|kilomet)/.exec(lower);
  const year = /\b(19[89]\d|20[0-3]\d)\b/.exec(lower)?.[1];

  const attributes: ItemAttributes = { grade: grade ?? 'B', gradeStated: grade !== null };
  if (battery && Number(battery) <= 100) attributes.batteryPct = Number(battery);
  if (/\b(no|without|missing)\s+(the\s+)?(original\s+)?charger\b/.test(lower)) attributes.missingCharger = true;
  if (/\b(no|without|missing)\s+(the\s+)?(original\s+)?box\b/.test(lower)) attributes.missingBox = true;
  if (mileage) {
    const km = Number(mileage[1]!.replace(/[ ,]/g, '').replace(/\.(?=\d{3}\b)/g, '')) * (mileage[2] ? 1000 : 1);
    if (Number.isFinite(km) && km > 0 && km < 2_000_000) attributes.mileageKm = Math.round(km);
  }
  if (year) attributes.year = Number(year);
  return attributes;
}

export interface Adjustment {
  factor: number;
  reason: string;
}

/**
 * The adjustments for one item, against the grade-B, average-mileage
 * baseline. Battery below 80% means grade C at best, as approved.
 */
export function adjustmentsFor(categorySlug: string, item: ItemAttributes, today: Date, accessories: Playbook['accessories']): Adjustment[] {
  const out: Adjustment[] = [];
  let grade = item.grade;
  if (item.batteryPct !== undefined && item.batteryPct < 80 && (grade === 'A' || grade === 'B')) grade = 'C';
  if (grade !== 'B') out.push({ factor: CONDITION.grade[grade], reason: `grade ${grade} (${GRADE_LABELS[grade]})${grade !== item.grade ? ', battery under 80%' : ''}` });
  if (!item.gradeStated) out.push({ factor: 1, reason: 'condition not stated — assumed grade B until inspected' });

  if (categorySlug === 'phones' || categorySlug === 'laptops') {
    if (item.batteryPct !== undefined && item.batteryPct < CONDITION.batteryThresholdPct) {
      out.push({ factor: 1 - CONDITION.lowBatteryPct / 100, reason: `battery ${item.batteryPct}% (under ${CONDITION.batteryThresholdPct}%)` });
    }
    // Box and charger, from the playbook (section 3, "Box and charger";
    // Lukas, 11 December 2026). A rule of 0% adds no line at all.
    const charger = categorySlug === 'laptops' ? accessories.missingChargerLaptopsPct : accessories.missingChargerPhonesPct;
    if (item.missingCharger && charger > 0) out.push({ factor: 1 - charger / 100, reason: 'no charger' });
    if (item.missingBox && categorySlug === 'phones' && accessories.missingBoxPhonesPct > 0) {
      out.push({ factor: 1 - accessories.missingBoxPhonesPct / 100, reason: 'no box' });
    }
  }

  if (categorySlug === 'cars' && item.mileageKm !== undefined && item.year !== undefined) {
    const factor = mileageFactor(item.mileageKm, item.year, today);
    const expected = expectedMileage(item.year, today);
    if (factor !== 1) {
      out.push({ factor, reason: `${item.mileageKm.toLocaleString('en-US')} km against about ${expected.toLocaleString('en-US')} km expected for a ${item.year}` });
    }
  }
  return out;
}

/** ±5% per 20,000 km from what is normal for the car's age, capped at ±20% (approved section 4). */
export function mileageFactor(km: number, year: number, today: Date): number {
  const difference = km - expectedMileage(year, today);
  const steps = difference / MILEAGE.stepKm;
  const pct = Math.max(-MILEAGE.capPct, Math.min(MILEAGE.capPct, -steps * MILEAGE.pctPerStep));
  return Math.round((1 + pct / 100) * 10_000) / 10_000;
}

export function expectedMileage(year: number, today: Date): number {
  const age = Math.max(0.5, today.getUTCFullYear() - year + 0.5);
  return Math.round(age * MILEAGE.expectedKmPerYear);
}

export function gradeFactor(grade: Grade): number {
  return CONDITION.grade[grade];
}
