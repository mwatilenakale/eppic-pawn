/**
 * T12: the page budget, checked on a throttled phone before each deploy
 * (docs/processes/research/2026-12-process-review/03_EFFICIENCY_AUDIT.md §1).
 *
 * Loads each customer page in headless Chromium with Chrome DevTools' "Fast 3G"
 * profile and a 4× CPU slowdown (Moto G class), then fails if a page is over
 * budget or fetches anything from another host.
 *
 *   npm run page-budget                    # builds the site in memory and checks it
 *   npm run page-budget -- --base https://www.eppicpawnshop.com   # GET pages only
 *
 * No new dependency: it drives Chromium over the DevTools protocol with Node's
 * own WebSocket. Chromium comes from the Playwright cache, or set CHROME_PATH.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** 03 §1. Kilobytes are 1024 bytes. */
export const BUDGET = {
  htmlBytes: 30 * 1024,
  externalRequests: 0,
  firstByteMs: 800,
} as const;

/** Chrome DevTools' "Fast 3G" preset and a mid-range Android phone. */
export const PROFILE = {
  latencyMs: 562.5,
  downloadBytesPerSecond: (1.6 * 1000 * 1000 / 8) * 0.9,
  uploadBytesPerSecond: (750 * 1000 / 8) * 0.9,
  cpuSlowdown: 4,
  width: 412, height: 915, deviceScaleFactor: 2.625,
} as const;

export interface PageMeasure {
  path: string;
  status: number;
  htmlBytes: number;
  firstByteMs: number;
  loadMs: number;
  /** Every URL the page fetched, the page itself included. */
  requests: string[];
}

export interface PageVerdict { path: string; ok: boolean; problems: string[] }

/** Pure: the measurements against the budget. */
export function judge(measure: PageMeasure, siteOrigin: string): PageVerdict {
  const problems: string[] = [];
  if (measure.status < 200 || measure.status >= 400) problems.push(`answered ${measure.status}`);
  if (measure.htmlBytes > BUDGET.htmlBytes) problems.push(`HTML ${kb(measure.htmlBytes)} > ${kb(BUDGET.htmlBytes)}`);
  if (measure.firstByteMs > BUDGET.firstByteMs) problems.push(`first byte ${Math.round(measure.firstByteMs)} ms > ${BUDGET.firstByteMs} ms`);
  const external = externalHosts(measure.requests, siteOrigin);
  if (external.length > BUDGET.externalRequests) problems.push(`external host${external.length > 1 ? 's' : ''}: ${external.join(', ')}`);
  return { path: measure.path, ok: problems.length === 0, problems };
}

/** Hosts other than the site's own. data:, blob: and about: never leave the phone. */
export function externalHosts(urls: string[], siteOrigin: string): string[] {
  const own = new URL(siteOrigin).host;
  const hosts = new Set<string>();
  for (const url of urls) {
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') continue;
    if (parsed.host !== own) hosts.add(parsed.host);
  }
  return [...hosts].sort();
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

// --- Chromium over the DevTools protocol ---------------------------------

export function findChromium(): string | null {
  if (process.env['CHROME_PATH']) return process.env['CHROME_PATH'];
  const cache = process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
    : join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(cache)) return null;
  const candidates: string[] = [];
  for (const dir of readdirSync(cache).sort().reverse()) {
    if (dir.startsWith('chromium_headless_shell-')) {
      for (const sub of safeList(join(cache, dir))) candidates.push(join(cache, dir, sub, 'chrome-headless-shell'));
    }
  }
  for (const dir of readdirSync(cache).sort().reverse()) {
    if (dir.startsWith('chromium-')) {
      candidates.push(join(cache, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
      candidates.push(join(cache, dir, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
      candidates.push(join(cache, dir, 'chrome-linux', 'chrome'));
    }
  }
  return candidates.find((path) => existsSync(path)) ?? null;
}

function safeList(dir: string): string[] { try { return readdirSync(dir); } catch { return []; } }

type CdpEvent = { method: string; params: any; sessionId?: string };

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
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('could not reach Chromium')), { once: true });
    });
    return new Cdp(socket);
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = this.next++;
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }
  on(listener: (event: CdpEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  close() { this.socket.close(); }
}

async function launch(executable: string): Promise<{ cdp: Cdp; stop: () => void }> {
  const profile = mkdtempSync(join(tmpdir(), 'eppic-budget-'));
  const child: ChildProcess = spawn(executable, [
    '--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const stop = () => { child.kill(); rmSync(profile, { recursive: true, force: true }); };
  const url = await new Promise<string>((resolve, reject) => {
    let seen = '';
    const timer = setTimeout(() => reject(new Error('Chromium did not start within 15 s')), 15_000);
    child.stderr!.on('data', (chunk: Buffer) => {
      seen += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
      if (match) { clearTimeout(timer); resolve(match[1]!); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Chromium exited (${code})`)); });
  }).catch((error) => { stop(); throw error; });
  return { cdp: await Cdp.connect(url), stop };
}

/** One cold load of one page on the throttled phone. */
async function measure(cdp: Cdp, origin: string, path: string): Promise<PageMeasure> {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method: string, params: object = {}) => cdp.send(method, params, sessionId);
  const requests: string[] = [];
  let documentId: string | null = null;
  let status = 0;
  let firstByteMs = Number.POSITIVE_INFINITY;
  let loaded: () => void = () => {};
  const loadEvent = new Promise<void>((resolve) => { loaded = resolve; });
  const unsubscribe = cdp.on((event) => {
    if (event.sessionId !== sessionId) return;
    if (event.method === 'Network.requestWillBeSent') {
      requests.push(event.params.request.url);
      if (event.params.type === 'Document' && documentId === null) documentId = event.params.requestId;
    }
    if (event.method === 'Network.responseReceived' && event.params.requestId === documentId) {
      status = event.params.response.status;
      const timing = event.params.response.timing;
      if (timing) firstByteMs = timing.receiveHeadersEnd;
    }
    if (event.method === 'Page.loadEventFired') loaded();
  });
  try {
    await s('Page.enable');
    await s('Network.enable');
    await s('Network.setCacheDisabled', { cacheDisabled: true });
    await s('Network.emulateNetworkConditions', {
      offline: false, latency: PROFILE.latencyMs,
      downloadThroughput: PROFILE.downloadBytesPerSecond, uploadThroughput: PROFILE.uploadBytesPerSecond,
    });
    await s('Emulation.setCPUThrottlingRate', { rate: PROFILE.cpuSlowdown });
    await s('Emulation.setDeviceMetricsOverride', {
      width: PROFILE.width, height: PROFILE.height, deviceScaleFactor: PROFILE.deviceScaleFactor, mobile: true,
    });
    const started = performance.now();
    await s('Page.navigate', { url: origin + path });
    await Promise.race([loadEvent, new Promise((_, reject) => setTimeout(() => reject(new Error(`${path} did not load within 30 s`)), 30_000))]);
    const loadMs = performance.now() - started;
    let htmlBytes = 0;
    if (documentId) {
      const { body, base64Encoded } = await s('Network.getResponseBody', { requestId: documentId });
      htmlBytes = base64Encoded ? Buffer.from(body, 'base64').length : Buffer.byteLength(body, 'utf8');
    }
    return { path, status, htmlBytes, firstByteMs, loadMs, requests };
  } finally {
    unsubscribe();
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
}

// --- the site to check -----------------------------------------------------

/** Builds the real server over an empty in-memory store, and makes one value check for the result page. */
async function localSite(): Promise<{ origin: string; paths: string[]; close: () => void }> {
  const { loadRules } = await import('../src/playbook/index.ts');
  const { Store, generateMediaKey } = await import('../src/store/index.ts');
  const { MemoryTransport } = await import('../src/whatsapp/transport.ts');
  const { buildServer } = await import('../src/server.ts');
  const media = mkdtempSync(join(tmpdir(), 'eppic-budget-media-'));
  const config = {
    port: 0,
    whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
    ownerPhone: '+264811110000', ownerName: 'Owner',
    publicBaseUrl: 'http://127.0.0.1',
    dbPath: ':memory:', mediaDirectory: media, mediaKey: Buffer.from(generateMediaKey(), 'hex'),
    anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
  };
  const store = new Store(':memory:', { mediaDirectory: media, mediaKey: config.mediaKey });
  const built = buildServer(config, { transport: new MemoryTransport(), store, valuator: null });
  await new Promise<void>((resolve) => built.server.listen(0, '127.0.0.1', resolve));
  const { port } = built.server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;

  const close = () => { built.server.close(); store.close(); rmSync(media, { recursive: true, force: true }); };
  try {
    const category = loadRules().category('phones');
    if (!category) throw new Error('The page-budget sample requires the phones category.');
    const check = await fetch(`${origin}/value`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        category: category.slug, model: 'iPhone 13 Pro', storage: '256GB', grade: 'B',
        box: 'yes', charger: 'yes',
      }),
    });
    const result = check.headers.get('location');
    if (check.status !== 303 || !result) throw new Error(`could not make a value check for the result page (${check.status})`);

    return {
      origin,
      // The crossover page (/application/<id>/visit) arrives with T5; add it here then.
      paths: ['/', '/value', `/value?category=${category.slug}`, result],
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const baseAt = args.indexOf('--base');
  const executable = findChromium();
  if (!executable) {
    console.error('No Chromium found. Run `npx playwright install chromium-headless-shell` once, or set CHROME_PATH.');
    return 2;
  }

  const site = baseAt >= 0
    // A running site: GET pages only, so nothing is written to its database.
    ? { origin: new URL(args[baseAt + 1] ?? '').origin, paths: ['/', '/value', '/value?category=phones'], close: () => {} }
    : await localSite();

  const browser = await launch(executable);
  let failed = 0;
  try {
    console.log(`Page budget on ${site.origin} (Fast 3G, ${PROFILE.cpuSlowdown}× CPU): HTML ≤ ${kb(BUDGET.htmlBytes)}, first byte ≤ ${BUDGET.firstByteMs} ms, no external hosts`);
    for (const path of site.paths) {
      const measured = await measure(browser.cdp, site.origin, path);
      const verdict = judge(measured, site.origin);
      if (!verdict.ok) failed++;
      const shown = path.replace(/^\/value\/[a-z0-9]{12}$/, '/value/<id>');
      console.log(`${verdict.ok ? 'PASS' : 'FAIL'}  ${shown.padEnd(26)} ${kb(measured.htmlBytes).padStart(8)}  first byte ${String(Math.round(measured.firstByteMs)).padStart(4)} ms  load ${String(Math.round(measured.loadMs)).padStart(5)} ms  ${measured.requests.length} request(s)${verdict.ok ? '' : `  — ${verdict.problems.join('; ')}`}`);
    }
  } finally {
    browser.cdp.close();
    browser.stop();
    site.close();
  }
  console.log(failed ? `${failed} page(s) over budget.` : 'All pages within budget.');
  return failed ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code), (error) => { console.error(error instanceof Error ? error.message : error); process.exit(2); });
}
