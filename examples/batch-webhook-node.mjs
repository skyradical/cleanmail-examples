// Verify a batch and receive the result at your own callback URL.
//
//   export CLEANMAIL_API_KEY="cm_..."
//   node batch-webhook-node.mjs
//
// A batch with a webhookId is queued and answers straight away; the results
// are POSTed to the URL you registered when the batch finishes. This example
// starts a tiny HTTP server on localhost, registers it as the callback,
// sends one batch and waits for the result to arrive.
//
// The registration lives in the database: it is shared by every worker and
// it is still there after a restart, so the webhookId you get back works on
// the next request too.
import http from "node:http";

const BASE = "https://cleanmail.dev";
const emails = ["user@example.com", "second@example.com"];

if (!process.env.CLEANMAIL_API_KEY) {
  console.error("set CLEANMAIL_API_KEY to your CleanMail key");
  process.exit(1);
}

const key = process.env.CLEANMAIL_API_KEY;

// 1. a server to receive the callback
let deliver;
const received = new Promise((resolve) => {
  deliver = resolve;
});
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"ok":true}');
    try {
      deliver(JSON.parse(body));
    } catch {
      deliver({ raw: body });
    }
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const callbackUrl = `http://127.0.0.1:${port}/cleanmail`;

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
  if (!response.ok) {
    throw new Error(`${path} -> ${response.status} ${result.error || "failed"}`);
  }
  return result;
}

// 2. register the callback
const webhook = await api("/api/webhooks/register", {
  method: "POST",
  body: JSON.stringify({ url: callbackUrl }),
});
console.log(`registered ${webhook.webhookId}`);

try {
  // 3. send the batch - it is queued and the request returns immediately
  const batch = await api("/api/verify/batch", {
    method: "POST",
    body: JSON.stringify({ emails, options: { webhookId: webhook.webhookId } }),
  });
  console.log(`queued as ${batch.batchId}, waiting for the callback`);

  // 4. wait for the result
  const payload = await Promise.race([
    received,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("no callback within 60s")), 60000)
    ),
  ]);

  if (payload.event === "batch_error") {
    console.error(`the batch failed: ${payload.error}`);
    process.exitCode = 1;
  } else {
    const s = payload.summary || {};
    console.log(
      `${payload.event}: total=${s.total} deliverable=${s.deliverable} ` +
        `invalid=${s.invalid} risky=${s.risky} disposable=${s.disposable} ` +
        `catchall=${s.catchall}`
    );
    for (const result of payload.results || []) {
      console.log(`  ${result.email}: deliverable=${result.deliverable} ` +
        `reason=${result.reason} risk=${result.riskLevel}`);
    }
  }
} finally {
  // 5. clean up: the registration is yours to remove
  await fetch(`${BASE}/api/webhooks/${webhook.webhookId}`, {
    method: "DELETE",
    headers: { "X-API-Key": key },
  });
  server.close();
}
