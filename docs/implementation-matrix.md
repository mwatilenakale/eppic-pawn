# Implementation matrix

**Commit:** `c11e633` · **5 December 2026**

## A note on what this maps, and what it cannot

The audit request asks for a matrix covering **all 28 sections** of the
*Master Project Brief & Continuous Development Mandate v2.0*. **That document
is not in this repository or anywhere in its git history** — searched across
every commit on every branch.

So this maps the **eight architectural layers named in §4 of the audit
request**, which I do have. It is not the 28-section mapping that was asked
for, and it should not be mistaken for one. Send me the mandate and I will
produce that properly.

Classification uses the request's own scale:
**1** verified · **2** implemented, unverified · **3** partial ·
**4** missing · **5** broken · **6** conflicts with a business rule ·
**7** deferred

---

| # | Requirement | Class | Source | Tests | Runtime evidence | Outstanding |
|---|---|---|---|---|---|---|
| **L1** | WhatsApp channel | **2** | `src/whatsapp/` | `whatsapp`, `twilio`, `logging` | Owner `BOOK` works live (owner-reported) | Full customer journey on a second real number |
| L1 | Public website | **1** | `src/web/pages.ts` | `website` (30) | Pages served, verified | — |
| L1 | Legal pages | **2** | `src/web/legal.ts` | `legal` (22) | 200 locally; **not verified on Render** | Confirm live |
| L1 | Staff portal | **1** | `src/inspection/http.ts` | `inspection-page` | Queue + worksheet drive correctly | — |
| L1 | Owner Intelligence Studio | **4** | — | — | — | Entire feature |
| **L2** | Owner-only financial authority | **1** | `src/staff/access.ts` | `access`, `knowledge`, `signing` | Escalation refused from API, forged role and raw SQL | — |
| L2 | Staff credentials | **1** | `src/staff/`, migration 3 | `staff-link` | Hashed, revocable, audited | — |
| L2 | Customer isolation | **1** | by construction | `access` | Customers hold no credential | — |
| L2 | Webhook signature verification | **1** | `src/whatsapp/webhook.ts` | `whatsapp`, `logging` | Tampered body → 401; constant-time both sides | — |
| L2 | Secret handling | **1** | `src/log.ts`, `.gitignore` | `logging` | **No credential in any commit, ever** | Make repo private |
| L2 | Cross-channel identity linking | **3** | `src/customers/` | `matching`, `directory` | Phone-based matching works | A case does not follow a customer across channels |
| L2 | Rate limiting / abuse | **3** | `src/ai/budget.ts` | `budget` (21) | AI spend capped; **no HTTP rate limit** | Website valuator ceiling (audit finding C) |
| **L3** | Owner vs customer routing | **1** | `src/router.ts` | `logging`, `end-to-end` | `to=owner` / `to=customer` in logs | — |
| L3 | Duplicate / out-of-order delivery | **1** | unique `provider_message_id` | `dedupe-flow` | Replays dropped | — |
| L3 | Human handover | **1** | `src/intake/handover.ts` | `handover` | `TAKE`/`SAY`/`BACK`/`WAITING` | — |
| L3 | Independent cases with objectives | **4** | — | — | — | Case model. Blocks scenarios 7 and 20 |
| **L4** | Centralized intelligence engine | **4** | — | — | — | **The central gap.** No conversation loop, no tool calling, no objectives |
| L4 | Shared business logic across channels | **1** | `src/playbook/`, `QuoteService` | `playbook`, `quote` | Both channels use one rules core | — |
| L4 | AI cannot bypass workflow or move money | **1** | two gates + triggers | `access`, `knowledge`, `signing` | Verified from the attacker's side | — |
| **L5** | Two-gate approval | **1** | `src/approval/` | `signing`, `waivers` | `APPROVE` → `RECEIVED` → inspect → `RELEASE` | — |
| L5 | Re-pricing after inspection | **1** | `src/approval/release.ts` | `signing` | `RELEASE <ref> <amount>`; customer told first | — |
| L5 | Contracts and signing | **1** | `src/contract/` | `contract`, `signing` | Blank signature refused; receipt gate holds | Legal review |
| L5 | Append-only ledger | **1** | migration 2 triggers | `store`, `book` | Delete and update both abort | — |
| L5 | Repayment / extension / forfeit | **1** | `src/book/` | `repay`, `extend`, `forfeit` | — | — |
| L5 | Collections notices | **3** | `src/book/collections.ts` | `templates` | Service works; **nothing calls it** | Scheduler (task 008), blocked on hosting |
| **L6** | Valuation arithmetic | **1** | `src/valuation.ts` | `valuation`, `quote` | Live: N$7,500 → N$2,812.50 | — |
| L6 | AI market estimates | **1** | `src/valuator/openai.ts` | `valuator` | Live call, 3 estimates, 11.6 s | — |
| L6 | Fraud / condition screening | **1** | `src/playbook/fraud-checks.ts` | `intake`, `inspection` | Per-category, both gates | — |
| L6 | **Market research** | **4** | — | — | **No search capability exists** | Search API + budget. Estimates are model knowledge, not evidence |
| L6 | Image understanding | **4** | — | — | Photos collected and encrypted, never sent to a model | — |
| L6 | Business analytics | **3** | `src/dashboard/` | `dashboard` | Position and overdue list | No valuation-vs-outcome analysis |
| **L7** | Permanent knowledge store | **1** | `src/knowledge/`, migration 19 | `knowledge` (17) | Survives restart; retrieved from fresh context | **Not wired into any conversation** |
| L7 | Owner approval gate on knowledge | **1** | capability + CHECK + triggers | `knowledge` | Refused three ways incl. raw SQL | — |
| L7 | Provenance and versions | **1** | migration 19 | `knowledge` | Supersession chain readable | — |
| L7 | Owner price corrections (14-day) | **1** | `src/valuator/memory.ts` | `memory`, `estimate-reuse` | Expires per playbook | — |
| L7 | Customer PII separate from knowledge | **1** | separate tables | `knowledge`, `website` | Anonymous pre-check stores nothing identifying | — |
| L7 | Historical transaction records | **3** | `src/migrate/` | `migrate`, `xlsx` | Importer works; **never run for real** | Import the workbook |
| **L8** | Outcome capture | **4** | — | — | No resale price, refurb cost or time-to-sell columns | Needed before any learning |
| L8 | Valuation performance analysis | **4** | — | — | — | Depends on outcome capture |
| L8 | AI proposes improvements | **3** | `src/knowledge/` | `knowledge` | Proposal pipeline exists; nothing generates proposals | — |
| **Ops** | Backup and restore | **1** | `src/backup.ts` | `backup` (4) | Restored and traded on | Offsite copy |
| Ops | Database persistence on Render | **2** | Dockerfile | — | **Unverified — highest risk** | See readiness B1 |
| Ops | Diagnostic logging | **1** | `src/log.ts` | `logging` (18) | Each failure mode names itself | — |
| Ops | AI cost control | **1** | `src/ai/budget.ts` | `budget` | ~US$0.003/question measured | — |
| Ops | Africa/Windhoek timezone | **5** | 8 call sites | — | **Demonstrated wrong**: due date a day early | See readiness B3 |
| Ops | Graceful shutdown | **4** | — | — | No SIGTERM handler | In-flight message lost on deploy |

---

## Totals

| Class | Count |
|---|---|
| 1 — implemented and verified | 27 |
| 2 — implemented, not verified | 3 |
| 3 — partial | 8 |
| 4 — missing | 8 |
| 5 — broken | 1 |
| 6 — conflicts with a business rule | 0 |
| 7 — deferred | 0 |

**One item classed broken** (timezone) and **one of the three unverified is
the highest risk in the project** (database persistence). The eight missing
items are concentrated in two layers — the intelligence engine and continuous
improvement — which is a coherent gap rather than scattered incompleteness.

**No item conflicts with an approved business rule.** The one policy tension
— WhatsApp estimates versus preliminary valuations — is a documented question
awaiting the owner's decision, not a violation. It is recorded in
`docs/technical-decisions.md` and deliberately unresolved.
