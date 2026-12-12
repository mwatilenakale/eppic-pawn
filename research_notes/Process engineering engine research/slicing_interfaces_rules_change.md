# Slicing, Interfaces, Business Rules, Change Control and Ready/Done: Methods for an AI "Process Engineering" Skill

Research date: 12 December 2026. Scope: methods an AI coding agent should apply before and during building, sized for a very small business (owner plus one staff member) working with an outside coding agency. Evidence-strength labels: **research-backed** (empirical study), **widely practised** (established industry practice with named primary source, little controlled evidence), **opinion** (a named expert's argued position). Most of this field is "widely practised" or "opinion". There is very little controlled research on any of it.

Method note: primary sources were fetched where possible (Cohn, Nygard, Singer/Shape Up, North, Scrum Guide, Pact, Cucumber, Fowler, Thoughtworks Radar, Write the Docs). Patton's book, Cockburn's *Crystal Clear* and the OMG DMN spec were **not** fetched directly; their claims rest on secondary sources and are marked that way.

---

## Q1. Method catalogue: what each method is, when to use it, when not to, steps, template, verification, mistakes, source, evidence

### Takeaway
Five families of method fit together into a pipeline. **Slice** work into thin end-to-end pieces (walking skeleton, story map, SPIDR, Shape Up appetite). **Pin down the seams** between components and people (contracts, examples). **Keep every business rule in one authoritative place** (DRY, decision tables). **Record and trace changes** (ADRs, docs-as-code, traceability). **Gate entry and exit lightly** (Definition of Done, a guideline-style Definition of Ready, Given/When/Then acceptance criteria). For an owner-plus-one shop, the lightest version of each is enough. Rules engines, RACI matrices, Pact brokers and formal DoR gates are mostly overkill.

### Cited Findings

#### 1. Decomposition and slicing

**1a. Walking skeleton (Alistair Cockburn)**
- What: "A Walking Skeleton is a tiny implementation of the system that performs a small end-to-end function." Multiple secondary sources quote this wording consistently and attribute it to Cockburn's book *Crystal Clear* (2004; the year comes from general knowledge and was not verified in this session) — [Code Climate](https://codeclimate.com/blog/kickstart-your-next-project-with-a-walking-skeleton); [Ben's Guide](https://bensguide.substack.com/p/walking-skeleton)
- Architecture: "It need not use the final architecture, but it should link together the main architectural components. The architecture and the functionality can then evolve in parallel." Attributed to Cockburn via secondary sources — [Code Climate](https://codeclimate.com/blog/kickstart-your-next-project-with-a-walking-skeleton)
- Variant: *Growing Object-Oriented Software* (Freeman & Pryce) describes it as the thinnest slice of real functionality that can be automatically built, deployed and tested end-to-end — [O'Reilly, GOOS ch.10](https://www.oreilly.com/library/view/growing-object-oriented-software/9780321574442/ch10.html)
- Definitions vary in practice ("there are probably as many definitions … in circulation") — [Ron Jeffries](https://ronjeffries.com/articles/-z022/rw/-z000/rw-002)
- Evidence: widely practised; primary book not fetched.

**1b. User story mapping (Jeff Patton)**
- What: a two-dimensional backlog. The **backbone** is a top row of user activities in narrative order. Stories sit beneath each activity. **Horizontal release slices** cut across the map, one per release, and the first slice is typically the walking skeleton — [Agile Alliance](https://www.agilealliance.org/?p=5003329); [Rework](https://resources.rework.com/libraries/project-management/user-story-mapping)
- Origin: concepts from 2005, Patton's 2008 post "The new user story backlog is a map", and the book *User Story Mapping* (O'Reilly, 2014) — [Agile Alliance](https://www.agilealliance.org/?p=5003329) (secondary; the book itself was not fetched)
- Patton credits "walking skeleton" to Cockburn and describes it as "the smallest possible system you could build that would give you end to end functionality" (secondary quote; **unverified against the book**) — [Rework](https://resources.rework.com/libraries/project-management/user-story-mapping)
- A common convention is now/next/later slices — [buttondown/critical-path](https://buttondown.com/critical-path/archive/a-flat-backlog-cant-tell-you-what-to-ship-first/) (practitioner blog)
- Evidence: widely practised.

**1c. Vertical versus horizontal slicing**
- A vertical slice cuts through every layer to deliver one end-to-end behaviour. A horizontal slice is one layer, for example "build the database". The walking skeleton (1a) and story-map release slices (1b) are both vertical by definition ("small end-to-end function"; "touches every part of the backbone") — [Code Climate](https://codeclimate.com/blog/kickstart-your-next-project-with-a-walking-skeleton); [Agile Alliance](https://www.agilealliance.org/?p=5003329)
- Note on terminology: a story-map "horizontal release slice" is a **vertical slice of functionality**. It is drawn horizontally because it spans every activity column. Do not confuse the two uses of "horizontal".
- Evidence: widely practised. No single primary source was fetched (Bill Wake's INVEST/"vertical slice" writing is the usual reference; **not verified here**).

**1d. SPIDR (Mike Cohn)**
- What: five ways to split a story. **S**pike (time-boxed research, "During a spike a team isn't trying to develop the new functionality"). **P**ath (alternate routes through the story, e.g. card versus Apple Pay). **I**nterfaces (a simple UI or one device first). **D**ata (a subset of data first, e.g. one file format). **R**ules (temporarily relax a rule and add it later) — [Mountain Goat Software, "Five Simple but Powerful Ways to Split User Stories"](https://www.mountaingoatsoftware.com/blog/five-simple-but-powerful-ways-to-split-user-stories) (page last updated 6 Aug 2026)
- Claim: "almost every story can be split with one of five techniques" — same source
- Caveats: spikes are "normally … [not] the first technique you'll reach for". Data splits often can't be released on their own. Rule splits are temporary and internal, with the rule added before public release. SPIDR "can require a little training and a lot of practice" — same source
- **Project-relevant warning (inference):** the "R" split must never relax a *safety* rule such as Eppic's rule that every accept/decline goes to Lukas. Cohn's examples assume the rule is restored before release. An agent should treat any non-negotiable constraint as un-splittable.
- Evidence: opinion / widely practised.

**1e. Shape Up: appetite and shaping (Ryan Singer, Basecamp/37signals)**
- Appetite: "An appetite is completely different from an estimate." "Appetites start with a number and end with a design." "Fixed time, variable scope" is "key to successfully defining and shipping projects" — [Shape Up ch.3, Set Boundaries](https://basecamp.com/shapeup/1.2-chapter-03)
- Batch sizes: a small batch is one designer plus one or two programmers for 1–2 weeks, and a big batch is a full six-week cycle — same source
- Shaped work has three properties. It is **rough** ("Work that's too fine, too early commits everyone to the wrong details"). It is **solved** (main elements connected, known risks removed). It is **bounded** ("It tells the team where to stop") — [Shape Up ch.2, Principles of Shaping](https://basecamp.com/shapeup/1.1-chapter-02)
- The four steps: (1) set boundaries, (2) rough out the elements, (3) address risks and rabbit holes, (4) write the pitch — same source
- Abstraction warnings: "wireframes are too concrete", and "words are too abstract" (e.g. "build a calendar view" gives no basis for trade-offs) — same source
- Rabbit hole: "Part of a project that is too unknown, complex, or open-ended to bet on" — [Shape Up ch.3 glossary reference](https://basecamp.com/shapeup/1.2-chapter-03)
- Shapers "need to be technically literate", and shaping is done by one or two people separately from building — [Shape Up ch.2](https://basecamp.com/shapeup/1.1-chapter-02)
- Date: the book was published online in 2019 (general knowledge; the page shows only a "©1999-2026" footer, so the date is **unverified**). The six-week cycle and betting table assume a product company with dedicated teams.
- Evidence: opinion / widely practised.
- Small-business fit: **appetite** and the **pitch** (problem, appetite, solution sketch, rabbit holes, no-gos) transfer well to an agency brief. Cycles, cool-down and the betting table are overkill for one owner.

#### 2. Interface contracts and handoffs

**2a. Contract testing and consumer-driven contracts (Pact)**
- What: "a technique for testing an integration point by checking each application in isolation". In the consumer-driven form the consumer's tests generate the contract ("The contract is generated during the execution of the automated consumer tests"). Pact is "contract by example", where each test case is one concrete request/response pair — [Pact docs](https://docs.pact.io/)
- Only what consumers actually use is tested, so unused provider behaviour may change freely. Contract testing "really shines in an environment with many services" — [Pact docs](https://docs.pact.io/)
- **When NOT to use it** (verbatim from the FAQ): "Testing APIs where the number of consumers is so great that direct relationships cannot be maintained". "Performance and load testing." "Functional testing of the provider". "Situations where you cannot load data into the provider without using the API that you're actually testing". "Testing 'pass through' APIs" — [Pact FAQ](https://docs.pact.io/faq)
- Provider-only testing against an OpenAPI document does not verify that consumers call the provider correctly — [Pact docs](https://docs.pact.io/)
- Evidence: widely practised.
- Small-business fit: for a single app talking to third-party APIs (WhatsApp/Twilio/Meta), you **don't control the provider**, so full Pact is overkill. The transferable idea is "contract by example": record concrete request/response fixtures for each external call and test against them.

**2b. Documenting a handoff (component to component, or human to system)**
- No single authoritative source was found for a "handoff contract" template. The template below (see Inferences) is synthesised from Given/When/Then (initial context, triggering event, expected outcome — [Dan North](https://dannorth.net/blog/introducing-bdd/)) and Pact's contract by example ([Pact docs](https://docs.pact.io/)).

**2c. RACI / responsibility assignment**
- RACI has four roles: Responsible, Accountable, Consulted, Informed. The usual rule is one Accountable per task. On a single-team project a RACI matrix "is almost always overhead without benefit". On flat teams "most tasks will have the same person as R and A" — practitioner and vendor sources summarised in search results ([TechTarget](https://www.techtarget.com/enterprise-software/tip/RACI-matrix-for-project-management-success-with-example?amp=1); [The Digital Project Manager](https://thedigitalprojectmanager.com/projects/leadership-team-management/raci-chart/); [MindTools](https://www.mindtools.com/agn584l/the-raci-matrix)). These are vendor and trade sources only, so treat this as opinion. Exact quotes were not individually verified on each page.
- Evidence: widely practised, weak evidence base. Overkill for an owner-plus-one shop beyond a single line per decision type ("who decides").

#### 3. Business rules

**3a. Single source of truth (DRY)**
- "Every piece of knowledge must have a single, unambiguous, authoritative representation within a system" — Hunt & Thomas, *The Pragmatic Programmer* (1999) — [Wikipedia, DRY](https://en.wikipedia.com/wiki/Duplication_is_evil)
- Dave Thomas: DRY covers "database schemas, test plans, the build system, even documentation", not just code. The idea "was nothing to do with code, it was to do with knowledge" — [Artima interview, 2003](https://www.artima.com/intv/dry.html)
- Evidence: widely practised / opinion.

**3b. Decision tables (OMG DMN)**
- A DMN decision table maps input conditions to outputs, one row per rule. The **hit policy** says how overlapping rows resolve. **Unique** is the default and means at most one rule may match, with overlap treated as an error — [Camunda DMN hit policy](https://docs.camunda.io/docs/components/modeler/dmn/decision-table-hit-policy/); [Oracle](https://docs.oracle.com/en/cloud/paas/integration-cloud/user-processes/configure-hit-policy.html); [Calvanese et al., "Semantics and Analysis of DMN Decision Tables", arXiv 1603.07466](https://arxiv.org/pdf/1603.07466)
- The arXiv paper gives a formal semantics and analysis of DMN tables, including overlap and completeness checking. This is the **research-backed** part: tables can be machine-checked for gaps and overlaps — [arXiv 1603.07466](https://arxiv.org/pdf/1603.07466)
- The OMG DMN specification itself was **not fetched**. Claims above come via vendor docs and the paper.
- Small-business fit: the *idea* (a table with explicit inputs, outputs, one row per case, check for gaps and overlaps) is highly useful. A DMN engine or modeller is overkill.

**3c. Externalised rules versus hard-coded rules, and rules engines (Fowler)**
- Martin Fowler, "Rules Engine" (7 Jan 2009): "The production rule computational model is best suited for only a subset of computational problems." Chaining "can easily end up being very hard to reason about and debug". The pitch that business users write rules without programmers "rarely works out in practice". He prefers "a limited rules engine that's only designed to work within that narrow context". His heuristics: limit the number of rules, avoid chaining, test with production data, make rule-base changes cause early visible pain. He calls his own experience "not a statistically valid sample" — [martinfowler.com/bliki/RulesEngine](https://martinfowler.com/bliki/RulesEngine.html) (older material, 2009, still widely cited)
- Evidence: opinion.

**3d. Why duplicated rules go stale, and the danger of inferring structure from prose**
- DRY's rationale is that duplicated knowledge must be changed in every copy, and copies diverge — [Artima, 2003](https://www.artima.com/intv/dry.html); [Wikipedia, DRY](https://en.wikipedia.com/wiki/Duplication_is_evil)
- Nygard argues that large documents "tend to go stale" and small modular ones are more likely to be kept current — [Nygard 2011](https://www.cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- Shape Up warns that "words are too abstract" to set boundaries — [Shape Up ch.2](https://basecamp.com/shapeup/1.1-chapter-02)
- **Local evidence from this repo:** `docs/playbook.md` (Section 7, the extension test) uses "75%" with two different bases. Step 3 measures what is owed against "75% of current market value". Elsewhere the text says "75% of market value is the assessed value", and another step measures against "the original assessed value with a 10% margin". The rule was also "Corrected from 70% to 75% by Lukas on 30 October 2026" (`/home/user/eppic-pawn/docs/playbook.md`, around lines 664–718). That is a concrete case where reading a percentage from prose without its *base* would produce a wrong rule.
- **Local evidence of the externalised pattern already in use:** `/home/user/eppic-pawn/docs/changing-the-rules.md` says the system "reads your document every time it starts" and "if a rule is missing from the document, the agent refuses to start rather than guess". It also says rates are "stored on the loan, not looked up later", so existing loans keep their terms.

#### 4. Change control

**4a. Architecture Decision Records (Michael Nygard, 2011)**
- Sections: Title (short noun phrase), Context ("value-neutral"), Decision ("We will…"), Status (proposed / accepted / deprecated / superseded), Consequences ("All consequences should be listed here, not just the 'positive' ones") — [Nygard, "Documenting Architecture Decisions", Cognitect, 15 Nov 2011](https://www.cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- Numbered sequentially, never reused. Reversals are not rewritten: "we will keep the old one around, but mark it as superseded". Stored "in the project repository under doc/arch/adr-NNN.md". "The whole document should be one or two pages long". Write it "as if it is a conversation with a future developer" — same source
- Thoughtworks Radar placed lightweight ADRs at **Adopt** (Nov 2017, May 2018), Trial before that: "For most projects, we see no reason why you wouldn't want to use this technique". It prefers "storing them in source control with simple markup" over a wiki. The blip is no longer on the current Radar, so the assessment is dated — [Thoughtworks Radar](https://www.thoughtworks.com/radar/techniques/lightweight-architecture-decision-records)
- Evidence: widely practised.

**4b. Docs-as-code**
- "writing documentation with the same tools as code": issue trackers, version control (Git), plain-text markup (Markdown/reST/AsciiDoc), code reviews, automated tests — [Write the Docs](https://www.writethedocs.org/guide/docs-as-code/)
- Evidence: widely practised.

**4c. Requirements traceability and impact analysis**
- Gotel & Finkelstein, "An Analysis of the Requirements Traceability Problem", ICRE 1994, pp. 94–101 (IEEE). Based on empirical work with 100+ practitioners. It distinguishes **pre-RS traceability** (back to a requirement's origin, the person, law or decision behind it) from **post-RS traceability** (forward to design, code and tests). It reports that most traceability problems stem from inadequate **pre-RS** traceability — [UCL Discovery](https://discovery.ucl.ac.uk/749/) (open-access PDF; summary via search results, PDF not fetched in full)
- Evidence: research-backed (empirical study, 1994, older material but foundational).

#### 5. Readiness and done

**5a. Definition of Done (Scrum Guide 2020)**
- "The Definition of Done is a formal description of the state of the Increment when it meets the quality measures required for the product." "The moment a Product Backlog item meets the Definition of Done, an Increment is born." — [Scrum Guide 2020](https://scrumguides.org/scrum-guide.html)
- The Scrum Guide does **not** define a Definition of Ready. It says only "Product Backlog items that can be Done by the Scrum Team within one Sprint are deemed ready for selection in a Sprint Planning event" — [Scrum Guide 2020](https://scrumguides.org/scrum-guide.html)
- Evidence: widely practised.

**5b. Definition of Ready and its criticism (Mike Cohn)**
- "A definition of ready can be thought of like a gate into the iteration." "If these rules include saying that something must be 100 percent finished before a story can be brought into an iteration, the definition of ready becomes a huge step towards a sequential, stage-gate approach." "for most development teams, I do not recommend using a definition of ready." "It's often unnecessary process overhead." — [Cohn, "The Dangers of a Definition of Ready", updated 28 Jun 2023](https://www.mountaingoatsoftware.com/blog/the-dangers-of-a-definition-of-ready)
- Cohn's acceptable items: acceptance criteria identified; the story estimated and below a size limit; external dependencies resolved where a team "has been burned". He prefers **guidelines over rules**. He rewrites "detailed mock-up of all new screens before we start" as "rough mockups … started and far enough along" to resolve open issues during the iteration. The exception for "100% done" is dependencies on outside teams or vendors — same source
- Evidence: opinion.

**5c. Acceptance criteria in Given/When/Then (BDD, Dan North; Gherkin)**
- Dan North introduced BDD in an article in *Better Software*, March 2006. The story template has role, feature and benefit (As a / I want / So that), and a story with no real benefit is a candidate for removal. Scenarios follow Given (context), When (event), Then (outcome). "A story's behaviour is simply its acceptance criteria." Scenarios are executable via JBehave — [Dan North, "Introducing BDD"](https://dannorth.net/blog/introducing-bdd/)
- Gherkin keywords: Feature, **Rule** (one business rule, grouping its examples, since Gherkin 6), Example/Scenario, Given/When/Then/And/But, Background, Scenario Outline + Examples. Guidance: "3-5 steps per example". **Then** asserts observable outcomes, not internal state such as database rows. **When** avoids UI and technology assumptions. Keep Background under about 4 lines. No user interaction in Given — [Cucumber Gherkin reference](https://cucumber.io/docs/gherkin/reference/)
- Evidence: widely practised.

### Inferences

**Per-method agent playbook (steps, template, how an agent verifies, mistakes, evidence)**

| Method | Use when | Do NOT use when | Agent steps | Verification an agent can run | Common mistakes | Evidence |
|---|---|---|---|---|---|---|
| Walking skeleton | Start of any new component or integration | System already runs end to end; adding a feature inside it | List every main component; build one trivial request that crosses all of them; automate build and test | One automated test exercises entry to exit (e.g. inbound WhatsApp, then a message to the owner, then the reply handled) | Skeleton is really one layer ("set up DB first"); polishing before it walks | Widely practised |
| Story map | Planning a whole journey or release; explaining scope to an owner | A single small change | Write the backbone of user activities left to right; put stories under each; draw release line 1 = skeleton | Every backbone activity has at least one story above release line 1 | Map becomes a flat list; slices by component, not journey | Widely practised |
| SPIDR | A story is too big for one short iteration | The "R" split would relax a non-negotiable (safety, legal, approval) | Try P, I, D, R in turn; S only if the unknown blocks all splits | Each sub-story is independently testable and demoable | Splitting into tasks ("frontend", "backend"); relaxing a rule and never restoring it | Opinion |
| Shape Up appetite / pitch | Briefing an agency; deciding how much a feature is worth | Bug fixes; mandated compliance work with fixed scope | Fix the time budget; sketch the solution coarsely; list rabbit holes and no-gos; write a 1-page pitch | The pitch has appetite, problem, solution sketch, rabbit holes and no-gos sections, all non-empty | Treating appetite as an estimate; wireframing too early; one-line "words too abstract" briefs | Opinion |
| Contract by example / CDC | Two components you control, or an external API you call | Many unknown consumers; load testing; pass-through APIs (Pact FAQ) | Record concrete request/response pairs for each seam; test each side against them | Fixtures exist for every external call, including error responses | Only the happy path; mocks drift from the real API | Widely practised |
| RACI | Several people share decisions | Owner plus one: almost all R=A | One line per decision type: who decides, who is told | Every decision type names exactly one decider | Building permission tiers for staff who don't exist (explicitly forbidden in this project's CLAUDE.md) | Opinion |
| SSoT / DRY for rules | Any number, threshold, rate, term or list that a business person owns | Pure technical constants (timeouts that only engineers care about can live in config) | Put the rule in one owned file; load it at runtime; fail fast if missing | Grep finds no rule literal in code; the loader test fails when the rule is removed | Copying the value into code, tests, prompts and UI text | Widely practised |
| Decision table | A rule with 2+ interacting conditions | A single scalar (a rate) | Columns = inputs and output; one row per case; choose a hit policy (Unique) | Script checks that no two rows overlap and every input combination is covered | Hidden "else" case; overlapping rows; percentages without their base | Research-backed (formal analysis) |
| ADR | A decision that is costly to reverse or that people will ask "why?" about | Trivial or easily reversible choices | Numbered file: Context, Decision ("We will"), Status, Consequences | The file exists in repo; superseded ADRs link to their replacement | Editing old ADRs in place; listing only positive consequences | Widely practised |
| Traceability | Any business-rule change | Purely cosmetic change | Link rule ID → origin (who/when) → process step → code location → test | Every rule ID appears in at least one test name or tag | Tracing only forward (code/test) and losing the origin, the main failure in Gotel & Finkelstein | Research-backed |
| DoD | Always | Never skip | Short checklist applied to every change | The checklist is in the PR template and ticked | DoD so long nobody reads it; "done" means "merged" not "works for the user" | Widely practised |
| DoR (guideline form) | Handing work to an outside agency | As a hard 100% gate inside a small team | 3–5 guidelines (see Q2) | Agent checks the guidelines before starting and flags gaps rather than refusing | Turning it into a stage-gate (Cohn) | Opinion |
| Given/When/Then | Acceptance criteria for any behaviour, especially rules | Pure refactors | One Rule → 1+ Examples; 3–5 steps each; Then = observable outcome | Each criterion is executable or at least checkable by a human from the text | UI clicks in steps; asserting DB state; dozens of steps | Widely practised |

**Handoff contract template (synthesised; fits human-to-system as well as system-to-system):**
```
Handoff: <name>               Owner (decides): <one person>
Trigger: <event that starts it>
Data passed: <fields, types, source of truth for each>
State before → after: <e.g. application: AWAITING_APPROVAL → APPROVED | ADJUSTED | DECLINED>
Success response: <what the receiver sends back and how fast>
Failure / timeout behaviour: <what happens if no reply within <playbook value>; who is told>
Idempotency / duplicates: <what happens if the trigger fires twice>
Example (Given/When/Then): <one concrete example per outcome>
```
For Eppic, the AI-to-Lukas approval handoff is the most important seam. Its "failure / timeout" row must point to the wait time in `docs/playbook.md`, not restate it.

**Output templates (minimal):**
- *ADR* (Nygard): `# ADR-NNN: <noun phrase>` / `Status:` / `Context:` / `Decision: We will…` / `Consequences:` (positive, negative, neutral).
- *Pitch* (Shape Up): Problem / Appetite / Solution sketch / Rabbit holes / No-gos.
- *Rule entry*: `RULE-ID | statement | value | unit and base (e.g. "% of current market value") | owner | changed on/by | playbook section`.
- *Gherkin*: `Rule: <business rule>` → `Example: <case>` → `Given / When / Then`.

### Gaps
- Patton's *User Story Mapping* (2014) and Cockburn's *Crystal Clear* were not read directly. Quotes attributed to them come from secondary sources.
- The OMG DMN specification (current version number and date) was not fetched. Hit-policy claims come via Camunda, Oracle and an arXiv paper.
- No primary source was fetched for "vertical slicing" as a named technique (e.g. Bill Wake). No primary source was found for a standard "handoff contract" template between humans and systems; the template above is synthesis.
- The SPIDR article's original publication year was not confirmed (the page shows only "last updated 6 Aug 2026"). The Shape Up publication year (believed 2019) was not confirmed on the page.
- Ian Robinson's original "Consumer-Driven Contracts" article on martinfowler.com (believed 2006) was not fetched.
- No controlled studies were found comparing slicing techniques, DoR/DoD use, or ADR adoption on outcomes.

---

## Q2. A lightweight readiness gate for a 1–5 person team working with an outside agency, without bureaucracy

### Takeaway
Use a **short list of guidelines, not a 100% gate**, as Cohn recommends. Make hard "must be complete" items only where an *outside party* is involved, which is exactly the agency handoff case, plus the project's non-negotiables. Pair it with a short, always-applied Definition of Done. The Scrum Guide's notion of "ready" is just "can be Done within one Sprint". It has no formal DoR.

### Cited Findings
- Cohn: DoR as a 100% gate becomes "a huge step towards a sequential, stage-gate approach". He does "not recommend using a definition of ready" for most teams. He prefers guidelines over rules and allows overlap, with the exception of dependencies on outside teams or vendors — [Cohn 2023](https://www.mountaingoatsoftware.com/blog/the-dangers-of-a-definition-of-ready)
- Cohn's acceptable readiness items: acceptance criteria identified; small enough (about half a team's velocity); external dependencies resolved — [Cohn 2023](https://www.mountaingoatsoftware.com/blog/the-dangers-of-a-definition-of-ready)
- The Scrum Guide 2020 contains no DoR. Items "that can be Done … within one Sprint are deemed ready" — [Scrum Guide 2020](https://scrumguides.org/scrum-guide.html)
- Shape Up's "rough, solved, bounded" is effectively a readiness test for shaped work: the main elements are solved, risks and rabbit holes are addressed, and there is a stopping point — [Shape Up ch.2](https://basecamp.com/shapeup/1.1-chapter-02)
- Gherkin's guidance gives a checkable form for acceptance criteria — [Cucumber](https://cucumber.io/docs/gherkin/reference/)

### Inferences
**Suggested "Ready to hand to the agency" guidelines (5 items, one page). An agent checks them and flags gaps; it does not block.**
1. **Outcome and appetite:** one sentence on the user-visible outcome, plus a time or money budget (Shape Up appetite).
2. **Rules referenced, not restated:** every business rule involved is cited by playbook section or rule ID. No numbers are copied into the brief.
3. **Acceptance examples:** 1–3 Given/When/Then examples per rule, including at least one failure or timeout path.
4. **Seams named:** each external system or human handoff touched is listed, with its trigger, data, state change and failure behaviour (handoff template, Q1).
5. **Non-negotiables checked:** the brief does not create any path that skips owner approval (project CLAUDE.md), and rabbit holes and no-gos are listed.

**Hard gate items (because they involve an outside party, per Cohn's own exception):** items 2 and 5. The agency must not start work that restates rules or bypasses approval.

**Minimal Definition of Done (always applied):** acceptance examples pass; rule values are loaded from the source-of-truth file (grep check, Q4); the trace line is updated (Q3); an ADR is written if a hard-to-reverse decision was made; the owner has seen it working on a real phone or in the simulator.

**Signals that the gate has become bureaucracy (stop and trim):** the checklist is over one page; items require "complete" designs; work waits on the gate more often than on actual unknowns; nobody can name a defect the gate prevented.

### Gaps
- No empirical research was found on DoR effectiveness, for or against. Both Cohn's critique and DoR advocacy are opinion.
- No published guidance was found specifically on readiness for owner-operated microbusinesses using agencies. The list above is inference.

---

## Q3. Minimal practical traceability and impact analysis when a business rule changes

### Takeaway
Keep one short trace line per rule: **rule ID → origin (who and when) → process step → code location → test**. Keep it in the repo next to the rules (docs-as-code), and make the test name carry the rule ID. Gotel & Finkelstein's key finding is that the *backward* link to the origin is what usually gets lost, so record who changed the rule, when and why. When a rule changes, grep for the rule ID to get the impact set. Decide whether existing records keep their old value. Write an ADR only if the change alters design.

### Cited Findings
- Traceability failures mostly stem from inadequate pre-requirements-specification traceability (the origin of a requirement), based on empirical work with 100+ practitioners — [Gotel & Finkelstein 1994, UCL Discovery](https://discovery.ucl.ac.uk/749/)
- ADRs: never rewrite, mark as superseded and link to the replacement. Keep them short and in the repo — [Nygard 2011](https://www.cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- Keeping records in source control "remains in sync with the code itself" — [Thoughtworks Radar](https://www.thoughtworks.com/radar/techniques/lightweight-architecture-decision-records)
- Docs-as-code: version control, code review and automated tests for docs — [Write the Docs](https://www.writethedocs.org/guide/docs-as-code/)
- Gherkin's `Rule:` keyword groups the examples that illustrate one business rule, which gives a natural rule-to-test link — [Cucumber](https://cucumber.io/docs/gherkin/reference/)
- Local precedent: the playbook already records origin inline ("Corrected from 70% to 75% by Lukas on 30 October 2026") with a worked example showing the effect. `changing-the-rules.md` states that existing loans keep the terms they were written under — `/home/user/eppic-pawn/docs/playbook.md`, `/home/user/eppic-pawn/docs/changing-the-rules.md`

### Inferences
**Minimal rule-change procedure (agent-executable):**
1. **Identify:** find the rule ID and its playbook section. If the rule has no ID, assign one before changing it.
2. **Origin:** record who changed it, the date and the reason inline in the playbook (the existing pattern) or in git commit messages.
3. **Impact set:** grep the repo for the rule ID, the old literal value (to catch illegal hard-codes), and the rule's natural-language keywords. List the process steps, code, message templates, tests and docs that are touched.
4. **Temporal decision:** decide whether the new value applies to new records only (the current Eppic convention: the rate is stored on the loan) or to existing records too. Write that down.
5. **Examples:** update or add Given/When/Then examples at the boundary (e.g. N$12.50 either side of the 75% line, as the playbook's own worked example does).
6. **Run:** run the tests and the rule loader. Confirm the system reports the value it read (e.g. the existing `/rules` simulator command).
7. **ADR?** Only if the change alters structure or a cross-cutting decision, not for a simple value change.

**Trace line format:** `RULE-EXT-75 | playbook §7 step 3 | origin: Lukas 2026-10-30 (was 70%) | step: extension request | code: <module>:loadRule('extension_ceiling') | tests: extension.feature @RULE-EXT-75`. A single markdown table or a tag convention is enough. Dedicated traceability tools are overkill.

### Gaps
- The Gotel & Finkelstein PDF was not read in full. The pre-RS/post-RS summary relies on search-result summaries and should be checked against the PDF.
- No source was found that quantifies the cost-benefit of lightweight versus formal traceability for tiny teams.

---

## Q4. How teams prevent a business rule (e.g. a percentage deduction) from being hard-coded instead of read from the single source of truth

### Takeaway
Combine **structure** (one owned rules file, loaded at runtime, fail fast if a rule is missing), **verification** (tests that change the source value and expect behaviour to follow; a grep/lint check for known rule literals), and **review** (DoD item plus code review). Keep the externalisation narrow and domain-specific rather than adopting a general rules engine, as Fowler advises. Always store a percentage with its **base** ("% of what"), because prose ambiguity is a leading way rules get mis-transcribed.

### Cited Findings
- DRY: knowledge must have "a single, unambiguous, authoritative representation", and this includes tests and documentation, not only code — [Wikipedia, DRY](https://en.wikipedia.com/wiki/Duplication_is_evil); [Artima 2003](https://www.artima.com/intv/dry.html)
- Fowler: prefer a narrow domain-specific rules mechanism. Avoid chaining. Test with production data. Make rule changes cause "early, visible pain". Business-users-write-rules "rarely works out in practice" — [Fowler 2009](https://martinfowler.com/bliki/RulesEngine.html)
- Decision tables with a Unique hit policy make overlaps detectable, and formal analysis can check gaps and overlaps — [arXiv 1603.07466](https://arxiv.org/pdf/1603.07466); [Camunda](https://docs.camunda.io/docs/components/modeler/dmn/decision-table-hit-policy/)
- Gherkin: Then should assert observable outcomes, not internal state — [Cucumber](https://cucumber.io/docs/gherkin/reference/). Tests that assert a hard-coded expected number duplicate the rule. Tests should derive expected values from the same source, or use boundary examples tied to the rule ID.
- Local precedent: the Eppic agent reads `docs/playbook.md` at start-up, "does not have its own copy of your rules", and "refuses to start rather than guess" if a rule is missing — `/home/user/eppic-pawn/docs/changing-the-rules.md`

### Inferences
**Concrete guard-rails an agent should apply:**
1. **One loader, one accessor:** all rule values come through a single module (e.g. `rules.get('extension_ceiling')`). No other module parses the playbook.
2. **Fail fast:** the loader throws on a missing or unparsable rule and the process refuses to start (already the Eppic pattern).
3. **Typed rule with base and unit:** store `{value: 0.75, unit: "fraction", base: "current_market_value"}`, not just `75`. This prevents confusing the playbook's two 75% bases (current market value versus assessed value).
4. **Mutation test:** in tests, load a modified copy of the rules (e.g. change 29% to 31%) and assert the output changes. A hard-coded value fails this test.
5. **Literal scan in CI or pre-commit:** grep application code, prompts and message templates for current rule literals (e.g. `0.29`, `29%`, `0.75`, `30 days`). Allow-list the rules file and test fixtures. This is crude but cheap. Expect false positives.
6. **No values in LLM prompts or customer copy:** inject values from the loader at render time. Hard-coded numbers in prompt text are a common hidden duplicate (inference; no source found specifically on LLM prompts).
7. **Snapshot onto records:** values that must not change retroactively (the loan rate) are copied onto the record at creation, by design and documented. This is the one legitimate "copy".
8. **DoD and review item:** "No business value appears outside the rules file. Any new rule has an ID, an owner and a base."
9. **Don't infer structure from wording:** when transcribing a prose rule into a table or config, the agent should extract the condition, base, comparison operator (≤ or <), output and owner explicitly. It should ask when any of these is ambiguous, and add a boundary example (the playbook's N$12.50 example is a model).
10. **Avoid a general rules engine:** for a handful of rates, terms and checklists, a parsed markdown or YAML table is enough (Fowler's narrow-context advice). DMN tooling is overkill. The decision-table *format* is not.

### Gaps
- No empirical study was found measuring how often hard-coded business constants cause production defects.
- No authoritative source was found on keeping business values out of LLM system prompts specifically. Point 6 is inference.
- Static-analysis tools for "magic numbers" exist (e.g. common linter rules), but specific tools were not researched or verified in this session.
