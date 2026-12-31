/**
 * The website's quick pre-check (architecture 2.1, step 6).
 *
 * "One valuation and intake engine, two front doors." This is the second door:
 * a short form someone can fill in before committing to the WhatsApp
 * conversation. It asks *the same questions* — the plan is built by the same
 * code the WhatsApp intake uses, so the two can never drift apart.
 *
 * What it must not do is decide anything. Figures are estimates only, and it
 * never tells anyone they are rejected: a "no" on a playbook must-have is
 * reported as what the playbook says, with the conversation still offered.
 * Acceptance is Lukas's call (root CLAUDE.md).
 */

import { buildQuestionPlan, readConfirmation, type Question } from '../intake/questions.ts';
import type { Rules } from '../playbook/index.ts';
import { proofOfPurchaseFor, type ProofOfPurchase } from '../requirements.ts';
import { normalizePhone } from '../whatsapp/webhook.ts';

/**
 * Checks the playbook states as conditions of accepting an item at all. A "no"
 * here doesn't reject anyone — it tells them what the rule is before they make
 * the trip.
 *
 *   "Must be a Smart TV"                        — playbook section 6, TVs
 *   "Paid off, registered in the borrower's own name" — section 6, Cars
 *   "BIOS-locked laptops unlocked before accepting"   — section 6, Laptops
 *   "iCloud/account signed out"                 — section 6, Phones
 */
const MUST_HAVES = [
  /must be/i,
  /paid off/i,
  /registered in the borrower/i,
  /unlocked before accepting/i,
  /signed out/i,
  /accounts? removed|account\/login removed|passwords\/accounts removed/i,
];

export type PrecheckStatus = 'ready' | 'needs-attention' | 'not-accepted';

export interface PrecheckAnswer {
  questionId: string;
  question: string;
  /**
   * `unanswered` is not `unsure`. A customer who selected nothing has told
   * the shop nothing; one who chose "not sure" has told it they looked and
   * could not tell. Collapsing the two recorded words the customer never
   * said, and filled the "you weren't sure about these" list with questions
   * they had never seen.
   */
  answer: 'yes' | 'no' | 'unsure' | 'unanswered';
  /** True when the playbook treats this as a condition of accepting the item. */
  mustHave: boolean;
}

/**
 * The figures on the quote screen. An estimate, and labelled as one wherever
 * it is shown: Lukas still sets the number that counts.
 */
export interface PrecheckQuote {
  marketValueCents: number;
  assessedValueCents: number;
  loanCents: number;
  buyNowCents: number;
  /** True when this came from an adjustment Lukas made, not from an estimate. */
  fromAdjustment: boolean;
  /** The loan falls under the playbook's minimum, so the shop declines. */
  belowMinimum: boolean;
  /** The floor itself, so the page can say what it is without reading the rules. */
  minimumLoanCents: number;
}

export interface PrecheckOutcome {
  status: PrecheckStatus;
  headline: string;
  /** Anything the customer should know before travelling in. */
  notes: string[];
  answers: PrecheckAnswer[];
  /** Documents to bring, from playbook section 5. */
  bring: string[];
  /** What still gets checked with the item in hand. */
  verifiedInPerson: string[];
  /**
   * Points the customer could not answer. Not obstacles: the shop checks
   * these when the item arrives, and the estimate still stands in the
   * meantime (playbook section 6, "'Not sure' is not a no").
   */
  weWillCheck: { question: string; howToCheck: string | null }[];
  /** Prefilled WhatsApp handoff — the real intake still runs from scratch. */
  whatsappText: string;
  /** Null when no market estimate could be had, or none may be shown; then our team values it. */
  quote: PrecheckQuote | null;
  /** True when there was a figure but it did not pass the public gate — the page says why, not "could not price". */
  withheld?: boolean;
  /** Whether section 5's N$5,000 proof-of-purchase line applies to this item. */
  proofOfPurchase: ProofOfPurchase;
}

/**
 * The questions the web form asks — exactly the ones WhatsApp asks, all of
 * them (blueprint Q5: one list per category, read by both channels).
 *
 * This used to stop at eight to keep the form short. Phones have nine or ten
 * once a variant is picked, and the cut fell on the last ones in the plan —
 * the playbook's "bought outright, not on an account" declaration for every
 * phone, and Android's last lock check. Those are the Spectra questions
 * (playbook section 5): the ones that cost money when they are skipped. A
 * shorter form is not worth a website that never asks them.
 */
export function precheckQuestions(rules: Rules, categorySlug: string, variant: string | null = null): Question[] {
  return buildQuestionPlan(rules, categorySlug, variant).questions.filter((question) => question.kind === 'confirm');
}

/**
 * Where to look, for a point the customer could not answer.
 *
 * The hints come from playbook section 6 so Lukas can reword them, and the
 * first phrase that appears in the question wins. A question with no hint
 * gets none — it still goes on the list the shop checks, which is the part
 * that matters.
 */
function adviceFor(rules: Rules, question: string): string | null {
  const asked = question.toLowerCase();
  return rules.playbook.howToCheck.find((hint) => asked.includes(hint.phrase))?.advice ?? null;
}

export function isMustHave(question: Question): boolean {
  // A plain question is a must-have when any check it stands for is one.
  return [question.ask, ...(question.about ?? [])].some((text) => MUST_HAVES.some((pattern) => pattern.test(text)));
}

export interface PrecheckSubmission {
  /** Quick valuation does not imply completed screening. */
  phase?: 'estimate' | 'screening';
  category: string;
  variant?: string | null;
  description?: string;
  /** questionId -> whatever the form sent. */
  answers: Record<string, string>;
  /** Figures for the quote screen, when they could be worked out and may be shown. */
  quote?: PrecheckQuote | null;
  /**
   * The engine's market value even when no figure is shown, for the proof of
   * purchase rule only: an item worth more than the line needs the receipt
   * whether or not the customer is told a number.
   */
  marketValueCents?: number | null;
  /** A figure exists but did not pass the public gate (category not yet accuracy-tested, or too little evidence). */
  withheld?: boolean;
}

export function evaluatePrecheck(rules: Rules, submission: PrecheckSubmission): PrecheckOutcome {
  // Customers read the role, never the name (playbook header).
  const owner = rules.playbook.ownerLabel;
  const category = rules.category(submission.category);

  if (!category) {
    return {
      status: 'not-accepted',
      headline: `We don't take ${submission.category.trim() || 'that'} at the moment.`,
      notes: [`Eppic Pawn Shop takes ${rules.categories.map((entry) => entry.label).join(', ')}.`],
      answers: [],
      bring: [],
      proofOfPurchase: proofOfPurchaseFor(rules, null),
      verifiedInPerson: [],
      weWillCheck: [],
      whatsappText: 'Hello, I would like to ask about pawning an item.',
      quote: null,
    };
  }

  const plan = buildQuestionPlan(rules, category.slug, submission.variant ?? null);
  const questions = submission.phase === 'estimate' ? [] : precheckQuestions(rules, category.slug, submission.variant ?? null);

  const answers: PrecheckAnswer[] = questions.map((question) => {
    const raw = submission.answers[question.id] ?? '';
    const confirmation = readConfirmation(raw);
    // Nothing submitted for this field at all.
    const answered = raw.trim() !== '';
    return {
      questionId: question.id,
      question: shorten(question.ask),
      answer: !answered ? 'unanswered'
        : confirmation === 'yes' ? 'yes'
        : confirmation === 'no' ? 'no'
        : 'unsure',
      mustHave: isMustHave(question),
    };
  });

  // A "no" and a "not sure" are different things, and until Lukas said so on
  // 30 October they were treated the same: both blocked, so a customer who
  // simply did not know whether Activation Lock was off was told "there is
  // something to sort out first" and shown no estimate.
  //
  // Someone who says the handset *is* still on finance has told the shop
  // something real. Someone who does not know has told it nothing yet — and
  // the shop is going to check that itself anyway when the item is in front
  // of it. So only an actual "no" is an obstacle.
  const blocking = answers.filter((answer) => answer.mustHave && answer.answer === 'no');
  // Both get checked in person, so they travel together here. The
  // distinction is kept in the stored record and in the wording shown.
  const unanswered = answers.filter((answer) => answer.answer === 'unsure' || answer.answer === 'unanswered');

  const notes: string[] = [];
  for (const answer of blocking) {
    notes.push(`The playbook treats this as a condition of taking the item in: ${answer.question}`);
  }

  const asWritten = new Map(questions.map((question) => [question.id, [question.ask, ...(question.about ?? [])].join('\n')]));
  const weWillCheck = unanswered.map((answer) => ({
    question: answer.question,
    // Matched on the checks the plain question covers, not only its own words.
    howToCheck: adviceFor(rules, asWritten.get(answer.questionId) ?? answer.question),
  }));

  // Playbook section 5: above the threshold the proof has to be the receipt or
  // a settlement letter. The website is the one channel that already knows the
  // market value, so it is the one place a customer can be told before they
  // travel in with the wrong piece of paper.
  const proof = proofOfPurchaseFor(rules, submission.quote?.marketValueCents ?? submission.marketValueCents ?? null);
  if (proof.instruction) notes.push(proof.instruction);

  const status: PrecheckStatus = blocking.length > 0 ? 'needs-attention' : 'ready';

  return {
    status,
    headline:
      status === 'ready'
        ? submission.quote
          ? 'Here is your estimate'
          : submission.withheld
            ? "Our team will value this one for you. It's free."
            : 'A person needs to value your item. You can still apply.'
        : `There is something to sort out first, but you can still ask ${owner}.`,
    notes,
    answers,
    bring: proof.required
      ? rules.playbook.requirements.map((requirement) =>
          // Anchored on purpose. "Police declaration of ownership — only if
          // there is no proof of ownership" contains the same words, and an
          // unanchored match appended the suffix to it as well, which read as
          // nonsense.
          /^proof of ownership\b/i.test(requirement)
            ? `${requirement}. At this value: the original receipt or a settlement letter`
            : requirement,
        )
      : rules.playbook.requirements,
    proofOfPurchase: proof,
    verifiedInPerson: plan.inPersonChecks.map((check) => check.text),
    weWillCheck,
    whatsappText: composeHandoff(category.label, submission.description ?? '', blocking.length > 0),
    quote: submission.quote ?? null,
    withheld: Boolean(submission.withheld && !submission.quote),
  };
}

/**
 * The message that arrives in WhatsApp. It only says what the item is — the
 * intake conversation starts from the beginning either way, so the pre-check
 * can never smuggle an answer past the real screening.
 */
function composeHandoff(categoryLabel: string, description: string, hadBlockers: boolean): string {
  const item = description.trim() || categoryLabel.replace(/\s*\(.*\)$/, '');
  return [
    `Hello, I filled in the pre-check on your website. I have: ${item}.`,
    hadBlockers ? 'I know there is something to sort out first, but I would like to ask about it.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The web form shows the question without the "Reply *yes*..." tail. */
function shorten(ask: string): string {
  return ask.split('\n')[0]!.replace(/^Can you confirm:\s*/i, '').replace(/\?$/, '');
}

/**
 * `https://wa.me/264815550100?text=...`
 *
 * wa.me only accepts a full international number. The playbook writes the local
 * Namibian form (081-555-0100), so it is normalised first — a link built from
 * the local digits opens a chat with nobody.
 */
/**
 * A plain chat link to the shop, with nothing typed in: for footers and
 * "message us" lines, so a customer on a phone taps instead of copying digits.
 */
export function whatsappChatLink(businessNumber: string): string {
  return `https://wa.me/${normalizePhone(businessNumber).replace('+', '')}`;
}

export function whatsappLink(businessNumber: string, text: string): string {
  const international = normalizePhone(businessNumber).replace('+', '');
  return `https://wa.me/${international}?text=${encodeURIComponent(text)}`;
}
