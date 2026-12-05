# EPPIC Intelligence System — audit

**Commit audited:** `c11e6330e6e220dbe00748f1c9d574a8ecd0a433`
**Branch:** `main` (clean tree, identical to `origin/main`)
**Date:** 5 December 2026
**Method:** repository inspection, the project's own diagnostic commands run
to completion, and live calls to OpenAI. Live Meta calls were **not**
possible from the audit environment — see §0.

---

## 0. Two things that limit this audit, stated first

### The governing mandate is not available to me

The brief instructs me to use the *"EPPIC Intelligence System Master Project
Brief & Continuous Development Mandate — Version 2.0"* as the governing
reference and to *"review the complete 28-section mandate before
beginning"*, then to produce an implementation matrix mapping **all 28
sections** to evidence.

**That document is not in the repository, nor anywhere in its git history.** I
searched every commit on every branch. It was also listed as a deliverable to
"create or update", which suggests it may exist only outside the repository.

So:

- I have **not** audited against 28 sections, because I have never seen them.
- `docs/implementation-matrix.md` maps the **eight architectural layers named
  in §4 of the audit request**, which I do have, and is explicit about the gap.
- I have **not** written `docs/master-project-brief.md`. Authoring the
  governing mandate myself would make the audit circular — I would be marking
  my own paper against requirements I invented. **Send me the document and I
  will map it properly.**

Everything below is audited against the code, the playbook, the architecture
document and the eight layers.

### What could not be verified live

| | |
|---|---|
| OpenAI valuation | **verified live.** Real call, real figures, this commit |
| Meta Cloud API | **not verified.** No Meta credentials in the audit environment, so `npm run doctor` could not reach Meta. It refused to run rather than guess, which is correct |
| Render deployment | **not verified.** No access to the Render account, the running instance, its logs, its disk configuration or its environment variables |
| SSL on the custom domain | **not verified.** You report certificate errors at last inspection |

Where I could not verify something, it is classified **"implemented but not
verified"** and not as working. Several of the most serious risks below are
exactly in that category.

---

## 1. Executive summary

**What has actually been built** is a complete, well-tested deterministic
pawnbroking system — intake, screening, valuation arithmetic, a two-gate
approval flow, contracts, an append-only ledger, repayment, extension,
forfeit, collections notices, a staff inspection workflow, a public valuation
website and legal pages. 829 automated tests, all passing, typecheck clean.
This is genuinely more than most projects at this stage have.

**What has not been built** is the intelligence engine. There is one
AI capability in the system — a market-estimate call, three fields wide. There
is no agent that holds a conversation, no case model, no objectives, no task
lists, no tool selection, no market research, no image understanding, and no
Owner Intelligence Studio. The permanent knowledge store exists and is sound,
but nothing yet reads from it into a conversation.

**The honest headline:** this is a very good pawnshop system with a single AI
feature attached. It is not yet a centralized intelligence engine, and the gap
is not small.

**Three findings would cause real harm if left.** All three are in §2.

---

## 2. Critical findings

### 2.1 — The database may not survive a deploy (SEVERITY: highest)

`EPPIC_DB_PATH` defaults to `data/eppic.db` — a **relative path inside the
application directory** (`src/config.ts:93`). The Dockerfile overrides it to
`/var/lib/eppic/eppic.db`, which is correct, but that is only persistent if a
**Render disk is mounted at that path**.

There is no `render.yaml` in the repository, so the disk configuration exists
only in the Render dashboard and **I cannot see it.**

If no disk is mounted: **every deploy destroys the loan book, every customer
record, every signed agreement and every encrypted ID photograph.** Silently.
The application would start cleanly on an empty database and nothing would
look wrong.

**Verify before taking a single real loan:**

1. Render → your service → **Disks**. There must be a disk mounted at
   `/var/lib/eppic`.
2. Confirm `EPPIC_DB_PATH=/var/lib/eppic/eppic.db` in the environment.
3. Then prove it: note a value, redeploy, check it survived.

Until that is confirmed, the system must not be used for a real transaction.
This is not a theoretical risk; it is the default behaviour of container
hosting.

### 2.2 — All financial dates are UTC, not Windhoek (SEVERITY: high)

You asked specifically whether financial reporting uses Africa/Windhoek. **It
does not. There is no timezone handling anywhere** — zero references to
Windhoek or a timezone in the money code, and **eight call sites** derive a
date from `toISOString().slice(0, 10)`, which is UTC.

Namibia is UTC+2 all year. Demonstrated on this commit:

```
A loan signed at 01:00 on 3 December, Windhoek time
  the date the code records  : 2026-12-02      ← a day early
  30-day due date recorded   : 2027-01-01
  30 days from the real day   : 2027-01-02
```

The affected sites include the loan book's notion of "today"
(`book/index.ts:70`), which day a collections notice is due
(`book/collections.ts:43`), the dates printed on the contract
(`contract/index.ts:100`), and the schedule shown to a customer
(`approval/index.ts:443`).

**Why it matters more than two hours a day sounds.** Playbook section 8 gives
the final notice *exactly one day* on which it is due, and the collections
logic treats a missed day as permanently missed. A process running in UTC
believes it is still yesterday for the first two hours of every Windhoek day.
Contract dates are also a legal artefact — a due date a day early is a day of
interest the customer did not agree to.

**Not fixed in this audit.** It touches dates on signed contracts, which is a
decision about a legal document, not a refactor. It needs a scoped change with
its own tests.

### 2.3 — The repository is public, and the playbook is in it (SEVERITY: high)

Confirmed via the GitHub API: `"visibility": "public"`, `"private": false`.

**The good news, verified across every commit on every branch:** no access
token, app secret, API key, private key or credential of any kind has ever
been committed. The only `.env`-shaped file in history is `.env.example`, a
template. No database file, workbook, spreadsheet or customer record has ever
been committed. `.gitignore` has held.

**The exposure is business-confidential, not technical.** `docs/playbook.md`
is world-readable and section 1 contains your Standard Bank borrowing, the
cash in circulation, the capital you are deploying, and your NAMFISA
findings. Section 4 contains your referral and friend-capital profit splits.

Any competitor, any customer negotiating with you, and anyone you are
borrowing from can read your financial position and your margins.

**Recommendation:** make the repository private. It costs nothing and there
is no benefit to it being public. **Credential rotation is not required** —
nothing was leaked. If you want it public for any reason, move playbook
section 1 out of the repository first; the code does not read it (verified:
only sections 2, 3, 4, 5, 6 and 9 are parsed, and the system starts correctly
without section 1).

---

## 3. The BOOK discrepancy — resolved, and not a defect

You reported `BOOK` returning zero active loans and zero interest while the
documentation references 372 loans, and asked me to investigate without
touching production.

**There is no discrepancy. `BOOK` is correct.**

The "372 loans" claim appears in exactly two places —
`docs/architecture.md:71` and a comment in `src/valuator/index.ts:14` — and
both describe **your existing Excel workbook**, as the evidence base an
importer could draw on. Neither claims the database holds them.

The importer (`npm run import`) has never been run against the real workbook
outside a dry run. So the database genuinely contains no loans, and a command
that reports zero is telling the truth.

**What this does mean:** the outcome-learning capability the architecture
describes has no data. Until the workbook is imported there is nothing to
learn from, however good the engine becomes. The import is reversible and
records every row against its source reference.

**Recommend:** run `npm run import -- <workbook>` as a dry run first, read the
report, then import for real. It is the single highest-value action available
and it costs nothing.

---

## 4. The eight layers

Classified per the audit request's own scale.

| Layer | State | Evidence |
|---|---|---|
| **Communication & access points** | **Partially implemented.** WhatsApp (Meta + Twilio transports) and the public website work. Staff portal exists as an inspection queue and dashboard. **Owner Intelligence Studio does not exist.** | `src/whatsapp/`, `src/web/`, `src/inspection/http.ts` |
| **Identity & security** | **Implemented, mostly verified.** Capability model with `approvals.decide` withheld from everyone but the owner, enforced in handlers. Signed revocable staff links, hashed. Customers hold no credential. Webhook signatures constant-time. | `src/staff/access.ts`, `src/whatsapp/webhook.ts`; 829 tests incl. escalation attempts |
| **Message & case routing** | **Partially implemented.** Message routing works — owner vs customer, handover, dedupe by `provider_message_id`. **There is no case model.** A conversation is a single state machine, not independent cases with objectives and dependencies. | `src/router.ts`, `src/intake/handover.ts` |
| **Central intelligence engine** | **Missing.** This is the central finding. There is no engine. There is one schema-constrained completion that returns market estimates, and deterministic code around it. No conversation loop, no tool calling, no objectives. | `src/valuator/` is the whole of it |
| **Execution & management** | **Implemented and well tested.** The two gates, contracts, signing, ledger, repayment, extension, forfeit, collections. | `src/approval/`, `src/contract/`, `src/book/` |
| **Specialized intelligence modules** | **Partially implemented.** Valuation arithmetic: yes, and sound. Risk/fraud screening: yes, deterministic. **Market research: missing entirely.** **Analytics: reporting only, no analysis.** | `src/valuation.ts`, `src/playbook/fraud-checks.ts` |
| **Permanent business-owned memory** | **Implemented, not yet connected.** Migration 19 added an owner-approval-gated knowledge store with provenance, versions, supersession and full-text retrieval, enforced three deep including SQLite triggers. **Nothing reads from it into a conversation yet.** | `src/knowledge/index.ts`, 17 tests |
| **Continuous improvement** | **Missing.** No outcome capture (no resale price, refurbishment cost or time-to-sell columns exist), so nothing can compare a valuation against what happened. | — |

**Is there one centralized intelligence engine?** No. There is one
centralized **rules and business-logic core** — the playbook parser, the
valuation arithmetic, the ledger — and both channels genuinely share it. That
is real and valuable. But intelligence, in the sense the architecture
describes, is not centralized because it does not yet exist.

**Where deterministic logic already satisfies the requirement** — and should
not be replaced with AI orchestration: the screening checklists, the two
approval gates, the valuation formula, the rate table, collections timing, the
capability model. All of these are better as code. The architecture's own
principle (AI suggests, deterministic code decides) is already correctly
implemented, and extending AI into these would be a regression.

---

## 5. Intelligence and orchestration (§7 of the request)

| Capability | State |
|---|---|
| Understand natural enquiries | **Partial.** Deterministic keyword and state-machine intake. Not natural-language understanding |
| Identify intentions | **Partial.** Command parsing for the owner; category detection for customers |
| Establish objectives | **Missing** |
| Create independent cases | **Missing.** One conversation, one state machine |
| Task lists and dependencies | **Partial, implicitly.** Outstanding requirements are tracked per item and chased on the dashboard — which is a dependency list in all but name |
| Determine outstanding requirements | **Implemented.** `src/requirements.ts`, waivers, the release gate |
| Select authorized tools | **Missing.** No tool calling exists |
| Retrieve permanent knowledge | **Implemented but not wired** |
| Resume interrupted workflows | **Implemented.** Conversation state is persisted; a restart resumes |
| Recognize waiting states | **Implemented.** Held conversations, `WAITING`, the dashboard's waiting list |
| Escalate to employees or owner | **Implemented.** `TAKE`/`SAY`/`BACK`, inspection jobs, both approval gates |
| Natural completion points | **Implemented.** Conversations close on a decision |

**Can AI bypass workflow requirements or execute financial actions?** No, and
this is verified rather than assumed. The valuator returns market estimates
only; every figure passes through the playbook's arithmetic in code. The
approval gates check `approvals.decide` server-side. Knowledge approval is
additionally enforced by SQLite triggers that abort an insert or update
setting `approved` without an owner row behind it — a prompt cannot argue with
a trigger. Tests drive each of these from the attacker's side.

---

## 6. Valuation and market intelligence (§8)

**The pipeline, verified live on this commit:**

```
iPhone 13 Pro, 256GB, good condition, 89% battery, with box and charger
  → 3 estimates in 11.6s
  → basis N$7,500 (the lowest, per the playbook)
  → assessed N$5,625 · pawn N$2,812.50 · buy-out N$3,515.63
  → formula: lowest market estimate x 0.75 / 2
```

Product identification, specification handling, deterministic formulas, owner
corrections, historical retrieval and final owner authorization: **all
implemented.** Confidence is expressed in the source label.

**Does market research retrieve genuine external evidence? No.** This is the
most important finding in this section and it needs stating bluntly: there is
**no search capability anywhere in the codebase**. The estimates come back
labelled *"Local dealer buy-in, Windhoek"* and *"Facebook Marketplace,
Windhoek, typical private sale"*. **Those are not listings that were looked
up.** They are the model describing the kind of sale it has in mind, from
training data.

The structural protections are real — the prompt instructs conservatism, the
playbook sizes the loan from the *lowest* figure, and `npm run check-ai` now
prints this caveat where it cannot be missed. But a figure that reads like
researched evidence and is not is the single most dangerous output this system
produces, because it is the most trustworthy-looking.

**Fit for:** a common phone the shop has seen before. **Not fit for:** a large
loan on an unfamiliar item.

**The policy conflict you flagged**, between the documented restriction on
WhatsApp estimates and the preliminary-valuation architecture: I have **not
resolved it**, per your instruction. Recorded in
`docs/technical-decisions.md` with both positions and what each would change.
It needs your decision.

---

## 7. Memory and learning (§9)

**Verified:**

- Owner-approved knowledge **survives a restart** — tested by closing the
  database, reopening it and retrieving the record.
- It is **retrieved from a fresh context** with no conversation history,
  by relevance rather than by thread.
- **Customers cannot poison it.** A customer claim enters as `proposed`,
  carries `source: customer`, and `recall()` filters on `approved`
  unconditionally. There is no variant that returns proposals.
- **Employees cannot approve policy.** Tested through the API, with a forged
  owner role, and by direct SQL — all three refused.
- **Provenance and version history** exist: source, author, evidence,
  confidence, supersession chain, approval audit trail.
- **Private customer data is separate from institutional knowledge** — two
  different tables with different lifecycles.

**The 14-day question you raised, resolved:** the two things are deliberately
separate and must stay so. `price_adjustments` expires after 14 days, on your
own instruction, because a price goes stale. The `knowledge` table does not
expire, because *"a swollen battery is a decline, not a discount"* does not.
Conflating them would break one of them.

**Not done:** nothing retrieves knowledge into a live conversation yet. The
store is correct and unused.

No vector database or retraining is proposed. Full-text retrieval was chosen
so that the shop's knowledge stays findable when an embedding service is
unreachable.

---

## 8. Test evidence (§5)

Actually executed on this commit. Full detail in `docs/test-report.md`.

| Command | Result |
|---|---|
| `npm ci` | clean, **0 vulnerabilities** |
| `npm run typecheck` | **clean**, exit 0 |
| `npm test` | **829 tests, 177 suites, 829 pass, 0 fail, 0 skipped**, 8.5s |
| `npm run check-ai` | **live OpenAI call succeeded**, figures above |
| `npm run doctor` | **refused to run** — no Meta credentials present. Correct behaviour, not a failure |
| `npm run sim` | available; the twenty-scenario audit is in the suite |
| Backup/restore | **verified in isolation.** `VACUUM INTO`, integrity-checked, restored and traded on. Four tests reproduce the WAL case where a naive file copy yields `no such table` |

**No test was claimed as passing that was not run.** The 829 figure is from
the command output above, not from documentation.

---

## 9. Reliability (§13)

| | |
|---|---|
| Durable inbound storage | **Implemented.** Messages persisted; duplicates dropped on `provider_message_id UNIQUE` |
| Acknowledge-before-processing | **Present and now mitigated.** The 200 is sent before handling, as Meta requires. A throw after that used to become an unhandled rejection with nothing identifying the message; now caught and logged |
| Retry behaviour | **Implemented.** Retries on 429 and 5xx only; collections notices are single-attempt so a possibly-delivered notice is never repeated |
| Crash recovery | **Partial.** Conversation state persists. An in-flight outbound message at the moment of a crash is lost |
| Graceful shutdown | **Missing.** No SIGTERM handler. Render sends SIGTERM on every deploy, so an in-flight message can be dropped mid-send |
| SQLite integrity | **Implemented.** WAL, savepoint-composing transactions, append-only ledger enforced by triggers |
| AI cost control | **Implemented.** US$2/day, US$25/month, 40 questions/hour, all from the playbook. Measured cost ~US$0.003 a question. Refusal degrades to asking the owner, never to a blocked loan |
| Render cost | **Unknown to me.** If the free tier is in use, the instance sleeps and **a sleeping instance drops customer messages** |

---

## 10. Can EPPIC safely serve real customers?

**Not yet, and the blocker is not the intelligence — it is §2.1.**

Three things must be true first:

1. **Confirm the Render disk is mounted and the database survives a
   redeploy.** Until then a real loan can be destroyed by a routine deploy.
2. **Confirm the instance does not sleep.** A sleeping instance loses
   messages.
3. **Fix the timezone**, or accept and document that dates are UTC and avoid
   signing between midnight and 02:00.

With those three, the *deterministic* shop — intake, approval, contracts,
ledger, repayment — is in my judgement fit to serve real customers under
supervision. It is well tested and the money paths are conservative by
construction.

The intelligence layer is not required for that, and should not be rushed on
to it.

---

## 11. Honest assessment against the architecture

Of the eight layers: **three implemented and substantially verified**
(identity and security, execution and management, permanent memory), **three
partially implemented** (communication, routing, specialized modules), **two
missing** (the central intelligence engine, continuous improvement).

The architecture's most important principle — *AI suggests, deterministic
code decides, the owner approves* — is **correctly and thoroughly
implemented**, enforced in handlers and in the database rather than in
prompts. That is the part that would have been hardest to retrofit, and it is
done.

What remains is additive: a conversation loop, a case model, tool calling,
retrieval into conversations, real market research, outcome capture. None of
it requires rewriting what exists, and the transport seam means none of it is
tied to WhatsApp.

**No rewrite is warranted. No microservices, no additional infrastructure, no
independent agents.** The next step is a single conversational surface over
the business functions that already exist.
