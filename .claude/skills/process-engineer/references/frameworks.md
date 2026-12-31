# Frameworks: what to take from each

Use a method only when it answers a question the blueprint has. Each entry
says what to borrow, when to use it, and the trap to avoid.

## BPMN 2.0 semantics (for §3)

Draw a Mermaid `flowchart` but keep BPMN meaning:

| BPMN element | Mermaid | Rule |
|---|---|---|
| Pool (participant) / lane (role) | `subgraph` | One pool per real participant. Don't make a pool for an internal module |
| Start event | `((Trigger))` | Named business trigger. One per way the process starts |
| End event | `(((Outcome)))` | Named achieved outcome, never "Done". One per distinct outcome |
| Task | `[Verb object]` | Imperative verb plus object |
| Exclusive gateway (XOR) | `{Question?}` | Label as a question and label each answer. Give it a default unless the answers are exhaustive |
| Parallel gateway (AND) | `{{+}}` | Every split has a matching join |
| Inclusive gateway (OR) | `{{o}}` | Only when one or more paths may run, joined the same way |
| Timer event | `[/⏱ 3 days/]` | Business time ("no reply in N"), value from the rules source |
| Message event / flow | `-.->` labelled | Only between participants. Sequence flow (`-->`) stays inside a pool |
| Boundary / timeout | edge labelled `timeout` | Every human or external wait needs one |

Collaboration view = pools linked by messages (use this by default).
Choreography = the message exchange alone. Use it only for multi-party
protocols.

## SIPOC (Frame stage, for §1)

Suppliers → Inputs → Process (5–7 steps) → Outputs → Customers. It fits on
one line and settles scope and actors before detail. Trap: it's a scoping
tool, so don't keep elaborating it.

## Value Stream Mapping and flow metrics (stress stage, Improve work)

Per step, record process time (PT), lead time (LT, including waiting) and
percent complete-and-accurate (%C&A). Across the flow, record
**flow efficiency = ΣPT / ΣLT**, rolled %C&A, work in progress (flow load)
and throughput (flow velocity). Find the constraint before optimising
anything else. Trap: a human approval always looks like waste. It's a
protected gate, so make it faster; don't remove it.

## Service Blueprint (for §4)

Rows from top to bottom: customer actions (the spine), touchpoint, *line of
interaction*, frontstage, *line of visibility*, backstage, *line of internal
interaction*, support processes, policies. Treat an AI agent as an actor in
the frontstage or backstage row, not as a feature. Give each customer action
one specific touchpoint. Each status the customer can see must be set by a
backstage step. Trap: blueprints drift into journey maps; keep the backstage
honest.

## Event Storming and DDD (when the domain is unclear, before §5)

Domain events in the past tense ("Quote approved"), the commands that cause
them, the actors, the policies ("whenever X, then Y"), aggregates and hot
spots. Clusters of events suggest **bounded contexts**, which become owners
in §5 and seams in §6. Trap: running a whole workshop for a three-step flow.

## C4 model (Full depth, or when there are more than ~3 deployables)

Context (the system and its people and neighbours), then Container (apps,
services, data stores and how they talk), then Component, only for the risky
container. Code-level diagrams are never part of a blueprint. Containers map
straight onto §5 stores and §6 contracts.

## ADRs and RFCs (trade-off log)

Record one decision per ADR: context, options, decision, consequences, and
status (see `template.md`). Write an RFC when the decision affects others and
needs review before it's taken. Keep alternatives with the reason they were
rejected, and give open questions a named owner.

## AI and agent workflow rules (for §3, §6 and §7)

- **Deterministic vs probabilistic.** Mark every step `det` or `AI`. Use a
  rule wherever a rule can decide. AI output that feeds a rule is validated
  against a schema first, and failure goes to a fallback, not onward.
- **How you know it's wrong.** Use schema validation, a cross-check, a
  confidence threshold that routes to a person, or sampled human review.
  "The model is usually right" is not a control.
- **Exception rate decides the shape:** under 5%, automate and route the
  rest to a human; 5–20%, automate only the routine path; 20–50%, it's two
  processes, so split it; over 50%, support the human instead of automating.
- **Human-in-the-loop gate = durable suspend.** Persist the state, wait for
  the approver's reply (and only theirs), send reminders, set an expiry, and
  survive restarts. A chat loop holding the state in memory is not a gate.
- **Idempotency.** Every write or side effect carries a key (e.g. a request
  ID, or run plus step plus action). A repeat returns the first result. An
  ambiguous timeout on a write is resolved by checking the result first, not
  by retrying blindly.
- **Retries.** Only for steps that can safely repeat. Use bounded attempts
  with backoff and jitter. When attempts run out, send it to a **DLQ** with a
  named owner who actually looks at it, or to human review.
- **Observability.** One trace ID per case from trigger to outcome. Log the
  model, input and output tokens, latency, cost, tool calls and handoffs
  (OpenTelemetry GenAI conventions exist but are still in development). Alert
  on stuck cases, DLQ growth and budget breaches.
- **Budgets.** Per AI step: max latency, max cost per run, a daily or monthly
  cap, and the degraded mode when a cap is hit (a scripted reply, queueing
  for a human). Values belong in the rules source, not the blueprint.

## Spec-first toolchains (how a blueprint feeds a build)

GitHub Spec Kit (specify → clarify → plan → tasks) and Kiro (requirements →
design → tasks) start after the blueprint. §1–§2 feed the spec's user
stories, §3–§6 feed the plan, and §7 feeds the clarifications and the task
order. Hand over the blueprint; don't duplicate it.
