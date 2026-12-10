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
