# 04 — Execution plan

**Brief:** Stage 4. **Nothing here is built until Lukas signs off.**
Sizes: S ≈ half a day, M ≈ 1–2 days, L ≈ 3+ days (agent time).

---

## For Lukas: the ten most valuable changes

1. **One way to value an item.** Everything goes through the Value Checker, and choosing *Pawn* no longer makes customers type it all again.
2. **A "you qualify, bring it in" page.** After your team approves the figure, the customer picks a time and sees exactly what to bring, where, and when we're open. *(mock-up: blueprint Q1)*
3. **WhatsApp asks "today or tomorrow?"** and sends the confirmation with the address, hours and reference.
4. **Visit reminders**: evening before, an hour before (*"are you on your way?"*), one follow-up if missed, never at night.
5. **"Expected today" for staff**, with check-in and the list of what to verify for that item. *(mock-up: blueprint Q1)*
6. **Approve in one tap.** *Approve · Change figure · Decline* buttons on your approval message, with the photos attached. Still always you.
7. **Record an agreed haggle figure**, you only, so the shop sees it when the customer arrives.
8. **Loan reminders actually go out.** The 3-day reminder and the final notice are built but nothing sends them today.
9. **Clear steps**: *Your item → Its value → Our team checks → Bring it in → Cash* replaces "…Estimate → Quote".
10. **Collection as a choice at "Bring it in"**, with the N$ fee agreed before anyone sets off.

No change to colours, type, layout, rates, terms or fees.

---

## Owner decisions (needed before the tasks marked ⛔)

**All answered by 11 December 2026** (`docs/agency-briefs/2026-12-11-owner-decisions.md`):
D1 holidays checked; D2 slots kept, 30 min × 2; D3 Windhoek, N$70.00 fixed;
D4 the wording below, sent only with a payment method; D5 and D6 reworded;
D7 yes; D8 back to Lukas, unchanged. The table below is kept as asked.

| # | Question | Needed by | Recommendation |
|---|---|---|---|
| D1 | **Public holidays:** list the year's dates in the playbook header (you add proclaimed days)? | T4 | yes, one table under *Opening hours* |
| D2 | **Visit slots:** how long is a visit slot, and how many customers per slot? | T4 | 30 min, 2 per slot |
| D3 | **Collection:** service area; when the fee is paid; kept if the item fails or nobody is home; who drives | T10 | Windhoek only; paid on collection; kept if nobody is home, refunded if we decline the item |
| D4 | **Reminder template** for visits more than a day out: approve the wording to submit to Meta | T5 | *"Hi {{1}}, a reminder of your visit to Eppic Pawn Shop on {{2}} at {{3}}. Reply YES, or a better time."* |
| D5 | **Playbook §12** still says address and hours are *"unconfirmed"*; please reword it (agents can't edit) | T4 | point §12 to the header |
| D6 | Root `CLAUDE.md` says *"the website shows an estimate"*, which is now true only for cleared categories (already noted) | — | reword |
| D7 | **Car no-shows:** do you want a "phone this customer" prompt instead of an automated reminder for cars? | T5 | yes (a person calling beats an automated message: research §2) |
| D8 | Final figure lower than preliminary: always back to you? | — | yes, unchanged |

---

## Tasks, in dependency order

| # | What | Why (step) | Files | Acceptance test | Size |
|---|---|---|---|---|---|
| **T1** | Record `duration_ms` and `cache` (`hit`/`miss`) on every value check; show hit rate, median, p90 on the Prices page | 03 §2: measure before optimising | `web/value-checker.ts`, `store/schema.ts` (migration), `web/prices.ts` | a hit and a miss in tests store both fields; the Prices card shows them | S |
| **T2** | One valuation route: homepage cards → `/value`; `/value/<id>/go/pawn\|sell` → application pre-filled from the check; `/apply?category=` → 303 `/value?category=`; `/apply` no longer prices | blueprint Q2; 00 stage 1–4 | `web/pages.ts`, `web/value-checker.ts`, `server.ts`, `web/applications.ts` | no route reaches `priceIt` from `/apply`; Pawn after a check needs no re-typing; old links redirect | M |
| **T3** | Step bar: five steps, customer words, one component on every customer page; same words on WhatsApp | blueprint Q3 | `web/pages.ts`, `web/value-checker.ts`, `web/applications.ts`, conversation copy | snapshot test of the labels on each page | S |
| **T4** ⛔D1 D2 D5 | Read address, hours, holidays from the playbook header; `openSlots(now)` = next two open days; `/visit` and the agreement (`contract/document.ts`) use them | 01 step G; 01 §10 | `playbook/` loader, `business-date.ts`, `web/pages.ts`, `contract/document.ts` | Saturday 14:00 → Mon/Tue offered; a listed holiday never offered; a Sunday holiday shifts to Monday (Act s 1(2)); agreement shows the address | M |
| **T5** ⛔D4 D7 | Visits: `visits` table (time, reference, status); WhatsApp step G (*today/tomorrow* buttons, confirmation); reminder scheduler per spec 01 (never 20:00–08:00, one follow-up, reply resets); crossover page `/application/<id>/visit` | 01 step G; blueprint Q1 | `store/schema.ts`, new `src/visits/`, `brain/`/`intake/`, `whatsapp/` (interactive), `web/applications.ts` | spec 01 reminder table as tests on a fake clock; no message in quiet hours; check-in stops reminders | L |
| **T6** | Owner records an agreed figure after a haggle (owner-only command; `SAY` still moves no money) | 01 §10, playbook §3 [gap] | `approval/`, `router.ts` | staff can't use it; the ledger is untouched; the arriving customer's file shows the new figure | S |
| **T7** | One-tap approval: reply buttons on the approval message + item photos (never ID) inside the 24 h window; typed commands unchanged | 03 §3; 01 §10 | `approval/index.ts`, `whatsapp/` | button reply == typed APPROVE; *Change figure* asks the amount; *Decline* asks the reason | M |
| **T8** | Staff **Expected today** + check-in + the item's own "what to verify" list linked to the worksheet | 02 steps A–C | `web/dashboard.ts`, `web/inspections.ts`, `inspection/` | check-in records the time and stops reminders; the list includes "not sure" answers and missing documents | M |
| **T9** | Collections scheduler (existing task 008): send §8 reminder and final notice on schedule | 03 step B/E | `book/collections.ts`, `server.ts` | each loan gets exactly one reminder and one final notice; nothing after grace | M |
| **T10** ⛔D3 | Collection as a choice in step ④, with explicit fee agreement and owner confirmation | 05 | `web/applications.ts`, `src/visits/` | no request is saved without the fee tick; vehicles never see the option | M |
| **T11** | Navigation: Value an item · My item · Visit us · Shop | blueprint Q6 | `web/pages.ts` | snapshot; every link resolves | S |
| **T12** | Throttled-mobile page budget check (Playwright, before deploy) | 03 §1 | `test/` or `scripts/` | fails over budget or on any external host | S |
| **T13** | WhatsApp pricing questions = website pricing questions (one list per category) | blueprint Q5 | `requirements.ts`, `intake/` | same question ids on both channels | M |

**Order:** T1 → T2 → T3 → (D1, D2, D5) T4 → (D4) T5 → T8 → T6, T7 → T9 → (D3) T10 → T11, T12, T13.
T1, T6, T9 and T12 have no dependencies and can run in parallel.

**Every task:** `npm test` and `npm run typecheck` pass; no figure, rate or fee typed into code; the owner's approval is untouched or faster; the design system is unchanged.

---

## Round 2 — Lukas's decisions of 11 December 2026 (for sign-off; nothing built)

T1–T13 are built and live (`main` @ ba4d5c4). This round builds the brief
`docs/agency-briefs/2026-12-11-owner-decisions.md`, in **Lukas's order**. The
process is in spec 01 section 12, spec 02 section 12, spec 05 and spec 00.

### Before vs. after (website, one customer, uncleared category)

| | Today | After |
|---|---|---|
| Pages to a figure | 2 (form → result page) | **1** (result under the form) |
| Fields before a figure | item + condition | item + condition + Yes/No box and charger + **name, phone** |
| Fields after choosing Pawn/Sell | name, phone, email | **email only** (name and phone already given) |
| Who sets a new figure | nobody — *"our team values it"*, no route to Lukas | **Lukas**, within 5 min on the page, or later on WhatsApp |
| Visit possible with documents missing | yes, both channels | **no**, both channels |
| Paid messages | the update template for late reminders; loan reminders | loan reminders only (their decision unchanged); none for figures or visit reminders |

The bottleneck moves to **Lukas's answer time** on website figures — a
protected gate: faster (one-tap buttons, T7, already built), never skipped.

### Tasks, in dependency order

| # | What | Process | Where | Acceptance (Given / When / Then) | Size |
|---|---|---|---|---|---|
| **R1** | The result on the same page as the form: the post renders `/value/<id>` as the form, filled in and editable, with the result under it | 01 §12 *W2* | `web/value-checker.ts` | Given a check, when the result shows, then the form with their answers is on the same page and *Check again* re-runs it | S |
| **R2** | A new figure to Lukas first: name and phone on the form; uncleared → the WhatsApp approval message (*from the website*); the page waits up to the playbook wait, then **Get my figure on WhatsApp** (`wa.me`, reference typed in); out of hours, no wait; the approved figure stored as data; one pending approval per phone; a daily ceiling | 01 §12 *W1–W4* | `value-checker.ts`, `approval/`, `router.ts`, playbook header | Given an uncleared check, when Lukas approves within the wait, then the figure is on the page and an `approvals` row records who, when and how much. Given he is silent past the wait, then the button shows and no message is sent until the customer writes. Given it is 22:00, then no wait. Given the customer never taps, then nothing is sent | L |
| **R3** | Box and charger: Yes / No on both channels; laptops require the charger (playbook §5); a missing charger takes off a **replacement price per category** from the playbook; the box's 3% moves to the playbook. Replacement prices researched with sources for Lukas to confirm **before** they go in | 01 §12 *B* | `valuator/condition.ts`, `valuator/standards.ts`, `value-checker.ts`, `intake/`, playbook §3/§5 | Given a phone with no charger, then the estimate is less the playbook's replacement price and says so. Given a laptop with no charger, then nothing is priced and the customer is told to bring it. Given the form, then nothing is pre-answered | M |
| **R4** | The critical uploads gate: a checklist; submit, slots and collection unavailable until complete; cars a certified copy; WhatsApp offers no visit until received; the list per category in playbook §5 | 01 §12 *U*, 05 | `web/applications.ts`, `intake/agent.ts`, `requirements.ts`, playbook §5 | Given an application missing the ID, when they try to submit or book, then they cannot, and the checklist says what is missing. Given a car, then a certified copy is asked. Given WhatsApp, then *"I'll bring it"* is answered with *"we need it before we can book you in"* | M |
| **R5** | Visit slots: 30 min, 2 per slot, from the playbook; full slots not offered; reminders only inside the 24-hour window; the paid update-template fallback switched off; the D4 template behind one playbook switch (*paid reminders: off*) | 01 §12 *S* | `visits/`, `intake/agent.ts`, `web/applications.ts`, playbook header | Given two bookings at 10:00, then 10:00 is not offered to a third. Given a reminder due outside the window and paid reminders off, then nothing is sent and the visit record says so | M |
| **R6** | Car no-show: *"Phone this customer"* to staff and Lukas, and on the dashboard, instead of the automatic follow-up | 01 §12 *S*, 02 §12 | `visits/reminders.ts`, `dashboard/` | Given a car visit an hour past, when it is missed, then staff get the prompt and the customer gets no automatic message | S |
| R7 | The order of the steps (instruction 5) on the step bar, the menu and WhatsApp | 00 | `steps.ts`, `pages.ts` | Given any page, then the bar shows the agreed steps in order | S |
| R8 | Walk-in card: a printable page with the link and a QR code drawn on the site | 02 §12 | `web/` (staff page) | Given the staff link, then a printable card with no outside resource | S |

R1 first (it is the page R2 builds on). R3–R6 do not depend on R2. R7 and R8
follow sign-off of the step order (owner decision 3 in the summary).

**Every task:** tests and typecheck pass; every amount, time and list in
`docs/playbook.md`; no figure reaches a customer without Lukas or a cleared
category; nothing to `main` without the chief of staff's approval.

### Measure (once live)

Checks per day, and how many go to Lukas; minutes from check to his answer;
share answered inside the wait; *Get my figure* taps; accepted → uploads
complete → booked → arrived; messages sent per month against Meta's 1,000.
