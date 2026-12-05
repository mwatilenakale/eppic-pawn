/**
 * `npm run check-ai` — does the valuation AI actually work?
 *
 * Written because "I added the API key, test it" cannot be answered from
 * anywhere but the machine holding the key. This is that test, so the owner
 * can run it himself, as often as he likes, without anybody seeing the key.
 *
 * It makes one real call and reports what happened in terms of the shop
 * rather than in terms of HTTP. The failures worth separating are:
 *
 *   - no key at all           → the agent still works, it just asks for the
 *                               amount instead of suggesting one
 *   - key present but wrong   → 401, usually a copy/paste that lost a
 *                               character or a key that was rotated
 *   - key fine, no credit     → 429 with insufficient_quota. This is the one
 *                               that looks like a broken integration and is
 *                               not: a new OpenAI account has no balance
 *                               until money is added, and the key works the
 *                               moment it does.
 *   - key and credit fine,
 *     model name wrong        → 404 on the model. Model names move; the
 *                               fix is OPENAI_MODEL, not code.
 *
 * It prints no part of the key, and it sends a made-up item rather than
 * anything belonging to a customer.
 */

import { loadRules } from './playbook/index.ts';
import { OpenAiValuator } from './valuator/openai.ts';
import { formatAmount } from './money.ts';
import { suggestValuation, ValuationError } from './valuation.ts';

const SAMPLE = {
  categorySlug: 'phones',
  variant: 'iphone',
  description: 'iPhone 13 Pro, 256GB, good condition, 89% battery health, with box and charger',
};

function heading(text: string): void {
  console.log(`\n${text}`);
  console.log('─'.repeat(Math.min(text.length, 66)));
}

async function main(): Promise<number> {
  const key = process.env['OPENAI_API_KEY']?.trim();
  const model = process.env['OPENAI_MODEL']?.trim() || 'gpt-5';

  heading('1. Is a key configured?');

  if (!key) {
    console.log('  No OPENAI_API_KEY found.\n');
    console.log('  This is not broken — the agent works without it. It asks you for the');
    console.log('  amount instead of suggesting one.\n');
    console.log('  To add it: put OPENAI_API_KEY=sk-... in whatsapp-agent/.env');
    console.log('  (that file is git-ignored), then run this again.\n');
    console.log('  If you did add it to .env and are seeing this, the likely cause is that');
    console.log('  you ran `node src/check-ai.ts` directly instead of `npm run check-ai` —');
    console.log('  only the npm script loads .env.\n');
    return 1;
  }

  // Shape first, because a truncated paste is the commonest problem and does
  // not need a network call to spot.
  console.log(`  A key is set: ${key.length} characters, starting "${key.slice(0, 3)}".`);
  // Checked before the generic "sk-" test, because an Anthropic key passes
  // that one: it begins sk-ant-. Without this it reached the network and came
  // back as a bare 401, which sends you looking for a problem with your
  // OpenAI account instead of at the key you pasted.
  if (key.startsWith('sk-ant-')) {
    console.log('\n  That is an Anthropic key, not an OpenAI one.');
    console.log('  This project can use either, but it reads Anthropic keys from');
    console.log('  ANTHROPIC_API_KEY. Put it there instead, or paste an OpenAI key');
    console.log('  (from platform.openai.com/api-keys) into OPENAI_API_KEY.\n');
    return 1;
  }
  if (!key.startsWith('sk-')) {
    console.log('\n  That does not look like an OpenAI key — they begin "sk-".\n');
    return 1;
  }
  if (key.length < 40) {
    console.log('\n  That is shorter than any OpenAI key. The paste probably got cut.\n');
    return 1;
  }
  if (/\s/.test(key)) {
    console.log('\n  There is whitespace inside the key. Remove any line break or space.\n');
    return 1;
  }
  console.log(`  Model: ${model}`);

  heading('2. Can it reach OpenAI, and is the account funded?');

  let reachable = false;
  try {
    const response = await fetch('https://api.openai.com/v1/models', {
      headers: { authorization: `Bearer ${key}` },
    });

    if (response.status === 401) {
      console.log('  401 Unauthorized — OpenAI does not recognise this key.\n');
      console.log('  Usually: a character lost in copying, or the key was revoked or');
      console.log('  rotated. Make a fresh one at platform.openai.com/api-keys.\n');
      // Only bites inside a sandbox whose egress runs through a proxy, which
      // is not the owner's laptop and not Fly. It is mentioned because the
      // symptom there is indistinguishable from a bad key, and the first
      // run of this check in such a sandbox reported exactly that.
      if (process.env['HTTPS_PROXY'] && !process.env['NODE_USE_ENV_PROXY']) {
        console.log('  This machine has HTTPS_PROXY set and Node\'s fetch ignores it unless');
        console.log('  NODE_USE_ENV_PROXY=1 is also set. If the key is injected by that');
        console.log('  proxy, the request went direct and never carried it. Try:\n');
        console.log('    NODE_USE_ENV_PROXY=1 npm run check-ai\n');
      }
      return 1;
    }
    if (response.status === 429) {
      const body = await response.text();
      console.log('  429 — the key is valid but the account is rate limited or out of credit.\n');
      if (/insufficient_quota|billing/i.test(body)) {
        console.log('  This says insufficient quota. A new OpenAI account has no balance');
        console.log('  until you add money — the key is correct and will start working as');
        console.log('  soon as you do. Add credit at platform.openai.com/settings/billing.\n');
        console.log('  Nothing in the code needs changing.\n');
      }
      return 1;
    }
    if (!response.ok) {
      console.log(`  ${response.status} — ${(await response.text()).slice(0, 200)}\n`);
      return 1;
    }

    const payload = (await response.json()) as { data?: { id: string }[] };
    const names = (payload.data ?? []).map((entry) => entry.id);
    reachable = true;
    console.log(`  Reachable, and the key is accepted. ${names.length} models available.`);

    if (names.length && !names.includes(model)) {
      console.log(`\n  But "${model}" is not among them.`);
      const near = names.filter((name) => /^(gpt|o\d)/.test(name)).slice(0, 8);
      if (near.length) console.log(`  Available, for example: ${near.join(', ')}`);
      console.log('\n  Model names change. Set OPENAI_MODEL in .env to one of those.');
      console.log('  No code change needed.\n');
      return 1;
    }
  } catch (error) {
    console.log(`  Could not reach api.openai.com: ${(error as Error).message}\n`);
    console.log('  Check this machine is online and nothing is blocking outbound HTTPS.\n');
    return 1;
  }

  heading('3. Does a real valuation come back?');

  console.log(`  Asking about: ${SAMPLE.description}\n`);

  const rules = loadRules();
  let failure: unknown = null;
  const valuator = new OpenAiValuator(key, rules, { model, onError: (error) => { failure = error; } });

  const started = Date.now();
  const estimates = await valuator.estimate(SAMPLE);
  const took = ((Date.now() - started) / 1000).toFixed(1);

  if (failure) {
    console.log(`  The call failed after ${took}s:\n`);
    console.log(`    ${String((failure as Error).message ?? failure).slice(0, 500)}\n`);
    return 1;
  }
  if (estimates.length === 0) {
    console.log(`  It answered in ${took}s but returned no usable estimate.\n`);
    console.log('  The reply did not match the required schema, so it was discarded');
    console.log('  rather than guessed at. Try a more capable OPENAI_MODEL.\n');
    return 1;
  }

  console.log(`  ${estimates.length} market estimate${estimates.length === 1 ? '' : 's'} in ${took}s:\n`);
  for (const estimate of estimates) {
    console.log(`    ${formatAmount(estimate.amountCents).padEnd(14)} ${estimate.source ?? 'unattributed'}`);
  }

  heading("4. What the shop's own rules then make of it");

  let valuation;
  try {
    valuation = suggestValuation(estimates, rules);
  } catch (error) {
    if (error instanceof ValuationError) {
      console.log(`  The playbook declined to price this one: ${error.message}\n`);
      return 1;
    }
    throw error;
  }

  console.log(`  Basis estimate      ${formatAmount(valuation.basis.amountCents)}  (${valuation.basis.source})`);
  console.log(`  Assessed value      ${formatAmount(valuation.assessedValueCents)}`);
  console.log(`  Pawn loan           ${formatAmount(valuation.suggestedLoanCents)}`);
  console.log(`  Buy outright        ${formatAmount(valuation.buyNowCents)}`);
  if (valuation.belowMinimum) console.log('  (under the playbook minimum — the shop would decline)');
  console.log(`\n  Formula: ${valuation.formula}`);
  console.log('\n  Those figures come from the playbook\'s own arithmetic, in code, applied');
  console.log('  to the figures above. The model supplied evidence; it did not decide');
  console.log('  what the shop lends, and it cannot.');

  heading('Working — and one thing to understand about those numbers');
  console.log('  The valuation AI is live. The agent will now suggest an amount');
  console.log('  instead of asking you for one, and every figure still waits for');
  console.log('  your approval before it reaches a customer.\n');

  // The single most important caveat about this feature, printed where it
  // cannot be missed, because the output above looks like research and is not.
  const cited = estimates.filter((estimate) => /marketplace|dealer|olx|gumtree|facebook/i.test(estimate.source ?? ''));
  if (cited.length) {
    console.log('  Note what the sources above say. Names like "Facebook Marketplace,');
    console.log('  Windhoek" are the model\'s description of the KIND of sale it has in');
    console.log('  mind — not listings it looked up. Nothing here searched the web;');
    console.log('  there is no search tool in this system yet. These are informed');
    console.log('  guesses from training data, which is why the prompt tells it to be');
    console.log('  conservative and why the lowest one sizes the loan.\n');
    console.log('  They are a useful starting point and a bad basis for a large loan on');
    console.log('  an unfamiliar item. Your own corrections, which the shop remembers,');
    console.log('  are better evidence than any of this.\n');
  }
  console.log(`  ${reachable ? 'Key accepted, account funded, model answering.' : ''}\n`);
  return 0;
}

process.exit(await main());
