# CleanMail

**Email verification for developers.** CleanMail checks whether an address is deliverable — does
the domain accept mail, and does the mailbox exist — and whether the domain behind it is risky.

- **API:** <https://cleanmail.dev>
- **Docs:** <https://cleanmail.dev/docs.html>
- **OpenAPI spec:** [`openapi.json`](openapi.json) (3.1, 48 paths) · also served at
  <https://cleanmail.dev/openapi.json>
- **Postman:** [`postman_collection.json`](postman_collection.json) ·
  <https://cleanmail.dev/postman_collection.json>
- **SDK:** `npm install cleanmail-sdk` — <https://www.npmjs.com/package/cleanmail-sdk>

> The copies of the description in this repository are checked against the ones the server
> actually serves, on every push — `node examples/spec-drift-check.mjs`. They drifted once
> (the copy here was 25 paths while the server served 36), and a stale copy is worse than no
> copy. If that check fails, copy the file from <https://cleanmail.dev/openapi.json> over the
> one here and commit it.

---

## What one call gives you

A real response, captured from the live API:

```json
{
  "success": true,
  "email": "hello@cleanmail.dev",
  "deliverable": false,
  "reason": "invalid",
  "details": "Role-based email address, Mailbox does not exist",
  "mxRecord": "eforward3.registrar-servers.com",
  "mxRecords": [
    { "priority": 10, "exchange": "eforward3.registrar-servers.com" },
    { "priority": 10, "exchange": "eforward2.registrar-servers.com" }
  ],
  "responseCode": 550,
  "isDisposable": false,
  "isRoleAccount": true,
  "isFreeProvider": false,
  "isSpamTrap": false,
  "isGreylisted": false,
  "hasDMARC": false,
  "dmarcPolicy": null,
  "hasSPF": true,
  "spfStrict": false,
  "riskScore": 25,
  "riskLevel": "low",
  "domainAge": 226,
  "verificationTime": 1679,
  "isCatchall": false,
  "creditsUsed": 6,
  "creditsBalance": 1494,
  "monthlyCredits": 1500
}
```

One response carries the verdict **and the reasons** — disposable, role-account, free-provider,
spam-trap, catch-all, greylisted, DMARC and SPF policy, domain age — plus a `reason`, a
`riskScore` and a `riskLevel`, so a signup form can decide what to do instead of only guessing
yes or no. `catch-all` detection runs on every paid plan on the single-address endpoint, and
the field is absent (not `false`) when the domain was not probed; `role-account` detection needs
Starter or above.

## Plans

| Plan | Price | Credits a month | Rate limit, one address (per worker) | Rate limit, batch (per worker) |
|---|---|---|---|---|
| Free | $0 | 1,500 (50 a day, nothing carries over) | 1/s, burst 3 | 5/s, burst 20 |
| Starter | $9/mo | 9,000 | 2/s, burst 5 | 10/s, burst 50 |
| Pro | $39 | 45,000 | 3/s, burst 10 | 25/s, burst 100 |
| Business | $99 | 150,000 | 20/s, burst 50 | 50/s, burst 200 |
| Enterprise | $199 | 600,000 | 20/s, burst 50 | 50/s, burst 200 |

A batch takes up to 500 addresses inline, or 100,000 rows per CSV upload, on every plan.
The file itself may be up to 30 MB.
The allowance is a credit balance: each plan is granted its credits once every 30 days, and on
the paid plans what is left rolls over (up to two months' worth). The free plan does not roll
over: it allows 50 a day and starts each month with exactly its grant. Only a check that
answered costs a credit -
an answer from the cache, or a check the mail server never answered, is free. The service runs
four workers, so the effective rate limit is four times the table above.
**New accounts start on the free plan** — 50 verifications a day, up to 1,500 a
month, no credit card. Starter is $9/mo and buys 9,000 a month.

A one-off top-up pack is also available: **4,000 extra credits for $5**. It is not a
subscription — it never renews and it is never charged again, the bought credits never expire,
and they are spent after the monthly allowance. The monthly allowance is always spent first.

## Quick start

Get a key from <https://cleanmail.dev/app.html> (it is emailed to you and works straight away),
then:

```bash
export CLEANMAIL_API_KEY="cm_..."
```

### curl

```bash
curl -X POST https://cleanmail.dev/api/verify \
  -H "X-API-Key: $CLEANMAIL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'
```

### Node.js

```js
const res = await fetch("https://cleanmail.dev/api/verify", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CLEANMAIL_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ email: "user@example.com" }),
});
const result = await res.json();
console.log(result.deliverable, result.reason, result.riskLevel);
```

### Python

```python
import os
import requests

response = requests.post(
    "https://cleanmail.dev/api/verify",
    headers={"X-API-Key": os.environ["CLEANMAIL_API_KEY"]},
    json={"email": "user@example.com"},
    timeout=30,
)
result = response.json()
print(result["deliverable"], result["reason"], result["riskLevel"])
```

### No key at all

```bash
curl -X POST https://cleanmail.dev/api/demo/verify \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'
```

Ten requests a minute and a hundred a day per IP address, no key required.

## More examples

Every file in [`examples/`](examples) runs against the live API. CI runs them on every push and
once a week; the paid examples need the `CLEANMAIL_API_KEY` repository secret.

| File | What it shows |
|---|---|
| [`examples/verify-curl.sh`](examples/verify-curl.sh) | one call with curl |
| [`examples/verify-node.mjs`](examples/verify-node.mjs) | one call with the fetch API |
| [`examples/verify-python.py`](examples/verify-python.py) | one call with `requests` |
| [`examples/batch-node.mjs`](examples/batch-node.mjs) | 500 addresses in one request, with the summary |
| [`examples/batch-webhook-node.mjs`](examples/batch-webhook-node.mjs) | a batch that answers at your callback URL |
| [`examples/webhook-ci-check.mjs`](examples/webhook-ci-check.mjs) | the check CI runs: a registered webhook must be accepted by any worker |

Every one of them was run against the live API before it was published.

### Webhooks

A batch with a `webhookId` is queued and the request returns straight away; the results are
POSTed to the URL you registered. The registration is kept in the database, so it is shared by
every worker and it is still there after a restart.

**The callback is delivered by the API, from the API's own network.** A URL of `127.0.0.1`
therefore means "the API server", not "your machine". The API now refuses those URLs outright:
registering `http://127.0.0.1:8080/hook`, `http://10.0.0.1/hook` or
`http://169.254.169.254/` answers `400` with the code `PRIVATE_URL`. The rule is that a
callback must point at a public host — a callback aimed at a private address would let a
caller make the API talk to something that is not on the internet. The same check runs again
when the callback is delivered, so a hostname that resolves to a private address is refused
there too. A URL that is not a usable `http`/`https` URL is refused with `INVALID_URL`.

```bash
curl -X POST https://cleanmail.dev/api/webhooks/register \
  -H "X-API-Key: $CLEANMAIL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://yourapp.com/webhooks/cleanmail"}'

curl -X POST https://cleanmail.dev/api/verify/batch \
  -H "X-API-Key: $CLEANMAIL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"emails":["user@example.com"],"options":{"webhookId":"<the id you were given>"}}'
```

`GET /api/webhooks` lists your registrations with the delivery counters. `calls` is the number
of deliveries that landed (the receiver answered `2xx`), `attempts` is every delivery tried,
`failures` is the ones that did not work, and `lastStatus` and `lastError` say what happened
last. A network error, a timeout, `429` or a `5xx` is retried up to three times; a `4xx` is
not, because the receiver understood the request and said no.

If the callback never arrives, the results are not lost: the `batchId` in the response is also
the job id, so `GET /api/batch/status/{batchId}` shows how the batch went and
`GET /api/batch/download/{batchId}` returns the results as a CSV.

List your registrations with `GET /api/webhooks` and remove one with
`DELETE /api/webhooks/{id}`. The full example, including a receiver, is
[`examples/batch-webhook-node.mjs`](examples/batch-webhook-node.mjs).

## Why CleanMail

- **The reasons come with the verdict.** `reason`, `riskScore`, `riskLevel`, DMARC and SPF
  policy, domain age, and the disposable / role-account / spam-trap / catch-all signals are in
  the same response — not a separate paid report.
- **The allowance is generous and it is published.** 150,000 verifications a month on Business,
  600,000 on Enterprise, and the rate limit is stated in the table above rather than discovered
  by getting a 429.
- **Nothing to integrate before you can look.** The OpenAPI description, this repository, the
  Postman collection and the typed SDK are all published today.
- **No sales call.** Every plan above is self-serve.

## Links

- API home: <https://cleanmail.dev>
- Documentation: <https://cleanmail.dev/docs.html>
- FAQ: <https://cleanmail.dev/faq.html>
- Terms: <https://cleanmail.dev/terms.html>
- Refund policy: <https://cleanmail.dev/refund-policy.html>
- Free browser tool: <https://cleanmail.dev/email-validator.html>
- SDK: <https://github.com/skyradical/CleanMail-SDK>
- This repository: <https://github.com/skyradical/cleanmail-examples>

## Support

<CleanMail.service@gmail.com>

## License

MIT — see [LICENSE](LICENSE). The API itself is governed by the
[CleanMail terms of service](https://cleanmail.dev/terms.html).
