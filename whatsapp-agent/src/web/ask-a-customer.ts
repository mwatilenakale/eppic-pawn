/**
 * Turning an internal rule into a question a customer can answer.
 *
 * Found by the owner testing the deployed site on 6 December 2026, and worse
 * than reported. The Cars page asked, verbatim:
 *
 *   "Can you confirm: finance settlement letter (a paid-off declaration from
 *    the customer is evidence against them if false, and a settlement letter
 *    from the bank is the only thing that actually proves it)?
 *
 *    Reply *yes*, *no*, or *not sure*."
 *
 * Three separate faults in one question. It exposes the shop's internal
 * reasoning about the customer's honesty, to the customer. It is a note to
 * staff, not a question. And it ends with WhatsApp instructions on a web form
 * that has radio buttons.
 *
 * The playbook is written for Lukas and his staff, and it should stay that
 * way — it is his document and the reasoning in it is the valuable part. So
 * this module translates rather than asking him to write twice:
 *
 *   - the first line only, since the rest is the WhatsApp tail;
 *   - the internal rationale removed — anything in brackets, and anything
 *     after an em dash, which is how the playbook consistently writes "the
 *     rule — why the rule";
 *   - "Can you confirm:" dropped, because the form already says so;
 *   - sentence-cased and given a question mark.
 *
 * Where a rule cannot be made customer-facing by those means, it is **not
 * shown at all** — `CUSTOMER_FACING` below is the allowance, and anything
 * unrecognised is treated as internal. Silence is the safe failure here: a
 * check nobody asked about is checked in person anyway, and that is already
 * how the two gates work. A leaked internal note cannot be taken back.
 */

/** A question the customer never answered. Distinct from them saying "not sure". */
export type CustomerAnswer = 'yes' | 'no' | 'unsure' | 'unanswered';

/**
 * The customer-facing wording for a rule, or `null` when it should not be
 * asked on a public form at all.
 */
export function askACustomer(internal: string): string | null {
  // The WhatsApp tail lives on later lines.
  let text = (internal.split('\n')[0] ?? '').trim();
  if (!text) return null;

  text = text.replace(/^can you confirm:\s*/i, '');

  // The internal rationale. The playbook writes "rule — why the rule" and
  // "rule (how to tell)", and in both cases the second half is for staff.
  text = text.replace(/\s[—–]\s.*$/, '');
  text = text.replace(/\s*\([^)]*\)\s*/g, ' ');
  text = text.replace(/\s*\([^)]*$/, ''); // an unclosed bracket, from truncation
  text = text.replace(/\s+/g, ' ').replace(/[?.,:;]+$/, '').trim();

  if (!text) return null;
  // What is left of a rule that was mostly rationale is not a question.
  if (text.length < 4) return null;

  // Rules are written as the shop's requirements. A customer is being asked
  // whether theirs meets them, which is a different sentence.
  //
  //   "Must be a Smart TV"                  -> "Is it a Smart TV?"
  //   "BIOS-locked laptops unlocked before
  //    accepting"                           -> drop the process clause
  text = text.replace(/^must be (an?|the)\s+/i, 'IS_IT_A ').replace(/^must be\s+/i, 'IS_IT ');
  text = text.replace(/\s+before (accepting|we accept|acceptance).*$/i, '');
  text = text.replace(/^IS_IT_A /, 'is it a ').replace(/^IS_IT /, 'is it ');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length < 4) return null;

  // Jargon that means nothing to a customer, even once the rationale is gone.
  if (INTERNAL_ONLY.some((pattern) => pattern.test(text))) return null;

  return `${text.charAt(0).toUpperCase()}${text.slice(1)}?`;
}

/**
 * Wording that is staff shorthand rather than a question, however it is
 * trimmed. Asking a customer to confirm a "test call for speakers" is asking
 * them to confirm that the shop will do something.
 */
const INTERNAL_ONLY: RegExp[] = [
  /^test call\b/i,
  /\bcheck$/i,
  /^(photograph|photo of|picture of)\b/i,
  /\bMDM\b/,
  /\bworksheet\b/i,
];

/**
 * The same rule asked three ways is the owner's other complaint, and on the
 * Cars page it was literally three questions: "Paid off?", "finance
 * settlement letter…", and "Bought outright, not on an account or payment
 * plan?".
 *
 * They are one question to a customer: **is anybody else owed money on this,
 * and is it yours to pledge?** The documentary proof — a settlement letter, a
 * registration document — is a thing the shop collects when the answer makes
 * it relevant, not a yes/no to put on a form.
 *
 * Grouped by what the rule is *about*, so a customer answers each distinct
 * thing once. The first surviving member of a group is the one asked.
 */
const TOPICS: { id: string; matches: RegExp; ask: string }[] = [
  {
    id: 'encumbrance',
    matches: /paid off|settlement letter|bought outright|not on an account|payment plan|under finance|still on finance|outstanding finance/i,
    ask: 'Is the item fully paid off, with no outstanding finance, loan or instalments owing on it?',
  },
  {
    id: 'ownership',
    matches: /registered in|own name|proof of ownership|owner/i,
    ask: 'Is the item registered in your own name, or can you show that it is yours?',
  },
  {
    id: 'accounts',
    // "Managed by your organisation", Knox Guard, a device administrator and
    // Factory Reset Protection are all one thing to a customer: somebody
    // else can still control or lock the device. Left out of this group,
    // the Android checklist asked "No 'managed by your organisation'
    // notice?" as its own question — a double negative answered yes or no,
    // which is a question nobody can get right.
    // MDM, school management and an organisation's enrolment are the same
    // thing again: somebody else can reclaim or lock the device.
    matches: /icloud|apple id|google account|activation lock|find my|signed out|account\/profile removed|factory reset|passwords?\/accounts?|account\/login|bios|knox|device administrator|managed by your organi[sz]ation|samsung account|google\/samsung|\bmdm\b|school-management|enrol(l)?ment/i,
    ask: 'Have all accounts and passwords been removed, and is the item free of any lock or management by someone else?',
  },
  {
    id: 'stolen',
    matches: /stolen|lost or stolen|reported to an insurer|police/i,
    ask: 'Is the item free of any report as lost or stolen?',
  },
];

export interface CustomerQuestion {
  /** Stable id, so an answer can be matched back to the rules behind it. */
  id: string;
  ask: string;
  /** The internal rules this one question stands for. */
  covers: string[];
  mustHave: boolean;
}

/**
 * Collapse a category's internal checks into the questions worth asking a
 * customer on a web form.
 *
 * Deliberately lossy. Everything dropped here is still checked in person at
 * the inspection gate, where somebody is holding the item and the worksheet
 * carries the playbook's own instructions for each check. Asking a customer
 * to self-certify sixteen things does not make the shop safer; it makes the
 * form long enough that they give up, which was the audit's point about every
 * extra question being a customer lost.
 */
export function questionsForCustomers(
  checks: { id: string; text: string; mustHave?: boolean }[],
): CustomerQuestion[] {
  const byTopic = new Map<string, CustomerQuestion>();
  const standalone: CustomerQuestion[] = [];

  for (const check of checks) {
    const topic = TOPICS.find((candidate) => candidate.matches.test(check.text));

    if (topic) {
      const existing = byTopic.get(topic.id);
      if (existing) {
        existing.covers.push(check.id);
        existing.mustHave = existing.mustHave || Boolean(check.mustHave);
        continue;
      }
      byTopic.set(topic.id, {
        id: `topic-${topic.id}`,
        ask: topic.ask,
        covers: [check.id],
        mustHave: Boolean(check.mustHave),
      });
      continue;
    }

    const ask = askACustomer(check.text);
    if (!ask) continue; // internal only; checked in person
    standalone.push({ id: check.id, ask, covers: [check.id], mustHave: Boolean(check.mustHave) });
  }

  // Topics first: they are the ones that decide whether a deal can happen.
  return [...byTopic.values(), ...standalone];
}

/**
 * What to put in the description box, per category.
 *
 * The Cars page showed "e.g. iPhone 15, 128GB, box, 95% battery, no damage",
 * because one placeholder was hard-coded for every category. A customer with
 * a Golf being shown an iPhone example is being told the shop is not paying
 * attention — and the placeholder is also the only instruction they get about
 * what detail matters, so the wrong one costs a usable description.
 *
 * Keyed by the playbook's own category slugs. An unknown category falls back
 * to something generic rather than to a phone.
 */
const EXAMPLES: Record<string, { placeholder: string; hint: string }> = {
  cars: {
    placeholder: 'e.g. Golf 7 TSI 2015, 1.4L, automatic, 148 000 km, full service history',
    hint: 'Make, model and year, engine size, transmission, mileage, and anything we should know about its condition.',
  },
  phones: {
    placeholder: 'e.g. iPhone 15, 128GB, 95% battery health, boxed, no cracks',
    hint: 'Model, storage size, battery health, and whether you still have the box and charger.',
  },
  laptops: {
    placeholder: 'e.g. MacBook Air M2 2022, 8GB RAM, 256GB SSD, charger included',
    hint: 'Model and year, processor, memory and storage, and whether the charger is with it.',
  },
  tvs: {
    placeholder: 'e.g. Samsung 55" 4K Smart TV, 2021, remote and stand included',
    hint: 'Make, screen size, whether it is a Smart TV, roughly how old, and what comes with it.',
  },
  consoles: {
    placeholder: 'e.g. PS5 disc edition, 2022, two controllers, boxed',
    hint: 'Which model exactly, roughly how old, how many controllers, and whether it is boxed.',
  },
};

const GENERIC = {
  placeholder: 'e.g. make, model, age, condition, and what comes with it',
  hint: 'The make and model, roughly how old it is, its condition, and anything included with it.',
};

export function exampleFor(categorySlug: string | null | undefined): { placeholder: string; hint: string } {
  return (categorySlug && EXAMPLES[categorySlug]) || GENERIC;
}
