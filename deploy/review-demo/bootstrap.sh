#!/usr/bin/env bash
# Sets up the demonstration server once it is running: the administrator account, the library
# folders and a reviewer account, and writes the sign-in details for the review notes.
#
# Usage: ./bootstrap.sh
# Optional: BASE=http://127.0.0.1:8484 SETUP_CODE=... MEDIA_PATH=/media for a server that is not in Docker.
set -euo pipefail
cd "$(dirname "$0")"
base="${BASE:-http://127.0.0.1:8484}"
media="${MEDIA_PATH:-/media}"
jar="$(mktemp)"
trap 'rm -f "$jar"' EXIT

password() { openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 16; }
post() { curl -fsS -b "$jar" -c "$jar" -H 'Content-Type: application/json' -X POST -d "$2" "$base$1" >/dev/null; }

echo "Waiting for the server"
for _ in $(seq 1 60); do
  curl -fsS "$base/api/health" >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS "$base/api/health" >/dev/null || { echo "The server does not answer at $base" >&2; exit 1; }

if [ "$(curl -fsS "$base/api/status" | grep -o '"setupRequired":[a-z]*')" != '"setupRequired":true' ]; then
  echo "This server already has an account. Delete the cincinnemi-data volume to start again." >&2
  exit 1
fi

code="${SETUP_CODE:-$(docker compose logs cincinnemi 2>/dev/null | grep -o 'setup code: *[A-Za-z0-9_-]*' | tail -1 | awk '{print $NF}')}"
[ -n "$code" ] || { echo "The setup code was not found in the log." >&2; exit 1; }

owner="owner"; owner_password="$(password)"
reviewer="reviewer"; reviewer_password="$(password)"

post /api/setup "{\"code\":\"$code\",\"username\":\"$owner\",\"password\":\"$owner_password\"}"
post /api/libraries "{\"kind\":\"movies\",\"path\":\"$media/movies\"}"
post /api/libraries "{\"kind\":\"shows\",\"path\":\"$media/tv\"}"
post /api/users "{\"username\":\"$reviewer\",\"password\":\"$reviewer_password\",\"name\":\"Reviewer\",\"avatar\":3}"
post /api/scan '{}'

umask 077
cat > credentials.txt <<TXT
Reviewer account (for the store review notes)
  Username: $reviewer
  Password: $reviewer_password

Administrator account (keep this one to yourself)
  Username: $owner
  Password: $owner_password
TXT

echo
cat credentials.txt
echo
echo "Saved in credentials.txt. The library is being scanned; give it a minute."
