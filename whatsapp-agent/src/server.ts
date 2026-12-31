/**
 * The always-on webhook receiver (whatsapp-agent/CLAUDE.md, open question 2).
 *
 * Meta retries a webhook it doesn't get a fast 200 for, so the handler
 * acknowledges first and processes afterwards; duplicate deliveries are already
 * harmless because inbound messages are recorded by their WhatsApp id.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { loadConfig, type Config } from './config.ts';
import { getRules, type Rules } from './playbook/index.ts';
import { Store } from './store/index.ts';
import { AgentRouter, type Valuator } from './router.ts';
import { CloudApiTransport, type WhatsAppTransport } from './whatsapp/transport.ts';
import { parseWebhookPayload, samePhone, verifySignature, verifySubscription } from './whatsapp/webhook.ts';
import { createValuator } from './valuator/index.ts';
import { EvidenceValuator } from './valuator/evidence-valuator.ts';
import { NightlyRefresh } from './valuator/nightly-refresh.ts';
import { Benchmark } from './valuator/benchmark.ts';
import { PhotoRetention } from './store/retention.ts';
import { CollectionsScheduler } from './book/collections-scheduler.ts';
import { MarketResearcher } from './valuator/research.ts';
import { pricesRequest } from './web/prices.ts';
import { clientHash, valueCheckerRequest, visitorChecksPerHour } from './web/value-checker.ts';
import type { ValuationService } from './valuator/service.ts';
import { createBrain, type ConversationBrain } from './brain/index.ts';
import { Budget } from './ai/budget.ts';
import { ContractError } from './store/index.ts';
import { BUSINESS, ContractService, contractErrorPage, signedPage, signingPage } from './contract/index.ts';
import { CustomerDirectory } from './customers/directory.ts';
import { chooseCategoryPage, collectionPage, commonQuestionsPage, landingPage, outcomePage, page, questionsPage, shopPage, signUpPage, visitPage, whatsappAnchor, whatsappHandoffPage } from './web/pages.ts';
import { Sales } from './book/sale.ts';
import { formatAmount } from './money.ts';
import { sameOrigin } from './web/origin.ts';
import { noindexHeaders, searchEnginesRequest } from './web/search-engines.ts';
import { dataDeletionPage, privacyPage, termsPage } from './web/legal.ts';
import { log, logError, logStartupConfiguration, redactPhone, describeSecret } from './log.ts';
import { describeWebhookFields } from './webhook-fields.ts';
import { diagnosticsKey, diagnosticsPage, diagnosticsRequest, runChecks } from './web/diagnostics.ts';
import { checkStorage, looksLikeMountedDisk } from './storage-health.ts';
import { dashboardPage } from './web/dashboard.ts';
import { DashboardQuery } from './dashboard/index.ts';
import { can } from './staff/access.ts';
import { evaluatePrecheck, type PrecheckQuote, whatsappLink } from './web/precheck.ts';
import { PriceMemory } from './valuator/memory.ts';
import { QuoteService, missingPhoneDetails, type ItemQuote } from './valuator/quotes.ts';
import { applicationRequest, beginWebsiteApplication, websiteNonce, websiteCookie, validWebsiteCsrf } from './web/applications.ts';
import { verificationMailer, type VerificationMailer } from './web/email.ts';
import { inspectionRequest } from './inspection/http.ts';
import { TwilioTransport, verifiedTwilioForm, dispatchTwilio } from './whatsapp/twilio.ts';

const STARTED_AT = new Date();

/**
 * Trouble limits (server-trouble.test.ts). Every number here is a *technical*
 * limit, not a business rule: nothing in the playbook says how large a
 * request body may be or how long a deploy may wait. They live here, next to
 * the 5 MB body cap they govern, so they can be changed without editing the
 * handlers that enforce them.
 *
 * - `BODY_LIMIT` — the largest request body readBody accepts (unchanged).
 * - `BODY_INACTIVITY_MS` — how long a body may go quiet before the request is
 *   answered 408 and the socket closed. Without it a body that never finishes
 *   holds its handler, its slot in `inFlight` and — on a deploy — the whole
 *   shutdown open (probed: a single unfinished POST kept `shutdown()` waiting
 *   indefinitely, so Render would have killed the process mid-request).
 * - `SHUTDOWN_GRACE_MS` — how long shutdown waits for work already in flight
 *   (a valuation finishing, a signature being written) before it stops
 *   waiting, closes what remains, and still closes the database. Render's own
 *   termination grace is the ceiling this must fit inside; the host's grace
 *   period must exceed the longest agent task (see the SIGTERM note below).
 *
 * There is deliberately no limit on a whole request: photos over slow mobile
 * data can take minutes, and cutting them off would lose the customer's work.
 */
const BODY_LIMIT = 5_000_000;
const BODY_INACTIVITY_MS = 10_000;
const SHUTDOWN_GRACE_MS = 25_000; // Render allows 30 s by default; a price search takes about 30.

/**
 * `/apply` checks this hour, by visitor hash (`clientHash`, web/value-checker.ts).
 * `prechecks` stores no visitor key — nothing that identifies a visitor — so a
 * check run through `/apply` cannot be counted from the database the way
 * `/value`'s are. These timestamps are that count, in memory: one always-on
 * process, one hour's worth. A restart clears them; the visitor's `/value`
 * checks in the database still count either way, so the shared limit below is
 * never weaker than `/value`'s own.
 */
const applyChecks = new Map<string, number[]>();

/**
 * May this visitor run one more check through `/apply`? The count is theirs
 * across both forms — their `/value` checks in the database in the last hour,
 * plus their `/apply` checks here — against the Value Checker's own hourly
 * limit. Admitted checks are recorded before any valuation runs, so a burst
 * cannot slip two valuations past one limit by arriving together.
 */
function admitApplyCheck(request: IncomingMessage, store: Store, secret: string): boolean {
  const now = new Date();
  const client = clientHash(request, secret, now);
  const hourAgoMs = now.getTime() - 3_600_000;
  for (const [visitor, times] of applyChecks) if (times.at(-1)! <= hourAgoMs) applyChecks.delete(visitor);
  const recent = (applyChecks.get(client) ?? []).filter((at) => at > hourAgoMs);
  const recorded = (store.db.prepare('SELECT COUNT(*) AS n FROM value_checks WHERE client_hash = ? AND at >= ?')
    .get(client, new Date(hourAgoMs).toISOString()) as { n: number }).n;
  if (recorded + recent.length >= visitorChecksPerHour) {
    if (recent.length) applyChecks.set(client, recent);
    return false;
  }
  recent.push(now.getTime());
  applyChecks.set(client, recent);
  return true;
}

/** A request body is how the trouble reached us: too large, too slow, or gone. */
class BodyError extends Error {
  readonly kind: 'too-large' | 'too-slow' | 'aborted';
  constructor(kind: 'too-large' | 'too-slow' | 'aborted', message: string) {
    super(message);
    this.kind = kind;
  }
}

/**
 * The plain, friendly page a customer gets when something goes wrong, in the
 * site's own look (pages.ts `page()` — theme, nav, footer) with a way back.
 *
 * The words are deliberately free of figures, times and promises: they say
 * nothing about when the shop is open, what anything costs, or that anyone
 * has approved anything. What a customer reads here is listed in the test
 * that pins this page, for Lukas to check.
 */
function troublePage(rules: Rules, heading: string, detail: string): string {
  return page(`${heading} | Eppic Pawn Shop`, `
    <header><h1>${heading}</h1></header>
    <div class="card">
      <p class="lead">${detail}</p>
      <a class="btn btn-primary" href="/">Back to the start</a>
      <p class="muted" style="margin-top:var(--space-4)">Or message us on WhatsApp at ${whatsappAnchor(rules.playbook.whatsapp)}.</p>
    </div>`, rules.playbook.whatsapp);
}

/** Says only what is certain: after a fault on our side we do not know what was saved. */
function troubleForStatus(rules: Rules, status: number): string {
  switch (status) {
    case 404: return troublePage(rules, "We can't find that page", 'The link may be old, or there may be a typing mistake.');
    case 405: return troublePage(rules, "We can't find that page", 'Please go back to the start and try from there.');
    case 408: return troublePage(rules, 'That took too long', 'We did not get everything you sent. Please go back and send it again.');
    case 413: return troublePage(rules, 'That was too big', 'We did not get what you sent. Please go back and send something smaller.');
    case 415: return troublePage(rules, 'We could not read that', 'Please go back and use the form on our website.');
    default: return troublePage(rules, 'Something went wrong', 'Sorry, that was our mistake. Please go back and try again, or message us on WhatsApp.');
  }
}

/**
 * What the customer sees for a body that failed. A webhook caller (Meta,
 * Twilio) has no browser to show a page to, so those paths answer in plain
 * text as before; `handleRequest` decides which by route.
 */
function troubleForBodyError(rules: Rules, kind: BodyError['kind']): string {
  switch (kind) {
    case 'too-large': return troubleForStatus(rules, 413);
    case 'too-slow': return troubleForStatus(rules, 408);
    case 'aborted': return troubleForStatus(rules, 500);
  }
}

export interface BuiltServer {
  server: Server;
  store: Store;
  router: AgentRouter;
  contracts: ContractService;
  config: Config;
  /** Drain acknowledged webhook work before a cloud rolling restart. */
  shutdown: () => Promise<void>;
}

export function buildServer(
  config: Config,
  overrides: { transport?: WhatsAppTransport; store?: Store; valuator?: Valuator | null; twilioFetch?: typeof globalThis.fetch; verificationMailer?: VerificationMailer; brain?: ConversationBrain | null } = {},
): BuiltServer {
  const rules = getRules();
  const store =
    overrides.store ??
    new Store(config.dbPath, { mediaDirectory: config.mediaDirectory, mediaKey: config.mediaKey });
  // `shutdown` closes the database, so it must only close one it opened. A
  // caller that passed its own store still owns it — closing that on their
  // behalf is how a test ends up reading from a closed handle.
  const ownsStore = overrides.store === undefined;

  const twilioTransport = config.messagingProvider === 'twilio'
    ? new TwilioTransport(config.twilio ?? (() => { throw new Error('Missing Twilio configuration'); })(), overrides.twilioFetch)
    : undefined;
  const transport =
    overrides.transport ??
    twilioTransport ??
    new CloudApiTransport({ token: config.whatsapp.token, phoneNumberId: config.whatsapp.phoneNumberId });

  const memory = new PriceMemory(store, rules);
  // One budget for every AI call this server makes — valuations, the
  // conversation, photos and voice notes (playbook section 9).
  const budget = new Budget(store, rules);
  // Valuation roadmap phase 1 (approved 10 December 2026): with OpenAI,
  // figures come from researched, linked evidence — never from the model's
  // memory. The Anthropic path is unchanged until it has a researcher.
  const useEvidence = Boolean(config.openaiApiKey) && (config.valuatorProvider ?? '').trim().toLowerCase() !== 'anthropic';
  const valuator =
    overrides.valuator === undefined
      ? useEvidence
        ? new EvidenceValuator(store, rules, new MarketResearcher(config.openaiApiKey!, rules, { budget }), budget)
        : createValuator(
          { openai: config.openaiApiKey, anthropic: config.anthropicApiKey, provider: config.valuatorProvider },
          rules,
          memory,
          budget,
        )
      : overrides.valuator;

  const contracts = new ContractService(store, rules, { baseUrl: config.publicBaseUrl });
  const directory = new CustomerDirectory(store);
  const quotes = new QuoteService(store, rules, valuator, memory);

  // The conversation AI, under the playbook's AI budget (section 9). Without
  // an OpenAI key, or with CONVERSATION_AI=off, replies are the scripted ones.
  const brain = overrides.brain !== undefined
    ? overrides.brain
    : createBrain({ apiKey: config.openaiApiKey, rules, store, budget, ownerName: config.ownerName });

  const router = new AgentRouter({
    brain,
    store,
    rules,
    transport,
    ownerPhone: config.ownerPhone,
    ownerName: config.ownerName,
    valuator: valuator ?? undefined,
    contracts,
    directory,
    quotes,
    publicBaseUrl: config.publicBaseUrl,
  });

  // Spend alerts reach the owner's phone, not just the log (playbook section 9).
  budget.onAlert = (message) => { void router.notifyOwner(message); };

  /**
   * Step 3 of the design: what the "Researching..." state is actually doing.
   *
   * An adjustment Lukas made in the last fortnight beats a fresh estimate —
   * his correction is a fact about what this shop pays, the estimate is a
   * guess. With neither, the customer gets no figure rather than an invented
   * one, and is asked to send it to him.
   */
  const priceIt = async (categorySlug: string, variant: string | null, description: string): Promise<ItemQuote | null> => {
    try {
      return await quotes.quote({ categorySlug, variant, description });
    } catch (error) {
      // A failed estimate is not a failed application: the customer still gets
      // their screening result and the handoff, just without a figure.
      // The reason only, never the upstream's message text: a raw error dump
      // (and even logError, which quotes `error.message`) can carry whatever
      // the upstream echoed back — a name, a phone, an ID number typed into
      // the item field. The constructor name and the input's size are the
      // diagnostic without the personal detail.
      logError('server.valuation_failed', new Error(error instanceof Error ? error.constructor.name : 'non-Error throw'), { descriptionLength: description.length });
      return null;
    }
  };

  const valuationService = valuator instanceof EvidenceValuator ? valuator.service : null;
  // The overnight refresh (valuator/nightly-refresh.ts), only for the engine this
  // server built itself: a test that passes its own valuator gets no timer.
  const benchmark = new Benchmark(store, rules);
  const refresh = valuationService ? new NightlyRefresh(store, valuationService, budget, undefined, () => benchmark.productsNeedingPrices()) : null;
  const stopRefresh = refresh && overrides.valuator === undefined ? refresh.start() : () => {};
  // Enquiry photos deleted once the enquiry has ended (store/retention.ts) —
  // only on a database this server opened itself, never a test's.
  const stopRetention = ownsStore && store.media ? new PhotoRetention(store, rules).start() : () => {};
  // Loan reminders and final notices (task 008, book/collections-scheduler.ts),
  // through the router's delivery path so a failure reaches the owner. Only on a
  // database this server opened itself: a test's store gets no timer.
  const stopCollections = ownsStore ? new CollectionsScheduler(store, router.collections).start() : () => {};
  // Visit reminders (process spec 01, the reminder plan) — same rule: never on a test's store.
  const stopVisitReminders = ownsStore ? router.visitReminders.start() : () => {};
  const inFlight = new Set<Promise<void>>();
  const openSockets = new Set<import('node:net').Socket>();
  const mailer = overrides.verificationMailer ?? verificationMailer(config);
  const server = createServer((request, response) => {
    const work = handleRequest(request, response, config, router, contracts, store, priceIt, twilioTransport, mailer, valuationService, refresh).catch((error) => {
      // The log holds the reason, never a stack or a body (log.ts). A body
      // failure is a *client* stop — too large, too slow, gone — answered in
      // kind below; anything else is this server's fault and says so.
      if (error instanceof BodyError) {
        const status = error.kind === 'too-large' ? 413 : error.kind === 'too-slow' ? 408 : 500;
        log('server.body_failed', { status, reason: error.kind });
        if (!response.headersSent && !response.destroyed) {
          // Webhook callers have no browser: they keep the short plain answer
          // they have always had (and Meta retries a non-200, so a 413/408
          // there is a signal, not a page). A browser gets the house page.
          if (isMachineRoute(request.url ?? '/')) respond(response, status, status === 413 ? 'Payload too large' : status === 408 ? 'Request timeout' : 'Internal error');
          else respondHtml(response, status, troubleForBodyError(getRules(), error.kind));
        }
        return;
      }
      logError('server.request_failed', error, { method: request.method ?? '(none)', path: loggedPath(pathOf(request.url ?? '/')) });
      if (!response.headersSent && !response.destroyed) respondHtml(response, 500, troubleForStatus(getRules(), 500));
    });
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work));
  });
  // Tracked so shutdown can close what is left after the grace period —
  // `server.close()` alone waits forever on a socket whose body never arrives.
  server.on('connection', (socket) => {
    openSockets.add(socket);
    socket.on('close', () => openSockets.delete(socket));
  });

  let shuttingDown: Promise<void> | null = null;
  const shutdown = (): Promise<void> => {
    // Idempotent: a second SIGTERM (or a test calling twice) gets the same drain.
    shuttingDown ??= (async () => {
      stopRefresh();
      stopRetention();
      stopCollections();
      stopVisitReminders();
      // Stop accepting; in-flight responses finish on their own sockets.
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      // Work in progress must finish or be safely repeatable: schedulers are
      // stopped above and every mutating handler records before it replies,
      // so finishing what is already running is the safe side. But the wait
      // is bounded — after the grace period we close what is left (a body
      // that never arrived cannot be finished by anyone) rather than hold
      // the deploy, and the database still closes cleanly below.
      const drained = Promise.allSettled([...inFlight]).then(() => 'drained' as const);
      const waited = new Promise<'grace-expired'>((resolve) => {
        const timer = setTimeout(() => resolve('grace-expired'), SHUTDOWN_GRACE_MS);
        timer.unref();
      });
      const outcome = await Promise.race([drained, waited]);
      if (outcome === 'grace-expired') {
        log('server.shutdown_grace_expired', { graceMs: SHUTDOWN_GRACE_MS, inFlight: inFlight.size, openSockets: openSockets.size });
        for (const socket of openSockets) socket.destroy();
        await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1_000))]);
        // The handlers those sockets belonged to now settle as aborted; give
        // them a moment to observe it, then stop waiting either way.
        await Promise.race([Promise.allSettled([...inFlight]), new Promise((resolve) => setTimeout(resolve, 1_000))]);
      } else {
        // The answers are written, but a slow phone may still be receiving one:
        // close the idle connections now and the rest shortly after.
        server.closeIdleConnections();
        await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 2_000))]);
        for (const socket of openSockets) socket.destroy();
        await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1_000))]);
      }
      if (ownsStore) store.close();
    })();
    return shuttingDown;
  };
  return { server, store, router, contracts, config, shutdown };
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  config: Config,
  router: AgentRouter,
  contracts: ContractService,
  store: Store,
  priceIt: (categorySlug: string, variant: string | null, description: string) => Promise<ItemQuote | null>,
  twilioTransport?: TwilioTransport,
  mailer?: VerificationMailer,
  valuationService: ValuationService | null = null,
  refresh: NightlyRefresh | null = null,
): Promise<void> {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
  const rules = getRules();

  if (await applicationRequest(request, response, url, store, rules, config.publicBaseUrl, mailer, (id) => router.applicationSubmitted(id))) return;
  if (await pricesRequest(request, response, url, store, rules, config.publicBaseUrl, refresh)) return;
  if (await valueCheckerRequest(request, response, url, {
    store, rules, publicBaseUrl: config.publicBaseUrl,
    service: valuationService,
    secret: config.whatsapp.appSecret || config.publicBaseUrl,
    startApplication: (res, precheckId, option, phone) => openSignUp(res, store, rules, precheckId, option, phone),
    notifyOwner: (reviewId) => router.valueReviewOpened(reviewId),
  })) return;

  if (await inspectionRequest(request, response, url, store, rules, readBody, respondHtml, (jobId) => {
    // Fire and forget: the inspector's page must not wait on WhatsApp, and a
    // send that fails is logged by the router's own error path.
    void router.inspectionSubmitted(jobId);
  })) return;

  // One link that says what is wrong, for an operator holding a phone rather
  // than a shell. Answers 404 unless EPPIC_DIAGNOSTICS_KEY is set and the
  // path carries it, so it does not exist unless it was turned on.
  if (request.method === 'GET' && diagnosticsRequest(url.pathname)) {
    const checks = await runChecks(config, store, rules);
    return respondHtml(response, 200, diagnosticsPage(checks, STARTED_AT));
  }

  if (request.method === 'GET' && url.pathname === '/health') {
    return respond(response, 200, 'ok');
  }

  if (searchEnginesRequest(request, response, url, config.publicBaseUrl)) return;

  if (url.pathname === '/webhooks/twilio' && request.method === 'POST' && twilioTransport && config.twilio) {
    if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/x-www-form-urlencoded') {
      return respond(response, 415, 'Expected form-encoded webhook');
    }
    // Use configured public origin, NEVER Host/X-Forwarded-* supplied by callers.
    const signature = request.headers['x-twilio-signature'];
    let rawTwilio: Buffer;
    try { rawTwilio = await readBody(request); }
    catch (error) { if (respondBodyError(request, response, error)) return; throw error; }
    const form = verifiedTwilioForm(rawTwilio.toString('utf8'),
      typeof signature === 'string' ? signature : undefined,
      `${config.publicBaseUrl}${url.pathname}${url.search}`, config.twilio.authToken);
    if (!form) return respond(response, 401, 'Invalid signature');
    if (store.db.prepare('SELECT 1 FROM twilio_receipts WHERE message_id = ?').get(form['MessageSid'] ?? '')) {
      response.writeHead(200, { 'content-type': 'text/xml' }); response.end('<Response/>'); return;
    }
    let event;
    try { event = await twilioTransport.inbound(form); }
    catch (error) {
      const status = error instanceof Error && 'status' in error && error.status === 400 ? 400 : 503;
      return respond(response, status, 'Inbound verification unavailable or invalid');
    }
    // Always-on process, not a serverless handler. Reserve before the first await
    // in router.handle so simultaneous retries cannot repeat owner commands.
    const processing = dispatchTwilio(store.db, event, (inbound) => router.handle(inbound));
    response.writeHead(200, { 'content-type': 'text/xml' }); response.end('<Response/>');
    await processing;
    return;
  }

  if (url.pathname === '/webhook' && config.messagingProvider === 'twilio') {
    // Was a silent 404 and is the first thing to suspect when Meta reports
    // delivering messages that never appear in the logs.
    log('webhook.wrong_provider', {
      status: 404,
      provider: config.messagingProvider,
      problem: 'MESSAGING_PROVIDER is twilio, so Meta Cloud API webhooks are not served here',
    });
    return respond(response, 404, 'Not found');
  }

  // --- the public website (architecture step 6) ---------------------------
  if (request.method === 'GET' && url.pathname === '/') {
    return respondHtml(response, 200, landingPage(rules, config.publicBaseUrl));
  }
  if (request.method === 'GET' && url.pathname === '/questions') {
    return respondHtml(response, 200, commonQuestionsPage(rules));
  }
  if (request.method === 'GET' && url.pathname === '/visit') {
    return respondHtml(response,200,visitPage(rules,url.searchParams.get('type')==='home'));
  }

  // The shop. `sellableItems()` returns authorisations Lukas has approved and
  // staff have photographed — never an item still under loan. See the comment
  // on `shopPage`; the filtering is in the query, not in the page.
  if (request.method === 'GET' && url.pathname === '/shop') {
    const stock = new Sales(store, rules).sellableItems().map((sale) => ({
      description: sale.description,
      priceCents: sale.listed_price_cents,
      // The same four characters staff and Lukas quote at each other about
      // this item, so a customer asking about it names something findable.
      reference: sale.id.slice(0, 4).toUpperCase(),
    }));
    return respondHtml(response, 200, shopPage(stock, rules.playbook.whatsapp));
  }

  // Collection: fee and size ceiling read from the playbook, not from here.
  if (request.method === 'GET' && url.pathname === '/collection') {
    return respondHtml(response, 200, collectionPage(rules));
  }

  // --- the public legal pages ---------------------------------------------
  //
  // Required before Meta will publish the app. Deliberately placed with the
  // landing page and above every authenticated route: they must answer for a
  // reviewer who holds no credential, and they must never be reachable only
  // behind a token.
  //
  // Nothing on them is customer data, so there is nothing here to protect.
  if (request.method === 'GET' && url.pathname === '/privacy') {
    return respondHtml(response, 200, privacyPage(rules));
  }
  if (request.method === 'GET' && url.pathname === '/terms') {
    return respondHtml(response, 200, termsPage(rules));
  }
  if (request.method === 'GET' && url.pathname === '/data-deletion') {
    return respondHtml(response, 200, dataDeletionPage(rules));
  }

  // --- the staff dashboard ------------------------------------------------
  //
  // Reached with a signed link, which is how a phone with no login identifies
  // the person holding it. An unknown token and a revoked one are deliberately
  // indistinguishable from outside: both get the same 404 as a URL that was
  // never a route, so the page cannot be found by guessing.
  const staffLink = /^\/staff\/([A-Za-z0-9_-]{20,64})\/?$/.exec(url.pathname);
  if (request.method === 'GET' && staffLink) {
    const user = store.staffByToken(staffLink[1]!);
    if (!user || !can(user, 'book.chase')) return respond(response, 404, 'Not found');

    const dashboard = new DashboardQuery(store, rules).read();
    return respondHtml(response, 200, dashboardPage(dashboard, user.name, can(user, 'book.totals'), can(user, 'inspections.work') ? `/staff/${staffLink[1]!}/inspections` : undefined).replace('<h1>Today</h1>', `<h1>Today</h1><a href="/staff/${staffLink[1]!}/applications">Website applications</a> · <a href="/staff/${staffLink[1]!}/prices">Prices</a>`));
  }

  // Process review T2: the Value Checker is the one way to a figure. Old
  // /apply links, bookmarks and shared URLs still land somewhere useful.
  if (request.method === 'GET' && url.pathname === '/apply') {
    const wanted = url.searchParams.get('category');
    if (wanted && !rules.category(wanted)) {
      // Not "we don't take that" — whether the shop takes something is
      // Lukas's call, not the website's (playbook section 2). The page offers
      // the five it can price now and the number where he gets asked.
      return respondHtml(
        response,
        404,
        chooseCategoryPage(rules, `We don't normally take ${wanted}, but it isn't an automatic no.`),
      );
    }
    response.writeHead(303, { ...noindexHeaders(), location: wanted ? `/value?category=${encodeURIComponent(wanted)}` : '/value', 'cache-control': 'no-store' });
    response.end();
    return;
  }

  if (request.method === 'POST' && url.pathname === '/apply') {
    if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return respondTroublePage(response, rules, 415);
    // No page starts here any more (GET /apply redirects to /value), but an
    // open tab can still post. It runs a valuation — possibly a paid one — so
    // it takes the Value Checker's own protection: same-origin only, and the
    // same hourly limit per visitor.
    if (!sameOrigin(request, config.publicBaseUrl)) {
      return respondHtml(response, 403, page('Not allowed | Eppic Pawn Shop', `
        <header><h1>Please use the form on our website</h1></header>
        <div class="card">
          <p class="lead">You can check what your item is worth on our Value Checker.</p>
          <a class="btn btn-primary" href="/value">Value Checker</a>
        </div>`, rules.playbook.whatsapp));
    }
    // No credentials or personal data on the anonymous estimate endpoint.
    let applyRaw: Buffer;
    try { applyRaw = await readBody(request); }
    catch (error) { if (respondBodyError(request, response, error)) return; throw error; }
    const form = new URLSearchParams(applyRaw.toString('utf8'));
    const answers = Object.fromEntries([...form.entries()].filter(([key]) => !['category', 'variant', 'description', 'details_asked'].includes(key)));

    const category = rules.category(form.get('category') ?? '');
    const description = (form.get('description') ?? '').trim();
    const variant = form.get('variant');
    if (!category || !description || description.length > 160 || (variant && !rules.variantsFor(category.slug).some(v => v.variant === variant))) {
      return respondHtml(response, 400, chooseCategoryPage(rules, 'Please choose a category and add an item description of up to 160 characters.'));
    }

    // Over the visitor's hourly limit — the same one /value enforces — no
    // valuation runs and no precheck is written. The customer is sent to the
    // Value Checker, which is where checks start now. The secret is the same
    // one /value's visitor hash is keyed with, so both forms count one visitor.
    if (!admitApplyCheck(request, store, config.whatsapp.appSecret || config.publicBaseUrl)) {
      return respondHtml(response, 429, page('Slow down | Eppic Pawn Shop', `
        <header><h1>That's a lot of checks</h1></header>
        <div class="card">
          <p class="lead">You've checked a lot of items in a short time. Please try again in an hour.</p>
          <a class="btn btn-primary" href="/value">Value Checker</a>
          <p class="muted" style="margin-top:var(--space-4)">Or message us on WhatsApp at ${whatsappAnchor(rules.playbook.whatsapp)}.</p>
        </div>`, rules.playbook.whatsapp));
    }

    const missing = missingPhoneDetails(description);
    if (category && description.trim() && missing.length) {
      return respondHtml(response, 200, questionsPage(rules, category, form.get('variant'),
        [],
        { description, answers, error: `Before estimating this item, please add its ${missing.join(' and ')}.` }));
    }

    // The loader represents a model estimate, not live market retrieval. Lukas's own
    // recent adjustment for this kind of item wins over a fresh estimate
    // (playbook section 3); a valuation only happens if there is none.
    const appraised = category ? await priceIt(category.slug, form.get('variant'), description) : null;

    // Phase 3: the Value Checker's gate, here too. A figure reaches the
    // public only when its category has passed its accuracy test and Lukas
    // has cleared it, and the item's own appraisal passes (quotes.ts,
    // PublicGate). Otherwise our team values it, as for an item the engine
    // could not price. The engine's own figure is not lost: it still sizes
    // the proof of purchase asked for, and every internal figure is
    // unchanged.
    const gate = appraised?.publicGate;
    if (appraised && gate && !gate.allowed && gate.missing.length > 0 && !form.get('details_asked')) {
      // In a cleared category, the only thing missing is something the
      // customer knows. Ask once; a second submission goes on without.
      return respondHtml(response, 200, questionsPage(rules, category, form.get('variant'), [], {
        description, answers, detailsAsked: true,
        error: `To give you an estimate, please add the ${gate.missing.join(', ')} to the description. Or carry on without it, and our team will value it.`,
      }));
    }
    const quote = appraised && gate?.allowed ? appraised : null;
    if (appraised && !quote) log('apply.figure_withheld', { category: category.slug, reasons: gate?.reasons.join('; ') ?? 'no gate' });

    const outcome = evaluatePrecheck(rules, {
      phase: 'estimate',
      category: form.get('category') ?? '',
      variant: form.get('variant'),
      description,
      answers: {},
      quote,
      marketValueCents: appraised?.marketValueCents ?? null,
      withheld: Boolean(appraised && !quote),
    });

    const precheckId = category
      ? store.recordPrecheck({
          categorySlug: category.slug,
          variant: form.get('variant'),
          description,
          answers: outcome.answers,
          status: outcome.status,
          loanCents: outcome.quote?.loanCents ?? null,
          buyNowCents: outcome.quote?.buyNowCents ?? null,
        })
      : undefined;

    // The engine's market value, shown or not: it decides which proof of
    // purchase to ask for, never a figure on the page.
    if (precheckId) store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(appraised?.marketValueCents ?? null, precheckId);
    return respondHtml(response, 200, outcomePage(outcome, rules.playbook.whatsapp, rules.playbook.ownerLabel, precheckId));
  }

  // --- choosing a figure, and only then signing up ------------------------
  //
  // Lukas, 24 November 2026: "Somebody must only sign up after they choose
  // the amounts. After the evaluator runs and gives numbers, after they
  // choose the number, then they must sign up to continue."
  //
  // Two posts land here. The first carries a choice and gets the form; the
  // second carries the details and records the lead. Nothing is asked of
  // anybody who only wanted to know what their phone is worth.
  if (request.method === 'POST' && url.pathname === '/continue') {
    // One customer's step: the sign-up page, its refusals and its plain-word
    // errors all answer with `X-Robots-Tag: noindex` (see `respondPrivate`).
    const privateRespond = (status: number, body: string) => respondPrivate(response, status, body);
    const privateHtml = (status: number, body: string) => respondHtmlPrivate(response, status, body);
    if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return privateHtml(415, troubleForStatus(rules, 415));
    // no-referrer can make a same-site browser form send Origin: null.
    // The details post always requires the unpredictable intake CSRF cookie.
    if (!sameOrigin(request, config.publicBaseUrl)) return privateRespond(403, 'Invalid origin');
    let continueRaw: Buffer;
    try { continueRaw = await readBody(request); }
    catch (error) { if (respondBodyError(request, response, error)) return; throw error; }
    const form = new URLSearchParams(continueRaw.toString('utf8'));
    const precheckId = form.get('precheck') ?? '';
    if (!['pawn','sell'].includes(form.get('option') ?? '')) return privateRespond(400, 'Invalid option');
    const option = form.get('option') === 'sell' ? 'sell' : 'pawn';

    if (form.get('step') !== 'details') return openSignUp(response, store, rules, precheckId, option);

    const signUp = signUpFor(store, rules, precheckId, option);
    if ('status' in signUp) return privateHtml(signUp.status, signUp.html);
    const { itemLabel, amountCents } = signUp;

    if (!validWebsiteCsrf(request, form.get('csrf') ?? '')) return privateRespond(403, 'Invalid form token');
    const email = (form.get('email') ?? '').trim();
    const name = (form.get('name') ?? '').trim();
    const phone = (form.get('phone') ?? '').trim();
    const problem = !name || name.length > 120
      ? 'Please tell us your name.'
      : !/^[\d\s+()-]{7,24}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ''))
        ? "That doesn't look like a phone number. Please type it like this: 081 123 4567."
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254
          ? 'Please enter your email address.'
          : null;
    if (problem) {
      return privateHtml(200, signUpPage(itemLabel, precheckId, option, amountCents, rules.playbook.whatsapp, problem).replace('name="step" value="details">', `name="step" value="details"><input type="hidden" name="csrf" value="${form.get('csrf')}">`));
    }

    // Without an email sender the private application cannot exist, and a
    // 503 at this point throws away a customer who has already chosen a
    // figure and given their number. Hand off to WhatsApp instead, which is
    // how the shop worked before the website and is still where every
    // decision is made. No documents, no private page, and the email is not
    // stored: it was collected for a verification that will not happen.
    if (!mailer) {
      store.claimPrecheck(precheckId, { option, amountCents, name, phone });
      const text = `Hello, I am ${name.trim()}. I would like to ${option === 'pawn' ? 'pawn' : 'sell'} my ${itemLabel}. The website estimated about ${formatAmount(amountCents)}.`;
      log('application.whatsapp_handoff', { option, reason: 'no email sender configured' });
      return privateHtml(200, whatsappHandoffPage(
        name, option, amountCents, whatsappLink(rules.playbook.whatsapp, text),
        rules.playbook.whatsapp, rules.playbook.ownerLabel));
    }

    await beginWebsiteApplication(store, response, { precheckId, option, amountCents, name, phone, email }, config.publicBaseUrl, mailer);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/webhook') {
    const result = verifySubscription(url.searchParams, config.whatsapp.verifyToken);
    // Logged on both outcomes. A failed handshake is the one thing Meta shows
    // you itself; a *succeeded* one is how you know the URL and token are
    // right and the problem is somewhere later.
    log('webhook.handshake', {
      ok: result.status === 200,
      status: result.status,
      mode: url.searchParams.get('hub.mode'),
      tokenSent: describeSecret(url.searchParams.get('hub.verify_token')),
      tokenConfigured: describeSecret(config.whatsapp.verifyToken),
    });
    return respond(response, result.status, result.body);
  }

  if (request.method === 'POST' && url.pathname === '/webhook') {
    let rawBody: Buffer;
    try { rawBody = await readBody(request); }
    catch (error) { if (respondBodyError(request, response, error)) return; throw error; }
    const signature = request.headers['x-hub-signature-256'] as string | undefined;

    // Logged before anything can reject it, so the log answers "did it
    // arrive?" independently of what happened next.
    log('webhook.received', {
      bytes: rawBody.length,
      hasSignature: Boolean(signature),
      contentType: String(request.headers['content-type'] ?? '(none)'),
    });

    if (!verifySignature(rawBody, signature, config.whatsapp.appSecret)) {
      // No part of either digest is logged. The causes are a secret from a
      // different Meta app, an empty variable the host accepted, or something
      // in front of the server altering the body — and the byte count plus
      // the secret's length separate those without revealing anything.
      log('webhook.signature', {
        ok: false,
        status: 401,
        reason: !signature ? 'no x-hub-signature-256 header' : 'digest did not match the app secret',
        bytes: rawBody.length,
        appSecret: describeSecret(config.whatsapp.appSecret),
      });
      return respond(response, 401, 'Invalid signature');
    }
    log('webhook.signature', { ok: true });

    let events;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
      events = parseWebhookPayload(parsed);
    } catch (error) {
      logError('webhook.parse_failed', error, { status: 400, bytes: rawBody.length });
      return respond(response, 400, 'Malformed payload');
    }

    // Zero events is the quiet case that looks like a bug and is not: Meta
    // also delivers delivery receipts and read receipts on this hook, and
    // those legitimately produce nothing to answer. Naming the fields present
    // is what distinguishes "a status update arrived" from "a message arrived
    // and we failed to understand it".
    log('webhook.parsed', {
      events: events.length,
      fields: describeWebhookFields(parsed),
    });

    // Acknowledge before doing the work, or Meta will redeliver.
    respond(response, 200, 'ok');
    log('webhook.responded', { status: 200, events: events.length });

    for (const event of events) {
      const fromOwner = samePhone(event.from, config.ownerPhone);
      log('webhook.routing', {
        to: fromOwner ? 'owner' : 'customer',
        from: redactPhone(event.from),
        type: event.type,
        textLength: event.text?.length ?? 0,
        hasMedia: Boolean(event.mediaId),
      });

      // Previously uncaught. After the 200 has been sent, a throw here became
      // an unhandled rejection with nothing tying it to the message that
      // caused it — which is the shape of "the agent does not respond".
      try {
        await router.handle(event);
        log('webhook.handled', { from: redactPhone(event.from), to: fromOwner ? 'owner' : 'customer' });
      } catch (error) {
        logError('webhook.handler_failed', error, {
          from: redactPhone(event.from),
          to: fromOwner ? 'owner' : 'customer',
          type: event.type,
        });
      }
    }
    return;
  }

  // --- the customer's signing page ---------------------------------------
  // The token in the link is the only credential, so the page is never cached
  // and never framed.
  const signing = /^\/c\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
  if (signing && (request.method === 'GET' || request.method === 'POST')) {
    const token = signing[1]!;

    if (request.method === 'GET') {
      try {
        const contract = contracts.openForSigning(token);
        if (contract.status === 'signed') {
          return respondHtmlPrivate(response, 200, signedPage(contract, rules.playbook.whatsapp));
        }
        // Nothing to sign until the item is here. Told on the page rather
        // than only on submit, so a customer who opens the link at home
        // learns it before filling anything in (playbook section 7).
        if (!store.item(contract.item_id)?.received_at) {
          return respondHtmlPrivate(response, 200, contractErrorPage(
            'Your agreement is ready, but it can only be signed at the shop, once the item is with us. '
              + `Bring it in to ${BUSINESS.tradingAs} and you can sign on this same link while you are there.`,
            rules.playbook.whatsapp,
          ));
        }
        return respondHtmlPrivate(response, 200, signingPage(contract));
      } catch (error) {
        return respondHtmlPrivate(response, 404, contractErrorPage(messageFor(error), rules.playbook.whatsapp));
      }
    }

    let signRaw: Buffer;
    try { signRaw = await readBody(request); }
    catch (error) { if (respondBodyError(request, response, error)) return; throw error; }
    const form = new URLSearchParams(signRaw.toString('utf8'));
    try {
      const signed = contracts.sign(token, {
        name: form.get('name') ?? '',
        idNumber: form.get('idNumber') ?? '',
        signatureDataUrl: form.get('signature') ?? '',
      });
      // Tell Lukas and the customer, but never fail the signature because a
      // WhatsApp message did not go out — the contract is already signed.
      router.announceSignature(signed).catch((error) => logError('server.signature_announce_failed', error));
      return respondHtmlPrivate(response, 200, signedPage(signed.contract, rules.playbook.whatsapp));
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      const contract = contracts.openForSigning(token);
      return respondHtmlPrivate(response, 400, signingPage(contract, { error: messageFor(error) }));
    }
  }

  respondTrouble(request, response, rules, url.pathname);
}

/** The path only — never the query: a query can carry a token or a phone number. */
function pathOf(rawUrl: string): string {
  try { return new URL(rawUrl, 'http://localhost').pathname; } catch { return '(unparseable)'; }
}

/**
 * What the log may hold of a path: its first part only. In /c/TOKEN,
 * /staff/TOKEN and /value/ID the rest is itself the key to a private page.
 */
function loggedPath(pathname: string): string {
  const [first = '', ...rest] = pathname.split('/').slice(1);
  return rest.some(Boolean) ? `/${first}/…` : `/${first}`;
}

/** Routes answered to a machine (Meta/Twilio): short plain text, never a page. */
function isMachineRoute(rawUrl: string): boolean {
  const path = pathOf(rawUrl);
  return path === '/webhook' || path === '/webhooks/twilio' || path === '/health';
}

/**
 * What a known path with the wrong method, and an unknown path alike, get:
 * the right status, the site's own page for a browser, plain text for a
 * webhook caller. A 405 names what *is* allowed, which is the one useful
 * thing a wrong-method caller can be told. The path is logged without its
 * query (a query can carry a token); query *keys* are counted, never values.
 */
function respondTrouble(request: IncomingMessage, response: ServerResponse, rules: Rules, pathname: string): void {
  const allowed = methodsFor(pathname);
  const status = allowed ? 405 : 404;
  log('server.trouble', {
    status,
    method: request.method ?? '(none)',
    path: loggedPath(pathname),
    ...(allowed ? { allow: allowed.join(',') } : {}),
  });
  if (pathname === '/staff' || pathname.startsWith('/staff/')) {
    // Indistinguishable from an unknown path, on purpose (see the dashboard
    // route above): a guessed token must not learn that it guessed a shape
    // the site recognises. Plain text, no page, exactly as before.
    return respond(response, 404, 'Not found');
  }
  if (allowed) response.setHeader('allow', allowed.join(', '));
  if (isMachineRoute(pathname)) return respond(response, status, status === 405 ? 'Method not allowed' : 'Not found');
  respondHtml(response, status, troubleForStatus(rules, status));
}

/**
 * The methods each known path in *this* file answers. Sub-handlers
 * (applications, prices, value checker, inspections) own their method
 * answers already — most reply 405 or fall through to here — so this list
 * covers only the routes dispatched below. `null` means "not a route here".
 */
function methodsFor(pathname: string): string[] | null {
  switch (pathname) {
    case '/': case '/visit': case '/questions': case '/shop': case '/collection':
    case '/privacy': case '/terms': case '/data-deletion': case '/apply':
    case '/health': case '/webhook':
      return pathname === '/apply' || pathname === '/webhook' ? ['GET', 'POST'] : ['GET'];
    case '/staff': return ['GET'];
    case '/continue': return ['POST'];
    case '/webhooks/twilio': return ['POST'];
    default:
      if (/^\/staff\/[A-Za-z0-9_-]{20,64}\/?$/.test(pathname)) return ['GET'];
      if (/^\/c\/[A-Za-z0-9_-]+$/.test(pathname)) return ['GET', 'POST'];
      return null;
  }
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

/**
 * What the sign-up form needs for a stored estimate, or the page that
 * explains why there is none. Shared by both ways in: the old estimate page's
 * Pawn / Sell buttons (POST /continue) and the Value Checker's (process
 * review T2), so the floor and the stale-estimate answer are the same.
 */
function signUpFor(store: Store, rules: Rules, precheckId: string, option: 'pawn' | 'sell'):
  { itemLabel: string; amountCents: number } | { status: number; html: string } {
  const precheck = store.precheck(precheckId);
  // An unknown id is a stale tab or a hand-made request, not an error worth
  // explaining. Back to the start, where a real estimate can be made.
  if (!precheck) {
    // Logged, because one of these is a customer returning to a stale tab
    // and a stream of them is the database being emptied underneath the
    // site. Told apart only by how often it happens, so it has to be
    // counted somewhere. No id is logged: it identifies one visitor's
    // session.
    log('precheck.missing', { reason: 'no stored estimate for the id submitted' });
    return { status: 404, html: chooseCategoryPage(rules, 'That estimate is too old. Here are the five kinds of items we price.') };
  }

  const category = rules.category(precheck.category_slug);
  const itemLabel = precheck.description.trim() || (category?.label ?? 'item').replace(/\s*\(.*\)$/, '');

  // Read back from the server's own record, never from the form: a hidden
  // field is whatever the browser says it is, and a forged post would file a
  // lead at an invented figure.
  const amountCents = (option === 'sell' ? precheck.quote_buy_now_cents : precheck.quote_loan_cents) ?? 0;

  // Enforce the existing floor for priced items. An unpriced application
  // remains a manual-review enquiry, never a zero-rand offer.
  if (precheck.quote_loan_cents !== null && (precheck.quote_loan_cents <= 0 || precheck.quote_loan_cents < rules.playbook.loanSizing.minimumLoanCents)) {
    // Not "expired" — the estimate is fine, the item is simply under the
    // playbook's floor. Telling somebody their estimate expired when the
    // real answer is "too small for us" sends them round the loop again to
    // be refused in the same place.
    return { status: 404, html: chooseCategoryPage(rules,
      `We don't give loans under ${formatAmount(rules.playbook.loanSizing.minimumLoanCents)}. A small loan is as much work as a big one. If you have something worth more, we'd be glad to look at it.`) };
  }
  return { itemLabel, amountCents };
}

/** The contact-details form for a chosen option, with its CSRF cookie. */
function openSignUp(response: ServerResponse, store: Store, rules: Rules, precheckId: string, option: 'pawn' | 'sell', phone?: string): void {
  const signUp = signUpFor(store, rules, precheckId, option);
  if ('status' in signUp) return respondHtmlPrivate(response, signUp.status, signUp.html);
  const csrf = websiteNonce();
  response.setHeader('set-cookie', websiteCookie('__Host-eppic-intake', csrf));
  // The WhatsApp number given while the figure was reviewed, reused (playbook section 12, step 4).
  respondHtmlPrivate(response, 200, signUpPage(signUp.itemLabel, precheckId, option, signUp.amountCents, rules.playbook.whatsapp, undefined, phone).replace('name="step" value="details">', `name="step" value="details"><input type="hidden" name="csrf" value="${csrf}">`));
}

function respondHtml(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    // Everything this app serves is either a contract or a form: never cached.
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'",
  });
  response.end(body);
}

/**
 * `respondHtml` for a page that belongs to one customer: the same headers,
 * plus `X-Robots-Tag: noindex` (`web/search-engines.ts`). Used for the
 * signing pages and `/continue`'s answers, so a shared link cannot become
 * a search result under the customer's own words. Public pages keep going
 * through `respondHtml` and stay indexable.
 */
function respondHtmlPrivate(response: ServerResponse, status: number, body: string): void {
  response.setHeader('x-robots-tag', noindexHeaders()['x-robots-tag']);
  respondHtml(response, status, body);
}

/** `respond` for one customer's page: a plain refusal still says noindex. */
function respondPrivate(response: ServerResponse, status: number, body: string): void {
  response.setHeader('x-robots-tag', noindexHeaders()['x-robots-tag']);
  respond(response, status, body);
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    // A body may go quiet mid-send (a stalled phone, a half-open socket). The
    // timer is reset on every chunk: what is punished is silence, not size or
    // total time. Cleared on settle so it cannot fire into a finished request.
    let timer: NodeJS.Timeout | undefined;
    const arm = (): void => {
      if (timer) clearTimeout(timer);
      // NOT unref'd: during a deploy this timer may be the only thing that
      // can settle the read, and an unref'd timer lets the process (or a
      // test's event loop) treat the wait as over. It is cleared on settle,
      // so it can never outlive the request it guards.
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new BodyError('too-slow', `request body stalled after ${size} bytes`));
        // `request.destroy()` with no error destroys the underlying socket
        // too, before the 408 the caller is about to be written can flush.
        // Pause instead (as the too-large path does): the handler answers,
        // the response ends the socket, and nothing more is read.
        request.pause();
      }, BODY_INACTIVITY_MS);
    };
    const settle = (action: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      action();
    };
    arm();
    request.on('data', (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        settle(() => reject(new BodyError('too-large', `request body over ${BODY_LIMIT} bytes`)));
        // Destroying the request also destroys the response socket before any
        // answer can be written — the caller used to see a dropped connection
        // ("fetch failed"), never a 413. Pause and drain instead: stop
        // reading, answer, then let the socket close on the response.
        request.pause();
        return;
      }
      chunks.push(chunk);
      arm();
    });
    request.on('end', () => settle(() => resolve(Buffer.concat(chunks))));
    request.on('error', (error) => settle(() => reject(error instanceof BodyError ? error : new BodyError('aborted', 'request body aborted'))));
    request.on('aborted', () => settle(() => reject(new BodyError('aborted', 'request body aborted'))));
  });
}

/**
 * A body read that failed, answered for the caller it came from: a browser
 * gets the house page; a webhook (Meta/Twilio) keeps its plain short answer.
 * Used where readBody is awaited inside a handler whose own catch would
 * otherwise turn the failure into a 500 — or, worse, leave the socket open.
 */
function respondBodyError(request: IncomingMessage, response: ServerResponse, error: unknown): boolean {
  if (!(error instanceof BodyError)) return false;
  const status = error.kind === 'too-large' ? 413 : error.kind === 'too-slow' ? 408 : 500;
  log('server.body_failed', { status, reason: error.kind });
  if (response.destroyed || response.headersSent) return true;
  // `connection: close` on the answer: what is left of this body must not be
  // parsed as the next request on a keep-alive socket, so the socket closes
  // once the answer has flushed — the runtime does that itself.
  response.setHeader('connection', 'close');
  if (isMachineRoute(request.url ?? '/')) {
    respond(response, status, status === 413 ? 'Payload too large' : status === 408 ? 'Request timeout' : 'Internal error');
  } else {
    respondHtml(response, status, troubleForBodyError(getRules(), error.kind));
  }
  return true;
}

function respond(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  response.end(body);
}

/** The house page for a form that arrived in the wrong shape. */
function respondTroublePage(response: ServerResponse, rules: Rules, status: number): void {
  respondHtml(response, status, troubleForStatus(rules, status));
}

/** `npm start` */
if (import.meta.filename === process.argv[1]) {
  const config = loadConfig();
  const { server, config: active, shutdown, store: liveStore } = buildServer(config);
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    // The host's termination grace period must exceed the longest agent task.
    void shutdown().then(() => process.exit(0), () => process.exit(1));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  server.listen(active.port, () => {
    console.log(`Eppic WhatsApp agent listening on :${active.port}`);
    console.log(`Rules: ${getRules().paths.playbook}`);
    // The owner's full number is no longer printed. These lines end up in a
    // hosting provider's log aggregator, and his number is as personal as a
    // customer's.
    console.log(`Owner: ${active.ownerName} ${redactPhone(active.ownerPhone)}`);
    logStartupConfiguration(active);

    // Whether anything written last time is still here. One line, every
    // boot, because an empty database and a brand new one are identical
    // from the inside and the difference is the whole business.
    try {
      const storage = checkStorage(liveStore.db, active.dbPath);
      log('storage.check', {
        path: active.dbPath,
        firstSeen: storage.firstSeenAt,
        boots: storage.boots,
        separateDisk: looksLikeMountedDisk(active.dbPath),
        ...storage.rows,
      });
      if (storage.verdict === 'first-boot') console.log(`  ${storage.explanation}`);
    } catch (error) {
      logError('storage.check_failed', error);
    }

    // Run the whole diagnosis at boot and print it, rather than waiting to
    // be asked. "The agent stopped replying" took days to trace because the
    // one question that answers it — is the access token still valid? —
    // could only be asked from a shell nobody was at. Now the service asks
    // it of itself every time it starts, and the answer is in the log above
    // whatever happens next.
    void (async () => {
      try {
        const checks = await runChecks(active, liveStore, getRules());
        for (const check of checks) {
          log('check', { name: check.name, state: check.state, detail: check.detail });
          if (check.fix) console.log(`  → ${check.fix}`);
        }
        const key = diagnosticsKey();
        if (key) console.log(`\n  Diagnostics: ${active.publicBaseUrl}/diagnostics/${key}\n`);
      } catch (error) {
        logError('startup.checks_failed', error);
      }
    })();
  });
}

