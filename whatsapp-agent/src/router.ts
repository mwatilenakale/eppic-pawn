/**
 * Routes an inbound WhatsApp message to the right half of the system: the
 * intake conversation for customers, the approval workflow for Lukas.
 *
 * The two are kept strictly apart. A customer's message can never be read as a
 * decision, and Lukas's decision is the only thing that produces a figure for
 * a customer.
 */

import type { Rules } from './playbook/index.ts';
import type { Store, User } from './store/index.ts';
import { ARRANGING_STEPS, IntakeAgent, initialState, OFFER_BUTTONS, type IntakeState, type IntakeSubmission } from './intake/agent.ts';
import { VisitBook } from './visits/index.ts';
import { VisitReminders } from './visits/reminders.ts';
import { CategoryGate, parseCategoryReply, type CategoryDecisionResult } from './intake/unknown.ts';
import { OTHER } from './intake/questions.ts';
import { HandoverDesk, detectHandover, parseHandoverCommand, type Handover } from './intake/handover.ts';
import { Forfeiture, parseForfeitCommand } from './book/forfeit.ts';
import { Extensions, parseExtendCommand } from './book/extend.ts';
import { Repayments, parseRepayCommand } from './book/repay.ts';
import { ApprovalWorkflow, ARRANGE_A_TIME, GO_AHEAD } from './approval/index.ts';
import type { Conversation, Customer } from './store/index.ts';
import type { MarketEstimate } from './valuation.ts';
import type { ContractService, SignedContract } from './contract/index.ts';
import { parseDuplicateReply, type CustomerDirectory } from './customers/directory.ts';
import {
  Book,
  parseBookCommand,
  renderSummary,
  renderDue,
  renderOverdue,
  renderHistory,
  renderCustomerChoices,
  type BookCommand,
} from './book/index.ts';
import { metaTimestampToIso, normalizePhone, samePhone, type InboundEvent } from './whatsapp/webhook.ts';
import { applicationNotice, applicationsToTell, markApplicationTold } from './web/applications.ts';
import { ValueReviews, windowOpen, type ReviewRow } from './web/value-review.ts';
import { can } from './staff/access.ts';
import { parseReceivedCommand, recordReceipt } from './intake/received.ts';
import { InspectionQueue } from './inspection/queue.ts';
import { referenceFor } from './reference.ts';
import { ReleaseGate, parseReleaseCommand } from './approval/release.ts';
import { AgreedFigure, parseAgreedCommand } from './approval/agreed.ts';
import { approvalButtons, parseApprovalButton, askAmount, askReason, referenceOfAsk, openAskQuestions, askedWhichOne, whichOneMessage, isBareAmount, readsAsReason, ASK_OPEN_MS, type OpenAskQuestion } from './approval/buttons.ts';
import { MOST_REPLY_BUTTONS, REPLY_BUTTON_BODY_LIMIT, REPLY_BUTTON_TITLE_LIMIT, WindowAwareTransport, type WhatsAppTransport, type OutboundMessage } from './whatsapp/transport.ts';
import { Collections } from './book/collections.ts';
import { QuoteService } from './valuator/quotes.ts';
import type { EstimateInput } from './valuator/prompt.ts';
import { measuredDetails } from './valuator/condition.ts';
import { evidenceFormat, validateDownloadedEvidence, validateVoiceNote, VOICE_FALLBACK, VOICE_UNCLEAR, MEDIA_FALLBACK } from './whatsapp/media.ts';
import type { ConversationBrain, TurnRecord } from './brain/index.ts';
import { DOCUMENT_PHOTO_KINDS, isEvidencePhoto } from './brain/prompt.ts';
import { log, logError, redactPhone } from './log.ts';
import { StaffAssistant, HUMAN_ACTIVE_MS } from './staff/assistant.ts';
import { StaffMemoryTransport } from './staff/memory.ts';
import { isNaturalSentence } from './staff/natural.ts';
import { parseOwnerReply } from './approval/index.ts';

/**
 * Supplies market estimates for the valuation engine. Optional: with none
 * configured, Lukas is asked for the amount instead of the system inventing
 * one.
 */
export interface Valuator {
  estimate(input: EstimateInput): Promise<MarketEstimate[]>;
}

export interface RouterOptions {
  store: Store;
  rules: Rules;
  transport: WhatsAppTransport;
  ownerPhone: string;
  /** The website's address, for the link to a value check in a customer's message. */
  publicBaseUrl?: string;
  ownerName?: string;
  valuator?: Valuator;
  quotes?: QuoteService;
  /** Issues the agreement once Lukas approves. Omit to skip contracts. */
  contracts?: ContractService;
  /** Checks a newly identified customer against everyone already known. */
  directory?: CustomerDirectory;
  /**
   * The conversation AI. Optional: without it every reply is the scripted
   * one, exactly as before it existed.
   */
  brain?: ConversationBrain | null;
  /** Called with anything that goes wrong while handling one message. */
  onError?: (error: unknown, event: InboundEvent) => void;
  /** Overrides "today" for the book queries. Tests only. */
  clock?: () => Date;
}

export class AgentRouter {
  /** Callable by the future scheduler; construction never starts a timer. */
  readonly collections: Collections;
  readonly visitReminders: VisitReminders;
  readonly #store: Store;
  readonly #transport: WhatsAppTransport;
  readonly #intake: IntakeAgent;
  readonly #approvals: ApprovalWorkflow;
  /** Website value checks waiting on Lukas's verification (web/value-review.ts). */
  readonly #reviews: ValueReviews;
  readonly #ownerPhone: string;
  readonly #owner: User;
  readonly #valuator: Valuator | null;
  readonly #quotes: QuoteService;
  readonly #customerQueues = new Map<string, Promise<void>>();
  /** Website checks being sent to Lukas right now, so none goes twice. */
  readonly #notifying = new Set<string>();
  readonly #rules: Rules;
  readonly #contracts: ContractService | null;
  readonly #directory: CustomerDirectory | null;
  readonly #book: Book;
  readonly #gate: CategoryGate;
  readonly #desk: HandoverDesk;
  /** What customers call whoever decides — "the manager", from the playbook. */
  readonly #ownerLabel: string;
  /** The inspection queue and the second gate (docs/tasks/002). */
  readonly #inspections: InspectionQueue;
  readonly #release: ReleaseGate;
  /** AGREED — the figure settled after a haggle (plan T6). */
  readonly #agreed: AgreedFigure;
  readonly #forfeiture: Forfeiture;
  readonly #extensions: Extensions;
  readonly #repayments: Repayments;
  readonly #onError: (error: unknown, event: InboundEvent) => void;
  readonly #brain: ConversationBrain | null;
  readonly #assistant: StaffAssistant;
  readonly #clock: () => Date;
  /** The kinds of detail photo the playbook asks for, to tell evidence from appearance. */
  readonly #detailPhotos: Map<string, { kind: string }[]>;

  constructor(options: RouterOptions) {
    this.#store = options.store;
    this.#rules = options.rules;
    const onFailure = (message: OutboundMessage, error: Error) => this.#deliveryFailure(message, error);
    // Every message to Lukas or staff is remembered, with the customer it was
    // about, so their replies can be read against it (staff/memory.ts).
    this.#transport = new StaffMemoryTransport(new WindowAwareTransport(options.transport, {
      lastInboundAt: (phone) => options.store.lastInboundAt(phone), clock: options.clock, onFailure,
    }), options.store);
    this.collections = new Collections(options.store, options.rules, options.transport, { clock: options.clock, onFailure });
    this.#intake = new IntakeAgent(options.store, options.rules, options.clock);
    // Visit reminders through the same window-aware path as every other
    // customer message (spec 01, reminder plan). The server starts its timer.
    this.visitReminders = new VisitReminders(options.store, this.#transport, options.clock);
    this.#approvals = new ApprovalWorkflow(options.store, options.rules);
    this.#reviews = new ValueReviews(options.store, options.rules, { clock: options.clock, publicBaseUrl: options.publicBaseUrl });
    this.#ownerPhone = options.ownerPhone;
    this.#owner = options.store.ensureUser({
      name: options.ownerName ?? 'Lukas',
      phone: options.ownerPhone,
      role: 'owner',
    });
    this.#valuator = options.valuator ?? null;
    this.#quotes = options.quotes ?? new QuoteService(options.store, options.rules, this.#valuator);
    this.#contracts = options.contracts ?? null;
    this.#directory = options.directory ?? null;
    // Two different numbers, and it has to be two. The shop's number is the one
    // registered on the Cloud API and published to customers; OWNER_PHONE is
    // the phone in Lukas's pocket that approvals arrive on. If they are the
    // same, the agent is trying to message itself: Meta will not deliver it, no
    // approval ever arrives, and every customer message looks like it came from
    // the owner. Better to refuse to start than to run looking fine.
    if (samePhone(options.ownerPhone, options.rules.playbook.whatsapp)) {
      throw new Error(
        `OWNER_PHONE (${options.ownerPhone}) is the same number as the shop's WhatsApp in ${options.rules.playbook.path}. ` +
          "The shop's number is the one registered with Meta; OWNER_PHONE must be your own separate phone.",
      );
    }

    this.#book = new Book(options.store, { clock: options.clock });
    this.#gate = new CategoryGate(options.store, options.rules);
    this.#desk = new HandoverDesk(options.store);
    this.#ownerLabel = options.rules.playbook.ownerLabel;
    this.#inspections = new InspectionQueue(options.store, options.rules);
    this.#release = new ReleaseGate(options.store, options.rules);
    this.#agreed = new AgreedFigure(options.store, options.rules);
    this.#forfeiture = new Forfeiture(options.store, options.rules, this.#book);
    this.#extensions = new Extensions(options.store, options.rules, this.#book, this.#valuator);
    this.#repayments = new Repayments(options.store, options.rules, this.#book);
    this.#onError = options.onError ?? ((error) => console.error('[agent]', error));
    this.#brain = options.brain ?? null;
    this.#clock = options.clock ?? (() => new Date());
    this.#detailPhotos = options.rules.playbook.detailPhotos;
    this.#assistant = new StaffAssistant({
      store: options.store,
      rules: options.rules,
      brain: this.#brain,
      resumePrompt: (phone) => this.#intake.resumePrompt(phone),
      answerBook: (command, user) => {
        const query = parseBookCommand(command);
        return query ? this.#answer(query, user) : null;
      },
      ownerName: options.ownerName ?? 'Lukas',
      clock: options.clock,
    });
  }

  /** A notice for the owner from elsewhere in the system (spend alerts). Never throws. */
  async notifyOwner(body: string): Promise<void> {
    await this.#safeSend(this.#ownerPhone, body);
  }

  /**
   * A website value check needs Lukas (playbook section 12, step 3): the
   * proposed figure, the one-tap buttons, then the customer's photos. Kind
   * 'other', not 'approval', so a bare "OK" afterwards is never read as a
   * decision on anything — these need the reference or a button.
   */
  async valueReviewOpened(reviewId: string): Promise<void> {
    const review = this.#reviews.get(reviewId);
    if (!review || this.#notifying.has(reviewId)) return;
    this.#notifying.add(reviewId);
    try { await this.#sendReviewToOwner(review); }
    finally { this.#notifying.delete(reviewId); }
  }

  /**
   * A customer pressed "Send for review" on the website (Lukas, 21 December
   * 2026). Words only, so outside his 24-hour window the template says it all.
   * Kind 'other' and no command in it: a bare "OK" afterwards decides nothing.
   * A failed send stays due and goes when he next writes. Never throws.
   */
  async applicationSubmitted(applicationId: string): Promise<void> {
    const key = `application:${applicationId}`;
    if (this.#notifying.has(key)) return;
    this.#notifying.add(key);
    try {
      // Again if the customer changed something and sent it while this was going out.
      for (let notice = applicationNotice(this.#store, this.#rules, applicationId); notice; notice = applicationNotice(this.#store, this.#rules, applicationId)) {
        await this.#transport.sendText({ to: this.#ownerPhone, body: notice.body, kind: 'other' });
        markApplicationTold(this.#store, applicationId, notice.due);
      }
    } catch (error) { logError('web_application.owner_not_reached', error); }
    finally { this.#notifying.delete(key); }
  }

  /**
   * Website checks and applications whose message never reached Lukas, sent again now that he
   * has written and the window is open. Not while he is part-way through
   * answering a button's question: his next message is the answer to that.
   */
  async #resendUndeliveredReviews(): Promise<void> {
    const last = this.#store.lastStaffMessageOut(this.#owner.id)?.kind;
    if (last === 'ask-amount' || last === 'ask-reason') return;
    // Open amount/reason questions also block the resend: after a reply to
    // one, the Which one? message is the last thing sent, so the older guard
    // above no longer sees the open questions. A question closed by a
    // decision or a cancellation is not open; #openAsk derives that from
    // the stored decisions and cancellations. Only asks inside
    // ASK_OPEN_MS are considered, so trimming the scan window is safe.
    const since = new Date(this.#clock().getTime() - ASK_OPEN_MS).toISOString();
    const asks = this.#store.db.prepare(
      "SELECT body, kind, at FROM staff_messages WHERE user_id = ? AND direction = 'out' AND kind IN ('ask-amount', 'ask-reason') AND at >= ? ORDER BY at, rowid",
    ).all(this.#owner.id, since) as { body: string; kind: string; at: string }[];
    const candidates = openAskQuestions(asks, this.#clock().getTime());
    if (this.#openAsk(candidates).length > 0) return;
    for (const review of this.#reviews.pending()) {
      if (!review.owner_notified_at) { await this.valueReviewOpened(review.id); continue; }
      const delivered = this.#reviews.ownerDelivery(review);
      if (!delivered) continue;
      const [{ n }] = this.#store.db.prepare('SELECT COUNT(*) AS n FROM value_check_photos WHERE check_id = ? AND discarded_at IS NULL')
        .all(review.check_id) as [{ n: number }];
      if (!delivered.buttons || delivered.photosSent < (n ?? 0)) await this.valueReviewOpened(review.id);
    }
    for (const id of applicationsToTell(this.#store)) await this.applicationSubmitted(id);
  }

  async #sendReviewToOwner(review: ReviewRow): Promise<void> {
    const photos = this.#store.db.prepare('SELECT media_path FROM value_check_photos WHERE check_id = ? AND discarded_at IS NULL ORDER BY created_at')
      .all(review.check_id) as { media_path: string }[];
    // What has already reached him, recorded part by part (migration 36), so
    // a failure is retried as only the missing parts — the text is never
    // repeated, and a restart loses nothing. Null (an old row, or the text
    // never arrived) means the text goes first, as before.
    const delivered = this.#reviews.ownerDelivery(review);
    if (!review.owner_notified_at) {
      try {
        await this.#transport.sendText({ to: this.#ownerPhone, body: this.#reviews.ownerMessage(review, photos.length), kind: 'other' });
      } catch (error) {
        // Left unmarked, so it goes again when he next writes.
        logError('value_review.owner_not_reached', error);
        return;
      }
      // Outside his 24-hour window only the words go, as a template: the photos
      // and buttons cannot. Left unmarked, so all of it goes once he writes.
      if (!windowOpen(this.#store, this.#ownerPhone, this.#clock())) return;
      this.#reviews.markOwnerNotified(review.id);
      // The text has arrived; record the starting point for the parts that
      // follow, so a failure on both buttons and the first photo still leaves
      // a delivery record (and NULL stays reserved for pre-migration rows).
      this.#reviews.recordOwnerDelivery(review.id, { buttons: false, photosSent: 0 });
    }
    // The words are with him. From here each part is recorded as it lands, so
    // only what is missing is sent next time he writes.
    const progress = delivered ?? { buttons: false, photosSent: 0 };
    let buttonsDone = progress.buttons;
    let photosSent = progress.photosSent;
    if (!buttonsDone) {
      if (this.#transport.sendButtons) {
        const { body, buttons } = approvalButtons(review.reference, review.proposed_loan_cents);
        try {
          await this.#transport.sendButtons({ to: this.#ownerPhone, body, buttons, kind: 'other' });
          buttonsDone = true;
          this.#reviews.recordOwnerDelivery(review.id, { buttons: true, photosSent });
        } catch (error) { logError('value_review.buttons_not_sent', error); }
      } else {
        buttonsDone = true;
        this.#reviews.recordOwnerDelivery(review.id, { buttons: true, photosSent });
      }
    }
    if (!this.#transport.sendImage || !this.#store.media) {
      // A transport that cannot send images can never deliver the photos:
      // the delivery is complete *for this transport*, so record every part
      // as done and do not retry on the next message. Checking
      // `photosSent < photos.length` here would leave the row permanently
      // incomplete on such a transport — it would be retried forever.
      this.#reviews.recordOwnerDelivery(review.id, { buttons: buttonsDone, photosSent: photos.length });
      return;
    }
    // Photos resume where they stopped: each one is recorded as it lands.
    // A photo that is skipped (not an image) is counted, so the resume point
    // stays honest.
    for (let index = photosSent; index < photos.length; index += 1) {
      const photo = photos[index]!;
      try {
        const content = this.#store.media.get(photo.media_path);
        const format = evidenceFormat(content);
        if (!format || format.type !== 'image') { photosSent = index + 1; continue; }
        await this.#transport.sendImage({ to: this.#ownerPhone, content, mimeType: format.mimeType, caption: `${review.reference} — customer's photo` });
        photosSent = index + 1;
        this.#reviews.recordOwnerDelivery(review.id, { buttons: buttonsDone, photosSent });
      } catch (error) {
        logError('value_review.photo_not_sent', error);
        break;
      }
    }
    if (photosSent >= photos.length) {
      // Fully delivered: record it, so the resend check stops here for good.
      this.#reviews.recordOwnerDelivery(review.id, { buttons: buttonsDone, photosSent });
    }
  }

  /**
   * The verified figure to the customer on WhatsApp — only inside the free
   * 24-hour window, never as a paid message (Lukas, 11 December 2026).
   * Otherwise it waits on the website, and goes the moment they write to us.
   */
  async #sendReviewToCustomer(review: ReviewRow): Promise<boolean> {
    if (!review.phone || review.sent_at || review.status === 'pending') return false;
    if (!windowOpen(this.#store, review.phone, this.#clock())) return false;
    try {
      await this.#transport.sendText({ to: review.phone, body: this.#reviews.customerMessage(review) });
      this.#reviews.markSent(review.id);
      return true;
    } catch (error) {
      logError('value_review.customer_not_sent', error);
      return false;
    }
  }

  /**
   * A customer writing about a website value check: the message the page's
   * WhatsApp button types ("Value check K7QM"), or anything at all from a
   * number with a reviewed figure not yet sent. Their message opened the
   * free window, so the figure goes now; if it is still being reviewed, they
   * are told it will come here. True when this message was answered here:
   * an answer or a photo for the application they are busy with still goes on
   * to it, after the figure.
   */
  async #valueCheckMessage(event: InboundEvent): Promise<boolean> {
    const phone = normalizePhone(event.from);
    const named = /value check\s+([A-Z0-9]{4})\b/i.exec(event.text ?? '');
    const review = named ? this.#reviews.byReference(named[1]!) : null;
    if (review && review.phone !== phone) {
      // The same number badly typed on the page (a missing leading 0) is put
      // right. A different one is somebody else, or a mistyped code: the
      // figure stays with the person who asked for it. And where no number
      // was given on the page at all, quoting the four-character code never
      // makes the writer its recipient — the number must come from the page,
      // or the figure could be claimed by anyone who guesses or sees a code.
      const sameEnding = review.phone !== null && review.phone.replace(/\D/g, '').slice(-8) === phone.replace(/\D/g, '').slice(-8);
      if (!sameEnding) {
        await this.#safeSend(event.from, review.phone
          ? `Value check ${review.reference} was asked for from a different number, so I can't send it here. Please check the code, or open your result on our website, where it stays.`
          : `Value check ${review.reference} has no WhatsApp number to send the result to yet. Please open your result on our website and leave your number there, and we'll send it here once it's reviewed.`);
        return true;
      }
      this.#reviews.setPhone(review.id, phone);
    }
    // The named check first, then every other unsent verified figure for this
    // same number, never another number's. Without a name, all of this number's.
    const namedRow = review ? this.#reviews.get(review.id)! : null;
    const waiting = namedRow
      ? [namedRow, ...this.#reviews.unsentForExcept(phone, namedRow.id)]
      : this.#reviews.unsentFor(phone);
    if (waiting.length === 0) return false;
    if (!review) {
      const known = this.#store.customerByPhone(event.from);
      const busy = Boolean(known && this.#store.activeConversation(known.id));
      const justSayingHello = event.type === 'text' && /^\s*(hi|hello|hey|good\s+(morning|afternoon|evening)|thanks?|thank you|ok|okay|yes)[\s!.,]*$/i.test(event.text ?? '');
      if (busy || !justSayingHello) {
        for (const entry of waiting) await this.#sendReviewToCustomer({ ...entry, phone: entry.phone ?? phone });
        return false;
      }
    }
    const customer = this.#store.upsertCustomer(event.from);
    const conversation = this.#store.activeConversation(customer.id) ?? this.#store.openConversation(customer.id, initialState(customer.name));
    this.#store.recordInbound({ conversationId: conversation.id, providerMessageId: event.messageId, body: event.text ?? '', at: metaTimestampToIso(event.timestamp) });
    for (const entry of waiting) {
      if (entry.status === 'pending') {
        await this.#safeSend(event.from, `Thanks — our team is still checking your figure (value check ${entry.reference}). I'll send it here as soon as it has been reviewed. You can also see it on the website: ${this.#reviews.link(entry)}`);
        continue;
      }
      if (entry.sent_at) {
        await this.#safeSend(event.from, this.#reviews.customerMessage(entry));
        continue;
      }
      await this.#sendReviewToCustomer({ ...entry, phone: entry.phone ?? phone });
    }
    return true;
  }

  async handle(event: InboundEvent): Promise<void> {
    try {
      // Meta's 24-hour window, for every number without exception.
      //
      // The shop sending to anybody — customer, hire, or Lukas himself — is
      // subject to the same rule, and only an inbound message from them opens
      // it. Recording this on the customer path alone meant the system could
      // not tell whether the approval request would be delivered at all, and
      // that is the message every decision in this project depends on.
      this.#store.noteInbound(event.from, metaTimestampToIso(event.timestamp));

      if (samePhone(event.from, this.#ownerPhone)) {
        this.#rememberFromStaff(this.#owner, event);
        await this.#handleOwner(event);
        await this.#resendUndeliveredReviews();
        return;
      }

      // A number in `users` is somebody who works here. Without this branch a
      // member of staff texting *BOOK* was answered with "which one do you
      // have?" — the agent started taking a pawn application from the hire.
      const staff = this.#store.userByPhone(event.from);
      if (staff) {
        this.#rememberFromStaff(staff, event);
        await this.#handleStaff(event, staff);
        return;
      }

      const previous = this.#customerQueues.get(event.from) ?? Promise.resolve();
      const current = previous.catch(() => {}).then(() => this.#handleCustomer(event));
      this.#customerQueues.set(event.from, current);
      try { await current; }
      finally { if (this.#customerQueues.get(event.from) === current) this.#customerQueues.delete(event.from); }
    } catch (error) {
      this.#onError(error, event);
      await this.#safeSend(event.from, 'Sorry — something went wrong on our side. Please send that again in a moment.');
    }
  }

  async #handleCustomer(event: InboundEvent): Promise<void> {
    // Do this before handover or any async research. A replay must not escalate
    // or advance a different question after its first delivery has completed.
    if (this.#store.db.prepare('SELECT id FROM messages WHERE provider_message_id = ?').get(event.messageId)) return;

    // Before anything else: is this one of ours to answer at all?
    //
    // The message is recorded either way — a thread a person is handling still
    // needs a complete transcript — but when a human has it, or a trigger
    // fires, the agent says nothing. Deciding a figure, an argument about an
    // existing loan, or a question about the police are not its to answer, and
    // guessing at those costs far more than waiting does.
    if (await this.#whileHeldIfHeld(event)) return;

    // A website value check: the figure, or "still being checked".
    if (await this.#valueCheckMessage(event)) return;

    // A voice note is transcribed and then treated as what it is — the
    // customer talking. Without transcription it is refused in words, never
    // stored as the photograph currently being asked for. Either way audio
    // never satisfies a document or a photo.
    let text = event.text;
    let note: string | undefined;
    let via: 'text' | 'image' | 'voice' = event.type === 'image' ? 'image' : 'text';
    if (event.type === 'audio') {
      if (!this.#brain || !event.mediaId) return this.#mediaFallback(event, VOICE_FALLBACK);
      let audio;
      try { audio = validateVoiceNote(await this.#transport.downloadMedia(event.mediaId)); }
      catch { return this.#mediaFallback(event, VOICE_FALLBACK); }
      const heard = await this.#brain.transcribe(audio);
      if (!heard.text) {
        this.#brain.recordTurn({ conversationId: null, inputKind: 'voice', model: this.#brain.transcribeModel, outcome: heard.outcome,
          understanding: null, replySource: 'script', fallbackReason: `transcription: ${heard.reason}`, latencyMs: heard.latencyMs });
        return this.#mediaFallback(event, heard.outcome === 'refused' ? VOICE_FALLBACK : VOICE_UNCLEAR);
      }
      text = heard.text;
      note = `[voice note] ${heard.text}`;
      via = 'voice';
    }
    if (event.type === 'video' || event.type === 'unsupported') return this.#mediaFallback(event, MEDIA_FALLBACK);
    let media;
    if (event.mediaId && event.type !== 'audio') {
      const downloaded = await this.#transport.downloadMedia(event.mediaId);
      try { media = validateDownloadedEvidence(event, downloaded); }
      catch { return this.#mediaFallback(event, MEDIA_FALLBACK); }
    } else if (event.type === 'image' || event.type === 'document') {
      return this.#mediaFallback(event, MEDIA_FALLBACK);
    }

    // Read the message with the AI, in the context of the whole conversation.
    const reading = await this.#understand(event, text, via, media ?? null);

    // Does a person need to take this? Decided after the message has been
    // understood, not by a keyword before it: "can you do a loan on my
    // iPhone?" is a customer, not a negotiation.
    if (await this.#handOverIfNeeded(event, text ?? '', note, reading?.understanding ?? null)) {
      if (this.#brain && reading) {
        this.#brain.recordTurn({ ...reading.record, replySource: 'script', fallbackReason: 'handed to a person' });
      }
      return;
    }
    if (media && reading?.understanding?.photo) {
      note = `[photo] ${reading.understanding.photo.shows}${text ? ` — caption: ${text}` : ''}`;
      // Only evidence is read (conversation-design.md item 7). A picture of
      // the item, with nothing written under it, may say which photo it is
      // but may not add to the description or answer a check: anything the
      // AI took from it would be a judgement of condition, and condition is
      // judged by a person holding the item. A caption is the customer's own
      // words, and is read as usual.
      if (!text && !isEvidencePhoto(reading.understanding.photo.kind, this.#detailPhotos)) {
        reading.understanding = { ...reading.understanding, itemDescription: null, answers: [] };
      }
    }

    const outcome = this.#intake.handle(event.from, {
      text,
      note,
      understanding: reading?.understanding ?? null,
      providerMessageId: event.messageId,
      at: metaTimestampToIso(event.timestamp),
      media: media ? { content: media.content, extension: media.extension, mimeType: media.mimeType } : undefined,
    });

    if (this.#brain && reading) {
      this.#brain.recordTurn({
        ...reading.record,
        conversationId: outcome.conversationId ?? reading.record.conversationId,
        replySource: outcome.provenance?.source ?? 'script',
        // Why the AI was not used comes first; why its reply was not used second.
        fallbackReason: outcome.provenance?.source === 'ai' ? '' : reading.record.fallbackReason || outcome.provenance?.reason || '',
      });
    }

    // A profile nickname must not overwrite a customer's stated or signed name.
    const lastReply = outcome.replies.length - 1;
    for (const [index, reply] of outcome.replies.entries()) {
      if (index === lastReply && outcome.buttons?.length) await this.#sendChoices(event.from, reply, outcome.buttons);
      else await this.#transport.sendText({ to: event.from, body: reply });
    }

    // "Can we take a smartwatch?" — a question, not an approval request.
    for (const message of outcome.ownerMessages ?? []) {
      await this.#transport.sendText({ to: this.#ownerPhone, body: message, about: outcome.conversationId ?? null, kind: 'case' });
    }

    // The customer said no to the figure, or gave the last of the details:
    // the case is done, so their next message starts a new one.
    if (outcome.close && outcome.conversationId) this.#store.closeConversation(outcome.conversationId);

    // Asked the same thing three times and getting nowhere. Hand it over
    // rather than ask a fourth time — a conversation that cannot move is
    // worth a person's minute, and until this existed it simply died quietly.
    if (outcome.stuck) await this.#escalateStuck(event.from);

    if (outcome.submission) await this.#requestApproval(outcome.submission);
  }

  /**
   * Asks the conversation AI what this message means. Null when there is no
   * AI; otherwise always a record of what happened, even when the answer is
   * "it was not asked" — that row is what tells the owner why a photo was not
   * read.
   */
  async #understand(
    event: InboundEvent,
    text: string | undefined,
    via: 'text' | 'image' | 'voice',
    media: { content: Buffer; mimeType: string } | null,
  ): Promise<{ understanding: import('./brain/types.ts').Understanding | null; record: TurnRecord } | null> {
    if (!this.#brain) return null;
    const snapshot = this.#intake.snapshot(event.from);
    const inputKind = via === 'voice' ? 'voice' : media ? (media.mimeType === 'application/pdf' ? 'document' : 'image') : 'text';
    const record: TurnRecord = {
      conversationId: snapshot.conversationId, inputKind, model: this.#brain.model, outcome: 'skipped',
      understanding: null, replySource: 'script', fallbackReason: '', latencyMs: 0,
    };

    // Personal documents are never shown to the AI: an ID photo, a receipt, a
    // police declaration. Nor is a PDF. Those are filed exactly as before.
    let image = media && media.mimeType.startsWith('image/') ? media : null;
    if (media && !image) {
      record.fallbackReason = 'document not sent to AI';
      return { understanding: null, record };
    }
    if (image && snapshot.currentPhotoKind && DOCUMENT_PHOTO_KINDS.has(snapshot.currentPhotoKind)) {
      record.fallbackReason = 'document photo not sent to AI';
      log('ai.image_withheld', { from: redactPhone(event.from), asking: snapshot.currentPhotoKind });
      return { understanding: null, record };
    }

    const result = await this.#brain.understand({ context: snapshot.context, text: text ?? '', via, image });
    if (image) {
      log('ai.image_read', {
        from: redactPhone(event.from), ok: result.outcome === 'ok', kind: result.understanding?.photo?.kind ?? 'none',
        asking: snapshot.currentPhotoKind ?? snapshot.context.stepKey,
      });
    }
    return {
      understanding: result.understanding,
      record: { ...record, outcome: result.outcome, model: result.model, understanding: result.understanding,
        latencyMs: result.latencyMs, fallbackReason: result.outcome === 'ok' ? '' : `${result.outcome}: ${result.reason}` },
    };
  }

  /** Keep the unsupported message/fallback in the transcript for the human
   * operator, without asking the intake machine to interpret attachment bytes.
   */
  async #mediaFallback(event: InboundEvent, body: string): Promise<void> {
    const customer = this.#store.upsertCustomer(event.from);
    const conversation = this.#store.activeConversation(customer.id) ??
      this.#store.openConversation(customer.id, initialState(customer.name));
    const recorded = this.#store.recordInbound({ conversationId: conversation.id,
      providerMessageId: event.messageId, body: `[${event.type} attachment]${event.text ? ` ${event.text}` : ''}`,
      at: metaTimestampToIso(event.timestamp) });
    if (recorded === null) return;
    await this.#transport.sendText({ to: event.from, body });
    this.#store.recordOutbound({ conversationId: conversation.id, body });
  }

  async #requestApproval(submission: IntakeSubmission): Promise<void> {
    const quote = await this.#quotes
          .quote({
            description: submission.item.description,
            categorySlug: submission.item.category_slug,
            variant: submission.item.variant,
            details: measuredDetails(submission.answers),
            origin: 'whatsapp',
          })
          .catch((error) => {
            this.#onError(error, { from: submission.customer.phone, messageId: '', type: 'text' });
            return null;
          });

    const request = this.#approvals.request(submission, [], quote?.valuation);
    await this.#transport.sendText({ to: this.#ownerPhone, body: request.ownerMessage, about: submission.conversationId, kind: 'approval' });
    await this.#sendItemPhotos(submission.item.id, request.reference, submission.conversationId);
    await this.#sendApprovalButtons(request.reference, request.valuation?.suggestedLoanCents ?? null, submission.conversationId);
  }

  /**
   * A customer question with tap-to-answer buttons (spec 01, steps F and G).
   * The buttons are a convenience: where they cannot go — no support, a body
   * over Meta's limit, outside the 24-hour window — the same words go as
   * text, and a typed answer is read the same way.
   */
  async #sendChoices(to: string, body: string, buttons: { id: string; title: string }[]): Promise<void> {
    const fits = buttons.length <= MOST_REPLY_BUTTONS && body.length <= REPLY_BUTTON_BODY_LIMIT
      && buttons.every((button) => button.title.length <= REPLY_BUTTON_TITLE_LIMIT);
    if (this.#transport.sendButtons && fits) {
      try {
        await this.#transport.sendButtons({ to, body, buttons, kind: 'reply' });
        return;
      } catch (error) {
        logError('customer.buttons_not_sent', error);
      }
    }
    await this.#transport.sendText({ to, body });
  }

  /**
   * The one-tap buttons, last so they sit under the photos (process review
   * T7). Best effort, like the photos: outside his 24-hour window Meta
   * refuses them, and the typed commands in the message above still work.
   */
  async #sendApprovalButtons(reference: string, suggestedLoanCents: number | null, conversationId: string): Promise<void> {
    if (!this.#transport.sendButtons) return;
    const { body, buttons } = approvalButtons(reference, suggestedLoanCents);
    try {
      await this.#transport.sendButtons({ to: this.#ownerPhone, body, buttons, about: conversationId, kind: 'approval' });
    } catch (error) {
      logError('approval.buttons_not_sent', error);
    }
  }

  /**
   * Whether the ask placed at `askAt` for `reference` is closed by a stored
   * event — a decision on its check/application at/after the ask, or a
   * cancellation recorded after it. Derived from stored messages and
   * decisions, so a restart loses nothing: the cancelled marker and
   * `decided_at` both name the reference.
   */
  #askClosed(reference: string, askAt: string): boolean {
    const askMs = Date.parse(askAt);
    // A cancellation names the reference(s) it closed: a single cancel starts
    // with its reference ("<REF> — cancelled. …"), a cancel-all lists them
    // ("all open questions cancelled — REF1, REF2 …"). So match the reference
    // as a whole token anywhere in a cancellation recorded at/after the ask.
    // A later re-ask is after the cancellation, so it is not closed by it.
    const cancellations = this.#store.db.prepare(
      "SELECT body FROM staff_messages WHERE user_id = ? AND direction = 'out' AND kind = 'ask-cancelled' AND at >= ? ORDER BY at DESC, rowid DESC",
    ).all(this.#owner.id, askAt) as { body: string }[];
    for (const row of cancellations) {
      const tokens = row.body.split(/[^A-HJ-NP-Z2-9]+/).filter(Boolean);
      if (tokens.includes(reference)) return true;
    }
    const review = this.#reviews.byReference(reference);
    if (review && review.status !== 'pending' && review.decided_at && Date.parse(review.decided_at) >= askMs) return true;
    const approvals = this.#store.db.prepare(
      "SELECT id, decided_at FROM approvals WHERE status != 'pending' AND decided_at IS NOT NULL",
    ).all() as { id: string; decided_at: string | null }[];
    for (const entry of approvals) {
      if (referenceFor(entry.id) === reference && entry.decided_at && Date.parse(entry.decided_at) >= askMs) return true;
    }
    return false;
  }

  /** The currently open questions, with stored decisions/cancellations applied. */
  #openAsk(open: readonly OpenAskQuestion[]): OpenAskQuestion[] {
    return open.filter((question) => !this.#askClosed(question.reference, question.at));
  }

  /**
   * A pressed approval button, or the answer to the question one asked.
   * Returns the typed command it stands for, `true` when it was dealt with
   * here (a question asked, a stale press answered), or `null` when this
   * message is nothing to do with the buttons.
   */
  async #ownerButton(event: InboundEvent): Promise<string | true | null> {
    if (event.buttonId) {
      const press = parseApprovalButton(event.buttonId);
      if (!press) {
        await this.#transport.sendText({ to: this.#ownerPhone, body: 'That button is not one I recognise, so nothing was changed. Type the command instead.' });
        return true;
      }
      if (press.action === 'approve') return `APPROVE ${press.reference}`;
      const approval = this.#store.pendingApprovals().find((entry) => referenceFor(entry.id) === press.reference);
      // A website value check asks the same two questions; its answer comes
      // back as the same typed command, with its reference.
      const review = approval ? null : this.#reviews.byReference(press.reference);
      if (review?.status === 'pending') {
        const ask = press.action === 'change' ? askAmount(press.reference) : askReason(press.reference);
        await this.#transport.sendText({ to: this.#ownerPhone, body: ask, kind: press.action === 'change' ? 'ask-amount' : 'ask-reason' });
        return true;
      }
      if (!approval) {
        await this.#transport.sendText({ to: this.#ownerPhone, body: `${press.reference} is no longer waiting for a decision, so nothing was changed.` });
        return true;
      }
      const ask = press.action === 'change' ? askAmount(press.reference) : askReason(press.reference);
      await this.#transport.sendText({
        to: this.#ownerPhone, body: ask, about: approval.conversation_id,
        kind: press.action === 'change' ? 'ask-amount' : 'ask-reason',
      });
      return true;
    }

    const text = (event.text ?? '').trim();
    if (!text) return null;
    // Only straight after the question. Once anything else has reached him, a
    // bare number or sentence may be about that, and must not decide a price.
    const last = this.#store.lastStaffMessageOut(this.#owner.id);
    const unclear = Boolean(last && askedWhichOne(last.body));
    if (last?.kind !== 'ask-amount' && last?.kind !== 'ask-reason' && !unclear) return null;
    const since = new Date(this.#clock().getTime() - ASK_OPEN_MS).toISOString();
    const asks = this.#store.db.prepare(
      "SELECT body, kind, at FROM staff_messages WHERE user_id = ? AND direction = 'out' AND kind IN ('ask-amount', 'ask-reason') AND at >= ? ORDER BY at, rowid",
    ).all(this.#owner.id, since) as { body: string; kind: string; at: string }[];
    const candidates = openAskQuestions(asks, this.#clock().getTime());
    const open = this.#openAsk(candidates);
    if (open.length === 0) return null;
    if (open.length > 1 || unclear) {
      // More than one question open. A bare *cancel* closes them all (the
      // simpler reading, and the one asked for); any other bare answer
      // belongs to none of them, so change nothing and ask which one.
      if (/^cancel[.!]?$/i.test(text)) {
        const references = open.map((question) => question.reference).join(', ');
        await this.#transport.sendText({
          to: this.#ownerPhone,
          body: `Nothing changed: all open questions cancelled — ${references} are still waiting for you.`,
          kind: 'ask-cancelled',
        });
        return true;
      }
      const answersAny = isBareAmount(text)
        || (open.some((question) => question.kind === 'reason') && readsAsReason(text));
      if (!answersAny) return null;
      await this.#transport.sendText({ to: this.#ownerPhone, body: whichOneMessage(open) });
      return true;
    }
    const only = open[0]!;
    if (/^cancel[.!]?$/i.test(text)) {
      await this.#transport.sendText({ to: this.#ownerPhone, body: `${only.reference} — cancelled. Nothing changed: ${only.reference} is still waiting for you.`, kind: 'ask-cancelled' });
      return true;
    }
    if (only.kind === 'amount') return isBareAmount(text) ? `APPROVE ${only.reference} ${text}` : null;
    return readsAsReason(text) ? `DECLINE ${only.reference} ${text}` : null;
  }

  /**
   * The pictures themselves, after the approval message (conversation-design.md
   * item 6): "Photos received: item, battery" told the owner pictures existed
   * and gave him nowhere to look at them.
   *
   * Item and evidence photos only. Identity documents, proof of ownership
   * and police declarations stay encrypted on the server and are checked in
   * person: a copy in a phone's gallery is a copy nobody controls.
   *
   * Best effort. Outside the owner's 24-hour window, or on a transport that
   * cannot send images, the text list is what he gets, as before, and the
   * decision does not wait on a picture.
   */
  async #sendItemPhotos(itemId: string, reference: string, conversationId: string): Promise<void> {
    if (!this.#transport.sendImage || !this.#store.media) return;
    const photos = this.#store.photos(itemId)
      .filter((photo) => !photo.discarded_at && !DOCUMENT_PHOTO_KINDS.has(photo.kind) && photo.kind !== 'device-secret')
      .slice(0, MOST_APPROVAL_PHOTOS);
    let sent = 0;
    for (const photo of photos) {
      try {
        const content = this.#store.media.get(photo.media_path);
        const format = evidenceFormat(content);
        if (!format || format.type !== 'image') continue;
        await this.#transport.sendImage({
          to: this.#ownerPhone, content, mimeType: format.mimeType, about: conversationId,
          caption: `${reference} — ${photo.kind}${photo.read_as ? `: ${photo.read_as}` : ''}`,
        });
        sent += 1;
      } catch (error) {
        logError('approval.photo_not_sent', error, { kind: photo.kind });
        break; // outside the window, every other one fails the same way
      }
    }
    log('approval.photos_sent', { sent, of: photos.length });
  }


  /**
   * A member of staff asking about the book.
   *
   * Read-only by construction: the only thing reachable from here is
   * `#answer`, every branch of which reads. Nothing a member of staff can
   * send moves an application along or changes an amount — that stays with
   * Lukas, and it is the one capability staff do not hold.
   *
   * What they do see, since 21 October 2026, is everything he sees: the
   * totals, who is due, who is past grace, and one customer's history.
   */
  async #handleStaff(event: InboundEvent, staff: User): Promise<void> {
    // A sentence is not a command, even when it starts with a command's word
    // ("got it", "take over again"). Read it as what it is.
    if (isNaturalSentence(event.text ?? '') && await this.#runAssistant(event, staff)) return;

    // The hire is usually the one who takes the item in, so this comes first.
    if (await this.#runReceived(event, staff)) return;

    // RELEASE / HOLD is Lukas's. Answered here rather than left to fall
    // through to the help text, so somebody who tries it is told why not and
    // what to do instead — a list of other commands is not an answer.
    const attemptedRelease = parseReleaseCommand(event.text ?? '');
    if (attemptedRelease) {
      await this.#transport.sendText({ to: event.from, body: this.#release.run(attemptedRelease, staff).ownerMessage });
      return;
    }

    // AGREED is Lukas's too: answered with why not, and nothing changes.
    const attemptedAgreed = parseAgreedCommand(event.text ?? '');
    if (attemptedAgreed) {
      await this.#transport.sendText({ to: event.from, body: this.#agreed.run(attemptedAgreed, staff).ownerMessage });
      return;
    }

    const query = parseBookCommand(event.text ?? '');
    if (query) {
      await this.#transport.sendText({ to: event.from, body: this.#answer(query, staff) });
      return;
    }

    // Staff can take a thread and answer as the shop. They still cannot
    // approve — SAY is a message and nothing else, and a figure typed into it
    // changes no loan, approval or ledger row.
    if (await this.#runHandover(event, staff)) return;

    // Anything else is read in plain words, against the open cases.
    if (event.text?.trim() && await this.#runAssistant(event, staff)) return;

    await this.#transport.sendText({
      to: event.from,
      body:
        `Hello ${staff.name.split(' ')[0]}.\n\n` +
        'Send *BOOK* for the totals, *DUE* for this week, *OVERDUE* for who is late, ' +
        'or *CUSTOMER <name or number>* to look someone up.\n\n' +
        'For a customer thread: *WAITING*, *TAKE <number>*, *SAY <number> <message>*, *BACK <number>*.\n\n' +
        'Pricing and approvals are Lukas\'s — those come from his phone.',
    });
  }

  /**
   * TAKE / SAY / BACK / WAITING, from Lukas or from staff. Returns false when
   * the message was not one of these, so the caller can carry on.
   */
  async #runHandover(event: InboundEvent, user: User): Promise<boolean> {
    const command = parseHandoverCommand(event.text ?? '');
    if (!command) return false;

    const customer = command.phone ? this.#store.customerByPhone(command.phone) : null;
    const conversation = customer ? this.#store.activeConversation(customer.id) : null;
    const wasHeld = Boolean(conversation?.held_reason);
    const result = this.#desk.run(command, user);
    await this.#transport.sendText({ to: event.from, body: result.ownerMessage, about: conversation?.id ?? null, kind: 'reply' });
    if (conversation) this.#store.tagLastStaffMessageIn(user.id, conversation.id);

    if (result.customerMessage && result.customerPhone) {
      await this.#transport.sendText({ to: result.customerPhone, body: result.customerMessage });
    }

    // Handing back used to be silent: the agent could talk again, and said
    // nothing until the customer wrote — which a customer told "someone will
    // reply" does not do. It now picks up where it left off.
    if (command.action === 'back' && wasHeld && customer && conversation) {
      await this.#sayWeAreBack(customer, conversation.id);
    }
    return true;
  }

  /** The agent carries on with a customer a person has handed back. */
  async #sayWeAreBack(customer: Customer, conversationId: string): Promise<void> {
    const next = this.#intake.resumePrompt(customer.phone);
    const first = customer.name ? customer.name.split(/\s+/)[0] : null;
    const line = `Thanks for waiting${first ? `, ${first}` : ''} — I can carry on helping you here now.${next ? `\n\n${next}` : ''}`;
    await this.#safeSend(customer.phone, line);
    this.#store.recordOutbound({ conversationId, body: line });
  }

  /**
   * A message from Lukas or staff that is not a command, read in context by
   * the assistant. Returns false only when it could not be read at all and
   * the caller has something better to say (the staff help text).
   */
  async #runAssistant(event: InboundEvent, user: User, always = false): Promise<boolean> {
    const result = await this.#assistant.handle(event.text ?? '', user);
    if (result.action === 'unread' && !always) return false;
    // Not understood: say what it can do, with the commands, which still work.
    const body = result.action === 'unread' && can(user, 'approvals.decide')
      ? `${result.staffMessage}\n\n${this.#approvals.handleOwnerReply('help', user).ownerMessage}`
      : result.staffMessage;
    await this.#transport.sendText({ to: event.from, body, about: result.conversationId ?? null, kind: 'reply' });
    if (result.conversationId) this.#store.tagLastStaffMessageIn(user.id, result.conversationId);
    if (result.customerPhone && result.customerMessage && result.conversationId) {
      await this.#safeSend(result.customerPhone, result.customerMessage);
      this.#store.recordOutbound({ conversationId: result.conversationId, body: result.customerMessage });
    }
    return true;
  }

  /** What Lukas or staff wrote, kept for the assistant's memory. */
  #rememberFromStaff(user: User, event: InboundEvent): void {
    const body = event.text?.trim() || (event.mediaId ? `[${event.type}]` : '');
    if (!body) return;
    try { this.#store.recordStaffMessage({ userId: user.id, direction: 'in', body }); }
    catch (error) { this.#onError(error, event); }
  }

  /** The intake has stalled on one question. Put a person on it. */
  async #escalateStuck(phone: string): Promise<void> {
    const customer = this.#store.customerByPhone(phone);
    const conversation = customer ? this.#store.activeConversation(customer.id) : null;
    if (!conversation) return;

    const handover = { reason: 'lost' as const, why: "Two messages in a row I couldn't make sense of" };
    const message = this.#desk.escalate(conversation, handover, customer!.name, phone);
    if (!message) return;

    await this.#transport.sendText({ to: this.#ownerPhone, body: message, about: conversation.id, kind: 'handover' });

    const line =
      "I'm not following you properly, sorry — rather than keep guessing I've asked a member of our team to help. " +
      "They'll reply here on this number, and I'll pass on anything you send in the meantime.";
    await this.#transport.sendText({ to: phone, body: line });
    this.#store.recordOutbound({ conversationId: conversation.id, body: line });
  }

  /**
   * True when the agent must stay quiet: a person is already holding this
   * thread, or this message is one it should not answer.
   *
   * Returns true without replying in both cases. The customer gets one line
   * when the agent steps back, so they are not left staring at silence, and
   * nothing more until a human types BACK.
   */
  /** A conversation a person already has: the agent keeps them company (see #whileHeld). */
  async #whileHeldIfHeld(event: InboundEvent): Promise<boolean> {
    const customer = this.#store.customerByPhone(event.from);
    const conversation = customer ? this.#store.activeConversation(customer.id) : null;
    if (!customer || !conversation?.held_reason) return false;
    await this.#whileHeld(event, customer, conversation);
    return true;
  }

  /**
   * Whether this message needs a person, and if so hands it over.
   *
   * With the AI: its judgement, which has read the whole conversation —
   * plus two things that always go to a person whatever it thinks: theft or
   * a claim on the item, and a customer typing an owner's command. Without
   * the AI: the keyword triggers, exactly as before.
   */
  async #handOverIfNeeded(event: InboundEvent, text: string, note: string | undefined, understood: import('./brain/types.ts').Understanding | null): Promise<boolean> {
    let keyword = detectHandover(text);
    // While a visit is being arranged, "can you do 10?", "how about Tuesday"
    // and "make it 4pm" are about the time, not the figure. Haggling still
    // names money — a currency or an amount — and still goes to a person.
    if (keyword?.reason === 'negotiating' && !/owner-only/.test(keyword.why) && this.#arrangingAVisit(event.from)
      && !/n\$|\bnad\b|\bdollars?\b|\bmoney\b|\bprice\b|\boffer\b|\bmore\b|\d{3,}/i.test(text.replace(/\d{1,2}[:h.]\d{2}/g, ''))) {
      keyword = null;
    }
    const always = keyword && (keyword.reason === 'ownership' || /owner-only decision command/.test(keyword.why)) ? keyword : null;
    let handover: Handover | null;
    if (understood) {
      handover = always ?? (understood.needsPerson ? fromAi(understood.needsPerson) : null);
      if (keyword && !handover) log('handover.not_needed', { from: redactPhone(event.from), keyword: keyword.reason });
    } else {
      handover = keyword;
    }
    if (!handover) return false;
    return this.#handedToAPerson(event, handover, note);
  }

  /** Whether this customer's open conversation is choosing or holding a visit time. */
  #arrangingAVisit(phone: string): boolean {
    const customer = this.#store.customerByPhone(phone);
    const state = customer ? this.#store.activeConversation(customer.id)?.state : null;
    if (!state) return false;
    const step = (JSON.parse(state) as IntakeState).step;
    return ARRANGING_STEPS.includes(step);
  }

  async #handedToAPerson(event: InboundEvent, handover: Handover, note?: string): Promise<boolean> {
    let customer = this.#store.customerByPhone(event.from);
    let conversation = customer ? this.#store.activeConversation(customer.id) : null;
    if (!conversation) {
      // Escalation must not depend on a preceding hello. Create the transcript
      // before processing this very first message, then let the normal desk
      // hold it. No approval, loan or owner-only decision is made here.
      customer ??= this.#store.upsertCustomer(event.from);
      conversation = this.#store.openConversation(customer.id, initialState(customer.name));
    }

    this.#store.recordInbound({
      conversationId: conversation.id,
      providerMessageId: event.messageId,
      body: note ?? event.text ?? '',
      at: metaTimestampToIso(event.timestamp),
    });

    const message = this.#desk.escalate(conversation, handover, customer!.name, event.from);
    if (message) await this.#transport.sendText({ to: this.#ownerPhone, body: message, about: conversation.id, kind: 'handover' });

    const holding = holdingLine(handover);
    await this.#transport.sendText({ to: event.from, body: holding });
    this.#store.recordOutbound({ conversationId: conversation.id, body: holding });
    return true;
  }

  /**
   * A customer writes while a person has their conversation.
   *
   * It used to be recorded and met with silence until somebody typed BACK —
   * so a customer who sent the photo they had been asked for, or asked what
   * time the shop opens, heard nothing, and the person holding the thread
   * never saw it either. Now:
   *
   *  - the message is read the same way as any other (voice notes heard,
   *    item photos looked at; personal documents never sent to the AI);
   *  - whoever has the thread — or Lukas, if nobody has picked it up — is
   *    sent what is new, so nothing has to be fished out of the transcript;
   *  - the customer gets a natural acknowledgement, and an answer to anything
   *    that needs no decision. The handover is not announced again, and
   *    nothing pending is decided or promised.
   *
   * While a person is actively writing to the customer (in the last half
   * hour) the agent stays quiet and only passes things on: two voices in one
   * conversation is worse than either alone.
   */
  async #whileHeld(event: InboundEvent, customer: Customer, conversation: Conversation): Promise<void> {
    let text = event.text?.trim() ?? '';
    let note = '';
    let via: 'text' | 'image' | 'voice' = 'text';
    let image: { content: Buffer; mimeType: string; extension: string } | null = null;
    let storedPhotoId: string | null = null;

    if (event.type === 'audio' && event.mediaId) {
      if (this.#brain) {
        try {
          const heard = await this.#brain.transcribe(validateVoiceNote(await this.#transport.downloadMedia(event.mediaId)));
          if (heard.text) { text = heard.text; via = 'voice'; note = `[voice note] ${heard.text}`; }
        } catch { /* the note below says it could not be heard */ }
      }
      note ||= '[voice note — could not be transcribed; listen to it in WhatsApp Business]';
    } else if (event.mediaId && (event.type === 'image' || event.type === 'document')) {
      try {
        const media = validateDownloadedEvidence(event, await this.#transport.downloadMedia(event.mediaId));
        if (media.mimeType.startsWith('image/')) image = media;
        note = media.mimeType === 'application/pdf' ? '[PDF document]' : '[photo]';
        const itemId = this.#intake.itemFor(customer.phone);
        if (itemId && this.#store.media) storedPhotoId = this.#store.addPhoto({ itemId, kind: 'extra', content: media.content, extension: media.extension }).id;
      } catch {
        note = `[${event.type} that could not be opened]`;
      }
    } else if (event.type !== 'text') {
      note = `[${event.type}]`;
    }

    // Documents are never shown to the AI, held thread or not.
    const asking = this.#intake.snapshot(customer.phone).currentPhotoKind;
    const showImage = image && !(asking && DOCUMENT_PHOTO_KINDS.has(asking)) ? image : null;
    if (image && !showImage) log('ai.image_withheld', { from: redactPhone(customer.phone), asking, held: true });

    const humanActive = this.#humanActive(conversation.id);
    const snapshot = this.#intake.snapshot(customer.phone);
    const reading = this.#brain
      ? (await this.#brain.heldReply({
          firstName: customer.name?.split(/\s+/)[0] ?? null,
          item: snapshot.context.description,
          heldReason: conversation.held_reason,
          history: snapshot.context.history,
          text, via, hasImage: Boolean(showImage),
        }, showImage)).value
      : null;

    if (image && reading?.photo) {
      note = `[photo] ${reading.photo.shows}${text ? ` — caption: ${text}` : ''}`;
      if (storedPhotoId) this.#store.notePhotoReading(storedPhotoId, reading.photo.shows);
    }
    const body = note && text && !note.includes(text) ? `${note} — ${text}` : note || text;
    const recorded = this.#store.recordInbound({
      conversationId: conversation.id, providerMessageId: event.messageId, body, at: metaTimestampToIso(event.timestamp),
    });
    if (recorded === null) return;

    // To whoever has the thread, or to Lukas while nobody does.
    const holder = conversation.held_by ? this.#store.user(conversation.held_by) : null;
    const to = holder?.phone ?? this.#ownerPhone;
    const first = customer.name?.split(/\s+/)[0] ?? 'The customer';
    const summary = reading?.summaryForStaff && reading.summaryForStaff !== body ? `\n_${reading.summaryForStaff}_` : '';
    await this.#safeSend(to, `*${first}* (${customer.phone}) sent:\n› ${body.slice(0, 600)}${summary}`, { about: conversation.id, kind: 'forward' });

    if (humanActive) {
      log('handover.forwarded', { from: redactPhone(customer.phone), replied: false, why: 'a person is talking to them' });
      return;
    }

    let reply = reading?.reply ?? null;
    if (!reading && !/^(ok|okay|k|thanks|thank you|thx|cool|alright|sure|👍|🙏)\W*$/i.test(text)) {
      // Without the AI: one plain acknowledgement, never twice in a row.
      const lastOut = [...this.#store.messages(conversation.id)].reverse().find((message) => message.direction === 'out');
      if (lastOut?.body !== HELD_ACK) reply = HELD_ACK;
    }
    if (reply) {
      await this.#safeSend(customer.phone, reply);
      this.#store.recordOutbound({ conversationId: conversation.id, body: reply });
    }
    log('handover.forwarded', { from: redactPhone(customer.phone), replied: Boolean(reply), source: reading ? 'ai' : 'script' });
  }

  /** Has a person written to or about this customer in the last half hour? */
  #humanActive(conversationId: string): boolean {
    const at = this.#store.lastStaffWordAbout(conversationId);
    return Boolean(at && this.#clock().getTime() - Date.parse(at) < HUMAN_ACTIVE_MS);
  }

  /**
   * Puts the customer's conversation back where it belongs once Lukas has
   * answered. Accepted means the details are taken next, so the conversation
   * goes to the item-description step; refused closes it, and their next
   * message starts fresh rather than landing back in the wait.
   */
  async #resumeAfterCategoryDecision(decision: CategoryDecisionResult): Promise<void> {
    const conversationId = decision.request?.conversation_id;
    if (!conversationId) return;

    this.#store.recordOutbound({ conversationId, body: decision.customerMessage! });

    if (decision.request!.status === 'refused') {
      this.#store.closeConversation(conversationId);
      return;
    }

    // Accepted: the description is the next thing we need, and there is no
    // category checklist for an item the shop has not taken before — the
    // playbook sends it to the general checks and Lukas's own inspection.
    const conversation = this.#store.conversationById(conversationId);
    if (!conversation) return;
    const state = JSON.parse(conversation.state) as IntakeState;
    state.step = 'questions';
    state.unclearAttempts = 0;
    state.categorySlug = OTHER;
    state.variant = null;
    this.#store.saveConversationState(conversationId, state);
  }

  async #handleOwner(event: InboundEvent): Promise<void> {
    // One-tap approval (T7). First, because a pressed button carries its
    // title as text ("Approve") and must never reach the parsers as words;
    // and because a decline reason is usually a sentence. What comes back is
    // the typed command, handled below exactly as if he had typed it.
    const pressed = await this.#ownerButton(event);
    if (pressed === true) return;
    if (pressed !== null) event = { ...event, text: pressed, buttonId: undefined };

    // A sentence is not a command, even when it starts with a command's word.
    // "OK, you can reply to the customer" used to reach the approval parser as
    // "OK" — and with one application pending, approve it. "Take over the
    // conversation again" accepted a pending item category. Sentences go to
    // the assistant, which can hand a conversation back but decides nothing.
    if (isNaturalSentence(event.text ?? '')) {
      await this.#runAssistant(event, this.#owner, true);
      return;
    }

    // Asking to see the book is not a decision. Checked first, and answered
    // without touching anything — these commands have no write path.
    const query = parseBookCommand(event.text ?? '');
    if (query) {
      await this.#transport.sendText({ to: this.#ownerPhone, body: this.#answer(query, this.#owner) });
      return;
    }

    // TAKE / SAY / BACK / WAITING — talking to a customer by hand. Before the
    // approval parser: "BACK" must not be read as anything about money.
    if (await this.#runHandover(event, this.#owner)) return;

    // RECEIVED marks an item as physically in the shop, which is what lets the
    // customer sign at all. Before the book commands: it is the thing that
    // happens at the counter first, and it moves no money.
    if (await this.#runReceived(event, this.#owner)) return;

    // AGREED records the figure he settled with a customer after a haggle,
    // on an approved application whose agreement is not yet issued. Before
    // the approval parser so it can never be read as an APPROVE.
    const agreed = parseAgreedCommand(event.text ?? '');
    if (agreed) {
      await this.#transport.sendText({ to: this.#ownerPhone, body: this.#agreed.run(agreed, this.#owner).ownerMessage });
      return;
    }

    // RELEASE / HOLD — the second gate. The agreement is issued here, after
    // the physical check, and nowhere else (docs/tasks/002).
    const release = parseReleaseCommand(event.text ?? '');
    if (release) {
      const outcome = this.#release.run(release, this.#owner);
      await this.#transport.sendText({ to: this.#ownerPhone, body: outcome.ownerMessage });

      // A re-priced release tells the customer the new figure first, so the
      // agreement is never the thing that breaks the news.
      if (outcome.customerNotice && outcome.customerPhone) {
        await this.#safeSend(outcome.customerPhone, outcome.customerNotice);
      }

      if (outcome.releaseApprovalId && this.#contracts) {
        const item = this.#store.item(
          (this.#store.db.prepare('SELECT item_id FROM approvals WHERE id = ?').get(outcome.releaseApprovalId) as { item_id: string }).item_id,
        );
        const customer = item ? this.#store.customer(item.customer_id) : null;
        if (customer) await this.#sendContract(outcome.releaseApprovalId, customer.phone, item?.conversation_id);
      } else if (outcome.customerMessage && outcome.customerPhone) {
        await this.#safeSend(outcome.customerPhone, outcome.customerMessage);
      }
      return;
    }

    // PAID records money coming back. First of the book commands, because it
    // is the one that happens most and the one he will be typing at a counter
    // with somebody waiting.
    const repay = parseRepayCommand(event.text ?? '');
    if (repay) {
      const result = this.#repayments.run(repay, this.#owner);
      await this.#transport.sendText({ to: this.#ownerPhone, body: result.ownerMessage });
      if (result.customerMessage && result.customerPhone) {
        await this.#safeSend(result.customerPhone, result.customerMessage);
      }
      return;
    }

    // EXTEND gives a customer another month, if section 8's 70% line allows
    // it. Before SELL, so "extend" is never read as anything else.
    const extend = parseExtendCommand(event.text ?? '');
    if (extend) {
      const result = await this.#extensions.run(extend, this.#owner);
      await this.#transport.sendText({ to: this.#ownerPhone, body: result.ownerMessage });
      if (result.customerMessage && result.customerPhone) {
        await this.#safeSend(result.customerPhone, result.customerMessage);
      }
      return;
    }

    // SELL / KEEP sends a past-grace item to market, or takes it back off the
    // list (playbook section 8). Before the approval parser, and separate
    // words again: this decides about an *item already pawned*, not about an
    // application, and the two must never be confusable.
    const forfeit = parseForfeitCommand(event.text ?? '');
    if (forfeit) {
      const result = this.#forfeiture.run(forfeit, this.#owner);
      await this.#transport.sendText({ to: this.#ownerPhone, body: result.ownerMessage });

      if (result.customerMessage && result.customerPhone) {
        await this.#safeSend(result.customerPhone, result.customerMessage);
      }
      return;
    }

    // ACCEPT / REFUSE answers "can we take this at all?" about an item outside
    // the five categories. Checked before the approval parser and kept to
    // different words on purpose: replying APPROVE to a question about a
    // smartwatch must never approve a loan on somebody's car.
    const categoryReply = parseCategoryReply(event.text ?? '');
    if (categoryReply && this.#store.pendingCategoryRequests().length > 0) {
      const decision = this.#gate.decide(categoryReply, this.#owner);
      await this.#transport.sendText({ to: this.#ownerPhone, body: decision.ownerMessage });

      if (decision.customerMessage && decision.customerPhone) {
        await this.#transport.sendText({ to: decision.customerPhone, body: decision.customerMessage });
        await this.#resumeAfterCategoryDecision(decision);
      }
      return;
    }

    // A website value check (playbook section 12): only with its reference,
    // which every message and button about one carries. Anything else goes on
    // to the application approvals exactly as before.
    const reviewed = this.#reviews.decide(event.text ?? '', this.#owner);
    if (reviewed) {
      await this.#transport.sendText({ to: this.#ownerPhone, body: reviewed.ownerMessage, kind: 'reply' });
      if (reviewed.review) await this.#sendReviewToCustomer(reviewed.review);
      return;
    }

    // A ruling on a possible-duplicate pair is not an approval, and must never
    // be read as one.
    const ruling = parseDuplicateReply(event.text ?? '');
    if (ruling && this.#directory) {
      const resolution = this.#directory.resolve(ruling.reference, ruling.status, this.#owner);
      await this.#transport.sendText({ to: this.#ownerPhone, body: resolution.ownerMessage });
      return;
    }

    // A decision only when it is plainly one. A bare "ok" or "yes" approves
    // only as the answer to an approval request — the last thing he was sent.
    // After a handover message, "ok" is an acknowledgement, not a loan.
    const text = event.text ?? '';
    const reply = parseOwnerReply(text);
    const bare = /^\s*(yes|ok|okay|no)\s*[.!]*\s*$/i.test(text);
    const answeringAnApproval = this.#store.lastStaffMessageOut(this.#owner.id)?.kind === 'approval';
    const decides = reply.action !== 'help' && (!bare || answeringAnApproval);
    if (!decides && !/^\s*(help|commands|\?)\s*$/i.test(text) && text.trim()) {
      await this.#runAssistant(event, this.#owner, true);
      return;
    }

    const result = this.#approvals.handleOwnerReply(text, this.#owner);
    await this.#transport.sendText({ to: this.#ownerPhone, body: result.ownerMessage, about: result.approval?.conversation_id ?? null, kind: 'reply' });

    if (result.customerMessage && result.customerPhone) {
      const conversationId = result.approval?.conversation_id;
      // Step F (process spec 01; Lukas, 10 and 11 December 2026): an
      // approved figure keeps the WhatsApp thread open and asks pawn it,
      // sell it, or think about it — then the remaining details, then a
      // visit. Without an intake conversation to carry that (a decline, or
      // an application from elsewhere) the message stands as it was.
      const offered = result.approval?.status === 'approved' && conversationId ? this.#intake.offerMade(conversationId) : false;
      const body = offered ? (result.offerMessage ?? result.customerMessage.replace(ARRANGE_A_TIME, GO_AHEAD)) : result.customerMessage;
      if (offered) await this.#sendChoices(result.customerPhone, body, OFFER_BUTTONS);
      else await this.#transport.sendText({ to: result.customerPhone, body });

      // Keep the customer's own transcript complete.
      if (conversationId) {
        this.#store.recordOutbound({ conversationId, body });
      }
      if (offered) return;

      // Deliberately no contract here any more.
      //
      // Lukas, 30 October 2026: "The customer cannot have access to the
      // agreement, because the agreement is at the end of their process...
      // They only sign when the item has been approved — our staff have
      // checked the item, approved, and then only then they sign."
      //
      // This one reply used to do two jobs: tell the customer a figure, and
      // put a signable agreement on their phone before anyone had seen the
      // item. The figure is still sent, and the message already says it is
      // subject to the in-person check. The agreement waits for *RELEASE*
      // (docs/tasks/002).

      // The application is decided, so the next customer message starts a new one.
      if (conversationId) this.#store.closeConversation(conversationId);
    }
  }

  /**
   * Answers a book query. Every branch reads; none of them writes, which is
   * what makes it safe for Lukas to poke at his book from his phone without
   * any chance of moving an application along by accident.
   */
  #answer(query: BookCommand, viewer: User): string {
    // From the book's own clock, not a second one — two clocks in one reply is
    // how "3 days past grace" and "due tomorrow" end up disagreeing.
    const today = this.#book.today();

    if (query.kind === 'summary') {
      // Staff hold this capability too since 21 October 2026; the check stays
      // so the restriction is one line in access.ts away if it comes back.
      if (!can(viewer, 'book.totals')) {
        return 'You can still use *DUE*, *OVERDUE* and *CUSTOMER <name or number>*.';
      }
      return renderSummary(this.#book.summary(), today);
    }
    if (query.kind === 'due') return renderDue(this.#book.due(), today);
    if (query.kind === 'overdue') return renderOverdue(this.#book.overdue(), this.#book.inGrace());

    if (!query.query) return 'Send *CUSTOMER* with part of a name or a phone number, e.g. CUSTOMER 081 555 0101.';

    const matches = this.#book.findCustomers(query.query);
    if (matches.length !== 1) return renderCustomerChoices(matches, query.query);

    // Audited with a name against it. Looking up one customer is ordinary
    // work; looking up a hundred should be visible afterwards.
    this.#store.audit({
      actor: viewer.id,
      action: 'customer.viewed',
      entity: 'customer',
      entityId: matches[0]!.id,
      details: { query: query.query },
    });

    const history = this.#book.history(matches[0]!.id);
    return history ? renderHistory(history) : renderCustomerChoices([], query.query);
  }

  /** Generates the agreement and sends the customer their signing link. */
  async #sendContract(approvalId: string, customerPhone: string, conversationId: string | null | undefined): Promise<void> {
    try {
      const issued = this.#contracts!.issueForApproval(approvalId, { actor: this.#owner.id });
      await this.#transport.sendText({ to: customerPhone, body: issued.customerMessage });
      await this.#transport.sendText({ to: this.#ownerPhone, body: issued.ownerMessage });
      if (conversationId) this.#store.recordOutbound({ conversationId, body: issued.customerMessage });
    } catch (error) {
      this.#onError(error, { from: customerPhone, messageId: '', type: 'text' });
      await this.#safeSend(
        this.#ownerPhone,
        'Agreement generation or delivery failed. Check the agent logs before handover; do not assume the signing link reached the customer.',
      );
    }
  }

  /** Called by the web server once a customer has signed. */
  async announceSignature(signed: SignedContract): Promise<void> {
    await this.#safeSend(this.#ownerPhone, signed.ownerMessage);
    await this.#safeSend(signed.customerPhone, signed.customerMessage);

    // Signing is where a real name and ID number are captured, so it is the
    // point at which a second record for the same person becomes visible.
    if (!this.#directory) return;
    try {
      const identity = this.#directory.recordIdentity(
        signed.contract.customer_id,
        { name: signed.contract.signed_name ?? undefined, idNumber: signed.contract.signed_id_number ?? undefined },
        this.#owner.id,
      );
      if (identity.ownerMessage) await this.#safeSend(this.#ownerPhone, identity.ownerMessage);
    } catch (error) {
      this.#onError(error, { from: signed.customerPhone, messageId: '', type: 'text' });
    }
  }

  async #safeSend(to: string, body: string, tag: Pick<OutboundMessage, 'about' | 'kind'> = {}): Promise<void> {
    try {
      await this.#transport.sendText({ to, body, ...tag });
    } catch (error) {
      this.#onError(error, { from: to, messageId: '', type: 'text' });
    }
  }

  /**
   * An inspection has been submitted — tell Lukas, with the report.
   *
   * The second gate is a decision he makes, so he has to be handed what he
   * needs to make it: who checked it, the outcome, every failure spelled out,
   * and their findings in their own words. Without this nothing prompts him
   * and the customer waits on a message that never comes.
   */
  async inspectionSubmitted(jobId: string): Promise<void> {
    const job = this.#inspections.job(jobId);
    if (!job) return;

    const failed = this.#inspections.worksheet(jobId).filter((line) => line.answer === 'fail');
    const approval = this.#store.db
      .prepare("SELECT id FROM approvals WHERE item_id = ? AND status = 'approved' ORDER BY decided_at DESC LIMIT 1")
      .get(job.itemId) as { id: string } | undefined;
    const reference = approval ? referenceFor(approval.id) : null;

    const body =
      `*Inspection in* — ${job.description || 'item'}${job.customerName ? `, ${job.customerName}` : ''}.\n` +
      `Checked by ${job.claimedByName ?? 'staff'}. Outcome: *${job.outcome ?? 'unknown'}*.\n\n` +
      (failed.length > 0
        ? `*Failed:*\n${failed.map((line) => `  • ${line.text}${line.note ? ` — ${line.note}` : ''}`).join('\n')}\n\n`
        : 'Every check passed.\n\n') +
      `*What they found:*\n${job.findings || '(nothing written)'}\n\n` +
      (reference
        ? `Reply *RELEASE ${reference}* to send the agreement, or *HOLD ${reference} <reason>*.\n` +
          `If the check changed what it is worth, re-price it: *RELEASE ${reference} <amount> <reason>* — ` +
          'the customer is told the new figure and why before the agreement reaches them.\n' +
          'Nothing goes to the customer until you reply.'
        : 'No approved application is attached to this item, so there is nothing to release.');

    await this.#safeSend(this.#ownerPhone, body);
  }

  /**
   * *RECEIVED <ref>* — the item is in the shop.
   *
   * Reachable from both the owner path and the staff path, because either of
   * them may be the one standing at the counter when a customer walks in. It
   * is not an approval: nothing about the money changes, and what it unlocks
   * is only the customer's ability to sign (playbook section 7).
   */
  async #runReceived(event: InboundEvent, actor: User): Promise<boolean> {
    const command = parseReceivedCommand(event.text ?? '');
    if (!command) return false;

    const result = recordReceipt(this.#store, command, actor, {
      onReceived: (itemId, approvalId) => {
        // Check-in (spec 01, reminder plan): they are here, so every
        // reminder stops, and the booking conversation is finished.
        const visit = new VisitBook(this.#store).arrived(itemId, actor.id);
        if (visit?.conversation_id && this.#store.conversationById(visit.conversation_id)?.status === 'active') {
          this.#store.closeConversation(visit.conversation_id);
        }
        // A walk-in has no booking (playbook section 12): the conversation
        // that told them to come in is finished the same way.
        const item = this.#store.item(itemId);
        const conversation = item?.conversation_id ? this.#store.conversationById(item.conversation_id) : null;
        if (conversation?.status === 'active' && (JSON.parse(conversation.state) as { step?: string }).step === 'walk-in') {
          this.#store.closeConversation(conversation.id);
        }
        // The inspection becomes real work the moment the item is here.
        // docs/tasks/002 put this at approval time; receipt is the better
        // trigger now that there is one, because a queue full of items that
        // may never arrive is a queue nobody trusts.
        try {
          this.#inspections.open({ itemId, approvalId, actor: actor.id });
        } catch (error) {
          this.#onError(error, event);
        }
      },
      signingUrlFor: (approvalId) => {
        const contract = this.#store.db
          .prepare("SELECT token FROM contracts WHERE approval_id = ? AND status <> 'void' ORDER BY created_at DESC LIMIT 1")
          .get(approvalId) as { token: string } | undefined;
        return contract && this.#contracts ? this.#contracts.signingUrl(contract.token) : null;
      },
      ownerLabel: this.#ownerLabel,
    });

    await this.#transport.sendText({ to: event.from, body: result.reply });
    if (result.customerMessage && result.customerPhone) {
      await this.#safeSend(result.customerPhone, result.customerMessage);
    }
    return true;
  }

  async #deliveryFailure(message: OutboundMessage, error: Error): Promise<void> {
    this.#onError(error, { from: message.to, messageId: '', type: 'text' });
    // Report through the same window-aware path. Never recurse if the owner's
    // own template is unavailable; that failure stays visible in server logs.
    if (samePhone(message.to, this.#ownerPhone)) return;
    try {
      await this.#transport.sendText({ to: this.#ownerPhone,
        body: `Message to ${message.to} was not confirmed. ${error.message} Check WhatsApp Manager and the logs before retrying; do not assume delivery.` });
    } catch (notificationError) {
      this.#onError(notificationError, { from: this.#ownerPhone, messageId: '', type: 'text' });
    }
  }
}

/**
 * The one line the customer gets as the agent steps back.
 *
 * Said plainly, because the alternative is silence and a customer who thinks
 * they have been ignored. It promises a person, not a timeframe — Lukas has a
 * day job and an over-promise here is worse than none.
 */
function holdingLine(handover: Handover): string {
  // "A member of our team", never the manager or the owner: who decides what
  // inside the shop is not something the customer needs to know.
  if (handover.reason === 'negotiating') {
    return "That's for a member of our team to decide, not me — I've passed it across and you'll hear back here.";
  }
  if (handover.reason === 'existing-loan') {
    return "That's about a loan you already have, so I've asked a member of our team to answer it. You'll hear back here.";
  }
  if (handover.reason === 'ownership') {
    return "I'm not going to answer that one myself — I've passed it straight to a member of our team and they'll be in touch.";
  }
  return "Of course — I've asked a member of our team to pick this up with you. You'll get a reply here on this number.";
}

/** The AI's reason for a person, in the desk's terms. */
function fromAi(need: { reason: string; why: string }): Handover {
  const why = need.why.trim().replace(/\.$/, '');
  switch (need.reason) {
    case 'existing-loan': return { reason: 'existing-loan', why: why || 'About a loan they already have' };
    case 'ownership': return { reason: 'ownership', why: why || 'Something about ownership or the police' };
    case 'negotiating': return { reason: 'negotiating', why: why || 'Negotiating a figure' };
    case 'frustrated': return { reason: 'asked-for-a-person', why: `Upset — ${why || 'needs a person'}` };
    default: return { reason: 'asked-for-a-person', why: why || 'They asked for a person' };
  }
}

/** The plain acknowledgement while a person has the thread, without the AI. */
/** Enough to see the item and its evidence screens; not a flood on his phone. */
const MOST_APPROVAL_PHOTOS = 6;

const HELD_ACK ="Thanks — I've passed that on to the team member helping you. They'll reply here.";
