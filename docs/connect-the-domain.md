# Connecting eppicpawnshop.com

**Checked 5 December 2026.** The domain is registered and working — it
resolves to `198.54.115.15`, which is Namecheap's parking page. HTTPS
does not answer there, which is normal for a parked domain: there is no
certificate because there is nothing to certify yet.

So the domain is fine. It just has nowhere to point.

---

## The order this has to happen in

A domain is a signpost. It does not host anything — it says "the thing
you want is at that address". So there has to be an address first:

```
   1. deploy the agent        → gives you eppic-pawn.fly.dev
   2. tell Fly about the domain
   3. point the domain at Fly  (two DNS records at Namecheap)
   4. Fly issues the certificate automatically
   5. update PUBLIC_BASE_URL and Meta's callback URL
```

You cannot usefully do 3 before 1. Pointing the domain at a laptop
tunnel is possible and pointless — the tunnel address changes every time
it restarts, so the domain would break daily.

**Deploy first** (`./scripts/deploy-fly.sh`), then come back here.

---

## Why this is worth doing, beyond looking tidy

Two real reasons, and the second is the bigger one.

**The callback URL stops moving.** Right now every address you have is
temporary — a tunnel name that changes, or a `fly.dev` name tied to
whatever app name was free. With your own domain, Meta's callback URL
becomes `https://eppicpawnshop.com/webhook` **permanently**. You set it
once and never touch that form again, even if you change host.

**Customers sign a loan agreement on your own domain.** Today the
signing link would read
`https://wandering-tree-1234.trycloudflare.com/c/abc123`. A customer
being asked to put their name and ID number into that, for a contract
over their phone, is being asked to trust something that looks exactly
like a scam. `https://eppicpawnshop.com/c/abc123` is the same system and
a completely different thing to be handed.

---

## Step 1 — tell Fly about the domain

Once deployed, from the repository root:

```bash
fly certs add eppicpawnshop.com --app <your-app-name>
fly certs add www.eppicpawnshop.com --app <your-app-name>
```

Each prints the DNS records it wants. **Use what it prints**, not what
is written below — Fly's addresses can differ per app. The records are
normally:

- an **A** record for the apex, pointing at Fly's IPv4
- an **AAAA** record for the apex, pointing at Fly's IPv6
- a **CNAME** for `www`, pointing at `<your-app-name>.fly.dev`

---

## Step 2 — the records at Namecheap

Log in → **Domain List** → **Manage** next to eppicpawnshop.com →
**Advanced DNS**.

Delete the parking records first. Namecheap puts two there by default
and they will fight yours:

- the `CNAME` for `www` pointing at `parkingpage.namecheap.com`
- the `URL Redirect` or `A` record on `@` pointing at their parking IP

Then **Add New Record** for each of these, using the values `fly certs
add` printed:

| Type | Host | Value |
|---|---|---|
| A Record | `@` | the IPv4 Fly printed |
| AAAA Record | `@` | the IPv6 Fly printed |
| CNAME Record | `www` | `<your-app-name>.fly.dev` |

Leave TTL on Automatic.

**Make sure "Nameservers" is set to Namecheap BasicDNS**, on the Domain
tab. If it is set to anything else, the Advanced DNS tab is not what is
answering for your domain and nothing you do there will take effect.

---

## Step 3 — wait, then check

DNS takes anywhere from two minutes to a few hours. Check from your own
machine:

```bash
fly certs show eppicpawnshop.com --app <your-app-name>
```

It will say whether it can see the records and whether the certificate
has been issued. Once it has:

```bash
curl https://eppicpawnshop.com/health        # expect: ok
curl https://www.eppicpawnshop.com/health    # expect: ok
```

Both must return `ok` before the next step.

---

## Step 4 — point the agent at it

```bash
cd whatsapp-agent
npm run setup -- --show      # see what is currently configured
```

Set the canonical address on the server:

```bash
fly secrets set PUBLIC_BASE_URL=https://eppicpawnshop.com --app <your-app-name>
```

**Pick one and keep it.** This is the address that gets printed on
contracts and put into signing links, so it should be the one you would
say out loud in the shop. I would use `eppicpawnshop.com` without the
`www` — it is shorter on a contract and easier to read out over a
counter. The `www` version still works; it is just not the one that
appears in links.

Verified: the server answers correctly on the apex, on `www`, and on the
`fly.dev` name all at once. You do not have to choose which ones work —
only which one is used in links.

Then update Meta one last time:

- **Callback URL:** `https://eppicpawnshop.com/webhook`
- **Verify token:** unchanged — `npm run setup -- --show`

And reissue your dashboard link, so it is on the new domain too:

```bash
npm run link
```

---

## The one thing that will break the webhook

**Do not set up a domain-level redirect between `www` and the apex.**

Namecheap offers a "URL Redirect" record, and Cloudflare offers an
"always use www" rule. Both are normal, sensible things to switch on for
an ordinary website. Here, either one can break WhatsApp silently.

Meta POSTs your webhook and expects `200`. A redirect answers `301`.
Webhook senders generally do **not** follow redirects on a POST, so
every incoming customer message would be answered with a redirect that
nothing follows, and the agent would look dead while the logs showed
nothing arriving at all.

You do not need a redirect. Both hostnames already serve the site
directly — that is what the two DNS records above do, and it is tested.
Leave redirects off.

---

## Email on the domain

Separate from all of this, and worth knowing: adding Fly's records does
**not** give you `lukas@eppicpawnshop.com`. Email needs MX records,
which are independent of where the website points. If you want email on
the domain later, that is a Namecheap setting (or Google Workspace, or
Zoho) and it will not disturb anything above — as long as whoever sets
it up adds MX records and does not replace the A and AAAA ones.

---

## Where you are now

| | |
|---|---|
| Domain registered | **done** |
| DNS resolving | **done** — to Namecheap's parking page |
| HTTPS working | not yet, and cannot until it points at a server |
| Server deployed | **not yet** — this is the blocker |
| Pointed at the agent | after deployment |

The domain is not the hold-up and nothing about it is wrong. It is
waiting on the deploy, which is the same thing the Meta callback URL is
waiting on.
