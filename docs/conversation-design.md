# How the conversation should work

Research and proposal for the development team, 10 December 2026.

**Checked against `main` at `6f8e2d4`** — after the valuation-engine and
case-management work, not before it. An earlier draft of this document was
written against an older branch and was wrong about two things; both are
corrected here and noted where they were.

Nothing here changes a rule. Every number that matters is the owner's and
lives in `docs/playbook.md`.

---

## 0. What the conversation is for

The owner's framing, and it is the right one:

> get them to bring in a valuable item for money — things with market value
> *and demand*, that someone will buy tomorrow if I put it on my platforms.

That is not the same as "qualify the item". Three consequences:

1. **Ask the fewest questions that allow a price.** Every extra question
   loses customers. The website form already went from 16 questions to 2 for
   this reason; the WhatsApp agent has not had the same treatment.
2. **Liquidity is a separate axis from value, and is not modelled at all.** A
   N$40,000 car that sits for four months is worse for this business than a
   N$8,000 laptop that sells in a week. The system now has real market
   evidence behind its prices, but nothing anywhere represents *how fast an
   item sells*.
3. **The best items deserve a different conversation.** A clean recent Hilux
   should get a fast reply and an invitation to come in today. A fourth-hand
   TV should get an honest, fast no.

(2) is the biggest conceptual gap and the one I would put first.

---

## 1. The age cutoff — there is already a better one than a model list

The owner asked for a cutoff: *"if things are too old — I don't accept XR,
I don't know if XR below."*

The playbook already does this, in section 3:

> **Minimum loan: N$500.** Anything that prices below that is declined.
> […] This is also what turns away obsolete stock **without keeping a list
> of models**.

A model list is wrong the moment prices move, and nobody remembers to update
it. "XR and below" is roughly right in December 2026 and quietly wrong by
2028 — rejecting phones it should take, accepting ones it should not — and
the only way to discover that is a customer being turned away. The floor
maintains itself, and covers TVs, laptops and consoles without anyone
writing a list for each.

**Recommendation: do not add a model cutoff.** If the owner wants a hard rule
regardless of price — a legitimate position, "I simply don't want old iPhones
in the window" — it is a policy and belongs in the playbook as prose for the
loader to read, not typed into code.

⚠️ **The floor moved to N$500 on 10 December 2026, from N$1,000.** It still
works as a filter, but it is now a weaker one: items that would have been
refused before now qualify. Expect more small, older stock to reach
inspection, and more enquiries overall. That makes section 4 below more
pressing, not less.

### The cost of refusing something

The floor is only known after a valuation. The price-memory and evidence
tables already reuse recent prices for the same kind of item, so the fourth
iPhone 11 this week should be cheap or free. Worth confirming that path
still short-circuits before the model is called now that the evidence
valuator is in front of it.

---

## 2. What is actually needed to price each category

The owner asked whether year, model, mileage and "papers in your name" are
enough for a car. **Yes — those four carry most of the price.** The rest is
inspection's job.

| Category | Ask on WhatsApp | Why |
|---|---|---|
| **Cars** | year, make/model/variant, mileage, paid off and in your name | year and mileage carry the price; ownership decides whether there is a deal at all |
| **Phones** | model, storage, battery health %, screen cracked or not | model and storage set the band; battery and screen move it |
| **Laptops** | model, processor, RAM, storage, condition | without CPU/RAM a model name spans a 3× price range |
| **TVs** | brand, screen size, smart or not, roughly how old | size and smart/not are most of it |
| **Consoles** | exact model, storage, controllers | generation is nearly everything |

**Recommendation:** the WhatsApp agent should use the same shortened set the
website uses. `src/web/ask-a-customer.ts` (`questionsForCustomers`) already
collapses the playbook checklist into these few questions and is wired into
the website; the agent still works through the long list. A customer should
get the same few questions in either channel.

---

## 3. Photos — **this now exists** (corrected)

An earlier draft said photo analysis did not exist. **That was wrong by the
time it was written.** `main` includes *"Let the AI read the WhatsApp
conversation: text, photos and voice notes"* (`a108c9a`), with
`src/whatsapp/media.ts` and `src/store/media.ts`.

So the remaining questions are not *whether* but *how much*:

- **Extraction vs. confirmation.** Reading the model off a settings
  screenshot, the mileage off a dashboard, the battery health off the iOS
  screen — this removes typing, which is the single biggest cause of
  drop-off. Worth measuring how often it succeeds.
- **Contradiction.** Description says "no cracks", photo shows a cracked
  screen. Worth flagging to the owner; never worth accusing the customer of.
- **Cost.** Vision calls cost several times a text call. The hourly ceiling
  went from 40 to 300 on 10 December, and the monthly from US$25 to US$60,
  while the daily stayed at US$2.00. With photos *and* voice now being read,
  the daily figure is the one to watch — a busy morning of image-heavy
  enquiries is a different spend profile from the one those numbers were
  set against.

**Recommendation:** a separate ceiling for vision in playbook section 9, so
reading pictures cannot quietly consume the valuation budget. One extraction
per item, not per photo.

---

## 4. Will it fill the database? Text, no. **Photos, yes — and fast.**

This is the most important finding and it is not what the owner asked about.
He expects *"a lot of inquiries"*, which is exactly the condition that makes
this bite.

### Text is negligible

A stored message is roughly half a kilobyte; a full intake conversation about
25 messages, so ~12 KB.

| Enquiries/day | Text per year |
|---|---|
| 10 | ~44 MB |
| 30 | ~130 MB |
| 100 | ~440 MB |

Keep every conversation forever without thinking about it. The owner's
instinct to save all of them is correct and costs nothing.

### Photos are the whole problem

Intake asks several photos per item — for a phone: the item, the settings
screen, battery health, the IMEI. A WhatsApp photo is 1–3 MB; uploads are
capped at 5 MB. Call it four at 2 MB: **~8 MB per enquiry**. Voice notes add
to this.

| Enquiries/day | Photos per year |
|---|---|
| 10 | **~29 GB** |
| 30 | ~88 GB |
| 100 | ~290 GB |

**The disk mounted on 9 December is 1 GB.** At ten enquiries a day that is
full in **under two weeks**. When a disk fills, writes fail — and the SQLite
database is on the same disk, so it is not only photos that stop.

### What to do, cheapest first

1. **Downscale on receipt.** 3 MB re-encoded to 1600px long edge at q80 is
   ~300 KB and still legible for a serial number or a crack. **6–10× saving,
   costs only CPU.** Do this first.
2. **Keep photos only for items that became loans.** An enquiry that went
   nowhere does not need its pictures months later. This is also the honest
   thing to put in the privacy policy, which currently promises nothing about
   photo retention because nothing deletes anything.
3. **Then size the disk** for the loans actually kept.

The retention period in (2) is the owner's decision and belongs in the
playbook. **This is the single most urgent item in this document.**

---

## 5. Saving conversations, and reviving cold ones

### Already done

One open thread per customer, the intake state machine serialised into it,
every message stored both directions, WhatsApp's own id used so a redelivery
cannot duplicate a row. Returning numbers are recognised and greeted by name.
`main` adds a stale-conversation check: a customer coming back after a gap is
asked whether they are continuing the old item or starting fresh.

### Not done: anything that reaches *out*

The stale check is inbound — it fires when the customer returns. Nothing
contacts a customer who simply went quiet.

And there is a hard constraint, Meta's, not ours:

> **A free-form WhatsApp message cannot be delivered more than 24 hours after
> the customer's last message.** Outside that window only an approved
> *template* is delivered, and each one is billed.

The code already understands the window. So *"renew those chats after six
months"* means, concretely: write a marketing template, submit it for Meta's
approval, pay per message, and store opt-outs so anyone who says stop is
never messaged again.

**Recommendation:** worth doing after the shop is trading, with its own
budget line in the playbook like the AI ceiling. Start narrow — re-contact
only people who reached a *quoted figure* and went quiet. They are the warm
leads; everyone else is money spent annoying strangers.

---

## 6. Proposed order

| # | Change | Size | Decision needed |
|---|---|---|---|
| 1 | Downscale photos on receipt | small | no |
| 2 | Photo retention for enquiries that never became loans | small | **yes** — how long |
| 3 | WhatsApp agent uses the website's short question set | small | no |
| 4 | Confirm price memory short-circuits before the evidence valuator | small | no |
| 5 | Separate vision ceiling in playbook §9 | small | **yes** — the number |
| 6 | Demand/liquidity signal, so fast-selling items are pushed harder | medium | **yes** — what sells fast |
| 7 | Dormant re-engagement via approved template | medium | **yes** — budget, opt-out policy |

1, 3 and 4 need no discussion. 2 and 5 need a number. 6 and 7 are real
investments; take them one at a time.

---

## 7. Questions only the owner can answer

1. **Photo retention** — how long are photos kept from an enquiry that never
   became a loan? (90 days is a common answer.)
2. **Hard model cutoff** — do you want one despite section 1, now that the
   floor is N$500 and filters less?
3. **What actually sells fast in Windhoek?** The system can only prioritise
   demand if it is told what demand looks like. Even a rough ranking by
   category would do.
4. **Vision budget** — what daily ceiling for reading photos and voice notes,
   separate from valuation?
5. **Re-engagement** — worth paying Meta per message to revive cold leads,
   and after how long?

---

## 8. Note on the state of the repository

At the time of writing, `main` (`6f8e2d4`) and
`claude/pawnshop-system-iterative-nq35b0` (`d51b888`) have **diverged** —
each has work the other does not. The Render service `eppic-pawn` deploys
from the `claude/...` branch, not from `main`, so the valuation-engine work
on `main` is **not live**. Whoever owns deployment should reconcile this
before the next release; `docs/branches.md` has the history of how it
happened.
