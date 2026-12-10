# EPPIC Professional Valuation Engine: research, audit, gap analysis and roadmap

*Claude, 10 December 2026. Written for Lukas to approve. Nothing in this
document is built yet. No customer sees a figure on WhatsApp until he approves
it and section 3/12 of the playbook says so.*

His mandate (10 December): "Begin with research, an architectural audit, a gap
analysis and a phased implementation roadmap. Present the proposed valuation
standards, data sources, expected costs and accuracy measurement methodology
for my approval."

---

## 1. What the industry does (research)

| Who | How a figure is produced | What we can use |
|---|---|---|
| **iStore trade-in (SA)** | An online calculator gives an *estimate* from a few questions. The final value follows a visual grade and a functional test in store. There's a deduction if the cable is missing, and the declared condition must match. | Exactly our three stages. It shows that a preliminary figure is normal industry practice, provided it is clearly conditional. |
| **Apple Trade In** | Publishes no grading scale, only the factors (model, configuration, condition, year). The online estimate may change after in-person inspection. | The same "estimate subject to inspection" wording. |
| **Back Market** | Publishes cosmetic grades (Premium / Excellent / Good / Fair). Battery must be at least 80%. AI grading from photos. | A published grade scale we can adopt for phones and laptops. |
| **Cash Converters** | No fixed percentage. Each item is priced on condition, supply and demand, seasonality, age, location and retail costs. Staff value in store. | Confirms that liquidity, seasonality and the cost of resale belong in the formula. |
| **Kelley Blue Book** | Over 100,000 auction transactions a week, plus dealer sales. Adjusted weekly for region and season. Separate trade-in, private-party and lending values. No values where transactions are too rare. | Separate value types, *sold* data over asking prices, and refusing to value when the data is thin. |
| **TransUnion Auto (SA)** | The Dealers' Guide is built from dealer groups and finance houses. Retail and trade values, with mileage, condition and extras adjusted by tables. Subscription only, with no published API or Namibia coverage. | The best car benchmark in the region, but we'd have to ask them about access and price for Namibia. |
| **AutoTrader SA** | An in-house model built from live listings and sales. Instant Offer is a valuation followed by inspection. No public API. | Its public listings can be cited as asking-price evidence. |
| **WeBuyCars** | An online quote, then inspection; reviewers note the final offer often differs. I found nothing about Namibia. | A warning: if preliminary and final figures diverge without explanation, customers lose trust. |
| **eBay sold data** | The Marketplace Insights API (90 days of sold items) is a *limited release*, only for approved partners. | Not available to us. Completed sales can only be cited by hand. |
| **PriceCharting (consoles)** | A paid API (one vendor says about US$49 a month; not verified). | Optional later, for consoles only. |
| **Pawn shop software** (Bravo, PawnMaster) | Nothing published about how they value items. | Nothing to copy. |

**Namibian evidence.** Windhoek dealer listings are public and priced in N$.
For example, Pupkewitz lists a 2020 Polo Vivo 1.4 Trendline at N$149,900 and a
2022 1.6 Comfortline auto at N$199,999, reduced from N$240,000. There is no
Namibian price guide and no sold-price data anywhere. South African listings
(cars.co.za, AutoTrader SA) are abundant. The N$ is pegged 1:1 to the rand, so
they convert directly, but they need a regional adjustment.

**What this means for EPPIC:** nobody in the region publishes *sold* prices.
Our most reliable evidence will be **our own outcomes**: what forfeited items
actually sold for, and what Lukas approved. The second is a dated, cited
Namibian listing. Third comes a South African listing with an adjustment.
Fourth is a new-retail price with depreciation. The AI's unsupported opinion
counts for nothing.

## 2. Audit of what exists today

| Part | What it does | Weakness |
|---|---|---|
| `valuator/openai.ts` + `prompt.ts` | Asks the model for 2–4 "realistic prices" in N$, with a confidence (low/medium/high) and a note. | **Nothing is researched.** The figures come from the model's training memory: no web search, no links, no dates. The "source" is a label the model writes, like "Facebook Marketplace, Windhoek". It cannot be checked, and it could be invented. |
| `valuation.ts` `suggestValuation` | Deterministic: lowest estimate × 0.75 ÷ 2, with buy-now markup and margin check. | Sound arithmetic, and it reads the playbook. The input is the weak point. |
| `valuator/memory.ts` (price memory) | When Lukas overrides a figure, the next matching item gets his figure until it expires. | Good. It is the only real evidence we have, but it stores only his decision, not the eventual sale price. |
| `market_observations` table | Stores each AI estimate. | It holds the model's own guesses, not market evidence. It has no asking/sold distinction, no URL, no condition and no source quality. |
| `valuator/refresh.ts` | The owner can invalidate a price key (for example after a new model launches). | Good. Keep it. |
| `valuations` table | Keeps estimates, assessed value, loan, formula and workings, plus Lukas's override. | Good audit trail. Nothing ties it to the sale outcome. |
| Website quote (`quotes.ts`) | Shows an estimate, labelled as one. | Uses the same unresearched estimate. |
| Benchmarking | None. | We do not know how accurate the current figures are. |

## 3. Gap analysis

1. **Evidence.** There are no real, citable observations. This is the biggest gap.
2. **Value types.** One "market value" stands in for fair market value, quick
   sale, outright purchase and recovery. They are different numbers.
3. **Condition.** It is free text in a prompt. There is no grade scale and no
   adjustment table.
4. **Identity.** No canonical model key, so "iPhone 13 Pro 256" and "13 pro
   256GB" are different items, and records never accumulate.
5. **Confidence.** The model rates itself. It needs a calculated score.
6. **Outcomes.** Sale prices of forfeited items are not linked back to the
   original valuation, so the system cannot learn.
7. **Measurement.** No benchmark set and no error metrics.
8. **One engine.** The website, WhatsApp, the staff portal and the owner's
   views call the valuator differently. They need one service with one answer.

## 4. Proposed valuation standards (for approval)

**Value definitions**, each stored separately:

| Value | Meaning | Calculated as |
|---|---|---|
| **Fair market value (FMV)** | What a willing private buyer pays in Windhoek today, in the stated condition. | A weighted median of qualifying evidence (section 5). |
| **Realistic resale** | What *EPPIC* would sell it for from the shop within about 30 days. | FMV × the category's resale factor, learned from our own sales. Starts at 0.90. |
| **Quick-sale value** | What it fetches if it must go within 7 days. | FMV × the quick-sale factor. Starts at 0.75 for phones and consoles, 0.70 for laptops and TVs, and 0.80 for cars. |
| **Assessed value** | The playbook's basis for the loan. | Unchanged: playbook §3 (75% of market value). |
| **Indicative loan range** | What a customer may be told before inspection. | Lower end: the playbook formula applied to the *low* end of the FMV range. Upper end: the formula applied to the FMV point estimate. |
| **Outright purchase price** | What we'd pay to buy it outright. | From the playbook's buy rules (unchanged). |
| **Recovery cost and exposure** | The loan plus storage, repair and selling costs, against the quick-sale value. | A per-category cost table, edited by the owner. |

The playbook's formula and percentages stay exactly where they are. The engine
only improves the *market value* that goes into them.

**Condition grades** (adopted from Back Market and iStore, and the same for
every category):

- A: as new
- B: light wear
- C: visible wear
- D: damaged but working

Starting adjustments, against grade B = 1.00:

- A: 1.05
- C: 0.85
- D: 0.60

Missing charger or box: −3% each, for phones and laptops. Battery health below
85%: −10%. Below 80%: grade C at best. Cars use the mileage band against the
expected mileage for their age: ±5% per 20,000 km, capped at ±20%. Every
adjustment is a line in the workings, with its reason.

**Minimum information.** The *preliminary* tier is what WhatsApp can price
before anyone sees the item. The *final* tier is what in-person inspection
adds.

| Category | Preliminary needs | Final adds |
|---|---|---|
| Phones | Make, exact model, storage, declared grade, battery health (iPhone), activation and FRP lock status | IMEI check, functional test, grade confirmed, ownership document |
| Laptops | Make, model or CPU, RAM, storage, year, declared grade, charger | Serial, BIOS and OS lock check, battery cycle count, functional test |
| TVs | Make, size, panel type (LED/QLED/OLED), smart or not, year, declared grade | Panel test (dead pixels, backlight), remote, ownership |
| Consoles | Model (for example PS5 disc vs digital), storage, controllers, declared grade | Ban and account check, functional test, serial |
| Cars | Make, model, **variant/engine**, year, mileage, transmission, declared condition, accident history, finance owing | Registration papers, VIN and engine number check, NaTIS ownership, mechanical inspection, police clearance |

If anything in the preliminary column is missing, the WhatsApp agent asks for it
and gives no figure.

## 5. Data sources and the evidence record

Every figure is built from **evidence rows**. Each row records:

- the item key, condition and region;
- the price, and whether it was *asking*, *sold*, *new retail*, *our sale* or
  *owner decision*;
- the URL or reference, the date seen and who or what captured it;
- a reliability tier.

Duplicate listings (same URL, or the same price, seller and spec within 14
days) count once. Outliers beyond 2.5× the median absolute deviation are kept
but excluded from the calculation, with the reason shown.

| Tier | Source | Weight | How it gets in |
|---|---|---|---|
| 1 | **EPPIC's own sales** of forfeited items, and outright buys resold | 1.0 | Automatic, from the ledger when an item is sold |
| 1 | **Lukas's approved figure** (the existing price memory) | 0.9 | Automatic |
| 2 | **Namibian dealer and classified listings** (Pupkewitz, Windhoek dealers, local classifieds) | 0.7 × asking-to-sold factor | AI web research with the URL kept, or staff entry with a photo or link |
| 2 | **Facebook Marketplace (Namibia)** | 0.6 × asking-to-sold factor | **Staff entry only** (screenshot or link). We do not scrape Facebook: its terms forbid it. |
| 3 | **South African listings** (cars.co.za, AutoTrader SA, Takealot and iStore pre-owned) | 0.5, with a regional factor that starts at 1.00 for phones and laptops and at 1.05 for cars (import costs) | AI web research with the URL kept |
| 3 | **New retail in Namibia or SA** (iStore, Game, MTC and Telecom handsets) | Used only to apply a depreciation curve when there are fewer than 3 used comparables | AI web research |
| — | **The model's own opinion, without a source** | **0: never used** | — |

The **asking-to-sold factor** starts at 0.88, a 12% haircut on asking prices.
It is replaced by our own measured ratio once 20 sales are recorded.
**Freshness:**

- phones and consoles: evidence counts for 60 days;
- laptops and TVs: 90 days;
- cars: 120 days.

Older evidence still counts, but at half weight. Price keys reset when Lukas
invalidates them (existing feature).

**AI role:** gpt-5 with OpenAI's web search tool finds listings, reads them and
returns rows. Each row must quote the price exactly as shown on the page,
together with the URL. Code checks that the row is well-formed and that the
item key matches. A row without a URL is rejected. Code does all the arithmetic.

**Paid sources, not proposed yet:**

- **TransUnion Auto** (car values, SA). Worth a sales enquiry about Namibia
  coverage and API cost once car volume justifies it.
- **PriceCharting** (consoles, about US$49 a month, unverified). Not needed at
  our volume.
- **eBay sold data.** Not obtainable.

## 6. Confidence and the customer-facing gate

The confidence score runs from 0 to 100 and is calculated, not self-reported:

- **Comparables:** 0 points with none, 15 with one or two, 25 with three to
  five, 35 with six or more. Only qualifying, fresh evidence counts.
- **Agreement:** the coefficient of variation of the evidence. 25 points at 15%
  or less, sliding to 0 at 40% or more.
- **Source quality:** the share from tiers 1 and 2. Up to 20 points.
- **Identity:** 20 points for an exact model, variant and storage match; 10 for
  a model match only.

**Gate for showing a preliminary range on WhatsApp:**

- confidence of at least 70;
- at least 3 comparables, at least one of them from tier 1 or 2;
- every preliminary field from section 4 answered;
- the category is not on the "owner only" list.

Below the gate, the customer hears: *"I've passed your details to our team for
a valuation. They'll come back to you"*. The owner still gets the full workings.

**What the customer sees** (wording for the playbook):

> *Preliminary estimate (not an offer): based on N similar items in Namibia
> recently, a loan of about N$A–N$B is likely for this item in this condition.
> The final amount is set by our team after we see the item and its documents.*

The range is never a single figure, and it is never called an approval.
Lukas's reply is still the only thing that makes an offer.

## 7. Expected costs

| Item | Estimate |
|---|---|
| A preliminary valuation with research: gpt-5, 2–4 web searches, about 6,000 tokens | **US$0.05–0.12** each. Web search is US$10 per 1,000 calls plus content tokens; one forum report says calls can be billed higher than listed, so budget about 2× that. |
| A valuation answered from fresh cached evidence (no search) | **under US$0.01** |
| 30 valuations a day, half answered from the cache | **about US$1.50–2.50 a day** |
| The rest (conversation, owner assistant) | about US$0.50–1.50 a day at today's volume |

That fits inside the proposed US$10 a day with room for spikes. Spend alerts
are already live, at 50%, 80% and 100%. No paid data subscriptions are
proposed.

## 8. How accuracy is measured

1. **Benchmark set (before launch).** 60 items with a known real price:
   - 20 phones, 10 laptops, 10 TVs, 10 consoles and 10 cars;
   - taken from EPPIC's own past sales and approved loans, plus cited listings
     that were later removed or sold.
   
   The engine runs blind on each one.
2. **Metrics, per category:**
   - median absolute % error of FMV against the real price;
   - % of items within ±15%;
   - **overvaluation rate**: the share where FMV exceeds the real price by
     more than 20%. This is the one that loses money;
   - **coverage**: the share where the gate let a figure through.
3. **Launch thresholds for showing figures to customers** (proposed):

   | Category | Median error | Overvaluation rate | Coverage |
   |---|---|---|---|
   | Phones and consoles | ≤ 12% | ≤ 5% | ≥ 50% |
   | Laptops and TVs | ≤ 15% | ≤ 5% | ≥ 50% |
   | Cars | ≤ 15% | ≤ 5% | ≥ 50% |

   A category that misses these stays owner-only until it passes.
4. **Live tracking:**
   - preliminary vs final loan, where the target is to stay within ±10% in at
     least 80% of cases;
   - Lukas's override rate and direction;
   - for forfeited items, the sale price vs the quick-sale value and vs the
     loan (actual loss).
   
   These go in a monthly report.
5. **Learning.** Once there are 20 outcomes in a category, the engine
   *proposes* new asking-to-sold, resale and condition factors, with the
   evidence behind them. Lukas approves or rejects each one in the Owner
   Studio. Nothing changes on its own.

## 9. Phased roadmap

| Phase | What | Customer-facing change | Rough effort |
|---|---|---|---|
| **0 (done today)** | Case management, honest summaries, spend alerts, model routing | Already deployed | — |
| **1. Evidence** | Evidence table, canonical item keys, AI web research with required URLs, staff entry of a listing (link or screenshot), sale outcomes recorded automatically from the ledger | None. The owner sees sourced evidence in his approval message instead of guesses. | 1–2 weeks |
| **2. Calculator and confidence** | The deterministic values from section 4, the confidence score, the condition grades, workings on every figure. One `ValuationService` used by WhatsApp, the website, the staff portal and the owner's views. | None, owner-only | 1–2 weeks |
| **3. Benchmark** | Build the 60-item set with Lukas (he supplies past sales), run it and publish the report | None | 1 week, plus his time to supply prices |
| **4. Owner Intelligence Studio** | A dashboard: evidence by item, accuracy per category, overrides, losses on forfeits, proposed factor changes with approve/reject | None | 1–2 weeks |
| **5. Preliminary estimates on WhatsApp** | The gate in section 6, per category, only for categories that passed phase 3. Needs Lukas's playbook edit to §3/§12. | Yes, behind the gate | 3–5 days |
| **6. Learning loop** | Monthly report and factor proposals | None (owner approves) | 1 week |

Each phase ships separately, with tests, a backup before any migration, and no
change to existing records.

## 10. Decisions for Lukas

1. **Value definitions and starting factors** (section 4): approve them, or
   change the numbers.
2. **Source tiers and weights** (section 5), including that Facebook is staff
   entry only.
3. **The confidence gate** (section 6) and the customer wording.
4. **Launch thresholds** (section 8).
5. **Past sales for the benchmark:** can you provide what forfeited items sold
   for (item, date, price)? This is the most valuable data the engine will
   have.
6. **Start phase 1?**

### Sources
- [iStore trade-in](https://www.istore.co.za/trade-in), [iStore Pre-Owned: how to trade in online](https://istorepreowned.co.za/how-to-trade-in-online)
- [Apple Trade In has no published grading scale (MacObserver)](https://www.macobserver.com/tips/round-ups/apple-trade-in-condition-questions-no-published-grading-scale/)
- [Back Market grade definitions](https://help.backmarket.com/hc/en-gb/articles/4409000982812)
- [Cash Converters: selling vs private marketplaces](https://www.cashconverters.com.au/about/blog/buying-selling/selling-at-cashconverters-vs-private-online-marketplaces)
- [KBB vehicle values](https://b2b.kbb.com/kbb-vehicle-values), [KBB value definitions](https://b2b.kbb.com/kbb-vehicle-values/definitions-of-our-values)
- [TransUnion Auto vehicle valuations](https://www.transunion.co.za/product/auto-vehicle-valuations), [Auto Dealers' Guide](https://www.transunion.co.za/product/auto-dealer-guides)
- [AutoTrader SA car valuation](https://www.autotrader.co.za/car-valuation)
- [eBay Marketplace Insights API (limited release)](https://developer.ebay.com/api-docs/buy/marketplace-insights/overview.html)
- [PriceCharting API](https://www.pricecharting.com/price-guide)
- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing), [community report on web-search billing](https://community.openai.com/t/heads-up-web-search-tool-billing-can-be-higher-than-you-expect-here-s-why/1236954)
- Pupkewitz used Polo Vivo listings: [2020 1.4 Trendline](https://www.pupkewitz-motors.com/bikes/20693499-volkswagen-polo-vivo-hatch-1.4-trendline/?format=pdf), [2022 1.6 Comfortline auto](https://www.pupkewitz-motors.com/used-vehicles/20735607-volkswagen-polo-vivo-hatch-1.6-comfortline-auto/?format=pdf)

---

## Decision

**Approved in full by Lukas on 10 December 2026** ("Approve all, start phase 1"):

- the standards and starting factors in section 4;
- the source tiers and weights in section 5, including that Facebook prices
  are entered by staff only;
- the confidence gate and customer wording in section 6;
- the launch thresholds in section 8.

Phase 1 started the same day. Customers still see no figures on WhatsApp until
phase 5 and his edit to playbook §3/§12.

## Phase 1: delivered 10 December 2026

- **Evidence store** (migration 25, `market_evidence`). Every price records its
  link, its date, the seller, the country, the tier and who captured it.
  Duplicates are stored once, and old prices are kept but not used.
- **Web research** (`src/valuator/research.ts`). The model only copies prices.
  Code drops any link that is not among the pages the search returned, any
  Facebook link, any price outside Namibia or South Africa, and any
  implausible price. A page marked "sold" is stored as an asking price. It is
  searched again only once there are fewer than 3 fresh prices, and not
  within 24 hours of the last search.
- **Figures from evidence only** (`src/valuator/evidence-valuator.ts`). Asking
  prices take the 12% haircut, and South African car prices add 5%. Outliers
  and new-retail prices are set aside with the reason. No evidence means no
  figure, and you are asked for the amount. Old unsourced AI guesses are no
  longer reused.
- **Your approval message** lists every price behind the figure, with its
  link.
- **Staff prices page** (`/staff/<link>/prices`, linked from Today):
  - staff add a price they saw (Facebook only here);
  - you record what a listed item sold for, which becomes tier-1 evidence and
    takes it off the shop page.

**Measured live (gpt-5-mini, at most 6 searches):**

| Item | Prices found | Time | Cost |
|---|---|---|---|
| 2015 Golf 7 1.4 TSI | 4–6, including Douglas Motors on namcars.net | about 30 s | US$0.05–0.06 |
| iPhone 13 Pro 256GB | 3, from Kalahari Deals and Access Namibia | about 30 s | US$0.04–0.07 |
| MacBook Air M1 | 6–7 | about 30 s | US$0.05–0.08 |

gpt-5 was tried on the Golf. It made 13 searches, cost US$0.21, took 60
seconds and found no Namibian listing, so research uses the routine model.

**Known limits, for phase 2:**

- No condition or mileage adjustment yet. A car with 140,000 km is priced from
  listings of any mileage, though a damaged phone or laptop gets its own key
  and is never priced from working ones.
- The formula still starts from the lowest price, as playbook §3 says.
- A listing's date is sometimes not shown; the note says so, and the date of
  the search is used.

---

## Phase 2: delivered (10 December 2026)

Built for the goal Lukas set: EPPIC as a public valuation platform, on the
US$2 daily and US$60 monthly budget, with no paid search for each request.

**The pattern.** This is how established high-volume pricing works: the
TransUnion M&M code in southern Africa, Kelley Blue Book, PriceCharting and
Zillow's Zestimate. Each one keeps a single identity per product and a
baseline value for it from collected transactions and listings, adjusts the
baseline in code for the individual item (condition, mileage, options), and
refreshes the baseline on a schedule, not on each look-up. Phase 2 does the
same:

1. **Product identity** (`valuator/identity.ts`). "iphone13pro 256", "Apple
   iPhone 13 Pro 256GB" and "13 pro 256gb iphone" are one key:
   `phones|apple|iphone 13 pro|256gb`. Cars key on make, model, engine and
   year. Condition is not part of the key, so every visitor with that model
   shares one set of evidence.
2. **Permanent evidence** (`market_evidence`, `products`). Every price is kept
   with its source, link, date, country and tier.
3. **Freshness by category.** Phones and consoles 60 days, laptops and TVs 90,
   cars 120. Stale prices count half, and expire at twice the window.
4. **Adjustments in code** (`valuator/condition.ts`, `calculator.ts`):
   - grade A to D;
   - battery health;
   - missing charger;
   - car mileage against 20,000 km a year, ±5% per 20,000 km, capped at ±20%.
   
   Each step appears in the workings.
5. **Research only when needed.** A product is searched only when it has fewer
   than 3 fresh prices and has not been searched in the last 24 hours.
   Simultaneous requests share one search, and a database lock covers the
   case of a second process.
6. **Budget shares.** Research may use 50% of the day; public Value Checker
   searches may use 30%. WhatsApp customers always keep the rest. When the
   money is spent, products already in the database are still valued.
7. **Abuse limits.**
   - 20 checks an hour and 3 new-product searches a day per visitor, by a
     keyed daily hash of the address, so no address is stored;
   - 1,000 checks an hour site-wide;
   - a honeypot field and a same-origin check.
8. **The gate.** A visitor sees a range only when all of these hold:
   - Lukas has cleared that category, after its accuracy test;
   - confidence is at least 70;
   - there are at least 3 comparable prices.
   
   Otherwise they see the asking prices found, labelled "not our valuation",
   and the offer of a free valuation by our team. **No category is cleared
   yet.**
9. **Conversion.** Every result offers "Borrow against it", "Sell it to us"
   and "Ask our team on WhatsApp", and records which was chosen. The staff
   prices page shows demand, the share answered from the database, and
   conversions.

**Capacity on US$2 a day.** A new-product search costs about US$0.04–0.08.

| | |
|---|---|
| Public searches (30% = US$0.60) | about 8–12 new products a day |
| All research (50% = US$1.00) | about 15–20 a day |
| Checks of products already known | no AI cost, and no limit but the server |
| Over 60 days, kept fresh | 500–1,000 products |

That is most of the phones, consoles and cars the shop is ever asked about.

**Public figures** are whole N$, rounded down: market value to the nearest
N$100, loan and sale to N$50. The rounding is for display only. The engine,
the approval message and the loan formula keep exact cents.

---

## Phase 3, step 1: overnight refresh (10 December 2026)

Lukas: "Proceed with Phase 3, starting with the overnight refresh."

Pricing services refresh their catalogue ahead of demand rather than when
someone asks. Each night, in the last two hours of the budget day (00:00–02:00
Windhoek; the AI budget day resets at midnight UTC), the server searches again
for the products people ask about most whose prices are going stale. The next
visitor then gets an instant answer instead of a 30-second wait, or no answer.

- **Which products:**
  - asked about at least twice;
  - recognised exactly (a loose identity is never refreshed);
  - the third-newest price is past 75% of the category's freshness window, or
    there are fewer than 3 recent prices.
  
  Visitors count three times as much as other asks.
- **Money:** only what the day left over, less 15% kept for a late WhatsApp
  customer, never more than half the day (US$1), and only while the month is
  on pace for US$60. A search is not started without US$0.08 left. Spending
  is charged to its own purpose, `research-refresh`.
- **Not twice:** the same 24-hour cooldown and database lock as any search. If
  a visitor is already searching for a product, the refresh skips it. A
  product whose last search found nothing waits a week. Once per night, at
  most 25 products.
- **No figures made:** a refresh only adds prices through the same search,
  source checks and same-product test. In the live rehearsal it set aside
  four PS5 Slim listings when refreshing the original PS5.
- **Visible:** on the owner's Prices page (last night's run and tonight's
  list), in the audit log (`evidence.refresh_run`), and in one log line:
  `event=valuation.refresh`.

**Live rehearsal:** PS5 Disc with ageing prices. One search, 39 s, US$0.061,
one new South African dealer price kept, 4 Slim listings set aside, and the
product no longer due.

**Capacity:** on a quiet day, about US$1 a night, so about 12–20 products
refreshed every night. That keeps about 700–1,200 popular phones and consoles
fresh over a 60-day window without any visitor waiting.

---

## Phase 3, step 2: the same gate on /apply (10 December 2026)

Lukas: "Continue with phase 3: apply the same gate to /apply."

Since August, /apply had shown every estimate it could make. It now applies
the Value Checker's gate (`PublicGate` in `valuator/quotes.ts`). A figure is
shown to a visitor only when:

- the category is cleared on the Prices page after its accuracy test; and
- the item's own appraisal passes: confidence at least 70, at least 3 recent
  comparable prices, at least one Namibian or own-sale price, and the details
  the standards require (condition, battery health for an iPhone, mileage for
  a car).

A plain AI estimate (the older path, used only without the evidence engine)
never passes. Your own recent correction is shown only in a cleared category.

When the gate fails:

- **The visitor** sees "Our team will value this one for you — free". The
  page says why: automatic estimates are shown only once tested for accuracy.
  The application continues as "pricing pending", the path that already
  existed for unpriced items. No figure is stored that the sign-up page could
  later hold anyone to.
- **In a cleared category with only a detail missing**, the form asks for
  that detail once. A second submission goes on without a figure, so nobody
  gets stuck in a loop.
- **The shop** keeps the engine's market value internally. It still decides
  which proof of purchase to ask for, so the receipt rule cannot be avoided by
  withholding the figure. The WhatsApp approval message is unaffected: your
  team sees the engine's suggestion as before.

Each withheld figure is logged as `event=apply.figure_withheld` with the
reasons.

Since no category is cleared yet, **/apply currently shows no figures.**
Figures return category by category as each passes its accuracy test.

Note for Lukas: the root `CLAUDE.md` still says "The website does show the
customer an estimate (Lukas's decision, August 2026)". That is now true only
for cleared categories. Agents may not edit that file, so the wording is
yours to update if you want it to match.

## Phase 3, step 3: the accuracy benchmark (delivered 10 December 2026)

Section 8 is now built, as approved (`valuator/benchmark.ts`, migration 27).
On the Prices page you'll find a new **Accuracy test** card. It is for the
owner only and costs nothing to run, because it does no searching.

**What the engine is tested against.** It uses every real price the shop
has, one per item:

- **Our own sales**: the sold price you record for a forfeited item.
- **Your loan decisions**: approved loans, plus the loans imported from the
  Ledger. Each is turned back into the value you put on the item, using the
  playbook formula in reverse (loan × 2 ÷ 0.75). An approval where you took
  the suggested figure unchanged is **left out and counted**, because it
  would only test the engine against its own figure.
- **Past sales you enter**: one at a time, or pasted as a list straight from
  a spreadsheet, with the columns category, item, condition, price and date
  sold. Every line is checked before anything is saved. An entry made in
  error is withdrawn rather than deleted, so earlier runs can still be
  explained.

**How it stays blind and fair:**

- While the engine values an item, it cannot see any price that came from
  that same item: its own sale, its own approval, or the very listing.
- A real price older than twice its category's freshness window (120 days
  for consoles) is reported as too old. It is not compared with today's
  market.

**How a category is scored.** The thresholds are the ones you approved
(`standards.ts`, `BENCHMARK`):

| Measure | Required to pass |
|---|---|
| Real prices in the comparison window | at least 20 phones, or 10 for each other category |
| Median error, on the figures the gate let through | phones and consoles 12% or less; laptops, TVs and cars 15% or less |
| Overvalued by more than 20% | no more than 5% of cases |
| Coverage (the share where the gate let a figure through) | at least 50% |

Each category gets one of three results: **passed**, **not yet** (with the
reasons), or **too few prices**. Every run is kept in `benchmark_runs` and
recorded in the audit log.

**Clearing now requires a pass.** The "Show ranges" button appears only
for a category whose latest run passed, and the server refuses to clear any
other category, even from a hand-made request. Withdrawing a category is
still immediate.

**The overnight refresh fills the gaps.** Products the test still needs
prices for join tonight's search list, ranked as if five visitors had asked
for them. They stay within the same US$2-a-day, spare-money-only rules.
There is one limit: a product whose short name drops a detail (for example
"Xbox Series S 512GB" becomes "Xbox Series S") is not searched
automatically, because the search could not tell the two apart. A run
still values it from prices you or the shop already hold.

**What happens next is up to you.** No category can pass until it has
enough real prices. The quickest route is the paste box: your past forfeit
sales, as item, condition, the price it sold for and the date, for 20
phones and 10 of each other category. After that, run the test. Each
category that passes can then be cleared on the same page.
