// Verify a batch of addresses in one request.
//
//   export CLEANMAIL_API_KEY="cm_..."
//   node batch-node.mjs
//
// The inline batch endpoint takes up to 500 addresses. Without a webhookId the
// request waits and returns a summary; with one it queues the batch and
// returns a batch id straight away.
const emails = [
  "user@example.com",
  "second@example.com",
  "third@example.com",
];

if (!process.env.CLEANMAIL_API_KEY) {
  console.error("set CLEANMAIL_API_KEY to your CleanMail key");
  process.exit(1);
}

const response = await fetch("https://cleanmail.dev/api/verify/batch", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CLEANMAIL_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ emails }),
});

const result = await response.json();

if (!response.ok) {
  console.error(`${response.status} ${result.error || "batch failed"}`);
  process.exit(1);
}

if (result.batchId) {
  console.log(`queued as ${result.batchId} - poll /api/batch/status/${result.batchId}`);
} else {
  const s = result.summary || {};
  console.log(
    `total=${s.total} deliverable=${s.deliverable} invalid=${s.invalid} ` +
    `risky=${s.risky} disposable=${s.disposable} catchall=${s.catchall} role=${s.roleAccounts}`
  );
}
