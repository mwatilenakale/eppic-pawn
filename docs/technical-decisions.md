# Technical decisions

Decisions taken, with the reasoning, so they can be revisited on evidence
rather than re-argued from memory. Plus the open questions that are the
owner's.

---

## Taken

### Business rules live in a Markdown document, parsed at runtime

`docs/playbook.md` is the source of truth; the loader **throws** rather than
defaulting. The owner edits his own rates, terms, thresholds, checklists and
limits without a developer. A rule duplicated in code goes stale silently;
one that stops the server is noticed immediately.

### AI suggests, deterministic code decides, the owner approves

Enforced in handlers and in the database, never in prompts. This is the
architecture's oldest constraint and the hardest thing here to retrofit. It is
done and verified from the attacker's side.

### Money as integer cents; AI spend as integer micro-dollars

No float arithmetic on money anywhere. A cap compared in floating point
drifts, and a spending ceiling is the worst place for that.

### Append-only ledger, enforced by SQLite triggers

Corrections are reversing entries. A trigger holds where a code path might
not, which is the same reason knowledge approval is also enforced in the
schema.

### Full-text retrieval for knowledge, not embeddings

The shop's knowledge stays findable when an external service is unreachable.
Semantic retrieval can sit alongside later; it should not be a prerequisite
for the thing working. **No vector database and no retraining is proposed.**

### Permanent knowledge and expiring prices are separate tables

`price_adjustments` expires after 14 days, on the owner's instruction, because
a price goes stale. `knowledge` does not expire, because *"a swollen battery
is a decline, not a discount"* does not. One table cannot do both jobs without
breaking one of them.

### One runtime dependency

This runs on the cheapest hosting that stays up, and every dependency is
something that can break on a Saturday with nobody to fix it. The Twilio SDK
was added once and removed — fifty packages to do what thirty lines of `fetch`
already did.

### A three-method transport seam

Everything talks to `WhatsAppTransport`, not to Meta. Three implementations
exist already, which is why the whole flow runs with no Meta account. A
fourth channel is days of work, and it is the insurance against losing
WhatsApp.

### Diagnostic logs carry no secrets, numbers or message text

Secrets are described by length — a wrong secret and an empty one look
identical in a 401, and the length separates them while revealing nothing.
Phone numbers keep a country code and two digits: enough to follow one
conversation, not enough to dial.

---

### Africa/Windhoek is the business timezone (approved 5 December 2026)

Business dates — loan start, due date, grace, extensions, repayments, which
day a notice is due, what a report means by "today" — are Windhoek calendar
days, through `src/business-date.ts`.

**Technical timestamps stay UTC**: the audit log, message times,
`created_at`, AI spend rows. Those record *when* something happened rather
than *which business day it belongs to*, they are compared across machines,
and an instant in UTC is unambiguous. Mixing the two makes a log impossible
to reconcile.

Wiring it up exposed a second bug that had been there all along: the
dashboard counted "today" by comparing `created_at`, a UTC timestamp, against
`${date}T00:00:00` — a string with no zone. While the date happened to be a
UTC date the two accidentally lined up. Once it became a Windhoek day, rows
written between 22:00 UTC and midnight belonged to today's business day with
yesterday's UTC date, and were excluded — so the dashboard read zero for work
that had just happened. Found because a test failed at 23:xx UTC. It now
compares against `startOfBusinessDay(date)`.

Existing signed agreements are untouched; contract bodies are immutable by
trigger and are not re-rendered.

### The motion design is owner-approved and is an implementation standard (6 December 2026)

`docs/design/eppic-approved-motion.html` — four scenes, their illustrations,
palette, keyframes and timings — is approved by the owner as the standard the
website is built to, not as inspiration. It is kept in the repository
permanently and with its own history (branch `design/approved-motion`, commit
`8eb7ef1`), and is never edited to match the site. The written standard is
`docs/design/visual-design-standard.md`.

Three things followed from treating it as authoritative rather than
suggestive:

- **The gold changed.** The theme had `#f5a623`; the reference has `#f5aa24`.
  Three units of red and one of green apart, invisible side by side. Where
  they disagreed the approved file won, and the test that pinned the old
  value was updated — a test can record a decision, but it cannot outrank
  the person who makes them.
- **The emoji went.** 🚗 📱 💻 📺 🎮 were the category row, which meant the
  shop's own pictures were drawn by whoever made the visitor's phone, in
  their colours. They are five line drawings now, in the reference's hand,
  and a test fails the build if an emoji reappears on a public page.
- **Two pages had to exist to carry two of the four scenes.** `/shop` and
  `/collection` were designed but unbuilt. Both are now real, minimal and
  honest: the shop shows only what `sellableItems()` returns and says
  plainly when that is nothing, and the collection page reads its fee and
  size ceiling from the playbook at runtime.

The look is approved; it changes no rule. Every figure is still an estimate,
the owner still approves each one, and nothing is listed for sale that has
not passed all four lawful-basis questions and been photographed.

## Open, and the owner's

### D0 — Whether NAMFISA has brought pawnbrokers under the Microlending Act

**The most consequential open question in the project**, and it is not
technical. NAMFISA published a circular on 23 January 2026 titled
*"Application Of The Microlending Act, 2018, to Registered Dealers And
Pawnbrokers Under The Second Hand Goods Act 1998"*. Its text could not be
retrieved — the download link on NAMFISA's page renders as `#`.

If the Act applies, NAMFISA's published finance-charge caps are prime × 2 per
annum for term lenders, or 30% of principal once-off for payday lenders. The
shop charges 29% per 30 days. The playbook's section 1 records NAMFISA
confirming *before* that circular that pawnbrokers were out of scope.

See `docs/compliance-register.md` C1. **No rate has been changed and none
will be on my reading of a regulator's webpage.**

### D4 — The WhatsApp estimate policy conflict

**Resolved by the owner, 10 December 2026 — the figure goes to him first.**

> *"The agent can send us the figure, then I can either approve it or not, or
> edit it, and then it can be sent to the person."*

That keeps the documented rule: no figure reaches a WhatsApp customer before
the owner has seen it. It needed no code — the three replies already exist:
`APPROVE <ref>` sends the suggested figure, `APPROVE <ref> <amount>` sends his
own, and `DECLINE <ref> <reason>` turns it down. Recorded in playbook
section 3. The analysis below is kept for the reasoning.

Both positions, as they stood:

**The current documented rule** (root `CLAUDE.md`): the WhatsApp agent quotes
nothing until the owner has replied. The website may show an estimate because
it is labelled as one, carries the verification banner and binds nobody. The
reasoning was that a figure arriving in a WhatsApp message from the shop reads
as an offer however it is labelled, because that is how a shop talking to a
customer normally works.

**The master brief's preliminary-valuation architecture** would have the
engine produce a preliminary figure in conversation, before the owner's reply.

**What actually happens today:** the agent *does* send a figure after
`APPROVE`, labelled subject to the in-person check, and the figure can change
at the second gate with the customer told first. So the gap is narrower than
it looks — it is about whether a figure may appear *before* the owner has
seen the item at all.

**What each choice would change.** Keeping the current rule means the engine
can discuss, screen and ask but must not name a number unprompted — which
limits how useful a conversational assessment feels. Adopting the brief's
position means a customer may see a number nobody has reviewed, which is a
different relationship with the shop's word.

**This is a judgement about how the shop wants to be trusted, not a technical
question.** He answered it: every WhatsApp figure is seen by him before the
customer sees it.

### Others

| | Question |
|---|---|
| D1 | Timezone: Windhoek dates throughout, or UTC accepted in writing |
| D2 | Repository private |
| D3 | Public valuator ceilings: per visitor and per day |
| D5 | A search API and its monthly budget |
| D6 | An owner PIN on top of the Studio link |
| D7 | Legal review of rates and the agreement |
| D8 | Written confirmation from Meta on pawnbroking |

---

## Reversed on evidence

Kept because the reasoning is more useful than the conclusion.

- **`main` as a stale branch.** It drifted six weeks behind while deployment
  ran from a feature branch, which meant a redeploy could never have fixed
  Meta's publishing error and nothing would have said why. `main` is now
  production, with a backup branch and a documented merge procedure.
- **A two-directional CHECK on knowledge approval.** It made superseding an
  approved record impossible. Now one-directional: an approved row must name
  an approver, and a superseded row keeps it as history.
- **Cost displayed to two decimal places.** Every ledger row printed
  `US$0.00`, which reads as free when the truth is cheap. Different claims;
  only one is true.
- **A naive file copy as a backup.** On a live WAL database this produced a
  file that opened without error and answered `no such table: customers`.
