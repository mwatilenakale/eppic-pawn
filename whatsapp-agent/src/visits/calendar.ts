/**
 * When the shop can be visited — read from the playbook header, never typed
 * here (process spec 01, step G; Lukas, 11 December 2026: "offer the next two
 * open days and the address from the playbook").
 *
 * All times are Windhoek's (`business-date.ts`). A visit time is stored as a
 * UTC instant; what the customer reads is the Windhoek clock.
 */

import { addBusinessDays, businessDate, businessDateTime, startOfBusinessDay, type BusinessDate } from '../business-date.ts';
import type { OpeningHours, Shop } from '../playbook/playbook.ts';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** How long before closing a same-day visit is still worth offering. */
const LAST_OFFER_BEFORE_CLOSE_MINUTES = 60;

export function weekday(date: BusinessDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The opening hours on a day, or null when the shop is shut — a closed weekday or a listed holiday. */
export function hoursOn(shop: Shop, date: BusinessDate): OpeningHours | null {
  if (shop.holidays.some((holiday) => holiday.date === date)) return null;
  return shop.hours[weekday(date)] ?? null;
}

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const clock = (total: number) => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

/** The instant a Windhoek date and clock time names. */
export function atLocal(date: BusinessDate, time: string): Date {
  return new Date(startOfBusinessDay(date).getTime() + minutes(time) * 60_000);
}

/** The Windhoek clock time of an instant, `HH:MM`. */
export function localTime(at: Date): string {
  return businessDateTime(at).slice(11, 16);
}

/**
 * The next `count` days the shop is open, starting today if there is still
 * time to come in. On a Saturday afternoon that is Monday and Tuesday; a
 * listed public holiday is never one of them.
 */
export function nextOpenDays(shop: Shop, now: Date, count = 2): BusinessDate[] {
  const today = businessDate(now);
  const days: BusinessDate[] = [];
  for (let offset = 0; offset < 21 && days.length < count; offset += 1) {
    const date = addBusinessDays(today, offset);
    const hours = hoursOn(shop, date);
    if (!hours) continue;
    if (offset === 0 && minutes(localTime(now)) > minutes(hours.close) - LAST_OFFER_BEFORE_CLOSE_MINUTES) continue;
    days.push(date);
  }
  return days;
}

/**
 * "today", or "Tuesday 15 December". Never "tomorrow": each stage follows as
 * soon as the last is complete, and the wording should not suggest the next
 * stage is the next day (Lukas, 11 December 2026).
 */
export function dayLabel(date: BusinessDate, now: Date): string {
  if (date === businessDate(now)) return 'today';
  const [, month, day] = date.split('-').map(Number) as [number, number, number];
  return `${DAY_NAMES[weekday(date)]} ${day} ${MONTHS[month - 1]}`;
}

/** "today", or "on Tuesday 15 December" — as it reads inside a sentence. */
export function onDay(date: BusinessDate, now: Date): string {
  const label = dayLabel(date, now);
  return label === 'today' ? label : `on ${label}`;
}

/** "Tuesday" — for a reminder the day before, which needs no date. */
export function weekdayName(date: BusinessDate): string {
  return DAY_NAMES[weekday(date)]!;
}

/** A reply-button title, 20 characters at most: "Today", "Tue 15 Dec". */
export function dayButton(date: BusinessDate, now: Date): string {
  if (dayLabel(date, now) === 'today') return 'Today';
  const [, month, day] = date.split('-').map(Number) as [number, number, number];
  return `${DAY_NAMES[weekday(date)]!.slice(0, 3)} ${day} ${MONTHS[month - 1]!.slice(0, 3)}`;
}

/** Which of the offered days a reply picks, if any. Customers may still say "tomorrow". */
export function readDay(text: string, offered: BusinessDate[], now: Date): BusinessDate | null {
  const said = text.trim().toLowerCase();
  if (/\btomorrow\b/.test(said)) {
    const tomorrow = addBusinessDays(businessDate(now), 1);
    if (offered.includes(tomorrow)) return tomorrow;
  }
  for (const date of offered) {
    const label = dayLabel(date, now).toLowerCase();
    const name = DAY_NAMES[weekday(date)]!.toLowerCase();
    const day = String(Number(date.slice(8, 10)));
    if (said.includes(label) || said === dayButton(date, now).toLowerCase()) return date;
    if (new RegExp(`\\b(${name}|${name.slice(0, 3)})\\b`).test(said)) return date;
    // "the 14th" alone — a bare number inside a longer reply is more likely a time.
    if (new RegExp(`^(the )?${day}(st|nd|rd|th)?( [a-z]+)?$`).test(said)) return date;
  }
  if (/^(the )?first( one)?$/.test(said)) return offered[0] ?? null;
  if (/^(the )?(second|other|last)( one)?$/.test(said)) return offered[1] ?? null;
  return null;
}

/**
 * A reply with any date taken out, so what is left can be read for a time:
 * "Tue 15 Dec" (a tapped button) or "the 15th" names a day, not 15:00.
 */
export function withoutDates(text: string): string {
  return text
    .replace(/\b\d{1,2}(st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi, '')
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(st|nd|rd|th)?\b/gi, '')
    .replace(/\b\d{1,2}(st|nd|rd|th)\b/gi, '');
}

/**
 * A clock time from a reply: "10", "10am", "10:30", "2pm", "14h00", "half
 * past 2". A bare 1–7 means the afternoon — nobody visits a shop at 3 a.m.
 * Returns `HH:MM`, or null when there is no time in it.
 */
export function readTime(text: string): string | null {
  const said = text.trim().toLowerCase();
  const half = /half past (\d{1,2})/.exec(said);
  const match = half ? [half[0], half[1], '30', ''] : /\b(\d{1,2})(?:[:h.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/.exec(said);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const meridiem = (match[3] ?? '').replace(/\./g, '');
  if (hour > 23 || minute > 59) return null;
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  if (!meridiem && hour >= 1 && hour <= 7) hour += 12;
  return clock(hour * 60 + minute);
}

/** Whether a visit at `time` on `date` falls inside that day's hours, leaving time to be seen. */
export function withinHours(shop: Shop, date: BusinessDate, time: string): boolean {
  const hours = hoursOn(shop, date);
  if (!hours) return false;
  return minutes(time) >= minutes(hours.open) && minutes(time) <= minutes(hours.close) - 30;
}

/** Whether the shop is open at this instant: today's hours, holidays included. */
export function openNow(shop: Shop, now: Date): boolean {
  const hours = hoursOn(shop, businessDate(now));
  if (!hours) return false;
  const time = minutes(localTime(now));
  return time >= minutes(hours.open) && time < minutes(hours.close);
}

/**
 * The week's hours in one line, from the playbook header: "Monday–Saturday
 * 08:00–17:00; closed Sundays and public holidays". Days with the same hours
 * that follow each other share a span.
 */
export function openingHoursText(shop: Shop): string {
  const order = [1, 2, 3, 4, 5, 6, 0];
  const spans: { from: number; to: number; text: string }[] = [];
  for (const day of order) {
    const hours = shop.hours[day];
    const text = hours ? hoursText(hours) : 'closed';
    const last = spans.at(-1);
    if (last && last.text === text) last.to = day;
    else spans.push({ from: day, to: day, text });
  }
  const open = spans.filter((span) => span.text !== 'closed')
    .map((span) => `${span.from === span.to ? DAY_NAMES[span.from] : `${DAY_NAMES[span.from]}–${DAY_NAMES[span.to]}`} ${span.text}`);
  const closed = spans.filter((span) => span.text === 'closed').map((span) => `${DAY_NAMES[span.from]}s`);
  return `${open.join(', ')}; closed ${[...closed, 'public holidays'].join(' and ')}`;
}

/** "08:00–17:00" — what a customer is told the shop's hours are on a day. */
export function hoursText(hours: OpeningHours): string {
  return `${hours.open}–${hours.close}`;
}

/** A map link for the address in the playbook, so it is never typed twice. */
export function mapLink(address: string): string {
  return `https://maps.google.com/?q=${encodeURIComponent(address)}`;
}
