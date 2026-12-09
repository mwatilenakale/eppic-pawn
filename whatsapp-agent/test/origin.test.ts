/**
 * The check that answered every customer on the shop's own domain with 403.
 *
 * They saw three figures, chose "Pawn it, keep it", and the site refused to
 * continue — which looks from outside exactly like the site forgetting the
 * numbers. The cause was comparing the browser's Origin against
 * PUBLIC_BASE_URL while the site answered on two names.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { sameOrigin } from '../src/web/origin.ts';

const req = (headers: Record<string, string>): IncomingMessage =>
  ({ headers } as unknown as IncomingMessage);

const CONFIGURED = 'https://eppic-pawn.onrender.com';

describe('same-origin form posts', () => {
  test('the custom domain is accepted even when the config names another host', () => {
    // The exact failure: PUBLIC_BASE_URL said onrender.com, the customer was
    // on www.eppicpawnshop.com, and the shop turned away its own customers.
    assert.equal(
      sameOrigin(req({ host: 'www.eppicpawnshop.com', origin: 'https://www.eppicpawnshop.com' }), CONFIGURED),
      true,
    );
  });

  test('the bare domain and the www domain are each their own host', () => {
    assert.equal(sameOrigin(req({ host: 'eppicpawnshop.com', origin: 'https://eppicpawnshop.com' }), CONFIGURED), true);
    // Not the same host, so not same-origin. Whichever one the site serves
    // is the one the browser will be posting from.
    assert.equal(sameOrigin(req({ host: 'www.eppicpawnshop.com', origin: 'https://eppicpawnshop.com' }), CONFIGURED), false);
  });

  test('the configured origin still works, for a proxy that rewrites Host', () => {
    assert.equal(sameOrigin(req({ host: 'internal-7a3f', origin: CONFIGURED }), CONFIGURED), true);
  });

  test('another site posting to ours is still refused', () => {
    for (const hostile of [
      'https://evil.example',
      'https://eppicpawnshop.com.evil.example',
      'https://wwweppicpawnshop.com',
      'http://localhost:3000',
    ]) {
      assert.equal(
        sameOrigin(req({ host: 'www.eppicpawnshop.com', origin: hostile }), CONFIGURED),
        false,
        `${hostile} should not be able to post to us`,
      );
    }
  });

  test('a missing Origin, and the literal null, pass as before', () => {
    assert.equal(sameOrigin(req({ host: 'www.eppicpawnshop.com' }), CONFIGURED), true);
    assert.equal(sameOrigin(req({ host: 'www.eppicpawnshop.com', origin: 'null' }), CONFIGURED), true);
  });

  test('an unparseable Origin is refused rather than waved through', () => {
    assert.equal(sameOrigin(req({ host: 'www.eppicpawnshop.com', origin: 'not a url' }), CONFIGURED), false);
  });

  test('case and port are compared the way a browser sends them', () => {
    assert.equal(sameOrigin(req({ host: 'WWW.EppicPawnShop.com', origin: 'https://www.eppicpawnshop.com' }), CONFIGURED), true);
    // A different port is a different origin.
    assert.equal(sameOrigin(req({ host: 'localhost:4313', origin: 'http://localhost:4313' }), CONFIGURED), true);
    assert.equal(sameOrigin(req({ host: 'localhost:4313', origin: 'http://localhost:9999' }), CONFIGURED), false);
  });
});
