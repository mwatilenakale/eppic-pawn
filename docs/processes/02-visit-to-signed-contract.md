# 02 — Visit to signed contract

**Status:** Draft, 10 December 2026
**Owner of decisions:** Lukas
**Last checked against the live system:** 10 December 2026, `main` @ 9b4edbd

---

## 1. Goal

**Business:** the item is received, checked, released by the owner, signed for,
and the customer leaves with cash. The loan clock starts at signing, never before
(playbook §6, *The agreement comes last*).

**Customer:** *"They were expecting me, knew what I'd brought, and it took
minutes, not an hour."*

## 2. Trigger

A booked customer arrives, or a collected item reaches the shop (spec 05), or
someone walks in without an enquiry.

## 3. The straight path

1. Staff find them on **Expected today** and check them in. The reminders stop.
2. Staff record the item as received.
3. Staff run the inspection worksheet, with the list of **what to verify for
   this item** carried over from the enquiry (unknowns, "not sure" answers,
   documents still owed).
4. The owner reads the report and **releases** the final figure, or holds.
5. The agreement is generated and signed at the counter. Payout. The ledger is posted.

## 4. Steps

| Step | Customer sees | What they might do | What we do | Next |
|---|---|---|---|---|
| A. Check-in | *"Welcome, you're EP-1234, here with your iPhone 13."* | arrive without the reference | staff search by name or phone | B |
| B. Received | the item is taken for checking | bring a different item from the one priced | record what was actually brought; a different item goes back to step D of spec 01, because the figure is for a different thing | C |
| C. Inspection | a short wait at the counter | — | worksheet (`/staff/…/inspections`) | D |
| D. Release | *"Our team is confirming the final figure."* | — | owner: release at figure X, or hold with a reason | E |
| E. Final figure | the final figure, with any change explained in one line | accept or walk away | — | F |
| F. Signing and payout | the agreement on screen; sign by finger | — | ledger: principal and first month's interest (§4) | spec 03, or stock (spec 04) |

- **Silence:** not applicable. The customer is in the room. The owner's release is
  the wait to make short (one-tap approval, plan task T7).
- **Records:** check-in time, received time, worksheet, release decision, agreement, payout.

## 5. What customers do instead

| They say or do | We reply with | Then |
|---|---|---|
| Arrive with no ID | *"We need your ID to finish. Can you come back with it today?"* | item not received; rebook |
| Final figure lower than the preliminary one | the reason from the inspection, in one line | accept, or take the item home, no charge |
| Want more money | *"That's for our team, I've asked."* | owner decides |
| Arrive unbooked | *(11 December 2026, planned)* asked to complete the online steps on the website first, on their own phone — see section 12 | A, once done |
| Arrive late, after the follow-up | welcomed; the booking is reopened | A |

## 6. Decisions

| Decision | Who | How | If nobody answers |
|---|---|---|---|
| Item received | whoever is at the counter | records it | — (fact, not a decision) |
| Inspection result | staff | worksheet | — |
| Final figure, release | **Owner** | release / hold | the customer is told honestly it's taking longer; nothing is signed |
| Waiving a missing document | **Owner**, once, on the record | at release | the document is required |

## 7. Ways it ends

| Ending | Customer is told | Kept |
|---|---|---|
| Signed, paid out | the agreement, the due date | everything, including ID (§9 *What we keep*) |
| Customer walks away | *"No problem, you're welcome back."* | enquiry record; photos follow the 5-day rule |
| Held or declined | kindly, without accusation | everything, for our team |

## 8. Red team

| Attempt | Answer |
|---|---|
| Swapped item (priced the good one, brought another) | serial/IMEI read in the enquiry is compared at step B |
| Someone else's ID | original ID compared to the certified copy and the person (§5) |
| Pressure to sign before release | no agreement exists before release; the link refuses (§6) |

## 9. Measures

Booked → arrived; arrived → signed; minutes from check-in to payout; minutes the
owner takes to release; how often the final figure differs from the preliminary one.

## 10. Today vs. target

| | Today | Target |
|---|---|---|
| Expected visits | **built 11 December 2026:** *Expected today* on the staff dashboard — time, office or collection address and fee, expected / arrived / missed | — |
| Check-in | **built:** staff send *RECEIVED <ref>*, which records the arrival and stops the reminders. The customer only walks in and gives their name or reference — they never text to say they have arrived (Lukas, 11 December 2026) | a check-in button on the dashboard, if staff would rather tap than type |
| What to verify | **built 11 December 2026:** the worksheet opens with *What to verify for this item* — the customer's "no" and "not sure" answers, unanswered questions, documents still to come, and anything Lukas approved without (`verifyListFor`, the same source as the dashboard and his approval message) | — |
| Release, signing, ledger | built | unchanged |

## 11. Open decisions

1. ~~**Final figure lower than preliminary**~~ — **answered 11 December 2026
   (D8): back to Lukas, unchanged.** No margin for staff. *"The inspection
   sets the final amount — people often leave out certain things."* The
   estimate is never the offer; every customer-facing estimate says the final
   amount depends on the inspection.

## 12. Agreed 11 December 2026 — planned, not built

- **Walk-ins** (replaces *"Arrive unbooked"* in section 5): a customer who has
  not done the online steps is told to complete them **on the website first**,
  on their own phone at the counter — item, details, estimate, acceptance and
  the critical uploads. Staff do not fill it in for them. A printed card at the
  counter carries the link and a QR code. Then they are served from step A.
- **Nobody reaches step A without the critical uploads** (spec 01, section 12
  *U*). At step C the inspector compares the original ID — for a car, the
  paper certified copy too — with the uploads and the person.
- **A missed car visit** prompts staff to phone the customer (D7; spec 01,
  section 12 *S*).
