# Modelling the system

The building blocks of a blueprint: the system map, levels of detail, actions,
states, decisions, rules, traceability and diagrams. Use the lightest form
that answers the question.

## Contents

1. Levels of detail
2. The system map
3. Status labels
4. Action cards
5. State tables and lifecycle checks
6. Decision tables
7. Rule entries
8. Handoff contracts
9. Traceability
10. Diagrams

---

## 1. Levels of detail

| Level | What | Usually drawn as |
|---|---|---|
| 0 | Goal and outcomes | Two sentences |
| 1 | Whole system | The system map |
| 2 | Parts: capabilities, subsystems, actors, external systems | System map rows; C4 context view for software |
| 3 | End-to-end processes | Journey / service blueprint |
| 4 | Sub-processes and lifecycles | State tables |
| 5 | Actions and decisions | Action cards, decision tables |
| 6 | Interfaces, rules, data, tests | Handoff contracts, rule entries, Given/When/Then |

Map levels 0–2 for the **whole** system before consequential decisions. Go
to levels 3–6 only for the active slice. Parts not yet active keep their
purpose, boundaries, dependencies, expected interfaces, known requirements
and open questions — and the status NOT DESIGNED or SKETCHED. Every lower
element names its parent, so anything can be traced up to the goal.

## 2. The system map

One page. Names, boundaries, status and links — never rules or step-by-step
detail (those live in the linked files).

```markdown
# System map — <project>   As of <date>, verified against <version>

| ID | Part | Purpose | Actors | Depends on | Status | Detail |
|---|---|---|---|---|---|---|
| P1 | Enquiry intake | Turn a first message into a complete enquiry | Customer, agent | — | LIVE | 01-intake.md |
| P2 | Staff screen | Let staff act on each state they own | Staff | P1 | NOT DESIGNED | — |

Flow: P1 → P3 → P4 …   (Mermaid diagram below)
Open questions: Q3, Q7 (see status file)
```

Prefer several small maps that each answer one question to one map that tries
to show everything. When the project already has a map, update it.

## 3. Status labels

| Status | Means | Evidence required |
|---|---|---|
| LIVE | Running and used | A dated check of the live system |
| BUILT | Exists, not confirmed live | File/commit reference, test run |
| SPECIFIED | Fully specified, not built | Link to the spec |
| SKETCHED | Outline only | — |
| NOT DESIGNED | Known to be needed, not designed | Reason and intended phase |
| OPEN QUESTION | Blocked on a decision | Decision ID |
| SUPERSEDED | Replaced | Link to what replaced it |

Checks: nothing SPECIFIED or BUILT depends on something NOT DESIGNED; nothing
is LIVE without a dated check. (This vocabulary is this skill's own; there is
no published standard.)

## 4. Action cards

The core of every action is **who** does **what** with **which system or
tool**. One action has one responsibility and one observable result —
"receive, verify, approve and notify" is four actions. Don't split further
than that just to produce more rows.

| Field | Always | When relevant |
|---|---|---|
| ID, parent process | ✓ | |
| Who (actor) · What · Which system/tool | ✓ | |
| Trigger | ✓ | |
| Result / state change | ✓ | |
| Next action | ✓ | |
| On failure | ✓ | |
| Inputs, preconditions, permissions | | ✓ |
| Rules used (by ID) | | ✓ |
| Verification / acceptance example | | ✓ |

## 5. State tables and lifecycle checks

Model a lifecycle wherever something persists: a record, conversation, case,
order, application, task.

| State | Entered when | Who acts | Allowed actions | Next | Leaves when | On silence / timeout | On failure | Terminal? |
|---|---|---|---|---|---|---|---|---|

Check, mechanically where possible:

- **No empty cells**, especially *Next*, *On silence* and *Who acts*.
- **Every state reachable** from the start, and **every state can reach a
  terminal state** — no dead ends.
- **Every waiting state has a timeout** with an owner, its value referenced
  from the source of truth.
- **Duplicates**: what happens if the same event arrives twice?
- **Order**: what if events arrive out of order, or late?
- **Partial completion**: what if an operation stops halfway?
- **Re-entry**: can someone come back after leaving, and to which state?
- **Cancellation**: can every non-terminal state be cancelled, and by whom?

For conversations, add: an unexpected question, incomplete information, a
change of mind, a different topic, and silence.

## 6. Decision tables

Use one wherever two or more conditions combine. State the **hit policy**
(what happens if several rows match: first match, unique, or collect) and
check for gaps (a combination no row covers) and overlaps.

| # | Condition A | Condition B | Outcome | Rule source |
|---|---|---|---|---|
Hit policy: first match · Gaps checked: yes

For each material decision, also name: its owner, trigger, information they
receive, possible outcomes, timeout and escalation, and the next step for each
outcome — including the outcome nobody expects.

## 7. Rule entries

When the project keeps its own rules file, reference it. When a rule is used
by the design, list it:

| Rule ID | What it says (paraphrase, not the value) | Unit and base | Source | Owner | Used by (steps, code, messages, tests) |
|---|---|---|---|---|---|

"Unit and base" catches the commonest silent error: a percentage with two
different bases in two places. A value appearing in code, a prompt or a
message template, rather than being read from the source, is a finding.

## 8. Handoff contracts

```markdown
### Handoff: <from> → <to>   (ID H3)
Trigger: …
Passed: <fields, and their source>
State before → after: …
Receiver does next: …
Validation: …
On failure / no response: … (timeout: rule R12)
On duplicate: …
Example: <one concrete request and response, including an error case>
Status: SPECIFIED
```

For calls to external services, keep a recorded example of each request and
response (including errors) next to the contract.

## 9. Traceability

Keep one line per rule and per material requirement:

`ID → origin (who decided, when) → process step → code location → test`

Put the ID in test names so a search finds everything. The most common loss
is the link back to the origin, so record it when the rule is made. Reverse
check: every significant page, table, service or procedure names the process
step it serves; anything that cannot is either a gap or waste.

## 10. Diagrams

- Text diagrams kept with the documents (Mermaid in Markdown) so they are
  versioned and diffed. Use `flowchart` for journeys, `stateDiagram-v2` for
  lifecycles, `sequenceDiagram` for handoffs, C4-style context views for
  software.
- Draw from the tables, not the other way round; when a table changes, the
  diagram changes in the same edit.
- One legend per project: the same shapes and colours for actors, systems,
  decisions, waits and statuses. Mark the current step, open questions and
  affected parts during discussion.
- Expand progressively: whole system → part → process → actions.
- Interactive diagram tools only when a static diagram genuinely cannot do
  the job.
