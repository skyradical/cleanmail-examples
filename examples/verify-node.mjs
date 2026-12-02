// Verify one address with CleanMail.
//
//   export CLEANMAIL_API_KEY="cm_..."
//   node verify-node.mjs user@example.com
const email = process.argv[2] || "user@example.com";

if (!process.env.CLEANMAIL_API_KEY) {
  console.error("set CLEANMAIL_API_KEY to your CleanMail key");
  process.exit(1);
}

const response = await fetch("https://cleanmail.dev/api/verify", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CLEANMAIL_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ email }),
});

const result = await response.json();

if (!response.ok) {
  console.error(`${response.status} ${result.error || "request failed"}`);
  process.exit(1);
}

console.log(`${email}: deliverable=${result.deliverable} reason=${result.reason} ` +
  `risk=${result.riskLevel} (${result.riskScore}) ` +
  `mx=${result.mxRecord || "none"} dmarc=${result.dmarcPolicy || "none"} ` +
  `disposable=${result.isDisposable} role=${result.isRoleAccount} spamtrap=${result.isSpamTrap}`);
