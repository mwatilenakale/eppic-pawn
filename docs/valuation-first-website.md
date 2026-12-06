# Valuation-first website — Codex implementation plan

Status: IMPLEMENTED FOR REVIEW — owner approved the proposed flow and policy changes in chat.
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

## Approved policy decisions

Lukas approved certified ID copies for both Pawn and Sell applications, only
after a visitor chooses to apply. The existing high-value receipt/settlement
requirement remains unchanged; a declaration cannot silently satisfy it.
Applications can be submitted with gaps clearly outstanding for staff review.
No gap is automatically waived. The broader provisional ownership-evidence
list remains provisional; receipt and settlement requirements still govern.

The playbook and architecture now agree that signing follows recorded receipt,
physical inspection and owner release. iPhone guidance includes activation,
informed consent, confirmed backup and no credential uploads. Home assistance
has a separately quoted fee and remains subject to confirmation. Store address,
hours, detailed coverage and home custody/handover arrangements remain unknown
and are not invented or promised. These are business policies, not legal advice.

## Verification

Run the baseline and final node:test suites and typecheck. Add regressions for
anonymous estimates, exactly three displayed values, no assessed value in public
HTML, no technical precheck gate, loading/duplicate-submit behaviour, website
contact continuation, private uploads/progress, cross-application isolation and
no automatic approval or ledger activity. Use fixtures only: no real customers,
paid model calls, external messages, production secrets or production data.

## Implemented journey and routes

| Route | Purpose |
|---|---|
| GET / | Valuation-first landing page and secondary store/home actions |
| GET /visit | Store/home assistance information; no invented address, hours or coverage |
| GET/POST /apply | Basic specifications only, loading feedback and exactly three preliminary figures |
| POST /continue | Pawn/Sell choice, name, phone and email, then verification email |
| GET/POST /application/access/:token | Single-use, expiring email link; explicit CSRF-protected confirmation |
| GET/POST /application/login | Request another link using reference + email; no record disclosure from typed details |
| GET/POST /application/:id | Private application, answers, outstanding evidence, submission and progress |
| POST /application/:id/upload | Authenticated, CSRF-protected encrypted uploads |
| POST /application/:id/logout | Invalidate browser session without deleting evidence |
| GET /staff/:token/applications | Existing staff credentials required; submitted and draft website applications |
| GET/POST /staff/:token/applications/:id | Review evidence and update operational review stage; cannot approve money |

No customer lookup or automatic merge is performed from typed contact details.
Email ownership is verified for access, while phone, ID and item ownership remain
unverified until staff perform their checks. Uploads are marked received, not
verified. Both item and identity evidence use the existing encrypted MediaStore.
Only authorised staff can download attachments, as downloads rather than inline
content. Existing signing URLs and financial control code are unchanged.

Browser sessions last seven days. Email links expire after thirty minutes,
are stored hashed and are consumed once. GET does not consume a link, so an
email scanner cannot log someone in. Confirmation also requires a browser nonce
to prevent forced login. Recovery sends only to the stored matching address and
returns the same neutral message for unknown references. Email attempts have
technical abuse limits (100/hour globally, 5/hour per recipient), separately
from the unchanged playbook AI budget. Uploads are bounded to 5 MB each,
20 files/50 MB per application; those are technical storage limits, not lending rules.

## Setup required before enabling applications publicly

Estimates continue working without email configuration. Applications and uploads
fail closed until a mail sender is configured; there is no production bypass.

1. Set up an email-sending service and verify a sender on a domain the business
   controls. The prepared adapter uses the Resend send-email API, with no new
   runtime dependency: https://resend.com/docs/api-reference/emails/send-email.
2. In Render's secret environment settings, set RESEND_API_KEY and
   APPLICATION_EMAIL_FROM to that service key and its verified sender. Do not
   send keys through chat or commit them. The example environment file contains
   empty placeholders only.
3. PUBLIC_BASE_URL must be the canonical public HTTPS origin customers should
   use. Verify production email delivery and access from another browser before
   accepting real identity documents.
4. Back up the database and encrypted media before applying the appended
   migration. Confirm both database and media directories use persistent cloud
   storage; this branch does not change Render hosting or migrate to PostgreSQL.
5. Test storage, access isolation, receipt/inspection/release gates and a full
   real-device signing journey in staging before merging/deploying.

## Integration boundary for Claude

This branch completes customer website intake through staff review. Staff review
status is operational only: pending, reviewing or visit requested. It does not
claim that the item was received, physically inspected, approved or paid out.
The private page explicitly keeps these later stages pending.

The existing pawn-shop approval/inspection/contract workflow remains authoritative.
There is intentionally no automatic conversion of an unverified web phone/email
into an existing customer or loan, and no new outright-purchase accounting path.
Staff must continue the reviewed enquiry through that existing workflow. A future
automatic case bridge must verify identity, preserve evidence and distinguish
Pawn from Sell; it must not turn a Sell enquiry into a pawn loan. Do not describe
this branch as an automated end-to-end loan or purchase system.

The one appended migration adds private application, encrypted-file metadata and
email-attempt tables, plus a market-estimate snapshot column on prechecks. It
does not edit existing migrations, ledger entries, triggers, rates, thresholds,
terms or price-memory behaviour. Review against current Claude/Kimi work before
integration; do not overwrite their branches or deploy automatically.

## Acceptance evidence

The automated scenario uses: iPhone 15, 128GB, original box, no receipt,
95% battery health, no visible damage. Exactly three preliminary amounts appear
without ID uploads or technical questions. Both Pawn and Sell continue through
email verification to private website submission without WhatsApp. The high-value
receipt requirement stays outstanding; submission does not create approval,
contract, loan or ledger entries. Fixtures do not contact real email, AI or
WhatsApp services. Additional regressions cover expired/replayed access links,
cross-application access, CSRF, encrypted uploads, recovery, logout and staff
attempts to forge an approval stage.
