/**
 * `npm run doctor` — asks Meta whether this configuration is actually wired up.
 *
 * The failure it was written for: Meta's console showed message payloads, the
 * server's logs showed nothing, and the agent did not answer. Several
 * independent things produce exactly that, and reading the dashboard cannot
 * tell them apart:
 *
 *   - `MESSAGING_PROVIDER` not set to `meta`, in which case `/webhook`
 *     answers 404 before any handler runs;
 *   - an app secret from a different Meta app, so every delivery is a 401;
 *   - a phone number ID that is really a phone number;
 *   - **the app not subscribed to the WABA at all** — the one that is
 *     genuinely invisible, because configuring the webhook URL and
 *     subscribing the app to the account are two separate steps and only the
 *     first is in the Webhooks panel. Messages are then never delivered, and
 *     Meta's own test view still shows the payloads it would have sent.
 *
 * So this asks Meta, over its own API, and reports what it says. Read-only
 * throughout: it subscribes nothing, changes nothing, and sends no message.
 *
 * Prints no secret. The token is used and never shown.
 */

import { loadConfig, ConfigError } from './config.ts';
import { describeSecret, redactPhone } from './log.ts';

const GRAPH = 'https://graph.facebook.com/v23.0';

function heading(text: string): void {
  console.log(`\n${text}`);
  console.log('─'.repeat(Math.min(text.length, 68)));
}

function ok(text: string): void { console.log(`  [ ok ]  ${text}`); }
function bad(text: string): void { console.log(`  [FAIL]  ${text}`); }
function note(text: string): void { console.log(`          ${text}`); }

async function ask(path: string, token: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${GRAPH}${path}`, { headers: { authorization: `Bearer ${token}` } });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

function metaProblem(body: unknown): string {
  const error = (body as { error?: { message?: string; code?: number; error_subcode?: number } })?.error;
  if (!error) return 'no detail returned';
  return `${error.message ?? 'unknown'} (code ${error.code ?? '?'}${error.error_subcode ? `/${error.error_subcode}` : ''})`;
}

async function main(): Promise<number> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.log(`\nThe agent cannot even start with this configuration:\n`);
    console.log(`  ${error instanceof ConfigError ? error.message : String(error)}\n`);
    console.log('Fix that first — the server would refuse to boot for the same reason.\n');
    return 1;
  }

  let failures = 0;
  const fail = (text: string) => { bad(text); failures += 1; };

  heading('1. What this deployment thinks it is');

  console.log(`  provider        ${config.messagingProvider ?? 'meta'}`);
  console.log(`  phoneNumberId   ${config.whatsapp.phoneNumberId || '(unset)'}`);
  console.log(`  token           ${describeSecret(config.whatsapp.token)}`);
  console.log(`  appSecret       ${describeSecret(config.whatsapp.appSecret)}`);
  console.log(`  verifyToken     ${describeSecret(config.whatsapp.verifyToken)}`);
  console.log(`  callback URL    ${config.publicBaseUrl}/webhook`);
  console.log(`  owner           ${redactPhone(config.ownerPhone)}`);
  console.log('');

  if ((config.messagingProvider ?? 'meta') !== 'meta') {
    fail(`MESSAGING_PROVIDER is "${config.messagingProvider}", not "meta".`);
    note('POST /webhook answers 404 in that mode, so Meta\'s messages are rejected');
    note('before any handler runs — and nothing was logged about it until now.');
    note('Set MESSAGING_PROVIDER=meta and redeploy. Nothing else here can help');
    note('while this is wrong.');
    console.log('');
    return 1;
  }
  ok('provider is meta');

  if (/^(?:\+|264|0)/.test(config.whatsapp.phoneNumberId)) {
    fail('WHATSAPP_PHONE_NUMBER_ID looks like a phone number, not an ID.');
    note('The ID is the long opaque number printed *under* the business number');
    note('in the Meta app, WhatsApp → API Setup.');
  }

  heading('2. Does Meta accept the token, and own that number?');

  const number = await ask(`/${config.whatsapp.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,platform_type,id`, config.whatsapp.token);

  if (number.status === 401 || number.status === 403) {
    fail(`Meta rejected the token (${number.status}): ${metaProblem(number.body)}`);
    note('Either the token is wrong or expired, or it belongs to an app that');
    note('does not have access to this phone number. A temporary token from the');
    note('API Setup page expires after 24 hours — use a System User token.');
    return 1;
  }
  if (number.status === 404) {
    fail(`Meta has no phone number with ID ${config.whatsapp.phoneNumberId}.`);
    note('Check WHATSAPP_PHONE_NUMBER_ID against WhatsApp → API Setup.');
    return 1;
  }
  if (number.status !== 200) {
    fail(`Meta answered ${number.status}: ${metaProblem(number.body)}`);
    return 1;
  }

  const details = number.body as {
    display_phone_number?: string; verified_name?: string; quality_rating?: string; platform_type?: string;
  };
  ok('the token is accepted and this phone number ID exists');
  note(`business number : ${redactPhone(details.display_phone_number)}`);
  note(`verified name   : ${details.verified_name ?? '(none)'}`);
  note(`quality rating  : ${details.quality_rating ?? '(unknown)'}`);
  if (details.platform_type) note(`platform        : ${details.platform_type}`);

  if (details.display_phone_number && redactPhone(details.display_phone_number) === redactPhone(config.ownerPhone)) {
    fail('The business number and OWNER_PHONE appear to be the same number.');
    note('The agent cannot message itself, and a number on the Cloud API can no');
    note('longer be used in the ordinary WhatsApp app.');
  }

  heading('3. Is the app actually subscribed to the account?');
  console.log('  This is the step that is easy to miss: setting the webhook URL and');
  console.log('  subscribing the app to the WhatsApp Business Account are separate,');
  console.log('  and only the first one is in the Webhooks panel.\n');

  const waba = await ask(`/${config.whatsapp.phoneNumberId}?fields=whatsapp_business_account`, config.whatsapp.token);
  const wabaId = (waba.body as { whatsapp_business_account?: { id?: string } })?.whatsapp_business_account?.id;

  if (!wabaId) {
    bad('Could not read which WhatsApp Business Account this number belongs to.');
    note(`Meta said: ${metaProblem(waba.body)}`);
    note('Check it by hand: Meta app → WhatsApp → Configuration, and confirm the');
    note('app is listed as subscribed to the account.');
  } else {
    note(`account id : ${wabaId}`);
    const subscribed = await ask(`/${wabaId}/subscribed_apps`, config.whatsapp.token);

    if (subscribed.status !== 200) {
      bad(`Could not list subscribed apps (${subscribed.status}): ${metaProblem(subscribed.body)}`);
      note('The token may lack whatsapp_business_management permission. That does');
      note('not necessarily mean the subscription is missing — check it by hand.');
    } else {
      const apps = (subscribed.body as { data?: { whatsapp_business_api_data?: { name?: string; id?: string } }[] }).data ?? [];
      if (apps.length === 0) {
        fail('No app is subscribed to this WhatsApp Business Account.');
        note('This is almost certainly the fault. Meta will show you message');
        note('payloads in its own test view and deliver nothing to your server.');
        note('Fix: Meta app → WhatsApp → Configuration → Webhooks, and subscribe');
        note('the app to the account. Then subscribe to the "messages" field.');
      } else {
        ok(`${apps.length} app${apps.length === 1 ? '' : 's'} subscribed to this account`);
        for (const app of apps) {
          note(`- ${app.whatsapp_business_api_data?.name ?? '(unnamed)'} (${app.whatsapp_business_api_data?.id ?? '?'})`);
        }
      }
    }
  }

  heading('4. Can the callback URL be reached from outside?');

  // Checked from here rather than assumed, because a URL that answers on the
  // host itself and not from the internet is the other half of this failure.
  try {
    const health = await fetch(`${config.publicBaseUrl}/health`, { signal: AbortSignal.timeout(25_000) });
    if (health.ok) {
      ok(`${config.publicBaseUrl}/health answered ${health.status}`);
    } else {
      fail(`${config.publicBaseUrl}/health answered ${health.status}`);
      note('Meta cannot deliver to a URL that does not answer.');
    }
  } catch (error) {
    fail(`${config.publicBaseUrl}/health could not be reached: ${(error as Error).message}`);
    note('If this is a free hosting tier, the instance may have gone to sleep.');
    note('A sleeping instance drops incoming messages.');
  }

  heading(failures === 0 ? 'Nothing wrong found here' : `${failures} problem${failures === 1 ? '' : 's'} found`);

  if (failures === 0) {
    console.log('  The token, the phone number ID and the subscription all check out, and');
    console.log('  the callback URL answers.\n');
    console.log('  If messages still do not arrive, the remaining candidates are the app');
    console.log('  secret (every delivery would be a 401) and the "messages" webhook');
    console.log('  field not being subscribed. Both now show up in the logs: send a');
    console.log('  message and look for event=webhook.received and event=webhook.signature.');
    console.log('  No webhook.received line at all means Meta is not reaching this');
    console.log('  server; a signature failure means the app secret is wrong.\n');
  } else {
    console.log('  Fix the items marked FAIL above, redeploy, and run this again.\n');
  }

  return failures === 0 ? 0 : 1;
}

process.exit(await main());
