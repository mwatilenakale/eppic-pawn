# Output templates

Use these structures for the four documents. Drop sections that genuinely do
not apply and say so in one line; do not leave empty headings. If the project
already has a spec format, use that instead.

## Contents

1. `01_DEEP_RESEARCH.md`
2. `02_PROCESS_BLUEPRINT.md`
3. `03_EFFICIENCY_AUDIT.md`
4. `04_EXECUTION_PLAN.md`
5. Owner summary
6. Single-process spec (Quick depth)

---

## 1. `01_DEEP_RESEARCH.md`

```markdown
# Deep research — <process name>

Checked: <date> against <branch / commit / live URL>

## Frame
- Goal (business): …
- Goal (customer): …
- North-star conversion: …
- Constraints and appetite: …
- Decision owner: …

## Protected gates
| Gate | Why it is mandatory | Source |
|---|---|---|

## As-is (from evidence)
What actually happens today, step by step, with where each step was observed.

## Research
| Finding | Fact / estimate / assumption | Source or method |
|---|---|---|

## What this means for the design
Three to seven bullets.
```

## 2. `02_PROCESS_BLUEPRINT.md`

```markdown
# Process blueprint — <process name>

## Journey
<Mermaid diagram: trigger to every final outcome>

## Service blueprint
| Stage | Customer does | Customer sees (frontstage) | Staff / system (backstage) | Support | Channel |
|---|---|---|---|---|---|

## States
| State | Customer sees | Customer might do | We do | Next | Leaves when | On silence / timeout | Owner | Records |
|---|---|---|---|---|---|---|---|---|

## Branches
| In state | Customer does / says | We reply | Moves to |
|---|---|---|---|

## Decisions
| Decision | Who decides | Information they get | How they answer | If no answer |
|---|---|---|---|---|

## Endings
Every way this process can end, and what is kept or deleted at each.

## Rules used
| Rule | Where it lives (single source of truth) | Exists yet? |
|---|---|---|

## Red team
Pre-mortem causes, failure modes ranked by severity, abuse cases.
```

## 3. `03_EFFICIENCY_AUDIT.md`

```markdown
# Efficiency audit — <process name>

## Measured today
| Measure | Value | How measured |
|---|---|---|
| Lead time (trigger → outcome) | | |
| Touch time | | |
| Activity ratio (touch ÷ lead) | | |
| Handoffs | | |
| Questions / fields asked | | |
| Cost per run | | |

## Bottleneck
The constraint, the evidence, and how to exploit it before elevating it.

## Waste
| Step | Waste type (DOWNTIME) | Fix | Protected gate? |
|---|---|---|---|

## Before vs. after
| Measure | Before | After | How we will know |
|---|---|---|---|

## Not changed, and why
Protected gates and anything deliberately left slow.
```

## 4. `04_EXECUTION_PLAN.md`

```markdown
# Execution plan — <process name>

Appetite: <time budget>. Scope flexes to fit; the deadline does not.

## Walking skeleton
The thinnest end-to-end version, and what it leaves out.

## Tasks (dependency order)
### T1 — <name>
- Serves: <process state / step>
- Where: <files, pages, channels>
- Acceptance:
  - Given …, when …, then …
- Size: S / M / L
- Depends on: —

## Owner decisions
### D1 — <question in plain words>
- Options: A → <what changes>; B → <what changes>
- Recommendation: … because …
- Blocks: T…

## Decision records
Context, decision, consequences — one per hard-to-reverse choice.

## Measurement
| State | Count / rate to watch | Target | Review rhythm |
|---|---|---|---|
```

## 5. Owner summary

One page, plain words:

```markdown
# <Process> — what I recommend

## The three changes that matter most
1. …

## Decisions only you can make
1. <question> — options and my recommendation.

## What stays exactly as it is
<protected gates, in one or two lines>

## What happens next
Who does what, once you've decided.
```

## 6. Single-process spec (Quick depth)

For one flow, use a single file: Frame (5 lines) → States table → Branches →
Decisions → Endings → Open questions. Nothing else.
