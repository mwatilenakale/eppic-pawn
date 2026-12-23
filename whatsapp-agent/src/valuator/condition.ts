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
  A: 'as new: no marks',
  B: 'light wear: small marks only',
  C: 'visible wear: scratches, scuffs or dents',
  D: 'damaged but working: cracks or faults',
};

/** An item's condition and accessories in one line, for Lukas's messages. */
export function describeAttributes(attributes: Partial<ItemAttributes>): string {
  const parts: string[] = [];
  if (attributes.grade) parts.push(`condition ${attributes.grade} (${GRADE_LABELS[attributes.grade]})`);
  if (attributes.batteryPct !== undefined) parts.push(`battery ${attributes.batteryPct}%`);
  if (attributes.mileageKm !== undefined) parts.push(`${attributes.mileageKm.toLocaleString('en-US')} km`);
  if (attributes.missingBox !== undefined) parts.push(attributes.missingBox ? 'no box' : 'box: yes');
  if (attributes.missingCharger !== undefined) parts.push(attributes.missingCharger ? 'no charger' : 'charger: yes');
  return parts.join(' · ');
}

/** Reads what a customer or a listing says about condition. */
export function readAttributes(text: string): ItemAttributes {
  // An iPhone types "don’t" with a curly apostrophe.
  const lower = ` ${text.toLowerCase().replace(/’/g, "'")} `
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
  if (/\b(no|without|missing|lost|don'?t have|do not have)\s+(the\s+|a\s+|my\s+)?(original\s+)?charger\b/.test(lower)) attributes.missingCharger = true;
  else if (/\bcharger included\b/.test(lower)) attributes.missingCharger = false;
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
  if (!item.gradeStated) out.push({ factor: 1, reason: 'condition not stated, so grade B is assumed until inspected' });

  if (categorySlug === 'phones' || categorySlug === 'laptops') {
    if (item.batteryPct !== undefined && item.batteryPct < CONDITION.batteryThresholdPct) {
      out.push({ factor: 1 - CONDITION.lowBatteryPct / 100, reason: `battery ${item.batteryPct}% (under ${CONDITION.batteryThresholdPct}%)` });
    }
    // Box and charger, from the playbook (section 3, "Box and charger";
    // Lukas, 11 December 2026). A rule of 0% adds no line at all.
    // A laptop's charger is an amount, not a percentage: `chargerCost` below.
    const charger = accessories.missingChargerPhonesPct;
    if (item.missingCharger && categorySlug === 'phones' && charger > 0) out.push({ factor: 1 - charger / 100, reason: 'no charger' });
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

/**
 * What a missing laptop charger takes off the market value: the price of a
 * replacement for that kind of laptop (playbook section 3, "Box and
 * charger"), after the adjustments above. Zero for anything else.
 */
export function chargerCost(categorySlug: string, description: string, item: Partial<ItemAttributes>, accessories: Playbook['accessories']): { cents: number; label: string } {
  if (categorySlug !== 'laptops' || !item.missingCharger) return { cents: 0, label: '' };
  const words = description.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // "Mac Book" and "MacbookPro" are how people type it: two words side by side
  // count as one, and so does a word run on into the model's name or number.
  const joined = words.slice(1).map((word, index) => words[index]! + word);
  const says = (wanted: string) => joined.includes(wanted) || words.some((word) =>
    word === wanted || (word.startsWith(wanted) && (wanted.length >= 5 || /^\d/.test(word.slice(wanted.length)))));
  const kind = accessories.laptopChargers.find((entry) => entry.words.some(says)) ?? accessories.laptopChargers.at(-1)!;
  return { cents: kind.cents, label: kind.label };
}

/**
 * The measurements in a customer's answers — battery health and mileage — as
 * plain words the condition reader understands, and a "no" to the box or the
 * charger, which changes the figure (playbook section 3). Only those: a
 * question like "is the screen cracked?" answered "no" must not read as damage.
 */
export function measuredDetails(answers: { questionId?: string; question: string; response: string; confirmed?: boolean | null }[]): string {
  const out: string[] = [];
  for (const answer of answers) {
    // The description is read on its own, as a sentence. Its question mentions
    // battery health and mileage, and "iPhone 13" is not a battery at 13%.
    if (answer.questionId === 'item-description' || /^tell me exactly what you have/i.test(answer.question)) continue;
    const response = answer.response.replace(/’/g, "'");
    if (/photo of the box/i.test(answer.question) && /^\s*no\b|\bno (\w+ )?box\b|\bwithout\b|\blost\b|\b(don'?t|do not) have\b/i.test(response)) out.push('no box');
    if (answer.question.startsWith(CHARGER_QUESTION)) {
      if (answer.confirmed === false) out.push('no charger');
      if (answer.confirmed === true) out.push('charger included');
      continue;
    }
    const number = /(\d[\d ,.]*)/.exec(answer.response)?.[1]?.replace(/[ ,]/g, '');
    if (!number) continue;
    if (/battery/i.test(answer.question) && Number(number) <= 100) out.push(`battery ${Number(number)}%`);
    if (/mileage|odometer|kilomet|\bkm\b/i.test(answer.question)) out.push(`${number}${/k\b/i.test(answer.response) ? 'k' : ''} km`);
  }
  return out.join('; ');
}

/** The website's words for it, used on WhatsApp too (playbook section 3, "Box and charger"). */
export const CHARGER_QUESTION = 'Do you have the charger?';

/**
 * A market value less that cost. An old laptop can be worth less than its
 * charger: it stops at N$1 rather than nothing, because the loan formula
 * needs a positive value, and the playbook's minimum loan then declines it.
 */
export function lessCharger(marketCents: number, costCents: number): number {
  return costCents === 0 ? marketCents : Math.max(100, marketCents - costCents);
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
