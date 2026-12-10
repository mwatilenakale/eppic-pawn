# 03 — Loan running: reminders, repay, extend

**Status:** Draft, 10 December 2026
**Owner of decisions:** Lukas
**Last checked against the live system:** 10 December 2026, `main` @ 9b4edbd

---

## 1. Goal

**Business:** the money comes back with interest on time, or the position stays
safe enough to extend (playbook §8).
**Customer:** *"I always knew what I owed and when, and getting my phone back was easy."*

## 2. Trigger

A pawn agreement is signed (spec 02). The term and rate come from playbook §4.

## 3. The straight path

Signed → reminder before the due date (§8: one message, 3 days out) → the
customer pays → the item is returned → loan **Paid**.

## 4. Steps

| Step | Customer sees | What we do | Next |
|---|---|---|---|
| A. Running | the agreement, the due date | nothing; a quiet loan is fine | B |
| B. Reminder | §8 reminder: amount, due date, how to pay, reference | send once | C or D |
| C. Repay | — | `REPAY` records the payment (`src/book/repay.ts`); partial payments follow §4 | paid → item back; partial → A |
| D. Asks for more time | *"I've asked our team."* | run the 75% test (`src/book/extend.ts`); the owner decides | granted → A; refused → E |
| E. Grace | final notice on the last day of grace (§8), once | nothing after that (§8) | repaid → C; else spec 04 |

- **Silence:** the reminder and the final notice, nothing more (§8).
- **Records:** every payment in the ledger (append-only), every notice sent.

## 5. What customers do instead

| They say or do | We reply with | Then |
|---|---|---|
| *"How much do I owe?"* | the balance today, from the ledger | — |
| Pay part | the new balance, explained (§4 partial payments) | A |
| Ask to extend | test result shown to the owner, never to the customer as a promise | D |
| Go silent | §8: reminder, final notice, then nothing | E |

## 6. Decisions

| Decision | Who | If nobody answers |
|---|---|---|
| Extension | **Owner**; the 75% test permits, it doesn't grant | the loan stays as it is |
| Grace beyond 4 days (§4) | **Owner** | default 4 days |

## 7. Ways it ends

Paid and item returned · extended (back to A) · grace ends unpaid (spec 04).

## 8. Red team

Fake proof of payment: only a recorded `REPAY` counts. Someone else collecting
the item: ID and reference are checked at handover.

## 9. Measures

Paid on time; paid in grace; extensions asked versus granted; forfeits per category.

## 10. Today vs. target

| | Today | Target |
|---|---|---|
| Repay, extend, partial | built (tasks 005, 006) | — |
| **Reminder and final notice** | **built but never sent**: `Collections` is callable only, and task 008 (the scheduler) is OPEN | sent on schedule, inside 08:00–20:00, with templates outside the 24 h window |
| Customer view of balance | ask on WhatsApp | same; a web page is optional |

## 11. Open decisions

None new. Playbook §8 *Two tests* is still marked **[decide]**.
