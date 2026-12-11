/**
 * Sends the visit reminders when they fall due (process spec 01, "The
 * reminder plan"). Runs on a timer, like the photo retention sweep.
 *
 * Each reminder is recorded on the visit whether it went or not, so a failed
 * send is not retried into a customer's night, and the record shows every
 * attempt. Inside the customer's 24-hour window the message is free; outside
 * it the transport carries it in the existing update template, the same as
 * every other message the shop sends late.
 */

import type { Store } from '../store/index.ts';
import type { WhatsAppTransport } from '../whatsapp/transport.ts';
import { log, logError } from '../log.ts';
import { reminderText, VisitBook } from './index.ts';

const EVERY_FIVE_MINUTES = 5 * 60_000;

export class VisitReminders {
  readonly #store: Store;
  readonly #transport: WhatsAppTransport;
  readonly #book: VisitBook;
  readonly #now: () => Date;

  constructor(store: Store, transport: WhatsAppTransport, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#transport = transport;
    this.#book = new VisitBook(store, now);
    this.#now = now;
  }

  /** Sends whatever is due. Returns how many went. */
  async tick(): Promise<number> {
    let sent = 0;
    for (const { visit, kind, stillComing } of this.#book.due()) {
      const phone = this.#store.db.prepare('SELECT c.phone FROM items i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?')
        .get(visit.item_id) as { phone: string } | undefined;
      const at = this.#now().toISOString();
      if (!phone) { this.#book.noteReminder(visit.id, { kind, at, sent: false, note: 'no customer phone' }); continue; }
      const body = reminderText(kind, new Date(visit.visit_at), stillComing, visit.place);
      try {
        await this.#transport.sendText({ to: phone.phone, body, about: visit.conversation_id, kind: 'reply' });
        if (visit.conversation_id) this.#store.recordOutbound({ conversationId: visit.conversation_id, body });
        this.#book.noteReminder(visit.id, { kind, at, sent: true });
        log('visit.reminder_sent', { visitId: visit.id, kind });
        sent += 1;
      } catch (error) {
        this.#book.noteReminder(visit.id, { kind, at, sent: false, note: (error as Error).message });
        logError('visit.reminder_failed', error);
      }
    }
    return sent;
  }

  /** Starts the timer; returns what stops it (the server's shutdown). */
  start(intervalMs = EVERY_FIVE_MINUTES): () => void {
    const timer = setInterval(() => { void this.tick().catch((error) => logError('visit.reminders_tick_failed', error)); }, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
