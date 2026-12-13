# Working through a system with the owner

How Guided mode runs, how decisions are presented, how the project's memory is
kept between sessions, and what a session looks like.

## Contents

1. The step loop
2. What deserves a discussion
3. Decision cards
4. The status file (project memory)
5. When the owner changes an earlier decision
6. Delegated and Explore modes
7. A sample session

---

## 1. The step loop

For each meaningful step of the system, in order:

1. **Where we are.** Show the part of the system map that holds this step,
   with the current step highlighted and finished steps marked.
2. **What this step must achieve**, in one or two sentences.
3. **How it is usually done** in comparable systems — research it if it
   matters and you are not sure, and label what you found.
4. **Fit to this context**: team size, budget, skills, location, legal
   setting, the customers. Best practice is a reference point, not a rule.
5. **Options** — only where there is a genuine choice. For each: what it
   costs, what can go wrong, what it changes elsewhere.
6. **Recommendation**, with the reason.
7. **The owner decides**: agree, change, reject, or explore further.
8. **Record it**: update the map, the affected states, seams and rules, and
   the status file.
9. **Next step**, proposed by you.

Lead. The owner should not have to keep asking "what now?".

## 2. What deserves a discussion

Every step stays visible and open to question. Only some need the owner's
time:

| Discuss with the owner | Group and summarise | Decide yourself, and say so |
|---|---|---|
| Money, acceptance, legal, anything irreversible | Routine steps that follow obviously from earlier decisions | Formatting, naming, file layout |
| Anything customers see or hear | Standard patterns with no real alternative | Which notation to use |
| Trade-offs between cost, speed and risk | Technical detail the owner has delegated | Ordering of documents |
| Anything that changes another part of the system | | |

Batch small decisions into one message. The owner's attention is usually the
scarcest resource in the system; spend it where only they can decide.

## 3. Decision cards

```markdown
### Decision: <question in plain words>

Where: <step on the map>   Affects: <other parts, actors, rules>

| Option | What it means for the customer / the business | Cost | Risk |
|---|---|---|---|
| A | … | … | … |
| B | … | … | … |

Recommendation: **A**, because … (common practice: …; for us: …)
If we choose B instead, we also have to change: …
```

One recommendation, not a survey. If the choice is irreversible or touches a
protected gate, say so in the first line.

## 4. The status file (project memory)

Keep one short file next to the project's process documents (for example
`docs/processes/STATUS.md`), version-controlled. Read it at the start of every
session; update it at the end of every step.

```markdown
# Process status — <project>

As of: <date> · Blueprint version: <n> · Verified against: <live version>

## Where we are
Mode: Guided · Active slice: <name> · Current step: <id + name>
Next step: <id + name>

## Decided
| ID | Decision | By | Date | Alternatives rejected |
|---|---|---|---|---|

## Open questions (owner)
| ID | Question | Blocks | Recommendation |
|---|---|---|---|

## Known gaps
| ID | Gap | Severity | Proposed fix | Status |
|---|---|---|---|---|

## Parts and status
Link to the system map; do not duplicate it here.
```

Keep it short. Detail lives in the blueprint; this file only says where we are
and what is settled. Retrieve the parts you need; don't load the whole history.

## 5. When the owner changes an earlier decision

Treat it as a change, not a correction to one line:

1. Find the decision in the status file and the steps it fed.
2. Search for its ID and any values it introduced.
3. List everything affected — states, seams, rules, pages, messages, tests,
   other subsystems.
4. Tell the owner what else changes, and anything that now needs a decision.
5. When agreed, update all of them, mark the old decision superseded (keep it,
   don't delete it), and re-check every protected gate.

When the owner introduces a new idea, place it on the map first: which part it
belongs to, what it changes, what new requirements it creates.

## 6. Delegated and Explore modes

**Delegated** needs explicit permission for a named section. Work it through
alone, then return: what you designed (with statuses), your assumptions, the
decisions you need, and anything you found elsewhere that is affected.
Delegation never covers protected gates, money, legal matters or anything
irreversible.

**Explore** is for ideas that are not yet defined. Work at levels 0–2 only
(goal, whole system, main parts). Compare two or three shapes the system could
take, with what each would need. End when scope is settled enough to start
Guided mode, or when the owner decides not to proceed.

## 7. A sample session

A small dental practice wants online booking. The system map has: Booking,
Reminders, Reception desk, Payments (NOT DESIGNED).

> **Engineer:** We're at step B3 of Booking — *patient picks a time*
> (highlighted on the map; B1–B2 are agreed). This step has to offer only
> times a dentist can actually see them. Most practices show the next 7 days
> of open slots. For you, with two dentists and Saturday mornings, I'd show
> 14 days, because your patients book ahead for Saturdays. The slot length
> comes from your appointment-types list — I'll reference it, not copy it.
> Next is B4, *confirmation message*. OK to go on?
>
> **Owner:** Fine. Actually, go back to B1 — I want new patients to phone us
> instead of booking online.
>
> **Engineer:** That changes more than B1. Affected: B1 (a new branch: new vs.
> returning), Reception desk R2 (a new task: call-backs for new patients),
> Reminders (new patients won't be in the system until reception adds them),
> and the confirmation wording. One decision for you: should new patients see
> a "request a call-back" form, or just the phone number? I recommend the
> form — your front desk is busiest when patients would phone, and the form
> lets them call back at quiet times. If you prefer the number, R2 isn't
> needed.
>
> **Owner:** The form.
>
> **Engineer:** Done. Updated: B1 (branch), new state *call-back requested*
> with a 1-working-day timeout owned by reception, R2 added to the map as
> SPECIFIED, the confirmation wording, and the status file (decision D7, the
> "phone number only" option recorded as rejected). No protected gates
> affected. Back to B4, the confirmation message.
