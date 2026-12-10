/**
 * One page that says what is actually wrong.
 *
 * Three days were spent guessing at why the site stopped remembering an
 * estimate and why the agent stopped replying, because the only evidence was
 * in a log nobody was reading from a phone. Everything `npm run doctor`
 * checks is checked here too, reachable from a browser, so the next time
 * something breaks the answer is a link rather than a shell session.
 *
 * What it must never do:
 *
 * - **Show a secret.** Tokens, the app secret, the media key and the verify
 *   token are reported as present or absent and by length, never by value.
 *   `describeSecret` does that and is used for all of them.
 * - **Show customer data.** Counts only. No names, no numbers, no messages.
 * - **Exist by default.** The route answers 404 unless EPPIC_DIAGNOSTICS_KEY
 *   is set, and 404 again unless the path carries it. An operator who has
 *   not deliberately turned this on cannot have it turned on for them, and
 *   somebody guessing gets the same answer as for any URL that was never a
 *   route.
 *
 * It makes live calls to Meta to check the access token, because a token that
 * expired overnight is the single most common reason the agent goes quiet and
 * it cannot be checked any other way.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Config } from '../config.ts';
import type { Store } from '../store/index.ts';
import type { Rules } from '../playbook/index.ts';
import { describeSecret } from '../log.ts';
import { checkStorage, looksLikeMountedDisk } from '../storage-health.ts';
import { Budget, dollars } from '../ai/budget.ts';
import { escapeHtml } from '../html.ts';
import { THEME } from './theme.ts';
import { Collections } from '../book/collections.ts';
import { CollectionsScheduler, SEND_FROM_HOUR, businessHour } from '../book/collections-scheduler.ts';
import { addBusinessDays, businessDate } from '../business-date.ts';

const GRAPH = 'https://graph.facebook.com/v21.0';

export interface Check {
  name: string;
  state: 'ok' | 'bad' | 'unknown';
  detail: string;
  /** What to do about it, when it is not ok. */
  fix?: string;
}

/**
 * Constant-time comparison, same as the webhook's verify token.
 *
 * A diagnostics key is not a password, but comparing it with `===` leaks its
 * length and prefix to anyone willing to time the responses, and there is no
 * reason to accept that when the fix is three lines.
 */
function sameKey(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The key, which the operator does not have to invent.
 *
 * This asked for an EPPIC_DIAGNOSTICS_KEY to be set by hand, and that was a
 * poor trade: the page exists to shorten an outage, and it was gated behind
 * a task the person only does *during* one. So it now derives a key from a
 * secret the deployment already has, which means the page is there the
 * moment the service boots and the URL never changes.
 *
 * The derivation is one-way, so the URL cannot be turned back into the app
 * secret, and the key changes if that secret is ever rotated. An explicit
 * EPPIC_DIAGNOSTICS_KEY still wins where somebody wants to choose it.
 *
 * The URL is printed in the startup log and nowhere else. It is not linked
 * from any page, is not in the sitemap, and the page itself is noindex.
 */
export function diagnosticsKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env['EPPIC_DIAGNOSTICS_KEY']?.trim();
  if (explicit && explicit.length >= 16) return explicit;

  // Derived from whichever secret this deployment has. Nothing to configure.
  const seed = env['WHATSAPP_APP_SECRET'] || env['EPPIC_MEDIA_KEY'] || env['WHATSAPP_TOKEN'];
  if (!seed) return null;
  return createHmac('sha256', seed).update('eppic-diagnostics-v1').digest('hex').slice(0, 32);
}

/** `/diagnostics/<key>`, or null when the path is not that. */
export function diagnosticsRequest(pathname: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const key = diagnosticsKey(env);
  if (!key) return false;
  const match = /^\/diagnostics\/([A-Za-z0-9_-]{16,128})\/?$/.exec(pathname);
  return Boolean(match && sameKey(match[1]!, key));
}

export async function runChecks(
  config: Config,
  store: Store,
  rules: Rules,
  fetchImpl: typeof globalThis.fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<Check[]> {
  const checks: Check[] = [];

  // --- is anything being kept? -------------------------------------------
  const storage = checkStorage(store.db, config.dbPath, { count: false });
  const mounted = looksLikeMountedDisk(config.dbPath);
  checks.push({
    name: 'Storage',
    state: storage.verdict === 'first-boot' ? 'unknown' : 'ok',
    detail:
      `${config.dbPath} · first seen ${storage.firstSeenAt} · ${storage.boots} boot${storage.boots === 1 ? '' : 's'} · ` +
      `${storage.rows.customers} customers, ${storage.rows.loans} loans, ${storage.rows.prechecks} estimates, ${storage.rows.staff} staff · ` +
      `separate disk: ${mounted === null ? 'cannot tell' : mounted ? 'yes' : 'NO — same filesystem as the container'}`,
    fix:
      storage.verdict === 'first-boot' || mounted === false
        ? 'If the boot count is back to 1 after a restart, nothing is being kept. In Render: the service → Disks → add a disk mounted at the folder above, then redeploy. Do not change EPPIC_MEDIA_KEY; it decrypts what is already stored.'
        : undefined,
  });

  // --- can the agent actually send a WhatsApp message? -------------------
  if ((config.messagingProvider ?? 'meta') === 'meta') {
    checks.push(await checkMetaToken(config, fetchImpl));
    checks.push(await checkPhoneNumber(config, fetchImpl));
    checks.push(await checkSubscription(config, fetchImpl));
  } else {
    checks.push({ name: 'WhatsApp', state: 'unknown', detail: `provider is ${config.messagingProvider}`, });
  }

  checks.push({
    name: 'Webhook secrets',
    state: config.whatsapp.appSecret && config.whatsapp.verifyToken ? 'ok' : 'bad',
    detail:
      `callback ${config.publicBaseUrl}/webhook · app secret ${describeSecret(config.whatsapp.appSecret)} · ` +
      `verify token ${describeSecret(config.whatsapp.verifyToken)}`,
    fix: config.whatsapp.appSecret && config.whatsapp.verifyToken
      ? undefined
      : 'Set WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN in Render. A wrong app secret makes every delivery a 401 and the agent silent.',
  });

  // --- can it still price an item? ---------------------------------------
  checks.push(aiCheck(config, store, rules));

  // --- is the AI actually reading the conversation? -----------------------
  checks.push(conversationCheck(config, store));

  // --- are loan reminders and final notices going out? --------------------
  checks.push(collectionsCheck(store, rules, now));

  // --- can it email an application link? ---------------------------------
  checks.push({
    name: 'Application email',
    state: config.verificationEmail ? 'ok' : 'unknown',
    detail: config.verificationEmail
      ? `sending as ${config.verificationEmail.from}`
      : 'not configured — customers are handed to WhatsApp instead of a private application. Nothing is broken; uploads and the private page are simply unavailable.',
    fix: config.verificationEmail
      ? undefined
      : 'To turn on private applications with document uploads, set RESEND_API_KEY and APPLICATION_EMAIL_FROM in Render, with the sender verified on a domain the business owns.',
  });

  return checks;
}

async function checkMetaToken(config: Config, fetchImpl: typeof globalThis.fetch): Promise<Check> {
  if (!config.whatsapp.token) {
    return { name: 'WhatsApp access token', state: 'bad', detail: 'not set',
      fix: 'Set WHATSAPP_TOKEN in Render to a System User token.' };
  }
  try {
    const response = await fetchImpl(`${GRAPH}/debug_token?input_token=${encodeURIComponent(config.whatsapp.token)}`, {
      headers: { authorization: `Bearer ${config.whatsapp.token}` },
      signal: AbortSignal.timeout(12_000),
    });
    const body = (await response.json().catch(() => null)) as
      | { data?: { is_valid?: boolean; expires_at?: number; scopes?: string[] }; error?: { message?: string; code?: number } }
      | null;

    if (!response.ok || body?.error) {
      return { name: 'WhatsApp access token', state: 'bad',
        detail: `Meta refused it: ${body?.error?.message ?? `HTTP ${response.status}`}`,
        fix: 'The token is wrong or expired. Generate a System User token in Meta Business Settings and update WHATSAPP_TOKEN. The temporary token on the API Setup page dies after 24 hours — that is the usual cause of the agent going quiet overnight.' };
    }

    const data = body?.data ?? {};
    if (data.is_valid === false) {
      return { name: 'WhatsApp access token', state: 'bad', detail: 'Meta reports this token is no longer valid',
        fix: 'Generate a System User token in Meta Business Settings and update WHATSAPP_TOKEN in Render.' };
    }

    // expires_at of 0 means it does not expire.
    const expiry = data.expires_at ? new Date(data.expires_at * 1000) : null;
    const daysLeft = expiry ? Math.round((expiry.getTime() - Date.now()) / 86_400_000) : null;
    const expiring = daysLeft !== null && daysLeft <= 7;
    return {
      name: 'WhatsApp access token',
      state: expiring ? 'bad' : 'ok',
      detail: `valid · ${describeSecret(config.whatsapp.token)} · ` +
        (expiry ? `expires ${expiry.toISOString().slice(0, 10)} (${daysLeft} days)` : 'does not expire'),
      fix: expiring ? 'This token expires within a week. Replace it with a System User token that does not expire, or the agent will go silent without warning.' : undefined,
    };
  } catch (error) {
    return { name: 'WhatsApp access token', state: 'unknown',
      detail: `could not reach Meta: ${(error as Error).message}`,
      fix: 'If this persists, outbound network access from the host may be blocked.' };
  }
}

async function checkPhoneNumber(config: Config, fetchImpl: typeof globalThis.fetch): Promise<Check> {
  if (!config.whatsapp.phoneNumberId || !config.whatsapp.token) {
    return { name: 'WhatsApp number', state: 'bad', detail: 'phone number ID not set',
      fix: 'Set WHATSAPP_PHONE_NUMBER_ID to the ID from the API Setup page — the long number, not the phone number itself.' };
  }
  try {
    const response = await fetchImpl(
      `${GRAPH}/${encodeURIComponent(config.whatsapp.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`,
      { headers: { authorization: `Bearer ${config.whatsapp.token}` }, signal: AbortSignal.timeout(12_000) },
    );
    const body = (await response.json().catch(() => null)) as
      | { display_phone_number?: string; verified_name?: string; quality_rating?: string; error?: { message?: string } }
      | null;
    if (!response.ok || body?.error) {
      return { name: 'WhatsApp number', state: 'bad',
        detail: `Meta refused the phone number ID: ${body?.error?.message ?? `HTTP ${response.status}`}`,
        fix: 'The phone number ID does not belong to this app, or the token cannot see it. Check both on the API Setup page.' };
    }
    return { name: 'WhatsApp number', state: 'ok',
      detail: `${body?.verified_name ?? 'unnamed'} · ${body?.display_phone_number ?? 'unknown'} · quality ${body?.quality_rating ?? 'unknown'}` };
  } catch (error) {
    return { name: 'WhatsApp number', state: 'unknown', detail: `could not reach Meta: ${(error as Error).message}` };
  }
}

/**
 * Is the app subscribed to the WhatsApp Business Account?
 *
 * The step everybody misses, because setting the callback URL and
 * subscribing the app are two different screens and only the first one looks
 * like "configuring the webhook". With no subscription, Meta will happily
 * show message payloads in its own test view and deliver nothing at all to
 * this server — which is precisely "I texted twice and got no reply", with
 * the logs showing no inbound traffic to explain it.
 */
async function checkSubscription(config: Config, fetchImpl: typeof globalThis.fetch): Promise<Check> {
  if (!config.whatsapp.token || !config.whatsapp.phoneNumberId) {
    return { name: 'Webhook subscription', state: 'unknown', detail: 'needs a token and a phone number ID first' };
  }
  try {
    const wabaResponse = await fetchImpl(
      `${GRAPH}/${encodeURIComponent(config.whatsapp.phoneNumberId)}?fields=whatsapp_business_account`,
      { headers: { authorization: `Bearer ${config.whatsapp.token}` }, signal: AbortSignal.timeout(12_000) },
    );
    const wabaId = ((await wabaResponse.json().catch(() => null)) as
      { whatsapp_business_account?: { id?: string } } | null)?.whatsapp_business_account?.id;

    if (!wabaId) {
      return { name: 'Webhook subscription', state: 'unknown',
        detail: 'could not read which WhatsApp Business Account this number belongs to',
        fix: 'Check by hand: Meta app → WhatsApp → Configuration.' };
    }

    const subscribed = await fetchImpl(`${GRAPH}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
      headers: { authorization: `Bearer ${config.whatsapp.token}` }, signal: AbortSignal.timeout(12_000),
    });
    const body = (await subscribed.json().catch(() => null)) as
      { data?: { whatsapp_business_api_data?: { name?: string } }[]; error?: { message?: string } } | null;

    if (!subscribed.ok || body?.error) {
      return { name: 'Webhook subscription', state: 'unknown',
        detail: `could not list subscribed apps: ${body?.error?.message ?? `HTTP ${subscribed.status}`}`,
        fix: 'The token may lack whatsapp_business_management permission. That does not mean the subscription is missing — check it by hand.' };
    }

    const apps = body?.data ?? [];
    if (apps.length === 0) {
      return { name: 'Webhook subscription', state: 'bad',
        detail: 'no app is subscribed to this WhatsApp Business Account, so Meta is delivering nothing here',
        fix: 'Meta app → WhatsApp → Configuration → Webhooks: subscribe the app to the account, then subscribe to the "messages" field. Setting the callback URL is a separate step and is not enough on its own.' };
    }
    return { name: 'Webhook subscription', state: 'ok',
      detail: `${apps.length} app${apps.length === 1 ? '' : 's'} subscribed: ${apps.map((a) => a.whatsapp_business_api_data?.name ?? 'unnamed').join(', ')}` };
  } catch (error) {
    return { name: 'Webhook subscription', state: 'unknown', detail: `could not reach Meta: ${(error as Error).message}` };
  }
}

/**
 * Task 008: a scheduler that silently stops is worse than none, because the
 * overdue list keeps looking handled. Red when the last expected day has no
 * run, when a notice failed or was interrupted, or when a final notice's only
 * day passed unsent.
 */
export function collectionsCheck(store: Store, rules: Rules, now: () => Date = () => new Date()): Check {
  const name = 'Loan reminders';
  try {
    const at = now(), today = businessDate(at);
    // Allow the first hour of sending for the first tick; before that, yesterday is the last expected run.
    const expected = businessHour(at) >= SEND_FROM_HOUR + 1 ? today : addBusinessDays(today, -1);
    const collections = new Collections(store, rules, null, { clock: now });
    const scheduler = new CollectionsScheduler(store, collections, now);
    const last = scheduler.lastRun(), ranExpected = scheduler.lastRun(expected);
    const missed = collections.missedFinalNotices().length;
    const review = store.collectionNoticesNeedingReview();
    const problems = [
      !last ? null : !ranExpected ? `no run on ${expected}` : null,
      review ? `${review} notice${review === 1 ? '' : 's'} failed or interrupted` : null,
      missed ? `${missed} final notice${missed === 1 ? '' : 's'} missed` : null,
    ].filter(Boolean);
    return {
      name,
      state: problems.length ? 'bad' : last ? 'ok' : 'unknown',
      detail: last
        ? `last run ${last.at} (${last.day}): ${last.sent} sent, ${last.failed} failed${problems.length ? ` · ${problems.join(' · ')}` : ''}`
        : `no run recorded yet; the first one is after ${SEND_FROM_HOUR}:00 Windhoek time${problems.length ? ` · ${problems.join(' · ')}` : ''}`,
      fix: problems.length
        ? 'Check the Render logs for "collections". A failed notice is never retried automatically: contact the customer yourself. A missed final notice means the loan needs your decision before the item is sold.'
        : undefined,
    };
  } catch (error) {
    return { name, state: 'bad', detail: error instanceof Error ? error.message : String(error), fix: 'The playbook collections section changed; the scheduler needs review.' };
  }
}

function aiCheck(config: Config, store: Store, rules: Rules): Check {
  const key = config.openaiApiKey ?? config.anthropicApiKey;
  if (!key) {
    return { name: 'Valuation model', state: 'bad',
      detail: 'no API key — the website shows no figures and asks the owner instead',
      fix: 'Set OPENAI_API_KEY (or ANTHROPIC_API_KEY) in Render.' };
  }
  const budget = new Budget(store, rules);
  const verdict = budget.check('valuation');
  const report = budget.report();
  const spent = budget.spendByPurpose().map((row) => `${row.purpose} ${dollars(row.microUsd)} (${row.calls} calls)`).join(', ') || 'nothing yet';
  return {
    name: 'Valuation model',
    state: verdict.allowed ? 'ok' : 'bad',
    detail: `${config.openaiApiKey ? 'openai' : 'anthropic'} · ${describeSecret(key)} · ${verdict.reason} · today ${dollars(report.todayMicroUsd)} of ${dollars(report.dailyCeilingMicroUsd)}, month ${dollars(report.monthMicroUsd)} of ${dollars(report.monthlyCeilingMicroUsd)} · spent on: ${spent}`,
    fix: verdict.allowed
      ? undefined
      : 'The spending guard is refusing calls, so no figures appear. The ceilings are in docs/playbook.md section 9 — raise them there, or wait for the window to pass.',
  };
}

/**
 * What the conversation AI did in the last 24 hours, from its own record
 * (`ai_turns`). The question this answers is the one the log could not: the
 * photos arrive — but did the AI read them, and when the customer got the
 * scripted line, why?
 */
export function conversationCheck(config: Config, store: Store, now: Date = new Date()): Check {
  const off = (process.env['CONVERSATION_AI'] ?? '').toLowerCase() === 'off';
  if (!config.openaiApiKey || off) {
    return {
      name: 'Conversation AI', state: 'bad',
      detail: off ? 'switched off with CONVERSATION_AI=off — every reply is scripted' : 'no OPENAI_API_KEY — every reply is scripted, photos are not read, voice notes are refused',
      fix: off ? 'Remove CONVERSATION_AI from Render to turn it back on.' : 'Set OPENAI_API_KEY in Render.',
    };
  }
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  let rows: { input_kind: string; outcome: string; reply_source: string; fallback_reason: string; applied: string }[] = [];
  try {
    rows = store.db.prepare('SELECT input_kind, outcome, reply_source, fallback_reason, applied FROM ai_turns WHERE at >= ?').all(since) as typeof rows;
  } catch { /* table not migrated yet */ }

  const model = process.env['OPENAI_CHAT_MODEL'] ?? 'playbook routine model';
  if (rows.length === 0) {
    return { name: 'Conversation AI', state: 'unknown', detail: `on (${model}) · no customer messages in the last 24 hours` };
  }

  const count = (test: (row: (typeof rows)[number]) => boolean) => rows.filter(test).length;
  const read = count((row) => row.outcome === 'ok');
  const aiReplies = count((row) => row.reply_source === 'ai');
  const images = count((row) => row.input_kind === 'image');
  const imagesRead = count((row) => row.input_kind === 'image' && row.outcome === 'ok' && /"photo":\{/.test(row.applied));
  const voice = count((row) => row.input_kind === 'voice');
  const voiceHeard = count((row) => row.input_kind === 'voice' && row.outcome === 'ok');
  const failed = count((row) => row.outcome === 'error' || row.outcome === 'timeout');
  const refused = count((row) => row.outcome === 'refused');

  const reasons = new Map<string, number>();
  for (const row of rows) {
    if (row.reply_source === 'ai' || !row.fallback_reason) continue;
    const reason = row.fallback_reason.replace(/^asked \S+, next is \S+$/, 'reply asked for a different step').slice(0, 80);
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const top = [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([reason, n]) => `${n}× ${reason}`).join('; ');

  const state: Check['state'] = read === 0 ? 'bad' : failed + refused > rows.length / 2 ? 'bad' : 'ok';
  return {
    name: 'Conversation AI',
    state,
    detail:
      `last 24h: ${rows.length} messages · AI read ${read} · AI wrote ${aiReplies} replies · ` +
      `photos ${imagesRead}/${images} read · voice notes ${voiceHeard}/${voice} heard · ` +
      `${failed} failed · ${refused} stopped by the budget` + (top ? ` · scripted because: ${top}` : ''),
    fix: refused
      ? 'The AI budget in docs/playbook.md section 9 is stopping calls; the agent falls back to scripted replies until it resets.'
      : failed && state === 'bad'
        ? 'Most calls to OpenAI are failing. Check the key and billing at platform.openai.com, and search the Render log for event=ai.understand_failed.'
        : undefined,
  };
}

export function diagnosticsPage(checks: Check[], startedAt: Date): string {
  const badges = { ok: '&check;', bad: '&times;', unknown: '?' } as const;
  const rows = checks
    .map(
      (check) => `<div class="card ${check.state === 'bad' ? 'card-danger' : ''}">
        <h2><span class="diag-badge diag-${check.state}">${badges[check.state]}</span> ${escapeHtml(check.name)}</h2>
        <p class="muted" style="margin-top:var(--space-2);word-break:break-word">${escapeHtml(check.detail)}</p>
        ${check.fix ? `<p style="margin-top:var(--space-3)"><strong>${escapeHtml(check.fix)}</strong></p>` : ''}
      </div>`,
    )
    .join('');

  const broken = checks.filter((c) => c.state === 'bad').length;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Diagnostics — Eppic Pawn Shop</title>
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="dark">
<style>${THEME}
.diag-badge { display:inline-flex; align-items:center; justify-content:center; width:26px; height:26px;
  border-radius:50%; font-size:15px; font-weight:700; margin-right:var(--space-2); vertical-align:middle; }
.diag-ok { background: var(--success); color:#fff; }
.diag-bad { background: var(--danger); color:#fff; }
.diag-unknown { background: var(--bg-tertiary); color: var(--text-secondary); border:1px solid var(--border-subtle); }
</style>
</head>
<body><div class="container">
  <header>
    <span class="label">Eppic Pawn Shop</span>
    <h1>${broken === 0 ? 'Everything checks out' : `${broken} thing${broken === 1 ? '' : 's'} need attention`}</h1>
    <p class="lead">Checked just now. This page is live — it asks Meta about the token each time it loads.</p>
  </header>
  ${rows}
  <p class="muted" style="text-align:center">Running since ${escapeHtml(startedAt.toISOString())}.
  No customer details and no secrets are shown on this page.</p>
</div></body>
</html>`;
}
