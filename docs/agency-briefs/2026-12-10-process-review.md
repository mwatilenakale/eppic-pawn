# Brief: process review of the website and the WhatsApp conversation

**From:** Lukas (owner), 10 December 2026
**To:** the development agency
**Use:** the `process-engineer` skill — all four stages
**Output:** recommendations and a plan. **Do not build in this pass.** The owner
signs off the plan first.

---

## What the owner wants

In his words:

> *"Review the website layout according to the process. Same with the
> conversation design according to the end-to-end process. And recommend
> improvements on the website. I love the design, the format, the colors,
> typography. It's just that I feel like some pages are not there."*

> *"The page for the staff: once the pre-screening is done, the customer now
> crosses over to where they qualify to bring in their item for final
> verification."*

> *"The steps — there's a quote there, I don't understand that."*

> *"Collection is not like a page — or should it be a page? Use best
> practices."*

> *"To optimise speed — it must be fast."*

So: **keep the look exactly as it is.** The problem is flow — pages that do not
exist, steps that do not make sense, and stages of the business with nothing
on screen for them.

---

## Rules for this work — read before Stage 1

1. **The owner approves every figure and every acceptance. Permanently.** Root
   `CLAUDE.md`. Your efficiency audit will see this as a slow manual handoff.
   It is not to be removed, skipped or put behind a flag. Make it *faster* —
   one tap, better information — never optional.
2. **Rules live in `docs/playbook.md`.** Rates, the minimum loan, fees, the
   silence limit, the address and opening hours — all read from there. Never
   type one into code or into a page.
3. **Customers read "our team"**, never a name (playbook header).
4. **Every figure is preliminary** until the item is inspected. The agent never
   agrees a number; haggling goes to the owner (playbook section 3).
5. **Do not redesign the visual layer.** Colours, typography, motion and layout
   format are approved — `docs/design/visual-design-standard.md` and
   `docs/design/eppic-approved-motion.html`. New pages use that system as it is.
6. **Do not change a rate, term or fee.** Where the process needs a rule the
   playbook does not have, list it as an owner decision. Do not invent it.
7. **Work from `main` as it is now.** Verify each claim against the running
   code and the live site before writing it down. An earlier brief on this
   project described a branch that was already out of date and was wrong
   because of it.
8. **Write everything into this repository**, under `docs/processes/`. Research
   notes can also go to Obsidian, but the specs the code is built from live
   with the code.

---

## Read first

| File | Why |
|---|---|
| `CLAUDE.md` (root) and `whatsapp-agent/CLAUDE.md` | Non-negotiables |
| `docs/playbook.md` | Every rule. Sections 2–9 are the stages of the business |
| `docs/architecture.md` | Components, and the open regulatory question in section 0 |
| `docs/processes/README.md`, `TEMPLATE.md` | The method and spec format already agreed |
| `docs/processes/01-enquiry-to-visit.md` | The first spec, with the owner's decisions |
| `docs/conversation-design.md` | Research on the WhatsApp conversation, with decisions |
| `docs/design/visual-design-standard.md` | The design you must keep |
| `whatsapp-agent/src/server.ts`, `src/web/*.ts` | The pages that actually exist |

---

## What is already known — verify, then build on it

**Pages that exist on `main` (10 December):**

| Who | Pages |
|---|---|
| Public | `/` · `/value` (+ result and *pawn / sell / talk to our team*) · `/apply` · `/shop` · `/collection` · `/visit` · `/privacy` · `/terms` · `/data-deletion` |
| Customer, private | `/application/…` (email-verified application, uploads, progress) · `/c/…` (signing) |
| Staff | `/staff/…` dashboard · `/applications` · `/inspections` · `/prices` |

**Findings already made:**

1. **There is no end-to-end process.** The playbook has the *rules* for each
   stage, spread across sections 2–9. Section 7 sketches intake in four
   bullets and stops at signing. Nothing describes the whole journey from
   first message to repayment or sale. `docs/processes/` has spec 01 only;
   02–05 are listed but unwritten. **Confirm this, then fix it first** — the
   page review depends on it.
2. **Two ways to get a valuation.** `/apply` (the older form) and `/value` (the
   newer Value Checker) are both linked from public pages. A customer can
   reach a figure by two routes that look and behave differently.
3. **The step bar on `/apply` reads *Item → Details → Estimate → Quote*.** The
   owner does not understand "Quote" — it reads as a second word for the
   estimate. The steps should be the process's stages in the customer's words.
4. **The crossover has no page.** After the figure is approved and accepted,
   the customer should move into *"you qualify — bring it in for final
   verification."* Nothing on the site is that step: no *"you qualify"* page,
   no booking, no reminder. On the staff side there is an inspection
   worksheet but no view of *who is coming in today, and what to check*.
   Playbook section 7 already describes the intent: *"the in-person visit
   becomes confirmation, not data collection."*
5. **Collection is an information page only.** The one way to *ask* for it is a
   dropdown inside the private application. There is no request, no booking,
   and no confirmation of the fee before anyone sets off — which the playbook
   requires.
6. **Gaps already logged for you:** an agreed counter-offer has nowhere to be
   recorded; the approval message lists photos as text instead of sending
   them; the address and hours are in the playbook but nothing reads them;
   the loan agreement hard-codes *"Windhoek, Namibia"* in
   `src/contract/document.ts`; public holidays are unknown to the system; a
   reminder template for later visits does not exist.

**Speed, measured from outside Namibia on 10 December:**

| | |
|---|---|
| Page first byte | 0.22 – 0.54 s |
| Page size | 20 – 26 KB, no external fonts, scripts or images |
| **Value check** (live estimate, `/apply`) | **14.9 s** |

The pages are already fast. **The value check is the wait that matters.**

---

## Stage 1 — Deep research

Distinguish sources from estimates. Questions to answer:

1. **Online pawn journeys.** How do established online pawn and buy-back
   services take a customer from a figure to a handover? Look at services
   that do online valuation plus collection or drop-off (for example Cash
   Converters' online quotes, and online pawnshops with pickup such as
   PawnHero) — verify each before citing it. What happens between "accept the
   offer" and "hand over the item", and how do they cut no-shows?
2. **Appointment booking and no-shows.** What actually reduces no-shows for
   short-notice, in-person appointments? Reminder timing, confirmation
   requests, rebooking.
3. **Collection as a service.** Page, step, or both? How is a fee disclosed
   before booking, and how is the size limit made clear?
4. **WhatsApp interactive messages.** Reply buttons and list messages let a
   customer tap *Pawn it / Sell it / Think about it* instead of typing. What
   are the limits, and which steps in spec 01 should use them?
5. **Speed in this market.** Realistic mobile conditions in Namibia, and a
   performance budget that keeps pages fast on them. What makes a 15-second
   wait feel acceptable, and what makes it feel broken?

Output: `docs/processes/research/2026-12-process-review/01_DEEP_RESEARCH.md`

---

## Stage 2 — The end-to-end process, then the page review

### 2a. Write the process first

1. **`docs/processes/00-end-to-end.md`** — the whole journey on one page:
   every stage from first message to repayment or sale, every actor
   (customer, AI, staff, owner), both channels (website and WhatsApp) and the
   point where they meet. A Mermaid `stateDiagram-v2`, plus a table of stages
   with the playbook section governing each.
2. **Specs 02–05** from `TEMPLATE.md`: visit to signed contract; loan running
   (reminders, repay, extend); forfeit to sale; collection.
3. Update **01** if research changes it.

Where the process needs a rule the playbook does not have, list it as an
owner decision. Do not write the rule.

### 2b. Review every page against the process

A matrix: **each stage × each actor → the page or message that serves it**,
marked *exists / missing / confusing*. Then answer specifically:

1. **The crossover.** Design the customer's *"you qualify — come in"* page,
   with the booking and reminder plan from spec 01 step G; and the staff view
   of *expected visits*, *check-in*, and *what to verify for this item*, linked
   to the existing inspection worksheet.
2. **One valuation route.** `/apply` or `/value` — recommend one, and what
   happens to the other.
3. **The step bar.** Replace *Item → Details → Estimate → Quote* with the
   stages of the process, in the customer's words.
4. **Collection.** Page, step, or both — recommended from the research. The fee
   is agreed before anyone sets off (playbook, *Collecting an item*).
5. **Website and WhatsApp agree.** Same questions, same figures, same steps,
   same wording.
6. **Navigation.** What each kind of visitor needs to reach, and whether the
   menu gets them there.

Show each new or changed page as a mock-up in the **existing** design.

Output: `docs/processes/research/2026-12-process-review/02_PROCESS_BLUEPRINT.md`

---

## Stage 3 — Speed and efficiency

The owner: *"It must be fast."* Three kinds of fast:

1. **Pages.** Set a budget, keep zero external assets, and test on a
   throttled mobile connection rather than an office line.
2. **The value check — 14.9 s.** Measure cache hits against misses, how much
   the nightly refresh of popular products already covers, and what would
   make a miss faster. Show progress while it runs. Accuracy and the owner's
   approval are not traded for speed.
3. **The process.** Time from first message to figure; **time for the owner to
   approve** — make the approval message answerable in one tap; booking to
   arrival. The fastest step is the one that no longer has to happen — but
   never the owner's approval.

A **Before vs. Optimised** table, and KPIs. The one that matters most is
**accepted figure → arrived at the shop.**

Output: `docs/processes/research/2026-12-process-review/03_EFFICIENCY_AUDIT.md`

---

## Stage 4 — The plan

1. Tasks in dependency order. Each with: what, why (which process step), files,
   acceptance test, size.
2. **Owner decisions**, separately, in plain language.
3. A one-page summary for the owner: **the ten most valuable changes**, in plain
   words, with mock-ups.

Output: `docs/processes/research/2026-12-process-review/04_EXECUTION_PLAN.md`

---

## Done means

- Every stage of the business has a page or message for every actor who needs
  one — or a named gap.
- Every recommendation names the process step it serves, and its source.
- No visual redesign. New pages use the existing design system.
- Nothing hard-coded. Nothing removes or bypasses the owner's approval.
- Owner decisions are listed, not assumed.
- Nothing is built until the owner has signed off the plan.
