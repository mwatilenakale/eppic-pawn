/**
 * Getting them in: the visit a customer agreed after accepting a figure, and
 * the reminders that make sure they arrive (process spec 01, step G and "The
 * reminder plan"; Lukas, 10 and 11 December 2026: "Communication must be
 * excellent… reminders. Are you on the way…").
 *
 * The plan, as the spec writes it:
 *
 *   | straight away        | the confirmation: time, what to bring, where, reference |
 *   | evening before       | only if the visit is the next day or later              |
 *   | about an hour before | "are you still on your way?"                             |
 *   | an hour after a miss | "we missed you — would another time suit?"               |
 *   | after that           | nothing                                                  |
 *
 * and the rules it keeps: one follow-up after a missed visit, then stop;
 * never between 20:00 and 08:00 Windhoek time (a visit at opening has no
 * hour-before inside those hours, so the evening-before asks "still coming
 * at 8?" instead); a reply resets the plan; check-in stops it.
 */

import { randomUUID } from 'node:crypto';
import { addBusinessDays, businessDate, type BusinessDate } from '../business-date.ts';
import type { Shop } from '../playbook/playbook.ts';
import type { Store } from '../store/index.ts';
import { atLocal, hoursOn, hoursText, localTime, mapLink, onDay, weekdayName } from './calendar.ts';

export type VisitChoice = 'pawn' | 'sell';
export type ReminderKind = 'evening-before' | 'hour-before' | 'missed';
/**
 * Where the final checks happen: the office, or at the customer's address
 * within Windhoek, for a fee confirmed before booking (Lukas, 11 December
 * 2026). Either way nothing is released until the item is checked.
 */
export type VisitPlace = 'office' | 'collection';

export interface Visit {
  id: string;
  item_id: string;
  conversation_id: string | null;
  approval_id: string | null;
  choice: VisitChoice;
  place: VisitPlace;
  address: string | null;
  fee_cents: number | null;
  visit_at: string;
  status: 'booked' | 'arrived' | 'missed' | 'cancelled' | 'moved';
  reminders: string;
  arrived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SentReminder { kind: ReminderKind; at: string; sent: boolean; note?: string }

/** The evening message goes at this Windhoek time, the day before. */
const EVENING = '18:00';
const QUIET_FROM = '20:00';
const QUIET_UNTIL = '08:00';

const isQuiet = (at: Date) => { const time = localTime(at); return time >= QUIET_FROM || time < QUIET_UNTIL; };

/** When each reminder in the plan is due, for a visit booked at `bookedAt`. */
export function reminderPlan(visitAt: Date, bookedAt: Date): { kind: ReminderKind; at: Date; stillComing?: boolean }[] {
  const plan: { kind: ReminderKind; at: Date; stillComing?: boolean }[] = [];
  const visitDay = businessDate(visitAt);
  const hourBefore = new Date(visitAt.getTime() - 60 * 60_000);
  const noHourBefore = isQuiet(hourBefore);

  // Evening before — only when the visit is on a later day than the booking.
  if (visitDay > businessDate(bookedAt)) {
    const evening = atLocal(addBusinessDays(visitDay, -1), EVENING);
    if (evening > bookedAt) plan.push({ kind: 'evening-before', at: evening, stillComing: noHourBefore });
  }
  // About an hour before — unless that falls in the quiet hours, or has already passed.
  if (!noHourBefore && hourBefore > bookedAt) plan.push({ kind: 'hour-before', at: hourBefore });
  // One follow-up an hour after a missed visit; held to the morning if that is quiet.
  let missed = new Date(visitAt.getTime() + 60 * 60_000);
  if (isQuiet(missed)) {
    const morningOf = localTime(missed) >= QUIET_FROM ? addBusinessDays(businessDate(missed), 1) : businessDate(missed);
    missed = atLocal(morningOf, QUIET_UNTIL);
  }
  plan.push({ kind: 'missed', at: missed });
  return plan;
}

export class VisitBook {
  readonly #store: Store;
  readonly #now: () => Date;

  constructor(store: Store, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#now = now;
  }

  /** Books a visit, replacing any visit still booked for the same item (a reply resets the plan). */
  book(input: {
    itemId: string; conversationId: string | null; approvalId: string | null; choice: VisitChoice; at: Date;
    place?: VisitPlace; address?: string | null; feeCents?: number | null;
  }): Visit {
    const now = this.#now().toISOString();
    this.#store.db.prepare("UPDATE visits SET status = 'moved', updated_at = ? WHERE item_id = ? AND status IN ('booked', 'missed')").run(now, input.itemId);
    const place = input.place ?? 'office';
    const visit: Visit = {
      id: randomUUID(), item_id: input.itemId, conversation_id: input.conversationId, approval_id: input.approvalId,
      choice: input.choice, place, address: place === 'collection' ? input.address ?? null : null,
      fee_cents: place === 'collection' ? input.feeCents ?? null : null,
      visit_at: input.at.toISOString(), status: 'booked', reminders: '[]', arrived_at: null,
      created_at: now, updated_at: now,
    };
    this.#store.db.prepare(
      'INSERT INTO visits (id, item_id, conversation_id, approval_id, choice, place, address, fee_cents, visit_at, status, reminders, arrived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(visit.id, visit.item_id, visit.conversation_id, visit.approval_id, visit.choice, visit.place, visit.address, visit.fee_cents,
      visit.visit_at, visit.status, visit.reminders, visit.arrived_at, visit.created_at, visit.updated_at);
    this.#store.audit({ actor: 'agent', action: 'visit.booked', entity: 'item', entityId: input.itemId,
      details: { visitId: visit.id, at: visit.visit_at, choice: visit.choice, place: visit.place, feeCents: visit.fee_cents } });
    return visit;
  }

  /** The visit that is current for an item: booked, or missed and not yet rebooked. */
  current(itemId: string): Visit | null {
    return (this.#store.db.prepare("SELECT * FROM visits WHERE item_id = ? AND status IN ('booked', 'missed', 'arrived') ORDER BY created_at DESC, rowid DESC LIMIT 1").get(itemId) as Visit | undefined) ?? null;
  }

  /** Check-in: staff have the customer in front of them. Stops every reminder. */
  arrived(itemId: string, by: string): Visit | null {
    const visit = this.current(itemId);
    if (!visit || visit.status === 'arrived') return visit;
    const now = this.#now().toISOString();
    this.#store.db.prepare("UPDATE visits SET status = 'arrived', arrived_at = ?, updated_at = ? WHERE id = ?").run(now, now, visit.id);
    this.#store.audit({ actor: by, action: 'visit.arrived', entity: 'item', entityId: itemId, details: { visitId: visit.id, bookedFor: visit.visit_at } });
    return this.current(itemId);
  }

  /** Visits with a reminder due now, and which. */
  due(): { visit: Visit; kind: ReminderKind; stillComing: boolean }[] {
    const now = this.#now();
    const rows = this.#store.db.prepare("SELECT * FROM visits WHERE status = 'booked'").all() as unknown as Visit[];
    const due: { visit: Visit; kind: ReminderKind; stillComing: boolean }[] = [];
    for (const visit of rows) {
      const visitAt = new Date(visit.visit_at);
      const done = new Set((JSON.parse(visit.reminders) as SentReminder[]).map((entry) => entry.kind));
      for (const step of reminderPlan(visitAt, new Date(visit.created_at))) {
        if (done.has(step.kind) || step.at > now) continue;
        // A reminder about a visit that has already started is noise; skip it.
        if (step.kind !== 'missed' && now >= visitAt) continue;
        due.push({ visit, kind: step.kind, stillComing: Boolean(step.stillComing) });
      }
    }
    return due;
  }

  /** Records a reminder as dealt with, sent or not, so it is never attempted twice. */
  noteReminder(visitId: string, entry: SentReminder): void {
    const row = this.#store.db.prepare('SELECT reminders FROM visits WHERE id = ?').get(visitId) as { reminders: string } | undefined;
    if (!row) return;
    const reminders = [...(JSON.parse(row.reminders) as SentReminder[]), entry];
    const missed = entry.kind === 'missed';
    this.#store.db.prepare(`UPDATE visits SET reminders = ?, ${missed ? "status = 'missed', " : ''}updated_at = ? WHERE id = ?`)
      .run(JSON.stringify(reminders), this.#now().toISOString(), visitId);
  }
}

/** The tap-to-answer choice of where the final checks happen. */
export const PLACE_BUTTONS = [
  { id: 'place-office', title: "I'll bring it in" },
  { id: 'place-collection', title: 'Come to me' },
];

/**
 * The messages. Every one answerable with one word or one time (spec rule 3),
 * and none says "tomorrow": the next stage follows as soon as the last is
 * complete, the same day where everything is done (Lukas, 11 December 2026).
 */
export const visitCopy = {
  /**
   * Lukas's own wording for the choice, once the offer is accepted
   * (playbook section 7). A vehicle cannot be collected (section 9), so it
   * is only offered the office.
   */
  options: (collectable: boolean) => collectable
    ? "Your item has passed preliminary screening, and you've accepted our preliminary offer. You can now bring it to our office for final checks, " +
      'or request assessment and collection at your location within Windhoek. A fee applies for this service, which we\'ll confirm before booking. ' +
      'The offer remains subject to final checks and approval.\n\nOutside Windhoek? Contact us to discuss availability and make arrangements.'
    : "Your item has passed preliminary screening, and you've accepted our preliminary offer. You can now bring it to our office for final checks. " +
      'The offer remains subject to final checks and approval.',
  whichPlace: 'Which would you prefer: bring it in, or we come to you?',
  collectionFee: (fee: string, largest: string) =>
    `Collection within Windhoek is ${fee}. We do the final checks with you there and bring the item back to the office. ` +
    `(The largest we can carry: ${largest.replace(/\.$/, '')}.)\n\nShall we go ahead at ${fee}? Reply *YES* or *NO*.`,
  collectionDeclined: "No problem. You're welcome to bring it to our shop instead.",
  /** The office takes walk-ins: no appointment, no time asked (playbook section 12). */
  walkIn: (input: { address: string; hours: string; reference: string; bring: string[] }) =>
    `Come in whenever suits you while we're open. You don't need an appointment.\n\n` +
    `Where: ${input.address} — ${mapLink(input.address)}\nOpen: ${input.hours}.\n\n` +
    (input.bring.length ? `Bring:\n${input.bring.map((line) => `• ${line}`).join('\n')}\n\n` : '') +
    `Give our team your name or your reference, *${input.reference}*, when you arrive. ` +
    'Everything can be done the same day once the final checks and approval are complete.',
  /** The offer to come to them only where we would: never for a vehicle. */
  walkInAgain: (address: string, hours: string, reference: string, collectable: boolean) =>
    `You're welcome any time we're open: ${hours}, at ${address}. You don't need an appointment. Just give your name or reference *${reference}*.` +
    (collectable ? ' Would you rather we came to you within Windhoek? Just say "come to me".' : ''),
  askAddress: 'Where should we come? Please send your street address in Windhoek, or share your location.',
  askDay: (labels: string[], place: VisitPlace) => {
    const sameDay = labels[0] === 'today' ? 'We can do the final checks today if that suits you. ' : '';
    return place === 'collection'
      ? `${sameDay}When should we come: ${labels.join(', or ')}?`
      : `${sameDay}When would you like to come in: ${labels.join(', or ')}?`;
  },
  askDayAgain: (labels: string[]) => `Which day suits you: ${labels.join(' or ')}?`,
  askTime: (when: string, hours: string, place: VisitPlace) =>
    `What time ${when}? ${place === 'collection' ? 'We can come between' : "We're open"} ${hours}. Just reply with a time, like 10 or 2pm.`,
  outsideHours: (when: string, hours: string) => `We're open ${hours} ${when}. What time in those hours suits you?`,
  confirmation: (input: { when: string; time: string; bring: string[]; address: string; hours: string; reference: string }) =>
    `Perfect — see you ${input.when} at about ${input.time}.\n\n` +
    (input.bring.length ? `Bring:\n${input.bring.map((line) => `• ${line}`).join('\n')}\n\n` : '') +
    `Where: ${input.address} — ${mapLink(input.address)}\nWe're open ${input.hours} that day.\n` +
    `Your reference: *${input.reference}*.\n\n` +
    'The offer remains subject to final checks and approval. ' +
    "I'll check in with you before you come. If anything changes, just reply here.",
  collectionConfirmation: (input: { when: string; time: string; bring: string[]; address: string; fee: string; reference: string }) =>
    `Perfect. We'll come to you ${input.when} at about ${input.time}, at ${input.address}.\n\n` +
    `Collection fee: ${input.fee}, as agreed.\n\n` +
    (input.bring.length ? `Please have ready:\n${input.bring.map((line) => `• ${line}`).join('\n')}\n\n` : '') +
    `Your reference: *${input.reference}*.\n\n` +
    'We do the final checks with you there. The offer remains subject to final checks and approval. ' +
    "I'll check in with you before we come. If anything changes, just reply here.",
  eveningBefore: (day: string, time: string, place: VisitPlace) => place === 'collection'
    ? `We're coming to you on ${day} at about ${time}. Please have your ID and the item ready. Reply if anything changes.`
    : `Looking forward to seeing you on ${day} at about ${time}. Remember your ID and the item. Reply if anything changes.`,
  stillComing: (day: string, time: string, place: VisitPlace) => place === 'collection'
    ? `We're coming to you on ${day} at ${time}. Is that still good? Reply YES, or tell me a better time.`
    : `Looking forward to seeing you on ${day}. Are you still coming at ${time}? Reply YES, or tell me a better time.`,
  hourBefore: (time: string, place: VisitPlace) => place === 'collection'
    ? `Hi! We'll be with you at about ${time}. Is that still good? Reply YES, or tell me a better time and I'll move it.`
    : `Hi! Are you still on your way for ${time}? Reply YES, or tell me a better time and I'll move it.`,
  missed: (place: VisitPlace) => place === 'collection'
    ? "We couldn't meet you today. No problem. Would another time suit you?"
    : 'We missed you today. No problem. Would another time suit you?',
  onTheWay: 'Great, see you soon.',
  stillBooked: (when: string, time: string) => `You're booked ${when} at about ${time}. If that changes, just reply with a better day or time.`,
};

/** The reminder text for one step of the plan. */
export function reminderText(kind: ReminderKind, visitAt: Date, stillComing: boolean, place: VisitPlace = 'office'): string {
  const time = localTime(visitAt);
  const day = weekdayName(businessDate(visitAt));
  if (kind === 'evening-before') return stillComing ? visitCopy.stillComing(day, time, place) : visitCopy.eveningBefore(day, time, place);
  if (kind === 'hour-before') return visitCopy.hourBefore(time, place);
  return visitCopy.missed(place);
}

/** "today" or "on Tuesday 15 December", the time, and that day's hours. */
export function describeVisit(shop: Shop, visitAt: Date, now: Date): { when: string; time: string; hours: string } {
  const date: BusinessDate = businessDate(visitAt);
  const hours = hoursOn(shop, date);
  return { when: onDay(date, now), time: localTime(visitAt), hours: hours ? hoursText(hours) : '' };
}
