# Branches, and how work reaches production

**Set 5 December 2026, when `main` became the production branch.**

---

## Why this exists

`main` had not been touched since 24 October and was sixty-three commits
behind. Anything deploying from it was serving a six-week-old build — no
spend ceilings, no knowledge store, no legal pages, no re-pricing after
inspection, and a landing page that still told customers to sign before
handing the item over. Meta's publishing error could not have been fixed
by redeploying, however many times, and nothing would have said why.

That is the failure this structure prevents.

---

## The branches

| Branch | What it is |
|---|---|
| `main` | **Production.** Every commit on it has passed the full suite. |
| `claude/<topic>` | Claude's working branches. |
| `codex/<topic>` | Codex's working branches. |
| `backup/main-<date>` | A snapshot of `main` taken before a significant merge. Never deleted, never built on. |

Nobody commits directly to `main`.

### Which branch Render actually deploys — read this before assuming

> **Update, 10 December 2026: production deploys `main`.** `render.yaml`
> names `branch: main`, and the live site serves the Value Checker, which
> exists only on `main`. The paragraph below describes 5–9 December and is
> kept for the history. Still: check, do not assume.
>
> ~~**Render service `eppic-pawn` (`srv-dc9nd73rjlhs73fjuvbg`) deploys from
> `claude/pawnshop-system-iterative-nq35b0`, not from `main`.**~~

This file said "`main` is what the hosting deploys" for three days while it
was not true, and that cost three days. On 5 December the service was pointed
at the working branch because `main` had no Dockerfile at the time; Codex
recorded it in `docs/claude-message-2026-12-05.md` and nobody read it. A merge
to `main` on 6 December therefore changed nothing a customer could see, and
the obvious conclusion — "the deploy is broken" — was wrong. The deploy was
fine. It was deploying something else.

`main` has a Dockerfile now, so the original reason is gone. Until the service
is pointed back at `main` in Render, **a release means fast-forwarding both**,
and anything that is only on `main` is not live.

Check, do not assume. The deployed build identifies itself:
`/diagnostics/<key>` names it, and the landing page's `--accent-gold` token
changes with the design.

---

## How a change reaches production

1. Work on a branch named for the agent and the topic —
   `claude/spend-ceilings`, `codex/inspection-worksheet`.
2. `npm test` and `npm run typecheck` both clean, locally, before
   anything is pushed.
3. Push the branch and open a pull request against `main`.
4. The pull request says three things: what changed, **what was run**,
   and **what was not checked**. The third is the one that matters.
5. Merge after the suite passes on the merged result — not merely on the
   branch. A branch that is green and a merge that is green are
   different claims.

---

## Before any merge into main

In this order, and the first one is not optional:

```bash
# 1. Snapshot the current main. This is the rollback.
git branch backup/main-$(date +%Y-%m-%d) origin/main
git push -u origin backup/main-$(date +%Y-%m-%d)

# 2. Check nothing on main is missing from the branch.
#    Any line starting "D" here is work that would be lost.
git diff --name-status origin/main origin/<branch> | grep '^D' || echo "nothing lost"

# 3. Preview the merge without writing anything.
git merge-tree --write-tree origin/main origin/<branch> >/dev/null \
  && echo "merges cleanly" || echo "CONFLICTS"

# 4. Merge locally and validate there, before pushing.
git checkout main && git reset --hard origin/main
git merge --no-ff origin/<branch>
cd whatsapp-agent && npm ci && npm run typecheck && npm test

# 5. Only then.
git push origin main
```

Step 4 is the point of the whole list: the suite runs on the merged
tree, on a local `main`, where a failure costs nothing. Pushing first
and testing after means production is briefly whatever the merge
happened to produce.

---

## Rolling back

The backup branch is the rollback, and it is a one-line operation:

```bash
git push --force-with-lease origin origin/backup/main-2026-12-05:main
```

Then redeploy on the host. `--force-with-lease` rather than `--force`,
so the push is refused if somebody else has moved `main` since — which
is exactly when a blind force-push does the most damage.

**Two things a rollback does not undo.** Worth knowing before you need
one:

- **Database migrations are forward-only.** Reverting the code does not
  revert the schema. Migrations here only add tables and columns, so an
  older build runs against a newer database without complaint — it
  simply ignores what it does not know about. That is deliberate, and it
  is why a migration must never rename or drop anything.
- **Data created in the meantime stays.** Rolling back the code does not
  remove loans, customers or ledger entries written while the newer
  build was live, and must not. Take a backup first
  (`npm run backup`) regardless.

---

## Current state

| | |
|---|---|
| `main` | `3829f50` — 811 tests passing, typecheck clean |
| Previous `main` | `backup/main-2026-12-05` → `980044d` |
| Live working branch | `claude/pawnshop-system-iterative-nq35b0`, level with `main` |

Sixteen remote branches exist and none were deleted. The `codex/*`
branches are history worth keeping: each one is a review that happened,
and `docs/working-with-agents.md` refers to them.

---

## The rule worth keeping

**`main` is what a customer is using.** Not a staging area, not a place
to park work in progress. If something on `main` is wrong, a real person
in Windhoek is being told the wrong thing about their loan — which has
happened, from exactly the kind of drift this document exists to stop.
