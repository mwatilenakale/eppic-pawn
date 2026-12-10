/**
 * Every message the shop sends to Lukas or a member of staff, kept.
 *
 * Wrapped around the transport rather than added at each call site, so
 * nothing sent to staff can be missed: escalations, approval requests,
 * forwarded customer messages, answers. A sender that knows which customer
 * the message is about says so (`about`), and that is what lets "OK, you can
 * reply to the customer" be read as a reply to it.
 */

import type { Store } from '../store/index.ts';
import type { DownloadedMedia, OutboundButtons, OutboundImage, OutboundMessage, WhatsAppTransport } from '../whatsapp/transport.ts';
import type { TemplateMessage } from '../whatsapp/templates.ts';
import { logError } from '../log.ts';

export class StaffMemoryTransport implements WhatsAppTransport {
  readonly #inner: WhatsAppTransport;
  readonly #store: Store;
  readonly sendTemplate?: (message: TemplateMessage) => Promise<string>;
  readonly sendImage?: (message: OutboundImage) => Promise<string>;
  readonly sendButtons?: (message: OutboundButtons) => Promise<string>;

  constructor(inner: WhatsAppTransport, store: Store) {
    this.#inner = inner;
    this.#store = store;
    if (inner.sendTemplate) this.sendTemplate = (message) => inner.sendTemplate!(message);
    if (inner.sendImage) this.sendImage = (message) => inner.sendImage!(message);
    if (inner.sendButtons) {
      this.sendButtons = async (message) => {
        const id = await inner.sendButtons!(message);
        this.#remember(message);
        return id;
      };
    }
  }

  async sendText(message: OutboundMessage): Promise<string> {
    const id = await this.#inner.sendText(message);
    this.#remember(message);
    return id;
  }

  #remember(message: Pick<OutboundMessage, 'to' | 'body' | 'about' | 'kind'>): void {
    try {
      const user = this.#store.userByPhone(message.to);
      if (user) {
        this.#store.recordStaffMessage({
          userId: user.id, direction: 'out', body: message.body,
          conversationId: message.about ?? null, kind: message.kind ?? 'other',
        });
      }
    } catch (error) {
      // Memory is a help, not a condition of sending: a message already
      // delivered is not un-sent because it could not be written down.
      logError('staff.memory_failed', error);
    }
  }

  downloadMedia(mediaId: string): Promise<DownloadedMedia> {
    return this.#inner.downloadMedia(mediaId);
  }
}
