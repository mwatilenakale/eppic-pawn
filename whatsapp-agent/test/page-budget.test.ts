/**
 * T12: the rules the page budget check applies (03 §1). The browser run
 * itself is `npm run page-budget`; this pins down what counts as a failure.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET, externalHosts, judge, type PageMeasure } from '../scripts/page-budget.ts';

const site = 'http://127.0.0.1:4100';
const fine: PageMeasure = {
  path: '/', status: 200, htmlBytes: 22_000, firstByteMs: 600, loadMs: 1400,
  requests: [`${site}/`, `${site}/styles.css`, 'data:image/svg+xml,<svg/>'],
};

test('a small page with only its own requests passes', () => {
  assert.deepEqual(judge(fine, site), { path: '/', ok: true, problems: [] });
});

test('HTML over 30 KB fails; exactly 30 KB passes', () => {
  assert.equal(judge({ ...fine, htmlBytes: BUDGET.htmlBytes }, site).ok, true);
  const over = judge({ ...fine, htmlBytes: BUDGET.htmlBytes + 1 }, site);
  assert.equal(over.ok, false);
  assert.match(over.problems[0]!, /^HTML 30\.0 KB > 30\.0 KB$/);
});

test('a first byte slower than 0.8 s fails', () => {
  const slow = judge({ ...fine, firstByteMs: 801 }, site);
  assert.equal(slow.ok, false);
  assert.match(slow.problems[0]!, /first byte 801 ms > 800 ms/);
});

test('any request to another host fails, fonts and analytics alike', () => {
  const verdict = judge({ ...fine, requests: [...fine.requests, 'https://fonts.googleapis.com/css?family=Inter', 'https://www.googletagmanager.com/gtag/js'] }, site);
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.problems, ['external hosts: fonts.googleapis.com, www.googletagmanager.com']);
});

test('the same host on another port is another host', () => {
  assert.deepEqual(externalHosts(['http://127.0.0.1:9999/x.js'], site), ['127.0.0.1:9999']);
});

test('data:, blob: and about: never count as external', () => {
  assert.deepEqual(externalHosts(['data:text/plain,hi', 'blob:http://127.0.0.1:4100/abc', 'about:blank'], site), []);
});

test('an error status fails even when small and fast', () => {
  assert.deepEqual(judge({ ...fine, status: 500 }, site).problems, ['answered 500']);
});
