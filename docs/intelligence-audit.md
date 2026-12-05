# EPPIC Intelligence System — current-state audit

**1 December 2026. Audited from the code and the live schema, not from
memory.** 16,500 lines of source, 748 tests passing, 18 migrations, 26
tables.

---

## 0. Your central assumption, tested

> *"I believe a significant portion of the system is already developed
> and that activating the OpenAI API may unlock some of its existing
> capabilities."*

**Half right, and the half that is wrong matters more.**

Setting `OPENAI_API_KEY` unlocks exactly one thing: the market-estimate
call in `src/valuator/openai.ts`. Today, with no key, the agent asks you
for the amount instead of suggesting one. With a key, it suggests one.
That is a real capability and it is genuinely wired — same prompt, same
JSON schema, same sanity checks as the Anthropic path, and the
playbook's arithmetic runs in code afterwards so the model cannot change
what the shop lends.

But that call is **three fields wide**. I checked for the rest of what
your directive describes:

| | In the code? |
|---|---|
| Live web research | **No.** No search API, no browse tool, nothing |
| Image understanding | **No.** The valuator is text-only; no `image_url` anywhere |
| Tool calling | **No.** One schema-constrained completion, no tools |
| Conversation interface for you | **No.** The only chat surface is the customer intake |
| Permanent knowledge store | **No.** See §2 — the nearest thing expires by design |
| Usage/cost tracking | **No.** No spend ceiling, no counters |

So the key unlocks a suggested figure. It does not unlock an
intelligence engine. **The engine is the thing to build**, and most of
its foundations are already here.

---

## 1. What exists and works

Do not rebuild any of this.

**Business rules as data.** `docs/playbook.md` is parsed at startup into
every rate, term, threshold, checklist and photo requirement. The server
refuses to start rather than guess. This already *is* your
"version-controlled authoritative business policy" layer, and it is
better than a database table would be because you can edit it yourself.

**Valuation engine.** `src/valuator/` + `src/valuation.ts` +
`src/web/precheck.ts`. Produces market value, assessed value, pawn loan
and buy-outright, all as integer cents, from the playbook's own formula.
The AI suggests inputs; deterministic code applies the formula. That is
exactly the separation your §8 asks for, already enforced.

**Owner corrections memory.** `price_adjustments` (migration ~10) and
`src/valuator/memory.ts`. When you override a figure, the decision is
stored with a fingerprint of the item kind and reused for the next
customer with the same thing. Your §6 "owner corrections" store exists.

**AI observation memory, kept separate.** `market_observations` +
`estimate-memory.ts`. AI estimates are reused for 14 days, stored
*apart* from your corrections, and your corrections win. Your §7 rule
that AI output must not overwrite authoritative knowledge is already
structurally true here.

**Identity and authority.** `src/staff/access.ts`. A capability model
with `approvals.decide` withheld from everyone but you, enforced in the
handlers, not in a prompt. Both money gates check it server-side.
Customers have no credential at all. **Your §4 is largely built.**

**Audit log.** `audit_log`, written on every money or decision event,
with actor, action, entity, timestamp and JSON detail.

**Historical records.** The workbook importer (`src/migrate/`) reads
your existing Excel ledger — customers, items, loans, ledger entries,
principal and interest totals — reversibly, with per-row source
references.

**Transaction mechanics.** Loans, append-only ledger enforced by SQLite
triggers, repayment, extension, forfeit, collections notices.

**Backups.** `npm run backup` (added yesterday) — `VACUUM INTO`, one
consistent file, integrity-checked.

---

## 2. What is partially implemented

**Permanent knowledge — and this is the most important finding in the
audit.**

You asked for "approved permanent business knowledge". The nearest
existing thing is `price_adjustments`, and **it expires after 14 days,
on purpose, because you said so**:

> *"If I gave you a certain price within those 2 weeks, we can use that
> price again within those 2 weeks. After that, we need to research a
> new price."*

That rule is right for *prices*. It is wrong for *knowledge*. "An iPhone
with a swollen battery is a decline, not a discount" does not go stale
in a fortnight; "an iPhone 13 Pro is worth N$3,500" does.

So these are two different stores and conflating them breaks one of
them. **Permanent knowledge needs its own table.** That is the first
thing I am building.

**Reasoning and sources.** `valuations.estimates` holds the estimates
the model returned, so there is a trace. But there is no stored
reasoning summary and no source URLs, because nothing researches
anything. Acceptance test 13 needs this.

**Outcome learning.** The raw material is there — loans, the ledger,
forfeits, repayment history, and the imported book. What is **not**
recorded anywhere: the actual resale price, refurbishment cost, or time
to sell. I checked; there are no such columns. Without them §10 cannot
work, and `SELL <ref>` taking an amount is a small addition.

**Analytics.** `src/dashboard/` and `Book.summary()` give the position
and the overdue list. Nothing compares valuations against outcomes.

---

## 3. What is missing entirely

1. **The Intelligence Studio.** No owner chat interface, no multiple
   conversations, no conversation history or search.
2. **A conversational loop with tools.** The valuator does one
   schema-constrained completion. There is no agent that can hold a
   discussion, call business functions, and come back.
3. **Permanent knowledge store + approval workflow.** §6, §7.
4. **Cross-conversation retrieval.** Nothing retrieves prior approved
   knowledge into a new conversation.
5. **Market research.** No search capability. **This needs a search API
   and a budget** — an AI model alone cannot browse, which your §9
   already says. Expect a separate monthly cost.
6. **Image understanding.** Photos are collected, encrypted and shown to
   humans. Nothing sends them to a model.
7. **Cost controls.** No spend ceiling, no usage counters, no model
   routing between cheap and capable.
8. **Employee workspace.** Inspectors have a worksheet; no consultation
   surface.

---

## 4. Configuration, not development

- `OPENAI_API_KEY` — unlocks the market estimate today.
- `OPENAI_MODEL` — defaults to `gpt-5`; set it to whatever is current.
- `npm run import -- <workbook>` — loads your history. **Not yet run
  against the real book outside a dry run.** Doing this is high value
  and costs nothing: it is the evidence base for §10.
- `npm run link` — your owner credential already exists.

---

## 5. Owner authentication — an honest assessment

Today: an unguessable 32-byte token in a URL, hashed in the database,
revocable, audit-logged. No password.

That is genuinely sound for a dashboard, and it is the same pattern as
the signing link. **For the Studio I would keep it and add one thing:**
the token should not be the only factor for *teaching the system*,
because a forwarded link would then be able to change business
knowledge. A short owner PIN on top, checked server-side and rate
limited, is proportionate. Not a password system, not OAuth — your §4
asks for "secure owner authentication and explicit confirmation for
significant changes", and a PIN plus a confirm step on approval is that.

---

## 6. The shortest practical path to your 15 acceptance tests

Already satisfied by existing code: **4** (structured valuation from
business rules), **5** (correct a valuation), **14** (financial
approvals owner-only), **15** (nothing broken — the test suite).

Partly: **3** (the valuator asks for missing phone storage/condition
already), **10** (expiry exists), **11** and **12** (enforced, but need
tests against the new surface).

Needing new work, in dependency order:

| Step | Delivers | Tests |
|---|---|---|
| **1. Knowledge store + approval workflow** | permanent, versioned, owner-approved knowledge, separate from expiring prices | 6, 9 |
| **2. Retrieval** | approved knowledge surfaced by relevance in any conversation | 7, 8 |
| **3. Studio shell + owner PIN** | login, conversation list, new chat, history | 1 |
| **4. Chat loop with tools** | assess a product in conversation, call the valuation engine | 2, 3, 13 |
| **5. Security tests for the new surface** | customer/employee cannot reach any of it | 11, 12 |
| **6. Image understanding** | photos into the assessment | — |
| **7. Market research + budget** | live evidence, with sources stored | 10 |

**Steps 1, 2 and 5 need no API key and are testable immediately.** I am
starting there, because it is the foundation the Studio displays and
because it is the part that makes the system's intelligence *yours* —
the accumulated knowledge survives any provider, any model and any
rewrite of the chat interface.

---

## 7. Decisions I need from you, in time rather than now

1. **A search API for §9.** Expect USD 10–50/month depending on volume.
   Not needed for steps 1–5.
2. **An owner PIN** for the Studio (see §5) — do you want one?
3. **Running the real workbook import.** It is reversible and it is the
   evidence base for outcome learning.
4. **`SELL <ref> <amount>`** to start capturing resale prices. Until
   something records them, §10 has no data however good the engine is.

Nothing here blocks what I am building next.
