# Worked example (Standard depth, abridged)

Copy the level of detail, not the content. The rows are trimmed to two or
three per table; a real blueprint lists them all.

---

# Blueprint: Repair quote by WhatsApp

| Field | Value |
|---|---|
| Depth | Standard |
| Status | Draft |
| As-is checked against | none: new build (ASSUMPTION: no existing system) |
| Rules source | `docs/policy.md` §2 (prices), §4 (reply times) |

**Summary:** customers send a photo and a description of a broken phone on
WhatsApp. An AI agent gathers the details, the system suggests a price from
the price table, the owner approves it, and the customer gets the quote and
books. Success is quotes sent per enquiry; the counterweight is quotes later
changed at the counter. Riskiest assumption: photos are enough to price
screen repairs. First slice: screen repairs for one brand.

## §1 Scope & Actors

**In scope:** enquiry, quote and booking. **Out of scope:** payment, parts
ordering.

| ID | Actor | Type | Goal | Can decide |
|---|---|---|---|---|
| A1 | Customer | person | Know the price fast | accept or decline |
| A2 | Intake agent | AI | Collect complete details | nothing about money |
| A3 | Owner | person | Price correctly | approve, adjust or decline |
| A4 | WhatsApp API | external | Deliver messages | — |

| ID | Protected gate | Source | Enforced by |
|---|---|---|---|
| G1 | No price reaches the customer without the owner's approval | policy §2 | quote state machine: only `approved` can be sent |

## §2 CX/UX Journey & Friction/Recovery

| Stage | Customer does | Customer sees | Feeling / risk | Friction | Recovery path |
|---|---|---|---|---|---|
| 1 Ask | Sends "screen broken" plus a photo | Up to 3 questions, one at a time | Hopeful / impatient | Too many questions | Agent skips anything the photo shows |
| 2 Wait | Nothing | "Our team is checking the price" | Anxious | Silence | Reminder to the owner at the policy §4 time; customer told the next step |
| 3 Quote | Accepts or declines | Price and booking link | Relieved | Price higher than hoped | "Reply HELP to talk to a person" |

Customer effort: 1 message, ≤3 questions, 1 wait.

## §3 End-to-End Process Map

```mermaid
flowchart LR
  subgraph A1["A1 Customer"]
    start((Message received))
    accept{Accept quote?}
  end
  subgraph A2["A2 Intake agent"]
    S1[Collect details] --> S2{Details complete?}
  end
  subgraph SYS["Quote service"]
    S3[Suggest price from table] --> S4[/⏱ wait for owner/]
  end
  subgraph A3["A3 Owner"]
    S5{Approve price?}
  end
  start --> S1
  S2 -- no, 3 questions asked --> h(((Handed to a person)))
  S2 -- yes --> S3
  S4 -.->|approval request C2| S5
  S5 -- approve / adjust --> send[Send quote C3]
  S5 -- decline --> d(((Enquiry declined)))
  S4 -- timeout, policy §4 --> h
  send -.-> accept
  accept -- yes --> b(((Repair booked)))
  accept -- no / no reply --> x(((Quote not taken)))
```

| ID | Step | Actor | In | Out | Rule source | Det / AI |
|---|---|---|---|---|---|---|
| S1 | Collect details | A2 | message, photo | model, fault | — | AI → schema check |
| S3 | Suggest price | Quote svc | model, fault | price | policy §2 table | det |
| S5 | Approve price | A3 | suggestion | approved / adjusted / declined | G1 | human |

## §4 Service Blueprint

| | Sends enquiry | Waits | Accepts |
|---|---|---|---|
| Touchpoint | WhatsApp chat | "checking" message | quote message + booking link |
| *— line of interaction —* | | | |
| Frontstage | A2 asks questions | — | booking page |
| *— line of visibility —* | | | |
| Backstage | schema check, price lookup | approval request to A3 | booking saved |
| *— line of internal interaction —* | | | |
| Support | WhatsApp API, LLM | WhatsApp API | calendar |
| Policies | policy §4 reply times | G1 | policy §2 |

## §5 Data & Storage Architecture

| ID | Entity | Key fields | Owner (single writer) | Readers | Store | Retention / PII |
|---|---|---|---|---|---|---|
| E1 | Enquiry | id, phone, model, fault, photo_ref | Intake agent | Quote svc, owner | SQL | photos deleted after `UNKNOWN → Q1` |
| E2 | Quote | id, enquiry_id, suggested, approved, state | Quote svc | owner, customer view | SQL, audited | 2 years (ASSUMPTION) |

**State machine:** `E2: suggested → approval_requested → approved | adjusted | declined | expired → sent → accepted | lapsed`.
Only `approved` and `adjusted` can move to `sent` (this enforces G1).

## §6 Integration & Communication Contracts

| ID | From → To | Sync / async | Protocol | Trigger | Payload | Idempotency key | Timeout | Retries / backoff | On final failure | Observability |
|---|---|---|---|---|---|---|---|---|---|---|
| C1 | WhatsApp → Intake | async | webhook, signed | inbound message | provider msg | provider message id | 5 s ack | provider redelivers | dedupe; log | trace id per enquiry |
| C2 | Quote svc → Owner | async | WhatsApp template | E2 suggested | below | quote id | — | 3, exp. backoff | DLQ → shown on the staff page, owner alerted | alert if unsent > 10 min |
| C3 | Quote svc → Customer | async | WhatsApp | E2 approved | price, link | quote id + "sent" | — | 3, exp. backoff | DLQ → owner | delivery status logged |

```json
{ "quote_id": "q_123", "model": "Phone X", "fault": "screen", "suggested_cents": 0, "reply": "APPROVE | ADJUST <amount> | DECLINE" }
```

**Durable wait (G1):** E2 stays in `approval_requested` across restarts, a
reminder goes out at the policy §4 time, it expires at policy §4, and only
the owner's number can move it on. **AI budget (S1):** ≤ 8 s per reply,
≤ `policy §5` per enquiry and per day. If a budget is breached, the agent
switches to scripted questions.

## §7 Pre-Build Validation Checklist

| # | Assumption | Verify how / when |
|---|---|---|
| 1 | Photos are enough to price screen repairs | Price 20 past enquiries blind, before the MVP |

| Item | MVP / PHASE 2 / OPEN | Why |
|---|---|---|
| Screen repairs, one brand | MVP | proves assumption 1 |
| Booking link | PHASE 2 | manual booking works meanwhile |

| ID | Question | Owner | Options | Recommendation |
|---|---|---|---|---|
| Q1 | Photo retention | Owner | 7 / 30 days | 7 days, which is enough to dispute a quote |

| Risk | Severity | Detection | Mitigation |
|---|---|---|---|
| A price is sent unapproved | High | audit: `sent` with no approval | state-machine guard + test T3 |

- [ ] T1 incomplete details after 3 questions → handed to a person
- [ ] T2 owner silent past the expiry → customer told, case to the staff page
- [ ] T3 quote in `suggested` cannot be sent
- [ ] T4 duplicate webhook → one enquiry

Ready-to-build: all ticked except Q1 (OPEN, blocks only photo deletion, not
the MVP).
