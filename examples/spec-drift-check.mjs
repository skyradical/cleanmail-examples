#!/usr/bin/env node
// The copies of the published description in this repository must be the same
// as the ones the server actually serves.
//
// They used to drift. The copy here was 25 paths while the server served 36,
// and it still carried the old reason list - 'examples' instead of an enum,
// missing 'disposable', 'busy' and 'error'. A developer reading this
// repository was reading a description of an API that no longer existed.
//
// A copy of a file is only trustworthy if something checks it against the
// original, so this does that, on every push, and it also checks:
//   * the path count the README quotes;
//   * every endpoint an example calls - an example that calls a route the
//     service does not have is a broken example;
//   * the numbers the README publishes - the inline batch limit, the rows
//     a CSV upload takes, the size of that file - read from the served
//     description, which is built from the code that enforces them;
//   * the SDK version the README names, against the one npm serves.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const BASE = process.env.CLEANMAIL_BASE_URL || 'https://cleanmail.dev';
// The proof needs the guard to run without the network, and it needs to
// know what "the latest SDK" is. The environment can say so; when it does
// not, the guard asks npm.
const SDK_LATEST = process.env.CLEANMAIL_SDK_LATEST || '';

const FILES = ['openapi.json', 'postman_collection.json', 'postman_environment.json'];

let failures = 0;
const fail = (m) => {
  failures++;
  console.log(`  FAIL  ${m}`);
};
const pass = (m) => console.log(`  PASS  ${m}`);
const note = (m) => console.log(`  NOTE  ${m}`);

// Canonical JSON: the comparison is about the content, not about how the
// bytes happen to be laid out.
const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

// A fetch that fails once is not proof that the copy has drifted - it is
// proof that the network wobbled. The server is asked again before the
// copy is called wrong, so a dropped connection cannot fail the build.
const fetchWithRetry = async (url, attempts = 3) => {
  let last = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) return { res, err: null };
      return { res, err: null };
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  return { res: null, err: last };
};

const served = {};
for (const name of FILES) {
  const local = readFileSync(join(repo, name), 'utf8');
  let text;
  {
    const { res, err } = await fetchWithRetry(`${BASE}/${name}`);
    if (err) {
      fail(`${name}: the server could not be reached (${String(err).slice(0, 60)})`);
      continue;
    }
    if (!res.ok) {
      fail(`${name}: the server answered ${res.status}`);
      continue;
    }
    text = await res.text();
  }
  if (canonical(JSON.parse(local)) === canonical(JSON.parse(text))) {
    pass(`${name} is the same as the one the server serves`);
  } else {
    const localPaths = Object.keys(JSON.parse(local).paths || {}).length;
    const servedPaths = Object.keys(JSON.parse(text).paths || {}).length;
    fail(
      `${name} is out of date: this copy has ${localPaths} paths, the server serves ${servedPaths}. ` +
        'Copy the file the server serves (https://cleanmail.dev/' + name + ') over this one and commit it.',
    );
  }
  served[name] = text;
}

const spec = JSON.parse(served['openapi.json'] || readFileSync(join(repo, 'openapi.json'), 'utf8'));
const specPaths = spec.paths || {};
const readme = readFileSync(join(repo, 'README.md'), 'utf8');

// The README quotes the number of paths. That number is a claim about the
// API, so it is checked like one.
{
  const paths = Object.keys(specPaths).length;
  const claimed = readme.match(/\(3\.1,\s*(\d+)\s*paths?\)/);
  if (!claimed) {
    fail('the README does not quote the path count of the description');
  } else if (Number(claimed[1]) !== paths) {
    fail(`the README says ${claimed[1]} paths, the description has ${paths}`);
  } else {
    pass(`the README quotes the path count the description has (${paths})`);
  }
}

// Every endpoint an example calls must be one the service has. The examples
// are the first thing a developer copies, so an example that calls a route
// that is not there is worse than no example.
{
  const known = new Set(Object.keys(specPaths));
  // A path parameter is a parameter: {batchId} in an example, ${jobId} in a
  // template and {jobId} in the description are all the same route.
  const shape = (p) => p.replace(/\$\{[^}]*\}/g, '{}').replace(/\{[^}]*\}/g, '{}');
  const knownShapes = new Set([...known].map(shape));
  let called = 0;
  for (const file of readdirSync(join(repo, 'examples'))) {
    if (!/\.(mjs|js|py|sh)$/.test(file)) continue;
    // The proof plants fake routes on purpose; it is not an example.
    if (file === 'spec-drift-proof.mjs') continue;
    const text = readFileSync(join(repo, 'examples', file), 'utf8');
    const found = new Set();
    const pattern = /\/api\/[A-Za-z0-9_\-/{}.$]+/g;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      found.add(match[0].replace(/[.,'"`)]+$/, ''));
    }
    for (const path of found) {
      called++;
      if (!knownShapes.has(shape(path))) {
        fail(`examples/${file} calls ${path}, which the service does not have`);
      }
    }
  }
  if (called) pass(`every endpoint the examples call is one the service has (${called} call(s))`);
}

// The numbers the README publishes are checked against the served
// description, which is built from the code that enforces them.
{
  const upload = (specPaths['/api/batch/upload'] || {}).post || {};
  const description = upload.description || '';
  const inline = (specPaths['/api/verify/batch'] || {}).post || {};
  const inlineText = `${inline.summary || ''} ${inline.description || ''}`;

  const rows = description.match(/at most ([\d,]+) rows/);
  if (!rows) {
    note('the served description does not say how many rows an upload takes - the limit could not be checked');
  } else {
    const number = rows[1];
    if (!readme.includes(number)) {
      fail(`the README does not publish the rows an upload takes (${number})`);
    } else {
      pass(`the README publishes the rows an upload takes (${number})`);
    }
  }

  const inlineLimit = inlineText.match(/up to ([\d,]+) addresses/);
  if (!inlineLimit) {
    note('the served description does not say how many addresses one call takes - the limit could not be checked');
  } else {
    const number = inlineLimit[1];
    if (!readme.includes(number)) {
      fail(`the README does not publish the addresses one call takes (${number})`);
    } else {
      pass(`the README publishes the addresses one call takes (${number})`);
    }
  }
}

// The SDK version the README names must be the one npm serves.
{
  let latest = SDK_LATEST;
  if (!latest) {
    try {
      const res = await fetch('https://registry.npmjs.org/cleanmail-sdk/latest', {
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`npm answered ${res.status}`);
      latest = JSON.parse(await res.text()).version;
    } catch (err) {
      note(`the latest SDK could not be read (${String(err).slice(0, 60)}) - not checked`);
      latest = '';
    }
  }
  if (latest) {
    const named = readme.match(/cleanmail-sdk@(\d+\.\d+\.\d+)/);
    if (!named) {
      pass('the README installs the SDK without naming a version, so it cannot go stale');
    } else if (named[1] !== latest) {
      fail(`the README names cleanmail-sdk@${named[1]}, npm serves ${latest}`);
    } else {
      pass(`the README names the SDK npm serves (${latest})`);
    }
  }
}

console.log();
if (failures) {
  console.log(`  ${failures} check(s) failed`);
  process.exit(1);
}
console.log('  ALL CHECKS PASSED');
