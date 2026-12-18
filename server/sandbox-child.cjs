'use strict';
/**
 * Stage 2 program sandbox.
 *
 * Spawned by server/runner.ts as a separate Node process with the permission
 * model enabled (no file writes, no child processes, no worker threads), an
 * empty environment (no secrets) and a small heap. Reads a JSON array of jobs
 * from stdin and prints a JSON array of results to stdout.
 */
const vm = require('node:vm');

const CASE_TIMEOUT_MS = 200;

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

function show(value) {
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function runCase(job, tc) {
  const expected = show(tc.expected);
  try {
    const context = vm.createContext(Object.create(null));
    const wrapped =
      '"use strict";\n' +
      job.code +
      '\n;if (typeof ' + job.functionName + " !== 'function') { throw new Error('Missing function " +
      job.functionName + "'); }\n" +
      job.functionName + '(...' + JSON.stringify(tc.args) + ');';
    const raw = vm.runInContext(wrapped, context, { timeout: CASE_TIMEOUT_MS });
    // Copy the value out of the sandbox realm before comparing.
    const serial = JSON.stringify(raw);
    const actual = serial === undefined ? undefined : JSON.parse(serial);
    return { name: tc.name, passed: deepEqual(actual, tc.expected), expected, actual: show(actual) };
  } catch (err) {
    const msg = err && typeof err.message === 'string' ? err.message : 'Execution error';
    return {
      name: tc.name,
      passed: false,
      expected,
      actual: /timed out/i.test(msg) ? 'Time Limit Exceeded' : 'Runtime Error',
      error: msg.slice(0, 300),
    };
  }
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
  if (input.length > 4_000_000) process.exit(3);
});
process.stdin.on('end', () => {
  const jobs = JSON.parse(input);
  const out = jobs.map((job) => ({ id: job.id, results: job.cases.map((tc) => runCase(job, tc)) }));
  process.stdout.write(JSON.stringify(out));
});
