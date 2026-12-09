/**
 * The diagnostics page and the storage stamp.
 *
 * Both exist because of a real failure: the site stopped remembering an
 * estimate, the agent went quiet, and from the outside neither said why.
 * These assert the two things that must stay true of the answer — that it
 * tells the truth about whether data survives a restart, and that it never
 * leaks a secret or a customer while doing so.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { checkStorage } from '../src/storage-health.ts';
import { diagnosticsKey, diagnosticsRequest, runChecks, diagnosticsPage } from '../src/web/diagnostics.ts';

const rules = loadRules();
const directory = mkdtempSync(join(tmpdir(), 'eppic-diag-'));

const TOKEN = 'T'.repeat(40);
const SECRET = 'S'.repeat(32);

const config = {
  port: 0,
  whatsapp: { token: TOKEN, phoneNumberId: '123456', appSecret: SECRET, verifyToken: 'V'.repeat(24) },
  ownerPhone: '+264811110000',
  ownerName: 'Owner',
  publicBaseUrl: 'https://example.test',
  dbPath: join(directory, 'eppic.db'),
  mediaDirectory: directory,
  mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  anthropicApiKey: null,
  openaiApiKey: 'sk-test-' + 'x'.repeat(24),
  valuatorProvider: null,
};

describe('the storage stamp', () => {
  test('a brand new empty database is reported as a first boot, not a fault', () => {
    const db = new DatabaseSync(':memory:');
    const health = checkStorage(db, '/var/lib/eppic/eppic.db');
    assert.equal(health.brandNew, true);
    assert.equal(health.boots, 1);
    assert.equal(health.verdict, 'first-boot');
    assert.match(health.explanation, /not persistent/);
    db.close();
  });

  test('the boot counter is what proves a disk is persistent', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'eppic-boots-')), 'eppic.db');
    for (const expected of [1, 2, 3]) {
      const db = new DatabaseSync(path);
      const health = checkStorage(db, path);
      assert.equal(health.boots, expected, `boot ${expected} was counted as ${health.boots}`);
      db.close();
    }
    // The fourth open sees the three before it: that is the whole signal.
    const db = new DatabaseSync(path);
    const health = checkStorage(db, path);
    assert.equal(health.brandNew, false);
    assert.equal(health.verdict, 'persistent');
    assert.match(health.explanation, /survived 3 earlier restarts/);
    db.close();
  });

  test('an ephemeral disk looks exactly like a first boot, every time', () => {
    // What production was doing: a new file on each start. The stamp cannot
    // see the past, so each boot reports 1 — and a service that has been
    // deployed a dozen times still saying 1 is the tell.
    for (let restart = 0; restart < 3; restart += 1) {
      const db = new DatabaseSync(join(mkdtempSync(join(tmpdir(), 'eppic-wipe-')), 'eppic.db'));
      assert.equal(checkStorage(db, 'x').boots, 1, 'a wiped disk can never count past one');
      db.close();
    }
  });

  test('records without a stamp are not called a wipe', () => {
    // The first deploy that carries this code meets a database full of real
    // records and no stamp. Reporting that as data loss would be a false
    // alarm on the one day it is guaranteed to happen.
    const store = new Store(':memory:', { mediaDirectory: directory, mediaKey: config.mediaKey });
    store.recordPrecheck({ categorySlug: 'phones', variant: null, description: 'iPhone', answers: [], status: 'ready' });
    const health = checkStorage(store.db, 'x');
    assert.equal(health.brandNew, true);
    assert.equal(health.verdict, 'persistent');
    assert.match(health.explanation, /survived at least one restart/);
    store.close();
  });
});

  test('looking at the diagnostics page does not count as a restart', () => {
    // The boot counter is the whole signal. If loading the page advanced it,
    // checking whether the disk is persistent would make it look persistent.
    const path = join(mkdtempSync(join(tmpdir(), 'eppic-noadvance-')), 'eppic.db');
    const db = new DatabaseSync(path);
    checkStorage(db, path);
    for (let look = 0; look < 5; look += 1) {
      assert.equal(checkStorage(db, path, { count: false }).boots, 1, 'reading must not advance the counter');
    }
    assert.equal(checkStorage(db, path).boots, 2, 'a real boot still counts');
    db.close();
  });

describe('the diagnostics route', () => {
  test('does not exist unless a key is configured', () => {
    assert.equal(diagnosticsKey({}), null);
    assert.equal(diagnosticsRequest('/diagnostics/anything', {}), false);
  });

  test('refuses a key that is too short to be worth having', () => {
    assert.equal(diagnosticsKey({ EPPIC_DIAGNOSTICS_KEY: 'short' }), null);
  });

  test('matches only the exact key', () => {
    const env = { EPPIC_DIAGNOSTICS_KEY: 'k'.repeat(32) };
    assert.equal(diagnosticsRequest(`/diagnostics/${'k'.repeat(32)}`, env), true);
    assert.equal(diagnosticsRequest(`/diagnostics/${'k'.repeat(31)}x`, env), false);
    assert.equal(diagnosticsRequest(`/diagnostics/${'k'.repeat(31)}`, env), false);
    assert.equal(diagnosticsRequest('/diagnostics/', env), false);
    assert.equal(diagnosticsRequest('/diagnostics', env), false);
  });
});

describe('what the diagnostics page may show', () => {
  const store = new Store(':memory:', { mediaDirectory: directory, mediaKey: config.mediaKey });

  // Meta is never really called in a test. These answers stand in for a
  // healthy app so the page can be rendered and inspected.
  const metaOk: typeof globalThis.fetch = (async (url: string | URL) => {
    const href = String(url);
    if (href.includes('debug_token')) {
      return new Response(JSON.stringify({ data: { is_valid: true, expires_at: 0 } }), { status: 200 });
    }
    if (href.includes('subscribed_apps')) {
      return new Response(JSON.stringify({ data: [{ whatsapp_business_api_data: { name: 'Eppic Pawn Shop' } }] }), { status: 200 });
    }
    if (href.includes('whatsapp_business_account')) {
      return new Response(JSON.stringify({ whatsapp_business_account: { id: '998877' } }), { status: 200 });
    }
    return new Response(JSON.stringify({ display_phone_number: '+264 81 000 0000', verified_name: 'Eppic', quality_rating: 'GREEN' }), { status: 200 });
  }) as typeof globalThis.fetch;

  test('an unsubscribed app is named as the reason nothing arrives', async () => {
    const unsubscribed: typeof globalThis.fetch = (async (url: string | URL) => {
      const href = String(url);
      if (href.includes('debug_token')) return new Response(JSON.stringify({ data: { is_valid: true, expires_at: 0 } }), { status: 200 });
      if (href.includes('subscribed_apps')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      if (href.includes('whatsapp_business_account')) return new Response(JSON.stringify({ whatsapp_business_account: { id: '998877' } }), { status: 200 });
      return new Response(JSON.stringify({ display_phone_number: 'x', verified_name: 'y' }), { status: 200 });
    }) as typeof globalThis.fetch;

    const check = (await runChecks(config, store, rules, unsubscribed)).find((c) => c.name === 'Webhook subscription')!;
    assert.equal(check.state, 'bad');
    assert.match(check.detail, /delivering nothing/);
    assert.match(check.fix!, /messages/);
  });

  test('a healthy subscription is reported as such', async () => {
    const check = (await runChecks(config, store, rules, metaOk)).find((c) => c.name === 'Webhook subscription')!;
    assert.equal(check.state, 'ok');
    assert.match(check.detail, /Eppic Pawn Shop/);
  });

  test('never prints a token, an app secret or a verify token', async () => {
    const checks = await runChecks(config, store, rules, metaOk);
    const html = diagnosticsPage(checks, new Date());
    for (const [what, secret] of [['token', TOKEN], ['app secret', SECRET], ['verify token', 'V'.repeat(24)], ['model key', config.openaiApiKey!]] as const) {
      assert.ok(!html.includes(secret), `the ${what} appears on the page`);
    }
    // It does say whether each is set, which is the useful half.
    assert.match(html, /app secret/i);
  });

  test('an expired token is reported as the reason the agent went quiet', async () => {
    const expired: typeof globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Error validating access token: Session has expired', code: 190 } }), { status: 401 })
    ) as typeof globalThis.fetch;

    const checks = await runChecks(config, store, rules, expired);
    const token = checks.find((c) => c.name === 'WhatsApp access token')!;
    assert.equal(token.state, 'bad');
    assert.match(token.detail, /Session has expired/);
    assert.match(token.fix!, /System User token/);
    assert.match(token.fix!, /24 hours/);
  });

  test('a token about to expire is flagged before it goes quiet', async () => {
    const soon: typeof globalThis.fetch = (async (url: string | URL) =>
      String(url).includes('debug_token')
        ? new Response(JSON.stringify({ data: { is_valid: true, expires_at: Math.floor((Date.now() + 2 * 86_400_000) / 1000) } }), { status: 200 })
        : new Response(JSON.stringify({ display_phone_number: 'x', verified_name: 'y' }), { status: 200 })
    ) as typeof globalThis.fetch;

    const token = (await runChecks(config, store, rules, soon)).find((c) => c.name === 'WhatsApp access token')!;
    assert.equal(token.state, 'bad', 'two days left should not read as healthy');
    assert.match(token.detail, /expires/);
  });

  test('missing email configuration is named, with what it costs', async () => {
    const checks = await runChecks(config, store, rules, metaOk);
    const email = checks.find((c) => c.name === 'Application email')!;
    // Not a fault: without it the customer is handed to WhatsApp, which is
    // how the shop worked before the website existed.
    assert.equal(email.state, 'unknown');
    assert.match(email.detail, /handed to WhatsApp/);
    assert.match(email.fix!, /RESEND_API_KEY/);
  });

  test('the page says how many things are wrong, in the heading', async () => {
    // With everything healthy the heading says so; with faults it counts
    // them. Both are correct — what must never happen is a page that says
    // nothing either way.
    const healthy = diagnosticsPage(await runChecks(config, store, rules, metaOk), new Date());
    assert.match(healthy, /<h1>(Everything checks out|\d+ things? need attention)<\/h1>/);
    assert.match(healthy, /noindex/, 'diagnostics must not be indexed');

    const broken: typeof globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Session has expired' } }), { status: 401 })) as typeof globalThis.fetch;
    assert.match(
      diagnosticsPage(await runChecks(config, store, rules, broken), new Date()),
      /<h1>\d+ things? need attention<\/h1>/,
      'a dead token must be counted on the heading',
    );
  });
});

describe('the diagnostics key needs no setup', () => {
  test('is derived from a secret the deployment already has', () => {
    const key = diagnosticsKey({ WHATSAPP_APP_SECRET: 'a'.repeat(32) });
    assert.ok(key, 'a deployment with an app secret should have a diagnostics URL');
    assert.match(key!, /^[a-f0-9]{32}$/);
  });

  test('the same deployment always gets the same URL', () => {
    const env = { WHATSAPP_APP_SECRET: 'a'.repeat(32) };
    assert.equal(diagnosticsKey(env), diagnosticsKey(env));
  });

  test('a different deployment gets a different one', () => {
    assert.notEqual(
      diagnosticsKey({ WHATSAPP_APP_SECRET: 'a'.repeat(32) }),
      diagnosticsKey({ WHATSAPP_APP_SECRET: 'b'.repeat(32) }),
    );
  });

  test('the URL cannot be turned back into the secret', () => {
    const secret = 'a'.repeat(32);
    const key = diagnosticsKey({ WHATSAPP_APP_SECRET: secret })!;
    assert.ok(!key.includes(secret));
    assert.ok(!secret.includes(key));
  });

  test('an explicit key still wins', () => {
    const chosen = 'z'.repeat(40);
    assert.equal(diagnosticsKey({ EPPIC_DIAGNOSTICS_KEY: chosen, WHATSAPP_APP_SECRET: 'a'.repeat(32) }), chosen);
  });

  test('a deployment with no secrets at all has no diagnostics page', () => {
    assert.equal(diagnosticsKey({}), null);
  });

  test('the derived key opens the route and nothing else does', () => {
    const env = { WHATSAPP_APP_SECRET: 'a'.repeat(32) };
    const key = diagnosticsKey(env)!;
    assert.equal(diagnosticsRequest(`/diagnostics/${key}`, env), true);
    assert.equal(diagnosticsRequest(`/diagnostics/${'0'.repeat(32)}`, env), false);
  });
});
