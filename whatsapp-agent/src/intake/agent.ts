/**
 * The intake conversation: one question at a time, over WhatsApp, until the
 * item is described, screened and photographed well enough to put in front of
 * Lukas.
 *
 * What this module must never do (root CLAUDE.md, whatsapp-agent/CLAUDE.md):
 * quote a number, or tell a customer their item is accepted. It gathers, then
 * hands over. Every reply it can send is written below — none of them contains
 * a valuation.
 */

import type { Rules } from '../playbook/index.ts';
import type { Customer, Item, Store } from '../store/index.ts';
import { formatAmount, parseRequestedAmount } from '../money.ts';
import { buildContract } from '../contract/document.ts';
import { CategoryGate } from './unknown.ts';
import { buildQuestionPlan, inPhase, liveQuestions, OTHER as OTHER_CATEGORY, readConfirmation, type Question, type QuestionPhase, type QuestionPlan } from './questions.ts';
import type { ReplyProvenance, Understanding } from '../brain/types.ts';
import { DOCUMENT_PHOTO_KINDS, type TurnContext } from '../brain/prompt.ts';
import { whatToBring } from '../approval/index.ts';
import { atLocal, dayButton, dayLabel, hoursOn, hoursText, nextOpenDays, onDay, readDay, readTime, openingHoursText, withinHours, withoutDates } from '../visits/calendar.ts';
import { describeVisit, PLACE_BUTTONS, VisitBook, visitCopy, type VisitChoice, type VisitPlace } from '../visits/index.ts';
import { businessDate } from '../business-date.ts';
import { referenceFor } from '../reference.ts';
import { stepLine } from '../steps.ts';

export interface Incoming {
  text?: string;
  media?: { content: Buffer; extension?: string; mimeType?: string };
  providerMessageId?: string | null;
  /** Meta's own send time, where the webhook gave us one. */
  at?: string | null;
  /**
   * What goes in the transcript for this message when it is not plain text:
   * "[voice note] …the transcript…", "[photo] what the AI saw". The transcript
   * is the conversation's memory, so a photo the AI read must be remembered
   * as what it showed, not as "[photo]".
   */
  note?: string;
  /**
   * The conversation AI's reading of this message (`brain/`). Optional: with
   * none, every step runs exactly as the scripted agent always has.
   */
  understanding?: Understanding | null;
}

export interface Answer {
  questionId: string;
  question: string;
  kind: Question['kind'];
  source: Question['source'];
  response: string;
  /** true = confirmed, false = answered no, null = unsure or not answerable. */
  confirmed: boolean | null;
}

export interface IntakeState {
  /**
   * After the figure (process spec 01, steps F and G):
   *
   *   - `offered`: our team approved a figure; the customer chooses to pawn
   *     it, sell it, or think about it. Pawn or sell takes the remaining
   *     details (`questions`, phase `after`), then booking.
   *   - `place`: the office, or we come to them within Windhoek (Lukas,
   *     11 December 2026); `collection-fee` and `collection-address` quote
   *     and confirm the fee, and take the address, before anything is booked.
   *   - `booking-day`, `booking-time`: agreeing when.
   *   - `booked`: a visit is agreed; a reply can move it.
   */
  step: 'name' | 'category' | 'variant' | 'questions' | 'amount' | 'submitted' | 'asking-lukas' | 'offered'
    | 'place' | 'collection-fee' | 'collection-address' | 'booking-day' | 'booking-time' | 'booked' | 'walk-in';
  /** Where the final checks happen, once chosen. */
  place?: VisitPlace;
  /** Where to collect from, in their words, for a collection. */
  collectionAddress?: string;
  /** Pawn or sell, as the customer chose at the figure. */
  choice?: VisitChoice;
  /** The open days offered for a visit, so a reply of "Monday" means one of them. */
  offeredDays?: string[];
  /** The day they chose, while a time is agreed. */
  visitDay?: string;
  /**
   * Which questions are being asked: `price` until the figure, `after` once
   * the customer has accepted it (questions.ts `phaseOf`). Absent means price.
   */
  phase?: QuestionPhase;
  /** False until the customer has been greeted, so "hi" isn't read as an item. */
  greeted: boolean;
  /** Set when we already know this number, so they are greeted by name. */
  knownName?: string | null;
  /** How many loans they have had, for the welcome-back line. */
  timesBorrowed?: number;
  /** Times we have asked for a name. We stop after two. */
  nameAttempts?: number;
  /** An item named before we had a name for them — so we don't ask for it twice. */
  pendingItemText?: string | null;
  /** True once we have said we cannot quote, so we don't say it twice running. */
  priceAnswered?: boolean;
  /** Descriptions too thin to value. After three we stop asking. */
  vagueDescriptions?: number;
  /**
   * Questions we gave up on rather than loop. Answered, so the conversation
   * moves past them; still outstanding, so Lukas is told.
   */
  unusableAnswers?: string[];
  /** Times each document has been asked for, so we ask twice and move on. */
  photoAsks?: Record<string, number>;
  /**
   * Questions we have already told them how to check. One hint each: a
   * person who still cannot tell is not helped by the same hint again.
   */
  unsureAsks?: Record<string, number>;
  /**
   * Pictures sent beyond what was asked for, kept as `extra`. Counted only so
   * the pending question is repeated once rather than after every one.
   */
  extraPhotos?: number;
  /** The last thing we asked, and how many times running we have asked it. */
  lastAsk?: string;
  /**
   * The question the customer was actually asked last. Usually the first
   * outstanding one; with the AI it can be a later item question that
   * followed naturally. An answer belongs to the question that was asked.
   */
  askedQuestionId?: string | null;
  repeatedAsk?: number;
  /**
   * Times we have failed to work out what the item is. The first time we ask
   * them to say it plainly; the second time we stop guessing and ask Lukas,
   * because by then it is probably a real item we simply do not take.
   */
  unclearAttempts?: number;
  itemId: string | null;
  categorySlug: string | null;
  variant: string | null;
  /**
   * A different item the customer mentioned, while we find out whether it
   * replaces the one in this application or comes as well.
   */
  pendingItem?: { description: string; category: string | null } | null;
  /** Set after a long gap: we ask before carrying on with the old item. */
  awaitingStaleChoice?: boolean;
  /** The long-gap question has been asked once; the next unclear reply gets "1 or 2". */
  staleAsked?: boolean;
  /** Other items mentioned during this application, for the owner's summary. */
  otherItems?: string[];
  /** Items this application was about before the customer changed their mind. */
  replacedItems?: string[];
  /** A name the customer gave that differs from the record we keep on file. */
  statedName?: string | null;
  answers: Record<string, Answer>;
  requestedAmountCents: number | null;
}

/** Everything the approval step needs once intake is complete. */
export interface IntakeSubmission {
  customer: Customer;
  item: Item;
  conversationId: string;
  plan: QuestionPlan;
  answers: Answer[];
  /** Answered "no" or "not sure" — the things Lukas should look at first. */
  flagged: Answer[];
  /** Required questions with no answer at all. */
  missing: Question[];
  photoKinds: string[];
  requestedAmountCents: number | null;
  /** Other items they mentioned, to be applied for separately. */
  otherItems?: string[];
  /** Items this application was about before they changed their mind. */
  replacedItems?: string[];
  /** A name they gave that differs from the one on file. */
  statedName?: string | null;
  /** Asked once the customer accepts the figure (questions.ts `phaseOf`). */
  afterwards?: Question[];
}

export interface IntakeOutcome {
  replies: string[];
  submission?: IntakeSubmission;
  /**
   * The agent has asked the same question three times running and is getting
   * nowhere. The caller hands the conversation to a person rather than let it
   * ask a fourth time — "two strikes, not five" (docs/tasks/003).
   */
  stuck?: boolean;
  /**
   * Something for Lukas, sent alongside the customer's reply — today only the
   * "can we take this at all?" question from playbook section 2. It is not an
   * approval request; `submission` is still the only thing that asks for money.
   */
  ownerMessages?: string[];
  /** Whether the AI's own reply was sent, and if not, why not. */
  provenance?: ReplyProvenance;
  /** The case is finished here — the caller closes the conversation. */
  close?: boolean;
  /**
   * A question about the case itself — which item, carry on or start again —
   * that the AI did not know was coming. Its wording stands.
   */
  scripted?: string;
  conversationId?: string;
  /**
   * Tap-to-answer choices for the last reply (process spec 01, steps F and
   * G): *Pawn it / Sell it / Think about it*, or the two days offered. The
   * caller sends them as reply buttons where it can; typed answers work the
   * same, so nothing depends on them.
   */
  buttons?: { id: string; title: string }[];
}

/**
 * Said once per conversation, and only once. Every other line that follows a
 * greeting takes the body on its own — a customer who has just read "Hello,
 * this is Eppic Pawn Shop" and is then told it again is talking to a machine
 * that lost its place.
 */
const GREETING = 'Hello, this is Eppic Pawn Shop in Windhoek 👋';

/** The item list and the question, without the greeting in front of it. */
function whichCategory(categories: string[]): string {
  return `I can start a pawn application for you here on WhatsApp. We take:\n${categories
    .map((label) => `• ${label}`)
    .join('\n')}\n\nWhich one do you have?`;
}

/**
 * Pictures beyond the ones asked for that are kept per conversation.
 *
 * A bound on disk, not a judgement about photographs. Each one is encrypted
 * and written to the media directory, and nothing else stops a customer
 * sending hundreds.
 */
const MOST_EXTRA_PHOTOS = 12;

const copy = {
  greeting: GREETING,
  whichCategory,
  welcome: (categories: string[]) => `${GREETING}\n\n${whichCategory(categories)}`,
  /**
   * First time we cannot tell what the item is. Deliberately not a refusal:
   * the matcher is not perfect and the shop does take things off the list, so
   * the customer is invited to say it plainly rather than shown the door.
   */
  unclear: (owner: string, categories: string[]) =>
    `I'm not quite sure what that is. We normally take:\n${categories
      .map((label) => `• ${label}`)
      .join('\n')}\n\nIf it's one of those, tell me which. If it's something else, say what it is and I'll ask ${owner} whether we can take it.`,
  /**
   * Lukas has already said no to something like this. Reusing his answer
   * rather than asking him the same question every time somebody walks in
   * with a camera — but said as his decision, not the agent's.
   */
  refusedBefore: (owner: string, reason: string, categories: string[]) =>
    `${capitalise(owner)} has looked at one of those before and we don't take them${reason ? `: ${reason}` : ''}.\n\n` +
    `What we do take:\n${categories.map((label) => `• ${label}`).join('\n')}\n\nHave you got any of those?`,
  /**
   * The description was too thin to value. Asked a different way the second
   * time, because repeating a question word for word is how a customer decides
   * the thing is broken.
   */
  needMoreDetail: (owner: string, attempt: number) =>
    attempt === 1
      ? `I need a bit more than that for ${owner}. What make and model is it?\n\nFor example: *iPhone 13 Pro, 256GB, small scratch on the back* or *Toyota Hilux 2016, 180,000km*.`
      : 'Still not quite enough, sorry. Just the make and model is fine. Even *Dell laptop 2021* or *55 inch Samsung* helps.',

  /**
   * A required document they don't have yet.
   *
   * Careful wording: it is still required. The customer is not told they can
   * skip it — they are told to bring it in. Whether the file is good enough
   * without it is Lukas's decision, and the customer never hears that the
   * question was even asked (playbook section 5, "Waiving a document").
   */
  bringItLater: (question: Question) =>
    `No problem. Bring it with you when you come in. We still need it before we hand anything over.\n\n` +
    `I'll note that ${documentName(question)} is still to come and carry on with the rest.`,

  /** They messaged again while Lukas has the question. */
  stillWaiting: (owner: string) =>
    `I'm still waiting for ${owner} on that one. I'll message you as soon as I hear back.\n\n` +
    'If you have a phone, laptop, TV, console or a car as well, I can get started on that in the meantime.',
  notAccepted: (input: string, categories: string[]) =>
    `Sorry, we don't take ${input.trim()} at the moment. We only take:\n${categories
      .map((label) => `• ${label}`)
      .join('\n')}\n\nWhich of those do you have?`,
  askVariant: (labels: string[]) => `Is it ${labels.join(' or ')}?`,

  /** First contact from a number nobody has seen before. */
  askName: `${GREETING}\n\nBefore we start, what is your name?`,
  /** The same question without the greeting, once hello has been said. */
  askNameBody: 'Before we start, what is your name?',
  /** Same question again, after they answered it with their item. */
  askNameAgain: 'Sorry, I meant your own name. What should I call you?',

  /**
   * A returning customer. Being known by name is most of what makes a small
   * shop feel like a small shop rather than a form.
   */
  welcomeBack: (name: string, timesBorrowed: number) =>
    timesBorrowed > 0
      ? `Welcome back ${name} 👋\n\nGood to hear from you again. What do you have for us this time?`
      : `Hello again ${name} 👋\n\nWhat do you have for us?`,

  /** They asked what it is worth. Say honestly that the number is not ours to give. */
  priceAsked: (owner: string) =>
    `I can't give you a figure myself. ${owner} sets every amount after seeing the item and the photos.\n\n` +
    'What I can do is take the details now so you get an answer quickly.',
  photoExpected: (ask: string) => `I still need that as a photo. ${ask}`,
  confirmExpected: (ask: string) => `Sorry, I didn't catch that. ${ask}`,
  photoReceived: 'Got the photo, thank you.',
  /**
   * Where to look, for a customer who said they were not sure. The hint
   * first, then the question again — and only once, after which the answer
   * is carried as unknown rather than asked for a third time.
   */
  whereToLook: (advice: string, ask: string) =>
    `No problem. Here is how to check.\n\n${advice}\n\n${ask}\n\n` +
    "If you still can't tell, reply *not sure* again and we'll check it for you when you bring the item in.",
  /**
   * More pictures than were asked for. They are kept and Lukas sees them —
   * extra pictures of the item are useful, not a mistake — so this says
   * thank you rather than correcting anybody, and carries the pending
   * question so the conversation can still move.
   */
  moreThanAsked: (ask: string) => `Got that one too, thank you. I'll keep it with the others.\n\n${ask}`,
  enoughPictures: "That's plenty of pictures, thank you. I have what I need for now.",
  askAmount: (owner: string) =>
    'Last question: how much are you hoping to borrow? Give me a figure if you have one, or reply *not sure*.\n\n' +
    `(This is not an offer. ${owner} sets the final amount.)`,
  submitted: (owner: string) =>
    `Thank you, that's everything I need. I've sent your application to ${owner}.\n\n` +
    'Nothing is approved or priced yet: every application is checked personally, and I will message you as soon as I have an answer.\n\n' +
    `_${stepLine(3)}_`,
  // Price first (Lukas, 10 December 2026; process spec 01, step D): enough
  // to price it, with the rest still to come if they accept the figure.
  submittedForPrice: (owner: string) =>
    `Thank you, that's what I need to price it. I've sent your application to ${owner}.\n\n` +
    'Nothing is approved or priced yet: every figure is checked personally, and I will message you as soon as I have an answer. ' +
    "If you'd like to go ahead then, I'll take the last few details.\n\n" +
    `_${stepLine(3)}_`,
  confirmAmount: (owner: string) =>
    "Last thing: you said how much you're hoping to borrow. Shall I put that down? Reply *yes*, or give me a different figure.\n\n" +
    `(This is not an offer. ${owner} sets the final amount.)`,
  submittedWithGaps: (owner: string, needed: string[]) =>
    `Thank you. I've sent your application to ${owner}.\n\n` +
    `Still needed before anything can be agreed:\n${[...new Set(needed)].map((line) => `• ${line}`).join('\n')}\n\n` +
    "You can send those here, or bring them when you come in. Nothing is agreed or priced yet. I'll message you as soon as I have an answer.\n\n" +
    `_${stepLine(3)}_`,
  insteadOrAsWell: (current: string, other: string) =>
    `Just to be sure: do you want to pawn the ${shortItem(other)} *instead of* the ${current}, or *as well*?`,
  alreadySubmitted: (owner: string) =>
    `Your application is with ${owner}, who looks at each one personally. So nothing is confirmed until I hear back. ` +
    "I'll message you the moment I do.",
  noQuotes: (owner: string) =>
    `I can't give you an amount myself. ${owner} decides every offer after seeing the item. ` +
    "Let's finish the details and you'll get an answer.",
  restarted: 'No problem, starting again.',
  /** They chose to pawn or sell: the rest of the details, so the visit is quick (spec 01, step F). */
  goingAhead: (choice: VisitChoice) =>
    `Great. ${choice === 'sell' ? 'Selling it is' : "We'll pawn it"}. A few last details now, so your visit is quick.`,
  /** Asked again, once per message, until they choose. */
  offerWaiting: 'Would you like to pawn it, sell it, or think about it?',
  /** "Yes" is not a choice between pawn and sell. */
  offerWhich: 'Great! Would you like to *pawn* it (cash now, and it comes back to you when you repay) or *sell* it (more cash, and it becomes ours)?',
  thinkAboutIt: "Of course. The figure is here whenever you're ready. Just reply *pawn* or *sell*.",
  offerDeclined: "No problem, thanks for checking with us. If you change your mind, or have something else, just message here.",
  /** Every after-phase question is answered. Booking follows. */
  allDetailsIn: (stillNeeded: string[] = []) =>
    stillNeeded.length
      ? 'Thank you. Our team has your details and will check them before you come.\n\n' +
        `Still needed before anything can be agreed:\n${[...new Set(stillNeeded)].map((line) => `• ${line}`).join('\n')}\n\n` +
        'You can bring those with you.'
      : "Thank you, that's everything. Our team has your details and will check them before you come.",
} as const;

/** The tap-to-answer choices at the figure (spec 01, step F). */
export const YES_NO_BUTTONS = [
  { id: 'answer-yes', title: 'Yes' },
  { id: 'answer-no', title: 'No' },
];

/** The steps between accepting the offer and the visit — where a reply is about the arrangement. */
export const ARRANGING_STEPS: IntakeState['step'][] = ['place', 'collection-fee', 'collection-address', 'booking-day', 'booking-time', 'booked', 'walk-in'];

export const OFFER_BUTTONS = [
  { id: 'offer-pawn', title: 'Pawn it' },
  { id: 'offer-sell', title: 'Sell it' },
  { id: 'offer-think', title: 'Think about it' },
];

/** Pawn, sell, think, or a plain no — from a typed reply or a tapped button. */
function readChoice(text: string): VisitChoice | 'think' | 'no' | 'yes' | null {
  const said = text.trim().toLowerCase();
  if (/\bpawn\b/.test(said)) return 'pawn';
  if (/\bsell\b|\bsale\b|\bbuy it\b/.test(said)) return 'sell';
  if (/\bthink\b|\blater\b|not (right )?now|let me|maybe|not sure/.test(said)) return 'think';
  const confirmation = readConfirmation(said);
  if (confirmation === 'no') return 'no';
  if (confirmation === 'yes') return 'yes';
  return null;
}

/** Which questions are being asked: before the figure, or after it was accepted. */
function phaseNow(state: IntakeState): QuestionPhase {
  return state.phase ?? 'price';
}

/**
 * "how much", "what can I get", "price", "worth" — a fair question, and it can
 * arrive at any point in the conversation. One pattern, used everywhere it is
 * asked: two spellings of this drifted apart once already and the agent
 * answered the same question differently depending on where it was asked.
 */
const ASKING_PRICE = /how much|what (can|will|would) (i|you)|what.*(offer|get|give me)|price|worth|value|quote|pay me/i;
const RESTART = /^(restart|start over|start again|cancel)$/i;

export class IntakeAgent {
  readonly #store: Store;
  readonly #rules: Rules;
  /** What "today" and "tomorrow" mean when a visit is agreed. */
  readonly #now: () => Date;

  constructor(store: Store, rules: Rules, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#rules = rules;
    this.#now = now;
  }

  /**
   * Handles one inbound WhatsApp message and returns what to send back.
   * Duplicate deliveries (same provider message id) produce no replies.
   */
  handle(fromPhone: string, incoming: Incoming): IntakeOutcome {
    return this.#store.transaction(() => this.#handleIncoming(fromPhone, incoming));
  }

  #handleIncoming(fromPhone: string, incoming: Incoming): IntakeOutcome {
    const customer = this.#store.upsertCustomer(fromPhone);
    let conversation =
      this.#store.activeConversation(customer.id) ??
      this.#store.openConversation(customer.id, {
        ...initialState(customer.name),
        knownName: customer.name,
        timesBorrowed: this.#timesBorrowed(customer.id),
      });

    // Memory is not the same as carrying everything forward.
    //
    // An application already with our team is never rewritten by a later
    // message about a different item: that item becomes an application of
    // its own, and the one waiting for a decision stays exactly as it was.
    const previous = JSON.parse(conversation.state) as IntakeState;
    const change = incoming.understanding?.itemChange;
    const ownerMessages: string[] = [];
    if (previous.step === 'submitted' && (change === 'replace' || change === 'additional')) {
      const old = previous.itemId ? this.#store.item(previous.itemId) : null;
      if (change === 'replace' && old) {
        ownerMessages.push(
          `*${customer.name ?? fromPhone}* now wants to pawn something else instead of the item already sent to you:\n` +
            `• Sent: ${old.description || old.category_slug}\n• Now: ${incoming.understanding?.itemDescription ?? 'a different item'}\n\n` +
            'The first application is unchanged. DECLINE it if they have withdrawn it.',
        );
      }
      this.#store.closeConversation(conversation.id);
      conversation = this.#store.openConversation(customer.id, {
        ...initialState(previous.knownName ?? customer.name),
        knownName: previous.knownName ?? customer.name,
        timesBorrowed: this.#timesBorrowed(customer.id),
        greeted: true,
      });
    }

    // A conversation picked up again after days: the name and item it holds
    // may be from somebody else's visit, or an item they have since sold.
    // Asked about, never assumed. (A clear new item in this very message is
    // handled as a change of item instead.)
    const lastAt = this.#store.messages(conversation.id).at(-1)?.created_at ?? null;
    const gap = idleDays(lastAt, this.#now());
    // An open offer is not stale: "the figure is here whenever you're ready"
    // (process spec 01, step F), so a YES days later is just a YES.
    // Nor is anything after it: they accepted a figure, and a booked visit is
    // exactly what a reply days later is about.
    const pastTheFigure = ['submitted', 'offered', ...ARRANGING_STEPS].includes(previous.step) || previous.phase === 'after';
    if (gap !== null && gap >= STALE_DAYS && !pastTheFigure && previous.step !== 'name' && conversation.state) {
      const state = JSON.parse(conversation.state) as IntakeState;
      if (state.itemId || state.categorySlug) {
        state.awaitingStaleChoice = true;
        this.#store.saveConversationState(conversation.id, state);
        conversation = this.#store.conversationById(conversation.id)!;
      }
    }

    const recorded = this.#store.recordInbound({
      conversationId: conversation.id,
      providerMessageId: incoming.providerMessageId ?? null,
      body: incoming.note ?? incoming.text ?? (incoming.media ? '[photo]' : ''),
      at: incoming.at ?? null,
    });
    if (recorded === null) return { replies: [] };

    const state = JSON.parse(conversation.state) as IntakeState;
    // Defence in depth for internal callers as well as the public router.
    // Existing legacy internal photo callers omit MIME; explicit audio/video
    // can never satisfy a photo/document question.
    if (incoming.media && ((incoming.media.mimeType &&
        !incoming.media.mimeType.startsWith('image/') && incoming.media.mimeType !== 'application/pdf') ||
        /^(ogg|oga|opus|mp3|m4a|wav|webm|mp4)$/i.test(incoming.media.extension ?? '') ||
        incoming.media.content.subarray(0, 4).toString('ascii') === 'OggS')) {
      return { replies: ['Please send those details as text, or send a clear photo. I have not counted this attachment as a document.'] };
    }
    const before = progressMark(state);
    const outcome = this.#advance(customer, conversation.id, state, incoming);
    outcome.conversationId = conversation.id;
    if (phaseNow(state) === 'after' && state.step === 'questions' && state.categorySlug && !this.#nextQuestion(state)) {
      this.#finishAfter(customer, state, outcome);
    }
    if (ownerMessages.length) outcome.ownerMessages = [...ownerMessages, ...(outcome.ownerMessages ?? [])];

    // Is it getting anywhere?
    //
    // A customer who answers "Is it iPhone or Android?" with something that
    // matches neither used to be asked it again, and again, forever — the
    // conversation never reached Lukas and nobody knew. One counter here
    // covers every question rather than each step guarding itself.
    //
    // "Stuck" means asking the same thing while getting nowhere. A customer
    // who sends the odometer when the general photo was asked for, or asks
    // what we pay, has moved things on or been understood — the same
    // question going out again is then a conversation, not a loop. That
    // fired on a live run and handed a perfectly good customer to Lukas.
    const asked = outcome.replies.at(-1) ?? '';
    const understood = incoming.understanding;
    const progressed = progressMark(state) !== before || Boolean(understood?.reply && understood.intent !== 'other');
    state.repeatedAsk = asked && asked === state.lastAsk && !progressed ? (state.repeatedAsk ?? 0) + 1 : 0;
    state.lastAsk = asked;
    // Waiting for our team is not being stuck: "Your application is with our
    // team" said three times is the truth three times, not a loop.
    if (state.step === 'submitted' || state.step === 'asking-lukas') state.repeatedAsk = 0;
    if ((state.repeatedAsk ?? 0) >= 2) {
      outcome.stuck = true;
      state.repeatedAsk = 0;
    }

    // Whose words go out: the AI's or the script's.
    //
    // The AI's reply is used only when it asks for exactly what the state
    // machine is now waiting for. Anything that moves money or hands the
    // conversation to a person keeps its scripted wording — those lines have
    // been reviewed, and their exact words are part of the record.
    if (state.step === 'questions') state.askedQuestionId = this.stepKey(state);
    else state.askedQuestionId = null;
    outcome.provenance = this.#chooseReply(outcome, state, incoming.understanding ?? null);

    this.#store.saveConversationState(conversation.id, state);
    for (const reply of outcome.replies) {
      this.#store.recordOutbound({ conversationId: conversation.id, body: reply });
    }
    return outcome;
  }

  /**
   * Where a customer's conversation stands, without changing it. What the
   * conversation AI is shown before it reads the next message.
   */
  snapshot(fromPhone: string): { conversationId: string | null; context: TurnContext; currentPhotoKind: string | null } {
    const customer = this.#store.customerByPhone(fromPhone);
    const conversation = customer ? this.#store.activeConversation(customer.id) : null;
    const state: IntakeState = conversation
      ? (JSON.parse(conversation.state) as IntakeState)
      : initialState(customer?.name ?? null);
    if (!conversation && customer?.name) state.knownName = customer.name;

    const category = state.categorySlug ? this.#rules.categories.find((known) => known.slug === state.categorySlug) ?? null : null;
    const outstanding = state.categorySlug && state.step === 'questions'
      ? this.#asking(state).filter((question) => !(question.id in state.answers))
      : [];
    const current = (state.askedQuestionId ? outstanding.find((question) => question.id === state.askedQuestionId) : null) ?? outstanding[0] ?? null;

    const previousItems = customer
      ? (this.#store.db
          .prepare("SELECT category_slug, description, status FROM items WHERE customer_id = ? AND description <> '' AND (conversation_id IS NULL OR conversation_id <> ?) ORDER BY created_at DESC LIMIT 3")
          .all(customer.id, conversation?.id ?? '') as { category_slug: string; description: string; status: string }[])
          .map((item) => `${item.description} (${item.category_slug}, ${item.status})`)
      : [];

    const knownName = state.knownName ?? customer?.name ?? null;
    return {
      conversationId: conversation?.id ?? null,
      currentPhotoKind: current?.kind === 'photo' ? current.photoKind ?? 'item' : null,
      context: {
        step: state.step,
        stepKey: this.stepKey(state),
        lastAsked: state.step === 'questions' ? current?.id ?? null : null,
        knownFirstName: knownName ? knownName.split(/\s+/)[0]! : null,
        category: category ? { slug: category.slug, label: category.label } : null,
        variant: state.variant,
        variantChoices: state.categorySlug ? this.#rules.variantsFor(state.categorySlug).map((group) => group.variant ?? '').filter(Boolean) : [],
        description: state.answers['item-description']?.response && !(state.unusableAnswers ?? []).includes('item-description')
          ? state.answers['item-description'].response
          : state.pendingItemText ?? null,
        answered: Object.values(state.answers).map((answer) => ({ id: answer.questionId, question: answer.question, response: answer.response })),
        outstanding: outstanding.map((question) => ({
          id: question.id, kind: question.kind, ask: question.ask, photoKind: question.photoKind, optional: question.optional,
        })),
        photosReceived: this.#photoKinds(state),
        history: conversation ? this.#store.messages(conversation.id).map((message) => ({ direction: message.direction, body: message.body })) : [],
        previousItems,
        idleDays: conversation ? idleDays(this.#store.messages(conversation.id).at(-1)?.created_at ?? null, this.#now()) : null,
      },
    };
  }

  /**
   * What the conversation is waiting for, as one word the AI can be held to:
   * `name`, `category`, `variant`, a question id, `amount`, or `none`.
   */
  /**
   * What to say to carry on, when a member of staff hands a conversation back.
   *
   * Without this, handing back was silent: the agent was allowed to talk
   * again but said nothing until the customer happened to write, and a
   * customer who has just been told "someone will reply" does not write. The
   * intake state was left untouched during the hold, so this is simply the
   * question it was about to ask.
   */
  resumePrompt(fromPhone: string): string | null {
    const customer = this.#store.customerByPhone(fromPhone);
    const conversation = customer ? this.#store.activeConversation(customer.id) : null;
    if (!conversation) return null;
    return this.resumePromptFor(JSON.parse(conversation.state) as IntakeState);
  }

  /** The question this state is waiting on, as it would be asked. */
  resumePromptFor(state: IntakeState): string | null {
    switch (state.step) {
      case 'name': return copy.askNameBody;
      case 'category': return whichCategory(this.#categoryLabels());
      case 'variant': {
        const variants = state.categorySlug ? this.#rules.variantsFor(state.categorySlug) : [];
        return variants.length > 0 ? copy.askVariant(variants.map((group) => group.label)) : whichCategory(this.#categoryLabels());
      }
      case 'questions': {
        const question = this.#currentQuestion(state) ?? this.#nextQuestion(state);
        return question ? question.ask : copy.askAmount(this.#owner);
      }
      case 'amount': return copy.askAmount(this.#owner);
      case 'submitted': return copy.alreadySubmitted(this.#owner);
      case 'offered': return copy.offerWaiting;
      case 'place': return visitCopy.whichPlace;
      case 'collection-fee': return this.#feeQuote();
      case 'collection-address': return visitCopy.askAddress;
      case 'booking-day': return visitCopy.askDayAgain((state.offeredDays ?? []).map((day) => dayLabel(day, this.#now())));
      case 'booking-time': return state.visitDay ? this.#askTime(state.visitDay, state.place) : null;
      case 'booked': return null;
      case 'walk-in': return null;
      case 'asking-lukas': return copy.stillWaiting(this.#owner);
      default: return null;
    }
  }

  /** Where this conversation's item lives, if one exists yet. */
  itemFor(fromPhone: string): string | null {
    const customer = this.#store.customerByPhone(fromPhone);
    const conversation = customer ? this.#store.activeConversation(customer.id) : null;
    return conversation ? (JSON.parse(conversation.state) as IntakeState).itemId ?? null : null;
  }

  stepKey(state: IntakeState): string {
    switch (state.step) {
      case 'name': return 'name';
      case 'category': return 'category';
      case 'variant': return 'variant';
      case 'amount': return 'amount';
      case 'questions': return (state.categorySlug ? this.#nextQuestion(state)?.id : null) ?? 'amount';
      default: return 'none';
    }
  }

  #chooseReply(outcome: IntakeOutcome, state: IntakeState, understanding: Understanding | null): ReplyProvenance {
    if (!understanding) return { source: 'script', reason: 'no AI reading' };
    if (!understanding.reply) return { source: 'script', reason: understanding.replyRejected ? `guard: ${understanding.replyRejected}` : 'no reply drafted' };
    if (outcome.replies.length === 0) return { source: 'script', reason: 'nothing to say' };
    if (outcome.submission) return { source: 'script', reason: 'application submitted' };
    if (outcome.ownerMessages?.length) return { source: 'script', reason: 'manager asked' };
    if (outcome.stuck) return { source: 'script', reason: 'stuck' };
    if (outcome.scripted) return { source: 'script', reason: outcome.scripted };
    const expected = this.stepKey(state);
    if (understanding.replyAsks !== expected && !this.#mayAskOutOfTurn(state, understanding.replyAsks)) {
      state.askedQuestionId = state.step === 'questions' ? expected : null;
      return { source: 'script', reason: `asked ${understanding.replyAsks}, next is ${expected}` };
    }
    outcome.replies = [understanding.reply];
    state.askedQuestionId = state.step === 'questions' ? understanding.replyAsks : null;
    return { source: 'ai', reason: '' };
  }

  /**
   * A later question the AI may ask before its turn: an item photo or a
   * yes/no question that follows from what the customer just said ("a dent?
   * send me the dent"). Never a document — the order there is the
   * playbook's: the finance check comes before anyone is asked for their ID.
   */
  #mayAskOutOfTurn(state: IntakeState, questionId: string): boolean {
    if (state.step !== 'questions' || !state.categorySlug) return false;
    const question = this.#asking(state)
      .find((known) => known.id === questionId && !(known.id in state.answers));
    if (!question) return false;
    if (question.source === 'documents' || DOCUMENT_PHOTO_KINDS.has(question.photoKind ?? '')) return false;
    return question.kind === 'photo' || question.kind === 'confirm';
  }

  /**
   * An item we do not normally take. Playbook section 2, "Something else":
   * the customer is told honestly, Lukas is asked, and the conversation waits.
   *
   * If Lukas has already answered about something like this, that answer is
   * reused rather than asking him the same question twice.
   */
  #askLukas(customer: Customer, conversationId: string, state: IntakeState, description: string): IntakeOutcome {
    const gate = new CategoryGate(this.#store, this.#rules);

    const previous = gate.previousAnswer(description);
    if (previous?.status === 'refused') {
      state.unclearAttempts = 0;
      return { replies: [copy.refusedBefore(this.#owner, previous.reason, this.#categoryLabels())] };
    }

    const asked = gate.ask(customer, conversationId, description);
    state.step = 'asking-lukas';
    return {
      replies: [asked.customerMessage],
      ownerMessages: asked.ownerMessage ? [asked.ownerMessage] : [],
    };
  }

  #advance(customer: Customer, conversationId: string, state: IntakeState, incoming: Incoming): IntakeOutcome {
    const text = (incoming.text ?? '').trim();

    if (RESTART.test(text)) {
      // Starting the item again does not make us strangers. Keep who they are;
      // throw away only what they said about the item.
      const knownName = state.knownName ?? null;
      const timesBorrowed = state.timesBorrowed ?? 0;
      Object.assign(state, initialState(knownName), { knownName, timesBorrowed, greeted: true });
      return {
        replies: [
          copy.restarted,
          knownName ? whichCategory(this.#categoryLabels()) : copy.askNameBody,
        ],
      };
    }

    if (state.step === 'submitted') {
      return { replies: [copy.alreadySubmitted(this.#owner)] };
    }

    // Step F: our team approved a figure. Pawn it, sell it, or think about it?
    if (state.step === 'offered') {
      const choice = text ? readChoice(text) : null;
      if (choice === 'pawn' || choice === 'sell') {
        state.choice = choice;
        if (state.itemId) {
          this.#store.audit({ actor: 'customer', action: 'offer.chosen', entity: 'item', entityId: state.itemId, details: { choice } });
        }
        const ownerMessages = [`${this.#referenceFor(state)}: the customer chose to *${choice}* it.`];
        if (this.#remainingAfterFigure(state).length > 0) {
          state.step = 'questions';
          state.phase = 'after';
          return { replies: [copy.goingAhead(choice), ...this.#nextPrompt(customer, conversationId, state)], ownerMessages };
        }
        return { ...this.#askPlace(state), ownerMessages };
      }
      if (choice === 'no') {
        state.step = 'submitted';
        return { replies: [copy.offerDeclined], close: true };
      }
      if (choice === 'think') return { replies: [copy.thinkAboutIt] };
      if (choice === 'yes') return { replies: [copy.offerWhich], buttons: OFFER_BUTTONS.slice(0, 2) };
      return { replies: [copy.offerWaiting], buttons: OFFER_BUTTONS };
    }

    // Step G: agreeing when they come in.
    if (state.step === 'place') return this.#choosePlace(state, text ?? '');
    if (state.step === 'collection-fee') return this.#confirmFee(state, text ?? '');
    if (state.step === 'collection-address') return this.#takeAddress(state, text ?? '');
    if (state.step === 'booking-day') return this.#bookingDay(state, conversationId, text ?? '');
    if (state.step === 'booking-time') return this.#bookingTime(state, conversationId, text ?? '');
    if (state.step === 'booked') return this.#booked(state, conversationId, text ?? '');
    if (state.step === 'walk-in') return this.#walkInReply(state, text ?? '');

    // Waiting on Lukas's yes or no about an item we don't normally take. Not a
    // dead end: the customer can change their mind and offer something we do
    // take, and the question to Lukas stays open either way.
    if (state.step === 'asking-lukas') {
      const understood = incoming.understanding;
      const aiOffered = understood?.category && understood.category !== 'other' ? understood.category : null;
      const offered = aiOffered ?? (text ? this.#rules.category(text)?.slug : null);
      if (offered) {
        state.step = 'category';
        return this.#handleCategory(customer, conversationId, state, text, understood);
      }
      return { replies: [copy.stillWaiting(this.#owner)] };
    }

    const understood = incoming.understanding ?? null;

    // Who they are, as they say now. Handled at any step: "I'm James" in the
    // middle of a conversation used to be ignored because names were only
    // read at the first step.
    const renamed = state.step !== 'name' ? this.#applyStatedName(customer, state, understood) : null;

    // "I need 50k" said early is kept, not asked for again at the end.
    if (understood?.requestedAmountNad && state.step !== 'amount') state.requestedAmountCents = understood.requestedAmountNad * 100;

    const caseOutcome = this.#manageCase(customer, conversationId, state, text, understood);
    if (caseOutcome) return withOpener(renamed, caseOutcome);

    // "Hi" in the middle of a conversation is a greeting, not an answer: say
    // hello and ask the open question again, rather than "I still need that
    // as a photo" (Lukas's live test, 12 December 2026).
    if (GREETING_ONLY.test(text) && !incoming.media && ['category', 'variant', 'questions', 'amount'].includes(state.step)) {
      const open = this.resumePromptFor(state);
      if (open) {
        const name = state.knownName ?? customer.name;
        return { replies: [`Hi${name ? ` ${firstName(name, true)}` : ''}! ${open}`], scripted: 'greeting mid-conversation' };
      }
    }

    if (state.step === 'name') return this.#handleName(customer, conversationId, state, text, understood);
    if (state.step === 'category') return this.#handleCategory(customer, conversationId, state, text, understood);
    if (state.step === 'variant') return this.#handleVariant(customer, conversationId, state, text, understood);
    if (state.step === 'amount') return withOpener(renamed, this.#handleAmount(customer, conversationId, state, text, understood));
    return withOpener(renamed, this.#handleQuestion(customer, conversationId, state, incoming, text));
  }

  /**
   * A name stated mid-conversation. The conversation uses it from now on.
   *
   * The record is only rewritten when it holds nothing that depends on the
   * old name — no loans, no applications decided. Otherwise this may be
   * somebody else using the phone, or a nickname, and the person who signed
   * is still the one on file; the difference goes to our team in the
   * application summary instead of being decided by a chat message.
   */
  #applyStatedName(customer: Customer, state: IntakeState, understood: Understanding | null): string | null {
    const name = understood?.customerName;
    if (!name) return null;
    const current = state.knownName ?? customer.name;
    if (current && firstName(current) === firstName(name)) return null;

    state.knownName = name;
    const settled = (this.#store.db
      .prepare("SELECT COUNT(*) AS n FROM items WHERE customer_id = ? AND status NOT IN ('intake', 'awaiting-approval', 'withdrawn')")
      .get(customer.id) as { n: number }).n;
    if (!customer.name || settled === 0) {
      this.#store.updateCustomerIdentity(customer.id, { name }, 'agent');
      state.statedName = null;
    } else {
      state.statedName = name;
    }
    return `Thank you, ${firstName(name, true)}.`;
  }

  /**
   * Changes of mind about the item itself, and conversations picked up after
   * a long gap. Returns null when this message is simply the next turn.
   */
  #manageCase(customer: Customer, conversationId: string, state: IntakeState, text: string, understood: Understanding | null): IntakeOutcome | null {
    const hasItem = Boolean(state.itemId || state.categorySlug);
    const current = this.#currentDescription(state);
    const change = understood?.itemChange ?? 'none';
    const incomingItem = understood?.itemDescription ?? null;

    // 1. Waiting for "instead, or as well?"
    if (state.pendingItem) {
      const choice = change === 'replace' || REPLACE_WORDS.test(text) ? 'replace'
        : change === 'additional' || ALSO_WORDS.test(text) ? 'additional'
        : null;
      if (!choice) {
        return { replies: [copy.insteadOrAsWell(current, state.pendingItem.description)], scripted: 'asking: instead or as well' };
      }
      const pending = state.pendingItem;
      state.pendingItem = null;
      if (choice === 'replace') return this.#replaceItem(customer, conversationId, state, pending.description, pending.category, understood);
      return this.#noteAdditional(state, pending.description);
    }

    // 2. Back after a long gap. Asked once; every reply leaves the question
    // or gets a plainer one, never the same words again (Lukas's live test,
    // 23 December 2026: "iPhone 11, 128gb" got the same question forever).
    if (state.awaitingStaleChoice && hasItem) {
      const carryOn = (): IntakeOutcome => {
        state.awaitingStaleChoice = false;
        state.staleAsked = false;
        const next = this.resumePromptFor(state);
        return { replies: [`Great, let's carry on with the ${current}.${next ? `\n\n${next}` : ''}`], scripted: 'carrying on after a long gap' };
      };
      const replace = (description: string, category: string | null): IntakeOutcome => {
        state.awaitingStaleChoice = false;
        state.staleAsked = false;
        return this.#replaceItem(customer, conversationId, state, description, category, understood);
      };
      if (change === 'replace' && incomingItem) return replace(incomingItem, understood?.category ?? null);

      const bare = text.trim();
      if (state.staleAsked && /^1\W*$/.test(bare)) return carryOn();
      if (state.staleAsked && /^2\W*$/.test(bare)) {
        state.awaitingStaleChoice = false;
        state.staleAsked = false;
        return this.#startAgain(state);
      }
      if (CONTINUE_WORDS.test(text)) return carryOn();

      // An item named in the reply: the old one again means carry on; a
      // different one starts it. Only words with letters count, so an
      // answer like "182 000 km" is never taken for a new item.
      const named = itemWords(text);
      if (named.length > 0) {
        const old = new Set(itemWords(this.#currentDescription(state)));
        const sharesOld = named.some((word) => old.has(word));
        const aiCategory = understood?.category && understood.category !== 'other' ? understood.category : null;
        const category = this.#rules.category(text)?.slug ?? aiCategory;
        if (sharesOld && (!category || category === state.categorySlug)) return carryOn();
        // Nothing but the category is known of the old item: the same kind of
        // item named again is still that item.
        if (old.size === 0 && category === state.categorySlug) return carryOn();
        if (category && (category !== state.categorySlug || !sharesOld)) {
          const description = incomingItem && itemWords(incomingItem).some((word) => named.includes(word)) ? incomingItem : bare;
          return replace(description, category);
        }
      }

      if (NEW_WORDS.test(text)) {
        state.awaitingStaleChoice = false;
        state.staleAsked = false;
        return this.#startAgain(state);
      }
      const answeringOn = understood && (understood.answers.length > 0 || understood.photo || change === 'correction');
      if (answeringOn) {
        state.awaitingStaleChoice = false;
        state.staleAsked = false;
        return null; // carry on: this message is the next turn
      }
      if (!state.staleAsked) {
        state.staleAsked = true;
        const name = state.knownName ? `, ${firstName(state.knownName, true)}` : '';
        return {
          replies: [`Welcome back${name}. Last time we spoke on this number it was about ${withArticle(current)}. Shall we carry on with that, or is this about something else?`],
          scripted: 'asking: carry on after a long gap',
        };
      }
      return {
        replies: [`Reply 1 to carry on with the ${current}, or 2 for something new.`],
        scripted: 'asking: 1 or 2 after a long gap',
      };
    }

    // 3. A different item, while this one is in progress.
    if (!hasItem || !understood) return null;
    const otherCategory = understood.category && understood.category !== 'other' && state.categorySlug && understood.category !== state.categorySlug;
    if (change === 'replace' || (change === 'correction' && otherCategory)) {
      return this.#replaceItem(customer, conversationId, state, incomingItem ?? text, understood.category, understood);
    }
    if (change === 'additional') return this.#noteAdditional(state, incomingItem ?? text);
    if (change === 'unclear') {
      state.pendingItem = { description: incomingItem ?? text, category: understood.category };
      return { replies: [understood.reply && understood.replyAsks === 'item-choice' ? understood.reply : copy.insteadOrAsWell(current, incomingItem ?? text)], scripted: 'asking: instead or as well' };
    }
    return null;
  }

  /**
   * The customer now wants to pawn a different item. Everything about the
   * old one — category, answers, photos, the amount they hoped for — is set
   * aside; who they are is kept. The old item stays in the database as
   * withdrawn, so nothing they sent is lost.
   */
  #replaceItem(customer: Customer, conversationId: string, state: IntakeState, description: string, category: string | null, understood: Understanding | null): IntakeOutcome {
    const old = this.#currentDescription(state);
    if (state.itemId) this.#store.updateItem(state.itemId, { status: 'withdrawn' });
    const keep = { knownName: state.knownName ?? null, timesBorrowed: state.timesBorrowed ?? 0, statedName: state.statedName ?? null, otherItems: state.otherItems ?? [] };
    Object.assign(state, initialState(keep.knownName), keep, {
      greeted: true,
      replacedItems: [...(state.replacedItems ?? []), old],
      step: 'category',
    });
    // From here it is a fresh item, read the normal way — with the AI's
    // reading of the *new* item, never the old description.
    const fresh: Understanding | null = understood
      ? { ...understood, itemChange: 'none', itemDescription: description, category: category ?? understood.category, answers: [], declinedPhotoKinds: [], photo: null }
      : null;
    const onwards = this.#handleCategory(customer, conversationId, state, description, fresh);
    const said = `No problem. We'll leave the ${old} and do the ${shortItem(description)} instead.`;
    return { ...onwards, replies: [said, ...onwards.replies.filter((line) => line !== GREETING)] };
  }

  /** A second item: kept for after this one, never mixed into it. */
  #noteAdditional(state: IntakeState, description: string): IntakeOutcome {
    state.otherItems = [...(state.otherItems ?? []), description].slice(-5);
    const next = this.resumePromptFor(state);
    return {
      replies: [
        `Happy to look at the ${shortItem(description)} as well. Let's finish the ${this.#currentDescription(state)} first, then I'll start a separate application for it.` +
          (next ? `\n\n${next}` : ''),
      ],
      scripted: 'second item noted',
    };
  }

  #startAgain(state: IntakeState): IntakeOutcome {
    const knownName = state.knownName ?? null;
    if (state.itemId) this.#store.updateItem(state.itemId, { status: 'withdrawn' });
    const replaced = [...(state.replacedItems ?? []), this.#currentDescription(state)];
    Object.assign(state, initialState(knownName), { knownName, timesBorrowed: state.timesBorrowed ?? 0, greeted: true, replacedItems: replaced });
    return { replies: [`Sure, let's start again. ${whichCategory(this.#categoryLabels())}`], scripted: 'fresh start' };
  }

  #currentDescription(state: IntakeState): string {
    const item = state.itemId ? this.#store.item(state.itemId) : null;
    const described = item?.description || state.answers['item-description']?.response || state.pendingItemText;
    if (described) return shortItem(described);
    const category = state.categorySlug ? this.#rules.categories.find((known) => known.slug === state.categorySlug) : null;
    return category ? category.label.toLowerCase() : 'item';
  }

  /**
   * Applies what the AI read from the message to every question it answers —
   * not only the one being asked. "Yes it's paid off and in my name" settles
   * two questions; a later "it has 182 000 km" adds to the same car's
   * description rather than being taken as an answer to something else.
   *
   * Returns true when the question currently being asked was settled here.
   */
  #applyUnderstanding(customer: Customer, conversationId: string, state: IntakeState, understood: Understanding, current: Question): boolean {
    const live = liveQuestions(this.#plan(state), this.#photoKinds(state), state.answers);
    const outstanding = new Map(live.filter((question) => !(question.id in state.answers)).map((question) => [question.id, question]));

    // The same item, more fully described.
    const description = understood.itemDescription;
    const sameCategory = !understood.category || understood.category === state.categorySlug;
    if (description && sameCategory && describesAnItem(description)) {
      const unusable = (state.unusableAnswers ?? []).includes('item-description');
      const existing = state.answers['item-description'];
      if (existing && !unusable && existing.response !== description) {
        existing.response = description;
        if (state.itemId) this.#store.updateItem(state.itemId, { description });
      } else if (!existing && outstanding.has('item-description')) {
        this.#record(state, outstanding.get('item-description')!, description, null);
        this.#ensureItem(customer, conversationId, state, description);
      }
    }

    // Photos they have said they cannot send now: carried to Lukas as
    // outstanding, the same as asking twice and moving on. The current
    // question is left to the caller, which says "bring it with you".
    for (const kind of understood.declinedPhotoKinds) {
      const question = [...outstanding.values()].find((known) => known.kind === 'photo' && (known.photoKind ?? 'item') === kind);
      if (!question || question.id === current.id) continue;
      this.#record(state, question, `[not sent] ${kind}`, false);
      state.unusableAnswers = [...(state.unusableAnswers ?? []), question.id];
    }

    // Yes and no, wherever they land. "Not sure" only for the question being
    // asked: it runs the how-to-check hint, which belongs to that question.
    for (const answer of understood.answers) {
      const question = outstanding.get(answer.questionId);
      if (!question || question.kind !== 'confirm' || answer.answer === 'unsure') continue;
      this.#record(state, question, answer.customerWords || answer.answer, answer.answer === 'yes');
    }

    return current.id in state.answers;
  }

  /** How many loans this customer has had, for the welcome-back line. */
  #timesBorrowed(customerId: string): number {
    const row = this.#store.db.prepare('SELECT COUNT(*) AS n FROM loans WHERE customer_id = ?').get(customerId) as { n: number };
    return Number(row.n);
  }

  /** What customers call whoever decides — "the manager", from the playbook. */
  get #owner(): string {
    return this.#rules.playbook.ownerLabel;
  }

  #categoryLabels(): string[] {
    return this.#rules.categories.map((category) => category.label);
  }

  /**
   * Who are we talking to.
   *
   * Asked once, on a number nobody has seen before, and then never again —
   * the next time this person messages they are greeted by name. A pawn shop
   * that makes a returning customer reintroduce themselves every time is a
   * form, not a shop.
   *
   * The name here is for the conversation and the record. The legal name on
   * the agreement is captured separately at signing, against an ID.
   */
  #handleName(customer: Customer, conversationId: string, state: IntakeState, text: string, understood: Understanding | null = null): IntakeOutcome {
    if (understood) return this.#handleNameUnderstood(customer, conversationId, state, text, understood);
    if (!state.greeted) {
      state.greeted = true;

      // Their opening message usually carries the item, and often a question
      // about price. Both get kept: the item so we never ask for it again, the
      // question so it gets an answer rather than being talked over.
      if (this.#rules.category(text)) state.pendingItemText = text;
      if (ASKING_PRICE.test(text)) {
        state.priceAnswered = true;
        return { replies: [`${GREETING}\n\n${copy.priceAsked(this.#owner)}`, copy.askNameBody] };
      }
      return { replies: [copy.askName] };
    }

    // Plenty of people answer "what is your name?" with "iPhone" — they are
    // already thinking about the item. Do not file that as a person. The test
    // is on the name we extracted, not on the whole message: "my name is Aina,
    // I want to pawn my phone" is both a name and an item, and rejecting it
    // because the word "phone" appears loses the name.
    const candidate = readName(text);
    const item = this.#rules.category(text) ? text : null;

    // A message that names an item is only *also* a name if they said so
    // outright. "my name is Aina, I want to pawn my iPhone" gives up both;
    // "actually I have an iPhone 13 to pawn" is an item and nothing else —
    // it was being filed as a customer called "Actually I Have".
    const alsoAName = !item || NAME_LEAD_IN.test(text);
    const name = candidate && alsoAName && !this.#rules.category(candidate) ? candidate : null;

    if (!name) {
      // They told us the item instead. Keep it — asking for it a second time
      // once we have their name is how an agent reads as not listening.
      if (item) state.pendingItemText = item;
      state.nameAttempts = (state.nameAttempts ?? 0) + 1;

      // Two tries, then stop asking. A nameless record is a small problem; an
      // agent that will not move on until it gets one is a much bigger one,
      // and the name is captured against an ID at signing anyway.
      if (state.nameAttempts >= 2) {
        state.step = 'category';
        const carried = state.pendingItemText ?? text;
        if (this.#rules.category(carried)) return this.#handleCategory(customer, conversationId, state, carried);
        return { replies: [whichCategory(this.#categoryLabels())] };
      }
      return { replies: [copy.askNameAgain] };
    }

    this.#store.updateCustomerIdentity(customer.id, { name }, 'agent');
    state.knownName = name;
    state.step = 'category';

    const replies = [`Thank you ${name}.`];
    const carried = item ?? state.pendingItemText ?? null;
    if (carried) {
      const onwards = this.#handleCategory(customer, conversationId, state, carried);
      return { replies: [...replies, ...onwards.replies] };
    }
    // Already greeted when we asked for the name, so the list only.
    return { replies: [...replies, whichCategory(this.#categoryLabels())] };
  }

  /**
   * The name step when the AI has read the message. It can tell a name from
   * "256GB, good condition" — the regular expressions could not, and greeted
   * that customer as "GB" — and it hears a name given in the very first
   * message, which the scripted step ignored.
   */
  #handleNameUnderstood(customer: Customer, conversationId: string, state: IntakeState, text: string, understood: Understanding): IntakeOutcome {
    const first = !state.greeted;
    state.greeted = true;

    const itemText = this.#itemText(text, understood);
    if (itemText) state.pendingItemText = itemText;

    const name = understood.customerName;
    if (!name) {
      if (first) {
        if (ASKING_PRICE.test(text)) {
          state.priceAnswered = true;
          return { replies: [`${GREETING}\n\n${copy.priceAsked(this.#owner)}`, copy.askNameBody] };
        }
        return { replies: [copy.askName] };
      }
      state.nameAttempts = (state.nameAttempts ?? 0) + 1;
      if (state.nameAttempts >= 2) {
        state.step = 'category';
        if (state.pendingItemText) return this.#handleCategory(customer, conversationId, state, state.pendingItemText, understood);
        return { replies: [whichCategory(this.#categoryLabels())] };
      }
      return { replies: [copy.askNameAgain] };
    }

    this.#store.updateCustomerIdentity(customer.id, { name }, 'agent');
    state.knownName = name;
    state.step = 'category';
    const replies = first ? [GREETING, `Thank you ${name}.`] : [`Thank you ${name}.`];
    if (state.pendingItemText) {
      const onwards = this.#handleCategory(customer, conversationId, state, state.pendingItemText, understood);
      return { ...onwards, replies: [...replies, ...onwards.replies] };
    }
    return { replies: [...replies, whichCategory(this.#categoryLabels())] };
  }

  /**
   * The item as text the playbook's matcher can read: the AI's consolidated
   * description when it found one, otherwise the message if it names an item.
   */
  #itemText(text: string, understood: Understanding | null): string | null {
    if (understood?.itemDescription && understood.category) return understood.itemDescription;
    if (understood?.category && understood.category !== 'other') return text || null;
    return text && this.#rules.category(text) ? text : null;
  }

  #handleCategory(customer: Customer, conversationId: string, state: IntakeState, text: string, understood: Understanding | null = null): IntakeOutcome {
    const aiCategory = understood?.category && understood.category !== 'other'
      ? this.#rules.categories.find((known) => known.slug === understood.category) ?? null
      : null;
    const category = aiCategory ?? (text ? this.#rules.category(text) : null);
    const described = understood?.itemDescription ?? text;

    // An opening "hi" is a greeting, not an item — greet back and ask, rather
    // than telling someone we don't accept "hi".
    //
    // And greet even when the first message already names an item. Inferring
    // the category and jumping straight to "Is it iPhone or Android?" reads as
    // a machine that did not hear you, which is exactly what a customer
    // nervous about pawning their phone does not need.
    const openers: string[] = [];
    if (!state.greeted) {
      state.greeted = true;
      const hello = state.knownName
        ? copy.welcomeBack(state.knownName, state.timesBorrowed ?? 0)
        : copy.welcome(this.#categoryLabels());
      if (!category) return { replies: [hello] };
      // Their first message already named the item, so the "which one do you
      // have?" list would be answering a question they didn't ask. Greet, then
      // get on with it.
      openers.push(state.knownName ? hello : GREETING);
    }

    // "How much can I get for an iPhone 15?" is a fair question and deserves
    // an answer, even though the answer is "not from me". Once, though — the
    // opening message is often carried forward here after being answered.
    if (ASKING_PRICE.test(text) && !state.priceAnswered) {
      state.priceAnswered = true;
      openers.push(copy.priceAsked(this.#owner));
    }

    if (!category) {
      // A price question with no item named is not a rejection — they simply
      // haven't told us what it is yet, so ask rather than say "we don't take".
      if (!text || ASKING_PRICE.test(text)) {
        return { replies: [...openers, whichCategory(this.#categoryLabels())] };
      }

      // The AI read it as no item at all — a question, a hello. Not a
      // failed attempt at naming one, so it does not count towards asking
      // Lukas about it.
      if (understood && !understood.category) {
        return { replies: [...openers, whichCategory(this.#categoryLabels())] };
      }
      // The AI recognised a real item outside the five. Playbook section 2:
      // tell them honestly and ask Lukas, without first making them repeat it.
      if (understood?.category === 'other' && understood.itemDescription) {
        const asked = this.#askLukas(customer, conversationId, state, understood.itemDescription);
        return { ...asked, replies: [...openers, ...asked.replies] };
      }

      // Once to be sure we heard them; after that, stop guessing and ask
      // Lukas. Telling somebody with a perfectly good smartwatch "we don't
      // take that" is a decision the agent is not allowed to make.
      state.unclearAttempts = (state.unclearAttempts ?? 0) + 1;
      if (state.unclearAttempts < 2) {
        return { replies: [...openers, copy.unclear(this.#owner, this.#categoryLabels())] };
      }
      const asked = this.#askLukas(customer, conversationId, state, text);
      return { ...asked, replies: [...openers, ...asked.replies] };
    }

    state.unclearAttempts = 0;

    state.categorySlug = category.slug;
    const variants = this.#rules.variantsFor(category.slug);
    if (variants.length > 1) {
      // "iPhone 15" has already answered "is it iPhone or Android?". Asking it
      // anyway is the single clearest sign to a customer that nobody is
      // reading what they wrote.
      //
      // The brand can answer it too: a Nokia or a Samsung Galaxy is an
      // Android, from the hints in playbook section 2. Most phones that come
      // in are Androids, so this is the common path, not the clever one.
      const named = (understood?.variant && variants.some((group) => group.variant === understood.variant) ? understood.variant : null)
        ?? matchVariant(variants, described) ?? this.#rules.variantFrom(category.slug, described);
      if (named) state.variant = named;
      else {
        state.step = 'variant';
        this.#keepDescription(state, described);
        return { replies: [...openers, copy.askVariant(variants.map((group) => group.label))] };
      }
    }

    state.step = 'questions';
    // "Hi, I have an iPhone 13 Pro 128GB to pawn" has already described the
    // item. Asking "tell me exactly what you have" next is the clearest sign
    // to a customer that nobody read what they wrote.
    this.#describeIfDescribed(customer, conversationId, state, described, Boolean(understood?.itemDescription));
    return { replies: [...openers, this.#nextPrompt(customer, conversationId, state)[0]!] };
  }

  /** Held while the variant is asked, so it is not lost on the way. */
  #keepDescription(state: IntakeState, description: string): void {
    if (description && describesAnItem(description) && !ASKING_PRICE.test(description)) state.pendingItemText = description;
  }

  /**
   * Records the description if the text already is one, so it is never asked
   * for again.
   *
   * The AI's consolidated description is trusted to the usual low bar. A raw
   * message, read without the AI, has to earn it: it names a model or a size
   * (a digit — "iPhone 13 Pro 128GB", "2016 Hilux") and is not a price
   * question. "I want to pawn my iPhone" is an item but not a description,
   * and still gets asked for the details.
   */
  #describeIfDescribed(customer: Customer, conversationId: string, state: IntakeState, description: string | null, fromAi = false): void {
    const good = (text: string | null | undefined): text is string =>
      Boolean(text) && describesAnItem(text!) && (fromAi || (COMPLETE_DESCRIPTION.test(text!) && !ASKING_PRICE.test(text!)));
    const candidate = good(description) ? description : good(state.pendingItemText) ? state.pendingItemText : null;
    if (!candidate || 'item-description' in state.answers) return;
    const question = this.#plan(state).questions.find((known) => known.id === 'item-description');
    if (!question) return;
    this.#record(state, question, candidate, null);
    this.#ensureItem(customer, conversationId, state, candidate);
    state.pendingItemText = null;
  }

  #handleVariant(customer: Customer, conversationId: string, state: IntakeState, text: string, understood: Understanding | null = null): IntakeOutcome {
    const variants = this.#rules.variantsFor(state.categorySlug!);
    const chosen = (understood?.variant && variants.some((group) => group.variant === understood.variant) ? understood.variant : null)
      ?? matchVariant(variants, text) ?? this.#rules.variantFrom(state.categorySlug!, text);
    if (!chosen) {
      return { replies: [copy.askVariant(variants.map((group) => group.label))] };
    }

    state.variant = chosen;
    state.step = 'questions';
    this.#describeIfDescribed(customer, conversationId, state, understood?.itemDescription ?? state.pendingItemText ?? null, Boolean(understood?.itemDescription));
    return { replies: this.#nextPrompt(customer, conversationId, state) };
  }

  #handleQuestion(
    customer: Customer,
    conversationId: string,
    state: IntakeState,
    incoming: Incoming,
    text: string,
  ): IntakeOutcome {
    const question = this.#currentQuestion(state);
    if (!question) return phaseNow(state) === 'after' ? { replies: [] } : this.#askForAmount(state);
    const understood = incoming.understanding ?? null;

    if (understood && !incoming.media && this.#applyUnderstanding(customer, conversationId, state, understood, question)) {
      return { replies: this.#nextPrompt(customer, conversationId, state) };
    }

    // "How much can I get?" can come at any point. It is answered the same way
    // every time: the agent has no figure to give.
    if (text && isAskingForAPrice(text, question)) {
      return { replies: [copy.noQuotes(this.#owner), question.ask] };
    }

    if (question.kind === 'photo') {
      if (incoming.media && understood?.photo) {
        const placed = this.#placePhoto(customer, conversationId, state, question, incoming.media, understood);
        if (placed) return placed;
      }
      if (incoming.media) {
        if (incoming.media.mimeType === 'application/pdf' && !['id', 'ownership', 'police-declaration'].includes(question.photoKind ?? 'item')) {
          return { replies: [`I need a photo for this check, not a PDF. ${question.ask}`] };
        }
        this.#storePhoto(customer, conversationId, state, question, incoming.media);
        this.#record(state, question, '[photo received]', true);
        return { replies: [copy.photoReceived, ...this.#nextPrompt(customer, conversationId, state)] };
      }
      if (question.optional && text) {
        this.#record(state, question, text, readConfirmation(text) === 'yes' ? true : null);
        return { replies: this.#nextPrompt(customer, conversationId, state) };
      }

      // A required document they do not have yet.
      //
      // The requirement stands — it was asked, and it is asked again — but a
      // customer who genuinely has not been to the police station cannot
      // produce one by being asked a fifth time. Blocking here meant no
      // application could ever reach Lukas with a document missing, which
      // meant the waiver in playbook section 5 could never happen: his whole
      // point is that he decides these one by one, and he cannot decide about
      // a file he never sees.
      //
      // So: ask twice, then carry the gap to him and say so. The customer is
      // still told to bring it, and the contract still requires it.
      // The AI read the message as something other than "I don't have it" —
      // a question, more about the item. That is not a refusal to send the
      // picture, and it must not use up one of the two asks.
      const declinesThis = Boolean(understood?.declinedPhotoKinds.includes(question.photoKind ?? 'item'));
      if (text && understood && !declinesThis) {
        // More about the item, a question, or "I don't have" some *other*
        // photo: not a refusal of this one, and not one of its two asks.
        this.#applyUnderstanding(customer, conversationId, state, understood, question);
        if (question.id in state.answers) return { replies: this.#nextPrompt(customer, conversationId, state) };
        return { replies: [copy.photoExpected(question.ask)] };
      }
      if (text && understood && declinesThis) {
        this.#applyUnderstanding(customer, conversationId, state, understood, question);
        this.#record(state, question, text, false);
        state.unusableAnswers = [...(state.unusableAnswers ?? []), question.id];
        return { replies: [copy.bringItLater(question), ...this.#nextPrompt(customer, conversationId, state)] };
      }

      if (text) {
        const asks = (state.photoAsks ??= {});
        asks[question.id] = (asks[question.id] ?? 0) + 1;

        if (haventGotIt(text) || asks[question.id]! >= 2) {
          this.#record(state, question, text, false);
          state.unusableAnswers = [...(state.unusableAnswers ?? []), question.id];
          return {
            replies: [copy.bringItLater(question), ...this.#nextPrompt(customer, conversationId, state)],
          };
        }
      }

      return { replies: [copy.photoExpected(question.ask)] };
    }

    if (incoming.media && understood?.photo) {
      const placed = this.#placePhoto(customer, conversationId, state, question, incoming.media, understood);
      if (placed) return placed;
    }

    if (incoming.media) {
      // A photo arrived while a written answer was expected — keep it, but do
      // not pretend to know what it is of.
      //
      // People send several pictures in a row, which is the behaviour the
      // detail-photo list in playbook section 6 is there to use. The ones
      // beyond what was asked for land here, and filing them as `item` was a
      // small lie that the rest of the system then believed: the approval
      // message and the "ready for the office" list count photos by kind. So
      // they are stored as `extra` — an unlabelled picture of this item,
      // which is exactly what it is, there for Lukas to look at.
      const extras = (state.extraPhotos ?? 0) + 1;
      state.extraPhotos = extras;

      // Bounded. Each picture is encrypted and written to disk, and nothing
      // else here limits how many one conversation can send — a customer
      // holding down the send button should not be able to fill the media
      // directory. A technical limit, not a business rule, so it lives here
      // rather than in the playbook: the same reasoning as the 20 MB download
      // cap in the Twilio adapter.
      if (extras <= MOST_EXTRA_PHOTOS) {
        this.#storePhoto(customer, conversationId, state, { ...question, photoKind: 'extra' }, incoming.media);
      }

      // The pending question goes out every time, which is the part that
      // matters. An earlier version of this acknowledged the extras and said
      // nothing else, and a customer sending a burst of pictures was left
      // with no idea what was wanted next — a conversation that cannot move
      // is worse than a prompt they have already read.
      //
      // What changes with a burst is only the wording, because four identical
      // "Can you confirm: Must be a Smart TV?" replies in a row read like a
      // broken machine rather than a shop.
      if (extras === 1) return { replies: [copy.photoReceived, question.ask] };
      if (extras > MOST_EXTRA_PHOTOS) return { replies: [copy.enoughPictures, question.ask] };
      return { replies: [copy.moreThanAsked(question.ask)] };
    }

    if (!text) return { replies: [copy.confirmExpected(question.ask)] };

    if (question.kind === 'confirm') {
      const confirmation = readConfirmation(text);
      if (confirmation === null) {
        return { replies: [copy.confirmExpected(question.ask)] };
      }

      // "Not sure" gets told where to look, once.
      //
      // Lukas, 30 October 2026: "If they are not sure, most of this can be
      // verified, or they can be guided how to check. If they still can't,
      // then we can just give an estimated value." Most of these questions
      // have an answer the customer can find in a minute if somebody says
      // where to look — the hints are in playbook section 6, "How to check".
      //
      // Asked once more and then carried, the same shape as a document the
      // customer does not have yet: a person who genuinely cannot tell must
      // not be asked a third time, and the gap goes to Lukas instead.
      if (confirmation === 'unsure') {
        const advice = this.#adviceFor([question.ask, ...(question.about ?? [])].join('\n'));
        const asked = (state.unsureAsks ??= {});
        if (advice && !asked[question.id]) {
          asked[question.id] = 1;
          return { replies: [copy.whereToLook(advice, question.ask)] };
        }
      }

      this.#record(state, question, text, confirmation === 'yes' ? true : confirmation === 'no' ? false : null);
      return { replies: this.#nextPrompt(customer, conversationId, state) };
    }

    // Free-text answer (the item description).
    if (text.length < 3) return { replies: [copy.confirmExpected(question.ask)] };

    // The description is what gets valued. Letting a bare "yes" through sent
    // Lukas a car application reading "*Item:* yes" with a suggested loan of
    // N$1,612.50 against it, computed by asking the valuer what the word "yes"
    // is worth. Ask again rather than price a word.
    if (question.id === 'item-description' && !describesAnItem(text)) {
      state.vagueDescriptions = (state.vagueDescriptions ?? 0) + 1;
      if (state.vagueDescriptions < 3) {
        return { replies: [copy.needMoreDetail(this.#owner, state.vagueDescriptions)] };
      }

      // Three tries is enough — trapping somebody on one question forever is
      // worse. But what they gave is not a description of anything, so it does
      // not get to become one: the answer is kept for the transcript, the item
      // stays undescribed, and it is reported to Lukas as outstanding. Filing
      // "yes" as the description is how he ended up with an application
      // reading "*Item:* yes" and a figure against it.
      this.#record(state, question, text, false);
      state.unusableAnswers = [...(state.unusableAnswers ?? []), question.id];
      return { replies: this.#nextPrompt(customer, conversationId, state) };
    }

    this.#record(state, question, text, null);
    if (question.id === 'item-description') {
      this.#ensureItem(customer, conversationId, state, text);
    }
    return { replies: this.#nextPrompt(customer, conversationId, state) };
  }

  /**
   * A photo the AI has looked at, filed as what it actually shows.
   *
   * An odometer photo sent while the VIN plate is being asked for is the
   * odometer photo, and the VIN plate is still to come. A picture of the
   * customer's dog is kept as `extra` and does not count as anything. Returns
   * null to leave the photo to the scripted handling — for a document, which
   * the AI is never shown, and for anything it could not place.
   */
  #placePhoto(
    customer: Customer,
    conversationId: string,
    state: IntakeState,
    current: Question,
    media: NonNullable<Incoming['media']>,
    understood: Understanding,
  ): IntakeOutcome | null {
    const reading = understood.photo!;
    if (current.kind === 'photo' && DOCUMENT_PHOTO_KINDS.has(current.photoKind ?? '')) return null;

    // Item facts visible in the picture — battery health, mileage, model.
    if (understood.itemDescription) this.#applyUnderstanding(customer, conversationId, state, { ...understood, answers: [] }, current);

    const live = liveQuestions(this.#plan(state), this.#photoKinds(state), state.answers);
    const wanted = live.find((question) => question.kind === 'photo' && !(question.id in state.answers)
      && !DOCUMENT_PHOTO_KINDS.has(question.photoKind ?? '') && (question.photoKind ?? 'item') === reading.kind);

    if (wanted) {
      this.#storePhoto(customer, conversationId, state, wanted, media, reading.shows);
      this.#record(state, wanted, `[photo received] ${reading.shows}`.trim(), true);
      return { replies: [copy.photoReceived, ...this.#nextPrompt(customer, conversationId, state)] };
    }

    // The AI says this is not the picture being asked for. Twice is enough:
    // the third goes in as that picture, flagged for Lukas with what the AI
    // thought it showed. A customer who keeps sending the same picture of
    // the phone when the box was asked for must not be told "that's not the
    // box" forever — the item is inspected in person either way.
    if (current.kind === 'photo') {
      const asks = (state.photoAsks ??= {});
      asks[current.id] = (asks[current.id] ?? 0) + 1;
      if (asks[current.id]! >= 3) {
        this.#storePhoto(customer, conversationId, state, current, media, reading.shows);
        this.#record(state, current, `[photo received. The AI read it as: ${reading.shows}]`, null);
        return { replies: [copy.photoReceived, ...this.#nextPrompt(customer, conversationId, state)] };
      }
    }

    if (reading.kind === 'unrelated' || reading.kind === 'extra' || reading.kind === 'item' || reading.kind === 'document') {
      // Kept for Lukas, not counted as the photo being asked for. A document
      // sent before it was asked for is kept the same way: the agent still
      // asks for it properly, as a document, when its turn comes.
      const extras = (state.extraPhotos ?? 0) + 1;
      state.extraPhotos = extras;
      if (extras <= MOST_EXTRA_PHOTOS) this.#storePhoto(customer, conversationId, state, { photoKind: 'extra' }, media, reading.shows);
      return { replies: [current.kind === 'photo' ? copy.photoExpected(current.ask) : copy.moreThanAsked(current.ask)] };
    }
    return null;
  }

  #handleAmount(customer: Customer, conversationId: string, state: IntakeState, text: string, understood: Understanding | null = null): IntakeOutcome {
    if (understood?.requestedAmountNad) {
      state.requestedAmountCents = understood.requestedAmountNad * 100;
      return this.#submit(customer, conversationId, state);
    }
    if (state.requestedAmountCents && readConfirmation(text) === 'yes') return this.#submit(customer, conversationId, state);
    // "50k" is N$50,000. Read the way customers type it — asking again after
    // a clear answer is exactly what makes this feel like a form.
    const amount = parseRequestedAmount(text);
    if (amount === null && readConfirmation(text) !== 'unsure') {
      if (ASKING_PRICE.test(text)) return { replies: [copy.noQuotes(this.#owner), copy.askAmount(this.#owner)] };
      return { replies: [copy.askAmount(this.#owner)] };
    }
    state.requestedAmountCents = amount;
    return this.#submit(customer, conversationId, state);
  }

  #nextPrompt(customer: Customer, conversationId: string, state: IntakeState): string[] {
    const next = this.#nextQuestion(state);
    if (next) return [next.ask];
    // After the figure there is no amount to ask: `handle` finishes the
    // after phase once every question is answered.
    if (phaseNow(state) === 'after') return [];
    return this.#askForAmount(state).replies;
  }

  #askForAmount(state: IntakeState): IntakeOutcome {
    state.step = 'amount';
    if (state.requestedAmountCents) return { replies: [copy.confirmAmount(this.#owner)] };
    return { replies: [copy.askAmount(this.#owner)] };
  }

  #plan(state: IntakeState): QuestionPlan {
    return buildQuestionPlan(this.#rules, state.categorySlug!, state.variant);
  }

  /** The question this message answers: the one actually asked, if still open. */
  #currentQuestion(state: IntakeState): Question | null {
    if (state.askedQuestionId) {
      const asked = this.#asking(state)
        .find((question) => question.id === state.askedQuestionId && !(question.id in state.answers));
      if (asked) return asked;
    }
    return this.#nextQuestion(state);
  }

  /** First question with no answer yet — so a playbook edit mid-chat still lands. */
  #nextQuestion(state: IntakeState): Question | null {
    return this.#asking(state).find(
      (question) => !(question.id in state.answers),
    ) ?? null;
  }

  /**
   * The questions being asked now: the price phase until the figure, then
   * everything still open once the customer has accepted it. Answers to a
   * later question are still taken whenever they come (a photo sent early,
   * "Find My is off" said in passing); only what is *asked* follows the phase.
   */
  #asking(state: IntakeState): Question[] {
    const live = liveQuestions(this.#plan(state), this.#photoKinds(state), state.answers);
    return phaseNow(state) === 'after' ? live : live.filter((question) => inPhase(question, 'price'));
  }

  /** Photos already in, so a superseded fallback is not asked for. */
  #photoKinds(state: IntakeState): string[] {
    return state.itemId ? this.#store.photos(state.itemId).map((photo) => photo.kind) : [];
  }

  #record(state: IntakeState, question: Question, response: string, confirmed: boolean | null): void {
    state.answers[question.id] = {
      questionId: question.id,
      question: question.ask,
      kind: question.kind,
      source: question.source,
      response,
      confirmed,
    };
  }

  #ensureItem(customer: Customer, conversationId: string, state: IntakeState, description: string): Item {
    if (state.itemId) {
      this.#store.updateItem(state.itemId, { description });
      return this.#store.item(state.itemId)!;
    }
    const item = this.#store.createItem({
      customerId: customer.id,
      conversationId,
      categorySlug: state.categorySlug!,
      variant: state.variant,
      description,
      status: 'intake',
    });
    state.itemId = item.id;
    return item;
  }

  /**
   * Where to look, for a question the customer could not answer.
   *
   * The hints live in playbook section 6 so Lukas can reword them, matched
   * on a phrase in the question so a reworded question keeps its hint. No
   * hint means the question is simply carried, which is what happened to all
   * of them before this existed.
   */
  #adviceFor(ask: string): string | null {
    // A plain question covering several checks gets every hint that applies:
    // "have all accounts been removed…?" stands for iCloud, Find My and
    // Activation Lock, and each has its own how-to-check in section 6.
    const asked = ask.toLowerCase();
    const advice = [...new Set(this.#rules.playbook.howToCheck.filter((hint) => asked.includes(hint.phrase)).map((hint) => hint.advice))];
    return advice.length ? advice.join('\n\n') : null;
  }

  #storePhoto(
    customer: Customer,
    conversationId: string,
    state: IntakeState,
    question: Pick<Question, 'photoKind'>,
    media: NonNullable<Incoming['media']>,
    readAs = '',
  ): void {
    const item = state.itemId ? this.#store.item(state.itemId)! : this.#ensureItem(customer, conversationId, state, '');
    if (!this.#store.media) return; // media storage disabled — answers still recorded
    this.#store.addPhoto({
      itemId: item.id,
      kind: question.photoKind ?? 'item',
      content: media.content,
      extension: media.extension,
      readAs,
    });
  }

  /**
   * Every after-phase question is answered: the customer is told what to
   * bring, and our team is told the details are in — with anything answered
   * "no" or "not sure" first, because those are what the visit must settle.
   * Nothing is decided here: the figure was approved, subject to the check.
   */
  #finishAfter(customer: Customer, state: IntakeState, outcome: IntakeOutcome): void {
    const item = state.itemId ? this.#store.item(state.itemId) : null;
    if (!item) return;
    const plan = this.#plan(state);
    const answers = Object.values(state.answers);
    const flagged = answers.filter((answer) => (answer.confirmed === false || answer.confirmed === null) && (answer.kind === 'confirm' || answer.kind === 'photo'));
    const missing = liveQuestions(plan, this.#photoKinds(state), state.answers).filter((question) => !question.optional && !(question.id in state.answers));
    this.#store.updateItem(item.id, { declaredDetails: state.answers });
    this.#store.saveInspection({
      itemId: item.id, stage: 'remote', results: answers,
      outstanding: [...plan.inPersonChecks.map((check) => check.text), ...missing.map((question) => question.ask)],
      complete: missing.length === 0,
    });
    // "That's everything" only when it is: a document they could not send
    // (or never answered for) is still needed, and they are the ones to bring it.
    const unsent = new Set(flagged.filter((answer) => answer.kind === 'photo' && answer.confirmed === false).map((answer) => answer.questionId));
    const gaps = customerGaps(plan.questions.filter((question) =>
      question.source === 'documents' && (unsent.has(question.id) || missing.includes(question))));
    // Then step G, straight away: the office, or we come to them.
    const booking = this.#askPlace(state, copy.allDetailsIn(gaps));
    outcome.replies.push(...booking.replies);
    outcome.buttons = booking.buttons;
    const reference = this.#referenceFor(state);
    const lines = [
      `*${reference}: the customer went ahead, and the remaining details are in.*`,
      `*Item:* ${item.description || item.category_slug}`,
      `*Customer:* ${customer.name ?? 'name not given'} (${customer.phone})`,
    ];
    if (flagged.length) lines.push('', '*Look at these first:*', ...flagged.map((answer) => `• ${answer.question.split('\n')[0]}: ${answer.response}`));
    if (missing.length) lines.push('', `*Still to come:* ${missing.map((question) => question.photoKind ?? question.id).join(', ')}`);
    lines.push('', this.#draftAgreement(item.id));
    lines.push('', 'They are choosing the final checks now: at the office, or collection. Nothing is released until the item is checked.');
    outcome.ownerMessages = [...(outcome.ownerMessages ?? []), lines.join('\n')];
  }

  #submit(customer: Customer, conversationId: string, state: IntakeState): IntakeOutcome {
    const plan = this.#plan(state);
    // An answer we gave up on is kept for the transcript but is not a
    // description, so it must not become one here either — this is the last
    // place "yes" could still have reached Lukas as "*Item:* yes".
    const described = state.unusableAnswers?.includes('item-description')
      ? ''
      : state.answers['item-description']?.response ?? '';
    const created = this.#ensureItem(customer, conversationId, state, described);
    const answers = Object.values(state.answers);
    const flagged = answers.filter((answer) => answer.confirmed === false || answer.confirmed === null).filter(
      (answer) => answer.kind === 'confirm' || answer.kind === 'photo',
    );
    // Outstanding covers both the never-answered and the answered-uselessly:
    // an item described as "yes" is exactly as unready as one not described
    // at all, and hiding that from Lukas is the part that costs money.
    const unusable = new Set(state.unusableAnswers ?? []);
    const photoKinds = this.#store.photos(created.id).map((photo) => photo.kind);
    const open = liveQuestions(plan, photoKinds, state.answers).filter(
      (question) => !question.optional && (!(question.id in state.answers) || unusable.has(question.id)),
    );
    // Missing now means missing from the price phase. The after-phase
    // questions are not gaps yet: they are asked once the figure is accepted.
    const missing = open.filter((question) => inPhase(question, 'price'));
    const afterwards = open.filter((question) => !inPhase(question, 'price'));

    this.#store.updateItem(created.id, { declaredDetails: state.answers, status: 'awaiting-approval' });
    const item = this.#store.item(created.id)!;
    this.#store.saveInspection({
      itemId: item.id,
      stage: 'remote',
      results: answers,
      outstanding: [...plan.inPersonChecks.map((check) => check.text), ...open.map((question) => question.ask)],
      complete: open.length === 0,
    });

    state.step = 'submitted';

    // "That's everything I need" only when it is. Otherwise say what is
    // still to come — the customer is the one who has to bring it.
    const stillNeeded = customerGaps(missing);
    return {
      replies: [
        stillNeeded.length ? copy.submittedWithGaps(this.#owner, stillNeeded)
          : afterwards.length ? copy.submittedForPrice(this.#owner)
            : copy.submitted(this.#owner),
      ],
      submission: {
        customer,
        item,
        conversationId,
        plan,
        answers,
        flagged,
        missing,
        photoKinds,
        requestedAmountCents: state.requestedAmountCents,
        otherItems: state.otherItems ?? [],
        replacedItems: state.replacedItems ?? [],
        statedName: state.statedName ?? null,
        afterwards,
      },
    };
  }

  /**
   * Our team approved a figure (process spec 01, step F). The conversation
   * stays open for the customer's choice — pawn it, sell it, or think about
   * it — and everything after: the remaining details, then the visit. False
   * only when there is no intake to carry on (the caller closes it).
   */
  offerMade(conversationId: string): boolean {
    const conversation = this.#store.conversationById(conversationId);
    if (!conversation?.state) return false;
    const state = JSON.parse(conversation.state) as IntakeState;
    if (!state.itemId) return false;
    state.step = 'offered';
    this.#store.saveConversationState(conversationId, state);
    return true;
  }

  /** The after-phase questions still to ask. */
  #remainingAfterFigure(state: IntakeState): Question[] {
    if (!state.categorySlug && !state.itemId) return [];
    return liveQuestions(this.#plan(state), this.#photoKinds(state), state.answers)
      .filter((question) => !inPhase(question, 'price') && !(question.id in state.answers));
  }

  /** The approval's reference, for messages to Lukas. */
  #referenceFor(state: IntakeState): string {
    const approval = state.itemId
      ? this.#store.db.prepare("SELECT id FROM approvals WHERE item_id = ? AND status = 'approved' ORDER BY rowid DESC LIMIT 1").get(state.itemId) as { id: string } | undefined
      : undefined;
    return approval ? referenceFor(approval.id) : (state.itemId ? this.#store.item(state.itemId)?.description ?? 'Application' : 'Application');
  }

  /** Whether this item can be collected: not a vehicle, where the playbook excludes them. */
  #collectable(state: IntakeState): boolean {
    const slug = state.categorySlug ?? (state.itemId ? this.#store.item(state.itemId)?.category_slug : null);
    return !(slug === 'cars' && this.#rules.playbook.collectionService.vehiclesExcluded);
  }

  /**
   * The offer is accepted: the final checks at the office, or we come to them
   * within Windhoek (Lukas, 11 December 2026 — his wording, playbook section
   * 7). Straight away: the next stage, not the next day.
   */
  #askPlace(state: IntakeState, lead?: string): IntakeOutcome {
    const replies = lead ? [lead] : [];
    const website = this.#rules.playbook.website;
    if (!this.#collectable(state)) {
      // A vehicle: the office only, as a walk-in (playbook section 12).
      return this.#walkIn(state, [...replies, website.acceptedOfferVehicle]);
    }
    state.step = 'place';
    return { replies: [...replies, website.acceptedOffer, visitCopy.whichPlace], buttons: PLACE_BUTTONS };
  }

  #choosePlace(state: IntakeState, text: string): IntakeOutcome {
    const said = text.trim().toLowerCase();
    if (/come to (me|my|us|our)|collect|fetch|pick (it )?up|my (place|house|home|work|office)|at home/.test(said)) {
      state.step = 'collection-fee';
      return { replies: [this.#feeQuote()], buttons: YES_NO_BUTTONS };
    }
    if (/bring|office|come in|i'?ll come|i will come|shop|drop (it )?off/.test(said)) {
      return this.#walkIn(state);
    }
    return { replies: [visitCopy.whichPlace], buttons: PLACE_BUTTONS };
  }

  /**
   * The office takes walk-ins during opening hours: no appointment, no time
   * asked for (Lukas, 11 December 2026; playbook section 12, step 6). The
   * customer is told where and when we are open and what to bring, and
   * Lukas is told they will come in. Nothing is booked, so nothing is
   * reminded: they come when it suits them.
   */
  #walkIn(state: IntakeState, lead: string[] = []): IntakeOutcome {
    state.place = 'office';
    state.step = 'walk-in';
    delete state.visitDay;
    const shop = this.#rules.playbook.shop;
    const reference = this.#referenceFor(state);
    const bring = state.itemId ? whatToBring(this.#store, this.#rules, state.itemId) : [];
    const customer = state.itemId
      ? this.#store.db.prepare('SELECT c.name FROM items i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?').get(state.itemId) as { name: string | null } | undefined
      : undefined;
    if (state.itemId) {
      this.#store.audit({ actor: 'customer', action: 'visit.walk_in', entity: 'item', entityId: state.itemId, details: { choice: state.choice ?? 'pawn' } });
    }
    return {
      replies: [...lead, visitCopy.walkIn({ address: shop.address, hours: openingHoursText(shop), reference, bring })],
      ownerMessages: [`${reference}: ${customer?.name ?? 'the customer'} will bring it to the office during opening hours to *${state.choice ?? 'pawn'}* it. A walk-in, no appointment. *RECEIVED ${reference}* when it arrives.`],
    };
  }

  /** A message after the walk-in details: collection instead, or the details again. */
  #walkInReply(state: IntakeState, text: string): IntakeOutcome {
    const said = text.trim().toLowerCase();
    if (this.#collectable(state) && /come to (me|my|us|our)|collect|fetch|pick (it )?up|at home/.test(said)) {
      state.step = 'collection-fee';
      return { replies: [this.#feeQuote()], buttons: YES_NO_BUTTONS };
    }
    const shop = this.#rules.playbook.shop;
    return { replies: [visitCopy.walkInAgain(shop.address, openingHoursText(shop), this.#referenceFor(state), this.#collectable(state))] };
  }

  /** The fee from the playbook (section 9), quoted before anything is booked. */
  #feeQuote(): string {
    const service = this.#rules.playbook.collectionService;
    return visitCopy.collectionFee(formatAmount(service.feeCents), service.largestItem);
  }

  #confirmFee(state: IntakeState, text: string): IntakeOutcome {
    const answer = readConfirmation(text);
    if (answer === 'yes') {
      state.step = 'collection-address';
      return { replies: [visitCopy.askAddress] };
    }
    if (answer === 'no') {
      return this.#walkIn(state, [visitCopy.collectionDeclined]);
    }
    return { replies: [this.#feeQuote()], buttons: YES_NO_BUTTONS };
  }

  #takeAddress(state: IntakeState, text: string): IntakeOutcome {
    const address = text.trim();
    if (address.length < 4) return { replies: [visitCopy.askAddress] };
    state.collectionAddress = address;
    state.place = 'collection';
    if (state.itemId) {
      this.#store.audit({ actor: 'customer', action: 'collection.fee_confirmed', entity: 'item', entityId: state.itemId,
        details: { feeCents: this.#rules.playbook.collectionService.feeCents } });
    }
    return this.#askDay(state);
  }

  /**
   * The draft agreement, prepared from the approved figure ahead of the final
   * checks so it is ready the moment the item passes (playbook section 5,
   * 11 December 2026). Built and checked, not issued: nothing is numbered,
   * stored or sent, and the signable agreement is still created only by
   * *RELEASE*, after receipt and inspection.
   */
  #draftAgreement(itemId: string): string {
    const approval = this.#store.db.prepare("SELECT approved_loan_cents FROM approvals WHERE item_id = ? AND status = 'approved' ORDER BY rowid DESC LIMIT 1").get(itemId) as { approved_loan_cents: number | null } | undefined;
    const item = this.#store.item(itemId);
    if (!approval?.approved_loan_cents || !item) return '*Draft agreement:* not prepared. There is no approved figure on this item.';
    try {
      const customer = this.#store.db.prepare('SELECT id, phone, name, id_number FROM customers WHERE id = ?').get(item.customer_id) as
        { id: string; phone: string; name: string | null; id_number: string | null };
      const draft = buildContract({ number: 'DRAFT', customer, item, principalCents: approval.approved_loan_cents, startDate: businessDate(this.#now()) }, this.#rules);
      return `*Draft agreement prepared:* ${formatAmount(draft.terms.principalCents)} at ${draft.terms.ratePct}% over ${draft.terms.termDays} days, ` +
        `${formatAmount(draft.terms.totalDueCents)} due. It is issued for signing only after *RECEIVED*, the final checks and your *RELEASE*.`;
    } catch (error) {
      return `*Draft agreement:* could not be prepared (${(error as Error).message}). It is still made at *RELEASE*.`;
    }
  }

  /**
   * The next two days the shop is open, from the playbook header (spec 01,
   * step G) — today first when there is time. Never a closed day or a listed
   * public holiday.
   */
  #askDay(state: IntakeState, lead?: string): IntakeOutcome {
    const now = this.#now();
    const days = nextOpenDays(this.#rules.playbook.shop, now);
    state.step = 'booking-day';
    state.offeredDays = days;
    delete state.visitDay;
    const ask = visitCopy.askDay(days.map((day) => dayLabel(day, now)), state.place ?? 'office');
    return {
      replies: lead ? [lead, ask] : [ask],
      buttons: days.map((day) => ({ id: `visit-day-${day}`, title: dayButton(day, now) })),
    };
  }

  #askTime(day: string, place: VisitPlace = 'office'): string {
    const hours = hoursOn(this.#rules.playbook.shop, day);
    return visitCopy.askTime(onDay(day, this.#now()), hours ? hoursText(hours) : '', place);
  }

  #bookingDay(state: IntakeState, conversationId: string, text: string): IntakeOutcome {
    const now = this.#now();
    // Offered days that have since passed are offered again, fresh.
    if (!state.offeredDays?.length || state.offeredDays.some((day) => day < businessDate(now))) return this.#askDay(state);
    const day = readDay(text, state.offeredDays, now);
    if (!day) {
      return {
        replies: [visitCopy.askDayAgain(state.offeredDays.map((offered) => dayLabel(offered, now)))],
        buttons: state.offeredDays.map((offered) => ({ id: `visit-day-${offered}`, title: dayButton(offered, now) })),
      };
    }
    state.visitDay = day;
    state.step = 'booking-time';
    // "Tomorrow at 10" settles both at once.
    const time = readTime(withoutDates(text));
    if (time) return this.#bookingTime(state, conversationId, time);
    return { replies: [this.#askTime(day, state.place)] };
  }

  #bookingTime(state: IntakeState, conversationId: string, text: string): IntakeOutcome {
    const shop = this.#rules.playbook.shop;
    const day = state.visitDay;
    if (!day) return this.#askDay(state);
    const time = readTime(text);
    if (!time) return { replies: [this.#askTime(day, state.place)] };
    const hours = hoursOn(shop, day);
    const label = onDay(day, this.#now());
    if (!hours || !withinHours(shop, day, time)) return { replies: [visitCopy.outsideHours(label, hours ? hoursText(hours) : '')] };
    const at = atLocal(day, time);
    if (at.getTime() < this.#now().getTime() + 15 * 60_000) {
      return { replies: [`That's a little soon. What time later ${label} suits you? We're open ${hoursText(hours)}.`] };
    }
    return this.#book(state, conversationId, at);
  }

  /** The visit is agreed: record it, confirm it, tell Lukas. */
  #book(state: IntakeState, conversationId: string, at: Date): IntakeOutcome {
    const itemId = state.itemId!;
    const approval = this.#store.db.prepare("SELECT id FROM approvals WHERE item_id = ? AND status = 'approved' ORDER BY rowid DESC LIMIT 1").get(itemId) as { id: string } | undefined;
    const collection = state.place === 'collection';
    const feeCents = this.#rules.playbook.collectionService.feeCents;
    new VisitBook(this.#store, this.#now).book({
      itemId, conversationId, approvalId: approval?.id ?? null, choice: state.choice ?? 'pawn', at,
      place: collection ? 'collection' : 'office', address: collection ? state.collectionAddress ?? null : null, feeCents: collection ? feeCents : null,
    });
    state.step = 'booked';
    delete state.visitDay;
    const shop = this.#rules.playbook.shop;
    const visit = describeVisit(shop, at, this.#now());
    const reference = this.#referenceFor(state);
    const customer = this.#store.db.prepare('SELECT c.name FROM items i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?').get(itemId) as { name: string | null } | undefined;
    const who = customer?.name ?? 'the customer';
    const bring = whatToBring(this.#store, this.#rules, itemId);
    if (collection) {
      return {
        replies: [visitCopy.collectionConfirmation({
          when: visit.when, time: visit.time, address: state.collectionAddress ?? 'your address', fee: formatAmount(feeCents), reference, bring,
        })],
        ownerMessages: [
          `${reference}: *collection*. ${who} wants us to come ${visit.when} at about ${visit.time} to *${state.choice ?? 'pawn'}* it.\n` +
          `*Where:* ${state.collectionAddress ?? 'not given'}\n*Fee:* ${formatAmount(feeCents)}, quoted and confirmed by the customer.\n` +
          `Final checks there; the item comes back to be received. Reminders go out on their own; *RECEIVED ${reference}* stops them.`,
        ],
      };
    }
    return {
      replies: [visitCopy.confirmation({ when: visit.when, time: visit.time, hours: visit.hours, address: shop.address, reference, bring })],
      ownerMessages: [`${reference}: ${who} is coming in ${visit.when} at about ${visit.time} to *${state.choice ?? 'pawn'}* it. Reminders go out on their own; *RECEIVED ${reference}* when they arrive stops them.`],
    };
  }

  /**
   * A message while a visit is booked. "On my way" gets a "see you soon"; a
   * new day or time moves the visit and restarts the reminders (spec rule 4:
   * a reply always resets the plan); after a missed visit, anything starts
   * the rebooking.
   */
  #booked(state: IntakeState, conversationId: string, text: string): IntakeOutcome {
    const visits = new VisitBook(this.#store, this.#now);
    const visit = state.itemId ? visits.current(state.itemId) : null;
    if (!visit) return this.#askDay(state);
    const now = this.#now();
    const said = text.trim().toLowerCase();

    const days = nextOpenDays(this.#rules.playbook.shop, now);
    const day = readDay(said, days, now);
    // Only a reply that names a time moves it — "I'm 5 minutes away" is not 17:00.
    const namesTime = /\b(at|around|about|by)\s+\d|\d\s*(am|pm|a\.m|p\.m)\b|\d[:h.]\d{2}|^\d{1,2}$/.test(said);
    const time = namesTime ? readTime(withoutDates(said)) : null;
    if (day) {
      state.visitDay = day;
      state.step = 'booking-time';
      state.offeredDays = days;
      return time ? this.#bookingTime(state, conversationId, time) : { replies: [this.#askTime(day, state.place)] };
    }
    if (time && visit.status === 'booked') {
      // A new time on the same day.
      state.visitDay = businessDate(new Date(visit.visit_at));
      state.step = 'booking-time';
      return this.#bookingTime(state, conversationId, time);
    }
    if (visit.status === 'missed') return this.#askDay(state);
    if (readConfirmation(said) === 'yes' || /on (my|the) way|coming|omw/.test(said)) return { replies: [visitCopy.onTheWay] };
    if (/can'?t|cannot|change|another|different|later|reschedul|move|not able/.test(said)) return this.#askDay(state);
    const current = describeVisit(this.#rules.playbook.shop, new Date(visit.visit_at), now);
    return { replies: [visitCopy.stillBooked(current.when, current.time)] };
  }
}

/**
 * Distinguishes "how much will you give me?" from a description that happens to
 * mention money ("bought it for 8000, mint condition"): a price question either
 * ends in a question mark or arrives where a description isn't expected.
 */
/**
 * Which variant a message names, if any. Used both when the variant is asked
 * for and when it was volunteered before being asked.
 */
function matchVariant(variants: { variant: string | null }[], text: string): string | null {
  for (const group of variants) {
    if (group.variant && new RegExp(`\\b${group.variant}\\b`, 'i').test(text)) return group.variant;
  }
  return null;
}

function isAskingForAPrice(text: string, question: Question): boolean {
  if (!ASKING_PRICE.test(text)) return false;
  return text.trim().endsWith('?') || question.kind !== 'text';
}

/** Changes whenever the application moves: a step, an answer, the item, the name. */
function progressMark(state: IntakeState): string {
  return JSON.stringify([
    state.step, state.knownName ?? null, state.categorySlug, state.variant, state.itemId,
    Object.keys(state.answers).length, state.answers['item-description']?.response ?? null,
  ]);
}

/**
 * A conversation starts by asking who this is, unless we already know. A
 * returning customer should never have to introduce themselves twice.
 */
export function initialState(knownName?: string | null): IntakeState {
  return {
    step: knownName ? 'category' : 'name',
    greeted: false,
    itemId: null,
    categorySlug: null,
    variant: null,
    answers: {},
    requestedAmountCents: null,
  };
}

/**
 * Reads a name out of whatever they typed. People answer "Aina", "it's
 * Aina", "my name is Aina Shipanga", or a whole sentence about their phone.
 */
/**
 * Is this actually a description of an item?
 *
 * The bar is deliberately low — people type "ps5 1tb" and that is plenty — but
 * it has to stop a bare confirmation or a sentence about something else
 * becoming the thing we ask the valuer to price. Two signals, either of which
 * is enough: a model number, or three words that are not filler.
 */
function describesAnItem(text: string): boolean {
  const trimmed = text.trim();

  // "yes", "ok", "not sure" — an answer to a different question.
  if (readConfirmation(trimmed) !== null) return false;

  // A digit almost always means a model, a size or a year: "iPhone 15",
  // "55 inch", "ps5", "2016 Polo".
  if (/\d/.test(trimmed) && /[a-z]/i.test(trimmed)) return true;

  const words = trimmed
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 1 && !DESCRIPTION_FILLER.has(word));

  return words.length >= 3;
}

/**
 * Without the AI, a message counts as the full description only when it goes
 * past the model to a size, a year or the condition: "Galaxy S25 Ultra, 512GB,
 * perfect condition" or "Toyota Hilux 2016". "iPhone 14" names the model and
 * is still asked for the rest.
 */
const COMPLETE_DESCRIPTION =
  /\b\d+\s?(gb|tb|inch|inches|"|km|kms|kilometres|kilometers)\b|\b(19|20)\d{2}\b|\b(condition|scratch(es|ed)?|crack(ed|s)?|mint|brand new|used|working|dent(s|ed)?)\b/i;

/** Words that pad a sentence without saying anything about the item. */
const DESCRIPTION_FILLER = new Set([
  'the', 'and', 'but', 'for', 'with', 'have', 'has', 'had', 'its', 'it', 'is',
  'are', 'was', 'this', 'that', 'my', 'me', 'you', 'your', 'want', 'need',
  'just', 'only', 'also', 'please', 'can', 'could', 'would', 'will', 'dont',
  'not', 'any', 'some', 'very', 'really', 'today', 'now', 'cash', 'money',
  'papers', 'receipt', 'thanks', 'thank', 'hello', 'okay', 'sure',
]);

/** "the manager" → "The manager", for the start of a sentence. */
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "I don't have it", "not yet", "I'll bring it" — an honest answer, not a dodge. */
const HAVENT_GOT_IT =
  /\b(don'?t have|do not have|haven'?t got|have not got|haven'?t been|have not been|not yet|no receipt|no papers|lost it|can'?t find|cannot find|i'?ll bring|will bring|bring it|later|tomorrow|next week)\b/i;

function haventGotIt(text: string): boolean {
  return HAVENT_GOT_IT.test(text);
}

/** "the police declaration", for a sentence about what is still to come. */
/** What the customer still has to provide, in their words, declaration as the fallback. */
function customerGaps(missing: Question[]): string[] {
  const kinds = new Set(missing.map((question) => question.photoKind));
  const lines: string[] = [];
  for (const question of missing) {
    if (question.kind === 'photo') {
      if (question.photoKind === 'police-declaration' && kinds.has('ownership')) continue;
      if (question.photoKind === 'ownership' && kinds.has('police-declaration')) {
        lines.push('proof that the item is yours (receipt, invoice or proof of payment). Only if you have none: a police declaration');
        continue;
      }
      lines.push(documentName(question));
    } else {
      lines.push(`an answer to: ${question.ask.split('\n')[0]!.replace(/\s*Reply.*$/i, '').trim()}`);
    }
  }
  return lines;
}

/** Days since an ISO time, or null. */
function idleDays(at: string | null, now: Date): number | null {
  if (!at) return null;
  const ms = now.getTime() - Date.parse(at);
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

/**
 * After this many days, an unfinished conversation is confirmed before it is
 * carried on — the item may be sold, the phone lent to somebody else.
 */
const STALE_DAYS = 3;

const REPLACE_WORDS = /\b(instead|replace|rather|only the|not the|forget|swap|change (it|to)|just the)\b/i;
const ALSO_WORDS = /\b(both|as well|also|too|and the|another|second|separate)\b/i;
const CONTINUE_WORDS = /^\s*(yes|yeah|yep|ja|sure|ok(ay)?|carry on|continue|same|that one|the same|go ahead)\b/i;
const NEW_WORDS = /\b(something else|new|different|another|no\b|not that)/i;
const GREETING_ONLY = /^\s*(hi+|hello+|hey+|hallo|howzit|good (morning|afternoon|evening)|morning|afternoon|evening)( there)?[\s!.,]*$/i;

/** "Sorry about that, James — noted." before whatever comes next. */
function withOpener(opener: string | null, outcome: IntakeOutcome): IntakeOutcome {
  return opener ? { ...outcome, replies: [opener, ...outcome.replies] } : outcome;
}

function firstName(name: string, keepCase = false): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return keepCase ? first : first.toLowerCase();
}

/** "Toyota Hilux 2016 2.4 GD-6, 182,000 km, small dent" → "Toyota Hilux 2016 2.4 GD-6". */
function shortItem(description: string): string {
  const first = description.split(/[,;\n]/)[0]!.trim();
  return (first.length > 60 ? `${first.slice(0, 57)}…` : first) || 'item';
}

function documentName(question: Question): string {
  const names: Record<string, string> = {
    item: 'a photo of the item',
    box: 'a photo of the box',
    id: 'a copy of your ID',
    ownership: 'your proof of ownership',
    'police-declaration': 'the police declaration',
  };
  return names[question.photoKind ?? 'item'] ?? 'that document';
}

/** They are telling us a name on purpose, not just happening to start with "I". */
const NAME_LEAD_IN = /\b(my name is|name'?s|i'?m|i am|it'?s|this is|call me)\b/i;

function readName(text: string): string | null {
  // A question is not a name. "I said are you hiring" was filed as a customer
  // called "I Said Are", which is both useless and faintly insulting to greet
  // somebody by next time.
  if (/\?\s*$/.test(text.trim())) return null;
  if (/^\s*(are|is|was|do|does|did|can|could|will|would|what|where|when|why|how|who|which|whose)\b/i.test(text)) {
    return null;
  }
  if (/^\s*i\s+(said|asked|told|want|need|have)\b/i.test(text)) return null;

  const cleaned = text
    .replace(/^(hi|hello|hey|good (morning|afternoon|evening))\b[,.!\s]*/i, '')
    .replace(/^(it'?s|this is|i'?m|i am|my name is|name is|call me)\b[\s:]*/i, '')
    .trim();

  // Take the opening words only: "Aina, I want to pawn my phone" is a name
  // followed by business, and the business is handled by the next step.
  const words = cleaned.split(/[,.;!?\n]/)[0]!.trim().split(/\s+/).filter(Boolean).slice(0, 3);
  const name = words.join(' ').replace(/[^\p{L}\p{M}'\- ]/gu, '').trim();

  if (name.length < 2 || name.length > 60) return null;
  // Whether this is an item rather than a person is not decided here: the
  // caller asks the playbook, so the category words live in one place.
  return name.replace(/\b\p{Ll}/gu, (letter) => letter.toUpperCase());
}

/**
 * The words in a message that could name an item: words with a letter in
 * them, minus the everyday ones and units. "182 000 km" has none, so an
 * answer is never mistaken for a new item; "the Acer" has "acer".
 */
function itemWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((word) => /[a-z]/.test(word) && word.length >= 2)
    .filter((word) => !/^\d+(gb|tb|mb|km|kms|inch|in|mm|cm|mah|w|hz)$/.test(word))
    .filter((word) => !ITEM_STOP_WORDS.has(word));
}

const ITEM_STOP_WORDS = new Set((
  'the a an my it its it\'s is was this that these those one ones with and or but for to of on in at from yes yeah yep ja ' +
  'no not ok okay sure hi hello hey hallo morning afternoon evening good great fine thanks thank you please ' +
  'something else new different another thing other same carry continue go ahead want wanna would like ' +
  'pawn sell sale loan money cash i im i\'m me we us our your have has had got get am are be been do does did ' +
  'still about now instead also too just only what which how when where why who there here then than so very ' +
  'phone phones laptop laptops tv tvs television car cars console consoles item items gb tb km kms inch ' +
  'condition scratch scratches small big old box charger working works battery health storage black white blue red silver grey gray gold'
).split(/\s+/));

/** "a" or "an" before an item name, by its first letter: "an Acer Aspire 5", "a VW Polo". */
function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}
