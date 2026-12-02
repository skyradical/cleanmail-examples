// Verify a batch and receive the result at your own callback URL.
//
//   export CLEANMAIL_API_KEY="cm_..."
//   node batch-webhook-node.mjs
//
//   # a callback URL you control, reachable from the internet
//   export CLEANMAIL_CALLBACK_URL="https://yourapp.example/cleanmail"
//
// A batch with a webhookId is queued and answers straight away; the results
// are POSTed to the URL you registered when the batch finishes.
//
// ONE THING THAT BITES EVERYONE: the callback is delivered by the API, from
// the API's own network. So a URL of 127.0.0.1 means "the API server", not
// "my machine". The API refuses those URLs outright now - registering
// http://127.0.0.1:8080/hook answers 400 with the code PRIVATE_URL, and
// http://10.0.0.1/hook or http://169.254.169.254/ answers the same way. The
// rule is not about being unfriendly: a callback that points at a private
// address would let a caller make the API talk to something that is not on
// the internet.
//
// So this example needs a public URL. It checks one for you before it
// starts, so the failure is a clear sentence rather than a 400 from the API.
//
// The registration lives in the database: it is shared by every worker and it
// is still there after a restart, so the webhookId you get back works on the
// next request too.
//
// If the callback never arrives, the results are not lost. The batchId in
// the response is also the job id, so GET /api/batch/status/{batchId} and
// GET /api/batch/download/{batchId} still have them.
import http from "node:http";
import net from "node:net";

const BASE = "https://cleanmail.dev";
const emails = ["user@example.com", "second@example.com"];

if (!process.env.CLEANMAIL_API_KEY) {
  console.error("set CLEANMAIL_API_KEY to your CleanMail key");
  process.exit(1);
}

const key = process.env.CLEANMAIL_API_KEY;

// A private or loopback address cannot be used: the API refuses it, and it
// would not reach this machine either.
function isPrivateHost(hostname) {
  const name = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (name === "localhost" || name.endsWith(".localhost") ||
      name.endsWith(".local") || name.endsWith(".internal")) {
    return true;
  }
  if (net.isIP(name)) {
    if (name.includes(":")) {
      // IPv6: ::1, fc00::/7 and fe80::/10
      return name === "::1" || name.startsWith("fc") || name.startsWith("fd") ||
        name.startsWith("fe8") || name.startsWith("fe9") || name.startsWith("fea") ||
        name.startsWith("feb");
    }
    const [a, b] = name.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return false;
}

const callbackUrl = process.env.CLEANMAIL_CALLBACK_URL;

if (!callbackUrl) {
  console.error(
    "set CLEANMAIL_CALLBACK_URL to a URL that is reachable from the internet."
  );
  console.error(
    "The callback is delivered by the API from its own network, so a local " +
      "URL cannot work: 127.0.0.1 would mean the API server, and the API " +
      "now refuses it with 400 PRIVATE_URL."
  );
  process.exit(1);
}

let callbackHost;
try {
  callbackHost = new URL(callbackUrl).hostname;
} catch {
  console.error(`CLEANMAIL_CALLBACK_URL is not a usable URL: ${callbackUrl}`);
  process.exit(1);
}
if (isPrivateHost(callbackHost)) {
  console.error(
    `CLEANMAIL_CALLBACK_URL points at ${callbackHost}, which is a private or ` +
      "loopback address."
  );
  console.error(
    "The API refuses those with 400 PRIVATE_URL, because a callback that " +
      "points at a private address would let a caller make the API talk to " +
      "something that is not on the internet."
  );
  process.exit(1);
}

// A local receiver, so the payload can be shown when the callback does come
// back to this machine. With a public callback URL the delivery will not
// come back here, and the example says so rather than pretending.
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
    const error = new Error(
      `${path} -> ${response.status} ${result.error || "failed"}` +
        (result.code ? ` (${result.code})` : "")
    );
    error.status = response.status;
    error.code = result.code;
    throw error;
  }
  return result;
}

// 1. register the callback
let webhook;
try {
  webhook = await api("/api/webhooks/register", {
    method: "POST",
    body: JSON.stringify({ url: callbackUrl }),
  });
} catch (error) {
  console.error(error.message);
  if (error.code === "PRIVATE_URL" || error.code === "INVALID_URL") {
    console.error(
      "The API refused the callback URL. See the README for the rules."
    );
  }
  server.close();
  process.exit(1);
}
console.log(`registered ${webhook.webhookId} -> ${callbackUrl}`);

let batch;
try {
  // 2. send the batch - it is queued and the request returns immediately
  batch = await api("/api/verify/batch", {
    method: "POST",
    body: JSON.stringify({ emails, options: { webhookId: webhook.webhookId } }),
  });
  console.log(`queued as ${batch.batchId}, waiting for the callback`);

  // 3. wait for the delivery. The API counts a call only when the callback
  //    was actually delivered, so this is the honest signal.
  let calls = 0;
  let mine = null;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const list = await api("/api/webhooks");
    mine = (list.webhooks || []).find((w) => w.id === webhook.webhookId) || null;
    calls = mine ? mine.calls : 0;
    if (calls > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  if (calls === 0) {
    console.error("no delivery was recorded within 60 seconds.");
    if (mine) {
      console.error(
        `attempts=${mine.attempts} failures=${mine.failures} ` +
          `lastStatus=${mine.lastStatus} lastError=${mine.lastError}`
      );
    }
    console.error(`the API tried to reach ${callbackUrl} from its own network.`);
    console.error(
      "check that the URL is reachable from the internet and that it " +
        "answers with a 2xx status."
    );
    console.error(
      `the results are not lost: GET /api/batch/status/${batch.batchId} and ` +
        `GET /api/batch/download/${batch.batchId} still have them.`
    );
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
          `catchall=${s.catchall} roleAccounts=${s.roleAccounts}`
      );
      for (const result of payload.results || []) {
        console.log(
          `  ${result.email}: deliverable=${result.deliverable} ` +
            `reason=${result.reason} risk=${result.riskLevel}`
        );
      }
    } else {
      console.log(
        "the callback was delivered, but not to this process - the callback " +
          `went to ${callbackUrl}.`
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
