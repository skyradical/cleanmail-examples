#!/usr/bin/env node
// Prove the drift guard in this repository is not vacuous.
//
// A guard that always passes is worse than no guard. Each case below plants
// a defect in a SCRATCH COPY of the repository, serves the "server's copy"
// of the description from a local HTTP server, runs the guard against it,
// and requires the guard to fail - and to fail for the right reason.
//
// Nothing here touches the real repository, and nothing here needs the
// internet: the served files come from the scratch tree itself.
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const SDK_LATEST = '0.1.14';

let failures = 0;
const pass = (m) => console.log(`PASS  ${m}`);
const fail = (m) => {
  failures++;
  console.log(`FAIL  ${m}`);
};

// The scratch tree: the README, the copies of the description, the
// examples, and the guard itself.
function makeScratch() {
  const dir = mkdtempSync(join(tmpdir(), 'examples-drift-'));
  cpSync(join(repo, 'examples'), join(dir, 'examples'), { recursive: true });
  cpSync(join(repo, 'README.md'), join(dir, 'README.md'));
  for (const name of ['openapi.json', 'postman_collection.json', 'postman_environment.json']) {
    cpSync(join(repo, name), join(dir, name));
    // The server's copy: the same file, served over HTTP.
    cpSync(join(repo, name), join(dir, 'served', name));
  }
  return dir;
}

// Run the guard against a scratch tree and return its output.
//
// The guard runs in a CHILD process, and the HTTP server that plays the
// part of the server lives in THIS process. So the child must be started
// without blocking: a blocking call would keep this process from ever
// answering the child's request, and the child would wait until it gave up.
function runGuard(dir, base) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [join(dir, 'examples', 'spec-drift-check.mjs')],
      {
        env: { ...process.env, CLEANMAIL_BASE_URL: base, CLEANMAIL_SDK_LATEST: SDK_LATEST },
      },
    );
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('close', () => resolve(out));
  });
}

async function plantedCase(label, plant, expect) {
  const dir = makeScratch();
  let server;
  try {
    plant(dir);
    server = createServer((req, res) => {
      const name = (req.url || '/').replace(/^\//, '');
      try {
        const body = readFileSync(join(dir, 'served', name));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end('not found');
      }
    });
    server.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const output = await runGuard(dir, base);
    const failed = output.split('\n').some((line) => line.includes('FAIL') && line.includes(expect));
    if (failed) {
      pass(label);
    } else {
      fail(`${label} -> the guard did not fail with ${JSON.stringify(expect)}`);
      for (const line of output.split('\n').filter((l) => l.includes('FAIL'))) {
        console.log(`      ${line.trim()}`);
      }
    }
  } finally {
    if (server) { server.closeAllConnections?.(); server.close(); }
    rmSync(dir, { recursive: true, force: true });
  }
}

// 0. The clean copy must pass. A guard that fails on the good copy proves
//    nothing.
{
  const dir = makeScratch();
  let server;
  try {
    server = createServer((req, res) => {
      const name = (req.url || '/').replace(/^\//, '');
      try {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(readFileSync(join(dir, 'served', name)));
      } catch {
        res.writeHead(404);
        res.end('not found');
      }
    });
    server.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const output = await runGuard(dir, base);
    if (output.includes('ALL CHECKS PASSED')) {
      pass('the clean copy passes the guard');
    } else {
      fail('the clean copy does NOT pass the guard');
      for (const line of output.split('\n').filter((l) => l.includes('FAIL'))) {
        console.log(`      ${line.trim()}`);
      }
    }
  } finally {
    if (server) { server.closeAllConnections?.(); server.close(); }
    rmSync(dir, { recursive: true, force: true });
  }
}

// 1. The README quotes the wrong number of paths.
await plantedCase(
  'a README that quotes the wrong path count is caught',
  (dir) => {
    const path = join(dir, 'README.md');
    const text = readFileSync(path, 'utf8').replace(/\(3\.1,\s*\d+\s*paths?\)/, '(3.1, 3 paths)');
    writeFileSync(path, text);
  },
  'the README says 3 paths',
);

// 2. The README publishes the old number of rows.
await plantedCase(
  'a README that publishes the old rows number is caught',
  (dir) => {
    const path = join(dir, 'README.md');
    const spec = JSON.parse(readFileSync(join(dir, 'served', 'openapi.json'), 'utf8'));
    const description = spec.paths['/api/batch/upload'].post.description || '';
    const rows = (description.match(/at most ([\d,]+) rows/) || [])[1];
    const text = readFileSync(path, 'utf8').split(rows || '100,000').join('5,000');
    writeFileSync(path, text);
  },
  'does not publish the rows an upload takes',
);

// 3. An example calls a route the service does not have.
await plantedCase(
  'an example that calls a route that does not exist is caught',
  (dir) => {
    const path = join(dir, 'examples', 'verify-node.mjs');
    const text = readFileSync(path, 'utf8').replace('/api/verify', '/api/verify-nope');
    writeFileSync(path, text);
  },
  'which the service does not have',
);

// 4. The copy of the description is not the one the server serves.
await plantedCase(
  'a stale copy of the description is caught',
  (dir) => {
    const path = join(dir, 'openapi.json');
    const spec = JSON.parse(readFileSync(path, 'utf8'));
    spec.paths['/api/that-never-existed'] = { get: { responses: {} } };
    writeFileSync(path, `${JSON.stringify(spec, null, 2)}\n`);
  },
  'is out of date',
);

// 5. The README names an SDK version that npm does not serve.
await plantedCase(
  'a README that names an old SDK is caught',
  (dir) => {
    const path = join(dir, 'README.md');
    const text = readFileSync(path, 'utf8').replace(
      'npm install cleanmail-sdk',
      `npm install cleanmail-sdk@0.0.1`,
    );
    writeFileSync(path, text);
  },
  'npm serves',
);

console.log();
if (failures) {
  console.log(`${failures} of 6 cases FAILED`);
  process.exit(1);
}
console.log('6 cases, 6 caught');
console.log('Every planted defect was caught.');
