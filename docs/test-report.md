# Test report

**Commit:** `c11e6330e6e220dbe00748f1c9d574a8ecd0a433` (`main`, clean tree)
**Date:** 5 December 2026
**Node:** v22.23.4

Every figure here came from running the command. Nothing is quoted from
documentation.

---

## Commands executed

| Command | Outcome |
|---|---|
| `npm ci` | Succeeded. **0 vulnerabilities.** |
| `npm run typecheck` | **Clean.** `tsc --noEmit`, exit 0, no diagnostics. |
| `npm test` | **829 tests · 177 suites · 829 pass · 0 fail · 0 cancelled · 0 skipped · 0 todo** · 8,496 ms |
| `npm run check-ai` | **Live OpenAI call succeeded.** 100 models reachable, `gpt-5` present, 3 estimates in 11.6 s |
| `npm run doctor` | **Did not run** — no `EPPIC_MEDIA_KEY` or Meta credentials in the audit environment. It refused with the exact reason rather than producing a partial result. Correct behaviour. |
| `npm run sim` | Available. Not driven interactively in this audit; the scripted equivalents are in the suite. |

**No failures, and nothing skipped.** A suite with skipped tests hides
decisions; this one has none.

---

## Live valuation, end to end

Against the real OpenAI API, on this commit:

```
iPhone 13 Pro, 256GB, good condition, 89% battery health, with box and charger

  3 market estimates in 11.6s
  basis estimate   N$7,500.00   (lowest, per the playbook)
  assessed value   N$5,625.00
  pawn loan        N$2,812.50
  buy outright     N$3,515.63
  formula          lowest market estimate x 0.75 / 2
```

The model supplied estimates. The four figures were computed in code from the
playbook's formula. Verified separately that the model cannot alter them.

---

## Backup and restore, in isolation

Run against a throwaway database, never production.

- `VACUUM INTO` produces one self-contained file; `PRAGMA integrity_check`
  returns `ok`; the file was reopened, migrated, read back and written to.
- **The failure this protects against was reproduced.** On a live server the
  database was 4,096 bytes with a 679,832-byte write-ahead log. Copying
  `eppic.db` alone — the obvious way to back up a single-file database —
  produced a file that opened without error and answered **`no such table:
  customers`**. Four tests hold that behaviour down.

---

## Migration safety

- `PRAGMA user_version` = **20**, 33 tables, `integrity_check` = `ok`.
- A database built at version 18 with data in it was opened by this build:
  migrated to 20, **users and customers preserved**, new tables created,
  integrity `ok`, and the new knowledge store usable immediately afterwards.
- Migrations only add. None renames or drops, which is what makes a code
  rollback safe against a newer schema.

---

## Coverage of the twenty customer-journey scenarios

The suite already covers these as scripted integration tests with synthetic
identities and isolated databases. Mapped honestly:

| # | Scenario | Covered |
|---|---|---|
| 1 | New customer, iPhone valuation | **yes** — `channel-scenarios`, `valuator` |
| 2 | Multiple specifications in one message | **yes** — `intake` |
| 3 | Information out of sequence | **yes** — `intake` |
| 4 | Photograph upload | **yes** — `media-boundary`, `intake` |
| 5 | Unrelated question mid-assessment | **partial** — handover covers the escalation, not general interruption |
| 6 | Returning customer resumes | **yes** — `directory`, `intake` |
| 7 | Two independent assessments, one customer | **no** — there is no case model; one conversation at a time |
| 8 | Concurrent customers | **yes** — `dedupe-flow`, `store` |
| 9 | Duplicate and out-of-order delivery | **yes** — `dedupe-flow`, unique `provider_message_id` |
| 10 | Bypassing mandatory checks | **yes** — `waivers`, `signing` |
| 11 | Customer issuing owner commands | **yes** — `access`, `staff-link` |
| 12 | Employee exceeding permissions | **yes** — `access`, `knowledge` |
| 13 | Owner correcting a valuation | **yes** — `memory`, `signing` |
| 14 | Handover and resumption | **yes** — `handover` |
| 15 | Full lifecycle, synthetic records | **yes** — `end-to-end`, `book`, `repay` |
| 16 | Restart mid-assessment | **yes** — `store`, `knowledge` |
| 17 | AI provider failure and recovery | **yes** — `valuator`, `budget` |
| 18 | Research failure / insufficient evidence | **partial** — empty-estimate path covered; there is no research to fail |
| 19 | Backup and restore | **yes** — `backup` |
| 20 | Website and WhatsApp continuity | **partial** — both share the quote service; a case does not follow a customer across channels |

**Four gaps:** scenario 7 needs a case model, 18 needs research to exist, 5
and 20 need the conversation layer. All are consequences of the missing
intelligence engine, not separate defects.

---

## What was not tested, and cannot be from here

- **Any live Meta call.** No credentials in this environment.
- **The deployed Render instance** — its logs, disk, environment or uptime.
- **SSL on the custom domain.**
- **Sleep behaviour** on Render's free tier.

These are the four that matter most for production and all four need access I
do not have. They are listed in `docs/production-readiness.md` as owner
actions with the exact commands to run.
