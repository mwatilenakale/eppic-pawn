# Development roadmap

**From the audit at `c11e633`, 5 December 2026.**

Ordered by what unblocks what, not by what is most interesting.

---

## Stage 0 — before a real customer. Days, not weeks.

Nothing else matters until these are done.

| | Work | Acceptance |
|---|---|---|
| 0.1 | **Confirm the Render disk** | A record created, a redeploy performed, the record still there |
| 0.2 | **Confirm the instance does not sleep** | Plan checked; a message sent after an hour idle is answered |
| 0.3 | **Decide the timezone question** | Either Windhoek dates throughout with tests, or a written decision to accept UTC and not sign between midnight and 02:00 |
| 0.4 | **Make the repository private** | Visibility is private. No rotation needed — nothing leaked |
| 0.5 | **Run `npm run doctor` on the server** | Token accepted, phone number ID correct, an app subscribed to the WABA |
| 0.6 | **Import the workbook** | Dry run read, then imported. `BOOK` shows the real position |
| 0.7 | **Restore a backup** | A downloaded backup opened and read |

**Owner decisions in this stage:** 0.3 and 0.4. Everything else is mechanical.

---

## Stage 1 — critical defects

| | Work | Why |
|---|---|---|
| 1.1 | **Graceful shutdown** (SIGTERM) | Render sends SIGTERM on every deploy; an in-flight message is currently lost |
| 1.2 | **Website valuator spend ceiling** (audit finding C) | Anonymous visitors can run up the OpenAI bill unbounded. Needs two numbers from the owner |
| 1.3 | **Collections scheduler** (task 008) | The service exists and nothing calls it, so **no reminder is ever sent**. Was blocked on hosting; hosting now exists |
| 1.4 | Audit findings H, I, J | Contrast and keyboard focus, a privacy line, a request size limit |

1.3 is larger than it looks: a missed day is permanently missed, and it must
send exactly once across restarts.

---

## Stage 2 — the intelligence engine

The central gap. Build it in this order; each step is useful alone.

| | Work | Acceptance |
|---|---|---|
| 2.1 | **Wire knowledge retrieval into the valuation prompt** | An approved correction changes a later estimate, in a fresh conversation |
| 2.2 | **Owner Intelligence Studio shell** — authenticated, conversation list, new chat, history | The owner logs in and sees past conversations |
| 2.3 | **A conversation loop with tool calling** over the functions that already exist — value an item, look up a customer, read the book, propose knowledge | The owner assesses an item in conversation and the engine calls the real valuation code |
| 2.4 | **Teach-and-approve workflow** | A correction becomes approved knowledge and is used later |
| 2.5 | **Security tests for the new surface** | A simulated customer and employee cannot reach the Studio or approve anything |

**2.1 is deliberately first.** It is small, needs no new interface, and makes
the knowledge store earn its keep — the system starts getting better at its
job before any chat window exists.

**What not to build:** no separate agents per channel, no microservices, no
vector database, no retraining. One loop behind the existing transport seam.

---

## Stage 3 — real evidence

| | Work | Why |
|---|---|---|
| 3.1 | **Outcome capture** — `SELL <ref> <amount>`, refurbishment cost, time to sell | **Nothing records these.** Until something does, no learning is possible however good the engine is |
| 3.2 | **Market research** via a search API | Estimates are currently model knowledge presented in the shape of evidence. Needs a budget decision |
| 3.3 | **Valuation-versus-outcome analysis** | Depends on 3.1 having months of data |
| 3.4 | **Image understanding** | Photographs are collected and never looked at by a model |

**3.1 before 3.2.** The shop's own realised prices are better evidence about
Namibian resale than anything a search will return, and they cost nothing.

---

## Stage 4 — deferred, deliberately

- A case model with objectives and dependencies (blocks journey scenarios 7
  and 20). Defer until the Studio shows it is needed.
- Employee consultation workspace.
- Public customer chatbot.
- Predictive analytics.
- Manual-entry forms — worth doing after a real customer has been through the
  WhatsApp path, because that will change what the forms need.

---

## Owner decisions required

| | Decision | Blocks |
|---|---|---|
| D1 | Timezone: fix or accept | Stage 0 |
| D2 | Repository private? | Stage 0 |
| D3 | Two spend-ceiling numbers for the public valuator | 1.2 |
| D4 | **The WhatsApp estimate policy conflict** — see `docs/technical-decisions.md`. Not resolved in this audit, per instruction | 2.3 |
| D5 | A search API and its monthly budget | 3.2 |
| D6 | An owner PIN for the Studio | 2.2 |
| D7 | Legal review of rates and the agreement | Real lending |
| D8 | Written confirmation from Meta on pawnbroking | Depending on WhatsApp |

---

## Dependencies worth naming

- **Stage 2 depends on nothing in Stage 1.** They can proceed in parallel.
- **Stage 3.3 depends on 3.1 plus elapsed time.** It cannot be rushed.
- **The collections scheduler (1.3) depends on the Render disk (0.1).** A
  scheduler that loses its record of what it sent will send twice.
- **Nothing depends on the custom domain.** The Render URL works; switch Meta
  only after the domain has answered a real message.

---

## What is already done

Not a to-do list, but the roadmap is dishonest without it: intake, screening,
the per-category fraud checks, valuation arithmetic, the two approval gates,
re-pricing after inspection, contracts, signing with a real signature check,
the append-only ledger, repayment, extension, forfeit, collections messages,
the staff inspection workflow, the public valuation site with choose-then-
sign-up, the legal pages, the permanent knowledge store, AI spend controls,
diagnostic logging, backups, and 829 tests.

**The next thing to build is 2.1, and it is small.** That ordering is the
point of this document.
