/**
 * Schema for step 1, trimmed to the MVP tables in architecture section 3.
 * The fuller list (commissions, storage_locations, buyers, disputes) is
 * deliberately not here until it is a felt gap.
 *
 * Migrations are append-only and tracked with `PRAGMA user_version`.
 */

export const MIGRATIONS: string[] = [
  // 1 — customers, conversations and the intake record
  `
  CREATE TABLE users (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    phone        TEXT NOT NULL UNIQUE,
    -- Lukas decides; the hire inspects and reports. No other tiers exist.
    role         TEXT NOT NULL CHECK (role IN ('owner', 'inspector')),
    created_at   TEXT NOT NULL
  );

  CREATE TABLE customers (
    id           TEXT PRIMARY KEY,
    phone        TEXT NOT NULL UNIQUE,
    name         TEXT,
    id_number    TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  );

  CREATE TABLE conversations (
    id           TEXT PRIMARY KEY,
    customer_id  TEXT NOT NULL REFERENCES customers(id),
    status       TEXT NOT NULL CHECK (status IN ('active', 'closed')),
    -- Serialised intake state machine position.
    state        TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  );
  CREATE INDEX conversations_customer ON conversations(customer_id, status);

  CREATE TABLE messages (
    id                   TEXT PRIMARY KEY,
    conversation_id      TEXT NOT NULL REFERENCES conversations(id),
    direction            TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    -- WhatsApp's own id, used to drop duplicate webhook deliveries.
    provider_message_id  TEXT UNIQUE,
    body                 TEXT NOT NULL DEFAULT '',
    media_id             TEXT,
    created_at           TEXT NOT NULL
  );
  CREATE INDEX messages_conversation ON messages(conversation_id, created_at);

  CREATE TABLE items (
    id                TEXT PRIMARY KEY,
    customer_id       TEXT NOT NULL REFERENCES customers(id),
    conversation_id   TEXT REFERENCES conversations(id),
    category_slug     TEXT NOT NULL,
    variant           TEXT,
    description       TEXT NOT NULL DEFAULT '',
    -- Answers to the screening questions, as {checklistItemId: answer}.
    declared_details  TEXT NOT NULL DEFAULT '{}',
    status            TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
  );

  CREATE TABLE item_photos (
    id            TEXT PRIMARY KEY,
    item_id       TEXT NOT NULL REFERENCES items(id),
    kind          TEXT NOT NULL,
    -- Encrypted blob on disk; identity documents never sit in plaintext.
    media_path    TEXT NOT NULL,
    sha256        TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );
  CREATE INDEX item_photos_item ON item_photos(item_id);

  CREATE TABLE inspections (
    id          TEXT PRIMARY KEY,
    item_id     TEXT NOT NULL REFERENCES items(id),
    -- 'remote' = customer's own answers; 'in-person' = the hire's check.
    stage       TEXT NOT NULL CHECK (stage IN ('remote', 'in-person')),
    results     TEXT NOT NULL,
    outstanding TEXT NOT NULL DEFAULT '[]',
    complete    INTEGER NOT NULL DEFAULT 0,
    recorded_by TEXT,
    created_at  TEXT NOT NULL
  );
  CREATE INDEX inspections_item ON inspections(item_id);

  CREATE TABLE valuations (
    id                    TEXT PRIMARY KEY,
    item_id               TEXT NOT NULL REFERENCES items(id),
    estimates             TEXT NOT NULL,
    assessed_value_cents  INTEGER NOT NULL,
    suggested_loan_cents  INTEGER NOT NULL,
    formula               TEXT NOT NULL,
    workings              TEXT NOT NULL DEFAULT '[]',
    -- Engine output and Lukas's override are both kept (architecture 2.2).
    override_cents        INTEGER,
    override_note         TEXT,
    created_at            TEXT NOT NULL
  );
  CREATE INDEX valuations_item ON valuations(item_id);

  CREATE TABLE approvals (
    id                    TEXT PRIMARY KEY,
    item_id               TEXT NOT NULL REFERENCES items(id),
    valuation_id          TEXT REFERENCES valuations(id),
    conversation_id       TEXT REFERENCES conversations(id),
    status                TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
    -- Null when no market estimate exists yet and Lukas sets the amount himself.
    suggested_loan_cents  INTEGER,
    approved_loan_cents   INTEGER,
    decided_by            TEXT REFERENCES users(id),
    decided_at            TEXT,
    note                  TEXT,
    created_at            TEXT NOT NULL
  );
  CREATE INDEX approvals_status ON approvals(status, created_at);

  CREATE TABLE loans (
    id                TEXT PRIMARY KEY,
    customer_id       TEXT NOT NULL REFERENCES customers(id),
    item_id           TEXT NOT NULL REFERENCES items(id),
    approval_id       TEXT REFERENCES approvals(id),
    principal_cents   INTEGER NOT NULL,
    rate_pct          REAL NOT NULL,
    rate_rule         TEXT NOT NULL,
    term_days         INTEGER NOT NULL,
    interest_cents    INTEGER NOT NULL,
    start_date        TEXT NOT NULL,
    due_date          TEXT NOT NULL,
    grace_ends_date   TEXT NOT NULL,
    status            TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
  );

  CREATE TABLE ledger_entries (
    id                 TEXT PRIMARY KEY,
    loan_id            TEXT NOT NULL REFERENCES loans(id),
    entry_type         TEXT NOT NULL,
    amount_cents       INTEGER NOT NULL,
    memo               TEXT NOT NULL DEFAULT '',
    actor              TEXT NOT NULL,
    -- Corrections are new reversing entries; the original always stays.
    reverses_entry_id  TEXT REFERENCES ledger_entries(id),
    created_at         TEXT NOT NULL
  );
  CREATE INDEX ledger_entries_loan ON ledger_entries(loan_id, created_at);
  CREATE UNIQUE INDEX ledger_entries_one_reversal ON ledger_entries(reverses_entry_id)
    WHERE reverses_entry_id IS NOT NULL;

  -- The ledger is append-only at the database level, not merely by convention.
  CREATE TRIGGER ledger_entries_immutable_update BEFORE UPDATE ON ledger_entries
  BEGIN
    SELECT RAISE(ABORT, 'ledger entries are immutable — post a reversing entry instead');
  END;

  CREATE TRIGGER ledger_entries_immutable_delete BEFORE DELETE ON ledger_entries
  BEGIN
    SELECT RAISE(ABORT, 'ledger entries cannot be deleted — post a reversing entry instead');
  END;

  CREATE TABLE audit_log (
    id          TEXT PRIMARY KEY,
    at          TEXT NOT NULL,
    actor       TEXT NOT NULL,
    action      TEXT NOT NULL,
    entity      TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    details     TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX audit_log_entity ON audit_log(entity, entity_id, at);
  `,

  // 2 — contracts, generated from an approved application and signed before handover
  `
  CREATE TABLE contracts (
    id                TEXT PRIMARY KEY,
    approval_id       TEXT NOT NULL REFERENCES approvals(id),
    customer_id       TEXT NOT NULL REFERENCES customers(id),
    item_id           TEXT NOT NULL REFERENCES items(id),
    -- Set when the customer signs: the loan starts at handover, not at approval.
    loan_id           TEXT REFERENCES loans(id),
    -- Human reference, e.g. EPP-2026-0007.
    number            TEXT NOT NULL UNIQUE,
    -- Secret in the signing link. Not guessable, not reused.
    token             TEXT NOT NULL UNIQUE,
    principal_cents   INTEGER NOT NULL,
    rate_pct          REAL NOT NULL,
    rate_rule         TEXT NOT NULL,
    term_days         INTEGER NOT NULL,
    interest_cents    INTEGER NOT NULL,
    total_due_cents   INTEGER NOT NULL,
    start_date        TEXT NOT NULL,
    due_date          TEXT NOT NULL,
    grace_ends_date   TEXT NOT NULL,
    -- The exact document put in front of the customer, kept verbatim.
    body_html         TEXT NOT NULL,
    body_sha256       TEXT NOT NULL,
    status            TEXT NOT NULL CHECK (status IN ('pending', 'signed', 'void')),
    expires_at        TEXT NOT NULL,
    signed_at         TEXT,
    signed_name       TEXT,
    signed_id_number  TEXT,
    -- Encrypted signature image on disk.
    signature_path    TEXT,
    created_at        TEXT NOT NULL
  );
  CREATE INDEX contracts_approval ON contracts(approval_id);
  CREATE INDEX contracts_status ON contracts(status, created_at);

  -- What was signed must stay exactly as it was signed. A wrong contract is
  -- voided and reissued, never edited.
  CREATE TRIGGER contracts_body_immutable BEFORE UPDATE OF body_html, body_sha256 ON contracts
  BEGIN
    SELECT RAISE(ABORT, 'a contract body cannot be edited — void it and issue a new one');
  END;
  `,

  // 3 — possible-duplicate customers (architecture 2.6). Records are never
  // merged automatically: a pair is flagged, Lukas rules on it, and both rows
  // stay with the duplicate pointing at the record that survives.
  `
  ALTER TABLE customers ADD COLUMN merged_into TEXT REFERENCES customers(id);

  CREATE TABLE duplicate_flags (
    id                 TEXT PRIMARY KEY,
    -- Always stored with the older record first, so a pair is only flagged once.
    customer_id        TEXT NOT NULL REFERENCES customers(id),
    other_customer_id  TEXT NOT NULL REFERENCES customers(id),
    score              REAL NOT NULL,
    reasons            TEXT NOT NULL,
    status             TEXT NOT NULL CHECK (status IN ('pending', 'same', 'different')),
    decided_by         TEXT REFERENCES users(id),
    decided_at         TEXT,
    created_at         TEXT NOT NULL
  );
  CREATE UNIQUE INDEX duplicate_flags_pair ON duplicate_flags(customer_id, other_customer_id);
  CREATE INDEX duplicate_flags_status ON duplicate_flags(status, created_at);
  `,

  // 4 — website pre-checks. No name, no number, no photos: the website asks for
  // nothing that identifies anyone, so this is a record of demand, not of people.
  `
  CREATE TABLE prechecks (
    id             TEXT PRIMARY KEY,
    category_slug  TEXT NOT NULL,
    variant        TEXT,
    description    TEXT NOT NULL DEFAULT '',
    answers        TEXT NOT NULL DEFAULT '{}',
    status         TEXT NOT NULL,
    created_at     TEXT NOT NULL
  );
  CREATE INDEX prechecks_category ON prechecks(category_slug, created_at);
  `,

  // 5 — importing the Eppic workbook (architecture step 7). The ledger cannot
  // be deleted from, so an import has to be safe to get wrong: every row it
  // creates is recorded against its source reference, which makes a re-run
  // skip what it already did, and makes a bad import reversible by posting
  // reversing entries rather than by removing anything.
  `
  CREATE TABLE imports (
    id             TEXT PRIMARY KEY,
    -- File name and digest: which workbook, and which version of it.
    source         TEXT NOT NULL,
    source_sha256  TEXT NOT NULL,
    status         TEXT NOT NULL CHECK (status IN ('complete', 'reverted')),
    summary        TEXT NOT NULL DEFAULT '{}',
    actor          TEXT NOT NULL,
    created_at     TEXT NOT NULL,
    reverted_at    TEXT,
    reverted_note  TEXT
  );
  CREATE INDEX imports_created ON imports(created_at);

  CREATE TABLE imported_rows (
    id            TEXT PRIMARY KEY,
    import_id     TEXT NOT NULL REFERENCES imports(id),
    source_sheet  TEXT NOT NULL,
    -- The workbook's own identifier: LN0001, CUST0068, ITM0001.
    source_ref    TEXT NOT NULL,
    entity        TEXT NOT NULL CHECK (entity IN ('customer', 'item', 'loan')),
    entity_id     TEXT NOT NULL,
    reverted      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL
  );
  -- One live record per workbook row, so importing the same book twice cannot
  -- post the same loan twice. Reverted rows drop out and may be imported again.
  CREATE UNIQUE INDEX imported_rows_source ON imported_rows(source_sheet, source_ref, entity)
    WHERE reverted = 0;
  CREATE INDEX imported_rows_import ON imported_rows(import_id, entity);
  `,

  // 6 — what Lukas's corrections taught the system (playbook section 3).
  //
  // When he overrides an estimate, that decision is better information than
  // the estimate was, so it is reused for the next item of the same kind
  // instead of estimating from scratch. It expires: second-hand prices move,
  // and a stale correction is worse than a fresh estimate. The window is the
  // playbook's, not a constant here.
  //
  // Rows are never updated — a later adjustment is a new row that supersedes
  // the earlier one, so what he decided and when stays readable.
  `
  CREATE TABLE price_adjustments (
    id                   TEXT PRIMARY KEY,
    -- What kind of item this applies to: category, variant and a normalised
    -- form of the description, so "iPhone 13 Pro 256GB" matches itself later.
    fingerprint          TEXT NOT NULL,
    category_slug        TEXT NOT NULL,
    variant              TEXT,
    description          TEXT NOT NULL DEFAULT '',
    -- The item this was decided on, kept so the working can be traced back.
    item_id              TEXT REFERENCES items(id),
    valuation_id         TEXT REFERENCES valuations(id),
    -- What the engine suggested, and what Lukas made it.
    suggested_loan_cents INTEGER,
    loan_cents           INTEGER NOT NULL,
    buy_now_cents        INTEGER,
    assessed_value_cents INTEGER,
    note                 TEXT NOT NULL DEFAULT '',
    adjusted_by          TEXT NOT NULL REFERENCES users(id),
    created_at           TEXT NOT NULL,
    -- created_at + the playbook's window, resolved when the row is written.
    expires_at           TEXT NOT NULL
  );
  CREATE INDEX price_adjustments_lookup ON price_adjustments(fingerprint, expires_at);
  CREATE INDEX price_adjustments_recent ON price_adjustments(created_at);
  `,

  // 7 — every figure on the quote is adjustable, not just the loan. The market
  // value is the top of the chain the playbook's formula runs down, so it has
  // to be correctable too: get it right and the rest follows.
  `
  ALTER TABLE price_adjustments ADD COLUMN market_value_cents INTEGER;
  `,

  // 8 — how a member of staff proves who they are on the web pages.
  //
  // A signed link each, bookmarked once, rather than passwords. For two
  // people, a password is a thing to reset, forget and phish; a link is a
  // thing to rotate. The token is the credential, so it is stored hashed —
  // a copy of this database must not hand someone the keys.
  //
  // Revoking is a timestamp, not a delete: who had access and when is part
  // of the audit trail, and an employee who leaves should stay on the record.
  `
  CREATE TABLE staff_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id),
    -- SHA-256 of the token. The token itself is shown once, at issue.
    token_sha256 TEXT NOT NULL UNIQUE,
    label        TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at   TEXT,
    revoked_by   TEXT REFERENCES users(id)
  );
  CREATE INDEX staff_tokens_user ON staff_tokens(user_id, revoked_at);
  `,

  // 9 — the shop-floor inspection, as a job someone owns.
  //
  // `inspections` already records what was found. This is the piece in front
  // of it: a job appears when Lukas approves in principle, somebody claims it,
  // and it comes back with a name against it. One job, one owner — two people
  // half-checking the same phone is how a check gets skipped by both.
  //
  // Deliberately holds no money. The staff screen is built from this table and
  // nothing else, so the valuation cannot reach it: an inspector who knows the
  // figure has a reason to wave something through, which is the same worry the
  // playbook already has about friendly car mechanics.
  `
  CREATE TABLE inspection_jobs (
    id            TEXT PRIMARY KEY,
    item_id       TEXT NOT NULL REFERENCES items(id),
    approval_id   TEXT REFERENCES approvals(id),
    status        TEXT NOT NULL CHECK (status IN ('open', 'claimed', 'submitted', 'cancelled')),
    claimed_by    TEXT REFERENCES users(id),
    claimed_at    TEXT,
    -- [{ checkId, text, answer: 'pass'|'fail'|'na', note }] — one per check,
    -- and the worksheet will not submit until every check has an answer.
    results       TEXT NOT NULL DEFAULT '[]',
    -- What the inspector wrote in their own words.
    findings      TEXT NOT NULL DEFAULT '',
    outcome       TEXT CHECK (outcome IN ('pass', 'fail')),
    submitted_at  TEXT,
    created_at    TEXT NOT NULL
  );
  CREATE INDEX inspection_jobs_status ON inspection_jobs(status, created_at);
  CREATE INDEX inspection_jobs_claimed ON inspection_jobs(claimed_by, status);
  -- An item is inspected once at a time; a second open job for the same item
  -- would mean two people working from two different worksheets.
  CREATE UNIQUE INDEX inspection_jobs_one_live ON inspection_jobs(item_id)
    WHERE status IN ('open', 'claimed');
  `,

  // 10 — items outside the five categories.
  //
  // Playbook section 2, "Something else": a smartwatch or a camera is not
  // refused by the agent. The customer is told we don't usually take it, Lukas
  // is asked, and the conversation waits for his answer. This table is that
  // wait made durable — a question asked at 20:00 is still asked at 08:00 the
  // next morning, and the customer is not silently dropped.
  //
  // The decision is kept after it is made, so the second person asking about a
  // smartwatch can be answered from what Lukas already said about the first.
  `
  CREATE TABLE category_requests (
    id              TEXT PRIMARY KEY,
    customer_id     TEXT NOT NULL REFERENCES customers(id),
    conversation_id TEXT REFERENCES conversations(id),
    -- What the customer said they have, verbatim. Not a slug: there is no
    -- category for it, which is the whole reason this row exists.
    description     TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'refused')),
    -- Lukas's word of reason, shown to nobody but kept for the next time.
    reason          TEXT NOT NULL DEFAULT '',
    decided_by      TEXT REFERENCES users(id),
    decided_at      TEXT,
    created_at      TEXT NOT NULL
  );
  CREATE INDEX category_requests_status ON category_requests(status, created_at);
  -- One open question per customer: asking Lukas twice about the same person's
  -- item is how he starts ignoring the messages.
  CREATE UNIQUE INDEX category_requests_one_pending ON category_requests(customer_id)
    WHERE status = 'pending';
  `,

  // 11 — handover to a human (docs/tasks/003).
  //
  // The agent answers everything by default, which is right: it is the only
  // thing here that can reply to ten people at 21:00 without getting tired.
  // But a figure being negotiated, a dispute about a loan that already exists,
  // or somebody asking for a person are not its to answer.
  //
  // A taken thread stays taken until BACK. There is deliberately no timeout:
  // an automatic resume halfway through somebody's complaint is worse than
  // silence. `held_by` null with `taken_at` set never happens — they move
  // together — but the intake state is untouched either way, so handing back
  // resumes mid-flow rather than starting over.
  `
  ALTER TABLE conversations ADD COLUMN held_by TEXT REFERENCES users(id);
  ALTER TABLE conversations ADD COLUMN held_reason TEXT NOT NULL DEFAULT '';
  ALTER TABLE conversations ADD COLUMN taken_at TEXT;
  CREATE INDEX conversations_held ON conversations(held_by) WHERE held_by IS NOT NULL;
  `,

  // 12 — a document Lukas approved around (playbook section 5, "Waiving a
  // document").
  //
  // The requirement itself never moves. The agent always asks, the website
  // always lists it, and no customer is ever told they do not need it. What
  // this records is Lukas deciding, on one item, with the gap in front of him,
  // that the file is good enough without it — because he knows the person.
  //
  // A row per requirement rather than a flag on the approval, so the answer to
  // "what exactly did he wave through, and when?" is a query and not an
  // inference. It is deliberately scoped to the item: it is not a rule about
  // that customer and must not carry to their next loan.
  `
  CREATE TABLE waivers (
    id           TEXT PRIMARY KEY,
    item_id      TEXT NOT NULL REFERENCES items(id),
    approval_id  TEXT REFERENCES approvals(id),
    -- The question id from the plan, e.g. photo-id or phones-4.2.
    requirement  TEXT NOT NULL,
    -- As it read to him at the time, so the record survives a reworded plan.
    label        TEXT NOT NULL DEFAULT '',
    waived_by    TEXT NOT NULL REFERENCES users(id),
    created_at   TEXT NOT NULL
  );
  CREATE UNIQUE INDEX waivers_once ON waivers(item_id, requirement);
  CREATE INDEX waivers_item ON waivers(item_id);
  `,

  // 13 — dated price evidence (Codex). Kept separate from Lukas's own price
  // corrections in `price_adjustments`: a model's guess does not become his
  // decision by having been written down, which is the playbook's wording in
  // section 3.
  //
  // Migrations are append-only in practice — never renumber one to tidy up,
  // because the number is what a deployed database has already recorded.
  `
  CREATE TABLE market_observations (
    id TEXT PRIMARY KEY,
    category_slug TEXT NOT NULL,
    variant TEXT,
    description TEXT NOT NULL,
    estimates TEXT NOT NULL,
    observed_at TEXT NOT NULL
  );
  CREATE INDEX market_observations_recent ON market_observations(category_slug, variant, observed_at);
  `,

  // 14 — when each number last messaged us, for Meta's 24-hour window.
  //
  // WhatsApp only delivers a free-form message within 24 hours of the *user's*
  // last message to the business. Outside it, only a pre-approved template
  // arrives — and a free-form send does not fail loudly, it simply never
  // reaches anybody. So the one thing the system must know before sending is
  // when that number last spoke to us.
  //
  // One row per phone number rather than a query over `messages`, for three
  // reasons found by asking:
  //
  //   1. The window belongs to the *number*, not a conversation. A customer
  //      who has borrowed twice has two conversations, one of them closed, and
  //      a new conversation opening does not reopen their window.
  //   2. Lukas and the hire have no conversation at all. Their inbound
  //      messages were recorded nowhere, so the system could not tell whether
  //      the approval request — the message every decision in this project
  //      depends on — would even be delivered.
  //   3. It holds Meta's own send time, not ours. A webhook delivered after an
  //      outage would otherwise look freshly received and open a window that
  //      closed days ago.
  //
  // `last_inbound_at` is Meta's timestamp where we have it. A row that
  // predates this table has none, and the absence is deliberately not filled
  // in: unknown must read as "closed", because guessing "open" means a silent
  // non-delivery, and guessing "closed" only costs a template.
  `
  CREATE TABLE inbound_windows (
    phone           TEXT PRIMARY KEY,
    last_inbound_at TEXT NOT NULL,
    -- 'meta' when it is the platform's own send time, 'received' when all we
    -- had was the moment the webhook reached us. A caller deciding whether to
    -- risk a free-form send is entitled to know which.
    source          TEXT NOT NULL CHECK (source IN ('meta', 'received')),
    updated_at      TEXT NOT NULL
  );
  `,

  // 15 — reserve before sending: no duplicate notice after a crash/restart.
  // 'sending' after restart means unknown delivery, not permission to retry.
  `
  CREATE TABLE collection_notices (
    loan_id TEXT NOT NULL REFERENCES loans(id),
    kind TEXT NOT NULL CHECK (kind IN ('reminder', 'final')),
    state TEXT NOT NULL CHECK (state IN ('sending', 'accepted', 'failed')),
    provider_message_id TEXT,
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (loan_id, kind)
  );
  `,
  // 16 — deduplicate customer AND owner commands across Twilio retries/restarts.
  // A processing/failed receipt must be reconciled, never blindly replayed.
  `
  CREATE TABLE twilio_receipts (
    message_id TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN ('processing', 'handled', 'failed')),
    created_at TEXT NOT NULL
  );
  `,
  // 17 — when the item physically arrived, and who says so.
  //
  // Lukas, 30 October 2026: "They can't sign until the item has been
  // received, so when they sign it is assumed that the item has been
  // received by our staff and is in the possession of the pawn shop."
  //
  // That rule is what makes the rest of the accounting correct. Signing
  // creates the loan, posts the principal and the interest and starts the
  // 30-day clock — which is right *only* if signing cannot happen before the
  // item is in the shop. Nothing enforced that: the signing link went out by
  // WhatsApp and a customer could open it at home days before travelling in,
  // owing interest on an item still in their kitchen, while the agreement
  // told them the loan started at handover.
  //
  // Recording receipt is not an approval and is not withheld from staff —
  // the hire takes the item in and inspects it. Deciding the money stays
  // Lukas's and is unaffected.
  `
  ALTER TABLE items ADD COLUMN received_at TEXT;
  ALTER TABLE items ADD COLUMN received_by TEXT REFERENCES users(id);
  `,
  // 18 — the lead: which figure they chose, and who they are.
  //
  // Lukas, 24 November 2026: "Somebody must only sign up after they choose
  // the amounts. After the evaluator runs and gives numbers, after they
  // choose the number, then they must sign up to continue."
  //
  // Until now the website recorded that a pre-check happened and nothing
  // about the person. Every figure was shown at once and the only action was
  // "Continue on WhatsApp", so the shop never learned which of the two deals
  // a visitor actually wanted, and learned nothing at all about anyone who
  // did not go on to send a message.
  //
  // Nullable throughout, deliberately: a visitor who looks at the figures and
  // leaves is still a recorded pre-check, as before. These columns fill in
  // only once they choose, which is the moment they stop being a visitor.
  //
  // The two figures shown are stored when the estimate is made, and the one
  // chosen is copied across when they choose. Both, deliberately:
  //
  //   - The figure they were shown is the figure they decided on. Pricing the
  //     item again at the choosing step could return a different number, and
  //     moving the amount after somebody has picked it is how trust is lost —
  //     quite apart from paying for the same estimate twice.
  //   - It cannot come back through the form instead. A hidden field is
  //     whatever the browser says it is, so a forged post would file a lead at
  //     an invented figure. The server has to be able to look it up.
  `
  ALTER TABLE prechecks ADD COLUMN quote_loan_cents INTEGER;
  ALTER TABLE prechecks ADD COLUMN quote_buy_now_cents INTEGER;
  ALTER TABLE prechecks ADD COLUMN chosen_option TEXT;
  ALTER TABLE prechecks ADD COLUMN chosen_amount_cents INTEGER;
  ALTER TABLE prechecks ADD COLUMN lead_name TEXT;
  ALTER TABLE prechecks ADD COLUMN lead_phone TEXT;
  ALTER TABLE prechecks ADD COLUMN chosen_at TEXT;
  CREATE INDEX prechecks_leads ON prechecks(chosen_at) WHERE chosen_at IS NOT NULL;
  `,
  // 19 — permanent business knowledge, and the proposals waiting to become it.
  //
  // The shop's accumulated expertise, which is meant to outlast any AI
  // provider, any model and any rewrite of the chat interface. It is the thing
  // the business is supposed to be building.
  //
  // WHY THIS IS NOT `price_adjustments`, the table that already looks like it
  // ought to do this job: that one expires after fourteen days, deliberately,
  // because Lukas said so — "if I gave you a certain price within those 2
  // weeks we can use that price again, after that we need to research a new
  // price." That is right for a price and wrong for knowledge. "An iPhone
  // with a swollen battery is a decline, not a discount" does not go stale in
  // a fortnight; "an iPhone 13 Pro is worth N$3,500" does. Putting both in
  // one table breaks one of them, so they stay separate.
  //
  // Everything arrives as a proposal. `status` is the whole safety model:
  //   proposed  — anyone or anything may create this. Carries no authority.
  //   approved  — the owner said yes. This is the only status that is read
  //               back as business knowledge.
  //   rejected  — the owner said no. Kept, so the same suggestion is not
  //               endlessly re-proposed.
  //   superseded— replaced by a later record, which names it in `supersedes`.
  //   archived  — withdrawn from use without being wrong.
  //
  // `approved_by` is a hard foreign key to a user and the CHECK ties it to
  // the status, so an approved row without an approver cannot exist at all —
  // not through a bug, not through a tool call, not through a prompt. The
  // authority lives in the schema rather than in instructions to a model.
  //
  // `source` records where a claim came from: owner, staff, customer,
  // research, ai, outcome. A customer's market observation and the owner's
  // ruling can both be stored without the first ever being mistaken for the
  // second.
  `
  CREATE TABLE knowledge (
    id              TEXT PRIMARY KEY,
    -- What kind of claim: 'valuation', 'inspection', 'fraud', 'market',
    -- 'policy', 'process', 'category'. Free text rather than a CHECK, so a
    -- new kind of knowledge does not need a migration.
    kind            TEXT NOT NULL,
    -- One sentence, how the owner would say it. This is what gets retrieved
    -- and shown, so it has to stand alone.
    claim           TEXT NOT NULL,
    -- The reasoning, evidence and circumstances. Longer form.
    detail          TEXT NOT NULL DEFAULT '',
    -- Where it applies. NULL category means it applies everywhere.
    category_slug   TEXT,
    variant         TEXT,
    -- Free-text specification scope, e.g. "iPhone 13 and later, 128GB+".
    applies_to      TEXT NOT NULL DEFAULT '',
    -- 'NA' for Namibia-wide, 'Windhoek', or empty for no geographic limit.
    region          TEXT NOT NULL DEFAULT '',

    source          TEXT NOT NULL CHECK (source IN ('owner','staff','customer','research','ai','outcome')),
    -- The user behind it where there is one; NULL for ai/research/outcome.
    author          TEXT REFERENCES users(id),
    -- Supporting evidence as JSON: urls, dates, loan refs, prices.
    evidence        TEXT NOT NULL DEFAULT '[]',
    confidence      TEXT NOT NULL DEFAULT 'unverified'
                      CHECK (confidence IN ('unverified','observed','corroborated','established')),

    status          TEXT NOT NULL DEFAULT 'proposed'
                      CHECK (status IN ('proposed','approved','rejected','superseded','archived')),
    -- Only the owner may approve, and an approved row must name who did.
    approved_by     TEXT REFERENCES users(id),
    approved_at     TEXT,
    -- Why it was rejected or archived, for the next person who proposes it.
    decision_note   TEXT NOT NULL DEFAULT '',

    -- Knowledge that genuinely should be revisited can say so. NULL means it
    -- does not expire, which is the point of this table.
    review_after    TEXT,

    supersedes      TEXT REFERENCES knowledge(id),
    version         INTEGER NOT NULL DEFAULT 1,

    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,

    -- An approved row must name who approved it. Deliberately one-directional:
    -- a record that was approved and is later superseded or archived keeps its
    -- approver, because who accepted it and when is history worth holding. The
    -- two-way form of this check (status = 'approved') = (approved_by IS NOT
    -- NULL) was the first thing written here and it made superseding an
    -- approved record impossible.
    CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
  );
  CREATE INDEX knowledge_live ON knowledge(status, kind, category_slug);
  CREATE INDEX knowledge_queue ON knowledge(status, created_at) WHERE status = 'proposed';

  -- Full-text search over the claim and its detail, so retrieval into a new
  -- conversation does not depend on an embedding service being reachable.
  -- Semantic retrieval can be added alongside this later; it should not be a
  -- prerequisite for the thing working.
  CREATE VIRTUAL TABLE knowledge_fts USING fts5(
    claim, detail, applies_to,
    content = 'knowledge',
    content_rowid = 'rowid',
    tokenize = 'porter unicode61'
  );
  CREATE TRIGGER knowledge_fts_insert AFTER INSERT ON knowledge BEGIN
    INSERT INTO knowledge_fts(rowid, claim, detail, applies_to)
      VALUES (new.rowid, new.claim, new.detail, new.applies_to);
  END;
  CREATE TRIGGER knowledge_fts_delete AFTER DELETE ON knowledge BEGIN
    INSERT INTO knowledge_fts(knowledge_fts, rowid, claim, detail, applies_to)
      VALUES ('delete', old.rowid, old.claim, old.detail, old.applies_to);
  END;
  CREATE TRIGGER knowledge_fts_update AFTER UPDATE ON knowledge BEGIN
    INSERT INTO knowledge_fts(knowledge_fts, rowid, claim, detail, applies_to)
      VALUES ('delete', old.rowid, old.claim, old.detail, old.applies_to);
    INSERT INTO knowledge_fts(rowid, claim, detail, applies_to)
      VALUES (new.rowid, new.claim, new.detail, new.applies_to);
  END;

  -- A refusal to let anything but an approval set 'approved'. The capability
  -- check in access.ts is the first line; this is the one that holds even if
  -- a future tool, prompt or bug gets past it. Defence in depth, in the same
  -- spirit as the append-only ledger triggers.
  CREATE TRIGGER knowledge_approval_is_owners BEFORE UPDATE OF status ON knowledge
  WHEN new.status = 'approved' AND (
    new.approved_by IS NULL
    OR NOT EXISTS (SELECT 1 FROM users WHERE id = new.approved_by AND role = 'owner')
  )
  BEGIN
    SELECT RAISE(ABORT, 'knowledge can only be approved by the owner');
  END;
  CREATE TRIGGER knowledge_approval_is_owners_insert BEFORE INSERT ON knowledge
  WHEN new.status = 'approved' AND (
    new.approved_by IS NULL
    OR NOT EXISTS (SELECT 1 FROM users WHERE id = new.approved_by AND role = 'owner')
  )
  BEGIN
    SELECT RAISE(ABORT, 'knowledge can only be approved by the owner');
  END;
  `,
  // 20 — every AI call, what it cost, and whether it was allowed.
  //
  // Nothing recorded what the valuation AI spent, so the first anyone would
  // know about a runaway was the invoice. This is the ledger the spend gate
  // reads, and the reason it is a table rather than a counter is that "how
  // much have we spent today" and "what did we spend it on" are the same
  // question asked at different zoom levels.
  //
  // Cost is stored in micro-dollars — integers — like every other amount in
  // this system. A budget compared with floating point drifts, and a spending
  // cap is the worst possible place for that.
  //
  // `price_in_micro` and `price_out_micro` record the per-million-token price
  // used at the time, so a later price change does not rewrite the history of
  // what the shop actually spent. Model prices move; this table should still
  // add up next year.
  //
  // `allowed` is false for a call the gate refused. Those rows matter more
  // than the successful ones: they are how a ceiling that is set too low
  // shows up as "the suggestion stopped appearing" rather than as a mystery.
  `
  CREATE TABLE ai_spend (
    id                TEXT PRIMARY KEY,
    at                TEXT NOT NULL,
    -- 'valuation', 'studio', 'research'. What the money was for.
    purpose           TEXT NOT NULL,
    model             TEXT NOT NULL,
    prompt_tokens     INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    cost_micro_usd    INTEGER NOT NULL DEFAULT 0,
    price_in_micro    INTEGER NOT NULL DEFAULT 0,
    price_out_micro   INTEGER NOT NULL DEFAULT 0,
    -- Whether the call happened. False means the gate stopped it.
    allowed           INTEGER NOT NULL DEFAULT 1 CHECK (allowed IN (0, 1)),
    -- Why it was refused, for the row the owner will be looking at.
    refusal           TEXT NOT NULL DEFAULT '',
    item_id           TEXT REFERENCES items(id),
    actor             TEXT NOT NULL DEFAULT 'agent'
  );
  CREATE INDEX ai_spend_at ON ai_spend(at);
  CREATE INDEX ai_spend_allowed ON ai_spend(allowed, at);
  `,
  // 21 — authorising a sale, and the photographs that must precede a listing.
  //
  // Lukas, 6 December 2026, describing the sequence he wants:
  //
  //   "before taking pictures, you must first ask, is this item ready to be
  //    sold? Has been forfeited, grace period has passed, it's not paid for,
  //    should we sell this one? So once I approve sale, then it must drop
  //    tasks to ensure that proper pictures of the item is taken."
  //
  // So the order is lawful basis, then his decision, then photographs, then a
  // listing — and never a listing first. An item still under loan, still
  // within grace, or paid off belongs to the customer, and the three
  // confirmations exist so it cannot become stock by accident.
  //
  // Each basis is stored as its own column rather than one "approved" flag,
  // because they are different claims and the register a dealer has to be
  // able to show should record which of them was asserted and when.
  //
  // `photo_task_*` is the job his staff get. `listed_at` cannot be set until
  // the photographs are in, which is enforced by trigger below rather than
  // only in code.
  `
  CREATE TABLE sale_authorizations (
    id                TEXT PRIMARY KEY,
    item_id           TEXT NOT NULL REFERENCES items(id),
    loan_id           TEXT REFERENCES loans(id),

    -- The lawful basis, each confirmed explicitly by the owner.
    forfeited         INTEGER NOT NULL DEFAULT 0 CHECK (forfeited IN (0,1)),
    grace_passed      INTEGER NOT NULL DEFAULT 0 CHECK (grace_passed IN (0,1)),
    unpaid            INTEGER NOT NULL DEFAULT 0 CHECK (unpaid IN (0,1)),

    -- 'pending' until he answers, then 'authorized' or 'declined'.
    status            TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','authorized','declined','withdrawn')),
    -- Only the owner may authorise, and an authorised row must name him.
    authorized_by     TEXT REFERENCES users(id),
    authorized_at     TEXT,
    note              TEXT NOT NULL DEFAULT '',

    -- The photograph job that follows authorisation.
    photo_task_at     TEXT,
    photos_done_at    TEXT,
    photos_done_by    TEXT REFERENCES users(id),

    -- When it actually went on sale. Refused before photographs exist.
    listed_at         TEXT,
    listed_price_cents INTEGER,

    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,

    CHECK (status <> 'authorized' OR (authorized_by IS NOT NULL AND authorized_at IS NOT NULL)),
    -- All three bases must be asserted for an authorisation to stand.
    CHECK (status <> 'authorized' OR (forfeited = 1 AND grace_passed = 1 AND unpaid = 1))
  );
  CREATE INDEX sale_auth_item ON sale_authorizations(item_id);
  CREATE INDEX sale_auth_queue ON sale_authorizations(status, created_at);
  CREATE UNIQUE INDEX sale_auth_one_live ON sale_authorizations(item_id)
    WHERE status IN ('pending','authorized');

  -- Only the owner authorises a sale. The capability check in code is the
  -- first line; this holds even if a future tool or a bug gets past it.
  CREATE TRIGGER sale_auth_is_owners BEFORE UPDATE OF status ON sale_authorizations
  WHEN new.status = 'authorized' AND (
    new.authorized_by IS NULL
    OR NOT EXISTS (SELECT 1 FROM users WHERE id = new.authorized_by AND role = 'owner')
  )
  BEGIN
    SELECT RAISE(ABORT, 'a sale can only be authorized by the owner');
  END;
  CREATE TRIGGER sale_auth_is_owners_insert BEFORE INSERT ON sale_authorizations
  WHEN new.status = 'authorized' AND (
    new.authorized_by IS NULL
    OR NOT EXISTS (SELECT 1 FROM users WHERE id = new.authorized_by AND role = 'owner')
  )
  BEGIN
    SELECT RAISE(ABORT, 'a sale can only be authorized by the owner');
  END;

  -- Nothing is listed without photographs, and nothing is listed unless the
  -- owner authorised it. His sequence, enforced where it cannot be argued
  -- with: lawful basis, his decision, photographs, listing.
  CREATE TRIGGER sale_listing_needs_photos BEFORE UPDATE OF listed_at ON sale_authorizations
  WHEN new.listed_at IS NOT NULL AND (new.photos_done_at IS NULL OR new.status <> 'authorized')
  BEGIN
    SELECT RAISE(ABORT, 'an item cannot be listed before it is authorized and photographed');
  END;
  `,

  // 22 — the website's private applications (Codex, codex/valuation-first-website).
  //
  // Appended as 22 rather than 21: both branches added a migration while the
  // other was in flight. Renumbering here rather than merging the two into
  // one keeps each change its own step, which is what makes a half-applied
  // upgrade diagnosable.
  `
  ALTER TABLE prechecks ADD COLUMN quote_market_cents INTEGER;
  CREATE TABLE web_applications (
    id TEXT PRIMARY KEY,
    precheck_id TEXT NOT NULL REFERENCES prechecks(id),
    session_hash TEXT NOT NULL,
    email_verified_at TEXT,
    verification_hash TEXT UNIQUE,
    verification_expires_at INTEGER,
    verification_requested_at INTEGER,
    expires_at INTEGER NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL,
    option TEXT NOT NULL CHECK(option IN ('pawn','sell')),
    amount_cents INTEGER NOT NULL,
    answers TEXT NOT NULL DEFAULT '{}',
    visit TEXT NOT NULL DEFAULT 'shop' CHECK(visit IN ('shop','home')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted')),
    review_stage TEXT NOT NULL DEFAULT 'pending' CHECK(review_stage IN ('pending','reviewing','visit-requested')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE web_application_uploads (
    id TEXT PRIMARY KEY,
    application_id TEXT NOT NULL REFERENCES web_applications(id),
    kind TEXT NOT NULL,
    media_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX web_application_files ON web_application_uploads(application_id);
  CREATE TABLE web_email_attempts (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    recipient_hash TEXT NOT NULL
  );
  CREATE INDEX web_email_attempts_at ON web_email_attempts(at);
  `,

  // 23 — the conversation AI's own record of each turn.
  //
  // One row per customer message the AI was asked about (or would have been,
  // had it been switched on). It answers the question the Render log cannot:
  // did the AI actually read that photo, and if the customer got the scripted
  // line instead, why. `reasoning` and `applied` stay in this database, which
  // is private and on the persistent disk; the log carries only counts and
  // outcomes, never what a customer said.
  `
  CREATE TABLE ai_turns (
    id              TEXT PRIMARY KEY,
    at              TEXT NOT NULL,
    conversation_id TEXT REFERENCES conversations(id),
    -- text, image, voice, document
    input_kind      TEXT NOT NULL,
    model           TEXT NOT NULL DEFAULT '',
    -- ok, refused (budget), error, timeout, off (no key), skipped (not sent)
    outcome         TEXT NOT NULL,
    intent          TEXT NOT NULL DEFAULT '',
    -- What was taken from the message, as JSON: name given, category, answers.
    applied         TEXT NOT NULL DEFAULT '{}',
    -- ai: the AI's own reply was sent. script: the scripted line was.
    reply_source    TEXT NOT NULL DEFAULT 'script',
    fallback_reason TEXT NOT NULL DEFAULT '',
    reasoning       TEXT NOT NULL DEFAULT '',
    latency_ms      INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX ai_turns_at ON ai_turns(at);
  `,

  // 24 — the shop's side of its conversations with Lukas and staff.
  //
  // Customer messages always had a transcript; the owner's never did. So
  // "OK, you can reply to the customer", typed a minute after being told a
  // customer needed him, reached a system with no memory of having told him
  // anything — and it answered that nothing was waiting. Every message to
  // and from a member of staff is kept here, with the customer conversation
  // it was about where there was one, so a reply can be read against what
  // it is replying to, across restarts.
  `
  CREATE TABLE staff_messages (
    id              TEXT PRIMARY KEY,
    at              TEXT NOT NULL,
    user_id         TEXT NOT NULL REFERENCES users(id),
    -- in: they wrote to the shop. out: the shop wrote to them.
    direction       TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    body            TEXT NOT NULL,
    -- The customer conversation this was about, if any.
    conversation_id TEXT REFERENCES conversations(id),
    -- approval, handover, forward, case, reply, other
    kind            TEXT NOT NULL DEFAULT 'other'
  );
  CREATE INDEX staff_messages_user_at ON staff_messages(user_id, at);
  `,

  // 25 — market evidence (valuation roadmap phase 1, approved by Lukas on
  // 10 December 2026).
  //
  // The estimates in an approval message used to be the model's memory, with
  // a source it named itself. Each row here is a price someone can check: a
  // listing with its link and the date it showed, a price staff saw, or what
  // the shop itself sold an item for. `market_observations` stays as it was —
  // history, not evidence.
  //
  // A sale needs its price recorded for the shop to learn what its stock is
  // worth, so a sold item now carries its price and date as well.
  `
  CREATE TABLE market_evidence (
    id            TEXT PRIMARY KEY,
    item_key      TEXT NOT NULL,
    category_slug TEXT NOT NULL,
    title         TEXT NOT NULL,
    -- N$ cents. A rand price is converted 1:1 (the peg); currency is what was shown.
    price_cents   INTEGER NOT NULL CHECK (price_cents > 0),
    currency      TEXT NOT NULL CHECK (currency IN ('NAD','ZAR')),
    kind          TEXT NOT NULL CHECK (kind IN ('asking','new-retail','our-sale','owner-decision')),
    country       TEXT NOT NULL CHECK (country IN ('NA','ZA')),
    tier          INTEGER NOT NULL CHECK (tier IN (1,2,3)),
    condition     TEXT NOT NULL DEFAULT '',
    source_name   TEXT NOT NULL,
    url           TEXT,
    -- When the price was shown or the sale made (YYYY-MM-DD).
    seen_on       TEXT NOT NULL,
    captured_at   TEXT NOT NULL,
    -- 'ai-research', 'sale', or the user id of whoever entered it.
    captured_by   TEXT NOT NULL,
    item_id       TEXT REFERENCES items(id),
    note          TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX market_evidence_key ON market_evidence(item_key, seen_on);
  CREATE INDEX market_evidence_captured ON market_evidence(captured_at);

  ALTER TABLE sale_authorizations ADD COLUMN sold_at TEXT;
  ALTER TABLE sale_authorizations ADD COLUMN sold_price_cents INTEGER;
  `,

  // 26 — the market intelligence database (valuation roadmap phase 2, and
  // Lukas's public Value Checker, 10 December 2026).
  //
  // One row per product — the M&M-code idea: "iPhone 13 Pro 256GB" is
  // researched once and its evidence serves every later customer, until it
  // goes stale. The row is also the research lock, so two visitors checking
  // the same phone at the same moment cause one search, not two, even across
  // processes and restarts.
  //
  // Each public check is kept: it is the job a visitor's page waits on, the
  // record that keeps one visitor from spending the budget, and the demand
  // signal (what Windhoek is asking about) for the Owner Studio.
  //
  // A category shows a public range only once Lukas has cleared it after its
  // accuracy test (roadmap section 8): one row per cleared category.
  `
  CREATE TABLE products (
    key                 TEXT PRIMARY KEY,
    category_slug       TEXT NOT NULL,
    label               TEXT NOT NULL,
    identity            TEXT NOT NULL DEFAULT '{}',
    created_at          TEXT NOT NULL,
    researched_at       TEXT,
    research_started_at TEXT,
    research_count      INTEGER NOT NULL DEFAULT 0,
    checks              INTEGER NOT NULL DEFAULT 0
  );

  ALTER TABLE market_evidence ADD COLUMN mileage_km INTEGER;
  ALTER TABLE market_evidence ADD COLUMN model_year INTEGER;

  CREATE TABLE value_checks (
    id            TEXT PRIMARY KEY,
    at            TEXT NOT NULL,
    category_slug TEXT NOT NULL,
    description   TEXT NOT NULL,
    attributes    TEXT NOT NULL DEFAULT '{}',
    product_key   TEXT NOT NULL,
    -- A salted hash of the visitor's address: enough to limit them, not to identify them.
    client_hash   TEXT NOT NULL,
    research      TEXT NOT NULL DEFAULT 'none',
    outcome       TEXT NOT NULL DEFAULT 'pending',
    low_cents     INTEGER,
    high_cents    INTEGER,
    confidence    INTEGER,
    next_step     TEXT
  );
  CREATE INDEX value_checks_client ON value_checks(client_hash, at);
  CREATE INDEX value_checks_at ON value_checks(at);

  CREATE TABLE public_range_categories (
    category_slug TEXT PRIMARY KEY,
    cleared_by    TEXT NOT NULL REFERENCES users(id),
    cleared_at    TEXT NOT NULL,
    note          TEXT NOT NULL DEFAULT ''
  );
  `,

  // 27 — the accuracy benchmark (valuation roadmap phase 3, section 8).
  //
  // Real prices the engine is tested against: past sales Lukas enters (the
  // forfeit sales the roadmap asked him for), and listings later sold. Own
  // sales and loans already in the book are read from their own tables at
  // run time, not copied here. Each run's results are kept, so a category's
  // clearance can always be traced to the run that justified it.
  `
  CREATE TABLE benchmark_cases (
    id            TEXT PRIMARY KEY,
    category_slug TEXT NOT NULL,
    description   TEXT NOT NULL,
    -- Condition, battery, mileage: what a customer would have said.
    details       TEXT NOT NULL DEFAULT '',
    product_key   TEXT NOT NULL,
    real_cents    INTEGER NOT NULL CHECK (real_cents > 0),
    kind          TEXT NOT NULL CHECK (kind IN ('past-sale', 'sold-listing')),
    happened_on   TEXT NOT NULL,
    source        TEXT NOT NULL DEFAULT '',
    added_by      TEXT NOT NULL REFERENCES users(id),
    created_at    TEXT NOT NULL,
    withdrawn_at  TEXT
  );
  CREATE INDEX benchmark_cases_category ON benchmark_cases(category_slug, happened_on);

  CREATE TABLE benchmark_runs (
    id       TEXT PRIMARY KEY,
    at       TEXT NOT NULL,
    actor    TEXT NOT NULL,
    results  TEXT NOT NULL
  );
  CREATE INDEX benchmark_runs_at ON benchmark_runs(at);
  `,

  // 28 — what we keep from an enquiry (playbook section 9, Lukas,
  // 10 December 2026). The picture is deleted once an enquiry ends with no
  // signed contract; the row is not. It keeps what kind of photo it was, when
  // it came, its digest, its size and what was read from it, so the file
  // never looks as though nothing was sent. `discarded_at` marks a photo
  // whose image is gone.
  `
  ALTER TABLE item_photos ADD COLUMN bytes INTEGER;
  ALTER TABLE item_photos ADD COLUMN read_as TEXT NOT NULL DEFAULT '';
  ALTER TABLE item_photos ADD COLUMN discarded_at TEXT;
  ALTER TABLE web_application_uploads ADD COLUMN discarded_at TEXT;
  `,

  // 29 — how fast a value check answers (process review T1, 03 §2: measure
  // before optimising). `cache` says whether the database already had enough
  // fresh prices ('hit') or a search was needed or wanted ('miss').
  // `duration_ms` runs from the form's submission to the first result page
  // that shows an answer rather than "checking prices": what the visitor
  // waited. It stays empty if they never saw an answer.
  `
  ALTER TABLE value_checks ADD COLUMN cache TEXT CHECK (cache IN ('hit', 'miss'));
  ALTER TABLE value_checks ADD COLUMN duration_ms INTEGER CHECK (duration_ms >= 0);
  `,

  // 30 — the visit a customer agreed after accepting a figure (process spec
  // 01, steps F and G; Lukas, 11 December 2026). `choice` is pawn or sell, as
  // they chose it. `place` is the office, or collection at the customer's
  // `address` within Windhoek for the `fee_cents` they confirmed before it was
  // booked (Lukas, 11 December 2026). `visit_at` is a UTC instant; the customer was told the
  // Windhoek clock time. `reminders` is the plan as sent — each entry's kind,
  // when it went, and whether it went — so a reminder is never sent twice and
  // the record shows every one. `arrived_at` is the check-in that stops them.
  `
  CREATE TABLE visits (
    id              TEXT PRIMARY KEY,
    item_id         TEXT NOT NULL REFERENCES items(id),
    conversation_id TEXT REFERENCES conversations(id),
    approval_id     TEXT REFERENCES approvals(id),
    choice          TEXT NOT NULL CHECK (choice IN ('pawn', 'sell')),
    place           TEXT NOT NULL DEFAULT 'office' CHECK (place IN ('office', 'collection')),
    address         TEXT,
    fee_cents       INTEGER CHECK (fee_cents >= 0),
    visit_at        TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'arrived', 'missed', 'cancelled', 'moved')),
    reminders       TEXT NOT NULL DEFAULT '[]',
    arrived_at      TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
  );
  CREATE INDEX visits_status ON visits(status, visit_at);
  CREATE INDEX visits_item ON visits(item_id);
  `,

  // 31 — collection asked for on the website (process review T10; Lukas,
  // 11 December 2026). Where in Windhoek, and the fee the customer ticked to
  // accept — the playbook's fixed N$70.00 at the time, kept as they saw it.
  // Both stay NULL for an office visit.
  `
  ALTER TABLE web_applications ADD COLUMN collection_address TEXT;
  ALTER TABLE web_applications ADD COLUMN collection_fee_cents INTEGER CHECK (collection_fee_cents >= 0);
  `,

  // 32 — the website value check as one page, and a new figure verified by
  // Lukas before the customer sees it (Lukas, 11 December 2026).
  //
  // value_checks.form keeps the answers exactly as typed, so the form is
  // shown again filled in and editable above the result; form_token makes a
  // double-tapped submit one check, not two.
  //
  // value_reviews is the figure sent to Lukas: what the engine proposed (or
  // nothing, when it had no evidence), and what he verified — the amounts,
  // who, and when — or that he declined. The customer's WhatsApp number is
  // optional and asked only after the wait (playbook section 12);
  // `sent_at` is when the verified figure went to it on WhatsApp.
  //
  // value_check_photos are the item photos given with the check, encrypted
  // like every other upload and deleted on the same schedule (section 9).
  `
  ALTER TABLE value_checks ADD COLUMN form TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE value_checks ADD COLUMN form_token TEXT;
  CREATE UNIQUE INDEX value_checks_form_token ON value_checks(form_token) WHERE form_token IS NOT NULL;

  CREATE TABLE value_reviews (
    id                    TEXT PRIMARY KEY,
    check_id              TEXT NOT NULL UNIQUE REFERENCES value_checks(id),
    reference             TEXT NOT NULL UNIQUE,
    status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'declined')),
    proposed_market_cents INTEGER,
    proposed_loan_cents   INTEGER,
    proposed_buy_cents    INTEGER,
    market_cents          INTEGER,
    assessed_cents        INTEGER,
    loan_cents            INTEGER,
    buy_cents             INTEGER,
    note                  TEXT,
    decided_by            TEXT REFERENCES users(id),
    decided_at            TEXT,
    phone                 TEXT,
    sent_at               TEXT,
    created_at            TEXT NOT NULL
  );
  CREATE INDEX value_reviews_status ON value_reviews(status, created_at);
  CREATE INDEX value_reviews_phone ON value_reviews(phone);

  CREATE TABLE value_check_photos (
    id           TEXT PRIMARY KEY,
    check_id     TEXT NOT NULL REFERENCES value_checks(id),
    media_path   TEXT NOT NULL,
    mime_type    TEXT NOT NULL,
    bytes        INTEGER NOT NULL,
    sha256       TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    discarded_at TEXT
  );
  CREATE INDEX value_check_photos_check ON value_check_photos(check_id);

  -- The condition and accessories an owner-verified figure was verified for,
  -- so the next customer's figure is worked out for their own (playbook
  -- section 3). NULL on corrections made before this, which match only the
  -- same description, as before.
  ALTER TABLE price_adjustments ADD COLUMN attributes TEXT;
  `,

  // 33 — the on-screen ownership declaration (playbook section 5; Lukas, 12
  // December 2026), for website items under the proof-of-purchase threshold.
  // One per application: the statement exactly as it was shown, the name they
  // typed, when, their phone number, and the market value that allowed it.
  // Never edited or deleted: it is evidence of what somebody declared.
  `
  CREATE TABLE ownership_declarations (
    id                 TEXT PRIMARY KEY,
    application_id     TEXT NOT NULL UNIQUE REFERENCES web_applications(id),
    statement          TEXT NOT NULL,
    typed_name         TEXT NOT NULL,
    phone              TEXT NOT NULL,
    market_value_cents INTEGER NOT NULL,
    signed_at          TEXT NOT NULL
  );
  CREATE TRIGGER ownership_declarations_immutable_update BEFORE UPDATE ON ownership_declarations
  BEGIN
    SELECT RAISE(ABORT, 'a signed declaration cannot be edited');
  END;
  CREATE TRIGGER ownership_declarations_immutable_delete BEFORE DELETE ON ownership_declarations
  BEGIN
    SELECT RAISE(ABORT, 'a signed declaration cannot be deleted');
  END;
  `,

  // 34 — when the request to verify a website figure actually reached Lukas's
  // WhatsApp. NULL means the send failed, so it goes again when he next
  // writes, rather than the customer waiting on a message he never got.
  `
  ALTER TABLE value_reviews ADD COLUMN owner_notified_at TEXT;
  `,

  // 35 — a random secret per value check, set as a HttpOnly cookie on first
  // submission and stored only as its SHA-256 hash. It lets that browser
  // replace the WhatsApp number on the saved link; anyone with the link may
  // give the first number. Old checks have no secret and stay as they were.
  `
  ALTER TABLE value_checks ADD COLUMN secret_hash TEXT;
  `,

  // 36 — which parts of the request in 34 reached Lukas, so a part that failed is
  // sent again — and only that part — when he next writes:
  //   buttons: the one-tap buttons went out
  //   photos:  every photo count sent so far, e.g. "2" of 3 — resuming, not
  //            restarting, so a photo already delivered is not sent twice
  // NULL on rows before this: the request is complete as far as they go (see
  // ValueReviews.ownerDelivery), so old rows keep working exactly as before.
  `
  ALTER TABLE value_reviews ADD COLUMN owner_delivery TEXT;
  `,

  // 37 — telling Lukas that a website application was sent for review.
  //   owner_notice_due: when the submission he has not been told about was
  //     made; cleared once the message is out. NULL on every older row, so
  //     applications from before this never set off a message.
  //   owner_notices: how many messages this application has caused.
  `
  ALTER TABLE web_applications ADD COLUMN owner_notice_due TEXT;
  ALTER TABLE web_applications ADD COLUMN owner_notices INTEGER NOT NULL DEFAULT 0;
  `,
];
