# Business-plan and marketing-campaign methods for a "process engineering" agent skill

Scope: methods an AI agent should apply when designing or auditing a business plan or a marketing campaign end to end, and how they connect to process design. Context: Eppic Pawn Shop, Windhoek (owner plus one staff, WhatsApp-first intake, every money and acceptance decision approved by the owner). Researched 12 December 2026.

How to read this file:
- Claims with a link were checked in this session, at the source or from a search summary of it. Where only a secondary summary was seen, the line says so.
- Method steps, templates and formulas that come from general practitioner knowledge, and that I did not check against a source this session, sit under **Inferences**, marked "(standard practice, not verified this session)". The report writer should treat them as reasonable defaults, not as cited facts.
- Evidence labels: **research-backed** (RCT or meta-analysis), **widely practised** (common in practitioner literature, no outcome evidence), **opinion** (one author's framework).
- Several fetches failed (leanstack.com/lean-canvas returned 404; smartinsights.com and cepr.org returned 403). Content for Lean Canvas, RACE and SOSTAC therefore comes from search summaries and secondary pages, not the primary pages. See Gaps.

---

## Q1. For each method: what it is, when to use it and when not, steps, output template, how an agent can verify it was done, common mistakes, primary source, evidence strength

### Takeaway
The most rigorous evidence found, from RCTs with 116 and then 759 firms, says what improves outcomes is the **hypothesis-testing discipline**: state a theory, derive testable predictions, test them, then decide to continue, pivot or stop. Filling in a canvas does not do this by itself. In the 759-firm replication, **both** treatment and control groups used the Business Model Canvas. Only the treated group was pushed to articulate causal logic and testable hypotheses, and only that group showed more terminations of bad ideas, more focused pivots and higher revenue. An agent skill should therefore treat every canvas or plan as a list of labelled assumptions, each with a test and a decision rule. A completed template does not count as an output.

### Cited Findings

**Evidence base (cross-cutting, research-backed)**
- Camuffo, Cordova, Gambardella & Spina, "A Scientific Approach to Entrepreneurial Decision Making: Evidence from a Randomized Control Trial", *Management Science* (online 8 Aug 2019; issue 2020). An RCT with **116 Italian startups** and 16 data points over about a year. Both arms got 10 training sessions on getting market feedback. Treated startups were taught "to develop frameworks for predicting the performance of their idea and conduct rigorous tests of their hypotheses". Finding: "entrepreneurs who behave like scientists perform better, are more likely to pivot to a different idea, and are not more likely to drop out than the control group in the early stages". The mechanism, per the authors, is that it "reduces the odds of pursuing projects with false positive returns" — [Camuffo et al. 2019/2020, Management Science (PDF via gwern.net)](https://Www.Gwern.net/doc/economics/2019-camuffo.pdf); DOI [10.1287/mnsc.2018.3249](https://pubsonline.informs.org/doi/suppl/10.1287/mnsc.2018.3249)
- Large-scale replication: Camuffo, Gambardella, Messinese, Novelli, Paolucci & Spina, *Strategic Management Journal* 45(6), 2024, pp. 1209–1237. **759 firms across four RCTs** (11,463 data points). Findings: "a positive impact on idea termination", "a nonlinear effect on radical pivots, with treated firms running few over no or repeated pivots", and treated firms "earned EUR 6999.327 more than control firms (p = .030)" in cumulative revenue, which the authors call a small effect because many early-stage firms earned no revenue — [Camuffo et al. 2024, SMJ (open access, Politecnico di Torino repository)](https://iris.polito.it/retrieve/handle/11583/2995828/775581)
- In that replication **both arms were taught the Business Model Canvas**. The control group used it "to develop a general overview of their business and discuss its implications with peers. This is the typical way in which the BMC is taught in MBAs". The treatment group was additionally "nudged to articulate a theory about why the elements included in the BMC would contribute to value creation … and asked to explicitly formulate testable hypotheses" — [Camuffo et al. 2024](https://iris.polito.it/retrieve/handle/11583/2995828/775581)
- Longer-term follow-up: a 2024 *Research Policy* paper (Coali, Gambardella & Novelli; two RCTs, 382 entrepreneurs) reportedly found the early gap in termination rates narrowed over time. Seen only via a search summary, not read — [City, University of London open access PDF](https://openaccess.city.ac.uk/32844/1/1-s2.0-S0048733324000714-main.pdf)
- Brinckmann, Grichnik & Kapsa (2010), "Should entrepreneurs plan or just storm the castle? A meta-analysis on contextual factors impacting the business planning–performance relationship in small firms", *Journal of Business Venturing* 25(1):24–40. Planning generally relates positively to performance, but "contextual factors such as newness of the firms and the cultural environment … significantly impact the relationship". The authors recommend a "concomitant and dynamic approach" combining planning and learning. Seen via abstract and summaries; effect sizes not checked — [RePEc/IDEAS record](https://ideas.repec.org/a/eee/jbvent/v25y2010i1p24-40.html); [Effectuation.org library](https://effectuation.org/publications-library/should-entrepreneurs-plan-or-just-storm-the-castle-a-meta-analysis-on-contextual-factors-impacting-the-business-planning-performance-relationship-in-small-firms)
- A secondary summary of Brinckmann et al. says planning "has more benefits for established firms with data and history". I could not confirm this against the paper — [Emerald, NEJE article](https://www.emerald.com/neje/article/24/1/21/306232/The-road-to-entrepreneurial-success-business-plans)

**1. Lean Canvas and riskiest-assumption testing (Ash Maurya)** — evidence: widely practised. The underlying hypothesis-testing logic is research-backed via Camuffo et al.
- LEANSTACK's diagnostic series has a dedicated step, "Identify Riskiest Assumptions". The canvas is used to find where the riskiest assumptions sit, and there is always one — [LEANSTACK, Lean Canvas Diagnostic part 3](https://app.leanstack.com/articles/the-lean-canvas-diagnostic---part-3-of-7-identify-riskiest-assumptions); [LEANSTACK newsletter version](https://newsletter.leanstack.com/p/the-lean-canvas-diagnostic-3-identify); [LEANSTACK, "On identifying riskiest assumptions"](https://leanstack.com/on-identifying-riskiest-assumptions/)
- Maurya's approach is described as removing the riskiest pieces of the model in order. Seen via interview summary — [Goodreads author blog interview](https://www.goodreads.com/author_blog_posts/18259066-lessons-on-running-lean-with-ash-maurya-interview?tab=book)
- A third-party guide attributes to *Running Lean* this loop: list assumptions, rank by risk, test the riskiest cheaply, update, repeat. It adds that at idea stage the riskiest pair is usually problem plus customer segment. Secondary source, not verified in the book — [Koji, Lean Canvas guide](https://www.koji.so/docs/lean-canvas-guide)
- *Running Lean* is now in a 3rd edition (O'Reilly) — [O'Reilly, Running Lean 3rd ed., ch. 6](https://www.oreilly.com/library/view/running-lean-3rd/9781098108762/ch06.html)

**2. Business Model Canvas (Alexander Osterwalder / Strategyzer)** — evidence: widely practised. On its own it is ritual (see the 2024 RCT control arm).
- The BMC has nine elements: "customer value proposition, customer segments, channels, customer relationships, revenue streams, key resources, key partners, key activities, and cost structure" — [Camuffo et al. 2024](https://iris.polito.it/retrieve/handle/11583/2995828/775581)
- The 2024 RCT shows the BMC taught the standard way, as an overview discussed with peers, was the **control** condition. The gains came from adding causal theory and testable hypotheses on top of it — [Camuffo et al. 2024](https://iris.polito.it/retrieve/handle/11583/2995828/775581)
- A Namibia-specific skill already installed in this environment (`namibia-business-plan`) covers BMC for Namibian funder applications (NYDF, DBN, banks). Use it only if Eppic seeks external funding — (local skill listing; not a web source)

**3. Jobs to be Done (Christensen; Ulwick ODI; Moesta/Switch)** — evidence: widely practised. ODI's statistics are proprietary consultancy claims.
- Christensen, Hall, Dillon & Duncan, "Know Your Customers' 'Jobs to Be Done'", *HBR*, Sept 2016 (reprint R1609D), excerpted from *Competing Against Luck* (2016). The argument is that understanding the "job" a customer hires a product for gets at the causal driver of choice better than correlational data — [Innosight summary](https://www.innosight.com/?p=19201); [strategy+business, "The Jobs to Be Done Theory of Innovation"](https://strategy-business.com/article/The-Jobs-to-Be-Done-Theory-of-Innovation); [Purdue agribusiness summary](https://agribusiness.purdue.edu/?p=11716)
- Innosight's description: identify jobs "poorly performed in customers' lives" and design "products, experiences, and processes around those jobs". Note that this explicitly includes processes — [Innosight](https://www.innosight.com/?p=19201)
- Ulwick's Outcome-Driven Innovation (ODI): customers rate each "desired outcome statement" for importance and satisfaction, and Opportunity = Importance + max(Importance − Satisfaction, 0). The formula weights importance twice as heavily as satisfaction. Outcome statements must be "free from solutions and specifications, free from vague words … stable over time". The primary sources are Ulwick's *What Customers Want* (2005) and HBR 2002; neither was read this session — [Wikipedia, Outcome-Driven Innovation](https://en.wikipedia.org/wiki/Outcome-Driven_Innovation); [Scrum.org, Opportunity scoring](https://www.scrum.org/resources/opportunity-scoring); [Umbrex, Opportunity Scoring](https://umbrex.com/resources/frameworks/product-management-frameworks/opportunity-scoring/)
- Moesta / Switch interviews: no primary source retrieved this session (see Gaps).

**4. Unit economics, cash-flow gap, capacity** — see Inferences for formulas. No primary source was retrieved for the formulas.
- Messaging cost is a real variable cost per funnel state for a WhatsApp-run business. Meta moved the WhatsApp Business Platform to **per-message pricing on 1 July 2025**: marketing templates are always charged per delivered message, and utility templates are free inside an open customer-service window but charged outside it. Meta has announced further pricing changes for service and utility messages dated 1 August 2026 and 1 October 2026. Sources conflict on whether service messages are entirely free or capped by a free monthly tier. Check the current page before modelling — [Meta, Pricing on the WhatsApp Business Platform](https://developers.facebook.com/docs/whatsapp/pricing); [Meta pricing (deprecated page)](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/deprecated/); [Zoho community notice](https://help.zoho.com/portal/es/community/topic/whatsapp-pricing-changes-pay-per-message-starting-july-1-2025)

**5. SOSTAC (PR Smith)** — evidence: widely practised (taught by the CIM). No outcome evidence found.
- Six stages: Situation, Objectives, Strategy, Tactics, Action, Control. Created by PR Smith in the 1990s; SOSTAC is a registered trademark — [Smart Insights, SOSTAC guide](https://www.smartinsights.com/digital-marketing-strategy/sostac-plan-example/); [Businessballs, SOSTAC](https://www.businessballs.com/strategy-innovation/sostac-model-pr-smith-operational-planning/); [CIM, "SOSTAC plans in the AI age"](https://www.cim.co.uk/content-insights/articles/sostac-plans-in-the-ai-age/)
- Practical eCommerce (via search summary) suggests Objectives take about 5% of planning time and Tactics about 30% — [Practical eCommerce](https://www.practicalecommerce.com/?p=889847)
- Smart Insights offers a simplified "Opportunity > Strategy > Action" form and pairs SOSTAC with RACE, presenting its version as an interpretation — [Smart Insights](https://www.smartinsights.com/digital-marketing-strategy/sostac-plan-example/)
- The claim that SOSTAC was "voted Top 3 business models" in a CIM centenary poll comes from promotional course material. Treat it as unverified — [Smart Insights SOSTAC learning path](https://www.smartinsights.com/?p=143959)

**6. RACE (Dave Chaffey / Smart Insights)** — evidence: widely practised, vendor framework.
- Smart Insights' RACE framework (Plan → Reach → Act → Convert → Engage) is positioned as integrating with SOSTAC. The primary RACE page returned 403, so stage definitions were not verified this session — [Smart Insights, SOSTAC + RACE integration](https://www.smartinsights.com/?p=46935)

**7. AARRR pirate metrics (Dave McClure)** — evidence: widely practised.
- Five stages: Acquisition, Activation, Retention, Referral, Revenue. Presented by McClure at Ignite Seattle as "Startup Metrics for Pirates: AARRR!" and in a 2008 Web 2.0 Expo version credited to McClure & Hiten Shah. The commonly cited **2007** origin could not be confirmed from a dated primary deck this session. The earliest dated SlideShare version found was from 2008, and versions continued to 2016 — [Ignite archive (UNT web archive)](https://webarchive.library.unt.edu/dentonfracking/20141206040342/http://igniteshow.com/videos/startup-metrics-pirates-aarrr); [SlideShare, McClure decks](https://www.slideshare.net/slideshow/startup-metrics-for-pirates-presentation/629833); [SlideShare, March 2009](https://www.slideshare.net/slideshow/startup-metrics-for-pirates-march-2009/1179983)
- Revenue is defined as when "users conduct some monetization behavior" (2009 Stanford deck, via summary) — [SlideShare, March 2009](https://www.slideshare.net/slideshow/startup-metrics-for-pirates-march-2009/1179983); [Built In, AARRR](https://builtin.com/growth-hacking/aarrr)

**8. North-star metric (Sean Ellis; popularised by Amplitude)** — evidence: opinion / widely practised.
- Generally credited to Sean Ellis in the early-2010s growth community: one metric that captures the core value the product delivers to customers. Mixpanel calls the "single" metric "mostly rhetorical" and notes complex firms may have several. All sources are vendor blogs; no Ellis primary text was found — [Mixpanel](https://mixpanel.com/blog/north-star-metric/); [Amplitude, good vs bad NSM](https://www.amplitude.com/blog/good-bad-north-star-metric.md); [Amplitude North Star Playbook (SlideShare)](https://www.slideshare.net/slideshow/amplitude-the-north-star-playbook/249846610)

**9. Capacity check and speed-to-lead (campaign → operations)** — evidence: research-backed (an HBR field audit), though details are secondhand.
- Oldroyd, McElheran & Elkington, "The Short Life of Online Sales Leads", *HBR* 89 (2011), p. 28. An audit of 2,241 US companies found most respond too slowly to web leads. A widely repeated finding, seen via summaries, is that firms responding within an hour were far more likely to reach a decision-maker than those taking 24+ hours. **2011 material; US B2B/B2C web leads, not WhatsApp** — [BYU ScholarsArchive record](https://scholarsarchive.byu.edu/facpub/9711); [CBS News summary](https://www.cbsnews.com/news/online-sales-leads-how-long-are-they-hot/); [Medium summary (secondhand quote)](https://medium.com/@SalesLabX/auto-replies-and-the-short-life-of-online-sales-leads-683b4fd4de87)

### Inferences
The method cards below combine the cited material with standard practitioner practice. Steps and templates marked "(std)" are standard practice, not verified this session.

**Method card — Lean Canvas + riskiest-assumption test (RAT)**
- *Use when:* a new offering, segment or channel is uncertain (e.g., Eppic's valuation website, a new item category, a new referral partner).
- *Don't use when:* the business is already running and the question is operational (throughput, error rate). Use process mapping and unit economics instead. Also skip it when funders need a formal plan; the Namibian funder format applies there.
- *Steps (std):* (1) Fill the 9 boxes in under 30 minutes with best guesses. (2) Tag every entry fact, estimate or assumption. (3) Rank the assumptions by how fatal they are if wrong × how uncertain they are. (4) For the top one, write a falsifiable hypothesis with a pass/fail threshold and a deadline. (5) Run the cheapest test. (6) Decide continue, pivot or stop, and record the decision.
- *Output template:* table with columns `assumption | box | label (F/E/A) | risk rank | hypothesis | test | threshold | deadline | result | decision`.
- *Agent verification:* each assumption has a threshold set **before** the test, and a recorded decision follows each result. If every row reads "validated", flag confirmation bias. Camuffo shows termination is a normal outcome.
- *Common mistakes:* treating the canvas as the deliverable (the 2024 RCT control arm); thresholds set after seeing data; testing the easiest assumption instead of the riskiest.
- *Micro-business version:* a one-page list of the top 3 assumptions, each with a test, a threshold and a date, reviewed monthly by Lukas.

**Method card — Business Model Canvas**
- *Use when:* explaining the whole business to a funder, partner or new hire. Strategyzer is the primary source (not fetched).
- *Don't use:* as an analysis tool by itself. The RCT evidence says a canvas without stated causal logic and hypotheses performs like the control arm.
- *Agent verification:* every box links to at least one other box with a stated causal "because". Boxes containing assumptions have tests.
- *Micro version:* skip it unless a funder asks. Lean Canvas plus unit economics covers the same ground for an operating pawn shop.

**Method card — Jobs to be Done**
- *Use when:* deciding what the customer is really trying to get done (for a pawn customer, "get cash today without a bank and without losing my item" is a plausible job, not verified). Also useful for writing intake questions and campaign messaging.
- *Variants:* Christensen/Moesta interviews explore the circumstances and "forces" behind a switch, and are qualitative. Ulwick ODI runs a quantitative survey of outcome statements and computes opportunity scores. ODI needs a survey sample that a micro business won't have, so it is **overkill for Eppic**.
- *Steps, lightest version (std):* 5–10 short interviews with recent customers about the moment they decided to pawn. What happened that day, what alternatives they considered (friend, mashonisa or informal lender, microlender, selling the item), what nearly stopped them. Write 3–5 outcome statements in Ulwick's form ("minimise the time to get cash", "minimise the risk of losing the item"). Ulwick's form rules out solutions in the statement.
- *Agent verification:* the job statements contain no product features, and the list of alternatives includes non-obvious ones (doing nothing, informal lending).
- *Common mistakes:* writing "jobs" that are really features; interviewing only satisfied customers; skipping the competing alternatives.

**Method card — Unit economics (std formulas, not verified this session)**
- Contribution margin per loan = interest and fees earned − variable costs (messaging, inspection time, storage, any referral commission) − expected loss from forfeits sold below principal.
- CAC = campaign spend ÷ new customers who **completed a loan**, not leads.
- LTV ≈ contribution margin per loan × expected loans per customer over their lifetime. For pawn, repeat borrowing is likely the driver (an assumption to test).
- Payback = CAC ÷ contribution margin per loan, counted in loans or months.
- Break-even = fixed costs ÷ contribution margin per loan, giving loans per month.
- Capacity at the bottleneck: loans per month ≤ min(Lukas's approval capacity, inspector hours ÷ minutes per inspection, **cash available to lend**, storage space). For a pawn shop the binding constraint is often lending capital, not demand. A campaign that adds demand without capital just grows a queue. This is an inference, but it follows directly from the business model.
- **Eppic-specific rule from CLAUDE.md:** rates and terms must be read from `docs/playbook.md` and never restated. The regulatory question in `docs/architecture.md` §0 is unresolved, so an agent doing unit economics must reference the playbook values, not hard-code them.
- *Agent verification:* every input labelled F/E/A; CAC denominator is completed loans; the capacity line is present; the sensitivity of break-even to the forfeit-loss rate is shown.

**Method card — Cash-flow gap analysis (std)**
- Pawn lending is cash-hungry. Cash goes out at loan start and comes back at redemption, or later still at forfeit sale. Build a 13-week or 12-month table: opening cash + redemptions + interest + sales of forfeited items − new loans − operating costs = closing cash. The "gap" is the lowest closing balance.
- *Verification:* the timing of redemptions follows the playbook's term, not an assumed instant return. The worst-case row (redemptions slow by X%) is shown.
- *Micro version:* one spreadsheet tab, weekly, 13 weeks forward.

**Method card — Assumption labelling (fact / estimate / assumption)**
- Fact = observed in Eppic's own records, with the source named. Estimate = derived from data with a stated method. Assumption = a belief with no data yet. Every number in a plan or campaign brief carries a label, and every assumption carries a test or an owner. This is the cheapest, highest-leverage practice in this list, and it directly operationalises the Camuffo treatment.

**Method card — Milestone plan where each milestone tests an assumption**
- Each milestone is written as "By [date], [metric] reaches [threshold], which tests assumption A#. If it is missed, we [pre-decided action]." Milestones that test nothing ("launch website") get rewritten or dropped.
- Consistent with CLAUDE.md's build order: Step 1 (WhatsApp agent end to end) should carry its own testable milestone, e.g. the share of intakes reaching Lukas with complete checklist data.

**Method card — SOSTAC**
- *Use when:* writing a full campaign or annual marketing plan. Its main value is forcing Situation (with data) before Tactics, and Control (metrics and review cadence) at the end.
- *Don't use:* for a single, small WhatsApp broadcast test. Use a one-page brief instead.
- *Verification:* the Objectives are numeric and dated. The Control section names the metric, the source, the review date and the decision rule.
- *Common mistake:* a long Situation section with no link to Objectives; Control left empty. Practical eCommerce's 5% / 30% time split suggests Objectives should be short.
- *Micro version:* Smart Insights' "Opportunity > Strategy > Action", plus a Control line.

**Method card — RACE**
- *Use when:* organising digital-channel KPIs across the customer lifecycle. Its "Plan" step overlaps SOSTAC's Situation and Objectives.
- *Micro version:* use RACE's stages as the funnel states (below) and nothing more.

**Method card — AARRR**
- *Use:* as a list of funnel states to instrument. For Eppic, a plausible mapping (inference): Acquisition = first WhatsApp message; Activation = item photos and details submitted; (owner-approved offer); Revenue = loan disbursed; Retention = redeemed or renewed and later returns; Referral = new customer cites an existing one.
- *Don't:* use it as a strategy. It is a measurement scaffold.

**Method card — North-star metric**
- For Eppic a candidate is "loans disbursed per week that are repaid or redeemed". This combines volume with quality and avoids rewarding lead volume. It is an inference, offered only as an example.
- *Warning:* a lead-count north star would push the agent to optimise acquisition the operation can't absorb.

**Method card — Campaign brief (std)**
- Fields: objective (one number, one date); audience; offer; channel; message; the funnel states with expected conversion and cost per state; capacity check; stop/change/scale rules; owner; review date; compliance check (WhatsApp policy, lending advertising rules — see Gaps).
- **Stop/change/scale rules decided before launch (std).** Example shape: "After N leads or D days: if cost per completed loan > X → stop; if lead-to-submission < Y% → change the message or the intake form; if cost per loan < X and the approval queue < Z → scale by 2×." Setting the rules in advance is the campaign equivalent of setting a threshold before the test. It guards against post-hoc rationalisation, the same mechanism Camuffo credits for fewer false positives.
- **Capacity check:** expected leads/day × conversion to submission × minutes per review must fit within Lukas's and the inspector's available minutes and the lending capital. The Oldroyd et al. speed-to-lead finding means a campaign that outruns response capacity wastes the leads it buys.

**Method card — Funnel per state with conversion and cost per state (std)**
- Table with columns `state | count | conversion from previous | cumulative conversion | cost incurred at this state (ad spend, WhatsApp per-message fees, staff minutes) | cost per unit reaching this state`. Under Meta's per-message pricing since July 2025, marketing templates cost money at the Acquisition state. Replies inside the customer-service window are cheaper or free for utility messages, so where the conversation starts changes cost per state.

### Gaps
- Primary pages for Lean Canvas (leanstack.com/lean-canvas returned 404), RACE (smartinsights.com 403) and Strategyzer's BMC were not retrieved. Box order, stage definitions and template wording should be checked at the source.
- McClure's original **2007** "Startup Metrics for Pirates" deck was not found with a date. The earliest dated version located was 2008 (Web 2.0 Expo, with Hiten Shah).
- Moesta / Switch interview method ("forces of progress", timeline interview): no primary source retrieved. Usual references (*Demand-Side Sales 101*, 2020; the Re-Wired Group) not verified.
- Sean Ellis's own north-star wording not found; only vendor-blog attributions.
- No source retrieved for standard LTV/CAC/payback formulas or pawn-specific unit-economics benchmarks (forfeit rates, redemption rates, loan-to-value norms). They are listed as inferences.
- No primary source on the "decide stop/scale rules before launch" practice for marketing specifically. It is inferred from pre-registration logic and the Camuffo threshold discipline.
- Coali, Gambardella & Novelli (2024, *Research Policy*) seen only through a search summary.

---

## Q2. What is the lightest version of each that suits a micro business (owner + 1 staff)?

### Takeaway
For Eppic, the lightest useful kit is: one page of labelled assumptions with tests and thresholds; a one-row unit-economics line per loan that references the playbook; a 13-week cash table; a 5–7 state WhatsApp funnel instrumented from the agent's own logs; and a half-page campaign brief with pre-set stop/change/scale rules and a capacity line. Full SOSTAC, ODI surveys, multi-metric dashboards and formal BMC workshops are overkill unless a funder requires them.

### Cited Findings
- Brinckmann et al. (2010) find the planning–performance relationship is moderated by firm newness and context. They recommend combining planning with learning, not elaborate up-front plans — [IDEAS/RePEc](https://ideas.repec.org/a/eee/jbvent/v25y2010i1p24-40.html)
- Smart Insights offers a reduced "Opportunity > Strategy > Action" form of SOSTAC for simpler plans — [Smart Insights](https://www.smartinsights.com/digital-marketing-strategy/sostac-plan-example/)
- In the RCTs, the treatment was **10 training sessions** on thinking in hypotheses. The active ingredient is a habit of mind, not paperwork volume — [Camuffo et al. 2019/2020](https://Www.Gwern.net/doc/economics/2019-camuffo.pdf)
- Ulwick ODI depends on rating many outcome statements on importance and satisfaction, which needs a survey sample — [Scrum.org](https://www.scrum.org/resources/opportunity-scoring)
- A 2025 *Communitas* study interviewed 12 Gauteng micro and small retailers on using WhatsApp Business as an engagement tool for resource-constrained firms. Small, qualitative, one province — [Communitas (UFS journals)](https://journals.ufs.ac.za/index.php/com/article/view/9321); [UJ record](https://pure.uj.ac.za/en/publications/whatsapp-business-as-a-digital-engagement-tool-factors-influencin/)

### Inferences
Lightest-version table for Eppic:

| Method | Lightest version | Overkill flag |
|---|---|---|
| Lean Canvas / RAT | Top-3 assumptions list with test, threshold, date; monthly 15-minute review | Full canvas workshops, LEANSTACK tooling |
| BMC | Skip unless a funder asks (then use the `namibia-business-plan` skill) | Strategyzer workshop suite |
| JTBD | 5–10 informal "tell me about the day you decided to pawn" chats; 3–5 outcome statements | ODI quantitative survey (overkill) |
| Unit economics | One row per loan type: margin, CAC (completed loans), break-even loans/month, capacity ceiling; values referenced from `docs/playbook.md` | Cohort LTV modelling before there are 6–12 months of data |
| Cash-flow gap | 13-week weekly table; lowest balance highlighted | Monthly 5-year forecast (unless for a funder) |
| Assumption labels | F/E/A tag on every number in every plan and brief | — (always do) |
| Milestones | 3–5 dated milestones, each naming the assumption tested | Gantt charts, OKR trees |
| SOSTAC | Opportunity → Strategy → Action + Control line | Full 6-section plan for a single broadcast |
| RACE / AARRR | 5–7 funnel states counted from agent logs | Separate dashboards per framework |
| North star | One number Lukas looks at weekly | Metric trees |
| Campaign brief | Half page: objective, audience, offer, funnel estimate, capacity line, stop/change/scale rules, review date | Agency-style creative briefs |

- The owner-approval constraint (every offer goes to Lukas) makes **Lukas's response time the main capacity constraint** in any campaign. An agent should compute "approvals per hour Lukas can do" before suggesting any spend.

### Gaps
- No study was found that measures which of these practices improves outcomes for micro businesses specifically (owner + 1). The RCTs cover early-stage startups in Italy and the UK, not established micro lenders in Southern Africa.

---

## Q3. What do evidence and practitioner experience say about which methods actually improve outcomes vs which are ritual?

### Takeaway
**Research-backed:** hypothesis-driven decision-making, meaning explicit theory, pre-set tests and willingness to terminate, with modest but significant revenue gains and better idea selection across 875 firms in two papers. Speed of response to leads also has field-audit support. Planning in general helps on average, with context dependence. **Widely practised but untested:** BMC, Lean Canvas, SOSTAC, RACE, AARRR, north-star metric, JTBD. These are useful as scaffolds, but no outcome evidence was found for any of them as stand-alone tools. **Ritual risk:** filling in a canvas or plan without hypotheses. That was literally the control condition in the 2024 RCT.

### Cited Findings
- Scientific-approach RCT: treated founders "perform better, are more likely to pivot … and are not more likely to drop out" — [Camuffo et al. 2019/2020](https://Www.Gwern.net/doc/economics/2019-camuffo.pdf)
- The replication (759 firms) shows more termination of ideas, focused rather than repeated pivoting, and +EUR 6,999 cumulative revenue (p = .030), with the control arm using the standard BMC — [Camuffo et al. 2024](https://iris.polito.it/retrieve/handle/11583/2995828/775581)
- The early termination gap narrows over a longer horizon (via search summary) — [Coali et al. 2024, Research Policy (City repository)](https://openaccess.city.ac.uk/32844/1/1-s2.0-S0048733324000714-main.pdf)
- Meta-analysis: the planning–performance link is positive but moderated by context, with prior findings described as "fragmented and contradictory" — [Effectuation.org record of Brinckmann et al. 2010](https://effectuation.org/publications-library/should-entrepreneurs-plan-or-just-storm-the-castle-a-meta-analysis-on-contextual-factors-impacting-the-business-planning-performance-relationship-small-firms?hsLang=en)
- Speed to lead: most firms respond too slowly, and responding within an hour sharply increases contact rates (2011, secondhand) — [BYU ScholarsArchive](https://scholarsarchive.byu.edu/facpub/9711); [CBS News](https://www.cbsnews.com/news/online-sales-leads-how-long-are-they-hot/)
- North-star metric: even vendors describe the "single metric" as "mostly rhetorical" — [Mixpanel](https://mixpanel.com/blog/north-star-metric/)
- AARRR is "still widely used" but "no longer strictly his" (McClure's) — practice evidence, not outcome evidence — [Built In](https://builtin.com/growth-hacking/aarrr)
- SOSTAC's popularity claims come from promotional material — [Smart Insights learning path](https://www.smartinsights.com/?p=143959)

### Inferences
- The agent's audit test for ritual vs real: for any plan or campaign artefact, ask (a) are the assumptions labelled, (b) does each key assumption have a pre-set threshold, (c) is there a recorded decision after each result, (d) has anything ever been stopped? If all four are "no", the artefact is ritual regardless of which framework it uses.
- Frameworks are interchangeable vocabularies. SOSTAC, RACE and AARRR overlap heavily, so an agent should pick one vocabulary per business and not stack them.
- For Eppic, the evidence argues against front-loading a website marketing plan before the WhatsApp intake flow is measured, which matches CLAUDE.md's build order.

### Gaps
- No controlled evidence was found on SOSTAC, RACE, AARRR or north-star metrics affecting outcomes.
- No evidence was found from emerging-market micro lenders on any of these methods.

---

## Q4. How do these connect to process design, and are there examples from small lending/pawn or local service businesses in emerging markets, especially WhatsApp-driven marketing in Southern Africa?

### Takeaway
The campaign, the software (WhatsApp agent) and the business process (intake → inspection → Lukas approval → contract → disbursement → redemption/forfeit) describe **one customer journey**. Gaps usually sit at the handoffs: a campaign promises something the process can't deliver, software states that marketing counts but operations doesn't, and nobody owns the queue between "lead" and "approved". Emerging-market evidence confirms WhatsApp is the de facto shopfront for micro businesses in Africa. I found no published pawn- or microlender-specific WhatsApp campaign case study for Namibia or Southern Africa.

### Cited Findings
- JTBD explicitly extends to designing "products, experiences, and processes around those jobs" — [Innosight](https://www.innosight.com/?p=19201)
- Gauteng (South Africa) study: 12 micro and small retailers using WhatsApp Business as a digital engagement tool, focused on how resource-constrained firms implement engagement — [Communitas 2025](https://journals.ufs.ac.za/index.php/com/article/view/9321); [SciELO PDF](https://scielo.org.za/pdf/comm/v30/02.pdf)
- Women-run informal businesses in Kenya and Nigeria use WhatsApp groups for "referrals … customer acquisition", and rely on moderated groups and peer recommendations to reduce risk. Underlying study methods not verified — [TechTrends KE, May 2026](https://techtrendske.co.ke/2026/05/16/whatsapp-african-women-business-livelihoods/)
- World Bank (as cited by BusinessDay Nigeria): informal online commerce via WhatsApp or Instagram is widely used by microenterprises for marketing, receiving orders and lowering transaction costs — [BusinessDay NG](https://businessday.ng/technology/article/msmes-tap-whatsapp-to-unlock-revenue-streams/)
- South African SME practitioner account of running a business on WhatsApp (anecdotal) — [SME South Africa](https://smesouthafrica.co.za/how-whatsapp-has-helped-my-business-2/)
- WhatsApp per-message pricing (since 1 July 2025) makes business-initiated marketing messages a direct cost per send. Utility messages inside the customer-service window are free, which ties campaign design (who messages first) to unit cost — [Meta pricing docs](https://developers.facebook.com/docs/whatsapp/pricing)

### Inferences
**One-journey map (the core process-engineering artefact).** For each state, one row with columns: `journey state | campaign touch (message/offer) | software event logged | business process step + owner | SLA | capacity/day | conversion to next | cost at state | failure/exit path`. For Eppic, a plausible set of states (to confirm against `docs/architecture.md` and `docs/playbook.md`): ad or broadcast seen → first WhatsApp message → item details and photos submitted → checklist screening (playbook §5) → estimate or Lukas review (wait time per playbook) → Lukas approves or adjusts → customer accepts → in-shop inspection (staff) → contract and disbursement → reminders → redemption / renewal / forfeit → repeat or referral.

**Where gaps usually are (inferred from the methods above; no single source):**
1. **Promise gap.** Campaign copy implies an instant or guaranteed offer, but the process requires Lukas's approval. For Eppic this is also a hard rule: no figure may be presented as final without his reply, and only Lukas-cleared categories show instant estimates. Campaign copy must be checked against that rule.
2. **Capacity gap.** A campaign buys more leads than Lukas can approve, or capital can fund, within the speed-to-lead window. Leads decay, and per-message costs are already spent.
3. **Measurement gap.** Marketing counts leads, software counts conversations, the business counts loans. Without a shared state ID per customer, CAC per completed loan can't be computed. The agent logs should emit the funnel states directly.
4. **Ownership gap.** Nobody owns states like "approved but customer hasn't come in" or "Lukas hasn't replied". Each state needs an owner and an SLA.
5. **Category gap.** A campaign promotes an item category (e.g., phones) whose screening checklist or valuation accuracy hasn't been cleared. The campaign should be gated on category readiness.
6. **Feedback gap.** Forfeit and loss outcomes (months later) never flow back to judge which campaign or segment produced good loans. The north star should include repayment or redemption quality.
7. **Compliance gap.** WhatsApp marketing-template policy and opt-in, and any Namibian rules on advertising credit, aren't checked at brief stage (see Gaps).

**Agent audit checklist (derived):**
- [ ] Every number labelled F/E/A; every key assumption has a test, threshold and date.
- [ ] Unit economics use completed loans as the CAC denominator and reference playbook rates, not hard-coded ones.
- [ ] A cash-gap table exists and shows the lowest balance.
- [ ] The campaign brief contains a capacity line (approvals/day, inspector minutes, capital) and stop/change/scale rules dated before launch.
- [ ] The funnel states match logged software events one to one.
- [ ] Each journey state has an owner and an SLA, including the "waiting on Lukas" state.
- [ ] Campaign copy is checked against the "no final figure without Lukas" rule and cleared-category rules.
- [ ] A loss and redemption feedback loop exists back to campaign and segment.

### Gaps
- **No pawn- or microlender-specific WhatsApp marketing case study for Namibia or Southern Africa was found.** Evidence is limited to general African MSME WhatsApp usage (a 12-firm Gauteng study, Kenya/Nigeria reporting, a World Bank citation via press).
- No data was found on WhatsApp lead response or conversion benchmarks in Namibia.
- Namibian rules on advertising credit or pawn services (e.g., NAMFISA or Microlending Act requirements for marketing) were not researched here. This needs a compliance check, and relates to the open regulatory question in `docs/architecture.md` §0.
- Meta's announced 1 August 2026 and 1 October 2026 pricing changes for service and utility messages were not read in detail. Current Namibia rates should be checked on Meta's page before cost-per-state modelling.
