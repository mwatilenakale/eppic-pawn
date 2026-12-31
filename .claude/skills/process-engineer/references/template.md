# Blueprint template

Copy everything below the line into `docs/blueprints/<slug>.md`. Keep the
headings and their order. Replace each `…` with content or `UNKNOWN → Q<n>`.
Delete a row only if it truly does not apply, and write `n/a (why)` rather
than leaving it blank.

---

# Blueprint: …

| Field | Value |
|---|---|
| Depth | Quick / Standard / Full |
| Status | Draft / In review / Approved by … on … |
| As-is checked against | version, commit or URL, plus date |
| Rules source | file(s) and sections this blueprint references |

**Summary (5 lines max):** what it does, for whom, what success means,
the riskiest assumption, the first slice.

## §1 Scope & Actors

**In scope:** …
**Out of scope:** …
**Success measure:** … **Quality counterweight:** …

| ID | Actor | Type | Goal | Can decide |
|---|---|---|---|---|
| A1 | … | person / system / AI / external | … | … |

| ID | Protected gate | Source | Enforced by |
|---|---|---|---|
| G1 | … | file §… | code check / procedure, never prompt only |

## §2 CX/UX Journey & Friction/Recovery

| Stage | Customer does | Customer sees | Feeling / risk | Friction | Recovery path |
|---|---|---|---|---|---|
| 1 … | … | … | … | … | … |

Customer effort: … steps, … questions, … waits.

## §3 End-to-End Process Map

```mermaid
flowchart LR
  subgraph A1["A1 Customer"]
    s((Trigger)) --> S1[Do thing]
  end
  subgraph A2["A2 System"]
    S2{Question?}
  end
  S1 --> S2
  S2 -- yes --> e1(((Outcome achieved)))
  S2 -- no / default --> e2(((Outcome declined)))
```

| ID | Step | Actor | In | Out | Rule source | Det / AI |
|---|---|---|---|---|---|---|
| S1 | … | A… | … | … | … | det |

## §4 Service Blueprint

| | Customer action 1 | Customer action 2 |
|---|---|---|
| Touchpoint | exact screen or message | … |
| *— line of interaction —* | | |
| Frontstage | … | … |
| *— line of visibility —* | | |
| Backstage | … | … |
| *— line of internal interaction —* | | |
| Support / third parties | … | … |
| Policies (source) | … | … |

## §5 Data & Storage Architecture

| ID | Entity | Key fields | Owner (single writer) | Readers | Store | Retention / PII |
|---|---|---|---|---|---|---|
| E1 | … | … | … | … | … | … |

**Read/write patterns:** hot paths, expected volume, consistency needed.
**State machines:** `E1: new → <event> → …`
**System of record:** fact → entity. **Append-only / audited:** …

## §6 Integration & Communication Contracts

| ID | From → To | Sync / async | Protocol | Trigger | Payload | Idempotency key | Timeout | Retries / backoff | On final failure | Observability |
|---|---|---|---|---|---|---|---|---|---|---|
| C1 | … | … | … | … | below | … | … | … | DLQ → owner | log / metric / alert |

`C1` payload example:
```json
{ "…": "…" }
```

**Human approvals (durable waits):** gate, who approves, reminder, expiry,
what happens on expiry, and how it resumes after a restart.
**AI budgets:** step, max latency, max cost per run, daily cap, action on
breach.

## §7 Pre-Build Validation Checklist

**Assumptions**
| # | Assumption | Verify how / when |
|---|---|---|

**MVP vs PHASE 2**
| Item | MVP / PHASE 2 / OPEN | Why |
|---|---|---|

**Open questions**
| ID | Question | Owner | Options | Recommendation |
|---|---|---|---|---|

**Risks (severity first)**
| Risk | Severity | Detection | Mitigation |
|---|---|---|---|

**Acceptance tests:** one per gateway branch, failure path and gate.
- [ ] T1 …

**Ready-to-build check**
- [ ] Every actor has somewhere to act
- [ ] Every wait has a timeout exit
- [ ] Every write has an idempotency key
- [ ] Every DLQ has a named owner
- [ ] Every rule cites its source
- [ ] No MVP item depends on an OPEN item
- [ ] Every AI step says how a wrong answer is caught

---

## ADR (when a decision needs more than three sentences)

```
ADR-<n>: <decision title>        Status: proposed / accepted / superseded by ADR-<m>
Context: what forces the decision (1–3 lines)
Options: A …; B …; C … (one line each, with the main cost)
Decision: … because …
Consequences: what gets easier, what gets harder, what to revisit and when
```
