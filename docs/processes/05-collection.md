# 05 — Collection: we fetch the item

**Status:** Draft, 10 December 2026
**Owner of decisions:** Lukas
**Last checked against the live system:** 10 December 2026, `main` @ 9b4edbd

---

## 1. Goal

**Business:** an item whose owner can't come in still reaches the counter, and
the fee is never a surprise (playbook §9 *Collecting an item*).
**Customer:** *"I knew the cost and the time before I said yes, and they came when they said."*

## 2. Trigger

At the crossover (spec 01 step G/H), the customer chooses **"We fetch it"**, on
the website or on WhatsApp.

## 3. The straight path

Choose "We fetch it" → see the fee and the limits → **agree the fee** → give an
address and two possible times → the owner confirms one → reminders as in
spec 01 step G → collected → received at the shop → spec 02 from step B.

## 4. Steps

| Step | Customer sees | What we do | Next |
|---|---|---|---|
| A. Eligible? | the limits, from the playbook: largest item, no vehicles | a car never sees this option; anything over the size limit is told kindly | B |
| B. Fee | *"Collection costs N$[fee, from playbook]. Do you agree?"*, with an explicit tick or button | no request without agreement | C |
| C. Where and when | address, two time choices inside opening hours | — | D |
| D. Confirm | *"Requested. Our team will confirm the time."* | **the owner confirms or declines** | E |
| E. Confirmed | time, what to have ready (item, ID, charger), reference | reminder plan from spec 01 step G | F |
| F. Collected | receipt of collection | item logged as in transit | spec 02 step B |

- **Silence:** as spec 01 step G. One follow-up after a missed collection, then stop.
- **Records:** fee agreed (when, how), address, slot, confirmation, handover.

## 5. What customers do instead

| They say or do | We reply with |
|---|---|
| *"Can you collect my car?"* | *"We can't collect vehicles, but you're welcome to bring it in."* |
| Refuse the fee | offer the visit instead |
| Outside our area | owner's call (see open decisions) |
| Not home at collection | the missed-visit follow-up; the fee question is the owner's |

## 6. Decisions

| Decision | Who |
|---|---|
| Accept a collection request | **Owner** |
| Fee due when collected but the item fails inspection | **Owner**; see open decisions |

## 7. Ways it ends

Collected and received · customer withdraws before we set off (no fee) · declined.

## 8. Red team

Fake address or wasted trip: confirm by WhatsApp reply on the day. A collection
is never an approval (§9): the item is inspected like any other.

## 9. Measures

Requests; agreed fees; collections done; collected → signed.

## 10. Today vs. target

| | Today (11 December 2026, `main` @ ba4d5c4) | Target |
|---|---|---|
| Information | `/collection` reads the fixed N$70.00 fee and the size limit from the playbook; collection is within Windhoek only | unchanged |
| Request | **built 11 December:** WhatsApp *Come to me* and the website application both take the fee confirmation and a Windhoek address before anything is saved; vehicles see the office only | **planned:** not offered until the critical uploads are in (spec 01, section 12 *U*); a 30-minute slot, as for a visit |
| Owner confirmation | none — the booking stands once the fee is confirmed | yes (open decision 3 below) |

## 11. Open decisions

0. ~~**Service area and fee**~~ — **answered 11 December 2026:** within
   Windhoek only; the fee is fixed at N$70.00; outside Windhoek the customer
   is asked to contact us.
1. ~~**Service area:** where do we collect?~~ — see 0.
2. **When is the fee paid**, and is it kept if the item fails inspection or the customer is not home?
3. **Who collects**, and how is custody recorded during the trip? (§12: "custody/handover arrangements remain unconfirmed".)
