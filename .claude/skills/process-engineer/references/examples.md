# Worked examples

Three unrelated projects, each showing what a good result looks like at
Quick or Standard depth. They are illustrations, not templates to copy.
(A Guided-mode conversation is in `collaboration.md` §7.)

## Contents

1. Software — a mobile repair shop's online booking (Review mode)
2. Marketing — a bakery's catering campaign (Design, Standard)
3. Operations — a 3-person IT support desk (Improve mode)

---

## 1. Software — online booking (Review mode)

**Ask:** "Customers book repairs on our site but some never show up. What's
wrong?"

**Stage 1 (verified).** Version: release 4.2, deployed 3 March, checked live
on 12 March (VERIFIED). Replayed 15 bookings from the log: 4 no-shows.

**System map (excerpt).**

| ID | Part | Status |
|---|---|---|
| P1 | Booking form | LIVE |
| P2 | Confirmation message | LIVE |
| P3 | Reminder | NOT DESIGNED |
| P4 | Technician's day list | BUILT — not used by staff (they use a paper diary) |

**Findings.**
1. State *booked* has no silence exit and no reminder: nothing happens
   between booking and the appointment (state table, row 3, empty "On
   silence" cell).
2. The technician list exists but isn't used, so cancellations made online
   never reach the person doing the work — a missing seam (P1 → P4).
3. The confirmation says "Your ticket is open", which customers read as a
   support ticket. Suggested: "You're booked for Tue 14 March, 10:00."

**Owner decisions.** Reminder timing (recommend the evening before, value
kept in settings); whether staff move from the paper diary to P4 (recommend
yes — otherwise P4 should be removed).

**Readiness for the fix:** CONDITIONALLY READY — needs decision 2.

## 2. Marketing — catering campaign (Design, Standard)

**Frame.** Goal: 10 office catering orders a month. Customer's goal: "lunch
for my team sorted with one message". Headline: orders per month;
counterweight: repeat orders. Appetite: 4 weeks. Gate: food-safety
allergen information on every order (statutory).

**Journey.** Flyer/QR → landing page → order form → owner confirms
capacity → deposit → delivery → follow-up for a repeat order.

**Hypotheses.**

| Assumption | Test | Pass threshold (set first) | If fail |
|---|---|---|---|
| Offices within 3 km want catering | 200 flyers to 40 offices | ≥ 5 enquiries in 2 weeks | Try a LinkedIn post to office managers |
| Bakery can make 3 extra platters a day | Trial week | No late orders | Cap orders at 2/day |

**Capacity line.** The constraint is the 5 a.m. baking slot: at most 3
platters a day. A campaign that brings 20 orders in one week fails the
business. The form shows only days with free capacity.

**Seam found.** The order form collected allergies, but the kitchen sheet
didn't show them → handoff contract H2 (form → kitchen sheet) added, with
"order can't be confirmed without the allergy field".

## 3. Operations — IT support desk (Improve mode)

**Measured.** 120 tickets a month; average lead time 3.1 days; touch time
40 minutes. Little's Law check: about 12 tickets open at any time (120 per
month ≈ 4 per working day × 3.1 days) — matches the queue.

**Constraint.** The one senior technician approves every software install
(policy gate: licence and security check).

**Proposed changes.**

| Change | Type | Steps before → after | Gate touched? |
|---|---|---|---|
| Pre-approved list of 30 common apps; requests for these skip the queue but are still logged for the senior's weekly review | Simplified | 6 → 3 for 60% of requests | No — the senior approved the list itself, and reviews it |
| Requester fills in licence details on the form | Relocated | Same count, less back-and-forth | No |
| Remove the senior's approval for installs | — | Rejected | Yes — protected policy gate |

**Before/after estimate:** lead time 3.1 → 1.4 days (ESTIMATE, from the
share of requests on the list). To be measured after 4 weeks; prediction
written in the change log.
