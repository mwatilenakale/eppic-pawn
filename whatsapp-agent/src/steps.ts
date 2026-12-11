/**
 * The customer's journey in their own words, one list for both channels
 * (process review blueprint Q3; T3). The website's step bar shows them; the
 * WhatsApp agent says "Step 3 of 5: our team checks." with the same words.
 *
 * Step 3 makes the owner's approval visible as a step, which it is. Step 4 is
 * the final checks, at the office or by collection within Windhoek (Lukas,
 * 11 December 2026) — not "bring it in". Step 5 covers inspection, signing
 * and payout.
 */
export const STEPS = ['Your item', 'Its value', 'Our team checks', 'Final checks', 'Cash'] as const;

/** "Step 3 of 5: our team checks." */
export function stepLine(step: 1 | 2 | 3 | 4 | 5): string {
  const words = STEPS[step - 1]!;
  return `Step ${step} of ${STEPS.length}: ${words.charAt(0).toLowerCase()}${words.slice(1)}.`;
}
