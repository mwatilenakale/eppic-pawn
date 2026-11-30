# WhatsApp, in one page

**For Lukas. The short version. `docs/twilio-setup.md` is the long one —
you do not need it unless something goes wrong.**

---

## First, what you are actually building

Three things have to be in a line:

```
   customer's WhatsApp
          ↓
       Twilio          ← a company that owns WhatsApp numbers and
          ↓              forwards messages to a web address
    your server        ← the Eppic agent. It replies.
```

Twilio is a middleman. It does one job: when somebody messages your
number, it POSTs that message to an address you give it, and sends back
whatever your agent replies.

So the only hard part is **your server has to be at an address Twilio
can reach.** That is it. That is the whole problem.

**Which means there are two different jobs**, and mixing them up is why
this has felt complicated:

| | What it is | How long |
|---|---|---|
| **Today** | Your laptop, reachable through a temporary address. For testing. Works only while your laptop is on and the terminal is open. | 1 hour |
| **Real** | A rented server that stays on. This is what customers use. | Needs a hosting decision |

**Do Today first.** Everything you learn there carries over, and you
cannot sensibly choose hosting until you have seen it work once.

---

# TODAY — get it talking (1 hour)

## Step 1 — Get the Twilio sandbox going

You have already done most of this.

1. Log into **twilio.com**.
2. Go to **Messaging → Try it out → Send a WhatsApp message**.
3. It shows you a number (usually **+1 415 523 8886**) and a two-word
   join code like `join apple-tree`.
4. From **your own** WhatsApp, send that join code to that number. You
   get a confirmation back.
5. Do the same from a **second phone** — your test customer. Any phone
   you control.

> **The join lasts 3 days.** When messages mysteriously stop next week,
> this is why. Send the join code again.

## Step 2 — Open two terminal windows

You need both open at the same time, and both stay open.

**Window 1 — the address.** This gives your laptop a public address:

```bash
cloudflared tunnel --url http://localhost:8080
```

It prints something like:

```
https://wandering-tree-1234.trycloudflare.com
```

**Copy that line. Leave this window open.** If you close it the address
dies.

> No cloudflared? `brew install cloudflared` on a Mac, or download it
> from Cloudflare. `ngrok http 8080` does the same job.

**Window 2 — everything else.** Go to the project:

```bash
cd whatsapp-agent
npm ci
```

## Step 3 — Run the setup

```bash
npm run setup
```

It asks you five things and writes the settings file for you:

1. **Twilio Account SID** — Twilio Console home page, top left. Starts
   `AC`.
2. **Twilio Auth Token** — same page, just under it. Click to reveal.
3. **The Twilio WhatsApp number** — `+14155238886` for the sandbox.
4. **Your own WhatsApp number** — where approvals come to you.
5. **The public address** — the `https://` line from Window 1.

If you mistype any of them it tells you immediately and asks again,
rather than failing later with something confusing.

It generates the encryption key itself and prints, at the end, the
**exact line to paste into Twilio**. Copy that line.

> Keep a copy of `EPPIC_MEDIA_KEY` from the `.env` file somewhere safe —
> your password manager, or written down at home. It unlocks customers'
> ID photos. It is the only copy and it cannot be remade.

## Step 4 — Paste that line into Twilio

Back in the Twilio sandbox settings page, find the box labelled
**"When a message comes in"**. Paste the line setup printed:

```
https://wandering-tree-1234.trycloudflare.com/webhooks/twilio
```

Set the method to **POST**. Save.

> **Exactly as printed.** No extra slash on the end. Twilio signs every
> message using this address and the agent checks that signature — if
> they differ by one character every message is rejected and the agent
> looks dead. That check is what stops a stranger who finds your
> address from approving loans.

## Step 5 — Start it

In Window 2:

```bash
npm run link      # prints your dashboard link — copy it
npm start
```

**Do not skip `npm run link`.** It is how you open the dashboard, and
without it the inspection step later has nowhere to happen.

## Step 6 — Test it properly

From your **test customer** phone, message the sandbox number:

> Hello, I want to pawn my TV

The agent replies. Answer its questions, send photos. When it finishes,
**your** phone gets the approval request.

Now reply, from your own phone, in this order:

```
APPROVE A1B2 3000
```
The customer is told a figure, and told it is subject to the check at
the shop. **No agreement exists yet.** Nothing can be signed.

```
RECEIVED A1B2
```
Means the item is now physically in the shop. Send it when you decide
it has "arrived".

**Now open your dashboard link → Inspections.** Take the job, fill in
the worksheet — each line tells you how to check it — and submit.

```
RELEASE A1B2
```
Now the agreement is created and the signing link goes to the customer.
Try this *before* the inspection and it refuses. That is deliberate.

```
RELEASE A1B2 2500 screen is cracked
```
The same thing, re-priced, for when the item is worse than described.
The customer is told the new figure and why, and that they can walk
away, before the agreement arrives.

Then open the signing link on the test phone, sign, and check the loan
appears on your dashboard with the right interest. Finally:

```
PAID A1B2 1000
```

**If all of that worked, the system works.** The rest is hosting.

---

## If something does not work

| What you see | What it is |
|---|---|
| Nothing arrives at all | The address in Twilio does not exactly match what setup printed. Usually a trailing slash. |
| It worked yesterday, not today | The 3-day join expired, or you restarted the tunnel and the address changed. Re-run `npm run setup` with the new address. |
| "No approved Twilio Content SID" | Normal. You are outside WhatsApp's 24-hour window and the sandbox has no templates. Message in from the test phone first. |
| Replies come slowly | Sandbox limit, one message every 3 seconds. Real numbers do not have this. |
| The agent will not start | Read what it printed. It refuses to start with a rule or setting missing, and it says which one. |

---

# REAL — when you are ready

Two things change, and neither is urgent until you have done Today.

**1. A server that stays on.** Any host that keeps a small Node 22
process and a disk alive. Instead of the tunnel address, you use the
host's address. `data/` must be on storage that survives a restart, or
a redeploy deletes your loan book.

**2. Your own WhatsApp number instead of the sandbox.** This is a
business verification with Meta, through Twilio — it takes days, not
minutes, and it is paperwork rather than code. Only then do customers
message *your* number, and only then do you need message templates for
replies outside the 24-hour window.

`docs/twilio-setup.md` Stage 2 and Stage 3 cover both in detail. This is
also the part the contract developer is being hired for, so you may not
need to do it yourself at all.
