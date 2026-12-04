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
// original, so this does that, on every push, and it also checks the path
// count the README quotes.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const BASE = process.env.CLEANMAIL_BASE_URL || 'https://cleanmail.dev';

const FILES = ['openapi.json', 'postman_collection.json', 'postman_environment.json'];

let failures = 0;
const fail = (m) => {
  failures++;
  console.log(`  FAIL  ${m}`);
};
const pass = (m) => console.log(`  PASS  ${m}`);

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

for (const name of FILES) {
  const local = readFileSync(join(repo, name), 'utf8');
  let served;
  try {
    const res = await fetch(`${BASE}/${name}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      fail(`${name}: the server answered ${res.status}`);
      continue;
    }
    served = await res.text();
  } catch (err) {
    fail(`${name}: the server could not be reached (${String(err).slice(0, 60)})`);
    continue;
  }
  if (canonical(JSON.parse(local)) === canonical(JSON.parse(served))) {
    pass(`${name} is the same as the one the server serves`);
  } else {
    const localPaths = Object.keys(JSON.parse(local).paths || {}).length;
    const servedPaths = Object.keys(JSON.parse(served).paths || {}).length;
    fail(
      `${name} is out of date: this copy has ${localPaths} paths, the server serves ${servedPaths}. ` +
        'Copy the file the server serves (https://cleanmail.dev/' + name + ') over this one and commit it.',
    );
  }
}

// The README quotes the number of paths. That number is a claim about the
// API, so it is checked like one.
try {
  const spec = JSON.parse(readFileSync(join(repo, 'openapi.json'), 'utf8'));
  const paths = Object.keys(spec.paths || {}).length;
  const readme = readFileSync(join(repo, 'README.md'), 'utf8');
  const claimed = readme.match(/\(3\.1,\s*(\d+)\s*paths?\)/);
  if (!claimed) {
    fail('the README does not quote the path count of the description');
  } else if (Number(claimed[1]) !== paths) {
    fail(`the README says ${claimed[1]} paths, the description has ${paths}`);
  } else {
    pass(`the README quotes the path count the description has (${paths})`);
  }
} catch (err) {
  fail(`the README's path count could not be checked (${String(err).slice(0, 60)})`);
}

console.log();
if (failures) {
  console.log(`  ${failures} check(s) failed`);
  process.exit(1);
}
console.log('  ALL CHECKS PASSED');
