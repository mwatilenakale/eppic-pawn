/**
 * Process spec 01, steps F and G, and the reminder plan (Lukas, 11 December
 * 2026): pawn it, sell it or think about it; the next two open days and the
 * address from the playbook; reminders that get them in, on a fake clock.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { AgentRouter, type Valuator } from '../src/router.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { referenceFor } from '../src/approval/index.ts';
import { dayLabel, hoursOn, nextOpenDays, readDay, readTime, withinHours } from '../src/visits/calendar.ts';
import { reminderPlan } from '../src/visits/index.ts';

const rules = loadRules();
const shop = rules.playbook.shop;
const CUSTOMER = '+264811234567';
const OWNER = '+264811110000';

/** A Windhoek wall-clock time (UTC+2, no daylight saving) as an instant. */
const windhoek = (local: string) => new Date(`${local}:00+02:00`);
const clockOf = (at: Date) => at.toLocaleTimeString('en-GB', { timeZone: 'Africa/Windhoek', hour: '2-digit', minute: '2-digit' });

describe('the shop, as the playbook header gives it', () => {
  test('address, hours by weekday, and the listed public holidays', () => {
    assert.match(shop.address, /^11 Delius Street, Windhoek West, Windhoek$/);
    assert.deepEqual(shop.hours[1], { open: '08:00', close: '17:00' }); // Monday
    assert.deepEqual(shop.hours[5], { open: '08:00', close: '17:00' }); // Friday
    assert.deepEqual(shop.hours[6], { open: '08:00', close: '17:00' }); // Saturday (11 December 2026)
    assert.equal(shop.hours[0], null); // Sunday
    assert.ok(shop.holidays.some((day) => day.date === '2026-12-25'));
    assert.equal(hoursOn(shop, '2026-12-25'), null, 'a weekday holiday is closed');
  });
});

describe('the next two open days', () => {
  test('a Saturday afternoon offers today, then Monday — never Sunday', () => {
    assert.deepEqual(nextOpenDays(shop, windhoek('2026-12-12T14:30')), ['2026-12-12', '2026-12-14']);
    // After four there is no time left today.
    assert.deepEqual(nextOpenDays(shop, windhoek('2026-12-12T16:30')), ['2026-12-14', '2026-12-15']);
  });

  test('a morning offers today first — the next stage, not the next day — and never says "tomorrow"', () => {
    const now = windhoek('2026-12-14T10:00');
    const days = nextOpenDays(shop, now);
    assert.deepEqual(days, ['2026-12-14', '2026-12-15']);
    assert.deepEqual(days.map((day) => dayLabel(day, now)), ['today', 'Tuesday 15 December']);
  });

  test('Christmas Eve after four skips Christmas, Family Day and the Sunday', () => {
    const now = windhoek('2026-12-24T16:30');
    assert.deepEqual(nextOpenDays(shop, now), ['2026-12-28', '2026-12-29']);
    assert.equal(dayLabel('2026-12-28', now), 'Monday 28 December');
  });

  test('a time is read the way people write it, and checked against that day', () => {
    assert.equal(readTime('10'), '10:00');
    assert.equal(readTime('2pm'), '14:00');
    assert.equal(readTime('14h30'), '14:30');
    assert.equal(readTime('half past 2'), '14:30');
    assert.equal(readTime('3'), '15:00', 'nobody visits at 3 a.m.');
    assert.equal(readTime('no idea'), null);
    assert.ok(withinHours(shop, '2026-12-14', '08:00'));
    assert.ok(!withinHours(shop, '2026-12-14', '16:45'), 'too close to closing');
    assert.ok(withinHours(shop, '2026-12-12', '16:00'), 'Saturday is open until five');
    assert.ok(!withinHours(shop, '2026-12-13', '10:00'), 'Sunday is closed');
  });

  test('a day is read from a tap, a name or "the second one"', () => {
    const now = windhoek('2026-12-14T10:00');
    const offered = ['2026-12-14', '2026-12-15'];
    assert.equal(readDay('Tomorrow', offered, now), '2026-12-15');
    assert.equal(readDay('tuesday please', offered, now), '2026-12-15');
    assert.equal(readDay('the second one', offered, now), '2026-12-15');
    assert.equal(readDay('today', offered, now), '2026-12-14');
    assert.equal(readDay('next week', offered, now), null);
  });
});

describe('the reminder plan', () => {
  test('the evening before at six, about an hour before, and one follow-up an hour after', () => {
    const plan = reminderPlan(windhoek('2026-12-15T11:00'), windhoek('2026-12-14T10:00'));
    assert.deepEqual(plan.map((step) => [step.kind, step.at.toISOString()]), [
      ['evening-before', windhoek('2026-12-14T18:00').toISOString()],
      ['hour-before', windhoek('2026-12-15T10:00').toISOString()],
      ['missed', windhoek('2026-12-15T12:00').toISOString()],
    ]);
  });

  test('a visit at opening has no hour-before in the quiet hours; the evening asks "still coming?"', () => {
    const plan = reminderPlan(windhoek('2026-12-15T08:00'), windhoek('2026-12-14T10:00'));
    assert.deepEqual(plan.map((step) => step.kind), ['evening-before', 'missed']);
    assert.equal(plan[0]!.stillComing, true);
  });

  test('the same day has no evening-before', () => {
    const plan = reminderPlan(windhoek('2026-12-14T15:00'), windhoek('2026-12-14T10:00'));
    assert.deepEqual(plan.map((step) => step.kind), ['hour-before', 'missed']);
  });

  test('nothing in the plan falls between eight at night and eight in the morning', () => {
    for (const [visit, booked] of [['2026-12-15T08:00', '2026-12-14T19:30'], ['2026-12-12T14:30', '2026-12-11T09:00'], ['2026-12-16T16:30', '2026-12-14T08:00']]) {
      for (const step of reminderPlan(windhoek(visit!), windhoek(booked!))) {
        const time = clockOf(step.at);
        assert.ok(time >= '08:00' && time < '20:00', `${step.kind} at ${time}`);
      }
    }
  });
});

describe('after the figure, on WhatsApp', () => {
  const valuator: Valuator = {
    async estimate() {
      return [{ source: 'Marketplace, Windhoek', amountCents: 1_200_000 }, { source: 'Local dealer', amountCents: 1_000_000 }];
    },
  };
  let store: Store;
  let transport: MemoryTransport;
  let router: AgentRouter;
  let now: Date;
  let counter = 0;

  beforeEach(() => {
    store = new Store(':memory:', { mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-visits-')), mediaKey: Buffer.from(generateMediaKey(), 'hex') });
    transport = new MemoryTransport();
    now = windhoek('2026-12-14T10:00'); // a Monday morning
    router = new AgentRouter({ store, rules, transport, ownerPhone: OWNER, valuator, clock: () => now });
  });
  afterEach(() => store.close());

  const say = (text?: string) => router.handle({
    from: CUSTOMER, messageId: `wamid.v${(counter += 1)}`, type: text ? 'text' : 'image', text, mediaId: text ? undefined : `media.${counter}`,
  });
  const last = () => transport.to(CUSTOMER).at(-1) ?? '';
  const visit = () => store.db.prepare("SELECT * FROM visits WHERE status IN ('booked', 'missed', 'arrived') ORDER BY rowid DESC LIMIT 1").get() as
    { status: string; choice: string; visit_at: string } | undefined;

  /** Price questions, his APPROVE, and the step F message. Returns the reference. */
  async function approved(): Promise<string> {
    await say('hello');
    await say('Test Customer');
    await say('phone');
    await say('iPhone');
    for (let turn = 0; turn < 40 && !/sent your application/i.test(last()); turn += 1) {
      if (/photo|screenshot/i.test(last())) await say();
      else if (/how much are you hoping/i.test(last())) await say('3000');
      else if (/Reply \*yes\*/.test(last())) await say('yes');
      else await say('iPhone 13 Pro, 256GB, good condition');
    }
    const approval = store.pendingApprovals()[0]!;
    await router.handle({ from: OWNER, messageId: `wamid.o${(counter += 1)}`, type: 'text', text: `approve ${referenceFor(approval.id)}` });
    return referenceFor(approval.id);
  }

  /** The remaining details (the ID among them), until they are asked: the office, or we come to them. */
  async function detailsIn(choice: string | null = 'Pawn it'): Promise<void> {
    if (choice) await say(choice);
    for (let turn = 0; turn < 40 && !/Which would you prefer/.test(last()); turn += 1) {
      if (/photo|screenshot/i.test(last())) await say();
      else await say('yes');
    }
    assert.match(last(), /Which would you prefer — bring it in, or we come to you\?/);
  }

  /** The office: the same day is offered first. */
  async function atTheOffice(): Promise<void> {
    await say("I'll bring it in");
    assert.match(last(), /We can do the final checks today if that suits you\. When would you like to come in: today, or Tuesday 15 December\?/);
  }

  test('step F: both figures, one question, the three choices — and no ID asked for the estimate', async () => {
    await approved();
    const offer = last();
    assert.match(offer, /passed preliminary screening/);
    assert.match(offer, /\*Pawn it:\* about N\$3,750\.00/);
    assert.match(offer, /\*Sell it:\* about N\$/);
    assert.match(offer, /subject to final checks and approval/);
    assert.match(offer, /completed the same day/);
    assert.match(offer, /pawn it, sell it, or think about it\?$/);
    assert.doesNotMatch(offer, /Please bring|tomorrow/, 'the bring list comes with the visit; the next stage, not the next day');
    assert.doesNotMatch(transport.to(CUSTOMER).join('\n'), /photo of your ID/, 'no ID for an estimate');
  });

  test('accepting brings the ID request, then Lukas\'s two options, in his words', async () => {
    const reference = await approved();
    await say('Pawn it');
    for (let turn = 0; turn < 40 && !/photo of your ID/.test(last()); turn += 1) {
      if (/photo|screenshot/i.test(last())) await say();
      else await say('yes');
    }
    assert.match(last(), /photo of your ID/, 'the ID is asked once they accept');
    await detailsIn(null);
    const said = transport.to(CUSTOMER).join('\n');
    assert.match(said, /Your item has passed preliminary screening, and you've accepted our preliminary offer\. You can now bring it to our office for final checks, or request assessment and collection at your location within Windhoek\. A fee applies for this service, which we'll confirm before booking\. The offer remains subject to final checks and approval\./);
    assert.match(said, /Outside Windhoek\? Contact us to discuss availability and make arrangements\./);
    assert.match(transport.to(OWNER).join('\n'), new RegExp(`Draft agreement prepared:\\* N\\$3,750\\.00 at \\d+% over \\d+ days`));
    assert.match(transport.to(OWNER).join('\n'), /issued for signing only after \*RECEIVED\*, the final checks and your \*RELEASE\*/);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM contracts').get() as { n: number }).n, 0, 'nothing signable exists before release');
    assert.ok(reference);
  });

  test('collection: the fee is quoted and confirmed, the address taken, then a time', async () => {
    const reference = await approved();
    await detailsIn();
    await say('Come to me');
    assert.match(last(), /Collection within Windhoek is N\$70\.00/);
    assert.match(last(), /Shall we go ahead at N\$70\.00\?/);
    await say('yes');
    assert.match(last(), /Where should we come\?/);
    await say('12 Nelson Mandela Ave, Klein Windhoek');
    assert.match(last(), /When should we come: today, or Tuesday 15 December\?/);
    await say('today');
    assert.match(last(), /What time today\? We can come between 08:00–17:00/);
    await say('2pm');
    const confirmation = last();
    assert.match(confirmation, /we'll come to you today at about 14:00, at 12 Nelson Mandela Ave, Klein Windhoek/);
    assert.match(confirmation, /Collection fee: N\$70\.00, as agreed/);
    assert.match(confirmation, /subject to final checks and approval/);
    const row = store.db.prepare("SELECT place, address, fee_cents FROM visits WHERE status = 'booked'").get() as { place: string; address: string; fee_cents: number };
    assert.deepEqual({ ...row }, { place: 'collection', address: '12 Nelson Mandela Ave, Klein Windhoek', fee_cents: 7000 });
    assert.match(transport.to(OWNER).join('\n'), new RegExp(`${reference}: \\*collection\\*`));

    now = windhoek('2026-12-14T13:00');
    assert.equal(await router.visitReminders.tick(), 1);
    assert.match(last(), /We'll be with you at about 14:00/);
  });

  test('declining the collection fee offers the office instead, and books nothing until a time', async () => {
    await approved();
    await detailsIn();
    await say('Come to me');
    await say('no');
    assert.match(transport.to(CUSTOMER).at(-2)!, /welcome to bring it to our office instead/);
    assert.match(last(), /When would you like to come in/);
    assert.equal(visit(), undefined);
  });

  test('think about it keeps the figure open; sell is recorded as sell', async () => {
    const reference = await approved();
    await say('let me think about it');
    assert.match(last(), /whenever you're ready/);
    await say('yes');
    assert.match(last(), /\*pawn\* it .* or \*sell\* it/);
    await detailsIn('Sell it');
    assert.match(transport.to(OWNER).join('\n'), new RegExp(`${reference}: the customer chose to \\*sell\\* it`));
    await atTheOffice();
    await say('tomorrow'); // customers may still say it; we never do
    await say('10am');
    assert.equal(visit()!.choice, 'sell');
  });

  test('a visit is agreed, reminded, and stopped by check-in', async () => {
    const reference = await approved();
    await detailsIn();
    await atTheOffice();

    await say('Tue 15 Dec');
    assert.match(last(), /What time on Tuesday 15 December\? We're open 08:00–17:00/);
    await say('7pm');
    assert.match(last(), /We're open 08:00–17:00 on Tuesday 15 December/, 'outside the hours is asked again');
    await say('11');
    const confirmation = last();
    assert.match(confirmation, /see you on Tuesday 15 December at about 11:00/);
    assert.doesNotMatch(transport.to(CUSTOMER).join('\n'), /tomorrow/i, 'never "tomorrow"');
    assert.match(confirmation, /Where: 11 Delius Street, Windhoek West, Windhoek — https:\/\/maps\.google\.com\/\?q=11%20Delius/);
    assert.match(confirmation, /Bring:\n• /);
    assert.match(confirmation, new RegExp(`\\*${reference}\\*`));
    assert.equal(visit()!.visit_at, windhoek('2026-12-15T11:00').toISOString());

    // Nothing is due yet.
    assert.equal(await router.visitReminders.tick(), 0);

    // Six in the evening: the evening-before, once.
    now = windhoek('2026-12-14T18:00');
    assert.equal(await router.visitReminders.tick(), 1);
    assert.match(last(), /on Tuesday at about 11:00/);
    assert.equal(await router.visitReminders.tick(), 0, 'never twice');

    // Ten the next morning: are you on your way?
    now = windhoek('2026-12-15T10:00');
    assert.equal(await router.visitReminders.tick(), 1);
    assert.match(last(), /still on your way for 11:00/);

    // "5 minutes away" is not a new time.
    await say("yes I'm 5 minutes away");
    assert.match(last(), /see you soon/);
    assert.equal(visit()!.visit_at, windhoek('2026-12-15T11:00').toISOString());

    // Check-in stops everything.
    await router.handle({ from: OWNER, messageId: `wamid.o${(counter += 1)}`, type: 'text', text: `received ${reference}` });
    assert.equal(visit()!.status, 'arrived');
    now = windhoek('2026-12-15T12:30');
    assert.equal(await router.visitReminders.tick(), 0, 'no "we missed you" to someone standing at the counter');
  });

  test('"make it 4pm" is a time; "can you do N$4,500" is still a person\'s call', async () => {
    await approved();
    await detailsIn();
    await atTheOffice();
    await say('today');
    await say('3pm');
    await say('can you do N$4500 instead');
    assert.match(last(), /for a member of our team to decide/);
    assert.equal(visit()!.visit_at, windhoek('2026-12-14T15:00').toISOString(), 'the visit is unchanged');
  });

  test('a reply moves the visit; a missed visit gets one follow-up, then a new day', async () => {
    await approved();
    await detailsIn();
    await atTheOffice();
    await say('today');
    await say('3pm');
    assert.match(last(), /see you today at about 15:00/);

    // A new time on the same day moves it, and the plan starts again.
    await say('can we make it 4pm');
    assert.match(last(), /see you today at about 16:00/);
    assert.equal(visit()!.visit_at, windhoek('2026-12-14T16:00').toISOString());
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM visits WHERE status = 'moved'").get() as { n: number }).n, 1);

    // They do not come. An hour later, one message — then nothing more.
    now = windhoek('2026-12-14T17:00');
    assert.equal(await router.visitReminders.tick(), 1);
    assert.match(last(), /We missed you today/);
    assert.equal(visit()!.status, 'missed');
    now = windhoek('2026-12-15T09:00');
    assert.equal(await router.visitReminders.tick(), 0, 'one follow-up, then stop');

    // Any reply starts the booking again, from the next open days.
    await say('sorry, something came up');
    assert.match(last(), /When would you like to come in: today, or Wednesday 16 December\?/);
  });
});
