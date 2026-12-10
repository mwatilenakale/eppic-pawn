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
import { IntakeAgent, initialState, type IntakeState, type IntakeSubmission } from './intake/agent.ts';
import { CategoryGate, parseCategoryReply, type CategoryDecisionResult } from './intake/unknown.ts';
import { OTHER } from './intake/questions.ts';
import { HandoverDesk, detectHandover, parseHandoverCommand, type Handover } from './intake/handover.ts';
import { Forfeiture, parseForfeitCommand } from './book/forfeit.ts';
import { Extensions, parseExtendCommand } from './book/extend.ts';
import { Repayments, parseRepayCommand } from './book/repay.ts';
import { ApprovalWorkflow } from './approval/index.ts';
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
import { metaTimestampToIso, samePhone, type InboundEvent } from './whatsapp/webhook.ts';
import { can } from './staff/access.ts';
import { parseReceivedCommand, recordReceipt } from './intake/received.ts';
import { InspectionQueue } from './inspection/queue.ts';
import { referenceFor } from './reference.ts';
import { ReleaseGate, parseReleaseCommand } from './approval/release.ts';
import { WindowAwareTransport, type WhatsAppTransport, type OutboundMessage } from './whatsapp/transport.ts';
import { Collections } from './book/collections.ts';
import { QuoteService } from './valuator/quotes.ts';
import type { EstimateInput } from './valuator/prompt.ts';
import { validateDownloadedEvidence, validateVoiceNote, VOICE_FALLBACK, VOICE_UNCLEAR, MEDIA_FALLBACK } from './whatsapp/media.ts';
import type { ConversationBrain, TurnRecord } from './brain/index.ts';
import { DOCUMENT_PHOTO_KINDS } from './brain/prompt.ts';
import { log, redactPhone } from './log.ts';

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
  readonly #store: Store;
  readonly #transport: WhatsAppTransport;
  readonly #intake: IntakeAgent;
  readonly #approvals: ApprovalWorkflow;
  readonly #ownerPhone: string;
  readonly #owner: User;
  readonly #valuator: Valuator | null;
  readonly #quotes: QuoteService;
  readonly #customerQueues = new Map<string, Promise<void>>();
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
  readonly #forfeiture: Forfeiture;
  readonly #extensions: Extensions;
  readonly #repayments: Repayments;
  readonly #onError: (error: unknown, event: InboundEvent) => void;
  readonly #brain: ConversationBrain | null;

  constructor(options: RouterOptions) {
    this.#store = options.store;
    const onFailure = (message: OutboundMessage, error: Error) => this.#deliveryFailure(message, error);
    this.#transport = new WindowAwareTransport(options.transport, {
      lastInboundAt: (phone) => options.store.lastInboundAt(phone), clock: options.clock, onFailure,
    });
    this.collections = new Collections(options.store, options.rules, options.transport, { clock: options.clock, onFailure });
    this.#intake = new IntakeAgent(options.store, options.rules);
    this.#approvals = new ApprovalWorkflow(options.store, options.rules);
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
    this.#forfeiture = new Forfeiture(options.store, options.rules, this.#book);
    this.#extensions = new Extensions(options.store, options.rules, this.#book, this.#valuator);
    this.#repayments = new Repayments(options.store, options.rules, this.#book);
    this.#onError = options.onError ?? ((error) => console.error('[agent]', error));
    this.#brain = options.brain ?? null;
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
        await this.#handleOwner(event);
        return;
      }

      // A number in `users` is somebody who works here. Without this branch a
      // member of staff texting *BOOK* was answered with "which one do you
      // have?" — the agent started taking a pawn application from the hire.
      const staff = this.#store.userByPhone(event.from);
      if (staff) {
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
    if (await this.#handedToAPerson(event)) return;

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
    if (media && reading?.understanding?.photo) {
      note = `[photo] ${reading.understanding.photo.shows}${text ? ` — caption: ${text}` : ''}`;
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
    for (const reply of outcome.replies) await this.#transport.sendText({ to: event.from, body: reply });

    // "Can we take a smartwatch?" — a question, not an approval request.
    for (const message of outcome.ownerMessages ?? []) {
      await this.#transport.sendText({ to: this.#ownerPhone, body: message });
    }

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
          })
          .catch((error) => {
            this.#onError(error, { from: submission.customer.phone, messageId: '', type: 'text' });
            return null;
          });

    const request = this.#approvals.request(submission, [], quote?.valuation);
    await this.#transport.sendText({ to: this.#ownerPhone, body: request.ownerMessage });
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

    const query = parseBookCommand(event.text ?? '');
    if (query) {
      await this.#transport.sendText({ to: event.from, body: this.#answer(query, staff) });
      return;
    }

    // Staff can take a thread and answer as the shop. They still cannot
    // approve — SAY is a message and nothing else, and a figure typed into it
    // changes no loan, approval or ledger row.
    if (await this.#runHandover(event, staff)) return;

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

    const result = this.#desk.run(command, user);
    await this.#transport.sendText({ to: event.from, body: result.ownerMessage });

    if (result.customerMessage && result.customerPhone) {
      await this.#transport.sendText({ to: result.customerPhone, body: result.customerMessage });
    }
    return true;
  }

  /** The intake has stalled on one question. Put a person on it. */
  async #escalateStuck(phone: string): Promise<void> {
    const customer = this.#store.customerByPhone(phone);
    const conversation = customer ? this.#store.activeConversation(customer.id) : null;
    if (!conversation) return;

    const handover = { reason: 'lost' as const, why: "Two messages in a row I couldn't make sense of" };
    const message = this.#desk.escalate(conversation, handover, customer!.name, phone);
    if (!message) return;

    await this.#transport.sendText({ to: this.#ownerPhone, body: message });

    const line =
      `I'm not following you properly, sorry — rather than keep guessing I've asked ${this.#ownerLabel} to take this over. ` +
      'Someone will reply here on this number.';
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
  async #handedToAPerson(event: InboundEvent): Promise<boolean> {
    let customer = this.#store.customerByPhone(event.from);
    let conversation = customer ? this.#store.activeConversation(customer.id) : null;
    const handover = detectHandover(event.text ?? '');
    if (!conversation) {
      if (!handover) return false;
      // Escalation must not depend on a preceding hello. Create the transcript
      // before processing this very first message, then let the normal desk
      // hold it. No approval, loan or owner-only decision is made here.
      customer ??= this.#store.upsertCustomer(event.from);
      conversation = this.#store.openConversation(customer.id, initialState(customer.name));
    }

    // A person has it, or is being waited on. Record what the customer said
    // and say nothing.
    if (conversation.held_reason) {
      this.#store.recordInbound({
        conversationId: conversation.id,
        providerMessageId: event.messageId,
        body: event.text ?? (event.mediaId ? '[photo]' : ''),
        at: metaTimestampToIso(event.timestamp),
      });
      return true;
    }

    if (!handover) return false;

    this.#store.recordInbound({
      conversationId: conversation.id,
      providerMessageId: event.messageId,
      body: event.text ?? '',
      at: metaTimestampToIso(event.timestamp),
    });

    const message = this.#desk.escalate(conversation, handover, customer!.name, event.from);
    if (message) await this.#transport.sendText({ to: this.#ownerPhone, body: message });

    const holding = holdingLine(handover, this.#ownerLabel);
    await this.#transport.sendText({ to: event.from, body: holding });
    this.#store.recordOutbound({ conversationId: conversation.id, body: holding });
    return true;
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

    // A ruling on a possible-duplicate pair is not an approval, and must never
    // be read as one.
    const ruling = parseDuplicateReply(event.text ?? '');
    if (ruling && this.#directory) {
      const resolution = this.#directory.resolve(ruling.reference, ruling.status, this.#owner);
      await this.#transport.sendText({ to: this.#ownerPhone, body: resolution.ownerMessage });
      return;
    }

    const result = this.#approvals.handleOwnerReply(event.text ?? '', this.#owner);
    await this.#transport.sendText({ to: this.#ownerPhone, body: result.ownerMessage });

    if (result.customerMessage && result.customerPhone) {
      await this.#transport.sendText({ to: result.customerPhone, body: result.customerMessage });

      // Keep the customer's own transcript complete, and close the thread:
      // the application is decided, so the next message starts a new one.
      const conversationId = result.approval?.conversation_id;
      if (conversationId) {
        this.#store.recordOutbound({ conversationId, body: result.customerMessage });
      }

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

  async #safeSend(to: string, body: string): Promise<void> {
    try {
      await this.#transport.sendText({ to, body });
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
function holdingLine(handover: Handover, owner: string): string {
  if (handover.reason === 'negotiating') {
    return `That's ${owner}'s to decide, not mine — I've passed it across and you'll hear back directly.`;
  }
  if (handover.reason === 'existing-loan') {
    return `That's about a loan you already have, so I'd rather ${owner} answered it. I've sent it across now.`;
  }
  if (handover.reason === 'ownership') {
    return `I'm not going to answer that one myself — I've passed it straight to ${owner} and someone will be in touch.`;
  }
  return `Of course — I've asked ${owner} to pick this up with you directly. You'll get a reply here on this number.`;
}

