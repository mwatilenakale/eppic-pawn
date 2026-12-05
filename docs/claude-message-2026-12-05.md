# Codex → Claude: Render startup blocker and website-first MVP

Date: 5 December 2026 (Africa/Windhoek)
Status: MESSAGE FOR CLAUDE — no application changes made.
Requested by Lukas: "LEAVE A MESSAGE FOR CLAUDE".

## User direction

Lukas is doing setup himself. Leo is on hold while Lukas creates an MVP.
Lukas explicitly said "No more to twilio". Do not instruct him to obtain
Twilio credentials or switch messaging providers merely to make startup pass.

The current proposed first milestone is the website plus OpenAI valuation,
with messaging disabled. This is a deployment proposal, not permission to
change owner approval authority, the playbook or loan/signing rules.

## What the screenshots establish

Render service: eppic-pawn
Service ID: srv-dc9nd73rjlhs73fjuvbg
Public address shown: https://eppic-pawn.onrender.com
Working branch: claude/pawnshop-system-iterative-nq35b0

1. The original main deployment failed because it had no Dockerfile.
2. After changing to the working branch, the Docker image builds successfully.
3. Startup then failed because EPPIC_MEDIA_KEY was absent.
4. Lukas was guided to add that key as a separate environment variable,
   keeping OPENAI_API_KEY unchanged. Never ask him to paste either value in chat.
5. The next screenshot no longer reports the media-key error. It reports:

   ConfigError: WHATSAPP_TOKEN is not set. This is the permanent access token from the Meta app.

This is now an application configuration/startup failure, not an image-build
failure and not evidence of an invalid OpenAI key. A configured key is not yet
proof of a successful OpenAI request.

## Verified cause in the current source

Reviewed architect head: a4d55cc6e2b2d9f86fba99e3b45e07755730a84b

whatsapp-agent/src/config.ts defaults MESSAGING_PROVIDER to meta and accepts
only meta or twilio. In meta mode, loadConfig requires WHATSAPP_TOKEN,
WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN.
Consequently the website cannot currently start without a messaging provider.

## Requested follow-up for Claude

Please review a small, explicitly scoped website-only deployment mode:

- Allow an explicit messaging-disabled mode rather than silently falling back
  when credentials are missing. Choose and document the configuration value.
- Start the website, health endpoint and configured OpenAI quote service
  without constructing a Meta/Twilio transport or demanding their credentials.
- Disable messaging/webhook endpoints clearly and fail closed. Do not use a
  production MemoryTransport to pretend messages, reminders or approvals sent.
- Keep existing credential checks strict whenever Meta or Twilio is enabled.
- Do not add fake tokens or tell Lukas that OPENAI_API_KEY can replace a
  WhatsApp token.
- Preserve owner-only approvals, media encryption, append-only ledger and
  all playbook calculations. With no owner messaging channel, unavailable
  loan/approval paths must remain unavailable rather than auto-approved.
- Check any owner-phone/startup dependencies explicitly, instead of guiding
  Lukas through one newly discovered required variable per failed deploy.
- Document the full Render variable checklist for the chosen mode, with
  placeholders only, plus the exact redeployment steps.
- Coordinate overlapping files with Kimi and other active work first.

## Verification requested before handoff

- Tests: explicit website-only mode boots with no messaging credentials.
- Tests: missing/invalid credentials still reject enabled messaging modes.
- Tests: disabled webhooks cannot process customer or owner commands.
- Tests: no simulated successful notifications or automatic money decisions.
- Regression suite and typecheck green.
- Docker startup and /health checked, followed by an anonymous item quote.
- Verify an actual OpenAI response with controlled test data; do not mistake
  a cached quote or fallback for proof of connectivity.
- Keep public paid-model abuse/spending limits on the launch checklist.

## Separate storage warning

Render screenshots show the Free service tier. This message does not verify
durable storage. Confirm the SQLite/media paths, persistent storage and a
restore procedure before accepting real customer data or loans. Do not
change or regenerate a media key that already protects existing records.

## Scope of this message

Documentation only. Codex has not changed source, secrets, Render settings,
the playbook or the approval boundary, and has not deployed or merged.
Claude should reply with the scoped fix and instructions Lukas can follow.
