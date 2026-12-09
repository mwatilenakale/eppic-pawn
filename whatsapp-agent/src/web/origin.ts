/**
 * Is this form post coming from our own page?
 *
 * The check that was here compared the browser's `Origin` against
 * `PUBLIC_BASE_URL`. That is right only while the shop has exactly one
 * address. It had two — `eppic-pawn.onrender.com`, which the variable named,
 * and `www.eppicpawnshop.com`, which is the one on the flyer — so every real
 * customer who saw their estimate, chose "Pawn it, keep it" and pressed the
 * button was answered with 403. They had just been shown three figures and
 * the site then refused to go on, which reads from outside as the site
 * forgetting the numbers. It cost days.
 *
 * The fix is to compare the Origin with the host the request actually came
 * in on, rather than with a name written in a config file somewhere.
 *
 * **This is not weaker.** Cross-site request forgery is a page on another
 * domain posting to ours; the browser sets `Origin` to *that* page's origin,
 * which cannot equal our own host. Checking `Origin.host === Host` is the
 * standard form of the test and is what the configured URL was standing in
 * for. What it drops is the accidental extra requirement that the operator
 * keep one environment variable in step with every domain the site answers
 * on — a requirement nothing enforced and nothing reported when it was
 * broken.
 *
 * The configured origin stays accepted as well, so a deployment that is
 * reached through a proxy under a different name keeps working.
 *
 * A missing Origin, or the literal `null` Firefox sends under a
 * `no-referrer` policy, is allowed through exactly as before: those are
 * ordinary same-site form posts and the CSRF nonce in the cookie is what
 * guards the dangerous ones.
 */

import type { IncomingMessage } from 'node:http';

/** The host part of a URL-ish string, or null when it will not parse. */
function hostOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

export function sameOrigin(request: IncomingMessage, publicBaseUrl: string): boolean {
  const origin = request.headers.origin;

  // No Origin at all, or `null`: not a cross-site post that a browser would
  // label. Unchanged from the behaviour this replaces.
  if (!origin || origin === 'null') return true;

  const from = hostOf(origin);
  if (!from) return false;

  // The host this request arrived on. Behind Render's proxy this is the
  // customer-facing name, which is the one that matters.
  const arrivedOn = request.headers.host?.toLowerCase().trim();
  if (arrivedOn && from === arrivedOn) return true;

  // And whatever the deployment calls itself, for a proxy that rewrites Host.
  return from === hostOf(publicBaseUrl);
}
