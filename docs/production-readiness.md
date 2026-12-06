# Production readiness

**Commit:** `c11e633` · **5 December 2026**

One question: can this serve a real customer with real money? **Not yet** —
and the blockers are not the intelligence layer.

---

## Blockers. Nothing real until these are true.

### B1 — Prove the database survives a redeploy

**Risk: total loss of the loan book, silently.**

`EPPIC_DB_PATH` defaults to a relative path inside the app directory. The
Dockerfile moves it to `/var/lib/eppic/eppic.db`, which is only persistent if
a Render disk is mounted there. There is no `render.yaml`, so I cannot see
whether one is.

If it is not mounted, every deploy wipes everything and the app starts
cleanly on an empty database. Nothing looks wrong.

**Do this:**

1. Render → service → **Disks**. A disk must be mounted at `/var/lib/eppic`.
2. Confirm `EPPIC_DB_PATH=/var/lib/eppic/eppic.db` in the environment.
3. **Then prove it.** Send one message to create a customer record, redeploy,
   send `BOOK`, and confirm the record is still there.

Step 3 is the only one that counts.

### B2 — Render availability — RESOLVED by the owner, 6 December 2026

The owner has upgraded Render from the free tier to paid hosting. **Free-tier
sleeping is no longer a blocker** and is removed as one.

Still worth one check, because the consequence is the same: confirm the
service shows **no** automatic suspension or scale-to-zero on the current
plan, and that at least one instance is always running. A paid plan with
scale-to-zero enabled drops messages exactly as the free tier did.

Not verifiable from here — no access to the Render account.

### B3 — Financial dates are UTC, not Windhoek

See `docs/system-audit.md` §2.2. Demonstrated: a loan signed at 01:00
Windhoek time records the previous day, and a 30-day due date one day early.
Eight call sites, including the contract's own dates.

**Either** fix it (a scoped change, because it touches dates on signed
agreements and therefore the legal artefact), **or** accept it explicitly and
do not sign between midnight and 02:00. Do not leave it undecided.

### B4 — Make the repository private

No credential has ever been committed — verified across every commit on every
branch, and **no rotation is needed**. But `docs/playbook.md` is
world-readable and contains your borrowing, your cash position and your
profit splits.

One setting. If you want it public, move playbook section 1 out first — the
code does not read that section and starts correctly without it.

---

## Verify before launch (not blockers, but check them)

| | How |
|---|---|
| SSL on both domains | `curl -sI https://www.eppicpawnshop.com/health` and the apex. You reported certificate errors |
| Meta configuration | `npm run doctor` **on the server**. Checks the token, the phone number ID and whether any app is subscribed to the WABA — the step that is invisible from the dashboard |
| Webhook delivery | Send `BOOK`, then look for `event=webhook.received` in the Render logs. No such line means Meta is not reaching the server at all |
| A backup you have restored | `npm run backup`, download it, and open it. A backup nobody has restored is a rumour |
| The legal pages | Three `200`s on `/privacy`, `/terms`, `/data-deletion` |

**Preserve the working Render webhook URL** until a replacement has answered
a real message. Do not switch to the custom domain in Meta until
`https://www.eppicpawnshop.com/health` returns 200.

---

## What is already production-grade

Not faint praise — these are the parts that are hard to retrofit and are done:

- **Money as integer cents** throughout. No float arithmetic anywhere.
- **Append-only ledger**, enforced by SQLite triggers. Corrections are
  reversing entries.
- **Owner-only financial authority**, enforced in handlers and in the
  database, not in prompts.
- **ID photographs and signatures encrypted** at rest (AES-256-GCM), key held
  outside the database.
- **Webhook signatures** constant-time on both the handshake and the body; a
  tampered body is rejected.
- **Duplicate messages** dropped on a unique provider id.
- **AI spend capped** from the playbook; a spent budget degrades to asking
  the owner, never to a blocked loan.
- **829 tests, 0 failures, 0 skipped.** Typecheck clean.
- **Backups** that capture the write-ahead log, integrity-checked.

---

## Known gaps accepted for MVP

Recorded so they are decisions rather than surprises:

- **No graceful shutdown.** Render sends SIGTERM on every deploy; an in-flight
  outbound message can be lost. Low frequency, real.
- **No market research.** Estimates are model knowledge, not retrieved
  evidence. Fine for a familiar phone, **not for a large loan on an
  unfamiliar item.**
- **No outcome capture.** Resale price, refurbishment cost and time-to-sell
  are not recorded anywhere, so nothing can learn from results yet.
- **No case model.** One conversation per customer at a time.
- **No Owner Intelligence Studio.**

---

## Regulatory, separated from technical

**Technical findings** (mine): the contract is generated from the playbook's
own rates and terms; identification is collected and encrypted; the agreement
cannot be signed before the item is received and inspected; collections stop
entirely after grace.

**Legal questions** (not mine, and needing professional confirmation):

1. Whether the interest and fee structure complies with Namibian pawnbroking
   law. `docs/architecture.md` §0 records this as unresolved and it still is.
2. Whether the agreement is enforceable as drafted. It has never been
   reviewed by a lawyer.
3. Whether the retention periods asserted in the privacy policy match
   Namibian tax and company law. I wrote "a matter of years" because that is
   defensible; the exact period should be confirmed.
4. Whether loan dates fixed at issue rather than at signing creates a
   problem. Flagged since October as needing a lawyer.
5. **Meta's policy.** Pawnbroking is not on their prohibited list; payday
   loans, peer-to-peer lending and debt collection are, at Meta's sole
   discretion and regardless of any licence. See
   `docs/whatsapp-policy-risk.md`. Ask them in writing before depending on
   the channel.

**Do not enable real lending to real customers until 1 and 2 are answered by
someone qualified.** That is a business risk, not a software one, and no
amount of testing substitutes for it.
