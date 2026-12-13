# Measurement, efficiency, post-launch operations and right-sizing: methods a "process engineering" agent skill should apply

Research date: 12 December 2026. Context: Eppic Pawn Shop, Windhoek (owner Lukas + one inspector with no approval authority, a WhatsApp intake agent, a planned valuation website, an outside coding agency). Under the project's CLAUDE.md, every accept/decline and every new figure goes to Lukas. Any method below that would weaken that rule is out of scope, whatever efficiency it promises.

How I sourced this: I searched and fetched primary or near-primary pages where I could (sre.google, dora.dev, lean.org, Kanban University, ASQ, basecamp.com/shapeup, PubMed for the checklist trial, Anthropic's pricing page, RePEc for Little's 1961 paper). Some claims are marked **[background, not re-verified this session]**. Those are standard textbook facts I know but did not fetch in this session. Treat them as needing a check before anyone quotes them. Evidence-strength labels follow the brief: **research-backed / widely practised / opinion**.

---

## Key Question 1: The method catalogue. For each method: what it is, when to use it, when not to, steps, output template, how to verify, common mistakes, source and evidence strength

### Takeaway
The useful core for a 2-person business is small. It is five things: a one-page value stream map with lead time vs. touch time, Little's Law arithmetic, a limited set of funnel metrics with one or two service-level targets, a PDCA loop on a fixed monthly cadence, and short checklists in the style of *The Checklist Manifesto*. The heavier machinery is overkill at this size: DMAIC belt projects, statistical process control, formal SLO error-budget policies, DORA dashboards and multi-level process maps. An agent should mostly borrow their *questions*, not their paperwork.

### Cited Findings

#### A. Speed, cost and measurement

**A1. Value stream mapping (VSM): lead time, process time, activity ratio / process cycle efficiency**
- What it is: LEI's lexicon defines VSM as a diagram of every step in the material and information flows needed to bring a product from order to delivery. *Lead time* is the time one piece takes to move all the way through a process or value stream, from start to finish. *Cycle time* is the time an operator takes to get through all their work elements before repeating them. — [LEI Lexicon: Value Stream Mapping](https://www.lean.org/lexicon/value-stream-mapping)
- Current-state vs. future-state: LEI says the main reason for a future-state map is to visualise the improved value stream. — [LEI Lexicon: future state map](https://lean.org/lexicon/future-state-map/)
- Caution from inside the lean community: Michael Ballé (LEI Lean Post) argues that using VSM to measure "efficiency" can mislead. Comparing total processing time against production lead time gives a ratio, but the strategic question is "how do we get one more product into the same facility without increasing our lead time?" — [LEI Lean Post, Ballé](https://www.lean.org/the-lean-post/articles/ive-been-improving-process-efficiency-for-years-with-value-stream-mapping-why-did-you-write-that-it-is-misleading/)
- Definitions conflict: a Miro explainer defines cycle time as available time ÷ demand. That is actually *takt time*, and it contradicts LEI. Prefer LEI's definitions. — [Miro: what is lead time](https://miro.com/value-stream-mapping/what-is-lead-time/) vs. [LEI Lexicon](https://www.lean.org/lexicon/value-stream-mapping)
- Primary source: Mike Rother & John Shook, *Learning to See* (Lean Enterprise Institute, 1998). **[background, not re-verified this session; old (1998) but still the canonical VSM text]**
- Process cycle efficiency (PCE) = value-added time ÷ total lead time, also called the activity ratio or flow efficiency. **[background, not re-verified; commonly attributed to Lean Six Sigma literature (e.g. Michael George, 2002). I found no primary source for the often-quoted "typical PCE < 10%" figure, so it is listed under Gaps.]**
- Evidence strength: **widely practised**. It is a case-based method with no controlled trials that I found.

**A2. DOWNTIME (the eight wastes)**
- DOWNTIME = Defects, Overproduction, Waiting, Non-utilised talent, Transportation, Inventory, Motion, Extra-processing. It is Taiichi Ohno's seven wastes (Toyota Production System) plus "non-utilised talent". **[background, not re-verified this session. The acronym is a later Western teaching mnemonic, not Ohno's own. I found no single primary author for it.]**
- Evidence strength: **widely practised / opinion**. It is a classification aid, not a measured intervention.

**A3. Theory of Constraints (TOC): the five focusing steps**
- The steps: Identify the constraint → Exploit it (get the most from it) → Subordinate everything else to it → Elevate it (add capacity) → Repeat. When the constraint is "broken", go back to step 1. The trap to avoid is inertia becoming the new constraint. — [TOC Institute: Five Focusing Steps](https://www.tocinstitute.org/five-focusing-steps.html); [Wikipedia: Theory of constraints / POOGI](https://en.wikipedia.com/wiki/POOGI) (secondary)
- Goldratt founded the Avraham Y. Goldratt Institute in 1986 to teach the theory. — [Wikipedia: Theory of constraints](https://en.wikipedia.com/wiki/POOGI) (secondary)
- Primary source: Eliyahu M. Goldratt & Jeff Cox, *The Goal* (1984; later revised editions). **[background, not re-verified; old (1984) but still the canonical text]**
- Evidence strength: **widely practised**. Most published evidence is case studies, and I found no controlled studies in this session.

**A4. Little's Law and queues (WIP, throughput, cycle time)**
- Primary source: John D. C. Little, "A Proof for the Queuing Formula: L = λW", *Operations Research* 9(3):383–387, 1961. It holds when the three means are finite and the processes are stationary. — [RePEc/IDEAS](https://ideas.repec.org/a/inm/oropre/v9y1961i3p383-387.html); [EconPapers](https://econpapers.repec.org/RePEc:inm:oropre:v:9:y:1961:i:3:p:383-387)
- Little's 50-year retrospective (*Operations Research*, 2011) is the best accessible primary discussion of how to apply it in practice. — [Little, "Little's Law as Viewed on Its 50th Anniversary" (PDF)](https://people.cs.umass.edu/~emery/classes/cmpsci691st/readings/OS/Littles-Law-50-Years-Later.pdf)
- In operations form: average WIP = throughput × average cycle time, so cycle time = WIP ÷ throughput. Hopp & Spearman, *Factory Physics* (1st ed. 1996), popularised this form, along with the result that high utilisation inflates queue time non-linearly. **[background, not re-verified this session]**
- Kanban applies the same idea. PMI Disciplined Agile notes that once WIP goes above capacity, system throughput declines. Agile Alliance says WIP limits smooth flow and reduce lead times. — [PMI: controlling WIP](https://www.pmi.org/disciplined-agile/developer/practice-controlling-work-in-process); [Agile Alliance](https://www.agilealliance.org/?p=8027291)
- Evidence strength: **research-backed**. It is a mathematical theorem, but it describes long-run averages and says nothing about individual cases.

**A5. Funnel metrics and north-star metrics**
- I fetched no primary source for "north-star metric" in this session. It is usually attributed to growth practitioners (Sean Ellis; Amplitude's playbook). **[unverified; opinion-level practice]**
- Evidence strength: **opinion / widely practised**.

**A6. Service level indicators and objectives (Google SRE)**
- SLI = a carefully defined quantitative measure of some aspect of the level of service provided. SLO = a target value or range for a service level measured by an SLI, in the form "SLI ≤ target" or "lower ≤ SLI ≤ upper". — [Google SRE Book, ch. 4 "Service Level Objectives"](https://sre.google/sre-book/service-level-objectives?hl=id)
- Error budget = 100% − SLO. Example: a 99.9% success SLO over 3 million requests in four weeks allows 3,000 errors. — [SRE Workbook ch. 2 "Implementing SLOs"](https://sre.google/workbook/implementing-slos/)
- An SLO only becomes a decision tool once the organisation commits to an error-budget policy. Otherwise "SLO compliance will simply be another KPI or reporting metric". — [SRE Workbook ch. 2](https://sre.google/workbook/implementing-slos/)
- Google's SRE-for-IT-operations whitepaper says releases may continue while a service stays within its error budget and are throttled or stopped once the budget is spent. — [Google SRE IT operations whitepaper (PDF)](https://services.google.com/fh/files/misc/sre-it-operations-whitepaper.pdf)
- Choose SLIs that track customer happiness, not internal signals. "Bad SLI: System CPU Load." (This comes from a Google SRE's annotation, not the book text.) — [GitHub SRE cheat sheet](https://github.com/cheat-sheets/site-reliability-engineering-cheat-sheet)
- The book's monitoring chapter recommends four "golden signals": latency, traffic, errors and saturation. It also says pages should be actionable and require human intelligence. **[background, not re-verified this session: SRE Book ch. 6 "Monitoring Distributed Systems", https://sre.google/sre-book/monitoring-distributed-systems/]**
- Primary source: Beyer, Jones, Petoff & Murphy (eds.), *Site Reliability Engineering* (O'Reilly/Google, 2016); *The Site Reliability Workbook* (2018). — [O'Reilly listing](https://oreilly.com/library/view/site-reliability-engineering/9781491929117/)
- Evidence strength: **widely practised**. It is industry practice from Google at scale, not controlled research.

**A7. DORA metrics**
- Current DORA guide (last updated 5 January 2026) groups five metrics.
  - *Throughput*: change lead time (commit to production), deployment frequency, failed deployment recovery time.
  - *Instability*: change fail rate (the share of deployments needing immediate intervention) and deployment rework rate (the share of deployments that are unplanned and triggered by a production incident). — [dora.dev: DORA's software delivery metrics](https://dora.dev/guides/dora-metrics/)
- DORA's own misuse warnings: don't set the metrics as targets (it cites Goodhart's law), don't rely on one metric, don't compare unlike apps or teams, don't compete against other teams, and don't prioritise measuring over improving. — [dora.dev guide](https://dora.dev/guides/dora-metrics/)
- IBM says rework rate was added in 2024. Thoughtworks warns that degrading rework rate is an early sign of risk from unchecked AI-assisted development. — [IBM: DORA metrics](https://www.ibm.com/think/topics/dora-metrics); [Thoughtworks Radar](https://www.thoughtworks.com/en-us/radar/techniques/four-key-metrics) (secondary; the dora.dev page itself does not date the addition)
- Primary research lineage: Forsgren, Humble & Kim, *Accelerate* (2018), plus the annual State of DevOps / DORA reports. **[background, not re-verified this session]**
- Evidence strength: **research-backed**. It rests on large annual surveys, though the surveys are correlational.

**A8. Cost-per-run arithmetic for AI/API calls**
- Anthropic's pricing page (fetched December 2026), per million tokens (MTok), input/output: Claude Opus 5.5 $4/$20; Claude Sonnet 5.5 $2/$10; Claude Haiku 5.5 $0.10/$0.50 for prompts up to 100k tokens ($0.50/$2.50 above that). Cache hits on Opus 5.5 and Sonnet 5.5 cost 0.05× base input. Most other models use 0.1×. A 5-minute cache write costs 1.25× base input and a 1-hour write 2×. The Batch API gives 50% off input and output. Claude 4.7+ models use a tokenizer that produces about 30% more tokens for the same text. — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- Pricing page worked example: 50,000 input + 15,000 output tokens on Opus 5.5 = $0.20 + $0.30. With 40,000 of those inputs as cache reads, the input cost falls to $0.04 + $0.008. — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- Anthropic's own cost advice: start on Opus 5.5, then try lower effort, Sonnet 5.5 or Haiku 5.5, and compare **cost per completed task**. Cost per call is not the right measure. — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- Tool use adds a fixed system-prompt overhead (for example 286 tokens on Opus/Sonnet 5.5) plus the tokens in the tool definitions themselves. — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- Evidence strength: **factual (vendor price list)**. Prices change, so the agent must read them at runtime, in the same spirit as the playbook rule.

#### B. Running a process after launch

**B1. PDCA / PDSA (Shewhart, Deming)**
- In DMAIC, improvements are often tested with PDCA cycles. ASQ publishes material connecting PDCA to DMAIC, lean and ISO 9001. — [ASQ DMAIC](https://asq.org/quality-resources/dmaic); [CSU Ohio Pressbooks, Applying Lean Six Sigma ch. 6](https://pressbooks.ulib.csuohio.edu/applyingleansixsigmaoe/chapter/chapter-6-the-dmaic-methodology/)
- The cycle originates with Walter Shewhart (1939). W. Edwards Deming later preferred "PDSA" (Study rather than Check) to stress learning from a prediction. **[background, not re-verified this session; old material]**
- Evidence strength: **widely practised**. Evaluations in healthcare QI show mixed fidelity of use. **[background, not re-verified]**

**B2. DMAIC, SIPOC, control plans**
- ASQ calls DMAIC a structured problem-solving method for improving existing processes that miss performance standards or customer expectations. Its Control phase covers mistake-proofing, long-term measurement and reaction plans. — [ASQ: DMAIC](https://asq.org/quality-resources/dmaic)
- The tools ASQ lists for the Control phase are the control plan, statistical process control, 5S and mistake-proofing. — [ASQ DMAIC Process handout (PDF)](https://asq.org/-/media/public/wqm/ASQ-DMAIC-Process.pdf)
- SIPOC (Suppliers, Inputs, Process, Outputs, Customers) is a high-level process map used in the Define phase. — [CSU Ohio Pressbooks](https://pressbooks.ulib.csuohio.edu/applyingleansixsigmaoe/chapter/chapter-6-the-dmaic-methodology/); [Wikipedia: DMAIC](https://Www.Wikipedia.org/wiki/DMAIC) (secondary)
- Evidence strength: **widely practised**. Full DMAIC is heavy and designed for organisations with statistical staff.

**B3. Checklists (Gawande; WHO Surgical Safety Checklist)**
- Haynes et al., *NEJM* 2009. This was a prospective before/after study across 8 hospitals with 7,688 patients (3,733 before, 3,955 after) using a 19-item checklist. Deaths fell from 1.5% to 0.8% (P=0.003). Inpatient complications fell from 11.0% to 7.0% (P<0.001). — [PubMed 19144931](https://pubmed.ncbi.nlm.nih.gov/19144931/); [Harvard Gazette 2009](https://news.harvard.edu/gazette/story/2009/01/surgical-safety-checklist-drops-deaths-and-complications-by-more-than-one-third/)
- Caveat: this was an uncontrolled before/after design, and a randomised trial is unlikely because the checklist was adopted quickly. — [PMC commentary](https://pmc.ncbi.nlm.nih.gov/articles/PMC2810011)
- Popular source: Atul Gawande, *The Checklist Manifesto* (2009). It covers short checklists (roughly 5–9 items per pause point), READ-DO vs. DO-CONFIRM styles, and testing them in real use. **[background, not re-verified this session]**
- Evidence strength: **research-backed in surgery**. Moderate quality, and transferring the result to retail or pawn operations is an inference.

**B4. Runbooks, monitoring and alerting, postmortems (SRE)**
- Alerting should be tied to SLOs and to what users experience. — [SRE Workbook ch. 2](https://sre.google/workbook/implementing-slos/)
- Pages must be actionable, and runbooks/playbooks cut mean time to repair. Postmortems should be blameless. **[background, not re-verified this session: SRE Book chs. 6, 11 and 15]**
- Evidence strength: **widely practised**.

**B5. Kaizen**
- I fetched no primary kaizen source in this session. Masaaki Imai, *Kaizen* (1986), is the usual citation. **[background, not re-verified; old]**
- Evidence strength: **widely practised**.

#### C. Right-sizing for teams of 1–5

**C1. Kanban Method (David J. Anderson) and personal kanban**
- Kanban University bases the method on Anderson's 2010 book. Its three core general practices are visualise, limit WIP and manage flow. "It is the WIP limit that ultimately stimulates conversations about process problems." The official guide's six practices add explicit policies, feedback loops and collaborative improvement. — [Kanban University principles](https://kanban.university/principles/); [Official Kanban Guide (PDF)](https://kanban.university/wp-content/uploads/2023/04/The-Official-Kanban-Guide_A4.pdf)
- Kanban University says there is no single right adoption and that it depends on context. Pull criteria, WIP limits and classes of service are policies to make visible. — [Kanban University guide](https://kanban.university/kanban-guide/)
- Origins: Anderson's 2004 Microsoft project and his 2006–07 work at Corbis. — [Agile Alliance](https://www.agilealliance.org/?p=8027291)
- Some secondary sources give starting WIP limits such as "1–2 items per person". These are not Kanban University guidance. — [Umbrex summary](https://umbrex.com/resources/frameworks/organization-frameworks/kanban-method/) (flagged as non-official)
- Personal Kanban: Jim Benson & Tonianne DeMaria Barry, *Personal Kanban* (2011). Its two rules are "visualise your work" and "limit your WIP". **[background, not re-verified this session]**
- Evidence strength: **widely practised**. The WIP–lead-time link rests on Little's Law. The method's wider claims rest on case studies.

**C2. Shape Up (Basecamp/37signals, Ryan Singer, 2019)**
- It runs six-week cycles followed by a two-week cool-down for bugs and small tasks. Basecamp rejected two-week sprints as too costly in planning overhead. — [Shape Up ch. 1 / appendices](https://basecamp.com/shapeup/0.3-chapter-01); [Shape Up appendix](https://basecamp.com/shapeup/4.1-appendix-02)
- *Appetite* means the time you are willing to spend, set before the solution is designed. That is fixed time with variable scope. A small senior group does the "shaping" in parallel with the builders. — [Shape Up ch. 8](https://basecamp.com/shapeup/2.2-chapter-08)
- Batches: a small batch is 1–2 weeks and a big batch is 6 weeks. Teams are typically 2–3 people (secondary). — [Rework summary](https://resources.rework.com/vi/libraries/project-management/shape-up-method) (secondary)
- Basecamp offers a "one six-week experiment" option for adopting it. — [Shape Up appendix 03](https://basecamp.com/shapeup/4.2-appendix-03)
- Evidence strength: **opinion / widely practised** (one company's method).

**C3. The E-Myth: the owner as bottleneck (Michael E. Gerber)**
- Central message: work *on* the business, not just *in* it. Treat the business as a "franchise prototype", a model for copies that "looks, acts and feels in a clearly definable way, apart from me". — [E-Myth: work on it, not just in it](https://www.emyth.com/inside/work-on-it-not-just-in-it); [Hey World summary](https://world.hey.com/akshay.khot/the-e-myth-revisited-7e246515) (secondary)
- Gerber's practical test is whether the business can run in your absence, and if not, what it would take. — [Inc., Gerber: "Can you step away?"](https://www.inc.com/michael-gerber/test-of-a-true-entrepreneur-can-you-step-away.html)
- Critique: the turnkey and identical-output idea fits format franchises better than service businesses. — [Square community book club](https://community.squareup.com/t5/Square-Readers-Book-Club/The-E-Myth-Turn-Key-Business-Model/m-p/731702) (opinion)
- Primary source: Gerber, *The E-Myth Revisited* (HarperCollins, 1995; original *The E-Myth* 1986). **[background on dates, not re-verified; old]**
- Evidence strength: **opinion** (practitioner book, no controlled evidence).

**C4. Evidence on formalisation and process overhead in small firms**
- Dimitratos et al. (2011) studied 528 SMEs across four countries and found that formalisation and decentralisation had a positive effect on international performance. — [Emerald chapter (PDF)](https://www.emerald.com/books/edited-volume/chapter-pdf/8869956/s1745-8862_2011_0000006006.pdf)
- A Warwick PhD thesis (Ziaeiardekani, 2023) found that growing SMEs outgrow informal processes. It recommends combining formal and informal mechanisms rather than adopting a comprehensive formal system. — [WRAP Warwick](https://wrap.warwick.ac.uk/185064)
- SMEs depend heavily on tacit know-how that rarely gets written down (2025 proof-of-concept on AI-assisted documentation, not an impact study). — [arXiv 2512.05122](https://arxiv.org/pdf/2512.05122)
- Evidence strength: **research-backed but mixed and correlational**. I found no study that quantifies documentation overhead against benefit in micro-firms of 1–5 people.

### Inferences
These are an agent-ready method card for each item: when to use, when not, steps, output template, a verification check and common mistakes. They are my synthesis from the cited material and are not quoted from any source.

**VSM (lite)**
- *Use:* any customer-facing process where the complaint is "slow" (for example, enquiry → offer).
- *Don't:* map processes that run under about 10 times a month, or produce multi-page maps.
- *Steps:* (1) Name the start and end trigger (for example "first WhatsApp message" to "offer sent"). (2) List the steps with their actor (customer / agent / inspector / Lukas). (3) For each step record touch time and the wait before it. (4) Sum them: Lead time = Σ(waits + touch), PCE = Σ touch ÷ lead time. (5) Mark the biggest wait. (6) Draw a future state that removes the waits, not just the steps.
- *Template:* a table with columns `step | actor | touch time | wait before | value-add? (Y/N/required-NVA) | handoff? | data source`. Add a footer with lead time, PCE, number of handoffs and number of Lukas touches.
- *Verify:* every row has a measured or explicitly estimated time with its source, and the start and end triggers are timestamps the system actually logs.
- *Mistakes:* mapping the ideal process instead of the observed one, using guessed times, treating Lukas's required approval as "waste to eliminate". It is "required non-value-add" under the CLAUDE.md rule, so you shrink the wait, never the step. Per Ballé, don't chase the PCE ratio for its own sake.

**DOWNTIME**
- *Use* it as a checklist prompt during a walk-through of each step: "which of the 8 is here?"
- *Don't* turn it into a scoring exercise.
- *Pawn-specific examples:* Waiting (customer waits for Lukas's reply); Extra-processing (asking for information the customer already sent); Defects (wrong valuation category, a contract re-typed); Non-utilised talent (the inspector could pre-fill condition checks); Motion (Lukas switching between WhatsApp threads).
- *Verify:* each identified waste is linked to a specific step and a measurable symptom.

**TOC five steps on owner time**
- *Use:* when one person's capacity limits throughput, which is almost always the owner in a micro-business.
- *Steps applied to Lukas:*
  - Identify: Lukas's approval turnaround.
  - Exploit: send him complete, pre-screened cases in one message with one-tap reply options, so none of his time goes on chasing missing photos.
  - Subordinate: the agent and inspector only escalate cases that are checklist-complete, and they batch where the playbook allows.
  - Elevate: the category-clearance route already in CLAUDE.md (estimates shown directly only for categories Lukas has signed off), and delegating *non-approval* work to the inspector. Never elevate by removing his approval.
  - Repeat: re-check monthly whether the constraint has moved, for example to visit scheduling or contract preparation.
- *Verify:* the audit names one constraint, with data such as median approval wait and the share of total lead time spent waiting on Lukas.
- *Mistake:* optimising non-constraints. For example, making the bot reply faster gains nothing if 90% of lead time is the wait for Lukas.

**Little's Law**
- *Use:* to sanity-check any claim about speed.
- *Steps:* count open items (WIP), count completions per week (throughput), and expect average time in system ≈ WIP ÷ throughput. If measured lead time disagrees badly, the data is wrong or the process is not in steady state.
- *Worked example (hypothetical numbers):* 12 open enquiries and 4 offers closed per day imply about 3 days average time to offer. Cutting open WIP, for example by closing stale enquiries after the playbook's wait, cuts average lead time even if nobody works faster.
- *Don't* use it on tiny samples (a few items per week) without a caveat, because it is a long-run average.

**Funnel and north star**
- See KQ2 for the minimum set.
- *Mistake:* vanity counts (messages sent) instead of stage conversions and stage times.
- Pick one north-star metric only if it reflects value to both customer and business, for example weekly *contracts signed* or *loan book value redeemed*. A pawn shop's real outcome includes redemption vs. forfeit, not just loans issued.

**SLIs/SLOs (lite)**
- *Use:* for two or three customer-visible promises:
  1. "Customer gets a first reply within X."
  2. "Lukas's decision reaches the customer within the playbook wait."
  3. "WhatsApp webhook availability."
- *Don't:* write an error-budget policy or burn-rate alerts for a 2-person shop. That is **overkill**. Keep the concept: a target, a measurement window, and an agreed action when it is missed. The workbook warns that without an agreed action an SLO is "just another KPI".
- *Template:* `SLI (definition + data source) | SLO target | window | owner | what we do if missed`.
- *Verify:* the SLI is computable from logged timestamps, and the SLO's numeric target lives in docs/playbook.md, not in code (consistent with CLAUDE.md).

**DORA**
- For the outside coding agency only, and only lightly: record each deploy, and record whether it needed an immediate fix (change fail rate) or was an unplanned hotfix (rework rate).
- Full DORA dashboards are **overkill**. DORA itself warns against using its metrics as targets or comparing across teams, so never use them to "grade" the agency.
- *Useful check for AI-assisted agency work:* a rising rework rate is an early warning (Thoughtworks).

**Cost per run**
- *Steps:*
  - Cost per call = (uncached input × in-price + cache writes × 1.25 × in-price + cache reads × cache multiplier × in-price + output × out-price) ÷ 10^6.
  - Cost per conversation = Σ calls.
  - **Cost per completed outcome** = total spend ÷ outcomes (offers sent, contracts signed).
  - Add messaging-channel fees and hosting.
- *Illustrative estimate (assumptions, not measurements):* one intake turn on Sonnet 5.5 with 6,000 input tokens (5,000 of them a cached system prompt plus playbook extract) and 400 output tokens costs 1,000×$2/M + 5,000×$0.10/M + 400×$10/M ≈ $0.0065. Uncached it would be about $0.016. Eight such turns per enquiry come to roughly $0.05–$0.13 of model cost per enquiry. That is likely negligible next to staff time, and it is a reason not to over-optimise model cost before measuring it.
- *Verify:* the numbers come from logged `usage` fields and a price table read at runtime, not hard-coded.
- *Mistakes:* forgetting the 4.7+ tokenizer (about 30% more tokens), retries, tool-definition overhead and image tokens for item photos.

**PDCA**
- *Use:* as the default post-launch loop. Plan = one change plus a predicted effect on one metric. Do = run it for a fixed window. Check = compare against the prediction. Act = adopt, adapt or abandon, and update the playbook or SOP.
- *Template:* `date | problem (metric + baseline) | change | prediction | window | result | decision | doc updated (link)`.
- *Verify:* every change has a prediction written *before* the result, and every "adopt" links to a doc diff.
- *Mistake:* making several changes at once, so the cause is unknowable.

**DMAIC, SIPOC, control plan**
- Full DMAIC (belts, charters, statistical tests) is **overkill**. Keep these pieces:
  - A one-page **SIPOC** per process, written at the top of each `docs/processes/0x-*.md` file.
  - A **control plan lite**: for each key step, `what can go wrong | how we detect it (metric/alert) | who reacts | reaction`.
  - **Mistake-proofing**. In software this means validation that makes the wrong path impossible. Example: the system cannot send a figure to the customer without Lukas's recorded reply. That is a poka-yoke for the non-negotiable rule.
- SPC control charts need volume. Skip them until there are dozens of enquiries per week.

**Checklists**
- *Use:* for high-stakes, low-frequency, easy-to-forget steps: the per-category fraud and condition screening (playbook section 5), contract signing and forfeit-to-sale.
- *Rules:*
  - 5–9 items per pause point.
  - DO-CONFIRM for experienced staff, READ-DO for rare tasks.
  - Test on real cases with the inspector.
- *Verify:* the checklist is used (completion logged per item or case), not just written.

**Runbooks and monitoring**
- One page per known failure (webhook down, Lukas unreachable, wrong figure sent).
- Alert only on customer-impacting symptoms, and send alerts to a channel someone actually reads (Lukas's WhatsApp or the agency).
- After any incident, write a blameless note of 5 lines and update the runbook.

**Kanban / personal kanban**
- *Use:* one board for the shop's live cases (columns roughly following the funnel stages) and one for the agency backlog.
- *WIP limits:* start low and adjust. For example, cap "awaiting Lukas" so a pile-up is visible. The WhatsApp agent can generate this view from its database instead of anyone keeping a manual board.
- *Don't:* add classes of service, swimlanes and metrics dashboards at this size.

**Shape Up**
- *Use:* for managing the outside agency. Set an appetite (fixed budget and time) per feature, give a shaped pitch with a rough solution and named no-gos, and let scope flex.
- *Don't:* use it for daily shop operations. It is a product-development method.
- The **cool-down idea** is valuable: reserve time after each build for fixes and doc updates.

**E-Myth**
- *Use:* as the lens for the question "which of Lukas's tasks need *Lukas*?" Approvals do, permanently, by rule. Photo chasing, scheduling, contract drafting and reminders do not.
- *Don't:* aim for a turnkey business that runs without the owner. In this business the owner's judgement is the product, and approval must stay with him.

### Gaps
- No primary source fetched for the DOWNTIME acronym's origin, for the "PCE typically < 10%" claim, for north-star metrics, for kaizen (Imai) or for Shewhart/Deming dates. These are marked as background.
- I did not fetch the SRE Book's monitoring chapter, so the "four golden signals" and "actionable pages" claims are unverified this session.
- *Learning to See*, *The Goal*, *Factory Physics*, *The Checklist Manifesto* and *The E-Myth Revisited* were not read directly. Claims about them are from background knowledge or secondary summaries.
- Messaging fees (WhatsApp Business / Meta per-message pricing for Namibia) were not researched, so the cost-per-enquiry figure covers model cost only.
- No controlled evidence was found for Kanban, Shape Up, kaizen or E-Myth outcomes.

---

## Key Question 2: What is the minimum measurement set a tiny business should define for a customer process (enquiry → offer → visit → contract)?

### Takeaway
About six to eight numbers, all computable from timestamps the WhatsApp agent already logs. They cover volume and conversion at each stage, time between stages (with Lukas's approval wait split out as the constraint), a quality check on AI suggestions (how often Lukas adjusts them), drop-off reasons, the downstream outcome (redeemed vs. forfeited), and cost per completed outcome. One or two of the time measures become SLOs, with the target value held in docs/playbook.md.

### Cited Findings
- SLIs should measure what the customer experiences, not internal load. — [Google SRE Book ch. 4](https://sre.google/sre-book/service-level-objectives?hl=id); [SRE cheat sheet annotation](https://github.com/cheat-sheets/site-reliability-engineering-cheat-sheet)
- An SLO needs an agreed action when it is missed, or it is "just another KPI". — [SRE Workbook ch. 2](https://sre.google/workbook/implementing-slos/)
- Use several metrics that pull against each other, not one. Don't turn metrics into mandated targets (Goodhart). — [dora.dev](https://dora.dev/guides/dora-metrics/)
- Lead time (start to finish for one unit) is the core flow measure in VSM. — [LEI Lexicon](https://www.lean.org/lexicon/value-stream-mapping)
- WIP, throughput and cycle time are linked (L = λW), so measuring two of them gives the third and acts as a data check. — [Little 1961 via RePEc](https://ideas.repec.org/a/inm/oropre/v9y1961i3p383-387.html)
- Compare AI cost on a per-completed-task basis. — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- The project's own playbook defines a wait after which, if Lukas has not answered, the customer is told the team will send the figure on WhatsApp. That makes Lukas's response time a natural SLI. — `docs/playbook.md` and CLAUDE.md (project files, read locally)

### Inferences
Proposed minimum set. Each item is computed weekly from the agent's own logs, with no manual entry:

| # | Metric | Definition | Why |
|---|---|---|---|
| 1 | Stage counts and conversion | Enquiries → screened-complete → offer sent → visit booked → visit attended → contract signed. Report the count at each stage and the % converting to the next. | Shows where customers drop off. |
| 2 | Time to first reply (SLI) | Customer's first message to the agent's first meaningful reply. | Customer-visible. Should be near-instant with the bot, so it mainly catches outages. |
| 3 | Lukas decision time (SLI and constraint) | Escalation sent to Lukas to his reply received. Report the median and the share answered within the playbook wait. | This is the designed bottleneck. The target comes from the playbook. |
| 4 | Enquiry-to-offer lead time and offer-to-contract lead time | Medians, plus a count of open items older than N days (WIP ageing). | Flow. WIP ageing catches stalls that medians hide. |
| 5 | Suggestion accuracy | Share of AI estimates Lukas approved unchanged / adjusted / declined, and the average adjustment %, per category. | This is the evidence Lukas needs to clear a category under the CLAUDE.md rule. |
| 6 | Drop-off reasons | A coded reason at each exit: price too low, item failed screening, no-show, ghosted. | Turns conversion numbers into actions. |
| 7 | Outcome | Of signed contracts: redeemed / renewed / forfeited, and loss on forfeited sales. | The real business result. Prevents optimising for volume at the expense of loan quality. |
| 8 | Cost per signed contract | (Model + messaging + hosting spend) ÷ contracts signed. | Keeps the automation honest. Probably small, so check it monthly, not weekly. |

- One candidate north star: **contracts signed per week**, read alongside #7 (redemption rate) so volume doesn't override quality.
- **Overkill to skip:** cohort analysis, multi-touch attribution, real-time dashboards and statistical significance testing at this volume. A weekly auto-generated WhatsApp or text summary to Lukas is enough.
- Agent verification check: every metric has a definition, a data source (a log field), an owner, and for SLOs a target held in the playbook rather than in code.

### Gaps
- No published benchmark for pawn-shop funnel conversion or approval times was found (none searched in depth). Baselines must come from the shop's own first 4–8 weeks of data.
- I found no source specifying a "minimum metric set" for micro-businesses. The list above is synthesis.

---

## Key Question 3: How should a process audit tell real step reduction apart from merely reordering steps?

### Takeaway
Count and time the things that cost something: touch time, waits, handoffs, decisions, and data re-entry, all by actor. Then compare before and after on lead time and total touch effort. Moving a step earlier, parallelising it, or moving it to the customer or to software can be good. But it is reordering or relocation, not elimination, and the audit must label it that way and check that the cost wasn't just shifted.

### Cited Findings
- VSM separates per-step work time (cycle time) from total lead time. Lead time can fall from removing waits, while work content stays the same. — [LEI Lexicon](https://www.lean.org/lexicon/value-stream-mapping)
- Ballé warns that the processing-time vs. lead-time ratio can mislead if treated as the goal. Judge the change by system capacity and lead time. — [LEI Lean Post](https://www.lean.org/the-lean-post/articles/ive-been-improving-process-efficiency-for-years-with-value-stream-mapping-why-did-you-write-that-it-is-misleading/)
- TOC: improving a non-constraint does not improve system throughput. Only changes at, or subordinated to, the constraint count. — [TOC Institute](https://www.tocinstitute.org/five-focusing-steps.html)
- Little's Law: lowering WIP lowers average cycle time at constant throughput, so a "faster" process may just be one with fewer items in flight. — [Little 1961](https://ideas.repec.org/a/inm/oropre/v9y1961i3p383-387.html)
- The industrial-engineering ECRS heuristic ranks change types: Eliminate > Combine > Rearrange > Simplify. **[background, not re-verified this session]**

### Inferences
Audit protocol for the agent:
1. Build before and after step tables with identical columns: `actor | touch time | wait | handoff Y/N | decision Y/N | data entered/re-entered`.
2. Classify each change with one ECRS-style label:
   - **Eliminated**: the work no longer happens anywhere.
   - **Combined**: two touches become one.
   - **Automated / relocated**: the work still happens, but a different actor does it (software, customer, inspector).
   - **Reordered**: same work, different sequence.
   - **Parallelised**: same work, overlapping in time.
   - **Simplified**: less touch time per step.
3. Report each delta separately:
   - Δ total touch time across *all* actors, including the customer.
   - Δ lead time.
   - Δ handoffs.
   - Δ Lukas touches.
   - Δ customer effort (messages and fields the customer must send).
   Only "eliminated" and "combined" reduce total work. Reordering and parallelising can cut lead time with work unchanged. Relocating to the customer shifts cost and can hurt conversion. Example: CLAUDE.md requires the phone number to be collected *before* the check. That is a deliberate reorder for reliability, not a reduction.
4. Apply a constraint test: does the change reduce time or load at the constraint (Lukas's decision wait)? If not, label it "local improvement, no system effect expected".
5. Apply a rule-preservation test: confirm that no "reduction" removes or bypasses Lukas's approval, the verification banner or the category-clearance rule. Flag any such change as **invalid** regardless of the savings. Approval is classified as required non-value-add.
6. Verify the claim with data. Predict the lead-time change before go-live, then measure it for 2–4 weeks (PDCA). A step count falling while median lead time and touch time stay flat is evidence of relabelling, not reduction.
7. Common audit mistakes:
   - Counting boxes instead of time.
   - Merging two steps on paper while the same work remains.
   - Ignoring work pushed onto the customer or the inspector.
   - Ignoring rework loops, such as "send another photo". Count loop frequency, because one loop often costs more than the steps removed.

### Gaps
- I found no published audit standard that formally defines "step reduction vs. reordering". The protocol above is synthesis from VSM, TOC and ECRS.
- ECRS attribution and date were not verified this session.

---

## Key Question 4: What keeps SOPs and runbooks useful and current for a 2-person business?

### Takeaway
Write very little: short checklists at the real pause points, not manuals. Keep them where the work happens (the repo and process docs, and the agent's prompts that read from the playbook). Trigger updates from events (an incident, a rule change, a PDCA "adopt") rather than a calendar alone. Give each one a named owner and a last-checked date. Test them by having the inspector run them unaided. Delete anything that hasn't been used.

### Cited Findings
- Short, focused checklists improved outcomes in a multi-site study (19 items, split across three pause points). — [Haynes et al. 2009, PubMed](https://pubmed.ncbi.nlm.nih.gov/19144931/)
- SMEs rely on tacit know-how that rarely gets documented. — [arXiv 2512.05122](https://arxiv.org/pdf/2512.05122)
- Growing SMEs do best with a mix of formal and informal mechanisms rather than comprehensive formal systems. — [Warwick thesis 2023](https://wrap.warwick.ac.uk/185064)
- Formalisation correlated positively with performance in a 528-SME sample. — [Dimitratos et al. 2011](https://www.emerald.com/books/edited-volume/chapter-pdf/8869956/s1745-8862_2011_0000006006.pdf)
- Kanban treats explicit policies and feedback loops as core practices, and stresses that adoption depends on context. — [Official Kanban Guide](https://kanban.university/wp-content/uploads/2023/04/The-Official-Kanban-Guide_A4.pdf); [Kanban University](https://kanban.university/kanban-guide/)
- Shape Up's cool-down reserves time after each cycle for fixes and small tasks. Basecamp chose this partly to avoid planning overhead. — [Shape Up](https://basecamp.com/shapeup/0.3-chapter-01)
- DMAIC's Control phase requires reaction plans and long-term measurement, so procedures stay tied to signals. — [ASQ DMAIC](https://asq.org/quality-resources/dmaic)
- Gerber's test: can the business function without the owner for a given task? — [Inc., Gerber](https://www.inc.com/michael-gerber/test-of-a-true-entrepreneur-can-you-step-away.html)

### Inferences
Practices an agent should check for, or create:
1. **One source of truth.** Business rules live only in `docs/playbook.md`. SOPs *link* to playbook sections instead of restating numbers, which is already a CLAUDE.md rule. An SOP that copies a rate or wait time is an audit finding.
2. **Minimal format.** Each SOP or runbook fits on one screen and contains:
   - a header with purpose, trigger, owner and last-checked date;
   - 5–9 steps or check items;
   - the "what if it fails" line;
   - a link to the relevant playbook section.
   The repo already has `docs/processes/TEMPLATE.md` and `docs/when-something-breaks.md`. Extend those rather than adding new document types.
3. **Event-triggered review.** Update the relevant SOP whenever:
   - an incident happens (5-line blameless note, then a runbook edit);
   - Lukas changes a playbook rule (`docs/changing-the-rules.md`);
   - a PDCA cycle ends in "adopt";
   - the agency ships a change touching that step.
   Add a light calendar backstop: a quarterly 30-minute skim for the stale-date check.
4. **Usage test.** The inspector runs the SOP on a real case without help. Every question they ask becomes an edit. Unused SOPs (not opened or run in about six months) are archived. Fewer, used documents beat a complete, unused set.
5. **Docs-as-code.** SOPs live in git, next to the code the agency changes. Agency pull requests that change a customer-facing step must update the matching `docs/processes/` file, which is a review checklist item.
6. **Embed the checklist in the tool.** Where possible the WhatsApp agent *enforces* the checklist (it won't escalate until the category's screening items are captured). That is mistake-proofing, and it beats a paper SOP that relies on memory.
7. **Review cadence sized for two people:**
   - weekly 10 minutes on the auto-generated metrics summary (KQ2);
   - monthly 30 minutes of PDCA review: choose at most one change, check last month's;
   - quarterly SOP skim and a re-check of where the constraint now sits.
   Anything heavier, such as daily stand-ups, formal management reviews or audit committees, is **overkill**.
8. **Agent verification checks:**
   - every SOP has an owner and a date under 6 months old;
   - no SOP contains a hard-coded rate or term;
   - each runbook maps to a monitored symptom;
   - each PDCA "adopt" has a matching doc diff.

### Gaps
- I found no empirical study of SOP or runbook staleness, or of review-cadence effectiveness, in micro-businesses.
- *The Checklist Manifesto*'s specific design guidance (5–9 items, READ-DO vs. DO-CONFIRM) was not re-verified from the book this session.
- Whether the WHO checklist evidence transfers to retail or pawn operations is untested. It is an inference by analogy only.
