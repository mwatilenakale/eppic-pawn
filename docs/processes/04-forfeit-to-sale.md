# 04 — Forfeit to sale

**Status:** Draft, 10 December 2026
**Owner of decisions:** Lukas
**Last checked against the live system:** 10 December 2026, `main` @ 9b4edbd

---

## 1. Goal

**Business:** capital comes back within a day or two of the item becoming the
shop's (playbook §8 steps 5–6). **Buyer:** a fair price, honestly described, with photos.

## 2. Trigger

Grace ends unpaid (spec 03), or an item was bought outright (spec 02).

## 3. The straight path

Grace over → the system says so and shows the margin check → the owner
confirms the four questions (§9 *Selling a forfeited item*) and `SELL` →
a staff job to photograph it → listed on `/shop` → sold.

## 4. Steps

| Step | Who | What | Next |
|---|---|---|---|
| A. Grace over | system | tells the owner; shows the margin check (`src/book/forfeit.ts`) | B |
| B. Four questions | **Owner** | forfeited? grace passed? not paid? sell this one? | all yes → C; else stays the customer's |
| C. Photograph | staff | proper photos | D |
| D. List | system | on `/shop` once it has photos, priced to sell (§8 step 5) | E |
| E. Sold | staff | sale recorded (`src/book/sale.ts`) | — |

- **Silence:** nothing sells on a timer (§8). If the owner doesn't answer, the item waits.

## 5. What customers do instead

| They say or do | Then |
|---|---|
| Former borrower turns up to pay after grace, before sale | owner decides; before listing it is still recoverable |
| Pays after the item is listed | owner decides; the listing comes down first |

## 6. Decisions

Sell, price, and any late redemption: **Owner**.

## 7. Ways it ends

Sold · redeemed late (owner's call) · kept (owner's call, `KEEP`).

## 8. Red team

Listing an item that is still under loan or in grace: the four questions exist
to make that impossible (§9).

## 9. Measures

Days from forfeit to sale; sale price against the assessed value; capital returned per month.

## 10. Today vs. target

`SELL`/`KEEP`, the margin check and the sale are built. The photograph job and
the listing exist on `/shop`. No gap found in this pass beyond spec 03's unsent
final notice, which feeds this stage.

## 11. Open decisions

Playbook §11: what separates *Default* from *Written off*.
