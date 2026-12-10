# Proposal: US$10 a day for the AI, and "our team" instead of "the manager"

> **Outcome, 10 December 2026.** The US$10 a day was **not approved**. Lukas:
> "retain the US$2 daily AI budget, with a US$60 monthly ceiling. I do not
> approve the US$10 daily budget." He then authorised Claude to amend the
> playbook: section 9 now reads US$2.00 a day and US$60.00 a month, and the
> header reads `Customers are told "our team"`. The "our team" part below was
> applied as written. Fixed website wording that did not read the playbook
> (the terms, the privacy contact, the application progress list) was changed
> too. Staff-facing refusals now say "the owner", because "our team" includes
> the member of staff being refused.

*Claude, 10 December 2026. For Lukas to apply to `docs/playbook.md` himself
(his choice: "I'll edit the playbook"). Nothing here changes until he does —
the code reads both values from the playbook at runtime.*

Both were asked for in his message of 10 December:

> 6. Replace remaining customer-facing references to the manager with our
>    team or a member of our team.
> 7. Increase the configurable daily AI budget from US$2 to US$10 and
>    implement expenditure monitoring and intelligent model routing.

---

## 1. The daily AI budget — section 9, "What the AI is allowed to spend"

**Change the table** from:

```
| Spend per day | US$2.00 |
| Spend per month | US$25.00 |
```

to:

```
| Spend per day | US$10.00 |
| Spend per month | US$100.00 |
```

**Why the monthly cap has to move too.** With US$25 a month, three busy
days at US$10 would stop every AI call for the rest of the month — the daily
raise would only bring that day closer. US$100 a month allows roughly ten
full-budget days, or a normal month of about US$1–3 a day with room to spare.
If he would rather keep the month at US$25, the US$10 day still works, but
the monthly ceiling becomes the real limit.

**Suggested note under the table** (so the next reader knows it was his):

> *Daily spend raised from US$2 to US$10, and monthly from US$25 to US$100,
> by Lukas on 10 December 2026, when the AI began running the whole WhatsApp
> conversation and the owner assistant. Alerts reach his phone at 50%, 80%
> and 100% of the day's budget.*

The parser reads `Spend per day` and `Spend per month` from this table; the
format must stay `US$<amount>`.

**What the money buys, measured on the live tests:** a complete phone
application end to end costs about US$0.03; the car conversation about
US$0.02; each owner instruction about US$0.002. US$10 a day is therefore
several hundred customer conversations — the ceiling is protection against a
fault, not a constraint on normal business.

---

## 2. What customers call the decision-maker — the header

**Change** the header line:

```
**Customers are told "the manager", never a name.** Every message a customer
reads says the decision is the manager's — not Lukas's.
```

to:

```
**Customers are told "our team", never a name.** Every message a customer
reads says the decision is our team's — not Lukas's.
```

The parser reads the words between the quotation marks after `Customers are
told`, so `"our team"` (2–40 characters, in straight double quotes) is all it
needs.

**What changes when he does** — checked by running a full application and an
approval against a copy of the playbook with this edit:

- every WhatsApp message (questions, "not an offer — our team sets the final
  amount", "your application is with our team", approval and decline messages);
- the conversation AI, which is told to use the same words;
- the website pages that used to say "the manager" in fixed text — they now
  read the same playbook line;
- no customer message contained "manager" afterwards, and every sentence read
  naturally ("Our team has looked at one of those before…").

**What does not change:** the loan agreement (`contract/document.ts`) keeps
"the manager" as the person who decides extensions and sales. It is a legal
document, and who holds that authority should be named in it; changing its
wording is a separate decision for Lukas.

Handover messages already say "a member of our team" (deployed today) and do
not depend on this line.

---

## Already done in code (no playbook change needed)

- **Expenditure monitoring:** a WhatsApp message to the owner when the day's
  spend passes 50%, 80% and 100% of the ceiling — once each per day, also
  across restarts — with what it was spent on. The diagnostics page shows
  today's and this month's spend against the ceilings, by purpose.
- **Model routing:** section 9 already said the careful model is for
  unfamiliar items and large amounts, and the routine model for the rest. It
  was never applied — every valuation used the routine model. Valuations for
  cars and for items outside the five categories now use the careful model;
  phones, laptops, TVs and consoles the routine one. The conversation, the
  owner assistant and voice notes stay on the routine and transcription
  models. A model named in `OPENAI_MODEL` still overrides everything.
