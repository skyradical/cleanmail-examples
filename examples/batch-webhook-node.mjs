// Verify a batch and receive the result at your own callback URL.
//
//   export CLEANMAIL_API_KEY="cm_..."
//   node batch-webhook-node.mjs
//
//   # optional: a callback URL you control, reachable from the internet
//   export CLEANMAIL_CALLBACK_URL="https://yourapp.example/cleanmail"
//
// A batch with a webhookId is queued and answers straight away; the results
// are POSTed to the URL you registered when the batch finishes.
//
// ONE THING THAT BITES EVERYONE: the callback is delivered by the API, from
// the API's own network. So a URL of 127.0.0.1 means "the API server", not
// "my machine" - unless you are running the API yourself. Register a
// localhost URL and nothing arrives; register a URL that is reachable from
// the internet and it works. This example therefore checks the delivery
// against the API's own record of the call rather than trusting the local
// server to have received it.
//
// The registration lives in the database: it is shared by every worker and it
// is still there after a restart, so the webhookId you get back works on the
// next request too.
import http from "node:http";

const BASE = "https://cleanmail.dev";
const emails = ["user@example.com", "second@example.com"];

if (!process.env.CLEANMAIL_API_KEY) {
  console.error("set CLEANMAIL_API_KEY to your CleanMail key");
  process.exit(1);
}

const key = process.env.CLEANMAIL_API_KEY;

// A local receiver, so the payload can be shown when the callback does come
// back to this machine.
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

const callbackUrl =
  process.env.CLEANMAIL_CALLBACK_URL || `http://127.0.0.1:${port}/cleanmail`;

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

// 1. register the callback
const webhook = await api("/api/webhooks/register", {
  method: "POST",
  body: JSON.stringify({ url: callbackUrl }),
});
console.log(`registered ${webhook.webhookId} -> ${callbackUrl}`);

try {
  // 2. send the batch - it is queued and the request returns immediately
  const batch = await api("/api/verify/batch", {
    method: "POST",
    body: JSON.stringify({ emails, options: { webhookId: webhook.webhookId } }),
  });
  console.log(`queued as ${batch.batchId}, waiting for the callback`);

  // 3. wait for the delivery. The API counts a call only when the callback
  //    was actually delivered, so this is the honest signal.
  let calls = 0;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const list = await api("/api/webhooks");
    const mine = (list.webhooks || []).find((w) => w.id === webhook.webhookId);
    calls = mine ? mine.calls : 0;
    if (calls > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  if (calls === 0) {
    console.error("no delivery was recorded within 60 seconds.");
    console.error(`the API tried to reach ${callbackUrl} from its own network.`);
    if (!process.env.CLEANMAIL_CALLBACK_URL) {
      console.error(
        "127.0.0.1 means the API server, not this machine, so a local URL " +
          "cannot work unless you are running the API yourself."
      );
      console.error(
        "set CLEANMAIL_CALLBACK_URL to a URL that is reachable from the " +
          "internet and run it again."
      );
    } else {
      console.error(
        "check that the URL is reachable from the internet and that it " +
          "answers with a 2xx status."
      );
    }
    process.exitCode = 1;
  } else {
    console.log(`delivered: ${calls} call recorded`);
    const payload = await Promise.race([
      received,
      new Promise((resolve) => setTimeout(() => resolve(null), 1000)),
    ]);
    if (payload) {
      const s = payload.summary || {};
      console.log(
        `${payload.event}: total=${s.total} deliverable=${s.deliverable} ` +
          `invalid=${s.invalid} risky=${s.risky} disposable=${s.disposable} ` +
          `catchall=${s.catchall}`
      );
      for (const result of payload.results || []) {
        console.log(
          `  ${result.email}: deliverable=${result.deliverable} ` +
            `reason=${result.reason} risk=${result.riskLevel}`
        );
      }
    } else {
      console.log(
        "the callback was delivered, but not to this process - check " +
          `CLEANMAIL_CALLBACK_URL (${callbackUrl}).`
      );
    }
  }
} finally {
  // 4. clean up: the registration is yours to remove
  await fetch(`${BASE}/api/webhooks/${webhook.webhookId}`, {
    method: "DELETE",
    headers: { "X-API-Key": key },
  });
  server.close();
}
