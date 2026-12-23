/**
 * The conversation AI: one engine for text, photos and voice notes.
 *
 * Why this exists. Until December 2026 every customer reply was a scripted
 * line chosen by regular expressions, and OpenAI was asked one thing only —
 * what an item is worth, once intake had finished. A customer who said "it's
 * a 2016 Hilux" and then "it has 182 000 km" was talking to a machine that
 * could not connect the two; a photo was stored and never looked at; a voice
 * note was refused. This module reads every customer message in the context
 * of the whole conversation and returns what it means.
 *
 * What it is not allowed to do is decide anything. It returns an
 * `Understanding`; `intake/agent.ts` applies the parts that fit the
 * playbook's question plan and ignores the rest, and the drafted reply is used
 * only after `guard.ts` has passed it and only when it asks for the same next
 * thing the state machine would. Submissions, owner approvals, the release
 * gate, figures: all untouched, all where they were.
 *
 * When it cannot help — no key, the playbook's AI budget spent, OpenAI down
 * or slow — it returns nothing and the scripted agent carries on exactly as
 * before. The shop never stops answering because the AI did.
 *
 * Called over plain `fetch`, like the valuator: no second runtime dependency.
 */

import { randomUUID } from 'node:crypto';
import type { Rules } from '../playbook/index.ts';
import type { Store } from '../store/index.ts';
import type { Budget } from '../ai/budget.ts';
import { log, logError } from '../log.ts';
import { guardReply } from './guard.ts';
import { systemPrompt, turnSchema, userPrompt, type RawTurn, type TurnContext } from './prompt.ts';
import type { Confirmation, ItemChange, PersonReason, TurnIntent, Understanding } from './types.ts';
import {
  STAFF_ACTIONS, heldSystemPrompt, heldTurnSchema, heldUserPrompt, staffSystemPrompt, staffTurnSchema, staffUserPrompt,
  type HeldTurnInput, type RawHeldTurn, type RawStaffTurn, type StaffAction, type StaffTurnInput,
} from './staff.ts';

/** What a message from Lukas or staff means. Checked again in code before anything is done. */
export interface StaffReading {
  action: StaffAction;
  caseRef: string | null;
  messageToCustomer: string | null;
  verbatim: boolean;
  decisionCommand: string | null;
  bookCommand: string | null;
  replyToStaff: string | null;
  reasoning: string;
}

/** The AI's answer to a customer while a person has their conversation. */
export interface HeldReading {
  /** Already through the guard; null when there is nothing to say or it failed. */
  reply: string | null;
  summaryForStaff: string;
  photo: { kind: string; shows: string } | null;
  replyRejected?: string;
}

export interface JsonCallResult<T> {
  value: T | null;
  outcome: CallOutcome;
  reason: string;
  latencyMs: number;
}

const CHAT_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const TRANSCRIBE_ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions';
const DEFAULT_TRANSCRIBE_MODEL = 'gpt-4o-mini-transcribe';

/** WhatsApp gives up on a reply long before a person does; so do we. */
const DEFAULT_TIMEOUT_MS = 25_000;

export interface BrainOptions {
  apiKey: string;
  rules: Rules;
  store: Store;
  budget?: Budget | null;
  /** Never to appear in a customer reply. */
  ownerName?: string | null;
  model?: string;
  transcribeModel?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface UnderstandRequest {
  context: TurnContext;
  text: string;
  via: 'text' | 'image' | 'voice';
  image?: { content: Buffer; mimeType: string } | null;
}

export type CallOutcome = 'ok' | 'refused' | 'error' | 'timeout';

export interface UnderstandResult {
  understanding: Understanding | null;
  outcome: CallOutcome;
  reason: string;
  model: string;
  latencyMs: number;
}

export interface TranscribeResult {
  text: string | null;
  outcome: CallOutcome;
  reason: string;
  latencyMs: number;
}

export interface TurnRecord {
  conversationId: string | null;
  inputKind: 'text' | 'image' | 'voice' | 'document';
  model: string;
  outcome: CallOutcome | 'off' | 'skipped';
  understanding: Understanding | null;
  replySource: 'ai' | 'script';
  fallbackReason: string;
  latencyMs: number;
}

export class ConversationBrain {
  readonly #options: BrainOptions;
  readonly #fetch: typeof globalThis.fetch;
  readonly model: string;
  readonly transcribeModel: string;

  constructor(options: BrainOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? globalThis.fetch;
    // The playbook's routine model, unless the deployment says otherwise.
    this.model = options.model ?? options.budget?.modelFor('routine') ?? options.rules.playbook.aiBudget.routineModel;
    this.transcribeModel = options.transcribeModel ?? DEFAULT_TRANSCRIBE_MODEL;
  }

  /** Reads one customer message. Never throws: a failure is a scripted reply, not an error to the customer. */
  async understand(request: UnderstandRequest): Promise<UnderstandResult> {
    const started = Date.now();
    const base = { model: this.model, understanding: null };

    const refusal = this.#gate('conversation', this.model);
    if (refusal) return { ...base, outcome: 'refused', reason: refusal, latencyMs: 0 };

    const content: unknown[] = [{ type: 'text', text: userPrompt({ context: request.context, text: request.text, via: request.via, hasImage: Boolean(request.image) }) }];
    if (request.image) {
      content.push({
        type: 'image_url',
        image_url: { url: `data:${request.image.mimeType};base64,${request.image.content.toString('base64')}`, detail: 'high' },
      });
    }

    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: 'system', content: systemPrompt(this.#options.rules) },
        { role: 'user', content },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'eppic_turn', strict: true, schema: turnSchema(this.#options.rules) } },
      // Customer conversations are not kept by the provider for its own use.
      store: false,
    };
    // Reasoning models answer faster with little deliberation, and this is a
    // reading task, not a research one. Older models reject the parameter.
    if (/^(gpt-5|o\d)/.test(this.model)) body['reasoning_effort'] = process.env['OPENAI_CHAT_REASONING'] ?? 'low';

    try {
      const response = await this.#fetch(CHAT_ENDPOINT, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#options.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`OpenAI returned ${response.status}: ${(await response.text()).slice(0, 300)}`);

      const payload = (await response.json()) as {
        choices?: { message?: { content?: string | null; refusal?: string | null } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      this.#options.budget?.record('conversation', {
        model: this.model,
        promptTokens: payload.usage?.prompt_tokens ?? 0,
        completionTokens: payload.usage?.completion_tokens ?? 0,
      });

      const message = payload.choices?.[0]?.message;
      if (message?.refusal) throw new Error(`model refused: ${message.refusal.slice(0, 200)}`);
      if (!message?.content) throw new Error('empty answer');

      const understanding = this.#read(JSON.parse(message.content) as RawTurn, request.context);
      const latencyMs = Date.now() - started;
      log('ai.understood', {
        model: this.model,
        via: request.via,
        image: Boolean(request.image),
        ms: latencyMs,
        intent: understanding.intent,
        name: Boolean(understanding.customerName),
        category: understanding.category ?? 'none',
        described: Boolean(understanding.itemDescription),
        answers: understanding.answers.length,
        itemChange: understanding.itemChange !== 'none' ? understanding.itemChange : undefined,
        needsPerson: understanding.needsPerson?.reason,
        photoKind: understanding.photo?.kind ?? undefined,
        asks: understanding.replyAsks,
        replyRejected: understanding.replyRejected ?? undefined,
        tokensIn: payload.usage?.prompt_tokens ?? 0,
        tokensOut: payload.usage?.completion_tokens ?? 0,
      });
      return { understanding, outcome: 'ok', reason: '', model: this.model, latencyMs };
    } catch (error) {
      const latencyMs = Date.now() - started;
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      logError('ai.understand_failed', error, { model: this.model, via: request.via, ms: latencyMs, timeout: timedOut });
      return { ...base, outcome: timedOut ? 'timeout' : 'error', reason: errorText(error), latencyMs };
    }
  }

  /**
   * Reads a message from Lukas or a member of staff against the open cases.
   * Never throws; on any failure the caller falls back to plain-word rules.
   */
  async readStaff(input: StaffTurnInput): Promise<JsonCallResult<StaffReading>> {
    const result = await this.#json<RawStaffTurn>('eppic_staff_turn', staffSystemPrompt(this.#options.rules), [{ type: 'text', text: staffUserPrompt(input) }], staffTurnSchema(), 'staff');
    if (!result.value) return { ...result, value: null };
    const raw = result.value;
    const action = (STAFF_ACTIONS as readonly string[]).includes(raw.action) ? (raw.action as StaffAction) : 'clarify';
    const reading: StaffReading = {
      action,
      caseRef: raw.case_ref && input.cases.some((entry) => entry.ref === raw.case_ref) ? raw.case_ref : null,
      messageToCustomer: raw.message_to_customer?.trim() ? raw.message_to_customer.trim().slice(0, 1000) : null,
      verbatim: Boolean(raw.verbatim),
      decisionCommand: raw.decision_command?.trim() ? raw.decision_command.trim().slice(0, 120) : null,
      bookCommand: raw.book_command?.trim() ? raw.book_command.trim().slice(0, 80) : null,
      replyToStaff: raw.reply_to_staff?.trim() ? raw.reply_to_staff.trim().slice(0, 800) : null,
      reasoning: (raw.reasoning ?? '').slice(0, 600),
    };
    log('ai.staff_understood', { role: input.role, action: reading.action, case: reading.caseRef ?? 'none', ms: result.latencyMs });
    return { ...result, value: reading };
  }

  /** Talks to a customer while a person has their conversation. Never throws. */
  async heldReply(input: HeldTurnInput, image: { content: Buffer; mimeType: string } | null): Promise<JsonCallResult<HeldReading>> {
    const content: unknown[] = [{ type: 'text', text: heldUserPrompt({ ...input, hasImage: Boolean(image) }) }];
    if (image) content.push({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.content.toString('base64')}`, detail: 'high' } });
    const result = await this.#json<RawHeldTurn>('eppic_held_turn', heldSystemPrompt(this.#options.rules), content, heldTurnSchema(), 'held');
    if (!result.value) return { ...result, value: null };
    const raw = result.value;
    const reply = (raw.reply ?? '').trim();
    const guard = reply ? guardReply(reply, { ownerName: this.#options.ownerName }) : { ok: true as const };
    const manager = reply && /\bmanager\b/i.test(reply);
    const rejected = !guard.ok ? (guard as { reason: string }).reason : manager ? 'names the manager during a handover' : undefined;
    const reading: HeldReading = {
      reply: reply && !rejected ? reply : null,
      summaryForStaff: (raw.summary_for_staff ?? '').trim().slice(0, 400),
      photo: raw.photo ? { kind: String(raw.photo.kind).toLowerCase().trim(), shows: String(raw.photo.shows ?? '').slice(0, 300) } : null,
      ...(rejected ? { replyRejected: rejected } : {}),
    };
    log('ai.held_reply', { image: Boolean(image), replied: Boolean(reading.reply), rejected: rejected ?? undefined, ms: result.latencyMs });
    return { ...result, value: reading };
  }

  /** One strict-JSON chat call, counted against the shared budget. */
  async #json<T>(name: string, system: string, content: unknown[], schema: Record<string, unknown>, label: string): Promise<JsonCallResult<T>> {
    const started = Date.now();
    const refusal = this.#gate('conversation', this.model);
    if (refusal) return { value: null, outcome: 'refused', reason: refusal, latencyMs: 0 };
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content }],
      response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
      store: false,
    };
    if (/^(gpt-5|o\d)/.test(this.model)) body['reasoning_effort'] = process.env['OPENAI_CHAT_REASONING'] ?? 'low';
    try {
      const response = await this.#fetch(CHAT_ENDPOINT, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#options.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`OpenAI returned ${response.status}: ${(await response.text()).slice(0, 300)}`);
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string | null; refusal?: string | null } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      this.#options.budget?.record('conversation', {
        model: this.model, promptTokens: payload.usage?.prompt_tokens ?? 0, completionTokens: payload.usage?.completion_tokens ?? 0,
      });
      const message = payload.choices?.[0]?.message;
      if (message?.refusal) throw new Error(`model refused: ${message.refusal.slice(0, 200)}`);
      if (!message?.content) throw new Error('empty answer');
      return { value: JSON.parse(message.content) as T, outcome: 'ok', reason: '', latencyMs: Date.now() - started };
    } catch (error) {
      const latencyMs = Date.now() - started;
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      logError(`ai.${label}_failed`, error, { model: this.model, ms: latencyMs, timeout: timedOut });
      return { value: null, outcome: timedOut ? 'timeout' : 'error', reason: errorText(error), latencyMs };
    }
  }

  /** A WhatsApp voice note to text. Null when it could not be done. */
  async transcribe(audio: { content: Buffer; mimeType: string }): Promise<TranscribeResult> {
    const started = Date.now();
    const refusal = this.#gate('transcription', this.transcribeModel);
    if (refusal) return { text: null, outcome: 'refused', reason: refusal, latencyMs: 0 };

    try {
      const form = new FormData();
      const type = audio.mimeType.split(';')[0]!.trim();
      form.append('file', new Blob([new Uint8Array(audio.content)], { type }), `voice.${audioExtension(type)}`);
      form.append('model', this.transcribeModel);
      form.append('response_format', 'json');
      // Spellings the model would otherwise guess at.
      form.append('prompt', `A customer of a pawn shop in Windhoek, Namibia, talking about an item to pawn or sell: ${this.#options.rules.categories.map((category) => category.label).join(', ')}. Brands like Toyota Hilux, VW Polo, Samsung Galaxy, iPhone, PlayStation, Hisense, Lenovo.`);

      const response = await this.#fetch(TRANSCRIBE_ENDPOINT, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#options.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`OpenAI returned ${response.status}: ${(await response.text()).slice(0, 300)}`);

      const payload = (await response.json()) as { text?: string; usage?: { input_tokens?: number; output_tokens?: number } };
      this.#options.budget?.record('transcription', {
        model: this.transcribeModel,
        promptTokens: payload.usage?.input_tokens ?? 0,
        completionTokens: payload.usage?.output_tokens ?? 0,
      });

      const text = (payload.text ?? '').trim();
      const latencyMs = Date.now() - started;
      log('ai.transcribed', { model: this.transcribeModel, ms: latencyMs, bytes: audio.content.length, chars: text.length });
      if (!text) return { text: null, outcome: 'error', reason: 'nothing heard', latencyMs };
      return { text, outcome: 'ok', reason: '', latencyMs };
    } catch (error) {
      const latencyMs = Date.now() - started;
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      logError('ai.transcribe_failed', error, { model: this.transcribeModel, ms: latencyMs, timeout: timedOut });
      return { text: null, outcome: timedOut ? 'timeout' : 'error', reason: errorText(error), latencyMs };
    }
  }

  /** One row per turn in `ai_turns`, and one log line saying who wrote the reply. */
  recordTurn(turn: TurnRecord): void {
    const understanding = turn.understanding;
    const applied = understanding
      ? {
          name: Boolean(understanding.customerName),
          category: understanding.category,
          variant: understanding.variant,
          description: understanding.itemDescription,
          answers: understanding.answers.map((answer) => `${answer.questionId}=${answer.answer}`),
          photo: understanding.photo,
          declinedPhotos: understanding.declinedPhotoKinds,
          asks: understanding.replyAsks,
          replyRejected: understanding.replyRejected ?? null,
        }
      : {};
    try {
      this.#options.store.db
        .prepare(
          `INSERT INTO ai_turns (id, at, conversation_id, input_kind, model, outcome, intent, applied,
             reply_source, fallback_reason, reasoning, latency_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          randomUUID(), new Date().toISOString(), turn.conversationId, turn.inputKind, turn.model, turn.outcome,
          understanding?.intent ?? '', JSON.stringify(applied), turn.replySource, turn.fallbackReason.slice(0, 300),
          (understanding?.reasoning ?? '').slice(0, 1000), turn.latencyMs,
        );
    } catch (error) {
      logError('ai.turn_record_failed', error);
    }
    log('ai.reply', { input: turn.inputKind, outcome: turn.outcome, source: turn.replySource, reason: turn.fallbackReason || undefined });
  }

  #gate(purpose: 'conversation' | 'transcription', model: string): string | null {
    const budget = this.#options.budget;
    if (!budget) return null;
    const verdict = budget.check(purpose);
    if (verdict.allowed) return null;
    budget.recordRefusal(purpose, model, verdict.reason);
    log('ai.budget_refused', { purpose, model });
    return verdict.reason;
  }

  /** From the wire format to ours, keeping only what the playbook recognises. */
  #read(raw: RawTurn, context: TurnContext): Understanding {
    const rules = this.#options.rules;
    const category = raw.category === 'other' || rules.categories.some((known) => known.slug === raw.category) ? raw.category : null;
    const variants = category && category !== 'other' ? rules.variantsFor(category).map((group) => group.variant).filter(Boolean) : [];
    const variant = raw.variant && variants.includes(raw.variant.toLowerCase()) ? raw.variant.toLowerCase() : null;

    const answers = (raw.answers ?? [])
      .filter((answer) => ['yes', 'no', 'unsure'].includes(answer.answer) && typeof answer.question_id === 'string')
      .map((answer) => ({ questionId: answer.question_id, answer: answer.answer as Confirmation, customerWords: (answer.customer_words ?? '').slice(0, 300) }));

    const name = cleanName(raw.customer_name);
    const amount = typeof raw.requested_amount_nad === 'number' && raw.requested_amount_nad > 0 && raw.requested_amount_nad < 10_000_000
      ? Math.round(raw.requested_amount_nad) : null;

    const reply = (raw.reply ?? '').trim();
    const guard = guardReply(reply, { ownerName: this.#options.ownerName });

    return {
      intent: (['greeting', 'item_info', 'answer', 'question', 'price_question', 'smalltalk', 'correction', 'frustration', 'other'].includes(raw.intent) ? raw.intent : 'other') as TurnIntent,
      customerName: name && !rules.category(name) ? name : null,
      category,
      variant,
      itemDescription: raw.item_description?.trim() ? raw.item_description.trim().slice(0, 500) : null,
      answers,
      declinedPhotoKinds: Array.isArray(raw.declined_photo_kinds) ? raw.declined_photo_kinds.map((kind) => String(kind).toLowerCase().trim()).slice(0, 10) : [],
      photo: raw.photo ? { kind: String(raw.photo.kind).toLowerCase().trim(), shows: String(raw.photo.shows ?? '').slice(0, 300) } : null,
      requestedAmountNad: amount,
      itemChange: (['none', 'correction', 'replace', 'additional', 'unclear'].includes(raw.item_change ?? '') ? raw.item_change : 'none') as ItemChange,
      needsPerson: raw.needs_person && ['asked-for-a-person', 'existing-loan', 'ownership', 'negotiating', 'frustrated'].includes(raw.needs_person.reason)
        ? { reason: raw.needs_person.reason as PersonReason, why: String(raw.needs_person.why ?? '').slice(0, 200) }
        : null,
      reply: guard.ok ? reply : null,
      replyAsks: (raw.reply_asks ?? '').trim() || context.stepKey,
      reasoning: (raw.reasoning ?? '').slice(0, 1000),
      ...(guard.ok ? {} : { replyRejected: guard.reason }),
    };
  }
}

/** A person's name, tidied — or null if it does not look like one. */
function cleanName(raw: string | null): string | null {
  if (!raw) return null;
  const name = raw.replace(/[^\p{L}\p{M}'\- ]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 60 || name.split(' ').length > 4) return null;
  if (!/\p{L}{2}/u.test(name)) return null;
  return name.replace(/(^|[\s'-])\p{Ll}/gu, (letter) => letter.toUpperCase());
}

function audioExtension(mimeType: string): string {
  if (/ogg|opus/.test(mimeType)) return 'ogg';
  if (/mpeg|mp3/.test(mimeType)) return 'mp3';
  if (/mp4|m4a|aac/.test(mimeType)) return 'm4a';
  if (/amr/.test(mimeType)) return 'amr';
  if (/wav/.test(mimeType)) return 'wav';
  if (/webm/.test(mimeType)) return 'webm';
  return 'ogg';
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300);
}

/**
 * Builds the brain from the environment, or returns null and says why.
 * `CONVERSATION_AI=off` is the switch back to the scripted agent.
 */
export function createBrain(options: Omit<BrainOptions, 'apiKey'> & { apiKey: string | null | undefined }): ConversationBrain | null {
  if ((process.env['CONVERSATION_AI'] ?? '').toLowerCase() === 'off') {
    log('ai.conversation', { enabled: false, why: 'CONVERSATION_AI=off' });
    return null;
  }
  if (!options.apiKey) {
    log('ai.conversation', { enabled: false, why: 'OPENAI_API_KEY not set, so replies are scripted' });
    return null;
  }
  const brain = new ConversationBrain({ ...options, apiKey: options.apiKey, model: options.model ?? process.env['OPENAI_CHAT_MODEL'] ?? undefined });
  log('ai.conversation', { enabled: true, model: brain.model, transcribe: brain.transcribeModel });
  return brain;
}
