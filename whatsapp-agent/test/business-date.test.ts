/**
 * Africa/Windhoek as the governing business timezone, approved 5 December 2026.
 *
 * The defect these tests pin down was demonstrated in the audit: every
 * financial date came from `toISOString().slice(0, 10)`, which is UTC, and
 * Namibia is UTC+2 all year. A loan signed at 01:00 Windhoek time recorded the
 * previous day and a 30-day due date one day early — on a signed agreement.
 *
 * Boundaries are the whole point here, so they are tested rather than
 * assumed: midnight either side, month end, year end, and February in a leap
 * year and out of one.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSINESS_TIMEZONE, businessDate, businessToday, businessDateTime,
  startOfBusinessDay, endOfBusinessDay, addBusinessDays, businessDaysBetween,
  isBusinessDate, assertBusinessDate,
} from '../src/business-date.ts';

describe('the defect this fixes', () => {
  test('01:00 in Windhoek is today, not yesterday', () => {
    const signed = new Date('2026-12-02T23:00:00.000Z');
    assert.equal(signed.toISOString().slice(0, 10), '2026-12-02', 'what the old code recorded');
    assert.equal(businessDate(signed), '2026-12-03', 'what the day actually is in Windhoek');
  });

  test('and the 30-day due date is therefore a day later', () => {
    const start = businessDate(new Date('2026-12-02T23:00:00.000Z'));
    assert.equal(addBusinessDays(start, 30), '2027-01-02');
    // The old behaviour, for contrast.
    assert.equal(addBusinessDays('2026-12-02', 30), '2027-01-01');
  });

  test('21:59 UTC is already tomorrow in Windhoek, 22:00 onwards is the day after', () => {
    assert.equal(businessDate(new Date('2026-06-15T21:59:59Z')), '2026-06-15');
    assert.equal(businessDate(new Date('2026-06-15T22:00:00Z')), '2026-06-16');
  });
});

describe('midnight boundaries', () => {
  test('the last second of a Windhoek day and the first of the next', () => {
    assert.equal(businessDate(new Date('2026-12-31T21:59:59Z')), '2026-12-31', '23:59:59 on the 31st');
    assert.equal(businessDate(new Date('2026-12-31T22:00:01Z')), '2027-01-01', '00:00:01 on the 1st');
  });

  test('a business day starts at 22:00 UTC the previous day and round-trips', () => {
    const start = startOfBusinessDay('2026-12-03');
    assert.equal(start.toISOString(), '2026-12-02T22:00:00.000Z');
    assert.equal(businessDate(start), '2026-12-03');
  });

  test('a day ends exactly where the next begins, with no gap or overlap', () => {
    const end = endOfBusinessDay('2026-12-03');
    assert.equal(end.getTime(), startOfBusinessDay('2026-12-04').getTime());
    // One millisecond earlier is still the same business day.
    assert.equal(businessDate(new Date(end.getTime() - 1)), '2026-12-03');
    assert.equal(businessDate(end), '2026-12-04');
  });

  test('every hour of a day maps to exactly one business date', () => {
    const seen = new Map<string, number>();
    for (let hour = 0; hour < 24; hour += 1) {
      const date = businessDate(new Date(`2026-07-15T${String(hour).padStart(2, '0')}:30:00Z`));
      seen.set(date, (seen.get(date) ?? 0) + 1);
    }
    // 00:30–21:30 UTC is the 15th (22 hours); 22:30 and 23:30 are the 16th.
    assert.deepEqual([...seen.entries()].sort(), [['2026-07-15', 22], ['2026-07-16', 2]]);
  });
});

describe('month end, year end and leap years', () => {
  test('month ends roll correctly', () => {
    assert.equal(addBusinessDays('2026-01-31', 1), '2026-02-01');
    assert.equal(addBusinessDays('2026-04-30', 1), '2026-05-01');
    assert.equal(addBusinessDays('2026-01-31', 30), '2026-03-02');
  });

  test('year ends roll correctly in both directions', () => {
    assert.equal(addBusinessDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addBusinessDays('2027-01-01', -1), '2026-12-31');
    assert.equal(addBusinessDays('2026-12-15', 30), '2027-01-14');
  });

  test('February is 29 days in a leap year and 28 otherwise', () => {
    assert.equal(addBusinessDays('2028-02-28', 1), '2028-02-29', '2028 is a leap year');
    assert.equal(addBusinessDays('2028-02-29', 1), '2028-03-01');
    assert.equal(addBusinessDays('2027-02-28', 1), '2027-03-01', '2027 is not');
    // 2100 is divisible by 4 and not a leap year. The platform's calendar
    // handles it; this asserts we did not hand-roll the rule.
    assert.equal(addBusinessDays('2100-02-28', 1), '2100-03-01');
  });

  test('a 30-day term crossing a leap day is still 30 days', () => {
    assert.equal(businessDaysBetween('2028-02-15', addBusinessDays('2028-02-15', 30)), 30);
    assert.equal(addBusinessDays('2028-02-15', 30), '2028-03-16');
  });

  test('a leap day is a valid business date and 29 Feb in a common year is not', () => {
    assert.ok(isBusinessDate('2028-02-29'));
    assert.ok(!isBusinessDate('2027-02-29'));
  });
});

describe('arithmetic and validation', () => {
  test('days between is signed and exact', () => {
    assert.equal(businessDaysBetween('2026-12-01', '2026-12-31'), 30);
    assert.equal(businessDaysBetween('2026-12-31', '2026-12-01'), -30);
    assert.equal(businessDaysBetween('2026-12-03', '2026-12-03'), 0);
  });

  test('a term plus grace lands where the playbook says', () => {
    // 30 days, then four days of grace — playbook sections 4 and 8.
    const start = '2026-12-03';
    const due = addBusinessDays(start, 30);
    assert.equal(due, '2027-01-02');
    assert.equal(addBusinessDays(due, 4), '2027-01-06');
  });

  test('shapes that look like dates and are not are refused', () => {
    for (const bad of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '26-01-01', 'not-a-date', '', '2026-01-01T00:00:00Z']) {
      assert.ok(!isBusinessDate(bad), `must refuse ${JSON.stringify(bad)}`);
      assert.throws(() => assertBusinessDate(bad), RangeError);
      assert.throws(() => addBusinessDays(bad as string, 1), RangeError);
    }
  });

  test('an invalid Date throws rather than producing a date-shaped lie', () => {
    assert.throws(() => businessDate(new Date('nonsense')), RangeError);
  });

  test('a fractional number of days is refused', () => {
    assert.throws(() => addBusinessDays('2026-12-03', 1.5), RangeError);
  });
});

describe('the zone itself', () => {
  test('it is Africa/Windhoek, and that is the approved decision', () => {
    assert.equal(BUSINESS_TIMEZONE, 'Africa/Windhoek');
  });

  test('the offset is +2 in both June and December', () => {
    // Namibia abolished daylight saving in 2017. If this ever fails, the
    // platform's tz database has changed and every due date moves with it —
    // which is exactly the sort of thing that should break a test loudly
    // rather than shift customers' dates quietly.
    const june = startOfBusinessDay('2026-06-15');
    const december = startOfBusinessDay('2026-12-15');
    assert.equal(june.toISOString(), '2026-06-14T22:00:00.000Z');
    assert.equal(december.toISOString(), '2026-12-14T22:00:00.000Z');
  });

  test('businessToday takes an injectable clock, so tests are not time-dependent', () => {
    assert.equal(businessToday(() => new Date('2026-12-02T23:00:00Z')), '2026-12-03');
  });

  test('the readable form includes the local time', () => {
    assert.equal(businessDateTime(new Date('2026-12-02T23:00:00Z')), '2026-12-03 01:00');
  });
});

describe('technical timestamps stay UTC, deliberately', () => {
  test('nothing here converts an audit timestamp', () => {
    // Business dates are days the shop and customer agree on. Audit rows,
    // message timestamps and created_at record *when* something happened,
    // are compared across machines, and stay unambiguous in UTC. This test
    // exists so that distinction is written down somewhere executable.
    const at = new Date('2026-12-02T23:00:00.000Z');
    assert.equal(at.toISOString(), '2026-12-02T23:00:00.000Z', 'the instant is unchanged');
    assert.equal(businessDate(at), '2026-12-03', 'only the business day differs');
  });
});

describe('the window bug this change exposed', () => {
  test('a Windhoek day converts to a UTC instant, not a date with T00:00:00 glued on', () => {
    // The dashboard counted "today" by comparing created_at — a UTC timestamp
    // — against `${businessDate}T00:00:00`. Once the business date became a
    // Windhoek day, rows written between 22:00 UTC and midnight carried a UTC
    // date of *yesterday* while belonging to *today's* business day, so they
    // were excluded and the dashboard read zero for work that had just
    // happened. Caught by a test failing at 23:xx UTC.
    const businessDay = '2026-12-06';
    const naive = `${businessDay}T00:00:00`;
    const correct = startOfBusinessDay(businessDay).toISOString();

    // A row written at 23:30 UTC on the 5th belongs to the 6th in Windhoek.
    const writtenAt = '2026-12-05T23:30:00.000Z';
    assert.equal(businessDate(new Date(writtenAt)), businessDay, 'it is the 6th in Windhoek');

    assert.ok(writtenAt < naive, 'the naive comparison excludes it — the bug');
    assert.ok(writtenAt >= correct, 'the business-day window includes it — the fix');
    assert.equal(correct, '2026-12-05T22:00:00.000Z');
  });

  test('the window covers exactly one business day and nothing either side', () => {
    const start = startOfBusinessDay('2026-12-06');
    const end = endOfBusinessDay('2026-12-06');

    for (const [iso, inside] of [
      ['2026-12-05T21:59:59.999Z', false],
      ['2026-12-05T22:00:00.000Z', true],
      ['2026-12-06T12:00:00.000Z', true],
      ['2026-12-06T21:59:59.999Z', true],
      ['2026-12-06T22:00:00.000Z', false],
    ] as const) {
      const at = new Date(iso);
      assert.equal(at >= start && at < end, inside, `${iso} should be ${inside ? 'inside' : 'outside'}`);
    }
  });
});
