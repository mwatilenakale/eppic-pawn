/**
 * Diagnostic logging, and the promise that it leaks nothing.
 *
 * Written for a real failure: Meta showed message payloads, the host's logs
 * showed nothing, and the agent did not answer. The webhook path logged
 * nothing at any stage, so silence was the expected behaviour whether or not
 * messages were arriving — it was evidence of nothing at all.
 *
 * The second half of this file matters more than the first. A diagnostic that
 * writes tokens, phone numbers or customers' messages into a hosting
 * provider's log aggregator is a privacy incident that happens to be useful,
 * so every assertion about what is logged is paired with one about what is
 * not.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { buildServer } from '../src/server.ts';
import { signPayload } from '../src/whatsapp/webhook.ts';
import { redactPhone, describeSecret, describeMetaError, log } from '../src/log.ts';
import { describeWebhookFields } from '../src/webhook-fields.ts';

const rules = loadRules();

const APP_SECRET = 'app-secret-aaaaaaaaaaaaaaaaaaaaaaaa';
const TOKEN = 'EAAG-a-very-long-access-token-value-aaaaaaaaaaaaaaaaaaaa';
const VERIFY = 'eppic-verify-token-aaaaaaaaaaaaaaaa';
const OWNER = '+264811110000';
const CUSTOMER = '+264811234567';

let store: Store;
let built: ReturnType<typeof buildServer>;
let base: string;
let lines: string[];
let originalLog: typeof console.log;

const config = (provider: 'meta' | 'twilio' = 'meta') => ({
  port: 0,
  messagingProvider: provider,
  twilio: provider === 'twilio'
    ? { accountSid: `AC${'a'.repeat(32)}`, authToken: 'b'.repeat(32), from: 'whatsapp:+14155238886', contentSids: {} }
    : undefined,
  whatsapp: { token: TOKEN, phoneNumberId: '123456789012345', appSecret: APP_SECRET, verifyToken: VERIFY },
  ownerPhone: OWNER, ownerName: 'Lukas',
  publicBaseUrl: 'https://eppic-pawn.onrender.com',
  dbPath: ':memory:', mediaDirectory: '.', mediaKey: Buffer.alloc(32),
  anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
});

async function start(provider: 'meta' | 'twilio' = 'meta') {
  const dir = mkdtempSync(join(tmpdir(), 'eppic-log-'));
  store = new Store(':memory:', { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  built = buildServer(config(provider), { store, transport: new MemoryTransport(), valuator: null });
  await new Promise<void>((resolve) => built.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
}

beforeEach(() => {
  lines = [];
  originalLog = console.log;
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
});

afterEach(async () => {
  console.log = originalLog;
  // Cleared after use: the pure-function tests below never call start(), and
  // closing the previous test's handle a second time reported "database is
  // not open" instead of anything about logging.
  if (built) {
    await new Promise<void>((resolve) => built.server.close(() => resolve()));
    built = undefined as unknown as ReturnType<typeof buildServer>;
  }
  if (store) {
    store.close();
    store = undefined as unknown as Store;
  }
});

const events = () => lines.filter((line) => line.includes('[eppic]'));
const find = (event: string) => events().filter((line) => line.includes(`event=${event}`));

function messagePayload(from: string, text: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: '1', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '264811119999', phone_number_id: '123456789012345' },
      contacts: [{ wa_id: from.replace('+', ''), profile: { name: 'Test Person' } }],
      messages: [{ from: from.replace('+', ''), id: `wamid.${Math.random().toString(36).slice(2)}`,
        timestamp: '1700000000', type: 'text', text: { body: text } }],
    } }] }],
  });
}

describe('redaction', () => {
  test('a phone number keeps its country code and two digits, nothing more', () => {
    assert.equal(redactPhone('+264811234567'), '+264…67');
    assert.doesNotMatch(redactPhone('+264811234567'), /81123456/);
    assert.equal(redactPhone(null), '(none)');
    assert.equal(redactPhone(''), '(none)');
  });

  test('two different customers are still distinguishable, and neither is reachable', () => {
    const a = redactPhone('+264811234567');
    const b = redactPhone('+264817654321');
    assert.notEqual(a, b, 'a diagnostic must be able to follow one conversation');
    for (const redacted of [a, b]) {
      assert.ok(redacted.replace(/\D/g, '').length <= 6, 'but not enough digits to dial');
    }
  });

  test('a secret is described by length and never by value', () => {
    const described = describeSecret(TOKEN);
    assert.match(described, /^set\(\d+ chars\)$/);
    assert.ok(!described.includes(TOKEN.slice(0, 8)), 'not even a prefix');
    assert.equal(describeSecret(''), 'empty');
    assert.equal(describeSecret(undefined), 'unset');
    // The case that is otherwise invisible: a pasted token with a newline.
    assert.match(describeSecret('abc\ndef'), /CONTAINS WHITESPACE/);
  });

  test('a Meta error is decoded to its code, not dumped whole', () => {
    const decoded = describeMetaError(JSON.stringify({ error: {
      message: 'Invalid OAuth access token', type: 'OAuthException', code: 190, error_subcode: 467,
    } }));
    assert.equal(decoded['metaCode'], 190);
    assert.equal(decoded['metaSubcode'], 467);
    assert.match(String(decoded['metaMessage']), /Invalid OAuth/);
  });

  test('the log writer never emits a multi-line record', () => {
    log('test.event', { note: 'line one\nline two' });
    assert.equal(events().length, 1, 'one event is one line, or log search breaks');
  });
});

describe('the webhook path is now traceable end to end', () => {
  test('a delivered message leaves a line at every stage', async () => {
    await start('meta');
    const payload = messagePayload(CUSTOMER, 'Hello, I want to pawn my TV');
    const response = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(payload, APP_SECRET) },
      body: payload,
    });
    assert.equal(response.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 300));

    for (const stage of ['webhook.received', 'webhook.signature', 'webhook.parsed', 'webhook.responded', 'webhook.routing']) {
      assert.equal(find(stage).length, 1, `missing event=${stage}`);
    }
    assert.match(find('webhook.received')[0]!, /hasSignature=true/);
    assert.match(find('webhook.signature')[0]!, /ok=true/);
    assert.match(find('webhook.parsed')[0]!, /events=1/);
    assert.match(find('webhook.routing')[0]!, /to=customer/);
  });

  test('the owner is logged as the owner, not as a customer', async () => {
    await start('meta');
    const payload = messagePayload(OWNER, 'BOOK');
    await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(payload, APP_SECRET) },
      body: payload,
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.match(find('webhook.routing')[0]!, /to=owner/);
    assert.match(find('webhook.routing')[0]!, new RegExp(`from=${redactPhone(OWNER).replace('+', '\\+').replace('…', '…')}`));
  });

  test('a wrong app secret says so, and says nothing about either digest', async () => {
    await start('meta');
    const payload = messagePayload(CUSTOMER, 'Hello');
    const response = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(payload, 'a-different-apps-secret') },
      body: payload,
    });

    assert.equal(response.status, 401);
    const line = find('webhook.signature')[0]!;
    assert.match(line, /ok=false/);
    assert.match(line, /status=401/);
    // Quoted by the writer, because the value contains a space and an event
    // must stay on one line.
    assert.match(line, /appSecret="set\(\d+ chars\)"/, 'the length is the diagnostic');
    assert.ok(!line.includes(APP_SECRET), 'and the secret itself is not in it');
    assert.ok(!line.includes(signPayload(payload, APP_SECRET).slice(7, 20)), 'nor any part of the expected digest');
  });

  test('a missing signature header is distinguished from a wrong one', async () => {
    await start('meta');
    const payload = messagePayload(CUSTOMER, 'Hello');
    await fetch(`${base}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload });
    assert.match(find('webhook.signature')[0]!, /no x-hub-signature-256 header/);
  });

  // The cause that is invisible without this, and the reason the field names
  // are logged: a hook subscribed to statuses but not to messages.
  test('a delivery receipt is reported as zero events with the field named', async () => {
    await start('meta');
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: '1', changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '264811119999', phone_number_id: '123456789012345' },
        statuses: [{ id: 'wamid.x', status: 'delivered', timestamp: '1700000000', recipient_id: '264811234567' }],
      } }] }],
    });
    const response = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(payload, APP_SECRET) },
      body: payload,
    });

    assert.equal(response.status, 200, 'a receipt is not an error');
    const line = find('webhook.parsed')[0]!;
    assert.match(line, /events=0/);
    assert.match(line, /statuses/, 'naming the field is what separates this from a broken parser');
  });

  test('the wrong-provider 404 is no longer silent', async () => {
    await start('twilio');
    const response = await fetch(`${base}/webhook`, { method: 'POST', body: '{}' });

    assert.equal(response.status, 404);
    const line = find('webhook.wrong_provider')[0]!;
    assert.ok(line, 'this was a silent 404 and is the first thing to suspect');
    assert.match(line, /provider=twilio/);
    assert.match(line, /MESSAGING_PROVIDER/);
  });

  test('the handshake is logged whether it passes or fails', async () => {
    await start('meta');
    await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=c`);
    await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=c`);

    const [pass, fail] = find('webhook.handshake');
    assert.match(pass!, /ok=true/);
    assert.match(fail!, /ok=false/);
    assert.ok(!fail!.includes(VERIFY), 'the configured verify token is not printed');
  });

  test('malformed JSON is reported with a status, not swallowed', async () => {
    await start('meta');
    const body = 'this is not json';
    const response = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(body, APP_SECRET) },
      body,
    });
    assert.equal(response.status, 400);
    assert.match(find('webhook.parse_failed')[0]!, /status=400/);
  });
});

describe('nothing sensitive reaches a log line', () => {
  test('a customer message is counted, never quoted', async () => {
    await start('meta');
    const secret = 'My ID number is 95012345678 and my PIN is 4471';
    const payload = messagePayload(CUSTOMER, secret);
    await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(payload, APP_SECRET) },
      body: payload,
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    const all = events().join('\n');
    assert.ok(!all.includes(secret), 'the message body must not be logged');
    assert.ok(!all.includes('95012345678'), 'nor an ID number inside it');
    assert.ok(!all.includes('4471'), 'nor a PIN');
    assert.ok(!all.includes('Test Person'), 'nor the profile name');
    assert.match(find('webhook.routing')[0]!, /textLength=\d+/, 'the length is enough to diagnose with');
  });

  test('no credential of any kind appears anywhere in the log', async () => {
    await start('meta');
    const payload = messagePayload(CUSTOMER, 'Hello');
    await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(payload, APP_SECRET) },
      body: payload,
    });
    await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=c`);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const all = events().join('\n');
    for (const [name, secret] of [['token', TOKEN], ['appSecret', APP_SECRET], ['verifyToken', VERIFY]] as const) {
      assert.ok(!all.includes(secret), `${name} must never be logged`);
      assert.ok(!all.includes(secret.slice(0, 12)), `not even a prefix of ${name}`);
    }
  });

  test('no complete phone number appears anywhere in the log', async () => {
    await start('meta');
    for (const from of [CUSTOMER, OWNER]) {
      const payload = messagePayload(from, 'BOOK');
      await fetch(`${base}/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': signPayload(payload, APP_SECRET) },
        body: payload,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 300));

    const all = events().join('\n');
    for (const phone of [CUSTOMER, OWNER]) {
      assert.ok(!all.includes(phone), `${phone} must not be logged in full`);
      assert.ok(!all.includes(phone.replace('+', '')), 'nor without its plus');
      assert.ok(!all.includes(phone.slice(-7)), 'nor its last seven digits');
    }
  });
});

describe('field reporting', () => {
  test('it names the fields a payload carried, and no content', () => {
    const described = describeWebhookFields({ entry: [{ changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: '1' },
      contacts: [{ profile: { name: 'Maria' } }], messages: [{ text: { body: 'secret' } }],
    } }] }] });
    assert.match(described, /messages\[/);
    assert.match(described, /contacts/);
    assert.ok(!described.includes('Maria'));
    assert.ok(!described.includes('secret'));
  });

  test('it survives anything', () => {
    for (const input of [null, undefined, {}, { entry: null }, { entry: [{}] }, 'string', 42]) {
      assert.doesNotThrow(() => describeWebhookFields(input));
    }
    assert.equal(describeWebhookFields({}), '(no entry/changes)');
  });
});
