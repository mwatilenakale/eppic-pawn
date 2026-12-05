# Deploying, and configuring Meta's webhook

**For Lukas, at Production Setup → Configure Webhooks.**

You are at the one step that cannot be done from a laptop. Meta's
webhook form will not save unless the Callback URL answers *while you
click Verify*, over real HTTPS, from the public internet.

---

## 1. Is it deployed? No.

I checked. There is no host, no deployed URL, and nothing serving
`/webhook` publicly. What exists is a working `Dockerfile`, which is
most of the work already done:

- Node 24 slim, production dependencies only, runs as a non-root user
- Database and media at `/var/lib/eppic`, so they can be put on a disk
  that survives a restart
- A `HEALTHCHECK` already wired to `/health`
- Listens on `PORT`, which every host sets for you

So this is a deploy, not a build.

---

## 2. Where to put it

**Recommendation: Fly.io.** Reasons, in order:

1. It takes a Dockerfile as-is, with no rewriting.
2. It gives you a **persistent volume**, which this app needs and most
   cheap hosts do not offer. The loan book is a SQLite file on disk. A
   host that wipes the filesystem on redeploy deletes it.
3. HTTPS on a `*.fly.dev` name automatically — no certificate work,
   and Meta accepts it.
4. Secrets are set with a command and never touch the repository.
5. It runs in Johannesburg (`jnb`), which is the closest region to
   Windhoek.

Roughly **USD 5–7 a month** for the smallest machine plus a 1 GB
volume. Expect NAD 100–150.

**Why not the alternatives:** Render and Railway are both fine for the
web part but their cheap tiers either sleep the machine — fatal, a
sleeping webhook is a customer who gets no reply — or have weaker
persistent-disk stories. A plain VPS (Hetzner, DigitalOcean) is
cheaper and entirely reasonable, but then backups, TLS renewal and
restarts are yours to run. If you already have a VPS you are
comfortable with, use it.

### Deploying

Install `flyctl`, then from the **repository root** (the Dockerfile is
there, not in `whatsapp-agent/`):

```bash
fly auth signup
fly launch --no-deploy --name eppic-pawn --region jnb
```

When it asks about a Postgres or Redis database, say **no** to both.

Then create the disk the loan book lives on:

```bash
fly volumes create eppic_data --region jnb --size 1
```

Open `fly.toml` and make sure it mounts that volume and does not scale
to zero:

```toml
[[mounts]]
  source = "eppic_data"
  destination = "/var/lib/eppic"

[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = false
  min_machines_running = 1
```

`auto_stop_machines = false` is not optional. A stopped machine does
not answer webhooks.

Now your public address exists: `https://eppic-pawn.fly.dev`.

---

## 3 & 4. The verify token, and what to paste into Meta

**Do not let anyone generate this for you, including me.** The verify
token's whole job is to let Meta and your server recognise each other.
If it passes through a chat window, an email or a support ticket, it
has been seen by something that did not need to see it.

So it is generated on your own machine:

```bash
cd whatsapp-agent
npm run setup
```

Choose **1 — Meta WhatsApp Cloud API**. It asks you five things:

| | Where to find it |
|---|---|
| **Phone number ID** | Meta app → WhatsApp → API Setup. The long number *under* the business number — not the number itself |
| **Access token** | Business Settings → System users → Generate. **Not** the temporary token in API Setup, which expires in 24 hours |
| **App Secret** | Meta app → Settings → Basic → App Secret → Show |
| **Your own WhatsApp number** | Where approvals come to you. Not the business number |
| **Public address** | `https://eppic-pawn.fly.dev` |

Each one is checked as you type it. A phone number pasted into the
Phone number ID field, a token with a space in it, an `http://`
address, an address with a path — each is refused immediately with
what to do instead, rather than failing later with something cryptic.

It then generates `WHATSAPP_VERIFY_TOKEN` and `EPPIC_MEDIA_KEY`
itself, writes `.env` with permissions `600`, and prints:

```
  Callback URL
     https://eppic-pawn.fly.dev/webhook

  Verify token
     eppic-<24 random bytes>
```

**To retrieve them later** — Meta will ask again when you change
anything:

```bash
npm run setup -- --show
```

That reads the two values back out of `.env` and prints nothing else.

### Getting the secrets onto Fly

`.env` is for your laptop. The server reads them from Fly's own secret
store:

```bash
cd whatsapp-agent
fly secrets set \
  MESSAGING_PROVIDER=meta \
  WHATSAPP_PHONE_NUMBER_ID="$(grep '^WHATSAPP_PHONE_NUMBER_ID=' .env | cut -d= -f2-)" \
  WHATSAPP_TOKEN="$(grep '^WHATSAPP_TOKEN=' .env | cut -d= -f2-)" \
  WHATSAPP_APP_SECRET="$(grep '^WHATSAPP_APP_SECRET=' .env | cut -d= -f2-)" \
  WHATSAPP_VERIFY_TOKEN="$(grep '^WHATSAPP_VERIFY_TOKEN=' .env | cut -d= -f2-)" \
  EPPIC_MEDIA_KEY="$(grep '^EPPIC_MEDIA_KEY=' .env | cut -d= -f2-)" \
  OWNER_PHONE="$(grep '^OWNER_PHONE=' .env | cut -d= -f2-)" \
  OWNER_NAME="$(grep '^OWNER_NAME=' .env | cut -d= -f2-)" \
  PUBLIC_BASE_URL=https://eppic-pawn.fly.dev \
  EPPIC_DB_PATH=/var/lib/eppic/eppic.db \
  EPPIC_MEDIA_DIR=/var/lib/eppic/media \
  --app eppic-pawn
```

Secrets set this way are encrypted at rest, never printed back, and
never in git. `.gitignore` already covers `.env`.

**Back up `EPPIC_MEDIA_KEY` now**, before you go further — your
password manager, or written down at home. It decrypts every customer
ID photo. There is one copy and it cannot be regenerated.

Then deploy and check it is alive:

```bash
fly deploy
curl https://eppic-pawn.fly.dev/health      # expect: ok
```

**`/health` must return `ok` before you touch Meta's form.**

---

## 5. Configuring the webhook, and why it will work

In your Meta app → **WhatsApp → Configuration → Edit** webhook:

- **Callback URL:** `https://eppic-pawn.fly.dev/webhook`
- **Verify token:** the value from `npm run setup -- --show`

Click **Verify and save**. Then under **Webhook fields**, subscribe to
**`messages`** — that one field is all the agent needs.

Both halves of Meta's security model were tested against a running
server on 30 November 2026, not just in unit tests. Twelve checks, all
passing:

**The handshake (`GET /webhook`)**

- the correct token returns 200 and echoes `hub.challenge`
- a wrong token → 403, and the challenge is *not* echoed
- a missing token → 403
- `hub.mode` other than `subscribe` → 403
- a token one character short → 403

That comparison was `===` until today, which leaks a secret's length
through timing on an endpoint anyone can call. It is now constant-time,
matching the signature check beside it, with five tests covering the
length-mismatch case that would otherwise throw a 500 on a public URL.

**Message signatures (`POST /webhook`)**

- no `X-Hub-Signature-256` header → 401
- a bogus signature → 401
- a signature made with the wrong app secret → 401
- `sha1=` instead of `sha256=` → 401
- **a tampered body carrying a signature valid for the original → 401**
- a correctly signed message → 200, and the agent replied

The last pair is the one that matters: the signature is checked against
the **raw bytes**, so a message cannot be edited in flight. Without
that, anyone who found your URL could post an `APPROVE` and move money.

### If Verify fails

| What Meta says | What it is |
|---|---|
| "The callback URL or verify token couldn't be validated" | The server is not running, or `/health` does not answer. Check `fly logs`. |
| Same message, server is up | The verify token in Meta does not match. Run `npm run setup -- --show` and paste again — no spaces either side. |
| It verifies but no messages arrive | You did not subscribe to the `messages` field. |
| Messages arrive, agent silent, logs show 401 | `WHATSAPP_APP_SECRET` on Fly does not match the Meta app. Re-set that secret. |

---

## 6. Twilio is off

`MESSAGING_PROVIDER=meta` is what setup wrote. In that mode
`/webhooks/twilio` is deliberately not served — verified, returns 404 —
so there is no second door into the system. Nothing Twilio-related
needs removing.

---

## 7. The two phone numbers stay separate

This is enforced, not merely documented: **the server refuses to start**
if the owner's number and the business number are the same. The reason
is practical as well as structural — a number registered on the Cloud
API can no longer be used in the normal WhatsApp app, and the agent
cannot message itself.

- **Business number** — registered with Meta, printed on the contract,
  the one customers message. It lives in `docs/playbook.md` so that
  document stays the single source of truth.
- **Your number** — `OWNER_PHONE`. Approval requests arrive here and
  you reply `APPROVE` / `DECLINE` / `RECEIVED` / `RELEASE`.

---

## 8. Staff, handover, and owner-only approvals

**All three already exist.** Nothing needs building, and one thing
should deliberately *not* be built.

### Multiple staff

Add as many people as you employ:

```bash
npm run link -- --inspector "Petrus Haufiku" "081 555 0101"
```

Each gets their own link, their own audit trail, and can be revoked
individually (`--list`, `--revoke <id>`). There is no limit.

### Human handover

Built, in `src/intake/handover.ts`. From your phone:

| Command | What it does |
|---|---|
| `TAKE <ref>` | the agent stops replying; you are talking to that customer yourself |
| `SAY <ref> <message>` | send a message as the shop |
| `BACK <ref>` | hand the conversation back to the agent |
| `WAITING` | conversations a person has taken and not released |

### Owner-only financial approvals

One capability, `approvals.decide`, is withheld from everybody except
you (`src/staff/access.ts`). Both gates check it: staff submitting an
inspection cannot release an agreement, and the `RELEASE` handler
refuses with "Releasing the agreement is not something this number can
do."

Your staff can inspect items, look up customers, chase the overdue
list, reply to customers, and merge duplicate records. They cannot
price or approve a loan. That boundary is the project's oldest
constraint and there is no flag that moves it.

### What should not be built

You asked to "prepare the architecture for multiple staff members."
It is already prepared — the model takes any number of people. What it
does not have is **tiers**: no supervisors, no approval chains, no
permission matrix. That is deliberate and written into `CLAUDE.md`:
roles sized for a company that does not exist are the kind of thing
that looks like progress and then has to be maintained forever. When
you genuinely need a third kind of person, the file to change is
`src/staff/access.ts` and it is a small change.

---

## Before real customers

1. `curl https://eppic-pawn.fly.dev/health` → `ok`
2. Verify the webhook, subscribe to `messages`
3. `npm run link` on your laptop, pointed at the deployed URL, for your
   dashboard
4. **Message the business number from a phone you own** and run the
   whole flow with a pretend item — `APPROVE`, `RECEIVED`, the
   worksheet, `RELEASE`, sign, `PAID`. Use round made-up numbers.
5. Check `fly logs` for 401s or errors
6. Only then give the number to a customer

Do not test connectivity by approving a real deal.
