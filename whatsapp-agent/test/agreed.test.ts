import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadRules } from '../src/playbook/index.ts';
import { Store, generateMediaKey, type Approval, type User } from '../src/store/index.ts';
import { IntakeAgent, type IntakeSubmission } from '../src/intake/agent.ts';
import { ApprovalWorkflow, parseOwnerReply } from '../src/approval/index.ts';
import { AgreedFigure, parseAgreedCommand } from '../src/approval/agreed.ts';
import { parseReleaseCommand } from '../src/approval/release.ts';
import { isNaturalSentence } from '../src/staff/natural.ts';

const rules = loadRules();
const CUSTOMER = '+264811234567';
const ESTIMATES = [
  { source: 'Marketplace, used', amountCents: 1_200_000 },
  { source: 'Local retailer, used', amountCents: 1_000_000 },
];

let store: Store;
let agent: IntakeAgent;
let approvals: ApprovalWorkflow;
let agreed: AgreedFigure;
let lukas: User;
let staff: User;

beforeEach(() => {
  store = new Store(':memory:', {
    mediaDirectory: mkdtempSync(join(tmpdir(), 'eppic-agreed-')),
    mediaKey: Buffer.from(generateMediaKey(), 'hex'),
  });
  agent = new IntakeAgent(store, rules);
  approvals = new ApprovalWorkflow(store, rules);
  agreed = new AgreedFigure(store, rules);
  lukas = store.ensureUser({ name: 'Lukas', phone: '+264815550100', role: 'owner' });
  staff = store.ensureUser({ name: 'Hire', phone: '+264815550200', role: 'inspector' });
});

afterEach(() => store.close());

function completeIntake(): IntakeSubmission {
  agent.handle(CUSTOMER, { text: 'hi' });
  agent.handle(CUSTOMER, { text: 'phone' });
  agent.handle(CUSTOMER, { text: 'iPhone' });
  let submission: IntakeSubmission | undefined;
  let last = 'Tell me exactly what you have';
  for (let turn = 0; turn < 40 && !submission; turn += 1) {
    const reply = /photo of/i.test(last)
      ? 'photo'
      : /how much are you hoping/i.test(last)
        ? '3000'
        : /Reply \*yes\*/.test(last)
          ? 'yes'
          : 'iPhone 13 Pro, 256GB, good condition';
    const outcome = reply === 'photo'
      ? agent.handle(CUSTOMER, { media: { content: Buffer.from('photo') } })
      : agent.handle(CUSTOMER, { text: reply });
    submission = outcome.submission;
    last = outcome.replies.at(-1) ?? last;
  }
  assert.ok(submission);
  return submission;
}

/** An application approved at N$2,500, agreement not yet issued. */
function approved(): { approval: Approval; reference: string } {
  const { approval, reference } = approvals.request(completeIntake(), ESTIMATES);
  approvals.handleOwnerReply(`APPROVE ${reference} 2500`, lukas);
  return { approval, reference };
}

function figureOf(approvalId: string): number | null {
  return (store.db.prepare('SELECT approved_loan_cents AS c FROM approvals WHERE id = ?').get(approvalId) as { c: number | null }).c;
}

function count(table: string): number {
  return (store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
}

describe('parseAgreedCommand', () => {
  test('reads reference, figure and note', () => {
    assert.deepEqual(parseAgreedCommand('AGREED A2B3 2800 bringing the box'), {
      reference: 'A2B3', amountCents: 280_000, note: 'bringing the box',
    });
    assert.deepEqual(parseAgreedCommand('agreed a2b3 N$2,800'), { reference: 'A2B3', amountCents: 280_000, note: '' });
  });

  test('is not any other command, and no other command is it', () => {
    assert.equal(parseAgreedCommand('APPROVE A2B3 2800'), null);
    assert.equal(parseAgreedCommand('SAY 0811234567 we agreed 2800'), null);
    assert.equal(parseOwnerReply('AGREED A2B3 2800').action, 'help', 'never read as an approval');
    assert.equal(parseReleaseCommand('AGREED A2B3 2800'), null);
    assert.equal(isNaturalSentence('AGREED A2B3 2800'), false);
  });

  test('a percentage is not a figure', () => {
    assert.equal(parseAgreedCommand('AGREED A2B3 80% battery')?.amountCents, null);
  });
});

describe('AGREED records the haggled figure', () => {
  test('owner: the approved figure (what RELEASE and the contract read) changes, with an audit row', () => {
    const { approval, reference } = approved();
    assert.equal(figureOf(approval.id), 250_000);

    const result = agreed.run(parseAgreedCommand(`AGREED ${reference} 2800 agreed on WhatsApp`)!, lukas);

    assert.match(result.ownerMessage, /now N\$2,800\.00 \(was N\$2,500\.00\)/);
    assert.match(result.ownerMessage, /customer was not messaged and no money moved/);
    assert.equal(figureOf(approval.id), 280_000);
    const audit = store.db
      .prepare("SELECT actor, details FROM audit_log WHERE action = 'approval.revised' AND entity_id = ?")
      .get(approval.id) as { actor: string; details: string };
    assert.equal(audit.actor, lukas.id);
    assert.deepEqual(
      { from: JSON.parse(audit.details).fromCents, to: JSON.parse(audit.details).toCents },
      { from: 250_000, to: 280_000 },
    );
    assert.match(JSON.parse(audit.details).reason, /agreed with the customer: agreed on WhatsApp/);
  });

  test('the ledger and loans are untouched', () => {
    const { reference } = approved();
    const before = { ledger: count('ledger_entries'), loans: count('loans'), contracts: count('contracts') };
    agreed.run(parseAgreedCommand(`AGREED ${reference} 2800`)!, lukas);
    assert.deepEqual({ ledger: count('ledger_entries'), loans: count('loans'), contracts: count('contracts') }, before);
  });

  test('staff cannot use it, and nothing changes', () => {
    const { approval, reference } = approved();
    const result = agreed.run(parseAgreedCommand(`AGREED ${reference} 2800`)!, staff);
    assert.match(result.ownerMessage, /Only .* can record an agreed figure/);
    assert.equal(figureOf(approval.id), 250_000);
  });

  test('a pending application is pointed at APPROVE', () => {
    const { approval, reference } = approvals.request(completeIntake(), ESTIMATES);
    const result = agreed.run(parseAgreedCommand(`AGREED ${reference} 2800`)!, lukas);
    assert.match(result.ownerMessage, new RegExp(`APPROVE ${reference} <amount>`));
    assert.equal(store.pendingApprovals()[0]?.id, approval.id, 'still pending');
    assert.equal(figureOf(approval.id), null);
  });

  test('an issued agreement is not rewritten', () => {
    const { approval, reference } = approved();
    const item = store.item(approval.item_id)!;
    const now = new Date().toISOString();
    store.db.prepare(
      'INSERT INTO contracts (id, approval_id, customer_id, item_id, number, token, principal_cents, rate_pct, rate_rule,' +
        ' term_days, interest_cents, total_due_cents, start_date, due_date, grace_ends_date, body_html, body_sha256,' +
        " status, expires_at, created_at) VALUES (?, ?, ?, ?, 'EPP-T-1', ?, 250000, 29, 'r', 30, 72500, 322500," +
        " '2026-12-10', '2027-01-09', '2027-01-19', '<p/>', 'x', 'pending', ?, ?)",
    ).run(randomUUID(), approval.id, item.customer_id, item.id, randomUUID(), now, now);

    const result = agreed.run(parseAgreedCommand(`AGREED ${reference} 2800`)!, lukas);
    assert.match(result.ownerMessage, /already has an agreement/);
    assert.equal(figureOf(approval.id), 250_000);
  });

  test('refuses a figure under the playbook minimum, a missing figure, and an unknown reference', () => {
    const { approval, reference } = approved();
    const minimum = rules.playbook.loanSizing.minimumLoanCents;

    assert.match(agreed.run({ reference, amountCents: minimum - 100, note: '' }, lukas).ownerMessage, /at least/);
    assert.match(agreed.run(parseAgreedCommand(`AGREED ${reference}`)!, lukas).ownerMessage, /AGREED <ref> <amount>/);
    assert.match(agreed.run(parseAgreedCommand('AGREED ZZZZ 2800')!, lukas).ownerMessage, /No open application matches ZZZZ/);
    assert.equal(figureOf(approval.id), 250_000);
  });

  test('the same figure again changes nothing', () => {
    const { reference } = approved();
    assert.match(agreed.run(parseAgreedCommand(`AGREED ${reference} 2500`)!, lukas).ownerMessage, /already on file/);
    assert.equal(count("audit_log WHERE action = 'approval.revised'"), 0);
  });

  test('help lists it', () => {
    assert.match(approvals.handleOwnerReply('help', lukas).ownerMessage, /AGREED <ref> <amount>/);
  });
});
