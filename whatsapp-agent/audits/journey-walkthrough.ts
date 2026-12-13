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
 * externalHosts). Every step runs twice: phone 390x844 with touch, and
 * desktop 1440x900, each against a fresh in-memory site so the two runs
 * never share state. A failed step never stops the rest: failures are
 * collected per step, a table of steps with PASS/FAIL and a reason is
 * printed at the end, report.json is written to --out (default
 * audits/journey-output), everything is closed, and the process exits 1
 * if any step failed.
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
import { randomBytes } from 'node:crypto';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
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
  close: () => Promise<void>;
}

function seedEvidence(store: Store): void {
  const seenOn = new Date().toISOString().slice(0, 10);
  const rows: NewEvidence[] = [];
  for (const model of [PHONE_CHECK.model, DECLINED_CHECK.model]) {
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
  return {
    origin: `http://127.0.0.1:${port}`,
    store,
    transport,
    built,
    mediaDir,
    mailed,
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
  const child = spawn(
    executable,
    [
      '--headless',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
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
    | { id: string; reference: string; status: string; phone: string | null }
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

    // 4. Leave a phone number on the page.
    results.push(
      await runStep(ctx, 4, 'Leave a phone number on the waiting page', shot(4, 'phone-given'), async () => {
        if (!ctx.checkId) return ['skipped: step 3 produced no check id'];
        const reviewUrl = `${site.origin}/value/${ctx.checkId}`;
        if (!page.currentUrl.includes(`/value/${ctx.checkId}`)) await page.navigate(reviewUrl);
        const problems: string[] = [];
        const hasPhoneForm = await page
          .evaluate<boolean>(`Boolean(document.querySelector('input[name="phone"]'))`)
          .catch(() => false);
        if (!hasPhoneForm) {
          // Before the playbook's ask-phone wait (3 minutes, or outside
          // opening hours) the phone form is offered at once; if the shop
          // is open and the wait has not elapsed the page says so and the
          // form appears later. Record the number directly through the
          // same endpoint the form posts to, so the journey can continue:
          // the owner's reply is what the customer is waiting for either way.
          // The step still fails on the missing form, because that is a
          // real finding for the Chief of Staff.
          problems.push('waiting page offers no phone-number form yet (playbook ask-phone wait not elapsed, shop open)');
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
