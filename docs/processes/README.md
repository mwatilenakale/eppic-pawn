# Processes

How the shop should work, written down step by step **before** anyone designs
the software for it.

Every process here is written from the **customer's side**: what they see,
what they are likely to say, and what we say back. The business goal sits
behind every step — a valuable item comes through the door, we keep it, and
they leave with money — but the customer should experience it as being
helped, not processed.

---

## Where this sits

```
Process spec  →  Architecture  →  Code  →  Tests  →  Live  →  Measure  ─┐
 "what should                                         "where did         │
  happen"                                              people stop?"     │
      ▲                                                                  │
      └──────────────────────────────────────────────────────────────────┘
```

The development team should never have to invent what happens when a customer
says something unexpected. That answer belongs in the spec. If it is not in
the spec, the spec is incomplete — fix the spec first, then build.

## How specs relate to the playbook

- **The playbook** (`docs/playbook.md`) holds the **rules and numbers**:
  rates, the minimum loan, the silence limit, what we accept.
- **A process spec** holds the **flow**: what happens, in what order, who
  decides, and what we say.

A spec refers to the playbook ("the minimum loan, playbook section 3") and
never restates a number. Numbers change; a spec that copied one goes stale
without anyone noticing.

## The method

1. **Discover** — how does it actually work today? Ask the owner, read real
   conversations, watch a real loan happen.
2. **Map** — the straight path from first message to the goal.
3. **Branch** — for every step: *if the customer says something else, then
   what?* Customers do not follow scripts.
4. **Stress** — try to break it: a customer who lies, goes silent, sends the
   wrong photo, haggles, or brings something stolen.
5. **Hand off** — the spec goes to the development team. Tests are written
   from the spec's branches.
6. **Measure** — every conversation is kept, so how many customers reach each
   step, and where they stop, can be counted. That is the input for the next
   round.

## The roles

Each can be a person or an AI agent with a narrow brief.

| Role | Job | Produces |
|---|---|---|
| Researcher | Finds out how it works today | As-is notes |
| Designer | Maps the path and every branch | The spec |
| Rules keeper | Moves every rule and number into the playbook | Playbook changes |
| Red team | Tries to break the process | Scenarios |
| Validator | Walks every scenario through the spec, then turns them into tests | Pass/fail list |

## Three rules every spec must keep

1. **Every message ends with one clear next step** — a question, or an
   action. Never leave the customer wondering what to do.
2. **Every step has an exit**, including what happens if the customer simply
   stops replying. A step with no exit is where conversations hang forever.
3. **Every money decision names who makes it.** The system suggests; our
   team decides. That never changes (root `CLAUDE.md`).

## The specs

| # | Process | Status |
|---|---|---|
| 00 | [End to end](00-end-to-end.md) — every stage, every actor, both channels, on one page | Draft |
| 01 | [Enquiry to visit](01-enquiry-to-visit.md) — first message until the customer walks in with the item | Draft |
| 02 | [Visit to signed contract](02-visit-to-signed-contract.md) — arrival, inspection, final figure, signing, payout | Draft |
| 03 | [Loan running](03-loan-running.md) — reminders, repay, extend | Draft |
| 04 | [Forfeit to sale](04-forfeit-to-sale.md) — grace ends, sale authorised, photographed, listed | Draft |
| 05 | [Collection](05-collection.md) — we fetch the item | Draft |

The process review of 10 December 2026 (research, page review, efficiency
audit, plan) is in [research/2026-12-process-review/](research/2026-12-process-review/).

Start a new one from [TEMPLATE.md](TEMPLATE.md).
