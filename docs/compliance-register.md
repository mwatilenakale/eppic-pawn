# Regulatory compliance register

**Opened 6 December 2026.** Maintained document — add to it, do not replace it.

**None of this is legal advice.** I am not qualified to give it, and the most
important item below turns on a document I could not read. Every entry is
labelled by how well established it is.

---

## 🔴 C1 — NAMFISA may have brought pawnbrokers under the Microlending Act

**Status: UNRESOLVED, and potentially the most serious open question in the
entire project.**

### What was found

NAMFISA's microlending page lists a circular:

> **"Application Of The Microlending Act, 2018, to Registered Dealers And
> Pawnbrokers Under The Second Hand Goods Act 1998"**
> Published **23 January 2026**. 372.01 KB.

Source: `https://www.namfisa.com.na/regulated-entities-microlenders/`

**The circular's text could not be retrieved.** Its download link on that
page renders as `#`, and `namfisa.com.na/circulars/` returns 404. So what it
*says* is unknown. Only the title is established — and the title is about
applying the Microlending Act to pawnbrokers.

### Why this matters so much

`docs/playbook.md` section 1 records:

> *"Confirmed with NAMFISA directly: pawnbrokers don't need a microlending
> licence to operate, because it's a secured exchange (goods for money) —
> that's specifically what separates a pawnbroker from a microlender in their
> rules."*

That confirmation predates 23 January 2026. **A circular issued specifically
about applying the Microlending Act to pawnbrokers is what a regulator
publishes when it is changing or clarifying exactly that boundary.**

### The figures that make it urgent

From NAMFISA's own "Maximum Finance Charges" guidance, which it states are
set by the Registrar under the **Usury Act**:

| Lender type | Maximum finance charge |
|---|---|
| Payday lenders | **30% of principal, once-off** |
| Term lenders | **Prime rate × 2, per annum** |
| Unregistered moneylenders | ~1.6 × prime, per annum (wording inconsistent on the page) |

Default interest is capped at **5% of the defaulted amount for at most three
months** (General Notice 263, Government Gazette 6736, 15 October 2018).

**The shop currently charges 29% per 30 days** (playbook section 4).

If the Microlending Act's caps apply, 29% per 30 days is roughly an order of
magnitude above "prime × 2 per annum", and above the 30% once-off payday cap
once a loan runs beyond its first month or is extended. **If pawnbroking is
in scope, the current rate structure is not lawful.** If it is out of scope —
which is what the shop was previously told — the caps do not bite at all.

**Those two outcomes are very far apart and the difference is one PDF.**

### What must happen, and it is the owner's to do

1. **Obtain the circular.** `licensing@namfisa.com.na` or
   `cc@namfisa.com.na` (Conduct and Compliance), or +264 61 290 5000. Ask
   for the 23 January 2026 circular by its title.
2. **Take it to a Namibian lawyer** with the playbook's rate table.
3. **Until then, treat the rate structure as unconfirmed.**

**I have changed no rate, term or financial policy**, and will not. That is
both instructed and correct — a rate changed on my reading of a regulator's
webpage would be worse than one left alone pending advice.

### Other NAMFISA requirements found, pending the applicability question

These bite **only if** the Act applies. Recorded now so the answer is
actionable either way.

| | Requirement | Source | System state |
|---|---|---|---|
| C1.1 | **Affordability assessment** before lending — section 23 prohibits lending without one, and prohibits lending to an existing borrower unless the assessment shows capacity for the additional loan | NAMFISA FAQ, Microlending Act s23 | **Not implemented.** The system performs no affordability assessment |
| C1.2 | Repayment not to exceed 50% of discretionary income or one-third of gross salary, whichever is less (Standard ML.S.4) | NAMFISA FAQ | **Not implemented** |
| C1.3 | Credit bureau check, sections 24(4) and 24(10)(a) | NAMFISA FAQ | **Not implemented** |
| C1.4 | Maximum loan N$100,000; term up to 60 months | NAMFISA FAQ | Shop's loans are far below this; no conflict |
| C1.5 | Default interest ≤5% of the defaulted amount, maximum three months | Gen. Notice 263 of 2018 | **Needs checking** against the playbook's grace and forfeit behaviour |
| C1.6 | Annual registration renewal, N$500, 60 working days before expiry | NAMFISA FAQ | Owner action if registration is required |

**C1.1 is the one with system consequences.** If the Act applies, an
affordability assessment becomes a mandatory workflow step before any loan —
which is a real feature, not a setting, and it would belong between approval
and release.

---

## 🟠 C2 — Second Hand Goods Act 1998 duties

**Status: NOT ESTABLISHED.** The Act itself could not be retrieved, and the
NAMFISA circular's title implies the shop is a "registered dealer" under it.

Typically such regimes impose: registration as a dealer, a register of
pledged goods, a holding period before resale, reporting to police, and
identification of the person pledging. **The shop already does several of
these as a matter of practice** — identification is collected and encrypted,
proof of ownership or a police declaration is required, items are recorded
against a customer, and nothing is sold before grace expires.

**Owner action:** obtain the Act, and confirm whether the shop is registered
as a dealer under it.

---

## 🟡 C3 — Collateral disposal

**Status: UNRESOLVED.** No disposal procedure was found in NAMFISA's
material, and whether a statutory notice period or surplus-handling rule
applies is unknown.

**Current behaviour:** playbook section 8 — nothing is sold before grace
expires, nothing is sold automatically, and `SELL` is the owner's command.
Whether the customer is entitled to any surplus over the debt is **not
addressed anywhere in the system or the playbook**, and in many jurisdictions
they are. Worth asking the lawyer explicitly.

---

## 🟡 C4 — Recordkeeping and retention

**Status: PARTIALLY ESTABLISHED.** NAMFISA's MLR-1 return asks whether
"complete and accurate accounting records" are maintained; no retention
period was found.

**System state: strong.** Append-only ledger enforced by database triggers,
corrections as reversing entries, immutable contract bodies, full audit log
with an actor against every money event. This is likely to exceed whatever is
required.

**One gap:** the privacy policy tells customers their records are kept for
"a matter of years" under Namibian tax and company law. That phrasing is
defensible but the actual period should be confirmed so the policy can state
it.

---

## 🟡 C5 — Customer identification

**Status: NOT ESTABLISHED** as a statutory requirement. No identification
rule was found in the NAMFISA material read.

**System state:** ID and a photograph of it are required before a loan,
stored encrypted (AES-256-GCM), with the key held outside the database.
Proof of ownership, or a police declaration in its absence, is mandatory.

---

## 🟡 C6 — Data protection

**Status: NO NAMIBIAN STATUTE CONFIRMED.** Namibia had no comprehensive data
protection act in force as far as this audit established; a bill has been
under discussion for years. **This should be confirmed rather than relied
upon** — the position may have changed.

**System state:** encryption at rest for identity documents and signatures,
no third-party tracking on any page, no customer data in logs, nothing
identifying a customer sent to the AI provider, and a published privacy
policy and deletion route. The system is built to a standard that would
likely satisfy a GDPR-style regime, which is the safe place to be while the
local position is unclear.

---

## 🟠 C7 — Meta WhatsApp Business policy

**Status: UNRESOLVED, documented in full at `docs/whatsapp-policy-risk.md`.**

Pawnbroking is **not** named in Meta's prohibited list. "Payday loans,
paycheck advances, peer-to-peer lending, debt collection, and bail bonds"
**are**, at Meta's *"sole discretion"* and *"irrespective of the global or
local licenses, registrations, or other approvals your business may hold"*.
There is no permission route for lending — only clarification.

**Owner action:** the written question to Meta Business Support, drafted in
that document. Not yet sent as far as this audit knows.

**Note the interaction with C1:** if NAMFISA classifies the shop as a
microlender, that classification makes the Meta question *harder*, not
easier, because "microlender" sits much closer to Meta's named categories
than "pawnbroker" does. The two questions should be asked in that order.

---

## 🟢 C8 — The loan start date question

**Status: OPEN since October, needs a lawyer.** A loan's dates are fixed when
the contract is issued, not when it is signed, so a customer approved Monday
and signing Thursday has their month run from Monday.

Partially mitigated: signing is now refused until the item is received, and
the figure can be revised at the second gate. The remaining question is
whether the dates should be re-struck at signing, which means re-rendering
the contract body — and `contracts.body_sha256` exists precisely to prove
what was signed.

---

## How to keep this register useful

- **One row per requirement**, with its source and its system state.
- **Never promote an item from "not established" to "required" without a
  document or professional advice.** A guess recorded as a requirement is
  worse than an open question.
- **When a rule is confirmed, it goes in `docs/playbook.md`** — the
  playbook is where rules live and the only thing the code reads. This
  register records *why* and *on whose authority*.
- The system is already built for versioned, configurable rules: the playbook
  is parsed at runtime and the loader refuses to start rather than guess, so a
  confirmed rate or term becomes a document edit rather than a code change.

---

## Summary for the owner

| | Item | Needs |
|---|---|---|
| **1** | **The NAMFISA circular of 23 January 2026** | Obtain the PDF, then a lawyer. **Do this first.** It may determine whether the shop's rates are lawful |
| 2 | Legal review of the rate table and the agreement | A Namibian lawyer |
| 3 | The Second Hand Goods Act and dealer registration | Obtain the Act; confirm registration |
| 4 | Written confirmation from Meta | The drafted email |
| 5 | Surplus on a sold item — is the customer entitled? | Ask the lawyer |
| 6 | Record retention period | Accountant or lawyer |

**Item 1 is the one that could change the business, not just the software.**
Everything else in this project can wait behind it.
