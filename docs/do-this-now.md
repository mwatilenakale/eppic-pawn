# Do this now — step by step

Two jobs. The first is five minutes and fixes the database. The second finds
out why WhatsApp went quiet.

Everything else is already done and live.

---

## Job 1 — Add the disk (5 minutes)

**Why:** the container writes the database and the encrypted ID photos to
`/var/lib/eppic`. Nothing is mounted there, so every restart begins with an
empty database. That is why estimates disappear between pages and why staff
links stop working.

### Steps

1. Go to **https://dashboard.render.com** and sign in.
2. Click the service named **eppic-pawn**.
3. In the left-hand menu, click **Disks**.
   *(If you do not see it, click **Settings** and scroll to the Disks section.)*
4. Click **Add Disk**.
5. Fill in exactly these three things:

   | Field | What to type |
   |---|---|
   | Name | `eppic-data` |
   | Mount Path | `/var/lib/eppic` |
   | Size (GB) | `1` |

6. Click **Save**.

Render will redeploy the service by itself. Wait about three minutes.

### ⚠️ One warning

While you are in Render, **do not change or regenerate `EPPIC_MEDIA_KEY`.**
It is the only key that can decrypt identity photos already stored. A new key
makes them unreadable permanently.

### How to check it worked

Open the logs (Job 2, step 1) and find the line starting `storage.check`.

```
event=storage.check  path=/var/lib/eppic/eppic.db  boots=1  ...
```

Restart the service once (**Manual Deploy → Deploy latest commit**), then look
again. If it now says `boots=2`, the disk is working. If it still says
`boots=1`, the disk is not mounted at the right path — check step 5.

---

## Job 2 — Find out why WhatsApp is quiet (2 minutes)

**Why:** the agent replied before and does not now. The service checks itself
every time it starts and writes the answer into its own log.

### Steps

1. In Render, with **eppic-pawn** open, click **Logs** in the left-hand menu.
2. Scroll to the most recent startup. You are looking for lines that begin
   `event=check`. There are six of them.
3. Find this one:

   ```
   event=check name="WhatsApp access token" state=...
   ```

4. Read the `state`:
   - **`state=ok`** — the token is fine, the problem is elsewhere. Read the
     other five lines; each one that is wrong is followed by a line starting
     with `→` telling you what to do.
   - **`state=bad`** — this is the fault. Go to Job 3.

5. While you are there, copy the line near the bottom that reads:

   ```
   Diagnostics: https://www.eppicpawnshop.com/diagnostics/<a long key>
   ```

   **Save that link somewhere.** Opening it shows all six checks on one page,
   any time, from your phone. Keep it private — it shows what is configured,
   though never any actual passwords or keys.

6. **Send me what the `WhatsApp access token` line says.** That is all I need.

---

## Job 3 — Only if the token is bad

The token from Meta's **API Setup** page expires after 24 hours. That is
almost certainly what happened: it worked, then overnight it stopped. The fix
is a System User token, which does not expire.

### Steps

1. Go to **https://business.facebook.com** and sign in.
2. Click the gear icon, or go to **Business Settings**.
3. In the left menu, under **Users**, click **System users**.
4. Click your system user. If there is none, click **Add**, give it a name
   like `eppic-agent`, set the role to **Admin**, and create it.
5. Click **Generate new token**.
6. Choose:
   - **App:** your Eppic WhatsApp app
   - **Token expiration:** **Never**
   - **Permissions:** tick `whatsapp_business_messaging`
     and `whatsapp_business_management`
7. Click **Generate token** and **copy it**.
   You cannot see it again after closing the box.
8. Go back to **Render → eppic-pawn → Environment**.
9. Find **`WHATSAPP_TOKEN`**, click edit, paste the new token, click **Save**.

Render redeploys. Wait three minutes, then text the shop's WhatsApp number
"hi". You should get a reply.

**Never paste the token into a chat — not to me, not to anyone.** It goes
straight from Meta into Render.

### If it still does not reply

Open your diagnostics link and read **Webhook subscription**. If it says no
app is subscribed, that is the other classic cause:

Meta app → **WhatsApp → Configuration → Webhooks** → subscribe the app to the
WhatsApp Business Account, then subscribe to the **messages** field.
Setting the callback URL is a *separate* step and is not enough on its own.

---

## Optional, whenever you like

Private applications with document uploads need an email sender. Without it
the website takes the customer's name and number and hands them to WhatsApp,
which works — nobody gets stuck.

To turn it on: create a sender at **resend.com** verified on
`eppicpawnshop.com`, then add two variables in **Render → Environment**:

| Variable | Value |
|---|---|
| `RESEND_API_KEY` | the key from Resend |
| `APPLICATION_EMAIL_FROM` | e.g. `applications@eppicpawnshop.com` |

---

## What is already done

- The website is live on www.eppicpawnshop.com with the approved design
- Shop, Collection and Visit pages
- Estimates work and carry through to the sign-up (this was the 403)
- Customers see 2–3 plain questions, not your 16-item staff checklist
- The agent checks itself at every start and says what is wrong
