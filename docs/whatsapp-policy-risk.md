# Meta's policy, and what to do about it

**5 December 2026. Read Meta's own policy pages, not a summary of them.**

---

## There is no workaround, and you should not want one

Not because it would be hard. Because the thing you would be working
around is the thing that decides whether your shop can reach its
customers tomorrow, and the penalty lands at the worst possible moment.

Picture the failure: you have fifteen items in the safe, twelve active
loans, and customers who expect to hear from you about due dates. Meta
disables the number. You now cannot message any of them, you have no
other channel, and the reason you cannot is something you did on
purpose. Every workaround — a second account, a different business
name, routing through a reseller, describing the business as something
it is not — ends in that same room, just later.

So this document is about the two things that actually help: finding out
whether you are prohibited at all, and making sure the answer stops
mattering so much.

---

## You may not be prohibited. That is the real situation.

Meta's **WhatsApp Business Messaging Policy**, section 4, bans:

> "Payday loans, paycheck advances, peer-to-peer lending, debt
> collection, and bail bonds"

**Pawnbroking is not on that list.** Nor is secured lending, nor
collateral-based lending, nor "loans" in general.

What makes it uncomfortable rather than clear:

- the list is *"as determined in our sole discretion"*;
- the bans apply *"irrespective of the global or local licenses,
  registrations, or other approvals your business may hold"* — so a
  NAMFISA position does not settle it;
- there is a catch-all for business models Meta judges *"exploitative...
  or exert undue pressure on targeted groups"*;
- the exceptions process (section 6) covers online gambling only.
  There is no application form for lending, so there is no official
  route to ask for permission — only to ask for clarification.

**So the problem is uncertainty, not a prohibition.** Which means the
first move is not a workaround. It is a question.

---

## 1. Ask Meta, in writing, before you depend on it

Free, and the only thing that actually removes the risk.

Meta Business Support, through your Business Manager. Describe the
business accurately and ask a narrow question. Something like:

> We are a licensed pawnbroker in Windhoek, Namibia. We lend against
> physical collateral — phones, laptops, televisions, consoles, vehicles
> — which the customer brings to our premises. Loans are signed in person
> after we have physically inspected the item. We use the WhatsApp
> Business Platform for customer enquiries, item screening, appointment
> arrangements and repayment reminders. We do not offer payday loans,
> paycheck advances, peer-to-peer lending, or debt collection services,
> and we do not deal in firearms.
>
> Please confirm whether this use of the WhatsApp Business Platform is
> permitted under the Business Messaging Policy.

**Keep the reply.** A written answer naming your business is worth more
than any reading of the policy, mine included.

Describe the shop as it is. Do not soften "pawnbroker" into something
else — if a reviewer later finds the business is not what was described,
that is a worse position than never having asked.

---

## 2. Two distinctions that are true, and worth stating

Not framing. Facts about how this system works, which happen to matter
to the policy.

**The loan does not happen on WhatsApp.** The agent asks questions,
collects photographs, and tells a customer what the shop thinks. It
cannot complete a loan — enforced in code, at two gates. The agreement
is signed only after the item is physically in the shop and has been
inspected, and the figure can change at that point. What travels over
WhatsApp is intake, screening and customer service.

**Nothing here is debt collection.** Meta bans debt collection
services. The system sends a reminder three days before a loan is due
and a final notice on the last day of grace, to the shop's own
customers, about their own loan. After grace runs out it sends nothing
at all — your decision, in the playbook since October. There is no
chasing, no third-party collection, no pressure mechanism.

Both of these are already how the code behaves. Neither needs changing
to be true, which is the only reason worth saying them.

---

## 3. Keep firearms out of it, permanently

Section 4 restricts firearms separately. Pawnbrokers very often take
them, and it is one of the few places where this business could stray
into a named category.

Your five categories are cars, phones, laptops, TVs and consoles. If a
sixth is ever added, firearms should not be it while the shop depends on
WhatsApp — and that is a decision worth making on purpose rather than
discovering later.

---

## 4. The insurance, which already exists

This is the part that makes the whole question less frightening, and it
was verified in the code rather than assumed.

**The system is not built on WhatsApp. It is built behind a seam.**

Everything — intake, screening, the fraud checks, valuation, the two
approval gates, the contract, signing, the ledger, repayment, extension,
collections notices, the knowledge store — talks to one small interface:

```ts
interface WhatsAppTransport {
  sendText(message): Promise<string>;
  sendTemplate?(message): Promise<string>;
  downloadMedia(mediaId): Promise<DownloadedMedia>;
}
```

Three methods. And inbound messages arrive as a shape with nothing
Meta-specific in it: a phone number, a message id, a type, text, a media
id, a name.

**Three implementations of that interface already exist** — Meta's Cloud
API, Twilio, and an in-memory one the tests use. That is not a
coincidence of good design; it is why the whole flow can be driven with
`npm run sim` and no Meta account at all.

So if WhatsApp were lost tomorrow:

- SMS through a Namibian aggregator, Telegram, or a chat widget on
  eppicpawnshop.com is **a fourth implementation of three methods**.
- The 811 tests, the business rules, the valuation engine, the loan
  book, the contracts and the accumulated knowledge are all untouched.
- It is days of work, not a rebuild.

A workaround buys you a channel you could lose anyway. The seam means
you do not need that channel to be permanent.

---

## 5. The channel nobody can switch off

You own eppicpawnshop.com. Meta cannot disable it, and the same server
already serves the public valuation site, the signing pages and the
staff dashboard.

Worth doing regardless of how the policy question lands: make the
website a real channel rather than a leaflet. A customer who can get an
estimate, send photographs and be called back from your own domain is a
customer WhatsApp cannot take away from you.

---

## What I would actually do

1. **Finish the Meta setup and test end to end.** Nothing here says
   stop. You need to know the agent works.
2. **Send the support question today**, while you test. It costs an
   email and the answer takes as long as it takes.
3. **Do not build the shop's operating routine around WhatsApp being
   permanent** until that answer arrives. Specifically: do not let it
   become the only way a customer can reach you, and do not let a
   customer's only record of their due date be a WhatsApp message.
4. **Keep the website channel moving.** It is the one that cannot be
   taken.

The honest summary: you are probably fine, nobody can promise it, and
the system is already built so that being wrong costs you days rather
than the business.
