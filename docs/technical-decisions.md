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

## Open, and the owner's

### D4 — The WhatsApp estimate policy conflict

**Not resolved in this audit, per instruction.** Both positions, fairly:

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
question.** It needs the owner's answer, and the answer belongs in the
playbook once given.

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
