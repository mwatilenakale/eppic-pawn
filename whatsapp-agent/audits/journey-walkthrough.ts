/**
 * Browser walkthrough of the whole customer journey, run by the Chief of
 * Staff outside the agency folder:
 *
 *   node --disable-warning=ExperimentalWarning audits/journey-walkthrough.ts [--out <folder>]
 *
 * The site is built in memory (Store(':memory:'), MemoryTransport, a fixed
 * mock evidence-backed valuator, a capturing mailer) exactly as in
 * audits/website-review.ts: no provider calls, no real WhatsApp, no real
 * email. Prices are seeded mock evidence (N$7,500-ish iPhone rows) behind
 * EvidenceValuator — the same fixture `test/valuation-engine.test.ts`
 * seeds — so the engine proposes a figure and the (uncleared) category
 * routes it to the owner, where a bare `APPROVE <reference>` verifies it.
 *
 * Chromium is driven over the DevTools protocol with no new dependency,
 * reusing the exported helpers of scripts/page-budget.ts (findChromium,
 * externalHosts). In the sandbox the browser comes from
 * `process.env.CHROME_PATH` with `--no-sandbox`; elsewhere the same
 * executable is found by findChromium without that flag. Every step runs
 * twice: phone 390x844 with touch, and desktop 1440x900, each against a
 * fresh in-memory site so the two runs never share state. A failed step
 * never stops the rest: failures are collected per step, a table of steps
 * with PASS/FAIL and a reason is printed at the end, report.json is
 * written to --out (default audits/journey-output), everything is closed,
 * and the process exits 1 if any step failed.
 *
 * Three later covers were added at the end of each viewport run:
 *
 * 1. The waiting page in opening hours (playbook section 12): a second
 *    uncleared phone check, submitted while the shop is open, is watched
 *    as the playbook's waits elapse — the WhatsApp phone form appears
 *    after the ask-phone minutes, the "estimate follows once reviewed"
 *    explanation after the explain minutes — and the owner approving
 *    while the customer waits puts the three figures on that same page.
 *    Both clocks are fixed before anything runs: the server's own
 *    clock — this process *is* the server, so the script installs a
 *    fixed `Date` before building the site, while `ValueReviews`
 *    (which stamps the review row) and the stage check both read that
 *    process clock; steps 10-11 *move* it, never sleep — and the
 *    browser's, with `Runtime.addBinding` plus a
 *    `Date` override evaluated on every new document, pinned to a
 *    weekday at 10:00 in Windhoek. Virtual time (`Emulation.
 *    setVirtualTimePolicy` 'pause'/'pauseIfNetworkFetchesPending' with a
 *    small budget, as first tried) freezes the load event and hangs
 *    every pinned navigation — that hang, at step 10, is the proof this
 *    script no longer uses it. The review row is created at the fixed
 *    instant, so advancing the clock by the playbook's minutes puts the
 *    page past each wait with no back-dating.
 * 2. Every document and photo kind the application asks for, uploaded
 *    for real through the page's own file input (`DOM.setFileInputFiles`)
 *    with small made-up PNG images, one kind at a time.
 * 3. "Send for review" pressed on the application page, then checked
 *    from both sides: the customer sees the sent state, and the owner's
 *    staff applications list and detail page show the submitted
 *    application with its uploads and nothing outstanding approved. The
 *    owner gets exactly one WhatsApp message about it.
 *
 * At every step a full-page screenshot is saved, and the step records:
 * console errors, failed requests, requests to another host, sideways
 * scrolling (document wider than the screen), tap targets under 24px,
 * images without alt text, and inputs without a label.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { once } from 'node:events';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { loadRules } from '../src/playbook/index.ts';
import { openNow } from '../src/visits/calendar.ts';
import { EvidenceValuator } from '../src/valuator/evidence-valuator.ts';
import { Evidence, type NewEvidence } from '../src/valuator/evidence.ts';
import { identify } from '../src/valuator/identity.ts';
import { getRules } from '../src/playbook/index.ts';
import { ValueReviews } from '../src/web/value-review.ts';
import { normalizePhone } from '../src/whatsapp/webhook.ts';
import { findChromium, externalHosts } from '../scripts/page-budget.ts';

const OWNER_PHONE = '+264811110000';
// The website shop number (docs/playbook.md) is different by design; the
// router refuses to start if the owner's number equals it.
const CUSTOMER_PHONE = '081 123 4567';
const CUSTOMER_NORMALIZED = normalizePhone(CUSTOMER_PHONE);
const CUSTOMER_NAME = 'Fictional Audit Customer';
const CUSTOMER_EMAIL = 'audit-customer@example.test';
const PHONE_CHECK = {
  model: 'iPhone 13 Pro',
  storage: '256GB',
  battery: '90',
  grade: 'B',
} as const;
// A category the appraiser cannot price the same way twice: consoles have
// no battery/box/charger fields, so a second distinct item is driven the
// same way through the phones form fields minus battery.
const DECLINED_CHECK = {
  model: 'Samsung Galaxy S23',
  storage: '256GB',
  battery: '88',
  grade: 'B',
} as const;
// The waiting-page check (steps 10-11): distinct from step 3's and step
// 8's, and seeded with the same mock evidence, because APPROVE of a
// review with no proposed figure verifies nothing and the page stays
// waiting — which is a fixture gap, not the website taking the
// customer's wait away.
const WAITING_CHECK = {
  model: 'Samsung Galaxy S24',
  storage: '256GB',
  battery: '91',
  grade: 'A',
} as const;
// Mock evidence prices (cents), as test/valuation-engine.test.ts seeds.
const MOCK_PRICES = [750_000, 780_000, 760_000, 740_000];

type ViewportName = 'phone' | 'desktop';
interface Viewport {
  name: ViewportName;
  width: number;
  height: number;
  touch: boolean;
}

const VIEWPORTS: Viewport[] = [
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'desktop', width: 1440, height: 900, touch: false },
];

interface StepResult {
  step: number;
  title: string;
  viewport: ViewportName;
  status: 'PASS' | 'FAIL';
  reason: string;
  screenshot: string | null;
  url: string | null;
  consoleErrors: string[];
  failedRequests: string[];
  externalHosts: string[];
  sidewaysScroll: boolean;
  smallTapTargets: { label: string; width: number; height: number }[];
  imagesWithoutAlt: string[];
  inputsWithoutLabel: string[];
}

interface Site {
  origin: string;
  store: Store;
  transport: MemoryTransport;
  built: ReturnType<typeof buildServer>;
  mediaDir: string;
  mailed: { to: string; url: string; requestId: string }[];
  /** The owner user the router ensured, for minting the staff link (step 13). */
  ownerUserId: string;
  /**
   * The server clock for this in-memory site: the process `Date` this
   * script installs before building the site (see `AuditDate` below).
   * `buildServer` wires `valueCheckerRequest` with no `now`, and
   * `ValueReviews` stamps the review row from the process clock, so
   * this one clock decides both the stamp and the stage. Steps 10-11
   * move it and the browser clock together, then restore the real one.
   */
  setClock: (instantMs: number) => void;
  close: () => Promise<void>;
}

/** A tiny valid PNG (1x1) — evidenceFormat checks the IHDR header, not content. */
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63c0f000000100010000000000000000',
  'hex',
);

/**
 * A weekday at 10:00 in Windhoek as a UTC instant (Windhoek is UTC+2, no
 * daylight saving), for fixing both clocks on the waiting-page steps.
 * The next Monday that is not a listed holiday. Never a fixed date: the
 * sign-in lasts seven days, so once such a date is a week past, the browser
 * drops the cookie and steps 12 and 13 fail. The browser clock
 * only stamps what the page's own scripts see; the server decides
 * opening hours and the review waits — from the review row's
 * `created_at` against its own `now`, both read from this process's
 * clock (see `AuditDate` below). Moving that one clock moves the shop
 * into opening hours and the wait forward together.
 */
const AUDIT_WINDHOEK_10AM_UTC = (() => {
  const day = new Date();
  day.setUTCHours(8, 0, 0, 0);
  do day.setUTCDate(day.getUTCDate() + 1); while (day.getUTCDay() !== 1 || !openNow(loadRules().playbook.shop, day));
  return day.getTime();
})();

/**
 * The in-process server clock. `buildServer` passes no `now` to the
 * value checker, and `ValueReviews` reads its own clock default
 * (`() => new Date()`), so the only clock this script can fix for the
 * server is the process `Date` itself: a subclass held to the fixed
 * instant by an offset from real time, installed before the site is
 * built and restored when it closes. Moving the clock is changing the
 * offset; nothing sleeps. `RealDate` stays reachable for the real
 * instant (restoring the clock, stamping the report), because
 * `Date.now()` under the offset is the fixed clock.
 *
 * The offset is anchored at the real instant the clock is set, so the
 * first read after setting is exactly the fixed instant; after that
 * the fixed clock advances with real time, a few milliseconds past
 * 10:00 by the time the review row is stamped. Two things depend on
 * that: the stage is measured in whole minutes (0, then 3, then 6),
 * where a few milliseconds never cross a boundary, and this script's
 * own timeouts (`Date.now() + 15_000` in the navigation waits) still
 * fire — a frozen clock would hang step 2. The exact-instant check is
 * therefore a window: the stamp must fall within a second of 10:00.
 */
const RealDate = Date;
/** Real instant at which the fixed clock was set. */
let clockAnchoredAtRealMs = 0;
/** The fixed instant the clock reads at `clockAnchoredAtRealMs`. */
let clockAnchoredAtFixedMs: number | null = null;
function realNowMs(): number {
  return RealDate.now();
}
function fixedNowMs(): number {
  if (clockAnchoredAtFixedMs === null) return RealDate.now();
  return clockAnchoredAtFixedMs + Math.max(0, RealDate.now() - clockAnchoredAtRealMs);
}
class AuditDate extends RealDate {
  constructor(value?: number | string | Date) {
    super(value === undefined ? fixedNowMs() : (value as number));
  }
  static override now(): number {
    return fixedNowMs();
  }
}
function installAuditClock(): void {
  clockAnchoredAtRealMs = RealDate.now();
  (globalThis as unknown as { Date: DateConstructor }).Date = AuditDate as unknown as DateConstructor;
}
function restoreAuditClock(): void {
  clockAnchoredAtFixedMs = null;
  (globalThis as unknown as { Date: DateConstructor }).Date = RealDate;
}
/** Pin the process clock so it reads `instantMs` now, then advances. */
function setAuditClock(instantMs: number): void {
  clockAnchoredAtRealMs = RealDate.now();
  clockAnchoredAtFixedMs = instantMs;
}

function seedEvidence(store: Store): void {
  const seenOn = new Date().toISOString().slice(0, 10);
  const rows: NewEvidence[] = [];
  for (const model of [PHONE_CHECK.model, DECLINED_CHECK.model, WAITING_CHECK.model]) {
    const key = identify('phones', `${model} ${PHONE_CHECK.storage}`).key;
    MOCK_PRICES.forEach((priceCents, i) => {
      rows.push({
        itemKey: key,
        categorySlug: 'phones',
        title: `${model} ${PHONE_CHECK.storage}`,
        priceCents,
        currency: 'NAD',
        kind: 'asking',
        country: 'NA',
        tier: 2,
        sourceName: `mock seller ${i + 1} ${model}`,
        url: null,
        seenOn,
        capturedBy: 'journey-walkthrough fixture',
        condition: 'used, good',
      });
    });
  }
  new Evidence(store).add(rows);
}

async function buildSite(): Promise<Site> {
  const mediaDir = mkdtempSync(join(tmpdir(), 'eppic-journey-'));
  const mediaKey = Buffer.from(generateMediaKey(), 'hex');
  // This process is the server, so its clock is ours to fix: the audit
  // Date offset above, installed before the site is built. The waiting-
  // page steps move the offset by the playbook's minutes instead of
  // sleeping, and the fixed instant is the same weekday 10:00 the
  // browser is pinned to, so the shop is open whatever time the
  // walkthrough itself runs at. The Store keeps its default clock —
  // `ValueReviews` reads the process Date, not the Store's — and
  // `seedEvidence` stamps its `seenOn` from the offset date, which is
  // fine: evidence seeded "today" differs from the real today only by
  // the offset, and nothing reads a stage from it.
  installAuditClock();
  setAuditClock(AUDIT_WINDHOEK_10AM_UTC);
  const store = new Store(':memory:', { mediaDirectory: mediaDir, mediaKey });
  seedEvidence(store);
  const transport = new MemoryTransport();
  const mailed: Site['mailed'] = [];
  const rules = getRules();
  // Mock valuator: the real engine over seeded mock evidence. No AI call,
  // no network. `budget: null` because buildServer only uses its own
  // valuator when none is passed.
  const valuator = new EvidenceValuator(store, rules, null);
  const built = buildServer(
    {
      port: 0,
      whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
      ownerPhone: OWNER_PHONE,
      ownerName: 'Lukas',
      publicBaseUrl: 'http://127.0.0.1',
      dbPath: ':memory:',
      mediaDirectory: mediaDir,
      mediaKey,
      anthropicApiKey: null,
      openaiApiKey: null,
      valuatorProvider: null,
    },
    {
      store,
      transport,
      valuator,
      verificationMailer: async (message) => {
        mailed.push(message);
      },
    },
  );
  built.server.listen(0, '127.0.0.1');
  await once(built.server, 'listening');
  const port = (built.server.address() as { port: number }).port;
  // The router ensured this user when it was built.
  const ownerUserId = built.router ? (store.owner()?.id ?? '') : '';
  return {
    origin: `http://127.0.0.1:${port}`,
    store,
    transport,
    built,
    mediaDir,
    mailed,
    ownerUserId,
    setClock: (instantMs: number) => {
      setAuditClock(instantMs);
    },
    close: async () => {
      try {
        await built.shutdown();
      } catch {
        // shutdown closes the server; the store is ours to close too.
      }
      try {
        store.close();
      } catch {
        // already closed by shutdown when the store was not passed in — it was.
      }
      rmSync(mediaDir, { recursive: true, force: true });
      restoreAuditClock();
    },
  };
}

// --- Chromium over the DevTools protocol (no new dependency) ---------------
// Mirrors scripts/page-budget.ts: spawn headless Chromium with a debugging
// port, speak CDP over Node's WebSocket, drive a target with a flattened
// session. Page-budget's Cdp/launch are not exported, so the minimal client
// needed for form filling is spelled out here; findChromium and
// externalHosts are reused from that module.

interface CdpEvent {
  method: string;
  params: any;
  sessionId?: string;
}

class Cdp {
  private next = 1;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private listeners = new Set<(event: CdpEvent) => void>();
  private socket: WebSocket;
  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener('message', (message) => {
      const data = JSON.parse(String(message.data));
      if (typeof data.id === 'number') {
        const waiter = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.error) waiter?.reject(new Error(`${data.error.message} (${data.error.code})`));
        else waiter?.resolve(data.result);
      } else {
        for (const listener of this.listeners) listener(data);
      }
    });
  }
  static async connect(url: string): Promise<Cdp> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolvePromise, reject) => {
      socket.addEventListener('open', () => resolvePromise(), { once: true });
      socket.addEventListener('error', () => reject(new Error('could not reach Chromium')), { once: true });
    });
    return new Cdp(socket);
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = this.next++;
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolvePromise, reject) =>
      this.waiting.set(id, { resolve: resolvePromise, reject }),
    );
  }
  on(listener: (event: CdpEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  close() {
    this.socket.close();
  }
}

interface Browser {
  cdp: Cdp;
  stop: () => void;
}

async function launchChromium(executable: string): Promise<Browser> {
  const { spawn } = await import('node:child_process');
  const profile = mkdtempSync(join(tmpdir(), 'eppic-journey-chrome-'));
  const args = [
    '--headless',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    'about:blank',
  ];
  // The sandbox: the browser is named by CHROME_PATH and needs --no-sandbox
  // to start at all. Without the variable, a locally installed Chromium
  // starts without it.
  if (process.env['CHROME_PATH']) args.splice(2, 0, '--no-sandbox');
  const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const stop = () => {
    child.kill();
    // Chromium may still be writing as it closes.
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  const url = await new Promise<string>((resolvePromise, reject) => {
    let seen = '';
    child.on('error', (error) => reject(error));
    const timer = setTimeout(() => reject(new Error('Chromium did not start within 15 s')), 15_000);
    child.stderr!.on('data', (chunk: Buffer) => {
      seen += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
      if (match) {
        clearTimeout(timer);
        resolvePromise(match[1]!);
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited (${code})`));
    });
  }).catch((error) => {
    stop();
    throw error;
  });
  return { cdp: await Cdp.connect(url), stop };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// --- one page session -------------------------------------------------------

interface AuditSnapshot {
  sidewaysScroll: boolean;
  smallTapTargets: { label: string; width: number; height: number }[];
  imagesWithoutAlt: string[];
  inputsWithoutLabel: string[];
}

class PageSession {
  readonly sessionId: string;
  readonly targetId: string;
  readonly consoleErrors: string[] = [];
  readonly failedRequests: string[] = [];
  readonly requestUrls: string[] = [];
  private readonly cdp: Cdp;
  private unsubscribe: () => void;
  private clockScriptId: string | null = null;
  currentUrl = 'about:blank';
  loadCount = 0;

  constructor(cdp: Cdp, targetId: string, sessionId: string) {
    this.cdp = cdp;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.unsubscribe = cdp.on((event) => {
      if (event.sessionId !== sessionId) return;
      if (event.method === 'Runtime.consoleAPICalled') {
        const type: string = event.params?.type ?? '';
        if (type === 'error') {
          const text = (event.params.args ?? [])
            .map((a: any) => a?.value ?? a?.description ?? '')
            .join(' ')
            .trim();
          this.consoleErrors.push(text || 'console.error');
        }
      }
      if (event.method === 'Runtime.exceptionThrown') {
        const detail = event.params?.exceptionDetails?.exception?.description ?? event.params?.exceptionDetails?.text ?? 'uncaught exception';
        this.consoleErrors.push(String(detail).split('\n')[0]!.slice(0, 300));
      }
      if (event.method === 'Network.requestWillBeSent') {
        this.requestUrls.push(event.params.request.url);
      }
      if (event.method === 'Network.loadingFailed') {
        const url = this.requestUrls.at(-1) ?? '(unknown)';
        this.failedRequests.push(`${event.params.errorText ?? 'request failed'} ${event.params.type ?? ''} ${url}`.trim());
      }
      if (event.method === 'Page.loadEventFired') {
        this.loadCount += 1;
      }
      if (event.method === 'Page.frameNavigated' && !event.params.frame.parentId) {
        this.currentUrl = event.params.frame.url;
      }
    });
  }

  private s(method: string, params: object = {}): Promise<any> {
    return this.cdp.send(method, params, this.sessionId);
  }

  async enable(viewport: Viewport): Promise<void> {
    await this.s('Page.enable');
    await this.s('Runtime.enable');
    await this.s('Network.enable');
    await this.s('Network.setCacheDisabled', { cacheDisabled: true });
    await this.s('Log.enable').catch(() => {});
    await this.s('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.touch,
    });
    if (viewport.touch) {
      await this.s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }).catch(() => {});
    }
    await this.s('Emulation.setUserAgentOverride', {
      userAgent: viewport.touch
        ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
        : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
    }).catch(() => {});
  }

  async navigate(url: string): Promise<void> {
    const before = this.loadCount;
    await this.s('Page.navigate', { url });
    await this.waitForLoad(before, 30_000);
    await sleep(150);
  }

  async reload(): Promise<void> {
    const before = this.loadCount;
    await this.s('Page.reload', { ignoreCache: true });
    await this.waitForLoad(before, 30_000);
    await sleep(150);
  }

  private async waitForLoad(before: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.loadCount <= before && Date.now() < deadline) await sleep(50);
    if (this.loadCount <= before) throw new Error('page did not load within 30 s');
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.s('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      const text = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'evaluation failed';
      throw new Error(String(text).split('\n')[0]!.slice(0, 300));
    }
    return result.result.value as T;
  }

  async bodyText(): Promise<string> {
    try {
      return await this.evaluate<string>('document.body ? document.body.innerText : ""');
    } catch {
      return '';
    }
  }

  async fill(selector: string, value: string): Promise<void> {
    await this.evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('no element ${selector}'); el.focus(); })()`,
    );
    // Select the existing value, then type via Input.insertText so real
    // input events fire.
    await this.s('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 4, code: 'KeyA', key: 'a' });
    await this.s('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 4, code: 'KeyA', key: 'a' });
    await this.s('Input.insertText', { text: value });
    await this.evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } })()`,
    );
  }

  async select(selector: string, value: string): Promise<void> {
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('no element ${selector}');
      el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  }

  async checkRadio(selector: string): Promise<void> {
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('no element ${selector}');
      el.checked = true;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('click', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  }

  async checkCheckbox(selector: string): Promise<void> {
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('no element ${selector}');
      el.checked = true;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('click', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  }

  /**
   * Pin this page's clock to a fixed instant, for the waiting-page
   * steps: a weekday at 10:00 in Windhoek. Virtual time
   * (`Emulation.setVirtualTimePolicy`, as first tried — 'pause', then
   * 'pauseIfNetworkFetchesPending' with a small budget) froze the load
   * event and hung every pinned navigation at step 10, so the clock is
   * pinned instead with a `Date` override evaluated on every new
   * document: the page's own scripts see the fixed instant, timers run
   * on the real clock, and navigations complete. The stage is moved by
   * advancing the fixed instant (`pinClockToMondayTen` again, with the
   * moved instant) and reloading, never by sleeping. Page-scoped, so it
   * is set on the target that needs it.
   */
  async pinClockToMondayTen(instantMs: number = AUDIT_WINDHOEK_10AM_UTC): Promise<void> {
    if (this.clockScriptId) {
      await this.s('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.clockScriptId }).catch(() => {});
      this.clockScriptId = null;
    }
    await this.s('Runtime.addBinding', { name: '__eppicAuditClock' }).catch(() => {});
    const added = await this.s('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const FIXED_MS = ${Math.trunc(instantMs)};
        const RealDate = Date;
        class AuditDate extends RealDate {
          constructor(...args) {
            super(...(args.length ? args : [FIXED_MS]));
          }
          static now() { return FIXED_MS; }
        }
        Object.defineProperty(window, 'Date', { value: AuditDate, configurable: true, writable: true });
      })()`,
    });
    this.clockScriptId = typeof added?.identifier === 'string' ? added.identifier : null;
    // Stamp the already-open document too, so a reload is not needed
    // just to pin: evaluating the same override now.
    await this.evaluate(`(() => {
      const FIXED_MS = ${Math.trunc(instantMs)};
      const RealDate = Date;
      class AuditDate extends RealDate {
        constructor(...args) { super(...(args.length ? args : [FIXED_MS])); }
        static now() { return FIXED_MS; }
      }
      Object.defineProperty(window, 'Date', { value: AuditDate, configurable: true, writable: true });
      return true;
    })()`).catch(() => false);
  }

  /** Move the pinned browser clock by evaluating a fresh fixed instant. */
  async moveClockTo(instantMs: number): Promise<void> {
    await this.pinClockToMondayTen(instantMs);
  }

  /**
   * Hand the page back to the real clock after a pinned step: remove the
   * new-document script so later documents get the platform Date again,
   * and reload the current one under it.
   */
  async unpinClock(): Promise<void> {
    if (this.clockScriptId) {
      await this.s('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.clockScriptId }).catch(() => {});
      this.clockScriptId = null;
    }
    await this.s('Runtime.removeBinding', { name: '__eppicAuditClock' }).catch(() => {});
  }

  /**
   * Put a real file into a file input, the way a file picker would, and
   * submit that input's form: `DOM.setFileInputFiles` needs the node's
   * backend id, and setting the files fires no submit on its own.
   * `filePath` must be a path the browser process can read.
   */
  async uploadFile(inputSelector: string, filePath: string): Promise<void> {
    const { root } = await this.s('DOM.getDocument');
    const { nodeIds } = await this.s('DOM.querySelectorAll', { nodeId: root.nodeId, selector: inputSelector });
    if (!nodeIds?.length) throw new Error(`no file input ${inputSelector}`);
    for (const nodeId of nodeIds) {
      await this.s('DOM.setFileInputFiles', { files: [filePath], nodeId });
    }
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(inputSelector)});
      el?.form?.requestSubmit ? el.form.requestSubmit() : el.scrollIntoView({ block: 'center' });
    })()`);
  }

  /** Click by selector, waiting for a navigation when the click causes one. */
  async click(selector: string, expectNavigation = true): Promise<void> {
    const before = this.loadCount;
    const beforeUrl = this.currentUrl;
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('no element ${selector}');
      el.scrollIntoView({ block: 'center' });
      el.click();
    })()`);
    if (expectNavigation) {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        if (this.loadCount > before || this.currentUrl !== beforeUrl) break;
        await sleep(50);
      }
      await sleep(150);
    }
  }

  async clickButtonByText(text: string): Promise<void> {
    const escaped = text.replace(/'/g, '');
    await this.evaluate(`(() => {
      const needle = ${JSON.stringify(escaped)}.toLowerCase();
      const buttons = [...document.querySelectorAll('button')];
      const match = buttons.find((b) => (b.textContent ?? '').trim().toLowerCase().includes(needle));
      if (!match) throw new Error('no button containing ' + needle);
      match.scrollIntoView({ block: 'center' });
    })()`);
    const before = this.loadCount;
    const beforeUrl = this.currentUrl;
    await this.evaluate(`(() => {
      const needle = ${JSON.stringify(escaped)}.toLowerCase();
      const match = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim().toLowerCase().includes(needle));
      match?.click();
    })()`);
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (this.loadCount > before || this.currentUrl !== beforeUrl) break;
      await sleep(50);
    }
    await sleep(150);
  }

  async screenshot(path: string): Promise<void> {
    // Resize the viewport tall enough for the whole page, capture, restore.
    const metrics = await this.evaluate<{ scrollHeight: number }>(
      '({ scrollHeight: document.documentElement.scrollHeight })',
    ).catch(() => ({ scrollHeight: 844 }));
    const height = Math.min(Math.max(metrics.scrollHeight, 844), 8000);
    const { width } = await this.evaluate<{ width: number }>('({ width: window.innerWidth })').catch(() => ({ width: 390 }));
    await this.s('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600, // a desktop scrollbar would cut the phone picture short
    });
    await sleep(100);
    const { data } = await this.s('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      fromSurface: true,
    });
    writeFileSync(path, Buffer.from(data, 'base64'));
  }

  async restoreViewport(viewport: Viewport): Promise<void> {
    await this.s('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.touch,
    }).catch(() => {});
  }

  async audit(): Promise<AuditSnapshot> {
    try {
      return await this.evaluate<AuditSnapshot>(`(() => {
        const docW = document.documentElement.scrollWidth;
        // Not innerWidth: on a phone it grows with the content that overflows.
        const viewW = document.documentElement.clientWidth;
        const small = [];
        const candidates = document.querySelectorAll('a, button, input, select, textarea, label, [role="button"]');
        for (const el of candidates) {
          if (!(el instanceof HTMLElement)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          // Skip hidden honeypot wrapper contents: off-screen left -10000px.
          let offscreen = false;
          for (let p = el; p; p = p.parentElement) {
            const ps = getComputedStyle(p);
            if (ps.position === 'absolute' && p.getBoundingClientRect().left < -1000) { offscreen = true; break; }
          }
          if (offscreen) continue;
          // Not targets of their own: a label above its field, a radio button whose
          // whole row is tappable (the row is measured), a link inside a sentence.
          if (el.tagName === 'LABEL' && el.htmlFor) continue;
          if ((el.type === 'radio' || el.type === 'checkbox') && el.closest('label')) continue;
          if (el.tagName === 'A' && el.closest('p, li') && el.closest('p, li').textContent.trim().length > el.textContent.trim().length + 10) continue;
          if (rect.width < 24 || rect.height < 24) {
            small.push({
              label: (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 60),
              width: Math.round(rect.width), height: Math.round(rect.height),
            });
          }
        }
        const imgs = [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).map((i) => i.getAttribute('src') || '(no src)');
        const labelFor = (el) => {
          if (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')) return true;
          if (el.closest('label')) return true;
          if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return true;
          return false;
        };
        const unlabeled = [];
        for (const el of document.querySelectorAll('input, select, textarea')) {
          if (el.type === 'hidden') continue;
          // The honeypot is aria-hidden off-screen; it is not a customer input.
          if (el.closest('[aria-hidden="true"]')) continue;
          if (!labelFor(el)) unlabeled.push(el.name || el.id || el.type || el.tagName);
        }
        return {
          sidewaysScroll: docW > viewW + 1,
          smallTapTargets: small,
          imagesWithoutAlt: imgs,
          inputsWithoutLabel: unlabeled,
        };
      })()`);
    } catch (error) {
      // Never report a page as clean when it could not be checked.
      throw new Error(`page checks did not run: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async close(): Promise<void> {
    this.unsubscribe();
    await this.cdp.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
  }
}

async function newPage(cdp: Cdp, viewport: Viewport): Promise<PageSession> {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new PageSession(cdp, targetId, sessionId);
  await page.enable(viewport);
  return page;
}

// --- owner replies through the real router ----------------------------------

let inboundCounter = 0;
async function ownerSays(site: Site, text: string): Promise<void> {
  await site.built.router.handle({
    from: OWNER_PHONE.slice(1),
    messageId: `journey-${++inboundCounter}`,
    type: 'text',
    text,
    timestamp: String(Math.floor(Date.now() / 1000)),
  } as Parameters<typeof site.built.router.handle>[0]);
}

function reviewForCheck(site: Site, checkId: string) {
  return site.store.db.prepare('SELECT * FROM value_reviews WHERE check_id = ?').get(checkId) as
    | { id: string; reference: string; status: string; phone: string | null; created_at: string }
    | undefined;
}

function checkIdFromUrl(url: string): string | null {
  const match = /\/value\/([a-z0-9]{12})/.exec(url);
  return match?.[1] ?? null;
}

// --- the journey ------------------------------------------------------------

interface JourneyContext {
  site: Site;
  page: PageSession;
  viewport: Viewport;
  outDir: string;
  checkId: string | null;
  reference: string | null;
  declinedCheckId: string | null;
  declinedReference: string | null;
  mailerLink: string | null;
  applicationUrl: string;
  /**
   * The verified application page (`/application/<id>`) reached in step
   * 7. Step 6 sets `applicationUrl` to the sign-up page the accept
   * lands on; steps 12-13 must open the verified page, not that one.
   */
  verifiedApplicationUrl: string;
  /** The waiting-page check (steps 10-11) and its owner reference. */
  waitingCheckId: string | null;
  waitingReference: string | null;
  /** The made-up upload files, written under outDir, removed at the end. */
  uploadFilesDir: string;
}

async function captureStep(
  ctx: JourneyContext,
  step: number,
  title: string,
  screenshotName: string,
): Promise<StepResult> {
  const shotPath = join(ctx.outDir, screenshotName);
  let screenshot: string | null = null;
  try {
    await ctx.page.screenshot(shotPath);
    screenshot = screenshotName;
  } catch {
    screenshot = null;
  } finally {
    await ctx.page.restoreViewport(ctx.viewport);
  }
  const audit = await ctx.page.audit();
  const requestSnapshot = [...ctx.page.requestUrls];
  return {
    step,
    title,
    viewport: ctx.viewport.name,
    status: 'PASS',
    reason: '',
    screenshot,
    url: ctx.page.currentUrl,
    // Everything since the last step, so errors during this step count.
    consoleErrors: ctx.page.consoleErrors.splice(0),
    failedRequests: ctx.page.failedRequests.splice(0),
    externalHosts: externalHosts(requestSnapshot, ctx.site.origin),
    sidewaysScroll: audit.sidewaysScroll,
    smallTapTargets: audit.smallTapTargets,
    imagesWithoutAlt: audit.imagesWithoutAlt,
    inputsWithoutLabel: audit.inputsWithoutLabel,
  };
}

function judgeStep(result: StepResult, problems: string[]): StepResult {
  // Recorded audit findings are part of the verdict for this step, but the
  // headline reason is what the step itself was checking. Console errors,
  // failed requests and requests to another host fail the step; sideways
  // scrolling, small targets, missing alt/labels are recorded and fail the
  // step too, because the Chief of Staff asked for them at every step.
  const all = [...problems];
  if (result.consoleErrors.length) all.push(`console errors: ${result.consoleErrors.join('; ').slice(0, 300)}`);
  if (result.failedRequests.length) all.push(`failed requests: ${result.failedRequests.join('; ').slice(0, 300)}`);
  if (result.externalHosts.length) all.push(`requests to another host: ${result.externalHosts.join(', ')}`);
  if (result.sidewaysScroll) all.push('sideways scrolling: document wider than the screen');
  if (result.smallTapTargets.length)
    all.push(`tap targets under 24px: ${result.smallTapTargets.map((t) => `${t.label} ${t.width}x${t.height}`).join('; ').slice(0, 300)}`);
  if (result.imagesWithoutAlt.length) all.push(`images without alt text: ${result.imagesWithoutAlt.join(', ')}`);
  if (result.inputsWithoutLabel.length) all.push(`inputs without a label: ${result.inputsWithoutLabel.join(', ')}`);
  if (all.length) {
    result.status = 'FAIL';
    result.reason = all.join(' | ');
  } else {
    result.reason = 'ok';
  }
  return result;
}

async function runStep(
  ctx: JourneyContext,
  step: number,
  title: string,
  screenshotName: string,
  body: (ctx: JourneyContext) => Promise<string[]>,
): Promise<StepResult> {
  const base: StepResult = {
    step,
    title,
    viewport: ctx.viewport.name,
    status: 'PASS',
    reason: '',
    screenshot: null,
    url: null,
    consoleErrors: [],
    failedRequests: [],
    externalHosts: [],
    sidewaysScroll: false,
    smallTapTargets: [],
    imagesWithoutAlt: [],
    inputsWithoutLabel: [],
  };
  try {
    const problems = await body(ctx);
    const captured = await captureStep(ctx, step, title, screenshotName);
    Object.assign(base, captured);
    // Problems collected by the step body take precedence in the reason.
    return judgeStep(base, problems);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      const captured = await captureStep(ctx, step, title, screenshotName);
      Object.assign(base, captured);
    } catch {
      // No screenshot either; the reason still records the failure.
    }
    base.status = 'FAIL';
    base.reason = message;
    // Still surface anything the page recorded before it broke.
    const extra: string[] = [];
    if (base.consoleErrors.length) extra.push(`console errors: ${base.consoleErrors.join('; ').slice(0, 200)}`);
    if (base.failedRequests.length) extra.push(`failed requests: ${base.failedRequests.join('; ').slice(0, 200)}`);
    if (base.externalHosts.length) extra.push(`requests to another host: ${base.externalHosts.join(', ')}`);
    base.reason = extra.length ? `${message} | ${extra.join(' | ')}` : message;
    return base;
  }
}

function expectProblems(text: string, conditions: { label: string; ok: boolean }[]): string[] {
  void text;
  return conditions.filter((c) => !c.ok).map((c) => c.label);
}

async function fillPhonesForm(page: PageSession, item: typeof PHONE_CHECK | typeof DECLINED_CHECK): Promise<void> {
  await page.fill('#model', item.model);
  await page.select('#storage', item.storage);
  await page.fill('#battery', item.battery);
  await page.checkRadio('input[name="box"][value="yes"]');
  await page.checkRadio('input[name="charger"][value="yes"]');
  await page.checkRadio(`input[name="grade"][value="${item.grade}"]`);
}

async function runViewport(viewport: Viewport, outDir: string, browser: Browser): Promise<StepResult[]> {
  const site = await buildSite();
  const page = await newPage(browser.cdp, viewport);
  const ctx: JourneyContext = {
    site,
    page,
    viewport,
    outDir,
    checkId: null,
    reference: null,
    declinedCheckId: null,
    declinedReference: null,
    mailerLink: null,
    applicationUrl: '',
    verifiedApplicationUrl: '',
    waitingCheckId: null,
    waitingReference: null,
    uploadFilesDir: mkdtempSync(join(tmpdir(), `eppic-journey-${viewport.name}-uploads-`)),
  };
  const results: StepResult[] = [];
  const shot = (n: number, slug: string) => `${String(n).padStart(2, '0')}-${viewport.name}-${slug}.png`;

  try {
    // 1. Home page.
    results.push(
      await runStep(ctx, 1, 'Home page', shot(1, 'home'), async () => {
        await page.navigate(`${site.origin}/`);
        const text = await page.bodyText();
        return expectProblems(text, [
          { label: 'home page does not mention the value check', ok: /value/i.test(text) },
          { label: 'home page has no link to /value', ok: /\/value/.test(await page.evaluate<string>('document.documentElement.innerHTML')) },
        ]);
      }),
    );

    // 2. Value check form submitted empty: clear errors, no dead end.
    results.push(
      await runStep(ctx, 2, 'Value check form submitted empty', shot(2, 'empty-form'), async () => {
        await page.navigate(`${site.origin}/value?category=phones`);
        // Browser-native required validation may stop the submit before it
        // leaves the page (model/storage/grade/box/charger are required).
        // Either way the customer must see a clear error: a native
        // validation message, or the server's problem banner.
        await page.click('form button[type="submit"]');
        await sleep(300);
        const validation = await page.evaluate<string>(`(() => {
          const form = document.querySelector('form');
          const invalid = form ? [...form.querySelectorAll(':invalid')].map((e) => e.name || e.id) : [];
          const banner = document.querySelector('[role="alert"]')?.textContent?.trim() ?? '';
          return JSON.stringify({ invalid, banner, url: location.href });
        })()`).catch(() => '{}');
        let parsed: { invalid?: string[]; banner?: string; url?: string } = {};
        try {
          parsed = JSON.parse(validation) as typeof parsed;
        } catch {
          parsed = {};
        }
        const problems: string[] = [];
        const hasBanner = Boolean(parsed.banner && parsed.banner.length > 2);
        const hasInvalid = (parsed.invalid ?? []).length > 0;
        if (!hasBanner && !hasInvalid) problems.push('empty submit produced no visible error (no alert banner and no invalid fields)');
        if (!/\/value/.test(page.currentUrl)) problems.push(`empty submit left the value page: ${page.currentUrl}`);
        return problems;
      }),
    );

    // 3. Submit a phone in an uncleared category: waits for the owner, no figure.
    results.push(
      await runStep(ctx, 3, 'Phone value check waits for owner (no figure)', shot(3, 'waiting'), async () => {
        await page.navigate(`${site.origin}/value?category=phones`);
        await fillPhonesForm(page, PHONE_CHECK);
        await page.click('form button[type="submit"]');
        await sleep(500);
        // The page may still be telling us it is checking prices / waiting;
        // either way there must be no N$ figure and no estimate labels.
        const text = await page.bodyText();
        const problems: string[] = [];
        const checkId = checkIdFromUrl(page.currentUrl);
        if (!checkId) problems.push(`no value-check id in URL after submit: ${page.currentUrl}`);
        else ctx.checkId = checkId;
        if (/N\$\d/.test(text)) problems.push('a N$ figure is shown before the owner has replied');
        if (/Estimated current market value|Estimated pawn loan|Estimated purchase offer/.test(text))
          problems.push('estimate labels are shown before the owner has replied');
        if (!/checking|review|figure|team/i.test(text)) problems.push('waiting page does not say the team is checking the figure');
        // Give the fire-and-forget owner notification a moment to land.
        await sleep(300);
        return problems;
      }),
    );

    // 4. Leave a phone number on the page. The site clock is fixed at
    //    weekday 10:00 (see buildSite), so the shop is open and the
    //    playbook's ask-phone wait applies: move both clocks to just
    //    past it, then the page's own form — the customer's real path.
    results.push(
      await runStep(ctx, 4, 'Leave a phone number on the waiting page', shot(4, 'phone-given'), async () => {
        if (!ctx.checkId) return ['skipped: step 3 produced no check id'];
        const reviewUrl = `${site.origin}/value/${ctx.checkId}`;
        const problems: string[] = [];
        await page.unpinClock().catch(() => {});
        const askAfter = getRules().playbook.website.reviewWait.askPhoneAfterMinutes;
        const reviewForWait = reviewForCheck(site, ctx.checkId);
        const createdMs = reviewForWait ? Date.parse(reviewForWait.created_at) : NaN;
        if (Number.isFinite(createdMs)) {
          const at = createdMs + askAfter * 60_000;
          site.setClock(at);
          await page.pinClockToMondayTen(at);
        }
        await page.navigate(reviewUrl);
        await sleep(200);
        const hasPhoneForm = await page
          .evaluate<boolean>(`Boolean(document.querySelector('input[name="phone"]'))`)
          .catch(() => false);
        if (!hasPhoneForm) {
          // Even past the ask-phone wait the page offered no form: record
          // the number directly through the same endpoint the form posts
          // to, so the journey can continue, and fail the step on it.
          problems.push(`waiting page offers no phone-number form even past the playbook's ${askAfter}-minute ask-phone wait`);
          const review = ctx.checkId ? reviewForCheck(site, ctx.checkId) : undefined;
          if (review) {
            await fetch(`${site.origin}/value/${ctx.checkId}/phone`, {
              method: 'POST',
              headers: { 'content-type': 'application/x-www-form-urlencoded', origin: site.origin },
              body: new URLSearchParams({ phone: CUSTOMER_PHONE }),
              redirect: 'manual',
            }).catch(() => {});
          } else {
            problems.push('no value review row to leave the number on');
          }
        } else {
          await page.fill('input[name="phone"]', CUSTOMER_PHONE);
          await page.click('form[action*="/phone"] button[type="submit"]');
          await sleep(300);
        }
        await page.unpinClock().catch(() => {});
        const review = ctx.checkId ? reviewForCheck(site, ctx.checkId) : undefined;
        if (!review) problems.push('no value review found for this check');
        else {
          ctx.reference = review.reference;
          if (review.phone !== CUSTOMER_NORMALIZED)
            problems.push(`phone stored as ${review.phone ?? '(null)'} (expected ${CUSTOMER_NORMALIZED})`);
        }
        return problems;
      }),
    );

    // 5. Owner approves through AgentRouter/MemoryTransport; reload shows three figures.
    results.push(
      await runStep(ctx, 5, 'Owner approves (APPROVE <reference>); three figures appear', shot(5, 'approved'), async () => {
        const problems: string[] = [];
        if (!ctx.reference) {
          const review = ctx.checkId ? reviewForCheck(site, ctx.checkId) : undefined;
          if (review) ctx.reference = review.reference;
        }
        if (!ctx.reference) return ['no owner reference from step 3/4 to approve'];
        const reviews = new ValueReviews(site.store, getRules(), { publicBaseUrl: site.origin });
        const before = reviews.byReference(ctx.reference)?.status ?? null;
        await ownerSays(site, `APPROVE ${ctx.reference}`);
        const afterReview = reviews.byReference(ctx.reference);
        if (afterReview?.status !== 'verified')
          problems.push(`review status after APPROVE is ${afterReview?.status ?? '(missing)'} (was ${before ?? 'unknown'})`);
        const ownerMessages = site.transport.to(OWNER_PHONE).join('\n');
        if (!new RegExp(`Verified ${ctx.reference}`).test(ownerMessages))
          problems.push('owner did not get a confirmation of the verified figure');
        await page.reload();
        await sleep(300);
        const text = await page.bodyText();
        for (const label of ['Estimated current market value', 'Estimated pawn loan', 'Estimated purchase offer']) {
          // The page shows these labels in capitals.
          if (!text.toLowerCase().includes(label.toLowerCase())) problems.push(`approved page is missing "${label}"`);
        }
        if (!/N\$\d/.test(text)) problems.push('approved page shows no N$ figure');
        return problems;
      }),
    );

    // 6. Choose pawn; reach the application; value-check answers not asked again.
    results.push(
      await runStep(ctx, 6, 'Choose pawn and reach the application (answers not re-asked)', shot(6, 'application-locked'), async () => {
        const problems: string[] = [];
        await page.checkRadio('input[name="option"][value="pawn"]');
        await page.clickButtonByText('Accept preliminary offer');
        await sleep(400);
        const text = await page.bodyText();
        if (!/Your name|name/i.test(text)) problems.push('application does not ask for the customer name next');
        if (!page.currentUrl.includes('/continue') && !/Nearly there/.test(text))
          problems.push(`choosing pawn did not reach the sign-up/application page: ${page.currentUrl}`);
        ctx.applicationUrl = page.currentUrl;
        // The value check already asked about box/charger/battery/condition.
        // Those exact fields must not be asked again as separate application
        // questions; a page that merely restates them in the summary is fine.
        const html = await page.evaluate<string>('document.documentElement.innerHTML').catch(() => '');
        const reasked = ['name="box"', 'name="charger"', 'name="battery"', 'name="grade"'].filter((needle) => html.includes(needle));
        if (reasked.length) problems.push(`value-check answers re-asked on the application: ${reasked.join(', ')}`);
        return problems;
      }),
    );

    // 7. Fill the application as far as it goes without email verification,
    //    then complete verification with the captured mailer link.
    results.push(
      await runStep(ctx, 7, 'Fill application without verification, then verify via mailed link', shot(7, 'verified-application'), async () => {
        const problems: string[] = [];
        // Sign-up form: name, phone (pre-filled from step 4), email.
        const hasEmail = await page.evaluate<boolean>(`Boolean(document.querySelector('input[name="email"]'))`).catch(() => false);
        if (!hasEmail) {
          problems.push('sign-up page has no email field');
          return problems;
        }
        await page.fill('#name', CUSTOMER_NAME);
        const phoneValue = await page
          .evaluate<string>(`document.querySelector('input[name="phone"]')?.value ?? ''`)
          .catch(() => '');
        if (phoneValue !== CUSTOMER_PHONE && phoneValue !== CUSTOMER_NORMALIZED)
          problems.push(`phone given on the waiting page was not reused (sign-up shows "${phoneValue}")`);
        await page.fill('#email', CUSTOMER_EMAIL);
        await page.click('form[action="/continue"] button[type="submit"]');
        await sleep(400);
        const lockedText = await page.bodyText();
        if (!/Check your email|verification/i.test(lockedText))
          problems.push(`application was not locked pending email verification: ${page.currentUrl}`);
        const mail = site.mailed.find((m) => m.to === CUSTOMER_EMAIL);
        if (!mail) {
          problems.push('no verification email was captured by the mailer');
          return problems;
        }
        // The mailer link is built from publicBaseUrl (http://127.0.0.1);
        // rebase its path onto the in-memory origin under test.
        const mailUrl = new URL(mail.url);
        const accessUrl = `${site.origin}${mailUrl.pathname}`;
        ctx.mailerLink = accessUrl;
        await page.navigate(accessUrl);
        await page.click('form button.btn-primary');
        await sleep(400);
        // Verified: the browser is now on the application page itself
        // (`/application/<id>`). Capture it for steps 12-13 — step 6's
        // `applicationUrl` is the sign-up page, which has no uploads.
        ctx.verifiedApplicationUrl = page.currentUrl;
        const verifiedText = await page.bodyText();
        if (!/About your item|Your progress|application/i.test(verifiedText))
          problems.push(`verified application page did not open: ${page.currentUrl}`);
        if (!verifiedText.includes(CUSTOMER_NAME.split(' ')[0]!))
          problems.push('verified application page does not greet the customer by name');
        // Save answers as far as the page allows without documents: choose
        // the office visit and save.
        const hasSave = await page.evaluate<boolean>(`Boolean(document.querySelector('button[name="intent"][value="save"]'))`).catch(() => false);
        if (hasSave) {
          await page.select('#visit', 'shop').catch(() => {});
          await page.click('button[name="intent"][value="save"]');
          await sleep(300);
          const afterSave = await page.bodyText();
          if (/Invalid|error/i.test(afterSave) && !/About your item/.test(afterSave))
            problems.push('saving the application answers returned an error');
        }
        return problems;
      }),
    );

    // 8. Second check, owner declines: polite message, no figure.
    results.push(
      await runStep(ctx, 8, 'Second check declined by owner (polite, no figure)', shot(8, 'declined'), async () => {
        const problems: string[] = [];
        await page.navigate(`${site.origin}/value?category=phones`);
        await fillPhonesForm(page, DECLINED_CHECK);
        await page.click('form button[type="submit"]');
        await sleep(600);
        const checkId = checkIdFromUrl(page.currentUrl);
        if (!checkId) {
          problems.push(`second check produced no id: ${page.currentUrl}`);
          return problems;
        }
        ctx.declinedCheckId = checkId;
        await sleep(300);
        const review = reviewForCheck(site, checkId);
        if (!review) {
          problems.push('no value review opened for the second check');
          return problems;
        }
        ctx.declinedReference = review.reference;
        await ownerSays(site, `DECLINE ${review.reference} sorry, we cannot take this one`);
        const reviews = new ValueReviews(site.store, getRules(), { publicBaseUrl: site.origin });
        if (reviews.byReference(review.reference)?.status !== 'declined')
          problems.push(`second review status is ${reviews.byReference(review.reference)?.status ?? '(missing)'} after DECLINE`);
        await page.reload();
        await sleep(300);
        const text = await page.bodyText();
        if (!/can't make an offer|cannot|too small|welcome to check/i.test(text))
          problems.push('declined page is not a polite decline');
        if (/N\$\d/.test(text)) problems.push('a N$ figure is shown on the declined page');
        if (/Estimated current market value|Estimated pawn loan|Estimated purchase offer/.test(text))
          problems.push('estimate labels are shown on the declined page');
        return problems;
      }),
    );

    // 10. Waiting page during opening hours, both clocks fixed at a
    //     weekday 10:00 in Windhoek: the phone ask after the playbook's
    //     first wait, the explanation after the second. The server clock
    //     is the one `buildSite` installed in the Store (buildServer
    //     passes no `now` to the value checker, so the review row's
    //     created_at is the stamp the stage is measured from, and the
    //     stage's `now` is the process Date this script also fixes);
    //     the browser clock is pinned with a Date override. Advancing
    //     both by the minutes under test and reloading *moves* the
    //     clock — nothing sleeps for minutes. If the row was not stamped
    //     at the fixed instant the step says so, rather than pretending
    //     the stage was reached by waiting.
    results.push(
      await runStep(ctx, 10, 'Waiting page in opening hours: phone ask after 3 minutes, explanation after 5', shot(10, 'waiting-5min'), async () => {
        const problems: string[] = [];
        const rules = getRules();
        const askAfter = rules.playbook.website.reviewWait.askPhoneAfterMinutes;
        const explainAfter = rules.playbook.website.reviewWait.explainAfterMinutes;
        const submittedAt = AUDIT_WINDHOEK_10AM_UTC;
        await page.unpinClock().catch(() => {});
        site.setClock(submittedAt);
        await page.pinClockToMondayTen(submittedAt);
        // A second uncleared phone, distinct from step 3's and step 8's, so
        // its review is pending and unapproved-memory-free.
        await page.navigate(`${site.origin}/value?category=phones`);
        await fillPhonesForm(page, WAITING_CHECK);
        await page.click('form button[type="submit"]');
        await sleep(500);
        const checkId = checkIdFromUrl(page.currentUrl);
        if (!checkId) {
          await page.unpinClock().catch(() => {});
          site.setClock(realNowMs());
          return [`waiting-page check produced no id: ${page.currentUrl}`];
        }
        ctx.waitingCheckId = checkId;
        // The fire-and-forget owner notification may take a moment.
        let review = reviewForCheck(site, checkId);
        for (let i = 0; i < 10 && !review; i++) {
          await sleep(200);
          review = reviewForCheck(site, checkId);
        }
        if (!review) {
          await page.unpinClock().catch(() => {});
          site.setClock(realNowMs());
          return ['no value review opened for the waiting-page check'];
        }
        ctx.waitingReference = review.reference;
        const reviewUrl = `${site.origin}/value/${checkId}`;
        // Move both clocks to `submittedAt + minutesAgo` and reload: the
        // stage is decided from (now - created_at), so this is exactly
        // the customer having waited that long. The created_at check
        // keeps the step honest if the row was stamped some other way:
        // the anchored clock advances with real time, so the stamp is
        // within a second of 10:00 rather than exactly on it.
        const createdMs = Date.parse(review.created_at);
        if (Math.abs(createdMs - submittedAt) > 1_000)
          problems.push(`review was stamped ${review.created_at}, not within a second of the fixed 10:00 instant (${new RealDate(submittedAt).toISOString()}) — the fixed server clock did not stamp it`);
        // Anchor on the stamp itself, not the nominal 10:00: the
        // anchored clock advances with real time between the anchor
        // and the request, so the stamp is a few milliseconds past it
        // and created + N minutes is exactly N minutes waited.
        const waitMinutes = (minutesAgo: number) => {
          const at = (Number.isFinite(createdMs) ? createdMs : submittedAt) + minutesAgo * 60_000;
          site.setClock(at);
          return page.moveClockTo(at);
        };
        // Just submitted, shop open: the checking stage, and too early for the
        // phone form (the first wait has not elapsed).
        await page.reload();
        await sleep(200);
        let text = await page.bodyText();
        const closedEarly = /will review this when we're open/i.test(text);
        if (!closedEarly) {
          if (!/team is checking your figure/i.test(text))
            problems.push('fresh waiting page does not say our team is checking the figure');
          if (/name="phone"/.test(text) || /Send my result on WhatsApp/.test(text))
            problems.push('phone form is offered before the playbook ask-phone wait has elapsed');
        }
        // Past the first wait: the phone form appears, still 'checking'.
        await waitMinutes(askAfter);
        await page.navigate(reviewUrl);
        await sleep(200);
        text = await page.bodyText();
        if (/will review this when we're open/i.test(text)) {
          problems.push('shop reads as closed at a weekday 10:00 in Windhoek, so the 3/5-minute stages cannot be reached');
        } else {
          if (!/Send my result on WhatsApp|WhatsApp number/i.test(text))
            problems.push(`after ${askAfter} minutes the page offers no WhatsApp phone form`);
          // Past the second wait: the explanation.
          await waitMinutes(explainAfter + 1);
          await page.navigate(reviewUrl);
          await sleep(200);
          text = await page.bodyText();
          if (!/estimate will follow once reviewed/i.test(text))
            problems.push(`after ${explainAfter + 1} minutes the page does not explain that the estimate follows once reviewed`);
          if (/N\$\d/.test(text)) problems.push('a N$ figure is shown while still waiting');
        }
        await page.unpinClock().catch(() => {});
        site.setClock(realNowMs());
        return problems;
      }),
    );

    // 11. The owner approves while the customer waits on that same page:
    //     the page (reloaded, still the pinned clock) shows the three figures,
    //     and the phone given earlier is what the sign-up reuses. Both
    //     clocks stay where step 10 left them (past the second wait), so
    //     the customer is still waiting when Lukas answers.
    results.push(
      await runStep(ctx, 11, 'Owner approves while customer waits; figures appear on the same page', shot(11, 'waiting-approved'), async () => {
        const problems: string[] = [];
        if (!ctx.waitingCheckId || !ctx.waitingReference) return ['skipped: step 10 produced no waiting check'];
        const reviewUrl = `${site.origin}/value/${ctx.waitingCheckId}`;
        const explainAfter = getRules().playbook.website.reviewWait.explainAfterMinutes;
        const stillWaitingAt = AUDIT_WINDHOEK_10AM_UTC + (explainAfter + 1) * 60_000;
        site.setClock(stillWaitingAt);
        await page.pinClockToMondayTen(stillWaitingAt);
        await page.navigate(reviewUrl);
        await sleep(200);
        // Leave the number through the page's own form if it is showing
        // (it is, past the second wait); otherwise through the same
        // endpoint, so the approval below has a number to send to.
        const hasPhoneForm = await page.evaluate<boolean>(`Boolean(document.querySelector('input[name="phone"]'))`).catch(() => false);
        if (hasPhoneForm) {
          await page.fill('input[name="phone"]', CUSTOMER_PHONE);
          await page.click('form[action*="/phone"] button[type="submit"]');
          await sleep(300);
        } else {
          await fetch(`${site.origin}/value/${ctx.waitingCheckId}/phone`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', origin: site.origin },
            body: new URLSearchParams({ phone: CUSTOMER_PHONE }),
            redirect: 'manual',
          }).catch(() => {});
        }
        const ownerBefore = site.transport.to(OWNER_PHONE).join('\n').length;
        await ownerSays(site, `APPROVE ${ctx.waitingReference}`);
        void ownerBefore;
        const reviews = new ValueReviews(site.store, getRules(), { publicBaseUrl: site.origin });
        const decided = reviews.byReference(ctx.waitingReference);
        if (decided?.status !== 'verified')
          problems.push(`waiting review status after APPROVE is ${decided?.status ?? '(missing)'}`);
        const ownerMessages = site.transport.to(OWNER_PHONE).join('\n');
        if (!ownerMessages.includes(`Verified ${ctx.waitingReference}`))
          problems.push('owner did not get a confirmation of the verified waiting figure');
        await page.reload();
        await sleep(300);
        const text = await page.bodyText();
        for (const label of ['Estimated current market value', 'Estimated pawn loan', 'Estimated purchase offer']) {
          if (!text.toLowerCase().includes(label.toLowerCase())) problems.push(`page after approval is missing "${label}"`);
        }
        if (!/N\$\d/.test(text)) problems.push('page after approval shows no N$ figure');
        await page.unpinClock().catch(() => {});
        site.setClock(realNowMs());
        return problems;
      }),
    );

    // 12. Every document and photo kind the application asks for, uploaded
    //     through the page's own file input with small made-up images.
    results.push(
      await runStep(ctx, 12, 'Upload every document and photo kind the application asks for', shot(12, 'uploaded'), async () => {
        const problems: string[] = [];
        if (!ctx.verifiedApplicationUrl) return ['skipped: step 7 produced no verified application page'];
        await page.navigate(ctx.verifiedApplicationUrl);
        await sleep(200);
        const kinds = await page.evaluate<string[]>(`(() => {
          const sel = document.querySelector('#kind');
          return sel ? [...sel.options].map((o) => o.value) : [];
        })()`).catch(() => [] as string[]);
        if (!kinds.length) return ['application page offers no upload kinds (no #kind select)'];
        const applicationId = /\/application\/([a-f0-9-]{36})/.exec(ctx.verifiedApplicationUrl)?.[1] ?? null;
        if (!applicationId) return [`cannot read the application id from ${ctx.verifiedApplicationUrl}`];
        const filePath = join(ctx.uploadFilesDir, 'audit-photo.png');
        writeFileSync(filePath, TINY_PNG);
        for (const kind of kinds) {
          await page.navigate(ctx.verifiedApplicationUrl);
          await sleep(150);
          await page.select('#kind', kind).catch((error) => problems.push(`kind ${kind}: cannot choose it (${error instanceof Error ? error.message : String(error)})`));
          const before = (site.store.db.prepare('SELECT COUNT(*) n FROM web_application_uploads WHERE application_id = ? AND kind = ?').get(applicationId, kind) as { n: number }).n;
          await page.uploadFile('#file', filePath);
          await sleep(400);
          const after = (site.store.db.prepare('SELECT COUNT(*) n FROM web_application_uploads WHERE application_id = ? AND kind = ?').get(applicationId, kind) as { n: number }).n;
          if (after <= before) {
            const text = await page.bodyText();
            problems.push(`uploading kind "${kind}" stored nothing (${/Unsupported|not accepted|Choose a valid|Invalid/i.test(text) ? 'page says the file was rejected' : 'no rejection wording seen'})`);
          }
        }
        await page.navigate(ctx.verifiedApplicationUrl);
        const text = await page.bodyText();
        if (!/received/i.test(text)) problems.push('application page does not list any upload as received');
        if (/still needed/i.test(text) && kinds.every((k) => /received/i.test(text))) {
          // Outstanding answers may remain; only the uploaded documents must
          // no longer be listed as needed. Checked kind by kind in the DB:
          const missing = (site.store.db.prepare('SELECT kind FROM web_application_uploads WHERE application_id = ?').all(applicationId) as { kind: string }[])
            .map((r) => r.kind);
          for (const kind of kinds) if (!missing.includes(kind)) problems.push(`kind "${kind}" still has no stored upload at the end`);
        }
        return problems;
      }),
    );

    // 13. "Send for review": the customer sees the sent state, and the owner
    //     (staff applications list + detail) sees the submitted application
    //     with its uploads, and is told about it on WhatsApp.
    results.push(
      await runStep(ctx, 13, 'Send for review; customer and owner views after', shot(13, 'sent-for-review'), async () => {
        const problems: string[] = [];
        if (!ctx.verifiedApplicationUrl) return ['skipped: step 7 produced no verified application page'];
        const applicationId = /\/application\/([a-f0-9-]{36})/.exec(ctx.verifiedApplicationUrl)?.[1] ?? null;
        if (!applicationId) return [`cannot read the application id from ${ctx.verifiedApplicationUrl}`];
        await page.navigate(ctx.verifiedApplicationUrl);
        await sleep(200);
        // Save first (the site says to), then press Send for review itself.
        await page.select('#visit', 'shop').catch(() => {});
        await page.click('button[name="intent"][value="save"]');
        await sleep(300);
        await page.click('button[name="intent"][value="submit"]');
        await sleep(400);
        const row = site.store.db.prepare('SELECT status FROM web_applications WHERE id = ?').get(applicationId) as { status: string } | undefined;
        if (row?.status !== 'submitted')
          problems.push(`application status after Send for review is ${row?.status ?? '(missing)'}`);
        let text = await page.bodyText();
        if (!/Sent for review/i.test(text)) problems.push('customer page does not say the application was sent for review');
        // The owner side: the staff applications list and detail, driven
        // through the browser with a real staff link, showing the submitted
        // application, its uploads, and a review stage that approves nothing.
        if (!site.ownerUserId) {
          problems.push('no owner user to mint a staff link from');
        } else {
          const { token } = site.store.issueStaffToken(site.ownerUserId, 'journey walkthrough');
          await page.navigate(`${site.origin}/staff/${token}/applications`);
          await sleep(200);
          text = await page.bodyText();
          if (!text.includes(CUSTOMER_NAME)) problems.push('staff applications list does not show the customer');
          if (!/submitted/i.test(text)) problems.push('staff applications list does not show the application as submitted');
          await page.navigate(`${site.origin}/staff/${token}/applications/${applicationId}`);
          await sleep(200);
          text = await page.bodyText();
          if (!/submitted/i.test(text)) problems.push('staff detail page does not show the application as submitted');
          if (!/received \d+ bytes|bytes\)/.test(text) && !/Evidence/.test(text))
            problems.push('staff detail page does not list the uploaded evidence');
          if (/approved/i.test(text) && !/not.*approved|approves nothing|does not approve/i.test(text))
            problems.push('staff detail page suggests the application was approved');
        }
        // What the owner is *told*: one message, naming the customer.
        const notices = site.transport.to(OWNER_PHONE).filter((body) => body.startsWith('*Website application sent for review*'));
        if (notices.length !== 1) problems.push(`owner got ${notices.length} WhatsApp messages about the application, not 1`);
        else if (!notices[0]!.includes(CUSTOMER_NAME)) problems.push('the WhatsApp message to the owner does not name the customer');
        return problems;
      }),
    );

    // 9. Legal / contact / office pages, if they exist.
    results.push(
      await runStep(ctx, 9, 'Legal, contact and office pages if they exist', shot(9, 'legal-office'), async () => {
        const problems: string[] = [];
        const candidates: { path: string; label: string; pattern: RegExp }[] = [
          { path: '/privacy', label: 'privacy', pattern: /privacy/i },
          { path: '/terms', label: 'terms', pattern: /terms/i },
          { path: '/data-deletion', label: 'data deletion', pattern: /delet|data/i },
          { path: '/visit', label: 'visit / office', pattern: /visit|office/i },
          { path: '/collection', label: 'collection', pattern: /collection/i },
          { path: '/shop', label: 'shop', pattern: /shop/i },
        ];
        for (const candidate of candidates) {
          // Probe without navigating the walkthrough page away from the
          // declined result is fine: a GET probe tells us if it exists.
          const probe = await fetch(`${site.origin}${candidate.path}`, { redirect: 'manual' }).catch(() => null);
          if (!probe || probe.status === 404) {
            continue;
          }
          await page.navigate(`${site.origin}${candidate.path}`);
          await sleep(200);
          const text = await page.bodyText();
          if (!candidate.pattern.test(text)) problems.push(`${candidate.label} page (${candidate.path}) does not look like itself`);
          if (!page.currentUrl.includes(candidate.path)) problems.push(`${candidate.label} page redirected away: ${page.currentUrl}`);
          // Screenshot each existing page too; the step screenshot is the last.
          await page.screenshot(join(ctx.outDir, shot(9, candidate.label.replace(/\s+/g, '-')))).catch(() => {});
          await page.restoreViewport(viewport);
        }
        return problems;
      }),
    );
  } finally {
    try {
      await page.close();
    } catch {
      // target already gone
    }
    rmSync(ctx.uploadFilesDir, { recursive: true, force: true });
    await site.close();
  }
  return results;
}

// --- main -------------------------------------------------------------------

function parseOutDir(argv: string[]): string {
  const at = argv.indexOf('--out');
  if (at >= 0 && argv[at + 1]) return resolve(argv[at + 1]!);
  return resolve('audits/journey-output');
}

async function main(): Promise<number> {
  const outDir = parseOutDir(process.argv.slice(2));
  mkdirSync(outDir, { recursive: true });

  const executable = findChromium();
  if (!executable) {
    console.error('No Chromium found. Run `npx playwright install chromium-headless-shell` once, or set CHROME_PATH.');
    // Still write a report so the run is not silent.
    const report = { steps: [], startedAt: new Date().toISOString(), error: 'no Chromium found' };
    writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    return 2;
  }

  const browser = await launchChromium(executable);
  const all: StepResult[] = [];
  try {
    for (const viewport of VIEWPORTS) {
      const results = await runViewport(viewport, outDir, browser).catch((error) => {
        // One whole viewport failing to build must not stop the other.
        const message = error instanceof Error ? error.message : String(error);
        return [
          {
            step: 0,
            title: 'viewport run',
            viewport: viewport.name,
            status: 'FAIL' as const,
            reason: message,
            screenshot: null,
            url: null,
            consoleErrors: [],
            failedRequests: [],
            externalHosts: [],
            sidewaysScroll: false,
            smallTapTargets: [],
            imagesWithoutAlt: [],
            inputsWithoutLabel: [],
          },
        ];
      });
      all.push(...results);
    }
  } finally {
    browser.cdp.close();
    browser.stop();
  }

  const failed = all.filter((r) => r.status === 'FAIL');
  console.log(`Journey walkthrough — ${all.length} step runs (${VIEWPORTS.map((v) => `${v.name} ${v.width}x${v.height}`).join(', ')})`);
  console.log(`${'step'.padEnd(6)}${'viewport'.padEnd(10)}${'result'.padEnd(8)}step`);
  for (const r of all) {
    console.log(
      `${String(r.step).padEnd(6)}${r.viewport.padEnd(10)}${r.status.padEnd(8)}${r.title}${r.status === 'FAIL' ? ` — ${r.reason}` : ''}`,
    );
  }
  console.log(
    failed.length
      ? `\n${failed.length} of ${all.length} step runs FAILED.`
      : `\nAll ${all.length} step runs passed.`,
  );

  const report = {
    startedAt: new Date().toISOString(),
    outDir,
    originNote: 'fresh in-memory site per viewport (Store(":memory:"), MemoryTransport, mock evidence valuator, captured mailer)',
    steps: all,
  };
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  return failed.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(2);
    },
  );
}
