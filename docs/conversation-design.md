# How the conversation should work

Research and proposal for the development team, 10 December 2026.

**Checked against `main` at `6f8e2d4`** — after the valuation-engine and
case-management work, not before it. An earlier draft of this document was
written against an older branch and was wrong about two things; both are
corrected here and noted where they were.

**The development team has the owner's go-ahead to act on this.** Items 1 to
5 in section 6 are agreed and need no further sign-off; the rest need a
decision from him first, and section 7 lists exactly which.

Nothing here changes a rule. Every number that matters is the owner's and
lives in `docs/playbook.md` — including the ones this document asks for.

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

**Pricing is not vetting.** The owner's rule for cars is that vetting must be
*stringent*, because the loan is the biggest. That does not contradict asking
few questions: four answers are enough to **price** a car, and the full
ownership checks in playbook section 6 — and the mechanic, every time — are
what **decide** it. Keep the conversation short; keep the gate strict.

**Recommendation:** the WhatsApp agent should use the same shortened set the
website uses. `src/web/ask-a-customer.ts` (`questionsForCustomers`) already
collapses the playbook checklist into these few questions and is wired into
the website; the agent still works through the long list. A customer should
get the same few questions in either channel.

---

## 3. Photos and voice notes — what to read, what to forward

### First, the cost, because an earlier draft of this was misleading

That draft said vision calls "cost several times a text call" and warned they
could eat the valuation budget. Several times a very small number is still a
very small number, and framing it as a risk was wrong. The real figures, from
the prices configured in `src/ai/budget.ts`:

| | Cost |
|---|---|
| Reading one downscaled photo on the routine model (gpt-5-mini) | **US$0.0008** — eight hundredths of a cent |
| 50 photos a day | US$0.04/day · **US$1.20/month** |
| 200 photos a day | US$0.16/day · **US$4.80/month** |
| 1,000 photos a day | US$0.80/day · US$24/month |
| The same photo on the big model | US$0.004 — still under half a cent |

The US$2.00 daily ceiling buys about **2,500 photo reads**. Reading pictures
is not what will cost this business money.

On the owner's comparison with a US$20/month ChatGPT subscription: that is a
flat-rate consumer plan for one person, rate-limited, and the same price
whether it is used once or a thousand times. The API bills per use instead.
At this shop's volumes, per-use is the cheaper side of that trade — a hundred
enquiries a day with two photos each is under five dollars a month.

**So cost should not drive this decision.** What should drive it is whether
the answer can be trusted.

### What to read, and what not to

The owner's instinct is right, and it sharpens into a rule once you split
photos by what they are *for*:

| Kind | Example | Read it? | Why |
|---|---|---|---|
| **Evidence** | battery-health screen, settings screen, odometer, IMEI, VIN, serial plate | **Yes** | This is OCR. The answer is printed in the image, the model is reliable at it, and it saves the customer typing "89%" and the shop a wrong digit. This is where drop-off happens. |
| **Appearance** | what the item looks like, scratches, the car in the driveway | **No** | Judging condition from a photo is a guess. A confident wrong "good condition" costs real money, and nobody can tell from the message that it was a guess. |

Appearance photos are stored, shown to the owner, and judged by a person at
inspection — which is where they were always going to be judged.

This also matches the owner's point that the customer should simply describe
the item. Year, model, mileage and ownership carry a car's price (section 2);
the photographs are corroboration, not the source.

### Forward them to the owner — **which does not happen today**

> *"should the agent forward the pictures to us? … they can just upload them,
> we'll review them."*

Right, and worth knowing it does not currently work that way. The approval
message lists photographs as a line of text —

```
Photos received: id, item
```

— and the transport has no method for sending an image at all. The owner is
told pictures exist and has nowhere to look at them.

**Recommendation:** the approval message should carry the actual images, so
the decision is made looking at the item rather than at a list of filenames.
This is a small, high-value change and it is the one the owner asked for.

### Voice notes: transcribe, never forward

Transcription is cheap — fractions of a cent a minute — and a transcript is
read in seconds where the voice note takes as long as it took to record.
Forwarding audio to the owner moves work to the most expensive person in the
business.

It also fits the retention rule in section 4 exactly: the transcript is the
information, so keep it; the audio file is the envelope, so discard it when
the enquiry ends. Keep a note that a voice message was received, as with
photographs.

## 4. Storage — **answered by the owner, and it solves the problem**

This was the most pressing item in the first draft: photos would have filled
the disk in under two weeks. The owner's answer on 10 December removes the
problem almost entirely, so the section now records a decision rather than
raising an alarm.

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

### The owner's decision, 10 December 2026

> *"Some pictures are just used in the inquiries, but we can just extract the
> information. The only pictures we need are like the IDs. If somebody
> graduates to that level, where they come to the office and the contract is
> signed, then we save those. But if the contract is never signed, we will
> not need those pictures. We just extract the information, we store the
> information, keep track of conversations."*

As a rule:

| What | Kept? |
|---|---|
| Conversation text, both directions | **Forever** — it is negligible, and it is the business record |
| Facts extracted from a photo (model, storage, mileage, battery health, condition) | **Forever** — this is what the photo was for |
| The photo itself, during a live enquiry | Yes, while the enquiry is live |
| The photo, once the enquiry dies without a contract | **Deleted** |
| Identity documents, once a contract is signed | **Kept** — they are part of the loan record |

### What that does to the numbers

Enquiry photos stop accumulating, so steady-state storage is conversations
plus the identity documents of actual loans. Even at a thousand loans a year
with downscaling, that is a couple of hundred megabytes — the 1 GB disk is
comfortable for years rather than for twelve days.

**Downscaling on receipt is still worth doing** (3 MB → ~300 KB, 6–10×, costs
only CPU): it cuts what is held during the live enquiry, and it cuts the
identity documents that are kept permanently.

### Three things the team must get right

1. **Extract before deleting, and keep proof the photo existed.** If
   extraction is wrong and the image is gone, nothing can be re-checked.
   Store the extracted facts, a hash, the type and the timestamp — so the
   record can always say *a photo was provided on this date and this is what
   was read from it*, even once the image itself is gone.
2. **Define when an enquiry "dies".** The rule needs a trigger. Suggested:
   no reply for N days, or an explicit decline, whichever comes first. **N is
   the owner's number and belongs in the playbook.** Note the fraud angle in
   setting it — photos are what lets staff compare what was sent against what
   is carried through the door, so deleting too early loses that check.
   Something like 30 days keeps it useful without accumulating.
3. **Make the privacy policy match.** It currently promises nothing about
   photo retention, because until now nothing deleted anything. Once this is
   built, `/privacy` and `/data-deletion` should say plainly that enquiry
   photos are discarded and only the extracted details are kept. That is a
   better promise than the one on the page today, and it should not be made
   until the code actually does it.

Worth a line to the owner's legal review (open question D7): records of goods
actually pawned are kept either way, because those are the ones with a signed
contract. What is being discarded is imagery from enquiries that never became
a transaction.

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
| 2 | Extract-then-discard: keep facts and a hash, drop the image when an enquiry dies | medium | **only** how many days |
| 3 | WhatsApp agent uses the website's short question set | small | no |
| 4 | Confirm price memory short-circuits before the evidence valuator | small | no |
| 5 | Privacy policy updated to match (2) — *after* (2) ships, not before | small | no |
| 6 | Approval message carries the photographs, not a list of filenames | small | no |
| 7 | Read evidence photos only; transcribe voice notes | medium | no |
| 8 | Demand/liquidity signal: cars first, then iPhones and laptops (playbook §10) | medium | no — ranking given |
| 9 | Dormant re-engagement via approved template | medium | **yes** — budget, opt-out policy |

1 to 7 are agreed and can start. 8 and 9 are real investments; take them one
at a time.

---

## 7. Questions only the owner can answer

1. ~~**Photo retention**~~ — **answered 10 December 2026**: extract the
   details, keep those and the conversation, discard the image when the
   enquiry dies without a contract; identity documents are kept once a
   contract is signed. See section 4. **5 days of silence** — the owner set
   14 and then 5 the same day; the playbook says 5, the retention code reads
   it from there, and the privacy and deletion pages now state 5.
2. **Hard model cutoff** — do you want one despite section 1, now that the
   floor is N$500 and filters less?
3. ~~**What actually sells fast in Windhoek?**~~ — **answered 10 December
   2026**: *"Definitely iPhones, laptops, they sell fast, but cars are usually
   the best."* Recorded in playbook section 10, which nothing parses. Cars are
   the priority — biggest loans, and a forfeited car still sells fast — and so
   also the biggest risk: *"the vetting process must be stringent."* Two money
   ideas he raised for cars are recorded there as **[decide]**, not in force:
   lending half of *market* value (a third more than today's formula, which is
   half of *assessed*), and a penalty on a forfeited car, which needs the
   legal review in open question D7 before it is written as a rule.
4. ~~**Vision budget**~~ — **not needed.** The arithmetic in section 3 shows
   reading photographs costs well under a dollar a day at any volume this
   shop will see. A separate ceiling would be ceremony. The existing US$2.00
   daily cap already covers about 2,500 photo reads.
5. **Re-engagement** — worth paying Meta per message to revive cold leads,
   and after how long?

---

## 8. Note on the state of the repository

~~At the time of writing, `main` (`6f8e2d4`) and
`claude/pawnshop-system-iterative-nq35b0` (`d51b888`) have **diverged** —
each has work the other does not. The Render service `eppic-pawn` deploys
from the `claude/...` branch, not from `main`, so the valuation-engine work
on `main` is **not live**.~~

**Corrected 10 December 2026: production deploys `main`.** Checked rather
than assumed. `render.yaml` names `branch: main`, and the live site serves
the Value Checker (`/value`, "Value an item"), which exists only on `main`
and not on the `claude/...` branch. The two commits on that branch that are
not on `main` (`28a12b4`, `d51b888`) are the earlier draft of this document
and the N$500 minimum loan, both of which reached `main` as `f880e15`.
Nothing on the branch is missing from production. The warning in
`docs/branches.md` described 5–9 December and is out of date.

---

## 9. Progress, 10 December 2026

| # | Change | Status |
|---|---|---|
| 1 | Downscale photos on receipt | **Deferred by the owner.** WhatsApp already compresses photos, and with (2) enquiry photos no longer pile up. Every stored photo's size is now recorded (`item_photos.bytes`, log `media.photo_stored`), so this can be decided on real numbers. |
| 2 | Extract-then-discard | **Built.** The owner set the number in the playbook, first 14 days and then **5 days**; the code reads whatever the playbook says. `store/retention.ts` runs every six hours and deletes the images of an enquiry when nothing has been said by either side for that many days, the item has no loan or signed contract, and no decision of ours is pending. Each photo's row stays, with kind, time, digest, size, what the AI read from it (`read_as`) and `discarded_at`. Website uploads follow the same rule and are kept if the applicant's phone number has a loan. With no number in the playbook, nothing is deleted. |
| 3 | WhatsApp uses the website's short question set | **Built: option (a), price first.** The owner chose it on 10 December 2026, with the rest collected on WhatsApp after acceptance. See below. |
| 4 | Price memory short-circuits before the evidence engine | **Confirmed, and now tested** (`estimate-reuse.test.ts`). A recent owner correction answers first with no search. The evidence engine searches only when a product lacks enough fresh prices, and then at most once per cooldown. |
| 5 | Privacy policy matches (2) | **Built, after (2).** `/privacy` and `/data-deletion` state the number of days, read from the playbook, and say nothing about automatic deletion if the number is ever removed. The page no longer claims that enquiries are "not deliberately retained", because conversations are kept by the owner's rule. |
| 6 | The approval message carries the photographs | **Built.** After the approval text, the owner receives the item's photos as images (at most 6), each captioned with the reference, the kind and what was read from it (`router.ts` `#sendItemPhotos`; `sendImage` on the Cloud API transport uploads the bytes to Meta, then sends an image message). **Identity documents, proof of ownership and police declarations are never sent:** they stay encrypted on the server and are checked in person. Images go only inside the owner's 24-hour window, because outside it Meta delivers templates alone; there, the text list is what he gets, as before, and the approval never waits on a picture. |
| 7 | Read evidence photos only | **Built.** The prompt tells the AI to take only printed or displayed facts from a photo, never condition or damage, and to say what a picture shows rather than how good it looks. The router enforces it: a picture of the item, or any other appearance photo, sent with no caption, may say which photo it is but cannot change the description or answer a check. Evidence kinds are the playbook's detail photos (battery, settings, odometer, IMEI, VIN, labels and system screens); the TV's `screen-on` counts as appearance. What the AI said a photo shows is still kept with its record. |

### Item 3, as built

The owner chose (a) below, and that the rest is collected on WhatsApp once
the customer accepts (process spec 01, step C; screening in playbook section
7 is unchanged: every check is still asked, just after the figure).

- **Before the figure**: the description, and whatever the playbook marks
  *[before the price]* — per checklist line, detail photo and declaration
  (Lukas, 11 December 2026: "belongs in the playbook, marked per line").
  Move the marker and the order changes; no pattern in `questions.ts` decides
  it. Every question goes through the website's plain-question layer
  (`questionsForCustomers`), so both channels ask the same thing in the same
  words. The approval message says what is still to come.
- **The figure** (process spec 01, step F; 11 December 2026) shows both ways
  — pawn it, with the terms, and sell it — and ends *"Would you like to pawn
  it, sell it, or think about it?"*, with those three as reply buttons. A
  plain *yes* is asked which; *think about it* keeps the figure open.
- **Pawn or sell**: the item photo, the lock and fraud checks and the
  documents, one at a time. The owner hears the choice, then *"the remaining
  details are in"*, with anything to look at first.
- **Step G** — the next stage, not the next day (11 December 2026): the ID
  (clear photos; a vehicle also needs a certified copy) and documents, the
  draft agreement checked for Lukas, then his two options — the office, or
  collection within Windhoek with the playbook fee quoted and confirmed
  first, then their address. Then the next two open days, today first, and
  a time inside that day's hours, then the confirmation: the bring list, the
  address with a map link (or theirs, for a collection), the hours and the
  reference. Never "tomorrow" in our wording. The reminders follow
  (`src/visits/`); *RECEIVED <ref>* stops them.
- **Before the figure**, the item photo and every detail photo come first;
  no ID is asked for an estimate.
- **NO**: thanked, nothing more asked, thread closed. *"Too low"* is a
  counter-offer and goes to the owner, as before — but while a visit is being
  arranged, *"can you do 10?"* is about the time unless it names money.
- An open offer or a booked visit is never treated as a stale conversation.

### Why item 3 was not built at first

The website did not shorten the checklist; it **moved** it. `/apply` asks
the two or three details that set a price. Then the application page
(`web/applications.ts`) asks the same screening confirmations and documents
WhatsApp asks. Those confirmations are the playbook's section 5 fraud checks.

On WhatsApp an iPhone gets 18 questions:

- 1 description;
- 4 item photos, plus the box;
- **9 confirmations** (iCloud signed out, Find My off, Activation Lock, MDM, finance and so on);
- 3 documents.

"Use the website's set" would either drop those nine checks, which changes
screening (the owner's rule), or simply reorder them.

The owner should choose between:

- **(a) Price first, then checks**, as on the website: the description and
  pricing photos first, the owner's approval message sent at that point,
  and the confirmations and documents collected after his reply. This
  changes when he is asked, which the WhatsApp component brief fixes as
  "once intake is complete".
- **(b) Same checks, fewer messages**: ask the nine confirmations as one
  message ("reply with any that are *not* true"). The AI already reads
  several answers from one reply. No rule changes; the conversation gets
  about eight turns shorter.

(b) needs no rule change and could start at once on the owner's word.
