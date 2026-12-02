// Check that a registered webhook is accepted from any worker, and that the
// registration rules hold.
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
//
// The second half checks the refusal rules. The callback is delivered by
// CleanMail from our own network, so a URL that points at a loopback or a
// private address would let a caller make the API talk to something that is
// not on the internet. Those are refused with 400, and the codes are
// PRIVATE_URL and INVALID_URL.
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

// ---------------------------------------------------------------------------
// The URLs that must be refused, and the code each one has to answer with.
// ---------------------------------------------------------------------------
const MUST_BE_REFUSED = [
  ["http://127.0.0.1:8080/hook", "PRIVATE_URL"],
  ["http://localhost:3000/hook", "PRIVATE_URL"],
  ["http://169.254.169.254/latest/meta-data/", "PRIVATE_URL"],
  ["http://10.0.0.1/hook", "PRIVATE_URL"],
  ["http://192.168.1.1/hook", "PRIVATE_URL"],
  ["http://2130706433/hook", "PRIVATE_URL"],
  ["http://[::1]/hook", "PRIVATE_URL"],
  ["ftp://example.com/hook", "INVALID_URL"],
  ["not-a-url", "INVALID_URL"],
];

let refused = 0;
let wronglyAccepted = 0;
for (const [url, code] of MUST_BE_REFUSED) {
  const response = await api("/api/webhooks/register", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  if (response.status === 400 && response.result.code === code) {
    refused++;
    console.log(`refused ${url} with ${code}`);
  } else {
    wronglyAccepted++;
    console.error(
      `${url} was answered ${response.status} ` +
        `${JSON.stringify(response.result)}, expected 400 ${code}`
    );
  }
}

// ---------------------------------------------------------------------------
// The registration that is allowed, and the batches that use it.
// ---------------------------------------------------------------------------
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

  // The batches run in the background, so the delivery attempt happens
  // after the answer to the batch request, not with it. Wait for the
  // counters to move before reading them - otherwise the check reads a
  // row that has not been written yet and calls it a failure.
  let mine = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const list = await api("/api/webhooks");
    mine = (list.result.webhooks || []).find((w) => w.id === webhookId);
    if (mine && mine.attempts > 0) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  if (!mine) {
    console.error("the registration is not listed by GET /api/webhooks");
    rejected++;
  } else {
    console.log(
      `listed: ${mine.id} calls=${mine.calls} attempts=${mine.attempts} ` +
        `failures=${mine.failures} lastStatus=${mine.lastStatus} ` +
        `lastError=${mine.lastError}`
    );

    // example.invalid does not resolve, so the delivery cannot land. The
    // point is that the failure is recorded: the counters have to say so
    // rather than leave the caller guessing whether the callback was made.
    if (typeof mine.attempts !== "number" || typeof mine.failures !== "number") {
      console.error("the registration does not carry the delivery counters");
      rejected++;
    }
    if (mine.calls === 0 && mine.failures === 0 && mine.attempts === 0) {
      console.error("the registration shows no delivery attempt at all");
      rejected++;
    }
    if (mine.calls > 0) {
      console.error(
        `calls is ${mine.calls}, but example.invalid cannot receive anything`
      );
      rejected++;
    }
  }
} finally {
  await fetch(`${BASE}/api/webhooks/${webhookId}`, {
    method: "DELETE",
    headers: { "X-API-Key": key },
  });
}

if (wronglyAccepted > 0) {
  console.error(`${wronglyAccepted} callback URL(s) were not refused`);
}
if (rejected > 0) {
  console.error(`${accepted} accepted, ${rejected} rejected`);
}
if (wronglyAccepted > 0 || rejected > 0) {
  process.exit(1);
}
console.log(
  `${accepted} of 5 batches accepted, ${refused} of ${MUST_BE_REFUSED.length} ` +
    `callback URLs refused`
);
