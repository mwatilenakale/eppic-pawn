import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';

const directory = mkdtempSync(join(tmpdir(), 'eppic-mistakes-'));
const store = new Store(':memory:', { mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex') });
const transport = new MemoryTransport();
const emailedLinks = new Map<string, string>();
const built = buildServer({ port: 0, whatsapp: { token: 't', phoneNumberId: 'p', appSecret: 's', verifyToken: 'v' }, ownerPhone: '+264811110000', ownerName: 'Lukas', publicBaseUrl: 'https://example.test', dbPath: ':memory:', mediaDirectory: directory, mediaKey: Buffer.from(generateMediaKey(), 'hex'), anthropicApiKey: null, openaiApiKey: null, valuatorProvider: null }, { store, transport, valuator: null, verificationMailer: async m => { emailedLinks.set(m.to, m.url); } });
let base: string;
before(async () => { await new Promise<void>(r => built.server.listen(0, r)); base = `http://127.0.0.1:${(built.server.address() as { port: number }).port}`; });
after(async () => { await built.shutdown(); store.close(); rmSync(directory, { recursive: true, force: true }); });
const nonce = (html: string) => /name="csrf" value="([a-f0-9]+)"/.exec(html)![1]!;
const post = (path: string, fields: Record<string, string>, cookie = '', origin = 'https://example.test') => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie, origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });

async function application() {
  const id = store.recordPrecheck({ categorySlug: 'phones', variant: 'iphone', description: 'iPhone 15 128GB', answers: [], status: 'ready', loanCents: 180000, buyNowCents: 225000 });
  store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(400000, id);
  const start = await post('/continue', { precheck: id, option: 'pawn' });
  const csrf = nonce(await start.text()), initialCookie = start.headers.get('set-cookie')!.split(';')[0]!;
  const email = `mistakes+${id}@example.test`;
  const response = await post('/continue', { precheck: id, option: 'pawn', step: 'details', csrf, name: 'Test Customer', phone: '081 123 4567', email }, initialCookie);
  assert.equal(response.status, 303);
  const path = response.headers.get('location')!, pendingCookie = response.headers.get('set-cookie')!.split(';')[0]!;
  const access = new URL(emailedLinks.get(email)!);
  const confirmation = await fetch(base + access.pathname), confirmationCsrf = nonce(await confirmation.text());
  const confirmationCookie = confirmation.headers.get('set-cookie')!.split(';')[0]!;
  const verified = await post(access.pathname, { token: access.pathname.split('/').pop()!, csrf: confirmationCsrf }, confirmationCookie);
  assert.equal(verified.status, 303);
  const cookie = verified.headers.get('set-cookie')!.split(';')[0]!;
  const page = await fetch(base + path, { headers: { cookie } }), html = await page.text();
  return { id, path, cookie, csrf: nonce(html), html };
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1T8AAAAASUVORK5CYII=', 'base64');
async function upload(app: Awaited<ReturnType<typeof application>>, kind: string, content = png, mime = 'image/png', csrf = app.csrf) {
  const form = new FormData(); form.set('csrf', csrf); form.set('kind', kind); form.set('file', new Blob([new Uint8Array(content)], { type: mime }), 'evidence.png');
  return fetch(base + app.path + '/upload', { method: 'POST', redirect: 'manual', headers: { cookie: app.cookie, origin: 'https://example.test' }, body: form });
}
const count = (app: Awaited<ReturnType<typeof application>>, action: string) => (store.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action=? AND entity_id=?").get(action, app.path.split('/').pop()!) as { n: number }).n;

test('a refused save hands back what was typed, with plain next steps', async () => {
  const app = await application();
  const refused = await post(app.path, { intent: 'save', csrf: app.csrf, visit: 'home', 'item-description': 'My typed description', collection_address: '12 Example Street' }, app.cookie);
  assert.equal(refused.status, 400);
  const html = await refused.text();
  assert.match(html, /My typed description/, 'the typed description survives the refused save');
  assert.match(html, /12 Example Street/, 'the typed address survives too');
  assert.match(html, /tick to accept/, 'says what to do next');
  assert.match(html, /value="home" selected/, 'the home choice is kept, not flipped back to the office');
  // Nothing was recorded from the refused save.
  const row = store.db.prepare('SELECT * FROM web_applications WHERE id=?').get(app.path.split('/').pop()!) as Record<string, unknown>;
  assert.equal(row['collection_fee_cents'], null);
});

test('an invalid answer keeps the other typed answers', async () => {
  const app = await application();
  const long = 'x'.repeat(2001);
  const refused = await post(app.path, { intent: 'save', csrf: app.csrf, visit: 'shop', 'item-description': long }, app.cookie);
  assert.equal(refused.status, 400);
  const html = await refused.text();
  assert.match(html, /We could not save one of your answers/, 'plain words, no code');
  assert.match(html, new RegExp(long), 'the typed text is handed back to shorten');
  assert.doesNotMatch(html, /Invalid answer/);
});

test('wrong file types and a refused upload keep the kind and explain', async () => {
  const app = await application();
  const wrong = await upload(app, 'id', Buffer.from('<svg onload="alert(1)">'), 'image/png');
  assert.equal(wrong.status, 415);
  const wrongHtml = await wrong.text();
  assert.match(wrongHtml, /We can(?:'|&#39;)t take that file/);
  assert.match(wrongHtml, /JPEG, PNG, WebP or PDF/);
  assert.doesNotMatch(wrongHtml, /Unsupported file contents/);
  assert.equal((store.db.prepare('SELECT COUNT(*) n FROM web_application_uploads WHERE application_id=?').get(app.path.split('/').pop()!) as { n: number }).n, 0, 'nothing recorded');
  const empty = await upload(app, 'ownership', Buffer.from(''), 'image/png');
  assert.equal(empty.status, 400);
  assert.match(await empty.text(), /choose a file of up to 5 MB/i);
});

test('pressing upload twice stores the file once', async () => {
  const app = await application();
  assert.equal((await upload(app, 'id')).status, 303);
  assert.equal((await upload(app, 'id')).status, 303, 'a second identical upload is treated as already received');
  const rows = store.db.prepare('SELECT COUNT(*) n FROM web_application_uploads WHERE application_id=?').get(app.path.split('/').pop()!) as { n: number };
  assert.equal(rows.n, 1, 'no second copy recorded');
  assert.equal(count(app, 'web.application.file.uploaded'), 1, 'no second upload audit');
});

test('the same file sent as another type, or after we deleted it, is taken', async () => {
  const app = await application(), id = app.path.split('/').pop()!;
  const kinds = () => (store.db.prepare('SELECT kind FROM web_application_uploads WHERE application_id=? AND discarded_at IS NULL ORDER BY kind').all(id) as { kind: string }[]).map(row => row.kind);
  await upload(app, 'item');
  await upload(app, 'id');
  assert.deepEqual(kinds(), ['id', 'item'], 'a wrong type can be put right');
  store.db.prepare("UPDATE web_application_uploads SET discarded_at=? WHERE application_id=? AND kind='id'").run(new Date().toISOString(), id);
  await upload(app, 'id');
  assert.deepEqual(kinds(), ['id', 'item'], 'a deleted file can be sent again');
});

test('pressing send twice records it once', async () => {
  const app = await application();
  assert.equal((await post(app.path, { intent: 'submit', csrf: app.csrf }, app.cookie)).status, 303);
  const second = await post(app.path, { intent: 'submit', csrf: app.csrf }, app.cookie);
  assert.equal(second.status, 200);
  assert.match(await second.text(), /already received your application, so we haven(?:'|&#39;)t sent it twice/);
  assert.equal(count(app, 'web.application.submitted'), 1, 'submitted once');
});

test('saving the same collection twice confirms the fee once', async () => {
  const app = await application();
  const fields = { intent: 'save', csrf: app.csrf, visit: 'home', collection_fee: 'accept', collection_address: '5 Nelson Mandela Ave, Klein Windhoek' };
  assert.equal((await post(app.path, fields, app.cookie)).status, 303);
  assert.equal((await post(app.path, fields, app.cookie)).status, 303);
  assert.equal(count(app, 'collection.fee_confirmed'), 1, 'fee confirmed once for the same address');
});

test('a refused declaration keeps the typed name', async () => {
  const app = await application();
  const refused = await post(app.path, { intent: 'declare', csrf: app.csrf, declare: 'yes', declaration_name: 'Test' }, app.cookie);
  assert.equal(refused.status, 400);
  const html = await refused.text();
  assert.match(html, /tick the box and type your full name/, 'existing plain-words message kept');
  assert.match(html, /value="Test"/, 'the typed name is handed back');
});

test('an old or wrong link explains what to do, with no blank page', async () => {
  const bogusPath = `/application/${'0'.repeat(36)}`;
  const response = await fetch(base + bogusPath, { headers: { cookie: '__Host-eppic-' + '0'.repeat(36) + '=' + 'a'.repeat(64) } });
  assert.equal(response.status, 404);
  const html = await response.text();
  assert.match(html, /We can(?:'|&#39;)t open your application here/, 'plain words');
  assert.match(html, /new email link/, 'says what to do next');
  assert.doesNotMatch(html, /^Not found$/, 'never a bare technical page');
  assert.ok(html.includes('<html'), 'a real page');
});
