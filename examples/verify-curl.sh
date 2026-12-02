#!/usr/bin/env bash
# Verify one address with CleanMail.
#
#   export CLEANMAIL_API_KEY="cm_..."
#   ./verify-curl.sh user@example.com
set -euo pipefail

EMAIL="${1:-user@example.com}"
: "${CLEANMAIL_API_KEY:?set CLEANMAIL_API_KEY to your CleanMail key}"

curl --fail-with-body -sS -X POST https://cleanmail.dev/api/verify \
  -H "X-API-Key: ${CLEANMAIL_API_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${EMAIL}\"}"

echo
