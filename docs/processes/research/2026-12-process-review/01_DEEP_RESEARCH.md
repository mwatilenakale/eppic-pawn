# 01 — Deep research: process review of the website and the WhatsApp conversation

**Brief:** `docs/agency-briefs/2026-12-10-process-review.md`
**Done:** 10 December 2026, against `main` @ 9b4edbd and the live site
**Status:** research only. Nothing here is built or decided.

Every line is marked as one of:

- **[source]**: read on the page cited, on 10 December 2026
- **[code]**: read in this repository at 9b4edbd
- **[measured]**: measured by us, with how
- **[estimate]**: our judgement. Treat it as a proposal, not a fact

---

## 0. The brief's findings, checked against `main`

| # | Brief's claim | Verdict | Evidence |
|---|---|---|---|
| 1 | No end-to-end process; only spec 01 exists | **Confirmed** | `docs/processes/README.md` lists 02–05 as "To write". Playbook §7 is four bullets [code] |
| 2 | Two routes to a valuation | **Confirmed, and worse than stated** | The homepage's main button goes to `/value` (`pages.ts:133`), but the category cards on the same page go to `/apply?category=…` (`pages.ts` `landingPage`). On `/value`, choosing **Pawn** redirects to `/apply?category=…` (`value-checker.ts:431`), so the customer **starts again and types everything twice**. Choosing **Sell** goes to WhatsApp, not to the website [code] |
| 3 | Step bar reads *Item → Details → Estimate → Quote* | **Confirmed** | `pages.ts:49` [code] |
| 4 | No crossover page, booking or expected-visits view | **Confirmed** | The application's only visit control is a `shop`/`home` dropdown (`applications.ts:207`). Staff can set `review_stage = 'visit-requested'`, and the customer then reads *"confirm the arrangements with the shop"* (`applications.ts:203`). Nothing books a time, and nothing lists who is coming [code] |
| 5 | Collection is information only | **Confirmed** | `/collection` is a static page (`server.ts:281`). The request is the same dropdown, and the fee is not agreed anywhere [code] |
| 6 | Address and hours are not read by anything | **Confirmed** | `/visit` still says *"Please confirm the store address, opening hours and directions with staff before travelling"* (`pages.ts:166`). Playbook §12 also still says the address and hours are *"unconfirmed"*, which contradicts the playbook header. **Owner to correct §12** (agents can't edit the playbook) |
| — | *New:* loan reminders are never sent | **Found** | `src/book/collections.ts` builds the 3-day reminder and the final notice, but it says *"Callable only. Task 008 supplies scheduling"*, and `docs/tasks/008` is still OPEN. No timer in `server.ts` calls it [code] |
| — | *New:* no WhatsApp buttons | **Found** | No `interactive` message type anywhere in `src/whatsapp/`. Every choice is typed [code] |

---

## 1. Online pawn journeys: from a figure to the handover

### PawnHero (Philippines): online pawnshop with courier pickup [source]

pawnhero.ph/how-pawnhero-works, /faq, /pawning

- The customer creates an online **"pawn ticket"**, then **books a pickup schedule** in the same flow. Pickup is not a separate request made later.
- A courier collects the item. *"Final inspection and appraisal"* happens at the shop, and the **final offer** comes the same day.
- The FAQ draws the same line Eppic draws: a **Loan Estimate** ("a rough calculation … the final loan appraisal/value can only be determined upon personal and thorough inspection") versus a **Loan Appraisal** (the actual offer).
- **The fee is disclosed before the appraisal.** *"A Customer Service Representative will disclose the Non-Proceeding Transaction Fee to the client before appraisal."*
- A walk-in option exists: book a **walk-in schedule** online, then come to the lounge.

**What Eppic takes from it:** the estimate, the booking and the choice between visit and collection all sit **in one flow**, and the booking is the last step of that flow. Any fee is stated before the customer commits.

### Cash Converters (Australia, New Zealand): online quote, then the store [source]

cashconverters.com.au/sell/whats-it-worth, cashconverters.co.nz/sell

- The customer chooses **their store first**, then describes the item and adds photos. **A person at that store** sends the quote, *"usually within 24 hours"*.
- *"Happy with the quote? Head to the store with your item and 100 points of ID."* The quote tells them **what to bring**.
- The UK site has no online quote at all, only "visit your local store".

**What Eppic takes from it:** a big chain also lets **a person** check the online figure before it is sent, so Eppic's owner approval is normal practice, not a weakness. Eppic's 24-hour-or-less target matches the chain's. The next step names what to bring. **[estimate]** Neither site shows a booked visit time or a reminder plan in public. Eppic's step G goes further than both.

### Summary [estimate]

| Between "accept" and "hand over" | PawnHero | Cash Converters | Eppic today | Eppic target (spec 01 step G) |
|---|---|---|---|---|
| Booked time | Yes: pickup or walk-in | No | No | Yes: next two open days |
| What to bring | ID for redemption | 100 points of ID | Listed in the application | In the confirmation |
| Fee disclosed first | Yes | n/a | Fee on `/collection`, not agreed | Agreed before anyone sets off |
| Reminders | Not public | Not public | None | Confirmation, evening before, 1 h before, 1 follow-up |

---

## 2. Appointment booking and no-shows

| Finding | Source |
|---|---|
| Text reminders: patients were 23% more likely to attend (67% vs 54%), and no-shows fell from 21% to 15% (RR 0.75). **Several notifications worked better than one** | Robotham et al., *BMJ Open* 2016, systematic review and meta-analysis, 21 studies. PMC5093388 [source] |
| Across 8 randomised trials, SMS reminders increased attendance (OR 1.48). Timing at 24, 48 or 72+ hours made no significant difference | Guy et al., *Health Serv Res* 2012. PMC3419880 [source] |
| Median relative cut in non-attendance of about 34–38%. A person calling worked better than an automated message (39% vs 29% of baseline) | Hasvold & Wootton, *J Telemed Telecare* 2011. PMC3188816 [source] |
| A reminder sent too close to the appointment leaves no time to act on it. An earlier reminder lets people **reschedule instead of not showing** | McLean et al. 2016, realist review. PMC4831598 [source] |

**[estimate]** These are clinic studies, not pawn shops. The effect should carry over: the customer agreed to come, and the reminder stops them forgetting. The size of the effect may not. Spec 01's plan (confirmation, evening before, one hour before, one follow-up) already matches the evidence: **more than one reminder**, **one early enough to rebook**, and every message answerable in one word. Because a person calling worked better, keep a fallback: for a **car**, the owner phones. That is a suggestion for him, not a rule.

**The cheapest no-show cut is a short wait between accepting and the visit** (spec 01 already nudges "today or tomorrow"). **[estimate]**, consistent with the same-day pattern at PawnHero.

---

## 3. Collection as a service: a page, a step, or both?

- PawnHero makes pickup **a step in the main flow** (book the schedule when you create the ticket), with **information pages** for reference. The fee is disclosed before appraisal [source].
- Playbook *Collecting an item*: fee N$70, largest item a 65-inch TV, no vehicles, and **the fee is agreed before anyone sets off** [code].

**Recommendation [estimate]: both.** Keep `/collection` as the page that answers "do you collect?" (fee, size limit, no vehicles, read from the playbook). Make **"we fetch it"** one of the two choices on the crossover step, *"Bring it in"* or *"We fetch it"*. Choosing it shows the fee and the limits and asks for **an explicit "I agree to the N$70 fee" tick** (the figure read from the playbook) before the request is saved. The owner confirms the collection like any other booking.

---

## 4. WhatsApp interactive messages

From Meta's developer documentation, *Interactive Messages* and *Service messages* [source]:

| | Limit |
|---|---|
| Reply buttons | Up to **3** buttons, titles up to **20 characters** |
| List message | Up to **10** rows, row title 24 characters, description 72, button 20 |
| When | **Only inside the 24-hour customer-service window.** They cannot be sent as notifications. Outside the window only an approved **template** is delivered, and templates can carry their own quick-reply buttons |
| Reported effect | Meta: *"significantly higher response rates and conversions compared to those that are text-based"*. That is Meta's own claim, not independent research |

**Where spec 01 should use them [estimate]:**

| Step | Message | Buttons (≤20 characters) |
|---|---|---|
| B | What do you have? | List: Phone · Laptop · Car · TV · Console · Something else |
| C | Yes/no questions (paid off? cracks?) | `Yes` · `No` · `Not sure` |
| F | The figure | `Pawn it` · `Sell it` · `Let me think` |
| G | When suits you? | `Today` · `Tomorrow` · `Another day` (labels computed from the opening hours) |
| G | About an hour before | `On my way` · `Change time` |
| G | Missed-visit follow-up | `Rebook` · `Not now` |
| **Owner** | Approval request | `Approve` · `Change figure` · `Decline` |

The owner-approval buttons make his decision **one tap** without removing it. *Change figure* asks for the amount, and *Decline* asks for a reason. The typed `APPROVE ref` keeps working. The owner's own phone messages the shop number, so his 24-hour window is open while he is active. If it has closed, the approval request already goes as a template.

---

## 5. Speed in this market

| Fact | Source |
|---|---|
| Namibia median **mobile** download about **47 Mbps** (Nov 2025); median fixed about 15–19 Mbps | Ookla Speedtest Global Index via worldpopulationreview / DataReportal *Digital 2026: Namibia* [source] |
| 64.4% of people online; 2.8 m mobile connections (90% of population), 93.5% of them 3G/4G/5G | DataReportal *Digital 2026: Namibia* [source] |
| Medians hide the tail: rural 3G, low-end Android, prepaid data customers who watch every MB | [estimate] |
| 0.1 s feels instant, 1 s keeps the flow, **10 s is the limit of attention**. Past 10 s, show a **percent-done indicator** and say roughly how long | Nielsen, NN/G *Response Time Limits*; Sherwin, NN/G *Progress Indicators* [source] |
| A spinner with no end, past 10 s, makes people think it has broken and leave | NN/G *Progress Indicators* [source] |

**Measured from outside Namibia, 10 December 2026, `curl` time-to-first-byte [measured]:**

| Page | First byte | Size |
|---|---|---|
| `/` | 1.01 s | 26.5 KB |
| `/value` | 0.54 s | 21.0 KB |
| `/apply` | 0.82 s | 23.9 KB |
| `/visit` | 0.51 s | 21.9 KB |
| `/collection` | 1.47 s | 22.6 KB |
| `/shop` | 0.50 s | 21.3 KB |

Slower than the brief's 0.22–0.54 s. One cold run from far away; Render's free or starter tiers also add cold-start time. **[estimate]** Repeat from Windhoek on a throttled 3G profile before acting on these numbers.

**Why `/apply` takes 14.9 s and `/value` doesn't feel slow [code]:** `POST /apply` waits for the whole price search (`server.ts:365`, `await priceIt(...)`) before the page comes back. The browser shows nothing but its own loading bar. `/value` saves the check, starts research **in the background**, and shows a waiting page that refreshes every 4 seconds, giving up after 150 s (`value-checker.ts:42`, `:354`). Known products answer straight away from `market_evidence`.

**What makes a 15-second wait acceptable [estimate, from NN/G]:** feedback the moment they tap; an honest estimate ("about 30 seconds"); progress that moves; what is being done ("checking Namibian prices… South African prices…"); and something useful to do meanwhile, such as what to bring.

**Not measurable yet [code]:** `value_checks` stores `research` (`none`/`running`/`done`/…) but **no duration**. So cache hits and misses can be counted by that column, but not timed. The plan adds a duration column.
