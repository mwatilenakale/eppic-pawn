/**
 * What we keep from an enquiry — playbook section 9 (Lukas, 10 December
 * 2026): an enquiry ends after 5 days of silence (14 until the owner set 5 the same day); with no signed contract
 * its photos are deleted, but never the record that they were sent or what
 * was read from them.
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { loadRules, type Rules } from '../src/playbook/index.ts';
import { PhotoRetention } from '../src/store/retention.ts';
import { privacyPage, dataDeletionPage } from '../src/web/legal.ts';

const rules = loadRules();
let clock: Date;
let store: Store;

beforeEach(() => {
  clock = new Date('2026-11-01T09:00:00Z');
  store = new Store(':memory:', { mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-retention-')), mediaKey: Buffer.from(generateMediaKey(), 'hex'), clock: () => clock });
});
afterEach(() => store.close());

const later = (days: number) => { clock = new Date(clock.getTime() + days * 86_400_000); };
const retention = (r: Rules = rules) => new PhotoRetention(store, r, () => clock);

/** A customer who sent two photos about an item, one of them read by the AI. */
function enquiry(phone = '+264811230000') {
  const customer = store.upsertCustomer(phone, 'Customer');
  const conversation = store.openConversation(customer.id, { step: 'questions', greeted: true, itemId: null, categorySlug: 'phones', variant: null, answers: {}, requestedAmountCents: null });
  store.recordInbound({ conversationId: conversation.id, body: 'iPhone 13, 128GB' });
  const item = store.createItem({ customerId: customer.id, conversationId: conversation.id, categorySlug: 'phones', description: 'iPhone 13 128GB' });
  const photo = store.addPhoto({ itemId: item.id, kind: 'battery', content: Buffer.from('jpeg bytes of a battery screen'), readAs: 'Battery health 87%, iPhone 13' });
  const id = store.addPhoto({ itemId: item.id, kind: 'id', content: Buffer.from('jpeg bytes of an ID card') });
  return { customer, conversation, item, photo, id };
}

test('the rule is read from the playbook: 5 days', () => {
  assert.equal(rules.playbook.enquiryPhotoDays, 5);
});

test('a photo keeps what was read from it, and its size', () => {
  const { item } = enquiry();
  const [battery] = store.photos(item.id);
  assert.equal(battery!.read_as, 'Battery health 87%, iPhone 13');
  assert.equal((store.db.prepare('SELECT bytes FROM item_photos WHERE id = ?').get(battery!.id) as { bytes: number }).bytes, 30);
});

test('after 5 days of silence with no contract, the images go and the records stay', () => {
  const { item, photo, id } = enquiry();
  later(4);
  assert.deepEqual(retention().sweep(), { photos: 0, uploads: 0, bytes: 0, days: 5 }, 'day 4: still a live enquiry');
  assert.ok(existsSync(photo.path));

  later(2);
  const result = retention().sweep();
  assert.equal(result.photos, 2);
  assert.equal(existsSync(photo.path), false);
  assert.equal(existsSync(id.path), false, 'an ID photo from an enquiry that went nowhere goes too');

  const kept = store.photos(item.id);
  assert.equal(kept.length, 2, 'a photo that was sent still counts as sent');
  assert.ok(kept.every((row) => row.discarded_at));
  assert.equal(kept[0]!.read_as, 'Battery health 87%, iPhone 13', 'what was read from it survives');
  assert.ok(kept[0]!.sha256.length === 64);
  const audit = store.db.prepare("SELECT details FROM audit_log WHERE action = 'media.enquiry_photos_deleted'").get() as { details: string };
  assert.deepEqual(JSON.parse(audit.details), { photos: 2, uploads: 0, bytes: 54, days: 5 });

  assert.equal(retention().sweep().photos, 0, 'running again deletes nothing more');
});

test('a message from either side keeps the enquiry alive', () => {
  // Each silence is under the 5-day rule and the total is past it, so the
  // only thing keeping the enquiry alive is the message in the middle.
  const { conversation, photo } = enquiry();
  later(4);
  store.recordOutbound({ conversationId: conversation.id, body: 'Our team is still looking at it.' });
  later(4);
  assert.equal(retention().sweep().photos, 0);
  assert.ok(existsSync(photo.path));
});

test('a signed contract keeps everything — ID included — as the loan record', () => {
  const { customer, item, photo, id } = enquiry();
  store.createLoan({ customerId: customer.id, itemId: item.id, principalCents: 200_000, ratePct: 30, rateRule: 'test', termDays: 30, interestCents: 60_000,
    startDate: '2026-11-01', dueDate: '2026-12-01', graceEndsDate: '2026-12-08', actor: 'test' });
  later(60);
  assert.equal(retention().sweep().photos, 0);
  assert.ok(existsSync(photo.path) && existsSync(id.path));
});

test('an item waiting for the owner\'s decision has not ended, however quiet the customer is', () => {
  const { item, photo } = enquiry();
  store.createApproval({ itemId: item.id, suggestedLoanCents: 150_000 });
  later(30);
  assert.equal(retention().sweep().photos, 0);
  assert.ok(existsSync(photo.path));
});

test('website uploads follow the same rule, and are kept for an applicant with a loan', () => {
  const upload = (phone: string) => {
    const precheck = randomUUID();
    store.db.prepare(`INSERT INTO prechecks (id, category_slug, status, created_at) VALUES (?, 'phones', 'eligible', ?)`).run(precheck, clock.toISOString());
    const app = randomUUID();
    store.db.prepare(`INSERT INTO web_applications (id, precheck_id, session_hash, expires_at, name, phone, email, option, amount_cents, created_at, updated_at)
      VALUES (?, ?, ?, 0, 'A', ?, 'a@example.com', 'pawn', 100000, ?, ?)`).run(app, precheck, randomUUID(), phone, clock.toISOString(), clock.toISOString());
    const blob = store.media!.put(Buffer.from('upload'), 'jpg');
    store.db.prepare('INSERT INTO web_application_uploads (id, application_id, kind, media_path, mime_type, bytes, sha256, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(randomUUID(), app, 'id', blob.path, 'image/jpeg', blob.bytes, blob.sha256, clock.toISOString());
    return blob.path;
  };
  const gone = upload('+264811230001');
  const kept = upload('+264811230002');
  const borrower = store.upsertCustomer('+264811230002', 'Borrower');
  const item = store.createItem({ customerId: borrower.id, categorySlug: 'phones', description: 'x' });
  store.createLoan({ customerId: borrower.id, itemId: item.id, principalCents: 100_000, ratePct: 30, rateRule: 'test', termDays: 30, interestCents: 30_000,
    startDate: '2026-11-01', dueDate: '2026-12-01', graceEndsDate: '2026-12-08', actor: 'test' });
  later(15);
  assert.equal(retention().sweep().uploads, 1);
  assert.equal(existsSync(gone), false);
  assert.ok(existsSync(kept));
});

test('no number in the playbook, nothing deleted — and the privacy page promises nothing', () => {
  enquiry();
  later(400);
  const unset = { ...rules, playbook: { ...rules.playbook, enquiryPhotoDays: null } } as Rules;
  assert.equal(retention(unset).sweep().photos, 0);
  assert.doesNotMatch(privacyPage(unset), /deleted automatically/);
});

test('the privacy and deletion pages state the rule the code keeps', () => {
  assert.match(privacyPage(rules), /If 5 days pass with no messages between us and no loan agreement has been signed/);
  assert.match(dataDeletionPage(rules), /deleted automatically 5 days after our conversation goes quiet/);
});
