# 03 — Speed and efficiency audit

**Brief:** Stage 3. **Rule 1 holds throughout:** the owner's approval is never removed, skipped or flagged off. It is made **faster**.

## 1. Pages

**Budget (proposed):**

| Measure | Budget | Today |
|---|---|---|
| HTML per page | ≤ 30 KB | 21–26 KB ✅ |
| External requests (fonts, scripts, images from other hosts) | **0** | 0 ✅ |
| First byte, Windhoek, throttled "Fast 3G" | ≤ 0.8 s | not yet measured; 0.5–1.5 s from outside Namibia ⚠️ |
| Any wait > 1 s | shows feedback | `/apply` doesn't ❌ |

**Test:** a Playwright check on a throttled mobile profile (Chrome DevTools "Fast 3G", Moto G-class CPU throttle) for `/`, `/value`, the crossover page and the result page, run before each deploy. Fail if over budget or if an external host appears.

## 2. The value check (14.9 s)

| Cause | Evidence |
|---|---|
| `/apply` waits for the full search before answering | `server.ts:365` `await priceIt(...)` |
| A miss runs web research (gpt-5-mini, ≤6 searches) | DECISIONS 2026-12-10 *valuation engine* |
| Hits are instant from `market_evidence`; the nightly refresh tops up the most-asked products | `valuator/nightly-refresh.ts` |
| **Hit/miss timing can't be measured**: `value_checks` has no duration | `schema.ts:1061` |

**Optimised:**

1. Retire pricing on `/apply` (blueprint Q2). Every check takes the `/value` path: instant on a hit, a waiting page on a miss.
2. Add `duration_ms` and `cache` (`hit`/`miss`) to `value_checks`, and show **hit rate, median and p90** on the owner's Prices page. Then measure before optimising further.
3. Waiting page: replace *"about 30 seconds"* plus a bare refresh with a stepped progress line (*"Looking up Namibian prices… South African prices… Checking the figures…"*) driven by the research's real stages, and **what to bring** shown meanwhile (NN/G: past 10 s, show progress and give them something useful).
4. On WhatsApp, the holding message already covers the wait. No change.
5. **Not** traded: the ≥3-comparables / confidence gate, the public gate, the owner's approval.

## 3. The process

| Step | Before | Optimised | How |
|---|---|---|---|
| First message → figure | value check plus **owner reply time (unmeasured)** | same check; owner reply measured and shortened | timestamps already stored, so report them |
| **Owner approval** | type `APPROVE EP-1234` or `APPROVE EP-1234 2800` | **one tap**: `Approve` · `Change figure` · `Decline` buttons, with the photos attached (spec 01 §10) | interactive reply buttons (research §4); typed commands still work |
| Haggle → agreed figure | can't be recorded; the shop sees the old figure | owner records it with one command, owner only | plan T6 |
| Figure → booked | not asked | *"Today or tomorrow?"* buttons / crossover page | plan T3–T5 |
| Booked → arrived | no reminders | spec 01 reminder plan | plan T5 |
| Arrived → worksheet | staff start from a blank category worksheet | **Expected today** → check in → the item's own gaps | plan T8 |
| Website Pawn after `/value` | **re-type everything** | carried over | plan T2 |
| Loan due | **no reminder sent** | §8 reminder and final notice | plan T9 (task 008) |

**Eliminated outright:** re-entering the item on `/apply`; the second price search; the "confirm the address with staff" phone call; staff re-asking what the enquiry already knew.

## Before vs. optimised

| | Before | Optimised |
|---|---|---|
| Routes to a figure | 2, different | 1 |
| Website wait on a miss | 14.9 s, blank | waiting page with stages; hits instant |
| Owner approval | typed command | one tap, with photos, typed still works |
| Visit time agreed | never | always, within the next two open days |
| Reminders before a visit | 0 | up to 3 + 1 follow-up, never 20:00–08:00 |
| Loan reminders actually sent | 0 | §8 reminder and final notice |
| Address/hours | "confirm with staff" | read from the playbook everywhere |
| Marginal cost | — | **≈ 0**: in-window messages are free; templates only for visits more than a day away (Meta utility rate); no new services, no new runtime dependency |

## KPIs (owner's Prices/diagnostics page)

| KPI | Why | Target (proposed, set after 4 weeks of data) |
|---|---|---|
| **Accepted figure → arrived** | the money measure | baseline first, then +25% (reminder evidence: RR 1.23 attendance) |
| Owner reply time, median | the slowest manual step | baseline first |
| First message → figure, median | slow answers lose customers | baseline first |
| Value check hit rate; p90 duration | where speed comes from | baseline first |
| Booked → no-show | reminder effect | baseline first |
| Loans paid by due date | collections working | baseline first |
