# 02 — Process blueprint and page review

**Brief:** `docs/agency-briefs/2026-12-10-process-review.md`, Stage 2
**Status:** recommendations for Lukas. Nothing built.

## 2a. The process, written first

| Spec | File | Status |
|---|---|---|
| 00 End to end | `docs/processes/00-end-to-end.md` | new, draft |
| 01 Enquiry to visit | `01-enquiry-to-visit.md` | unchanged. Research supports it: several reminders, one of them early enough to rebook. **Add:** the buttons in 01 §4 (research §4) |
| 02 Visit to signed contract | `02-visit-to-signed-contract.md` | new, draft |
| 03 Loan running | `03-loan-running.md` | new, draft. **Gap: reminders are never sent** |
| 04 Forfeit to sale | `04-forfeit-to-sale.md` | new, draft |
| 05 Collection | `05-collection.md` | new, draft |

Every rule is cited by its playbook section and never copied. New rules the process needs are listed as owner decisions in `04_EXECUTION_PLAN.md`.

---

## 2b. Stage × actor → what serves it

✅ exists · ❌ missing · ⚠️ confusing

| Stage (00) | Customer, website | Customer, WhatsApp | Staff | Owner |
|---|---|---|---|---|
| 1 Enquiry | ⚠️ two routes: `/value` and `/apply` | ✅ conversation | — | ✅ ACCEPT/REFUSE |
| 2 Value check | ✅ `/value` (background, waiting page) · ⚠️ `/apply` blocks for 14.9 s with no feedback | ✅ holding message | — | — |
| 3 Owner check | ⚠️ `/application/…` *progress* list, passive | ✅ *"our team is checking"* | ✅ `/applications` review | ✅ APPROVE (typed) · ❌ one-tap buttons |
| 4 Figure / choice | ⚠️ `/value` **Pawn** → `/apply` restarts from zero; **Sell** → WhatsApp | ⚠️ choice is typed | — | ⚠️ haggle: agreed figure can't be recorded |
| 5 **Crossover / booked** | ❌ no "you qualify" page, no time, no address (`/visit` says *"confirm with staff"*) | ❌ no time asked, no reminders | ❌ no **Expected today** | ❌ no collection confirmation |
| 6 Arrival | — | — | ❌ no check-in | — |
| 7 Inspection | — | — | ✅ `/inspections` worksheet · ❌ item's own gaps not carried in | — |
| 8 Release | — | — | — | ✅ release |
| 9 Signing | ✅ `/c/…` | ✅ link | ✅ | — |
| 10 Loan running | ❌ no balance view (optional) | ❌ **reminders built, never sent** (task 008) | ✅ REPAY | ✅ EXTEND |
| 11–12 Forfeit, sale | ✅ `/shop` | — | ✅ photo job | ✅ SELL/KEEP |
| Collection | ⚠️ `/collection` information + a dropdown | ❌ | ❌ | ❌ fee never agreed |

**The gap is stage 5.** Everything before it gets the customer to "yes". Everything after it needs them at the counter. Nothing in between turns the yes into a visit.

---

## Q1. The crossover

### Customer: *"You qualify, bring it in"*: `/application/<id>/visit`

Shown when the owner has approved the figure (website), or linked from WhatsApp step G. Same `page()` shell, `card`, `label`, `lead`, `btn btn-primary`, `step-bar`: **no new styles**.

```
┌──────────────────────────────────────────────────────────┐
│  ① Your item ─ ② Its value ─ ③ Our team checks ─ ❹ Bring it in ─ ⑤ Cash │   ← step-bar, step 4 active
├──────────────────────────────────────────────────────────┤
│  LABEL: GOOD NEWS · EP-1234                              │   ← card card-highlight
│  Our team has checked your iPhone 13, 128 GB             │
│  Pawn it: about N$X          (preliminary, confirmed     │
│                               when we see it)            │
├──────────────────────────────────────────────────────────┤
│  How would you like to get it to us?                     │   ← card
│   ( ● ) Bring it in        ( ○ ) We fetch it — N$[fee]   │   ← fee from playbook
├──────────────────────────────────────────────────────────┤
│  When suits you?                                         │   ← card
│   [ Today 14:00 ] [ Today 16:00 ] [ Thu 10:00 ] [ more ] │   ← next 2 open days, from
│                                                          │     playbook hours + holidays
│  [      Book my visit      ]                             │   ← btn btn-primary
├──────────────────────────────────────────────────────────┤
│  Bring: the phone · charger · your ID (+ documents list) │   ← from playbook §5 / plan
│  Where: [address — playbook header] · Map                │
│  Open today: [hours — playbook header]                   │
│  We'll remind you on WhatsApp. Reply there to change it. │
└──────────────────────────────────────────────────────────┘
```

After booking, the same page shows **"See you Thursday at 10"**, an add-to-calendar link (`.ics`, no external service), and *Change time*.

### Staff: **Expected today** on `/staff/<token>` (dashboard card) → item view

```
┌ EXPECTED TODAY ─────────────────────────────── Thu 11 Dec ┐
│ 10:00  EP-1234  Anna K.   iPhone 13 128GB   ✔ confirmed  [Check in] │
│ 11:30  EP-1240  —         Toyota Corolla 2014  ? no reply [Check in] │
│ 14:00  EP-1251  Collection, Windhoek West       to fetch   [Collected]│
└───────────────────────────────────────────────────────────────────┘
```

**Check in** → the item's page: preliminary figure, what was read from the photos, **what to verify for this item** (the "not sure" answers, missing documents, the serial/IMEI to compare), then **Open inspection worksheet** (existing `/inspections`). Check-in stops the reminders and starts the *accepted → arrived* count.

## Q2. One valuation route: **`/value`**

| | `/value` | `/apply` |
|---|---|---|
| Speed | background research, waiting page, instant for known items | **blocks 14.9 s** with no feedback |
| Public gate (Phase 3) | yes | yes (87985a2) |
| Abuse limits | per-visitor and site-wide | — |
| Next step | Pawn → *restarts at `/apply`* | — |

**Recommendation:** `/value` is the only way to get a figure. `/apply` stops pricing anything:

1. Homepage category cards link to `/value?category=…` (as the main button already does).
2. `/value/<id>/go/pawn` **and** `/go/sell` open the application **with the check carried over** (`/apply?check=<id>`): item and answers pre-filled, no second price search. *Sell* stays on the website, and WhatsApp remains an option.
3. Old `/apply?category=…` links redirect (303) to `/value?category=…`, so no bookmark breaks.

## Q3. The step bar

Today: **Item → Details → Estimate → Quote.** "Quote" reads as another word for "estimate".

Proposed, in the process's order and the customer's words, used on **every** customer page from `/value` to the signing page:

> **① Your item → ② Its value → ③ Our team checks → ④ Bring it in → ⑤ Cash**

- *Our team checks* makes the owner's approval **visible as a step**, which it is.
- *Bring it in* is the crossover, and collection is a choice inside it.
- *Cash* covers inspection, signing and payout at the counter.
- WhatsApp uses the same five words where it says where they are: *"Step 3 of 5: our team is checking."*

## Q4. Collection: **both**

Keep the `/collection` page (it already reads the fee and the limit from the playbook). Make the request **a choice in step ④**, with an explicit fee agreement before saving, as PawnHero discloses its fee before appraisal. Detail in spec 05. Vehicles never see the option.

## Q5. Website and WhatsApp agree

| Must match | Today | Fix |
|---|---|---|
| Pricing questions | WhatsApp asks the longer checklist; the website the short set (spec 01 §10) | one list per category in the playbook, read by both |
| Figure | website: estimate at once (§12); WhatsApp: none before the owner | **keep this difference**: it is the owner's decision. Same *"preliminary"* sentence on both |
| Steps | website step bar ≠ WhatsApp | the five words above |
| Address, hours, what to bring | WhatsApp: nothing; `/visit`: *"confirm with staff"* | both read the playbook header and §5 |
| Reference | WhatsApp EP-…; website application id | one reference shown on both |

## Q6. Navigation

Today: **Value an item · Shop · Collection**, with *Return to application* in the footer.

| Visitor | Needs | Proposed menu |
|---|---|---|
| New customer | value an item | **Value an item** (`/value`) |
| Customer with an application | get back to it, see their visit | **My item** (`/application/login`), moved up from the footer |
| Someone deciding whether to come | where, when | **Visit us** (`/visit`, with the address and hours read from the playbook) |
| Buyer | stock | **Shop** |
| Can't come in | collection | stays on `/visit` and in step ④; drops out of the top menu |

Four items: **Value an item · My item · Visit us · Shop**.
