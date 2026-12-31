# Agency queue — written 31 December 2026, while the agency was down

**For the Chief of Staff.** Everything Lukas asked for while the agency was
offline, in the order to do it. Work top to bottom: for each item, check it,
approve it, push it, then move on to the next one. Read `/AGENTS.md` first, as always.

Ground rules for this whole list:

- **Nothing reaches `main` without your review.** Render deploys from `main`,
  so merging is going live. Run `npm test` and `npm run typecheck` on the
  merged result before every push to `main`.
- **Don't edit `docs/playbook.md`, `AGENTS.md` or either `CLAUDE.md`.**
  Items that need a playbook or rule change are listed in Part C for Lukas.
- **Customer texts:** short sentences, no dashes, no technical words, "our
  team" not Lukas's name, "shop" not "office", "message us on WhatsApp" not
  "contact the shop".
- When an item is done, tick its box in this file and push the tick.

---

## Part A — Branches waiting for review and merge (do these first)

Merge in this order. The order matters: A2 was built on top of A1.

- [ ] **A1. `claude/journey-2026-12-11`: 23 commits, 13 to 23 December.**
  This is the agency's own December work. It's on GitHub but has never been
  merged, so the live site and agent still run without it. It merges into
  `main` cleanly. It includes:
  - The welcome-back fix (97b10d1). A customer returning after days who
    names a new item now gets through, "Hi" is no longer taken as an answer,
    and there's the "Reply 1 to carry on… or 2 for something new" prompt.
  - "Send for review" WhatsApps Lukas (134f08e). Failed sends go out when he
    next writes, and the customer page never waits.
  - All customer and staff texts in Lukas's approved wording of 21 and
    23 December, with no dashes.
  - The real "We can't find that page" 404 page, robots.txt and sitemap,
    lighter pages, keyboard and screen-reader fixes, staff pages on a phone.

  **Check before merging:** run `npm run sim` through Lukas's live
  conversation from 23 December. He wrote "Hi" and was told "Welcome back,
  Hafeni… Acer Aspire Lite 15 2024. Shall we carry on…". He then wrote
  "iPhone 11, 128gb". Confirm the agent moves on to the iPhone. Run it with
  the AI on and off, and send Lukas the transcript.

- [ ] **A2. `claude/website-review-fixes-v2`: 1 commit (e49cbb1), built on A1.**
  Fixes from Lukas's website review on 31 December:
  - "Eppic Pawn Shop" above the menu.
  - The WhatsApp number as a tap-to-chat link on every page, and Call and
    WhatsApp buttons on the Visit page.
  - A homepage line saying what the shop does, with categories read from the
    playbook.
  - A pawn browser icon served once as `/favicon.svg`.
  - A shorter top picture on the phone value form.

  All 1,409 tests pass on A1 plus A2, including the 9 browser tests (run
  with `PLAYWRIGHT_CORE` and `CHROME_PATH` set). The homepage stays under its
  24,000-byte limit. Look at it on a phone before merging.

  **Don't merge `claude/website-review-fixes`** (without `-v2`). It was the
  same work cut from `main` before A1 was found, and it clashes with A1.
  Delete it once A2 is in.

- [ ] **A2b. `claude/website-faq-whatsapp`: 2 commits, built on A2.**
  Done from Part B while the agency was down (B2 and B4):
  - A `/questions` page, "Common questions", with every fact read from the
    playbook. It publishes no interest rate, because of architecture
    Section 0, and promises no review time.
  - The footer WhatsApp link opens with "Hi, I have a question." already
    typed.
  - The error pages' WhatsApp number is now a tap link.
  - The shop name at the top is 40px tall to tap (it was 24px).

  All 1,413 tests and 9 browser tests pass on A1 plus A2 plus A2b. The
  homepage is 23,972 bytes, under its limit. Merge it right after A2.

- [ ] **A3. `claude/process-engine-research` (09a62d8) and
  `claude/process-engineer-v3` (f2adf82).** Documents and a Claude skill
  only, with no app code. Review and merge when convenient. v3 (31 December)
  replaces both v1 and `claude/process-engineer-v2`, so don't merge v2.

- [ ] **A3b. `claude/whatsapp-agent-blueprint` (built on the journey
  branch).** One document, `docs/blueprints/whatsapp-agent.md`, no app code.
  Merge after A1. Its §7 lists gaps X1–X6 and acceptance tests T1–T11:
  build X2 (durable inbound table) first; X1 waits for Lukas's answer to Q2.

- [ ] **A4. Anything still only on the Mac.** The 13 December report
  mentioned the launcher fix, task 19 (c2548df), committed locally. If any
  Eppic work exists only on the Mac, push it to a branch first (never
  `main`) and add it to this list.

---

## Part B — Work to build, in priority order

Each item: branch from `main` after Part A is merged, keep tests green,
push the branch, and tick it here. Lukas reviews before anything goes live.

### B1. Two scripted-reply bugs in the WhatsApp agent (found 23 December)

The simulator showed both with the AI off. Check them on `main` after A1,
because A1 may have changed this code. Fix whichever still happens.

> 1. On the second try at the name question, the agent accepts an item
>    description ("Samsung Galaxy S23, 256GB") as the customer's name.
> 2. "Yes charger, no box", sent when we ask for a photo of the item, is
>    read as "no photo".
>
> Add a test for each. Then run 20 realistic customer conversations through
> `npm run sim` with the AI switched on and send Lukas the transcripts.
> Include phones, laptops, a car, someone who only sends voice notes, and
> someone who haggles.

### B2. ~~Make the WhatsApp number on the 404 page tappable~~ Done in A2b

The journey branch's error page ("We can't find that page") prints "Or
message us on WhatsApp at 081-813-1462." as plain text. Use the same
tap-to-chat link as the footer (`whatsappAnchor` in `src/web/pages.ts`,
after A2). This is a one-line change.

### B3. Reliability check: report only, build nothing yet

> Use these four lessons at designed-to-scale.vercel.app as a checklist,
> not a build plan: Observability, Message Queues, Transactions, Files &
> Media. Check that:
> 1. a failed WhatsApp to Lukas is noticed the same day;
> 2. approval requests wait and retry instead of disappearing;
> 3. nothing (an application or a payout) can happen twice;
> 4. uploads are stored safely and enquiry photos are deleted after 5 days.
>
> Report what already works and what doesn't. Don't build anything new
> until Lukas has seen the report.

### B4. ~~A ready-typed WhatsApp button and "Common questions"~~ Done in A2b

Kept for the record. It was built as its own page, `/questions`, not a
homepage section, because the homepage is held under 24,000 bytes. The
ready-typed message is on the footer link on every page.

A2 makes the number tappable. This adds a proper button and answers.

> Add a WhatsApp chat button to every page. It should open WhatsApp to the
> shop's real number with a ready-typed message like "Hi, I'd like to pawn
> my…". Also add a short "Common questions" section to the homepage covering
> what we take, what to bring, hours and address, how long a review takes,
> and how repaying works. All answers must come from the playbook, not be
> written into the page. Don't build a website chatbot.

Lukas decided on 23 December: **no website chatbot**. The WhatsApp agent is
the chatbot.

### B5. Facebook prices by screenshot, never by scraping

> We will not automate Facebook in any form: no Playwright, no login, no
> scraping. Instead, let Lukas or the inspector send a Facebook Marketplace
> screenshot to the agent on WhatsApp with the word PRICE. The agent should
> read the item, price, location and date. Save it as Facebook evidence
> (weight 0.6, asking-to-sold haircut applied) and reply with what it saved,
> so it can be corrected. Check first whether any of this exists already.

Only staff and the owner may do this, never customers. That fits the
existing staff roles, so no new permission tier is needed (AGENTS.md
rule 5).

### B6. A settings tuner for the valuation engine (the AutoResearch method)

Based on karpathy/autoresearch. That project's idea is a fixed scorecard,
one file of settings, and a loop that tries changes and keeps only what
scores better. Here the scorecard already exists (`src/valuator/benchmark.ts`).
Two differences from AutoResearch: **it suggests and never changes
anything**, and **it uses no AI agent**.

> 1. Let `appraise()` take an optional settings object, defaulting to the
>    approved values in standards.ts. With no settings passed, behaviour
>    must be exactly the same as now.
> 2. Write a script (`npm run tune`) that reads the live database without
>    changing it. For each category, it runs the existing benchmark with
>    candidate values for ASKING_TO_SOLD, TIER_WEIGHT, STALE_WEIGHT,
>    OUTLIER_MADS and the CONDITION grades. Tune on the oldest 70% of cases
>    and confirm on the newest 30%.
> 3. Reject any candidate that raises the overvaluation rate or fails the
>    BENCHMARK limits. Suggest nothing for a category below its BENCHMARK
>    sample size.
> 4. Output: a short report for Lukas showing current versus suggested
>    values, the error and overvaluation rates before and after, and the
>    number of cases. It changes no settings. Lukas approves changes one at
>    a time.
> 5. No AI calls, and no data leaves the server. Add tests with made-up
>    cases showing that a known better value is found and that a change
>    raising overvaluation is rejected.

**First, ask Lukas how many benchmark cases each category has** (Prices
page). With only a handful, the tuner has nothing to learn from. The first
job is then entering past sale prices, not code.

---

## Part C — Waiting for Lukas (don't build these until he decides)

- [ ] **Depreciation formulas.** The researched model is
  V(m) = new price × (1 − L) × e^(−k·m) × grade × mileage, where m is age in
  months. Values to approve:
  - **Phones:** iPhone L 0.20, k 0.029. Samsung Galaxy S/Z 0.38/0.035.
    Other Android 0.45/0.045.
  - **Laptops:** MacBook 0.11/0.026. Business Windows 0.15/0.030.
    Mainstream Windows 0.13/0.038. Budget 0.25/0.045.
  - **TVs:** premium 0.05/0.025. Mid-range 0.05/0.032. Budget 0.35/0.035.
  - **Consoles:** Switch 0.10/0.003. PS5 0.20/0.004. Xbox Series 0.25/0.006.
  - **Cars:** Toyota bakkie/SUV/Corolla 0.05/0.0083. Mainstream
    0.08/0.0133. Luxury 0.10/0.0183. Chinese 0.12/0.0183.

  Values marked as assumptions in the research doc need calibrating against
  our own sales. Once Lukas approves, he adds a playbook section, and only
  then is it code: age old prices with P_today = P_seen × e^(−k·Δmonths),
  and depreciation must never raise a figure.
- [ ] **Declaration under N$5,000 with no receipt.** Is a declaration the
  customer signs on the website (and again on paper at the shop) enough,
  or is a police declaration needed?
- [ ] **Laptop without its charger.** Decline it, or accept it and deduct the
  cost of a new charger?
- [ ] **Collection page wording.** The playbook says "A 65-inch television.
  Anything larger is not collectable". The proposed wording is "TVs up to
  65 inches. Anything larger can't be collected." Only Lukas edits the
  playbook.
- [ ] **"Shop" in the menu while the shop window is empty.** He asked for it
  to be prominent, and a test protects that. Keep it, or hide it until
  there is stock?
- [ ] **"Pawn. Shop. Discover."** is approved design copy (6 December). Keep
  it, or replace it? A2 adds a plain line under it instead.
- [ ] **A logo image** for link previews (og:image). Needs a picture from
  Lukas.
- [ ] **CLAUDE.md and the playbook disagree about the phone number.**
  CLAUDE.md says the customer's number is collected before the check. The
  playbook and the code ask for it after 3 minutes, and it's optional.
  Lukas should make CLAUDE.md match.

---

## Part D — Lukas's own jobs (no code, but they block launch)

The WhatsApp agent can't serve real customers until these are done:

1. **Register the shop's own number with Meta** (`docs/whatsapp-setup.md`,
   Phases 1–3). It still runs on the test number +1 555-169-9616, which
   only reaches 5 hand-added phones. The website shows 081-813-1462, which
   doesn't reach the agent yet. Business verification takes days, so start
   it first. Registering deletes that SIM's normal WhatsApp for good. Don't
   use Lukas's own phone, because approvals come to him there.
2. **A permanent access token**: a System User token with expiry "Never",
   set as `WHATSAPP_TOKEN` in Render. The API Setup token dies after 24 hours.
3. **Check the AI is switched on.** Open `/diagnostics/<key>` on the
   website and look. Without `OPENAI_API_KEY` in Render, the agent uses
   fixed scripted replies. Never paste the key into a chat.
4. **A storage disk in Render**, mounted at `/var/lib/eppic`, so records
   survive a restart. Never change `EPPIC_MEDIA_KEY`.
5. **Enter past sale prices** on the Prices page. Both the benchmark and B6
   need them.
