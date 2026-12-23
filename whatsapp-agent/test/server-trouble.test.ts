/**
 * What a customer (or Meta, or a deploy) sees when things go wrong.
 *
 * Every case here was first probed against the running server before the fix
 * (probe script, same scenarios):
 *
 *  - unknown address / wrong method → plain-text "Not found", no page, no way
 *    back, no Allow header;
 *  - a body over the limit → the socket destroyed mid-request: the caller saw
 *    a dropped connection ("fetch failed"), never a 413, and the log held a
 *    raw stack;
 *  - a body that never finishes → no answer ever, and `shutdown()` waited on
 *    it forever — on Render every deploy sends SIGTERM, so one stalled phone
 *    would have held the old process open until the host killed it
 *    mid-request, with the database unclosed;
 *  - a page that throws → plain-text "Internal error" to the customer and a
 *    raw `console.error` (stack included) to the log;
 *  - a valuation that throws → same raw dump, with whatever the upstream put
 *    in its message.
 *
 * Broken form data and a bad signing token already answered well (a themed
 * 400 / 404 page) and are pinned here so the trouble work cannot regress them.
 *
 * The contract now: a browser always gets the site's own page with a way
 * back; a machine caller (webhook, health) keeps its short plain answer; the
 * log holds the reason — method, path (never query), status, byte counts —
 * and no personal detail.
 *
 * Words a customer reads on these pages are new and are listed for Lukas to
 * check in the handoff; this file pins them only so they cannot drift.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { buildServer, type BuiltServer } from '../src/server.ts';
import { signPayload } from '../src/whatsapp/webhook.ts';

const APP_SECRET = 'trouble-app-secret-aaaaaaaaaaaaaaaaaa';
const CUSTOMER = '+264811234567';

let store: Store;
let built: BuiltServer;
let base: string;
let dir: string;
let lines: string[];
let originalLog: typeof console.log;
let originalError: typeof console.error;

/** A valuator whose failure (or slowness) the test controls. */
const valuatorState = { mode: 'ok' as 'ok' | 'throw-pii' | 'slow', calls: 0 };
const valuator = {
  async estimate() {
    valuatorState.calls += 1;
    if (valuatorState.mode === 'throw-pii') {
      // The shape of an upstream error that echoes its input back.
      throw new Error('upstream rejected Maria Nangolo 0811234567 m@n.example ID 95012345678 PIN 4471');
    }
    if (valuatorState.mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 1200));
    return [];
  },
};

function capture(): void {
  lines = [];
  originalLog = console.log;
  originalError = console.error;
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  console.error = (...args: unknown[]) => {
    lines.push('CONSOLE-ERROR ' + args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}\n${a.stack ?? ''}` : String(a))).join(' '));
  };
}
function release(): void { console.log = originalLog; console.error = originalError; }

const logText = () => lines.join('\n');
const find = (event: string) => lines.filter((line) => line.includes(`event=${event}`));

async function startServer(dbPath = ':memory:', ownStore = false): Promise<BuiltServer> {
  dir = mkdtempSync(join(tmpdir(), 'eppic-trouble-'));
  store = new Store(dbPath, { mediaDirectory: dir, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
  const server = buildServer({
    port: 0, messagingProvider: 'meta',
    whatsapp: { token: 't', phoneNumberId: 'p', appSecret: APP_SECRET, verifyToken: 'v' },
    ownerPhone: '+264811110000', ownerName: 'Lukas',
    publicBaseUrl: 'http://127.0.0.1', dbPath, mediaDirectory: dir, mediaKey: Buffer.alloc(32),
    anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
  } as never, ownStore
    ? // No store override: buildServer opens (and therefore closes) its own.
      { transport: new MemoryTransport(), valuator: valuator as never }
    : { store, transport: new MemoryTransport(), valuator: valuator as never });
  await new Promise<void>((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.server.address() as { port: number }).port}`;
  return server;
}

/** A raw HTTP client, for the cases fetch cannot express (a body that stops). */
function rawRequest(port: number, request: string): Promise<{ socket: net.Socket; data: () => string; ended: Promise<void> }> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    let received = '';
    socket.on('data', (chunk) => { received += chunk.toString(); });
    socket.on('error', () => {});
    const ended = new Promise<void>((r) => { socket.on('close', r); socket.on('end', r); });
    socket.on('connect', () => { socket.write(request); resolve({ socket, data: () => received, ended }); });
  });
}

before(async () => { capture(); built = await startServer(); });
after(async () => {
  release();
  try { await built.shutdown(); } catch { /* already closed by a trouble test */ }
  try { store.close(); } catch { /* a deploy test may have closed it */ }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const postForm = (path: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body,
  });

/** The house look: theme, nav and a way back — never a bare browser error. */
function assertHousePage(html: string, label: string): void {
  assert.match(html, /<!doctype html>/i, `${label}: a real page`);
  assert.match(html, /--accent-gold/, `${label}: the site's own theme, not a bare page`);
  assert.match(html, /href="\/"/, `${label}: a way back to the start`);
  assert.doesNotMatch(html, /Internal error|Not found|at Object\.|node:internal/, `${label}: no raw error or stack`);
}

describe('an unknown address, and a wrong method', () => {
  test('an unknown address gets the site page, a 404, and a way back', async () => {
    const response = await fetch(`${base}/definitely-not-here`);
    assert.equal(response.status, 404);
    const html = await response.text();
    assertHousePage(html, 'unknown address');
    assert.match(html, /We can(?:'|&#39;)t find that page/);
    assert.match(html, /Eppic Pawn Shop/);
    assert.equal(find('server.trouble').some((l) => /status=404/.test(l) && /path=\/definitely-not-here/.test(l)), true, 'the log holds the reason');
  });

  test('the query string is never logged — it can carry a token', async () => {
    lines.length = 0;
    await fetch(`${base}/definitely-not-here?token=supersecrettokenvalue&phone=${CUSTOMER}`);
    const logged = logText();
    assert.ok(!logged.includes('supersecrettokenvalue'), 'no token value');
    assert.ok(!logged.includes(CUSTOMER) && !logged.includes(CUSTOMER.replace('+', '')), 'no phone number');
  });

  test('a private link is never logged: its path is the key to the page', async () => {
    for (const [method, path, kept] of [
      ['DELETE', '/c/signinglinksecret', '/c/…'],
      ['POST', `/staff/${'s'.repeat(43)}`, '/staff/…'],
      ['GET', '/nowhere/valuelinksecret', '/nowhere/…'],
    ] as const) {
      lines.length = 0;
      await fetch(`${base}${path}`, { method });
      assert.ok(find('server.trouble').some((l) => l.includes(kept)), `${method} ${kept} is logged`);
      assert.ok(!logText().includes(path.split('/')[2]!), `${kept}: the secret part is not`);
    }
  });

  test('a wrong method on a known page is a 405 that says what is allowed', async () => {
    for (const [method, path, allow] of [
      ['POST', '/', 'GET'],
      ['DELETE', '/', 'GET'],
      ['PUT', '/privacy', 'GET'],
      ['DELETE', '/shop', 'GET'],
      ['GET', '/continue', 'POST'],
    ] as const) {
      const response = await fetch(`${base}${path}`, { method });
      assert.equal(response.status, 405, `${method} ${path}`);
      assert.equal(response.headers.get('allow'), allow, `${method} ${path} names what is allowed`);
      assertHousePage(await response.text(), `${method} ${path}`);
    }
    assert.match(find('server.trouble').join('\n'), /status=405/);
  });

  test('a wrong method on the webhook is plain text for the machine caller, not a page', async () => {
    const response = await fetch(`${base}/webhook`, { method: 'DELETE' });
    assert.equal(response.status, 405);
    assert.match(response.headers.get('content-type') ?? '', /text\/plain/);
    assert.equal(response.headers.get('allow'), 'GET, POST');
    assert.equal(await response.text(), 'Method not allowed');
  });

  test('an unknown staff-shaped path stays indistinguishable, as before', async () => {
    // The dashboard's contract (website.test.ts): a guessed token must not
    // learn that it guessed a shape the site recognises.
    const response = await fetch(`${base}/staff/${'x'.repeat(43)}`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type') ?? '', /text\/plain/);
    assert.equal(await response.text(), 'Not found');
  });
});

describe('a body that is far too large', () => {
  /**
   * The oversized body is sent the way a browser sends it — headers, then the
   * body streamed — and written in pieces. A single 5.5 MB `fetch` body races
   * the server's refusal against the client's upload: when the server stops
   * reading first, the client's remaining write hits a closing socket
   * (EPIPE) and *fetch* reports its own failure before the 413 arrives. That
   * race is the client's, not the server's, and it is also exactly the shape
   * of abuse this limit exists for. So: write until refused, then read the
   * answer that refusal produced.
   */
  async function oversizedPost(path: string, headers: Record<string, string>, firstChunk: string): Promise<{ statusLine: string; body: string }> {
    const port = (built.server.address() as { port: number }).port;
    const socket = net.connect(port, '127.0.0.1');
    let received = '';
    socket.on('data', (d) => { received += d.toString(); });
    socket.on('error', () => {});
    await new Promise<void>((resolve) => socket.on('connect', resolve));
    const head = Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n');
    socket.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\n${head}\r\nContent-Length: 5500000\r\nConnection: close\r\n\r\n${firstChunk}`);
    // Keep offering the rest until the server refuses (its answer arrives)
    // or the socket closes under us.
    const filler = Buffer.alloc(65_536, 'a');
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (received.includes('HTTP/1.1') || socket.destroyed || socket.closed) { clearInterval(timer); resolve(); return; }
        try { socket.write(filler); } catch { clearInterval(timer); resolve(); }
      }, 10);
      socket.on('close', () => { clearInterval(timer); resolve(); });
    });
    await new Promise<void>((resolve) => {
      if (socket.closed) return resolve();
      const check = () => { if (received.includes('413') || socket.closed) resolve(); };
      socket.on('data', check);
      socket.on('close', check);
      socket.on('end', check);
      check();
      setTimeout(() => { socket.destroy(); resolve(); }, 5_000).unref();
    });
    socket.destroy();
    const split = received.indexOf('\r\n\r\n');
    return { statusLine: received.split('\r\n')[0] ?? '', body: split >= 0 ? received.slice(split + 4) : received };
  }

  test('over the limit is a 413 house page the caller actually receives — not a dropped socket', async () => {
    lines.length = 0;
    const { statusLine, body } = await oversizedPost('/apply',
      { 'Content-Type': 'application/x-www-form-urlencoded' }, 'description=');
    assert.match(statusLine, /^HTTP\/1\.1 413/, 'before the fix the socket was destroyed and no answer ever arrived');
    assertHousePage(body, 'oversized body');
    assert.ok(find('server.body_failed').some((l) => /status=413/.test(l) && /reason=too-large/.test(l)), 'logged with the reason');
    assert.doesNotMatch(logText(), /CONSOLE-ERROR/, 'no raw stack in the log');
  });

  test('the webhook route answers a too-large body in plain text, for Meta', async () => {
    const { statusLine, body } = await oversizedPost('/webhook',
      { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=x' }, '');
    assert.match(statusLine, /^HTTP\/1\.1 413/);
    assert.match(body, /Payload too large/);
  });

  test('a body just under the limit is still read normally', async () => {
    // Proves the cap is a cap, not a refusal of everything: a normal-sized
    // form with padding under 5 MB reaches the handler and is judged on its
    // contents (here: an unknown category → the usual friendly 400).
    const response = await postForm('/apply', `pad=${'a'.repeat(400_000)}&category=nope&description=x`);
    assert.equal(response.status, 400);
  });
});

describe('a body that never finishes', () => {
  test('a stalled body is answered 408 after the inactivity limit, and the socket closes', async () => {
    lines.length = 0;
    const port = (built.server.address() as { port: number }).port;
    const { socket, data, ended } = await rawRequest(port,
      'POST /apply HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 100000\r\nConnection: close\r\n\r\ncategory=phones&description=partial');
    const started = Date.now();
    await Promise.race([
      ended,
      new Promise((resolve) => setTimeout(() => { socket.destroy(); resolve(undefined); }, 20_000)),
    ]);
    const elapsed = Date.now() - started;
    assert.match(data(), /^HTTP\/1\.1 408/, `the caller gets an answer, not silence (waited ${elapsed}ms): ${data().slice(0, 120)}`);
    assert.ok(elapsed < 20_000, 'bounded by the inactivity limit, not by the caller giving up');
    assertHousePage(data().slice(data().indexOf('\r\n\r\n') + 4), 'stalled body');
    assert.ok(find('server.body_failed').some((l) => /status=408/.test(l) && /reason=too-slow/.test(l)), 'logged with the reason');
    socket.destroy();
  });
});

describe('a slow phone', () => {
  test('a slow but steady upload is accepted, however long it takes in all', async () => {
    const port = (built.server.address() as { port: number }).port;
    const body = 'category=nope&description=slowly';
    const { socket, data, ended } = await rawRequest(port,
      `POST /apply HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`);
    // Three silences of 4 s: longer together than the 10 s silence limit.
    for (const part of [body.slice(0, 10), body.slice(10, 20), body.slice(20)]) {
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      socket.write(part);
    }
    await ended;
    assert.match(data(), /^HTTP\/1\.1 400/, 'read to the end and judged on its contents');
  });
});

describe('the words on each page', () => {
  test('nothing is said that we cannot be sure of', async () => {
    const missing = await (await fetch(`${base}/definitely-not-here`)).text();
    assert.doesNotMatch(missing, /has been lost|start again|nothing was sent/i);
  });
});

describe('broken form data (already answered well — pinned)', () => {
  test('garbled percent-encoding and invalid UTF-8 get the themed 400, not an error', async () => {
    for (const body of ['category=%E0%A4%A&description=%zz%2', 'category=no-such&description=%FF%FE']) {
      const response = await postForm('/apply', body);
      assert.equal(response.status, 400, body.slice(0, 30));
      assert.match(await response.text(), /<!doctype html>/i);
    }
    // Invalid UTF-8 bytes proper (not %-travesties): a lossy decode to U+FFFD
    // reaches the same judged-on-its-contents 400.
    const response = await fetch(`${base}/apply`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: Buffer.from([0x63, 0x61, 0x74, 0x65, 0x67, 0x6f, 0x72, 0x79, 0x3d, 0xff, 0xfe]),
    });
    assert.equal(response.status, 400);
  });

  test('a signing link that matches nothing gets the themed contract page, not a stack', async () => {
    const response = await fetch(`${base}/c/nope123`);
    assert.equal(response.status, 404);
    const html = await response.text();
    assert.match(html, /Contract unavailable|No contract matches/);
    assert.doesNotMatch(html, /at Object\.|node:internal/, 'the reason is phrased for a customer');
  });
});

describe('a page that throws', () => {
  test('the shop page with its database closed is a house 500, and the log holds the reason without personal detail', async () => {
    lines.length = 0;
    store.close(); // the fault: every query now throws "database is not open"
    const response = await fetch(`${base}/shop`);
    assert.equal(response.status, 500);
    const html = await response.text();
    assertHousePage(html, 'throwing page');
    assert.match(html, /Something went wrong/);
    const logged = logText();
    assert.ok(find('server.request_failed').length >= 1, 'the failure is logged');
    assert.doesNotMatch(logged, /CONSOLE-ERROR|at Object\.|node:internal/, 'no raw stack');
    assert.ok(!logged.includes(CUSTOMER), 'no personal detail');
    // The server itself survives: a route that touches no DB still answers.
    assert.equal((await fetch(`${base}/definitely-not-here`)).status, 404);
  });

  test('a valuation that throws is logged by reason only — never the name, number or ID the upstream echoed', async () => {
    // Fresh server on a fresh store: the previous test closed the shared one.
    const mine = await startServer();
    try {
      lines.length = 0;
      valuatorState.mode = 'throw-pii';
      const response = await postForm('/apply', new URLSearchParams({ category: 'phones', description: 'Samsung Galaxy S25' }).toString());
      // A failed estimate is not a failed application: the customer still
      // gets their page, just without a figure (unchanged behaviour).
      assert.equal(response.status, 200);
      const logged = logText();
      assert.ok(find('server.valuation_failed').length === 1, 'logged once, by reason');
      // The upstream's *words* must not be carried. Its digits may appear only
      // inside an unrelated length (e.g. a byte count), never as the number
      // itself — so the check is on the word-shaped secrets and on the PIN's
      // distinctive context, plus: no line may contain the phone as typed.
      for (const secret of ['Maria Nangolo', '0811234567', 'm@n.example', '95012345678']) {
        assert.ok(!logged.includes(secret), `the log must not carry "${secret}"`);
      }
      assert.ok(!/4471/.test(find('server.valuation_failed')[0] ?? ''), 'nor the PIN the upstream echoed');
      assert.doesNotMatch(logged, /CONSOLE-ERROR|at Object\./, 'no raw dump');
      assert.match(find('server.valuation_failed')[0]!, /descriptionLength=18/, 'the size is logged, the words are not');
    } finally {
      valuatorState.mode = 'ok';
      await mine.shutdown();
    }
  });
});

describe('SIGTERM in the middle of a request (every deploy)', () => {
  test('work in progress finishes, then the database closes cleanly', async () => {
    // ownStore: the server opened this database itself, as `npm start` does,
    // so its shutdown is the one that must close it.
    const mine = await startServer(':memory:', true);
    try {
      valuatorState.mode = 'slow';
      const pending = postForm('/apply', new URLSearchParams({ category: 'phones', description: 'Samsung Galaxy S25' }).toString());
      await new Promise((resolve) => setTimeout(resolve, 150)); // mid-valuation
      const started = Date.now();
      await mine.shutdown(); // what the SIGTERM handler in server.ts awaits
      const response = await pending;
      assert.equal(response.status, 200, 'the in-flight request was allowed to finish');
      assert.ok(Date.now() - started >= 800, 'shutdown waited for the work, it did not cut it off');
      // The database this server opened is closed by shutdown: preparing a
      // statement on the closed handle refuses (ERR_INVALID_STATE) — the
      // clean-close proof. Before the fix, shutdown waited unboundedly, so a
      // stalled request meant the host killed the process with the DB open.
      assert.throws(() => mine.store.db.prepare('SELECT 1'), /closed|not open/i, 'database closed cleanly');
    } finally {
      valuatorState.mode = 'ok';
    }
  });

  test('a request that will never finish does not hold shutdown open forever', async () => {
    const mine = await startServer(':memory:', true);
    try {
      const port = (mine.server.address() as { port: number }).port;
      const { socket } = await rawRequest(port,
        'POST /apply HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 100000\r\nConnection: close\r\n\r\ncategory=phones&description=partial');
      await new Promise((resolve) => setTimeout(resolve, 200));
      lines.length = 0;
      const started = Date.now();
      // The stalled body is answered 408 by the inactivity limit and the
      // socket closed, so the drain completes on its own — bounded, and the
      // database closes behind it either way.
      await Promise.race([
        mine.shutdown(),
        new Promise((_resolve, reject) => setTimeout(() => reject(new Error('shutdown held open by a stalled body')), 25_000)),
      ]);
      assert.ok(Date.now() - started < 25_000, 'bounded');
      assert.throws(() => mine.store.db.prepare('SELECT 1'), /closed|not open/i, 'database still closes cleanly');
      socket.destroy();
    } finally {
      valuatorState.mode = 'ok';
    }
  });

  test('the shipped process honours SIGTERM: exits 0 mid-request and leaves a readable database file', async () => {
    // The in-process tests above cannot prove the signal wiring in the
    // `npm start` block, so this spawns the real entry point the way Render
    // runs it. A concrete free port is chosen first (PORT=0 would print "0").
    const { spawn } = await import('node:child_process');
    const { existsSync, readFileSync } = await import('node:fs');
    const probe = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as { port: number }).port;
        server.close(() => resolve(port));
      });
      server.on('error', reject);
    });
    const spawnDir = mkdtempSync(join(tmpdir(), 'eppic-sigterm-'));
    const dbFile = join(spawnDir, 'eppic.db');
    const env = {
      ...process.env,
      PORT: String(probe),
      EPPIC_DB_PATH: dbFile,
      EPPIC_MEDIA_DIR: join(spawnDir, 'media'),
      EPPIC_MEDIA_KEY: 'ab'.repeat(32),
      WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: 'p', WHATSAPP_APP_SECRET: 's', WHATSAPP_VERIFY_TOKEN: 'v',
      OWNER_PHONE: '+264811110000', OWNER_NAME: 'Lukas',
      PUBLIC_BASE_URL: 'http://127.0.0.1',
      OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '',
    };
    const child = spawn(process.execPath,
      ['--disable-warning=ExperimentalWarning', 'src/server.ts'],
      { cwd: join(import.meta.dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => child.on('close', (code, signal) => resolve({ code, signal })),
    );
    try {
      // Boot: the listening line (with the real port) or a hard failure.
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`server never listened:\n${out}`)), 30_000);
        const check = () => {
          if (out.includes(`listening on :${probe}`)) { clearTimeout(timer); resolve(); }
        };
        child.stdout.on('data', check);
        child.stderr.on('data', check);
        check();
      });
      assert.ok(existsSync(dbFile), 'the database file was created at boot');

      // A request in flight and never finishing — a stalled form post.
      const { socket } = await rawRequest(probe,
        'POST /apply HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 100000\r\nConnection: close\r\n\r\ncategory=phones&description=partial');
      await new Promise((resolve) => setTimeout(resolve, 300));

      const started = Date.now();
      child.kill('SIGTERM'); // what Render sends on every deploy
      const { code, signal } = await Promise.race([
        exited,
        new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(`SIGTERM ignored for 30s:\n${out}`)), 30_000)),
      ]);
      assert.equal(signal, null, 'the process exited itself, it was not killed');
      assert.equal(code, 0, `clean exit on SIGTERM:\n${out}`);
      assert.ok(Date.now() - started < 30_000, 'bounded, not held open by the stalled body');

      // The database closed cleanly: the file is a readable SQLite database
      // (header intact, and a fresh Store can open and read it — a process
      // killed mid-handle can leave a hot journal that still reads, so the
      // exit code above is the primary proof; this pins the file's shape).
      const header = readFileSync(dbFile).subarray(0, 16).toString('utf8');
      assert.equal(header, 'SQLite format 3\u0000');
      const reopened = new Store(dbFile, { mediaDirectory: join(spawnDir, 'media'), mediaKey: Buffer.alloc(32) });
      try {
        assert.ok(reopened.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().length > 0, 'tables survived the deploy');
      } finally { reopened.close(); }
      socket.destroy();
    } finally {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      rmSync(spawnDir, { recursive: true, force: true });
    }
  });
});
