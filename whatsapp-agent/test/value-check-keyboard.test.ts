/**
 * Value checker keyboard + screen-reader audit (accessibility worker).
 *
 * Drives the real site in Chromium exactly as audits/journey-walkthrough.ts
 * builds it (Store(':memory:'), EvidenceValuator over seeded mock evidence,
 * no provider calls), then walks the phones form, the error re-render, the
 * waiting page and the approved result with Tab / Shift+Tab / Space / Enter.
 *
 * Asserts: every visible field has an accessible name; every radio group has
 * a group name (legend); the server error is tied to its field
 * (aria-describedby + role=alert) and focus lands on the first invalid
 * field the script can reach; visible focus on every stop; the waiting page
 * announces politely without stealing focus or auto-reloading under the
 * keyboard; heading order never skips a level; muted text contrast >= 4.5:1.
 * The browser is skipped (not failed) only when neither PLAYWRIGHT_CORE nor
 * CHROME_PATH is present, so CI without Chromium stays green.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { EvidenceValuator } from '../src/valuator/evidence-valuator.ts';
import { Evidence, type NewEvidence } from '../src/valuator/evidence.ts';
import { identify } from '../src/valuator/identity.ts';
import { getRules } from '../src/playbook/index.ts';
import { ValueReviews } from '../src/web/value-review.ts';

// The page callbacks below run in Chromium, not in Node: `document` and
// friends are the browser's, reached through Playwright's evaluate. The
// project tsconfig is lib:ES2023 only, so the callbacks are typed loosely
// rather than pulling in DOM lib for the whole repo.
declare const document: any;
declare const getComputedStyle: any;

const hasBrowser = Boolean(process.env.PLAYWRIGHT_CORE && process.env.CHROME_PATH);

interface Site {
  origin: string;
  store: Store;
  built: ReturnType<typeof buildServer>;
  mediaDir: string;
  close: () => Promise<void>;
}

async function buildSite(): Promise<Site> {
  const mediaDir = mkdtempSync(join(tmpdir(), 'eppic-vckb-'));
  const mediaKey = Buffer.from(generateMediaKey(), 'hex');
  const store = new Store(':memory:', { mediaDirectory: mediaDir, mediaKey });
  const seenOn = new Date().toISOString().slice(0, 10);
  const key = identify('phones', 'iPhone 13 Pro 256GB').key;
  const rows: NewEvidence[] = [750_000, 780_000, 760_000, 740_000].map((priceCents, i) => ({
    itemKey: key, categorySlug: 'phones', title: 'iPhone 13 Pro 256GB', priceCents, currency: 'NAD',
    kind: 'asking', country: 'NA', tier: 2, sourceName: `mock seller ${i + 1}`, url: null, seenOn,
    capturedBy: 'value-check-keyboard fixture', condition: 'used, good',
  }));
  new Evidence(store).add(rows);
  const rules = getRules();
  const built = buildServer(
    {
      port: 0, whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' },
      ownerPhone: '+264811110000', ownerName: 'Lukas', publicBaseUrl: 'http://127.0.0.1',
      dbPath: ':memory:', mediaDirectory: mediaDir, mediaKey,
      anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
    },
    { store, transport: new MemoryTransport(), valuator: new EvidenceValuator(store, rules, null) },
  );
  built.server.listen(0, '127.0.0.1');
  await once(built.server, 'listening');
  const port = (built.server.address() as { port: number }).port;
  return {
    origin: `http://127.0.0.1:${port}`, store, built, mediaDir,
    close: async () => {
      try { await built.shutdown(); } catch { /* already closed */ }
      try { store.close(); } catch { /* already closed */ }
      rmSync(mediaDir, { recursive: true, force: true });
    },
  };
}

function luminance([r, g, b]: number[]): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
}
function contrast(a: number[], b: number[]): number {
  const la = luminance(a), lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi! + 0.05) / (lo! + 0.05);
}
const rgb = (s: string): number[] => s.match(/\d+/g)!.slice(0, 3).map(Number);

let site: Site;
let browser: any;
let page: any;

before(async () => {
  if (!hasBrowser) return;
  site = await buildSite();
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE!);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
});

after(async () => {
  if (browser) await browser.close().catch(() => {});
  if (site) await site.close();
});

const skip = { skip: !hasBrowser && 'no browser (PLAYWRIGHT_CORE/CHROME_PATH unset); set both to run these' };

/** Tab through until pred matches, returning every stop seen. */
async function tabUntil(pred: (info: any) => boolean, max = 40): Promise<any[]> {
  const stops: any[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as any;
      const cs = getComputedStyle(el);
      return {
        tag: el.tagName, type: el.getAttribute('type'), name: el.getAttribute('name'), id: el.id,
        label: (el.getAttribute('aria-label') || (el as any).labels?.[0]?.textContent || el.textContent || '').trim().replace(/\s+/g, ' '),
        outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth,
        shadow: cs.boxShadow !== 'none',
      };
    });
    stops.push(info);
    if (pred(info)) break;
  }
  return stops;
}

test('keyboard only: every stop on the form is reachable, named, and shows focus', skip, async () => {
  await page.goto(`${site.origin}/value?category=phones`);
  const stops = await tabUntil((s) => s.type === 'submit' || s.label.includes('value'));
  assert.ok(stops.length >= 8, `expected a full walk (nav, back, fields, submit), got ${stops.length}`);
  for (const s of stops) {
    assert.notEqual(s.tag, 'BODY', 'focus must never fall off the page while tabbing');
    assert.ok(s.label.length > 0, `${s.tag} name=${s.name} has no accessible name`);
    assert.ok(s.outlineStyle !== 'none' && s.outlineStyle !== '' || s.shadow,
      `${s.tag} "${s.label}" shows no visible focus (outline=${s.outlineStyle}/${s.outlineWidth}, shadow=${s.shadow})`);
  }
  const names = stops.map((s) => s.name).filter(Boolean);
  for (const expected of ['model', 'storage', 'battery', 'box', 'charger', 'grade', 'photos']) {
    assert.ok(names.includes(expected), `form field "${expected}" was never reached by Tab`);
  }
});

test('groups of choices carry a group name; every field has a label', skip, async () => {
  await page.goto(`${site.origin}/value?category=phones`);
  const audit = await page.evaluate(() => {
    const unlabeled: string[] = [];
    const groups: Record<string, string | null> = {};
    for (const el of document.querySelectorAll('input, select, textarea')) {
      const e = el as any;
      if (e.type === 'hidden') continue;
      if (e.closest('[aria-hidden="true"]')) continue;
      const labeled = Boolean(e.labels?.length && [...e.labels].some((l) => l.textContent.trim()) || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby'));
      if (!labeled) unlabeled.push(e.name);
      if (e.type === 'radio') groups[e.name] = e.closest('fieldset')?.querySelector('legend')?.textContent.trim() ?? null;
    }
    return { unlabeled, groups };
  });
  assert.deepEqual(audit.unlabeled, [], 'every visible field needs a label');
  assert.equal(audit.groups['box'], 'Do you have the box?');
  assert.equal(audit.groups['charger'], 'Do you have the charger?');
  assert.equal(audit.groups['grade'], 'Condition');
});

test('error is tied to its field and focus goes to the first error', skip, async () => {
  await page.goto(`${site.origin}/value?category=phones`);
  await page.fill('#model', 'x');
  await page.selectOption('#storage', '256GB');
  await page.check('input[name="box"][value="yes"]');
  await page.check('input[name="charger"][value="yes"]');
  await page.check('input[name="grade"][value="B"]');
  await Promise.all([page.waitForLoadState('load').catch(() => {}), page.click('button[type="submit"]')]);
  await page.waitForTimeout(400);
  const state = await page.evaluate(() => ({
    focus: (document.activeElement as any)?.id || (document.activeElement as any)?.getAttribute('name'),
    describedBy: (document.querySelector('#model') as any)?.getAttribute('aria-describedby'),
    invalid: (document.querySelector('#model') as any)?.getAttribute('aria-invalid'),
    alert: document.querySelector('[role="alert"]')?.textContent?.trim() ?? null,
    alertId: document.querySelector('[role="alert"]')?.id ?? null,
  }));
  assert.equal(state.alert, 'Give the make and model.');
  assert.equal(state.alertId, 'form-error');
  assert.equal(state.describedBy, 'form-error', 'error must be described by its field');
  assert.equal(state.invalid, 'true');
  assert.equal(state.focus, 'model', 'focus must land on the first invalid field');
  const marked = await page.evaluate(() => [...document.querySelectorAll('[aria-invalid]')].map((el: any) => el.name));
  assert.deepEqual(marked, ['model'], 'only the field the message is about is marked');
});

test('waiting page: polite live region, focus never stolen, headings in order', skip, async () => {
  await page.goto(`${site.origin}/value?category=phones`);
  await page.fill('#model', 'iPhone 13 Pro');
  await page.selectOption('#storage', '256GB');
  await page.fill('#battery', '90');
  await page.check('input[name="box"][value="yes"]');
  await page.check('input[name="charger"][value="yes"]');
  await page.check('input[name="grade"][value="B"]');
  await Promise.all([page.waitForLoadState('load').catch(() => {}), page.click('button[type="submit"]')]);
  await page.waitForTimeout(500);
  assert.match(page.url(), /\/value\/[a-z0-9]{12}/);
  const state = await page.evaluate(() => {
    const live = document.querySelector('[aria-live="polite"]');
    const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1]));
    let ordered = true;
    for (let i = 1; i < heads.length; i++) if (heads[i]! > heads[i - 1]! + 1) ordered = false;
    return {
      liveTag: live?.tagName ?? null,
      liveRoleStatusNested: Boolean(document.querySelector('[aria-live="polite"] [role="status"], [role="status"]')),
      hasHeading: (live?.querySelector('h1,h2,h3,h4')?.textContent ?? '').trim().length > 0,
      refreshMeta: Boolean(document.querySelector('meta[http-equiv="refresh"]')),
      headingsOrdered: ordered,
      heads,
      hasFigure: /N\$\d/.test(document.body.innerText),
    };
  });
  assert.equal(state.hasFigure, false, 'no figure before the owner replies');
  assert.equal(state.liveTag, 'DIV', 'result announcements live in a polite region');
  assert.equal(state.hasHeading, true);
  assert.equal(state.refreshMeta, false, 'with scripts on, no meta refresh may reload under the keyboard user');
  assert.equal(state.headingsOrdered, true, `heading levels must not skip: ${state.heads.join(',')}`);

  // Focus a form field, wait past the smallest refresh tick (4s), and the
  // page must not have reloaded away from under the keyboard.
  const beforeUrl = page.url();
  await page.evaluate(() => { (document.querySelector('#model') as any).focus(); });
  await page.waitForTimeout(5_000);
  const after = await page.evaluate(() => ({
    focusId: (document.activeElement as any)?.id ?? null,
    modelVal: (document.querySelector('#model') as any)?.value ?? null,
  }));
  assert.equal(page.url(), beforeUrl);
  assert.equal(after.focusId, 'model', 'auto-reload must not steal focus from a form field');
  assert.equal(after.modelVal, 'iPhone 13 Pro');
});

test('approved result: figures announced politely, choice is a named group, headings ordered', skip, async () => {
  const m = /\/value\/([a-z0-9]{12})/.exec(page.url());
  assert.ok(m, 'waiting page URL carries the check id');
  const rules = getRules();
  const review = new ValueReviews(site.store, rules, { publicBaseUrl: site.origin }).forCheck(m![1]!);
  assert.ok(review, 'a review was opened for the check');
  const owner = site.store.owner() ?? site.store.ensureUser({ name: 'Lukas', phone: '+264811110000', role: 'owner' });
  const decision = new ValueReviews(site.store, rules, { publicBaseUrl: site.origin }).decide(`APPROVE ${review!.reference}`, owner);
  assert.ok(decision && decision.review?.status === 'verified', `APPROVE must verify the review, got ${decision?.ownerMessage ?? 'null'}`);
  await page.reload();
  await page.waitForLoadState('load');
  await page.waitForTimeout(400);
  const state = await page.evaluate(() => {
    const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1]));
    let ordered = true;
    for (let i = 1; i < heads.length; i++) if (heads[i]! > heads[i - 1]! + 1) ordered = false;
    return {
      heads, ordered,
      // innerText honours the .label text-transform, so match case-insensitively.
      hasFigures: /estimated current market value/i.test(document.body.innerText) && /N\$\d/.test(document.body.textContent),
      live: Boolean(document.querySelector('[aria-live="polite"]')),
      acceptGroup: document.querySelector('input[name="option"]')?.closest('fieldset')?.querySelector('legend')?.textContent.trim() ?? null,
    };
  });
  assert.equal(state.hasFigures, true, 'approved figures are shown');
  assert.equal(state.live, true, 'result stays in a polite live region');
  assert.equal(state.ordered, true, `heading levels must not skip: ${state.heads.join(',')}`);
  assert.equal(state.acceptGroup, 'How would you like to go ahead?');
});

test('muted and placeholder text contrast at least 4.5 to 1', skip, async () => {
  await page.goto(`${site.origin}/value?category=phones`);
  const styles = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const muted = document.querySelector('.muted')!;
    const model = document.querySelector('#model') as any;
    const card = muted.closest('.card') as any;
    const over = (el: any) => { let p: any = el; while (p) { const bg = getComputedStyle(p).backgroundColor; if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg; p = p.parentElement; } return getComputedStyle(document.body).backgroundColor; };
    return {
      bodyBg: body.backgroundColor,
      mutedColor: getComputedStyle(muted).color,
      mutedBg: over(muted),
      placeholderColor: getComputedStyle(model, '::placeholder').color,
      placeholderBg: getComputedStyle(model).backgroundColor,
      cardBg: getComputedStyle(card).backgroundColor,
    };
  });
  const mutedRatio = contrast(rgb(styles.mutedColor), rgb(styles.mutedBg));
  const placeholderRatio = contrast(rgb(styles.placeholderColor), rgb(styles.placeholderBg));
  assert.ok(mutedRatio >= 4.5, `.muted contrast ${mutedRatio.toFixed(2)}:1 < 4.5:1 (${styles.mutedColor} on ${styles.mutedBg})`);
  assert.ok(placeholderRatio >= 4.5, `placeholder contrast ${placeholderRatio.toFixed(2)}:1 < 4.5:1 (${styles.placeholderColor} on ${styles.placeholderBg})`);
});

// The rest needs no browser, so it always runs.

async function plain(run: (origin: string, store: Store) => Promise<void>): Promise<void> {
  const own = await buildSite();
  try { await run(own.origin, own.store); } finally { await own.close(); }
}
const answers = { category: 'phones', model: 'iPhone 13 Pro', storage: '256GB', battery: '90', box: 'yes', charger: 'yes', grade: 'B' };
const send = (url: string, fields: Record<string, string>) => fetch(url, { method: 'POST', redirect: 'manual', body: new URLSearchParams(fields) });

test('a missed field is caught by the browser, so chosen photos are not lost', () => plain(async (origin) => {
  const html = await (await fetch(`${origin}/value?category=phones`)).text();
  assert.doesNotMatch(html, /novalidate/);
  assert.match(html, /name="model"[^>]* required/);
}));

test('each message marks its own field, and a general problem marks none', () => plain(async (origin) => {
  const marked = async (fields: Record<string, string>) =>
    [...new Set([...(await (await send(`${origin}/value`, fields)).text()).matchAll(/name="([a-z]+)" aria-invalid="true" aria-describedby="form-error"/g)].map((m) => m[1]))];
  assert.deepEqual(await marked({ ...answers, box: '' }), ['box']);
  assert.deepEqual(await marked({ ...answers, battery: '400' }), ['battery']);
  assert.deepEqual(await marked({ ...answers, grade: '' }), ['grade']);
  assert.deepEqual(await marked({ ...answers, website: 'x' }), []);
}));

test('without scripts the waiting page still updates, and never sends a form again', () => plain(async (origin, store) => {
  const location = (await send(`${origin}/value`, answers)).headers.get('location')!.split('#')[0]!;
  const waiting = await (await fetch(origin + location)).text();
  assert.ok(waiting.includes(`<noscript><meta http-equiv="refresh" content="20;url=${location}"></noscript>`));
  const rules = getRules();
  const review = new ValueReviews(store, rules, { publicBaseUrl: origin }).forCheck(location.split('/').pop()!)!;
  store.db.prepare('UPDATE value_reviews SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 3_600_000).toISOString(), review.id);
  const refused = await send(`${origin}${location}/phone`, { phone: 'abc' });
  const html = await refused.text();
  assert.equal(refused.status, 400);
  assert.ok(html.includes(`data-page="${location}"`), 'the script goes to the page itself');
  assert.ok(html.includes(`url=${location}"`), 'and so does the browser refresh');
}));
