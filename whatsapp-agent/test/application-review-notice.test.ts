/**
 * "Send for review" on the website tells the owner on WhatsApp (Lukas,
 * 21 December 2026): once per submission, never at the customer's expense,
 * and never lost. Through the real page and the real router.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { loadRules } from '../src/playbook/index.ts';
import { ValueReviews } from '../src/web/value-review.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport, type OutboundMessage } from '../src/whatsapp/transport.ts';

const OWNER = '+264811110000';
const TITLE = '*Website application';

/** WhatsApp that can be down, or slow. */
class Flaky extends MemoryTransport {
  down = false;
  gate: Promise<void> | null = null;
  tries = 0;
  override async sendText(message: OutboundMessage): Promise<string> {
    if (message.body.startsWith(TITLE)) {
      this.tries += 1;
      if (this.gate) await this.gate;
      if (this.down) throw new Error('WhatsApp is down');
    }
    return super.sendText(message);
  }
}

let dir: string, store: Store, transport: Flaky, built: ReturnType<typeof buildServer>, base: string, n = 0;
const links = new Map<string, string>();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'eppic-notice-'));
  const mediaKey = Buffer.from(generateMediaKey(), 'hex');
  store = new Store(':memory:', { mediaDirectory: dir, mediaKey });
  transport = new Flaky();
  built = buildServer({
    port: 0, whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' }, ownerPhone: OWNER, ownerName: 'Lukas',
    publicBaseUrl: 'https://example.test', dbPath: ':memory:', mediaDirectory: dir, mediaKey,
    anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null,
  }, { store, transport, valuator: null, verificationMailer: async (m) => { links.set(m.to, m.url); } });
  await new Promise<void>((r) => built.server.listen(0, r));
  base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`;
  store.noteInbound(OWNER, new Date().toISOString());
});
afterEach(async () => { await built.shutdown(); store.close(); rmSync(dir, { recursive: true, force: true }); });

const nonce = (html: string) => /name="csrf" value="([a-f0-9]+)"/.exec(html)![1]!;
const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!;
const post = (path: string, fields: Record<string, string>, cookie = '') => fetch(base + path, {
  method: 'POST', redirect: 'manual', headers: { cookie, origin: 'https://example.test', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields),
});
async function application(name = 'Test Customer', description = 'iPhone 15 128GB') {
  const precheck = store.recordPrecheck({ categorySlug: 'phones', variant: 'iphone', description, answers: [], status: 'ready', loanCents: 180000, buyNowCents: 225000 });
  const start = await post('/continue', { precheck, option: 'pawn' });
  const email = `customer${n += 1}@example.test`;
  const made = await post('/continue', { precheck, option: 'pawn', step: 'details', csrf: nonce(await start.text()), name, phone: '081 123 4567', email }, cookieOf(start));
  assert.equal(made.status, 303);
  const path = made.headers.get('location')!, access = new URL(links.get(email)!).pathname;
  const confirm = await fetch(base + access);
  const verified = await post(access, { token: access.split('/').pop()!, csrf: nonce(await confirm.text()) }, cookieOf(confirm));
  const cookie = cookieOf(verified);
  const csrf = nonce(await (await fetch(base + path, { headers: { cookie } })).text());
  return { id: path.split('/').pop()!, email, submit: () => post(path, { intent: 'submit', csrf }, cookie), save: () => post(path, { intent: 'save', csrf, visit: 'shop' }, cookie) };
}
const notices = () => transport.to(OWNER).filter((b) => b.startsWith(TITLE));
const settle = () => new Promise((r) => setTimeout(r, 40));
const ownerWrites = (body: string, buttonId?: string) => built.router.handle({ type: 'text', from: OWNER, messageId: `m${n += 1}`, timestamp: String(Math.floor(Date.now() / 1000)), text: body, ...(buttonId ? { buttonId } : {}) } as Parameters<typeof built.router.handle>[0]);

describe('the owner is told about an application sent for review', () => {
  test('one message with what he needs, nothing private, and a second tap sends none', async () => {
    const app = await application();
    assert.equal((await app.submit()).status, 303);
    await settle();
    assert.equal(notices().length, 1);
    const [body] = notices();
    assert.match(body!, /^\*Website application sent for review\*\nTest Customer, 081 123 4567\nItem: iPhone 15 128GB\nPawn: N\$1,800\.00 \(estimate\)\nFinal check: at the shop\nStill missing: \d+ things\n/);
    assert.match(body!, /Nothing has been approved\.$/);
    assert.ok(!body!.includes(app.email) && !body!.includes(app.id));
    assert.doesNotMatch(body!, /https?:|\/staff\/|APPROVE/);
    assert.match(await (await app.submit()).text(), /already/);
    await ownerWrites('BOOK');
    assert.equal(notices().length, 1);
  });

  test('WhatsApp down: the customer sees nothing of it, and it goes once when he next writes', async () => {
    transport.down = true;
    const app = await application();
    assert.equal((await app.submit()).status, 303);
    await settle();
    assert.equal(transport.tries, 1);
    assert.equal(notices().length, 0);
    transport.down = false;
    await ownerWrites('BOOK');
    await ownerWrites('BOOK');
    assert.equal(notices().length, 1);
  });

  test('a slow WhatsApp never holds up the page, and two attempts at once send one message', async () => {
    let open = () => {};
    transport.gate = new Promise((r) => { open = r; });
    const app = await application();
    assert.equal((await app.submit()).status, 303, 'answered while the message is still going out');
    await built.router.applicationSubmitted(app.id);
    open();
    await settle();
    assert.equal(transport.tries, 1);
    assert.equal(notices().length, 1);
  });

  test('changed and sent again while the first message is going out: both are told', async () => {
    let open = () => {};
    transport.gate = new Promise((r) => { open = r; });
    const app = await application();
    await app.submit();
    await app.save();
    assert.equal((await app.submit()).status, 303);
    open();
    await settle();
    assert.equal(notices().length, 2);
    assert.match(notices()[1]!, /sent again after changes/);
  });

  test('changed but not sent again: nothing goes out until it is', async () => {
    transport.down = true;
    const app = await application();
    await app.submit();
    await settle();
    await app.save();
    transport.down = false;
    await ownerWrites('BOOK');
    assert.equal(notices().length, 0);
    await app.submit();
    await settle();
    assert.equal(notices().length, 1);
  });

  test('at most five messages for one application', async () => {
    const app = await application();
    for (let i = 0; i < 7; i += 1) { await app.save(); assert.equal((await app.submit()).status, 303); await settle(); }
    await ownerWrites('BOOK');
    assert.equal(notices().length, 5);
  });

  test('an open amount question holds the resend back', async () => {
    transport.down = true;
    const app = await application();
    await app.submit();
    await settle();
    transport.down = false;
    store.db.prepare('INSERT INTO value_checks (id, at, category_slug, description, attributes, product_key, client_hash) VALUES (?,?,?,?,?,?,?)')
      .run('check1', new Date().toISOString(), 'phones', 'iPhone 14 128GB', '{"grade":"B","gradeStated":true}', 'phones|x', 'h');
    const reviews = new ValueReviews(store, loadRules(), { publicBaseUrl: 'https://example.test' });
    const { review } = reviews.open('check1', { marketValueCents: 1_000_000, assessedValueCents: 750_000, loanCents: 375_000, buyNowCents: 468_750 });
    await ownerWrites('Change figure', `change:${review.reference}`);
    assert.equal(notices().length, 0, 'his next message is the answer to the question');
    await ownerWrites('BOOK');
    assert.equal(notices().length, 0, 'the question is still open');
    await ownerWrites(`APPROVE ${review.reference} 3000`);
    assert.equal(reviews.get(review.id)!.loan_cents, 300_000);
    await ownerWrites('BOOK');
    assert.equal(notices().length, 1);
  });

  test('applications sent before this existed never set off a message', async () => {
    const app = await application();
    store.db.prepare("UPDATE web_applications SET status='submitted' WHERE id=?").run(app.id);
    await ownerWrites('BOOK');
    await built.router.applicationSubmitted(app.id);
    assert.equal(notices().length, 0);
  });

  test('what a customer types cannot add lines or formatting', async () => {
    const app = await application('Eve *APPROVED*', 'iPhone\n*Nothing* _to_ see ~here~ `now`');
    await app.submit();
    await settle();
    const lines = notices()[0]!.split('\n');
    assert.equal(lines.length, 7);
    assert.equal(lines[1], 'Eve APPROVED, 081 123 4567');
    assert.equal(lines[2], 'Item: iPhone Nothing to see here now');
  });

  test('outside his 24-hour window it goes once, as the template', async () => {
    store.db.prepare('UPDATE inbound_windows SET last_inbound_at = ?').run(new Date(Date.now() - 2 * 86_400_000).toISOString());
    const app = await application();
    await app.submit();
    await settle();
    assert.equal(transport.templates.length, 1);
    assert.equal(transport.templates[0]!.name, 'eppic_outcome_v1');
    await ownerWrites('BOOK');
    assert.equal(notices().length, 1, 'not repeated once he writes');
  });

  test('a bare OK afterwards decides nothing', async () => {
    const app = await application();
    await app.submit();
    await settle();
    await ownerWrites('OK');
    const row = store.db.prepare('SELECT status, review_stage FROM web_applications WHERE id=?').get(app.id) as { status: string; review_stage: string };
    assert.deepEqual({ ...row }, { status: 'submitted', review_stage: 'pending' });
    assert.equal((store.db.prepare('SELECT COUNT(*) n FROM ledger_entries').get() as { n: number }).n, 0);
  });
});
