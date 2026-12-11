import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { InspectionQueue } from '../src/inspection/queue.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { escapeHtml } from '../src/html.ts';
import { buildQuestionPlan } from '../src/intake/questions.ts';

const rules = loadRules();
let store: Store;
let queue: InspectionQueue;
let built: ReturnType<typeof buildServer>;
let base: string;
let token: string;
let tokenId: string;
let staff: ReturnType<Store['ensureUser']>;
let jobId: string;
const root = () => `/staff/${token}/inspections`;

beforeEach(async () => {
  store = new Store(':memory:');
  staff = store.ensureUser({ name: 'Inspector Fixture', phone: '+264811112222', role: 'inspector' });
  const issued = store.issueStaffToken(staff.id);
  token = issued.token; tokenId = issued.id;
  const customer = store.upsertCustomer('+264811234567', 'Fixture Customer');
  const item = store.createItem({ customerId: customer.id, categorySlug: 'cars', description: 'Polo, target N$90,000 <script>alert(1)</script>' });
  queue = new InspectionQueue(store, rules);
  jobId = queue.open({ itemId: item.id, actor: staff.id }).id;
  built = buildServer({ port: 0, whatsapp: { token: 'fixture', phoneNumberId: 'fixture', appSecret: 'fixture', verifyToken: 'fixture' }, ownerPhone: '+264811110000', ownerName: 'Lukas', publicBaseUrl: 'http://127.0.0.1', dbPath: ':memory:', mediaDirectory: '.', mediaKey: Buffer.alloc(32), anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null }, { store, transport: new MemoryTransport(), valuator: null });
  await new Promise<void>((resolve) => built.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
});
afterEach(async () => {
  await new Promise<void>((resolve) => built.server.close(() => resolve()));
  store.close();
});

async function get(path: string) {
  const response = await fetch(base + path);
  return { response, html: await response.text() };
}
async function post(path: string, fields: Record<string, string>, extraHeaders: Record<string, string> = {}) {
  const response = await fetch(base + path, { method: 'POST', body: new URLSearchParams({ csrf: token, ...fields }), redirect: 'manual', headers: extraHeaders });
  return { response, html: await response.text() };
}
function complete() {
  return Object.fromEntries(queue.worksheet(jobId).flatMap((line) => [[`answer:${line.checkId}`, 'pass'], [`note:${line.checkId}`, 'Checked in person']]));
}
/**
 * No figure the inspector did not type themselves.
 *
 * The spec's rule is "no money on this screen", and the leak it was written
 * about is the shop's figure — the valuation, the loan, what the customer
 * asked for. Those reach the page through the check text ("customer covers
 * the N$50 inspection fee"), the customer's own description and the category
 * label, and this assertion covers all of it.
 *
 * What it deliberately does not cover is the inspector's own note and
 * findings. Redacting those destroyed evidence: the note came back into the
 * textarea as "[amount withheld]" and the first edit stored that string, so
 * "he says he paid N$12,000, the receipt says N$9,500" — the most useful
 * thing an inspector can write down — reached Lukas as two placeholders.
 * Withholding a figure from the person who typed it protects nobody, so those
 * regions are stripped before asserting rather than being asserted on.
 */
function blind(html: string) {
  const notTheInspectors = html
    .replace(/<textarea[^>]*>[\s\S]*?<\/textarea>/gi, '<textarea></textarea>')
    .replace(/<(p|span) class="note">[\s\S]*?<\/\1>/gi, '');
  assert.doesNotMatch(notTheInspectors, /N\$\s*\d|90,000|NAD\s*\d/i);
  assert.doesNotMatch(html, /<script|<iframe|https?:\/\/|@import/i);
  assert.match(html, /--accent-gold/);
  // The theme is dark. Without this the browser draws the radios and the note
  // box in light mode, which on a cheap Android is dark text in a dark field.
  assert.match(html, /name="color-scheme" content="dark"/);
  assert.match(html, /name="robots" content="noindex/);
}

test('staff can find the queue from the existing dashboard without replacing it', async () => {
  const { html } = await get(`/staff/${token}`);
  assert.match(html, /Today/);
  assert.ok(html.includes(root()));
});

test('staff claim, save partial work, finish and read an immutable submitted report', async () => {
  let page = await get(root());
  assert.equal(page.response.status, 200); blind(page.html);
  assert.match(page.html, /Unclaimed/);
  assert.equal((await post(`${root()}/claim`, { jobId })).response.status, 303);
  page = await get(`${root()}/job/${jobId}`); blind(page.html);
  assert.match(page.html, /required/);
  const first = queue.worksheet(jobId)[0]!;
  await post(`${root()}/job/${jobId}`, { action: 'save', [`answer:${first.checkId}`]: 'fail', [`note:${first.checkId}`]: 'N$999 suspect fee', findings: 'Draft findings' });
  page = await get(`${root()}/job/${jobId}`);
  assert.match(page.html, /value="fail" checked/); assert.match(page.html, /Draft findings/); blind(page.html);
  const before = store.db.prepare('SELECT COUNT(*) AS n FROM ledger_entries').get();
  assert.equal((await post(`${root()}/job/${jobId}`, { ...complete(), action: 'submit', findings: 'Everything inspected, no acceptance decision.' })).response.status, 303);
  page = await get(`${root()}/job/${jobId}`); blind(page.html);
  assert.match(page.html, /Submitted/); assert.match(page.html, /Inspector Fixture/);
  assert.doesNotMatch(page.html, /<form|type="radio"|<textarea/);
  assert.deepEqual(store.db.prepare('SELECT COUNT(*) AS n FROM ledger_entries').get(), before);
  assert.equal(store.pendingApprovals().length, 0);
  assert.equal((await post(`${root()}/job/${jobId}`, { ...complete(), action: 'submit', findings: 'Overwrite' })).response.status, 400);
  assert.notEqual(queue.job(jobId)!.findings, 'Overwrite');
});

// Process spec 02 step C; plan task T8: the worksheet carries over what the
// enquiry left open, so the in-person check confirms the gaps.
test('the worksheet lists what to verify for this item: no and not sure answers, and missing documents', async () => {
  const itemId = queue.job(jobId)!.itemId;
  const confirms = buildQuestionPlan(rules, 'cars', null).questions.filter((question) => question.kind === 'confirm');
  assert.ok(confirms.length >= 2, 'the car checklist has yes/no checks');
  store.updateItem(itemId, { declaredDetails: {
    [confirms[0]!.id]: { confirmed: null, response: 'not sure' },
    [confirms[1]!.id]: { confirmed: false, response: 'no' },
  } });
  queue.claim(jobId, staff);
  const { html } = await get(`${root()}/job/${jobId}`);
  assert.match(html, /What to verify for this item/);
  assert.match(html, /the customer said <strong>not sure<\/strong>/);
  assert.match(html, /the customer said <strong>no<\/strong>/);
  assert.match(html, /copy of ID — still to come/);
  assert.ok(html.indexOf('What to verify') < html.indexOf('<fieldset>'), 'above the checks, where it is read first');
  blind(html);
});

test('missing checks and missing findings are refused with readable errors', async () => {
  queue.claim(jobId, staff);
  let result = await post(`${root()}/job/${jobId}`, { action: 'submit', findings: 'Not complete' });
  assert.equal(result.response.status, 400);
  assert.match(result.html, /still unanswered/); blind(result.html);
  result = await post(`${root()}/job/${jobId}`, { ...complete(), action: 'submit', findings: '' });
  assert.equal(result.response.status, 400); assert.match(result.html, /Say what you found/);
  assert.equal(queue.job(jobId)!.status, 'claimed');
});

test('a refused submission retains the inspector’s answers and findings without submitting', async () => {
  queue.claim(jobId, staff);
  const first = queue.worksheet(jobId)[0]!;
  const { html, response } = await post(`${root()}/job/${jobId}`, { action: 'submit', findings: 'Still checking engine', [`answer:${first.checkId}`]: 'fail', [`note:${first.checkId}`]: 'Needs mechanic' });
  assert.equal(response.status, 400);
  assert.match(html, /value="fail" checked/);
  assert.match(html, /Still checking engine/);
  assert.match(html, /Needs mechanic/);
  assert.equal(queue.job(jobId)!.status, 'claimed');
});

/**
 * The inspector's own evidence survives being edited.
 *
 * This replaces a test that asserted the opposite mechanism — that a note
 * posted back as "[amount withheld]" was restored from the database. The
 * restore only worked while the inspector changed nothing; one added word and
 * the placeholder was what got stored. The figures in a note are the
 * inspector's observation, so they are never redacted and there is nothing to
 * restore.
 */
test('an edited note keeps the figures the inspector wrote down', async () => {
  queue.claim(jobId, staff);
  const lines = queue.worksheet(jobId);
  const first = lines[0]!;
  const evidence = 'He says he paid N$12,000; the receipt says N$9,500.';
  queue.record(jobId, staff, [{ checkId: first.checkId, text: first.text, answer: 'pass', note: evidence }], evidence);

  // What the page actually puts in the textarea, as the inspector sees it.
  let page = await get(`${root()}/job/${jobId}`);
  assert.ok(page.html.includes(escapeHtml(evidence)), 'his own note is shown to him as he wrote it');
  blind(page.html);

  // He appends a word and saves — the case that used to lose the figures.
  const edited = `${evidence} Screen has a scratch.`;
  await post(`${root()}/job/${jobId}`, { action: 'save', [`answer:${first.checkId}`]: 'pass', [`note:${first.checkId}`]: edited, findings: edited });
  assert.equal(queue.worksheet(jobId)[0]!.note, edited);
  assert.equal(queue.job(jobId)!.findings, edited);
  assert.doesNotMatch(queue.worksheet(jobId)[0]!.note, /amount withheld/);

  // And it is still in the report after submission, which is what Lukas reads.
  await post(`${root()}/job/${jobId}`, { ...complete(), action: 'submit', findings: edited });
  page = await get(`${root()}/job/${jobId}`);
  assert.ok(page.html.includes(escapeHtml(edited)), 'the report carries the figures he observed');
  blind(page.html);
});

/** The leak Codex found, which is in the prose rather than in any field. */
test('amounts in the checklist text and the customer description are withheld', async () => {
  const customer = store.upsertCustomer('+264811234599', 'Prose fixture');
  const item = store.createItem({ customerId: customer.id, categorySlug: 'cars', description: 'Toyota Corolla, I paid N$85,000 for it' });
  const job = queue.open({ itemId: item.id, actor: staff.id });
  queue.claim(job.id, staff);
  const { html } = await get(`${root()}/job/${job.id}`);
  // The car checklist says "customer covers the N$50 inspection fee" in the
  // check text itself, and the customer's description names what they paid.
  assert.ok(queue.worksheet(job.id).some((line) => /N\$\s*50/.test(line.text)), 'the fixture still exercises a priced check');
  assert.match(html, /amount withheld/);
  assert.doesNotMatch(html, /85,000/);
  blind(html);
});

test('every category renders document checks in order without leaking prices or fetching assets', async () => {
  for (const category of rules.categories) {
    for (const variant of category.slug === 'phones' ? ['iphone', 'android'] : [null]) {
      const customer = store.upsertCustomer('+264811234568', 'Category fixture');
      const item = store.createItem({ customerId: customer.id, categorySlug: category.slug, variant, description: `${category.label} NAD 9000` });
      const job = queue.open({ itemId: item.id, actor: staff.id });
      queue.claim(job.id, staff);
      const { html } = await get(`${root()}/job/${job.id}`);
      blind(html);
      let last = -1;
      for (const line of queue.worksheet(job.id)) {
        const position = html.indexOf(`name="answer:${line.checkId}"`);
        assert.ok(position > last, `${category.slug}: check order`);
        last = position;
      }
    }
  }
});

test('a held job cannot be taken or edited by another inspector', async () => {
  const other = store.ensureUser({ name: 'Other inspector', phone: '+264811113333', role: 'inspector' });
  queue.claim(jobId, other);
  let result = await post(`${root()}/claim`, { jobId });
  assert.equal(result.response.status, 409); assert.match(result.html, /already working/); blind(result.html);
  const page = await get(`${root()}/job/${jobId}`);
  assert.doesNotMatch(page.html, /<form/);
  result = await post(`${root()}/job/${jobId}`, { ...complete(), action: 'submit', findings: 'Stolen claim' });
  assert.equal(result.response.status, 400);
  assert.equal(queue.job(jobId)!.claimedBy, other.id);
});

test('unknown and revoked links have identical responses on reads and mutations', async () => {
  store.revokeStaffToken(tokenId, staff.id);
  for (const suffix of ['', '/claim', `/job/${jobId}`]) {
    const revoked = await get(root() + suffix);
    const unknown = await get(`/staff/${'x'.repeat(32)}/inspections${suffix}`);
    assert.equal(revoked.response.status, 404); assert.equal(unknown.response.status, 404);
    assert.equal(revoked.html, unknown.html);
    assert.equal((await post(root() + suffix, { jobId, action: 'submit' })).response.status, 404);
  }
  assert.equal(queue.job(jobId)!.status, 'open');
});

test('blind cross-site posts and missing form credentials cannot claim jobs', async () => {
  assert.equal((await post(`${root()}/claim`, { csrf: '', jobId })).response.status, 403);
  assert.equal((await post(`${root()}/claim`, { jobId }, { origin: 'https://attacker.invalid' })).response.status, 403);
  assert.equal(queue.job(jobId)!.status, 'open');
});

test('forged answers cannot pass inspection and releasing returns the job to the queue', async () => {
  queue.claim(jobId, staff);
  const fields = complete();
  fields[`answer:${queue.worksheet(jobId)[0]!.checkId}`] = 'approved';
  assert.equal((await post(`${root()}/job/${jobId}`, { ...fields, action: 'submit', findings: 'Forged' })).response.status, 400);
  assert.equal(queue.job(jobId)!.status, 'claimed');
  assert.equal((await post(`${root()}/job/${jobId}`, { action: 'release' })).response.status, 303);
  assert.equal(queue.job(jobId)!.status, 'open');
});

test('inspection pages escape customer markup and prevent caching, framing and referrer leakage', async () => {
  const { html, response } = await get(root());
  assert.match(html, /&lt;script&gt;/); blind(html);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
});

/**
 * The person holding the item needs the "how to check" hint more than the
 * customer did: a check nobody knows how to perform gets a confident "pass",
 * and a wrong pass is how a stolen or dead item is accepted.
 *
 * The hints already existed — the agent sends them to a customer who answers
 * "not sure", and the website lists them under "we will check". They were
 * simply absent from the one screen where somebody is actually checking.
 */
test('the worksheet tells the inspector how to carry out each check', async () => {
  queue.claim(jobId, staff);
  const { html } = await get(`${root()}/job/${jobId}`);

  const hinted = queue.worksheet(jobId).filter((line) => line.howToCheck);
  assert.ok(hinted.length > 0, 'this category should have at least one hint in the playbook');
  for (const line of hinted) {
    assert.ok(html.includes(escapeHtml(line.howToCheck!)), `no instructions shown for: ${line.text}`);
  }
  blind(html);
});

test('the hint an inspector reads is the same text the customer is given', async () => {
  // Two different sentences about where to look would be worse than one, so
  // both sides resolve the hint the same way rather than keeping their own copy.
  for (const line of queue.worksheet(jobId)) {
    const asked = line.text.toLowerCase();
    const fromPlaybook = rules.playbook.howToCheck.find((hint) => asked.includes(hint.phrase))?.advice ?? null;
    assert.equal(line.howToCheck, fromPlaybook);
  }
});
