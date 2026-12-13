# Output templates

Structures for the output documents. Drop sections that genuinely don't apply
and say so in one line; don't leave empty headings or create documents just
to fill a template. If the project already has a format, use it. The building
blocks (system map, action card, state table, decision table, rule entry,
handoff contract) are in `modelling.md`; gate entries in
`gates-and-regulation.md`; decision cards and the status file in
`collaboration.md`.

Every document opens with: `As of <date> · verified against <version or UNVERIFIED> · status of this document: <SKETCHED/SPECIFIED/…>`.

## Contents

1. `00_SYSTEM_MAP.md`
2. `01_DEEP_RESEARCH.md`
3. `02_PROCESS_BLUEPRINT.md`
4. `03_EFFICIENCY_AUDIT.md`
5. `04_EXECUTION_PLAN.md`
6. Owner summary
7. Quick spec

---

## 1. `00_SYSTEM_MAP.md`

The one-page map from `modelling.md` §2, plus a Mermaid diagram of how the
parts connect. Update the existing one if there is one.

## 2. `01_DEEP_RESEARCH.md`

```markdown
# Research — <process>

## Frame
Goal (business) · Goal (customer) · Headline measure + counterweight ·
Appetite · Decision owners

## Protected gates
<gate table — see gates-and-regulation.md>

## As-is, verified
| Step | What happens | Evidence (file@version, live check, case replayed) | Label |
|---|---|---|---|

## Documented vs built vs live
Where these differ, and which is true now.

## Research
| Finding | Label (fact / estimate / assumption / opinion) | Source or method, date |
|---|---|---|

## What this means for the design
Three to seven bullets.
```

## 3. `02_PROCESS_BLUEPRINT.md`

```markdown
# Blueprint — <process>

## Journey
<Mermaid diagram, trigger to every ending>

## Service blueprint
| Stage | Customer does | Customer sees | Staff / system (out of sight) | Support | Channel |
|---|---|---|---|---|---|

## States
<state table with lifecycle checks done — modelling.md §5>

## Actions
<action cards for the active slice>

## Branches
| In state | Customer does / says | We reply | Moves to |
|---|---|---|---|

## Decisions
<decision tables; owner, timeout and next step per outcome>

## Seams
<handoff contracts>

## Gates
<gate table, with where each is enforced>

## Rules used
<rule entries: ID, unit and base, source — never the value restated as policy>

## Endings
Every way this can end, and what is kept or deleted at each.

## Risks
Misuse cases, pre-mortem causes, failure modes severity-first.
```

## 4. `03_EFFICIENCY_AUDIT.md`

```markdown
# Efficiency audit — <process>

## Measured today
| Measure | Value | Label | How measured |
|---|---|---|---|
Lead time · touch time · waiting · handoffs · steps per actor (customer
included) · cost per completed outcome · drop-off per state

## Constraint
What it is, the evidence, how to exploit it before investing.

## Proposed changes
| Change | Type (Eliminated / Combined / Relocated / Reordered / Parallelised / Simplified) | Steps before → after (per actor) | Effect at the constraint | Gate touched? |
|---|---|---|---|---|

## Before vs after
| Measure | Before | After | How we will know |
|---|---|---|---|

## Left as it is, and why
Protected gates and anything deliberately slow.
```

## 5. `04_EXECUTION_PLAN.md`

```markdown
# Execution plan — <process>

Appetite: <time budget>. Scope flexes; the time does not.

## Readiness: READY / CONDITIONALLY READY / NOT READY
| Check | Result | Evidence |
|---|---|---|
| Outcome and appetite clear | | |
| Active process mapped end to end, every state with an exit | | |
| Actors, seams and data defined | | |
| Rules referenced, not restated (blocks) | | |
| No path around a protected gate (blocks) | | |
| Examples include a failure / timeout path | | |
| Open decisions resolved or safely deferred | | |
Conditions or blockers: …

## First slice (walking skeleton)
The thinnest end-to-end version, and what it leaves out.

## Tasks (dependency order)
### T1 — <name>
- Serves: <state / action ID>
- Where: <files, pages, channels, procedures>
- Examples: Given … when … then … (include a failure path)
- Done when: <verified behaviour, with the evidence that will show it>
- Depends on: —

## Owner decisions
<decision cards>

## Decision records
Context · decision · consequences — one per hard-to-reverse choice;
superseded, never edited.

## After launch
| State | Number to watch | Target (from rules file) | Review rhythm |
|---|---|---|---|
Runbooks: <what to do when X fails>
Change log: expected result written before each change.
```

**Definition of Done** for any task: the behaviour is verified in the target
environment (tests run, live check, or case replayed), the map and status file
are updated, the gate tests still pass, and any rule it uses is read from the
source. Code or documents existing is not "done".

## 6. Owner summary

```markdown
# <Process> — what I recommend

## The changes that matter most
1. …

## Decisions only you can make
1. <question> — options and my recommendation.

## What stays exactly as it is
<protected gates, in a line or two>

## What happens next
Who does what, once you've decided.
```

## 7. Quick spec

For one flow: Frame (5 lines) → states → branches → decisions → seams → open
questions → readiness. Nothing else.
