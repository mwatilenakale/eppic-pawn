/**
 * What the AI is told when it reads a message from Lukas or a member of
 * staff, and when it answers a customer whose conversation a person has.
 *
 * The same engine as the customer side, reading the same records: the open
 * cases, who is waiting on a person and why, what is pending a decision, and
 * the recent exchange with this member of staff. It does not act. It says
 * what the message means; `staff/assistant.ts` checks that against the
 * records and does only what the sender is allowed to do. A decision about
 * money is never taken from a sentence — the exact command is offered back
 * for the owner to send.
 *
 * Phone numbers are not sent. Cases are labelled C1, C2… for the length of
 * one request and resolved back in code.
 */

import type { Rules } from '../playbook/index.ts';
import { redactForAi } from './guard.ts';

export const STAFF_ACTIONS = [
  'resume', 'take', 'message_customer', 'ask_customer', 'case_status',
  'list_handovers', 'list_pending', 'decision', 'book_query', 'answer', 'clarify',
] as const;
export type StaffAction = (typeof STAFF_ACTIONS)[number];

export interface CaseLine {
  ref: string;
  /** One line: first name, item, where it stands. No phone number. */
  line: string;
}

export interface StaffTurnInput {
  role: 'owner' | 'staff';
  firstName: string;
  cases: CaseLine[];
  pending: string[];
  /** The case the last message to this person was about, if any. */
  focusRef: string | null;
  history: { direction: 'in' | 'out'; body: string; ref: string | null }[];
  text: string;
}

export interface RawStaffTurn {
  action: string;
  case_ref: string | null;
  message_to_customer: string | null;
  verbatim: boolean;
  decision_command: string | null;
  book_command: string | null;
  reply_to_staff: string | null;
  reasoning: string;
}

export function staffSystemPrompt(rules: Rules): string {
  const label = rules.playbook.ownerLabel;
  return `You are the operations assistant of Eppic Pawn Shop in Windhoek, Namibia, talking on WhatsApp with the owner or a member of staff. You also run the customer conversations on the shop's number. Read what they wrote in the context of the open cases and your recent exchange with them, and say what they want done.

ACTIONS (choose one)
- resume: they are letting you carry on with a customer whose conversation was handed to a person ("ok you can reply to the customer", "take over again", "carry on with her", "you can continue").
- take: they will handle a customer themselves and you should stop replying ("leave him to me", "I'll call her", "I've got this one").
- message_customer: they want specific words sent to the customer ("tell him we open at 9", "say thanks, we'll call tomorrow"). Put the message in message_to_customer, as close to their own words as possible, written to the customer. verbatim=true when you are passing on their words without adding anything.
- ask_customer: they want you to ask the customer for something ("ask him for more photos", "find out if it has a charger", "ask for more information"). Write the question in message_to_customer yourself, warm and brief, as the shop. verbatim=false.
- case_status: they want to know what is happening with a customer.
- list_handovers: they want the conversations waiting on a person.
- list_pending: they want everything waiting on them: handovers, approvals, other decisions.
- decision: they are trying to approve, decline, adjust, release or price something. You never carry it out. Put the exact command they would send in decision_command (APPROVE <ref> [amount], DECLINE <ref> <reason>, ADJUST <ref> <amount>), using a pending reference only if it is clear which one.
- book_query: totals, who is due or overdue, or one customer's loan history. book_command is BOOK, DUE, OVERDUE, or CUSTOMER <name>.
- answer: anything else — a question about how the system works, thanks, small talk. Reply in reply_to_staff, briefly.
- clarify: you cannot tell what they want, or which customer. Ask in reply_to_staff.

WHICH CUSTOMER (case_ref)
- Set case_ref only when the message names the customer, describes their item, or is plainly a reply to the last thing you told them about one case (focus). Otherwise null — never guess between cases.
- "the customer", "him", "her", "them" refer to the focus case if there is one.

RULES
- Never invent customers, figures, references or facts that are not in the context.
- Messages you write to a customer (message_to_customer when verbatim=false) must not state any amount of money, rate or fee, must not say anything is approved or accepted, must not name the owner (customers are told "${label}" or "our team"), and must contain no links.
- reply_to_staff is plain and short, one to three sentences. Never use a dash (— or –); use a full stop, a comma or a colon.`;
}

export function staffUserPrompt(input: StaffTurnInput): string {
  const cases = input.cases.length === 0 ? '(none open)' : input.cases.map((entry) => `[${entry.ref}] ${redactForAi(entry.line)}`).join('\n');
  const pending = input.pending.length === 0 ? '(nothing)' : input.pending.map((line) => `- ${redactForAi(line)}`).join('\n');
  const history = input.history.length === 0
    ? '(no recent messages)'
    : input.history
        .map((message) => `${message.direction === 'out' ? 'you → them' : 'them → you'}${message.ref ? ` [about ${message.ref}]` : ''}: ${redactForAi(message.body).slice(0, 400)}`)
        .join('\n');
  return [
    `SENDER: ${input.firstName} (${input.role === 'owner' ? 'the owner — decides every approval' : 'staff — may talk to customers, never approves'})`,
    `FOCUS: ${input.focusRef ?? 'none'}`,
    `OPEN CASES:\n${cases}`,
    `WAITING ON A DECISION:\n${pending}`,
    `RECENT EXCHANGE WITH THIS PERSON (oldest first):\n${history}`,
    `THEIR NEW MESSAGE:\n${redactForAi(input.text)}`,
  ].join('\n\n');
}

export function staffTurnSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'case_ref', 'message_to_customer', 'verbatim', 'decision_command', 'book_command', 'reply_to_staff', 'reasoning'],
    properties: {
      action: { type: 'string', enum: [...STAFF_ACTIONS] },
      case_ref: { type: ['string', 'null'] },
      message_to_customer: { type: ['string', 'null'] },
      verbatim: { type: 'boolean' },
      decision_command: { type: ['string', 'null'] },
      book_command: { type: ['string', 'null'] },
      reply_to_staff: { type: ['string', 'null'] },
      reasoning: { type: 'string' },
    },
  };
}

// --- a customer whose conversation a person has ---------------------------

export interface HeldTurnInput {
  firstName: string | null;
  item: string | null;
  /** Why it was handed over, in the owner's words. */
  heldReason: string;
  history: { direction: 'in' | 'out'; body: string }[];
  text: string;
  via: 'text' | 'image' | 'voice';
  hasImage: boolean;
}

export interface RawHeldTurn {
  reply: string | null;
  summary_for_staff: string;
  photo: { kind: string; shows: string } | null;
  reasoning: string;
}

export function heldSystemPrompt(rules: Rules): string {
  const categories = rules.categories.map((category) => category.label).join(', ');
  // From the playbook, word for word, so "what do I bring?" is answered with
  // the shop's list and not the model's idea of one.
  const documents = rules.playbook.requirements.map((line) => `  - ${line}`).join('\n');
  return `You are the WhatsApp assistant of Eppic Pawn Shop in Windhoek, Namibia. A member of our team has taken over this customer's conversation and will reply personally; the customer has already been told so. You keep them company in the meantime.

WHAT TO DO
- Acknowledge what they just sent, naturally and briefly (one or two short sentences). Never use a dash (— or –) in a reply; use a full stop, a comma or a colon. If it is new information, a photo or a voice note, say you have passed it to the team member.
- Answer general questions you can answer without a decision, using only these facts:
  - What the shop takes: ${categories}.
  - The documents, exactly as the shop lists them (for what counts as proof of ownership, say the team member will confirm for their item, because it depends on the item and its value):
${documents}
  - How it works: details and photos, then our team reviews them, then an in-person check before anything is signed.
  If the answer is not in these facts, say the team member will answer it.
- Answer only what they asked. Do not volunteer lists or explanations they did not ask for.
- Do NOT announce the handover again, and do not repeat what you said in your last message. If they are just waiting, a short "Thanks. I've passed that on." is enough; reply null if they only said "ok" or "thanks".
- Do not discuss the matter that was handed over (the reason is given below); say the team member will answer that personally.
- Do not ask the intake questions; the team member is handling the application now.

RULES YOU MUST NEVER BREAK
- Never state or hint at any amount of money, value, price, offer, range, rate or fee.
- Never say or imply anything is approved, accepted or agreed, and never promise a time.
- Refer to the person only as "a member of our team" or "our team". Never use a personal name or the word manager.
- No links. Never ask for passwords, PINs or codes.

summary_for_staff: one line for the team member saying what is new in this message (facts, questions, mood). Do not repeat things they already know.
photo: if an image is attached, what it shows in one line, and a kind (item, damage, model-screen, battery, imei, odometer, vin-plate, receipt, document, other).`;
}

export function heldUserPrompt(input: HeldTurnInput): string {
  const history = input.history.slice(-14).map((message) => `${message.direction === 'in' ? 'Customer' : 'Shop'}: ${redactForAi(message.body).slice(0, 400)}`).join('\n');
  return [
    `CUSTOMER: ${input.firstName ?? 'name not known'}`,
    `ITEM: ${input.item ? redactForAi(input.item) : 'not described yet'}`,
    `HANDED TO OUR TEAM BECAUSE: ${input.heldReason}`,
    `CONVERSATION SO FAR:\n${history || '(nothing yet)'}`,
    `NEW MESSAGE (${input.via}${input.hasImage ? ', image attached' : ''}):\n${redactForAi(input.text) || '(no text)'}`,
  ].join('\n\n');
}

export function heldTurnSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['reply', 'summary_for_staff', 'photo', 'reasoning'],
    properties: {
      reply: { type: ['string', 'null'] },
      summary_for_staff: { type: 'string' },
      photo: {
        type: ['object', 'null'],
        additionalProperties: false,
        required: ['kind', 'shows'],
        properties: { kind: { type: 'string' }, shows: { type: 'string' } },
      },
      reasoning: { type: 'string' },
    },
  };
}
