# Valuation-first website — Codex implementation plan

Status: CLAIMED — Codex, 6 December 2026, directly requested by Lukas in chat.
Branch: codex/valuation-first-website. Base: 902bbbced85ac317323946b8602cac7ba2f920b1.

## Scope

Apply Lukas's latest website prompt: anonymous valuation first, meaningful loading
feedback, market value as the headline and only market/loan/purchase amounts,
then optional website application with contact details, private documents and
progress. WhatsApp remains optional for customers, never optional for existing
owner-only financial approval controls. Add request-only home assistance copy;
do not promise unconfirmed areas, prices, times or acceptance.

Keep the existing framework, Render hosting, playbook arithmetic, approval gates,
ledger triggers and encryption. Do not merge the unrelated financial changes on
review/production-hardening or overwrite Kimi's work. Do not deploy automatically.

## Implementation boundaries

UI: src/web/pages.ts, src/web/theme.ts, src/web/precheck.ts, new focused web
application modules, and src/server.ts routing/input validation. If private
application records need persistence, append a forward migration to
src/store/schema.ts without editing existing migrations or ledger triggers.
Reuse existing encrypted MediaStore. Add behaviour tests and a handoff here.

## Policy questions

Existing playbook asks for a copy of ID, not a certified copy. Certification,
store address/hours and home visit coverage/fees are awaiting Lukas's answer.
Until then preserve existing document requirements and present visits/collection
only as requests, subject to confirmation. No pre-estimate reset instructions.
Activation/ownership checks stay at application and physical inspection, with
no claim that a Hello screen proves ownership. No customer secrets requested.

## Verification

Run the baseline and final node:test suites and typecheck. Add regressions for
anonymous estimates, exactly three displayed values, no assessed value in public
HTML, no technical precheck gate, loading/duplicate-submit behaviour, website
contact continuation, private uploads/progress, cross-application isolation and
no automatic approval or ledger activity. Use fixtures only: no real customers,
paid model calls, external messages, production secrets or production data.
