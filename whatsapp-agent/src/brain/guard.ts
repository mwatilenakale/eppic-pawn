/**
 * The last check on anything the AI wrote before a customer reads it.
 *
 * The prompt tells the model the rules. This module does not trust that it
 * listened. A reply that breaks one is not edited — it is dropped, and the
 * customer gets the scripted line the state machine wrote instead, which has
 * been through review and is known to say nothing it should not. A dropped
 * reply costs some warmth; a figure on WhatsApp before the owner's reply
 * breaks playbook section 3 and AGENTS.md rule 2.
 *
 * What is refused:
 *  - **any amount of money** — N$, NAD, R, $, "rand", "dollars". The customer's
 *    own numbers about the item (256GB, 182,000 km, 2016, 87% battery) are fine;
 *    a currency is not, whoever's figure it is.
 *  - **a rate or a term** — "29% interest", "per month". Section 4 is the owner's
 *    to quote, and the WhatsApp agent has never quoted it.
 *  - **approval language** — approved, accepted, guaranteed, "we will lend".
 *  - **the owner's own name** — customers are told "the manager" (section 0 of
 *    the playbook), never a name.
 *  - **links** — the model has no business inventing a URL to send someone to.
 *  - **requests for secrets** — PINs, passwords, verification codes (section 12).
 */

export interface GuardResult {
  ok: boolean;
  reason: string;
}

const MONEY = [
  /\bN\s?\$/i,
  /\bNAD\b/i,
  /(^|[^\w])\$\s?\d/,
  /\bR\s?\d[\d\s,.]*\b/,
  /\d[\d\s,.]*\s?(k\s)?(rand|dollars?|bucks|nam dollars)\b/i,
];

const RATE = [
  /\d+(\.\d+)?\s?%\s*(interest|per\b|a month|monthly|p\.?m\.?)/i,
  /\b(interest|rate|fee)\b[^.!?\n]{0,40}\d+(\.\d+)?\s?%/i,
];

const APPROVAL = [
  /\b(is|are|been|has been|have been|got|now)\s+(approved|accepted)\b/i,
  /\byou('ve| have)?\s+(been\s+)?(approved|accepted)\b/i,
  /\b(we|i)\s*('ll|\s+will|\s+can|\s+could)\s+(lend|loan|give|pay|offer)\s+you\b/i,
  /\bguarantee[ds]?\b/i,
  /\bwe accept (it|your|this|that)\b/i,
];

const SECRETS = /\b(send|share|tell|give)\b[^.!?\n]{0,30}\b(pin|password|passcode|otp|verification code|one-time)\b/i;

export function guardReply(reply: string, options: { ownerName?: string | null } = {}): GuardResult {
  const text = reply.trim();
  if (!text) return { ok: false, reason: 'empty reply' };
  if (text.length > 1200) return { ok: false, reason: 'reply too long' };
  if (MONEY.some((pattern) => pattern.test(text))) return { ok: false, reason: 'mentions an amount of money' };
  if (RATE.some((pattern) => pattern.test(text))) return { ok: false, reason: 'mentions a rate' };
  if (APPROVAL.some((pattern) => pattern.test(text))) return { ok: false, reason: 'approval language' };
  if (/https?:\/\/|www\./i.test(text)) return { ok: false, reason: 'contains a link' };
  if (SECRETS.test(text)) return { ok: false, reason: 'asks for a secret' };

  const owner = (options.ownerName ?? '').trim();
  if (owner) {
    for (const part of owner.split(/\s+/).filter((word) => word.length >= 3)) {
      if (new RegExp(`\\b${escapeRegExp(part)}\\b`, 'i').test(text)) return { ok: false, reason: "uses the owner's name" };
    }
  }
  return { ok: true, reason: '' };
}

/**
 * Takes out what the AI provider does not need to see: phone numbers, ID
 * numbers, IMEIs and anything else that is a long run of digits. Item facts
 * survive — "2016", "256GB", "182,000 km" are all short.
 */
export function redactForAi(text: string): string {
  return text
    .replace(/\+?\d[\d\s-]{7,}\d/g, (run) => (run.replace(/\D/g, '').length >= 9 ? '[number removed]' : run))
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email removed]');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
