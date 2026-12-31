/**
 * The three pages Meta requires before it will publish the app.
 *
 * Meta rejected the app for an invalid Privacy Policy URL, so the first thing
 * these assert is the thing that was actually wrong: the URLs answer, with no
 * credential, for a reviewer who has none.
 *
 * The rest assert that the pages do not claim things the system cannot do.
 * A privacy policy describing a system the shop does not run is worse than
 * none — it is a published promise nobody is keeping — so the claims are
 * checked against the code that implements them.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { buildServer } from '../src/server.ts';
import { CONTACT_EMAIL } from '../src/web/legal.ts';

const rules = loadRules();
const PAGES = ['/privacy', '/terms', '/data-deletion'] as const;

let store: Store;
let built: ReturnType<typeof buildServer>;
let base: string;

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eppic-legal-'));
  store = new Store(':memory:', { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  built = buildServer({
    port: 0, messagingProvider: 'meta',
    whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
    ownerPhone: '+264811110000', ownerName: 'Lukas',
    publicBaseUrl: 'https://eppic-pawn.onrender.com',
    dbPath: ':memory:', mediaDirectory: dir, mediaKey: Buffer.alloc(32),
    anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
  }, { store, transport: new MemoryTransport(), valuator: null });
  await new Promise<void>((resolve) => built.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => built.server.close(() => resolve()));
  store.close();
});

const get = async (path: string, headers: Record<string, string> = {}) => {
  const response = await fetch(`${base}${path}`, { headers, redirect: 'manual' });
  return { status: response.status, type: response.headers.get('content-type') ?? '', html: await response.text() };
};

describe('Meta can reach them', () => {
  test('all three return 200 with no credential at all', async () => {
    for (const path of PAGES) {
      const { status, type } = await get(path);
      assert.equal(status, 200, `${path} must return 200 — this is what Meta rejected`);
      assert.match(type, /text\/html/, `${path} must be a web page`);
    }
  });

  test('each contact block gives the street address from the playbook header', async () => {
    for (const path of PAGES) {
      assert.match((await get(path)).html, /11 Delius Street, Windhoek West, Windhoek, Namibia<br>/, path);
    }
  });

  test('they are not behind a token, a cookie or a session', async () => {
    // The staff dashboard needs a token and 404s without one. These must not.
    for (const path of PAGES) {
      assert.equal((await get(path)).status, 200);
    }
    assert.equal((await get('/staff/not-a-real-token')).status, 404, 'while authenticated routes stay shut');
  });

  test('nothing redirects — a reviewer following a 301 may just record a failure', async () => {
    for (const path of PAGES) {
      const { status } = await get(path);
      assert.ok(status < 300 || status >= 400, `${path} answered ${status}`);
    }
  });

  test('they answer on whichever hostname the reviewer uses', async () => {
    for (const host of ['eppic-pawn.onrender.com', 'www.eppicpawnshop.com', 'eppicpawnshop.com']) {
      for (const path of PAGES) {
        assert.equal((await get(path, { host })).status, 200, `${host}${path}`);
      }
    }
  });

  test('each page is linked from the others and from the site footer', async () => {
    for (const path of [...PAGES, '/']) {
      const { html } = await get(path);
      for (const target of PAGES) {
        assert.ok(html.includes(`href="${target}"`), `${path} should link to ${target}`);
      }
    }
  });
});

describe('they display properly', () => {
  test('mobile viewport, dark colour scheme and a readable width', async () => {
    for (const path of PAGES) {
      const { html } = await get(path);
      assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
      assert.match(html, /name="color-scheme" content="dark"/);
      assert.match(html, /--accent-gold/, 'the shop\'s own branding, not a bare page');
      assert.match(html, /<h1>/);
    }
  });

  test('they load nothing from anywhere else', async () => {
    // A policy page that pulls in a third-party font is a policy page that
    // leaks the reader's address to a third party.
    for (const path of PAGES) {
      const { html } = await get(path);
      assert.doesNotMatch(html, /<script/i, `${path} should have no scripts`);
      assert.doesNotMatch(html, /https?:\/\/(?!www\.whatsapp\.com|wa\.me\/)/i, `${path} should load no external assets`);
    }
  });

  test('the business and the contact email are on every page', async () => {
    for (const path of PAGES) {
      const { html } = await get(path);
      assert.ok(html.includes(CONTACT_EMAIL), `${path} must carry the contact email`);
      assert.match(html, /Mwatile Eppic Investment CC/);
      assert.match(html, /Eppic Pawn Shop/);
      assert.match(html, /Windhoek/);
    }
  });

  test('no customer data appears on a public page', async () => {
    for (const path of PAGES) {
      const { html } = await get(path);
      assert.doesNotMatch(html, /\+264 ?8\d{2} ?\d{3} ?\d{4}/, 'no personal numbers');
      assert.doesNotMatch(html, /\bLukas\b/, 'the owner is "the owner" in public, as everywhere else');
    }
  });
});

describe('the privacy policy matches what the code actually does', () => {
  test('it states what the AI provider is and is not sent', async () => {
    const { html } = await get('/privacy');
    // Verified in brain/ (the conversation) and valuator/prompt.ts (the
    // estimate). Withheld in code: phone numbers and long numbers, document
    // photographs, PDFs, signatures, loan records.
    assert.match(html, /is not sent/i);
    for (const term of ['phone number', 'identity number', 'ID photograph', 'signature', 'loan or payment records']) {
      assert.ok(new RegExp(term.replace(/ /g, '\\s+'), 'i').test(html), `the policy should name ${term} among what is withheld`);
    }
    // And it says plainly that messages, item photos and voice notes are sent.
    for (const term of ['WhatsApp conversation', 'photographs of the item', 'voice notes']) {
      assert.ok(new RegExp(term.replace(/ /g, '\\s+'), 'i').test(html), `the policy should say ${term} is sent`);
    }
  });

  test('it says ID photographs are encrypted, which store/media.ts does', async () => {
    const { html } = await get('/privacy');
    assert.match(html, /AES-256-GCM/);
    assert.match(html, /encrypted/i);
  });

  test('it is honest that a business number is not end-to-end encrypted', async () => {
    const { html } = await get('/privacy');
    assert.match(html, /end-to-end/i);
  });

  test('it claims no tracking, and the pages carry none', async () => {
    const { html } = await get('/privacy');
    assert.match(html, /no advertising|no analytics|no tracking/i);
    assert.doesNotMatch(html, /google-analytics|gtag|facebook\.net|pixel/i, 'and it had better be true');
  });
});

describe('the terms say a valuation is never final', () => {
  test('an estimate is stated not to be an offer', async () => {
    const { html } = await get('/terms');
    assert.match(html, /estimate/i);
    assert.match(html, /not an offer/i);
    assert.match(html, /subject to human|reviews it|owner reviews/i);
  });

  test('they say the amount can change after physical inspection', async () => {
    // This is real: RELEASE <ref> <amount> re-prices at the second gate, and
    // the customer is told before the agreement reaches them.
    const { html } = await get('/terms');
    assert.match(html, /can change/i);
    assert.match(html, /decline/i, 'and that the customer may walk away');
  });

  test('they do not claim the AI decides anything', async () => {
    const { html } = await get('/terms');
    assert.match(html, /does not decide|a person does/i);
  });
});

describe('the deletion page promises only what the shop can do', () => {
  test('it gives both an email and a WhatsApp route', async () => {
    const { html } = await get('/data-deletion');
    assert.ok(html.includes(`mailto:${CONTACT_EMAIL}`));
    assert.match(html, /WhatsApp/);
  });

  test('it does not promise a self-service delete button, because there is none', async () => {
    // Checked: there is no DELETE FROM anywhere in src/, and the ledger has
    // triggers that abort deletion. Promising instant erasure would be a lie.
    const { html } = await get('/data-deletion');
    assert.match(html, /done by a person|not by a button|no automated deletion/i);
    assert.doesNotMatch(html, /immediately deleted|instantly erase|delete now/i);
  });

  test('it names what cannot be deleted and why', async () => {
    const { html } = await get('/data-deletion');
    assert.match(html, /cannot delete/i);
    assert.match(html, /accounting|tax|company law/i, 'the actual reason, not a vague one');
    assert.match(html, /active loan/i, 'including the case that protects the customer');
  });

  test('it is honest that Meta keeps its own copy', async () => {
    const { html } = await get('/data-deletion');
    assert.match(html, /Meta holds its own copy|cannot delete theirs/i);
  });
});

describe('nothing else was disturbed', () => {
  test('the webhook, health and landing routes still behave', async () => {
    assert.equal((await get('/health')).status, 200);
    assert.equal((await get('/')).status, 200);
    // The Meta handshake still refuses a wrong token rather than being
    // shadowed by a new route.
    assert.equal((await get('/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=c')).status, 403);
    assert.equal((await get('/webhook?hub.mode=subscribe&hub.verify_token=v&hub.challenge=c')).status, 200);
  });

  test('the legal paths are exact, not prefixes that swallow other routes', async () => {
    for (const path of ['/privacy/extra', '/terms-and-conditions', '/data-deletion/now']) {
      assert.equal((await get(path)).status, 404, `${path} should not be served`);
    }
  });
});
