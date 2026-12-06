/**
 * Dates, as the business experiences them.
 *
 * Africa/Windhoek, approved by Lukas on 5 December 2026 after the audit
 * demonstrated the defect this fixes. Every financial date in the system was
 * derived from `new Date().toISOString().slice(0, 10)`, which is UTC, and
 * Namibia is UTC+2 all year:
 *
 *     a loan signed at 01:00 on 3 December, Windhoek time
 *       recorded as        2026-12-02      a day early
 *       due date recorded  2027-01-01
 *       actually due       2027-01-02
 *
 * Two hours a day sounds small and is not. Playbook section 8 gives the final
 * notice *exactly one day* on which it is due, and the collections logic
 * treats a missed day as permanently missed — so a process running in UTC
 * believes it is still yesterday for the first two hours of every Windhoek
 * day. A due date a day early is also a day of interest the customer did not
 * agree to, printed on a signed agreement.
 *
 * ## What belongs here, and what does not
 *
 * **Business dates** — the calendar day a thing happened on, as far as the
 * shop and the customer are concerned. A loan's start, its due date, the end
 * of grace, a repayment, an extension, which day a notice is due, what
 * "today" means in a report. These are days, not instants, and they are
 * Windhoek days.
 *
 * **Technical timestamps stay UTC**, deliberately: the audit log, message
 * timestamps, `created_at`/`updated_at`, AI spend rows. Those record *when a
 * thing happened* rather than *which business day it belongs to*, they are
 * compared across machines, and an instant in UTC is unambiguous. Mixing the
 * two is how a log becomes impossible to reconcile.
 *
 * ## Why the offset is fixed rather than looked up
 *
 * Namibia abolished daylight saving in 2017. The country is UTC+2 year-round
 * and has been for nine years. `Intl` is used to *derive* each result rather
 * than arithmetic on a hard-coded two hours, so if that ever changes the
 * platform's own tz database is what answers — but the tests pin the current
 * behaviour so a change would be noticed rather than silently shifting
 * everybody's due dates.
 */

export const BUSINESS_TIMEZONE = 'Africa/Windhoek';

/** `2026-12-03`. The ISO calendar day, in Windhoek. */
export type BusinessDate = string;

const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const WITH_TIME = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Which business day an instant falls on.
 *
 * This is the function that replaces `toISOString().slice(0, 10)` everywhere
 * a *business* date was meant.
 */
export function businessDate(at: Date = new Date()): BusinessDate {
  if (Number.isNaN(at.getTime())) throw new RangeError('businessDate was given an invalid Date');
  // en-CA formats as YYYY-MM-DD, which is the ISO order, so no reassembly.
  return PARTS.format(at);
}

/** Today, in Windhoek. */
export function businessToday(now: () => Date = () => new Date()): BusinessDate {
  return businessDate(now());
}

/** The local clock time too, for a report header or a log line. */
export function businessDateTime(at: Date = new Date()): string {
  return WITH_TIME.format(at).replace(', ', ' ');
}

/**
 * Midnight at the start of a business day, as a UTC instant.
 *
 * What a query means by "since the start of today". Derived from the zone
 * rather than assumed, by finding the instant whose Windhoek date is this one
 * and whose Windhoek time is 00:00.
 */
export function startOfBusinessDay(date: BusinessDate): Date {
  assertBusinessDate(date);
  // Start from midnight UTC on that date and correct by the zone's offset at
  // that moment. One pass is enough for a zone without daylight saving; the
  // second pass costs nothing and would handle one if Namibia reintroduced it.
  let guess = new Date(`${date}T00:00:00.000Z`);
  for (let pass = 0; pass < 2; pass += 1) {
    const offsetMinutes = offsetAt(guess);
    const corrected = new Date(Date.parse(`${date}T00:00:00.000Z`) - offsetMinutes * 60_000);
    if (corrected.getTime() === guess.getTime()) break;
    guess = corrected;
  }
  return guess;
}

/** The instant the business day ends — the start of the next one. */
export function endOfBusinessDay(date: BusinessDate): Date {
  return startOfBusinessDay(addBusinessDays(date, 1));
}

/**
 * Calendar arithmetic on business days.
 *
 * Done on the date parts rather than by adding milliseconds, because adding
 * 30 × 86,400,000 to an instant is how a term silently becomes 29 or 31 days
 * across a transition. A loan term is "thirty calendar days", which is a
 * statement about the calendar.
 */
export function addBusinessDays(date: BusinessDate, days: number): BusinessDate {
  assertBusinessDate(date);
  if (!Number.isInteger(days)) throw new RangeError('addBusinessDays needs a whole number of days');
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  // UTC arithmetic on a date-only value is safe and exact: it handles month
  // ends, year ends and leap years through the platform's own calendar.
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return moved.toISOString().slice(0, 10);
}

/** Whole days from one business date to another. Negative if `to` is earlier. */
export function businessDaysBetween(from: BusinessDate, to: BusinessDate): number {
  assertBusinessDate(from);
  assertBusinessDate(to);
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function isBusinessDate(value: unknown): value is BusinessDate {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  // Rejects 2026-02-30 and 2025-02-29, which match the shape and are not days.
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const built = new Date(Date.UTC(year, month - 1, day));
  return built.getUTCFullYear() === year && built.getUTCMonth() === month - 1 && built.getUTCDate() === day;
}

export function assertBusinessDate(value: unknown): asserts value is BusinessDate {
  if (!isBusinessDate(value)) {
    throw new RangeError(`Not a business date (expected YYYY-MM-DD): ${JSON.stringify(value)}`);
  }
}

/** The zone's offset from UTC in minutes at a given instant. */
function offsetAt(at: Date): number {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_TIMEZONE,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);

  const get = (type: string) => Number(formatted.find((part) => part.type === type)?.value ?? '0');
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return Math.round((asUtc - at.getTime()) / 60_000);
}
