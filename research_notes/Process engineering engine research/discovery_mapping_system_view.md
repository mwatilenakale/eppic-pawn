# Process discovery, mapping notations and whole-system views: methods for an AI "process engineering" skill

Researched 12 December 2026. Scope: three areas. (1) Finding out how a process works today and checking claims against the running system. (2) Mapping notations. (3) Keeping a one-page view of the whole system that stays current.

Sizing lens: the business is very small (owner plus one staff member), and an outside coding agency or AI agent writes the code. A method gets an "overkill" flag when its cost would exceed its value at that size.

Evidence-strength labels used throughout:
- **Research-backed:** peer-reviewed or formally specified, with a body of study behind it.
- **Widely practised:** established practitioner method with broad adoption, but little controlled evidence.
- **Opinion:** a single author's or vendor's recommendation.

Unverified claims are marked **[unverified]**. The sources consulted were limited to about 25 searches and fetches. Several primary documents (the OMG PDFs, Harel's full paper, Brandolini's book) were not read in full; see Gaps.

---

## Q1. For each method: what it is, when to use it and not, steps, output template, how to verify, common mistakes, primary source, evidence strength

### Takeaway
Every method in scope has a recognised primary source, a clear "use when" and a lightweight form. The methods that matter most for an agent are these:
- Contextual inquiry and observation, for how work is actually done.
- Event-log replay (process-mining thinking without the tooling), to check models against records.
- Service blueprints, for customer-facing flows with a front and back stage.
- Statecharts or state tables, for the lifecycle of one thing such as an application or a loan.
- DMN-style decision tables, for rules.
- C4 system context and container diagrams, for the software.
- A small capability map or context map, as the whole-system page.

Full BPMN, full process-mining suites, multi-day Event Storming and enterprise capability models are overkill for a two-person business. Their ideas are still worth borrowing.

### Cited Findings

#### A. Discovery: understanding the process as it is today

**A1. Contextual inquiry (observing and interviewing people while they work)**
- **What it is:** an ethnographic field study built on "in-depth observation and interviews of a small sample of users" in their natural setting, asking how and why they act. — [NN/g, Flaherty, 6 Dec 2020](https://www.nngroup.com/articles/contextual-inquiry/)
- **Master–apprentice model:** "Just as a master craftsman teaches an apprentice a skill through doing," the researcher learns the task by watching and asking. — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/)
- **Four principles:**
  - Context: observe where the work happens, not in a meeting room.
  - Partnership: control of the conversation is shared.
  - Interpretation: build a shared understanding and check it with the user.
  - Focus: the project's purpose guides what to observe.
  - — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/)
- **Session structure:**
  1. Primer: rapport, expectations, consent.
  2. Transition: explicitly move from interview to observation.
  3. Contextual interview: alternate watching with open questions.
  4. Wrap-up: summarise your interpretation so the user can correct it.
  - — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/)
- **When to use:** "especially well-suited for understanding users' interactions with complex systems," usually in early discovery. — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/)
- **When not to use:**
  - Targeted design tasks on simple interfaces.
  - Participants who cannot be interrupted, where direct observation is the alternative.
  - — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/)
- **Common mistakes:**
  - The session slides back into plain interviewing.
  - It becomes a complaint session.
  - Researcher or participant bias distorts findings.
  - — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/)
- **Primary source:** Hugh Beyer and Karen Holtzblatt. NN/g cites *Contextual Design: Designing Customer-Centered Systems* as 1990 — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/).
  - **Date conflict:** the commonly cited publication date of the book is 1998 (Morgan Kaufmann) [unverified in this session]. The NN/g "1990" may refer to earlier papers. The report writer should state "Beyer & Holtzblatt, *Contextual Design* (book, commonly dated 1998)" and flag the conflict.
- **Evidence strength:** widely practised, and rooted in ethnographic research. No controlled-trial evidence was found.

**A2. Gemba / "go and see"**
- **What it is:** a lean practice of going to the place where the work is done.
- **Source status:** no primary source was fetched this session. Attribution to Toyota and Taiichi Ohno is the conventional account [unverified]. The Lean Enterprise Institute lexicon is the likely authoritative glossary (lean.org/lexicon) but was not fetched.
- **Related, sourced:** value stream mapping, the closest gemba-based method fetched, requires that the current-state map be "created by observing the process and tracking the information and material flow." — [Lean Enterprise Institute lexicon (via search summary)](https://www.lean.org/lexicon-terms/value-stream-mapping/)
- **Evidence strength:** widely practised.

**A3. Process mining, and the lightweight "replay the log" idea**
- **Source:** the *Process Mining Manifesto* by the IEEE Task Force on Process Mining, led by Wil van der Aalst. Presented at BPM 2011 and published 2012 in Springer LNBIP vol. 99, pp. 169–194. — [Springer](https://link.springer.com/chapter/10.1007/978-3-642-28108-2_19); [manifesto PDF](https://www.win.tue.nl/ieeetfpm/shared/process_mining_manifesto-small.pdf)
- **Starting point is an event log:** each event refers to a case (process instance) and an activity. Events are ordered, and timestamps or resources may be recorded. — [search summary of the manifesto](https://www.win.tue.nl/ieeetfpm/shared/process_mining_manifesto-small.pdf)
- **Six guiding principles** (wording from secondary summaries, not checked against the chapter):
  - GP1: event data are first-class citizens and must be trustworthy.
  - GP2: log extraction is driven by questions.
  - GP3: basic control-flow constructs are supported.
  - GP4: events are related to model elements, so the log can be "replayed" on the model to reveal discrepancies.
  - GP5: models are purposeful abstractions, and one log can support several views.
  - GP6: process mining is continuous, not a one-off.
  - — [manifesto flyer](https://www.win.tue.nl/ieeetfpm/shared/process_mining_manifesto_flyera4.pdf); [arXiv 1805.08169 summary](https://arxiv.org/pdf/1805.08169)
- **When to use:** whenever a system records case-level events, such as message logs, database status changes or audit tables. Conformance checking (replaying real cases against the claimed model) is the direct way to test an "as-is" claim.
- **When not to use:** buying a process-mining suite for a business with tens of cases a week is overkill. Hand-replaying 10–20 real cases from the logs gives most of the value. [inference]
- **Evidence strength:** research-backed. It is an established academic field with a formal manifesto.

**A4. As-is versus to-be (current state versus future state)**
- **Source:** value stream mapping. Rother and Shook's *Learning to See* (Lean Enterprise Institute) is organised as current-state map, then future-state map, then achieving the future state. — [LEI intro PDF](https://www.lean.org/wp-content/uploads/2021/01/Learning-to-See-introduction.pdf); [LEI lexicon](https://www.lean.org/lexicon-terms/value-stream-mapping/)
  - The publication year of *Learning to See* is commonly given as 1998/1999 [unverified this session].
- **Ordering rule:** "The current state map must be created before the future state map." — [LEI lexicon via search](https://lean.org/lexicon/future-state-map/)
- **Metric:** the timeline along the bottom shows lead time, the elapsed start-to-finish time for one unit, including waiting. Cycle time is the operator's work time. — [LEI lexicon](https://www.lean.org/lexicon-terms/value-stream-mapping/)
- **Evidence strength:** widely practised.

#### B. Mapping notations

**B1. BPMN 2.0 (Business Process Model and Notation)**
- **Status:** an OMG standard. The current formal version is 2.0.2, adopted January 2014, document formal/13-12-09. — [OMG BPMN page](https://www.omg.org/spec/BPMN/)
- **Boundary events:** an interrupting boundary catch event cancels the activity it is attached to. A non-interrupting one leaves it running. A boundary timer starts counting when the activity starts. — [Red Hat PAM BPMN2 guide (secondary)](https://docs.redhat.com/en/documentation/red_hat_process_automation_manager/7.6/html/designing_business_processes_in_business_central/bpmn-events-con)
- **Known ambiguity:** the OMG issue tracker records open issues on event-based gateway behaviour (BPMN21-364, -365, -405), and on converging inclusive gateway synchronisation being under-described (BPMN21-450). — [OMG issues](https://issues.omg.org/issues/spec/BPMN/2.0.2)
- **Standard semantics not re-verified this session** [unverified against the PDF]:
  - Exclusive gateway (XOR): exactly one path.
  - Parallel gateway (AND): all paths.
  - Inclusive gateway (OR): one or more paths.
  - Event-based gateway: whichever event happens first wins, for example "reply received" against "timer expired".
  - Pools represent participants and lanes represent roles within a participant.
  - Sequence flow stays inside a pool; message flow crosses between pools.
- **Fit for this domain [inference]:** the event-based gateway with a timer is exactly the pattern of "wait for Lukas's reply, or time out after the wait set in the playbook".
- **Evidence strength:** formally specified standard and widely practised. Its usability for non-specialists is debated, and no source was fetched on that.

**B2. Service blueprint**
- **Origin:** G. Lynn Shostack, "Designing Services That Deliver," *Harvard Business Review*, January–February 1984. It introduced the line of visibility, using a shoeshine example, and was intended for "what if?" analysis. — [Wikipedia: Service blueprint](https://www.wikipedia.org/wiki/Service_blueprint); [typeset copy](https://typeset.io/pdf/designing-services-that-deliver-26exjgxgbu.pdf)
  - A 1982 date seen in one source is wrong: that was Shostack's separate article "How to Design a Service," *European Journal of Marketing*. — [Emerald](https://www.emeraldinsight.com/doi/pdfplus/10.1108/EUM0000000004799)
- **Modern form (NN/g, Gibbons, 27 Aug 2017, reviewed 15 Jul 2026):** "a diagram that visualizes the relationships between different service components."
  - Lanes: customer actions, frontstage actions, backstage actions, processes, and evidence (props and places).
  - Lines: line of interaction, line of visibility, line of internal interaction.
  - — [NN/g](https://www.nngroup.com/articles/service-blueprints-definition/)
- **When to use:** omnichannel or multi-touchpoint services. Blueprints "should always align to a business goal." — [NN/g](https://www.nngroup.com/articles/service-blueprints-definition/)
- **Evidence strength:** widely practised, with academic service-marketing lineage.

**B3. Statecharts, state machines and state tables**
- **Source:** David Harel, "Statecharts: A visual formalism for complex systems," *Science of Computer Programming* 8(3):231–274, June 1987, DOI 10.1016/0167-6423(87)90035-9. — [MaRDI record](https://portal.mardi4nfdi.de/wiki/Publication:1098612); [PDF mirror, Edinburgh](https://www.inf.ed.ac.uk/teaching/courses/seoc/2006_2007/resources/statecharts.pdf)
- **What it adds:** statecharts extend conventional state-transition diagrams with hierarchy (nested states) and concurrency ("orthogonality"). UML state machines are a variant. — [search summaries of Harel and a Yale lecture](https://flint.cs.yale.edu/cs428/notes/L16.pdf)
  - Harel's own formula, "statecharts = state-diagrams + depth + orthogonality + broadcast-communication", is [unverified this session].
- **Evidence strength:** research-backed. It is a formal method and very highly cited.

**B4. Event Storming**
- **Source:** Alberto Brandolini. The official book is *Introducing EventStorming* (Leanpub, still in progress). The site calls it "a flexible workshop format for collaborative exploration of complex business domains." — [eventstorming.com](https://www.eventstorming.com/)
- **Three formats** (DDD Crew glossary, contributors K. Baas-Schwegler and C. Richardson):
  - **Big Picture:** to "assess the health of an existing line of business or explore the viability of a new startup business model." Can involve "10-30+ people on one paper roll."
  - **Process Modelling:** to "assess the health of a current process," finding bottlenecks.
  - **Software Design:** to "design clean and maintainable Event-Driven software" for one bounded context.
  - — [DDD Crew glossary](https://github.com/ddd-crew/eventstorming-glossary-cheat-sheet)
  - The eventstorming.com home page now names four "styles" instead: Improve, Envision, Explore, Design — [eventstorming.com](https://www.eventstorming.com/). Terminology has shifted; the Big Picture / Process / Design trio remains the common practitioner vocabulary.
- **Notation:**
  - Domain event (orange): "a verb at the past tense".
  - Hotspot (neon pink): questions, conflicts.
  - Opportunity (green).
  - Actor (small yellow).
  - System (wide pink).
  - Policy (lilac): "whenever X happens, we do Y".
  - Command or action (blue).
  - Query model or information (green).
  - Constraint (pale yellow), which replaces "aggregate" when working with business stakeholders.
  - — [DDD Crew glossary](https://github.com/ddd-crew/eventstorming-glossary-cheat-sheet)
- **Big Picture steps:**
  1. Chaotic exploration: everyone writes events alone.
  2. Enforce the timeline and remove duplicates.
  3. Mark pivotal events.
  4. Add people and systems.
  5. Mark problems (hotspots) and opportunities.
  - The glossary warns that swimlanes are tempting but may not be the best choice. — [DDD Crew glossary](https://github.com/ddd-crew/eventstorming-glossary-cheat-sheet)
- **Process Modelling chain** "event → policy → command → system → event; read model informs actor": the glossary implies it but does not state it as one chain [partially unverified].
- **Evidence strength:** widely practised (DDD community). Workshop effectiveness is mostly practitioner reports.

**B5. DMN decision tables**
- **Status:** an OMG standard. Versions 1.2 and 1.3 appear in the sources (namespace `omg.org/spec/DMN/20191111/MODEL/` corresponds to DMN 1.3). The current version number as of Dec 2026 was not confirmed. — [OMG DMN12 issue attachment](https://issues.omg.org/secure/attachment/13904/DMN12-97.odt); [Camunda DMN docs](https://docs.camunda.org/manual/7.22/reference/dmn/decision-table/hit-policy)
- **Hit policies:**
  - **Unique** (the default): rules must not overlap.
  - **First:** the first match in rule order.
  - **Priority:** the highest-priority output by output-value order, not row order.
  - **Collect:** all matches, optionally Sum, Min, Max or Count.
  - Cited as DMN 1.2 clause 8.2.10 in vendor docs. — [Camunda](https://docs.camunda.org/manual/7.22/reference/dmn/decision-table/hit-policy); [Camunda best practice](https://camunda.com/best-practices/choosing-the-dmn-hit-policy/)
- **Evidence strength:** formally specified and widely practised. Decision tables themselves predate DMN by decades.

**B6. C4 model**
- **Source:** Simon Brown, c4model.com: an "easy to learn, developer friendly approach to software architecture diagramming". It is notation-independent and tooling-independent. — [c4model.com](https://c4model.com/)
- **Diagrams:**
  - Four hierarchical levels: system context, container, component, code.
  - Supporting diagrams: system landscape, dynamic, deployment.
  - — [c4model.com](https://c4model.com/)
- **Which to draw:** "the system context and container diagrams are sufficient for most software development teams"; "you don't need to use all 4 levels of diagram; only those that add value." — [c4model.com/diagrams](https://c4model.com/diagrams)
- **Notation rules:**
  - Every diagram has a title stating its type and scope, for example "System Context diagram for My Software System".
  - Every diagram has a key or legend.
  - Acronyms are explained.
  - Each element states its type and a short description; containers and components state their technology.
  - "Every line should represent a unidirectional relationship."
  - Labels are specific, "ideally avoiding single words like, 'Uses'".
  - Colour coding is consistent and safe for colour-blind readers and black-and-white printing.
  - — [c4model.com/diagrams/notation](https://c4model.com/diagrams/notation)
- **Evidence strength:** widely practised. Mermaid has C4 syntax, and Structurizr implements C4.

#### C. Whole-system views (summary here, detail in Q3)
- **DDD context map:** "Context Maps describe the contact between bounded contexts and teams with a collection of patterns."
  - Nine patterns: open-host service, conformist, anticorruption layer, shared kernel, partnership, customer/supplier, published language, separate ways, big ball of mud.
  - Three team relationships: mutually dependent, upstream/downstream, free.
  - Advice: "Prefer small context maps that answer explicit questions," rather than one large map.
  - — [DDD Crew context-mapping](https://github.com/ddd-crew/context-mapping)
  - Origin: Eric Evans, *Domain-Driven Design* (2003) [date not verified this session].
- **Business capability map:** describes "what" a business does, not how. Level 1 is commonly 5–10 capabilities. Higher levels are relatively stable and lower levels change more often. — [UK DfE business architecture guide](https://deliver-good-services.education.gov.uk/guides/business-architecture); [TOGAF business capabilities](https://pubs.opengroup.org/togaf-standard/business-architecture/business-capabilities.html); [LeanIX (vendor)](https://www.leanix.net/en/wiki/ea/best-practices-to-define-business-capabilities)
- **Architecture Decision Records:** Nygard, 15 Nov 2011, Cognitect blog. Status is "proposed" or "accepted"; later "deprecated" or "superseded" with a link to the replacement. Fowler: once accepted, an ADR "should never be reopened or changed — instead it should be superseded." — [Nygard 2011](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions); [Fowler bliki](https://www.martinfowler.com/bliki/ArchitectureDecisionRecord.html)

### Inferences

**Per-method agent cards.** The verification checks and templates below are synthesis, not quoted from the sources.

| Method | Use when | Do not use when | Lightest steps | Agent verification | Common mistakes |
|---|---|---|---|---|---|
| Contextual inquiry / observation | Learning how the owner or staff member actually handles a customer, item or approval | The question is about a simple screen, or the person cannot be interrupted (observe only) | 1. State the focus. 2. Watch one real case end to end. 3. Ask "why" at each step. 4. Read back your summary for correction. | Notes cite a dated, named real case (date, who, case ID); the interpretation was read back and corrected or confirmed | Interviewing instead of watching; accepting "we always do X" without seeing X |
| Log replay (process-mining lite) | Any system with message logs, audit tables or status history | No timestamps or case IDs exist (fix the logging first) | 1. Write the question. 2. Pull N real cases. 3. Replay each against the claimed flow. 4. List deviations. | Deviation table names case IDs and timestamps; at least one case per branch of the claimed flow | Testing only the happy path; trusting a model that no log has touched |
| As-is / to-be | Before redesigning anything | The process does not exist yet (go straight to the to-be design) | Map current state from evidence; then a separate to-be; then the gap list | As-is and to-be are separate files or sections; each as-is step has evidence | Writing the to-be and calling it the as-is |
| BPMN (subset) | Multi-party flows with waits, timeouts and messages between participants | One actor, linear steps (use a numbered list); the lifecycle of one object (use a state table) | Pools per party; tasks; XOR and event-based gateways; boundary timers; message flows | Every gateway's outgoing flows are labelled; every wait has a timeout path | Using the full palette; unlabelled gateways; message flow inside a pool |
| Service blueprint | Customer-facing journey that crosses front stage and back stage | Purely internal batch processes | 5 lanes × N steps, 3 lines | Every customer step has a frontstage or backstage counterpart or is marked "none"; evidence column filled | Drawing it with no business goal; omitting the backstage |
| State table / statechart | Lifecycle of one entity (application, item, loan) | Flows across many parties (use BPMN or a blueprint) | List states, events, guards and transitions as a table | Every state × event cell is either a transition or explicitly "ignored/invalid"; the table matches the code's enum or status column | Missing the timeout and cancel transitions; states in the docs that are not in the database |
| Event Storming | Shared discovery with several stakeholders | Two people who already talk daily (a 30-minute solo "event timeline" is enough) | Orange events on a timeline; then hotspots; then policies and commands | Every hotspot is resolved or logged as an open question | Jumping to solutions; swimlanes too early |
| DMN decision table | Rules with several inputs, such as screening outcomes or rate selection | One-input rules | Inputs × outputs; hit policy named; one row per rule | Hit policy stated; under Unique, no overlapping rows; every input combination covered | No hit policy stated; rules duplicated in code and docs |
| C4 context + container | Any software system | Never skip the context diagram; component and code levels are usually unnecessary | 1 context diagram + 1 container diagram | Title, legend, typed elements, directional and specific labels | "Uses" arrows; no legend; mixing levels |

**Short output templates for the agent.**

Observation note:
```
Case: <id> | Date: <yyyy-mm-dd> | Observed: <who> | Observer: <who>
Focus: <question>
Steps seen (in order): 1. ... (evidence: msg id / screenshot / log line)
Why (per person): ...
Surprises vs documented process: ...
Read-back: confirmed / corrected (what changed)
```

Deviation table (log replay):
```
| Case | Claimed path | Actual path (from log) | Deviation | Timestamp evidence |
```

State table:
```
| State | Event | Guard | Next state | Action | Source (code file:line / playbook §) |
```

Decision table:
```
Hit policy: UNIQUE
| Input A | Input B | -> Output | Rule source (playbook §) |
```

**Domain fit [inference]:** in the playbook-driven design described in CLAUDE.md, a DMN-style table whose rows cite `docs/playbook.md` sections suits screening checklists and rate selection. It also fits the instruction not to restate rules in code. A state table suits the application lifecycle (submitted → awaiting Lukas → approved / adjusted / declined / timed out → sent on WhatsApp).

### Gaps
- OMG BPMN 2.0.2 and DMN PDFs were not opened, so gateway, timer and pool semantics are given from secondary sources or marked unverified. The current DMN version (1.4 or 1.5?) was not confirmed for December 2026.
- Harel's full 1987 text was not read; the "depth + orthogonality + broadcast" formula is unverified.
- Brandolini's book was not read. Format names and colours come from the DDD Crew glossary, a community source. eventstorming.com now uses different style names.
- No primary gemba source was fetched.
- The Beyer & Holtzblatt date is in conflict (NN/g says 1990; 1998 is the usual book date).
- The Evans 2003 and *Learning to See* (1998/1999) dates are from memory.
- No controlled studies were found comparing notation comprehension (for example BPMN against plain lists) for small teams.

---

## Q2. Which notation fits which problem, and what is the lightest workable version for a team of 1–5?

### Takeaway
Choose the notation by the shape of the question:
- **Lifecycle of one thing:** state table.
- **Rules:** decision table.
- **Customer journey across visible and hidden work:** service blueprint.
- **Multi-party waits and timeouts:** a small BPMN subset.
- **Software structure:** C4 context and container.
- **Shared discovery:** an Event Storming timeline.

For 1–5 people, the lightest version of each is a plain-text table or a Mermaid diagram kept in the repository. The full notation palettes are not needed.

### Cited Findings
- **C4:** "the system context and container diagrams are sufficient for most software development teams"; use "only those that add value." — [c4model.com/diagrams](https://c4model.com/diagrams)
- **Context maps:** prefer "small context maps that answer explicit questions" and use multiple perspectives rather than one large map. — [DDD Crew](https://github.com/ddd-crew/context-mapping)
- **Event Storming size:** Big Picture is designed for "10-30+ people on one paper roll", so the full format assumes a much larger group than an owner plus one staff member. — [DDD Crew glossary](https://github.com/ddd-crew/eventstorming-glossary-cheat-sheet)
- **Service blueprint:** suited to "experiences that are omnichannel" and multiple touchpoints, and should "always align to a business goal". — [NN/g](https://www.nngroup.com/articles/service-blueprints-definition/)
- **DMN:** the hit policy decides whether overlapping rules are allowed. Unique, the default, forbids overlap. — [Camunda](https://docs.camunda.org/manual/7.22/reference/dmn/decision-table/hit-policy)
- **Tooling:**
  - Mermaid: Thoughtworks Radar "Adopt" (Sept 2023). Teams "gravitate toward Mermaid ... due to its ease of use, multitude of integrations and wide variety of supported diagram types", with native rendering in GitHub and GitLab. — [Thoughtworks Radar: Mermaid](https://www.thoughtworks.com/en-ec/radar/tools/mermaid)
  - "Diagrams as code": first Trial in Oct 2020 and no longer on the current Radar edition. — [Thoughtworks Radar: diagrams as code](https://www.thoughtworks.com/radar/techniques/diagrams-as-code)
- **Statecharts** add hierarchy and concurrency to flat state machines, which is useful only when states nest or run in parallel. — [Harel 1987 record](https://portal.mardi4nfdi.de/wiki/Publication:1098612)

### Inferences

| Problem shape | Notation | Lightest version (1–5 people) | Overkill at this size |
|---|---|---|---|
| What states can an application, item or loan be in, and what moves it? | Flat state machine (statechart only if nesting is needed) | Markdown state table plus Mermaid `stateDiagram-v2` | Full UML or Harel orthogonal regions, unless parallel tracks really exist |
| Which rule applies (screening outcome, rate, term)? | DMN decision table | Markdown table with a stated hit policy; each row cites a playbook section | DMN engine, FEEL expressions, DRD diagrams |
| What does the customer experience, and what happens behind it? | Service blueprint | One table: steps as columns, 5 lanes as rows | Large wall-size blueprints for every channel |
| Who waits on whom, with timeouts (customer ↔ agent ↔ Lukas)? | BPMN subset | Mermaid flowchart or BPMN with only pools, tasks, XOR and event-based gateways, timer boundary events, message flows | Full BPMN palette; executable BPMN engine |
| What does the software consist of? | C4 | 1 context + 1 container diagram (Mermaid C4 or Structurizr DSL) | Component and code diagrams; deployment diagrams for a single host |
| We don't yet agree what happens | Event Storming | 30–60 minute solo or pair "orange stickies on a timeline" plus hotspots, captured as a text list | Multi-day, multi-format workshops |
| How do the parts and outside parties relate? | Context map | One small map naming upstream/downstream with external services (WhatsApp provider, payment, etc.) | Formal Context Mapper models |
| Where is time lost end to end? | Value stream map (level 1) | One line of boxes with wait times between them | Full VSM iconography, takt and kanban design |

Rule of thumb for an agent: if the answer fits in a table, use a table. Draw a diagram only when the question involves paths, parallelism or waits that a table hides.

### Gaps
- No empirical source was found that compares the comprehension of these notations by non-technical small-business owners.
- Mermaid's C4 support is labelled experimental in some Mermaid releases [unverified this session; check mermaid.js.org].

---

## Q3. How do practitioners keep a whole-system map current and readable, and avoid a giant master document that goes stale?

### Takeaway
Use several small maps that each answer one question, each at a defined level of detail. Keep them as text in the repository next to the code, with records generated or checked from code where possible. Changes go through decision records that are superseded, not edited.

Detail is deferred explicitly. Give every map element a visible status so that "not yet designed" can never be mistaken for "done".

"Map globally, engineer locally" is not an established, citable principle. It is a sensible paraphrase of C4's levels of zoom and DDD's bounded contexts.

### Cited Findings
- **Small maps over one master map:** "Prefer small context maps that answer explicit questions," with multiple maps for multiple perspectives. — [DDD Crew](https://github.com/ddd-crew/context-mapping)
- **Levels of zoom:** "The different levels of zoom allow you to tell different stories to different audiences." — [c4model.com/diagrams](https://c4model.com/diagrams)
- **Stable top levels:** capability maps keep stable top levels. Level 2 is "relatively stable", while level 3 "is subject to regular change". Most organisational changes do not alter the fundamental structure of the capability model. — [UK DfE guide](https://deliver-good-services.education.gov.uk/guides/business-architecture); [Wikipedia: Business capability model](https://en.wikipedia.org/wiki/Business_capability_model)
- **Level 1 size:** commonly 5–10 capabilities (sources vary). — [LeanIX (vendor)](https://www.leanix.net/en/wiki/ea/best-practices-to-define-business-capabilities)
- **Living documentation:** Cyrille Martraire, *Living Documentation: Continuous Knowledge Sharing by Design* (Addison-Wesley, May 2019).
  - Four principles: reliable, low effort, collaborative, insightful.
  - "Reliable": readers need not worry whether it is current.
  - Peter Hilton's reading: "low effort" means the value must justify the effort, not minimal effort.
  - — [InfoQ review](https://www.infoq.com/articles/book-review-living-documentation/); [Hilton blog](https://hilton.org.uk/blog/martraire-documentation-principles); [Pearson](https://www.pearson.com/en-us/subject-catalog/p/living-documentation-continuous-knowledge-sharing-by-design/P200000009531/9780134689326)
- **Diagrams as code:**
  - Structurizr DSL defines one model and many views in text and can render to Mermaid and others. Simon Brown says he has advocated diagrams as code since 2014. — [Brown, dev.to](https://dev.to/simonbrown/diagrams-as-code-20eo)
  - Mermaid renders natively in GitHub and GitLab (Radar Adopt, 2023). — [Thoughtworks Radar](https://www.thoughtworks.com/en-ec/radar/tools/mermaid)
  - Context Mapper keeps context maps as text in a repository. — [DDD Crew](https://github.com/ddd-crew/context-mapping)
- **Decision records:**
  - Statuses: proposed, then accepted, later deprecated or superseded with a link to the replacement. — [Nygard 2011](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions); [Fowler](https://www.martinfowler.com/bliki/ArchitectureDecisionRecord.html)
  - Accepted ADRs are superseded, not edited. — [Fowler](https://www.martinfowler.com/bliki/ArchitectureDecisionRecord.html)
  - Structurizr can display ADRs alongside the model. — [Structurizr docs](https://docs.structurizr.com/ui/decisions/)
- **Hotspots:** Event Storming's hotspot sticky marks "questions, objections, inconsistencies" for later. It is a recognised notation for "unresolved, do not build on this". — [DDD Crew glossary](https://github.com/ddd-crew/eventstorming-glossary-cheat-sheet)
- **"Map globally, engineer locally":** a search found no named source or originator for the phrase. The nearest sourced idea is McKinsey's "as global as possible and as local as necessary" federated-architecture framing, which comes from multinational IT, not process mapping. — [McKinsey](https://www.mckinsey.com/capabilities/tech-and-ai/our-insights/managing-the-forces-of-fragmentation-how-it-can-balance-local-needs-and-global-efficiency-in-a-multipolar-world)

### Inferences

**Recommended structure for a 1–5 person setup [synthesis]:**
1. **One "system on a page"** (`docs/system-map.md`, about 1 screen). It contains a capability list of 5–10 items, or a C4 context diagram in Mermaid. Each element links to its detailed doc and carries a status. Nothing else lives on this page.
2. **Detail lives locally:** one file per process or component, holding its own state table, decision table or blueprint. This is the operational meaning of "map globally, engineer locally": the global map holds names, boundaries, status and links, never rules or steps.
3. **Rules stay in one place:** the global map links to `docs/playbook.md` sections, never restates them. This matches the project's own rule in CLAUDE.md.
4. **Changes:** a short ADR per significant decision. Superseded ADRs stay in place with a forward link.

**Status vocabulary for map elements, so deferred detail is never mistaken for finished work.** This is synthesis: there is no standard status set for process-map elements. It is modelled on ADR statuses and Event Storming hotspots.

| Status | Meaning | Required evidence |
|---|---|---|
| `LIVE` | Built and running in production | Deployed version/commit and a dated check (see Q4) |
| `BUILT` | Code merged, not yet verified live | Commit SHA / PR link |
| `SPECIFIED` | Behaviour fully written (state or decision table complete), not built | Link to spec; open questions = 0 |
| `SKETCHED` | Named and bounded, detail deferred on purpose | Owner + "deferred because …" + date |
| `NOT DESIGNED` | Placeholder only | Must not be referenced as a dependency by `SPECIFIED`/`BUILT` items |
| `OPEN QUESTION` (hotspot) | Blocking ambiguity | Question + who decides (e.g., Lukas) + date raised |
| `SUPERSEDED` | Replaced | Link to replacement |

- Render the status as a Mermaid `classDef`, colouring or styling nodes by status, with a legend. This follows the C4 rule that every diagram has a key.
- Add an "as of yyyy-mm-dd" stamp on the page.
- **Agent check:** no element may be `LIVE` without a dated verification; no `SPECIFIED` element may depend on a `NOT DESIGNED` one; every status changes only with a dated entry.

**Staleness controls [synthesis]:**
- Generate what can be generated: list states from the code's enum, routes from the router, and config keys from the playbook loader.
- Have a CI or agent check that diffs the documented state table against the code enum.
- Keep diagrams as Mermaid in the same pull request as the code change.

### Gaps
- No primary source defines a standard status taxonomy (done / specified / not designed) for process or architecture maps. The table above is synthesis and should be presented as such.
- C4 FAQ guidance on keeping diagrams up to date and on modelling versus diagramming tools (c4model.com/tooling, /faq) was not fetched.
- Martraire's principles come from secondary summaries; the book itself was not read.
- "Map globally, engineer locally" has no traceable source; treat it as the project's own phrase.

---

## Q4. Proven techniques for verifying an "as-is" description against reality

### Takeaway
Treat every as-is claim as a hypothesis until there is dated evidence from at least one of these:
- Observing a real case.
- Replaying real event or log records against the claimed flow (the process-mining conformance idea).
- Querying the live system for its deployed version (commit SHA and build time) and checking that the documented behaviour matches that exact version's code.

Record the date, the source and the version on every claim.

### Cited Findings
- **Observation precedes the as-is map:** the current-state map is "created by observing the process and tracking the information and material flow," and must exist before the future-state map. — [LEI lexicon (via search)](https://lean.org/lexicon/future-state-map/)
- **Conformance checking:** relate log events to model elements so the log can be "replayed" on the model; replay reveals discrepancies between log and model. — [manifesto summary, arXiv 1805.08169](https://arxiv.org/pdf/1805.08169); [manifesto PDF](https://www.win.tue.nl/ieeetfpm/shared/process_mining_manifesto-small.pdf)
- **Logs must be complete and question-driven:** event logs should be trustworthy and complete for the scope (GP1), and extraction should be question-driven (GP2). — [same](https://arxiv.org/pdf/1805.08169)
- **Re-verify continuously:** process mining should be continuous because processes change (GP6). — [same](https://arxiv.org/pdf/1805.08169)
- **Read-back:** contextual inquiry's wrap-up summarises the interpretation back to the participant for correction, which validates the observer's account. — [NN/g](https://www.nngroup.com/articles/contextual-inquiry/)
- **Deployed version endpoints:**
  - It is common practice to expose the commit hash and build timestamp on a public `/version` or health endpoint, with no secrets, and to check it in CI with `curl` and `jq` (for example a `deployedCommit` field). — [gitGost docs](https://www.mintlify.com/livrasand/gitGost/api/health)
  - Java builds write `git.properties` at build time for an info endpoint. — [Micronaut guide](https://guides.micronaut.io/latest/adding-commit-info-maven-java.html); [Quarkus info](https://quarkus.io/guides/info)
  - Stated rationale: operators need to confirm "the latest intended code is the code actually running." — [OpenStack Poppy blueprint](https://blueprints.launchpad.net/poppy/+spec/poppy-version)
  - Some projects put the version route behind authentication; whether to expose it publicly is a per-project choice. — [search results, docs.rs cellos-server](https://docs.rs/cellos-server/0.5.1/src/cellos_server/routes/meta.rs.html)
  - No single authoritative standard was found for this pattern.

### Inferences

**Verification protocol for an agent [synthesis]:**
1. **Pin the version:** query the live `/version` (or the host's deployment record) and record the commit SHA, build time and query time. If no such endpoint exists, record that as a finding and recommend adding one. It is cheap, and it is a prerequisite for any `LIVE` status.
2. **Read the code at that SHA:** use `git show <sha>:path`, not the branch head. Documentation is checked against deployed code, not the latest code.
3. **Replay real cases:** pull 10–20 recent cases from logs or the database, at least one per branch, including timeouts and declines. Fill the deviation table. For this project [inference]: confirm that every accept/decline decision in the logs has a matching owner reply before progressing. This directly tests the CLAUDE.md "AI never gives final approval" constraint.
4. **Observe one live case end to end,** or a controlled test case on production with a test number, and capture dated evidence such as message IDs and screenshots.
5. **Read back** the as-is summary to the owner for correction.
6. **Stamp each claim:** `Verified <date> against <sha> via <log query / observation / live test>; evidence: <link>`. Unstamped claims are labelled `UNVERIFIED`.
7. **Re-verify** on every deployment or monthly, whichever is sooner (following GP6). An as-is older than the last deployment is presumed stale.

**Common traps:**
- Verifying against the main branch instead of the deployed SHA.
- Testing only the happy path.
- Treating a README, proposal or old handoff document as evidence. These are claims, not evidence.
- Confusing staging with production.

### Gaps
- No peer-reviewed or standards-body source was found specifically for "documentation versus deployed version" verification; the version-endpoint pattern is sourced only to project docs.
- OpenTelemetry's `service.version` resource attribute is a likely standard hook for recording the deployed version in telemetry [unverified; not fetched].
- No sourced guidance was found on minimum sample size for manual log replay in very low-volume businesses; the "10–20 cases, one per branch" figure is a heuristic, not a sourced number.
