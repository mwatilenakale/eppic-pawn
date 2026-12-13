/**
 * Turning internal rules into customer-facing questions.
 *
 * Every case here was a real defect found by the owner testing the deployed
 * site on 6 December 2026, or found while fixing those.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadRules } from '../src/playbook/index.ts';
import { precheckQuestions } from '../src/web/precheck.ts';
import { askACustomer, questionsForCustomers, exampleFor } from '../src/web/ask-a-customer.ts';

const rules = loadRules();
const CATEGORIES: [string, string | null][] = [
  ['cars', null], ['phones', 'iphone'], ['phones', 'android'],
  ['laptops', null], ['tvs', null], ['consoles', null],
];

// The plan's confirmations are already the plain questions — the layer is
// applied once, in `buildQuestionPlan`, for the website and WhatsApp alike.
const asked = (slug: string, variant: string | null) =>
  precheckQuestions(rules, slug, variant).map((q) => ({ id: q.id, ask: q.ask.split('\n')[0]!, covers: q.covers ?? [q.id] }));

describe('internal reasoning never reaches a customer', () => {
  // The question the Cars page actually asked, verbatim.
  test('the shop\'s view of the customer\'s honesty is not shown to them', () => {
    const internal = 'Can you confirm: finance settlement letter (a paid-off declaration from the '
      + 'customer is evidence against them if false, and a settlement letter from the bank is the '
      + 'only thing that actually proves it)?\n\nReply *yes*, *no*, or *not sure*.';
    const result = askACustomer(internal);
    if (result) {
      assert.doesNotMatch(result, /evidence against them/i);
      assert.doesNotMatch(result, /\(/, 'no parenthetical rationale');
    }
  });

  test('no question anywhere carries a bracket, an em dash, or WhatsApp instructions', () => {
    for (const [slug, variant] of CATEGORIES) {
      for (const question of asked(slug, variant)) {
        assert.doesNotMatch(question.ask, /\(|\)/, `${slug}: brackets in "${question.ask}"`);
        assert.doesNotMatch(question.ask, /[—–]/, `${slug}: em dash in "${question.ask}"`);
        assert.doesNotMatch(question.ask, /Reply \*/, `${slug}: WhatsApp tail in "${question.ask}"`);
        assert.doesNotMatch(question.ask, /\bMDM\b|worksheet|before accepting/i, `${slug}: staff shorthand in "${question.ask}"`);
      }
    }
  });

  test('every question reads as a question', () => {
    for (const [slug, variant] of CATEGORIES) {
      for (const question of asked(slug, variant)) {
        assert.match(question.ask, /\?$/, `${slug}: "${question.ask}"`);
        assert.match(question.ask, /^[A-Z]/, `${slug}: "${question.ask}" should be sentence-cased`);
        assert.ok(question.ask.length > 8, `${slug}: "${question.ask}" is too short to be a question`);
      }
    }
  });

  test('a rule that is only a staff note is dropped, not mangled', () => {
    assert.equal(askACustomer('test call for speakers'), null);
    assert.equal(askACustomer('Face ID check'), null);
    assert.equal(askACustomer('no MDM/school-management profile'), null);
    // Dropped rather than asked badly, because everything dropped here is
    // still checked in person at the inspection gate.
  });

  test('a shop requirement becomes a question about the customer\'s item', () => {
    assert.equal(askACustomer('Must be a Smart TV'), 'Is it a Smart TV?');
  });
});

describe('the same thing is not asked three times', () => {
  // The owner's complaint: the Cars page asked "Paid off?", "finance
  // settlement letter…", and "Bought outright, not on an account or payment
  // plan?" — three questions, one subject.
  test('cars asks about finance once, covering all three internal rules', () => {
    const questions = asked('cars', null);
    const finance = questions.filter((q) => /paid off|finance|instalments/i.test(q.ask));
    assert.equal(finance.length, 1, `asked about finance ${finance.length} times`);
    assert.ok(finance[0]!.covers.length >= 3, 'and it stands for the rules it replaced');
  });

  test('phones ask about account locks once, not five times', () => {
    const questions = asked('phones', 'android');
    const accounts = questions.filter((q) => /accounts and passwords/i.test(q.ask));
    assert.equal(accounts.length, 1);
    assert.ok(accounts[0]!.covers.length >= 4, 'covering iCloud, Activation Lock, Knox and the rest');
  });

  test('no category asks a customer more than four questions', () => {
    // Every extra question is a customer who gives up partway. Sixteen
    // self-certifications do not make the shop safer; the inspection gate
    // does, and it checks all of them with the item in hand.
    for (const [slug, variant] of CATEGORIES) {
      const count = asked(slug, variant).length;
      assert.ok(count <= 4, `${slug}${variant ? '/' + variant : ''} asks ${count}`);
      assert.ok(count >= 1, `${slug} asks nothing at all`);
    }
  });

  test('every question covers at least one real rule, so nothing is invented', () => {
    for (const [slug, variant] of CATEGORIES) {
      // A real rule: a line of the playbook's or the architecture's checklist
      // (a clause of one is `<line id>.<n>`), a section 5 declaration, or
      // section 3's "Box and charger", for laptops alone.
      const lines = rules.checklistFor(slug, variant).map((check) => check.id);
      const real = (id: string) => id.startsWith('declaration-') || (id === 'charger' && slug === 'laptops') || lines.some((line) => id === line || id.startsWith(`${line}.`));
      for (const question of asked(slug, variant)) {
        assert.ok(question.covers.length > 0, `${slug}: "${question.ask}" covers nothing`);
        for (const id of question.covers) {
          assert.ok(real(id), `${slug}: "${question.ask}" cites unknown rule ${id}`);
        }
      }
    }
  });
});

describe('category-specific examples', () => {
  // The defect as reported: the Cars page showed an iPhone example.
  test('cars does not mention a phone, and phones do not mention a car', () => {
    assert.doesNotMatch(exampleFor('cars').placeholder, /iphone|phone|battery health/i);
    assert.match(exampleFor('cars').placeholder, /golf|km|automatic/i);
    assert.doesNotMatch(exampleFor('phones').placeholder, /\bkm\b|mileage|transmission/i);
  });

  test('every category the playbook accepts has its own example and hint', () => {
    const seen = new Set<string>();
    for (const category of rules.categories) {
      const example = exampleFor(category.slug);
      assert.ok(example.placeholder.startsWith('e.g. '), `${category.slug} needs an example`);
      assert.ok(example.hint.length > 20, `${category.slug} needs a hint`);
      assert.ok(!seen.has(example.placeholder), `${category.slug} reuses another category's example`);
      seen.add(example.placeholder);
    }
  });

  test('an unknown category falls back to something generic, not to a phone', () => {
    const fallback = exampleFor('jewellery');
    assert.doesNotMatch(fallback.placeholder, /iphone/i);
    assert.match(fallback.placeholder, /make, model/i);
    assert.deepEqual(exampleFor(null), fallback);
  });

  test('the cars example mentions what EPAS-010 needs', () => {
    // Model year, derivative, engine, transmission and mileage are what the
    // vehicle standard asks for, and the placeholder is the only instruction
    // a customer gets about which details matter.
    const example = `${exampleFor('cars').placeholder} ${exampleFor('cars').hint}`;
    for (const term of [/year|20\d\d/, /engine|\d\.\d\s?L/i, /transmission|automatic|manual/i, /mileage|km/i]) {
      assert.match(example, term, `cars example should prompt for ${term}`);
    }
  });
});
