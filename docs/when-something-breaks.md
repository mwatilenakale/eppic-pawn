# When something breaks

One page. Open the diagnostics link first; it answers most of this without
anyone guessing.

---

## The diagnostics link

```
https://www.eppicpawnshop.com/diagnostics/<your key>
```

**Nothing to set up.** The key is derived from a secret the deployment
already has, so the page is there the moment the service starts and the URL
never changes. The service prints the full link in its own startup log:

```
Diagnostics: https://www.eppicpawnshop.com/diagnostics/<key>
```

Render → the service → Logs, at the top of the most recent start. Save the
link. Anyone without it gets a 404, exactly like a URL that was never a
route, and the key cannot be turned back into the secret it came from.

**You may not even need the page.** Every check also runs at startup and is
printed in that same log, each with what to do about it — so the answer to
"why has the agent gone quiet" is usually visible without opening anything.

The page checks — live, each time it loads — whether the
WhatsApp token still works, whether the database is being kept, whether the
valuation model is reachable and within budget, and whether application email
is configured. It shows no secrets and no customer details.

Keep the link to yourself. It reveals what is configured, not the values.

---

## "The agent has stopped replying on WhatsApp"

**It replied before and now it does not** is almost always an expired access
token. The token on Meta's **API Setup** page lasts **24 hours**. The agent
goes quiet overnight with nothing else changing.

1. Open the diagnostics link. Read **WhatsApp access token**.
2. If it says expired or refused: Meta **Business Settings → System users →
   your user → Generate new token**, select the WhatsApp permissions, and set
   it as `WHATSAPP_TOKEN` in Render. A System User token does not expire.
3. If the token is fine, read **WhatsApp number**. A refusal there means the
   phone number ID belongs to a different app.
4. If both are fine, the message is not reaching us. In the Render logs,
   send a WhatsApp message and look for:
   - no `webhook.received` line at all → Meta is not delivering. Check the
     callback URL and that the **messages** field is subscribed. Subscribing
     the app to the WhatsApp Business Account is a *separate* step from
     setting the callback URL, and it is the one usually missed.
   - `webhook.signature` failing → `WHATSAPP_APP_SECRET` is wrong.
   - `whatsapp.api_error` → Meta refused the reply; the line says why.

`npm run doctor` runs the same checks from a shell.

---

## "The website forgets the estimate" / "the numbers are gone"

The figures live in the database. If the database is wiped, the estimate
cannot be found and the customer is sent back to the start with *"That
estimate has expired."*

1. Open the diagnostics link. Read **Storage**.
2. Look at the **boot count**. The service has been deployed many times. If
   the count keeps reading `1`, nothing is surviving a restart and there is
   no persistent disk.
3. Fix: Render → the service → **Disks** → add a disk mounted at
   **`/var/lib/eppic`** (the folder the Storage line names), then redeploy.

**Do not change `EPPIC_MEDIA_KEY` while fixing this.** It decrypts the ID
photos already stored; a new key makes them unreadable for good.

The same line appears in the logs on every boot:

```
storage.check  path=/var/lib/eppic/eppic.db  firstSeen=…  boots=14  customers=…
```

`boots=14` means the disk is persistent. `boots=1`, over and over, means it
is not.

---

## "The site does not look like the new design"

Check which build is live before anything else. **Render deploys from
`claude/pawnshop-system-iterative-nq35b0`, not `main`** — see
`docs/branches.md`. A merge to `main` alone changes nothing a customer sees.

---

## "The estimate shows no figures at all"

Read **Valuation model** on the diagnostics page.

- No API key → set `OPENAI_API_KEY` in Render.
- *"Today's AI budget is spent"* or *"N questions in the last hour"* → the
  spending guard is refusing calls. The ceilings are in `docs/playbook.md`
  section 9 and are the owner's to set. Nothing is broken; the site falls
  back to asking the manager for a figure.

---

## "A customer cannot continue after choosing pawn or sell"

They should never be stuck. Without an email sender configured, the site
takes their name and number, records the enquiry, and hands them to WhatsApp
— which is how the shop worked before the website existed. Their email is
not stored, because the verification it was for is not going to happen.

What is unavailable until `RESEND_API_KEY` and `APPLICATION_EMAIL_FROM` are
set is the *private application*: the page where a customer uploads documents
and follows their own progress. The enquiry still reaches the shop either way.

If a customer reports an actual error here, check **Application email** on
the diagnostics page.

---

## What never to do while fixing any of this

- Never change or regenerate `EPPIC_MEDIA_KEY` on a database that holds
  records. It is the only key to the encrypted ID photos.
- Never paste a token, key or secret into chat. Put it straight into Render.
- Never point the service at a database path that is not on the persistent
  disk to "make it start".
