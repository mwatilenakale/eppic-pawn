# Failure patterns and the quality gate

Each pattern below happened on a real project and cost real time. Check for
every one before handing a process, an assessment or a plan to anyone.

## Contents

1. Patterns in how processes are designed
2. Patterns in how they are built
3. Patterns in how the work is done
4. Review questions beyond the checklist

---

## 1. Design

**Pieces without a whole.** Stages were built one by one — intake, valuation,
approval — and nobody drew the journey from first message to money handed
over. Result: an approved customer with no next step, staff with no page to
act on, a "collection" page that only informed. *Fix:* the journey map comes
first, and every build task names the state it serves.

**States with no exit.** A conversation waits for a reply that never comes,
and stays open forever. *Fix:* every state has a silence/timeout exit with a
number and an owner.

**Reordering mistaken for reducing.** Questions were moved from before the
price to after it, and reported as "faster". The customer still answers all
of them. *Fix:* count steps before and after; report both numbers.

**Optimising away a human gate.** An efficiency pass sees a human approval as
waiting time and proposes to automate it. *Fix:* protected gates are listed in
Stage 0; they are made faster, never removed, never put behind a flag.

**Labels only insiders understand.** A step called "Quote" — of what? Internal
checklist terms sent straight to customers. *Fix:* read every label as a
first-time customer would.

**Two routes to one outcome.** Two pages both produced valuations, with
different behaviour. *Fix:* one route per outcome; retire or redirect the
other.

**No page for an actor.** The process had customer, staff and owner, but
pages only for the customer and the owner. *Fix:* one row per actor in the
service blueprint; each must have a place to act.

**Haggling, exceptions and the unexpected left to chance.** Only the happy
path was designed. *Fix:* Stage 3 branches for every state, and the money
branches route to the person who decides money.

## 2. Build

**Rules typed into code.** A rate, window or threshold restated in the source
instead of read from the single source of truth. It goes stale silently.
*Fix:* reference the source; list missing rules as owner decisions.

**Meaning inferred from wording.** Code decided which phase a question
belonged to by matching phrases in its text. Any rewording silently moves the
question. *Fix:* structure lives in data fields, not in prose.

**Agreed outcomes stored only as chat text.** A counter-offer agreed in a
message, never recorded as a figure. *Fix:* every decision that changes money
or status is stored as data, with who made it and when.

**Configuration tied to one place.** Requests rejected because the app only
trusted one domain; storage on a disk that vanished at each deploy. *Fix:*
list environments and storage as Stage 0 constraints, and check them.

**Edits that break a parser.** A note added to a rules file in the wrong place
was read as part of a rule and broke item recognition. *Fix:* when the source
of truth is parsed, check how it is parsed before editing it, and run the
tests.

## 3. How the work is done

**Researching the wrong version.** An assessment was written against an old
branch while production ran another. Claims were wrong and had to be
withdrawn. *Fix:* establish which branch or release is live, date-stamp what
you checked, and check the running system.

**Guessing at cost.** "Reading photos with AI is expensive" — the arithmetic
said under a tenth of a US cent each. *Fix:* do the arithmetic before warning
anyone.

**Overclaiming.** Documents said something was built or tested that was not.
*Fix:* every claim is true of the system right now, or labelled as planned.

**Parallel workers in one folder.** Two agents in one working directory
overwrote each other. *Fix:* separate worktrees or clones.

**Building before sign-off.** Work started on a design the owner had not
agreed, then had to be redone. *Fix:* if the owner wants plan-first, nothing
is built until they approve.

**Pushing around the approver.** Changes went straight to the main branch
when a reviewer was supposed to approve them. *Fix:* follow the project's
review path every time; work on a branch and let the approver merge.

**A gate held only by words.** The rule "the owner approves every figure" was
written in a prompt and a document, but nothing in the code stopped another
path from showing a figure. *Fix:* every protected gate names where it is
enforced, with a test proving no bypass (`gates-and-regulation.md`).

**One number, two meanings.** A "75%" limit was measured against current
market value in one paragraph and against the original valuation in the next.
*Fix:* every rule entry states its unit and base; a decision table exposes the
conflict.

**Waiting forever on a person.** The system waited for an approver's reply
with no timeout and no reminder, so customers heard nothing. *Fix:* approver
silence has a timeout, a reminder and an owner — never an automatic approval.

---

## 4. Review questions beyond the checklist

The nine-item checklist in `SKILL.md` is the must-run gate. For Standard and
Full depth, also ask:

- Does every actor have somewhere to act, and every state an owner?
- Is there exactly one route to each outcome?
- Can every state be reached, and can every state reach an ending?
- What happens to duplicates, late or out-of-order events, and half-finished
  operations?
- Is every decision outcome handled, including the unexpected one?
- Does every significant component trace back to a process step?
- Is every approved requirement tied to a test or check?
- Are agreed outcomes stored as data, not only as messages?
- Did a change ripple anywhere you haven't updated?
- Would the plan still make sense if the owner read only the summary?
