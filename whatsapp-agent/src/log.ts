/**
 * Structured diagnostic logging.
 *
 * Built after a real failure that this would have diagnosed in one line:
 * Meta showed message payloads in its own console, Render's logs showed
 * nothing, and the agent did not answer. The natural reading — "the messages
 * are not arriving" — could not be checked, because **the webhook path logged
 * nothing whatsoever**. Not the request, not the signature result, not the
 * response status, not how many events were parsed out, not whether anything
 * was sent back. Silence was the expected behaviour either way, so it was
 * evidence of nothing.
 *
 * Every line is one JSON object, because Render's log search is text search:
 * `event=webhook.signature ok=false` is findable, a pretty-printed block is
 * not. One line per stage, so the gap between two of them locates the fault.
 *
 * ## What must never appear here
 *
 * Enforced by the redaction helpers below, and asserted in the tests:
 *
 *  - access tokens, app secrets, verify tokens, the media key, API keys.
 *    Where their presence matters for diagnosis, the *length* is logged and
 *    never the value: a wrong secret and a missing one look identical in a
 *    401, and the length separates them without revealing anything.
 *  - complete phone numbers. A number is logged as its country code and last
 *    two digits — `+264…67` — which is enough to tell the owner's number from
 *    a customer's, and to match two log lines to the same conversation,
 *    without putting a reachable number in a log aggregator.
 *  - message text, item descriptions, names, ID numbers, photographs.
 *    The *type* and the *length* of a message are logged. What a customer
 *    actually said is not. A diagnostic that reads a shop's messages is a
 *    privacy incident that happens to be useful.
 */

/** Country code and last two digits: `+264811234567` → `+264…67`. */
export function redactPhone(phone: string | null | undefined): string {
  if (!phone) return '(none)';
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.length < 5) return '(short)';
  const country = digits.startsWith('+') ? digits.slice(0, 4) : digits.slice(0, 3);
  return `${country}…${digits.slice(-2)}`;
}

/**
 * For a secret: whether it is set and how long it is, never what it is.
 *
 * The length is the diagnostic. A token pasted with a line break, a secret
 * from the wrong app, an empty variable that the host silently accepted —
 * these are indistinguishable in a 401 and obvious from a length.
 */
export function describeSecret(value: string | null | undefined): string {
  if (value === undefined || value === null) return 'unset';
  if (value === '') return 'empty';
  if (/\s/.test(value)) return `set(${value.length} chars, CONTAINS WHITESPACE)`;
  return `set(${value.length} chars)`;
}

type Value = string | number | boolean | null | undefined;

/**
 * One line, one event. `event` first so a reader scanning Render's log can
 * follow the sequence without parsing anything.
 */
export function log(event: string, fields: Record<string, Value> = {}): void {
  const parts: string[] = [`event=${event}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const text = value === null ? 'null' : String(value);
    parts.push(`${key}=${/[\s"]/.test(text) ? JSON.stringify(text) : text}`);
  }
  console.log(`[eppic] ${new Date().toISOString()} ${parts.join(' ')}`);
}

/** Something went wrong. Same shape, so one search finds both. */
export function logError(event: string, error: unknown, fields: Record<string, Value> = {}): void {
  const message = error instanceof Error ? error.message : String(error);
  log(event, { ...fields, error: message.slice(0, 400) });
}

/**
 * What Meta said when it refused. Its error envelope carries a code, a
 * subcode and a human message — none of which is customer data, and all of
 * which is the difference between "the token is wrong" and "that number
 * cannot be messaged outside the 24-hour window".
 */
export function describeMetaError(body: string): Record<string, Value> {
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string; type?: string; code?: number; error_subcode?: number; error_data?: { details?: string } };
    };
    const error = parsed.error;
    if (!error) return { metaError: body.slice(0, 200) };
    return {
      metaCode: error.code ?? null,
      metaSubcode: error.error_subcode ?? null,
      metaType: error.type ?? null,
      metaMessage: (error.message ?? '').slice(0, 200),
      metaDetails: (error.error_data?.details ?? '').slice(0, 200) || undefined,
    };
  } catch {
    return { metaError: body.slice(0, 200) };
  }
}

/**
 * Printed once at start-up, and the single most useful thing here.
 *
 * The failure this module was built for has a shortlist of causes, and almost
 * every one of them is visible in these lines before a single message
 * arrives: a provider set to `twilio` while Meta is being configured (in that
 * mode `/webhook` answers 404 and logs nothing), an app secret from a
 * different Meta app, a phone number ID that is actually a phone number, a
 * public base URL that does not match what was typed into Meta.
 */
export function logStartupConfiguration(config: {
  messagingProvider?: string;
  port: number;
  publicBaseUrl: string;
  ownerPhone: string;
  ownerName: string;
  whatsapp: { token: string; phoneNumberId: string; appSecret: string; verifyToken: string };
  openaiApiKey: string | null;
  anthropicApiKey: string | null;
}): void {
  const provider = config.messagingProvider ?? 'meta';

  log('startup.config', {
    provider,
    port: config.port,
    publicBaseUrl: config.publicBaseUrl,
    ownerPhone: redactPhone(config.ownerPhone),
    ownerName: config.ownerName,
    valuator: config.openaiApiKey ? 'openai' : config.anthropicApiKey ? 'anthropic' : 'none (amounts asked of the owner)',
  });

  if (provider === 'meta') {
    log('startup.meta', {
      phoneNumberId: config.whatsapp.phoneNumberId || '(unset)',
      token: describeSecret(config.whatsapp.token),
      appSecret: describeSecret(config.whatsapp.appSecret),
      verifyToken: describeSecret(config.whatsapp.verifyToken),
      callbackUrl: `${config.publicBaseUrl}/webhook`,
    });

    // The mistake that looks like a working configuration. A phone number ID
    // is a long opaque number; a phone number starts with a country code the
    // shop recognises, which is why it gets pasted into the wrong box.
    if (/^(?:\+|264|0)/.test(config.whatsapp.phoneNumberId)) {
      log('startup.warning', {
        problem: 'WHATSAPP_PHONE_NUMBER_ID looks like a phone number, not an ID',
        consequence: 'sending will fail; the ID is the long number printed under the business number in API Setup',
      });
    }
  } else {
    // In Twilio mode `/webhook` is deliberately not served. If Meta is being
    // configured, this one line is the whole answer.
    log('startup.warning', {
      provider,
      problem: 'MESSAGING_PROVIDER is not "meta", so POST /webhook answers 404',
      consequence: 'Meta Cloud API messages will be rejected before any handler runs',
    });
  }
}
