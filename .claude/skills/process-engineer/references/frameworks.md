# Frameworks toolkit

The established methods this skill draws on, what each is for, and when to
reach for it. Use the one that fits the problem; do not run all of them.

## Contents

1. Choosing a framework
2. Framing and discovery — Double Diamond, Jobs to be Done, Lean Canvas
3. Mapping — service blueprint, BPMN, statecharts, Event Storming, story mapping
4. Stress-testing — pre-mortem, FMEA
5. Efficiency — value stream mapping, DOWNTIME, Theory of Constraints
6. Delivery and measurement — Shape Up, decision records, DORA, funnel metrics
7. Sources

---

## 1. Choosing a framework

| Problem | Reach for |
|---|---|
| "We don't know what the real problem is" | Double Diamond (discover/define), Jobs to be Done |
| Customer + staff + system all involved | Service blueprint |
| Many branches, timeouts, handoffs | BPMN-style gateways and timers, or a state table |
| Software behaviour with states | Statecharts / state tables |
| Complex domain, many business rules | Event Storming |
| Planning what to build first | User story mapping, walking skeleton |
| Is the business idea viable at all? | Lean Canvas, riskiest assumption first |
| Risk before launch | Pre-mortem, FMEA |
| It's slow / costly | Value stream mapping, Theory of Constraints |
| Deciding how much time to spend | Shape Up appetite |
| Measuring software delivery | DORA four keys |
| Measuring a funnel or campaign | A funnel per state; AARRR or RACE stages |

---

## 2. Framing and discovery

**Double Diamond** (Design Council, 2005). Four phases: Discover, Define,
Develop, Deliver. The first diamond is the problem space, the second the
solution space; each opens wide (diverge) then narrows (converge). Use it to
stop a team jumping to a solution before the problem is defined. Discover
means understanding the issue rather than assuming it, by spending time with
the people affected.

**Jobs to be Done.** Ask what the customer is trying to get done — "turn an
item I own into cash today without losing it" — rather than what feature they
asked for. The job defines the goal in Stage 0 and the measure of success.

**Lean Canvas and the riskiest assumption** (Ash Maurya). A one-page business
model that lists assumptions. Rank them by "if this is wrong, does the whole
thing fail?" and test the riskiest one first, as cheaply as possible. At idea
stage the riskiest pair is usually problem and customer segment.

---

## 3. Mapping

**Service blueprint** (G. Lynn Shostack, Harvard Business Review, 1984;
developed further by Nielsen Norman Group and others). Rows, top to bottom:

- Customer actions
- *line of interaction*
- Frontstage — what the customer sees, human or screen
- *line of visibility*
- Backstage — staff and system work out of view
- *line of internal interaction*
- Support processes — systems, suppliers, policies

Plus physical evidence (receipts, pages, messages). Use it whenever a customer
and an organisation both act — which is almost every business process. It
shows where the customer waits on something invisible to them.

**BPMN 2.0** (OMG standard) vocabulary, useful even without the tooling:

- *Pools* separate organisations; *lanes* separate roles inside one. Pools
  talk only by message.
- *Exclusive gateway*: exactly one path is taken (if/else).
- *Event-based gateway*: whichever event happens first wins — the right model
  for "the customer replies, or 5 days pass".
- *Timer events*: points in time, durations, timeouts. Every wait needs one.

**Statecharts / state tables** (David Harel, 1987). For anything a system
does: a finite set of states, the events that move between them, and what
happens on entry and exit. The discipline that matters most: every state lists
its exits, including the timeout. Easier to read as a table than a diagram for
non-engineers; draw the diagram too.

**Event Storming** (Alberto Brandolini, c. 2013). A workshop for complex
domains. Write *domain events* in past tense ("Offer approved"), then the
*commands* that cause them ("Approve offer"), the *actors* who issue commands,
and *policies* — reactive rules starting with "whenever…" ("Whenever an offer
is approved, send the customer the figure"). Policies are where business rules
hide; extract each one to the source of truth.

**User story mapping** (Jeff Patton, 2005–2014). A row of user activities
across the top (the *backbone*), with tasks hanging below. A horizontal slice
through every activity is a release. The first slice should be a *walking
skeleton* (term credited to Alistair Cockburn): the smallest version that
works end to end.

---

## 4. Stress-testing

**Pre-mortem** (Gary Klein, HBR, September 2007). Tell the team the project
has failed, and ask why. Imagining a failure as already happened ("prospective
hindsight") generates noticeably more reasons than asking what might go wrong
— Klein cites research putting the gain at around 30%. It also breaks
groupthink, because finding faults becomes the task.

**FMEA** (failure mode and effects analysis). For each step: the failure mode,
its effect, severity, occurrence, detection — each typically rated 1–10. The
traditional Risk Priority Number multiplies them, but a product can hide a
catastrophic failure behind low likelihood. Newer guidance (AIAG-VDA) uses an
Action Priority table instead, where very high severity is high priority
regardless of the other two. Follow that: treat severe failures first.

---

## 5. Efficiency

**Value stream mapping** (lean; Rother and Shook, *Learning to See*). Map every
step from request to delivery with its time. Measure:

- **Lead time** — total elapsed time from start to outcome.
- **Process (touch) time** — time actually working on it.
- **Activity ratio / process cycle efficiency** = process time ÷ lead time.
  Low numbers mean the work mostly waits.

**DOWNTIME** — the eight wastes: Defects, Overproduction, Waiting, Non-utilised
talent, Transportation, Inventory, Motion, Excess processing. In digital work:
re-asking for information already given (defects/excess processing), building
features nobody uses (overproduction), customers waiting on an approval
(waiting), copying data between systems (transport/motion).

**Theory of Constraints** (Eliyahu Goldratt, *The Goal*, 1984). The five
focusing steps: **Identify** the constraint, **Exploit** it (get the most from
it as it is), **Subordinate** everything else to it, **Elevate** it (invest to
expand it), **Repeat** — and don't let inertia become the next constraint. In
a small business the constraint is very often the owner's own time.

---

## 6. Delivery and measurement

**Shape Up** (Ryan Singer, Basecamp, 2019, free at basecamp.com/shapeup).
*Appetite*: decide how much time something is worth before designing it, then
fix the time and let scope flex — cut scope, not corners or the deadline.
*Shaping*: define the problem and rough solution, including rabbit holes,
before committing a team. Good for keeping a plan honest.

**Architecture decision records** (Michael Nygard, 2011 — date from memory,
not re-verified). One short file per significant decision: context, decision,
consequences. Use for anything hard to reverse.

**DORA four keys** (DevOps Research and Assessment; *Accelerate*, 2018):
deployment frequency, lead time for changes, change failure rate, time to
restore service. Read them together, and use them to learn, not as targets.

**Funnel metrics.** For any customer process: how many reach each state, and
where they stop. Marketing frameworks name the stages — AARRR (Dave McClure:
Acquisition, Activation, Retention, Referral, Revenue) or RACE (Dave Chaffey:
Reach, Act, Convert, Engage) — but the principle is the same: one count per
state, one north-star conversion.

---

## 7. Sources

Checked during the building of this skill:

- Service blueprint: [Wikipedia](https://en.wikipedia.org/wiki/Service_blueprint) · [Nielsen Norman Group — definition](https://www.nngroup.com/articles/service-blueprints-definition/) · [NN/g — 5 steps](https://www.nngroup.com/articles/5-steps-service-blueprinting/)
- Value stream mapping: [ASQ](https://asq.org/quality-resources/lean/value-stream-mapping) · [Microsoft Learn — process efficiency](https://learn.microsoft.com/training/modules/assess-your-development-process/4-assess-process-efficiency) · [Adobe — DOWNTIME](https://business.adobe.com/au/blog/basics/value-stream-mapping)
- Event Storming: [Wikipedia](https://en.wikipedia.org/wiki/Event_storming) · [DDD Crew glossary](https://github.com/ddd-crew/eventstorming-glossary-cheat-sheet)
- FMEA: [IBM](https://www.ibm.com/think/topics/fmea) · [HBK — examining RPNs](https://www.hbkworld.com/es/knowledge/resource-center/examining-risk-priority-numbers-in-fmea)
- Pre-mortem: [Wikipedia](https://en.wikipedia.org/wiki/Premortem) · [Klein, "Performing a Project Premortem" (PDF copy)](https://comprobo24.github.io/assignments/performing_a_project_premortem.pdf)
- Shape Up: [basecamp.com/shapeup](https://basecamp.com/shapeup/1.4-chapter-05)
- Theory of Constraints: [Wikipedia](https://en.wikipedia.org/wiki/Theory_of_constraints) · [Smartsheet](https://www.smartsheet.com/all-about-theory-of-constraints)
- BPMN: [OMG BPMN Section 3](https://www.omg.org/bpmn/Documents/BPMN_Section_3.pdf)
- Marketing: [Smart Insights — SOSTAC and RACE](https://www.smartinsights.com/digital-marketing-strategy/sostac-plan-example/) · [Dave Chaffey — integrating SOSTAC and RACE](https://www.davechaffey.com/digital-marketing-strategy/how-do-i-integrate-sostac-and-race-frameworks/)
- Lean Canvas: [LEANSTACK — riskiest assumptions](https://app.leanstack.com/articles/the-lean-canvas-diagnostic---part-3-of-7-identify-riskiest-assumptions)
- DORA: [dora.dev — four keys](https://dora.dev/guides/dora-metrics-four-keys)
- Double Diamond: [Design Council — history](https://www.designcouncil.org.uk/our-resources/the-double-diamond/history-of-the-double-diamond/)
- Story mapping: [InfoQ — backlog lacks backbone](https://www.infoq.com/news/2009/02/backlog-lacks-backbone)

Not re-verified in that session: Harel's statecharts (1987), Nygard's decision
records (2011), Jobs to be Done. These are well established, but check the
primary source before quoting exact wording.
