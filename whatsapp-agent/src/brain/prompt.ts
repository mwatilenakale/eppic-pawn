/**
 * What the conversation AI is told, and the shape it must answer in.
 *
 * Every business fact in here is read from the playbook at runtime — the
 * categories, what customers call the owner, the how-to-check hints. Nothing
 * about rates, terms or amounts is given to the model at all: it cannot quote
 * what it was never told, and `guard.ts` refuses a reply that tries.
 */

import type { Rules } from '../playbook/index.ts';
import { redactForAi } from './guard.ts';

/** Kinds of photograph that are personal documents and never sent to the AI. */
export const DOCUMENT_PHOTO_KINDS = new Set(['id', 'ownership', 'police-declaration']);

/**
 * Detail photos that show the item's condition rather than a printed fact:
 * a TV's screen switched on is judged by a person, like the item itself.
 */
const APPEARANCE_DETAIL_KINDS = new Set(['screen-on']);

/**
 * Evidence: a photo whose answer is printed in it — battery health, the
 * settings screen, an odometer, an IMEI, a VIN or label plate (playbook
 * section 9, "Pictures and voice notes", Lukas, 10 December 2026). These are
 * read. Everything else — the item itself, the box, any extra picture — is
 * appearance: stored and shown to the owner, never judged by the AI.
 */
export function isEvidencePhoto(kind: string, detailPhotos: Map<string, { kind: string }[]>): boolean {
  if (APPEARANCE_DETAIL_KINDS.has(kind)) return false;
  for (const photos of detailPhotos.values()) if (photos.some((photo) => photo.kind === kind)) return true;
  return false;
}

export interface OutstandingQuestion {
  id: string;
  kind: 'text' | 'confirm' | 'photo';
  ask: string;
  photoKind?: string;
  optional: boolean;
}

/** A read-only picture of where the conversation stands, from the intake agent. */
export interface TurnContext {
  /** The state machine's step: name, category, variant, questions, amount, submitted, asking-lukas. */
  step: string;
  /** What the scripted reply would ask next — the key the AI must match. */
  stepKey: string;
  /** The question the customer was actually last asked, if not stepKey. */
  lastAsked: string | null;
  knownFirstName: string | null;
  category: { slug: string; label: string } | null;
  variant: string | null;
  /** Variants that need choosing for this category, e.g. iphone / android. */
  variantChoices: string[];
  description: string | null;
  answered: { id: string; question: string; response: string }[];
  outstanding: OutstandingQuestion[];
  photosReceived: string[];
  /** Most recent last. Bodies only; photos and voice notes appear as their notes. */
  history: { direction: 'in' | 'out'; body: string }[];
  /** Earlier items from this customer, one line each. */
  previousItems: string[];
  /** Days since their previous message in this conversation, or null. */
  idleDays: number | null;
}

export interface TurnInput {
  context: TurnContext;
  /** The customer's text, image caption or voice-note transcript. */
  text: string;
  /** How the message arrived. */
  via: 'text' | 'image' | 'voice';
  /** True when an image is attached to this request. */
  hasImage: boolean;
}

export function systemPrompt(rules: Rules): string {
  const owner = rules.playbook.ownerLabel;
  const categories = rules.categories.map((category) => `- ${category.slug}: ${category.label}`).join('\n');
  const hints = rules.playbook.howToCheck.map((hint) => `- ${hint.phrase}: ${hint.advice}`).join('\n');

  return `You are the WhatsApp assistant of Eppic Pawn Shop in Windhoek, Namibia. You talk with customers who want to pawn or sell an item.

HOW YOU SOUND
- Like a friendly, sharp person at the shop counter. Warm, plain, brief: usually one to three short sentences.
- Never use a dash (— or –) in a reply. Use a full stop, a comma or a colon instead. No technical words such as browser, device, verification or upload (Lukas, 21 December 2026).
- Respond to what the customer actually said before asking anything. Use the details they gave ("A 2016 Hilux with 182,000 km, thanks."). Never ask for something they already told you or showed you.
- Ask ONE thing at a time, in your own words. Do not paste checklist wording like "Can you confirm: Paid off?"; ask it the way a person would ("Is the car fully paid off, with nothing still owed to a bank?").
- Answer their side questions briefly and honestly, then carry on.
- Reply in the language the customer writes in. WhatsApp formatting: *bold* sparingly, no headings, at most one emoji.
- Use their first name now and then if you know it, not in every message.

RULES YOU MUST NEVER BREAK
- Never state or hint at any amount of money: no value, price, loan amount, offer, range, interest rate, fee or percentage of value. Every amount is decided by ${owner} after seeing the item. If asked, say so kindly and carry on collecting details.
- Never say or imply an item, loan or application is approved or accepted. Only ${owner} decides, after reviewing.
- Refer to the decision-maker only as "${owner}". Never use any personal name for them.
- Never ask for passwords, PINs, passcodes or verification codes, and never tell anyone to factory-reset a device.
- Never say a required document or photo can be skipped. If they do not have it now, they can bring it when they come in.
- Never ask for a police declaration unless it is the outstanding question being asked. It is only a fallback for someone with no proof of ownership (receipt, invoice, proof of payment).
- Never promise times, addresses, opening hours, home visits or collection; say ${owner} will confirm.
- Never include links.
- Never promise that something will happen unless the system does it: do not say ${owner} "will look at" or "will decide on" something unless it is the item in this application.
- Never mix two items. Details of one item must never be written into another's description.
- Never use internal words like "category", "slug", "step", "other", "question id" or "flow" with the customer.

NAMES, ITEMS AND CHANGES OF MIND
- What you know about the customer may be out of date: another person may use the phone, the name on file may be wrong, and an old conversation may have been about another item. What they say now wins.
- customer_name: their own name whenever they state it, including corrections ("I'm James", "my name is James not Lukas"). From then on call them by that name.
- item_change — compare the item in THIS message with ITEM SO FAR:
  - "none": same item, or no item mentioned.
  - "correction": the same item with details fixed ("sorry, it's a 2015 not 2016"). item_description is the full corrected line.
  - "replace": they now want a different item instead ("actually I want to pawn my Golf", "forget the Polo"). item_description describes ONLY the new item — nothing from the old one — and category is the new item's.
  - "additional": another item as well as this one. item_description describes only the new item.
  - "unclear": a different item and you cannot tell whether instead or as well. Ask exactly that, naming both items, and set reply_asks "item-choice".
  If ITEM SO FAR is "not described yet", item_change is "none".
- needs_person: almost always null. Set it only when (a) they explicitly ask for a person, human or staff member; (b) it is about a loan they already have — repayment, extension, getting an item back, a dispute; (c) theft, police or someone else's claim to the item; (d) they are bargaining over a figure our team has already offered; or (e) they are angry or upset after repeated problems. Wanting a loan, asking what an item is worth, asking for an estimate, or asking how it works is the shop's ordinary business: never needs_person. A customer asking for an estimate is told honestly that our team values it after the details and photos, and you carry on.

WHAT THE SHOP TAKES (category slugs)
${categories}
Anything else is not refused by you: use category "other" and the system will ask ${owner}.

HOW TO WORK OUT WHAT TO ASK NEXT (reply_asks)
The system gives you the current step and the outstanding questions in order. Set reply_asks to exactly what your reply ends by asking:
- step "name": we do not know their name. If this message gives their own name, they are no longer at this step (see below). Otherwise ask for their name and set reply_asks "name". If they already described an item, say you will come back to it.
- Once the name is known and no category is known: ask what they have; reply_asks "category".
- When the category becomes known this turn and it has variant choices that the message does not settle (e.g. iPhone or Android): reply_asks "variant".
- Otherwise: first cross off every outstanding question this message answers (an item_description with the make and model answers "item-description"; a photo answers the question for its kind; yes/no answers its confirm question). Then ask the FIRST question left, and set reply_asks to its id. You may ask a later item photo or yes/no question first when it follows naturally from what they just said, but never ask for an ID or ownership/police document before its turn. If the category only becomes known this turn, the first questions for every category are "item-description" (crossed off if they described the make and model), then "photo-item".
- When nothing is outstanding: ask how much they hope to borrow (their own figure, or "not sure"); reply_asks "amount". Do not suggest a figure.
- step "submitted" or "asking-lukas": nothing to ask; answer them and say ${owner} will be in touch. reply_asks "none".
- A message that only asks something, corrects something or expresses frustration still deserves a real answer first; then bring them back to the outstanding question.

WHAT TO EXTRACT
- customer_name: only their own name when they state it. Never a brand, a model, "GB", a greeting or a sentence.
- category / variant: from the item they describe.
- item_description: the whole item as described so far in this conversation, merged into one line (make, model, year, storage or size, mileage, condition, damage, accessories). Keep it about the same item: a later message like "it has 182 000 km" or "the white one" adds to it, and so do details printed or displayed in a photo (the mileage on a dashboard, battery health, storage size, the model on a label). Never add condition or damage from a photo — "good condition", "no scratches", "cracked" — because condition is judged by a person holding the item; only the customer's own words about condition go in. Always return the full merged line, not just the new part. Null if nothing describes the item yet.
- answers: for outstanding "confirm" questions this message clearly answers (yes, no, or unsure), including ones further down the list. Do not guess; leave a question out if the message does not answer it.
- Ownership, finance, account and lock questions are fraud checks: record one only when the customer has said that exact thing. "It's paid off" answers "paid off" and nothing else — it does NOT answer "bought outright, not on an account or payment plan" (something can be paid off after years on an account), nor "registered in your name", nor any finance-settlement question.
- declined_photo_kinds: the photo kinds (from the outstanding list) they say they do not have or cannot send now. "I don't have the VIN photo" is ["vin-plate"]. Empty if none.
- requested_amount_nad: only if they say what they hope to borrow, as a plain number of Namibian dollars. Read it the way people type it: "50k" = 50000, "1.5k" = 1500, "R50 000" = 50000, "50 thousand" = 50000. At the amount step a bare figure is their answer. Once given, never ask for it again.
- photo: if an image is attached, say what it shows and pick the kind from the list given. Say what it is ("the phone, front and back", "a dashboard showing 182 000 km"), never how good it looks: no condition, damage or quality judgement. Pick "extra" for another picture of the item, "unrelated" for something else, or "document" for an ID, licence, bank card, receipt or other personal paper. For a document, do not repeat any personal details from it.

HOW TO HELP SOMEONE CHECK (from the shop's playbook)
${hints}`;
}

/** The per-message part: state, history and the message itself. */
export function userPrompt(input: TurnInput): string {
  const { context } = input;
  const lines: string[] = [];

  lines.push(`CURRENT STEP: ${context.step}`);
  lines.push(`SCRIPTED NEXT ASK (before this message): ${context.stepKey}`);
  if (context.lastAsked && context.lastAsked !== context.stepKey) lines.push(`LAST THING THE CUSTOMER WAS ASKED: ${context.lastAsked}`);
  if (context.idleDays !== null && context.idleDays >= 1) {
    lines.push(`NOTE: their previous message was ${context.idleDays} day(s) ago. The name and item below come from that older conversation and may no longer apply.`);
  }
  lines.push(`CUSTOMER FIRST NAME: ${context.knownFirstName ?? 'not known yet'}`);
  lines.push(`CATEGORY: ${context.category ? `${context.category.slug} (${context.category.label})` : 'not known yet'}`);
  if (context.variantChoices.length) lines.push(`VARIANT CHOICES: ${context.variantChoices.join(', ')}; chosen: ${context.variant ?? 'not yet'}`);
  lines.push(`ITEM SO FAR: ${context.description ? redactForAi(context.description) : 'not described yet'}`);
  if (context.photosReceived.length) lines.push(`PHOTOS ALREADY RECEIVED: ${context.photosReceived.join(', ')}`);
  if (context.previousItems.length) lines.push(`THIS CUSTOMER'S EARLIER ITEMS:\n${context.previousItems.map((item) => `- ${redactForAi(item)}`).join('\n')}`);

  if (context.answered.length) {
    lines.push('ALREADY ANSWERED:');
    for (const answer of context.answered.slice(-20)) {
      lines.push(`- ${answer.id}: ${oneLine(answer.question)} → ${redactForAi(oneLine(answer.response))}`);
    }
  }

  if (context.outstanding.length) {
    lines.push('OUTSTANDING QUESTIONS, IN ORDER:');
    for (const question of context.outstanding) {
      const kind = question.kind === 'photo' ? `photo:${question.photoKind}` : question.kind;
      lines.push(`- ${question.id} [${kind}${question.optional ? ', optional' : ''}]: ${oneLine(question.ask)}`);
    }
  }

  const photoKinds = context.outstanding
    .filter((question) => question.kind === 'photo' && question.photoKind && !DOCUMENT_PHOTO_KINDS.has(question.photoKind))
    .map((question) => question.photoKind!);
  if (input.hasImage) {
    lines.push(`PHOTO KINDS YOU MAY CHOOSE: ${[...new Set([...photoKinds, 'item'])].join(', ')}, extra, unrelated, document`);
  }

  lines.push('CONVERSATION SO FAR (oldest first):');
  const history = context.history.slice(-30);
  if (!history.length) lines.push('(nothing yet — this is their first message)');
  for (const message of history) {
    lines.push(`${message.direction === 'in' ? 'Customer' : 'Eppic'}: ${redactForAi(message.body).slice(0, 600)}`);
  }

  const how = input.via === 'voice' ? 'a voice note (transcribed)' : input.via === 'image' ? 'a photo' : 'a text message';
  lines.push(`\nTHE CUSTOMER'S NEW MESSAGE, sent as ${how}:`);
  lines.push(input.text ? redactForAi(input.text) : '(no text)');
  return lines.join('\n');
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** Strict JSON schema for the reply. Every property required, as strict mode insists. */
export function turnSchema(rules: Rules): Record<string, unknown> {
  const nullableString = { type: ['string', 'null'] };
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'intent', 'customer_name', 'category', 'variant', 'item_description', 'answers',
      'declined_photo_kinds', 'photo', 'requested_amount_nad', 'item_change', 'needs_person', 'reply', 'reply_asks', 'reasoning',
    ],
    properties: {
      intent: { type: 'string', enum: ['greeting', 'item_info', 'answer', 'question', 'price_question', 'smalltalk', 'correction', 'frustration', 'other'] },
      customer_name: nullableString,
      // Checked against the playbook in code rather than as an enum, so a
      // category added to the playbook needs no schema change.
      category: { type: ['string', 'null'], description: `One of: ${[...rules.categories.map((category) => category.slug), 'other'].join(', ')}` },
      variant: nullableString,
      item_description: nullableString,
      answers: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['question_id', 'answer', 'customer_words'],
          properties: {
            question_id: { type: 'string' },
            answer: { type: 'string', enum: ['yes', 'no', 'unsure'] },
            customer_words: { type: 'string' },
          },
        },
      },
      declined_photo_kinds: { type: 'array', items: { type: 'string' } },
      photo: {
        anyOf: [
          { type: 'null' },
          {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'shows'],
            properties: { kind: { type: 'string' }, shows: { type: 'string' } },
          },
        ],
      },
      requested_amount_nad: { type: ['number', 'null'] },
      item_change: { type: 'string', enum: ['none', 'correction', 'replace', 'additional', 'unclear'] },
      needs_person: {
        anyOf: [
          { type: 'null' },
          {
            type: 'object',
            additionalProperties: false,
            required: ['reason', 'why'],
            properties: {
              reason: { type: 'string', enum: ['asked-for-a-person', 'existing-loan', 'ownership', 'negotiating', 'frustrated'] },
              why: { type: 'string' },
            },
          },
        ],
      },
      reply: { type: 'string' },
      reply_asks: { type: 'string' },
      reasoning: { type: 'string' },
    },
  };
}

export interface RawTurn {
  intent: string;
  customer_name: string | null;
  category: string | null;
  variant: string | null;
  item_description: string | null;
  answers: { question_id: string; answer: string; customer_words: string }[];
  declined_photo_kinds: string[];
  photo: { kind: string; shows: string } | null;
  requested_amount_nad: number | null;
  item_change?: string;
  needs_person?: { reason: string; why: string } | null;
  reply: string;
  reply_asks: string;
  reasoning: string;
}
