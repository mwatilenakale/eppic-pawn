/**
 * The spend gate.
 *
 * The question this answers is Lukas's: "what stops it just using the most
 * powerful model and running up all my tokens?" Three ceilings from the
 * playbook, and one design decision that matters more than any of them —
 * refusing a call is not an error. The valuator returns an empty estimate
 * list, which is what it already does when the model is unreachable, and the
 * agent already asks the owner for the amount in that case.
 *
 * So the tests here are about two things: that the ceilings actually hold,
 * and that hitting one never costs the shop a loan.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { Budget, costOf, priceFor, dollars } from '../src/ai/budget.ts';
import { OpenAiValuator } from '../src/valuator/openai.ts';

const rules = loadRules();
let dir: string;
let store: Store;
let clock: Date;
const now = () => clock;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eppic-budget-'));
  store = new Store(join(dir, 'eppic.db'), { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  clock = new Date('2026-12-05T10:00:00.000Z');
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const budget = () => new Budget(store, rules, now);

describe('pricing', () => {
  test('a dated model snapshot is priced as the model it is', () => {
    // Longest prefix wins. Getting this backwards prices gpt-5-mini as gpt-5
    // — five times too high — and trips the ceiling early for no reason.
    assert.equal(priceFor('gpt-5-mini-2025-08-07').inMicro, priceFor('gpt-5-mini').inMicro);
    assert.ok(priceFor('gpt-5-mini').inMicro < priceFor('gpt-5').inMicro);
    assert.ok(priceFor('gpt-5-nano').inMicro < priceFor('gpt-5-mini').inMicro);
    assert.ok(priceFor('gpt-5-pro').outMicro > priceFor('gpt-5').outMicro);
  });

  test('a model the table has never seen is priced as the dearest, not as free', () => {
    const unknown = priceFor('gpt-7-omniscient');
    assert.equal(unknown.known, false);
    assert.equal(unknown.outMicro, priceFor('gpt-5-pro').outMicro,
      'an unknown model must make the budget cautious, not blind');
    assert.ok(costOf('gpt-7-omniscient', 1000, 1000) > 0);
  });

  test('cost is integer micro-dollars, so a budget cannot drift', () => {
    const cost = costOf('gpt-5', 1_000_000, 1_000_000);
    assert.ok(Number.isInteger(cost));
    assert.equal(cost, 1_250_000 + 10_000_000);
    assert.equal(dollars(cost), 'US$11.25');
  });
});

describe('the ceilings hold', () => {
  test('an ordinary question is allowed, and says what is left', () => {
    const verdict = budget().check('valuation');
    assert.equal(verdict.allowed, true);
    assert.match(verdict.reason, /left today/);
  });

  test('the daily ceiling stops it, and says so in money', () => {
    const gate = budget();
    // One expensive call straight past the US$2 daily limit.
    gate.record('valuation', { model: 'gpt-5', promptTokens: 200_000, completionTokens: 200_000 });

    const verdict = gate.check('valuation');
    assert.equal(verdict.allowed, false);
    assert.match(verdict.reason, /budget of US\$2\.00 is spent/);
    assert.match(verdict.reason, /asked of you instead/, 'it must say what happens now, not just no');
  });

  test('midnight clears the daily ceiling but not the monthly one', () => {
    const gate = budget();
    gate.record('valuation', { model: 'gpt-5', promptTokens: 200_000, completionTokens: 200_000 });
    assert.equal(gate.check('valuation').allowed, false);

    clock = new Date('2026-12-06T00:05:00.000Z');
    assert.equal(gate.check('valuation').allowed, true, 'a new day gets a new daily allowance');

    // Spend past the US$60 month: five days of US$13.50 each.
    for (let i = 0; i < 5; i += 1) {
      clock = new Date(`2026-12-${String(6 + i).padStart(2, '0')}T01:00:00.000Z`);
      gate.record('valuation', { model: 'gpt-5-pro', promptTokens: 100_000, completionTokens: 100_000 });
    }
    clock = new Date('2026-12-20T09:00:00.000Z');
    const verdict = gate.check('valuation');
    assert.equal(verdict.allowed, false);
    assert.match(verdict.reason, /month/i);
  });

  test('a new month clears the monthly ceiling', () => {
    const gate = budget();
    for (let i = 0; i < 5; i += 1) {
      clock = new Date(`2026-12-0${1 + i}T01:00:00.000Z`);
      gate.record('valuation', { model: 'gpt-5-pro', promptTokens: 100_000, completionTokens: 100_000 });
    }
    clock = new Date('2026-12-28T09:00:00.000Z');
    assert.equal(gate.check('valuation').allowed, false);

    clock = new Date('2027-01-01T00:01:00.000Z');
    assert.equal(gate.check('valuation').allowed, true);
  });

  // The case that actually costs money.
  test('a runaway loop is stopped in minutes, not at the end of the day', () => {
    const gate = budget();
    const limit = rules.playbook.aiBudget.callsPerHour;

    // Something has gone wrong and is asking as fast as it can. Each call is
    // tiny, so no money ceiling would catch it for hours.
    let allowed = 0;
    let refused = 0;
    for (let i = 0; i < limit * 3; i += 1) {
      // One call a second, so the whole run stays inside one hour whatever
      // the ceiling is set to.
      clock = new Date(Date.parse('2026-12-05T10:00:00.000Z') + i * 1000);
      const verdict = gate.check('valuation');
      if (verdict.allowed) {
        allowed += 1;
        gate.record('valuation', { model: 'gpt-5-nano', promptTokens: 500, completionTokens: 100 });
      } else {
        refused += 1;
        gate.recordRefusal('valuation', 'gpt-5-nano', verdict.reason);
      }
    }

    assert.equal(allowed, limit, `exactly ${limit} got through, then the hourly guard closed`);
    assert.ok(refused > 0);
    assert.ok(
      gate.report().todayMicroUsd < 100_000,
      `a loop that ran ${limit * 3} times cost ${dollars(gate.report().todayMicroUsd)} — under ten cents`,
    );
  });

  test('refusals count towards the hourly guard, so a loop cannot spin for free', () => {
    const gate = budget();
    for (let i = 0; i < rules.playbook.aiBudget.callsPerHour; i += 1) {
      gate.recordRefusal('valuation', 'gpt-5', 'testing');
    }
    assert.equal(gate.check('valuation').allowed, false, 'a loop being refused is still a loop');
  });

  test('an hour later the guard reopens', () => {
    const gate = budget();
    for (let i = 0; i < rules.playbook.aiBudget.callsPerHour; i += 1) {
      gate.record('valuation', { model: 'gpt-5-nano', promptTokens: 100, completionTokens: 10 });
    }
    assert.equal(gate.check('valuation').allowed, false);

    clock = new Date('2026-12-05T11:01:00.000Z');
    assert.equal(gate.check('valuation').allowed, true);
  });
});

describe('model routing comes from the playbook', () => {
  test('routine and careful are the owner\'s choice, not the code\'s', () => {
    const gate = budget();
    assert.equal(gate.modelFor('routine'), rules.playbook.aiBudget.routineModel);
    assert.equal(gate.modelFor('careful'), rules.playbook.aiBudget.carefulModel);
    assert.ok(
      priceFor(gate.modelFor('routine')).outMicro < priceFor(gate.modelFor('careful')).outMicro,
      'the routine model must actually be the cheaper one',
    );
  });

  test('the valuator defaults to the routine model when a budget is present', () => {
    // Without this the default is the expensive model, which is the whole
    // thing being guarded against.
    const calls: string[] = [];
    const valuator = new OpenAiValuator('sk-test', rules, {
      budget: budget(),
      fetch: (async (_url: string, init: RequestInit) => {
        calls.push(JSON.parse(String(init.body)).model);
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"estimates":[]}' } }], usage: {} }), { status: 200 });
      }) as unknown as typeof globalThis.fetch,
    });

    return valuator.estimate({ categorySlug: 'phones', variant: 'iphone', description: 'iPhone 13' })
      .then(() => {
        assert.equal(calls[0], rules.playbook.aiBudget.routineModel);
      });
  });
});

describe('a spent budget costs a suggestion, never a loan', () => {
  test('the valuator returns no estimate and does not throw', async () => {
    const gate = budget();
    gate.record('valuation', { model: 'gpt-5', promptTokens: 200_000, completionTokens: 200_000 });

    let called = false;
    let toldAbout = '';
    const valuator = new OpenAiValuator('sk-test', rules, {
      budget: gate,
      onRefusal: (reason) => { toldAbout = reason; },
      fetch: (async () => { called = true; throw new Error('must not be reached'); }) as unknown as typeof globalThis.fetch,
    });

    const estimates = await valuator.estimate({ categorySlug: 'phones', variant: 'iphone', description: 'iPhone 13 Pro 256GB good' });

    assert.deepEqual(estimates, [], 'the same answer as an unreachable model, which the agent already handles');
    assert.equal(called, false, 'no money was spent');
    assert.match(toldAbout, /budget/i, 'and somebody is told why the suggestions stopped');
  });

  test('the refusal is on the record, with a reason', async () => {
    const gate = budget();
    gate.record('valuation', { model: 'gpt-5', promptTokens: 200_000, completionTokens: 200_000 });

    await new OpenAiValuator('sk-test', rules, {
      budget: gate,
      onRefusal: () => {},
      fetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof globalThis.fetch,
    }).estimate({ categorySlug: 'phones', variant: 'iphone', description: 'iPhone 13' });

    const refusals = store.db.prepare('SELECT * FROM ai_spend WHERE allowed = 0').all() as Record<string, unknown>[];
    assert.equal(refusals.length, 1, 'a ceiling set too low must be visible, not silent');
    assert.match(String(refusals[0]!['refusal']), /budget/i);
    assert.equal(refusals[0]!['cost_micro_usd'], 0);
    assert.equal(gate.report().refusedToday, 1);
  });
});

describe('what the owner can see', () => {
  test('a malformed reply is still charged for', async () => {
    const gate = budget();
    await new OpenAiValuator('sk-test', rules, {
      budget: gate,
      onError: () => {},
      fetch: (async () => new Response(
        JSON.stringify({ choices: [{ message: { content: 'not json at all' } }], usage: { prompt_tokens: 900, completion_tokens: 120 } }),
        { status: 200 },
      )) as unknown as typeof globalThis.fetch,
    }).estimate({ categorySlug: 'phones', variant: 'iphone', description: 'iPhone 13' });

    assert.ok(gate.report().todayMicroUsd > 0,
      'a budget that only counted successful calls would undercount exactly when something is wrong');
  });

  test('the price of the day is kept on the row, so history stays true', () => {
    const gate = budget();
    gate.record('valuation', { model: 'gpt-5', promptTokens: 1000, completionTokens: 500 });

    const [row] = store.db.prepare('SELECT * FROM ai_spend').all() as Record<string, unknown>[];
    assert.equal(row!['price_in_micro'], priceFor('gpt-5').inMicro);
    assert.equal(row!['price_out_micro'], priceFor('gpt-5').outMicro);
    assert.equal(row!['model'], 'gpt-5');
    assert.equal(row!['prompt_tokens'], 1000);
  });

  test('the report lines up spending against the ceilings', () => {
    const gate = budget();
    gate.record('valuation', { model: 'gpt-5-mini', promptTokens: 2000, completionTokens: 400 });

    const report = gate.report();
    assert.ok(report.todayMicroUsd > 0);
    assert.equal(report.dailyCeilingMicroUsd, rules.playbook.aiBudget.dailyMicroUsd);
    assert.equal(report.monthlyCeilingMicroUsd, rules.playbook.aiBudget.monthlyMicroUsd);
    assert.equal(report.hourlyCeilingCalls, rules.playbook.aiBudget.callsPerHour);
    assert.equal(report.lastHourCalls, 1);
  });
});

describe('the cost display tells the truth about small amounts', () => {
  test('a quarter of a cent does not print as zero', () => {
    // The real measured cost of one routine valuation question. Printed at
    // two decimal places this was "US$0.00" on every row of the ledger, which
    // reads as free rather than as cheap.
    assert.notEqual(dollars(2_493), 'US$0.00');
    assert.match(dollars(2_493), /^US\$0\.002/);
  });

  test('amounts that matter to a budget keep the usual two places', () => {
    assert.equal(dollars(2_000_000), 'US$2.00');
    assert.equal(dollars(25_000_000), 'US$25.00');
    assert.equal(dollars(0), 'US$0.00');
  });

  test('a real routine question costs under a cent, and the cap allows hundreds', () => {
    // Measured against the live API: ~467 prompt and ~1,188 completion tokens.
    const one = costOf('gpt-5-mini', 467, 1188);
    assert.ok(one > 0, 'it is not free');
    assert.ok(one < 10_000, `one question should cost under a cent, got ${dollars(one)}`);
    assert.ok(
      Math.floor(rules.playbook.aiBudget.dailyMicroUsd / one) > 200,
      'the daily cap should allow hundreds of questions, far more than the shop will ask',
    );
  });

  test('the careful model costs several times the routine one', () => {
    const routine = costOf(rules.playbook.aiBudget.routineModel, 467, 1188);
    const careful = costOf(rules.playbook.aiBudget.carefulModel, 467, 1188);
    assert.ok(careful > routine * 3, 'which is why routing between them is worth doing');
  });
});
