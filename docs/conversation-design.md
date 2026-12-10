# How the conversation should work

Research and proposal, 10 December 2026. Written against what is actually
built, not from scratch — a good deal of this already exists, one part of it
is a harder problem than it looks, and one is a bill nobody has noticed yet.

Nothing here changes a rule. Every number that matters is the owner's and
belongs in `docs/playbook.md`.

---

## 0. What the conversation is for

The owner's own framing, and it is the right one:

> get them to bring in a valuable item for money — things with market value
> *and demand*, that someone will buy tomorrow if I put it on my platforms.

That is not the same as "qualify the item". It has three consequences the
current flow does not fully serve:

1. **Ask the fewest questions that allow a price.** Every extra question
   loses customers. The form already went from 16 to 2 for this reason.
2. **Liquidity is a separate axis from value.** A N$40,000 car that sits for
   four months is worse than a N$8,000 laptop that sells in a week. The
   system currently models value and says nothing about how fast it sells.
3. **The best items deserve a different conversation.** A clean 2019 Hilux
   should get a reply within seconds and an invitation to come in today. A
   fourth-hand TV should get an honest, fast no.

---

## 1. The cutoff — you already have one, and it is better than a list

The owner said: *"we must also have a cutoff, like if things are too old —
I don't accept XR, I don't know if XR below, I don't accept them."*

The playbook already answers this, in section 3:

> **Minimum loan: N$500.** Anything that prices below that is declined.
> […] This is also what turns away obsolete stock **without keeping a list
> of models**. An iPhone 7 prices below the floor on its own, and so will an
> iPhone 11 in a few years, with nothing to maintain.

(The floor was N$1,000 when this was first written. The owner set it to
N$500 on 10 December 2026. The argument below is unchanged, but the filter
is now weaker — more small and older items clear it — which makes section 5
on storage, and the volume question generally, more pressing rather than
less.)

That rule is strictly better than "XR and below", for one reason: **a model
list is wrong the moment prices move, and nobody remembers to update it.**
Written in December 2026, "XR and below" is roughly right. By 2028 it
silently rejects the wrong phones and accepts others it should not, and the
only way to find out is a customer being turned away.

The floor is self-maintaining. It also handles every category at once —
nobody has to write a cutoff list for TVs, laptops and consoles too.

**Recommendation: do not add a model cutoff.** If the owner still wants a
hard rule regardless of price — a reasonable business position, e.g. "we
simply do not want old iPhones in the window" — then it is a *policy*, it
belongs in the playbook as a line of prose, and the loader can read it. It
should not be typed into code.

### The one real cost

The floor is only known *after* a valuation, which costs an AI call. So an
iPhone 7 costs money to refuse.

This is already mostly handled: `recallEstimate` and the price-memory tables
reuse a recent estimate for the same kind of item, so the fourth iPhone 11
this week is free. Playbook section 9 makes the same point. What would
sharpen it is a cheap text pre-check before any model call — if the
description names a model the shop has already priced below the floor in the
last 60 days, decline without asking the model. That is a small change and
worth doing.

---

## 2. What is actually needed to price each category

The owner asked whether year, model, mileage and "papers in your name" are
enough for a car. **Yes — those four carry most of the price.** The rest is
inspection's job.

The principle: ask only what moves the number. Everything else is checked in
person, which is where it was always going to be checked anyway.

| Category | Ask on WhatsApp | Why these |
|---|---|---|
| **Cars** | year, make/model/variant, mileage, is it paid off and in your name | year and mileage carry the price; the ownership question decides whether there is a deal at all |
| **Phones** | model, storage, battery health %, screen cracked or not | model and storage set the band; battery and screen are the two things that move it |
| **Laptops** | model, processor, RAM, storage, condition | without CPU/RAM a model name spans a 3× price range |
| **TVs** | brand, screen size, smart or not, roughly how old | size and smart/not are most of it |
| **Consoles** | exact model, storage, number of controllers | model generation is nearly everything |

Four to five short questions, not sixteen. This is close to what the playbook
already specifies in section 6; the gap is that the WhatsApp agent asks the
full checklist, where the website now asks the short list.

**Recommendation: the WhatsApp agent should use the same shortened set the
website uses.** `questionsForCustomers` already exists and is now wired into
the website. The agent should use it too, so a customer gets the same few
questions in either channel.

---

## 3. Photos — the thing that does not exist yet

> *"somebody puts up a picture, it analyses, and it's like, okay, this
> information is not there."*

**The valuator is text-only today.** Photos are received, encrypted and
stored for staff to look at. Nothing reads them.

This is a genuine feature, and a good one, with two distinct uses:

1. **Extraction** — read the model off a settings screenshot, the mileage off
   a dashboard, the battery health off the iOS screen. This removes typing
   from the customer, which is the single biggest cause of drop-off.
2. **Contradiction** — the description says "no cracks", the photo shows a
   cracked screen. Worth flagging to the owner, never worth accusing the
   customer of.

### What it costs

Vision calls are several times the price of text. Playbook section 9 sets
US$2.00/day and 40 calls/hour. A photo-reading call on every inbound image
would blow through that on a busy morning.

**Recommendation, if the owner wants this:**
- Only read a photo when the text is *insufficient* — never as well as.
- One extraction call per item, not per photo.
- Add a separate, smaller ceiling for vision in playbook section 9, so it
  cannot quietly eat the valuation budget.

This is the largest piece of work in this document. It is worth doing, but it
is not free and it is not small.

---

## 4. Conversations are already saved — properly

> *"they need to be saved, like if a customer sends a message, it generates a
> continuous line for that customer"*

Already true. `conversations` holds one open thread per customer with the
intake state machine serialised into it; `messages` holds every message in
and out, keyed to the conversation, with WhatsApp's own id so a redelivery
cannot duplicate a row. A returning number is recognised and greeted by name,
with their loan count.

Nothing needs building here. It works.

---

## 5. Will it fill the database? Text, no. **Photos, yes — in about two weeks.**

This is the finding that matters most, and it is not the one the owner asked
about.

### Text is nothing

A stored message is roughly half a kilobyte. A complete intake conversation
runs about 25 messages, so ~12 KB.

| Enquiries per day | Text per year |
|---|---|
| 10 | ~44 MB |
| 30 | ~130 MB |

At 30 enquiries a day it takes **eight years** to reach 1 GB. Text can be
kept forever without thinking about it.

### Photos are the whole problem

The intake asks for several photos per item — for a phone: the item, the
settings screen, the battery-health screen, the IMEI. A WhatsApp photo is
1–3 MB, and uploads are capped at 5 MB.

Call it four photos at 2 MB — **8 MB per enquiry**.

| Enquiries per day | Photos per year |
|---|---|
| 10 | **~29 GB** |
| 30 | ~88 GB |

**The disk mounted on 9 December is 1 GB.** At ten enquiries a day that is
full in **under two weeks**, and when a disk fills, writes fail: no photos,
no new records, and — because the database lives on the same disk — quite
possibly no agent.

### What to do about it, cheapest first

1. **Downscale on receipt.** A 3 MB phone photo re-encoded to 1600px on the
   long edge at quality 80 is about 300 KB and still perfectly legible for a
   serial number or a crack. **That alone is a 6–10× saving** and costs
   nothing but CPU. Do this first.
2. **Keep photos only for items that became loans.** An enquiry that went
   nowhere does not need its pictures six months later. A retention rule —
   "photos from enquiries that did not become a loan are deleted after N
   days" — is also the honest thing to put in the privacy policy, which
   currently promises nothing about photo retention because nothing deletes
   anything.
3. **Then size the disk** for the loans actually kept. With 1 and 2 in place,
   a few GB covers years.

Items 1 and 2 are code. Item 3 is a Render setting and a monthly cost. The
retention period in 2 is the owner's decision and belongs in the playbook.

---

## 6. Re-engaging dormant customers — the part Meta charges for

> *"maybe some customers stop replying… we can renew those chats after a year
> or 6 months"*

Commercially right, and there is nothing in the system that does it today.

But there is a hard constraint, and it is Meta's, not ours:

> **You cannot send a free-form WhatsApp message to someone more than 24
> hours after their last message to you.** Outside that window only an
> approved *template* can be delivered, and each one is billed.

The code already understands the 24-hour window — `noteInbound`, the window
checks in the transport, the "cannot be messaged outside the 24-hour window"
logging. What does not exist is any attempt to re-open a cold thread.

So "text them again in six months" means, concretely:

1. Write a marketing template and submit it to Meta for approval.
2. Pay per message. Marketing templates are the most expensive category, and
   Namibia pricing is per-conversation.
3. Respect opt-out. A customer who says stop must never be messaged again,
   and that has to be stored.

**Recommendation:** worth doing, but only after the shop is trading, and with
a deliberate budget line in the playbook exactly like the AI spend ceiling.
The first version should be narrow and cheap: re-contact only people who got
as far as a *quoted figure* and then went quiet, not everyone who ever said
hi. Those are the warm leads; the rest is spending money to annoy people.

---

## 7. What I propose, in order

| # | Change | Size | Needs a decision? |
|---|---|---|---|
| 1 | Downscale photos on receipt | small | no |
| 2 | Photo retention for non-converting enquiries | small | **yes** — how long |
| 3 | WhatsApp agent uses the same short question set as the website | small | no |
| 4 | Cheap pre-check against remembered prices before paying for a valuation | small | no |
| 5 | Demand/liquidity signal, so fast-selling items are pushed harder | medium | **yes** — what sells fast for you |
| 6 | Photo reading (extraction, then contradiction) | **large** | **yes** — vision budget |
| 7 | Dormant re-engagement via approved template | medium | **yes** — budget and opt-out policy |

1, 3 and 4 I would do without further discussion. 2 needs a number. 5, 6 and
7 are real investments and should be taken one at a time.

---

## 8. Questions only the owner can answer

1. **Photo retention.** How long are photos from an enquiry that never became
   a loan kept? (A common answer is 90 days.)
2. **Hard model cutoff** — do you want one despite section 1, or is the
   N$500 floor enough?
3. **What actually sells fast in Windhoek?** The system can only prioritise
   demand if it is told what demand looks like. Even a rough ranking by
   category would let the agent treat a quick-selling item differently.
4. **Vision budget** — a separate daily ceiling for reading photos, or leave
   photos to staff for now?
5. **Re-engagement** — worth paying Meta per message to revive cold leads,
   and after how long?
