import { spawn } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { ChallengeTestCase, DiagnosticCaseResult } from '../src/types/cyberxcape.ts';

/**
 * Runs participant code in a separate, locked-down Node process.
 *
 * Why not node:vm in the server process? vm is not a security boundary: code can
 * escape it and reach `process`, the env (secrets, Supabase key) and the file
 * system. The child process below gets:
 *   - Node's permission model (no fs writes, no child_process, no workers)
 *   - an empty environment (no secrets to read)
 *   - a 64 MB heap and a hard wall-clock kill
 */

export interface ProgramJob {
  id: string;
  code: string;
  functionName: string;
  cases: ChallengeTestCase[];
}

export interface ProgramJobResult {
  id: string;
  results: DiagnosticCaseResult[];
}

const CHILD_PATH = fileURLToPath(new URL('./sandbox-child.cjs', import.meta.url));

function permissionFlags(): string[] {
  const flags = process.allowedNodeEnvironmentFlags;
  if (flags.has('--permission')) return ['--permission', `--allow-fs-read=${CHILD_PATH}`];
  if (flags.has('--experimental-permission')) {
    return ['--experimental-permission', `--allow-fs-read=${CHILD_PATH}`];
  }
  return [];
}

const PERMISSION_FLAGS = permissionFlags();
if (PERMISSION_FLAGS.length === 0) {
  console.warn(
    '[runner] This Node version has no permission model. Use Node 22+ so Stage 2 code runs locked down.'
  );
}

// Scale sandbox workers to available CPU parallelism while bounding server load.
const MAX_CONCURRENT = Math.max(
  2,
  typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length
);
let running = 0;
const waiters: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (running < MAX_CONCURRENT) {
    running += 1;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  running += 1;
}

function release(): void {
  running -= 1;
  const next = waiters.shift();
  if (next) next();
}

function failAll(jobs: ProgramJob[], actual: string, error: string): ProgramJobResult[] {
  return jobs.map((job) => ({
    id: job.id,
    results: job.cases.map((tc) => ({
      name: tc.name,
      passed: false,
      expected: JSON.stringify(tc.expected),
      actual,
      error,
    })),
  }));
}

export async function runProgramJobs(jobs: ProgramJob[]): Promise<ProgramJobResult[]> {
  const runnable = jobs.filter((j) => j.cases.length > 0);
  if (runnable.length === 0) return jobs.map((j) => ({ id: j.id, results: [] }));

  const totalCases = runnable.reduce((acc, j) => acc + j.cases.length, 0);
  const wallClockMs = 1500 + totalCases * 250;

  await acquire();
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [...PERMISSION_FLAGS, '--max-old-space-size=64', CHILD_PATH],
        { env: {}, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      let stdout = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGKILL');
        reject(new Error('TIMEOUT'));
      }, wallClockMs);

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
        if (stdout.length > 2_000_000) child.kill('SIGKILL');
      });
      child.stderr.resume();
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else reject(new Error(`EXIT_${code}`));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(runnable));
    });

    const parsed = JSON.parse(output) as ProgramJobResult[];
    const byId = new Map(parsed.map((r) => [r.id, r]));
    return jobs.map((j) => byId.get(j.id) || { id: j.id, results: [] });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sandbox error';
    if (msg === 'TIMEOUT') {
      return failAll(jobs, 'Time Limit Exceeded', 'Program exceeded the total time limit.');
    }
    return failAll(jobs, 'Runtime Error', 'Program crashed or used too much memory.');
  } finally {
    release();
  }
}
