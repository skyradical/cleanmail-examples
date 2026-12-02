"""Verify one address with CleanMail.

    export CLEANMAIL_API_KEY="cm_..."
    python3 verify-python.py user@example.com
"""
import os
import sys

import requests

BASE = "https://cleanmail.dev"


def main() -> int:
    email = sys.argv[1] if len(sys.argv) > 1 else "user@example.com"
    key = os.environ.get("CLEANMAIL_API_KEY")
    if not key:
        print("set CLEANMAIL_API_KEY to your CleanMail key", file=sys.stderr)
        return 1

    response = requests.post(
        f"{BASE}/api/verify",
        headers={"X-API-Key": key},
        json={"email": email},
        timeout=30,
    )
    result = response.json()

    if response.status_code != 200:
        print(f"{response.status_code} {result.get('error', 'request failed')}", file=sys.stderr)
        return 1

    print(
        "{email}: deliverable={deliverable} reason={reason} risk={risk_level} ({risk_score}) "
        "mx={mx} dmarc={dmarc} disposable={disposable} role={role} spamtrap={spamtrap}".format(
            email=email,
            deliverable=result["deliverable"],
            reason=result["reason"],
            risk_level=result["riskLevel"],
            risk_score=result["riskScore"],
            mx=result.get("mxRecord") or "none",
            dmarc=result.get("dmarcPolicy") or "none",
            disposable=result.get("isDisposable"),
            role=result.get("isRoleAccount"),
            spamtrap=result.get("isSpamTrap"),
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
