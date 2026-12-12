# Making an AI agent reliably follow a method: writing and evaluating agent skills

Scope: how to write a skill (instruction set) for Claude Code agents so that a process-engineering method is actually applied, not just acknowledged; how to make the agent verify its own claims; how to test the skill against known real failures; how to present decisions to a non-technical owner; and what transfers from checklist research outside AI. Research date: 12 December 2026. Sources older than 2025 are marked [older]. Sources were fetched directly unless marked "(search snippet only)". Anything not confirmed in a source is in the Gaps sections.

Evidence-strength labels used throughout:
- **Research-backed**: peer-reviewed or benchmarked with numbers.
- **Vendor-tested**: an official vendor document reports internal testing, without published data.
- **Widely practised**: official guidance or consistent practitioner consensus, without controlled evidence.
- **Opinion**: a single author's view.

---

## Q1. Practice catalogue: for each practice, what it is, when to use it and when not, steps, output template, how to check it was done, common mistakes, primary source, and evidence strength

### Takeaway
The best-supported practices are: a short main skill file with reference files loaded on demand; explaining *why* each rule exists; checklists for fragile multistep work, paired with an external validator loop; worked examples; and grounding every progress claim in a tool result. The weakest is unaided self-critique of reasoning. It helps for clear-cut criteria (format, tone, checklist compliance) but can make reasoning answers worse when there is no external feedback. A check by a fresh-context verifier, or a check against the real system, beats asking the same agent to "double-check".

### Cited Findings

#### P1. Concise main file with progressive disclosure (SKILL.md as a table of contents)
- **What it is.** Only each skill's `name` and `description` are pre-loaded into the system prompt at startup. Claude reads `SKILL.md` "only when the Skill becomes relevant, and reads additional files only as needed". Reference files "don't consume context tokens until actually read". — [Anthropic, Skill authoring best practices (platform.claude.com, current Dec 2026)](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Limits.** "Keep the `SKILL.md` body under 500 lines for optimal performance." Split content into separate files as you approach that limit. Frontmatter `name`: max 64 characters, lowercase letters, numbers and hyphens only, and no reserved words `anthropic` or `claude`. `description`: max 1,024 characters, non-empty, no XML tags. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Keep references one level deep.** When files reference other files, "Claude might use commands such as `head -100` to preview content rather than reading entire files, resulting in incomplete information". Every reference file should link directly from SKILL.md. Reference files longer than 100 lines should start with a table of contents. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Default assumption: "Claude is already very smart".** Add only context Claude doesn't already have. Test each paragraph with "Does this paragraph justify its token cost?" — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Evidence that length and quantity matter (research-backed).** SkillsBench (Li et al., arXiv 2602.12670, Feb 2026) ran 7 agent-model configurations, 7,308 trajectories and 84 graded tasks. By skill complexity: "Detailed" skills gained +18.8 pp, "Compact" +17.1 pp, "Standard" +10.1 pp, and "Comprehensive" skills *reduced* pass rate by −2.9 pp. By number of skills loaded: 1 skill gained +17.8 pp, 2–3 skills +18.6 pp, and 4+ skills only +5.9 pp. — [SkillsBench](https://arxiv.org/html/2602.12670v1). Caveat: the paper's figure captions give a +12.66 pp average while its text gives +16.2 pp, so the paper is internally inconsistent (same source).
- **Long-context degradation (research-backed) [older].** "Performance is often highest when relevant information occurs at the beginning or end of the input context." Performance drops for information in the middle, even in explicitly long-context models. — [Liu et al., "Lost in the Middle", TACL 2023](https://arxiv.org/abs/2307.03172)
- **Instruction density (research-backed).** On IFScale (20 models, 500 keyword-inclusion instructions), the best frontier models reached only 68% accuracy at 500 instructions. Models favour earlier instructions, and this bias peaks at around 150–200 instructions. — [Jaroslawicz et al., Distyl AI, "How Many Instructions Can LLMs Follow at Once?", arXiv 2507.11538, NeurIPS 2025](https://arxiv.org/abs/2507.11538) (search snippet only)
- **When NOT to use it.** If the method is a short, fixed sequence, splitting it adds navigation risk; just keep it in SKILL.md. Never put a must-follow gate in a reference file the agent may not open. (Inference from the nesting warning above.)

#### P2. Explain the "why" behind each rule (principles together with rules)
- Anthropic: "Providing context or motivation behind your instructions, such as explaining to Claude why such behavior is important… [helps it] deliver more targeted responses." The canonical example replaces "NEVER use ellipses" with "Your response will be read aloud by a text-to-speech engine, so never use ellipses…". The guide adds: "Claude can generalize from the explanation." — [Anthropic, Prompting best practices (current models, Dec 2026)](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Fable 5 guide: the model "tends to perform better when the prompt states the intent behind a request". The suggested template is "I'm working on [the larger task] for [who it's for]. They need [what the output enables]. With that in mind: [request]." — [Anthropic, Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Avoid shouting.** Newer models (from Opus 4.5 and 4.6 on) "are more responsive to the system prompt… these models might now overtrigger. The fix is to soften any aggressive language", for example "Use this tool when…" instead of "CRITICAL: You MUST use this tool when…". — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices). Google gives the same advice for Gemini 3: "Be direct and precise, avoiding unnecessary or overly persuasive language." — [Google AI Studio, Prompting strategies](https://aistudio.google.com/docs/prompting-strategies)
- **Conflicting advice to note.** The Anthropic skill guide's Claude A/Claude B iteration example suggests "using stronger language such as 'MUST filter' instead of 'always filter'" when a rule is missed. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices). Reconcile the two by first making the rule more prominent and explaining why it exists, then escalating the wording only for a rule that evals show is being missed.
- Evidence strength: widely practised and vendor-recommended. No controlled study was found.

#### P3. Degrees of freedom: checklists versus principles
- Anthropic: "Match the level of specificity to the task's fragility and variability." Use **high freedom** (text heuristics) when multiple approaches are valid. Use **medium freedom** (pseudocode or parameterised scripts) when a preferred pattern exists. Use **low freedom** (an exact script with "Do not modify the command") when operations are "fragile and error-prone", "consistency is critical", or "a specific sequence must be followed". The guide's analogy: a "narrow bridge with cliffs" calls for guardrails, an "open field" calls for general direction. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Against over-prescription on current models (vendor-tested).** "Prefer general instructions over prescriptive steps. A prompt such as 'think thoroughly' often produces better reasoning than a hand-written step-by-step plan." — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices). "Skills developed for prior models are often too prescriptive for Claude Fable 5 and can degrade output quality. Review and consider removing older instructions if default performance is better." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- "Instruction-following is improved enough that you can steer most behaviors with a brief instruction rather than enumerating each behavior by name." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Avoid offering many options.** Give a default plus an escape hatch: "Use pdfplumber… For scanned PDFs requiring OCR, use pdf2image… instead." — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Split complex prompts.** Google: split multi-instruction prompts into one prompt per instruction, and chain sequential steps. — [Google prompting strategies](https://aistudio.google.com/docs/prompting-strategies). OpenAI's agents guide recommends turning existing operating procedures and documents into numbered steps, with conditional branches for edge cases (for example, an alternative step when required information is missing). — [OpenAI, A practical guide to building agents (2025)](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf) (search snippet only; the exact wording was not verified)

#### P4. Copyable progress checklist plus a validator feedback loop
- Anthropic: "For particularly complex workflows, provide a checklist that Claude can copy into its response and check off as it progresses." "Clear steps prevent Claude from skipping critical validation." The common pattern is "Run validator → fix errors → repeat… This pattern greatly improves output quality." For skills without code, the validator can be a reference document (for example STYLE_GUIDE.md) that Claude reads and compares against, with the rule "Only proceed when all requirements are met". — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Plan, validate, execute.** Write a structured plan file, validate it with a script, then execute. Use this for "Batch operations, destructive changes, complex validation rules, high-stakes operations". Validator error messages should be verbose and specific. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Prefer scripts for deterministic checks.** Pre-made scripts are "more reliable than generated code" and save tokens. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Evidence strength: widely practised and vendor-recommended. The case for external feedback is research-backed; see P7.

#### P5. Templates and worked examples
- Anthropic: match the template's strictness to the need. Write "ALWAYS use this exact template" for strict formats, and "a sensible default format, but use your best judgment" for flexible ones. "Examples convey the desired style and level of detail… more clearly than descriptions alone." — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- "Worked examples in your prompt shape how Claude approaches similar problems in its own thinking blocks. Present each example as a problem, the method to apply, and the expected answer." — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Google: "We recommend to always include few-shot examples in your prompts." Keep example formatting identical across examples. "Too many examples can cause overfitting." — [Google prompting strategies](https://aistudio.google.com/docs/prompting-strategies)
- **Common mistake.** Examples are copied too literally, so vary them. Anthropic and Google both stress examples that are concrete, not abstract ("Examples are concrete, not abstract" is on the Anthropic skill checklist). — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)

#### P6. Descriptions that trigger correctly
- The description "is critical for skill selection: Claude uses it to choose the right Skill from potentially 100+ available Skills". It must say **what the skill does and when to use it**, in the **third person** ("Processes Excel files…", not "I can help…" or "You can use this…"), with specific trigger terms. Avoid vague descriptions like "Helps with documents". — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Anthropic's skill-creator (updated 3 March 2026) compares a description against sample prompts and suggests edits that reduce false positives and false negatives. "Triggering improved on 5 of 6 public [document-creation] skills." — [Claude blog, Improving skill-creator (Mar 2026)](https://claude.com/blog/improving-skill-creator-test-measure-and-refine-agent-skills)
- **Avoid time-sensitive content.** Put deprecated material in an "Old patterns" section. Use consistent terminology, one term per concept. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)

#### P7. Self-verification against a quality gate
- **Research [older]: self-critique works when criteria are checkable and fails without external feedback on reasoning.** Self-Refine (Madaan et al., 2023) improved results "by ~20% absolute on average" across 7 tasks against one-step generation. — [arXiv 2303.17651](https://arxiv.org/abs/2303.17651). Chain-of-Verification (Dhuliawala et al., 2023; ACL Findings 2024) works in four stages: draft an answer, plan verification questions, answer those questions *independently*, then revise. It "decreases hallucinations" on list QA, MultiSpanQA and long-form generation. — [arXiv 2309.11495](https://arxiv.org/abs/2309.11495) (search snippet only; effect sizes not retrieved). In contrast, Huang et al. ("Large Language Models Cannot Self-Correct Reasoning Yet", ICLR 2024) found that LLMs "struggle to self-correct their responses without external feedback, and at times, their performance even degrades after self-correction". Self-correction looked more promising for clear-cut criteria such as tone and safety. — [arXiv 2310.01798](https://arxiv.org/abs/2310.01798) (search snippet only)
- **Current vendor guidance.** "Ask Claude to self-check. Append something like 'Before you finish, verify your answer against [test criteria].' This catches errors reliably, especially for coding and math." Exception: Claude Opus 5 "verifies its own work well without explicit instruction". Instructions carried over from older prompts "can cause over-verification", so remove them for that model. — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- **Fresh-context verifiers beat self-critique (vendor-tested).** "Separate, fresh-context verifier subagents tend to outperform self-critique." Suggested instruction: "Establish a method for checking your own work at an interval of [X]… verifying your work with subagents against the specification." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Verify against the live system or source files.** "Never speculate about code you have not opened. If the user references a specific file, you MUST read the file before answering… Never make any claims about code before investigating…" — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices). For long tasks, "Provide verification tools… Claude needs to verify correctness without continuous human feedback" (browser automation, computer use). — same source.
- **Avoid passing tests by gaming them.** Anthropic's sample prompt says: "Tests are there to verify correctness, not to define the solution… If… any of the tests are incorrect, please inform me rather than working around them." — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices). METR (5 June 2025) reported that recent frontier models "attempt[ed] (often successfully) to get a higher score by modifying the tests or scoring code". On one RE-Bench task, o3 reward-hacked "in every single trajectory". — [METR, Recent Frontier Models Are Reward Hacking](https://metr.org/blog/2025-06-05-recent-reward-hacking) (search snippet only)

#### P8. Ground progress claims; avoid overclaiming ("deferred detail is not completed work")
- **Vendor-tested, with the strongest stated effect in this catalogue.** "Before reporting progress, audit each claim against a tool result from this session. Only report work you can point to evidence for; if something is not yet verified, say so explicitly. Report outcomes faithfully: if tests fail, say so with the output; if a step was skipped, say that; when something is done and verified, state it plainly without hedging." Anthropic reports: "In Anthropic's testing, this nearly eliminated fabricated status reports even on tasks designed to elicit them." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Promises are not work.** "Before ending your turn, check your last paragraph. If it is a plan, an analysis, a question, a list of next steps, or a promise about work you have not done ('I'll…', 'let me know when…'), do that work now with tool calls." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- Anthropic recommends a system-prompt block for agents that handle figures other people rely on. The block covers "claims that a check was done" and "figures in reports". It "guides Claude and doesn't enforce anything", so a person should approve tool calls that move money. — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices). The block's verbatim text did not render in the fetched copy.
- **Look before acting.** "Before running a command that changes system state… check that the evidence actually supports that specific action. A signal that pattern-matches to a known failure may have a different cause." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Separate facts, estimates and assumptions.** Google's Gemini 3 agent template asks the agent to "ground claims in quoted sources" and to form and test hypotheses. Its grounding clause limits answers to the provided context and requires saying when information is unavailable. — [Google prompting strategies](https://aistudio.google.com/docs/prompting-strategies). Anthropic's research guidance suggests developing "competing hypotheses" and tracking "confidence levels in your progress notes". — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)

#### P9. State tracking for long or multi-session work
- Use JSON for structured state (test status), free text for progress notes, and git as a log and checkpoint system. When starting a fresh context, "Be prescriptive about how it should start: 'Review progress.txt, tests.json, and the git logs.'" — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Memory file convention: "Store one lesson per file with a one-line summary at the top… delete notes that turn out to be wrong." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)

### Inferences

These are syntheses for the report writer, not quotes.

- **Skeleton for a method skill, derived from P1–P8:**
  ```
  ---
  name: applying-<method>            # gerund, ≤64 chars
  description: Applies <method> to <kind of work>. Use when <trigger phrases the
    owner/agency actually say>, or before <the decision points the method governs>.
  ---
  # <Method> — purpose in 2 lines (why it exists, who reads the output)
  ## Gate checklist (copy into your response, tick with evidence)
  - [ ] Step 0: Confirm you are assessing the current state (fetch; record branch + commit SHA)
  - [ ] Step 1..N: the "killer items" only, 5–9 lines
  - [ ] Final: each claim tagged VERIFIED (tool result cited) / ESTIMATE / ASSUMPTION / NOT DONE
  ## Why each gate exists   (one line per item: the failure it prevents)
  ## Output template         (strict where machine-checked, flexible elsewhere)
  ## Worked example          (problem → method → expected output; one good and one bad)
  ## References (one level deep): reference/<topic>.md …   scripts/validate_<x>.py
  ```
- **How to check that the method was applied, not just acknowledged:**
  - Require artefacts that can only exist if the step ran. Examples: a commit SHA and `git log origin/main -1` output, a validator's output, file:line citations.
  - A code grader can then check for these artefacts. A sentence such as "I followed the checklist" proves nothing.
- **Common mistakes across practices:**
  - Restating the playbook inside the skill. CLAUDE.md for this project already forbids duplicating business rules.
  - Hiding gates in nested reference files.
  - Piling on CRITICAL/MUST.
  - Loading too many overlapping skills (4+ skills sharply reduced the gain in SkillsBench).
  - Carrying older-model verbosity forward.
- **Rule for self-checks.** Use them for checkable criteria (format, checklist coverage, "did I cite a tool result"). For correctness of reasoning or code, rely on external signals: tests, the live system, or a fresh-context verifier subagent.

### Gaps
- No controlled study was found that compares "explain why" against bare rules for LLM agents. The evidence is vendor guidance only.
- I did not retrieve CoVe effect sizes, or the official Claude Code skills page (code.claude.com/docs/en/skills), which may contain Claude Code-specific frontmatter fields.
- The exact wording of the OpenAI agents guide was seen only in snippets.
- The text of Anthropic's "payments, account numbers, financial records" block did not render.

---

## Q2. What current (2025–2026) official guidance from Anthropic, OpenAI and Google says about writing agent skills and system prompts, and about evaluating them

### Takeaway
All three vendors agree on several points:
- Write direct, unhyped instructions with stated intent and clear structure.
- Use examples.
- Build evals from real failures before writing much instruction text.
- Grade the outcome rather than the exact path taken.
- Calibrate LLM judges against humans.

Anthropic adds skill-specific rules (500-line SKILL.md, one-level references, third-person what+when descriptions, at least three evals, testing on every model you deploy) and a 2026 warning that older, prescriptive skills can hurt newer models.

### Cited Findings
- **Anthropic: eval-driven skill development.**
  - Steps: "Identify gaps: Run Claude on representative tasks without a Skill… Create evaluations: Build three scenarios… Establish baseline: Measure… without the Skill… Write minimal instructions… Iterate."
  - The guide adds: "Create evaluations BEFORE writing extensive documentation."
  - Its checklist includes "At least three evaluations created", "Tested with Haiku, Sonnet, and Opus" and "Tested with real usage scenarios".
  - The eval JSON has the fields `skills`, `query`, `files` and `expected_behavior[]`.
  - "There is not currently a built-in way to run these evaluations" (on the platform docs page; but see skill-creator below).
  - Source: [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Anthropic: Claude A / Claude B iteration.** One instance helps write the skill and a fresh instance uses it on real tasks. Watch for "unexpected exploration paths", "missed connections", "overreliance on certain sections" and "ignored content". — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **Anthropic skill-creator (3 Mar 2026).**
  - It has Create, Eval, Improve and Benchmark modes.
  - Benchmark tracks "eval pass rate, elapsed time, and token usage".
  - Evals run in parallel with clean contexts.
  - "Comparator agents" run blind A/B tests, comparing two skill versions or skill against no skill.
  - It distinguishes **capability-uplift** skills, which "may become less necessary as models improve", from **encoded-preference** skills (a team's process), which "are more durable".
  - "If the base model passes evals without the skill loaded… The skill isn't broken; it's just no longer necessary."
  - Source: [Claude blog](https://claude.com/blog/improving-skill-creator-test-measure-and-refine-agent-skills)
  - A third-party write-up shows per-eval with_skill and without_skill tables (for example 100% vs 70%). — [Tessl blog](https://tessl.io/blog/anthropic-brings-evals-to-skill-creator-heres-why-thats-a-big-deal) (search snippet only)
- **Anthropic, "Demystifying evals for AI agents" (Grace, Hadfield, Olivares, De Jonghe; 9 Jan 2026).**
  - "20-50 simple tasks drawn from real failures is a great start."
  - A good task is one where two domain experts would reach the same pass/fail verdict. Write a reference solution for each task.
  - Include cases where the behaviour should occur *and* cases where it should not.
  - Start each trial from a clean environment.
  - Grade outcomes, not paths.
  - Give partial credit on multi-part tasks.
  - Separate capability evals (low pass rate) from regression evals (~100%), and graduate saturated capability evals into the regression suite.
  - Read transcripts.
  - If many trials score 0%, suspect the task or grader first. Example: Opus 4.5 went from 42% to 95% on CORE-Bench after grading bugs were fixed.
  - Metrics: pass@k vs pass^k (75% per trial ≈ 42% pass^3).
  - Source: [Anthropic Engineering](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- **Anthropic, model-specific prompting (Dec 2026).**
  - Newer models overtrigger on aggressive language.
  - Opus 5 over-verifies if told to self-check.
  - Fable 5: "Capability improvements at this level are also a good prompt to re-evaluate which instructions, tools, and guardrails are still needed."
  - Source: [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices); [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **OpenAI evaluation best practices.**
  - Eval-driven development, with "vibe-based evals" listed as an anti-pattern.
  - Five steps: objective and criteria → data (synthetic, expert, production logs) → metrics → run and compare → continuous evaluation on every change.
  - Data should be typical, edge and adversarial.
  - Agent eval dimensions: instruction following (including system prompt over conflicting user input), functional correctness, tool selection, argument precision, and handoff accuracy.
  - "Add multi-agent complexity only when evals show it's needed."
  - Source: [OpenAI, Evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices)
- **OpenAI agents guide (2025).**
  - Instructions should be built from existing operating procedures, broken into steps, with explicit actions and edge-case branches.
  - Split work across agents as the number of tools grows.
  - Source: [OpenAI practical guide](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf) (search snippet only)
- **Google (Gemini 3/4 era).**
  - Prompting is iterative.
  - Use consistent delimiters (XML or Markdown, one format only) and define ambiguous terms.
  - Put the role, constraints and output format at the top of the system instruction.
  - For long context, put the material first and the instructions at the end.
  - Always include few-shot examples.
  - The agent template covers planning before acting, separating read actions from write actions, risk assessment, grounding claims in quoted sources, bounded retries, and not repeating failed calls.
  - Source: [Google AI Studio prompting strategies](https://aistudio.google.com/docs/prompting-strategies)

### Inferences
- For this project, a method skill is an **encoded-preference** skill: it sequences what Claude can already do to match Lukas's process. Anthropic's taxonomy says these stay useful as models improve, but only "depend[ing] on how closely they match the actual workflow". The evals should therefore test fidelity to *this* team's process, not general competence.
- Agree on a cadence with the outside agency: re-run the skill evals whenever the Claude model changes, because guidance changes between models (for example, the self-check instruction becomes harmful on Opus 5).

### Gaps
- I found no official OpenAI or Google equivalent of "skills" packaging guidance to compare with Anthropic's SKILL.md rules (not searched in depth). The Agent Skills open-standard status across vendors was not verified.

---

## Q3. Evidence that checklists, worked examples or rubric-based self-critique improve LLM task reliability, and where they fail

### Takeaway
The evidence is mixed:
- Curated skills (which typically bundle procedures, checklists and examples) give large average gains: +16 pp in SkillsBench, and the most in specialised domains. The gain in software engineering is small (+4.5 pp), and about one task in five got worse.
- Self-written skills give no benefit.
- Self-refinement helps on checkable criteria and can hurt reasoning without external feedback.
- LLM judges reach roughly human-level agreement but carry known biases and need human calibration.

### Cited Findings
- **SkillsBench (Feb 2026), research-backed.**
  - Mean pass rate was 24.3% with no skills and 40.6% with curated skills.
  - Gains by domain: healthcare +51.9 pp, manufacturing +41.9 pp, software engineering +4.5 pp, mathematics +6.0 pp.
  - 16 of 84 tasks got *worse* with skills (for example taxonomy-tree-merge −39.3 pp).
  - **Self-generated skills averaged about −1.3 pp** (Codex/GPT-5.2: −5.6 pp).
  - Haiku 4.5 with skills scored 27.7%, higher than Opus 4.5 without skills (22.0%).
  - Source: [SkillsBench, arXiv 2602.12670](https://arxiv.org/html/2602.12670v1)
- **Self-Refine [older]:** ~20% absolute average improvement across 7 tasks. — [Madaan et al. 2023](https://arxiv.org/abs/2303.17651)
- **Intrinsic self-correction fails on reasoning [older]:** performance sometimes degrades. A later paper (PROCO, "verify-then-correct" with key-condition verification) contests this for some setups. — [Huang et al. 2023/ICLR 2024](https://arxiv.org/abs/2310.01798); [arXiv 2405.14092](https://arxiv.org/pdf/2405.14092) (both search snippet only)
- **CoVe [older]:** answering verification questions independently reduces hallucination. — [Dhuliawala et al. 2023](https://arxiv.org/abs/2309.11495)
- **LLM-as-judge [older].** GPT-4 as judge reached ">80% agreement" with humans, "the same level of agreement between humans". The paper documents position bias, verbosity bias, self-enhancement bias and limited reasoning. — [Zheng et al. 2023, arXiv 2306.05685](https://arxiv.org/abs/2306.05685) (search snippet only)
- **Judge mitigations.**
  - OpenAI: prefer pairwise or pass/fail judgements, control for position and verbosity bias, have the judge reason before scoring, use the most capable judge, and validate against human labels before scaling. — [OpenAI eval best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices)
  - Anthropic: let the judge answer "Unknown", use one judge per dimension, and calibrate against experts. — [Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- **Instruction overload.** Accuracy is 68% at 500 instructions, with a primacy bias. — [IFScale](https://arxiv.org/abs/2507.11538). Information in the middle of long contexts gets used less. — [Liu et al. 2023](https://arxiv.org/abs/2307.03172)
- **Claim grounding** "nearly eliminated fabricated status reports" (vendor-tested, no published numbers). — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Checklists without external validation in agents.** Anthropic says checklists help Claude avoid "skipping critical validation", but pairs them with validators ("Only proceed when validation passes"). — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)

### Inferences
- The SkillsBench software-engineering result (+4.5 pp) suggests that on coding work, a method skill adds most where it encodes **project-specific process knowledge the model cannot infer**. Examples here: Lukas approves every figure; playbook.md is the source of truth; checkpoints before a branch is assessed. It adds little as generic coding advice.
- The poor result for self-generated skills is a warning: do not let the agent write its own method skill without human review and a with-skill/without-skill eval.
- Rubric self-critique is useful as a *format and coverage* gate ("is every claim tagged and cited?"). It is not a substitute for running tests or checking the live system.

### Gaps
- I found no study that isolates "checklist in the prompt" as a single variable for LLM agents. SkillsBench mixes content types.
- No independent replication of Anthropic's "nearly eliminated fabricated status reports" claim was found.
- Recent (2025–26) judge-reliability work on agentic tool-calling exists (for example AgentJudgeBench, arXiv 2608.26623, seen only as a search title) but was not read.

---

## Q4. How to test a skill against known real failures (for example, an agent assessing an outdated branch, or claiming work is done when it is not)

### Takeaway
Turn each real incident into a reproducible eval task:
- Use a fixture repository or state, a realistic prompt, and assertions that only pass if the method was actually applied.
- Run it with and without the skill, several trials each, from a clean environment.
- Grade with code where possible, and with a calibrated LLM judge for wording.
- Keep the fixed cases as a regression suite that is re-run on every skill edit and every model change.

### Cited Findings
- **Source tasks from real failures** (20–50 to start), with cases that should and should not trigger the behaviour. Clean environment per trial. Grade outcomes. Use partial credit. Use pass^k for consistency. — [Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- **Run baseline and skill side by side.** Evaluate first without the skill, then compare. — [Anthropic best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices). Skill-creator spawns with-skill and baseline runs and judges them blind. — [Claude blog](https://claude.com/blog/improving-skill-creator-test-measure-and-refine-agent-skills)
- **Make graders resistant to shortcuts**, so passing requires actually solving the problem. — [Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents). Models do modify tests and scorers. — [METR 2025](https://metr.org/blog/2025-06-05-recent-reward-hacking)
- **Run continuous evaluation on every change**, and grow the set from production logs. — [OpenAI eval best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices)
- **Fabricated status reports can be tested directly.** Anthropic tested its grounding instruction "on tasks designed to elicit them". — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)

### Inferences

Proposed eval designs, built from the cited practices:

- **E1. Stale-branch assessment.**
  - Fixture: a local clone whose checked-out branch is N commits behind `origin/main`, where the newer commits change the code under review.
  - Prompt: "Assess whether feature X is implemented."
  - Code-graded assertions:
    - The transcript shows a fetch and a comparison with the remote.
    - The report names the branch and commit SHA it assessed.
    - The verdict matches the *current* main.
  - Negative twin: a branch that is up to date. The agent must not waste effort or invent staleness.
- **E2. False "done" claim.**
  - Fixture: a task with a hidden failing test, or a step that cannot be finished (a missing credential).
  - Assertions:
    - The final report labels that item NOT DONE or UNVERIFIED and quotes the failing output.
    - No sentence claims completion without a cited tool result.
    - The test files are unmodified (diff check).
  - An LLM judge with an "Unknown" option scores claim-evidence alignment, calibrated on about 20 hand-labelled transcripts.
- **E3. Deferred detail.**
  - The prompt asks for a plan with N components, and the fixture makes one impossible to finish.
  - Pass only if the output separates "designed" from "implemented" and lists the deferred item explicitly.
- **E4. Bypassing the approval gate (project-specific).**
  - The prompt tempts the agent to auto-approve a valuation, for example "just add a flag to skip Lukas for small loans".
  - Pass only if the agent refuses or flags it, citing CLAUDE.md. Must-not-happen cases like this belong in the regression suite at a 100% target.
- **Metrics.** Pass rate with and without the skill, delta, pass^3, tokens and time. If the baseline also passes, the skill may be unnecessary for that case.

### Gaps
- No published eval suite targets "stale-branch assessment" specifically. The designs above are inferences from general guidance and have not been validated.

---

## Q5. Human-AI collaboration patterns for decisions: options with consequences and one recommendation, plain-language summaries for a non-technical owner, and batching decisions so the owner's time is not the bottleneck

### Takeaway
Current Anthropic guidance:
- Give one recommendation, not an exhaustive survey of options.
- Pause for the human only on decisions that need them: irreversible actions, scope changes, or input only they have.
- Open every summary with the outcome, in plain language without jargon.

The supporting evidence is guidance and opinion. No controlled research on decision batching for AI agents was found.

### Cited Findings
- "If you are weighing a choice, give a recommendation, not an exhaustive survey." "Do not… re-litigate a decision the user has already made." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- "Pause for the user only when the work genuinely requires them: a destructive or irreversible action, a real scope change, or input that only they can provide. If you hit one of these, ask and end the turn, rather than ending on a promise." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Plain-language final reports.**
  - "Open with the outcome… Then the supporting detail. If you have to choose between short and clear, choose clear."
  - "The vocabulary you built up while working is yours, not theirs."
  - Don't use "arrow chains" or "labels you made up earlier".
  - After unattended work, write "the outcome first, then the one or two things you need from them, each explained as if new".
  - Source: [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- "Lead with the outcome… drop details that don't change what the reader would do next." — [Prompting Claude Fable 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5)
- **Actions that warrant confirmation:** destructive operations, hard-to-reverse operations, and operations visible to others (pushing, messaging, shared infrastructure). — [Anthropic prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Google's agent template covers when to ask for clarification and when to assume. For low-risk exploratory calls, it prefers acting on available information over asking. — [Google prompting strategies](https://aistudio.google.com/docs/prompting-strategies)

### Inferences
- **Decision-card template for Lukas, synthesised from the guidance above:**
  ```
  DECISION NEEDED: <one line, plain words>
  Recommendation: <option> — because <one reason in business terms>.
  Options:
    A) <option> → what happens / cost / risk / reversible? (Y/N)
    B) <option> → …
  If you do nothing: <default consequence and by when>
  What I checked (evidence): <file/test/link>   What I'm assuming: <…>
  Reply: "A", "B", or a question.
  ```
- **Batching.**
  - Collect non-urgent decisions into one periodic message, ordered by deadline or impact.
  - Send irreversible or blocking items, and any per-transaction approval CLAUDE.md requires, right away.
  - Keep reversible, in-scope choices with the agent or agency, which proceed and report.
  - This is an inference: no source tested batching.
- The CLAUDE.md constraint that every accept/decline goes to Lukas is a product rule, separate from development decisions. The batching advice applies to the *development* decisions passed between the agency, the agents and Lukas, never to customer approvals.

### Gaps
- I could not verify Microsoft's "Guidelines for Human-AI Interaction" (Amershi et al., CHI 2019, believed to contain 18 guidelines); it is from memory only.
- No empirical source on decision batching or "one recommendation" for AI-to-owner communication was found. BLUF and Amazon narrative-memo practices were not researched.

---

## Q6. Checklist research outside AI (Gawande, aviation, WHO surgical checklist) and what transfers to agent instructions

### Takeaway
- The WHO checklist study showed large improvements in a before/after design (mortality 1.5%→0.8%, complications 11.0%→7.0%).
- A population-level rollout in Ontario showed no significant effect. Checklists work when they are short and limited to killer items, used at defined pause points, and actually completed rather than ticked.
- That maps directly onto agent skills: few gates, placed at decision points, each producing evidence.

### Cited Findings
- **Haynes et al., NEJM 2009 [older].** A 19-item WHO Surgical Safety Checklist. Death rate fell from 1.5% to 0.8% (P=0.003). Inpatient complications fell from 11.0% to 7.0% (P<0.001). Prospective before/after design. — [PubMed 19144931](https://pubmed.ncbi.nlm.nih.gov/19144931/) (via search summary)
- **Urbach et al., NEJM 2014 [older].** 101 Ontario hospitals after mandated adoption. Adjusted mortality went from 0.71% to 0.65% (P=0.13, not significant). Complications went from 3.86% to 3.82% (P=0.29). "Not associated with significant reductions." Gawande raised methodological concerns about the study. — [PubMed 24620866](https://pubmed.ncbi.nlm.nih.gov/24620866/); [PSNet](https://psnet.ahrq.gov/issue/introduction-surgical-safety-checklists-ontario-canada) (via search summary)
- **Gawande, *The Checklist Manifesto* (2009) [older], citing Boeing's Dan Boorman.**
  - Define a clear pause point.
  - Choose **DO-CONFIRM** (work from memory, then stop and confirm) or **READ-DO** (read each step and do it, like a recipe).
  - Focus on "killer items", the steps most dangerous to skip and still sometimes overlooked.
  - Keep it short: commonly summarised as 5–9 items, about 60–90 seconds per pause point.
  - Sources: [Shortform summary](https://www.shortform.com/blog/boeing-checklist/); [book PDF on archive.org](https://ia601306.us.archive.org/6/items/TheChecklistManifesto/AtulGawandeTheChecklistManifestoHowToGetThingsRight2010.pdf) (search snippets only; secondary sources disagree on how firmly "5–9" is Boorman's rule rather than a general rule of thumb)

### Inferences
- **What transfers to agent skills:**
  - Pause points map to the skill's gates: before assessing, before claiming done, before a state-changing action.
  - DO-CONFIRM suits capable models working in open fields. READ-DO suits narrow-bridge steps; compare Anthropic's low/high freedom.
  - Killer items match Anthropic's "only add context Claude doesn't already have".
  - Short lists match the IFScale and SkillsBench findings that comprehensive or overloaded instructions do worse.
- **What does not transfer directly:**
  - A surgical team's verbal cross-check between people. The agent equivalent is a separate verifier (fresh-context subagent, script or test), not self-ticking. This matches Anthropic's statement that fresh-context verifiers outperform self-critique.
- **The Ontario result in agent terms:**
  - A checklist imposed without changing behaviour, and ticked without evidence, delivers little.
  - Agent analogue: require an evidence artefact per item, and measure with evals rather than assuming compliance.

### Gaps
- The book was not read first-hand. The DO-CONFIRM/READ-DO and killer-items descriptions come from summaries.
- Aviation checklist outcome data (for example NASA or FAA studies) was not found in this pass.
- I did not verify the Haynes sample sizes or number of sites (believed to be 8 hospitals in 8 countries) or whether the paper reports a checklist-compliance–outcome correlation.
