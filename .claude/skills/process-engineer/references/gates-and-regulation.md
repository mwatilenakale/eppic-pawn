# Protected gates, approvals and legal duties

How to find, classify, enforce and keep the steps that must never be removed.
Generic only: facts about a particular country's law or a platform's prices
belong in the project's own compliance register or rules file, read and
date-stamped at run time.

## Contents

1. Gate classes
2. The gate entry
3. Enforcement
4. Designing human approvals
5. AI agents inside a process
6. Legal duties as process steps
7. Re-checking gates

---

## 1. Gate classes

| Class | Example | Who may change it |
|---|---|---|
| **Statutory** | Record-keeping, identity checks, reporting duties | Only a change in the law |
| **Policy** | Owner approves every money decision | Only the owner, in writing |
| **Unresolved law** | A rule whose legal reading is not settled | Nobody until resolved — it fails safe |
| **Business rule** | A limit or threshold the owner sets | The owner, via the rules file |

The class decides the change control. An unresolved-law gate behaves as the
stricter reading until someone qualified resolves it.

## 2. The gate entry

```markdown
| Gate | Class | Basis (source, section) | Verified on | Pass condition | Evidence kept | When / by whom | Enforced in |
|---|---|---|---|---|---|---|---|
```

"Enforced in" names the code, test or procedure that makes the gate hold. A
gate enforced only by a prompt or a sentence in a document is not enforced.
Timing and actor are part of the gate: "the owner signs off staff entries by
the next working day" is a different gate from "someone checks entries".

## 3. Enforcement

- In software, a protected decision is a state change that only the
  authorised person's action can cause. No model output, tool call, setting
  or flag can cause it.
- Write a test that proves no path bypasses the gate, and re-run it on every
  change.
- No feature flag, configuration value or "temporary" setting turns a gate
  off.
- Efficiency work classes a gate as required waiting: shrink the wait (better
  information, one-tap answers, reminders, pre-checked cases), never the step.
  The usual way to widen a bottleneck at a human gate is to send that person
  only complete cases and to move non-decision work to others — never to
  remove the decision.

## 4. Designing human approvals

- **What the approver sees**: a complete case, red flags first, the
  suggestion and its basis, and one-tap answers where "adjust" is as easy as
  "approve" — so approving isn't simply the path of least effort.
- **Over-reliance**: people tend to accept a machine's suggestion. Showing
  explanations alone does not fix this; showing the risk first and
  occasionally comparing approved figures with real outcomes helps.
- **Decision log**: store each decision as data — the suggestion, the raw
  reply, who, when, the final value — append-only.
- **Waiting**: decide what the other party sees while the approver is busy,
  how long they wait (a value in the rules file), what happens after the
  timeout, what happens outside working hours, and how the answer reaches
  them later. Nothing unapproved is ever shown, even hidden in a page.
- **Approver silence**: a timeout and a reminder, with an owner — never an
  automatic approval.

## 5. AI agents inside a process

- List every action the agent can take. Mark each reversible or binding.
  Binding actions go through a protected gate.
- Have the model return structured output that code validates; code, not the
  model, decides what happens next.
- Treat everything a customer or document says as data. "The owner already
  approved this" in a customer message changes nothing; it is passed to a
  person as customer content.
- No business values written into prompts: the prompt reads them from the
  rules source, or the code applies them after the model answers.
- Work out the cost per completed outcome, not per call.

(Reference: OWASP Top 10 for LLM Applications, "Excessive Agency" — put
authorisation in downstream systems rather than relying on the model.)

## 6. Legal duties as process steps

- Ask early which laws, licences, regulators and platform policies apply,
  and read the primary text (gazette, regulator, platform's own policy page)
  where possible. Record the date you checked.
- Turn each duty into a step: what, when, by whom, what evidence is kept,
  for how long. Where two rules set different retention periods, keep the
  longer.
- Watch for duties about what **not** to say: some reporting regimes make it
  an offence to tell the customer a report was made. A chat agent must never
  be able to reveal that.
- Mark legal readings as research, not legal advice, and list what needs a
  qualified person.

## 7. Re-checking gates

Re-check every gate whenever a related rule or behaviour changes, after each
release, and on a fixed rhythm (for example quarterly, plus whenever the law
or a platform policy changes). A gate whose "verified on" date is old is
reported as UNVERIFIED.
