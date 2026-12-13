# Methods: which one, when, and when it is overkill

Pick by the shape of the question, use the lightest form that answers it, and
say when a method is too heavy for the team. You know these methods; this
file is about choosing and checking, not explaining them.

## Contents

1. Selector
2. Method cards
3. Where methods disagree
4. Evidence notes and sources

---

## 1. Selector

| The question | Use | Overkill for 1–5 people |
|---|---|---|
| What actually happens today? | Watch real work, replay real cases from logs, read back to the owner | Process-mining software |
| Life of one record, order or conversation | State table (+ `stateDiagram`) | Full statechart tooling |
| Several conditions decide an outcome | Decision table with hit policy | Decision-rules engines |
| Customer-facing and back-office work meet | Service blueprint | — |
| Waits, timeouts, several parties | A small BPMN-style flow: event-based gateway, timer | Full BPMN models |
| Software structure | C4 context + container views | Lower C4 levels, UML/SysML |
| Complex domain, rules hiding in heads | Small Event Storming session | Big-picture sessions for 10–30 people |
| What to build first | Story map → walking skeleton → vertical slices; split with SPIDR | Six-week cycles and betting tables |
| How much is this worth? | Appetite (fix time, flex scope) | — |
| Is the business idea viable? | Riskiest assumption first, tested with a threshold set beforehand | Large survey methods |
| What could go wrong / be abused? | Misuse case per step, pre-mortem, four-question threat model + STRIDE, severity-first FMEA | STPA on everything (use it on the approval loop only) |
| It is slow or costly | Lead time, the constraint (Theory of Constraints), waste | Full value-stream programmes, Six Sigma statistics |
| Is the queue going to build up? | Little's Law: items waiting = arrival rate × time waiting | — |
| Is it working after launch? | A few numbers per state, a change log with predictions, review rhythm | Formal service-level error budgets, DORA dashboards |
| Planning further out | Rolling-wave: detail only the next slice | Detailed long-range specs |

## 2. Method cards

**Observe and replay (as-is).** Watch one real case end to end; pick 10–20
real cases from logs covering every branch and check each against the
claimed process; read the summary back to the person who does the work.
*Verify:* each claim stamped with date, version and method. *Mistake:*
describing the system from documents or memory.

**State table.** See `modelling.md` §5. *Verify:* no empty cells; every state
reachable and able to reach an end. *Mistake:* drawing screens instead of the
record's states.

**Decision table.** See `modelling.md` §6. *Verify:* hit policy stated, gaps
and overlaps checked. *Mistake:* rules written as prose with "unless" chains.

**Service blueprint.** Customer actions / what they see / staff and systems
out of sight / support, with physical evidence. *Verify:* every customer wait
has a backstage owner. *Mistake:* a front-stage-only map.

**Event-based waits.** Whichever happens first wins: "customer replies" vs
"timer expires". *Verify:* every wait has its timer. *Mistake:* a wait that
can last forever.

**C4 views.** Context (the system, its users, external systems) and
containers (apps, databases, services) are enough for most teams. *Mistake:*
diagrams that drift from the code — keep them as text in the repository.

**Story map → walking skeleton → slices.** Activities across the top, tasks
below; the first slice works end to end, however thin. Split big items by
Spike, Paths, Interfaces, Data or Rules (SPIDR). *Verify:* the first slice
reaches a real outcome. *Mistake:* polishing stage one with nothing after it.

**Riskiest assumption first.** List assumptions; rank by "if wrong, does it
all fail?"; for the top one write the test, the pass threshold and the
decision you'll take on each result — before running it. *Mistake:* filling
in a canvas and calling it validation.

**Misuse case.** Beside each step: how could someone abuse it, and what stops
them? *Verify:* each misuse has a control or an accepted risk.

**Pre-mortem.** "It is a year from now and this failed — why?" It surfaces
more possible causes than asking what might go wrong. *Mistake:* treating the
list as ranked; it needs severity after.

**Threat model (four questions).** What are we working on? What can go
wrong? What will we do about it? Did we do a good enough job? Use STRIDE
(spoofing, tampering, repudiation, information disclosure, denial of service,
elevation of privilege) as prompts for the second question.

**FMEA, severity first.** For each step: failure, effect, severity,
likelihood, detection. Anything severe is handled first whatever its
likelihood (the newer Action Priority approach), rather than by multiplying
scores.

**Constraint first (Theory of Constraints).** Identify the constraint;
exploit it (get the most from it as it is); subordinate everything else to
it; elevate it (invest); repeat. In a small business the constraint is often
the owner's time — feed it complete cases, never remove their decisions.

**Change labels.** Every proposed change is Eliminated, Combined, Relocated,
Reordered, Parallelised or Simplified, with before/after counts of steps,
handoffs and waiting per actor. Reordering is not reduction.

**Change log with predictions (PDCA).** Before a change, write what you
expect to happen and how you'll know; after, compare. *Mistake:* changing
things and reading the result as success whatever it was.

**Architecture checks as tests.** Automate checks of structural rules (for
example: no business value written as a literal in code; every state has an
exit). Only claim such checks exist once they have been built and run.

## 3. Where methods disagree

- **Lean vs approval gates:** lean reads approval as waiting. Shrink the
  wait, never the step.
- **Gate everything vs gate narrowly:** keep human gates narrow (money,
  acceptance, legal) and absolute; use rules for routine checks.
- **Checklists vs principles:** a few must-do items at pause points;
  principles everywhere else.
- **Self-check vs outside check:** self-checks for format and coverage;
  tests, the live system or a fresh reviewer for correctness.
- **One headline number vs several:** one headline beside a quality
  counterweight, so the number can't be gamed.
- **Process-efficiency ratio vs lead time:** prefer lead time and load at the
  constraint.
- **Framework stacking:** one marketing vocabulary per business (SOSTAC, RACE
  or AARRR), not all three.
- **Readiness gates:** a 100% gate becomes bureaucracy; use guidelines that
  flag, with only the protected-gate and rules-referenced items blocking. If
  work waits on the gate more than on real unknowns, trim it.

## 4. Evidence notes and sources

Stronger evidence: Little's Law (proven theorem, Little 1961); testing stated
hypotheses improved startup outcomes in randomised trials (Camuffo et al.,
2020, 116 firms; 2024, 759 firms) — the canvas alone did not; checklists cut
surgical deaths in a before/after study (Haynes et al., 2009) but a mandated
rollout across 101 hospitals showed no significant effect (Urbach et al.,
2014) — a checklist ticked without evidence achieves little. Traceability
failures most often come from losing the link back to a requirement's origin
(Gotel & Finkelstein, 1994).

Widely practised, little outcome evidence: service blueprints (Shostack, HBR
1984), C4 (Simon Brown), Event Storming (Brandolini), story mapping (Patton,
2014), walking skeleton (Cockburn), SPIDR (Cohn), Shape Up (Singer, 2019),
Theory of Constraints (Goldratt, 1984), value stream mapping (Rother & Shook,
1998), SOSTAC (PR Smith), RACE (Chaffey), AARRR (McClure), FMEA (AIAG-VDA,
2019), threat-modelling manifesto, misuse cases (Sindre & Opdahl, 2005), STPA
(Leveson, 2011). The pre-mortem's often-quoted "30% more reasons" comes from
a 1989 study that counted reasons, not their quality (Mitchell, Russo &
Pennington; popularised by Klein, HBR 2007).

Readiness: Cohn (2023) advises against a strict Definition of Ready, except
where work depends on an outside team or vendor; the Scrum Guide (2020) has a
Definition of Done but no Definition of Ready.

Not verified in this skill's research — check before citing: rolling-wave
planning, architecture fitness functions, ISO/IEC/IEEE 15288 and 29148, NASA
systems-engineering guidance, SysML, CMMN. These are mostly built for large
organisations; reach for them only when the project's scale or a contract
requires it.
