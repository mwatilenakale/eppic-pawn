# Owner decisions — 11 December 2026

To: the agency (chief of staff approves before anything is pushed to `main`).
From: Lukas, written up from his instructions of 11 December 2026.

These answer the open decisions in
`docs/processes/research/2026-12-process-review/04_EXECUTION_PLAN.md` and add
five new instructions. Plan first, as usual: write the change to the process
specs (`docs/processes/`), get sign-off, then build. **Every rule below goes in
`docs/playbook.md` in the format its loader reads — not typed into code.**

Checked against `main` at `c9b1cf3`.

---

## Answers to the open decisions

| # | Decision | Lukas's answer |
|---|---|---|
| D1 | Public holidays in the playbook header | **Done.** The dates already listed were checked online on 11 December and are right (see the note under the table in the playbook header). Build T4 on them. |
| D2 | Visit slots | **Keep them** — "they're very good, I like to keep them." Use the plan's default (30 minutes, 2 customers per slot) unless he says otherwise. |
| D6 | Root `CLAUDE.md` wording on the website estimate | **Reworded** on this branch, and widened by new instruction 1 below. |
| D7 | Car no-shows: "phone this customer" prompt instead of an automatic reminder | **Yes.** |
| D4 | Reminder template for visits more than a day away | **Use the suggested wording:** *"Hi {{1}}, a reminder of your visit to Eppic Pawn Shop on {{2}} at {{3}}. Reply YES, or a better time."* Submit it to Meta. It is a paid message: send it only if the WhatsApp account has a payment method, and otherwise keep reminders inside the 24-hour window. |
| D8 | Final figure lower than the estimate | **Back to Lukas, unchanged.** See "The inspection sets the final amount" under instruction 5. |

D3 and D5 were settled by the agency from his rules today.

---

## New instructions

### 1. A new figure goes to Lukas first, and the website waits for him

Today `/value` shows a range only for cleared categories, and otherwise shows
asking prices and "our team values each one personally". Change the
"otherwise" path to this:

1. The customer gives their **phone number** before the check runs (it is
   needed for step 4).
2. If the item is in a cleared category and passes the confidence gate, show
   the estimate straight away, as today.
3. **Any other figure — a new one — goes to Lukas on WhatsApp** with the same
   approval message as the WhatsApp intake: approve, adjust, or decline. The
   customer's page shows that it is waiting for our team.
4. When he approves or adjusts, the figure appears **on that same page**. If he
   hasn't answered within the wait — **5 minutes** ("3 minutes, let's say 5"),
   stored in the playbook — the page says our team will send the figure on
   WhatsApp. When he does answer, the customer gets it there.

Points to settle in the plan, and bring back to him:

- **No new spending (Lukas, 11 December: no money for this now).** Do not
  send the late figure as a paid template to a customer who has never
  messaged the shop. When the wait runs out, the page shows a **"Get my
  figure on WhatsApp"** button: a `wa.me` link to the shop's number with the
  check's reference typed in. The customer sends it, which opens WhatsApp's
  24-hour service window, and the figure is sent inside that window.
  Messages sent there are free under Meta's current pricing; confirm this
  against Meta's pricing page before relying on it. The page also stays
  open at its link, so a customer who comes back sees the figure there.
  Until the shop has its own number, the test number reaches only 5
  verified phones.
- **Out of hours.** At 22:00 a 5-minute wait is pointless. Recommend: outside
  opening hours, skip the wait and say "our team will send it on WhatsApp
  when we open".
- **Volume.** Every new item becomes a WhatsApp to Lukas. Use the existing
  per-visitor limits. Report how many a day to expect from current traffic.
- The record of the approved figure is stored as data (who, when, amount),
  not only as a chat message.

### 2. The value result is on the same page as the form

No separate results page. The customer fills in the form, and the result
(estimate, waiting message, or asking prices) appears above or below it on
the same page, with the answers still visible and editable. Today the form
POSTs and redirects to `/value/<id>`. A shareable or bookmarkable link may
stay, but the customer must never feel taken somewhere else.

### 3. Box and charger

- **Laptops must come with their charger.** This is a requirement, not a
  condition adjustment. Without the charger, the customer is told it must be
  brought, before anything else is asked.
- **Phones:** the customer must **say** whether the charger is coming — an
  explicit Yes / No answer, not a checkbox left unticked. Same for the box.
- Keep the 11 December rule that nothing is pre-answered for the customer.
- **A missing charger costs what a new one costs** (Lukas: "somebody has to
  go and buy a charger again"). Today it is a flat 3% off, hard-coded as
  `CONDITION.missingAccessoryPct` in `whatsapp-agent/src/valuator/standards.ts`.
  That breaks the playbook rule, and on a N$6,000 phone 3% is N$180, less than
  a charger costs. Replace it with a **replacement charger price per
  category**, kept in the playbook. Propose the amounts from local retail
  prices, with sources, for Lukas to confirm. The figure shown says "no
  charger: less N$X for a replacement".
- Put the laptop rule in playbook section 5 (requirements for laptops), so
  WhatsApp, the website and the inspection worksheet all read it from there.

### 4. The application cannot go forward until the critical uploads are in

Today the application page says *"Submit saved answers and uploads for review,
even if something is outstanding"* (`whatsapp-agent/src/web/applications.ts`).
**Reverse that.** The customer cannot submit, and is not offered a visit slot
or a collection, until every critical upload is in:

- **ID:** for cars, a **certified copy**; for every other item, **photos of
  the ID**.
- **Declaration:** the ownership declaration (or, where the playbook allows
  it, the police declaration).
- Item pictures, where the category's checklist asks for them.

Show a checklist of what is still missing, with the submit button disabled
until it is complete. Points for the plan:

- A certified copy is paper. The upload is a scan to check ahead of time. The
  original certified copy is still brought to the visit or collection.
- The photo policy does not change. ID photos are deleted if no contract is
  signed (playbook "What we keep from an enquiry", 5 days).
- WhatsApp intake must follow the same rule: no visit offered until the same
  items are received.
- The list of critical uploads per category belongs in the playbook.

### 5. The order of the steps

Every customer, website or WhatsApp, goes through the online steps first, in
this order:

1. Pre-screen (the item questions)
2. Their details, including phone number
3. The estimate — approved by Lukas if it is a new figure (instruction 1)
4. They accept the estimate
5. They upload everything critical (instruction 4)
6. They book a visit slot (D2), or ask for collection where it is offered
7. Visit or collection: inspection, final figure, contract

Nobody comes to the office, and nobody is collected from, before steps 1–5
are done. Check the five-step bar (T3), the menu (T11) and the WhatsApp flow
against this order, and correct any that differ.

**Walk-ins (Lukas, 11 December):** a customer who arrives without doing the
online steps is told to complete their details **on the website** first, for
example on their own phone at the counter. Staff do not fill it in for them.
Give staff a short printed card or QR code with the website link for this.

**The inspection sets the final amount** (Lukas: "people often leave out
certain things"). The estimate is never the offer. After the inspection the
final figure goes to Lukas as now, and a final figure lower than the
estimate always comes back to him (D8, unchanged). Every customer-facing
estimate says the final amount depends on the inspection.

---

## What does not change

- No figure is final and no application progresses without Lukas's reply.
  Instruction 1 makes this stricter.
- Customers are told "our team", never a name.
- Address, hours and holidays are read from the playbook header.
