# Getting a callback URL

**Read this first:** there is no callback URL waiting for you anywhere. It
is not a setting somebody can look up. It is your own server's public
address with `/webhook` on the end, so it comes into existence the moment
your server is reachable from the internet, and not before.

```
   your public address              +   /webhook   =  the callback URL
   https://something.trycloudflare.com  /webhook
   https://eppic-pawn-xyz.fly.dev       /webhook
```

Meta's form does not just store what you type. It calls that address
immediately and refuses to save if nothing answers. So the order is
always: **server reachable first, Meta's form second.**

There are two ways to get a reachable address. Do **Path A now**, because
you are sitting at the form. Do Path B when you are ready to take real
customers.

---

# PATH A — a URL in about fifteen minutes

Your laptop, through a tunnel. Good enough to verify the webhook, prove
the agent works, and run a whole test loan. It stops working when you
close your laptop, which is why Path B exists.

## A1. Install the tunnel

Mac:

```bash
brew install cloudflared
```

Windows: download `cloudflared.exe` from Cloudflare's releases page.

## A2. Open the tunnel — Terminal window 1

```bash
cloudflared tunnel --url http://localhost:8080
```

Among the output there is a line like:

```
https://wandering-tree-1234.trycloudflare.com
```

**That is your public address.** Copy it. **Leave this window open** — if
you close it the address dies.

## A3. Set up the agent — Terminal window 2

```bash
cd eppic-pawn/whatsapp-agent
npm ci
npm run setup
```

Choose **1** for Meta WhatsApp Cloud API. It asks five things:

1. **Phone number ID** — Meta app → WhatsApp → API Setup. The long number
   *underneath* the business phone number, not the number itself.
2. **Access token** — Business Settings → System users → Generate token.
   Not the temporary one on the API Setup page; that one dies in 24 hours
   and the agent stops working tomorrow morning.
3. **App Secret** — Meta app → Settings → Basic → App Secret → Show.
4. **Your own WhatsApp number** — where approvals come to you.
5. **Public address** — paste the `https://...trycloudflare.com` line from
   A2.

At the end it prints exactly what you need:

```
  Callback URL
     https://wandering-tree-1234.trycloudflare.com/webhook

  Verify token
     eppic-...
```

## A4. Start the agent — still window 2

```bash
npm run link
npm start
```

`npm run link` prints your dashboard link — copy it somewhere, you need
it later for inspections.

Leave `npm start` running.

## A5. Check it is actually reachable

In a third window, or a browser:

```bash
curl https://wandering-tree-1234.trycloudflare.com/health
```

It must print `ok`. **If it does not, stop here** — Meta will fail and you
will not know why. Check that window 1 is still open and `npm start` is
still running.

## A6. Now fill in Meta's form

Meta app → **WhatsApp → Configuration → Edit** webhook:

- **Callback URL:** the line setup printed, ending `/webhook`
- **Verify token:** the `eppic-...` line setup printed

Click **Verify and save**. It should save immediately.

Then under **Webhook fields**, find `messages` and click **Subscribe**.
That one field is everything the agent needs.

## A7. Test it

Message your business number from a different phone:

> Hello, I want to pawn my TV

The agent replies. Work through it, and your own phone gets the approval
request.

---

# PATH B — a permanent address

When Path A works, do this. Everything you learned carries over; only the
address changes.

```bash
curl -L https://fly.io/install.sh | sh
fly auth login
```

`fly auth login` opens a browser. Sign up, and add a payment card when it
asks — the smallest machine plus a 1 GB disk is about **USD 5–7 a month**.

Then, from the repository root:

```bash
./scripts/deploy-fly.sh
```

That script does everything else: claims a name, creates the disk the loan
book lives on, turns on daily snapshots, copies your secrets into Fly's
encrypted store, deploys, waits until the new address answers `/health`
with 200, and then prints your new Callback URL.

**Then go back to Meta's form once** and replace the Callback URL with the
new one. The verify token does not change.

After that you can close your laptop. The shop stays reachable.

---

## Which address am I on again?

```bash
cd whatsapp-agent && npm run setup -- --show
```

Prints the callback URL and the verify token currently configured, and
nothing else.

---

## If Meta will not save

| What you see | What it means |
|---|---|
| "The callback URL or verify token couldn't be validated" | Nothing answered. Check `curl <your-address>/health` returns `ok` first — that is the actual test. |
| `/health` works but Meta still refuses | The verify token does not match. Run `npm run setup -- --show` and copy it again, with no spaces either side. |
| It saved, but no messages arrive | You did not subscribe to the `messages` field. |
| Messages arrive but the agent is silent | The App Secret is wrong, so signatures fail. The terminal running `npm start` will be logging 401s. |
| Worked yesterday, not today | On Path A, the tunnel address changed when you restarted it. Re-run `npm run setup` with the new address, then update Meta. This is the reason Path B exists. |
