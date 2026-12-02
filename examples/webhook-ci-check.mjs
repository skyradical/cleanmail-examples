// Check that a registered webhook is accepted from any worker.
//
//   export CLEANMAIL_API_KEY="cm_..."
//   node examples/webhook-ci-check.mjs
//
// The CI runner has no publicly reachable URL, so it cannot check the
// delivery itself - but the part that used to be broken is the handoff
// between registering a webhook and sending a batch with it.
//
// The registry used to be a Map inside each worker process, and the service
// runs four of them, so a webhook registered on one worker was invisible to
// the other three: the batch was rejected with "Invalid webhook ID" about
// three times in four. The registry is in the database now, so every batch
// below must be accepted.
//
// Each batch is a separate request and can land on any worker. Five of them
// are enough to have caught the old bug most of the time.
const BASE = "https://cleanmail.dev";

if (!process.env.CLEANMAIL_API_KEY) {
  console.error("set CLEANMAIL_API_KEY to your CleanMail key");
  process.exit(1);
}

const key = process.env.CLEANMAIL_API_KEY;

async function api(path, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      "X-API-Key": key,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const result = await response.json();
  return { status: response.status, result };
}

const registered = await api("/api/webhooks/register", {
  method: "POST",
  body: JSON.stringify({ url: "https://example.invalid/cleanmail" }),
});
if (registered.status !== 200 || !registered.result.webhookId) {
  console.error(
    `register failed: ${registered.status} ${JSON.stringify(registered.result)}`
  );
  process.exit(1);
}
const webhookId = registered.result.webhookId;
console.log(`registered ${webhookId}`);

let accepted = 0;
let rejected = 0;
try {
  for (let i = 1; i <= 5; i++) {
    const batch = await api("/api/verify/batch", {
      method: "POST",
      body: JSON.stringify({
        emails: [`ci-${i}@example.com`],
        options: { webhookId },
      }),
    });
    if (batch.status === 200 && batch.result.success) {
      accepted++;
      console.log(`batch ${i}: accepted (${batch.result.batchId})`);
    } else {
      rejected++;
      console.error(
        `batch ${i}: rejected ${batch.status} ${JSON.stringify(batch.result)}`
      );
    }
  }

  const list = await api("/api/webhooks");
  const mine = (list.result.webhooks || []).find((w) => w.id === webhookId);
  if (!mine) {
    console.error("the registration is not listed by GET /api/webhooks");
    rejected++;
  } else {
    console.log(`listed: ${mine.id}`);
  }
} finally {
  await fetch(`${BASE}/api/webhooks/${webhookId}`, {
    method: "DELETE",
    headers: { "X-API-Key": key },
  });
}

if (rejected > 0) {
  console.error(`${accepted} accepted, ${rejected} rejected`);
  process.exit(1);
}
console.log(`${accepted} of 5 batches accepted`);
