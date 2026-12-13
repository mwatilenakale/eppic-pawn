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
import { valueCheckerRequest } from './web/value-checker.ts';
import type { ValuationService } from './valuator/service.ts';
import { createBrain, type ConversationBrain } from './brain/index.ts';
import { Budget } from './ai/budget.ts';
import { ContractError } from './store/index.ts';
import { BUSINESS, ContractService, contractErrorPage, signedPage, signingPage } from './contract/index.ts';
import { CustomerDirectory } from './customers/directory.ts';
import { chooseCategoryPage, collectionPage, landingPage, outcomePage, questionsPage, shopPage, signUpPage, visitPage, whatsappHandoffPage } from './web/pages.ts';
import { Sales } from './book/sale.ts';
import { formatAmount } from './money.ts';
import { sameOrigin } from './web/origin.ts';
import { searchEnginesRequest } from './web/search-engines.ts';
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
      console.error('[server] valuation failed', error);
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
  const mailer = overrides.verificationMailer ?? verificationMailer(config);
  const server = createServer((request, response) => {
    const work = handleRequest(request, response, config, router, contracts, store, priceIt, twilioTransport, mailer, valuationService, refresh).catch((error) => {
      console.error('[server]', error);
      if (!response.headersSent) respond(response, 500, 'Internal error');
    });
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work));
  });

  const shutdown = async (): Promise<void> => {
    stopRefresh();
    stopRetention();
    stopCollections();
    stopVisitReminders();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await Promise.allSettled([...inFlight]);
    if (ownsStore) store.close();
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

  if (await applicationRequest(request, response, url, store, rules, config.publicBaseUrl, mailer)) return;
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
    const form = verifiedTwilioForm((await readBody(request)).toString('utf8'),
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
    return respondHtml(response, 200, landingPage(rules));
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
    response.writeHead(303, { location: wanted ? `/value?category=${encodeURIComponent(wanted)}` : '/value', 'cache-control': 'no-store' });
    response.end();
    return;
  }

  if (request.method === 'POST' && url.pathname === '/apply') {
    if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return respond(response, 415, 'Expected form');
    // No credentials or personal data on the anonymous estimate endpoint.
    const form = new URLSearchParams((await readBody(request)).toString('utf8'));
    const answers = Object.fromEntries([...form.entries()].filter(([key]) => !['category', 'variant', 'description', 'details_asked'].includes(key)));

    const category = rules.category(form.get('category') ?? '');
    const description = (form.get('description') ?? '').trim();
    const variant = form.get('variant');
    if (!category || !description || description.length > 160 || (variant && !rules.variantsFor(category.slug).some(v => v.variant === variant))) {
      return respondHtml(response, 400, chooseCategoryPage(rules, 'Please choose a category and add an item description of up to 160 characters.'));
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
        error: `To give you an estimate, please add the ${gate.missing.join(', ')} to the description — or continue without, and our team will value it.`,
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
    if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return respond(response, 415, 'Expected form');
    // no-referrer can make a same-site browser form send Origin: null.
    // The details post always requires the unpredictable intake CSRF cookie.
    if (!sameOrigin(request, config.publicBaseUrl)) return respond(response, 403, 'Invalid origin');
    const form = new URLSearchParams((await readBody(request)).toString('utf8'));
    const precheckId = form.get('precheck') ?? '';
    if (!['pawn','sell'].includes(form.get('option') ?? '')) return respond(response, 400, 'Invalid option');
    const option = form.get('option') === 'sell' ? 'sell' : 'pawn';

    if (form.get('step') !== 'details') return openSignUp(response, store, rules, precheckId, option);

    const signUp = signUpFor(store, rules, precheckId, option);
    if ('status' in signUp) return respondHtml(response, signUp.status, signUp.html);
    const { itemLabel, amountCents } = signUp;

    if (!validWebsiteCsrf(request, form.get('csrf') ?? '')) return respond(response, 403, 'Invalid form token');
    const email = (form.get('email') ?? '').trim();
    const name = (form.get('name') ?? '').trim();
    const phone = (form.get('phone') ?? '').trim();
    const problem = !name || name.length > 120
      ? 'Please tell us your name.'
      : !/^[\d\s+()-]{7,24}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ''))
        ? 'That does not look like a phone number. Local format is fine — 081 123 4567.'
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254
          ? 'Please enter your email address.'
          : null;
    if (problem) {
      return respondHtml(response, 200, signUpPage(itemLabel, precheckId, option, amountCents, rules.playbook.whatsapp, problem).replace('name="step" value="details">', `name="step" value="details"><input type="hidden" name="csrf" value="${form.get('csrf')}">`));
    }

    // Without an email sender the private application cannot exist, and a
    // 503 at this point throws away a customer who has already chosen a
    // figure and given their number. Hand off to WhatsApp instead, which is
    // how the shop worked before the website and is still where every
    // decision is made. No documents, no private page, and the email is not
    // stored: it was collected for a verification that will not happen.
    if (!mailer) {
      store.claimPrecheck(precheckId, { option, amountCents, name, phone });
      const text = `Hello, I am ${name.trim()}. I would like to ${option === 'pawn' ? 'pawn' : 'sell'} my ${itemLabel} — the website estimated about ${formatAmount(amountCents)}.`;
      log('application.whatsapp_handoff', { option, reason: 'no email sender configured' });
      return respondHtml(response, 200, whatsappHandoffPage(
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
    const rawBody = await readBody(request);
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
          return respondHtml(response, 200, signedPage(contract, rules.playbook.whatsapp));
        }
        // Nothing to sign until the item is here. Told on the page rather
        // than only on submit, so a customer who opens the link at home
        // learns it before filling anything in (playbook section 7).
        if (!store.item(contract.item_id)?.received_at) {
          return respondHtml(response, 200, contractErrorPage(
            'Your agreement is ready, but it can only be signed at the shop, once the item is with us. '
              + `Bring it in to ${BUSINESS.tradingAs} and you can sign on this same link while you are there.`,
            rules.playbook.whatsapp,
          ));
        }
        return respondHtml(response, 200, signingPage(contract));
      } catch (error) {
        return respondHtml(response, 404, contractErrorPage(messageFor(error), rules.playbook.whatsapp));
      }
    }

    const form = new URLSearchParams((await readBody(request)).toString('utf8'));
    try {
      const signed = contracts.sign(token, {
        name: form.get('name') ?? '',
        idNumber: form.get('idNumber') ?? '',
        signatureDataUrl: form.get('signature') ?? '',
      });
      // Tell Lukas and the customer, but never fail the signature because a
      // WhatsApp message did not go out — the contract is already signed.
      router.announceSignature(signed).catch((error) => console.error('[server]', error));
      return respondHtml(response, 200, signedPage(signed.contract, rules.playbook.whatsapp));
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      const contract = contracts.openForSigning(token);
      return respondHtml(response, 400, signingPage(contract, { error: messageFor(error) }));
    }
  }

  respond(response, 404, 'Not found');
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
    return { status: 404, html: chooseCategoryPage(rules, 'That estimate has expired. Here are the five we price.') };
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
      `We do not take on loans under ${formatAmount(rules.playbook.loanSizing.minimumLoanCents)} — a small loan is the same work as a big one. If you have something worth more, we would gladly look at it.`) };
  }
  return { itemLabel, amountCents };
}

/** The contact-details form for a chosen option, with its CSRF cookie. */
function openSignUp(response: ServerResponse, store: Store, rules: Rules, precheckId: string, option: 'pawn' | 'sell', phone?: string): void {
  const signUp = signUpFor(store, rules, precheckId, option);
  if ('status' in signUp) return respondHtml(response, signUp.status, signUp.html);
  const csrf = websiteNonce();
  response.setHeader('set-cookie', websiteCookie('__Host-eppic-intake', csrf));
  // The WhatsApp number given while the figure was reviewed, reused (playbook section 12, step 4).
  respondHtml(response, 200, signUpPage(signUp.itemLabel, precheckId, option, signUp.amountCents, rules.playbook.whatsapp, undefined, phone).replace('name="step" value="details">', `name="step" value="details"><input type="hidden" name="csrf" value="${csrf}">`));
}

function respondHtml(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    // Everything this app serves is either a contract or a form: never cached.
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  });
  response.end(body);
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 5_000_000) {
        reject(new Error('Webhook payload too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function respond(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  response.end(body);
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

