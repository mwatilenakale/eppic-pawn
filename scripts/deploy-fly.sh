#!/usr/bin/env bash
#
# Deploys the Eppic Pawn Shop agent to Fly.io, end to end.
#
# Run this from the repository root AFTER `fly auth login`. It is safe to run
# again: every step checks whether it has already been done.
#
# What it does, in order:
#   1. checks flyctl is installed and you are logged in
#   2. claims an app name (the one in fly.toml, or the first free variant)
#   3. creates the persistent volume the loan book lives on
#   4. turns on daily volume snapshots
#   5. copies the secrets out of whatsapp-agent/.env into Fly's secret store
#   6. deploys
#   7. waits for the public HTTPS address to answer /health with 200
#   8. prints the Callback URL and Verify Token to paste into Meta
#
# It never prints a secret except the verify token, which you have to paste
# into Meta's form by hand. Nothing it writes goes into git.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/whatsapp-agent/.env"
REGION="${FLY_REGION:-jnb}"
VOLUME="eppic_data"

red()  { printf '\033[31m%s\033[0m\n' "$*"; }
bold() { printf '\033[1m%s\033[0m\n' "$*"; }
step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

die() { red "$*"; exit 1; }

# --- 1. prerequisites -------------------------------------------------------

step "Checking prerequisites"

command -v fly >/dev/null 2>&1 || command -v flyctl >/dev/null 2>&1 || die \
"flyctl is not installed. Install it first:

  curl -L https://fly.io/install.sh | sh

then open a new terminal and run this script again."

FLY="$(command -v fly || command -v flyctl)"

"$FLY" auth whoami >/dev/null 2>&1 || die \
"You are not logged in to Fly. Run:

  fly auth login

That opens a browser. Sign up or sign in, add a payment card when it asks
(the smallest machine plus a 1 GB volume is about USD 5-7 a month), then run
this script again."

echo "  flyctl: $("$FLY" version | head -1)"
echo "  logged in as: $("$FLY" auth whoami 2>/dev/null)"

[ -f "$ENV_FILE" ] || die \
"No $ENV_FILE.

Create it first:

  cd whatsapp-agent && npm run setup

Choose 1 (Meta WhatsApp Cloud API). For the public address, put anything
valid for now — this script overwrites it with the real one once Fly has
given you a hostname."

# Read one value out of .env without echoing the file.
from_env() { sed -n "s/^$1=//p" "$ENV_FILE" | head -1 | tr -d '\r'; }

for key in WHATSAPP_PHONE_NUMBER_ID WHATSAPP_TOKEN WHATSAPP_APP_SECRET \
           WHATSAPP_VERIFY_TOKEN EPPIC_MEDIA_KEY OWNER_PHONE; do
  [ -n "$(from_env "$key")" ] || die "$key is empty in $ENV_FILE. Re-run: cd whatsapp-agent && npm run setup"
done
echo "  .env: all required values present"

# --- 2. the app -------------------------------------------------------------

step "Claiming an app name"

APP="$(sed -n 's/^app *= *"\(.*\)"/\1/p' "$ROOT/fly.toml" | head -1)"
APP="${APP:-eppic-pawn}"

if "$FLY" status --app "$APP" >/dev/null 2>&1; then
  echo "  $APP already exists and is yours — reusing it"
else
  CLAIMED=""
  for candidate in "$APP" "$APP-wdh" "$APP-na" "$APP-$RANDOM"; do
    if "$FLY" apps create "$candidate" --org personal >/dev/null 2>&1; then
      CLAIMED="$candidate"; break
    fi
    echo "  $candidate is taken, trying another"
  done
  [ -n "$CLAIMED" ] || die "Could not claim an app name. Run: fly apps create <your-own-name>"
  APP="$CLAIMED"
  echo "  created: $APP"
fi

# Keep fly.toml honest about which app this is.
if command -v python3 >/dev/null 2>&1; then
  python3 - "$ROOT/fly.toml" "$APP" <<'PY'
import re, sys
path, app = sys.argv[1], sys.argv[2]
text = open(path).read()
open(path, 'w').write(re.sub(r'^app = ".*"$', f'app = "{app}"', text, count=1, flags=re.M))
PY
else
  sed -i.bak "s/^app = \".*\"$/app = \"$APP\"/" "$ROOT/fly.toml" && rm -f "$ROOT/fly.toml.bak"
fi
echo "  fly.toml now points at $APP"

HOST="$APP.fly.dev"
BASE="https://$HOST"

# --- 3. the volume ----------------------------------------------------------

step "Creating the persistent volume"

if "$FLY" volumes list --app "$APP" 2>/dev/null | grep -q "$VOLUME"; then
  echo "  $VOLUME already exists — leaving it alone"
else
  "$FLY" volumes create "$VOLUME" --app "$APP" --region "$REGION" --size 1 --yes
  echo "  created $VOLUME, 1 GB, in $REGION"
fi

# --- 4. automatic backups ---------------------------------------------------

step "Turning on daily volume snapshots"

# Fly snapshots volumes daily by default; this makes the retention explicit
# rather than assumed. Snapshots are Fly's safety net, not your backup —
# `npm run backup` inside the machine is the one you can actually download.
VOL_ID="$("$FLY" volumes list --app "$APP" --json 2>/dev/null | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4 || true)"
if [ -n "$VOL_ID" ]; then
  if "$FLY" volumes update "$VOL_ID" --app "$APP" --snapshot-retention 14 >/dev/null 2>&1; then
    echo "  snapshots kept for 14 days"
  else
    echo "  (could not set retention from here — check: fly volumes list --app $APP)"
  fi
fi

# --- 5. secrets -------------------------------------------------------------

step "Copying secrets into Fly's secret store"

"$FLY" secrets set --app "$APP" --stage \
  MESSAGING_PROVIDER=meta \
  WHATSAPP_PHONE_NUMBER_ID="$(from_env WHATSAPP_PHONE_NUMBER_ID)" \
  WHATSAPP_TOKEN="$(from_env WHATSAPP_TOKEN)" \
  WHATSAPP_APP_SECRET="$(from_env WHATSAPP_APP_SECRET)" \
  WHATSAPP_VERIFY_TOKEN="$(from_env WHATSAPP_VERIFY_TOKEN)" \
  EPPIC_MEDIA_KEY="$(from_env EPPIC_MEDIA_KEY)" \
  OWNER_PHONE="$(from_env OWNER_PHONE)" \
  OWNER_NAME="$(from_env OWNER_NAME || echo Lukas)" \
  OPENAI_API_KEY="$(from_env OPENAI_API_KEY)" \
  PUBLIC_BASE_URL="$BASE" >/dev/null

echo "  9 secrets staged (encrypted at rest, never printed back, never in git)"

# PUBLIC_BASE_URL has to be the real hostname or Meta's signature check fails,
# so .env is corrected to match rather than left disagreeing with the server.
if command -v python3 >/dev/null 2>&1; then
  python3 - "$ENV_FILE" "$BASE" <<'PY'
import re, sys
path, base = sys.argv[1], sys.argv[2]
text = open(path).read()
text, n = re.subn(r'^PUBLIC_BASE_URL=.*$', f'PUBLIC_BASE_URL={base}', text, count=1, flags=re.M)
if not n:
    text += f'\nPUBLIC_BASE_URL={base}\n'
open(path, 'w').write(text)
PY
  echo "  .env PUBLIC_BASE_URL set to $BASE"
fi

# --- 6. deploy --------------------------------------------------------------

step "Deploying (this builds the image remotely; a few minutes the first time)"

"$FLY" deploy --app "$APP" --config "$ROOT/fly.toml" --remote-only --ha=false

# --- 7. prove it is actually up ---------------------------------------------

step "Checking the public address answers"

echo "  waiting for $BASE/health ..."
CODE=""
for attempt in $(seq 1 30); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$BASE/health" || true)"
  [ "$CODE" = "200" ] && break
  sleep 5
done

if [ "$CODE" != "200" ]; then
  red "  $BASE/health returned '$CODE', not 200."
  echo
  echo "  Look at the logs:   fly logs --app $APP"
  echo "  Check the machine:  fly status --app $APP"
  echo
  echo "  The agent refuses to start if a setting is missing and says which one,"
  echo "  so the logs usually name the problem outright."
  exit 1
fi

bold "  $BASE/health -> HTTP 200"

# --- 8. what to paste into Meta ---------------------------------------------

VERIFY="$(from_env WHATSAPP_VERIFY_TOKEN)"

cat <<BANNER

$(printf '%.0s─' {1..70})

DEPLOYED.  $BASE

Put these two into Meta: your app -> WhatsApp -> Configuration -> Edit:

  Callback URL
     $BASE/webhook

  Verify token
     $VERIFY

Click "Verify and save", then under Webhook fields subscribe to "messages".
The server is already running, so the handshake will answer.

To see these two again later:

  cd whatsapp-agent && npm run setup -- --show

Then make your dashboard link:

  cd whatsapp-agent && npm run link

Back up the loan book whenever you like — this writes one consistent file,
safe to run while customers are messaging:

  fly ssh console --app $APP -C "node --disable-warning=ExperimentalWarning /app/whatsapp-agent/src/backup.ts"

$(printf '%.0s─' {1..70})

BANNER
