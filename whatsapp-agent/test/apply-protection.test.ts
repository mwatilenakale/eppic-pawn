/**
 * POST /apply guard-rails: same-origin, and the same hourly limit per visitor
 * as POST /value.
 *
 * GET /apply has redirected to /value since process review T2, but the POST
 * still ran a valuation — possibly a paid one — for any anonymous caller, with
 * no origin check and no limit. An open tab from the old page can still post,
 * and so can anyone else. These tests pin both refusals: before either, no
 * valuation may run and no precheck row may be written.
 *
 * The words on the refusal pages are new; they are pinned here only so they
 * cannot drift, and listed for Lukas to check in the handoff.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { buildServer } from '../src/server.ts';
import { PUBLIC_LIMITS } from '../src/valuator/standards.ts';

let store: Store;
let base: string;
let built: ReturnType<typeof buildServer>;
let valuationCalls = 0;

const APP_SECRET = 'apply-protection-secret-aaaaaaaa';

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eppic-apply-'));
  store = new Store(':memory:', { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  // A valuator that only counts: whether a valuation ran is the assertion, and
  // returning no estimates keeps every admitted post on the unpriced path.
  const valuator = {
    async estimate() {
      valuationCalls += 1;
      return [];
    },
  };
  built = buildServer({
    port: 0,
    whatsapp: { token: 't', phoneNumberId: 'p', appSecret: APP_SECRET, verifyToken: 'v' },
    ownerPhone: '+264811110000',
    ownerName: 'Lukas',
    publicBaseUrl: 'http://127.0.0.1',
    dbPath: ':memory:',
    mediaDirectory: dir,
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
    anthropicApiKey: null,
    openaiApiKey: null,
    valuatorProvider: null,
  } as never, { transport: new MemoryTransport(), store, valuator: valuator as never });
  await new Promise<void>((resolve) => built.server.listen(0, '127.0.0.1', resolve));
  const { port } = built.server.address() as { port: number };
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  built.server.close();
  store.close();
});

const prechecks = () => (store.db.prepare('SELECT COUNT(*) AS n FROM prechecks').get() as { n: number }).n;

/** One anonymous /apply post, as an open old tab would send it; `forwardedFor` is the visitor. */
const apply = async (headers: Record<string, string> = {}) => {
  const response = await fetch(`${base}/apply`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: base, ...headers },
    body: new URLSearchParams({ category: 'tvs', description: 'Samsung 55 inch Smart TV' }),
  });
  return { status: response.status, html: await response.text() };
};

describe('POST /apply protection', () => {
  test('a cross-origin post is refused before any valuation or precheck', async () => {
    const beforeCalls = valuationCalls;
    const beforeRows = prechecks();

    const { status, html } = await apply({ origin: 'https://evil.example' });

    assert.equal(status, 403);
    assert.match(html, /Please use the form on our website/);
    assert.match(html, /href="\/value"/, 'sent to the Value Checker');
    assert.equal(valuationCalls, beforeCalls, 'no valuation ran');
    assert.equal(prechecks(), beforeRows, 'no precheck was written');
  });

  test('a same-origin post still runs and is recorded', async () => {
    const beforeCalls = valuationCalls;
    const beforeRows = prechecks();

    const { status } = await apply();

    assert.equal(status, 200);
    assert.equal(valuationCalls, beforeCalls + 1, 'the valuation ran');
    assert.equal(prechecks(), beforeRows + 1, 'and the precheck was written');
  });

  test('over the hourly limit, no valuation runs and no precheck is written', async () => {
    // A fresh visitor (their own forwarded address, their own hash) so the
    // count starts empty however many checks the tests above spent.
    const visitor = { 'x-forwarded-for': '198.51.100.23' };

    for (let i = 0; i < PUBLIC_LIMITS.checksPerHour; i++) {
      const { status } = await apply(visitor);
      assert.equal(status, 200, `check ${i + 1} inside the limit`);
    }
    const callsAtLimit = valuationCalls;
    const rowsAtLimit = prechecks();

    const { status, html } = await apply(visitor);

    assert.equal(status, 429, 'the next check is over the limit');
    assert.match(html, /href="\/value"/, 'sent to the Value Checker');
    assert.equal(valuationCalls, callsAtLimit, 'no valuation ran over the limit');
    assert.equal(prechecks(), rowsAtLimit, 'no precheck was written over the limit');
  });

  test('the limit is per visitor: another visitor is unaffected', async () => {
    const beforeCalls = valuationCalls;

    const { status } = await apply({ 'x-forwarded-for': '198.51.100.24' });

    assert.equal(status, 200);
    assert.equal(valuationCalls, beforeCalls + 1, 'their valuation ran');
  });
});
