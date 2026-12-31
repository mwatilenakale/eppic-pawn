# Blueprint: WhatsApp intake agent

| Field | Value |
|---|---|
| Depth | Standard |
| Status | Draft for review, 31 December 2026. Decisions go to Lukas (§7) |
| As-is checked against | branch `claude/journey-2026-12-11` @ 97b10d1, read 31 December 2026. **Not live yet**: `main` (6ec7f65) is 23 commits behind it |
| Rules source | `docs/playbook.md` (sections cited per row), `CLAUDE.md`, `whatsapp-agent/CLAUDE.md`, `docs/architecture.md` §0 and §2.3 |
| Journey wording | `docs/processes/01-enquiry-to-visit.md`. This file does not repeat it; it adds the service blueprint, data, contracts and the gaps |

**Summary:** a customer messages the shop's WhatsApp number, the agent learns
what the item is and asks only what prices it, the valuator suggests a figure,
Lukas approves, adjusts or declines on WhatsApp, and the customer gets the
figure and books a visit. Success is approved figures that turn into
arrivals; the counterweight is figures changed at the counter. **Riskiest
assumption: every approval request reaches Lukas and gets an answer.** Today
nothing chases an unanswered one (§6, gap X1), and an acknowledged message
can be lost in a crash (gap X2). First slice: those two, then go live on the
registered number.

## §1 Scope & Actors

**In scope:** first message → item category → pricing questions and photos →
suggested figure → Lukas's decision → offer → pawn/sell choice → ID and
documents → visit or collection booked → reminders → check-in (`RECEIVED`).
**Out of scope:** inspection, contract and signing (process 02), the running
loan (03), forfeit and sale (04), the website (it shares the decision path but
has its own blueprint later).
**Success measure:** accepted figure → arrived (process 01 §9).
**Quality counterweight:** share of figures changed at inspection.

| ID | Actor | Type | Goal | Can decide |
|---|---|---|---|---|
| A1 | Customer | person | Know what the item is worth, fast, and what to do next | pawn, sell, think, no; visit time |
| A2 | Intake agent (state machine, `intake/agent.ts`) | system | Ask the next playbook question; never skip a gate | nothing about money or acceptance |
| A3 | Conversation AI (`brain/`) | AI | Read text, photos and voice notes in context | nothing: returns an understanding the state machine may ignore |
| A4 | Valuator (`valuator/`) | system + AI | Suggest a figure from market evidence; arithmetic in code | nothing: a suggestion |
| A5 | Lukas (owner) | person | Price correctly; decide one-off items and haggles | APPROVE, ADJUST, DECLINE, ACCEPT, REFUSE, SAY, RELEASE |
| A6 | Staff hire | person | Inspect items, check customers in | no approval authority (CLAUDE.md) |
| A7 | Meta WhatsApp Cloud API | external | Deliver messages, enforce the 24-hour window | — |
| A8 | OpenAI | external | Model calls for A3 and A4 | — |

| ID | Protected gate | Source | Enforced by |
|---|---|---|---|
| G1 | No figure reaches a customer before Lukas approves or adjusts it | CLAUDE.md; playbook §7 | `approvals.status` must be `approved` before the offer text is built (code). VERIFIED by reading `approval/index.ts` |
| G2 | An item outside the categories goes no further until Lukas answers ACCEPT/REFUSE | playbook §2 *Something else* | `category_requests` row, the agent waits. VERIFIED (read) |
| G3 | A haggle goes to Lukas himself; the agent never agrees a number | process 01 §6 | handover; the AI gets no rates or amounts (`brain/prompt.ts` header). VERIFIED (read) |
| G4 | Nothing is signed before receipt, final checks and RELEASE | playbook §6 *The agreement comes last* | `approval/release.ts` (process 02) |
| G5 | AI spend stays inside the owner's ceilings | playbook §9 *What the AI is allowed to spend* | `ai/budget.ts` refuses the call; refusal = no suggestion, never a blocked customer. VERIFIED (read) |
| G6 | No messages to customers between 20:00 and 08:00 | process 01 reminder plan | `visits/reminders.ts` (only covers reminders; see Q5) |

## §2 CX/UX Journey & Friction/Recovery

Wording for every stage is in process 01 §4. This table adds only friction and recovery.

| Stage | Customer does | Customer sees | Feeling / risk | Friction | Recovery path |
|---|---|---|---|---|---|
| 1 Hello | Says hi, a question, or a photo | What we do; "what do you have?" | Unsure if it's a bot | None if the greeting answers their question first | Any question answered, then the next step (process 01 §5) |
| 2 What is it | Names or shows the item | First pricing question | Curious | Item outside categories | "We don't usually, but I've asked our team" (G2) |
| 3 Pricing questions | Answers, or sends screenshots | One question per message | Impatient | Each question is a drop-off point | Screenshot shortcut; photo reads skip questions; stuck twice → a person (`#escalateStuck`) |
| 4 Waiting on Lukas | Nothing | "Our team is checking" | Anxious | **Unbounded wait** (X1) | "How long?" is answered; **nothing happens if Lukas never replies** → X1 |
| 5 The figure | Chooses pawn / sell / think / no | Both figures, the terms, the buttons | Relief or disappointment | Haggling | Handover to Lukas (G3) |
| 6 ID and documents | Sends ID photos and documents | What is still missing | Privacy worry | Many uploads | One at a time; "not sure" is not a no (playbook §6) |
| 7 Book a visit | Picks office or collection, day, time | Address, hours, bring list, reference | Committed | Collection fee | Fee confirmed before booking; declining it offers the office |
| 8 Reminders and arrival | Replies YES or a new time | Evening-before and hour-before messages | Might forget | Messages outside the 24-hour window fail | Today first; one follow-up after a miss; template for later visits (Q4) |

Customer effort today: ~1 greeting, 3–5 pricing questions, 1 wait, 1 choice,
2–4 document uploads, 2 booking answers. **The wait (stage 4) is the number to cut.**

## §3 End-to-End Process Map

```mermaid
flowchart LR
  subgraph A1["A1 Customer"]
    start((Message received))
    choose{Pawn, sell, think or no?}
    docs[Send ID and documents]
    book[Pick office or collection and a time]
  end
  subgraph SYS["A2–A4 Agent and valuator"]
    dup{Seen this message id?}
    cat{In a playbook category?}
    ask[Ask next pricing question]
    enough{Enough to price?}
    stuck{Stuck twice?}
    val[Suggest figure]
    small{Under minimum loan?}
    wait[/⏱ wait for Lukas/]
    offer[Send offer with terms]
    remind[/⏱ reminder plan/]
  end
  subgraph A5["A5 Lukas"]
    oneoff{ACCEPT or REFUSE?}
    decide{APPROVE, ADJUST or DECLINE?}
  end
  start --> dup
  dup -- yes --> ignored(((Duplicate ignored)))
  dup -- no --> cat
  cat -- no --> oneoff
  oneoff -- REFUSE --> refused(((Item refused)))
  oneoff -- ACCEPT --> ask
  cat -- yes --> ask
  ask --> enough
  enough -- no --> stuck
  stuck -- no --> ask
  stuck -- yes --> human(((Handed to a person)))
  enough -- yes --> val --> small
  small -- yes --> tooSmall(((Too small, invited back)))
  small -- no --> wait
  wait -.->|approval request C3| decide
  wait -- "no reply: X1, missing today" --> human
  decide -- DECLINE --> declined(((Declined kindly)))
  decide -- APPROVE / ADJUST --> offer
  offer -.-> choose
  choose -- no --> saidNo(((Customer said no)))
  choose -- "think / silence limit" --> quiet(((Went quiet)))
  choose -- "haggles: G3" --> human
  choose -- pawn / sell --> docs --> book --> remind
  remind -- RECEIVED --> arrived(((Arrived at the shop)))
  remind -- "missed, one follow-up unanswered" --> quiet
```

| ID | Step | Actor | In | Out | Rule source | Det / AI |
|---|---|---|---|---|---|---|
| S1 | Drop duplicate delivery | A2 | Meta message id | continue or ignore | — | det (`messages.provider_message_id` UNIQUE) |
| S2 | Understand the message | A3 | text, photo, voice note | `Understanding` | playbook §9 *Pictures and voice notes* | AI → applied only if it fits the question plan and `guard.ts` passes |
| S3 | Pick the next question | A2 | state, answers | question | playbook §6 *[before the price]* lines | det |
| S4 | One-off item | A5 | item, customer | ACCEPT / REFUSE | playbook §2 | human (G2) |
| S5 | Suggest figure | A4 | item details, evidence | suggested loan and sell figures | playbook §3 | AI estimate → det arithmetic |
| S6 | Minimum loan check | A2 | suggestion | continue or too small | playbook §3 *Minimum loan* | det |
| S7 | Decide figure | A5 | summary, photos, suggestion | approved amount or decline | G1 | human |
| S8 | Build offer | A2 | approved amount | offer text with terms | playbook §3, §4 (see Q3) | det |
| S9 | Collect documents | A2 + A3 | photos | requirements met / missing | playbook §5 | AI reads → det checklist |
| S10 | Book visit | A2 | choice, day, time | `visits` row, reference | playbook header (hours, holidays), §9 *Collecting* | det |
| S11 | Reminders | A2 | visit | messages | process 01 reminder plan | det |
| S12 | Check in | A6 / A5 | `RECEIVED <ref>` | visit arrived, reminders stop | process 01 | human |

## §4 Service Blueprint

| | Sends first message | Answers questions | Waits | Gets figure, chooses | Sends documents | Books, arrives |
|---|---|---|---|---|---|---|
| Touchpoint | WhatsApp chat (test number today) | question message, reply buttons | "our team is checking" message | offer message + Pawn/Sell/Think buttons | "still missing" message | confirmation with map link, reference |
| *— line of interaction —* | | | | | | |
| Frontstage | A2 greeting | A2 questions; A3 drafted reply if guard passes | holding replies | offer text | checklist replies | day/time buttons; reminders |
| *— line of visibility —* | | | | | | |
| Backstage | webhook verify → 200 → per-customer queue | A3 reads photos/voice; state saved in `conversations.state` | approval message + photos to Lukas | `approvals` decided; choice recorded | uploads stored, encrypted media key | `visits` row; reminder timer |
| *— line of internal interaction —* | | | | | | |
| Support | Meta Cloud API; Render; SQLite | OpenAI (A3) | OpenAI (A4); Lukas's WhatsApp | Meta | media store on disk | Meta templates (later visits) |
| Policies | CLAUDE.md "our team" | playbook §6 | G1, G5 | playbook §3, §4, G3 | playbook §5, §9 retention | playbook header hours/holidays, §9 collection |

## §5 Data & Storage Architecture

One SQLite file (`EPPIC_DB_PATH`, default `data/eppic.db`) plus a media folder,
on one Render service. Migrations in `store/schema.ts`. Only the tables this
agent writes are listed.

| ID | Entity | Key fields | Owner (single writer) | Readers | Store | Retention / PII |
|---|---|---|---|---|---|---|
| E1 | customers | id, phone, name | A2 | all | SQLite | PII; kept (loan records) |
| E2 | conversations | id, customer_id, status, state (serialised) | A2 | dashboard | SQLite | kept word for word (playbook §9) |
| E3 | messages | id, provider_message_id UNIQUE, direction, body, media_id | router | A2, A3, dashboard | SQLite | kept |
| E4 | items, item_photos | category, details; photo digest, what was read, discarded_at | A2 | A4, A5, staff | SQLite + media dir | images deleted after `enquiryPhotoDays` with no contract (playbook §9 *What we keep*) |
| E5 | valuations | item_id, estimates, suggested figures | A4 | approvals | SQLite | kept |
| E6 | approvals | item_id, status, suggested, approved, decided_by/at | approval module | A2, dashboard | SQLite, audited | kept |
| E7 | category_requests | item, status | router | A5 | SQLite | kept |
| E8 | staff_messages | user_id, direction, body, kind, conversation_id | router | owner assistant | SQLite | kept |
| E9 | inbound_windows | phone, last_inbound_at, source | router | transport | SQLite | overwritten |
| E10 | ai_turns, ai_spend | outcome, latency; tokens, cost, allowed/refusal | A3, A4 / budget | owner | SQLite | kept |
| E11 | visits | reference, time, reminders sent, arrived | A2 / reminders | staff | SQLite | kept |
| E12 | audit_log | who, what, when | store | owner | SQLite, append-only | kept |

**Read/write patterns:** writes are a few per customer message; volume is tens
of conversations a day (ASSUMPTION). One process, so SQLite's single writer is
enough. Per-customer ordering is guaranteed by `#customerQueues` in
`router.ts` (VERIFIED, read).

**State machines:**
- `E6 approvals: pending → APPROVE | ADJUST → approved; pending → DECLINE → declined`. No `expired` state today (X1).
- `E2 conversations: active → (no to figure | details complete | silence limit) → closed`.
- `E11 visits: booked → (new time) → booked; booked → RECEIVED → arrived; booked → missed → (one follow-up) → booked | lapsed`.

**System of record:** the figure offered = E6 `approved_loan_cents`; what was
said = E3; what a photo showed = E4; money = `ledger_entries` (append-only, process 02+).

**Durability:** the database must live on a persistent disk. Whether Render
has one attached at the configured path is **UNKNOWN → Q1**. Without it every
deploy wipes customers, approvals and visits.

## §6 Integration & Communication Contracts

| ID | From → To | Sync / async | Protocol | Trigger | Payload | Idempotency key | Timeout | Retries / backoff | On final failure | Observability |
|---|---|---|---|---|---|---|---|---|---|---|
| C1 | Meta → agent | async | HTTPS webhook, HMAC-SHA256 signature (`verifySignature`) | customer or owner message | Meta payload | message id (`provider_message_id`) | 200 sent before processing | Meta redelivers only without a 200 | **X2:** after the 200 the work is in memory only; a crash loses it. Handler errors are logged and the customer is asked to send again; no queue, no alert | `webhook.*` log events |
| C2 | agent → Meta (customer) | sync HTTPS | Graph API messages | each reply | text / buttons / template | none for text; buttons single attempt | per request | up to `maxAttempts` on 429/5xx, linear backoff | thrown → caught by router → "sorry, send again" (X3) | `whatsapp.*` logs |
| C3 | agent → Lukas (approval) | async | WhatsApp text + photos | E6 created | below | approval id | — | as C2 | **X1/X4:** a request Lukas never sees, or never answers, has no reminder, expiry or escalation. Website reviews are resent when he next writes; WhatsApp-intake cases: UNKNOWN → T7 | `staff_messages` |
| C4 | Lukas → agent | async | WhatsApp text/buttons | his reply | `APPROVE ref [amount]`, `DECLINE ref reason` | approval id + status check (only `pending` can move) | — | — | unparseable → he is asked which one | `staff_messages`, audit_log |
| C5 | agent → OpenAI (A3) | sync HTTPS | chat completion | each customer message | conversation + question plan | — (read-only) | set in `brain/` | none: falls back to script | scripted reply | `ai_turns` (latency, fallback_reason) |
| C6 | agent → OpenAI (A4) | sync HTTPS | estimate against a schema | intake complete | item details | recent price for same item reused | set in `valuator/` | — | no suggestion → Lukas sets the amount | `ai_spend` |
| C7 | reminders → Meta | async timer | text or template | visit times | reminder | visit id + reminder kind | — | as C2 | outside 24 h without template → not delivered (Q4) | `visits` |

`C3` payload (the shape, not the wording):
```json
{ "ref": "EP-1234", "item": "iPhone 13 128GB", "answers": ["…"], "photos": 3, "suggested_loan_cents": 0, "missing": [], "reply": "APPROVE EP-1234 | APPROVE EP-1234 <amount> | DECLINE EP-1234 <reason>" }
```

**Human approval as a durable wait (to-be, closes X1):** the wait state is
already durable (E6 `pending` survives restarts). Missing: a reminder to Lukas
after a set time, a second one, then the customer told "our team will come
back to you" with no promised time, and the case shown as overdue on the
dashboard. All three times come from the playbook (**OPEN → Q2**). Only Lukas's
reply moves it on; expiry never approves or declines anything.

**Lukas's 24-hour window (X4):** approval messages are free-form. If Lukas has
not written to the business number in 24 hours, Meta refuses them. Website
reviews are resent when he next writes. To-be: one approved **utility
template** for Lukas ("N cases are waiting for you") that opens his window.

**AI budgets:** A3 and A4 share the playbook §9 hourly, daily and monthly
ceilings (G5). On breach: A3 → scripted replies; A4 → no suggestion, Lukas
prices. Per-reply latency budget for A3: UNKNOWN → Q6.

## §7 Pre-Build Validation Checklist

**Gaps found (as-is, VERIFIED by reading the code unless marked)**

| ID | Gap | Severity | Fix (MVP unless marked) |
|---|---|---|---|
| X1 | An unanswered approval waits forever; nothing reminds Lukas or tells the customer | High: the customer goes quiet and the figure is lost | Reminders + overdue view + customer message, times in playbook (Q2) |
| X2 | A message acknowledged with 200 is processed in memory; a crash (not a deploy) loses it, and Meta won't resend | High | Write the raw event to an `inbound` table before the 200; process from it; on start, finish anything unprocessed. The existing message-id check keeps replays harmless |
| X3 | A failed handler or send only logs and asks the customer to resend; no failed-work list, no alert | Medium | Failed inbound rows stay visible on the dashboard with a count; Lukas alerted past a threshold |
| X4 | Approval requests to Lukas fail outside his 24-hour window | High until the template exists | Owner utility template (Meta approval needed) |
| X5 | Whether a send failure to Lukas mid-handler skips the approval request (sends run before `#requestApproval`) | UNKNOWN | Test T8 decides |
| X6 | Live system is `main`; this behaviour is on an unmerged branch | High | Queue item A1 (merge, after the sim check) |

**Assumptions**

| # | Assumption | Verify how / when |
|---|---|---|
| 1 | Lukas answers most approvals within minutes in opening hours | Count from `approvals` decided_at − created_at, first two weeks live |
| 2 | Tens of conversations a day, so one process + SQLite is enough | `messages` count per day after launch |
| 3 | Customers use the screenshot shortcut | Share of answers read from photos (`item_photos`), first month |

**MVP vs PHASE 2**

| Item | MVP / PHASE 2 / OPEN | Why |
|---|---|---|
| Merge the journey branch (X6) | MVP | everything else assumes it |
| Persistent disk confirmed (Q1) | MVP | without it nothing survives a deploy |
| Production number registered and permanent token (queue Part D) | MVP | the website number doesn't reach the agent |
| Durable inbound table (X2) | MVP | the only silent data loss |
| Approval reminders + overdue view (X1) | MVP, blocked on Q2 | the riskiest assumption |
| Owner utility template (X4) | MVP | Meta lead time; start now |
| Failed-work view and alert (X3) | PHASE 2 | logs cover it for one owner meanwhile |
| Reminder template for later visits (C7) | PHASE 2 | today-first keeps most inside 24 h |
| Per-step counts for Lukas (process 01 §9) | PHASE 2 | data is already stored |

**Open questions**

| ID | Question | Owner | Options | Recommendation |
|---|---|---|---|---|
| Q1 | Is a persistent Render disk mounted at the DB and media paths? | Lukas (queue Part D) | yes / attach one | Attach before go-live; `doctor.ts` should confirm it |
| Q2 | How long before Lukas is reminded of a waiting figure, and when is the customer told it will follow? | Lukas | e.g. reuse the website's owner review wait (playbook §12) / separate WhatsApp values | Reuse playbook §12's wait so both channels behave the same; add one reminder line to the playbook |
| Q3 | The offer message states the rate and term (playbook §4) while architecture §0's rate-cap question is open | Lukas + lawyer | keep / show terms only at the shop | Keep (the customer needs terms to decide and the contract shows them), and get the written legal answer before scaling, as §0 says |
| Q4 | Apply for the visit-reminder template now? | Lukas | now / later | Now, with the owner template (X4): one Meta review |
| Q5 | Does the 20:00–08:00 quiet rule apply to every outgoing message (offer approved at 21:00) or only reminders? | Lukas | all / reminders only | Hold non-urgent messages until 08:00; replies to a customer who just wrote go straight away |
| Q6 | Maximum reply time before the agent sends the scripted reply instead of waiting for the AI | agency | e.g. a few seconds | Set it in the playbook §9 next to the spend ceilings |

**Risks (severity first)**

| Risk | Severity | Detection | Mitigation |
|---|---|---|---|
| A figure reaches a customer unapproved | Critical | audit: offer sent with E6 not approved | G1 in code; test T3 |
| Database wiped on deploy | Critical | customers missing after deploy | Q1 |
| Customer waits, nobody answers | High | E6 pending past Q2 time | X1 |
| Message lost after a crash | High | Meta id in logs with no E3 row | X2 |
| Owner messages refused by Meta | High | `whatsapp.*` 131047-type errors | X4 |
| AI drafts a wrong reply | Medium | `ai_turns` fallback_reason, sampled review | guard + state machine decide; the AI never sends money words |

**Acceptance tests** (one per branch, failure path and gate)
- [ ] T1 duplicate Meta delivery → one E3 row, one reply
- [ ] T2 item outside categories → nothing proceeds until ACCEPT/REFUSE
- [ ] T3 an offer cannot be sent while E6 is `pending` or `declined`
- [ ] T4 under the minimum loan → kind decline, no approval request
- [ ] T5 two unparseable answers → handed to a person
- [ ] T6 Lukas silent past the Q2 time → reminder to Lukas, then the customer message; E6 still `pending`
- [ ] T7 approval request while Lukas's window is closed → delivered by template, or resent when he writes (WhatsApp intake, not only website)
- [ ] T8 send to Lukas throws during a customer turn → approval request still created
- [ ] T9 crash after the 200, before processing → message processed on restart, once
- [ ] T10 AI budget spent → scripted replies, no suggestion, Lukas prices
- [ ] T11 RECEIVED → reminders stop

**Ready-to-build check**
- [x] Every actor has somewhere to act
- [ ] Every wait has a timeout exit: **fails for E6 (X1), needs Q2**
- [x] Every write has an idempotency key (message id, approval id, visit id + kind)
- [ ] Every DLQ has a named owner: **no failed-work list yet (X2, X3)**; proposed owner: Lukas, via the dashboard
- [x] Every rule cites its source
- [ ] No MVP item depends on an OPEN item: **X1 depends on Q2**
- [x] Every AI step says how a wrong answer is caught (A3: guard + state machine; A4: benchmark + Lukas's approval; photo reads: shown to Lukas with the photos)
