/**
 * Sending and receiving on WhatsApp.
 *
 * The rest of the system talks to this interface, never to Meta directly, so
 * the intake and approval logic can be exercised end to end without a Meta
 * account — which matters, because that account is a prerequisite with its own
 * lead time (whatsapp-agent/CLAUDE.md, open question 1).
 */

import { updateTemplate, type TemplateMessage } from './templates.ts';
import { log, logError, redactPhone, describeMetaError } from '../log.ts';

export interface OutboundMessage {
  to: string;
  body: string;
  template?: TemplateMessage;
  /** Collection notices must not retry a possibly accepted POST. */
  singleAttempt?: boolean;
  /** For a message to staff: the customer conversation it is about. Not sent. */
  about?: string | null;
  /** For a message to staff: what sort of message it is. Not sent. */
  kind?: 'approval' | 'handover' | 'forward' | 'case' | 'reply' | 'ask-amount' | 'ask-reason' | 'ask-cancelled' | 'other';
}

export interface DownloadedMedia {
  content: Buffer;
  mimeType: string;
  extension: string;
}

export interface WhatsAppTransport {
  sendText(message: OutboundMessage): Promise<string>;
  sendTemplate?(message: TemplateMessage): Promise<string>;
  /**
   * A picture, to the owner or staff only (conversation-design.md item 6).
   * Optional: a transport that cannot send one leaves the message's text
   * list of photos as the only mention.
   */
  sendImage?(message: OutboundImage): Promise<string>;
  /**
   * A short message with up to three reply buttons, to the owner only
   * (process review T7). Optional: without it the typed commands in the
   * approval message are the only way to answer, as before.
   */
  sendButtons?(message: OutboundButtons): Promise<string>;
  downloadMedia(mediaId: string): Promise<DownloadedMedia>;
}

/** Meta's limits for interactive reply buttons. */
export const MOST_REPLY_BUTTONS = 3;
export const REPLY_BUTTON_TITLE_LIMIT = 20;
export const REPLY_BUTTON_BODY_LIMIT = 1024;

export interface OutboundButtons {
  to: string;
  body: string;
  /** `id` comes back in the webhook when pressed; `title` is what he sees. */
  buttons: { id: string; title: string }[];
  about?: string | null;
  kind?: OutboundMessage['kind'];
}

export interface OutboundImage {
  to: string;
  content: Buffer;
  mimeType: string;
  caption: string;
  about?: string | null;
}

export class WhatsAppError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'WhatsAppError';
    this.status = status;
  }
}

export interface CloudApiOptions {
  token: string;
  phoneNumberId: string;
  apiVersion?: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  /** Retries on 429 and 5xx; WhatsApp rate-limits in normal operation. */
  maxAttempts?: number;
  retryDelayMs?: number;
}

/** WhatsApp Cloud API (Meta Graph). */
export class CloudApiTransport implements WhatsAppTransport {
  readonly #options: Required<Omit<CloudApiOptions, 'fetch'>> & { fetch: typeof globalThis.fetch };

  constructor(options: CloudApiOptions) {
    this.#options = {
      apiVersion: 'v21.0',
      baseUrl: 'https://graph.facebook.com',
      maxAttempts: 3,
      retryDelayMs: 500,
      fetch: options.fetch ?? globalThis.fetch,
      ...options,
    };
  }

  async sendText({ to, body, singleAttempt }: OutboundMessage): Promise<string> {
    const { baseUrl, apiVersion, phoneNumberId, token } = this.#options;
    const response = await this.#withRetry(() =>
      this.#options.fetch(`${baseUrl}/${apiVersion}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'text',
          text: { preview_url: false, body },
        }),
      }), singleAttempt ? 1 : this.#options.maxAttempts,
    );

    const payload = (await response.json()) as { messages?: { id: string }[] };
    const messageId = payload.messages?.[0]?.id ?? '';
    // A 200 with no message id means Meta accepted the request and queued
    // nothing — rare, and otherwise invisible, since the caller only sees an
    // empty string back.
    log('whatsapp.sent', {
      to: redactPhone(to),
      bodyLength: body.length,
      accepted: Boolean(messageId),
      messageId: messageId ? `${messageId.slice(0, 12)}…` : '(none returned)',
    });
    return messageId;
  }

  /** Upload the bytes to Meta, then send them as an image message. */
  async sendImage({ to, content, mimeType, caption }: OutboundImage): Promise<string> {
    const { baseUrl, apiVersion, phoneNumberId, token } = this.#options;
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([new Uint8Array(content)], { type: mimeType }), `photo.${extensionFor(mimeType)}`);
    const upload = await this.#withRetry(() => this.#options.fetch(`${baseUrl}/${apiVersion}/${phoneNumberId}/media`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form,
    }));
    const { id: mediaId } = (await upload.json()) as { id?: string };
    if (!mediaId) throw new WhatsAppError('Meta returned no media id for the upload');
    const response = await this.#withRetry(() => this.#options.fetch(`${baseUrl}/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'image', image: { id: mediaId, caption: caption.slice(0, 1000) } }),
    }), 1);
    const payload = (await response.json()) as { messages?: { id: string }[] };
    const messageId = payload.messages?.[0]?.id ?? '';
    log('whatsapp.image_sent', { to: redactPhone(to), bytes: content.length, accepted: Boolean(messageId) });
    return messageId;
  }

  /** An interactive "button" message. Single attempt: a press must never arrive twice. */
  async sendButtons({ to, body, buttons }: OutboundButtons): Promise<string> {
    if (buttons.length === 0 || buttons.length > MOST_REPLY_BUTTONS) throw new WhatsAppError(`Between 1 and ${MOST_REPLY_BUTTONS} buttons are allowed`);
    const { baseUrl, apiVersion, phoneNumberId, token } = this.#options;
    const response = await this.#withRetry(() => this.#options.fetch(`${baseUrl}/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: body.slice(0, REPLY_BUTTON_BODY_LIMIT) },
          action: { buttons: buttons.map(({ id, title }) => ({ type: 'reply', reply: { id, title: title.slice(0, REPLY_BUTTON_TITLE_LIMIT) } })) },
        },
      }),
    }), 1);
    const payload = (await response.json()) as { messages?: { id: string }[] };
    const messageId = payload.messages?.[0]?.id ?? '';
    log('whatsapp.buttons_sent', { to: redactPhone(to), buttons: buttons.length, accepted: Boolean(messageId) });
    return messageId;
  }

  async downloadMedia(mediaId: string): Promise<DownloadedMedia> {
    const { baseUrl, apiVersion, token } = this.#options;
    const lookup = await this.#withRetry(() =>
      this.#options.fetch(`${baseUrl}/${apiVersion}/${mediaId}`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    const { url, mime_type: mimeType } = (await lookup.json()) as { url: string; mime_type: string };

    const download = await this.#withRetry(() =>
      this.#options.fetch(url, { headers: { authorization: `Bearer ${token}` } }),
    );

    return {
      content: Buffer.from(await download.arrayBuffer()),
      mimeType: mimeType ?? 'application/octet-stream',
      extension: extensionFor(mimeType),
    };
  }

  async sendTemplate(message: TemplateMessage): Promise<string> {
    if (!message.name || !message.language || message.parameters.some((value) => !value.trim())) {
      throw new WhatsAppError('Missing template name, language or parameter');
    }
    const { baseUrl, apiVersion, phoneNumberId, token } = this.#options;
    try {
      const response = await this.#withRetry(() => this.#options.fetch(`${baseUrl}/${apiVersion}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: message.to,
          type: 'template', template: { name: message.name, language: { code: message.language },
            components: [{ type: 'body', parameters: message.parameters.map((text) => ({ type: 'text', text })) }] } }),
      }), 1);
      const payload = await response.json() as { messages?: { id: string }[] };
      const id = payload.messages?.[0]?.id;
      if (!id) throw new WhatsAppError('Meta accepted no message ID; delivery is unconfirmed');
      return id;
    } catch (error) {
      throw new WhatsAppError(`Template ${message.name} (${message.language}) could not be sent. Check that it exists, is approved and has the expected parameters. ${error instanceof Error ? error.message : 'Unknown failure'}`, error instanceof WhatsAppError ? error.status : 0);
    }
  }

  async #withRetry(call: () => Promise<Response>, maxAttempts = this.#options.maxAttempts): Promise<Response> {
    let lastError: WhatsAppError | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let response: Response;
      try {
        response = await call();
      } catch (error) {
        lastError = new WhatsAppError(`WhatsApp request failed: ${(error as Error).message}`);
        // The request never reached Meta: DNS, TLS, a dropped connection, or
        // outbound traffic blocked by the host. Distinct from a refusal, and
        // the two get confused.
        logError('whatsapp.unreachable', error, { attempt, willRetry: attempt < maxAttempts });
        if (attempt < maxAttempts) await delay(this.#options.retryDelayMs * attempt);
        continue;
      }

      if (response.ok) return response;

      const detail = await response.text().catch(() => '');
      lastError = new WhatsAppError(`WhatsApp returned ${response.status}: ${detail.slice(0, 300)}`, response.status);
      const retryable = response.status === 429 || response.status >= 500;
      // Meta's refusal, decoded. Its code and subcode are the difference
      // between a wrong token, an unregistered number, a phone number ID
      // belonging to another app, and a free-form message outside the
      // 24-hour window — all of which present to the shop as "the agent
      // does not respond".
      log('whatsapp.api_error', {
        status: response.status,
        attempt,
        retryable,
        willRetry: retryable && attempt < maxAttempts,
        ...describeMetaError(detail),
      });
      if (!retryable) throw lastError;
      if (attempt < maxAttempts) await delay(this.#options.retryDelayMs * attempt);
    }

    throw lastError ?? new WhatsAppError('WhatsApp request failed');
  }
}

/** Records what would have been sent. Used by the simulator and the tests. */
export class MemoryTransport implements WhatsAppTransport {
  readonly sent: OutboundMessage[] = [];
  readonly templates: TemplateMessage[] = [];
  readonly images: OutboundImage[] = [];
  readonly buttons: OutboundButtons[] = [];

  async sendImage(message: OutboundImage): Promise<string> {
    this.images.push(message);
    return `local.image.${this.images.length}`;
  }

  async sendButtons(message: OutboundButtons): Promise<string> {
    this.buttons.push(message);
    // The body is read like any other message; the transcript shows it.
    this.sent.push({ to: message.to, body: message.body, about: message.about, kind: message.kind });
    return `local.buttons.${this.buttons.length}`;
  }
  readonly media = new Map<string, DownloadedMedia>();

  async sendText(message: OutboundMessage): Promise<string> {
    this.sent.push(message);
    return `local.${this.sent.length}`;
  }

  async sendTemplate(message: TemplateMessage): Promise<string> {
    this.templates.push(message);
    this.sent.push({ to: message.to, body: message.body, template: message });
    return `local.${this.sent.length}`;
  }

  async downloadMedia(mediaId: string): Promise<DownloadedMedia> {
    return (
      this.media.get(mediaId) ?? {
        // A real tiny PNG fixture, not arbitrary text advertised as a JPEG.
        // Tests for malformed media must explicitly supply malformed bytes.
        content: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64'),
        mimeType: 'image/png',
        extension: 'png',
      }
    );
  }

  to(phone: string): string[] {
    return this.sent.filter((message) => message.to === phone).map((message) => message.body);
  }
}

/** Meta's customer-service window is 24 hours after the user's message.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages
 * Unknown, future or receipt-only timestamps never prove an open window.
 */
export const META_CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export class WindowAwareTransport implements WhatsAppTransport {
  readonly #raw: WhatsAppTransport;
  readonly #lastInbound: (phone: string) => { at: string; source: 'meta' | 'received' } | null;
  readonly #clock: () => Date;
  readonly #onFailure: (message: OutboundMessage, error: Error) => void | Promise<void>;
  // Assigned only when the raw transport can do them, so `if (transport.sendImage)`
  // callers stay honest: a prototype method that always throws would make an
  // image-less transport look capable, and the "cannot send" branch of a
  // caller (complete-with-photos, do not retry) would never fire. Same
  // pattern as StaffMemoryTransport.
  readonly sendImage?: (message: OutboundImage) => Promise<string>;
  readonly sendButtons?: (message: OutboundButtons) => Promise<string>;

  constructor(raw: WhatsAppTransport, options: {
    lastInboundAt: (phone: string) => { at: string; source: 'meta' | 'received' } | null;
    clock?: () => Date;
    onFailure?: (message: OutboundMessage, error: Error) => void | Promise<void>;
  }) {
    this.#raw = raw; this.#lastInbound = options.lastInboundAt;
    this.#clock = options.clock ?? (() => new Date());
    this.#onFailure = options.onFailure ?? ((message, error) => console.error(`[whatsapp] Send to ${message.to} failed`, error));
    if (raw.sendImage) {
      this.sendImage = async (message) => {
        if (!this.#windowOpen(message.to)) throw new WhatsAppError('Outside the 24-hour window: images cannot be sent');
        return raw.sendImage!(message);
      };
    }
    if (raw.sendButtons) {
      this.sendButtons = async (message) => {
        if (!this.#windowOpen(message.to)) throw new WhatsAppError('Outside the 24-hour window: buttons cannot be sent');
        return raw.sendButtons!(message);
      };
    }
  }

  async sendText(message: OutboundMessage): Promise<string> {
    try {
      const inbound = this.#lastInbound(message.to);
      const age = inbound ? this.#clock().getTime() - Date.parse(inbound.at) : NaN;
      let id: string;
      if (inbound?.source === 'meta' && age >= 0 && age < META_CUSTOMER_SERVICE_WINDOW_MS) {
        id = await this.#raw.sendText(message);
      } else {
        if (!this.#raw.sendTemplate) throw new WhatsAppError('No template-capable transport; message not sent');
        if (message.template && message.template.to !== message.to) throw new WhatsAppError('Template recipient does not match the message');
        id = await this.#raw.sendTemplate(message.template ?? updateTemplate(message.to, message.body));
      }
      if (!id) throw new WhatsAppError('No provider message ID; message delivery is unconfirmed');
      return id;
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      await this.#onFailure(message, error);
      throw error;
    }
  }

  // sendImage/sendButtons live in the constructor so they exist only when
  // the raw transport has them (see the fields above). Inside the window
  // only; refused rather than attempted outside it, so the caller knows
  // the text list is all that went.

  #windowOpen(phone: string): boolean {
    const inbound = this.#lastInbound(phone);
    const age = inbound ? this.#clock().getTime() - Date.parse(inbound.at) : NaN;
    return inbound?.source === 'meta' && age >= 0 && age < META_CUSTOMER_SERVICE_WINDOW_MS;
  }

  downloadMedia(mediaId: string): Promise<DownloadedMedia> { return this.#raw.downloadMedia(mediaId); }
}

function extensionFor(mimeType: string | undefined): string {
  const known: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
    'video/mp4': 'mp4',
  };
  return known[mimeType ?? ''] ?? 'bin';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

