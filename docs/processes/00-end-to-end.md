# 00 — End to end: first message to repayment or sale

**Status:** Draft, 10 December 2026; updated 11 December 2026 with Lukas's
decisions (`docs/agency-briefs/2026-12-11-owner-decisions.md`). For Lukas to agree.
**Owner of decisions:** Lukas
**Last checked against the live system:** 11 December 2026, `main` @ ba4d5c4

This is the whole business on one page. Each stage has its own spec with the
detail, and its rules live in the playbook. This page shows only the order,
who acts, and where the website and WhatsApp meet.

---

## The journey

```mermaid
stateDiagram-v2
    [*] --> Enquiry: WhatsApp message / website visit
    Enquiry --> Priced: item known, pricing answers in
    Enquiry --> Ended: silence limit / not something we take
    Priced --> OwnerCheck: value check done, or Pawn/Sell chosen on the website
    OwnerCheck --> FigureSent: owner APPROVE / APPROVE amount
    OwnerCheck --> Ended: owner DECLINE / under minimum loan
    FigureSent --> Haggle: customer pushes back
    Haggle --> FigureSent: owner records agreed figure
    FigureSent --> Booked: accepts and books a time or a collection
    FigureSent --> Ended: says no / silence limit
    Booked --> Booked: reminder plan, rebooked
    Booked --> Arrived: staff check in, or collected item arrives
    Booked --> Ended: missed + follow-up unanswered
    Arrived --> Inspected: staff inspection worksheet
    Inspected --> Released: owner releases final figure
    Inspected --> Ended: owner holds / declines
    Released --> Signed: customer signs at the shop, paid out
    Signed --> Bought: sale outright, item is stock
    Signed --> LoanRunning: pawn, the 30-day clock starts
    LoanRunning --> Repaid: paid in full, item returned
    LoanRunning --> Extended: owner grants extension (75% test)
    Extended --> LoanRunning
    LoanRunning --> Grace: due date passes unpaid
    Grace --> Repaid
    Grace --> Forfeited: grace ends, owner confirms 4 questions + SELL
    Forfeited --> Listed: staff photograph, item listed
    Bought --> Listed
    Listed --> Sold
    Repaid --> [*]
    Sold --> [*]
    Ended --> [*]
```

## Stages, actors and rules

**The order of the online steps (Lukas, 11 December 2026 — planned, not yet
built; plan R1–R6 in `research/2026-12-process-review/04_EXECUTION_PLAN.md`).**
Every customer, website or WhatsApp, does steps 1–5 online first. **Nobody
comes to the office, and nobody is collected from, before step 5 is done.**

1. Pre-screen — the item questions
2. Their details, including the phone number
3. The estimate — shown at once in a cleared category; otherwise a new figure
   that goes to Lukas first
4. They accept it
5. They upload everything critical (ID; for a car a certified copy; the
   ownership declaration or proof; the item photos)
6. They book a 30-minute visit slot, or ask for collection where offered
7. Visit or collection: inspection, the final figure (Lukas), the contract

**Walk-ins** are told to do steps 1–5 on the website first, on their own phone
at the counter; staff do not fill it in for them (a printed card with the
link and a QR code). **The inspection sets the final amount**: the estimate is
never the offer, and a final figure below it always goes back to Lukas.

| # | Stage | Customer | AI / system | Staff (hire) | Owner | Playbook | Spec |
|---|---|---|---|---|---|---|---|
| 1 | Enquiry | messages or opens the site; sends item photos and specifications (no ID); **on the website, gives name and phone before the check (planned)** | greets, recognises the item, asks pricing questions, reads photos | — | ACCEPT/REFUSE for items outside the five categories | §2, §6, §9 *Pictures* | 01 A–C |
| 2 | Value check | waits | prices from `market_evidence`, or researches | — | — | §3, §9 *AI spend* | 01 D |
| 3 | Owner check | waits (*"our team is checking"*); **on the website, on the same page, up to the playbook's wait (5 min, planned)** | sends him item, answers, photos, suggested figure — **from the website too (planned)** | — | **APPROVE / APPROVE amount / DECLINE** | §3 | 01 E, **W1–W4** |
| 4 | Figure | reads it; pawn, sell, or think | sends it, marked preliminary; *the final amount depends on the inspection* | — | answers any haggle himself | §3 | 01 F |
| 5 | **Crossover: documents, then booked** — the next stage, not the next day | accepts; uploads the ID (photos; a car: a certified copy, scanned, original brought), the declaration or proof of ownership and the item photos — **no slot or collection offered until all are in (planned)**; then the office or collection within Windhoek (fee confirmed first) and a **30-minute slot (planned)** | asks for them, prepares the draft agreement, confirms, runs the reminder plan | sees who is expected today | told the choice, the draft terms and the visit | header (address, hours, where we work), §5, §7, §9 *Collecting* | 01 G–H, **05** |
| 6 | Arrival | walks in and gives their name or reference; a walk-in is sent to the website first (planned) | stops the reminders; **a missed car visit prompts staff to phone (planned)** | **checks them in** (*RECEIVED*), records the item received | — | §6 *The agreement comes last* | **02** |
| 7 | Inspection | waits at the counter | shows the worksheet and what to verify for this item | **inspects** | — | §5, §6 | **02** |
| 8 | Release | — | shows him the report and the gaps | — | **releases the final figure or holds** | §5 *Waiving*, §6 | **02** |
| 9 | Signing and payout | signs at the shop, gets cash | creates the agreement, posts the ledger | pays out | — | §4, §6 | **02** |
| 10 | Loan running | repays or asks for more time | 3-day reminder, final notice on the last day of grace | takes payments | **grants extensions** | §4, §8 | **03** |
| 11 | Forfeit | — | says grace is over, shows the margin check | — | **confirms the 4 questions, SELL** | §8, §9 *Selling* | **04** |
| 12 | Sale | (a buyer) | lists it once it has photos | photographs it | sets the price | §8 step 5 | **04** |

## Where website and WhatsApp meet

They are two **doors into the same stages**, not two processes.

| Stage | WhatsApp | Website | Must be identical |
|---|---|---|---|
| 1–2 | conversation | `/value` | the pricing questions (one list per category, from the playbook) |
| 3–4 | no figure until the owner replies | an **estimate** shown at once only in a cleared category; any other figure goes to the owner first and appears on the same page, or on WhatsApp after the wait (planned, 01 W1–W4) | the figure the owner approves; the wording *"preliminary — the final amount depends on the inspection"* |
| 5 | step G messages | the private application page | the critical uploads before any slot (planned), visit slots, address, hours, what to bring, the reference, the reminders |
| 6 on | same: the customer is at the counter | same | one record per item, whichever door it came through |

**The meeting point is the reference (EP-…).** A website customer who
switches to WhatsApp, or the other way round, quotes the reference, and staff
see one record.

## The three rules, applied to the whole journey

1. **One clear next step** at every stage, including stage 5, which today has none.
2. **Every stage has an exit.** Silence ends stages 1–5 (playbook silence limit). Stages 10–11 end only by repayment, extension or the owner's decision, never on a timer (§8).
3. **Every money decision is the owner's:** stages 3, 4 (haggle), 8, 10 (extension) and 11. Staff record facts (arrival, receipt, inspection); they never decide money.
